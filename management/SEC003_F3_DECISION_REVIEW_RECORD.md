# SEC-003 F3 decision record — review

Reviewer: dispatcher cycle 237 (read-only, cycle-run; no delegated auditor)
Head reviewed: `cc1cd2c0cfd7a2aaf1e0682e1c286c4fc11a482c`
Verdict: **ACCEPT** — the decision is sound and every factual claim checks out. F1/F2 are
non-blocking additions.

## Claims re-verified against the tree

| Claim in the record                                                                     | Check                                       | Result                                                               |
| --------------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------- |
| `conversation_fixtures` has no tenant column                                            | `db/migrations/0001_baseline.sql:128-135`   | true — `id, language, scenario, turns, expected_outcome, created_at` |
| HTTP reader ignores the token tenant                                                    | `server.mjs:384` function, select at `:408` | true — `context` is only used for `guard()`                          |
| MCP tool has the same gap                                                               | `tools/index.mjs:501-508`                   | true — identical query, no tenant                                    |
| Comment asserts global data                                                             | `server.mjs:402-405`                        | true, verbatim                                                       |
| Seeds are customer-named                                                                | `store.mjs:70`                              | true — "Thank you for calling Dubai Dental Clinic"                   |
| Identical body across tenants / A-filed fixture served to B / 2 duplicate rows accepted | probe re-run on branch base                 | reproduced, 200/200/2                                                |
| No code or test file changed                                                            | `git diff --stat origin/main`               | true — 7 files, all `management/`                                    |

## Findings

- **F1 (non-blocking, precision):** rule 4's partial unique index is described as an addition;
  it also has to be added for the _existing_ two `NULL` rows, which are distinct pairs, so the
  index will build cleanly — but the implementing cycle must add it in the same migration or the
  duplicate ambiguity survives for global rows.
- **F2 (non-blocking, scope):** the record does not say what happens to fixtures a tenant already
  cannot name (there is no list route). `404` on an unknown pair is unchanged, so nothing regresses,
  but a list/CRUD surface is still uncontracted — correctly left to a dashboard increment.

## What the verdict does and does not mean

It accepts a _document_. Nothing about M02's status changes: SEC-001 step 2 (real IdP) is still
the production gate, and F3 is only closed as a decision until migration 0013 + tests land.
