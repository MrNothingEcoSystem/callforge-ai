# TECH-004 Evaluation — Cycle-Run Read-Only Review

Date: 2026-12-01. Reviewer: dispatcher cycle run (read-only). Subject:
`management/M03_TECH004_POSTGRES_EVALUATION.md` + ledger updates on
`design/tech-004-postgres-evaluation` (PR #216). Not a merge or milestone acceptance.

## Verdict: ACCEPT (design deliverable), 3 factual findings, all fixed pre-merge

Checks performed: every cited `file:line` re-read against `28c9040`; dialect claims compared to
the merged code; "no SQLite JSON functions" grep; line-count arithmetic; the requirement table
against ASCENSION_MILESTONES/EXT-001..009.

Findings:

- F1 (factual, fixed): stated portability footprint "~1,450 lines" was unverified; actual sum of
  the named files is ~1,140.
- F2 (precision, fixed): quota claim ref was `quota.mjs:65-88` (header comment included); the
  function is 70-83.
- F3 (precision, fixed): step 1 said to add sequence columns to `audit_events` + `call_events`;
  `call_events.sequence_number` already exists (0001:66), only `audit_events` needs one.

Confirmed correct: `ORDER BY rowid` at audit.mjs:17/93/98 and stateMachine.mjs:119; PRAGMA
block store.mjs:49-52; `IS ?` outbox.mjs:20; scalar `MAX` quota.mjs:85; `VACUUM INTO`
scripts/backup.mjs:14; in-process dispatcher server.mjs:49-55,92; sync `db.transaction()`;
zero SQLite JSON-function calls; 14 files / 111 tests and 352 KB DB size.

Non-blocking observations: option A/B are not costed beyond "cheap"; the 3-5 session estimate
assumes a single session per async wrapper area and is not broken down. Both acceptable for a
decision document; owner decision remains the gate, not the review.
