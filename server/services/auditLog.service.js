const crypto = require('crypto');

/**
 * Audit trail primitives (P1-5).
 *
 * Rows live in `audit_log` (server/migrations/0050_audit_log.sql) and are made
 * immutable by SQLite triggers. Each row also carries a hash that chains to the
 * previous row, so removing a trigger by hand — or editing the .sqlite file —
 * still leaves a verifiable trace of what changed.
 */

function stablePayload(payload) {
  if (payload === null || payload === undefined) return '';
  if (typeof payload !== 'object') return String(payload);
  const keys = Object.keys(payload).sort();
  const normalised = {};
  for (const key of keys) normalised[key] = payload[key];
  return JSON.stringify(normalised);
}

function computeHash({ prevHash, at, actorId, action, entity, entityId, payloadJson }) {
  const material = [
    prevHash || '',
    at,
    actorId === null || actorId === undefined ? '' : String(actorId),
    action,
    entity || '',
    entityId === null || entityId === undefined ? '' : String(entityId),
    payloadJson || '',
  ].join('|');
  return crypto.createHash('sha256').update(material).digest('hex');
}

function lastHash(db) {
  const row = db.prepare('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1').get();
  return row ? row.hash : null;
}

/**
 * Append one entry. Returns the stored row (id + hash).
 * Throws when the table is missing or the insert is rejected.
 */
function appendAudit(db, entry) {
  const at = entry.at || new Date().toISOString();
  const actorId = entry.actorId ?? null;
  const action = entry.action;
  if (!action || typeof action !== 'string') {
    throw new Error('appendAudit: action is required');
  }

  const payloadJson = stablePayload(entry.payload);
  const prevHash = lastHash(db);
  const hash = computeHash({
    prevHash,
    at,
    actorId,
    action,
    entity: entry.entity,
    entityId: entry.entityId,
    payloadJson,
  });

  const info = db
    .prepare(
      `INSERT INTO audit_log (at, actor_id, actor_role, action, entity, entity_id, payload_json, prev_hash, hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      at,
      actorId,
      entry.actorRole ?? null,
      action,
      entry.entity ?? null,
      entry.entityId === undefined || entry.entityId === null ? null : String(entry.entityId),
      payloadJson,
      prevHash,
      hash
    );

  return { id: Number(info.lastInsertRowid), hash, prevHash };
}

/**
 * Recompute the whole chain. Any edited, reordered or removed row makes
 * `ok` false and names the first broken id.
 */
function verifyChain(db) {
  const rows = db
    .prepare(
      `SELECT id, at, actor_id, action, entity, entity_id, payload_json, prev_hash, hash
       FROM audit_log ORDER BY id ASC`
    )
    .all();

  let expectedPrev = null;
  let checked = 0;

  for (const row of rows) {
    checked += 1;
    const expected = computeHash({
      prevHash: expectedPrev,
      at: row.at,
      actorId: row.actor_id,
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      payloadJson: row.payload_json || '',
    });

    if ((row.prev_hash || null) !== expectedPrev || row.hash !== expected) {
      return { ok: false, checked, firstBrokenId: row.id };
    }
    expectedPrev = row.hash;
  }

  return { ok: true, checked, firstBrokenId: null };
}

/**
 * Adapter for the app's existing logAudit(...) call shape:
 * actor is a username string, entity is a type, details is a free object.
 * The actor label lives in the hashed payload, so the row stays self-contained.
 */
function appendFromActor(db, { actor, action, entityType, entityId, details, ip }) {
  return appendAudit(db, {
    action,
    entity: entityType,
    entityId,
    payload: { actor: actor || 'system', ip: ip || null, ...(details || {}) },
  });
}

module.exports = { appendAudit, appendFromActor, verifyChain, computeHash, stablePayload };
