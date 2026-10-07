// globals: true in vitest config provides describe, it, expect
const Database = require('better-sqlite3');
const argon2 = require('argon2');
const { loginWithPin, hasPermission, changePin } = require('../auth.service');

describe('auth.service', () => {
  let db;

  beforeEach(async () => {
    db = new Database(':memory:');
    db.exec(`
      CREATE TABLE roles (id INTEGER PRIMARY KEY, name TEXT, permissions TEXT);
      CREATE TABLE users (id INTEGER PRIMARY KEY, full_name TEXT, pin_hash TEXT, is_active INTEGER, role_id INTEGER, must_change_credentials INTEGER);
    `);
    db.prepare(
      `INSERT INTO roles (id, name, permissions) VALUES (1, 'cashier', '["sale:create"]')`
    ).run();
    const pinHash = await argon2.hash('1234');
    db.prepare(
      `INSERT INTO users (id, full_name, pin_hash, is_active, role_id, must_change_credentials) VALUES (1, 'Amine', ?, 1, 1, 0)`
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

  it('changes PIN and unflags must_change_credentials', async () => {
    // Flag the user
    db.prepare('UPDATE users SET must_change_credentials = 1 WHERE id = 1').run();
    let user = db.prepare('SELECT must_change_credentials FROM users WHERE id = 1').get();
    expect(user.must_change_credentials).toBe(1);

    const changeResult = await changePin(db, 1, '1234', '5678');
    expect(changeResult.ok).toBe(true);

    user = db.prepare('SELECT must_change_credentials FROM users WHERE id = 1').get();
    expect(user.must_change_credentials).toBe(0);

    const loginResult = await loginWithPin(db, 1, '5678');
    expect(loginResult.ok).toBe(true);
  }, 30000);
});
