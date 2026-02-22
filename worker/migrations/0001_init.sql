-- worker/migrations/0001_init.sql
-- Core tables (changes log + meta for schema state) + example snapshot table schools.

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS changes (
  change_id  TEXT PRIMARY KEY,
  client_id  TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT NOT NULL,
  op         TEXT NOT NULL, -- upsert|delete
  hlc        TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS changes_created_idx ON changes(created_at, change_id);
CREATE INDEX IF NOT EXISTS changes_entity_idx ON changes(entity, entity_id);

CREATE TABLE IF NOT EXISTS schools (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  city        TEXT NULL,
  updated_hlc TEXT NOT NULL,
  deleted_hlc TEXT NULL,
  updated_by  TEXT NULL
);

CREATE INDEX IF NOT EXISTS schools_updated_idx ON schools(updated_hlc);
CREATE INDEX IF NOT EXISTS schools_deleted_idx ON schools(deleted_hlc);
