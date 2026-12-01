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

const GENESIS_HASH = '0'.repeat(64);

/**
 * Field set covered by a checkpoint hash. Mirrors hashableEvent(): adding a
 * column here without adding it there (or vice versa) breaks recomputation.
 */
function hashableCheckpoint(cp) {
  return {
    id: cp.id,
    tenant_id: cp.tenant_id ?? null,
    chain_head_event_id: cp.chain_head_event_id,
    chain_head_hash: cp.chain_head_hash,
    chain_head_rowid: cp.chain_head_rowid,
    tenant_last_event_id: cp.tenant_last_event_id,
    tenant_last_event_rowid: cp.tenant_last_event_rowid,
    tenant_event_count: cp.tenant_event_count,
    previous_checkpoint_hash: cp.previous_checkpoint_hash,
    created_at: cp.created_at,
  };
}

// Checkpoints are scoped: tenant checkpoints follow one tenant, the NULL scope
// follows the whole chain. Scopes never chain into each other.
function checkpointScope(tenantId) {
  return tenantId
    ? { where: 'tenant_id = ?', params: [tenantId] }
    : { where: 'tenant_id IS NULL', params: [] };
}

/**
 * Issue #190: verify a checkpoint chain up to (and including) an optional row.
 * A checkpoint that verifies is an admissible archival anchor; one that does not
 * is ignored so a truncated range degrades to the pre-checkpoint behaviour
 * (reported break) instead of being silently trusted.
 */
async function verifyCheckpointChain(db, tenantId, uptoRowid = null) {
  const scope = checkpointScope(tenantId);
  const sql = `SELECT * FROM audit_checkpoints WHERE ${scope.where}${
    uptoRowid === null ? '' : ' AND rowid <= ?'
  } ORDER BY rowid ASC`;
  const params = uptoRowid === null ? scope.params : [...scope.params, uptoRowid];
  const rows = db.prepare(sql).all(...params);

  let previous = GENESIS_HASH;
  for (const row of rows) {
    const computed = await hashEventAsync(hashableCheckpoint(row));
    if (computed !== row.checkpoint_hash || row.previous_checkpoint_hash !== previous) {
      return { valid: false, broken_at: row.id };
    }
    previous = row.checkpoint_hash;
  }
  return { valid: true, checked: rows.length };
}

/**
 * Issue #190: find a verifiable checkpoint that explains a truncated boundary.
 * The boundary event's previous_hash must equal a checkpoint's chain head and the
 * checkpoint must sit before the boundary row. Returns null when the boundary is
 * a genuine origin or when no intact checkpoint covers it.
 */
async function findArchivalCheckpoint(db, tenantId, previousHash, beforeRowid) {
  if (!previousHash || previousHash === GENESIS_HASH) {
    return null;
  }
  // Prefer a checkpoint of the same scope; a global checkpoint also anchors a
  // tenant slice, because the match is on the global chain head hash.
  const scopes = tenantId ? [tenantId, null] : [null];
  for (const scope of scopes) {
    const where = checkpointScope(scope);
    const row = db
      .prepare(
        `SELECT * FROM audit_checkpoints WHERE ${where.where}
           AND chain_head_hash = ? AND chain_head_rowid < ?
         ORDER BY rowid DESC LIMIT 1`,
      )
      .get(...where.params, previousHash, beforeRowid);
    if (!row) {
      continue;
    }
    const chain = await verifyCheckpointChain(db, scope, row.rowid);
    if (chain.valid) {
      return row;
    }
  }
  return null;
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

    async verifyChain(fromEventId = null, options = {}) {
      const db = getDatabase();
      // Tenant-scoped verify (M09 §5: cross-tenant verification is forbidden).
      // The hash chain itself links globally and `previous_hash` points at the
      // immediately preceding row of ANY tenant, so a tenant slice is checked by
      // seeding each row's expected predecessor from its true global predecessor
      // rather than from the previous row in the filtered page.
      const tenantId = options.tenantId || null;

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
        const anchorSql = tenantId
          ? 'SELECT rowid FROM audit_events WHERE id = ? AND tenant_id = ?'
          : 'SELECT rowid FROM audit_events WHERE id = ?';
        const anchor = tenantId
          ? db.prepare(anchorSql).get(fromEventId, tenantId)
          : db.prepare(anchorSql).get(fromEventId);
        if (!anchor) {
          throw new Error(
            tenantId
              ? `Cannot verify chain: unknown audit event id ${fromEventId} for this tenant`
              : `Cannot verify chain: unknown audit event id ${fromEventId}`,
          );
        }
        if (tenantId) {
          events = db
            .prepare(
              `SELECT e.*,
                 (SELECT p.event_hash FROM audit_events p
                   WHERE p.rowid < e.rowid ORDER BY p.rowid DESC LIMIT 1) AS expected_previous_hash
                 FROM audit_events e
                 WHERE e.tenant_id = ? AND e.rowid >= ?
                 ORDER BY e.rowid ASC`,
            )
            .all(tenantId, anchor.rowid);
        } else {
          events = db
            .prepare('SELECT * FROM audit_events WHERE rowid >= ? ORDER BY rowid ASC')
            .all(anchor.rowid);
        }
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
      } else if (tenantId) {
        events = db
          .prepare(
            `SELECT e.*,
               (SELECT p.event_hash FROM audit_events p
                 WHERE p.rowid < e.rowid ORDER BY p.rowid DESC LIMIT 1) AS expected_previous_hash
               FROM audit_events e
               WHERE e.tenant_id = ?
               ORDER BY e.rowid ASC`,
          )
          .all(tenantId);
      } else {
        events = db.prepare('SELECT * FROM audit_events ORDER BY rowid ASC').all();
      }

      const firstEvent = events[0] ?? null;
      // Issue #190: when the oldest reachable row no longer links to a surviving
      // predecessor, seed from a verifiable archival checkpoint. No anchor means
      // the pre-checkpoint behaviour (reported break) is unchanged.
      let archivalAnchor = null;
      if (firstEvent) {
        const firstRow = db
          .prepare('SELECT rowid FROM audit_events WHERE id = ?')
          .get(firstEvent.id);
        archivalAnchor = await findArchivalCheckpoint(
          db,
          tenantId,
          firstEvent.previous_hash,
          firstRow.rowid,
        );
      }

      let valid = true;
      const errors = [];
      const genesisHash = '0'.repeat(64);

      for (const event of events) {
        // A boundary row seeded by a checkpoint must link to the checkpointed
        // head, so a reseal-to-zeros forgery at the boundary is still caught.
        const isBoundary = Boolean(archivalAnchor) && event.id === firstEvent.id;
        if (isBoundary) {
          previousHash = archivalAnchor.chain_head_hash;
          atChainStart = false;
        }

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

        if (tenantId) {
          // Scoped mode: the expected predecessor comes from the global chain, not
          // from the previous row of this tenant's slice (interleaved rows belong to
          // other tenants). Only a genuine chain origin may hold a zeros link.
          const expected = isBoundary
            ? archivalAnchor.chain_head_hash
            : (event.expected_previous_hash ?? genesisHash);
          if (event.previous_hash !== expected) {
            valid = false;
            errors.push({
              event_id: event.id,
              error: 'Hash chain broken',
              expected_previous: expected,
              actual_previous: event.previous_hash,
            });
          }
          previousHash = event.event_hash;
          continue;
        }

        // Skip the predecessor check only for a genuine genesis row at the chain origin.
        if (atChainStart && event.id === events[0]?.id && event.previous_hash === genesisHash) {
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

      return {
        valid,
        errors,
        events_checked: events.length,
        chain_head: previousHash,
        ...(tenantId ? { scope: 'tenant', tenant_id: tenantId } : {}),
        ...(archivalAnchor ? { truncated: true, anchored_at_checkpoint: archivalAnchor.id } : {}),
      };
    },

    /**
     * Issue #190: persist a checkpoint at the current chain head, scoped to a
     * tenant or (default) to the whole chain. Records the global head as the
     * verification anchor and the scope's last event/count for archival policy.
     */
    async checkpoint(tenantId = null) {
      const db = getDatabase();
      const head = db
        .prepare(
          'SELECT rowid AS rowid, id, event_hash FROM audit_events ORDER BY rowid DESC LIMIT 1',
        )
        .get();
      if (!head) {
        return null;
      }
      const scope = checkpointScope(tenantId);
      // The event scope is the whole table for a global checkpoint; only the
      // checkpoint chain itself is scoped by tenant_id IS NULL.
      const eventWhere = tenantId ? 'tenant_id = ?' : '1=1';
      const eventParams = tenantId ? [tenantId] : [];
      const last = db
        .prepare(
          `SELECT rowid AS rowid, id FROM audit_events WHERE ${eventWhere} ORDER BY rowid DESC LIMIT 1`,
        )
        .get(...eventParams);
      if (!last) {
        return null;
      }
      const counted = db
        .prepare(`SELECT COUNT(*) AS n FROM audit_events WHERE ${eventWhere}`)
        .get(...eventParams);
      const previous = db
        .prepare(
          `SELECT checkpoint_hash FROM audit_checkpoints WHERE ${scope.where} ORDER BY rowid DESC LIMIT 1`,
        )
        .get(...scope.params);

      const checkpoint = {
        id: generateId(),
        tenant_id: tenantId,
        chain_head_event_id: head.id,
        chain_head_hash: head.event_hash,
        chain_head_rowid: head.rowid,
        tenant_last_event_id: last.id,
        tenant_last_event_rowid: last.rowid,
        tenant_event_count: counted.n,
        previous_checkpoint_hash: previous ? previous.checkpoint_hash : GENESIS_HASH,
        created_at: nowISO(),
      };
      checkpoint.checkpoint_hash = await hashEventAsync(hashableCheckpoint(checkpoint));

      db.prepare(
        `INSERT INTO audit_checkpoints (id, tenant_id, chain_head_event_id, chain_head_hash,
           chain_head_rowid, tenant_last_event_id, tenant_last_event_rowid, tenant_event_count,
           previous_checkpoint_hash, checkpoint_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        checkpoint.id,
        checkpoint.tenant_id,
        checkpoint.chain_head_event_id,
        checkpoint.chain_head_hash,
        checkpoint.chain_head_rowid,
        checkpoint.tenant_last_event_id,
        checkpoint.tenant_last_event_rowid,
        checkpoint.tenant_event_count,
        checkpoint.previous_checkpoint_hash,
        checkpoint.checkpoint_hash,
        checkpoint.created_at,
      );

      return checkpoint;
    },

    /** Issue #190: verify a checkpoint chain (whole chain when tenantId is null). */
    async verifyCheckpoints(tenantId = null) {
      return verifyCheckpointChain(getDatabase(), tenantId);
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
