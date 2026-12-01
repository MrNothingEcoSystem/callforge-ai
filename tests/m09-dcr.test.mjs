import { afterAll, beforeAll, describe, expect, it } from 'vitest';
process.env.CALLFORGE_ALLOW_DEV_SECRET ??= 'true';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import { CallforgeHttpServer } from '../server.mjs';
import { generateCodeVerifier, pkceS256 } from '../oauth.mjs';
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
    server.server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      server.routeRequest(req, res, url.pathname, req.method, Object.fromEntries(url.searchParams));
    });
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
    expect(res.body.registration_endpoint).toBe('/oauth/register');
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
      body: { code: auth.body.code, code_verifier: verifier, client_id: clientId },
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
      body: { code: bad.code, code_verifier: bad.verifier, client_id: clientId },
    });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toBe('Client authentication failed');

    const good = await mint();
    const ok = await request(port, 'POST', '/oauth/token', {
      body: {
        code: good.code,
        code_verifier: good.verifier,
        client_id: clientId,
        client_secret: secret,
      },
    });
    expect(ok.status).toBe(200);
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
    server.server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      server.routeRequest(req, res, url.pathname, req.method, Object.fromEntries(url.searchParams));
    });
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
      body: { code: auth.body.code, code_verifier: verifier, client_id: reg.body.client_id },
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
    expect(res.body.client_secret_expires_at).toBe(0);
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
