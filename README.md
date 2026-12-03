![CALLFORGE AI](docs/brand/callforge-banner.svg)

# CALLFORGE AI

CALLFORGE AI by AgentRunMe is a simulation-first UAE business calling and AI receptionist platform. Brand identity: [`docs/brand/BRAND.md`](docs/brand/BRAND.md).

The repository was reconstructed from the supplied v0.2 specification because the original source bundle was not found during Phase Zero discovery. It must not be treated as equivalent to the missing original implementation without a feature-by-feature comparison.

Live telephone calling, production deployment, customer billing, public plugin publication, and real customer data processing are disabled or out of scope until separately authorized.

## Local verification

Requirements: Node.js 24.22.2 and Corepack/pnpm 12.18.0.

    corepack enable
    pnpm install --frozen-lockfile
    pnpm typecheck
    pnpm lint
    pnpm format:check
    pnpm test
    pnpm audit

`pnpm start` launches the local stdio MCP process. `pnpm demo` loads and displays deterministic simulation fixtures. Neither command performs live telephone calls.

## OAuth authorization server

The simulation authorization server serves `/.well-known/oauth-authorization-server`,
`/oauth/authorize`, `/oauth/token` and RFC 7591 dynamic client registration at
`/oauth/register`. Registration is unauthenticated (a simulation constraint recorded in
`management/ASCENSION_BLOCKERS.md`); set `CALLFORGE_DCR=off` to close the registration endpoint
with `403`, leaving already-registered clients working. Set `CALLFORGE_PUBLIC_URL` behind a proxy
so discovery advertises absolute endpoint URLs for the public origin rather than the request host.

Registration returns an RFC 7592 `registration_access_token` and `registration_client_uri`. A client
manages itself at `GET|PUT|DELETE /oauth/register/{client_id}` with
`Authorization: Bearer <registration_access_token>`: `GET` reads the metadata back, `PUT` replaces it
(full metadata body, `client_id` immutable, the same redirect and scope rules as registration), and
`DELETE` removes it. Missing, wrong or unknown tokens answer `401 invalid_token` with a Bearer
challenge, so client ids are not enumerable. Client secrets are verified against a stored SHA-256
digest; the plaintext copy is retained only so `GET` and the registration response can return it
(RFC 7592 §3.1). The registry, tokens and digests are still in memory, so all of this dies on
restart — durable storage remains an open decision.

## Evidence

See `BASELINE_AUDIT.md`, `SECURITY_GAP_ANALYSIS.md`, `MILESTONE_LEDGER.md`, and `milestone-ledger.json`.
