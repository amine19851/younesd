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

/**
 * Tables whose presence means "this database already holds money records".
 * A bare schema (a unit-test fixture) has none of them, so the boot guard stays
 * silent there instead of blocking every test that builds its own database.
 */
const MONEY_TABLES = [
  'documents',
  'new_documents',
  'ledger',
  'new_ledger',
  'shifts',
  'expenses',
  'new_expenses',
  'supplier_invoices',
  'new_supplier_invoices',
  'loan_payments',
  'new_loan_payments',
  'fixed_assets',
  'new_fixed_assets',
];

function tableExists(db, name) {
  try {
    return Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
    );
  } catch {
    return false;
  }
}

/** True when the sealed ledger table from migration 0050 exists. */
function hasSealedLedger(db) {
  return tableExists(db, 'audit_log');
}

/** True when the database already carries at least one money-bearing table. */
function hasMoneySchema(db) {
  return MONEY_TABLES.some(table => tableExists(db, table));
}

/**
 * Boot guard (P1-5). Without the sealed ledger every money write fails closed,
 * so a production server must refuse to start rather than accept a shift or a
 * sale it cannot record. Outside production it only warns: developers and unit
 * tests may run against a schema that predates migration 0050.
 *
 * Throws an Error with code SEALED_LEDGER_MISSING in production.
 */
function assertSealedLedgerReady(db, options = {}) {
  const env = options.env || process.env.NODE_ENV || 'development';
  const logger = options.logger || console;

  if (hasSealedLedger(db)) {
    return { ready: true, ledgerTable: true, moneySchema: hasMoneySchema(db), skipped: null };
  }

  const moneySchema = hasMoneySchema(db);
  if (!moneySchema) {
    return { ready: true, ledgerTable: false, moneySchema: false, skipped: 'no money tables' };
  }

  const message =
    'Sealed audit ledger is missing (table audit_log). Run server/migrations/0050_audit_log.sql ' +
    'before serving money endpoints; until then every money write fails closed.';

  if (env === 'production') {
    const error = new Error(message);
    error.code = 'SEALED_LEDGER_MISSING';
    throw error;
  }

  if (typeof logger.warn === 'function') logger.warn('[audit] ' + message);
  return { ready: false, ledgerTable: false, moneySchema: true, skipped: null };
}

module.exports = {
  appendAudit,
  appendFromActor,
  verifyChain,
  computeHash,
  stablePayload,
  hasSealedLedger,
  hasMoneySchema,
  assertSealedLedgerReady,
};
