/**
 * SEC-003 F3 / D-009 — conversation fixtures are tenant-scoped with a global fallback.
 *
 * Contract under test: a tenant row shadows the global default for the same
 * (language, scenario); every other tenant keeps the global row; a tenant row for a
 * different pair does not shadow; uniqueness is enforced per scope (globals and per
 * tenant); the tenant always comes from the access token.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
process.env.CALLFORGE_ALLOW_DEV_SECRET ??= 'true';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import { CallforgeHttpServer } from '../server.mjs';
import { pkceS256, generateCodeVerifier } from '../oauth.mjs';
import {
  generateId,
  getDatabase,
  setTestDatabasePath,
  resolveConversationFixture,
} from '../store.mjs';
import { registerTools } from '../tools/index.mjs';

const TEST_DB_DIR = mkdtempSync(join(tmpdir(), 'callforge-f3-'));
const TEST_DB_PATH = join(TEST_DB_DIR, 'callforge.db');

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
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data || '{}') }));
      },
    );
    req.on('error', reject);
    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

async function issueReadToken(server, tenantId) {
  const verifier = generateCodeVerifier();
  const auth = server.oauth.authorize({
    tenant_id: tenantId,
    role: 'operator',
    scope: ['read'],
    code_challenge: pkceS256(verifier),
    code_challenge_method: 'S256',
  });
  if (auth.error) {
    throw new Error(auth.error);
  }
  const token = server.oauth.exchange({ code: auth.code, code_verifier: verifier });
  if (token.error) {
    throw new Error(token.error);
  }
  return token.access_token;
}

const turnsFor = marker => [{ role: 'agent', text: marker }];

function insertFixture(
  db,
  { id = generateId(), tenantId = null, language = 'en', scenario, marker },
) {
  db.prepare(
    'INSERT INTO conversation_fixtures (id, tenant_id, language, scenario, turns, expected_outcome) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, tenantId, language, scenario, JSON.stringify(turnsFor(marker)), marker);
}

class MockMcpServer {
  constructor() {
    this.tools = new Map();
  }

  tool(name, description, schema, handler) {
    this.tools.set(name, { name, handler });
  }

  callTool(name, args) {
    return this.tools.get(name).handler(args);
  }
}

describe('M02 SEC-003 F3 fixture tenant scoping (D-009)', () => {
  const tenantA = generateId();
  const tenantB = generateId();
  let server;
  let port;
  let tokenA;
  let tokenB;

  beforeAll(async () => {
    setTestDatabasePath(TEST_DB_PATH);
    server = new CallforgeHttpServer();
    await server.initialize();
    const db = getDatabase();
    db.prepare('INSERT INTO tenants (id, name, settings) VALUES (?, ?, ?)').run(tenantA, 'A', '{}');
    db.prepare('INSERT INTO tenants (id, name, settings) VALUES (?, ?, ?)').run(tenantB, 'B', '{}');
    tokenA = await issueReadToken(server, tenantA);
    tokenB = await issueReadToken(server, tenantB);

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

  it('serves the global fixture when the tenant has no override', async () => {
    insertFixture(getDatabase(), { scenario: 'faq_inquiry', marker: 'global-faq' });
    const res = await request(port, 'POST', '/simulate/conversation', {
      token: tokenA,
      body: { language: 'en', scenario: 'faq_inquiry' },
    });
    expect(res.status).toBe(200);
    expect(res.body.turns[0].text).toBe('global-faq');
  });

  it('lets the tenant row shadow the global default for the same pair', async () => {
    insertFixture(getDatabase(), {
      tenantId: tenantA,
      scenario: 'faq_inquiry',
      marker: 'tenant-a',
    });
    const scoped = await request(port, 'POST', '/simulate/conversation', {
      token: tokenA,
      body: { language: 'en', scenario: 'faq_inquiry' },
    });
    expect(scoped.status).toBe(200);
    expect(scoped.body.turns[0].text).toBe('tenant-a');

    const other = await request(port, 'POST', '/simulate/conversation', {
      token: tokenB,
      body: { language: 'en', scenario: 'faq_inquiry' },
    });
    expect(other.body.turns[0].text).toBe('global-faq');
  });

  it('does not shadow a different scenario with the tenant row (per-pair fallback)', async () => {
    insertFixture(getDatabase(), {
      tenantId: tenantA,
      scenario: 'customer_support',
      marker: 'tenant-a-support',
    });
    const res = await request(port, 'POST', '/simulate/conversation', {
      token: tokenA,
      body: { language: 'en', scenario: 'appointment_booking' },
    });
    expect(res.status).toBe(200);
    expect(res.body.turns[0].text).not.toBe('tenant-a-support');
  });

  it('takes the tenant from the token, ignoring a tenant_id in the body', async () => {
    const res = await request(port, 'POST', '/simulate/conversation', {
      token: tokenA,
      body: { language: 'en', scenario: 'faq_inquiry', tenant_id: tenantB },
    });
    expect(res.body.turns[0].text).toBe('tenant-a');
  });

  it('404s when neither a tenant nor a global fixture exists', async () => {
    const res = await request(port, 'POST', '/simulate/conversation', {
      token: tokenA,
      body: { language: 'ar', scenario: 'lead_qualification' },
    });
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/No fixture found/);
  });

  it('still rejects unauthenticated callers', async () => {
    const res = await request(port, 'POST', '/simulate/conversation', {
      body: { language: 'en', scenario: 'faq_inquiry' },
    });
    expect(res.status).toBe(401);
  });

  it('enforces global uniqueness on (language, scenario)', () => {
    const db = getDatabase();
    expect(() => insertFixture(db, { scenario: 'faq_inquiry', marker: 'dup-global' })).toThrow(
      /UNIQUE/,
    );
  });

  it('enforces per-tenant uniqueness on (tenant_id, language, scenario)', () => {
    const db = getDatabase();
    expect(() =>
      insertFixture(db, { tenantId: tenantA, scenario: 'faq_inquiry', marker: 'dup-tenant' }),
    ).toThrow(/UNIQUE/);
  });

  it('allows the same pair for two different tenants', () => {
    const db = getDatabase();
    expect(() =>
      insertFixture(db, { tenantId: tenantB, scenario: 'faq_inquiry', marker: 'tenant-b' }),
    ).not.toThrow();
    expect(resolveConversationFixture(db, tenantB, 'en', 'faq_inquiry').turns).toContain(
      'tenant-b',
    );
  });

  it('MCP tool: honours tenant_id and falls back to the global row', async () => {
    const mcp = new MockMcpServer();
    await registerTools(mcp, {
      auditLogger: { log: async () => {} },
      authMiddleware: server.oauth,
    });

    const scoped = await mcp.callTool('simulate_conversation', {
      language: 'en',
      scenario: 'faq_inquiry',
      tenant_id: tenantA,
    });
    expect(JSON.parse(scoped.content[0].text).turns[0].text).toBe('tenant-a');

    const globalOnly = await mcp.callTool('simulate_conversation', {
      language: 'en',
      scenario: 'appointment_booking',
    });
    expect(JSON.parse(globalOnly.content[0].text).turns.length).toBeGreaterThan(0);
  });
});
