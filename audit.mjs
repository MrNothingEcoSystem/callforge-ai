/**
 * CALLFORGE AI — Hash-Linked Audit Logger
 * v0.2 Simulation Baseline
 *
 * Provides immutable audit trail with hash-chaining for
 * tamper-evident logging of all system events.
 */

import { getDatabase, generateId, nowISO, hashEventAsync } from './store.mjs';

let appendQueue = Promise.resolve();

const GENESIS_HASH = '0'.repeat(64);

// Single source of truth for the fields that feed the event hash. The append path and the
// verification path must hash an identical shape; duplicating the list let the two drift apart
// (a new audit column would be written into the hash but never re-hashed on verify).
export function hashableEvent(event) {
  return {
    id: event.id,
    tenant_id: event.tenant_id,
    event_type: event.event_type,
    actor_type: event.actor_type,
    actor_id: event.actor_id,
    action: event.action,
    resource_type: event.resource_type,
    resource_id: event.resource_id,
    payload:
      typeof event.payload === 'string' ? JSON.parse(event.payload || '{}') : event.payload || {},
    previous_hash: event.previous_hash,
    created_at: event.created_at,
  };
}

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
    return GENESIS_HASH;
  }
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
      let previousHash = GENESIS_HASH;
      // A genesis anchor (zeros previous_hash) is only admissible when no predecessor row
      // exists. Keying the skip off the first checked event alone let a mid-chain row forged
      // with a zeros previous_hash slip through a partial verify.
      let hasPredecessor = false;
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
          hasPredecessor = true;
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

        // Skip the previous_hash check only for a true genesis event: first checked event and
        // no predecessor row behind the anchor.
        if (!hasPredecessor && event.id === events[0]?.id && event.previous_hash === GENESIS_HASH) {
          previousHash = event.event_hash;
          continue;
        }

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
