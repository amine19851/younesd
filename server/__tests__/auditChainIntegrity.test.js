const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const request = require('supertest');

const {
  appendAudit,
  verifyChain,
  computeHash,
  assertChainIntact,
  startChainIntegrityWatch,
} = require('../services/auditLog.service');
const { resolveAuditChainKey, DEV_AUDIT_CHAIN_KEY } = require('../config/env');
const { applySealedLedgerSchema } = require('./helpers/sealedLedgerSchema');

const MIGRATION_0052 = path.join(__dirname, '..', 'migrations', '0052_audit_chain_continuity.sql');

/**
 * Bare in-memory ledger. 0052 is optional: the keyed-scheme tests need a file
 * they can tamper with freely (the chain trigger would mask the very failures
 * they simulate), while the trigger tests apply it.
 */
function ledgerDb({ continuity = false } = {}) {
  const db = new Database(':memory:');
  applySealedLedgerSchema(db);
  if (continuity) db.exec(fs.readFileSync(MIGRATION_0052, 'utf8'));
  return db;
}

const CLOCK = '2026-01-01T00:00:00.000Z';

function insertLegacyRow(db, { prevHash, action, actorId = 1, entity = 'e', entityId = null }) {
  const payloadJson = '';
  const hash = computeHash({ prevHash, at: CLOCK, actorId, action, entity, entityId, payloadJson });
  db.prepare(
    `INSERT INTO audit_log (at, actor_id, actor_role, action, entity, entity_id, payload_json, prev_hash, hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(CLOCK, actorId, 'admin', action, entity, entityId, payloadJson, prevHash, hash);
  return hash;
}

function silentLogger() {
  const errors = [];
  return { errors, error: message => errors.push(message) };
}

function breakFirstKeyedRow(db) {
  db.exec('DROP TRIGGER trg_audit_log_no_update');
  db.prepare('UPDATE audit_log SET payload_json = ? WHERE id = 1').run('{"x":2}');
}

describe('keyed h1 hash chain (P1-5 follow-up)', () => {
  let db;
  beforeEach(() => {
    db = ledgerDb();
  });
  afterEach(() => db.close());

  test('new rows are written with the h1: prefix', () => {
    const first = appendAudit(db, { action: 'a1', actorId: 1 });
    expect(first.hash.startsWith('h1:')).toBe(true);
    const stored = db.prepare('SELECT hash, prev_hash FROM audit_log WHERE id = ?').get(first.id);
    expect(stored.hash).toBe(first.hash);
    expect(stored.prev_hash).toBeNull();
  });

  test('legacy rows written without a prefix still verify', () => {
    const h1 = insertLegacyRow(db, { prevHash: null, action: 'legacy.a' });
    insertLegacyRow(db, { prevHash: h1, action: 'legacy.b' });
    const result = verifyChain(db);
    expect(result).toMatchObject({ ok: true, checked: 2, firstBrokenId: null });
    expect(result.schemes).toEqual({ legacy: 2, h1: 0 });
  });

  test('a mixed chain (legacy then h1) verifies clean and reports both schemes', () => {
    const legacyHash = insertLegacyRow(db, { prevHash: null, action: 'legacy.a' });
    appendAudit(db, { action: 'keyed.a', actorId: 7 });
    appendAudit(db, { action: 'keyed.b', actorId: 7 });
    const result = verifyChain(db);
    expect(result.ok).toBe(true);
    expect(result.checked).toBe(3);
    expect(result.firstBrokenId).toBeNull();
    expect(result.schemes).toEqual({ legacy: 1, h1: 2 });
    // linkage across the scheme switch stays exact
    const keyedFirst = db.prepare('SELECT prev_hash FROM audit_log WHERE id = 2').get();
    expect(keyedFirst.prev_hash).toBe(legacyHash);
  });

  test('editing an h1 row is detected and names the first broken id', () => {
    appendAudit(db, { action: 'a1', actorId: 1 });
    appendAudit(db, { action: 'a2', actorId: 1 });
    breakFirstKeyedRow(db);
    const result = verifyChain(db);
    expect(result.ok).toBe(false);
    expect(result.firstBrokenId).toBe(1);
    expect(result.checked).toBe(1);
  });

  test('deleting a middle row is detected', () => {
    appendAudit(db, { action: 'a1', actorId: 1 });
    appendAudit(db, { action: 'a2', actorId: 1 });
    appendAudit(db, { action: 'a3', actorId: 1 });
    db.exec('DROP TRIGGER trg_audit_log_no_delete');
    db.prepare('DELETE FROM audit_log WHERE id = 2').run();
    const result = verifyChain(db);
    expect(result.ok).toBe(false);
    expect(result.firstBrokenId).toBe(3);
  });

  test('reordering rows is detected', () => {
    appendAudit(db, { action: 'a1', actorId: 1 });
    appendAudit(db, { action: 'a2', actorId: 1 });
    appendAudit(db, { action: 'a3', actorId: 1 });
    db.exec('DROP TRIGGER trg_audit_log_no_update');
    db.prepare('UPDATE audit_log SET id = 99 WHERE id = 1').run();
    db.prepare('UPDATE audit_log SET id = 1 WHERE id = 3').run();
    db.prepare('UPDATE audit_log SET id = 3 WHERE id = 99').run();
    const result = verifyChain(db);
    expect(result.ok).toBe(false);
    expect(result.firstBrokenId).toBe(1);
  });

  test('an attacker who recomputes the chain WITHOUT the key is still detected', () => {
    appendAudit(db, { action: 'a1', actorId: 1 });
    appendAudit(db, { action: 'a2', actorId: 1 });
    appendAudit(db, { action: 'a3', actorId: 1 });
    db.exec('DROP TRIGGER trg_audit_log_no_update');
    db.prepare('UPDATE audit_log SET payload_json = ? WHERE id = 2').run('{"stolen":1}');

    // Attack A: demote the rest of the chain to plain (unkeyed) sha256.
    let prev = db.prepare('SELECT hash FROM audit_log WHERE id = 1').get().hash;
    for (const id of [2, 3]) {
      const row = db
        .prepare('SELECT at, actor_id, action, entity, entity_id FROM audit_log WHERE id = ?')
        .get(id);
      const hash = computeHash({
        prevHash: prev,
        at: row.at,
        actorId: row.actor_id,
        action: row.action,
        entity: row.entity,
        entityId: row.entity_id,
        payloadJson: id === 2 ? '{"stolen":1}' : '',
      });
      db.prepare('UPDATE audit_log SET prev_hash = ?, hash = ? WHERE id = ?').run(prev, hash, id);
      prev = hash;
    }
    const demoted = verifyChain(db);
    expect(demoted.ok).toBe(false);
    expect(demoted.firstBrokenId).toBe(2);

    // Attack B: keep the h1: label but recompute without the HMAC key.
    prev = db.prepare('SELECT hash FROM audit_log WHERE id = 1').get().hash;
    for (const id of [2, 3]) {
      const row = db
        .prepare('SELECT at, actor_id, action, entity, entity_id FROM audit_log WHERE id = ?')
        .get(id);
      const hex = computeHash({
        prevHash: prev,
        at: row.at,
        actorId: row.actor_id,
        action: row.action,
        entity: row.entity,
        entityId: row.entity_id,
        payloadJson: id === 2 ? '{"stolen":1}' : '',
      });
      db.prepare('UPDATE audit_log SET prev_hash = ?, hash = ? WHERE id = ?').run(
        prev,
        'h1:' + hex,
        id
      );
      prev = 'h1:' + hex;
    }
    const relabeled = verifyChain(db);
    expect(relabeled.ok).toBe(false);
    expect(relabeled.firstBrokenId).toBe(2);
  });

  test('verifyChain with the wrong key reports the first keyed row broken', () => {
    appendAudit(db, { action: 'a1', actorId: 1 });
    appendAudit(db, { action: 'a2', actorId: 1 });
    const wrong = verifyChain(db, { chainKey: 'wrong-key-'.repeat(5) });
    expect(wrong.ok).toBe(false);
    expect(wrong.firstBrokenId).toBe(1);
    expect(verifyChain(db).ok).toBe(true);
  });
});

describe('migration 0052: BEFORE INSERT chain-continuity guard', () => {
  let db;
  beforeEach(() => {
    db = ledgerDb({ continuity: true });
  });
  afterEach(() => db.close());

  test('the very first insert (no previous row) is accepted', () => {
    expect(() => insertLegacyRow(db, { prevHash: null, action: 'first' })).not.toThrow();
    expect(() => appendAudit(db, { action: 'second', actorId: 1 })).not.toThrow();
    expect(verifyChain(db).ok).toBe(true);
  });

  test('a hand-written row whose prev_hash does not match the last row is rejected', () => {
    appendAudit(db, { action: 'a1', actorId: 1 });
    const bogusHash = computeHash({
      prevHash: null,
      at: CLOCK,
      actorId: 1,
      action: 'fork',
      entity: 'e',
      entityId: null,
      payloadJson: '',
    });
    expect(() =>
      db
        .prepare(
          `INSERT INTO audit_log (at, actor_id, actor_role, action, entity, entity_id, payload_json, prev_hash, hash)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(CLOCK, 1, 'admin', 'fork', 'e', null, '', null, bogusHash)
    ).toThrow(/chained/);
    expect(db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n).toBe(1);
    expect(verifyChain(db).ok).toBe(true);
  });

  test('an appendAudit batch inside one transaction keeps continuity', () => {
    db.exec('BEGIN');
    appendAudit(db, { action: 'a1', actorId: 1 });
    appendAudit(db, { action: 'a2', actorId: 1 });
    appendAudit(db, { action: 'a3', actorId: 1 });
    db.exec('COMMIT');
    expect(verifyChain(db)).toEqual({ ok: true, checked: 3, firstBrokenId: null });
  });

  test('a sealed write inside a rolled-back transaction leaves no chain gap', () => {
    db.exec('BEGIN');
    appendAudit(db, { action: 'a1', actorId: 1 });
    db.exec('ROLLBACK');
    expect(() => appendAudit(db, { action: 'a2', actorId: 1 })).not.toThrow();
    expect(verifyChain(db).ok).toBe(true);
  });
});

describe('assertChainIntact', () => {
  let db;
  beforeEach(() => {
    db = ledgerDb();
  });
  afterEach(() => db.close());

  test('production throws AUDIT_CHAIN_BROKEN on a broken chain', () => {
    appendAudit(db, { action: 'a1', actorId: 1 });
    appendAudit(db, { action: 'a2', actorId: 1 });
    breakFirstKeyedRow(db);
    let caught;
    try {
      assertChainIntact(db, { env: 'production' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught.code).toBe('AUDIT_CHAIN_BROKEN');
    expect(caught.message).toMatch(/INTEGRITY ALARM/);
    expect(caught.message).not.toMatch(/[a-f0-9]{40,}/); // never leaks hashes
  });

  test('production returns the clean result on a good chain', () => {
    appendAudit(db, { action: 'a1', actorId: 1 });
    appendAudit(db, { action: 'a2', actorId: 1 });
    const result = assertChainIntact(db, { env: 'production' });
    expect(result).toEqual({ ok: true, checked: 2, firstBrokenId: null });
  });

  test('development logs one error and continues instead of throwing', () => {
    appendAudit(db, { action: 'a1', actorId: 1 });
    breakFirstKeyedRow(db);
    const logger = silentLogger();
    const result = assertChainIntact(db, { env: 'development', logger });
    expect(result.ok).toBe(false);
    expect(logger.errors).toHaveLength(1);
    expect(logger.errors[0]).toMatch(/INTEGRITY ALARM/);
  });

  test('a database without the ledger table skips (the boot guard owns it)', () => {
    const bare = new Database(':memory:');
    expect(assertChainIntact(bare, { env: 'production' })).toEqual({
      ok: true,
      checked: 0,
      firstBrokenId: null,
      skipped: 'no audit_log table',
    });
    bare.close();
  });
});

describe('periodic chain watch', () => {
  let db;
  let watch = null;
  beforeEach(() => {
    db = ledgerDb();
  });
  afterEach(() => {
    if (watch) watch.stop();
    watch = null;
    db.close();
  });

  test('alarms once per distinct break and goes quiet after repair', () => {
    appendAudit(db, { action: 'a1', actorId: 1 });
    appendAudit(db, { action: 'a2', actorId: 1 });
    appendAudit(db, { action: 'a3', actorId: 1 });
    const logger = silentLogger();
    watch = startChainIntegrityWatch(db, { logger, intervalMs: 60 * 60 * 1000 });

    expect(watch.checkOnce().ok).toBe(true);
    breakFirstKeyedRow(db);
    expect(watch.checkOnce().ok).toBe(false);
    expect(watch.checkOnce().ok).toBe(false);
    expect(logger.errors).toHaveLength(1); // one alarm per distinct break

    // Repair by recomputing with the (known) dev key from the broken row on.
    db.prepare('UPDATE audit_log SET payload_json = ? WHERE id = 1').run('');
    expect(watch.checkOnce().ok).toBe(true);
    expect(logger.errors).toHaveLength(1); // no extra alarm after recovery
  });

  test('never throws, even when the ledger table disappears mid-run', () => {
    appendAudit(db, { action: 'a1', actorId: 1 });
    const logger = silentLogger();
    watch = startChainIntegrityWatch(db, { logger, intervalMs: 60 * 60 * 1000 });
    db.exec('DROP TABLE audit_log');
    expect(() => watch.checkOnce()).not.toThrow();
    expect(logger.errors).toHaveLength(1);
  });
});

describe('/api/health ledger state (real app database)', () => {
  const { app, db: appDb } = require('../index');

  test('reports ok on the real app database', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.ledger).toBe('ok');
  });

  test('reports broken after a simulated tamper, without exposing hashes or ids', async () => {
    const before = appDb.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n;
    appendAudit(appDb, { action: 'test.health_chain_probe', actorId: 1 });
    appDb.exec('DROP TRIGGER trg_audit_log_no_update');
    appDb
      .prepare('UPDATE audit_log SET action = ? WHERE id > ?')
      .run('test.health_tampered', before);

    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.ledger).toBe('broken');
    const body = JSON.stringify(res.body);
    expect(body).not.toMatch(/h1:/);
    expect(body).not.toMatch(/[a-f0-9]{64}/);

    // Repair so the shared boot database stays healthy afterwards.
    const row = appDb
      .prepare(
        'SELECT id, at, actor_id, entity, entity_id, payload_json, prev_hash FROM audit_log WHERE id > ?'
      )
      .get(before);
    appDb
      .prepare('UPDATE audit_log SET action = ?, payload_json = ? WHERE id = ?')
      .run('test.health_chain_probe', row.payload_json, row.id);
    const expected = require('../services/auditLog.service').computeKeyedHash({
      prevHash: row.prev_hash,
      at: row.at,
      actorId: row.actor_id,
      action: 'test.health_chain_probe',
      entity: row.entity,
      entityId: row.entity_id,
      payloadJson: row.payload_json,
    });
    appDb.prepare('UPDATE audit_log SET hash = ? WHERE id = ?').run(expected, row.id);
    expect(verifyChain(appDb).ok).toBe(true);

    const after = await request(app).get('/api/health');
    expect(after.body.ledger).toBe('ok');
  });
});

describe('AUDIT_CHAIN_KEY production rules (pure resolver)', () => {
  test('production rejects a missing key', () => {
    expect(resolveAuditChainKey(undefined, 'production')).toEqual({
      ok: false,
      reason: 'missing',
      key: null,
    });
    expect(resolveAuditChainKey('   ', 'production').ok).toBe(false);
    expect(resolveAuditChainKey('', 'production').reason).toBe('missing');
  });

  test('production rejects a key shorter than 32 characters', () => {
    const result = resolveAuditChainKey('x'.repeat(31), 'production');
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('too_short');
    expect(resolveAuditChainKey('x'.repeat(32), 'production')).toEqual({
      ok: true,
      key: 'x'.repeat(32),
      fallback: false,
    });
  });

  test('development and test fall back to the fixed dev key (no env mutation)', () => {
    for (const env of ['development', 'test']) {
      const result = resolveAuditChainKey(undefined, env);
      expect(result.ok).toBe(true);
      expect(result.fallback).toBe(true);
      expect(result.key).toBe(DEV_AUDIT_CHAIN_KEY);
    }
    expect(DEV_AUDIT_CHAIN_KEY.length).toBeGreaterThanOrEqual(32);
  });

  test('a configured custom key is used verbatim outside production too', () => {
    const result = resolveAuditChainKey('a-dev-key', 'development');
    expect(result).toEqual({ ok: true, key: 'a-dev-key', fallback: false });
  });
});
