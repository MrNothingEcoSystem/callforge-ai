# CALLFORGE OMEGA — Merge Queue Survey (2026-12-01)

Status: **survey only, nothing merged.** Supersedes the 2026-11-09 `MERGE_SEQUENCE.md` graph
(that file listed #7/#9/#11 only; 60 draft PRs are now open). Every step still needs the owner's
explicit authorization, and each step still needs the branch's own acceptance gate.

## Method (reproducible)

- `git merge-tree --write-tree --name-only origin/main <branch>` for all 59 open branches
  (excluding this one, #222): **59/59 merge clean onto `origin/main` today.** No branch is stale
  against main; nothing needs a rebase to be mergeable.
- Same probe of every branch against the audit-stack tip (`fix/audit-archival-checkpoints`,
  local `d279530`): 19 branches conflict, and only in code files — `audit.mjs`,
  `tools/index.mjs`, `tests/m03-workflow.test.mjs` — plus the append-only ledger files under
  `management/` (every branch conflicts there by construction; see §4).
- Migration filenames across all open branches were enumerated for number collisions (§3).

## 1. Duplicate / superseded branches — close instead of merging

Verified by ancestry (`git merge-base --is-ancestor`), none is an ancestor of its replacement;
so these are parallel sightings of the same work and _do_ collide on code files.

| Close                                   | Superseded by | Evidence                                                                                                                                                                                                                |
| --------------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #189 `cleanup/issues-2-4-5-6`           | #217          | #217 closes the same issues #2/#4/#5/#6 and additionally pins better-sqlite3 12.11.1; conflicts with #217 in `audit.mjs`                                                                                                |
| #191 `mcp-tool-tenant-auth`             | #220          | same issue #8 fix, but #220 adds `TOOL_SCOPES` enforcement, fail-closed 401 and the dev-token gate that #191 lacked; different authz module (`tools/authz.mjs` vs `tools/toolAuth.mjs`), conflicts in `tools/index.mjs` |
| #218 `tech-002-n2-n4-verify-hardening`  | #219          | same N2/N4 findings, #219 has the review record and the shared `hashableEvent()` selector; conflicts in `audit.mjs` + `tests/audit.test.mjs`                                                                            |
| #193 `fix/tech-009-sqlite-worker-abort` | #217          | #217 already pins `^12.11.1` (verified in `package.json` on that head); #193 conflicts with #217 in `audit.mjs` and `tools/index.mjs` — merge one, not both                                                             |
| #213 `docs/sec003-f3-fixture-scoping`   | #214          | D-009 decision text shipped inside #214, which already contains #212 but not #213                                                                                                                                       |

Keeping #193 would also strand M09: `m09-streamable-http` still pins `better-sqlite3` `^11.0.0`,
so it must take the bump from #217 when it rebases (§3, H3).

## 2. Mergeable order for the surviving queue

Group A (docs-only, any order, merge first so the ledger records each later merge):
#175–#189 cycle docs, #195, #188/#187 cycle docs.

Group B (M01 audit integrity — a stack, strict order): **#217 → #219 → #220 → #221 → #222.**
Each is based on its predecessor; merging out of order forces a rebase of everything above.

Group C (M02 identity — a stack): **#212 → #214.** #214 is stacked on #212.

Group D (M03 durability, order free): #194, #215, #216. #216 and #215 conflict only on
`pnpm-lock.yaml`; re-lock after whichever lands second.

Group E (M04/M05 gate + dial sink — one 13-deep stack, strict order):
**#197 → #198 → #199 → #200 → #201 → #202 → #203 → #204 → #205 → #206 → #208 → #209 → #210.**
Verified ancestry chain; every member conflicts with the audit stack only in
`tests/m03-workflow.test.mjs`.

Group F (M09 transport): **#192**, after #220 (its `tools/index.mjs` authz seam belongs on the
merged token surface). Conflicts with the audit stack in `audit.mjs` and `tools/index.mjs`; expect
a real resolution, not a textual one.

Group G (TECH-004 hedge): **#196** last of the code PRs — it renumbers against migration 0004 (§3).

## 3. Migration numbering collisions (real, ship-blocking if ignored)

| Number | Branch                                  | File                                                                                                  |
| ------ | --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 0004   | #222 (`fix/audit-archival-checkpoints`) | `db/migrations/0004_audit_checkpoints.sql`                                                            |
| 0004   | #196 (`tech-004-audit-seq-hedge`)       | `db/migrations/0004_audit_seq.sql`, `0005_audit_seq_notnull.sql`                                      |
| 0013   | #214                                    | `db/migrations/0013_conversation_fixture_tenant_scope.sql` — assumes 0005–0012 from the Group E chain |

Whichever of #222/#196 lands first keeps 0004; the other renumbers to 0014 (and #196's second file
to 0015). #214 must land after Group E or be renumbered to the next free number — with 0013 it is
only correct once 0005–0012 exist. The runner keys on the version number, so a duplicate number is
a silent skip, not an error.

## 4. Ledger conflicts

`management/ASCENSION_*.md` and `ASCENSION_MILESTONES.json` are append-then-edit files touched by
every branch. Every merge will conflict there regardless of order. Resolution policy used by the
dispatcher so far: keep the union of both sides, newest cycle last. This is textual and safe, but it
is why 54/59 branches "conflict" on the tip and why the count is not a signal of code risk.

## 5. Hazard summary

| Hazard                        | Affected                              | Handling                                                                       |
| ----------------------------- | ------------------------------------- | ------------------------------------------------------------------------------ |
| `audit.mjs` triple-write      | #217/#222 vs #189/#193/#196/#191/#192 | close the superseded ones (§1), land #196 last, resolve #192 by hand           |
| `tools/index.mjs` authz seam  | #220 vs #191/#192/#193                | #191 closed; #192 after #220                                                   |
| `tests/m03-workflow.test.mjs` | all of Group E vs the audit stack     | rebase Group E onto the landed audit stack, or accept one merge conflict there |
| Migration 0004 / 0013         | #222, #196, #214                      | §3                                                                             |

## 6. Still gated on the owner, not on order

- Merge authorization itself (nothing in this repo is merged from a draft automatically).
- SEC-001 IdP choice — #212 gives an authenticated authorize + external OIDC verification, so the
  remaining step is naming the issuer and wiring it at cutover.
- Archival policy (retention window + who runs checkpointing) for #222's F1.
- TECH-004 direction: #216 evaluates it; #196 is a hedge that can land without the decision.
