# M03-2 durability soak — review record (TECH-005)

Date: 2026-12-01. Reviewer: cycle-run, read-only. Not a delegated auditor (`delegate_task` is not
available in this cron environment). PR #215, head reviewed `7eb3a6c`.

## Verdict

**ACCEPT**, with F1–F4 recorded as non-blocking follow-ups.

## What was actually verified

- Cycle A claims three webhooks with a throwaway worker id, then never acks; `runRecovery` returns
  `reclaimed_leases: 3` and the rows return to `pending`. A surviving dispatcher drives all three
  to `processed`; each inbox row ends `processed` exactly once; `tenant_quotas.used` stays at the
  limit (3) and a fourth consume is refused. A later redelivery is a no-op.
- Cycle B fails twice with `available_at` pushed forward; the row is not re-claimed while backing
  off (`claimed === 0`), then after expiry + `runRecovery` the production handler completes it with
  `attempts = 3` preserved.
- `verifyChain()` still passes after both cycles.

## Findings (non-blocking)

- F1: quota consumption and webhook receipt are separate statements in the fixture, so the test
  proves quota accounting under restart, not the atomic intent+quota create path (that path is
  covered by the server tests).
- F2: cycle A forces lease expiry explicitly instead of waiting; fresh-lease non-reclaim is covered
  only in `m03-orchestration.test.mjs`.
- F3: `drain()` caps at 50 polls and throws rather than hanging — acceptable, but the cap is
  arbitrary if a backoff slips in.
- F4: two consecutive full-suite runs aborted one worker each with SIGABRT on pre-existing files
  (`m03-2-http-webhook`, `m03-workflow`); both pass in isolation and the next full run was green.
  No branch-specific cause found.
