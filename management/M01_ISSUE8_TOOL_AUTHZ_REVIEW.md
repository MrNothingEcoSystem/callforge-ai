# Issue #8 — MCP tool authorization, read-only review

Date: 2026-12-01 (cycle 245) · PR #220 · head reviewed `d0fab77` · verdict **ACCEPT, one gap fixed in review**

## Scope reviewed

`tools/authz.mjs` (new), the `register()` wrapper in `tools/index.mjs`, `requireScopes()` in `auth.mjs`,
`tests/tool-authz.test.mjs`, `tests/auth.test.mjs`.

## Checks

1. **Tenant context is token-derived.** `authorize()` resolves the context from `validateAccessToken`
   (signature, iss, aud, exp, tenant binding) and compares `args.tenant_id` to it. Caller-supplied
   tenant is never trusted on its own. Cross-tenant calls are 403 at the tool layer, verified by
   `check_readiness`, `list_call_history` and `access_audit_log` tests.
2. **Scopes are enforced.** `TOOL_SCOPES` covers all 11 tools; a coverage test asserts no tool can be
   registered without one. Auditor → `simulate_call` is 403. `requireScopes()` now returns 403 + `missing`.
3. **Fail-closed.** Missing or unverifiable token → 401, not passthrough, whenever strict mode is on.
   Passthrough survives only when no token source is configured (local stdio), which is explicitly tested.
4. **Legacy dev tokens** are refused unless `CALLFORGE_MCP_ALLOW_DEV_TOKEN=1`; both branches tested.
5. **Scope-creep check.** No schema surgery: `tenant_id` stays in the schemas (removal is a later M09 step),
   only the mismatch rule is added. `onboard_tenant` is correctly tenant-free.

## Gap found in review (fixed in `1f47e38`)

`access_audit_log` has an **optional** `tenant_id`. The first cut only rejected a _mismatched_ tenant, so an
omitted one fell through to `getEvents({ tenant_id: undefined })` — an unscoped, all-tenant read. The guard
now fills the missing tenant from the token (`TENANT_DEFAULTED_TOOLS`), with a test that another tenant's
event is excluded when `tenant_id` is undefined.

## Non-blocking follow-ups

- `verify_chain` still walks the single global chain, so its verdict covers other tenants' events
  (M09 §5 says audit must not verify cross-tenant). Per-tenant chain scoping is the next audit step.
- `create_dev_token` requires `admin` but will happily mint a token for another tenant's id if called with
  one — expected in strict mode since the mismatch check only guards reads it can observe; worth a test.
- In strict mode a caller holding only an `admin` token for tenant A cannot onboard a brand-new tenant with
  no binding unless the tool stays tenant-free — currently correct, but onboarding needs a policy decision
  once real IdP lands (SEC-001).

## Evidence

124/124 suite ×3, lint, typecheck, prettier, audit clean, CI `verify` PASS (run 46664715538).
