# Independent review — M09 DCR body buffering + 503 back-off (`133f64a`)

- Reviewer: separate read-only pass, detached worktree `/root/.hermes/cache/scratch/rv225-133f64a`,
  no write access to the branch. Codex CLI still unusable (expired token).
- Scope: `133f64a` against parent `2454ad1` — `readJsonBody` buffer accumulation and the capacity 503.
- Verified in the worktree at the exact SHA: 16 test files, 181/181 green, `git status` clean.

## Verdict: ACCEPT, no blocking finding

Checked and confirmed:

1. Cap is enforced on received bytes (`chunk.length`), not on a re-encoded string, and is inclusive of
   exactly 65536 (test builds that exact body and asserts 201; 65537 asserts 413).
2. `chunks` is emptied on oversize, so a draining body cannot keep pinning memory; later `data` events
   return early and `end` stays silent because `tooLarge` gates it.
3. The single decode happens after `end`, so a multi-byte sequence split across chunks survives
   (regression test splits inside the first Arabic character and asserts the exact name back).
4. All three `readJsonBody` callers (register, authorize, token) map the rejection through
   `sendOAuthError`, so 413 keeps `no-store` and the `invalid_request` code.
5. `Retry-After` now accompanies 503 as well as 429 and is only emitted for those two statuses, so no
   other error grows a meaningless header.
6. `maxRegisteredClients` defaults to 500 and is only overridable from `createOAuthServer` options, so
   production behaviour is unchanged; `>=` semantics mean a 0 cap blocks everything, which is coherent.
7. Webhook receiver already accumulated `Buffer`s and is untouched by this change.

## Non-blocking findings

- **N1** `handleSimulateCall` and `handleSimulateConversation` still accumulate `body += chunk` with no
  cap at all, and so still carry the same multi-byte corruption. Both are behind auth + scope, so it is
  a lower-severity surface than `/oauth/*`, but routing them through `readJsonBody` (and thus the 64 KB
  cap) is the obvious follow-up and belongs with F10/F11.
- **N2** The rate-limit token is taken before the capacity check, so a caller hammering a full registry
  burns its 100/60 s budget while only ever seeing 503. Arguably correct (the work is still done), but
  worth a note if a real client ever needs to poll for capacity.
- **N3** `retry_after: 60` is a static value rather than one derived from the soonest `expires_at`.
  A derived hint would be more accurate once registrations have staggered TTLs; static is fine now.
- **N4** The 503 path is only reachable through the option, so the production default of 500 is still
  never exercised end-to-end — acceptable, since the arithmetic is a single `>=`.

## Gate evidence

- Suite 181/181 x3 on the branch; 181/181 once in the review worktree at `133f64a`.
- eslint 0 errors/0 warnings, tsc clean, prettier `--check` clean, `pnpm audit --prod` 0 findings.
- CI `M01 quality gates` PASS, run 46726176108 at `133f64a0837b6b0a426ab7091440e4d51c9395cf`.
