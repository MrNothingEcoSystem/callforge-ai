/**
 * CALLFORGE AI — Hash-Linked Audit Logger
 * v0.2 Simulation Baseline
 *
 * Provides immutable audit trail with hash-chaining for
 * tamper-evident logging of all system events.
 */

import { getDatabase, generateId, nowISO, hashEventAsync } from './store.mjs';

let appendQueue = Promise.resolve();

async function getChainHead() {
  // Always read from database to ensure fresh state
  const db = getDatabase();
  const lastEvent = db
    .prepare('SELECT event_hash FROM audit_events ORDER BY rowid DESC LIMIT 1')
    .get();

  if (lastEvent) {
    return lastEvent.event_hash;
  } else {
    // Genesis hash
    return '0'.repeat(64);
  }
}

// Single source of truth for the fields covered by the event hash. log() and
// verifyChain() must hash the same field set: a duplicated list means adding an
// audit column to one site silently breaks verification of the other.
function hashableEvent(row) {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    event_type: row.event_type,
    actor_type: row.actor_type,
    actor_id: row.actor_id,
    action: row.action,
    resource_type: row.resource_type,
    resource_id: row.resource_id,
    payload:
      typeof row.payload === 'string' ? JSON.parse(row.payload || '{}') : (row.payload ?? {}),
    previous_hash: row.previous_hash,
    created_at: row.created_at,
  };
}

export function createAuditLogger() {
  let currentHead = null;

  return {
    async initialize() {
      currentHead = await getChainHead();
    },

    async log(entry) {
      const append = async () => {
        const db = getDatabase();
        const previousHash = await getChainHead();

        const event = {
          id: entry.id || generateId(),
          tenant_id: entry.tenant_id || null,
          event_type: entry.event_type,
          actor_type: entry.actor_type || 'system',
          actor_id: entry.actor_id || null,
          action: entry.action || 'unknown',
          resource_type: entry.resource_type || null,
          resource_id: entry.resource_id || null,
          payload: entry.payload || {},
          previous_hash: previousHash,
          created_at: entry.created_at || nowISO(),
        };

        const eventHash = await hashEventAsync(hashableEvent(event));
        event.event_hash = eventHash;

        db.prepare(
          `
          INSERT INTO audit_events (id, tenant_id, event_type, actor_type, actor_id, action, resource_type, resource_id, payload, previous_hash, event_hash, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        ).run(
          event.id,
          event.tenant_id,
          event.event_type,
          event.actor_type,
          event.actor_id,
          event.action,
          event.resource_type,
          event.resource_id,
          JSON.stringify(event.payload),
          event.previous_hash,
          event.event_hash,
          event.created_at,
        );

        currentHead = eventHash;
        return event;
      };

      const result = appendQueue.then(append, append);
      appendQueue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },

    async verifyChain(fromEventId = null) {
      const db = getDatabase();

      // Genesis anchor for a full-chain verify; a partial verify starting mid-chain
      // must be seeded from the real predecessor row, otherwise every mid-chain start
      // reports a spurious "Hash chain broken" on the first checked event.
      let previousHash = '0'.repeat(64);
      // A genesis skip is only legitimate where the first checked row really is the
      // chain origin: always true for a full verify, and for a partial verify only
      // when the anchor genuinely has no predecessor. Otherwise a mid-chain row
      // forged with a zeros previous_hash would be skipped instead of checked.
      let atChainStart = !fromEventId;
      let events;

      if (fromEventId) {
        const anchor = db.prepare('SELECT rowid FROM audit_events WHERE id = ?').get(fromEventId);
        if (!anchor) {
          throw new Error(`Cannot verify chain: unknown audit event id ${fromEventId}`);
        }
        events = db
          .prepare('SELECT * FROM audit_events WHERE rowid >= ? ORDER BY rowid ASC')
          .all(anchor.rowid);
        const predecessor = db
          .prepare(
            'SELECT event_hash FROM audit_events WHERE rowid < ? ORDER BY rowid DESC LIMIT 1',
          )
          .get(anchor.rowid);
        if (predecessor) {
          previousHash = predecessor.event_hash;
        } else {
          atChainStart = true;
        }
      } else {
        events = db.prepare('SELECT * FROM audit_events ORDER BY rowid ASC').all();
      }

      let valid = true;
      const errors = [];

      for (const event of events) {
        // Verify event hash for all events
        const computedHash = await hashEventAsync(hashableEvent(event));

        if (computedHash !== event.event_hash) {
          valid = false;
          errors.push({
            event_id: event.id,
            error: 'Event hash mismatch',
            expected_hash: computedHash,
            actual_hash: event.event_hash,
          });
        }

        // Skip the predecessor check only for a genuine genesis row at the chain origin.
        if (atChainStart && event.id === events[0]?.id && event.previous_hash === '0'.repeat(64)) {
          previousHash = event.event_hash;
          atChainStart = false;
          continue;
        }
        atChainStart = false;

        // Verify previous hash link
        if (event.previous_hash !== previousHash) {
          valid = false;
          errors.push({
            event_id: event.id,
            error: 'Hash chain broken',
            expected_previous: previousHash,
            actual_previous: event.previous_hash,
          });
        }

        previousHash = event.event_hash;
      }

      return { valid, errors, events_checked: events.length, chain_head: previousHash };
    },

    async getEvents(filters = {}) {
      const db = getDatabase();

      let where = '1=1';
      const params = [];

      if (filters.tenant_id) {
        where += ' AND tenant_id = ?';
        params.push(filters.tenant_id);
      }

      if (filters.event_type) {
        where += ' AND event_type = ?';
        params.push(filters.event_type);
      }

      if (filters.actor_type) {
        where += ' AND actor_type = ?';
        params.push(filters.actor_type);
      }

      if (filters.from_date) {
        where += ' AND created_at >= ?';
        params.push(filters.from_date);
      }

      if (filters.to_date) {
        where += ' AND created_at <= ?';
        params.push(filters.to_date);
      }

      const limit = filters.limit || 100;
      const offset = filters.offset || 0;

      const events = db
        .prepare(
          `
        SELECT * FROM audit_events
        WHERE ${where}
        ORDER BY rowid DESC
        LIMIT ? OFFSET ?
      `,
        )
        .all(...params, limit, offset);

      return events.map(e => ({
        ...e,
        payload: JSON.parse(e.payload || '{}'),
      }));
    },

    getChainHead() {
      return currentHead;
    },
  };
}

export { getChainHead };
