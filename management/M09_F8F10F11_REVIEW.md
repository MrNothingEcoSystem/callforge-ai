# M09 review F8/F10/F11 — redirect conformance and scope default

Cycle 256, 2026-12-02. Scope: `47dd34b` (private-use redirects, URI canonicalisation,
registered-scope default) on `fix/m09-dcr-hardening`, PR #225 (draft, stacked on #224).

Review method: read-only pass from a detached worktree at the exact SHA plus black-box probes
against a live server instance. `delegate_task` was not wired in this profile, so this is a
cycle-run review rather than a separate-session one; it is recorded as such.

## Verdict

ACCEPT for the F8/F10/F11 findings, with five non-blocking findings. N1 and N3 are remediated
in-cycle at `36fc1a1`; N2, N4 and N5 stay open.

## Discrimination

The committed test file fails 6 of 8 cases on the parent `4d3f09b` and passes at `47dd34b`.
The two N-level tests added at `36fc1a1` each fail on `47dd34b` and pass at the remediation SHA.

## Probe results (live server, at `47dd34b`)

| Case                                                                       | Observed              | Expected                            |
| -------------------------------------------------------------------------- | --------------------- | ----------------------------------- |
| `com.example.app:/oauth2redirect` registered, presented unchanged          | 201 / 200             | yes                                 |
| private-use URI with a query, presented with a different query             | 400                   | yes                                 |
| private-use URI presented with an upper-case scheme                        | 200                   | yes (WHATWG lower-cases it)         |
| path-suffix confusion `com.example.app:/cb` vs `…:/cb/evil`                | 400                   | yes                                 |
| loopback registered `http://127.0.0.1/cb`, presented on another port       | 200                   | yes (RFC 8252 §7.3)                 |
| loopback registered on `localhost`, presented on `127.0.0.1`               | 400                   | yes (host must match as registered) |
| duplicate URIs in one registration                                         | collapsed to one, 201 | yes                                 |
| six distinct URIs                                                          | 400                   | yes                                 |
| 2049-character private-use URI                                             | 400                   | yes                                 |
| `scope` exceeding the registration (`read admin` on a `read audit` client) | 400                   | yes                                 |
| `scope` omitted on a client registered without scope                       | `read`                | yes (pre-existing default)          |
| `scope` omitted on a `read audit` client, role `auditor`                   | grants `read audit`   | yes                                 |

## Findings

- **N1 (fixed `36fc1a1`)** — an empty `scope` string parsed to `[]`, fell past the scope
  checks and returned "Role does not allow any requested scope", which misattributes the
  problem to the role. Now a dedicated "No scope requested" message.
- **N2 (open)** — a client registered _without_ `scope` has no cap, so with a `tenant_admin`
  role it can request `admin` at authorize even though its registration names no scope.
  RFC 7591 lets the AS treat an omitted scope as "all"; this should be a recorded decision,
  not an accident.
- **N3 (fixed `36fc1a1`)** — `com.example.app:cb` (no slash) parses with hostname `cb` in
  WHATWG URL, so the authority-component rule did not fire and a rootless form was accepted.
  RFC 8252 §7.1 permits only a single slash and an absolute path.
- **N4 (open)** — `https://user:pass@host/cb` is accepted with the userinfo kept in the stored
  form; harmless, but the credentials are echoed in the registration response and in the
  authorize error text.
- **N5 (open)** — no ledger entry existed for `47dd34b` before this cycle, so the work was
  pushed a cycle ahead of its record (closed by this cycle's log entry, not by code).

## Notes

`sameRedirectUri` re-normalises the presented URI, so a registration accepted before this
change keeps matching in canonical form. Loopback comparison now also pins the host rather
than only scheme/path; that is stricter than `47dd34b`'s parent and matches RFC 8252 §7.3,
which allows a varying port, not a varying host.
