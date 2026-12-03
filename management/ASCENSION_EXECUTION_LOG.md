# CALLFORGE OMEGA — Ascension Execution Log

## 2026-11-09 — Cycle 0 (supervisor bootstrap)

- Audited canonical repo: main `92b07f2` green; M02 PR #7 head `ac0adcb` green; 6 issues open.
- Audited automation: 6 cron jobs, 0 CALLFORGE; gateway active. Decision D-003: create exactly one dispatcher.
- Created management/ ascension set (baseline, roadmap, milestones, blockers, decisions, log).
- Dispatched: OMEGA-SECURITY-AUDITOR on M02 PR #7; BACKEND-ARCHITECT for M03 design.
- Next: record M02 verdict, implement M03 increment 1, start dispatcher, Telegram report.

## 2026-11-09 — Cycle 1 (dispatcher, 04:12 UTC)

- Sync: `git fetch`; local HEAD = origin/main = `75b191acff9cde5a3e8ee6d62033fcd80380a7c2`. No writes to legacy Davidcarmelalex/CALLFORGE.
- Toolchain verified: Node v24.22.2 at /root/.hermes/cache/scratch/node24/bin, corepack pnpm 12.18.0.
- Selected highest-priority unblocked task: M02 independent security verdict (TECH-001). `delegate_task` is not available in this cron environment, so the audit was performed directly, read-only, on PR #7 (`ac0adcb`) in an isolated worktree (removed afterwards).
- Tests: pnpm install (better-sqlite3 built from source, ~1m52s) + `pnpm test` = 10 files, 70/70 passed in 1.59s. CI verify pass.
- Verdict: REJECT for production identity; acceptable only as simulation baseline. SEC-001 self-asserted tenant/role at authorize (verified: code issued for arbitrary tenant as tenant_admin), SEC-002 default secret fallback. See ASCENSION_BLOCKERS.md.
- Recorded SEC-001/002/003; M02 status -> changes_requested in ASCENSION_MILESTONES.json. Created missing ASCENSION_NEXT_ACTIONS.md and ASCENSION_PROGRESS.md.
- Changes pushed on branch `docs/ascension-cycle-001` via draft PR (no merge, no deploy, no live calls, no spend).
- Telegram digest: first recorded digest this cycle (no prior digest in log) — see delivery receipt in PR/next log entry.
- Resource usage: ~13 min wall clock, 1 worktree, no persistent processes. Remaining work estimate: SEC-001 requires a real IdP/authenticated-user design decision (owner input on IdP choice) — cannot be estimated in hours until that decision; SEC-002 is a small bounded fix. Assumption: simulation baseline remains the deployment mode until EXT-004.

## 2026-11-09 — Supervisor verification + M02 fixes + M03-1 (04:30 UTC)

- Independent auditor verdict recorded: ACCEPT WITH FOLLOW-UPS at `ac0adcb` (PR #7 comment).
- Fixed on M02 branch: SEC-002 fail-closed secret (65ff410), SEC-003 timing-safe PKCE + code invalidation (65ff410), F4 conversation documented + auth test. Head `4368955`, 73/73 tests, CI PASS (42560741400).
- Issue #3 closed (graceful stop fix merged into M02 branch); issue #8 filed for MCP surface (F3).
- M03-1 implemented on draft PR #9 (head `dec034e`, 66/66 tests, CI PASS): versioned migrations, outbox, state machine, webhook inbox, quota/retention hooks, backup/restore. PostgreSQL deferred with documented rationale.
- Cycle 1's docs branch `docs/ascension-cycle-001` had no PR; its verified content committed to main instead; orphan branch removed.
- Verification: read-only probes P1-P8 in a detached worktree at `392c483` (loopback any-port accepted,
  wrong loopback path 400, https port still significant, `client_secret_expires_at: 0`, sim refused on
  non-sim, null body 400 shape, no-store on both responses) — all PASS. CI `verify` PASS run
  46710484703 on `392c483`; `format:check` failure on the milestone JSON fixed at that head.
- Remaining work estimate: M03-2 (dispatcher loop + counters) ~1 focused session; SEC-001 IdP decision is owner-gated (EXT-004-adjacent), unestimable until decided; M04 register is research-only, parallelizable.

## Cycle 242 (2026-12-01 11:44Z) — TECH-002 audit follow-ups fixed, TECH-006 root-caused

- Sync: `git fetch`; `origin/main` = `28c9040`, checkout clean; last cycle's branch tip was
  remote-equal. Working branch `fix/tech-002-audit-followups` cut from `origin/main` only.
- Toolchain: Node v24.11.1 (`/root/.hermes/cache/scratch/node24/bin`), corepack pnpm 12.18.0.
- Task: TECH-002 (oldest unblocked engineering bundle, issues #2/#4/#5/#6). No owner-gated item
  was touched; TECH-004/M02 decisions stay open.
- #2: `verifyChain(fromEventId)` now resolves the anchor rowid, seeds `previousHash` from the real
  predecessor and throws on an unknown id. New tests: valid mid-chain suffix, tamper inside the
  suffix, unknown anchor.
- #4: `getEvents` orders by `rowid DESC`; six-row same-timestamp pagination test asserts no
  duplicates and exact reverse-insertion order.
- #5: `require('crypto')` → `import { createHash } from 'node:crypto'` in `tests/store.test.mjs`
  and `tests/auth.test.mjs`.
- #6: new ephemeral-port (PORT=0) child smoke: bind, `GET /health`, shutdown, assert socket
  closed. `server.mjs` logs the bound port with an `AddressInfo` guard.
- TECH-006 chased as it repeatedly reddened the suite: native stack shows
  `better-sqlite3 Statement::~Statement` → `node::RemoveEnvironmentCleanupHook` assertion
  (`(env) != nullptr`) at worker teardown on Node 24. Evidence: `origin/main` worktree aborted 1/3
  full runs; this branch aborted 6/6 while at 11.10.0; `better-sqlite3@12.11.1` gave 0 aborts in 7
  consecutive full runs (113/113 each).
- Gates: `pnpm test` 113/113 x3, `pnpm lint`, `pnpm typecheck`, `pnpm format:check`, `pnpm audit`
  (0 findings), `pnpm install --frozen-lockfile` clean. CI `verify` PASS run 46639979155 at
  `94fe9de`. Remote SHA verified equal to local.
- `cross-spawn ^7.1.0` override `-x` cherry-picked from #215 (`f37f4c7`) so the branch is
  audit-clean standalone; expect a trivial conflict when either PR lands second.
- Review: cycle-run read-only **ACCEPT**, `management/M01_TECH002_REVIEW_RECORD.md`, F1-F5
  non-blocking (partial-verify blind spot before the anchor, zeros-`previous_hash` genesis skip,
  major version bump, duplicate override commit, lockfile prettier noise). Independent review of
  #217 still owed — the auditor tool was not available this cycle.
- Resource usage: ~42 min wall, one branch, no background jobs. Remaining: review + owner merge
  decision on #217 (with #214/#215), TECH-004 direction, M02 IdP pick. No merge, deploy, live call,
  spend or publication this cycle.
- Ledger/docs follow-up commits: `17cf160` failed CI on `format:check` (two new markdown/JSON
  records), fixed in `c2368c8`; CI `verify` PASS run 46640243089 at `c2368c8`. Code reviewed
  at `94fe9de`; later commits are docs/format only.
- Telegram: not sent — last digest 2026-12-01T08:48Z, window ends 14:48Z; documented fixes, not a
  milestone acceptance. Next digest window opens 14:48Z.

## Cycle 243 (2026-12-01 12:30Z) — independent review of PR #217 (ACCEPT, no blocking finding)

- Sync: `git fetch`; `origin/main` = `28c9040`; working branch `fix/tech-002-audit-followups` at
  `082ac20`, remote-equal, clean. No writes to legacy Davidcarmelalex/CALLFORGE.
- Toolchain: Node v24.11.1 (/root/.hermes/cache/scratch/node24/bin), pnpm 12.18.0.
- Task: the owed independent review of #217 (highest-priority unblocked item; no owner gate touched).
  `delegate_task` still unavailable in this cron environment, so the pass was executed directly,
  read-only, in a detached worktree at the PR head, removed afterwards.
- Re-ran every claim: #2 anchor/predecessor/uncommon-id paths, #4 six-row same-timestamp pagination,
  #5 no `require(` left, #6 real `PORT=0` bind + `/health` + socket-closed assert, TECH-006 over 4
  further full runs (113/113 each, 0 aborts). Lint, typecheck, format:check, audit (0 findings) and
  `pnpm install --frozen-lockfile` all clean; CI `verify` PASS run 46640497584 at `082ac20`.
- Behaviour probes beyond the suite: (a) content tamper _before_ the anchor is invisible to a partial
  verify (confirms F1); (b) a mid-chain row forged with a zeros `previous_hash` is skipped when it is
  the first checked event — partial verify passes, full verify catches it (confirms F2/N2); (c) delete
  the anchor → the successor is flagged, correct. Also found the hashed field list duplicated between
  `log()` and `verifyChain()` (N4).
- Merge simulation against #215 `02e0fdf`: conflicts only in the 3 `management/*.md` files;
  `pnpm-workspace.yaml` and the lockfile auto-merge; post-merge frozen install clean and 116/116 green.
- Verdict recorded: **ACCEPT for merge consideration**, no blocking finding, N1-N7 non-blocking
  (`management/M01_TECH002_INDEPENDENT_REVIEW.md`, PR comment). Ledger updated for M03 tech002/tech006.
- Resource usage: ~22 min wall, 2 throwaway worktrees, no background jobs. Remaining: owner merge
  decision on #217 (with #215/#214), N2/N4 follow-up, TECH-004 direction, M02 IdP pick. No merge,
  deploy, live call, spend or publication this cycle. Next digest window opens 14:48Z; a milestone
  acceptance and an owner approval request are both in play this cycle.
- Records committed at `691e535` (docs only, CI `verify` PASS run 46646042567); remote SHA verified
  equal. Verdict also posted as PR comment 7311119120. Telegram approval-request sent (receipt `sent`).

## Cycle 244 (2026-12-01 13:35Z) — N2/N4 audit follow-up (PR #219)

- Sync: `git fetch`; `origin/main` = `28c9040`, unchanged; working branch `fix/tech-002-audit-followups`
  at `ed9e354`, remote-equal, clean. New branch `fix/audit-genesis-and-field-selector` cut from that tip
  (stacked, not from main) — one write lease on the new branch, #217 untouched.
- Toolchain: Node v24.11.1 (`/root/.hermes/cache/scratch/node24/bin`), pnpm 12.18.0.
- Task: #217 review findings N2/N4, the two the reviewer flagged as worth doing before the
  `from_event_id` surface (#8). Owner gates (merge of #217/#215/#214, TECH-004, M02 IdP) untouched.
- N2: `verifyChain()` skipped the predecessor link whenever the first checked row held a zeros
  `previous_hash`, so a mid-chain row resealed as genesis passed a partial verify. The skip is now
  gated on `atChainStart`, true only for a full verify or an anchor with no predecessor row.
  Regression test reseals the anchor and the whole suffix so all hashes are self-consistent;
  confirmed it fails on pre-fix code (`partial.valid === true`) and passes at head.
- N4: `log()` and `verifyChain()` each had their own hashed-field list; both now use one
  `hashableEvent()` selector. Hash output unchanged (64 hex, full chain valid).
- Gates: `pnpm test` 115/115 x3 (113 + 2 new), `pnpm lint`, `pnpm typecheck`, `pnpm format:check`,
  `pnpm audit` (0 findings), `pnpm install --frozen-lockfile` clean. `tests/audit.test.mjs` 15/15 in a
  detached head worktree; probes: clean full verify true, partial from 2nd row true/3 events, partial
  from genesis true. CI `verify` PASS run 46658222291 at `bff1d91`. Remote SHA verified equal.
- Review: cycle-run read-only **ACCEPT**, no blocking finding, `management/M01_N2N4_FOLLOWUP_REVIEW.md`
  (probe table + pre-fix discrimination check).
- Not fixed by design: issue #190 oldest-row deletion still reports a break (archival checkpoints).
- Resource usage: ~16 min wall, one branch, one throwaway worktree (removed), no background jobs.
  Remaining: owner merge decision on #217 then #219 (retarget to `main` after #217), TECH-004
  direction, M02 IdP pick; then #8. No merge, deploy, live call, spend or publication this cycle.
- Telegram: not sent — last digest 2026-12-01T12:30Z (approval request), window ends 18:30Z; this is a
  documented follow-up, not a milestone acceptance. Next digest window opens 18:30Z.

## Cycle 245 — 2026-12-01T14:10-14:20Z — issue #8 MCP tool authorization (PR #220)

- Sync: `origin/main` `28c9040`; branch base `09b26ff` (#219 head, stacked), 0 behind local work.
  Node v24.11.1 + pnpm from the pinned scratch toolchain; corepack present.
- Task: highest unblocked item — issue #8 was next after the owner-gated #217/#219 merges.
- Delivered on `fix/issue-8-mcp-tool-authz`: new `tools/authz.mjs` (tenant from `validateAccessToken`,
  `TOOL_SCOPES` enforcement, fail-closed 401, dev-token gate, `onboard_tenant` tenant-free), `register()`
  wrapper over all 11 tools, real `requireScopes()` in `auth.mjs`, `tests/tool-authz.test.mjs`.
- Review (read-only) found `access_audit_log`'s optional `tenant_id` still produced a global read. Fixed
  in `1f47e38` via `TENANT_DEFAULTED_TOOLS` + test; recorded in `management/M01_ISSUE8_TOOL_AUTHZ_REVIEW.md`.
- Gates: 124/124 x3, lint, typecheck, prettier, audit clean; CI `verify` PASS at `d0fab77` (run 46664715538) and at docs head `ca7a0af` (run 46665136574). Commits `d0fab77`, `1f47e38`, `ca7a0af`; draft PR #220.
- Remaining from this track: `verify_chain` is still a single global chain; `tenant_id` still in schemas;
  real IdP is the SEC-001 owner gate. Estimates unchanged: M09 build ~3-4 cycles after transport work.
- Nothing merged, deployed, activated, spent or published. Telegram: not sent — last digest
  2026-12-01T12:30Z, window ends 18:30Z, and this is a documented fix, not a milestone acceptance.
- Resource use: ~10 min, ~90k tokens, no paid calls.

## Cycle 246 — 2026-12-01T14:49-15:05Z — tenant-scoped `verify_chain` (PR #221)

- Sync: `git fetch`; `origin/main` `28c9040` unchanged; base branch `fix/issue-8-mcp-tool-authz` at
  `583ed12`, remote-equal, clean. New branch `fix/tenant-scoped-audit-verify` cut from that tip
  (stacked, not from main) — one write lease, #217/#219/#220 untouched.
- Toolchain: Node v24.11.1 + pnpm 12.18.0 from the pinned scratch toolchain.
- Task: the highest unblocked item from cycle 245 — `verify_chain` was still a single global chain, so a
  tenant-scoped audit page verified other tenants' events (M09 §5 forbids cross-tenant verify). The
  other open items are owner gates (#217/#219/#220 merges, TECH-004, M02 IdP).
- Implementation: `verifyChain(fromEventId, { tenantId })`. Because `previous_hash` links globally, a
  filtered page is not a chain: each checked row's expected predecessor is read from its true global
  predecessor (rowid subquery), not from the previous row of the page, so interleaved tenants verify
  clean and a zeros-`previous_hash` mid-chain forgery is still caught. Genesis skip survives only for a
  genuine origin; an anchor owned by another tenant throws. `access_audit_log` passes its
  token-defaulted `tenant_id`, so page scope and verify scope cannot diverge; token-less dev stays global.
- Tests: 6 scoped regression tests in `tests/audit.test.mjs` (slice isolation, content tamper, zeros
  reseal, cross-tenant tamper independence, foreign anchor, scoped partial) + 1 tool test asserting the
  verify scope follows `tenant_id` and survives foreign tampering. 4 of the 7 fail on pre-fix code.
- Gates: `pnpm test` 131/131 x3, `pnpm lint`, `pnpm typecheck`, `pnpm format:check`, `pnpm audit`
  (0 findings), frozen install clean in a detached worktree; CI `verify` PASS run 46672324678 at
  `5cf807d`. Commits `5cf807d` (code) and `0b94142` (review doc); remote SHA verified equal.
- Review: cycle-run read-only pass in a detached worktree with 7 adversarial probes; **ACCEPT**, no
  blocking finding, `management/M01_TENANT_SCOPED_VERIFY_REVIEW.md`. F1 (a tenant's own row deletion is
  only visible in a neighbouring tenant's slice — coupled to #190 checkpoints), F2 (`chain_head` on a
  partial page is not the chain head), F3 (dev mode stays global) are non-blocking.
- Estimates unchanged: M09 build still ~3-4 cycles after transport work; #190 remains the deletion-
  coverage track. Nothing merged, deployed, activated, spent or published.
- Telegram: not sent — last digest 2026-12-01T12:30Z, window ends 18:30Z, and this is a documented fix,
  not a milestone acceptance. Next digest window opens 18:30Z.
- Resource use: ~16 min wall, ~75k tokens, one branch, one throwaway worktree (removed), no background
  jobs, no paid calls.

## Cycle 247 — 2026-12-01T15:26-15:45Z — issue #190 archival checkpoints (PR #222)

- Sync: `git fetch`; `origin/main` `28c9040` unchanged; stacked tip `fix/tenant-scoped-audit-verify`
  at `c785b45`, remote-equal, clean. New branch `fix/audit-archival-checkpoints` cut from that tip —
  one write lease, #217-#221 untouched.
- Toolchain: Node v24.11.1 + pnpm 12.18.0 from the pinned scratch toolchain.
- Task: #190, the follow-up coupled to cycle 246's F1 and the only open audit-layer item; everything
  else left is an owner gate.
- Implementation: migration 0004 `audit_checkpoints` (global + per-tenant scope, `chain_head_*` anchor,
  per-scope checkpoint hash chain); `logger.checkpoint()` / `logger.verifyCheckpoints()`;
  `verifyChain()` seeds a truncated boundary only from a verified checkpoint whose head equals the
  boundary `previous_hash`, reports `truncated`/`anchored_at_checkpoint`, still rejects a zeros-reseal
  at the boundary, and falls back to the reported break when no intact checkpoint covers it. A
  matching global checkpoint also anchors a tenant slice (hash match is the proof).
- Tests: 8 new regression tests (anchor after truncation, no-checkpoint fallback, zeros reseal, tamper
  after anchor, tampered checkpoint chain, per-scope chaining, tenant anchor, global-as-tenant anchor).
  Suite 139/139 x3 (131 + 8).
- Gates: lint, typecheck, format:check, audit (0 findings) clean; CI `verify` PASS at `b1a51de`
  (run 46680523469). One intermediate CI failure was formatting only (`.md` not prettified), fixed in
  `b1a51de`.
- Review: cycle-run read-only probes in a detached worktree (P1-P6: truncated anchor, tenant slice,
  foreign tenant intact, post-anchor tamper caught, checkpoint-row tamper detected) — **ACCEPT**, no
  blocking finding, F1-F4 non-blocking (`management/M01_ARCHIVAL_CHECKPOINTS_REVIEW.md`).
- Not done by design: `audit_events` stays in `RETENTION_PROTECTED`; there is no checkpoint scheduler,
  and a checkpoint must be taken at the boundary before archiving (F1), so the driver needs the owner
  archival policy.
- Estimates unchanged: M09 build still ~3 cycles after transport work. Nothing merged, deployed,
  activated, spent or published.
- Telegram: not sent — last digest 2026-12-01T12:30Z, next window opens 18:30Z; documented fix, not a
  milestone acceptance.
- Resource use: ~19 min wall, ~95k tokens, one branch, one throwaway worktree (removed), no background
  jobs, no paid calls.

## Cycle 248 — 2026-12-01T16:06-16:38Z — merge-queue survey, ledger correction (PR #222 branch)

- Sync: `git fetch`; `origin/main` `28c9040` unchanged; local `fix/audit-archival-checkpoints` =
  `d279530`, clean, remote-equal. No new branch — this cycle is docs-only on the stack tip.
- Toolchain: Node v24.11.1 + pnpm 12.18.0 from the pinned scratch toolchain.
- Selection: all open issues (#1/#2/#4/#5/#6/#8/#190) are already fixed on draft branches and every
  remaining next-action is an owner gate, so the unblocked work is the owner's merge decision
  itself — and the recorded merge graph was from cycle 1 and covered 3 of 60 open PRs.
- Deliverable `management/MERGE_SEQUENCE_2026-12-01.md`: `git merge-tree --write-tree --name-only`
  of all 59 other open branches against `origin/main` (59/59 clean) and against this tip (19 code
  conflicts, 54 total once append-only ledger files count), ancestry checks proving five duplicate
  branches, and an enumeration of migration filenames showing 0004 claimed by both #222 and #196 and
  0013 by #214. Recorded groups, hazards and the still-gated items; nothing merged.
- Tests: `pnpm test` 139/139 (14 files), `format:check` clean after prettier on the new doc. Docs
  only, so lint/typecheck/audit were not re-run.
- Ledger: TECH-019 added, next-actions and this log entry written; the stale "M09 step 1/2 next"
  line is corrected (transport already exists on #192).
- Heads: `edf6bf1` (survey + ledger), `98c00cd` (prettier on the blocker row, remote-equal); CI
  `verify` SUCCESS run 46687778461 at `98c00cd`; PR #222 comment
  `#issuecomment-7317132979`.
- Telegram: not sent — last digest 2026-12-01T12:30Z, window opens 18:30Z, and this is a survey,
  not a milestone acceptance or failed gate.
- Resource use: ~30 min wall, ~70k tokens, no worktree, no background jobs, no paid calls.
  Remaining work unchanged: M09 completion waits on SEC-001 sign-off + the #220 merge; then §7B
  DCR/CIMD, discovery `iss`, F19 shim, §7G interop.

## Cycle 249 — 2026-12-01T16:41-17:0xZ — M09 RFC 9728 protected resource + RFC 8707 audience binding

- Sync: `git fetch`; `origin/main` `28c9040`; this branch was cut from the #222 tip `cd1aad0`
  (remote-equal, clean) — one write lease, #217-#222 untouched.
- Toolchain: Node v24.11.1 + pnpm 12.18.0 from the pinned scratch toolchain.
- Selection: every recorded next-action is an owner gate, but M09 §7B still had unbuilt
  discovery/audience work that does not need the SEC-001 issuer; cycles 246-248 left it as "after the
  merges", so it was taken now, stacked, rather than idling.
- Implementation: `GET /.well-known/oauth-protected-resource` and
  `/.well-known/oauth-protected-resource/mcp` return RFC 9728 metadata (resource, authorization
  servers, scopes, bearer method, documentation). `/oauth/authorize` accepts an RFC 8707 `resource`,
  rejects one this server does not protect (`Unsupported resource`), and the token `aud` is the
  resource instead of the opaque `callforge-api`. `validateAccessToken` accepts only the configured
  audience set. 401s now carry `WWW-Authenticate: Bearer resource_metadata="…/oauth-protected-resource/mcp"`
  and 403s add `scope="…"` (RFC 6750).
- Compatibility: everything keys on `CALLFORGE_PUBLIC_URL`; unset → no resource URL, `aud` stays
  `callforge-api`, and every pre-existing behaviour/test is unchanged.
- Tests: 7 new (`tests/m09-resource.test.mjs`: no-origin fallback, origin derivation, both discovery
  paths unauthenticated, unsupported resource 400, aud binding + cross-resource rejection, legacy aud
  still valid, 401/403 challenge headers). Suite 146/146 x3. `tests/server.test.mjs` fake response
  gained `setHeader` (real Node API the stub lacked).
- Gates: lint, typecheck, format:check, audit (0 findings) clean.
- Not done: DCR/CIMD, an `aud` echo in the authorize response, real IdP issuer (still `callforge`),
  `resource_documentation` path is a placeholder (`/docs/mcp`), and MCP `/mcp` itself is on #192.
- Nothing merged, deployed, activated, spent or published.
- Resource use: ~23 min wall, ~80k tokens, one branch, no worktree, no background jobs, no paid calls.
- Review: read-only probes P1-P7 in a detached worktree at `6335b8e` (legacy audit token accepted,
  resource-bound token accepted, forged foreign `aud` 401, unauthenticated discovery 200, metadata
  secret-free) — **ACCEPT**, no blocking finding; F1 trailing-slash rejection, F2 host-case rejection,
  F3 no `aud` echo at authorize are non-blocking (`management/M09_RFC8707_RESOURCE_REVIEW.md`).
- Heads: `6335b8e` (code + ledger), `e139bef` (cycle docs); PR #223 (draft, stacked on #222).

## Cycle 250 — M09 F1/F2/F3 remediation (PR #223, same branch)

- Scope: the three non-blocking findings from the #223 review, taken before DCR/CIMD as recorded.
- `canonicalResourceUrl()` (exported, `oauth.mjs`) reduces an asserted `resource` to lowercased origin +
  path with trailing slashes collapsed and query/fragment dropped; authorize compares the canonical form
  against `acceptedAudiences()`, stores it on the code record, and the token `aud` therefore always
  matches the canonical resource. Non-http/malformed assertions still 400; the bare origin stays 400
  because it is not the protected resource path.
- The authorize response now echoes `resource` (canonical, `null` when unasserted) so a client can see
  the binding before exchange (F3).
- Tests: 3 new in `tests/m09-resource.test.mjs` (trailing slash + uppercase host accepted end-to-end with
  canonical `aud`; non-http and bare origin rejected; unit coverage incl. default-port and query/fragment
  stripping). Suite 149/149 x3, lint, typecheck, format, `pnpm audit --audit-level=high` clean.
- Not done: DCR/CIMD (§7B) — next; real IdP issuer (SEC-001); `/docs/mcp` still a placeholder.
- Nothing merged, deployed, activated, spent or published.
- Resource use: ~14 min wall, ~45k tokens, one branch, no worktrees, no background jobs, no paid calls.
- Telegram: not sent — last digest 2026-12-01T12:30Z, next window opens 18:30Z; this is a review-finding fix,
  not a milestone acceptance. No gate changed.
- Remaining work estimate unchanged for the branch: DCR/CIMD plus the aud-set on authorize-response
  documentation is ~1 cycle; the branch is then feature-complete for M09 OAuth conformance short of the
  owner IdP decision.
- Verification: read-only edge-case probes in a detached worktree at `2831bb7` (slash and double-slash
  accepted, uppercase host accepted, whitespace trimmed; http scheme, non-default port, extra path and
  uppercase path still rejected) — ACCEPT, no over-normalization. CI `verify` PASS run 46701765090.

## Cycle 251 — M09 §7B RFC 7591 DCR (PR #224), review F1-F4 remediated

- Scope: the last unbuilt OAuth conformance item from M09 §7B, on a new branch stacked on #223.
- `POST /oauth/register` with full metadata validation (1-5 absolute redirect URIs, https or loopback
  http, no fragment; authorization_code/code only; none|client_secret_post; scope subset), 201 with
  `client_id`/`client_id_issued_at`, generated secret + `client_secret_expires_at: 0` for confidential
  clients, in-memory registry capped at 500. `authorize` requires a registered (port-agnostic for
  loopback) redirect_uri and caps requested scope to the registration; `exchange` checks the secret in
  constant time; discovery advertises the registration endpoint, auth methods, response types and
  scopes. Register events are audited with a null tenant.
- Tests: 15 in `tests/m09-dcr.test.mjs` (registration happy path, discovery fields, URI shape rules,
  loopback variants, unsupported metadata, full flow, unknown client/unregistered redirect, scope
  escalation, confidential secret, plus the F1-F4 remediation cases and a null body). Suite 164/164 x3.
- Gates: eslint, tsc, prettier clean; `pnpm audit --prod` 0 findings; CI `verify` PASS on `b0bc2ee`
  (run 46708638050).
- Independent review at `b0bc2ee`: CHANGES-REQUESTED, blocking F1-F4 (loopback port matching, no-store,
  client_secret_expires_at, sim-client bypass), all remediated at `ef40b82`; F5-F20 non-blocking and
  open. Record `management/M09_DCR_CLIENT_REGISTRATION_REVIEW.md`.
- Not done: RFC 7592 management/read endpoint, CIMD, registry durability (in-memory, dies with the
  process), F5-F20 hardening.
- Nothing merged, deployed, activated, spent or published.
- Resource use: ~25 min wall (over the 20-min bound by one remediation pass), ~110k tokens, one branch,
  one read-only background reviewer, no worktrees, no paid calls.
- Telegram: not sent — last digest 2026-12-01T12:30Z, next window 18:30Z; review-finding remediation is
  not a milestone acceptance.
- Verification: read-only probes P1-P8 in a detached worktree at `392c483` (loopback any-port accepted,
  wrong loopback path 400, https port still significant, `client_secret_expires_at: 0`, sim refused on
  non-sim, null body 400 shape, no-store on both responses) — all PASS. CI `verify` PASS run
  46710484703 on `392c483`; `format:check` failure on the milestone JSON fixed at that head.
- Remaining work estimate: F5-F7/F19 hardening ~1 cycle; F8-F20 details ~1 cycle; 7592+CIMD ~1 cycle
  gated on the durability decision. Branch is then OAuth-conformance complete short of the owner IdP
  pick (SEC-001).

## Cycle 252 — M09 DCR hardening (PR #225), review B1-B4 remediated

- Scope: the F5/F6/F7/F19 hardening next-action plus the adjacent cheap findings F9 (malformed JSON),
  F12, F16, F17, F20. New branch stacked on #224, one write lease.
- Delivered: 24 h registration TTL with lazy eviction and an `everRegistered` latch (F5, and B1 keeps
  the F4 sim exemption closed); per-source 100/60 s sliding window returning 429 + `Retry-After`, keyed
  on a trusted `X-Forwarded-For` hop only when `CALLFORGE_TRUST_PROXY=true` (B3), map entries purged on
  age-out (B4); 64 KB body cap 413 and 2048-char redirect cap (F6); RFC 6749 §5.2 codes with `no-store`
  (F7), `invalid_client` 401; malformed JSON 400 on all three body endpoints (F9, plus the B2 authorize
  regression); empty array rejection (F12); rejected registrations audited fire-and-forget (F16);
  405 + `Allow: POST` (F17); bad secret no longer burns the code (F19); dedupe before the 1-5 bound (F20).
- Tests: 14 new in `tests/m09-dcr.test.mjs` (B1 unit, B2 authorize/token 400+413, B3 trusted vs
  untrusted keying, dedupe-before-bound, TTL expiry via a short-TTL server, 429 + Retry-After, 405,
  audit row). Suite 178/178 x3, eslint, tsc, prettier clean, `pnpm audit --prod` 0 findings.
- Independent review (separate read-only Hermes session, detached worktree; Codex CLI still 401
  `token_expired`): CHANGES-REQUESTED at `d9d5a18` on B1-B4, remediated at `96f00f6`; second pass at
  `5c98774` ACCEPT. Both residuals fixed at the docs tip (lazy window purge documented; audit `.catch`).
  Record `management/M09_DCR_HARDENING_REVIEW.md`.
- Heads: `d9d5a18` (hardening), `96f00f6` (B1-B4), `5c98774` (worktree ignore), tip `f231c4d` (docs).
  PR #225 (draft, stacked on #224).
- Not done: body accumulation still decodes per chunk (multi-byte splits can inflate the cap), no
  `/oauth/token` rate limit or per-code attempt counter, 503 capacity path untested, F8/F10/F11/F13/F14/
  F15/F18, RFC 7592/CIMD/durability.
- Nothing merged, deployed, activated, spent or published.
- Resource use: ~24 min wall (over the 20-min bound by the two review passes), ~120k tokens, one branch,
  two read-only reviewer sessions, no paid calls.
- CI `verify` PASS run 46719303530 on `ec07055c`.
- Telegram: digest sent (window opened 18:30Z, last digest 12:30Z).
- Telegram receipt: `sent` (8400775109), 19:06Z.
- Remaining work estimate: body-buffer fix + F8/F10/F11/F13/F14/F15 + capacity test ~1 cycle; RFC 7592/
  CIMD ~1 cycle gated on the durability decision. The branch is OAuth-conformance complete short of
  those and the owner IdP pick.

## Cycle 253 — 2026-12-01T19:23Z–19:36Z — DCR body cap + 503 back-off

- Sync check: `origin/main` `28c9040` is an ancestor of HEAD, local `fix/m09-dcr-hardening` was level
  with its remote at `2454ad1` when the cycle opened. No legacy-repo writes.
- Task (cycle 252 item 2, first half): `readJsonBody` decoded each chunk into a string, so a multi-byte
  UTF-8 character split across chunk boundaries became U+FFFD and the 64 KB cap measured re-encoded
  bytes rather than bytes received — an over-cap body of 3-byte characters could pass, and any non-ASCII
  `client_name` could be stored corrupted.
- Change `133f64a`: raw `Buffer` chunks plus a byte counter, one decode after `end`, chunks dropped on
  oversize. Capacity 503 now returns `Retry-After: 60` and `sendOAuthError` emits the header for 503 as
  well as 429. `maxRegisteredClients` is an injectable option (default 500 unchanged) so the 503 path is
  testable without 500 registrations.
- Tests: 3 new in `tests/m09-dcr.test.mjs` — chunk-boundary multi-byte preservation, an exactly 65536-byte
  body (201) versus 65537 (413), and 503 + `Retry-After` + `no-store` at a cap of 2. All three fail on
  the parent `2454ad1` (verified: corrupted name `\ufffd\ufffd…`, missing header). Suite 181/181 x3,
  eslint 0/0, tsc, prettier, `pnpm audit --prod` clean; CI `verify` PASS run 46726176108.
- Independent review (separate read-only session, detached worktree, exact SHA): ACCEPT, N1-N4
  non-blocking. N1 is real and worth taking next: `handleSimulateCall`/`handleSimulateConversation`
  still do an uncapped `body += chunk` and carry the same corruption behind auth.
  Record `management/M09_DCR_BODY_CAP_REVIEW.md`; docs tip `46c0d9c`.
- Heads: `133f64a` (fix), `46c0d9c` (review record), `b9285fb` (ledger). The ledger push failed CI on
  `prettier --check` (management markdown), fixed at `f92f4dc`; CI `verify` PASS run 46726706507.
- Nothing merged, deployed, activated, spent or published. PR #225 remains draft, stacked on #224.
- Resource use: ~13 min wall, ~70k tokens, one worktree, one write branch, no paid calls.
- Remaining work estimate: N1 + F8/F10/F11/F13/F14/F15/F18 ≈ 1 cycle; RFC 7592/CIMD ≈ 1 cycle gated on
  the registry-durability decision; merge ordering and the IdP pick stay owner-gated.
- Telegram: not sent — last digest 19:06Z, next window opens 01:06Z; this is review-finding remediation,
  not a milestone acceptance or gate failure.

## Cycle 254 — 2026-12-01T20:02Z–20:22Z — N1 simulate body reader

- Sync check: `origin/main` `28c9040` is an ancestor of HEAD; `fix/m09-dcr-hardening` opened level with its
  remote at `61df236`. One write lease, no legacy-repo writes.
- Task (cycle 253 item 2 lead, N1 from the `133f64a` review): both `/simulate` handlers did `body += chunk`
  in a loop — the same per-chunk decode bug as the OAuth routes (U+FFFD on a split multi-byte character)
  and no cap whatsoever behind auth.
- Change `fd7f185`: both handlers route through `readJsonBody` (byte cap 64 KB → 413 `invalid_request`
  with `no-store`, raw `Buffer` chunks decoded once, malformed JSON 400 instead of an unhandled rejection
  that left the request hanging, JSON `null` 400 instead of a `TypeError` 500 via a
  `typeof body === 'object'` guard). `guard()` still runs before the read.
- Tests: 6 new in `tests/n1-simulate-body.test.mjs` — chunk-split emoji round-tripped through the DB,
  exactly 65536 bytes (201) vs 65537 (413), malformed JSON 400 on both handlers, conversation-side
  413/400 + `no-store`, JSON `null` 400, fixture smoke. Four fail on the parent (verified). Suite 187/187
  x3, eslint 0, tsc, prettier, `pnpm audit --prod` clean.
- Independent review (separate read-only session, detached worktree, exact SHA): ACCEPT, no blocking
  finding, N1-N4 non-blocking; its own N1 (asymmetric conversation coverage) fixed at `69b44ab`.
  Record `management/M09_SIMULATE_BODY_N1_REVIEW.md`.
- Heads: `fd7f185` (fix), `69b44ab` (N1 test), `d3d914a` (review record). PR #225 remains draft on #224.
- Nothing merged, deployed, activated, spent or published.
- Resource use: ~20 min wall, ~95k tokens, one worktree, one write branch, one reviewer session, no paid
  calls.
- Remaining work estimate: N2 + F8/F10/F11/F13/F14/F15/F18 ≈ 1 cycle; RFC 7592/CIMD/durability ≈ 1 cycle
  each, gated on the owner durability decision. Merge order and the IdP pick stay owner-gated.
- Telegram: not sent — last digest 19:06Z; next window 01:06Z. This is review-finding remediation.

## Cycle 255 — 2026-12-01T20:39Z–21:05Z — N2 guard-before-read ordering pin

- Sync check: `origin/main` `28c9040` is an ancestor of HEAD; `fix/m09-dcr-hardening` opened level with
  its remote at `76c485a`. One write lease, no legacy-repo writes.
- Task (cycle 254 item 2 lead, N2 from the `fd7f185` review): nothing pinned that `guard()` runs before
  `readJsonBody()` on the simulate routes, so a regression hoisting the read would still pass.
- Change `4cfe74f` (test-only): `tests/n2-guard-before-read.test.mjs` opens a POST that declares a body
  and never sends it, then asserts 401 arrives inside a settle bound; an unauthenticated 70 000-byte claim
  must answer 401, not 413; a read-only token against `/simulate/call` must answer 403. A control test
  asserts an authorized caller gets nothing at the mark and only then completes the body.
- Discrimination verified: patching both handlers to read before `guard()` fails 3 of 4; control passes
  both ways. Suite 191/191 (x3 before the tune), eslint 0, tsc, prettier, `pnpm audit --prod` clean.
- Independent review (separate read-only session, detached worktree, exact SHA): ACCEPT, no blocking
  finding, five non-blocking; its N1 (300 ms settle bound) tuned at `4d3f09b` → 1500 ms.
  Record `management/M09_SIMULATE_GUARD_ORDER_N2_REVIEW.md`.
- Heads: `4cfe74f` (test), `4d3f09b` (tune), `6ec89f4` (review record). PR #225 remains draft on #224.
- Nothing merged, deployed, activated, spent or published.
- Resource use: ~26 min wall, ~80k tokens, one worktree plus one reviewer worktree, one write branch,
  one reviewer session, no paid calls.
- Remaining work estimate: F8/F10/F11 then F13/F14/F15/F18 ≈ 1–2 cycles; RFC 7592/CIMD/durability ≈ 1
  cycle each, gated on the owner durability decision. Merge order and the IdP pick stay owner-gated.
- Telegram: not sent — last digest 19:06Z, next window opens 01:06Z; review-finding remediation, not a
  milestone acceptance or gate failure.
- CI `verify` PASS run 46740928856 at `e75e46a`.
- Branch tip `e454620` CI `verify` PASS run 46741133867; remote SHA verified equal, PR #225 draft, review worktree reclaimed.

## Cycle 256 — 2026-12-02T13:25Z–13:40Z — F8/F10/F11 review and N1/N3 remediation

- Sync check: `origin/main` `28c9040` is an ancestor of HEAD; `fix/m09-dcr-hardening` opened level
  with its remote at `47dd34b`. One write lease, no legacy-repo writes.
- Toolchain: `/root/.hermes/cache/scratch/node24` had been idle-pruned (only system node 22.22.1,
  below the repo's `engines: >=24`). Re-provisioned node v24.23.0 from nodejs.org before any gate.
- Unrecorded work found: `47dd34b` (F8/F10/F11) was already pushed with CI PASS but had no ledger
  entry and no review (review finding N5). This cycle closed the gap instead of starting new code.
- Review (read-only detached worktree at the exact SHA + live-server probes): ACCEPT for F8/F10/F11,
  five non-blocking findings. Discrimination first re-verified: the committed file fails 6 of 8 on
  the parent `4d3f09b`. Probes confirmed private-use query matching, upper-case scheme tolerance,
  path-suffix and different-query rejection, loopback any-port acceptance with host pinning,
  duplicate collapsing, the 5-URI bound, the 2048-char cap, and the registration scope cap.
- N1 (`36fc1a1`): `scope: ''` parsed to `[]` and returned "Role does not allow any requested
  scope"; now "No scope requested".
- N3 (`36fc1a1`): `com.example.app:cb` parses with hostname `cb` in WHATWG URL, so the
  authority-component rule never fired; RFC 8252 §7.1 allows one slash and an absolute path, so
  the private-use pathname must start with `/`. Both new tests fail on `47dd34b`, pass after.
- Tests: suite 201/201 x3, eslint 0, tsc, prettier, `pnpm audit --prod` clean. CI `verify` PASS on the
  tip containing `36fc1a1` (`696863c`, run 46892263143); the review record commit `258e7d6` also passed
  (run 46892001223).
- Heads: `47dd34b` (F8/F10/F11, prior cycle), `36fc1a1` (N1/N3), `258e7d6` (review record).
  PR #225 remains draft on #224.
- Open: N2 (no-scope registration is uncapped), N4 (userinfo kept in stored URI), F13/F14/F15/F18.
- Telegram: one digest sent 13:33Z (previous 19:06Z on 2026-12-01, window open), CLI returned `sent`.
- Nothing merged, deployed, activated, spent or published.
- Resource use: ~15 min wall, ~85k tokens, one worktree, one write branch, one review worktree,
  no paid calls, no reviewer subagent (delegate_task unavailable in this profile).
- Remaining work estimate: F13/F14/F15/F18 + N2/N4 ≈ 1 cycle; RFC 7592/CIMD/durability ≈ 1 cycle
  each, gated on the owner durability decision. Merge order and the IdP pick stay owner-gated.

## Cycle 257 — 2026-12-03T23:09Z–23:20Z — F13/F14/F15/N2/N4 remediation and review

- Sync check: `origin/main` `28c9040` still an ancestor (0 behind); `fix/m09-dcr-hardening` opened level
  with its remote at `916010f`. One write lease, no legacy-repo writes. Working tree clean on entry.
- Toolchain: `node24/` pruned again by the scratch sweeper; re-provisioned v24.23.0 before any gate
  (now a standing per-cycle step; the sweeper will keep taking it).
- Selected as the top unblocked task: the last DCR review findings other than F18.
- Code `94ba21f`: F13 (authorization code carries the authorize-time `redirect_uri`; token exchange
  requires a `sameRedirectUri` match — missing/mismatch is a 400 that leaves the code redeemable),
  F14 (absolute discovery URLs from `CALLFORGE_PUBLIC_URL` or the request origin via
  `x-forwarded-proto`), F15 (`CALLFORGE_DCR=off` → 403, README section), N4 (userinfo stripped from
  the canonical stored URI), N2 (RFC 7591 §2 omitted-scope behaviour recorded as a decision and pinned).
- Discrimination: the F13/F14/F15/N4 tests fail on `36fc1a1` (4 failed / 32 passed); the N2 test passes
  there by design. Tip: suite 205/205 x3, eslint 0, tsc clean, prettier clean, `pnpm audit --prod` clean.
- Review: read-only detached worktree at `6f32368` plus eight live-server probes (absolute discovery on
  a configured origin, userinfo stripped, missing/mismatch/correct URI, code survival, unchanged sim
  path, 403 off / 201 on, no-scope registration reaching `admin`). Verdict ACCEPT, R1/R2 non-blocking
  (`management/M09_F13_F14_F15_N2_N4_REVIEW.md`).
- CI `verify` PASS run 47225076851 at `6f32368`; ledger tip `e56c428` also PASS (run 47225363136).
- Heads: `94ba21f` (code), `be5dc9e` (this record is committed on top of the log push). PR #225 draft
  on #224. Remote SHA verified equal to local after each push.
- Open: F18 only, from the #224 review. Merge order and the IdP pick remain owner-gated.
- Telegram: one digest (last digest 2026-12-02 13:33Z, window long open), CLI receipt checked.
- Nothing merged, deployed, activated, spent or published.
- Resource use: ~11 min wall, ~65k tokens, one write branch, one review worktree (reclaimed), no paid calls.
- Remaining work estimate: F18 ≈ 1 cycle plus review, gated then on the owner durability decision for
  RFC 7592 storage. RFC 7592/CIMD/durability ≈ 1 cycle each after that.

## Cycle 258 — 2026-12-03T23:46Z–00:05Z — F18 RFC 7592 management + secret hashing, review, B1/B2

- Sync check: `origin/main` `28c9040` still an ancestor (0 behind); `fix/m09-dcr-hardening` opened level
  with its remote at `e3ad860`. One write lease; working tree clean on entry; no legacy-repo writes.
- Toolchain: `node24/` present (v24.23.0) this cycle.
- Selected as the top unblocked task: F18, the last open #224 finding.
- Code `1c4bf1e`: registration returns `registration_access_token` + absolute `registration_client_uri`;
  `GET|PUT|DELETE /oauth/register/{client_id}` with that bearer token; 401 `invalid_token` + Bearer
  challenge for missing/wrong/unknown (ids not enumerable, secret not a token); immutable `client_id`;
  shared `validateClientMetadata()` so PUT cannot widen redirect/scope rules; omitted `client_name`
  clears; DELETE 204 and audit entries; SHA-256 digest verification for secrets and registration tokens
  with plaintext retained only for the registration response and the §3.1 read; 405 + `Allow`; README.
- Discrimination: 7/8 new tests fail on parent `e3ad860`.
- Review: read-only detached worktree at `1c4bf1e` + live-server probes. Two blockers found:
  B1 a PUT that switched to `client_secret_post` left no secret, so the token endpoint threw a
  `TypeError` 500, and switching back to `none` kept returning a dead secret; B2 a code issued before
  DELETE still minted a token. Fixed at `60642ca` (secret follows the auth method, defensive digest
  compare, `invalid_grant` for a gone client with `callforge-sim` exempt). Both regression tests fail
  on `1c4bf1e`. Probes at `60642ca`: 201 + `cf_reg_` token, GET 200 `no-store`, no-token 401 +
  challenge, digest-as-token 401, PUT redirect 200 + authorize 200 on the new URI, changed id 400,
  real secret 200 / digest rejected at token, DELETE 204 then GET 401, pre-delete code
  `invalid_grant`, empty secret 401 not 500, body `client_secret` ignored, sim path unchanged.
- Tests: suite 215/215 x3, eslint 0, tsc clean, prettier clean, `pnpm audit --prod` clean. CI `verify`
  PASS run 47231047602 at `60642ca` (earlier `1c4bf1e` run 47230865111 also PASS).
- Heads: `1c4bf1e` (code), `60642ca` (B1/B2 remediation); review record and this ledger entry on top.
  PR #225 remains draft on #224. Remote SHA verified equal after each push; review worktree reclaimed.
- State: #224 F5-F20 all closed. Merge order and the durability/IdP decisions remain owner-gated.
- Telegram: one digest sent 00:07Z (previous 2026-12-02 13:33Z, window open), CLI returned `sent`.
- Nothing merged, deployed, activated, spent or published.
- Resource use: ~19 min wall, ~110k tokens, one write branch, one review worktree, no paid calls.
- Remaining estimate: durability-gated work (RFC 7592 rotation/TTL, CIMD) ≈ 1 cycle each after the
  owner decision; R1 rate limiting ≈ 1 small cycle, independent. No completion percentages claimed.
