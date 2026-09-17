// globals: true in vitest config provides describe, it, expect
const Database = require('better-sqlite3');
const argon2 = require('argon2');
const { loginWithPin, hasPermission } = require('../auth.service');

describe('auth.service', () => {
  let db;

  beforeEach(async () => {
    db = new Database(':memory:');
    db.exec(`
      CREATE TABLE roles (id INTEGER PRIMARY KEY, name TEXT, permissions TEXT);
      CREATE TABLE users (id INTEGER PRIMARY KEY, full_name TEXT, pin_hash TEXT, is_active INTEGER, role_id INTEGER);
    `);
    db.prepare(
      `INSERT INTO roles (id, name, permissions) VALUES (1, 'cashier', '["sale:create"]')`
    ).run();
    const pinHash = await argon2.hash('1234');
    db.prepare(
      `INSERT INTO users (id, full_name, pin_hash, is_active, role_id) VALUES (1, 'Amine', ?, 1, 1)`
    ).run(pinHash);
  });

  it('logs in with a correct PIN and exposes role permissions', async () => {
    const result = await loginWithPin(db, 1, '1234');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(hasPermission(result.user, 'sale:create')).toBe(true);
      expect(hasPermission(result.user, 'sale:void')).toBe(false);
    }
  });

  it('rejects a wrong PIN', async () => {
    const result = await loginWithPin(db, 1, '0000');
    expect(result).toEqual({ ok: false, code: 'INVALID_PIN' });
  });
});
