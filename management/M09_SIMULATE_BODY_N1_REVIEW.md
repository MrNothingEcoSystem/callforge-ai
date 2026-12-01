# Independent review — N1 `/simulate` body reader (`fd7f185`)

- Reviewer: separate read-only Hermes session in a detached worktree
  `/root/.hermes/cache/scratch/rv225-fd7f185`, no write access. Codex CLI still 401 (expired token).
- Scope: `fd7f185` against parent `2454ad1` — the N1 carry-over from
  `management/M09_DCR_BODY_CAP_REVIEW.md`: `handleSimulateCall` and
  `handleSimulateConversation` accumulated the body as a string with no cap and the per-chunk decode bug.
- Verified in the worktree at the exact SHA: 5/5 new tests green, eslint clean.

## Verdict: ACCEPT, no blocking finding

1. `guard()` still runs before the body read on both handlers (`:492`/`:502`, `:590`/`:596`), so an
   unauthenticated caller never makes the server buffer.
2. Error mapping is inherited intact: 413 carries `invalid_request` plus `no-store`/`no-cache`, malformed
   JSON is 400, and the old unhandled `JSON.parse` rejection (hung request) is gone.
3. Reuse is genuine — both handlers now call the single `readJsonBody` the OAuth routes use, including the
   `'{}'` empty-body default, rather than a parallel copy.
4. `body && typeof body === 'object' ? body : {}` collapses JSON `null` (and primitives) to `{}`, landing
   on the existing 400 "Missing required fields" path instead of a `TypeError` 500.
5. Oversize bodies free buffered chunks (`omitChunks`) and drop later `data` events, so the accumulator and
   socket are not pinned while the body drains.
6. Reviewer ran `vitest tests/n1-simulate-body.test.mjs` (5/5) and eslint (clean) at the SHA.

## Non-blocking findings

- **N1** No test covered the conversation-side 413, and the conversation 400 asserted no header. Fixed at
  `69b44ab` (both asserted; suite 187/187).
- **N2** Nothing pins the guard-before-read ordering: an unauthorized request carrying a garbage body must
  answer 401 without reading it. A regression that hoisted the read above `guard()` would still pass.
  Open — fold into the next simulate change.
- **N3** On a client abort, `req.on('error')` rejects into `sendOAuthError` against a possibly destroyed
  response. Node swallows this for `ServerResponse` and every existing POST route behaves the same.
- **N4** `Content-Type` is not validated on POST bodies — pre-existing, outside this diff.

Test rigor: reverting either handler to `for await` + `JSON.parse` fails 4 of the tests (U+FFFD, missing
413, hang instead of 400), so the set is discriminating apart from N1/N2.
