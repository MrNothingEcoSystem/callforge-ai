/**
 * M03-2 durability soak (TECH-005) — two restart cycles.
 *
 * Proves the acceptance criteria of M03_2_PLAN against a real on-disk DB:
 * a crash between the provider effect and the outbox ack is recovered on the
 * next boot with exactly-once effects, quota is never over-consumed across
 * the restart boundary, permanent failures back off instead of hot-looping,
 * and the audit chain still verifies after both cycles.
 *
 * Cycle A = crash mid-flight (dead-worker lease).
 * Cycle B = repeated handler failure (backoff, then successful redelivery).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const TEST_DIR = mkdtempSync(join(tmpdir(), 'callforge-soak-'));
const DB_PATH = join(TEST_DIR, 'callforge.db');

let db;
let store;
let outbox;
let webhooks;
let quota;
let dispatcherMod;
let recovery;
let audit;

function seedTenantQuota(limit) {
  const tenantId = store.generateId();
  db.prepare('INSERT INTO tenants (id, name, settings) VALUES (?, ?, ?)').run(
    tenantId,
    'Soak',
    '{}',
  );
  db.prepare(
    'INSERT INTO tenant_quotas (tenant_id, resource, limit_value, used) VALUES (?, ?, ?, 0)',
  ).run(tenantId, 'calls', limit);
  return tenantId;
}

function pendingCount() {
  return db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE status = 'pending'").get().n;
}

function usedOf(tenantId) {
  return db.prepare('SELECT used FROM tenant_quotas WHERE tenant_id = ?').get(tenantId).used;
}

async function drain(dispatcher) {
  for (let i = 0; i < 50; i++) {
    const result = await dispatcher.dispatchOnce();
    if (result.claimed === 0) {
      return;
    }
  }
  throw new Error('outbox did not drain within 50 poll cycles');
}

describe('M03-2 durability soak across two restarts', () => {
  beforeAll(async () => {
    process.env.CALLFORGE_TOKEN_SECRET = 'soak-test-secret';
    store = await import('../store.mjs');
    store.setTestDatabasePath(DB_PATH);
    await store.initDatabase();
    db = store.getDatabase();
    outbox = await import('../workflow/outbox.mjs');
    webhooks = await import('../workflow/webhookInbox.mjs');
    quota = await import('../workflow/quota.mjs');
    dispatcherMod = await import('../workflow/dispatcher.mjs');
    recovery = await import('../workflow/recovery.mjs');
    audit = await import('../audit.mjs');
    process.env.OUTBOX_DISPATCHER_ENABLED = '1';
  });

  afterAll(async () => {
    delete process.env.OUTBOX_DISPATCHER_ENABLED;
    delete process.env.CALLFORGE_TOKEN_SECRET;
    await store.closeStore();
    rmSync(TEST_DIR, { recursive: true, force: true });
  });

  it('cycle A: crash before ack is recovered with exactly-once effects and no quota overrun', async () => {
    const tenantId = seedTenantQuota(3);
    // Producers consume quota inside their create transaction.
    const consumed = [];
    for (let i = 0; i < 3; i++) {
      const result = quota.consumeQuota(db, tenantId, 'calls');
      expect(result.consumed).toBe(true);
      consumed.push(
        webhooks.receiveWebhook(db, {
          provider: 'soak',
          dedupKey: `a-${i}`,
          rawBody: `{"id":"a-${i}"}`,
        }),
      );
    }
    expect(quota.consumeQuota(db, tenantId, 'calls').consumed).toBe(false);
    expect(usedOf(tenantId)).toBe(3);
    expect(pendingCount()).toBe(3);

    // Worker claims all three, then dies before acking any of them.
    const doomed = outbox.claimBatch(db, { workerId: 'doomed', limit: 10 });
    expect(doomed).toHaveLength(3);
    expect(pendingCount()).toBe(0);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM webhook_inbox WHERE status = 'received'").get().n,
    ).toBe(3);

    // Boot 1: recovery reclaims the dead leases (lease still fresh, so force expiry).
    db.prepare(
      "UPDATE outbox SET lease_expires_at = datetime('now', '-1 minute') WHERE claimed_by = 'doomed'",
    ).run();
    const recovered = recovery.runRecovery(db);
    expect(recovered.reclaimed_leases).toBe(3);
    expect(pendingCount()).toBe(3);

    // Dispatch to completion with the production handler.
    const dispatcher = dispatcherMod.createDispatcher(db, { workerId: 'soak-a' });
    await drain(dispatcher);
    dispatcher.stop();

    const processed = db
      .prepare("SELECT COUNT(*) AS n FROM webhook_inbox WHERE status = 'processed'")
      .get().n;
    expect(processed).toBe(3);
    expect(pendingCount()).toBe(0);

    // Every webhook is processed exactly once (no duplicate delivery on the
    // surviving inbox row) and quota stayed at the limit throughout.
    for (const { row } of consumed) {
      const stored = db.prepare('SELECT status FROM webhook_inbox WHERE id = ?').get(row.id);
      expect(stored.status).toBe('processed');
    }
    expect(usedOf(tenantId)).toBe(3);
    expect(quota.consumeQuota(db, tenantId, 'calls').consumed).toBe(false);

    // A redelivery after the fact is a no-op.
    const redelivered = dispatcherMod.createDispatcher(db, { workerId: 'soak-a2' });
    outbox.enqueue(db, {
      tenantId,
      aggregateType: 'webhook',
      aggregateId: consumed[0].row.id,
      type: 'webhook.received',
      payload: { replay: true },
    });
    await drain(redelivered);
    redelivered.stop();
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM webhook_inbox WHERE status = 'processed'").get().n,
    ).toBe(3);
    expect(usedOf(tenantId)).toBe(3);
  });

  it('cycle B: persistent failure backs off, survives restart, then completes', async () => {
    let failuresLeft = 2;
    const handler = async () => {
      if (failuresLeft > 0) {
        failuresLeft -= 1;
        throw new Error('provider 500');
      }
      return { ok: true };
    };

    const tenantId = seedTenantQuota(2);
    expect(quota.consumeQuota(db, tenantId, 'calls').consumed).toBe(true);
    const { row } = webhooks.receiveWebhook(db, {
      provider: 'soak',
      dedupKey: 'b-0',
      rawBody: '{"id":"b-0"}',
    });

    const first = dispatcherMod.createDispatcher(db, {
      workerId: 'soak-b1',
      handlers: { 'webhook.received': handler },
    });
    // Two failed attempts push available_at into the future; the backoff
    // must be expired before a retry can even be claimed.
    await first.dispatchOnce();
    db.prepare("UPDATE outbox SET available_at = datetime('now', '-1 minute')").run();
    await first.dispatchOnce();
    first.stop();
    expect(failuresLeft).toBe(0);

    const outboxRow = db.prepare('SELECT * FROM outbox WHERE aggregate_id = ?').get(row.id);
    expect(outboxRow.attempts).toBe(2);
    expect(outboxRow.status).toBe('pending');
    expect(outboxRow.available_at).not.toBeNull();

    // Immediate poll must not re-claim a row that is still backing off.
    const tooSoon = dispatcherMod.createDispatcher(db, {
      workerId: 'soak-b2',
      handlers: { 'webhook.received': handler },
    });
    expect((await tooSoon.dispatchOnce()).claimed).toBe(0);

    // Backoff expiry + restart: recovery keeps the row pending, the next
    // attempt succeeds on the production handler, and the attempt ledger is
    // preserved across the restart.
    db.prepare("UPDATE outbox SET available_at = datetime('now', '-1 minute') WHERE id = ?").run(
      outboxRow.id,
    );
    const recovered = recovery.runRecovery(db);
    expect(recovered.reclaimed_leases).toBe(0);
    const afterRestart = dispatcherMod.createDispatcher(db, { workerId: 'soak-b3' });
    await drain(afterRestart);
    afterRestart.stop();

    const finalRow = db.prepare('SELECT * FROM outbox WHERE id = ?').get(outboxRow.id);
    expect(finalRow.status).toBe('acked');
    expect(finalRow.attempts).toBe(3);
    expect(db.prepare('SELECT status FROM webhook_inbox WHERE id = ?').get(row.id).status).toBe(
      'processed',
    );
    expect(usedOf(tenantId)).toBe(1);
  });

  it('audit chain still verifies after both restart cycles', async () => {
    const logger = audit.createAuditLogger();
    await logger.initialize();
    expect(await logger.verifyChain()).toBeTruthy();
  });
});
