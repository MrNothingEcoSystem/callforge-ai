# SEC-003 F3 implementation — review record

Reviewer: dispatcher cycle 239 (read-only, cycle-run; `delegate_task` is unavailable in this cron
environment). Branch `fix/sec003-f3-fixture-tenant-scoping`, head `f092afd`, PR #214.
Base `47e0404` (M02 identity head, PR #212).

## Verdict

**ACCEPT**, with three non-blocking findings below. The migration is correct on a fresh DB and on
an upgraded one, both read paths use the shared resolver, and the tenant is never taken from the
request body on the HTTP path.

## Claims re-verified

1. Fresh DB: `runMigrations` applies `0001, 0002, 0003, 0013`; column `tenant_id` added; both
   partial indexes present with `partial = 1`. Confirmed by direct probe.
2. Duplicate global `(language, scenario)` insert is rejected; a tenant row and the global row
   coexist for the same pair. Confirmed.
3. `DELETE FROM tenants` cascades the tenant's fixtures and leaves the global row. Confirmed.
4. `POST /simulate/conversation` sends `context.tenantId`; a `tenant_id` in the body is ignored.
   Confirmed in the diff and by test.
5. Suite 15 files 153/153, `tsc`, `eslint`, `prettier --check` clean on `f092afd`.

## Findings

- **F1 (non-blocking, migration numbering).** `0013` is the version the decision record names, but
  the branch is off `main` where only `0001-0003` exist; `0013` sorts before the `0004-0012` files
  that PR #197→#210 will bring. That is deliberate: renumbering to `0004` would collide with the
  stack's `0004` and trip the runner's checksum drift. 0013 touches only `conversation_fixtures`,
  so running it early is harmless today; if a later migration ever depends on a 0004-0012 object,
  this ordering has to be revisited.
- **F2 (non-blocking, MCP context).** D-009 rule 3 says the tenant comes from request context. The
  stdio transport has none, so `simulate_conversation` takes an optional `tenant_id`, i.e. a caller
  assertion like every other MCP tool. No privilege is gained (a wrong tenant only changes which
  read-visible script is returned), but #212's OIDC work does not cover this surface.
- **F3 (informational).** There is still no create/update route for fixtures, so a tenant override
  exists only by SQL/seed until the deferred fixture-CRUD increment. Per D-009 that is out of scope.

## Not changed

M02 stays `changes_requested`; this closes F3's implementation, not the milestone. SEC-001 step 2
(real IdP issuance) remains the production gate.
