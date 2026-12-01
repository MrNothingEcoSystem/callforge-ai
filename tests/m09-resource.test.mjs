import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
process.env.CALLFORGE_ALLOW_DEV_SECRET ??= 'true';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import { CallforgeHttpServer } from '../server.mjs';
import {
  acceptedAudiences,
  canonicalResourceUrl,
  generateCodeVerifier,
  pkceS256,
  protectedResourceMetadata,
  resourceUrl,
  validateAccessToken,
} from '../oauth.mjs';
import { generateId, getDatabase, setTestDatabasePath } from '../store.mjs';

const TEST_DB_DIR = mkdtempSync(join(tmpdir(), 'callforge-m09-res-'));
const TEST_DB_PATH = join(TEST_DB_DIR, 'callforge.db');
const PUBLIC = 'https://callforge.example.com';
const RESOURCE = `${PUBLIC}/mcp`;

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
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: JSON.parse(data || '{}'),
          }),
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

function mint(server, tenantId, { resource, role = 'operator', scope = ['read'] } = {}) {
  const verifier = generateCodeVerifier();
  const auth = server.oauth.authorize({
    tenant_id: tenantId,
    role,
    scope,
    ...(resource ? { resource } : {}),
    code_challenge: pkceS256(verifier),
    code_challenge_method: 'S256',
  });
  if (auth.error) {
    throw new Error(auth.error);
  }
  return server.oauth.exchange({ code: auth.code, code_verifier: verifier });
}

describe('M09 RFC 9728/8707 resource indicators', () => {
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
      server.routeRequest(
        req,
        res,
        new URL(req.url, 'http://x').pathname,
        req.method,
        Object.fromEntries(new URL(req.url, 'http://x').searchParams),
      );
    });
    await new Promise(resolve => server.server.listen(0, resolve));
    port = server.server.address().port;
  });

  afterEach(() => {
    delete process.env.CALLFORGE_PUBLIC_URL;
  });

  afterAll(async () => {
    delete process.env.CALLFORGE_PUBLIC_URL;
    await server.shutdown();
    rmSync(TEST_DB_DIR, { recursive: true, force: true });
  });

  it('names no resource URL and keeps the opaque audience without a public origin', () => {
    expect(resourceUrl()).toBeNull();
    const doc = protectedResourceMetadata();
    expect(doc.resource).toBe('callforge-api');
    expect(doc.authorization_servers).toEqual(['callforge']);
    expect(doc.scopes_supported).toContain('read');
    expect(doc.resource_documentation).toBeUndefined();
  });

  it('derives the canonical resource and audiences from the public origin', () => {
    process.env.CALLFORGE_PUBLIC_URL = `${PUBLIC}/ignored/path`;
    expect(resourceUrl()).toBe(RESOURCE);
    expect([...acceptedAudiences()].sort()).toEqual(['callforge-api', RESOURCE]);
    const doc = protectedResourceMetadata();
    expect(doc.resource).toBe(RESOURCE);
    expect(doc.resource_documentation).toBe(`${PUBLIC}/docs/mcp`);
  });

  it('serves discovery unauthenticated on both protected-resource paths', async () => {
    process.env.CALLFORGE_PUBLIC_URL = PUBLIC;
    for (const path of [
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp',
    ]) {
      const res = await request(port, 'GET', path);
      expect(res.status).toBe(200);
      expect(res.body.resource).toBe(RESOURCE);
    }
  });

  it('rejects a resource this server does not protect', async () => {
    process.env.CALLFORGE_PUBLIC_URL = PUBLIC;
    const res = await request(port, 'POST', '/oauth/authorize', {
      body: {
        tenant_id: tenantA,
        code_challenge: pkceS256(generateCodeVerifier()),
        resource: 'https://evil.example.com/mcp',
      },
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Unsupported resource/);
  });

  it('normalizes a trailing slash and host case to the canonical resource', async () => {
    process.env.CALLFORGE_PUBLIC_URL = PUBLIC;
    for (const asserted of [`${PUBLIC}/mcp/`, 'https://CallForge.Example.COM/mcp']) {
      const verifier = generateCodeVerifier();
      const res = await request(port, 'POST', '/oauth/authorize', {
        body: {
          tenant_id: tenantA,
          code_challenge: pkceS256(verifier),
          resource: asserted,
        },
      });
      expect(res.status).toBe(200);
      expect(res.body.resource).toBe(RESOURCE);
      const exchanged = await request(port, 'POST', '/oauth/token', {
        body: { code: res.body.code, code_verifier: verifier, client_id: 'callforge-sim' },
      });
      expect(exchanged.status).toBe(200);
      const claims = JSON.parse(
        Buffer.from(exchanged.body.access_token.split('.')[1], 'base64url').toString('utf8'),
      );
      expect(claims.aud).toBe(RESOURCE);
      expect(validateAccessToken(exchanged.body.access_token).valid).toBe(true);
    }
  });

  it('rejects a non-http resource and the bare origin', async () => {
    process.env.CALLFORGE_PUBLIC_URL = PUBLIC;
    for (const asserted of ['urn:callforge:api', `${PUBLIC}`]) {
      const res = await request(port, 'POST', '/oauth/authorize', {
        body: {
          tenant_id: tenantA,
          code_challenge: pkceS256(generateCodeVerifier()),
          resource: asserted,
        },
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/Unsupported resource/);
    }
  });

  it('canonicalizes the resource without a live request', () => {
    expect(canonicalResourceUrl(`${PUBLIC}/mcp/`)).toBe(RESOURCE);
    expect(canonicalResourceUrl('https://CallForge.Example.COM:443/mcp')).toBe(RESOURCE);
    expect(canonicalResourceUrl(`${PUBLIC}/mcp?x=1#frag`)).toBe(RESOURCE);
    expect(canonicalResourceUrl('not a url')).toBeNull();
    expect(canonicalResourceUrl('')).toBeNull();
  });

  it('binds the token audience to the requested resource and validates it', () => {
    process.env.CALLFORGE_PUBLIC_URL = PUBLIC;
    const token = mint(server, tenantA, { resource: RESOURCE });
    const claims = JSON.parse(
      Buffer.from(token.access_token.split('.')[1], 'base64url').toString('utf8'),
    );
    expect(claims.aud).toBe(RESOURCE);
    expect(validateAccessToken(token.access_token).valid).toBe(true);

    // A token for one resource is not valid for another.
    process.env.CALLFORGE_PUBLIC_URL = 'https://other.example.com';
    const verdict = validateAccessToken(token.access_token);
    expect(verdict.valid).toBe(false);
    expect(verdict.error).toMatch(/audience/i);
  });

  it('keeps the plain callforge-api audience valid after the origin is published', () => {
    process.env.CALLFORGE_PUBLIC_URL = PUBLIC;
    const token = mint(server, tenantA);
    expect(validateAccessToken(token.access_token).valid).toBe(true);
  });

  it('challenges 401s with resource_metadata and 403s with the required scope', async () => {
    process.env.CALLFORGE_PUBLIC_URL = PUBLIC;
    const unauth = await request(port, 'GET', `/simulate/status?call_intent_id=${generateId()}`);
    expect(unauth.status).toBe(401);
    expect(unauth.headers['www-authenticate']).toContain(
      `resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource/mcp"`,
    );

    const readerToken = mint(server, tenantA, { role: 'auditor', scope: ['read'] }).access_token;
    const forbidden = await request(port, 'POST', '/simulate/call', {
      token: readerToken,
      body: { tenant_id: tenantA },
    });
    expect(forbidden.status).toBe(403);
    expect(forbidden.headers['www-authenticate']).toContain('scope="');
  });
});
