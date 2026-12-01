# Review — M09 RFC 9728 protected resource + RFC 8707 audience binding (PR #223)

Read-only cycle-run pass at code head `6335b8e` in a detached worktree (node_modules symlinked,
throwaway sqlite db), 7 adversarial probes:

| #   | Probe                                              | Result                                                        |
| --- | -------------------------------------------------- | ------------------------------------------------------------- |
| P1  | legacy token (no `resource`) → authenticated route | accepted (404 on a missing call intent, i.e. past the guard)  |
| P2  | token minted for the canonical resource → route    | accepted                                                      |
| P3  | hand-forged token with a foreign `aud`             | 401 `Invalid audience`                                        |
| P4  | metadata doc unauthenticated                       | 200, resource/issuer/scopes/documentation present             |
| P5  | `resource` with a trailing slash                   | 400 `Unsupported resource`                                    |
| P6  | `resource` with an uppercase host                  | 400 `Unsupported resource`                                    |
| P7  | metadata doc contents                              | 5 fields, no secrets, no `WWW-Authenticate` on the doc itself |

No blocking finding. Verdict: **ACCEPT** for merge consideration.

## Non-blocking

- **F1** — exact string comparison of the asserted `resource` rejects the trailing-slash form
  (`…/mcp/`), which connectors commonly emit. RFC 8707 requires the `aud` to equal the resource, so
  rejection is defensible, but normalizing a trailing `/` before comparison and before storing would
  remove a predictable client failure.
- **F2** — `new URL().origin` lowercases the host for the configured value, while the client string is
  compared raw, so `https://CF.example.com/mcp` is rejected. Storing the canonicalized form as `aud`
  fixes P5 and P6 together; a follow-up branch should take both before the DCR/CIMD work.
- **F3** — the authorize response body does not echo the granted `aud`; the token claim is the only
  proof, so a client cannot detect the binding until exchange.

## Scope note

`resource_documentation` points at `/docs/mcp`, which does not exist yet; the issuer is still the
opaque `callforge` until the SEC-001 IdP pick. Both are recorded, not defects of this branch.

## Remediation cycle 250 (2026-12-01)

F1-F3 are remediated on the same branch, before the DCR/CIMD work as recommended:

- **F1/F2** — `canonicalResourceUrl()` parses the asserted resource and reduces it to lowercased
  origin + path with trailing slashes collapsed and query/fragment dropped; comparison against
  `acceptedAudiences()` and the stored code record both use the canonical form, so the token `aud` is
  always canonical. Non-http schemes and malformed strings are rejected (400), and the bare origin
  stays unsupported because it is not the protected resource path.
- **F3** — the authorize response body now echoes `resource` (canonical, or `null` when unasserted),
  so a client can verify the binding before exchange.

Gates after remediation: suite 149/149 x3, lint, typecheck, format, `pnpm audit --audit-level=high`
clean. P5/P6 in the probe table above now yield 200 with a canonical `aud` instead of 400.

## Post-remediation read-only verification (2831bb7)

Detached worktree, direct authorize probes: `…/mcp/` and `//` accepted → canonical `aud`; uppercase
host accepted; whitespace trimmed; any scheme/host/port/path that is not the canonical resource still
400 (http vs https origin, `:8443`, `/mcp/extra`, uppercase path are NOT over-normalized). Unit-level
canonicalizer cases cover default-port and query/fragment stripping. CI `verify` PASS run 46701765090
on 2831bb7. Verdict for the remediation: **ACCEPT**, no blocking finding.
