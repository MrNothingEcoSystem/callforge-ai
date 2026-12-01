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

## Cycle 238 — M02 identity consolidated (PR #212), #211 closed

The OIDC verification commit set that was stacked on `tech-014-revision-retention` now lives on
#212, which is based on `main`; nothing in it depends on the policy stack, so M02 identity no
longer waits behind #197→#210. The duplicate cycle-236 ledger stream is gone; `#211` is closed as
superseded (code cherry-picked, SHAs preserved). 143/143, tsc/eslint/prettier clean, CI PASS on
`de42fc4` (run 46174158021). Verification is cycle-run (identical trees compared across the move),
not a delegated auditor — `delegate_task` is unavailable in this cron environment.

Open on M02, both decision-gated: SEC-001 step 2, real IdP issuance (owner pick, recommendation
WorkOS AuthKit, five sign-offs in `SEC001_IDP_DOSSIER.md`), and SEC-003 F3 fixture scoping
(global-with-note vs tenant column + migration).
Next engineering: with #212 consolidated and every M04/M05 item EXT-gated, the next unblocked code
is an M03 durability increment; otherwise stop and queue for the owner merge + IdP decision.
Owner merge note: #212 is now independent of the #193→#210 stack and can merge on its own.

## Cycle 239 — D-009 implemented (code)

`fix/sec003-f3-fixture-tenant-scoping` (base `47e0404`) adds migration 0013 (`tenant_id` nullable,
both partial unique indexes in the same migration per F1), `resolveConversationFixture` used by
both readers, and 9 scoping tests; suite 153/153, typecheck/lint/format clean. Next: independent
review of that branch. After it, M02 has only SEC-001 step 2 (owner IdP pick, 5 sign-offs) left.
