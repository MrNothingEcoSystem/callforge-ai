# N2/N4 follow-up review record (PR #219)

- Date: 2026-12-01 (cycle 244), read-only pass in a detached worktree at the PR head
- PR: #219 `fix/audit-genesis-and-field-selector`, head `bff1d91`, draft, stacked on `fix/tech-002-audit-followups`
- CI at head: `verify` PASS, run 46658222291
- Scope: the two findings from the #217 review judged worth doing before `from_event_id` (#8) ships

## Verdict

**ACCEPT for merge consideration.** Both findings are addressed and the change is behaviour-preserving
outside the forged-anchor case.

## Re-verification

| Item                               | Result                                                                                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| N2 regression test vs pre-fix code | Fails on pre-fix (`partial.valid === true`), passes at head — the test discriminates, it is not vacuous                                      |
| N2 mechanism                       | `atChainStart` is only true for a full verify or an anchor with no predecessor row; a mid-chain anchor always gets its real predecessor hash |
| N2 suffix reseal                   | Test reseals anchor **and** every following event, so only the predecessor link can catch the forgery                                        |
| N4                                 | One `hashableEvent()` selector used by both `log()` and `verifyChain()`; hash output unchanged (64 hex chars, full chain still valid)        |
| Behaviour probes                   | clean full verify `true`; partial from 2nd row `true`/3 events; partial from genesis `true`; no spurious break introduced                    |
| Own suite                          | `tests/audit.test.mjs` 15/15 at head, eslint clean                                                                                           |

## Notes (non-blocking)

- Issue #190 (oldest-row deletion) is untouched by design: a full verify still reports a break at the new
  oldest row. Archival checkpoints remain the fix.
- `hashableEvent()` parses `payload` only when it is a string, so the same selector works for the
  pre-insert object in `log()` and the DB row in `verifyChain()`.

## Recommendation

Merge behind #217. Retarget the base to `main` once #217 lands.
