/**
 * CALLFORGE AI — OAuth 2.1 (Authorization Code + PKCE) & RBAC
 * M02: Production identity and tenant isolation (simulation baseline)
 *
 * - Resource endpoints derive tenant context ONLY from a verified access
 *   token. Client-supplied tenant_id is never trusted (M02 critical gate).
 * - Access tokens are HS256-signed JWTs (iss/aud/exp enforced).
 * - Authorization codes are single-use, short-lived (10 min), and bound to
 *   a PKCE S256 code_challenge.
 * - Codes are held in memory; durable storage is an M03 concern.
 * - Real IdP user authentication is out of scope for this simulation
 *   baseline; the authorize endpoint records the tenant + role binding
 *   server-side, which is what resource endpoints trust.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const ISSUER = 'callforge';
export const AUDIENCE = 'callforge-api';
const CODE_TTL_MS = 10 * 60 * 1000;

/** F15: registration is on by default; `CALLFORGE_DCR=off` turns it off. */
function dcrEnabled() {
  return process.env.CALLFORGE_DCR !== 'off';
}
const TOKEN_TTL_SECONDS = 15 * 60;
/** F18: only digests of secrets/tokens are kept for verification. */
const REGISTRATION_ACCESS_TOKEN_PREFIX = 'cf_reg_';

function digest(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

/** Constant-time digest comparison that never throws on length drift. */
function digestEquals(presented, expectedHex) {
  const a = Buffer.from(digest(presented), 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export const ROLES = {
  tenant_admin: ['simulate', 'read', 'audit', 'admin'],
  operator: ['simulate', 'read'],
  auditor: ['read', 'audit'],
};

export const ALL_SCOPES = new Set(Object.values(ROLES).flat());

/**
 * M09/RFC 9728: the canonical protected resource. Only a deployment that
 * publishes its public origin can name a resource URL at all; without it the
 * token audience stays the opaque `callforge-api` identifier (v0.2 behaviour).
 */
function publicOrigin() {
  const raw = process.env.CALLFORGE_PUBLIC_URL;
  if (!raw) {
    return null;
  }
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

export function resourceUrl() {
  const origin = publicOrigin();
  return origin ? `${origin}/mcp` : null;
}

/**
 * M09 review F1/F2: canonicalize an asserted resource to its origin+path so a
 * trailing slash or a differently-cased host compares and stores equal to the
 * canonical resource. The URL parser lowercases the host and drops default
 * ports; query and fragment are not part of a resource indicator.
 */
export function canonicalResourceUrl(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return null;
  }
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return null;
  }
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${path}`;
}

/** Audiences a token may legitimately carry (RFC 8707: the resource replaces aud). */
export function acceptedAudiences() {
  const audiences = new Set([AUDIENCE]);
  const resource = resourceUrl();
  if (resource) {
    audiences.add(resource);
  }
  return audiences;
}

/** RFC 9728 protected-resource metadata document (served unauthenticated). */
export function protectedResourceMetadata() {
  const resource = resourceUrl();
  const origin = publicOrigin();
  return {
    resource: resource || AUDIENCE,
    authorization_servers: [ISSUER],
    scopes_supported: [...ALL_SCOPES],
    bearer_methods_supported: ['header'],
    ...(origin ? { resource_documentation: `${origin}/docs/mcp` } : {}),
  };
}

function tokenSecret() {
  // Fail closed: never fall back to a hardcoded secret (M02 audit F1).
  const secret = process.env.CALLFORGE_TOKEN_SECRET;
  if (secret) {
    return secret;
  }
  if (process.env.CALLFORGE_ALLOW_DEV_SECRET === 'true') {
    return 'callforge-dev-secret-change-me';
  }
  throw new Error(
    'CALLFORGE_TOKEN_SECRET is required (or CALLFORGE_ALLOW_DEV_SECRET=true for local tests)',
  );
}

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

export function pkceS256(verifier) {
  return b64url(createHash('sha256').update(verifier).digest());
}

export function generateCodeVerifier() {
  return b64url(randomBytes(32));
}

function sign(payload) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const sig = b64url(createHmac('sha256', tokenSecret()).update(`${header}.${body}`).digest());
  return `${header}.${body}.${sig}`;
}

function verifySignature(token) {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }
  const [header, body, sig] = parts;
  const expected = b64url(createHmac('sha256', tokenSecret()).update(`${header}.${body}`).digest());
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

export function validateAccessToken(token, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!token || typeof token !== 'string') {
    return { valid: false, error: 'Missing access token' };
  }
  const claims = verifySignature(token);
  if (!claims) {
    return { valid: false, error: 'Invalid token signature' };
  }
  if (claims.iss !== ISSUER) {
    return { valid: false, error: 'Invalid issuer' };
  }
  if (!acceptedAudiences().has(claims.aud)) {
    return { valid: false, error: 'Invalid audience' };
  }
  if (typeof claims.exp !== 'number' || claims.exp <= nowSeconds) {
    return { valid: false, error: 'Token expired' };
  }
  if (!claims.tenant_id) {
    return { valid: false, error: 'Token has no tenant binding' };
  }
  const scopes = Array.isArray(claims.scope) ? claims.scope : [];
  return {
    valid: true,
    context: {
      tenantId: claims.tenant_id,
      subject: claims.sub || null,
      role: claims.role || null,
      scopes,
      expiresAt: claims.exp,
    },
  };
}

const MAX_REGISTERED_CLIENTS = 500;
const REGISTRATION_TTL_MS = 24 * 60 * 60 * 1000; // F5: stale registrations must not pin capacity
const MAX_REDIRECT_URI_LENGTH = 2048;
const REGISTER_RATE_WINDOW_MS = 60 * 1000;
const REGISTER_RATE_MAX = 100;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
// RFC 8252 §7.1: reverse-DNS scheme, e.g. com.example.app — a dot is required.
const PRIVATE_USE_SCHEME = /^[a-z][a-z0-9+.-]*\.[a-z0-9.-]+$/;

/**
 * RFC 7591 §2 redirect URI rules: absolute, no fragment, https unless the host
 * is a loopback address (RFC 8252 §7.3 native-app redirect), plus RFC 8252 §7.1
 * private-use scheme redirects for native apps (`com.example.app:/cb`).
 *
 * Returns the canonical form to store, or null when the URI is unusable. A raw
 * trailing `#` is rejected: it parses to an empty hash, so keeping it would only
 * store a spelling that can never be matched again.
 */
function normalizeRedirectUri(raw) {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.length > MAX_REDIRECT_URI_LENGTH || trimmed.endsWith('#')) {
    return null;
  }
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.hash) {
    return null;
  }
  if (url.protocol === 'https:' || url.protocol === 'http:') {
    if (!url.hostname) {
      return null;
    }
    if (url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname)) {
      return null;
    }
    // Host case and default ports are already collapsed by the parser.
    // N4: drop userinfo so credentials are not echoed back to the client.
    url.username = '';
    url.password = '';
    return url.href;
  }
  // RFC 8252 §7.1: a private-use scheme is reverse-DNS named, carries its
  // discriminating path directly and has no authority component.
  // RFC 8252 §7.1 ABNF: privateuse-uri = scheme ":" path-absolute — the path
  // must be absolute, so `com.example.app:cb` (no slash) is not conforming.
  const scheme = url.protocol.slice(0, -1);
  if (!PRIVATE_USE_SCHEME.test(scheme) || url.hostname || !url.pathname.startsWith('/')) {
    return null;
  }
  return url.href;
}

/**
 * RFC 8252 §7.3: authorization servers MUST allow any port on a loopback
 * redirect at request time, so loopback URIs compare on scheme/host/path only.
 * Everything else (including private-use schemes) compares exactly on the
 * normalized form stored at registration.
 */
function sameRedirectUri(registered, presented) {
  const b = normalizeRedirectUri(presented);
  if (b === null) {
    return false;
  }
  let a;
  let parsedB;
  try {
    a = new URL(registered);
    parsedB = new URL(b);
  } catch {
    return false;
  }
  if (a.protocol !== parsedB.protocol) {
    return false;
  }
  if (a.protocol === 'http:' && LOOPBACK_HOSTS.has(a.hostname)) {
    return a.hostname === parsedB.hostname && a.pathname === parsedB.pathname;
  }
  if (a.protocol !== 'https:') {
    return a.pathname === parsedB.pathname && a.search === parsedB.search;
  }
  return (
    a.hostname === parsedB.hostname &&
    a.pathname === parsedB.pathname &&
    a.search === parsedB.search &&
    a.port === parsedB.port
  );
}

function normalizeScopeInput(scope) {
  if (scope === undefined) {
    return { scopes: null };
  }
  const list = Array.isArray(scope) ? scope : String(scope).split(' ');
  const clean = [...new Set(list.map(s => String(s).trim()).filter(Boolean))];
  if (clean.length === 0) {
    return { error: 'scope must name at least one scope' };
  }
  if (clean.some(s => !ALL_SCOPES.has(s))) {
    return { error: 'unknown scope requested' };
  }
  return { scopes: clean };
}

export function hasScopes(context, required) {
  const granted = new Set(context?.scopes || []);
  return required.every(s => granted.has(s));
}

/**
 * RFC 7591 §2 client metadata validation, shared by registration and the
 * RFC 7592 update path so the two cannot drift.
 */
function validateClientMetadata(input) {
  const normalizedUris = Array.isArray(input.redirect_uris)
    ? input.redirect_uris.map(normalizeRedirectUri)
    : null;
  if (!normalizedUris || normalizedUris.some(uri => uri === null)) {
    return {
      error: 'invalid_redirect_uri',
      error_description:
        'redirect_uris must contain 1-5 absolute URIs: https (http only on loopback), a reverse-DNS private-use scheme, no fragment, at most 2048 characters each',
    };
  }
  // Store the canonical form so host case, default ports and a private-use
  // scheme's exact spelling cannot drift between registration and authorize.
  // Dedupe before the 1-5 bound so repeats of one URI do not spend the budget.
  const redirectUris = [...new Set(normalizedUris)];
  if (redirectUris.length === 0 || redirectUris.length > 5) {
    return {
      error: 'invalid_redirect_uri',
      error_description: 'redirect_uris must contain 1-5 distinct URIs',
    };
  }
  const grantTypes = input.grant_types ?? ['authorization_code'];
  if (
    !Array.isArray(grantTypes) ||
    grantTypes.length === 0 ||
    grantTypes.some(g => g !== 'authorization_code')
  ) {
    return {
      error: 'invalid_client_metadata',
      error_description: 'Only the authorization_code grant is supported',
    };
  }
  const responseTypes = input.response_types ?? ['code'];
  if (
    !Array.isArray(responseTypes) ||
    responseTypes.length === 0 ||
    responseTypes.some(r => r !== 'code')
  ) {
    return {
      error: 'invalid_client_metadata',
      error_description: 'Only the code response type is supported',
    };
  }
  const authMethod = input.token_endpoint_auth_method ?? 'none';
  if (!['none', 'client_secret_post'].includes(authMethod)) {
    return {
      error: 'invalid_client_metadata',
      error_description: 'token_endpoint_auth_method must be none or client_secret_post',
    };
  }
  const { scopes, error: scopeError } = normalizeScopeInput(input.scope);
  if (scopeError) {
    return { error: 'invalid_client_metadata', error_description: scopeError };
  }
  if (input.client_name !== undefined && typeof input.client_name !== 'string') {
    return {
      error: 'invalid_client_metadata',
      error_description: 'client_name must be a string',
    };
  }
  return { redirectUris, grantTypes, responseTypes, authMethod, scopes };
}

/** RFC 7591 §3.2.1-shaped view of a record (epoch seconds, space-joined scope). */
function clientMetadata(record) {
  return {
    client_id: record.client_id,
    client_id_issued_at: record.client_id_issued_at,
    expires_at: Math.floor(record.expires_at / 1000),
    client_name: record.client_name,
    redirect_uris: [...record.redirect_uris],
    grant_types: [...record.grant_types],
    response_types: [...record.response_types],
    token_endpoint_auth_method: record.token_endpoint_auth_method,
    scope: record.scope ? record.scope.join(' ') : undefined,
    client_secret: record.client_secret,
    client_secret_expires_at: record.client_secret_expires_at,
  };
}

/** Registration access tokens are a different prefix from client secrets. */
export const REGISTRATION_ACCESS_TOKEN = REGISTRATION_ACCESS_TOKEN_PREFIX;

export function createOAuthServer(options = {}) {
  const pendingCodes = new Map();
  const registeredClients = new Map();
  const registerRateWindowMs = options.registerRateWindowMs ?? REGISTER_RATE_WINDOW_MS;
  const registerRateMax = options.registerRateMax ?? REGISTER_RATE_MAX;
  const registrationTtlMs = options.registrationTtlMs ?? REGISTRATION_TTL_MS;
  // Exposed as an option so the 503 capacity path is testable without 500 registrations.
  const maxRegisteredClients = options.maxRegisteredClients ?? MAX_REGISTERED_CLIENTS;
  // F5: per-source sliding window so an unauthenticated caller cannot churn the registry.
  const registerWindows = new Map();
  // B1: never derive the sim exemption from live map size — eviction would re-open F4.
  let everRegistered = false;

  function evictExpiredClients() {
    const now = Date.now();
    for (const [id, record] of registeredClients) {
      if (record.expires_at && record.expires_at <= now) {
        registeredClients.delete(id);
      }
    }
    // B4: drop windows whose hits have all aged out, so the map cannot grow per source.
    for (const [key, hits] of registerWindows) {
      if (hits.every(t => now - t >= registerRateWindowMs)) {
        registerWindows.delete(key);
      }
    }
  }

  /** Expired registrations behave like unknown clients. */
  function getClient(clientId) {
    const record = registeredClients.get(clientId);
    if (record?.expires_at && record.expires_at <= Date.now()) {
      registeredClients.delete(clientId);
      return undefined;
    }
    return record;
  }

  function takeRateToken(key) {
    const now = Date.now();
    const hits = (registerWindows.get(key) || []).filter(t => now - t < registerRateWindowMs);
    if (hits.length >= registerRateMax) {
      // Non-blocking 5: never return Retry-After: 0 on a boundary hit.
      registerWindows.set(key, hits);
      const waitMs = registerRateWindowMs - (now - hits[0]);
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)) };
    }
    hits.push(now);
    registerWindows.set(key, hits);
    return { allowed: true };
  }

  /** Resolve + authenticate a management request. */
  function authorizeRegistration(clientId, registrationAccessToken) {
    const record = getClient(clientId);
    if (!record || !record.registration_access_token_hash) {
      return { status: 401, error: 'invalid_token', error_description: 'Unknown client' };
    }
    if (!registrationAccessToken) {
      return {
        status: 401,
        error: 'invalid_token',
        error_description: 'Registration access token required',
      };
    }
    if (!digestEquals(registrationAccessToken, record.registration_access_token_hash)) {
      return {
        status: 401,
        error: 'invalid_token',
        error_description: 'Invalid registration access token',
      };
    }
    return record;
  }

  return {
    /**
     * RFC 7591 dynamic client registration. In-memory like the code store:
     * this is the dev stand-in for the real IdP, so registrations do not
     * survive a restart.
     */
    registerClient(input, { remoteAddress = 'unknown', baseUrl = '' } = {}) {
      if (!dcrEnabled()) {
        return {
          status: 403,
          error: 'invalid_request',
          error_description: 'Dynamic client registration is disabled (CALLFORGE_DCR=off)',
        };
      }
      if (!input || typeof input !== 'object') {
        input = {};
      }
      const rate = takeRateToken(remoteAddress);
      if (!rate.allowed) {
        return {
          status: 429,
          retry_after: rate.retryAfterSeconds,
          error: 'temporarily_unavailable',
          error_description: 'Too many client registration requests; retry later',
        };
      }
      const metadata = validateClientMetadata(input);
      if (metadata.error) {
        return { error: metadata.error, error_description: metadata.error_description };
      }
      const { redirectUris, grantTypes, responseTypes, authMethod, scopes } = metadata;

      // Capacity is checked after validation so a bad request gets its 400 even on a full registry.
      evictExpiredClients();
      if (registeredClients.size >= maxRegisteredClients) {
        return {
          status: 503,
          // RFC 6749 §5.2: a temporarily_unavailable caller should back off
          // rather than retry immediately into the same full registry.
          retry_after: 60,
          error: 'temporarily_unavailable',
          error_description: 'Client registration capacity reached',
        };
      }

      const record = {
        client_id: `cf_client_${b64url(randomBytes(18))}`,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        expires_at: Date.now() + registrationTtlMs,
        client_name: input.client_name ? input.client_name.slice(0, 200) : undefined,
        redirect_uris: [...redirectUris],
        grant_types: [...grantTypes],
        response_types: [...responseTypes],
        token_endpoint_auth_method: authMethod,
        scope: scopes,
      };
      if (authMethod === 'client_secret_post') {
        record.client_secret = b64url(randomBytes(32));
        // F18: verification runs against the digest; the plaintext copy is kept
        // only because RFC 7592 §3.1 requires the AS to be able to return it.
        record.client_secret_hash = digest(record.client_secret);
        // RFC 7591 §3.2.1: required whenever a secret is issued. The secret
        // cannot outlive the registration TTL, so it expires with it.
        record.client_secret_expires_at = Math.floor(record.expires_at / 1000);
      }
      const registrationAccessToken = `${REGISTRATION_ACCESS_TOKEN_PREFIX}${b64url(randomBytes(32))}`;
      record.registration_access_token_hash = digest(registrationAccessToken);
      record.client_uri = `${baseUrl}/oauth/register/${record.client_id}`;
      registeredClients.set(record.client_id, record);
      everRegistered = true;
      return {
        client: {
          ...clientMetadata(record),
          registration_access_token: registrationAccessToken,
          registration_client_uri: `${baseUrl}/oauth/register/${record.client_id}`,
        },
      };
    },

    /**
     * Authorization endpoint (simulation IdP step): records the server-side
     * tenant + role binding and issues a single-use code bound to PKCE.
     */
    authorize({
      tenant_id,
      client_id = 'callforge-sim',
      role = 'operator',
      scope,
      redirect_uri,
      resource,
      code_challenge,
      code_challenge_method = 'S256',
    }) {
      if (!tenant_id) {
        return { error: 'tenant_id required' };
      }
      if (!ROLES[role]) {
        return { error: `Unknown role: ${role}` };
      }
      if (!code_challenge) {
        return { error: 'code_challenge required (PKCE)' };
      }
      if (code_challenge_method !== 'S256') {
        return { error: 'Only S256 code_challenge_method supported' };
      }
      // RFC 8707: an asserted resource must be one this server actually protects,
      // compared in canonical form so trailing slashes and host case do not 400.
      const canonicalResource = resource === undefined ? null : canonicalResourceUrl(resource);
      if (resource !== undefined && canonicalResource === null) {
        return { error: `Unsupported resource: ${resource}` };
      }
      if (canonicalResource !== null && !acceptedAudiences().has(canonicalResource)) {
        return { error: `Unsupported resource: ${resource}` };
      }
      // RFC 7591: a registered client must present one of its registered
      // redirect URIs and may not exceed the scope it registered with.
      const client = getClient(client_id);
      // An omitted scope falls back to what the client registered for, so a
      // client registered with `scope` is not forced to repeat it (which used
      // to fall back to `['read']` and trip the registration cap). A space
      // separated string is honoured as well as an array.
      // N2 (decided decision, not accident): RFC 7591 §2 says an omitted
      // `scope` means the AS may grant whatever the caller is entitled to, so a
      // client registered *without* `scope` has no registration cap and the
      // role scopes alone bound it. A client that registers `scope` gets that
      // as its cap, and as its default when it omits the parameter.
      let requested;
      if (scope === undefined) {
        requested = client?.scope ? [...client.scope] : ['read'];
      } else {
        requested = (Array.isArray(scope) ? scope : String(scope).split(' '))
          .map(s => String(s).trim())
          .filter(Boolean);
      }
      if (requested.length === 0) {
        return { error: 'No scope requested: send at least one scope or omit the parameter' };
      }
      if (requested.some(s => !ALL_SCOPES.has(s))) {
        return { error: 'Unknown scope requested' };
      }
      const roleScopes = new Set(ROLES[role]);
      // The sim client is only implicit: it is not a registered client, so a
      // production-shaped deployment (SIMULATION_MODE=false) must use DCR.
      const simAllowed =
        client_id === 'callforge-sim' &&
        (!everRegistered || process.env.SIMULATION_MODE !== 'false');
      if (!client && !simAllowed) {
        return { error: `Unknown client_id: ${client_id}` };
      }
      if (client) {
        if (!redirect_uri) {
          return { error: 'redirect_uri required for registered clients' };
        }
        if (!client.redirect_uris.some(r => sameRedirectUri(r, redirect_uri))) {
          return { error: `Unregistered redirect_uri: ${redirect_uri}` };
        }
        if (client.scope && requested.some(s => !client.scope.includes(s))) {
          return { error: 'Requested scope exceeds the client registration' };
        }
      }
      const granted = requested.filter(s => roleScopes.has(s));
      if (granted.length === 0) {
        return { error: 'Role does not allow any requested scope' };
      }

      const code = b64url(randomBytes(24));
      pendingCodes.set(code, {
        tenant_id,
        client_id,
        // F13: RFC 6749 §4.1.3 makes redirect_uri mandatory at the token
        // endpoint when it was sent at authorize; bind it to the code.
        redirect_uri: redirect_uri || null,
        role,
        scope: granted,
        resource: canonicalResource,
        code_challenge,
        expires_at: Date.now() + CODE_TTL_MS,
        used: false,
      });
      return { code, expires_in: CODE_TTL_MS / 1000, resource: canonicalResource };
    },

    /** Token endpoint: exchange code + verifier for a signed access token. */
    exchange({
      grant_type = 'authorization_code',
      code,
      code_verifier,
      client_id = 'callforge-sim',
      client_secret,
      redirect_uri,
    }) {
      if (grant_type !== 'authorization_code') {
        return { error: 'unsupported_grant_type', error_description: 'Unsupported grant_type' };
      }
      const record = pendingCodes.get(code);
      if (!record) {
        return { error: 'invalid_grant', error_description: 'Invalid authorization code' };
      }
      if (record.used) {
        return { error: 'invalid_grant', error_description: 'Authorization code already used' };
      }
      if (record.expires_at < Date.now()) {
        return { error: 'invalid_grant', error_description: 'Authorization code expired' };
      }
      if (record.client_id !== client_id) {
        return { error: 'invalid_grant', error_description: 'Client mismatch' };
      }
      // F13: the code, not the request, decides which redirect_uri is legal.
      if (record.redirect_uri) {
        if (!redirect_uri) {
          return { error: 'invalid_grant', error_description: 'redirect_uri required' };
        }
        if (!sameRedirectUri(record.redirect_uri, redirect_uri)) {
          return { error: 'invalid_grant', error_description: 'redirect_uri mismatch' };
        }
      }
      const client = getClient(record.client_id);
      // Deleting a registration revokes its outstanding codes too; only the
      // implicit simulation client has no registry entry.
      if (!client && record.client_id !== 'callforge-sim') {
        return { error: 'invalid_grant', error_description: 'Unknown client' };
      }
      if (client?.token_endpoint_auth_method === 'client_secret_post') {
        if (!digestEquals(client_secret || '', client.client_secret_hash || '')) {
          // F19: the code stays redeemable so a corrected secret retry works.
          return {
            status: 401,
            error: 'invalid_client',
            error_description: 'Client authentication failed',
          };
        }
      }
      const presented = code_verifier ? Buffer.from(pkceS256(code_verifier)) : Buffer.alloc(0);
      const expected = Buffer.from(record.code_challenge);
      const verifierOk =
        presented.length === expected.length && timingSafeEqual(presented, expected);
      if (!verifierOk) {
        // OAuth 2.1: invalidate the code after a failed PKCE check (F5).
        record.used = true;
        return { error: 'invalid_grant', error_description: 'PKCE verification failed' };
      }
      record.used = true;
      const now = Math.floor(Date.now() / 1000);
      const access_token = sign({
        iss: ISSUER,
        aud: record.resource || AUDIENCE,
        sub: record.tenant_id,
        tenant_id: record.tenant_id,
        role: record.role,
        scope: record.scope,
        iat: now,
        exp: now + TOKEN_TTL_SECONDS,
        jti: b64url(randomBytes(16)),
      });
      return {
        access_token,
        token_type: 'Bearer',
        expires_in: TOKEN_TTL_SECONDS,
        scope: record.scope.join(' '),
      };
    },

    /**
     * RFC 7592 §2 management read (GET). Authentication is the
     * registration_access_token issued at registration; an unknown or expired
     * client id and a wrong token both answer 401 so ids are not enumerable.
     */
    readRegisteredClient(clientId, registrationAccessToken) {
      const record = authorizeRegistration(clientId, registrationAccessToken);
      if (record.error) {
        return record;
      }
      return { client: { ...clientMetadata(record), registration_client_uri: record.client_uri } };
    },

    /**
     * RFC 7592 §3 full metadata replacement (PUT). The client id is immutable,
     * the secret is not rotated here, and the redirect/scope rules are the
     * registration ones so an update cannot widen what it was not granted.
     */
    updateRegisteredClient(clientId, registrationAccessToken, input) {
      const record = authorizeRegistration(clientId, registrationAccessToken);
      if (record.error) {
        return record;
      }
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return {
          status: 400,
          error: 'invalid_client_metadata',
          error_description: 'Body must be a JSON object',
        };
      }
      if (input.client_id !== undefined && input.client_id !== clientId) {
        return {
          status: 400,
          error: 'invalid_client_metadata',
          error_description: 'client_id is immutable',
        };
      }
      const metadata = validateClientMetadata(input);
      if (metadata.error) {
        return {
          status: 400,
          error: metadata.error,
          error_description: metadata.error_description,
        };
      }
      record.redirect_uris = [...metadata.redirectUris];
      record.grant_types = [...metadata.grantTypes];
      record.response_types = [...metadata.responseTypes];
      record.token_endpoint_auth_method = metadata.authMethod;
      record.scope = metadata.scopes;
      // RFC 7592 §3: an omitted client_name clears it rather than persisting
      // a stale value the client no longer asserts.
      record.client_name = input.client_name ? input.client_name.slice(0, 200) : undefined;
      // A confidential client without a secret cannot authenticate, and a
      // public client should not keep returning one, so the secret follows the
      // declared auth method instead of lingering from an earlier state.
      if (metadata.authMethod === 'client_secret_post' && !record.client_secret_hash) {
        record.client_secret = b64url(randomBytes(32));
        record.client_secret_hash = digest(record.client_secret);
        record.client_secret_expires_at = Math.floor(record.expires_at / 1000);
      } else if (metadata.authMethod === 'none') {
        delete record.client_secret;
        delete record.client_secret_hash;
        delete record.client_secret_expires_at;
      }
      return { client: { ...clientMetadata(record), registration_client_uri: record.client_uri } };
    },

    /** RFC 7592 §4 delete. The secret and token die with the record. */
    deleteRegisteredClient(clientId, registrationAccessToken) {
      const record = authorizeRegistration(clientId, registrationAccessToken);
      if (record.error) {
        return record;
      }
      registeredClients.delete(clientId);
      return { deleted: true };
    },

    /** Extract + verify Bearer context from a request. */
    authenticate(req) {
      const header = req.headers?.authorization || req.headers?.Authorization;
      if (!header || !header.startsWith('Bearer ')) {
        return { valid: false, status: 401, error: 'Missing or invalid Authorization header' };
      }
      const result = validateAccessToken(header.slice(7));
      if (!result.valid) {
        return { valid: false, status: 401, error: result.error };
      }
      return { valid: true, context: result.context };
    },

    /** Enforce required scopes on an authenticated context. */
    authorizeScopes(context, required) {
      if (!hasScopes(context, required)) {
        return {
          authorized: false,
          status: 403,
          error: `Insufficient scope: requires ${required.join(',')}`,
        };
      }
      return { authorized: true };
    },
  };
}
