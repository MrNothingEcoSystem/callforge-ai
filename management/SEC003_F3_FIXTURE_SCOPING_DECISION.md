# SEC-003 F3 — conversation fixture tenant scoping: decision record

Status: **decided by the dispatcher, owner may override** (recorded as D-009)
Date: 2026-11-28
Raised by: M02 security audit, SEC-003 F3 ("conversation fixtures are not tenant-scoped
(assumed global)")
Scope of change: none. This cycle decides; the implementation is queued.

## The finding, restated exactly

`conversation_fixtures` (`db/migrations/0001_baseline.sql:128`) has no `tenant_id`:

```
id TEXT PRIMARY KEY, language, scenario, turns, expected_outcome, created_at
```

Both readers — `POST /simulate/conversation` (`server.mjs:384`) and the MCP tool
`simulate_conversation` (`tools/index.mjs:501-508`) — select on `(language, scenario)` only.
The HTTP route authenticates and requires the `read` scope, but the tenant in the token is
never applied to the query. `server.mjs:402-405` carries a comment asserting the data is
"intentionally global" and warning that scoping "must not be added without tenant filtering".

That comment is the assumption under review, not evidence for it.

## What was actually measured

Probe: `/root/.hermes/cache/scratch/sec003/probe.mjs`, two tenants, both issued `read`
tokens through the normal PKCE flow, fresh database:

1. `en/appointment_booking` from tenant A and from tenant B returns a **byte-identical 200
   body**. Confirmed.
2. A fixture `fixture-tenantA-private` inserted with no owner column is returned **200 to
   tenant B**. Confirmed — a tenant cannot file a script that other tenants do not see.
3. Two rows with the same `(language, scenario)` (2 counted) make `SELECT … .get()` return
   whichever row SQLite reaches first; there is **no uniqueness constraint** on the pair.
   Confirmed.
4. Columns on disk: `id, language, scenario, turns, expected_outcome, created_at` — no
   tenant column. Confirmed.

## Why the seed data does not settle it

The two seeded fixtures are named after one specific business ("Thank you for calling Dubai
Dental Clinic"). Every tenant is served that clinic's script, plus `expected_outcome`
values that will feed M05 evaluation. So the current behaviour is already tenant-specific
content delivered to all tenants, not neutral shared reference data. That is a correctness
defect before it is a leak: no real customer data is exposed (turns are authored demo text,
`expected_outcome` is a label), but two tenants cannot hold different scripts for the same
language/scenario, and a caller can never override the global row.

Severity therefore stays **Low**, as the audit graded it: no PII, no cross-tenant write.
The authentication/scope check already in front of the route is what keeps it low.

## Options considered

| Option | Description                                                                                          | Cost                                                                         | Verdict                                                                                       |
| ------ | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| A      | Keep global, document it, assert the limitation in tests                                             | ~0.2 cycle, no migration                                                     | Cheapest; leaves the duplicate-ambiguity and "Dubai Dental Clinic for everyone" defects       |
| B      | Nullable `tenant_id` + global fallback: query prefers the tenant's row, falls back to the global row | 1 migration (0013) + 2 read paths + scope tests, ~1 cycle                    | **Chosen**                                                                                    |
| C      | Hard tenant scoping: every tenant must seed its own fixtures, no fallback                            | Same migration + seed-per-tenant bootstrap; new tenants get 404 until seeded | More correct long-term, but breaks existing single-fixture demos and every current test setup |
| D      | Full fixture CRUD with tenant-owned rows                                                             | 2+ cycles; belongs to a dashboard increment                                  | Deferred, not a scoping decision                                                              |

## Decision

Adopt **B**, with these rules:

1. `conversation_fixtures.tenant_id TEXT NULL REFERENCES tenants(id)`. `NULL` means the
   built-in global default (the two seeds stay `NULL`).
2. Read order per `(language, scenario)`: the caller's tenant row first, then the `NULL`
   global row. A tenant override shadows the default; no row anywhere stays a `404`.
3. Tenant comes from the access token, never from the body — the same rule already enforced
   on `/tenant/policy` and `/simulate/status`. The MCP tool takes it from the request
   context, not from tool arguments.
4. Uniqueness is enforced per scope, so probe item 3 is fixed as a side effect:
   `UNIQUE(tenant_id, language, scenario)` plus a partial unique index
   `ON conversation_fixtures(language, scenario) WHERE tenant_id IS NULL`. Duplicate inserts
   then fail loudly instead of silently losing a row.
5. Fallback is read-only: a tenant row without the requested scenario does **not** shadow the
   global row for a different scenario. Resolution is per pair.
6. No new dependency, no behaviour change for the seeded global fixtures, so the existing
   `m02-oauth` and `tools` tests keep passing unmodified.

## Consequences

- Until the migration lands, the `server.mjs:402-405` comment is accurate only as an admission of
  the current state; the follow-up cycle must update it to describe the resolution order.
- EXT-002 is unaffected: fixtures are test/demo determinism, not compliance evidence.
- This does not gate M02 acceptance on its own; it closes F3 as a decision and adds one
  engineering item to the M02 queue. SEC-001 step 2 (real IdP) remains the actual M02
  production gate.
- If the owner prefers C (no fallback, every tenant seeds its own), only rule 2 and rule 6
  change; the migration and uniqueness rules stand.

## Rejected alternative, for the record

Option A ("leave it global, it is only demo data") was rejected because the duplicate-row
ambiguity is a live data-integrity bug independent of tenants, and because the seeds are
named after a customer.
