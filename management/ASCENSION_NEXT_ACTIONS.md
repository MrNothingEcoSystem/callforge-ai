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

## Cycle 242 — TECH-002 bundle closed on PR #217, TECH-006 root-caused

`fix/tech-002-audit-followups` (`94fe9de`, draft PR #217) closes issues #2, #4, #5 and #6 and
fixes TECH-006 (better-sqlite3 11.x finalizer SIGABRT on Node 24; 12.11.1 is clean at 0/7 aborts).
Gates 113/113 x3, lint, typecheck, format, audit clean, CI `verify` PASS. Cycle-run review ACCEPT
(`management/M01_TECH002_REVIEW_RECORD.md`) with F1-F5 non-blocking.

Next, in priority order:

1. Independent review of #217, then the owner merge decision alongside #214/#215.
2. Owner: TECH-004 direction (C recommended vs A/B-only); step 1 stays migration 0004 `sequence_number` + seam.
3. Owner: M02 IdP pick for SEC-001 step 2 — still the hard gate on M02 acceptance and any exposure.

## Cycle 243 — independent review of #217 recorded (ACCEPT, no blocking finding)

`management/M01_TECH002_INDEPENDENT_REVIEW.md` — read-only pass at `082ac20`, CI PASS, 113/113 x4,
merge simulation against #215 docs-only. N2 (zeros-`previous_hash` anchor skipped on partial verify)
and N4 (duplicated hashed-field list) are the small follow-ups; neither blocks merge.

Next, in priority order:

1. Owner merge decision on #217, ordered against #215/#214 (no merge taken by the dispatcher).
2. N2/N4 in a small follow-up branch once #217 lands (before any `from_event_id` surface).
3. Owner: TECH-004 direction (C recommended vs A/B-only).
4. Owner: M02 IdP pick for SEC-001 step 2 — still the hard gate on M02 acceptance and exposure.

## Cycle 244 — N2/N4 follow-up on draft PR #219

`fix/audit-genesis-and-field-selector` (`bff1d91`, draft PR #219, stacked on #217) fixes the two #217
review findings worth doing before the `from_event_id` surface: the genesis skip is now gated on the
anchor having no predecessor (N2), and `log()`/`verifyChain()` share one `hashableEvent()` selector
(N4). Gates 115/115 x3, lint/typecheck/format/audit clean, CI `verify` PASS; pass review ACCEPT
(`management/M01_N2N4_FOLLOWUP_REVIEW.md`).

Next, in priority order:

1. Owner merge decision on #217, then #219 (retarget #219 to `main` once #217 lands).
2. Owner: TECH-004 direction; Owner: M02 IdP pick for SEC-001 step 2.
3. Then issue #8 (MCP surface) — N2 is now covered, so `from_event_id` can be exposed with a 4xx
   mapping for the unknown-anchor throw (N3).
4. Issue #190 archival checkpoints remain open (untouched by #219).

## Cycle 245 — issue #8 (MCP tool authorization) on draft PR #220

`fix/issue-8-mcp-tool-authz` (`1f47e38`, draft PR #220, stacked on #219) closes issue #8's tool-layer
items: tenant context is derived from a verified token, `TOOL_SCOPES` is enforced per tool, cross-tenant
calls fail 403, missing tokens fail closed 401, and legacy `cf_dev_` tokens need
`CALLFORGE_MCP_ALLOW_DEV_TOKEN=1`. Review caught one unscoped-audit read (optional `tenant_id` fell through
to a global query) — fixed in `1f47e38` with a test. Gates 124/124 x3, lint/typecheck/format/audit clean,
CI `verify` PASS at `ca7a0af`; read-only review ACCEPT (`management/M01_ISSUE8_TOOL_AUTHZ_REVIEW.md`).

Next, in priority order:

1. Owner merge decision, in order: #217, #219, then #220 (retarget #219 to `main` and #220 to `main`
   once its parent lands).
2. Audit chain: scope `verifyChain` per tenant (M09 §5 forbids cross-tenant verify) — the remaining
   audit-layer item from this work.
3. Then M09 step 1/2 (Streamable HTTP transport, discovery docs) once the token surface is merged.
4. Owner: TECH-004 direction; Owner: M02 IdP pick for SEC-001 step 2.
5. Issue #190 archival checkpoints remain open.

## Cycle 246 — tenant-scoped `verify_chain` (PR #221)

`fix/tenant-scoped-audit-verify` (`5cf807d`, draft PR #221, stacked on #220) closes the remaining
audit-layer item from issue #8: `verify_chain` verified the global chain inside a tenant-scoped page,
which M09 §5 forbids. `verifyChain(fromEventId, { tenantId })` now verifies only that tenant's rows,
seeding each row's expected predecessor from its true _global_ predecessor (links cross tenants),
rejecting foreign anchors, and keeping the genesis skip for genuine origins only.
`access_audit_log` passes its token-defaulted `tenant_id` so page and verify scope agree.
Gates 131/131 x3, lint/typecheck/format/audit clean, CI `verify` PASS (run 46672324678); read-only
review ACCEPT with F1-F3 non-blocking (`management/M01_TENANT_SCOPED_VERIFY_REVIEW.md`).

Next, in priority order:

1. Owner merge decision, in order: #217, #219, #220, then #221 (retarget each to `main` as its parent
   lands).
2. F1 follow-up is coupled to issue #190 archival checkpoints: a tenant's own row deletion is only
   visible in a neighbouring tenant's slice; checkpoints give deletion coverage per tenant.
3. Then M09 step 1/2 (Streamable HTTP transport, discovery docs) — token and verify surfaces merged.
4. Owner: TECH-004 direction; Owner: M02 IdP pick for SEC-001 step 2. Issue #190 still open.

## Cycle 247 — issue #190 archival checkpoints (draft PR #222)

`fix/audit-archival-checkpoints` (`1a8b2c6`, `c6454c6`; draft PR #222, stacked on #221) closes issue
#190 (follow-up R1 from the PR #189 review): a truncated chain now verifies from a persisted,
hash-chained checkpoint whose head equals the boundary `previous_hash`, instead of failing after the
oldest row is archived. Migration 0004 adds `audit_checkpoints` (global and per-tenant scope);
`verifyChain` reports `truncated` + `anchored_at_checkpoint`, still rejects a boundary resealed to the
genesis hash, and falls back to today's reported break when no intact checkpoint covers the boundary.
`audit_events` stays retention-protected — no automatic archival driver exists yet.
Gates 139/139 x3, lint/typecheck/format/audit clean, CI `verify` PASS (`b1a51de`, run 46680523469);
review ACCEPT with F1-F4 non-blocking (`management/M01_ARCHIVAL_CHECKPOINTS_REVIEW.md`).

Next, in priority order:

1. Owner merge decision, in order: #217, #219, #220, #221, then #222 (retarget each to `main` as its
   parent lands).
2. Owner: archival policy (retention window + who runs checkpointing) — F1 makes an automated driver
   depend on it. Until then checkpoints are manual.
3. Then M09 step 1/2 (Streamable HTTP transport, discovery docs) — token, verify and archival slices
   are now settled in drafts.
4. Owner: TECH-004 direction; Owner: M02 IdP pick for SEC-001 step 2.

## Cycle 248 — merge-queue survey (no code branch opened)

60 draft PRs are open and the 2026-11-09 merge graph listed only three of them; M09 "step 1/2" was
also stale next-action text (the transport already exists on #192). Surveyed the whole queue with
`git merge-tree` and recorded it in `management/MERGE_SEQUENCE_2026-12-01.md`: 59/59 branches merge
clean onto `origin/main`, 19 conflict in code files against the stack tip, five are duplicates of
newer branches (#189→#217, #191→#220, #218→#219, #193→#217, #213→#214), and migration number 0004 is
claimed by both #222 and #196 (0013 by #214). TECH-019 recorded.

Next, in priority order:

1. Owner: close the five superseded PRs (#189, #191, #218, #193, #213) — that removes the
   `audit.mjs`/`tools/index.mjs` triple-write before any merge.
2. Owner merge authorization in the recorded groups: A docs, B #217→#219→#220→#221→#222,
   C #212→#214, D #194/#215/#216, E #197…#210, F #192 after #220, G #196 last with the 0004
   renumber.
3. Owner: archival policy (#222 F1), TECH-004 direction (#216/#196), SEC-001 issuer for #212.
4. After #220 merges, rebase #192 onto the merged token surface and take the better-sqlite3 12 bump.

## Cycle 249 — M09 RFC 9728/8707 resource binding (stacked draft)

`fix/m09-rfc8707-resource` (`6335b8e`, draft PR #223, stacked on #222) adds the protected-resource metadata document, RFC 8707
`resource` on authorize with token `aud` bound to it, audience-set validation and RFC 6750 challenges;
suite 146/146 x3, gates clean. Behaviour only changes when `CALLFORGE_PUBLIC_URL` is set.

Next, in priority order:

1. Owner merge decision, in order: #217, #219, #220, #221, #222, then this branch (retarget each as its
   parent lands).
2. F1/F2 follow-up (normalize the asserted resource to its canonical origin+path before comparison
   and storage, so trailing slashes and host case stop 400ing), then DCR/CIMD (§7B) — the last unbuilt
   OAuth conformance item before the real IdP swap. Review: `management/M09_RFC8707_RESOURCE_REVIEW.md`
   (ACCEPT, F1-F3 non-blocking).
3. Owner: M02 IdP pick for SEC-001 step 2 (also fixes the `callforge` opaque issuer).
4. Owner: archival policy (#222 F1); TECH-004 direction.

## Cycle 250 — #223 review F1/F2/F3 remediated

Canonicalization of the asserted `resource` (lowercased origin + path, trailing slash collapsed,
query/fragment dropped) for both comparison and storage; the bare origin and non-http schemes still 400;
`resource` is echoed at authorize. Suite 149/149 x3, gates clean, `management/M09_RFC8707_RESOURCE_REVIEW.md`
carries the remediation record.

Next, in priority order:

1. Owner merge decision unchanged: #217, #219, #220, #221, #222, then #223, retargeting each as its
   parent lands.
2. DCR (§7B) — the last unbuilt OAuth conformance item; after it the branch is feature-complete short
   of the owner IdP pick. Also take the `WWW-Authenticate` origin derivation note only if DCR needs it.
3. Owner: M02 IdP pick for SEC-001 step 2 (fixes the opaque `callforge` issuer).
4. Owner: archival policy (#222 F1); TECH-004 direction.

## Cycle 251 — M09 §7B DCR (draft PR #224), review F1-F4 remediated

`fix/m09-dcr` (`b0bc2ee`, draft PR #224, stacked on #223) adds RFC 7591 `POST /oauth/register`
(redirect_uris 1-5, https or loopback http, no fragment; grant/response-type and auth-method
validation; scope subset; 201 metadata; per-client redirect+scope enforcement at authorize;
constant-time client secret at token; discovery `registration_endpoint`). Independent read-only
review returned CHANGES-REQUESTED on four blocking findings — loopback port matching (RFC 8252 §7.3),
missing `no-store`, missing `client_secret_expires_at`, and the `callforge-sim` default defeating the
whole feature — all fixed at `ef40b82`, suite 164/164 x3, gates clean. Record:
`management/M09_DCR_CLIENT_REGISTRATION_REVIEW.md` (F5-F20 non-blocking, open).

Next, in priority order:

1. Owner merge decision unchanged: #217, #219, #220, #221, #222, #223, then #224, retargeting each as
   its parent lands.
2. F5/F6/F7/F19 hardening (registry TTL+429, body cap, RFC 6749 error codes, non-burning client-auth
   failure) — one bounded branch. Then F8/F10/F11/F13/F14 conformance details.
3. RFC 7592 management endpoint + CIMD if the MCP client set needs update/delete; both need a decision
   on durability, since the registry is in-memory.
4. Owner: M02 IdP pick for SEC-001 step 2 (also settles whether this AS survives at all in prod).
5. Owner: archival policy (#222 F1); TECH-004 direction.

## Cycle 252 — DCR hardening (draft PR #225), review B1-B4 remediated

`fix/m09-dcr-hardening` (draft PR #225, stacked on #224) closes F5, F6, F7, F9, F12, F16, F17, F19
and F20 from the #224 review: 24 h registration TTL + lazy eviction with an `everRegistered` latch so
the F4 sim exemption cannot come back, per-source 100/60 s sliding window (429 + `Retry-After`,
opt-in `X-Forwarded-For` keying via `CALLFORGE_TRUST_PROXY`), 64 KB body cap, 2048-char redirect cap,
RFC 6749 §5.2 error codes with `no-store`, 400 on malformed JSON, empty grant/response-type arrays
rejected, dedupe before the 1-5 bound, 405 on the wrong method, rejected registrations audited.
Independent read-only review: CHANGES-REQUESTED at `d9d5a18` on four blockers (B1 sim re-exemption via
eviction, B2 authorize 500/hang, B3 proxy-blind limiter key, B4 unbounded window map), all fixed at
`96f00f6`; second pass ACCEPT, both residuals closed. Suite 178/178 x3, lint/tsc/format/audit clean.
Record: `management/M09_DCR_HARDENING_REVIEW.md`. Codex CLI remains unusable (expired token).

Next, in priority order:

1. Owner merge decision unchanged: #217, #219, #220, #221, #222, #223, #224, then #225.
2. Body buffering: accumulate `Buffer`s and decode once (multi-byte split can inflate the cap and
   corrupt non-ASCII `client_name`). Then F8/F10/F11/F13/F14/F15 and a 503 capacity test.
3. RFC 7592 management + CIMD + registry durability — all three need the durability decision first.
4. Owner: M02 IdP pick for SEC-001 step 2 (settles whether this AS survives at all in prod).
5. Owner: archival policy (#222 F1); TECH-004 direction; restore a working Codex login.

## Cycle 253 — DCR body cap byte-exactness + 503 back-off (`133f64a`)

`fix/m09-dcr-hardening` tip `46c0d9c` (PR #225, still draft, still stacked on #224) closes the
`readJsonBody` carry-over: chunks are buffered raw and decoded once, so a multi-byte character split
across TCP chunks no longer becomes U+FFFD, and the 64 KB cap now counts bytes received instead of
re-encoded string length. Buffered chunks are dropped once the body is known to be oversize. The
capacity 503 now carries `Retry-After: 60` (and `sendOAuthError` emits the header for 503 as well as 429) instead of inviting an immediate retry into a full registry; the cap is injectable so the 503
path has a test. Three regression tests, all failing on the parent commit; suite 181/181 x3, gates
clean, CI `verify` PASS run 46726176108; independent read-only review ACCEPT at the exact SHA with
N1-N4 non-blocking (`management/M09_DCR_BODY_CAP_REVIEW.md`).

Next, in priority order:

1. Owner merge decision unchanged: #217, #219, #220, #221, #222, #223, #224, then #225.
2. N1: the two `/api/simulate*` handlers still accumulate unbounded strings with the same per-chunk
   decode bug — route them through `readJsonBody`. Take it with F8/F10/F11/F13/F14/F15, then F18.
3. RFC 7592 management + CIMD + registry durability — all three still need the durability decision.
4. Owner: M02 IdP pick for SEC-001 step 2 (settles whether this AS survives at all in prod).
5. Owner: archival policy (#222 F1); TECH-004 direction; restore a working Codex login.

## Cycle 254 — N1 simulate body reader (`fd7f185`, N1-test `69b44ab`)

`fix/m09-dcr-hardening` `d3d914a` (PR #225, still draft, still stacked on #224) closes N1 from
`management/M09_DCR_BODY_CAP_REVIEW.md`: `handleSimulateCall`/`handleSimulateConversation` accumulated the
body as a string with no cap at all, so a multi-byte character split across TCP chunks still corrupted and
nothing bounded an authenticated simulate POST. Both now go through `readJsonBody` (64 KB → 413 with
`no-store`, raw chunk buffering, 400 on malformed JSON instead of the unhandled rejection that hung the
request, 400 instead of a `TypeError` 500 on a JSON `null` body); `guard()` still precedes the read. Six
tests, four failing on the parent; suite 187/187 x3, lint/tsc/format/audit clean. Independent read-only
review ACCEPT at `fd7f185` with N1-N4 non-blocking; N1 remediated at `69b44ab`
(`management/M09_SIMULATE_BODY_N1_REVIEW.md`).

Next, in priority order:

1. Owner merge decision unchanged: #217, #219, #220, #221, #222, #223, #224, then #225.
2. N2: pin guard-before-read ordering (unauthenticated request with a garbage body must answer 401 and not
   buffer). Then F8/F10/F11/F13/F14/F15/F18.
3. RFC 7592 management + CIMD + registry durability — all three need the durability decision.
4. Owner: M02 IdP pick for SEC-001 step 2 (settles whether this AS survives at all in prod).
5. Owner: archival policy (#222 F1); TECH-004 direction; restore a working Codex login.

## Cycle 255 — N2 guard-before-read pin (`4cfe74f`, N1-tune `4d3f09b`)

`fix/m09-dcr-hardening` `4d3f09b` (PR #225, draft, still stacked on #224) closes N2 from
`management/M09_SIMULATE_BODY_N1_REVIEW.md` with a test-only file, `tests/n2-guard-before-read.test.mjs`:
an unauthenticated request whose body never completes must answer 401 without waiting for the bytes, an
unauthenticated body over the 64 KB cap must answer 401 rather than 413, and an under-scoped caller must
answer 403 pre-read. A control test proves the harness sees the opposite: an authorized caller receives
nothing until its declared body lands. Hoisting `readJsonBody` above `guard()` in either handler fails
three of the four. Suite 191/191, lint/tsc/prettier/audit clean. Independent read-only review ACCEPT at
`4cfe74f` with five non-blocking findings; N1 (300 ms settle bound) tuned at `4d3f09b`
(`management/M09_SIMULATE_GUARD_ORDER_N2_REVIEW.md`). No production code changed.

Next, in priority order:

1. Owner merge decision unchanged: #217, #219, #220, #221, #222, #223, #224, then #225.
2. F8/F10/F11 (private-use scheme, URI normalisation, registered-scope default) are the next three
   code findings; F13/F14/F15/F18 after them.
3. RFC 7592 management + CIMD + registry durability — all three need the durability decision.
4. Owner: M02 IdP pick for SEC-001 step 2 (settles whether this AS survives at all in prod).
5. Owner: archival policy (#222 F1); TECH-004 direction; restore a working Codex login.

## Cycle 256 — F8/F10/F11 landed (`47dd34b`), reviewed, N1/N3 fixed (`36fc1a1`)

`fix/m09-dcr-hardening` (PR #225, draft, stacked on #224) now carries RFC 8252 §7.1 private-use
scheme redirects (reverse-DNS scheme required, authority component rejected), canonical redirect
storage so host case and default-port drift cannot break matching, rejection of a trailing empty
fragment with dedupe after canonicalisation, a private-use path that must be absolute, and F11's
registered-scope default with space-separated scope strings honoured. F8/F10/F11 tests fail 6/8 on
the parent. Cycle-run read-only review at `47dd34b`: ACCEPT, five non-blocking; N1 (empty scope
reported as a role error) and N3 (rootless `scheme:path` accepted because WHATWG URL parses it as a
host) fixed at `36fc1a1`. Suite 201/201 x3, lint/tsc/prettier/audit clean, CI `verify` PASS run 46892001223. Record: `management/M09_F8F10F11_REVIEW.md`.

Next, in priority order:

1. Owner merge decision unchanged: #217, #219, #220, #221, #222, #223, #224, then #225.
2. F13/F14/F15/F18 — the remaining DCR review findings; N2 (client registered without scope is
   uncapped) and N4 (userinfo retained in the stored URI) come with them.
3. RFC 7592 management + CIMD + registry durability — all three need the owner durability decision.
4. Owner: M02 IdP pick for SEC-001 step 2 (settles whether this AS survives at all in prod).
5. Owner: archival policy (#222 F1); TECH-004 direction; restore a working Codex login.
6. Toolchain note: `node24/` had been pruned from the scratch dir; re-provisioned (v24.23.0) this
   cycle. Re-check it before the gates every cycle.

## Cycle 257 — F13/F14/F15/N2/N4 landed (`94ba21f`), reviewed, docs `6f32368`

`fix/m09-dcr-hardening` (PR #225, draft, stacked on #224) closes the token-endpoint `redirect_uri`
binding (RFC 6749 §4.1.3 — the code carries the URI and exchange requires a match, without burning
the code), absolute discovery URLs (RFC 8414 §2, `CALLFORGE_PUBLIC_URL` or request origin), the
`CALLFORGE_DCR=off` switch with README coverage, userinfo stripping in stored URIs, and N2 recorded
as a decision with a pinning test. Four new tests fail on `36fc1a1`; suite 205/205 x3, lint/tsc/
prettier/audit clean, CI `verify` PASS run 47225076851 at `6f32368`. Live probes at the tip confirmed
every behaviour plus the unchanged sim path. Independent read-only review ACCEPT with two
non-blocking findings (token check ordering, `x-forwarded-proto` trust) in
`management/M09_F13_F14_F15_N2_N4_REVIEW.md`.

Next, in the priority order that now applies:

1. F18 — RFC 7592 management endpoint + secret hashing. Last open #224 finding; own cycle.
2. Owner merge decision unchanged: #217, #219, #220, #221, #222, #223, #224, then #225.
3. RFC 7592/CIMD/registry durability still want the owner durability decision.
4. Owner: M02 IdP pick for SEC-001 step 2 (settles whether this AS survives at all in prod).
5. Owner: archival policy (#222 F1); TECH-004 direction; restore a working Codex login.

## Cycle 258 — F18 RFC 7592 management + secret hashing (`60642ca`); DCR findings closed

`fix/m09-dcr-hardening` (PR #225, draft, stacked on #224) now carries the last open #224 finding:
`GET|PUT|DELETE /oauth/register/{client_id}` authenticated by an RFC 7592 `registration_access_token`
issued at registration, with client ids non-enumerable (401 `invalid_token` + Bearer challenge for
missing, wrong and unknown tokens, and a client secret is not accepted as a registration token),
immutable `client_id`, the shared redirect/scope rules so an update cannot widen them, and DELETE 204.
Secrets and tokens are verified against SHA-256 digests; plaintext survives only for the registration
response and the §3.1 read. Review found two blockers — an auth-method switch that lost the secret and
500'd the token endpoint (B1) and a code that outlived its deleted client (B2) — both fixed at
`60642ca`. Suite 215/215 x3, lint/tsc/prettier/audit clean, CI `verify` PASS run 47231047602; review
ACCEPT with R1-R4 non-blocking (`management/M09_F18_MGMT_REVIEW.md`).

`#224` F5-F20 are now all closed. Next, in priority order:

1. Owner merge decision unchanged: #217, #219, #220, #221, #222, #223, #224, then #225.
2. Owner: DCR registry durability — the register/management model is now feature-complete but the
   registry, tokens and digests are still in memory, so everything dies on restart (and RFC 7592 §3
   secret rotation/TTL extension, R3, waits on it). CIMD likewise depends on a durable client store.
3. R1 management rate limiting is independent of durability and can be taken alone.
4. Owner: M02 IdP pick for SEC-001 step 2 (settles whether this AS survives at all in prod).
5. Owner: archival policy (#222 F1); TECH-004 direction; restore a working Codex login.
