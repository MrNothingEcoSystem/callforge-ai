import { afterAll, beforeAll, describe, expect, it } from 'vitest';
process.env.CALLFORGE_ALLOW_DEV_SECRET ??= 'true';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import { CallforgeHttpServer } from '../server.mjs';
import { createOAuthServer, generateCodeVerifier, pkceS256 } from '../oauth.mjs';
import { generateId, getDatabase, setTestDatabasePath } from '../store.mjs';

const TEST_DB_DIR = mkdtempSync(join(tmpdir(), 'callforge-m09-dcr-'));
const TEST_DB_PATH = join(TEST_DB_DIR, 'callforge.db');
const REDIRECT = 'https://chatgpt.example.com/connector_platform_oauth_redirect';

function request(port, method, path, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
      },
      res => {
        let data = '';
        res.on('data', c => {
          data += c;
        });
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(data || '{}') }),
        );
      },
    );
    req.on('error', reject);
    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

function requestRaw(port, method, path, payload) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      res => {
        let data = '';
        res.on('data', c => {
          data += c;
        });
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(data || '{}') }),
        );
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

function listener(instance) {
  return (req, res) => {
    const url = new URL(req.url, 'http://x');
    instance
      .routeRequest(req, res, url.pathname, req.method, Object.fromEntries(url.searchParams))
      .catch(() => {
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
        }
        res.end(JSON.stringify({ error: 'server_error' }));
      });
  };
}

describe('M09 §7B RFC 7591 dynamic client registration', () => {
  const tenantA = generateId();
  let server;
  let port;

  beforeAll(async () => {
    mkdirSync(TEST_DB_DIR, { recursive: true });
    setTestDatabasePath(TEST_DB_PATH);
    server = new CallforgeHttpServer();
    await server.initialize();
    getDatabase()
      .prepare('INSERT INTO tenants (id, name, settings) VALUES (?, ?, ?)')
      .run(tenantA, 'A', '{}');
    server.server = http.createServer(listener(server));
    await new Promise(resolve => server.server.listen(0, resolve));
    port = server.server.address().port;
  });

  afterAll(async () => {
    await server.shutdown();
    rmSync(TEST_DB_DIR, { recursive: true, force: true });
  });

  it('registers a public client and echoes the registered metadata', async () => {
    const res = await request(port, 'POST', '/oauth/register', {
      body: { client_name: 'ChatGPT', redirect_uris: [REDIRECT], scope: 'read simulate' },
    });
    expect(res.status).toBe(201);
    expect(res.body.client_id).toMatch(/^cf_client_/);
    expect(res.body.token_endpoint_auth_method).toBe('none');
    expect(res.body.client_secret).toBeUndefined();
    expect(res.body.redirect_uris).toEqual([REDIRECT]);
    expect(res.body.grant_types).toEqual(['authorization_code']);
    expect(res.body.response_types).toEqual(['code']);
    expect(res.body.scope).toBe('read simulate');
    expect(typeof res.body.client_id_issued_at).toBe('number');
  });

  it('advertises the registration endpoint and supported client auth methods', async () => {
    const res = await request(port, 'GET', '/.well-known/oauth-authorization-server');
    expect(res.status).toBe(200);
    expect(res.body.registration_endpoint).toBe(`http://127.0.0.1:${port}/oauth/register`);
    expect(res.body.authorization_endpoint).toBe(`http://127.0.0.1:${port}/oauth/authorize`);
    expect(res.body.token_endpoint).toBe(`http://127.0.0.1:${port}/oauth/token`);
    expect(res.body.token_endpoint_auth_methods_supported).toEqual(['none', 'client_secret_post']);
    expect(res.body.response_types_supported).toEqual(['code']);
    expect(res.body.client_id_metadata_document_supported).toBe(false);
    expect(res.body.scopes_supported).toContain('audit');
  });

  it('rejects missing, empty and over-long redirect_uris as invalid_redirect_uri', async () => {
    for (const redirect_uris of [
      undefined,
      [],
      [
        'https://a.example/cb',
        'https://b.example/cb',
        'https://c.example/cb',
        'https://d.example/cb',
        'https://e.example/cb',
        'https://f.example/cb',
      ],
    ]) {
      const res = await request(port, 'POST', '/oauth/register', { body: { redirect_uris } });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('invalid_redirect_uri');
    }
  });

  it('requires https except on loopback and rejects fragments', async () => {
    for (const uri of [
      'http://chatgpt.example.com/cb',
      'https://chatgpt.example.com/cb#frag',
      'not-a-url',
    ]) {
      const res = await request(port, 'POST', '/oauth/register', {
        body: { redirect_uris: [uri] },
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('invalid_redirect_uri');
    }
    for (const uri of [
      'http://localhost:1455/auth/callback',
      'http://127.0.0.1:8080/cb',
      'http://[::1]:9999/cb',
    ]) {
      const res = await request(port, 'POST', '/oauth/register', {
        body: { redirect_uris: [uri] },
      });
      expect(res.status).toBe(201);
    }
  });

  it('rejects unsupported grant/response types, auth methods and scopes', async () => {
    const cases = [
      { redirect_uris: [REDIRECT], grant_types: ['client_credentials'] },
      { redirect_uris: [REDIRECT], response_types: ['token'] },
      { redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_basic' },
      { redirect_uris: [REDIRECT], scope: 'read teleport' },
      { redirect_uris: [REDIRECT], scope: '' },
      { redirect_uris: [REDIRECT], client_name: 42 },
    ];
    for (const body of cases) {
      const res = await request(port, 'POST', '/oauth/register', { body });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('invalid_client_metadata');
    }
  });

  it('completes the full flow for a registered public client', async () => {
    const reg = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT], scope: 'read' },
    });
    const clientId = reg.body.client_id;
    const verifier = generateCodeVerifier();
    const auth = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: clientId,
        redirect_uri: REDIRECT,
        role: 'operator',
        scope: ['read'],
        code_challenge: pkceS256(verifier),
      },
    });
    expect(auth.status).toBe(200);
    const token = await request(port, 'POST', '/oauth/token', {
      body: {
        code: auth.body.code,
        code_verifier: verifier,
        client_id: clientId,
        redirect_uri: REDIRECT,
      },
    });
    expect(token.status).toBe(200);
    expect(token.body.token_type).toBe('Bearer');
  });

  it('rejects an unknown client_id and an unregistered redirect_uri', async () => {
    const unknown = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: 'cf_client_made_up',
        redirect_uri: REDIRECT,
        code_challenge: pkceS256(generateCodeVerifier()),
      },
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toContain('Unknown client_id');

    const reg = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT] },
    });
    for (const body of [
      { redirect_uri: undefined },
      { redirect_uri: 'https://attacker.example/cb' },
    ]) {
      const res = await request(port, 'POST', '/oauth/authorize', {
        body: {
          tenant_id: tenantA,
          client_id: reg.body.client_id,
          ...body,
          code_challenge: pkceS256(generateCodeVerifier()),
        },
      });
      expect(res.status).toBe(400);
    }
  });

  it('rejects scopes above the client registration', async () => {
    const reg = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT], scope: 'read' },
    });
    const res = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: REDIRECT,
        role: 'tenant_admin',
        scope: ['read', 'admin'],
        code_challenge: pkceS256(generateCodeVerifier()),
      },
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('exceeds the client registration');
  });

  it('requires the client secret at token exchange for confidential clients', async () => {
    const reg = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_post' },
    });
    const clientId = reg.body.client_id;
    const secret = reg.body.client_secret;
    expect(secret).toBeTruthy();

    const mint = async () => {
      const verifier = generateCodeVerifier();
      const auth = await request(port, 'POST', '/oauth/authorize', {
        body: {
          tenant_id: tenantA,
          client_id: clientId,
          redirect_uri: REDIRECT,
          code_challenge: pkceS256(verifier),
        },
      });
      return { code: auth.body.code, verifier };
    };

    const bad = await mint();
    const missing = await request(port, 'POST', '/oauth/token', {
      body: {
        code: bad.code,
        code_verifier: bad.verifier,
        client_id: clientId,
        redirect_uri: REDIRECT,
      },
    });
    expect(missing.status).toBe(401);
    expect(missing.body.error).toBe('invalid_client');
    expect(missing.body.error_description).toBe('Client authentication failed');

    const good = await mint();
    const ok = await request(port, 'POST', '/oauth/token', {
      body: {
        code: good.code,
        code_verifier: good.verifier,
        client_id: clientId,
        client_secret: secret,
        redirect_uri: REDIRECT,
      },
    });
    expect(ok.status).toBe(200);
  });

  it('requires the exact bound redirect_uri at token exchange (F13)', async () => {
    const reg = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT], scope: 'read' },
    });
    const clientId = reg.body.client_id;
    const mint = async () => {
      const verifier = generateCodeVerifier();
      const auth = await request(port, 'POST', '/oauth/authorize', {
        body: {
          tenant_id: tenantA,
          client_id: clientId,
          redirect_uri: REDIRECT,
          role: 'operator',
          scope: ['read'],
          code_challenge: pkceS256(verifier),
        },
      });
      return { code: auth.body.code, verifier };
    };

    const noUri = await mint();
    const missing = await request(port, 'POST', '/oauth/token', {
      body: { code: noUri.code, code_verifier: noUri.verifier, client_id: clientId },
    });
    expect(missing.status).toBe(400);
    expect(missing.body.error_description).toBe('redirect_uri required');

    const wrongUri = await mint();
    const wrong = await request(port, 'POST', '/oauth/token', {
      body: {
        code: wrongUri.code,
        code_verifier: wrongUri.verifier,
        client_id: clientId,
        redirect_uri: 'https://evil.example.com/cb',
      },
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error_description).toBe('redirect_uri mismatch');

    // The code survives the failure and still redeems with the bound URI.
    const ok = await request(port, 'POST', '/oauth/token', {
      body: {
        code: wrongUri.code,
        code_verifier: wrongUri.verifier,
        client_id: clientId,
        redirect_uri: REDIRECT,
      },
    });
    expect(ok.status).toBe(200);
  });

  it('strips userinfo from a stored redirect_uri (N4)', async () => {
    const withCreds = 'https://user:pass@chatgpt.example.com/connector_platform_oauth_redirect';
    const reg = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: [withCreds] },
    });
    expect(reg.status).toBe(201);
    expect(reg.body.redirect_uris).toEqual([REDIRECT]);

    const verifier = generateCodeVerifier();
    const auth = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: withCreds,
        role: 'operator',
        code_challenge: pkceS256(verifier),
      },
    });
    expect(auth.status).toBe(200);
  });

  it('caps a no-scope registration at the role scopes, not below (N2 decision)', async () => {
    const reg = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: ['https://scope.example.com/cb'] },
    });
    expect(reg.status).toBe(201);
    expect(reg.body.scope).toBeUndefined();
    const auth = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: 'https://scope.example.com/cb',
        role: 'tenant_admin',
        scope: ['admin'],
        code_challenge: pkceS256(generateCodeVerifier()),
      },
    });
    expect(auth.status).toBe(200);
  });

  it('refuses registration while CALLFORGE_DCR=off (F15)', async () => {
    process.env.CALLFORGE_DCR = 'off';
    try {
      const res = await request(port, 'POST', '/oauth/register', {
        body: { redirect_uris: [REDIRECT] },
      });
      expect(res.status).toBe(403);
      expect(res.body.error_description).toMatch(/disabled/);
    } finally {
      delete process.env.CALLFORGE_DCR;
    }
    const back = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT] },
    });
    expect(back.status).toBe(201);
  });
});

describe('M09 §7B review remediation (F1-F4)', () => {
  const tenantA = generateId();
  let server;
  let port;

  beforeAll(async () => {
    mkdirSync(TEST_DB_DIR, { recursive: true });
    setTestDatabasePath(TEST_DB_PATH);
    server = new CallforgeHttpServer();
    await server.initialize();
    getDatabase()
      .prepare('INSERT INTO tenants (id, name, settings) VALUES (?, ?, ?)')
      .run(tenantA, 'A', '{}');
    server.server = http.createServer(listener(server));
    await new Promise(resolve => server.server.listen(0, resolve));
    port = server.server.address().port;
  });

  afterAll(async () => {
    delete process.env.SIMULATION_MODE;
    await server.shutdown();
    rmSync(TEST_DB_DIR, { recursive: true, force: true });
  });

  it('F1: accepts any port on a registered loopback redirect (RFC 8252 §7.3)', async () => {
    const reg = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: ['http://127.0.0.1:8080/auth/callback'] },
    });
    const res = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: 'http://127.0.0.1:53123/auth/callback',
        code_challenge: pkceS256(generateCodeVerifier()),
      },
    });
    expect(res.status).toBe(200);
    // A different path is still a mismatch.
    const wrongPath = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: 'http://127.0.0.1:53123/other',
        code_challenge: pkceS256(generateCodeVerifier()),
      },
    });
    expect(wrongPath.status).toBe(400);
  });

  it('F1: keeps the port significant for https redirects', async () => {
    const reg = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: ['https://app.example.com:8443/cb'] },
    });
    const other = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: 'https://app.example.com:9443/cb',
        code_challenge: pkceS256(generateCodeVerifier()),
      },
    });
    expect(other.status).toBe(400);
  });

  it('F2: registration and token responses are no-store', async () => {
    const reg = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT] },
    });
    expect(reg.headers['cache-control']).toBe('no-store');
    expect(reg.headers.pragma).toBe('no-cache');

    const verifier = generateCodeVerifier();
    const auth = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: REDIRECT,
        code_challenge: pkceS256(verifier),
      },
    });
    const token = await request(port, 'POST', '/oauth/token', {
      body: {
        code: auth.body.code,
        code_verifier: verifier,
        client_id: reg.body.client_id,
        redirect_uri: REDIRECT,
      },
    });
    expect(token.status).toBe(200);
    expect(token.headers['cache-control']).toBe('no-store');
    expect(token.headers.pragma).toBe('no-cache');
  });

  it('F3: a confidential registration carries client_secret_expires_at', async () => {
    const res = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_post' },
    });
    expect(res.body.client_secret).toBeTruthy();
    expect(res.body.client_secret_expires_at).toBeGreaterThan(Math.floor(Date.now() / 1000));
    const pub = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT] },
    });
    expect(pub.body.client_secret_expires_at).toBeUndefined();
  });

  it('F4: implicit sim client is refused on a non-simulation deployment', async () => {
    process.env.SIMULATION_MODE = 'false';
    const res = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        role: 'tenant_admin',
        scope: ['admin'],
        code_challenge: pkceS256(generateCodeVerifier()),
      },
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Unknown client_id');

    const reg = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT] },
    });
    const ok = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: REDIRECT,
        role: 'tenant_admin',
        scope: ['admin'],
        code_challenge: pkceS256(generateCodeVerifier()),
      },
    });
    expect(ok.status).toBe(200);
  });

  it('tolerates a literal null body instead of throwing', async () => {
    const before = server.oauth.registerClient(null);
    expect(before.error).toBe('invalid_redirect_uri');
    const res = await request(port, 'POST', '/oauth/register', { body: null });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_redirect_uri');
  });
});

describe('M09 §7B platform hardening (F5-F7/F9/F12/F16/F17/F19/F20)', () => {
  const tenantB = generateId();
  let server;
  let limited;
  let limitedPort;
  let expiring;
  let expiringPort;
  let port;

  async function boot(instance) {
    await instance.initialize();
    instance.server = http.createServer(listener(instance));
    return new Promise(resolve =>
      instance.server.listen(0, () => resolve(instance.server.address().port)),
    );
  }

  beforeAll(async () => {
    mkdirSync(TEST_DB_DIR, { recursive: true });
    setTestDatabasePath(TEST_DB_PATH);
    server = new CallforgeHttpServer({ oauthOptions: { registrationTtlMs: 60_000 } });
    port = await boot(server);
    getDatabase()
      .prepare('INSERT INTO tenants (id, name, settings) VALUES (?, ?, ?)')
      .run(tenantB, 'B', '{}');
    limited = new CallforgeHttpServer({ oauthOptions: { registerRateMax: 2 } });
    limitedPort = await boot(limited);
    expiring = new CallforgeHttpServer({ oauthOptions: { registrationTtlMs: 100 } });
    expiringPort = await boot(expiring);
  });

  afterAll(async () => {
    await server.shutdown();
    await limited.shutdown();
    await expiring.shutdown();
  });

  const mint = async (clientId, verifier = generateCodeVerifier()) => {
    const auth = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantB,
        client_id: clientId,
        redirect_uri: REDIRECT,
        code_challenge: pkceS256(verifier),
      },
    });
    return { code: auth.body.code, verifier };
  };

  it('F7: token endpoint errors carry RFC 6749 §5.2 codes and no-store', async () => {
    const res = await request(port, 'POST', '/oauth/token', { body: { code: 'nope' } });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_grant');
    expect(res.headers['cache-control']).toBe('no-store');

    const g = await request(port, 'POST', '/oauth/token', {
      body: { grant_type: 'client_credentials', code: 'x' },
    });
    expect(g.body.error).toBe('unsupported_grant_type');
  });

  it('F9: malformed JSON is a 400 invalid_request, not a 500', async () => {
    const res = await requestRaw(port, 'POST', '/oauth/register', '{"redirect_uris": [');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
  });

  it('F6: caps the body and per-URI length at 64 KB / 2048 chars', async () => {
    const huge = await requestRaw(
      port,
      'POST',
      '/oauth/register',
      JSON.stringify({ redirect_uris: [REDIRECT], client_name: 'x'.repeat(70 * 1024) }),
    );
    expect(huge.status).toBe(413);
    expect(huge.body.error).toBe('invalid_request');

    const long = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: [`https://a.example/${'p'.repeat(2100)}`] },
    });
    expect(long.status).toBe(400);
    expect(long.body.error).toBe('invalid_redirect_uri');
  });

  it('F12: empty grant_types/response_types arrays are rejected', async () => {
    for (const extra of [{ grant_types: [] }, { response_types: [] }]) {
      const res = await request(port, 'POST', '/oauth/register', {
        body: { redirect_uris: [REDIRECT], ...extra },
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('invalid_client_metadata');
    }
  });

  it('F20: duplicate redirect_uris are stored once', async () => {
    const res = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT, REDIRECT] },
    });
    expect(res.status).toBe(201);
    expect(res.body.redirect_uris).toEqual([REDIRECT]);
  });

  it('F19: a bad client secret does not burn the code', async () => {
    const reg = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_post' },
    });
    const { code, verifier } = await mint(reg.body.client_id);
    const bad = await request(port, 'POST', '/oauth/token', {
      body: {
        code,
        code_verifier: verifier,
        client_id: reg.body.client_id,
        redirect_uri: REDIRECT,
      },
    });
    expect(bad.status).toBe(401);
    expect(bad.body.error).toBe('invalid_client');
    const retry = await request(port, 'POST', '/oauth/token', {
      body: {
        code,
        code_verifier: verifier,
        client_id: reg.body.client_id,
        client_secret: reg.body.client_secret,
        redirect_uri: REDIRECT,
      },
    });
    expect(retry.status).toBe(200);
    expect(retry.body.access_token).toBeTruthy();
  });

  it('F5: registrations expire and behave like unknown clients', async () => {
    const reg = await request(expiringPort, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT] },
    });
    expect(reg.body.expires_at).toBeGreaterThanOrEqual(Math.floor(Date.now() / 1000));
    await new Promise(r => setTimeout(r, 150));
    const res = await request(expiringPort, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantB,
        client_id: reg.body.client_id,
        redirect_uri: REDIRECT,
        code_challenge: pkceS256(generateCodeVerifier()),
      },
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Unknown client_id');
  });

  it('F5: rate limits per source and sends Retry-After', async () => {
    const first = await request(limitedPort, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT] },
    });
    expect(first.status).toBe(201);
    const second = await request(limitedPort, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT] },
    });
    expect(second.status).toBe(201);
    const third = await request(limitedPort, 'POST', '/oauth/register', {
      body: { redirect_uris: [REDIRECT] },
    });
    expect(third.status).toBe(429);
    expect(third.body.error).toBe('temporarily_unavailable');
    expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('B1: eviction cannot re-open the F4 sim exemption', async () => {
    const unit = createOAuthServer({ registrationTtlMs: 1 });
    process.env.SIMULATION_MODE = 'false';
    try {
      const reg = unit.registerClient({ redirect_uris: [REDIRECT] });
      await new Promise(r => setTimeout(r, 10));
      // Touching the expired client deletes it, so a size-based gate would flip.
      const stale = unit.authorize({
        tenant_id: tenantB,
        client_id: reg.client.client_id,
        redirect_uri: REDIRECT,
        code_challenge: pkceS256(generateCodeVerifier()),
      });
      expect(stale.error).toContain('Unknown client_id');
      const sim = unit.authorize({
        tenant_id: tenantB,
        client_id: 'callforge-sim',
        code_challenge: pkceS256(generateCodeVerifier()),
      });
      expect(sim.error).toContain('Unknown client_id');
    } finally {
      delete process.env.SIMULATION_MODE;
    }
  });

  it('B2: authorize body failures are JSON errors, not 500s or hangs', async () => {
    const malformed = await requestRaw(port, 'POST', '/oauth/authorize', '{"tenant_id":');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error).toBe('invalid_request');

    const huge = await requestRaw(
      port,
      'POST',
      '/oauth/authorize',
      JSON.stringify({ tenant_id: 'x'.repeat(70 * 1024) }),
    );
    expect(huge.status).toBe(413);

    const hugeToken = await requestRaw(
      port,
      'POST',
      '/oauth/token',
      JSON.stringify({ code: 'x'.repeat(70 * 1024) }),
    );
    expect(hugeToken.status).toBe(413);
  });

  it('B3: keys the rate limit on X-Forwarded-For only when trusted', async () => {
    const post = headers =>
      new Promise((resolve, reject) => {
        const payload = JSON.stringify({ redirect_uris: [REDIRECT] });
        const req = http.request(
          {
            host: '127.0.0.1',
            port: limitedPort,
            method: 'POST',
            path: '/oauth/register',
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(payload),
              ...headers,
            },
          },
          res => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
          },
        );
        req.on('error', reject);
        req.end(payload);
      });
    process.env.CALLFORGE_TRUST_PROXY = 'true';
    try {
      expect(await post({ 'X-Forwarded-For': '203.0.113.9' })).toBe(201);
      expect(await post({ 'X-Forwarded-For': '203.0.113.9' })).toBe(201);
      expect(await post({ 'X-Forwarded-For': '203.0.113.10' })).toBe(201);
      expect(await post({ 'X-Forwarded-For': '203.0.113.9' })).toBe(429);
      // Untrusted mode falls back to the socket peer, which is already exhausted.
      delete process.env.CALLFORGE_TRUST_PROXY;
      expect(await post({ 'X-Forwarded-For': '203.0.113.77' })).toBe(429);
    } finally {
      delete process.env.CALLFORGE_TRUST_PROXY;
    }
  });

  it('deduplicates before applying the 1-5 bound', async () => {
    const res = await request(port, 'POST', '/oauth/register', {
      body: { redirect_uris: Array(6).fill(REDIRECT) },
    });
    expect(res.status).toBe(201);
    expect(res.body.redirect_uris).toEqual([REDIRECT]);
  });

  it('F17: GET /oauth/register is 405 with Allow: POST', async () => {
    const res = await request(port, 'GET', '/oauth/register');
    expect(res.status).toBe(405);
    expect(res.headers.allow).toBe('POST');
  });

  it('F16: rejected registrations are audited with the reason', async () => {
    await request(port, 'POST', '/oauth/register', { body: { redirect_uris: ['not-a-url'] } });
    const row = getDatabase()
      .prepare(
        "SELECT payload FROM audit_events WHERE event_type = 'oauth_register_rejected' ORDER BY rowid DESC LIMIT 1",
      )
      .get();
    expect(row).toBeTruthy();
    expect(JSON.parse(row.payload).error).toBe('invalid_redirect_uri');
  });
});

function requestRawChunks(port, path, chunks, gapMs = 15) {
  return new Promise((resolve, reject) => {
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path,
        headers: { 'Content-Type': 'application/json', 'Content-Length': total },
      },
      res => {
        let data = '';
        res.on('data', c => {
          data += c;
        });
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data || '{}') }));
      },
    );
    req.on('error', reject);
    let i = 0;
    const next = () => {
      if (i >= chunks.length) {
        req.end();
        return;
      }
      req.write(chunks[i]);
      i += 1;
      setTimeout(next, gapMs);
    };
    next();
  });
}

describe('M09 §7B body buffering and registration capacity', () => {
  let server;
  let port;

  beforeAll(async () => {
    mkdirSync(TEST_DB_DIR, { recursive: true });
    setTestDatabasePath(TEST_DB_PATH);
    server = new CallforgeHttpServer();
    await server.initialize();
    server.server = http.createServer(listener(server));
    await new Promise(resolve => server.server.listen(0, resolve));
    port = server.server.address().port;
  });

  afterAll(async () => {
    await server.shutdown();
  });

  it('preserves a multi-byte client_name split across chunk boundaries', async () => {
    const name = 'استقبال 📞 reception';
    const payload = Buffer.from(
      JSON.stringify({ redirect_uris: [REDIRECT], client_name: name }),
      'utf8',
    );
    // Split inside the first multi-byte character, not on a char boundary.
    const splitAt = payload.indexOf(0xd8) + 1;
    const res = await requestRawChunks(port, '/oauth/register', [
      payload.subarray(0, splitAt),
      payload.subarray(splitAt, splitAt + 5),
      payload.subarray(splitAt + 5),
    ]);
    expect(res.status).toBe(201);
    expect(res.body.client_name).toBe(name);
  });

  it('caps on received bytes, not on re-encoded string length', async () => {
    const limit = 64 * 1024;
    // Mixed 1- and 2-byte filler pads to an exact byte count, so the assertion
    // is about bytes on the wire rather than characters in a string.
    const build = size => {
      const base = Buffer.byteLength(
        JSON.stringify({ redirect_uris: [REDIRECT], client_name: '' }),
      );
      let filler = size - base;
      let name = '';
      if (filler % 2 === 1) {
        name += 'a';
        filler -= 1;
      }
      name += 'é'.repeat(filler / 2);
      return Buffer.from(JSON.stringify({ redirect_uris: [REDIRECT], client_name: name }), 'utf8');
    };
    const exact = build(limit);
    expect(exact.length).toBe(limit);
    const ok = await requestRawChunks(port, '/oauth/register', [exact], 0);
    expect(ok.status).toBe(201);

    const over = build(limit + 1);
    expect(over.length).toBe(limit + 1);
    const tooBig = await requestRawChunks(port, '/oauth/register', [over], 0);
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.error).toBe('invalid_request');
  });

  it('returns 503 + Retry-After when registration capacity is reached', async () => {
    const small = new CallforgeHttpServer({ oauthOptions: { maxRegisteredClients: 2 } });
    await small.initialize();
    small.server = http.createServer(listener(small));
    await new Promise(resolve => small.server.listen(0, resolve));
    const smallPort = small.server.address().port;
    try {
      for (let i = 0; i < 2; i += 1) {
        const res = await request(smallPort, 'POST', '/oauth/register', {
          body: { redirect_uris: [REDIRECT] },
        });
        expect(res.status).toBe(201);
      }
      const full = await request(smallPort, 'POST', '/oauth/register', {
        body: { redirect_uris: [REDIRECT] },
      });
      expect(full.status).toBe(503);
      expect(full.body.error).toBe('temporarily_unavailable');
      expect(full.headers['retry-after']).toBe('60');
      expect(full.headers['cache-control']).toBe('no-store');
    } finally {
      await small.shutdown();
    }
  });
});
