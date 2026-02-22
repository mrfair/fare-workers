// worker/src/schema-admin.ts
// Admin schema apply (safe-only) via:
// POST /__sync/admin/schema/apply  { schemaHash, sql }
// GET  /__sync/admin/schema/status
//
// Protect with header: x-sync-admin-key

export async function requireAdmin(req: Request, env: { SYNC_ADMIN_KEY?: string }) {
  const expected = env.SYNC_ADMIN_KEY || "";
  if (!expected) throw new Response("Admin key not configured", { status: 500 });

  const got = req.headers.get("x-sync-admin-key") || "";
  if (got !== expected) throw new Response("Forbidden", { status: 403 });
}

export async function schemaStatus(db: D1Database) {
  const row = await db.prepare("SELECT value FROM meta WHERE key='schema_hash'").first<{ value: string }>();
  return { schemaHash: row?.value || "" };
}

export async function applySchema(db: D1Database, schemaHash: string, sql: string) {
  if (!schemaHash || !sql) throw new Error("schemaHash and sql are required");

  const current = await db.prepare("SELECT value FROM meta WHERE key='schema_hash'").first<{ value: string }>();
  if (current?.value === schemaHash) {
    return { ok: true, applied: false, schemaHash };
  }

  // Very simple safety gate: reject obvious destructive keywords.
  // (We still expect safe-only SQL: CREATE TABLE/INDEX IF NOT EXISTS, ALTER TABLE ADD COLUMN)
  const lowered = sql.toLowerCase();
  const forbidden = ["drop table", "drop index", "alter table", "rename", "vacuum"];
  // allow ALTER TABLE only if it's ADD COLUMN
  if (lowered.includes("alter table") && !lowered.includes("add column")) {
    throw new Error("Only ALTER TABLE ADD COLUMN is allowed");
  }
  if (forbidden.some(k => k !== "alter table" && lowered.includes(k))) {
    throw new Error("Destructive statements are not allowed");
  }

  // Execute SQL as-is (multiple statements supported by db.exec)
  await db.exec(sql);

  await db.prepare(
    "INSERT INTO meta(key,value) VALUES('schema_hash', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value"
  ).bind(schemaHash).run();

  return { ok: true, applied: true, schemaHash };
}
