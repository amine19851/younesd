const request = require('supertest');
const argon2 = require('argon2');
const jwt = require('jsonwebtoken');

const { app, db } = require('../index');
const { appendFromActor, verifyChain } = require('../services/auditLog.service');

const JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-24-chars-long';

function signToken(payload) {
  return jwt.sign({ tokenVersion: 1, ...payload }, JWT_SECRET, { expiresIn: '1h' });
}

const ADMIN_ID = 9951;
const TARGET_ID = 9952;
const DELETE_ID = 9953;

function ensureUser(id, username, roleName) {
  const roleRow = db.prepare('SELECT id FROM roles WHERE name = ?').get(roleName);
  db.prepare(
    `INSERT OR REPLACE INTO users (id, username, full_name, role_id, pin_hash, is_active, token_version, created_at)
     VALUES (?, ?, ?, ?, ?, 1, 1, datetime('now'))`
  ).run(id, username, username, roleRow ? roleRow.id : 1, '!bcrypt-only!');
}

function ledgerRows(action) {
  return db.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY id DESC').all(action);
}

describe('P1-5 wiring: money and permission events reach the sealed ledger', () => {
  let adminToken;

  beforeAll(async () => {
    await argon2.hash('7788');
    ensureUser(ADMIN_ID, 'p15_admin', 'admin');
    ensureUser(TARGET_ID, 'p15_target', 'cashier');
    ensureUser(DELETE_ID, 'p15_delete_me', 'cashier');
    adminToken = signToken({ id: ADMIN_ID, username: 'p15_admin', role: 'admin' });
  });

  test('appendFromActor keeps the actor label inside the hashed payload', () => {
    const row = appendFromActor(db, {
      actor: 'p15_admin',
      action: 'LEDGER_UNIT_CHECK',
      entityType: 'document',
      entityId: 'unit-1',
      ip: '127.0.0.1',
      details: { amount: 500 },
    });
    const stored = db.prepare('SELECT * FROM audit_log WHERE id = ?').get(row.id);
    const payload = JSON.parse(stored.payload_json);
    expect(payload.actor).toBe('p15_admin');
    expect(payload.amount).toBe(500);
    expect(stored.entity).toBe('document');
    expect(stored.entity_id).toBe('unit-1');
    // P1-5 hardening: new rows are keyed (h1:) rows; legacy rows stayed bare hex.
    expect(stored.hash).toMatch(/^h1:[a-f0-9]{64}$/);
    expect(stored.prev_hash === null || /^(h1:)?[a-f0-9]{64}$/.test(stored.prev_hash)).toBe(true);
  });

  test('PUT /users/:id role change is sealed atomically', async () => {
    const res = await request(app)
      .put(`/api/users/${TARGET_ID}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'manager' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const rows = ledgerRows('USER_UPDATED');
    expect(rows.length).toBeGreaterThan(0);
    const payload = JSON.parse(rows[0].payload_json);
    expect(payload.roleBefore).toBe('cashier');
    expect(payload.roleAfter).toBe('manager');
    expect(String(rows[0].entity_id)).toBe(String(TARGET_ID));

    const nowRole = db
      .prepare('SELECT r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?')
      .get(TARGET_ID);
    expect(nowRole.role).toBe('manager');
  });

  test('DELETE /users/:id is sealed atomically', async () => {
    const res = await request(app)
      .delete(`/api/users/${DELETE_ID}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    const rows = ledgerRows('USER_DELETED');
    expect(rows.length).toBeGreaterThan(0);
    const payload = JSON.parse(rows[0].payload_json);
    expect(payload.username).toBe('p15_delete_me');
  });

  test('a failing ledger write rolls the whole transaction back (fail-closed)', () => {
    const marker = 'P15_ROLLBACK_MARKER';
    db.prepare(
      `CREATE TABLE IF NOT EXISTS p15_rollback_probe (id INTEGER PRIMARY KEY AUTOINCREMENT, tag TEXT)`
    ).run();

    db.exec('ALTER TABLE audit_log RENAME TO audit_log_offline');
    try {
      expect(() =>
        db.transaction(() => {
          db.prepare('INSERT INTO p15_rollback_probe (tag) VALUES (?)').run(marker);
          appendFromActor(db, {
            actor: 'p15_admin',
            action: 'SHOULD_NOT_PERSIST',
            entityType: 'user',
            entityId: 1,
            details: {},
          });
        })()
      ).toThrow();

      const left = db
        .prepare('SELECT COUNT(*) AS c FROM p15_rollback_probe WHERE tag = ?')
        .get(marker).c;
      expect(left).toBe(0);
    } finally {
      db.exec('ALTER TABLE audit_log_offline RENAME TO audit_log');
      db.prepare('DROP TABLE IF EXISTS p15_rollback_probe').run();
    }
  });

  test('the chain still verifies after the wiring writes', () => {
    expect(verifyChain(db)).toEqual({ ok: true, checked: expect.any(Number), firstBrokenId: null });
  });
});
