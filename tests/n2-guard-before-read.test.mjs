import { afterAll, beforeAll, describe, expect, it } from 'vitest';
process.env.CALLFORGE_ALLOW_DEV_SECRET ??= 'true';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import { CallforgeHttpServer } from '../server.mjs';
import { pkceS256, generateCodeVerifier } from '../oauth.mjs';
import { generateId, getDatabase, setTestDatabasePath } from '../store.mjs';

const TEST_DB_DIR = mkdtempSync(join(tmpdir(), 'callforge-n2-'));
const TEST_DB_PATH = join(TEST_DB_DIR, 'callforge.db');
const SETTLE_MS = 1500;

/**
 * Opens a POST and writes only HEAD bytes while claiming CLAIM total bytes,
 * leaving the body deliberately incomplete. Returns a handle whose `settled`
 * promise resolves when a response arrives (so a handler that reads the body
 * first stays silent), plus `finish()` to send the remainder and end.
 */
function openPartial(port, path, { token, head, claim }) {
  const state = { status: null, headers: null, body: null, responded: false };
  let resolveSettled;
  const settled = new Promise(r => (resolveSettled = r));
  const req = http.request(
    {
      host: '127.0.0.1',
      port,
      method: 'POST',
      path,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': claim,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    },
    res => {
      let data = '';
      res.on('data', c => (data += c));
      res.on('end', () => {
        state.status = res.statusCode;
        state.headers = res.headers;
        state.body = data ? JSON.parse(data) : {};
        state.responded = true;
        resolveSettled(state);
      });
    },
  );
  req.on('error', () => {});
  req.write(head);
  return {
    settled,
    state,
    async waitSettled() {
      const raced = await Promise.race([
        settled,
        new Promise(r => setTimeout(() => r(null), SETTLE_MS)),
      ]);
      return raced;
    },
    finish(tail = '') {
      if (tail) {
        req.write(tail);
      }
      req.end();
      return settled;
    },
    destroy() {
      req.destroy();
    },
  };
}

describe('N2: guard() precedes the body read on the simulate routes', () => {
  const tenantId = generateId();
  let server;
  let port;
  let readToken;

  beforeAll(async () => {
    setTestDatabasePath(TEST_DB_PATH);
    server = new CallforgeHttpServer();
    await server.initialize();
    getDatabase()
      .prepare('INSERT INTO tenants (id, name, settings) VALUES (?, ?, ?)')
      .run(tenantId, 'N2', '{}');
    server.server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      server.routeRequest(req, res, url.pathname, req.method, Object.fromEntries(url.searchParams));
    });
    await new Promise(resolve => server.server.listen(0, resolve));
    port = server.server.address().port;
    // read-only scope: authorized for /simulate/conversation, NOT for /simulate/call
    const verifier = generateCodeVerifier();
    const auth = server.oauth.authorize({
      tenant_id: tenantId,
      role: 'operator',
      scope: ['read'],
      code_challenge: pkceS256(verifier),
      code_challenge_method: 'S256',
    });
    readToken = server.oauth.exchange({ code: auth.code, code_verifier: verifier }).access_token;
  });

  afterAll(async () => {
    await server.shutdown();
    rmSync(TEST_DB_DIR, { recursive: true, force: true });
  });

  it('answers 401 on an incomplete garbage body without waiting for it (both handlers)', async () => {
    for (const path of ['/simulate/call', '/simulate/conversation']) {
      const h = openPartial(port, path, { head: '{"direction":', claim: 4000 });
      const settled = await h.waitSettled();
      expect(settled, `${path} responded only after the body would have finished`).not.toBeNull();
      expect(h.state.status).toBe(401);
      expect(h.state.headers['www-authenticate']).toBeTruthy();
      h.destroy();
    }
  });

  it('answers 401, not 413, when an unauthenticated body exceeds the 64 KB cap', async () => {
    const h = openPartial(port, '/simulate/call', { head: 'A'.repeat(1024), claim: 70000 });
    const settled = await h.waitSettled();
    expect(settled).not.toBeNull();
    expect(h.state.status).toBe(401);
    h.destroy();
  });

  it('answers 403 for an under-scoped caller before reading the body', async () => {
    // read-only token against /simulate/call (needs `simulate`)
    const h = openPartial(port, '/simulate/call', { token: readToken, head: '{"x":', claim: 4000 });
    const settled = await h.waitSettled();
    expect(settled).not.toBeNull();
    expect(h.state.status).toBe(403);
    h.destroy();
  });

  it('control: an authorized caller does wait for the body before answering', async () => {
    const body = JSON.stringify({ language: 'en', scenario: 'greeting' });
    const buf = Buffer.from(body, 'utf8');
    const cut = Math.floor(buf.length / 2);
    const h = openPartial(port, '/simulate/conversation', {
      token: readToken,
      head: buf.subarray(0, cut),
      claim: buf.length,
    });
    const early = await h.waitSettled();
    // nothing may come back while the full declared body is outstanding
    expect(early, 'handler answered before the declared body arrived').toBeNull();
    const final = await h.finish(buf.subarray(cut));
    expect([200, 404]).toContain(final.status);
  });
});
