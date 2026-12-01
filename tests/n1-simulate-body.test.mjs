import { afterAll, beforeAll, describe, expect, it } from 'vitest';
process.env.CALLFORGE_ALLOW_DEV_SECRET ??= 'true';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import { CallforgeHttpServer } from '../server.mjs';
import { pkceS256, generateCodeVerifier } from '../oauth.mjs';
import { generateId, getDatabase, setTestDatabasePath } from '../store.mjs';

const TEST_DB_DIR = mkdtempSync(join(tmpdir(), 'callforge-n1-'));
const TEST_DB_PATH = join(TEST_DB_DIR, 'callforge.db');

/** Raw writer: lets a test split one payload across TCP writes on purpose. */
function postRaw(port, path, { token, chunks }) {
  return new Promise((resolve, reject) => {
    const total = chunks.reduce((n, c) => n + Buffer.byteLength(c), 0);
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': total,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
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
    (async () => {
      for (const c of chunks) {
        await new Promise(r => req.write(c, r));
        await new Promise(r => setTimeout(r, 5));
      }
      req.end();
    })();
  });
}

describe('N1: /simulate body reader hardening', () => {
  const tenantId = generateId();
  let server;
  let port;
  let token;

  beforeAll(async () => {
    setTestDatabasePath(TEST_DB_PATH);
    server = new CallforgeHttpServer();
    await server.initialize();
    getDatabase()
      .prepare('INSERT INTO tenants (id, name, settings) VALUES (?, ?, ?)')
      .run(tenantId, 'N1', '{}');
    server.server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      server.routeRequest(req, res, url.pathname, req.method, Object.fromEntries(url.searchParams));
    });
    await new Promise(resolve => server.server.listen(0, resolve));
    port = server.server.address().port;
    const verifier = generateCodeVerifier();
    const auth = server.oauth.authorize({
      tenant_id: tenantId,
      role: 'operator',
      scope: ['simulate', 'read'],
      code_challenge: pkceS256(verifier),
      code_challenge_method: 'S256',
    });
    token = server.oauth.exchange({ code: auth.code, code_verifier: verifier }).access_token;
  });

  afterAll(async () => {
    await server.shutdown();
    rmSync(TEST_DB_DIR, { recursive: true, force: true });
  });

  it('preserves a multi-byte character split across TCP chunks', async () => {
    const idem = generateId();
    const payload = JSON.stringify({
      idempotency_key: idem,
      direction: 'inbound',
      business_context: { note: 'مرحبا 🚀 ok' },
    });
    // Split inside the 4-byte emoji so the boundary lands mid-character.
    const cut = Buffer.from(payload, 'utf8').indexOf(Buffer.from('🚀', 'utf8')) + 2;
    const buf = Buffer.from(payload, 'utf8');
    const res = await postRaw(port, '/simulate/call', {
      token,
      chunks: [buf.subarray(0, cut), buf.subarray(cut)],
    });
    expect(res.status).toBe(201);
    const row = getDatabase()
      .prepare(
        'SELECT business_context FROM call_intents WHERE tenant_id = ? AND idempotency_key = ?',
      )
      .get(tenantId, idem);
    expect(JSON.parse(row.business_context).note).toBe('مرحبا 🚀 ok');
  });

  it('accepts exactly 65536 bytes and rejects 65537 with 413', async () => {
    const build = size => {
      const idem = generateId();
      const head = JSON.stringify({ idempotency_key: idem, direction: 'inbound', pad: '' });
      const pad = 'A'.repeat(size - head.length);
      const body = JSON.stringify({ idempotency_key: idem, direction: 'inbound', pad });
      expect(Buffer.byteLength(body)).toBe(size);
      return body;
    };
    const ok = await postRaw(port, '/simulate/call', { token, chunks: [build(65536)] });
    expect(ok.status).toBe(201);

    const tooBig = await postRaw(port, '/simulate/call', { token, chunks: [build(65537)] });
    expect(tooBig.status).toBe(413);
    expect(tooBig.headers['cache-control']).toBe('no-store');
    expect(tooBig.body.error).toBe('invalid_request');
  });

  it('answers malformed JSON with 400 instead of hanging (both simulate handlers)', async () => {
    const call = await postRaw(port, '/simulate/call', { token, chunks: ['{"direction":'] });
    expect(call.status).toBe(400);
    expect(call.headers['cache-control']).toBe('no-store');

    const conv = await postRaw(port, '/simulate/conversation', { token, chunks: ['not json'] });
    expect(conv.status).toBe(400);
  });

  it('applies the same cap and no-store mapping to the conversation handler', async () => {
    const pad = 'A'.repeat(70000);
    const tooBig = await postRaw(port, '/simulate/conversation', {
      token,
      chunks: [JSON.stringify({ language: 'en', scenario: pad })],
    });
    expect(tooBig.status).toBe(413);
    expect(tooBig.headers['cache-control']).toBe('no-store');

    const conv = await postRaw(port, '/simulate/conversation', { token, chunks: ['not json'] });
    expect(conv.status).toBe(400);
    expect(conv.headers['cache-control']).toBe('no-store');
  });

  it('answers a JSON null body with 400, not a 500', async () => {
    const res = await postRaw(port, '/simulate/call', { token, chunks: ['null'] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Missing required fields/);
  });

  it('keeps the conversation fixture happy path intact', async () => {
    const res = await postRaw(port, '/simulate/conversation', {
      token,
      chunks: [JSON.stringify({ language: 'en', scenario: 'greeting' })],
    });
    expect([200, 404]).toContain(res.status);
  });
});
