# Issue #190 — archival checkpoints: cycle-run review record

Scope: `fix/audit-archival-checkpoints` (stacked on #221). Read-only review of the change, run by
the dispatcher cycle before commit.

## What the change does

- Migration `0004_audit_checkpoints.sql` adds `audit_checkpoints` (scope `tenant_id` or NULL for the
  whole chain, `chain_head_*` anchor, `tenant_last_event_*` + `tenant_event_count` for policy,
  `previous_checkpoint_hash`/`checkpoint_hash` chaining).
- `logger.checkpoint(tenantId)` persists a checkpoint at the current chain head; checkpoints hash-chain
  per scope so a checkpoint row cannot be edited without detection (`logger.verifyCheckpoints`).
- `verifyChain()` now seeds a truncated boundary from a **verifiable** checkpoint whose `chain_head_hash`
  equals the boundary's `previous_hash` and which sits before the boundary row. Result gains
  `truncated` + `anchored_at_checkpoint`. No anchor (or a broken checkpoint chain) falls back to the
  pre-#190 reported break, so nothing is silently trusted.
- A boundary row resealed to the genesis hash is still rejected because the seed is the checkpoint
  head, not `0`*64.

## Verdict: ACCEPT, no blocking finding

Gates: `pnpm test` 139/139 x3, `pnpm lint`, `pnpm typecheck`, `pnpm format:check`, `pnpm audit` (0).
Pre-fix discrimination: 5 of the 7 new tests fail without `audit.mjs` changes (truncated anchor,
tenant anchor, checkpoint scoping, reseal, global-only isolation).

## Non-blocking findings

- F1: a checkpoint only explains a boundary taken exactly at its head; archiving must checkpoint the
  boundary it is about to create. A checkpoint policy/driver is not built here (owner archival policy
  still open).
- F2: `audit_events` remains in `RETENTION_PROTECTED`; nothing is deleted automatically yet.
- F3: full verify with a checkpoint reports the archived range as trusted, not re-hashed — a checkpoint
  attests the range only if the checkpoint chain itself is intact, which `verifyCheckpoints` checks.
- F4: global checkpoints are never garbage-collected.
