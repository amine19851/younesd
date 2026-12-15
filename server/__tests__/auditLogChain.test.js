const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const { appendAudit, verifyChain, computeHash } = require('../services/auditLog.service');

const MIGRATION = path.join(__dirname, '..', 'migrations', '0050_audit_log.sql');

function makeDb() {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(MIGRATION, 'utf8'));
  return db;
}

describe('audit_log append-only trail (P1-5)', () => {
  let db;

  beforeEach(() => {
    db = makeDb();
  });

  afterEach(() => {
    db.close();
  });

  test('migration creates the audit_log table and refuses UPDATE', () => {
    appendAudit(db, { action: 'sale.create', actorId: 7, entity: 'sales', entityId: 42 });
    expect(() =>
      db.prepare('UPDATE audit_log SET action = ? WHERE id = 1').run('tampered')
    ).toThrow(/append-only/i);
  });

  test('migration refuses DELETE', () => {
    appendAudit(db, { action: 'sale.create', actorId: 7 });
    expect(() => db.prepare('DELETE FROM audit_log WHERE id = 1').run()).toThrow(/append-only/i);
  });

  test('append stores a chained hash and verifyChain accepts intact rows', () => {
    const first = appendAudit(db, {
      action: 'permission.grant',
      actorId: 1,
      actorRole: 'admin',
      entity: 'users',
      entityId: 9,
      payload: { role: 'cashier' },
    });
    const second = appendAudit(db, {
      action: 'payment.void',
      actorId: 3,
      actorRole: 'manager',
      entity: 'payments',
      entityId: 55,
      payload: { amount: 1200, reason: 'customer return' },
    });

    expect(first.prevHash).toBeNull();
    expect(second.prevHash).toBe(first.hash);
    expect(verifyChain(db)).toEqual({ ok: true, checked: 2, firstBrokenId: null });
  });

  test('payload keys are hashed in a stable order', () => {
    const a = appendAudit(db, { action: 'x', payload: { b: 2, a: 1 } });
    const b = appendAudit(db, { action: 'x', payload: { a: 1, b: 2 } });
    const rows = db.prepare('SELECT payload_json FROM audit_log ORDER BY id').all();
    expect(rows[0].payload_json).toBe(rows[1].payload_json);
    expect(a.id).toBeLessThan(b.id);
    expect(verifyChain(db).ok).toBe(true);
  });

  test('a removed trigger plus a direct edit is still detected by verifyChain', () => {
    appendAudit(db, { action: 'sale.create', actorId: 2, entity: 'sales', entityId: 1 });
    appendAudit(db, { action: 'sale.void', actorId: 2, entity: 'sales', entityId: 1 });

    // Simulate an attacker who owns the sqlite file: drop the guard, edit a row.
    db.exec('DROP TRIGGER trg_audit_log_no_update');
    db.prepare('UPDATE audit_log SET action = ? WHERE id = 1').run('sale.create.edited');

    const result = verifyChain(db);
    expect(result.ok).toBe(false);
    expect(result.firstBrokenId).toBe(1);
  });

  test('a deleted row breaks the chain at the following row', () => {
    appendAudit(db, { action: 'a' });
    appendAudit(db, { action: 'b' });
    appendAudit(db, { action: 'c' });

    db.exec('DROP TRIGGER trg_audit_log_no_delete');
    db.prepare('DELETE FROM audit_log WHERE id = 2').run();

    const result = verifyChain(db);
    expect(result.ok).toBe(false);
    expect(result.firstBrokenId).toBe(3);
    expect(result.checked).toBe(2);
  });

  test('verifyChain reports the row carrying a stale prev_hash', () => {
    appendAudit(db, { action: 'a' });
    appendAudit(db, { action: 'b' });
    db.exec('DROP TRIGGER trg_audit_log_no_update');
    // Move row 2 back without recomputing its hash.
    db.prepare('UPDATE audit_log SET prev_hash = ? WHERE id = 2').run('deadbeef');
    expect(verifyChain(db).firstBrokenId).toBe(2);
  });

  test('appendAudit requires an action', () => {
    expect(() => appendAudit(db, {})).toThrow(/action is required/i);
  });

  test('hash is a deterministic sha256 of the chained material', () => {
    const material = {
      prevHash: null,
      at: '2024-01-01T00:00:00.000Z',
      actorId: 1,
      action: 'a',
      entity: 'e',
      entityId: 2,
      payloadJson: '{"x":1}',
    };
    expect(computeHash(material)).toBe(computeHash({ ...material }));
    expect(computeHash(material)).toMatch(/^[a-f0-9]{64}$/);
    expect(computeHash({ ...material, action: 'b' })).not.toBe(computeHash(material));
  });

  test('audit_log survives a restart on the same file and keeps verifying', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-log-'));
    const file = path.join(dir, 'audit.sqlite');

    const first = new Database(file);
    first.exec(fs.readFileSync(MIGRATION, 'utf8'));
    appendAudit(first, { action: 'a', actorId: 1 });
    appendAudit(first, { action: 'b', actorId: 1 });
    first.close();

    const second = new Database(file);
    second.exec(fs.readFileSync(MIGRATION, 'utf8')); // idempotent re-run
    expect(verifyChain(second)).toEqual({ ok: true, checked: 2, firstBrokenId: null });
    appendAudit(second, { action: 'c', actorId: 1 });
    expect(verifyChain(second)).toEqual({ ok: true, checked: 3, firstBrokenId: null });
    second.close();

    fs.rmSync(dir, { recursive: true, force: true });
  });
});
