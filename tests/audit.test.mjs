/**
 * CALLFORGE AI — Audit Logger Tests
 * v0.2 Simulation Baseline
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import {
  initDatabase,
  getDatabase,
  closeStore,
  generateId,
  hashEventAsync,
  setTestDatabasePath,
} from '../store.mjs';
import { createAuditLogger } from '../audit.mjs';
import { join } from 'path';
import { mkdirSync } from 'fs';

const TEST_DB_DIR = join(process.cwd(), 'data', 'test-audit');
const TEST_DB_PATH = join(TEST_DB_DIR, 'callforge.db');

describe('Audit Logger', () => {
  let auditLogger;
  let testTenantId;

  beforeAll(async () => {
    mkdirSync(TEST_DB_DIR, { recursive: true });
    setTestDatabasePath(TEST_DB_PATH);
    await initDatabase();
  });

  afterAll(async () => {
    await closeStore();
  });

  beforeEach(async () => {
    const db = getDatabase();
    db.prepare('DELETE FROM audit_events').run();
    db.prepare('DELETE FROM audit_checkpoints').run();
    db.prepare('DELETE FROM tenants').run();
    testTenantId = generateId();
    db.prepare('INSERT INTO tenants (id, name, settings) VALUES (?, ?, ?)').run(
      testTenantId,
      'Test Tenant',
      '{}',
    );
    auditLogger = createAuditLogger();
    await auditLogger.initialize();
  });

  it('should log events with hash chaining', async () => {
    const event1 = await auditLogger.log({
      event_type: 'test_event_1',
      actor_type: 'system',
      action: 'test',
      payload: { step: 1 },
    });

    expect(event1.id).toBeDefined();
    expect(event1.previous_hash).toBe('0'.repeat(64));
    expect(event1.event_hash).toBeDefined();
    expect(event1.event_hash).toHaveLength(64);

    const event2 = await auditLogger.log({
      event_type: 'test_event_2',
      actor_type: 'system',
      action: 'test',
      payload: { step: 2 },
    });

    expect(event2.previous_hash).toBe(event1.event_hash);
    expect(event2.event_hash).not.toBe(event1.event_hash);
  });

  it('should include tenant_id when provided', async () => {
    const event = await auditLogger.log({
      tenant_id: testTenantId,
      event_type: 'tenant_event',
      actor_type: 'user',
      actor_id: 'user-123',
      action: 'create_resource',
      resource_type: 'call_intent',
      resource_id: 'intent-456',
      payload: { data: 'test' },
    });

    expect(event.tenant_id).toBe(testTenantId);
    expect(event.actor_type).toBe('user');
    expect(event.actor_id).toBe('user-123');
    expect(event.resource_type).toBe('call_intent');
    expect(event.resource_id).toBe('intent-456');
  });

  it('should store events in database', async () => {
    const db = getDatabase();

    await auditLogger.log({ event_type: 'db_test_1', actor_type: 'system', action: 'test' });
    await auditLogger.log({ event_type: 'db_test_2', actor_type: 'system', action: 'test' });

    const events = db.prepare('SELECT * FROM audit_events ORDER BY created_at').all();
    expect(events).toHaveLength(2);
    expect(events[0].event_type).toBe('db_test_1');
    expect(events[1].event_type).toBe('db_test_2');
  });

  it('should verify hash chain integrity', async () => {
    await auditLogger.log({ event_type: 'chain_1', actor_type: 'system', action: 'test' });
    await auditLogger.log({ event_type: 'chain_2', actor_type: 'system', action: 'test' });
    await auditLogger.log({ event_type: 'chain_3', actor_type: 'system', action: 'test' });

    const verification = await auditLogger.verifyChain();
    expect(verification.valid).toBe(true);
    expect(verification.errors).toHaveLength(0);
    expect(verification.events_checked).toBe(3);
  });

  it('should preserve chain integrity across multiple logger instances', async () => {
    const loggerA = createAuditLogger();
    const loggerB = createAuditLogger();
    await loggerA.initialize();
    await loggerB.initialize();

    await loggerA.log({ event_type: 'multi_logger_1', actor_type: 'system', action: 'test' });
    await loggerB.log({ event_type: 'multi_logger_2', actor_type: 'system', action: 'test' });
    await loggerA.log({ event_type: 'multi_logger_3', actor_type: 'system', action: 'test' });

    const verification = await loggerA.verifyChain();
    expect(verification.valid).toBe(true);
    expect(verification.errors).toHaveLength(0);
    expect(verification.events_checked).toBe(3);
  });

  it('should detect broken hash chain', async () => {
    await auditLogger.log({ event_type: 'tamper_1', actor_type: 'system', action: 'test' });
    await auditLogger.log({ event_type: 'tamper_2', actor_type: 'system', action: 'test' });

    // Tamper with the database directly
    const db = getDatabase();
    const event = db.prepare('SELECT * FROM audit_events WHERE event_type = ?').get('tamper_1');
    db.prepare('UPDATE audit_events SET payload = ? WHERE id = ?').run(
      '{"tampered":true}',
      event.id,
    );

    const verification = await auditLogger.verifyChain();
    expect(verification.valid).toBe(false);
    expect(verification.errors.length).toBeGreaterThan(0);
  });

  it('should retrieve events with filters', async () => {
    await auditLogger.log({
      tenant_id: testTenantId,
      event_type: 'type_a',
      actor_type: 'system',
      action: 'test',
    });
    await auditLogger.log({
      tenant_id: testTenantId,
      event_type: 'type_b',
      actor_type: 'user',
      action: 'test',
    });
    await auditLogger.log({ event_type: 'type_c', actor_type: 'system', action: 'test' });

    const tenantEvents = await auditLogger.getEvents({ tenant_id: testTenantId });
    expect(tenantEvents).toHaveLength(2);

    const systemEvents = await auditLogger.getEvents({ actor_type: 'system' });
    expect(systemEvents).toHaveLength(2); // type_a and type_c

    const typeBEvents = await auditLogger.getEvents({ event_type: 'type_b' });
    expect(typeBEvents).toHaveLength(1);
    expect(typeBEvents[0].event_type).toBe('type_b');
  });

  it('should paginate results', async () => {
    for (let i = 0; i < 9; i++) {
      await auditLogger.log({ event_type: `page_test_${i}`, actor_type: 'system', action: 'test' });
    }

    const page1 = await auditLogger.getEvents({ limit: 3, offset: 0 });
    expect(page1).toHaveLength(3);

    const page2 = await auditLogger.getEvents({ limit: 3, offset: 3 });
    expect(page2).toHaveLength(3);

    const page3 = await auditLogger.getEvents({ limit: 3, offset: 6 });
    expect(page3).toHaveLength(3);
  });

  it('should verify a partial chain from a mid-chain event without a spurious break', async () => {
    const first = await auditLogger.log({
      event_type: 'partial_1',
      actor_type: 'system',
      action: 'test',
    });
    await auditLogger.log({ event_type: 'partial_2', actor_type: 'system', action: 'test' });
    await auditLogger.log({ event_type: 'partial_3', actor_type: 'system', action: 'test' });

    const verification = await auditLogger.verifyChain(first.id);
    expect(verification.valid).toBe(true);
    expect(verification.errors).toHaveLength(0);
    expect(verification.events_checked).toBe(3);

    const midId = getDatabase()
      .prepare('SELECT id FROM audit_events ORDER BY rowid ASC')
      .all()[1].id;
    const partial = await auditLogger.verifyChain(midId);
    expect(partial.valid).toBe(true);
    expect(partial.errors).toHaveLength(0);
    expect(partial.events_checked).toBe(2);
  });

  it('should detect tampering inside a partially verified segment', async () => {
    await auditLogger.log({ event_type: 'ptamper_1', actor_type: 'system', action: 'test' });
    const second = await auditLogger.log({
      event_type: 'ptamper_2',
      actor_type: 'system',
      action: 'test',
    });
    await auditLogger.log({ event_type: 'ptamper_3', actor_type: 'system', action: 'test' });

    getDatabase()
      .prepare('UPDATE audit_events SET payload = ? WHERE event_type = ?')
      .run('{"tampered":true}', 'ptamper_3');

    const verification = await auditLogger.verifyChain(second.id);
    expect(verification.valid).toBe(false);
    expect(verification.errors.length).toBeGreaterThan(0);
  });

  it('should not accept a forged zeros previous_hash as a genesis row on partial verify', async () => {
    await auditLogger.log({ event_type: 'forge_1', actor_type: 'system', action: 'test' });
    const forged = await auditLogger.log({
      event_type: 'forge_2',
      actor_type: 'system',
      action: 'test',
    });
    await auditLogger.log({ event_type: 'forge_3', actor_type: 'system', action: 'test' });

    // Re-seal the row as if it were genesis (zeros previous_hash) and re-seal the whole
    // suffix behind it, so every event hash is self-consistent and only the anchor's
    // link to its real predecessor can catch the forgery.
    const db = getDatabase();
    const zeros = '0'.repeat(64);
    const anchorRow = db.prepare('SELECT rowid FROM audit_events WHERE id = ?').get(forged.id);
    const suffix = db
      .prepare('SELECT * FROM audit_events WHERE rowid >= ? ORDER BY rowid ASC')
      .all(anchorRow.rowid);

    let previousHash = zeros;
    for (const row of suffix) {
      const resealed = {
        id: row.id,
        tenant_id: row.tenant_id,
        event_type: row.event_type,
        actor_type: row.actor_type,
        actor_id: row.actor_id,
        action: row.action,
        resource_type: row.resource_type,
        resource_id: row.resource_id,
        payload: JSON.parse(row.payload || '{}'),
        previous_hash: previousHash,
        created_at: row.created_at,
      };
      previousHash = await hashEventAsync(resealed);
      db.prepare('UPDATE audit_events SET previous_hash = ?, event_hash = ? WHERE id = ?').run(
        resealed.previous_hash,
        previousHash,
        row.id,
      );
    }

    const partial = await auditLogger.verifyChain(forged.id);
    expect(partial.valid).toBe(false);
    expect(partial.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ error: 'Hash chain broken' })]),
    );

    const full = await auditLogger.verifyChain();
    expect(full.valid).toBe(false);
  });

  it('should still accept a genuine genesis anchor on partial verify', async () => {
    const first = await auditLogger.log({
      event_type: 'genesis_ok_1',
      actor_type: 'system',
      action: 'test',
    });
    await auditLogger.log({ event_type: 'genesis_ok_2', actor_type: 'system', action: 'test' });

    const verification = await auditLogger.verifyChain(first.id);
    expect(verification.valid).toBe(true);
    expect(verification.errors).toHaveLength(0);
  });

  describe('tenant-scoped verify (M09 §5)', () => {
    const otherTenant = () => generateId();

    const seedInterleaved = async () => {
      const foreign = otherTenant();
      getDatabase()
        .prepare('INSERT INTO tenants (id, name, settings) VALUES (?, ?, ?)')
        .run(foreign, 'Foreign Tenant', '{}');
      const mine = [];
      const theirs = [];
      for (let i = 0; i < 3; i++) {
        mine.push(
          await auditLogger.log({
            tenant_id: testTenantId,
            event_type: `mine_${i}`,
            actor_type: 'system',
            action: 'test',
          }),
        );
        theirs.push(
          await auditLogger.log({
            tenant_id: foreign,
            event_type: `theirs_${i}`,
            actor_type: 'system',
            action: 'test',
          }),
        );
      }
      return { mine, theirs, foreign };
    };

    it('verifies only the requested tenant slice and passes on an intact chain', async () => {
      const { mine } = await seedInterleaved();

      const scoped = await auditLogger.verifyChain(null, { tenantId: testTenantId });
      expect(scoped.valid).toBe(true);
      expect(scoped.errors).toHaveLength(0);
      expect(scoped.events_checked).toBe(mine.length);
      expect(scoped.scope).toBe('tenant');

      // No foreign rows are returned from the verification.
      const full = await auditLogger.verifyChain();
      expect(full.events_checked).toBe(mine.length * 2);
    });

    it('detects content tampering inside the tenant slice', async () => {
      const { mine } = await seedInterleaved();
      getDatabase()
        .prepare('UPDATE audit_events SET action = ? WHERE id = ?')
        .run('tampered', mine[1].id);

      const scoped = await auditLogger.verifyChain(null, { tenantId: testTenantId });
      expect(scoped.valid).toBe(false);
      expect(scoped.errors.some(e => e.error === 'Event hash mismatch')).toBe(true);
    });

    it('detects a resealed row whose global predecessor link was rewritten', async () => {
      const { mine } = await seedInterleaved();
      const db = getDatabase();
      const row = db
        .prepare('SELECT rowid, tenant_id FROM audit_events WHERE id = ?')
        .get(mine[2].id);
      const forgedPrevious = 'f'.repeat(64);
      db.prepare('UPDATE audit_events SET previous_hash = ? WHERE id = ?').run(
        forgedPrevious,
        mine[2].id,
      );
      const updated = db.prepare('SELECT * FROM audit_events WHERE id = ?').get(mine[2].id);
      const resealed = await hashEventAsync({
        ...updated,
        payload: JSON.parse(updated.payload || '{}'),
      });
      db.prepare('UPDATE audit_events SET event_hash = ? WHERE id = ?').run(resealed, mine[2].id);

      const scoped = await auditLogger.verifyChain(null, { tenantId: testTenantId });
      expect(scoped.valid).toBe(false);
      expect(scoped.errors.some(e => e.error === 'Hash chain broken')).toBe(true);
      expect(row.rowid).toBeGreaterThan(0);
    });

    it('tampering one tenant does not invalidate another tenant slice', async () => {
      const { theirs, foreign } = await seedInterleaved();
      getDatabase()
        .prepare('UPDATE audit_events SET action = ? WHERE id = ?')
        .run('tampered', theirs[0].id);

      const scoped = await auditLogger.verifyChain(null, { tenantId: testTenantId });
      const foreignScoped = await auditLogger.verifyChain(null, { tenantId: foreign });
      expect(scoped.valid).toBe(true);
      expect(foreignScoped.valid).toBe(false);
    });

    it('rejects an anchor that belongs to another tenant', async () => {
      const { theirs } = await seedInterleaved();
      await expect(
        auditLogger.verifyChain(theirs[0].id, { tenantId: testTenantId }),
      ).rejects.toThrow(/unknown audit event id .* for this tenant/i);
    });

    it('supports a tenant-scoped partial verify from a known anchor', async () => {
      const { mine } = await seedInterleaved();
      const partial = await auditLogger.verifyChain(mine[1].id, { tenantId: testTenantId });
      expect(partial.valid).toBe(true);
      expect(partial.events_checked).toBe(2);
    });
  });

  describe('#190 archival checkpoints', () => {
    async function seed(count, tenantId = testTenantId) {
      const logged = [];
      for (let i = 0; i < count; i++) {
        logged.push(
          await auditLogger.log({
            tenant_id: tenantId,
            event_type: `archival_${i}`,
            actor_type: 'system',
            action: 'test',
          }),
        );
      }
      return logged;
    }

    async function deleteOldest(count) {
      const db = getDatabase();
      db.prepare(
        'DELETE FROM audit_events WHERE rowid IN (SELECT rowid FROM audit_events ORDER BY rowid ASC LIMIT ?)',
      ).run(count);
    }

    it('verifies a truncated chain when a checkpoint covers the archived rows', async () => {
      await seed(2);
      const checkpoint = await auditLogger.checkpoint();
      expect(checkpoint.id).toBeDefined();
      await seed(2);
      await deleteOldest(2);

      const result = await auditLogger.verifyChain();
      expect(result.valid).toBe(true);
      expect(result.truncated).toBe(true);
      expect(result.anchored_at_checkpoint).toBe(checkpoint.id);
      expect(result.events_checked).toBe(2);
    });

    it('still reports a break when rows are deleted without a checkpoint', async () => {
      await seed(4);
      await deleteOldest(1);

      const result = await auditLogger.verifyChain();
      expect(result.valid).toBe(false);
      expect(result.truncated).toBeUndefined();
      expect(result.errors[0].error).toBe('Hash chain broken');
    });

    it('catches a boundary row resealed to the genesis hash', async () => {
      await seed(2);
      await auditLogger.checkpoint();
      const extra = await seed(2);
      await deleteOldest(2);

      const resealed = { ...extra[0], previous_hash: '0'.repeat(64) };
      const { hashEventAsync } = await import('../store.mjs');
      getDatabase()
        .prepare('UPDATE audit_events SET previous_hash = ?, event_hash = ? WHERE id = ?')
        .run(
          resealed.previous_hash,
          await hashEventAsync({
            id: resealed.id,
            tenant_id: resealed.tenant_id,
            event_type: resealed.event_type,
            actor_type: resealed.actor_type,
            actor_id: resealed.actor_id,
            action: resealed.action,
            resource_type: resealed.resource_type,
            resource_id: resealed.resource_id,
            payload: resealed.payload,
            previous_hash: resealed.previous_hash,
            created_at: resealed.created_at,
          }),
          resealed.id,
        );

      const result = await auditLogger.verifyChain();
      expect(result.valid).toBe(false);
      expect(result.errors.some(e => e.error === 'Hash chain broken')).toBe(true);
    });

    it('still catches a tampered event after the checkpoint', async () => {
      await seed(2);
      await auditLogger.checkpoint();
      const extra = await seed(2);
      await deleteOldest(2);
      getDatabase()
        .prepare("UPDATE audit_events SET action = 'tampered' WHERE id = ?")
        .run(extra[1].id);

      const result = await auditLogger.verifyChain();
      expect(result.valid).toBe(false);
      expect(result.errors.some(e => e.error === 'Event hash mismatch')).toBe(true);
    });

    it('ignores a tampered checkpoint chain and reports the break', async () => {
      await seed(2);
      await auditLogger.checkpoint();
      await seed(2);
      await deleteOldest(2);
      getDatabase().prepare('UPDATE audit_checkpoints SET chain_head_hash = ?').run('f'.repeat(64));

      const result = await auditLogger.verifyChain();
      expect(result.valid).toBe(false);
      expect(result.truncated).toBeUndefined();
    });

    it('chains checkpoints per scope and verifies them independently', async () => {
      await seed(2);
      const global1 = await auditLogger.checkpoint();
      const global2 = await auditLogger.checkpoint();
      expect(global2.previous_checkpoint_hash).toBe(global1.checkpoint_hash);

      const tenantCp = await auditLogger.checkpoint(testTenantId);
      expect(tenantCp.previous_checkpoint_hash).toBe('0'.repeat(64));

      expect((await auditLogger.verifyCheckpoints()).valid).toBe(true);
      expect((await auditLogger.verifyCheckpoints(testTenantId)).valid).toBe(true);

      const db = getDatabase();
      db.prepare('UPDATE audit_checkpoints SET tenant_event_count = 99 WHERE id = ?').run(
        tenantCp.id,
      );
      expect((await auditLogger.verifyCheckpoints()).valid).toBe(true);
      expect((await auditLogger.verifyCheckpoints(testTenantId)).valid).toBe(false);
      expect((await auditLogger.verifyCheckpoints()).valid).toBe(true);
      void db;
    });

    it('anchors a tenant-scoped verify at that tenant checkpoint', async () => {
      const logged = await seed(2);
      const checkpoint = await auditLogger.checkpoint(testTenantId);
      expect(checkpoint.chain_head_hash).toBe(logged[1].event_hash);

      await seed(2);
      await deleteOldest(2);

      const result = await auditLogger.verifyChain(null, { tenantId: testTenantId });
      expect(result.valid).toBe(true);
      expect(result.truncated).toBe(true);
      expect(result.anchored_at_checkpoint).toBe(checkpoint.id);
    });

    it('anchors a scoped verify from a global checkpoint when the hash matches', async () => {
      await seed(2);
      await auditLogger.checkpoint();
      await seed(2);
      await deleteOldest(2);

      const result = await auditLogger.verifyChain(null, { tenantId: testTenantId });
      expect(result.valid).toBe(true);
      expect(result.anchored_at_checkpoint).toBeDefined();
    });
  });

  it('should reject an unknown fromEventId', async () => {
    await auditLogger.log({ event_type: 'unknown_anchor', actor_type: 'system', action: 'test' });
    await expect(auditLogger.verifyChain('does-not-exist')).rejects.toThrow(/unknown audit event/i);
  });

  it('should order same-timestamp events deterministically by rowid', async () => {
    const fixedTimestamp = '2026-01-01T00:00:00.000Z';
    const logged = [];
    for (let i = 0; i < 6; i++) {
      logged.push(
        await auditLogger.log({
          event_type: `tie_${i}`,
          actor_type: 'system',
          action: 'test',
          created_at: fixedTimestamp,
        }),
      );
    }

    const page1 = await auditLogger.getEvents({ limit: 2, offset: 0 });
    const page2 = await auditLogger.getEvents({ limit: 2, offset: 2 });
    const page3 = await auditLogger.getEvents({ limit: 2, offset: 4 });

    const seen = [...page1, ...page2, ...page3].map(e => e.id);
    expect(new Set(seen).size).toBe(6);
    // Newest append first, in the exact reverse order of insertion.
    expect(seen).toEqual(logged.map(e => e.id).reverse());
  });

  it('should return chain head', async () => {
    const headBefore = auditLogger.getChainHead();
    expect(headBefore).toBeDefined();

    const event = await auditLogger.log({
      event_type: 'head_test',
      actor_type: 'system',
      action: 'test',
    });
    const headAfter = auditLogger.getChainHead();
    expect(headAfter).toBe(event.event_hash);
  });
});
