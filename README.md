# fare sync worker (Cloudflare Workers + D1) — full from 0 (includes remoteChanges.row + admin schema apply)

This worker provides:
- `POST /sync` : sync endpoint (push + pull). Pull returns `remoteChanges` and includes **row** for `op="upsert"`.
- `GET /health` : checks D1 binding.
- `POST /__sync/admin/schema/apply` : apply schema SQL (safe-only; idempotent create/index/add-column) and store schema hash.
- `GET /__sync/admin/schema/status` : returns current schema hash.

## Local run
1) Install wrangler:
   - `npm i -D wrangler`

2) Create D1 db:
   - `npx wrangler d1 create fare_dev`

3) Apply migrations locally:
   - `npx wrangler d1 migrations apply fare_dev`

4) Run worker:
   - `npx wrangler dev`

## Env / vars
- `SYNC_ADMIN_KEY` (recommended): required for admin schema apply
- `SKIP_AUTH=true` for local dev (default in wrangler.toml)
- `GOOGLE_CLIENT_ID` placeholder for future Google verify (not implemented in v1)

### .dev.vars example
SYNC_ADMIN_KEY=dev-secret
SKIP_AUTH=true

## Sync API (v1)
Request:
```json
{
  "clientId": "device-uuid",
  "cursor": { "ts": 0, "id": "" },
  "changes": [
    {
      "id": "outbox-change-id",
      "entity": "schools",
      "op": "upsert",
      "entityId": "s1",
      "hlc": "1700000000000-0-device",
      "row": {
        "id": "s1",
        "name": "ABC",
        "city": "Bangkok",
        "updated_hlc": "1700000000000-0-device",
        "deleted_hlc": null,
        "updated_by": "device-uuid"
      }
    }
  ]
}
```

Response:
- `remoteChanges` includes `row` for upserts.

## Add a new table
1) Add table to `worker/migrations/0002_<table>.sql` (or update init during dev).
2) Add entity columns to `ENTITY_COLUMNS` in `worker/src/sync.ts`.
# fare-workers
