/**
 * CALLFORGE AI — MCP tool-layer authorization (issue #8)
 *
 * Cross-tenant and scope checks must happen at the tool layer, not only at HTTP.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import {
  initDatabase,
  getDatabase,
  closeStore,
  generateId,
  setTestDatabasePath,
} from '../store.mjs';
import { createAuditLogger } from '../audit.mjs';
import { createAuthMiddleware } from '../auth.mjs';
import { createOAuthServer, generateCodeVerifier, pkceS256 } from '../oauth.mjs';
import { registerTools } from '../tools/index.mjs';
import { createToolAuthorizer, TOOL_SCOPES } from '../tools/authz.mjs';

const TEST_DB_DIR = join(process.cwd(), 'data', 'test-tool-authz');
const TEST_DB_PATH = join(TEST_DB_DIR, 'callforge.db');

class MockMcpServer {
  constructor() {
    this.tools = new Map();
  }
  tool(name, description, schema, handler) {
    this.tools.set(name, { name, handler });
  }
  async callTool(name, args) {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new Error(`Tool not found: ${name}`);
    }
    return await tool.handler(args);
  }
}

function mint(oauth, tenantId, role, scope) {
  const verifier = generateCodeVerifier();
  const { code } = oauth.authorize({
    tenant_id: tenantId,
    role,
    scope,
    code_challenge: pkceS256(verifier),
  });
  return oauth.exchange({ code, code_verifier: verifier }).access_token;
}

const parse = result => JSON.parse(result.content[0].text);

describe('MCP tool authorization', () => {
  let auditLogger;
  let tenantA;
  let tenantB;
  let oauth;
  let server;
  let token;
  let mode;

  beforeAll(async () => {
    process.env.CALLFORGE_TOKEN_SECRET = 'test-tool-authz-secret';
    mkdirSync(TEST_DB_DIR, { recursive: true });
    setTestDatabasePath(TEST_DB_PATH);
    await initDatabase();
    auditLogger = createAuditLogger();
    await auditLogger.initialize();
    oauth = createOAuthServer();
  });

  afterAll(async () => {
    delete process.env.CALLFORGE_TOKEN_SECRET;
    await closeStore();
  });

  beforeEach(async () => {
    const db = getDatabase();
    for (const table of [
      'audit_events',
      'call_events',
      'call_intents',
      'business_configs',
      'api_keys',
      'users',
      'tenants',
    ]) {
      db.prepare(`DELETE FROM ${table}`).run();
    }
    tenantA = generateId();
    tenantB = generateId();
    db.prepare('INSERT INTO tenants (id, name, settings) VALUES (?, ?, ?)').run(
      tenantA,
      'Tenant A',
      '{}',
    );
    db.prepare('INSERT INTO tenants (id, name, settings) VALUES (?, ?, ?)').run(
      tenantB,
      'Tenant B',
      '{}',
    );

    mode = 'strict';
    token = mint(oauth, tenantA, 'tenant_admin', ['read', 'simulate', 'audit', 'admin']);
    server = new MockMcpServer();
    await registerTools(server, {
      auditLogger,
      authMiddleware: createAuthMiddleware(),
      authz: {
        strict: mode === 'strict',
        tokenProvider: async () => token,
        allowDevTokens: false,
      },
    });
  });

  it('allows the token tenant and rejects a mismatched tenant_id (403)', async () => {
    const ok = await server.callTool('check_readiness', { tenant_id: tenantA });
    expect(ok.isError).toBeFalsy();

    const cross = await server.callTool('check_readiness', { tenant_id: tenantB });
    expect(cross.isError).toBe(true);
    expect(parse(cross).status).toBe(403);
  });

  it('rejects cross-tenant list_history and audit access', async () => {
    const history = await server.callTool('list_call_history', { tenant_id: tenantB });
    expect(history.isError).toBe(true);
    const audit = await server.callTool('access_audit_log', { tenant_id: tenantB });
    expect(audit.isError).toBe(true);
    expect(parse(audit).status).toBe(403);
  });

  it('defaults an omitted audit tenant_id to the token tenant', async () => {
    await createAuditLogger().log({
      tenant_id: tenantB,
      event_type: 'tenant_b_event',
      actor_type: 'system',
      action: 'b_only',
    });

    const result = await server.callTool('access_audit_log', { limit: 50 });
    expect(result.isError).toBeFalsy();
    const events = parse(result).events;
    expect(events.every(e => e.tenant_id === tenantA)).toBe(true);
    expect(events.some(e => e.event_type === 'tenant_b_event')).toBe(false);
  });

  it('lets tenant-free onboard_tenant through under a valid token', async () => {
    const result = await server.callTool('onboard_tenant', {
      name: 'New Tenant',
      admin_email: 'admin@new.example',
    });
    expect(result.isError).toBeFalsy();
    expect(parse(result).status).toBe('onboarded');
  });

  it('fails closed with 401 when the token is missing', async () => {
    token = null;
    const result = await server.callTool('check_readiness', { tenant_id: tenantA });
    expect(result.isError).toBe(true);
    expect(parse(result).status).toBe(401);
  });

  it('enforces scopes: auditor cannot simulate (403)', async () => {
    token = mint(oauth, tenantA, 'auditor', ['read', 'audit']);
    const read = await server.callTool('check_readiness', { tenant_id: tenantA });
    expect(read.isError).toBeFalsy();
    const simulate = await server.callTool('simulate_call', {
      tenant_id: tenantA,
      to_number: '+971500000000',
      intent: 'book_appointment',
      idempotency_key: 'k-auditor-1',
    });
    expect(simulate.isError).toBe(true);
    expect(parse(simulate).status).toBe(403);
    expect(parse(simulate).required).toEqual(['simulate']);
  });

  it('rejects legacy cf_dev_ tokens unless explicitly allowed', async () => {
    const auth = createAuthMiddleware();
    const { token: devToken } = await auth.createDevToken(tenantA, 'dev', ['read']);
    token = devToken;
    const denied = await server.callTool('check_readiness', { tenant_id: tenantA });
    expect(denied.isError).toBe(true);
    expect(parse(denied).status).toBe(401);

    const permissive = new MockMcpServer();
    await registerTools(permissive, {
      auditLogger,
      authMiddleware: auth,
      authz: { strict: true, tokenProvider: async () => devToken, allowDevTokens: true },
    });
    const allowed = await permissive.callTool('check_readiness', { tenant_id: tenantA });
    expect(allowed.isError).toBeFalsy();
  });

  it('has a scope for every registered tool', () => {
    for (const name of server.tools.keys()) {
      expect(TOOL_SCOPES[name]).toBeDefined();
    }
  });
});

describe('dev mode', () => {
  it('passes through with no token and no tenant check', async () => {
    const authorize = createToolAuthorizer({ strict: false });
    const verdict = await authorize('check_readiness', { tenant_id: 'any-uuid' });
    expect(verdict.ok).toBe(true);
    expect(verdict.context).toBeNull();
  });
});
