-- Issue #190 (follow-up R1 from PR #189 review): archival checkpoints.
--
-- Deleting the oldest audit rows makes verifyChain() report a break, because the
-- first surviving event's previous_hash no longer matches the genesis seed. A
-- checkpoint records the chain head at a known row position so a truncated range
-- can still be verified instead of silently trusted.
--
-- tenant_id NULL = checkpoint over the whole chain (used by full verify).
-- tenant_last_event_* scope the checkpoint to one tenant (used by scoped verify
-- and by archival policy per tenant); chain_head_* is the global anchor and is
-- what verifyChain() seeds from. Checkpoints are themselves hash-chained per
-- scope through previous_checkpoint_hash.
CREATE TABLE IF NOT EXISTS audit_checkpoints (
  id TEXT PRIMARY KEY,
  tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  chain_head_event_id TEXT NOT NULL,
  chain_head_hash TEXT NOT NULL,
  chain_head_rowid INTEGER NOT NULL,
  tenant_last_event_id TEXT NOT NULL,
  tenant_last_event_rowid INTEGER NOT NULL,
  tenant_event_count INTEGER NOT NULL DEFAULT 0,
  previous_checkpoint_hash TEXT NOT NULL,
  checkpoint_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_checkpoints_global
  ON audit_checkpoints(chain_head_rowid) WHERE tenant_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_audit_checkpoints_tenant
  ON audit_checkpoints(tenant_id, chain_head_rowid);
