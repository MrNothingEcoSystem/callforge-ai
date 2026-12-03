/**
 * CALLFORGE AI — HTTP Server (Simulation Mode)
 * v0.2 Simulation Baseline
 *
 * Provides REST endpoints for simulation, health checks,
 * and webhook handling (disabled in v0.2).
 */

import { createServer } from 'http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { parse } from 'url';
import { initDatabase, getDatabase, closeStore } from './store.mjs';
import { createAuditLogger } from './audit.mjs';
import {
  createOAuthServer,
  ISSUER,
  AUDIENCE,
  protectedResourceMetadata,
  resourceUrl,
  ALL_SCOPES,
} from './oauth.mjs';
import { receiveWebhook } from './workflow/webhookInbox.mjs';
import { runRecovery } from './workflow/recovery.mjs';
import { createDispatcher } from './workflow/dispatcher.mjs';

const PORT = process.env.PORT || 3000;
const SIMULATION_MODE = process.env.SIMULATION_MODE !== 'false'; // Default true for v0.2

// F6: bound the buffered body so one unauthenticated POST cannot exhaust memory.
const MAX_JSON_BODY_BYTES = 64 * 1024;

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    // F6 follow-up: accumulate raw Buffer chunks and decode once. Decoding each
    // chunk to a string silently splits multi-byte characters at chunk
    // boundaries (U+FFFD corruption) and makes the cap measure re-encoded bytes
    // rather than bytes received.
    const chunks = [];
    let length = 0;
    let tooLarge = false;
    req.on('data', chunk => {
      if (tooLarge) {
        return;
      }
      length += chunk.length;
      if (length > MAX_JSON_BODY_BYTES) {
        tooLarge = true;
        omitChunks(chunks);
        reject(
          Object.assign(new Error('Request body too large'), {
            status: 413,
            oauthError: 'invalid_request',
          }),
        );
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (e) {
        // F9: malformed JSON is a client error, not a 500.
        reject(
          Object.assign(e instanceof Error ? e : new Error('Malformed JSON'), {
            status: 400,
            oauthError: 'invalid_request',
          }),
        );
      }
    });
    req.on('error', reject);
  });
}

/** Drop buffered chunks so an oversize body stops pinning memory while it drains. */
function omitChunks(chunks) {
  chunks.length = 0;
}

/**
 * B3: behind Traefik every caller shares the proxy's socket address, so the
 * limiter keys on exactly one trusted X-Forwarded-For hop when opted in.
 * Trusting XFF unconditionally would let a direct caller mint a new key per request.
 */
function clientAddress(req) {
  if (process.env.CALLFORGE_TRUST_PROXY === 'true') {
    const forwarded = req.headers?.['x-forwarded-for'];
    const hop = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    if (hop && typeof hop === 'string' && hop.trim()) {
      return hop.split(',')[0].trim();
    }
  }
  return req.socket?.remoteAddress;
}

/** RFC 6749 §5.2 wire shape: machine-readable code plus a description. */
/**
 * F14: RFC 8414 §2 wants absolute endpoint URLs in discovery. Prefer the
 * published origin, else reconstruct from the request (honouring the proxy
 * header) so a proxied deployment still advertises its own scheme.
 */
function publicBaseUrl(req) {
  const configured = process.env.CALLFORGE_PUBLIC_URL;
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  const proto = String(req.headers['x-forwarded-proto'] || 'http')
    .split(',')[0]
    .trim();
  return `${proto}://${req.headers.host || 'localhost'}`;
}

function sendOAuthError(res, err, fallbackStatus = 400) {
  const status = err?.status || fallbackStatus;
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
  };
  if ((status === 429 || status === 503) && err?.retry_after) {
    headers['Retry-After'] = String(err.retry_after);
  }
  res.writeHead(status, headers);
  res.end(
    JSON.stringify({
      error: err?.oauthError || err?.error || 'invalid_request',
      error_description: err?.error_description || err?.message,
    }),
  );
}

class CallforgeHttpServer {
  constructor(options = {}) {
    this.server = null;
    this.auditLogger = null;
    this.oauth = createOAuthServer(options.oauthOptions);
    this.recoveryDone = false;
    this.dispatcher = null;
  }

  async initialize() {
    await initDatabase();
    // M03-2: crash recovery before /ready is reported healthy.
    const recovery = runRecovery(getDatabase());
    this.recoveryDone = true;
    this.dispatcher = createDispatcher(getDatabase());
    this.dispatcher.start();
    this.auditLogger = createAuditLogger();
    await this.auditLogger.initialize();

    await this.auditLogger.log({
      event_type: 'http_server_initialized',
      actor_type: 'system',
      action: 'initialize_http_server',
      payload: { simulation_mode: SIMULATION_MODE, port: PORT, recovery },
    });
  }

  start() {
    this.server = createServer(async (req, res) => {
      const parsedUrl = parse(req.url, true);
      const path = parsedUrl.pathname;
      const method = req.method;

      // CORS headers
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

      if (method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      try {
        await this.routeRequest(req, res, path, method, parsedUrl.query);
      } catch (error) {
        console.error('Request error:', error);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Internal server error' }));
      }
    });

    this.server.listen(PORT, () => {
      // Report the bound port, not the configured one, so PORT=0 ephemeral binds are observable.
      const address = this.server.address();
      const boundPort = address && typeof address === 'object' ? address.port : PORT;
      console.log(
        `CALLFORGE HTTP server listening on port ${boundPort} (simulation: ${SIMULATION_MODE})`,
      );
    });
  }

  async routeRequest(req, res, path, method, query) {
    // F14: absolute URLs in discovery need the deployment's own origin.
    const base = publicBaseUrl(req);
    // Health check
    if (path === '/health' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          service: 'callforge',
          version: '0.2.0',
          simulation_mode: SIMULATION_MODE,
          timestamp: new Date().toISOString(),
        }),
      );
      return;
    }

    // Readiness check — 503 until M03-2 crash recovery has completed.
    if (path === '/ready' && method === 'GET') {
      const db = this.recoveryDone ? getDatabase() : null;
      const result = db ? db.prepare('SELECT 1').get() : null;
      res.writeHead(result ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ready: !!result,
          database: !!result,
          recovery: this.recoveryDone,
          timestamp: new Date().toISOString(),
        }),
      );
      return;
    }

    // OAuth 2.1 endpoints (M02): authorize + token + discovery
    if (path === '/oauth/authorize' && method === 'POST') {
      await this.handleOAuthAuthorize(req, res);
      return;
    }
    if (path === '/oauth/token' && method === 'POST') {
      await this.handleOAuthToken(req, res);
      return;
    }
    // RFC 7592 client management (M09 §7B): authenticated by the per-client
    // registration access token, so it sits beside the open registration POST.
    if (path.startsWith('/oauth/register/')) {
      await this.handleOAuthClientManagement(req, res, path.slice('/oauth/register/'.length));
      return;
    }
    if (path === '/oauth/register' && method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'POST' });
      res.end(JSON.stringify({ error: 'invalid_request', error_description: 'Use POST' }));
      return;
    }
    // RFC 7591 dynamic client registration (M09 §7B): unauthenticated, like
    // the rest of the simulation authorization server.
    if (path === '/oauth/register' && method === 'POST') {
      await this.handleOAuthRegister(req, res);
      return;
    }
    if (path === '/.well-known/oauth-authorization-server' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          issuer: ISSUER,
          audience: AUDIENCE,
          authorization_endpoint: new URL('/oauth/authorize', base).href,
          token_endpoint: new URL('/oauth/token', base).href,
          registration_endpoint: new URL('/oauth/register', base).href,
          scopes_supported: [...ALL_SCOPES],
          code_challenge_methods_supported: ['S256'],
          grant_types_supported: ['authorization_code'],
          response_types_supported: ['code'],
          token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
          client_id_metadata_document_supported: false,
        }),
      );
      return;
    }

    // RFC 9728 protected-resource metadata (M09): unauthenticated discovery.
    if (
      (path === '/.well-known/oauth-protected-resource' ||
        path === '/.well-known/oauth-protected-resource/mcp') &&
      method === 'GET'
    ) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(protectedResourceMetadata()));
      return;
    }

    // Simulation endpoints (v0.2 only) — M02: authenticated + scoped
    if (SIMULATION_MODE) {
      if (path === '/simulate/call' && method === 'POST') {
        await this.handleSimulateCall(req, res);
        return;
      }
      if (path === '/simulate/conversation' && method === 'POST') {
        await this.handleSimulateConversation(req, res);
        return;
      }
      if (path === '/simulate/status' && method === 'GET') {
        await this.handleSimulateStatus(req, res, query);
        return;
      }
    }

    // Webhook endpoints (M03-2): HMAC-verified store; 202 stored, 200 duplicate, 401 on bad signature (nothing stored)
    if (path.startsWith('/webhook/')) {
      await this.handleWebhook(req, res, path.slice('/webhook/'.length));
      return;
    }

    // 404
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }

  /** M03-2: HMAC-verified webhook store. 401 + nothing stored on failure. */
  async handleWebhook(req, res, provider) {
    // F5: single-segment provider identifiers only.
    if (!/^[a-z0-9._-]{1,64}$/i.test(provider || '')) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid provider identifier' }));
      return;
    }
    // F4: bounded body — enforced before buffering, so oversize payloads
    // are rejected without ever reading the full stream into memory.
    const maxBytes = Number(process.env.MAX_WEBHOOK_BODY_BYTES || 1048576);
    const chunks = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > maxBytes) {
        req.destroy?.();
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Webhook payload too large', max_bytes: maxBytes }));
        return;
      }
      chunks.push(chunk);
    }
    const rawBody = Buffer.concat(chunks).toString();
    const secret = process.env.WEBHOOK_SECRET || '';
    const signature = req.headers['x-signature'] || '';
    if (!secret) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Webhook receiver not configured' }));
      return;
    }
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    const given = Buffer.from(signature);
    const want = Buffer.from(expected);
    if (given.length !== want.length || !timingSafeEqual(given, want)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid webhook signature' }));
      return;
    }
    const dedupKey = req.headers['x-dedup-key'] || undefined;
    const result = receiveWebhook(getDatabase(), {
      provider: provider || 'unknown',
      dedupKey,
      rawBody,
      signature,
    });
    res.writeHead(result.stored ? 202 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ stored: result.stored, id: result.row.id }));
  }

  /** M02: authenticate + scope-check. Returns context or sends error response. */
  guard(req, res, requiredScopes) {
    const auth = this.oauth.authenticate(req);
    if (!auth.valid) {
      // RFC 6750 + RFC 9728: point the client at the metadata document.
      res.setHeader('WWW-Authenticate', this.wwwAuthenticate());
      res.writeHead(auth.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: auth.error }));
      return null;
    }
    const check = this.oauth.authorizeScopes(auth.context, requiredScopes);
    if (!check.authorized) {
      res.setHeader('WWW-Authenticate', this.wwwAuthenticate(requiredScopes));
      res.writeHead(check.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: check.error }));
      return null;
    }
    return auth.context;
  }

  /**
   * RFC 9728 §5 challenge value: the metadata URL (when the deployment has a
   * public origin) plus the least-privilege scope the caller should re-request.
   */
  wwwAuthenticate(scope) {
    const resource = resourceUrl();
    const params = [];
    if (resource) {
      const origin = new URL(resource).origin;
      params.push(`resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`);
    }
    if (scope) {
      params.push(`scope="${scope.join(' ')}"`);
    }
    return params.length ? `Bearer ${params.join(', ')}` : 'Bearer';
  }

  /** M02: a client-supplied tenant_id must never widen the token tenant. */
  rejectTenantMismatch(res, claimedTenantId, context) {
    if (claimedTenantId && claimedTenantId !== context.tenantId) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({ error: 'Tenant mismatch: token tenant does not match request tenant' }),
      );
      return true;
    }
    return false;
  }

  async handleOAuthAuthorize(req, res) {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendOAuthError(res, err);
      return;
    }
    const result = this.oauth.authorize(body);
    if (result.error) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: result.error }));
      return;
    }
    await this.auditLogger.log({
      tenant_id: body.tenant_id,
      event_type: 'oauth_authorize',
      actor_type: 'system',
      action: 'authorize',
      payload: { client_id: body.client_id || 'callforge-sim', role: body.role || 'operator' },
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
  }

  async handleOAuthRegister(req, res) {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      void this.auditRegisterFailure(req, err.oauthError || 'invalid_request', err.message).catch(
        () => {},
      );
      sendOAuthError(res, err);
      return;
    }
    const result = this.oauth.registerClient(body, {
      remoteAddress: clientAddress(req),
      baseUrl: publicBaseUrl(req),
    });
    if (result.error) {
      // F16: a rejected or capped registration must leave a trail.
      void this.auditRegisterFailure(req, result.error, result.error_description).catch(() => {});
      sendOAuthError(res, result);
      return;
    }
    await this.auditLogger.log({
      tenant_id: null,
      event_type: 'oauth_register',
      actor_type: 'system',
      action: 'register',
      payload: {
        client_id: result.client.client_id,
        redirect_uris: result.client.redirect_uris,
        token_endpoint_auth_method: result.client.token_endpoint_auth_method,
      },
    });
    // RFC 7591 §3.2.1 requires no-store on the registration response.
    res.writeHead(201, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
    });
    res.end(JSON.stringify(result.client));
  }

  async handleOAuthClientManagement(req, res, rawClientId) {
    const method = req.method;
    if (!['GET', 'PUT', 'DELETE'].includes(method)) {
      res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'GET, PUT, DELETE' });
      res.end(
        JSON.stringify({ error: 'invalid_request', error_description: 'Use GET, PUT or DELETE' }),
      );
      return;
    }
    let clientId;
    try {
      clientId = decodeURIComponent(rawClientId);
    } catch {
      clientId = rawClientId;
    }
    const header = req.headers?.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';

    let result;
    if (method === 'GET') {
      result = this.oauth.readRegisteredClient(clientId, token);
    } else if (method === 'DELETE') {
      result = this.oauth.deleteRegisteredClient(clientId, token);
    } else {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendOAuthError(res, err);
        return;
      }
      result = this.oauth.updateRegisteredClient(clientId, token, body);
    }
    if (result.error) {
      // RFC 7592 §2.3: management failures are OAuth error responses.
      if (result.status === 401) {
        res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
      }
      sendOAuthError(res, result, 400);
      return;
    }
    if (method !== 'GET') {
      await this.auditLogger.log({
        tenant_id: null,
        event_type: 'oauth_client_management',
        actor_type: 'system',
        action: method === 'DELETE' ? 'delete' : 'update',
        payload: { client_id: clientId },
      });
    }
    if (result.deleted) {
      res.writeHead(204, { 'Cache-Control': 'no-store', Pragma: 'no-cache' });
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
    });
    res.end(JSON.stringify(result.client));
  }

  async auditRegisterFailure(req, error, errorDescription) {
    await this.auditLogger.log({
      tenant_id: null,
      event_type: 'oauth_register_rejected',
      actor_type: 'system',
      action: 'register',
      payload: {
        error,
        error_description: errorDescription,
        remote_address: clientAddress(req),
      },
    });
  }

  async handleOAuthToken(req, res) {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendOAuthError(res, err);
      return;
    }
    const result = this.oauth.exchange(body);
    if (result.error) {
      sendOAuthError(res, result);
      return;
    }
    // RFC 6749 §5.1: token responses must not be cached.
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
    });
    res.end(JSON.stringify(result));
  }

  async handleSimulateCall(req, res) {
    const context = this.guard(req, res, ['simulate']);
    if (!context) {
      return;
    }
    const tenant_id = context.tenantId;
    // N1: unbounded string accumulation carried the per-chunk decode bug
    // (U+FFFD on split multi-byte characters) and had no body cap. Share the
    // hardened reader so both limits hold here too.
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendOAuthError(res, err);
      return;
    }

    const {
      tenant_id: claimed_tenant_id,
      idempotency_key,
      direction,
      from_number,
      to_number,
      language,
      voice_config,
      business_context,
    } = body && typeof body === 'object' ? body : {};

    if (this.rejectTenantMismatch(res, claimed_tenant_id, context)) {
      return;
    }
    if (!idempotency_key || !direction) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing required fields: idempotency_key, direction' }));
      return;
    }

    const db = getDatabase();

    // Check idempotency
    const existing = db
      .prepare('SELECT * FROM call_intents WHERE tenant_id = ? AND idempotency_key = ?')
      .get(tenant_id, idempotency_key);
    if (existing) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          call_intent_id: existing.id,
          status: existing.status,
          idempotent: true,
          message: 'Call intent already exists (idempotent)',
        }),
      );
      return;
    }

    // Create call intent
    const callIntentId = crypto.randomUUID();

    db.prepare(
      `
      INSERT INTO call_intents (id, tenant_id, idempotency_key, direction, from_number, to_number, language, voice_config, business_context, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
    `,
    ).run(
      callIntentId,
      tenant_id,
      idempotency_key,
      direction,
      from_number || null,
      to_number || null,
      language || 'en',
      JSON.stringify(voice_config || {}),
      JSON.stringify(business_context || {}),
    );

    // Log audit event
    await this.auditLogger.log({
      tenant_id,
      event_type: 'call_intent_created',
      actor_type: 'system',
      action: 'simulate_call',
      resource_type: 'call_intent',
      resource_id: callIntentId,
      payload: { direction, language, idempotency_key },
    });

    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        call_intent_id: callIntentId,
        status: 'pending',
        idempotent: false,
        message: 'Call intent created (simulation mode)',
      }),
    );
  }

  async handleSimulateConversation(req, res) {
    const context = this.guard(req, res, ['read']);
    if (!context) {
      return;
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendOAuthError(res, err);
      return;
    }

    const { language, scenario } = body && typeof body === 'object' ? body : {};

    if (!language || !scenario) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing required fields: language, scenario' }));
      return;
    }

    // Conversation fixtures are intentionally global seeded data (no tenant
    // column in conversation_fixtures); the endpoint is still authenticated
    // + scope-checked above. Tenant-scoped fixtures require a schema change
    // and must not be added without tenant filtering (M02 audit F4).
    const db = getDatabase();
    const fixture = db
      .prepare('SELECT * FROM conversation_fixtures WHERE language = ? AND scenario = ?')
      .get(language, scenario);

    if (!fixture) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `No fixture found for ${language}/${scenario}` }));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        language: fixture.language,
        scenario: fixture.scenario,
        turns: JSON.parse(fixture.turns),
        expected_outcome: fixture.expected_outcome,
      }),
    );
  }

  async handleSimulateStatus(req, res, query) {
    const context = this.guard(req, res, ['read']);
    if (!context) {
      return;
    }
    const tenant_id = context.tenantId;
    const { tenant_id: claimed_tenant_id, call_intent_id } = query;

    if (this.rejectTenantMismatch(res, claimed_tenant_id, context)) {
      return;
    }
    if (!call_intent_id) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing call_intent_id query parameter' }));
      return;
    }

    const db = getDatabase();
    const intent = db
      .prepare('SELECT * FROM call_intents WHERE id = ? AND tenant_id = ?')
      .get(call_intent_id, tenant_id);

    if (!intent) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Call intent not found' }));
      return;
    }

    const events = db
      .prepare('SELECT * FROM call_events WHERE call_intent_id = ? ORDER BY sequence_number')
      .all(call_intent_id);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        call_intent: {
          id: intent.id,
          tenant_id: intent.tenant_id,
          direction: intent.direction,
          from_number: intent.from_number,
          to_number: intent.to_number,
          status: intent.status,
          language: intent.language,
          created_at: intent.created_at,
          dispatched_at: intent.dispatched_at,
          completed_at: intent.completed_at,
        },
        events: events.map(e => ({
          id: e.id,
          event_type: e.event_type,
          payload: JSON.parse(e.payload),
          provider_event_id: e.provider_event_id,
          provider_name: e.provider_name,
          sequence_number: e.sequence_number,
          created_at: e.created_at,
        })),
      }),
    );
  }

  async shutdown() {
    if (this.server) {
      await new Promise(resolve => this.server.close(() => resolve(undefined)));
    }
    await closeStore();
  }
}

// Start server if run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  const server = new CallforgeHttpServer();
  await server.initialize();
  server.start();

  process.on('SIGINT', async () => {
    await server.shutdown();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    await server.shutdown();
    process.exit(0);
  });
}

export { CallforgeHttpServer };
