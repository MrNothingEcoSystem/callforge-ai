# M09 §7B — RFC 7591 dynamic client registration: independent review

- Branch `fix/m09-dcr`, reviewed head `b0bc2ee`, PR #224 (draft, stacked on #223)
- Reviewer: independent read-only pass (no writes, no git mutations), baseline 158/158 + lint/tsc clean
- Verdict: **CHANGES-REQUESTED** — four blocking findings (F1-F4), nineteen non-blocking (F5-F20)

## Blocking

| ID  | Finding                                                                                                                                                                                                                                      | Disposition                                                                                                                                          |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Exact-string redirect matching made the loopback allowance unusable: a native client could not present an ephemeral port (RFC 8252 §7.3 requires the AS to allow any port). `http://127.0.0.1:8080/cb` registered, authorize `:53123` → 400. | Fixed at `ef40b82`: `sameRedirectUri()` compares scheme/host/path only for `http` on a loopback host; https keeps an exact match including the port. |
| F2  | No `Cache-Control: no-store` (RFC 7591 §3.2.1, RFC 6749 §5.1), so the one-time `client_secret` and access token were cacheable.                                                                                                              | Fixed: `Cache-Control: no-store` + `Pragma: no-cache` on the 201 registration and 200 token responses.                                               |
| F3  | `client_secret_expires_at` omitted although REQUIRED whenever a secret is issued (RFC 7591 §3.2.1).                                                                                                                                          | Fixed: `0` (never expires) emitted with confidential registrations only.                                                                             |
| F4  | Enforcement was bypassable: omitting `client_id` fell back to `callforge-sim`, exempt from every check, so DCR changed nothing on the hot path.                                                                                              | Fixed: the sim default only applies while `SIMULATION_MODE !== 'false'` or while no client is registered; otherwise an unknown client 400s.          |

## Non-blocking (open)

F5 no TTL/eviction/rate limit on the 500-entry registry and a capacity check that fires before validation (503 after 500 unauthenticated posts).
F6 no body or URI length cap (`readJsonBody` buffers unbounded; 200 KB `redirect_uri` accepted).
F7 errors are prose, not RFC 6749 §5.2 codes; wire shape is not machine-readable.
F8 private-use scheme redirects (`com.example.app:/cb`, RFC 8252 §7.1) rejected.
F9 malformed JSON and a literal `null` body produce 500 (null case fixed at `ef40b82` with a 400; malformed JSON still 500).
F10 registration stores raw strings, so host-case and default-port variants never match; a trailing `#` is admitted and can never match.
F11 a client registered with `scope` cannot authorize without repeating it (default `['read']` then "exceeds registration").
F12 empty `grant_types`/`response_types` arrays pass validation.
F13 `redirect_uri` is not re-checked at the token endpoint (RFC 6749 §4.1.3).
F14 discovery advertises relative endpoint URLs; RFC 8414 §2 wants absolute.
F15 registration is unconditionally on, with no switch and no README coverage.
F16 audit covers success only; failed and capped registrations leave no trail.
F17 `GET /oauth/register` falls through to 404 instead of 405 + `Allow: POST`.
F18 no RFC 7592 management endpoint and the secret is stored in plaintext.
F19 a bad client secret burns the code, so a corrected retry needs a new code.
F20 duplicate `redirect_uris` are stored and echoed.

## What held up

Scope escalation is closed on the wired path (registered-subset cap intersected with role scopes); the secret is 32 random bytes compared with `timingSafeEqual` behind an explicit length guard and never logged; `validRedirectUri` rejects non-absolute, fragment-bearing and non-loopback `http` URIs; the sim dev path still passes unchanged (`tests/m09-resource`, `m02-oauth`).

## Remediation record

- Head `ef40b82`: F1-F4 plus the null-body 400. Six new tests (loopback port accepted, wrong loopback path rejected, https port still significant, no-store on both responses, `client_secret_expires_at: 0`, null body 400).
- Suite 164/164 x3, eslint, tsc, prettier clean.
- F5-F20 remain open as recorded above; none of them blocks merge consideration.

## Post-remediation verification (read-only, detached worktree at `392c483`)

P1 loopback any-port accepted; P2 wrong loopback path still 400; P3 https port still significant;
P4 `client_secret_expires_at: 0` present; P5 implicit sim refused under `SIMULATION_MODE=false`;
P6 null body returns the 400 shape; P7/P8 `no-store` + `Pragma: no-cache` on registration and token
responses. All eight PASS — the fixes are real and not over-broad.
