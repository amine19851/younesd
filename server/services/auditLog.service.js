const crypto = require('crypto');

/**
 * Audit trail primitives (P1-5, hardened by the P1-5 follow-up).
 *
 * Rows live in `audit_log` (server/migrations/0050_audit_log.sql) and are made
 * immutable by SQLite triggers. Each row also carries a hash that chains to the
 * previous row, so removing a trigger by hand — or editing the .sqlite file —
 * still leaves a verifiable trace of what changed.
 *
 * The chain is versioned and keyed (HMAC-SHA256, scheme prefix `h1:`):
 * - rows written from now on store `h1:<hex>`, computed with AUDIT_CHAIN_KEY,
 *   a server secret that never enters the database and is never logged;
 * - legacy rows (bare 64-char hex, written before the keying change) keep
 *   verifying with the plain-sha256 path, so history is never rewritten;
 * - the scheme is monotonic: once the chain reaches `h1:` there is no way back,
 *   so an attacker without the key cannot demote keyed rows to legacy format.
 *
 * Without the key, recomputing the chain after an edit is impossible, which is
 * exactly what verifyChain() checks at boot, on /api/health and periodically.
 */

const { AUDIT_CHAIN_KEY } = require('../config/auditChainKey');

/** Scheme prefix stored on keyed rows, e.g. `h1:<64 hex>`. */
const HASH_SCHEME = 'h1';
const KEYED_PREFIX = HASH_SCHEME + ':';
/** Prefixes reserved for future schemes (kept out of the legacy hex path). */
const RESERVED_PREFIX_RE = /^h\d+:/;

function stablePayload(payload) {
  if (payload === null || payload === undefined) return '';
  if (typeof payload !== 'object') return String(payload);
  const keys = Object.keys(payload).sort();
  const normalised = {};
  for (const key of keys) normalised[key] = payload[key];
  return JSON.stringify(normalised);
}

function chainMaterial({ prevHash, at, actorId, action, entity, entityId, payloadJson }) {
  return [
    prevHash || '',
    at,
    actorId === null || actorId === undefined ? '' : String(actorId),
    action,
    entity || '',
    entityId === null || entityId === undefined ? '' : String(entityId),
    payloadJson || '',
  ].join('|');
}

/**
 * Legacy scheme (plain sha256, no key, no prefix). Kept unchanged so rows
 * written before the keyed scheme still verify. New rows must not use it.
 */
function computeHash(parts) {
  return crypto.createHash('sha256').update(chainMaterial(parts)).digest('hex');
}

/** Current scheme: keyed HMAC-SHA256, stored as `h1:<hex>`. */
function computeKeyedHash(parts, key = AUDIT_CHAIN_KEY) {
  const hex = crypto.createHmac('sha256', key).update(chainMaterial(parts)).digest('hex');
  return KEYED_PREFIX + hex;
}

function lastHash(db) {
  const row = db.prepare('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1').get();
  return row ? row.hash : null;
}

/**
 * Append one entry. Returns the stored row (id + hash + prevHash).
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
  const hash = computeKeyedHash(
    {
      prevHash,
      at,
      actorId,
      action,
      entity: entry.entity,
      entityId: entry.entityId,
      payloadJson,
    },
    entry.chainKey || AUDIT_CHAIN_KEY
  );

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
 * Recompute the whole chain. Any edited, reordered, removed or downgraded row
 * makes `ok` false and names the first broken id.
 *
 * Options:
 * - chainKey: override the HMAC key (tests and offline verification only);
 * - schemes:  true adds a `schemes: { legacy, h1 }` breakdown to the result.
 *   The breakdown is only auto-added when the chain contains legacy rows: a
 *   pure keyed chain keeps the exact historical result shape so existing
 *   `toEqual` contracts stay valid.
 * - windowSize: positive integer checks only the most recent `windowSize` rows
 *   anchored against the immediately preceding row's hash and scheme. When the
 *   table has more rows than `windowSize`, `windowed: true` is added.
 */
function verifyChain(db, options = {}) {
  const key = options.chainKey || AUDIT_CHAIN_KEY;
  const windowSize =
    Number.isInteger(options.windowSize) && options.windowSize > 0 ? options.windowSize : null;

  let rows;
  let expectedPrev = null;
  let keyedRows = 0;
  let isWindowed = false;

  if (windowSize !== null) {
    const recentDesc = db
      .prepare(
        `SELECT id, at, actor_id, action, entity, entity_id, payload_json, prev_hash, hash
         FROM audit_log ORDER BY id DESC LIMIT ?`
      )
      .all(windowSize + 1);
    const ordered = recentDesc.reverse();
    if (ordered.length > windowSize) {
      const anchor = ordered[0];
      expectedPrev = anchor.hash;
      if (typeof anchor.hash === 'string' && anchor.hash.startsWith(KEYED_PREFIX)) {
        keyedRows = 1;
      }
      rows = ordered.slice(1);
      isWindowed = true;
    } else {
      rows = ordered;
    }
  } else {
    rows = db
      .prepare(
        `SELECT id, at, actor_id, action, entity, entity_id, payload_json, prev_hash, hash
         FROM audit_log ORDER BY id ASC`
      )
      .all();
  }

  let checked = 0;
  let legacyRows = 0;

  const schemes = () => ({ legacy: legacyRows, h1: keyedRows });
  const broken = rowId => {
    const result = { ok: false, checked, firstBrokenId: rowId };
    if (isWindowed) result.windowed = true;
    if (options.schemes) result.schemes = schemes();
    return result;
  };

  for (const row of rows) {
    checked += 1;
    const stored = typeof row.hash === 'string' ? row.hash : '';
    const isKeyed = stored.startsWith(KEYED_PREFIX);
    const isLegacy = /^[0-9a-f]{64}$/.test(stored);

    if (isKeyed) keyedRows += 1;
    else if (isLegacy) legacyRows += 1;

    // Scheme monotonicity: a legacy-format row AFTER a keyed row can only mean
    // someone recomputed (and demoted) the chain without the HMAC key.
    if (isLegacy && keyedRows > 0) {
      return broken(row.id);
    }
    // Anything that is neither `h1:<hex>` nor a bare 64-char hex is invalid.
    if (!isKeyed && !isLegacy) {
      return broken(row.id);
    }
    // Reserved future prefixes (e.g. h2:) are not valid in a h1/legacy chain.
    if (RESERVED_PREFIX_RE.test(stored) && !isKeyed) {
      return broken(row.id);
    }

    const parts = {
      prevHash: expectedPrev,
      at: row.at,
      actorId: row.actor_id,
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      payloadJson: row.payload_json || '',
    };
    const expected = isKeyed ? computeKeyedHash(parts, key) : computeHash(parts);

    if ((row.prev_hash || null) !== expectedPrev || row.hash !== expected) {
      return broken(row.id);
    }
    expectedPrev = row.hash;
  }

  const result = { ok: true, checked, firstBrokenId: null };
  if (isWindowed) result.windowed = true;
  if (options.schemes) result.schemes = schemes();
  else if (legacyRows > 0) result.schemes = schemes();
  return result;
}

/**
 * Adapter for the app's existing logAudit(...) call shape:
 * actor is a username string, entity is a type, details is a free object.
 * The actor label lives in the hashed payload, so the row stays self-contained.
 */
function appendFromActor(
  db,
  { actor, actorId = null, actorRole = null, action, entityType, entityId, details, ip }
) {
  const normalizedActorId =
    actorId !== undefined && actorId !== null && Number.isInteger(Number(actorId))
      ? Number(actorId)
      : null;
  const normalizedActorRole =
    typeof actorRole === 'string' && actorRole.trim() ? actorRole.trim() : null;
  const payload = {
    actor: actor || 'system',
    ip: ip || null,
    ...(normalizedActorId !== null ? { actorId: normalizedActorId } : {}),
    ...(normalizedActorRole !== null ? { actorRole: normalizedActorRole } : {}),
    ...(details || {}),
  };
  return appendAudit(db, {
    actorId: normalizedActorId,
    actorRole: normalizedActorRole,
    action,
    entity: entityType,
    entityId,
    payload,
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

/**
 * Chain-integrity guard (P1-5 follow-up), runs right after
 * assertSealedLedgerReady at boot:
 * - production: throws an Error with code AUDIT_CHAIN_BROKEN when the keyed
 *   chain does not verify, so a tampered file cannot keep serving;
 * - development/test: logs one error through logger.error and continues.
 * A missing ledger table is not a chain break here (the boot guard above owns
 * that case), so a bare database verifies clean.
 */
function assertChainIntact(db, options = {}) {
  const env = options.env || process.env.NODE_ENV || 'development';
  const logger = options.logger || console;
  const logError = message => {
    if (typeof logger.error === 'function') logger.error('[audit] ' + message);
    else console.error('[audit] ' + message);
  };

  if (!hasSealedLedger(db)) {
    return { ok: true, checked: 0, firstBrokenId: null, skipped: 'no audit_log table' };
  }

  const result = verifyChain(db, options.chainKey ? { chainKey: options.chainKey } : {});
  if (result.ok) return result;

  const message =
    `SEALED AUDIT LEDGER INTEGRITY ALARM: the audit_log hash chain is broken at row ` +
    `${result.firstBrokenId} (${result.checked} rows checked). The database file may have been ` +
    `tampered with; rows written with the keyed h1 scheme can only be recomputed with ` +
    `AUDIT_CHAIN_KEY.`;

  if (env === 'production') {
    const error = new Error(message);
    error.code = 'AUDIT_CHAIN_BROKEN';
    error.firstBrokenId = result.firstBrokenId;
    throw error;
  }

  logError(message);
  return result;
}

const DEFAULT_CHAIN_CHECK_INTERVAL_MS = 15 * 60 * 1000;
const DEFAULT_CHAIN_WATCH_WINDOW_SIZE = 500;

/**
 * Periodic chain re-check for a running server. Never throws and never kills
 * the process: it logs one alarm per distinct break (deduped by the first
 * broken row id, reset once the chain verifies again) and stays silent while
 * healthy. Checks the most recent `windowSize` rows (default 500) to avoid
 * full-table rescans on growing histories; boot verification remains full-table.
 * Returns { timer, stop, checkOnce }.
 */
function startChainIntegrityWatch(db, options = {}) {
  const env = options.env || process.env.NODE_ENV || 'development';
  const logger = options.logger || console;
  const intervalMs =
    Number.isInteger(options.intervalMs) && options.intervalMs > 0
      ? options.intervalMs
      : DEFAULT_CHAIN_CHECK_INTERVAL_MS;
  const windowSize =
    Number.isInteger(options.windowSize) && options.windowSize > 0
      ? options.windowSize
      : DEFAULT_CHAIN_WATCH_WINDOW_SIZE;

  let lastAlarmId = null;

  const checkOnce = () => {
    try {
      const result = verifyChain(db, { windowSize });
      if (result.ok) {
        lastAlarmId = null;
        return result;
      }
      if (result.firstBrokenId !== lastAlarmId) {
        lastAlarmId = result.firstBrokenId;
        const message =
          `SEALED AUDIT LEDGER INTEGRITY ALARM: the audit_log hash chain is broken at row ` +
          `${result.firstBrokenId} (${result.checked} rows checked). The database file may have ` +
          `been tampered with. Production boot would refuse to serve on such a chain.`;
        if (typeof logger.error === 'function') logger.error('[audit] ' + message);
        else console.error('[audit] ' + message);
      }
      return result;
    } catch (error) {
      if (typeof logger.error === 'function') {
        logger.error('[audit] chain integrity check failed: ' + error.message);
      }
      return { ok: false, checked: 0, firstBrokenId: null, error: error.message };
    }
  };

  const timer = setInterval(checkOnce, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();

  return { timer, stop: () => clearInterval(timer), checkOnce, env };
}

/**
 * Health-probe summary for /api/health: 'ok', 'missing', 'broken' or
 * 'unknown'. Exposes only the state word: never hashes, row ids or contents.
 */
function ledgerHealth(db) {
  try {
    if (!hasSealedLedger(db)) return 'missing';
    return verifyChain(db, { windowSize: DEFAULT_CHAIN_WATCH_WINDOW_SIZE }).ok ? 'ok' : 'broken';
  } catch {
    return 'unknown';
  }
}

module.exports = {
  appendAudit,
  appendFromActor,
  verifyChain,
  computeHash,
  computeKeyedHash,
  stablePayload,
  hasSealedLedger,
  hasMoneySchema,
  assertSealedLedgerReady,
  assertChainIntact,
  startChainIntegrityWatch,
  ledgerHealth,
  HASH_SCHEME,
  KEYED_PREFIX,
  DEFAULT_CHAIN_CHECK_INTERVAL_MS,
  DEFAULT_CHAIN_WATCH_WINDOW_SIZE,
};
