-- SEC-003 F3 / D-009: conversation fixtures become tenant-scoped with a global fallback.
--
-- tenant_id NULL means the built-in global default (the seeded rows). A row owned by a
-- tenant shadows the global row for the same (language, scenario); resolution is per pair.
-- Uniqueness is enforced per scope so duplicate inserts fail loudly instead of resolving
-- arbitrarily: the partial index on tenant_id IS NOT NULL is the tenant arm, and the
-- second partial index is the global arm (SQLite treats NULLs as distinct, so a plain
-- UNIQUE(tenant_id, language, scenario) alone would not constrain the global rows).
ALTER TABLE conversation_fixtures ADD COLUMN tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_conversation_fixtures_tenant_scope
  ON conversation_fixtures (tenant_id, language, scenario)
  WHERE tenant_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_conversation_fixtures_global_scope
  ON conversation_fixtures (language, scenario)
  WHERE tenant_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_conversation_fixtures_tenant ON conversation_fixtures (tenant_id);
