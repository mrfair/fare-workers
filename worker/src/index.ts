// worker/src/index.ts
import { requireAuth } from "./auth";
import { handleSync, type SyncRequest } from "./sync";
import { applySchema, requireAdmin, schemaStatus } from "./schema-admin";

export interface Env {
  DB: D1Database;
  GOOGLE_CLIENT_ID: string;
  SKIP_AUTH?: string;
  SYNC_ADMIN_KEY?: string;
}

function json(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { "content-type": "application/json; charset=utf-8", ...(init.headers || {}) },
  });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === "/health") {
      const r = await env.DB.prepare("SELECT 1 as ok").first<any>();
      return json({ ok: true, d1: (r as any)?.ok === 1 });
    }

    if (url.pathname === "/__sync/admin/schema/status" && req.method === "GET") {
      await requireAdmin(req, env);
      const out = await schemaStatus(env.DB);
      return json(out);
    }

    if (url.pathname === "/__sync/admin/schema/apply" && req.method === "POST") {
      await requireAdmin(req, env);
      try {
        const body = await req.json() as any;
        const out = await applySchema(env.DB, String(body.schemaHash || ""), String(body.sql || ""));
        return json(out);
      } catch (e: any) {
        return json({ error: e?.message || String(e) }, { status: 400 });
      }
    }

    if (url.pathname === "/sync" && req.method === "POST") {
      try {
        await requireAuth(req, env);
        const body = (await req.json()) as SyncRequest;
        const out = await handleSync(env.DB, body);
        return json(out);
      } catch (err: any) {
        if (err instanceof Response) return err;
        return json({ error: String(err?.message || err) }, { status: 400 });
      }
    }

    return json({ error: "not found" }, { status: 404 });
  },
};
