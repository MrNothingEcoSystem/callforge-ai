import { afterAll, beforeAll, describe, expect, it } from 'vitest';
process.env.CALLFORGE_ALLOW_DEV_SECRET ??= 'true';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import { CallforgeHttpServer } from '../server.mjs';
import { generateCodeVerifier, pkceS256 } from '../oauth.mjs';
import { generateId, getDatabase, setTestDatabasePath } from '../store.mjs';

const TEST_DB_DIR = mkdtempSync(join(tmpdir(), 'callforge-m09-f18-'));
const TEST_DB_PATH = join(TEST_DB_DIR, 'callforge.db');
const REDIRECT = 'https://client.example.com/cb';
const REDIRECT_2 = 'https://client.example.com/cb2';

function request(port, method, path, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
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

describe('M09 §7B RFC 7592 client management + secret hashing', () => {
  const tenantA = generateId();
  let server;
  let port;

  async function register(extra = {}) {
    return request(port, 'POST', '/oauth/register', {
      body: { client_name: 'Client', redirect_uris: [REDIRECT], scope: 'read', ...extra },
    });
  }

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

  it('issues a registration access token and an absolute client URI at registration', async () => {
    const res = await register();
    expect(res.status).toBe(201);
    expect(res.body.registration_access_token).toMatch(/^cf_reg_/);
    expect(res.body.registration_client_uri).toBe(
      `http://127.0.0.1:${port}/oauth/register/${res.body.client_id}`,
    );
    expect(res.body.client_secret_hash).toBeUndefined();
  });

  it('reads back metadata with the issued token, including the confidential secret', async () => {
    const reg = await register({ token_endpoint_auth_method: 'client_secret_post' });
    const res = await request(port, 'GET', `/oauth/register/${reg.body.client_id}`, {
      token: reg.body.registration_access_token,
    });
    expect(res.status).toBe(200);
    expect(res.body.client_id).toBe(reg.body.client_id);
    expect(res.body.redirect_uris).toEqual([REDIRECT]);
    expect(res.body.scope).toBe('read');
    expect(res.body.client_secret).toBe(reg.body.client_secret);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('answers 401 with a Bearer challenge for a missing, wrong or unknown token', async () => {
    const reg = await register();
    const base = `/oauth/register/${reg.body.client_id}`;

    const missing = await request(port, 'GET', base);
    expect(missing.status).toBe(401);
    expect(missing.body.error).toBe('invalid_token');
    expect(missing.headers['www-authenticate']).toContain('invalid_token');

    const wrong = await request(port, 'GET', base, { token: 'cf_reg_not-the-token' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error).toBe('invalid_token');

    // A client secret is not a registration access token.
    const asSecret = await register({ token_endpoint_auth_method: 'client_secret_post' });
    const wrongKind = await request(port, 'GET', `/oauth/register/${asSecret.body.client_id}`, {
      token: asSecret.body.client_secret,
    });
    expect(wrongKind.status).toBe(401);

    const unknown = await request(port, 'GET', '/oauth/register/cf_client_nope', {
      token: reg.body.registration_access_token,
    });
    expect(unknown.status).toBe(401);
    expect(unknown.body.error).toBe('invalid_token');
  });

  it('updates metadata and the new redirect URI takes effect', async () => {
    const reg = await register();
    const res = await request(port, 'PUT', `/oauth/register/${reg.body.client_id}`, {
      token: reg.body.registration_access_token,
      body: {
        client_id: reg.body.client_id,
        redirect_uris: [REDIRECT_2],
        scope: 'read simulate',
        client_name: 'Renamed',
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.redirect_uris).toEqual([REDIRECT_2]);
    expect(res.body.scope).toBe('read simulate');
    expect(res.body.client_name).toBe('Renamed');

    const verifier = generateCodeVerifier();
    const ok = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: REDIRECT_2,
        scope: 'read',
        code_challenge: pkceS256(verifier),
      },
    });
    expect(ok.status).toBe(200);

    const stale = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: REDIRECT,
        scope: 'read',
        code_challenge: pkceS256(verifier),
      },
    });
    expect(stale.body.error).toBe(`Unregistered redirect_uri: ${REDIRECT}`);
  });

  it('rejects a changed client_id and malformed metadata on update', async () => {
    const reg = await register();
    const url = `/oauth/register/${reg.body.client_id}`;
    const token = reg.body.registration_access_token;

    const changed = await request(port, 'PUT', url, {
      token,
      body: { client_id: 'cf_client_other', redirect_uris: [REDIRECT] },
    });
    expect(changed.status).toBe(400);
    expect(changed.body.error).toBe('invalid_client_metadata');

    const badUri = await request(port, 'PUT', url, {
      token,
      body: { redirect_uris: ['http://not-loopback.example/cb'] },
    });
    expect(badUri.status).toBe(400);
    expect(badUri.body.error).toBe('invalid_redirect_uri');

    const emptyScope = await request(port, 'PUT', url, {
      token,
      body: { redirect_uris: [REDIRECT], scope: '' },
    });
    expect(emptyScope.status).toBe(400);
  });

  it('deletes the client and invalidates both the token and the registration', async () => {
    const reg = await register();
    const url = `/oauth/register/${reg.body.client_id}`;
    const token = reg.body.registration_access_token;

    const del = await request(port, 'DELETE', url, { token });
    expect(del.status).toBe(204);

    const after = await request(port, 'GET', url, { token });
    expect(after.status).toBe(401);

    const verifier = generateCodeVerifier();
    const authorize = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: REDIRECT,
        scope: 'read',
        code_challenge: pkceS256(verifier),
      },
    });
    expect(authorize.body.error).toBe(`Unknown client_id: ${reg.body.client_id}`);
  });

  it('moves the secret with the auth method: issues one on none->post, drops it on post->none', async () => {
    const reg = await register();
    const url = `/oauth/register/${reg.body.client_id}`;
    const token = reg.body.registration_access_token;

    const toPost = await request(port, 'PUT', url, {
      token,
      body: { redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_post' },
    });
    expect(toPost.status).toBe(200);
    expect(typeof toPost.body.client_secret).toBe('string');
    expect(toPost.body.client_secret_expires_at).toBeGreaterThan(0);

    // The freshly issued secret is the one the token endpoint expects.
    const verifier = generateCodeVerifier();
    const auth = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: REDIRECT,
        scope: 'read',
        code_challenge: pkceS256(verifier),
      },
    });
    const ok = await request(port, 'POST', '/oauth/token', {
      body: {
        grant_type: 'authorization_code',
        code: auth.body.code,
        client_id: reg.body.client_id,
        client_secret: toPost.body.client_secret,
        code_verifier: verifier,
        redirect_uri: REDIRECT,
      },
    });
    expect(ok.status).toBe(200);

    const backToNone = await request(port, 'PUT', url, {
      token,
      body: { redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' },
    });
    expect(backToNone.status).toBe(200);
    expect(backToNone.body.client_secret).toBeUndefined();
    expect(backToNone.body.client_secret_expires_at).toBeUndefined();

    const read = await request(port, 'GET', url, { token });
    expect(read.body.client_secret).toBeUndefined();
  });

  it('revokes an outstanding authorization code when the client is deleted', async () => {
    const reg = await register();
    const verifier = generateCodeVerifier();
    const auth = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: REDIRECT,
        scope: 'read',
        code_challenge: pkceS256(verifier),
      },
    });
    expect(auth.status).toBe(200);
    await request(port, 'DELETE', `/oauth/register/${reg.body.client_id}`, {
      token: reg.body.registration_access_token,
    });
    const exchange = await request(port, 'POST', '/oauth/token', {
      body: {
        grant_type: 'authorization_code',
        code: auth.body.code,
        client_id: reg.body.client_id,
        code_verifier: verifier,
        redirect_uri: REDIRECT,
      },
    });
    expect(exchange.status).not.toBe(200);
    expect(exchange.body.error).toBe('invalid_grant');
  });

  it('answers 405 with an Allow header on an unsupported management method', async () => {
    const reg = await register();
    const res = await request(port, 'POST', `/oauth/register/${reg.body.client_id}`);
    expect(res.status).toBe(405);
    expect(res.headers.allow).toBe('GET, PUT, DELETE');
  });

  it('verifies client secrets against the stored digest, not the plaintext copy', async () => {
    const reg = await register({ token_endpoint_auth_method: 'client_secret_post' });
    const verifier = generateCodeVerifier();
    const auth = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: REDIRECT,
        scope: 'read',
        code_challenge: pkceS256(verifier),
      },
    });
    expect(auth.status).toBe(200);

    const digest = createHash('sha256').update(reg.body.client_secret).digest('hex');
    const asDigest = await request(port, 'POST', '/oauth/token', {
      body: {
        grant_type: 'authorization_code',
        code: auth.body.code,
        client_id: reg.body.client_id,
        client_secret: digest,
        code_verifier: verifier,
        redirect_uri: REDIRECT,
      },
    });
    // The digest is not the secret itself...
    expect(asDigest.status).toBe(401);
    expect(asDigest.body.error).toBe('invalid_client');

    // ...and F19 still leaves the code redeemable for the real secret.
    const ok = await request(port, 'POST', '/oauth/token', {
      body: {
        grant_type: 'authorization_code',
        code: auth.body.code,
        client_id: reg.body.client_id,
        client_secret: reg.body.client_secret,
        code_verifier: verifier,
        redirect_uri: REDIRECT,
      },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.access_token).toBeTruthy();
  });
});
