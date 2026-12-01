# CALLFORGE OMEGA — Ascension Next Actions

Updated: 2026-11-09T04:25Z (cycle 1)

## Highest priority (supervisor-verified 2026-11-09T04:30Z)

M02 PR #7: independent audit ACCEPT WITH FOLLOW-UPS; SEC-002 + part of SEC-003 fixed in 65ff410 (73/73, CI PASS). Remaining before M02 can be accepted as production identity:

1. SEC-001: replace unauthenticated /oauth/authorize self-assertion with a real IdP / authenticated user step. Until then M02 is a simulation baseline and must not be network-exposed.
2. Non-blocking: scope re-derivation from role at token validation; conversation fixture scoping decision (currently documented global).
3. Owner merge decision on PR #7 (draft, unmerged).

## Next engineering

- M03-1 done on PR #9 (dec034e): migrations, outbox, state machine, webhook inbox, backup/restore. Next: independent review of PR #9, then M03-2 (dispatcher loop, quota counters).
- Issues #2, #4, #5, #6 (audit verifyChain, rowid ordering, node:crypto in tests, listen/close smoke) — bundle into one cleanup PR. Issue #8 (MCP surface) before M09.
- M04 research track (parallel): UAE requirements register with source/jurisdiction/effective-date/legal-review status.

## Gates needing owner

EXT-001..EXT-009 unchanged (see ASCENSION_BLOCKERS.md). No merge/deploy/live-call/paid action taken.

## Cycle 240 — TECH-005 soak landed

`verify/m03-2-durability-soak` (PR #215, `7eb3a6c`) proves two restart cycles: lease reclaim,
exactly-once effects, quota never over-consumed, backoff honored. Next: independent review of
#215, then the TECH-004 Postgres evaluation as the remaining unblocked M03 item. M02 still waits
on the owner IdP pick (SEC-001 step 2) and the #214 merge.

## Cycle 241 — TECH-004 evaluation delivered, owner decision requested

`management/M03_TECH004_POSTGRES_EVALUATION.md` (branch `design/tech-004-postgres-evaluation`):
10 concrete SQLite dialect hotspots itemised (`rowid` audit ordering, `datetime('now')`, `VACUUM
INTO`, `IS ?`, scalar `MAX`, sync transactions, migration locking), 3-5 session estimate for an
async adapter. Recommendation: option C staged — behaviour-preserving `Persistence` seam +
explicit `seq` columns now, single dedicated dispatcher process (option B) before M05, engine
switch gated on M12 triggers; no engine change this cycle.

Next, in priority order:

1. Owner: TECH-004 direction (C, or A/B-only) — then step 1 (migration 0004 `sequence_number`
   - seam refactor, SQLite behaviour unchanged, 111/111).
2. Owner: M02 IdP pick (SEC-001 step 2) and the #214/#215 merge decisions stay open.
3. TECH-002 issue bundle still unscheduled to a branch.
