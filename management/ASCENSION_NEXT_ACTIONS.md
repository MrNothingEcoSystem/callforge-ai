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

## Cycle 237 — SEC-003 F3 decision record (D-009), docs only

The only unblocked item left was a decision, so the cycle decided it rather than coding.
`management/SEC003_F3_FIXTURE_SCOPING_DECISION.md` + D-009: nullable `tenant_id` with a global
`NULL` fallback — tenant row shadows the default for the same language/scenario, no row anywhere
stays 404, tenant from the token only, `UNIQUE(tenant_id, language, scenario)` plus a partial
unique index for the global rows. Rejected "leave it global": the probe showed two tenants get a
byte-identical body, a fixture filed for A is served to B, and duplicate `(language, scenario)`
rows resolve arbitrarily because nothing constrains them. No code and no tests touched.

Next engineering: implement D-009 (migration 0013 + both read paths + override/fallback/404 and
duplicate-rejection tests, ~1 cycle; review F1 — the partial unique index must be in the same
migration as the column, never a follow-up), then M02 is left with only SEC-001 step 2 (owner, 5
sign-offs in `SEC001_IDP_DOSSIER.md`). Owner merge chain unchanged: #193 → #194 → #189 → #196 →
#191 → #192 → #195, then #197 → … → #210; #212 is independent. This docs branch is off `main`.
