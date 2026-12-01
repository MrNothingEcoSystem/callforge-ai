# Review — tenant-scoped `verify_chain` (PR #221, `fix/tenant-scoped-audit-verify`)

Cycle-run read-only review at `5cf807d`, CI `verify` PASS (run 46672324678), full suite 131/131 x3.

## What was reviewed

M09 §5 forbids cross-tenant verification. `access_audit_log({ verify_chain: true })` previously
verified the whole global chain within a tenant-scoped page. The change adds an optional
`options.tenantId` to `verifyChain()`; the tool passes its token-defaulted `tenant_id`, so page scope
and verify scope can no longer diverge.

The design point that matters: `previous_hash` links **globally**, so a filtered page is not a chain.
The implementation therefore seeds each checked row's expected predecessor from its true global
predecessor (`SELECT p.event_hash ... WHERE p.rowid < e.rowid ORDER BY p.rowid DESC LIMIT 1`) instead
of from the previous row of the filtered page, and only a genuine chain origin may hold a zeros link.
Returning to the previous row of the page would have produced false "Hash chain broken" on every
interleaved tenant and would have re-opened the N2 genesis forgery for scoped calls.

## Probes (detached worktree, throwaway DB)

| #   | Probe                                                            | Expected         | Observed                                                 |
| --- | ---------------------------------------------------------------- | ---------------- | -------------------------------------------------------- |
| 1   | Scoped verify, tenant A, 3 A rows interleaved with 3 B rows      | valid, 3 checked | valid, 3 checked, foreign rows excluded, `scope: tenant` |
| 2   | Tamper a B row, verify A / verify B                              | A true, B false  | A true; B `Event hash mismatch`                          |
| 3   | Delete middle A row, verify A / verify B                         | see F1           | A true (2 checked); B `Hash chain broken` — see F1       |
| 4   | Verify A anchored on a B event id                                | reject           | `unknown audit event id … for this tenant`               |
| 5   | Forge an A row mid-chain with a zeros `previous_hash`, reseal it | false            | `Hash chain broken`, expected = true global predecessor  |
| 6   | Scoped verify of a tenant with no events                         | valid, 0 checked | valid, 0 checked, zeros head                             |
| 7   | Scoped partial verify from an A anchor                           | valid, tail only | valid, 2 checked                                         |

Pre-fix discrimination on the same tests: 4 of the 7 scoped assertions fail at the parent commit
(`583ed12`) because `verifyChain` ignores the tenant and counts the whole chain.

## Findings

**F1 (non-blocking, inherent).** Deleting one of a tenant's own rows is _not_ detectable by that
tenant's scoped verify unless some row in the same slice still links to the deleted row. Because links
cross tenants, the break lands on whichever row followed the deleted one — in probe 3 that was a B row,
so B reported it and A did not. This is the same class as issue #190 (oldest-row deletion); the durable
fix is archival checkpoints, not a per-call query. A caller that needs deletion coverage must ask for a
full verify or hold a checkpoint.

**F2 (non-blocking).** A scoped verify returns `chain_head` = last checked _event hash_, which for a
page that does not run to the chain head is not the chain head. Renaming/annotating the field is a
follow-up; the full-chain response has the same behaviour and no consumer depends on it yet.

**F3 (non-blocking).** Token-less local/dev use still verifies globally, by design — dev mode has no
tenant binding. Strict mode always scopes.

## Verdict

**ACCEPT** for merge consideration. No blocking finding; F1-F3 non-blocking. Merge order unchanged:
#217, #219, #220, then this (#221 stacked on #220).
