/**
 * CALLFORGE AI — MCP tool-layer authorization (issue #8)
 *
 * Derives tenant + scope context from a verified access token instead of
 * trusting caller-supplied arguments, and enforces a per-tool scope map.
 *
 * Two modes:
 *  - dev mode (default): no token source configured, the guard is a passthrough
 *    so local stdio use and the existing suites keep working.
 *  - strict mode (CALLFORGE_MCP_TOKEN set, or a tokenProvider supplied): every
 *    tenant-scoped tool needs a valid token, its scopes, and a matching tenant_id.
 *
 * Legacy cf_dev_ bearer tokens are only accepted when
 * CALLFORGE_MCP_ALLOW_DEV_TOKEN=1 (they are retired for non-local use).
 */

import { validateAccessToken, hasScopes } from '../oauth.mjs';
import { createAuthMiddleware } from '../auth.mjs';

/** Minimum scope per tool. Mirrors the oauth.mjs ROLES scope sets. */
export const TOOL_SCOPES = Object.freeze({
  onboard_tenant: ['admin'],
  configure_business: ['admin'],
  simulate_call: ['simulate'],
  simulate_conversation: ['read'],
  check_readiness: ['read'],
  get_call_status: ['read'],
  list_call_history: ['read'],
  generate_report: ['read'],
  access_audit_log: ['audit'],
  create_dev_token: ['admin'],
  validate_compliance: ['simulate'],
});

/** Tools that create a tenant, so no tenant binding can be asserted yet. */
export const TENANT_FREE_TOOLS = Object.freeze(new Set(['onboard_tenant']));

/**
 * Tools whose tenant_id is optional in the schema: in strict mode the token's
 * tenant is filled in rather than letting the query fall back to "all tenants".
 */
export const TENANT_DEFAULTED_TOOLS = Object.freeze(new Set(['access_audit_log']));

const DEV_TOKEN_PREFIX = 'cf_dev_';

function deny(status, error, extra = {}) {
  return {
    ok: false,
    result: {
      content: [{ type: 'text', text: JSON.stringify({ error, status, ...extra }, null, 2) }],
      isError: true,
    },
  };
}

/**
 * Build a guard: (toolName, args) => { ok: true, context } | { ok: false, result }
 */
export function createToolAuthorizer(options = {}) {
  const tokenProvider = options.tokenProvider ?? (() => process.env.CALLFORGE_MCP_TOKEN || null);
  const allowDevTokens =
    options.allowDevTokens ?? process.env.CALLFORGE_MCP_ALLOW_DEV_TOKEN === '1';
  const devAuth = allowDevTokens ? createAuthMiddleware() : null;

  async function resolveContext(rawToken) {
    if (!rawToken) {
      return { valid: false, status: 401, error: 'Missing access token' };
    }

    if (rawToken.startsWith(DEV_TOKEN_PREFIX)) {
      if (!devAuth) {
        return {
          valid: false,
          status: 401,
          error: 'Legacy dev tokens disabled (set CALLFORGE_MCP_ALLOW_DEV_TOKEN=1)',
        };
      }
      const dev = await devAuth.validateToken(`Bearer ${rawToken}`);
      if (!dev.valid) {
        return { valid: false, status: 401, error: dev.error };
      }
      return {
        valid: true,
        context: { tenantId: dev.tenant.id, scopes: dev.scopes, role: 'dev_token', source: 'dev' },
      };
    }

    const verified = validateAccessToken(rawToken);
    if (!verified.valid) {
      return { valid: false, status: 401, error: verified.error };
    }
    return { valid: true, context: { ...verified.context, source: 'oauth' } };
  }

  return async function authorize(toolName, args = {}) {
    const rawToken = await tokenProvider();
    const strict = Boolean(
      options.strict ?? (options.tokenProvider !== undefined || Boolean(rawToken)),
    );
    if (!strict) {
      return { ok: true, context: null };
    }

    const resolved = await resolveContext(rawToken);
    if (!resolved.valid) {
      return deny(resolved.status, resolved.error);
    }

    const context = resolved.context;
    const required = TOOL_SCOPES[toolName];
    if (required && !hasScopes(context, required)) {
      return deny(403, `Insufficient scope for ${toolName}`, { required });
    }

    if (TENANT_DEFAULTED_TOOLS.has(toolName) && !args.tenant_id) {
      args.tenant_id = context.tenantId;
    }

    if (!TENANT_FREE_TOOLS.has(toolName) && args.tenant_id) {
      if (args.tenant_id !== context.tenantId) {
        return deny(403, `tenant_id mismatch: token tenant is ${context.tenantId}`, {
          supplied_tenant_id: args.tenant_id,
        });
      }
    }

    return { ok: true, context };
  };
}
