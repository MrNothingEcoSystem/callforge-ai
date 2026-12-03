# M09 §7B �� N2 guard-before-read ordering: independent review

- Branch `fix/m09-dcr-hardening`, reviewed head `4cfe74f` (PR #225, draft, stacked on #224)
- Reviewer: independent read-only session, detached worktree
  `/root/.hermes/cache/scratch/rv225-n2` at the exact SHA, no writes or git mutations
- Verdict: **ACCEPT** — no blocking finding, five non-blocking, one recommendable tune

## Scope

`tests/n2-guard-before-read.test.mjs`, the pin requested by N2 of
`management/M09_SIMULATE_BODY_N1_REVIEW.md`: an unauthenticated request carrying a body that
never completes must answer 401 without waiting for the bytes; an unauthenticated oversize
body must answer 401 rather than 413; an under-scoped caller must answer 403 pre-read; and a
control must show an authorized caller _does_ wait for its declared body.

## Empirical checks

1. Mutation test on `server.mjs`: both simulate handlers patched to `await readJsonBody(req)`
   above `guard()`, then `npx vitest run tests/n2-guard-before-read.test.mjs` →
   **3 failed | 1 passed (4)**, the three pins failing at the settle bound with
   "expected null not to be null"; the control survived. Restored from a pristine copy,
   `git status --porcelain` clean, rerun → **4 passed (4)**.
2. Control direction: an authorized caller receives nothing at the settle mark and 200/404
   only after `finish()`, so the harness cannot silently always-return-null.
3. Handles: every partial request is `destroy()`ed, the control drains its response,
   `server.shutdown()` in `afterAll`; the suite exits 0 with no vitest "prevents exit" warning.
4. No contradiction or duplication against `tests/n1-simulate-body.test.mjs` — N1 pins reader
   semantics, N2 pins ordering; N1's authenticated-413 and N2's unauthenticated-401 do not
   collide because N2's body is never completed.
5. Full suite `npx vitest run` at the SHA: 18 files, **191/191**, exit 0.

## Non-blocking findings

- **N1** The 300 ms settle bound could false-fail under event-loop starvation. Remediated at
  `4d3f09b` (bound raised to 1500 ms; suite 191/191, lint/tsc/prettier clean).
- **N2** Test 2 discriminates read-hoisting through the incomplete-body hang rather than a
  completed 401-vs-413 ordering; it does fail under the mutation, so the pin holds.
- **N3** `waitSettled()` never clears its `setTimeout` when the response wins — one stray
  300 ms timer per call, cosmetic.
- **N4** ~30 lines of server/token bootstrap are duplicated from the N1 file; a shared helper
  would reduce drift, optional.
- **N5** `req.on('error', () => {})` deliberately swallows transport errors and can mask a
  socket failure as a settle timeout; the assertions still catch it.

## Verdict

Test-only change, no production code touched, gate-clean. Fit to fold into the `#225` stack.
