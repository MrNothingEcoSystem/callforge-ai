# M09 §7B — F13/F14/F15/N2/N4 remediation and independent review

- Branch `fix/m09-dcr-hardening`, code head `94ba21f`, docs head `6f32368`, PR #225 (draft, stacked on #224)
- Reviewer: independent read-only detached worktree at `6f32368` plus live-server probes; no writes, no
  git mutations in the review tree
- Verdict: **ACCEPT**, two non-blocking findings (R1, R2), both recorded below and neither blocking

## What was fixed

| ID  | Finding (from the #224 review / the F8F10F11 record)                                                                                                             | Disposition                                                                                                                                                                                                                                               |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F13 | `redirect_uri` was not re-checked at the token endpoint (RFC 6749 §4.1.3), so a leaked code could be redeemed against any URI once client authentication passed. | The code record now carries the URI presented at authorize; exchange requires it and compares with `sameRedirectUri`. Missing → `redirect_uri required`, different → `redirect_uri mismatch`. The code survives the failure (F19 relationship preserved). |
| F14 | Discovery advertised relative endpoint URLs; RFC 8414 §2 wants absolute.                                                                                         | Endpoints are built with `new URL(path, base)` where base is `CALLFORGE_PUBLIC_URL`, else the request origin honouring `x-forwarded-proto`.                                                                                                               |
| F15 | Registration was unconditionally on with no switch and no README coverage.                                                                                       | `CALLFORGE_DCR=off` closes registration with `403`; already-registered clients keep working. README gained an "OAuth authorization server" section covering the surface, the switch and `CALLFORGE_PUBLIC_URL`.                                           |
| N2  | A client registered _without_ `scope` had no cap, which was an accident rather than a decision.                                                                  | Kept RFC 7591 §2 behaviour (omitted scope = whatever the AS would grant) and recorded it as a decision in code and in a pinning test: such a client is bounded by the role scopes only.                                                                   |
| N4  | Userinfo in a registered redirect URI was stored and echoed.                                                                                                     | `normalizeRedirectUri` clears `username`/`password` before returning the canonical form, so credentials never reach the registration response or authorize error text.                                                                                    |

Discrimination: on the parent `36fc1a1` the new F13, F14, F15 and N4 tests fail (4 failed / 32 passed in
`tests/m09-dcr.test.mjs`); the N2 test passes there by design because it pins existing behaviour. On the
tip the suite is 205/205 ×3, eslint 0, tsc clean, prettier clean, `pnpm audit --prod` clean, CI `verify`
PASS run 47225076851 at `6f32368`.

## Live probes at `6f32368` (read-only worktree, real HTTP)

| Probe                                                        | Result                                          |
| ------------------------------------------------------------ | ----------------------------------------------- |
| discovery with `CALLFORGE_PUBLIC_URL=https://as.example.ae`  | endpoints absolute on that origin               |
| register `https://u:p@c.example/cb`                          | stored as `https://c.example/cb`, userinfo gone |
| token with no `redirect_uri`                                 | `400 redirect_uri required`                     |
| token with a foreign `redirect_uri`                          | `400 redirect_uri mismatch`                     |
| token with the bound `redirect_uri` after both failures      | `200` + access token (code not burned)          |
| sim client, authorize without `redirect_uri`, then token     | `200` (sim path unchanged)                      |
| registration with `CALLFORGE_DCR=off` / after unsetting      | `403` / `201`                                   |
| client registered without scope, `tenant_admin` asks `admin` | `200` (N2 decision holds)                       |

## Findings

- **R1 (non-blocking)** — the token-endpoint checks run in order `client_id` → `redirect_uri` → client
  secret. A caller with a valid code and a wrong URI therefore learns "redirect_uri mismatch" before
  being told its secret is wrong; harmless, and the code is not burned either way.
- **R2 (non-blocking)** — `publicBaseUrl` trusts `x-forwarded-proto` from any peer. Behind a proxy that
  overwrites the header this is correct; exposed directly, a caller can make discovery advertise `https`
  on a plain-http port. Cosmetic for discovery only.

## Still open from the #224 review

F18 (no RFC 7592 management endpoint; `client_secret` stored in plaintext) is the last remaining finding
and is now the top of the DCR queue. It also implies a client-authenticated management path, so it should
land as its own cycle.
