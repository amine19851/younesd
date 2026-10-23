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
      CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER, created_at TEXT, expires_at TEXT, last_activity_at TEXT, revoked_at TEXT);
      CREATE TABLE audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, entity_type TEXT, entity_id TEXT, details TEXT, ip_address TEXT, created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE login_attempts (key TEXT PRIMARY KEY, fail_count INTEGER DEFAULT 0, window_start_ms INTEGER DEFAULT 0, locked_until_ms INTEGER DEFAULT 0, updated_at_ms INTEGER DEFAULT 0);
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

    // Insert an active session for the user
    db.prepare(
      "INSERT INTO sessions (token, user_id, created_at, expires_at, last_activity_at) VALUES ('sess1', 1, '2026-01-01', '2026-12-31', '2026-01-01')"
    ).run();

    // 482915 is a non-trivial, non-weak 6-digit PIN
    const changeResult = await changePin(db, 1, '1234', '482915');
    expect(changeResult.ok).toBe(true);

    user = db.prepare('SELECT must_change_credentials FROM users WHERE id = 1').get();
    expect(user.must_change_credentials).toBe(0);

    // Verify session revocation
    const sess = db.prepare("SELECT revoked_at FROM sessions WHERE token = 'sess1'").get();
    expect(sess.revoked_at).not.toBeNull();

    // Verify audit log entry was written transactionally
    const audit = db
      .prepare("SELECT action, actor FROM audit_logs WHERE action = 'PIN_CHANGED'")
      .get();
    expect(audit).toBeDefined();
    expect(audit.actor).toBe('user:1');

    const loginResult = await loginWithPin(db, 1, '482915');
    expect(loginResult.ok).toBe(true);
  }, 30000);
});
