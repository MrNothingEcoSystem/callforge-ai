# M09 DCR hardening — independent review (two passes)

- Branch `fix/m09-dcr-hardening`, PR #225 (draft, stacked on #224)
- Reviewer: separate read-only Hermes session in a detached worktree (no writes, no git mutations).
  Codex CLI was unavailable — its OAuth token is expired (401 `token_expired`), recorded as a tooling blocker.
- Scope: F5, F6, F7, F9, F12, F16, F17, F19, F20 from the #224 review

## Pass 1 — `d9d5a18`: CHANGES-REQUESTED

F12/F16/F17/F19/F20 closed; F5/F6/F7/F9 partial. Four blocking:

| ID  | Finding                                                                                                                                                                                                                                        | Disposition                                                                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | The new 24 h TTL re-opened F4: `simAllowed` keyed on `registeredClients.size === 0` and `getClient()` deletes expired rows, so eviction made the implicit `callforge-sim` client valid again under `SIMULATION_MODE=false`. Order-dependent.   | Fixed `96f00f6`: monotonic `everRegistered` latch set on first successful registration, gate is `!everRegistered \|\| SIMULATION_MODE !== 'false'`.                                                  |
| B2  | `readJsonBody` rejections were handled in register and token but not authorize, so malformed JSON 500ed there and an oversize body (a fresh limit) 500ed instead of 413; harnesses lacked `.catch()` so a rejected route hung to test timeout. | Fixed: authorize routed through `sendOAuthError`; all three harnesses use a `listener()` wrapper that catches and returns a structured 500.                                                          |
| B3  | `req.socket.remoteAddress` is the Traefik peer in the deployed shape, so every caller shared one 100/60 s bucket.                                                                                                                              | Fixed: `clientAddress()` takes exactly one trusted `X-Forwarded-For` hop when `CALLFORGE_TRUST_PROXY === 'true'`, else the socket peer — opt-in so a direct caller cannot mint a bucket per request. |
| B4  | `registerWindows` keys were only added, never removed — unbounded per-source growth.                                                                                                                                                           | Fixed: entries whose hits have all aged out are dropped in `evictExpiredClients()`; `Retry-After` floors at 1 s.                                                                                     |

Non-blocking, all addressed: `expires_at` echoed in epoch seconds, `client_secret_expires_at` tied to the TTL instead of 0, `invalid_client` is 401, dedupe before the 1-5 bound, `Buffer`-safe body accounting not changed but flagged, failure audit made fire-and-forget, the 100 ms TTL flake removed by splitting a short-TTL server.

## Pass 2 — `5c98774`: ACCEPT

All four blockers verified fixed with their new tests green (178/178, tsc clean). Two residuals, neither blocking:

1. The `registerWindows` purge is lazy — an entry survives until a later registration; bounded by distinct sources, no dedicated shrink test.
2. `void auditRegisterFailure(...)` had no `.catch()`, so an audit-layer rejection would surface as an unhandled rejection. Fixed after the verdict at the docs tip (`server.mjs` both call sites).

Not fixed here, recorded: body accumulation still decodes per-chunk (multi-byte splits can insert U+FFFD and inflate the cap), no per-code attempt counter or `/oauth/token` rate limit, 503 capacity path untested because nothing registers 500 clients. F8/F10/F11/F13/F14/F15/F18 and RFC 7592/CIMD/durability remain open.
