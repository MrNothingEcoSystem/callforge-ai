# CALLFORGE OMEGA — TECH-004: Persistence Engine Evaluation (SQLite vs PostgreSQL)

Date: 2026-12-01. Status: evaluation complete, **decision requested from owner**.
Scope: M03 durable workflow persistence layer as merged at `28c9040` (M03-1 #9, M03-2 #20).
No engine change is proposed in this cycle; this is the design deliverable that TECH-004 asked for.

## 1. What the code actually does today

| Concern             | Implementation                                                                                  | Location                                                     |
| ------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Driver              | `better-sqlite3` 11.x, **synchronous** API, one module-level handle                             | `store.mjs:36-56`                                            |
| Concurrency posture | WAL + `busy_timeout=5000`, single writer by design                                              | `store.mjs:49-52`, `workflow/outbox.mjs:6`                   |
| Schema              | 3 forward-only SQL migrations, TEXT UUID PKs, CHECK constraints, UNIQUE dedup keys, FK cascades | `db/migrations/0001..0003`                                   |
| Migration runner    | SHA-256 checksum per file, one transaction per migration, drift is a hard failure               | `db/migrate.mjs:12-45`                                       |
| Atomicity units     | `db.transaction()` for state transition + outbox enqueue + audit insert                         | `workflow/stateMachine.mjs:61`, `workflow/dispatcher.mjs:32` |
| Claim path          | Single `UPDATE … RETURNING` with lease expiry                                                   | `workflow/outbox.mjs:37-52`, `workflow/quota.mjs:70-83`      |
| Audit chain head    | `SELECT event_hash … ORDER BY rowid DESC LIMIT 1`                                               | `audit.mjs:17`, `workflow/stateMachine.mjs:119`              |
| Backup / restore    | `VACUUM INTO`, integrity_check, copy-based restore                                              | `scripts/backup.mjs:12-45`                                   |
| Process model       | One Node process; dispatcher and HTTP server in the same process                                | `server.mjs:49-55`, `server.mjs:92`                          |

Measured this cycle (host, cold repo): full suite 14 files / 111 tests in ~1.0 s, DB 352 KB for
fixture-scale data. First-run after a six-hour quiet period aborted a vitest worker with SIGABRT
twice, then 3/3 clean runs — the known pre-existing worker flake recorded as F4 in
`M03_2_SOAK_REVIEW_RECORD.md`, not a regression of this branch.

## 2. Requirements and how they map

| Requirement                          | Source                             | SQLite fit today                             | Postgres fit                               |
| ------------------------------------ | ---------------------------------- | -------------------------------------------- | ------------------------------------------ |
| Atomic state change + outbox + audit | M03-1/M03-2 invariants             | Adequate: same-process transactions          | Adequate (needs async tx)                  |
| Lease claim / crash recovery         | TECH-005 soak                      | Adequate single-writer                       | Adequate with `FOR UPDATE SKIP LOCKED`     |
| Exactly-once webhook dedup           | `UNIQUE(provider,dedup_key)`       | Adequate                                     | Adequate                                   |
| Multi-worker / multi-instance        | Not yet built (M03-3)              | Possible but writer-serialised               | Native                                     |
| Concurrent quota consume             | `consumeQuota` guarded UPDATE      | Adequate — SQLite serialises writers         | Adequate                                   |
| Retention chunked deletes (500)      | `workflow/quota.mjs` retention map | Deletes block the only writer                | `DELETE … LIMIT` subquery, no global lock  |
| Audit chain ordering                 | `rowid`                            | Fragile: rowid is an implicit SQLite concept | Needs explicit `BIGSERIAL`/sequence column |
| Online backup                        | `VACUUM INTO`                      | Adequate, whole-file snapshot                | PITR / `pg_dump` / streaming replica       |
| Tenant isolation (RLS option)        | M02/M04                            | Application-level only                       | Native RLS, defence in depth               |
| Managed hosting, HA, failover        | EXT-004 target                     | Single node                                  | Managed offerings                          |

Drivers _toward_ Postgres are real but all sit at or after production hosting (M12): multiple
workers, retention over millions of rows, audit/retention split, RLS as a second isolation layer,
and HA. None of them is required for M04-M11 development.

## 3. Portability cost of the current layer

Every SQL touchpoint is synchronous; that, not SQL dialect, is the dominant cost. An adapter
means converting ~all of `store.mjs`, `workflow/*`, `audit.mjs` and their callers to `await`.
Concrete dialect work, itemised:

1. `datetime('now')` in every `DEFAULT` and backoff arithmetic (`datetime('now', '+N seconds')`)
   → `now()` / `now() + interval`, or bind timestamps from JS in both engines.
2. `ORDER BY rowid` for audit-chain head and range verification (`audit.mjs:17,93,98`).
   Postgres has **no rowid**: add `seq BIGSERIAL` (or per-tenant `sequence_number`) before any
   port; the test suite's chain verifier then becomes engine-neutral.
3. `VACUUM INTO` backup (`scripts/backup.mjs:14`) → `pg_dump`/PITR; restore path differs wholly.
4. Scalar `MAX(used - 1, 0)` (`workflow/quota.mjs:85`) → `GREATEST(...)`.
5. `WHERE tenant_id IS ?` (`workflow/outbox.mjs:20`) — relies on SQLite's `IS` NULL handling;
   in Postgres `IS DISTINCT FROM` is the faithful equivalent.
6. Dedup unique keys with NULL tenant: SQLite treats NULLs as distinct the same way PG < 15 does;
   PG 15+ `UNIQUE NULLS NOT DISTINCT` or a sentinel tenant id makes the intent explicit.
7. `PRAGMA journal_mode/synchronous/busy_timeout` (`store.mjs:49-52`) vanish; replace with pool
   settings, `statement_timeout`, and retry-on-40001 for serialisation failures.
8. `db.transaction()` semantics: better-sqlite3 rolls back on throw synchronously and forbids
   nesting; `pg` needs explicit `BEGIN/COMMIT/ROLLBACK` on a checked-out client, and the audit
   hash-chain lock (`audit.mjs:17` head read) needs `SELECT … FOR UPDATE` on a chain-head row.
9. Migration runner (`db/migrate.mjs`): DDL is transactional in PG, but the per-process runner
   must gain advisory locks so two instances cannot race the same migration; current design
   assumes a single writer.
10. `TEXT '{}'` JSON columns could become `jsonb` with GIN indexes — optional, and only after
    payload query shapes exist; no code today calls SQLite JSON functions.

Rough size: ~1,140 lines across `store.mjs`, `workflow/`, `audit.mjs`; the sync→async conversion
plus the two-impl conformance suite is a multi-session increment (estimate 3-5 focused sessions),
largest single piece being the async transaction wrapper and audit-lock ordering.

## 4. Options

**A. Stay SQLite/WAL, single process (status quo).** Zero port cost, fastest dev loop, strong for
M04-M11. Ceiling: one writer, no horizontal scale, whole-file backup, no RLS.
**B. SQLite with an explicit multi-process protocol.** Externalise dispatch into one dedicated
worker process; keep per-writer busy retries. Cheap (~1 session), buys separation of HTTP from
dispatch, still one writer and one host.
**C. Repository adapter + Postgres implementation, engine chosen by env.** Preserves SQLite for
tests/dev, adds PG for production. Cost as §3; needs the `rowid`/sequence work regardless.
**D. Straight cutover to Postgres now.** Discards the SQLite test story and blocks M04 work on
an async rewrite before any production driver exists.

## 5. Recommendation

Adopt **C, staged, with B as the bridge**, and do **not** switch engines this milestone:

1. Now (this milestone, cheap): introduce an engine-neutral `Persistence` interface at the
   call sites already using `getDatabase()`, and add an explicit `seq` column to
   `audit_events` (`call_events` already carries `sequence_number`) so no logic depends on
   `rowid`. Deliverable: schema migration 0004 + refactor with unchanged SQLite behaviour and the existing 111 tests green.
2. Before M05 provider wiring: run B — a single dedicated dispatcher process with its own DB
   handle, which also exercises the lease path under true process separation.
3. At the M12 pre-production gate: decide C's Postgres build on measured data (below). If
   EXT-004 lands on a managed single-node host and write volume stays low, A+B is a defensible
   production posture; Postgres is mandatory if any trigger fires.

**Decision triggers (any one):** more than one HTTP instance desired; sustained outbox backlog
under single-writer contention; retention deletes causing p95 write latency regression; a
second isolation layer required by UAE review (M04); HA/failover or read replicas required by
hosting (EXT-004).

Decision requested from owner: approve direction C (staged adapter + sequence columns), or
choose A/B-only for the M12 backlog. No engine code changes until that decision.

## 6. Risks

- Adapter built before the async need is real can become speculative scaffolding; mitigated by
  step 1 being behaviour-preserving and step 3 gated on triggers.
- Sequence-column backfill on existing audit rows must preserve chain order — migrate by
  `rowid` order once, verify `verifyChain` before and after, in one transaction.
- Postgres 40001 retries can duplicate dispatcher side effects if the handler is not idempotent;
  ack/consume are guarded today, sink handlers must stay idempotent.
- Dual-engine test matrices double CI time; only add a PG CI job when an implementation exists.

## 7. Out of scope / open questions

Not evaluated: managed PG vendor choice and cost, UAE data-residency constraints on backups
(EXT-002/EXT-004 inputs), connection pooling limits, and M09/M10 scale projections. These are
owner/external inputs, not code facts.
