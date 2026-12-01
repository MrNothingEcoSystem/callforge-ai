# TECH-002 / TECH-006 cycle-run review record

- Date: 2026-12-01 (cycle 242)
- PR: #217 `fix/tech-002-audit-followups`, head `94fe9de`, draft, MERGEABLE
- Reviewer: cycle-run read-only pass (no independent auditor tool available this cycle — independent review of #217 still owed)
- CI: `verify` PASS, run 46639979155

## Verdict

ACCEPT for merge consideration, no blocking finding. Non-blocking observations below.

## Reviewed against issues #2, #4, #5, #6 and TECH-006

| Item                | Assessment                                                                                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| #2 partial verify   | Anchor rowid resolved explicitly, predecessor hash seeds `previousHash`, unknown id throws. Genesis start still falls back to the zeros anchor; `verifyChain(first.id)` test covers it. Correct. |
| #4 pagination order | `rowid DESC` matches append order and the verify ordering. Six-row same-timestamp test asserts full coverage and exact reverse order. Correct.                                                   |
| #5 node:crypto      | Both `require('crypto')` call sites converted; no `require` left in tests.                                                                                                                       |
| #6 listen smoke     | Real bind on `PORT=0`, `/health` round trip, shutdown, `listening === false` assert. `boundPort` guard is typecheck-safe.                                                                        |
| TECH-006            | Root cause identified with native stack (`better-sqlite3` `Statement::~Statement` → `RemoveEnvironmentCleanupHook` assertion). Baseline 1/3 vs branch 6/6 at 11.10.0, 0/7 at 12.11.1.            |

## Findings (non-blocking)

- F1: A partial verify starting mid-chain cannot see a break that sits _before_ the anchor — inherent to partial verification; worth stating in the `access_audit_log` docs when the tool exposes `from_event_id`.
- F2: The genesis-skip branch keys off `events[0].previous_hash === '0'.repeat(64)`; with a predecessor seeded, a mid-chain row carrying a zeros `previous_hash` would be skipped rather than flagged. Only reachable on a corrupt chain, and the row hash check still runs.
- F3: `better-sqlite3` 11→12 is a major bump. No API in use changed (prepare/exec/pragma/transaction), 113 tests green, audit clean; Node `>=24` engines already declared.
- F4: `cross-spawn` override is a `-x` cherry-pick of `f37f4c7` from #215, so #215 and #217 will conflict trivially on `pnpm-workspace.yaml`/lock at merge time. Whichever lands second just keeps the override.
- F5: `pnpm-lock.yaml` diff is dominated by prettier rewrapping; semantic changes are the better-sqlite3 resolution and the override only.

## Gate evidence (Node 24.11.1, pnpm 12.18.0)

`pnpm test` 113/113 on three consecutive runs (0 aborts), `pnpm lint`, `pnpm typecheck`, `pnpm format:check`, `pnpm audit` (0 vulnerabilities), `pnpm install --frozen-lockfile` up to date.
