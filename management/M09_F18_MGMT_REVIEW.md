# M09 §7B — F18: RFC 7592 client management + secret hashing — review record

Branch `fix/m09-dcr-hardening` (PR #225, draft, stacked on #224). Finding F18 from
`management/M09_DCR_CLIENT_REGISTRATION_REVIEW.md`: no RFC 7592 management endpoint and the client
secret stored in plaintext.

## Implemented

- Code `1c4bf1e`: registration returns `registration_access_token` and an absolute
  `registration_client_uri`; `GET|PUT|DELETE /oauth/register/{client_id}` with
  `Authorization: Bearer <registration_access_token>`; 401 `invalid_token` + Bearer challenge for
  missing, wrong and unknown tokens (client ids therefore not enumerable, and a client secret is not
  accepted as a registration token); `client_id` immutable on PUT; shared `validateClientMetadata()`
  so an update cannot widen the redirect/scope rules; omitted `client_name` clears; DELETE 204;
  secrets and registration tokens verified against SHA-256 digests with the plaintext secret retained
  only for the registration response and the §3.1 read; 405 + `Allow` on other methods; update and
  delete audit entries; README section.
- Discrimination: 7 of the 8 tests fail on parent `e3ad860`.

## Review (read-only detached worktree + live-server probes)

Two blocking holes found at `1c4bf1e` and both fixed at `60642ca`:

- **B1** PUT switching to `client_secret_post` left no secret (the token endpoint threw a `TypeError`
  500 on the empty digest comparison) and switching back to `none` kept returning a dead secret.
  The secret now follows the auth method and the comparison tolerates a missing hash.
- **B2** an authorization code issued before `DELETE` still minted a token, since the exchange only
  looked the client up for the secret check. A code whose client is gone now fails `invalid_grant`;
  the implicit `callforge-sim` client keeps working.

Both regression tests fail on `1c4bf1e`, pass at `60642ca`.

Probes at `60642ca` (tip): registration 201 with `cf_reg_` token and absolute URI; GET 200 with
`no-store`; GET without token 401 + challenge; digest-as-token 401; PUT redirect 200 and authorize on
the new URI 200; PUT changed `client_id` 400; real secret 200 at token, digest rejected; DELETE 204
then GET 401; the pre-delete code `invalid_grant`; empty secret 401 not 500; body-supplied
`client_secret` ignored; `sim` path unchanged.

## Verdict

ACCEPT at `60642ca`. No blocking finding remains.

Non-blocking:

- **R1** no rate limit on management calls (registration has one); a digest compare is cheap, so this
  is DoS-hardening rather than a defect.
- **R2** `registration_client_uri`/`client_uri` is captured at registration, so a later
  `CALLFORGE_PUBLIC_URL` change leaves the stored URI stale.
- **R3** PUT does not extend the registration TTL and does not rotate the secret (RFC 7592 §3 allows
  both); a client must re-register at expiry.
- **R4** a successful PUT on a confidential client mints a new secret only when it had none; an
  explicit rotate affordance would need the durability decision first.

Registry, tokens and digests remain in memory — R1-R4 and durability are all subordinate to the open
owner decision on durable client storage.
