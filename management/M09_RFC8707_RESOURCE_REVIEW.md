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
