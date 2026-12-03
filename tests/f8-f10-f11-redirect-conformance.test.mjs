import { afterAll, beforeAll, describe, expect, it } from 'vitest';
process.env.CALLFORGE_ALLOW_DEV_SECRET ??= 'true';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import { CallforgeHttpServer } from '../server.mjs';
import { generateCodeVerifier, pkceS256 } from '../oauth.mjs';
import { generateId, getDatabase, setTestDatabasePath } from '../store.mjs';

const TEST_DB_DIR = mkdtempSync(join(tmpdir(), 'callforge-m09-redirect-'));
const TEST_DB_PATH = join(TEST_DB_DIR, 'callforge.db');

function request(port, method, path, { body } = {}) {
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

async function register(port, body) {
  return request(port, 'POST', '/oauth/register', { body });
}

async function authorize(port, body) {
  return request(port, 'POST', '/oauth/authorize', { body });
}

describe('M09 review F8/F10/F11 redirect and scope conformance', () => {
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

  describe('F8 private-use scheme redirects (RFC 8252 §7.1)', () => {
    it('registers and accepts a reverse-DNS private-use redirect', async () => {
      const uri = 'com.example.app:/oauth2redirect';
      const reg = await register(port, { redirect_uris: [uri] });
      expect(reg.status).toBe(201);
      expect(reg.body.redirect_uris).toEqual([uri]);

      const res = await authorize(port, {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: uri,
        code_challenge: pkceS256(generateCodeVerifier()),
      });
      expect(res.status).toBe(200);
      expect(typeof res.body.code).toBe('string');
    });

    it('distinguishes private-use paths and rejects an authority component', async () => {
      const reg = await register(port, { redirect_uris: ['com.example.app:/cb'] });
      expect(reg.status).toBe(201);

      const other = await authorize(port, {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: 'com.example.app:/other',
        code_challenge: pkceS256(generateCodeVerifier()),
      });
      expect(other.status).toBe(400);

      const authority = await register(port, { redirect_uris: ['com.example.app://cb'] });
      expect(authority.status).toBe(400);
      expect(authority.body.error).toBe('invalid_redirect_uri');
    });

    it('rejects a scheme without a dot but still rejects non-loopback http', async () => {
      const bare = await register(port, { redirect_uris: ['myapp:/cb'] });
      expect(bare.status).toBe(400);
      const insecure = await register(port, { redirect_uris: ['http://example.com/cb'] });
      expect(insecure.status).toBe(400);
    });

    it('requires the single-slash absolute path a private-use scheme needs', async () => {
      // RFC 8252 §7.1: "only a single slash ("/") appears after the scheme
      // component" and the path is absolute. A rootless `scheme:path` parses
      // with hostname "cb" in WHATWG URL, so it must not slip through.
      for (const uri of ['com.example.app:cb', 'com.example.app:', 'com.example.app:']) {
        const res = await register(port, { redirect_uris: [uri] });
        expect(res.status, uri).toBe(400);
        expect(res.body.error).toBe('invalid_redirect_uri');
      }

      const bareSlash = await register(port, { redirect_uris: ['com.example.app:/'] });
      expect(bareSlash.status).toBe(201);
    });
  });

  describe('F10 redirect normalisation', () => {
    it('stores a canonical form so host case and default port drift still match', async () => {
      const reg = await register(port, { redirect_uris: ['HTTPS://Chat.Example.COM:443/cb'] });
      expect(reg.status).toBe(201);
      expect(reg.body.redirect_uris).toEqual(['https://chat.example.com/cb']);

      const res = await authorize(port, {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: 'https://chat.example.com/cb',
        code_challenge: pkceS256(generateCodeVerifier()),
      });
      expect(res.status).toBe(200);
    });

    it('rejects a trailing empty fragment and dedupes after normalising', async () => {
      const hash = await register(port, { redirect_uris: ['https://a.example.com/cb#'] });
      expect(hash.status).toBe(400);
      expect(hash.body.error).toBe('invalid_redirect_uri');

      const dupes = await register(port, {
        redirect_uris: ['https://a.example.com/cb', 'HTTPS://A.EXAMPLE.COM:443/cb'],
      });
      expect(dupes.status).toBe(201);
      expect(dupes.body.redirect_uris).toEqual(['https://a.example.com/cb']);
    });
  });

  describe('F11 registered scope is the default request scope', () => {
    it('authorizes without a repeated scope when the client registered one', async () => {
      const verifier = generateCodeVerifier();
      const reg = await register(port, {
        redirect_uris: ['https://app.example.com/cb'],
        scope: 'read simulate',
        token_endpoint_auth_method: 'client_secret_post',
      });
      expect(reg.status).toBe(201);

      const auth = await authorize(port, {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: 'https://app.example.com/cb',
        role: 'operator',
        code_challenge: pkceS256(verifier),
      });
      expect(auth.status).toBe(200);

      const token = await request(port, 'POST', '/oauth/token', {
        body: {
          code: auth.body.code,
          code_verifier: verifier,
          client_id: reg.body.client_id,
          client_secret: reg.body.client_secret,
          redirect_uri: 'https://app.example.com/cb',
        },
      });
      expect(token.status).toBe(200);
      expect(token.body.scope.split(' ').sort()).toEqual(['read', 'simulate']);
    });

    it('accepts a space separated scope string and still caps at the registration', async () => {
      const reg = await register(port, {
        redirect_uris: ['https://app.example.com/cb'],
        scope: 'read',
      });
      const ok = await authorize(port, {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: 'https://app.example.com/cb',
        scope: 'read',
        code_challenge: pkceS256(generateCodeVerifier()),
      });
      expect(ok.status).toBe(200);

      const over = await authorize(port, {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: 'https://app.example.com/cb',
        scope: 'read simulate',
        code_challenge: pkceS256(generateCodeVerifier()),
      });
      expect(over.status).toBe(400);
      expect(over.body.error).toContain('exceeds the client registration');
    });

    it('rejects an explicitly empty scope with its own message', async () => {
      const reg = await register(port, {
        redirect_uris: ['https://app.example.com/cb'],
        scope: 'read',
      });
      expect(reg.status).toBe(201);

      const empty = await authorize(port, {
        tenant_id: tenantA,
        client_id: reg.body.client_id,
        redirect_uri: 'https://app.example.com/cb',
        scope: '',
        code_challenge: pkceS256(generateCodeVerifier()),
      });
      expect(empty.status).toBe(400);
      expect(empty.body.error).toContain('No scope requested');
    });

    it('still defaults to read for an unregistered sim client', async () => {
      const res = await authorize(port, {
        tenant_id: tenantA,
        role: 'auditor',
        code_challenge: pkceS256(generateCodeVerifier()),
      });
      expect(res.status).toBe(200);
    });
  });
});
