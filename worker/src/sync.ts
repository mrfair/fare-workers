// worker/src/sync.ts
import { cmpHlc, maxHlc } from "./hlc";

export type Cursor = { ts: number; id: string };

export type ChangeUpsert = {
  id: string;
  entity: string;
  op: "upsert";
  entityId: string;
  hlc: string;
  row: Record<string, any>;
};

export type ChangeDelete = {
  id: string;
  entity: string;
  op: "delete";
  entityId: string;
  hlc: string;
};

export type Change = ChangeUpsert | ChangeDelete;

export type SyncRequest = {
  clientId: string;
  cursor?: Cursor | null;
  changes?: Change[];
};

export type SyncRemoteChange =
  | { id: string; clientId: string; entity: string; entityId: string; op: "upsert"; hlc: string; createdAt: number; row: Record<string, any> }
  | { id: string; clientId: string; entity: string; entityId: string; op: "delete"; hlc: string; createdAt: number };

export type SyncResponse = {
  ack: string[];
  newCursor: Cursor;
  remoteChanges: SyncRemoteChange[];
};

// Add more entities here when you add more snapshot tables in migrations.
export const ENTITY_COLUMNS: Record<string, string[]> = {
  schools: ["id", "name", "city", "updated_hlc", "deleted_hlc", "updated_by"],
};

function ensureEntity(entity: string) {
  if (!ENTITY_COLUMNS[entity]) throw new Error(`Unsupported entity: ${entity}`);
}

function pickColumns(entity: string, row: Record<string, any>) {
  const cols = ENTITY_COLUMNS[entity];
  const out: Record<string, any> = {};
  for (const c of cols) out[c] = row[c] ?? null;
  return out;
}

async function getExisting(db: D1Database, entity: string, id: string) {
  const cols = ENTITY_COLUMNS[entity];
  const sel = cols.join(", ");
  return db.prepare(`SELECT ${sel} FROM ${entity} WHERE id=?`).bind(id).first<any>();
}

function shouldApplyUpsert(existing: any, incomingUpdatedHlc: string) {
  if (!existing) return true;
  const deleted = existing.deleted_hlc as string | null;
  if (deleted && cmpHlc(deleted, incomingUpdatedHlc) >= 0) return false;
  const cur = existing.updated_hlc as string | null;
  return cmpHlc(incomingUpdatedHlc, cur) > 0;
}

function shouldApplyDelete(existing: any, incomingDeleteHlc: string) {
  if (!existing) return true;
  const curUpdated = existing.updated_hlc as string | null;
  const curDeleted = existing.deleted_hlc as string | null;
  const curMax = maxHlc(curUpdated, curDeleted);
  return cmpHlc(incomingDeleteHlc, curMax) > 0;
}

async function selectFullRow(db: D1Database, entity: string, entityId: string) {
  // Return a row object with all columns for that entity
  const cols = ENTITY_COLUMNS[entity];
  const sel = cols.join(", ");
  return db.prepare(`SELECT ${sel} FROM ${entity} WHERE id=?`).bind(entityId).first<any>();
}

export async function handleSync(db: D1Database, req: SyncRequest): Promise<SyncResponse> {
  const clientId = req.clientId;
  if (!clientId) throw new Error("clientId is required");

  const changes = req.changes ?? [];
  const ack: string[] = [];

  const statements: D1PreparedStatement[] = [];
  statements.push(db.prepare("BEGIN"));

  const now = Date.now();

  for (const ch of changes) {
    ensureEntity(ch.entity);
    const entity = ch.entity;
    const entityId = ch.entityId;
    const hlc = ch.hlc;

    // idempotent log record
    statements.push(
      db.prepare(
        `INSERT OR IGNORE INTO changes(change_id, client_id, entity, entity_id, op, hlc, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?)`
      ).bind(ch.id, clientId, entity, entityId, ch.op, hlc, now)
    );

    const existing = await getExisting(db, entity, entityId);

    if (ch.op === "upsert") {
      const row = pickColumns(entity, ch.row || {});
      row.id = entityId;

      const incomingUpdated = String(row.updated_hlc || hlc);

      if (shouldApplyUpsert(existing, incomingUpdated)) {
        const cols = ENTITY_COLUMNS[entity];
        const placeholders = cols.map(() => "?").join(", ");
        const updates = cols.filter(c => c !== "id").map(c => `${c}=excluded.${c}`).join(", ");
        const values = cols.map(c => row[c] ?? null);

        statements.push(
          db.prepare(
            `INSERT INTO ${entity} (${cols.join(", ")}) VALUES (${placeholders})
             ON CONFLICT(id) DO UPDATE SET ${updates}`
          ).bind(...values)
        );
      }
    } else {
      // delete tombstone
      if (shouldApplyDelete(existing, hlc)) {
        if (!existing) {
          // Some tables may have NOT NULL business cols. Handle per entity if needed.
          if (entity === "schools") {
            statements.push(
              db.prepare(
                `INSERT INTO schools(id, name, city, updated_hlc, deleted_hlc, updated_by)
                 VALUES(?, ?, NULL, ?, ?, ?)
                 ON CONFLICT(id) DO UPDATE SET deleted_hlc=excluded.deleted_hlc, updated_hlc=excluded.updated_hlc, updated_by=excluded.updated_by`
              ).bind(entityId, "__deleted__", hlc, hlc, clientId)
            );
          }
        } else {
          statements.push(
            db.prepare(`UPDATE ${entity} SET deleted_hlc=?, updated_hlc=?, updated_by=? WHERE id=?`)
              .bind(hlc, hlc, clientId, entityId)
          );
        }
      }
    }

    ack.push(ch.id);
  }

  statements.push(db.prepare("COMMIT"));
  if (statements.length > 2) await db.batch(statements);

  // Pull remote changes since cursor
  const cursor: Cursor = req.cursor ?? { ts: 0, id: "" };
  const pulled = await db.prepare(
    `SELECT change_id, client_id, entity, entity_id, op, hlc, created_at
     FROM changes
     WHERE (created_at > ?) OR (created_at = ? AND change_id > ?)
     ORDER BY created_at ASC, change_id ASC
     LIMIT 500`
  ).bind(cursor.ts, cursor.ts, cursor.id).all<any>();

  const rows = pulled.results || [];
  const remoteChanges: SyncRemoteChange[] = [];

  for (const r of rows) {
    const entity = String(r.entity);
    const entityId = String(r.entity_id);
    const op = String(r.op) as "upsert" | "delete";
    const base = {
      id: String(r.change_id),
      clientId: String(r.client_id),
      entity,
      entityId,
      op,
      hlc: String(r.hlc),
      createdAt: Number(r.created_at),
    };

    if (op === "upsert") {
      ensureEntity(entity);
      const row = await selectFullRow(db, entity, entityId);
      // If row missing (rare), convert to delete
      if (row) remoteChanges.push({ ...(base as any), op: "upsert", row });
      else remoteChanges.push({ ...(base as any), op: "delete" });
    } else {
      remoteChanges.push(base as any);
    }
  }

  let newCursor = { ...cursor };
  if (rows.length) {
    const last = rows[rows.length - 1];
    newCursor = { ts: Number(last.created_at), id: String(last.change_id) };
  }

  return { ack, newCursor, remoteChanges };
}
