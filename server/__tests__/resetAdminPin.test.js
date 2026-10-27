import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import argon2 from 'argon2';
import { execFileSync, spawnSync } from 'child_process';
import { describe, test, expect, afterAll } from 'vitest';
import { runMigrations } from '../migrate.js';
import { runResetCli, validatePin } from '../scripts/reset-admin-pin.js';
import { loginWithPin } from '../services/auth.service.js';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.join(__dirname, '..', '..');

const tempDirs = [];
function createTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-test-reset-'));
  tempDirs.push(dir);
  return dir;
}

function captureIo() {
  return {
    logs: [],
    errors: [],
    log(...args) {
      this.logs.push(args.join(' '));
    },
    error(...args) {
      this.errors.push(args.join(' '));
    },
  };
}

function getDatabaseUsersState(dbPath) {
  const db = new Database(dbPath, { readonly: true });
  const rows = db.prepare('SELECT * FROM users ORDER BY id').all();
  db.close();
  return rows;
}

describe('reset-admin-pin', () => {
  afterAll(() => {
    for (const dir of tempDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });

  test('validatePin', () => {
    expect(validatePin('123')).toBe(false);
    expect(validatePin('1234')).toBe(false);
    expect(validatePin('12345')).toBe(false);
    expect(validatePin('a12345')).toBe(false);
    expect(validatePin('000000')).toBe(false);
    expect(validatePin('111111')).toBe(false);
    expect(validatePin('123456')).toBe(false);
    expect(validatePin('654321')).toBe(false);
    expect(validatePin('135790')).toBe(true);
    expect(validatePin('951268')).toBe(true);
  });

  async function createTestDb(dir) {
    const dbPath = path.join(dir, 'database.sqlite');
    const db = new Database(dbPath);
    runMigrations(db); // build DB with real migrations

    // admin is already seeded by 0019_users_roles.sql with id 1, role_id 3, and pin '1234'.
    db.close();
    return dbPath;
  }

  test('R1 happy path, R2 sessions', async () => {
    const dir = createTempDir();
    const dbPath = await createTestDb(dir);
    const db = new Database(dbPath);

    // Create another user (cashier role_id = 1)
    db.prepare(
      `INSERT OR REPLACE INTO users (id, full_name, role_id, is_active, pin_hash, created_at) VALUES (2, 'Cashier', 1, 1, ?, datetime('now'))`
    ).run(await argon2.hash('1111'));

    // Create 2 admin sessions and 1 cashier session
    const insertSession = db.prepare(
      `INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, '2099-01-01T00:00:00.000Z', datetime('now'))`
    );
    insertSession.run('sess-admin-1', 1);
    insertSession.run('sess-admin-2', 1);
    insertSession.run('sess-cash-1', 2);

    // Create some throttle rows
    const insertThrottle = db.prepare(
      `INSERT INTO login_attempts (key, fail_count, window_start_ms, locked_until_ms, updated_at_ms) VALUES (?, 1, 100, 100, 100)`
    );
    insertThrottle.run('u:1|1.2.3.4');
    insertThrottle.run('u:999|9.9.9.9');
    insertThrottle.run('ip:1.2.3.4');

    db.close();

    const io = captureIo();
    const readSecret = async () => '492718';

    const result = await runResetCli(['node', 'script', '--db', dbPath], io, { readSecret });
    expect(result).toEqual({ exitCode: 0, code: 'OK' });

    expect(io.logs.join('\\n')).toContain('Revoked sessions: 2');

    const dbAfter = new Database(dbPath);
    const throttles = dbAfter.prepare('SELECT key FROM login_attempts').all();
    dbAfter.close();
    expect(throttles.length).toBe(0);

    const checkDb = new Database(dbPath, { readonly: true });
    const admin = checkDb.prepare('SELECT * FROM users WHERE id = 1').get();
    expect(admin.must_change_credentials).toBe(1);
    const isNewMatch = await argon2.verify(admin.pin_hash, '492718');
    expect(isNewMatch).toBe(true);
    const isOldMatch = await argon2.verify(admin.pin_hash, '1234');
    expect(isOldMatch).toBe(false);

    const cashier = checkDb.prepare('SELECT * FROM users WHERE id = 2').get();
    const isCashierMatch = await argon2.verify(cashier.pin_hash, '1111');
    expect(isCashierMatch).toBe(true);

    const adminSessions = checkDb
      .prepare('SELECT revoked_at FROM sessions WHERE user_id = 1')
      .all();
    expect(adminSessions[0].revoked_at).not.toBeNull();
    expect(adminSessions[1].revoked_at).not.toBeNull();

    const cashierSession = checkDb
      .prepare('SELECT revoked_at FROM sessions WHERE user_id = 2')
      .get();
    expect(cashierSession.revoked_at).toBeNull();

    const audit = checkDb
      .prepare(`SELECT * FROM audit_logs WHERE action = 'ADMIN_PIN_RESET'`)
      .get();
    expect(audit).toBeDefined();
    expect(audit.actor).toBe('cli:reset-admin-pin');
    expect(audit.entity_id).toBe('1');
    expect(audit.details).toContain('revokedSessions":2');
    expect(audit.details).not.toContain('492718');
    expect(audit.details).not.toContain(admin.pin_hash);

    expect(io.logs.join('\\n')).not.toContain('492718');
    expect(io.logs.join('\\n')).not.toContain(admin.pin_hash);
    expect(io.errors.join('\\n')).not.toContain('492718');
    checkDb.close();
  }, 30000);

  test('R3 weak PINs', async () => {
    const dir = createTempDir();
    const dbPath = await createTestDb(dir);
    const initialState = getDatabaseUsersState(dbPath);

    const weakPins = ['1234', '0000', '12', 'abcdef', '123456', '1111111'];
    for (const pin of weakPins) {
      const io = captureIo();
      const readSecret = async () => pin;
      const result = await runResetCli(['node', 'script', '--db', dbPath], io, { readSecret });
      expect(result).toEqual({ exitCode: 1, code: 'WEAK_PIN' });
      expect(io.errors.join('\\n')).toContain('WEAK_PIN');
      expect(getDatabaseUsersState(dbPath)).toEqual(initialState);
    }
  });

  test('R4 prompt mismatch', async () => {
    const dir = createTempDir();
    const dbPath = await createTestDb(dir);
    const initialState = getDatabaseUsersState(dbPath);
    const io = captureIo();
    const readSecret = async () => {
      throw Object.assign(new Error('PIN_MISMATCH'), { code: 'PIN_MISMATCH' });
    };

    const result = await runResetCli(['node', 'script', '--db', dbPath], io, { readSecret });
    expect(result).toEqual({ exitCode: 1, code: 'PIN_MISMATCH' });
    expect(io.errors.join('\\n')).toContain('PIN_MISMATCH');
    expect(getDatabaseUsersState(dbPath)).toEqual(initialState);
  });

  test('R5 two admins, not admin, user not found', async () => {
    const dir = createTempDir();
    const dbPath = await createTestDb(dir);
    const db = new Database(dbPath);
    // add second admin (admin is role_id=3)
    db.prepare(
      `INSERT OR REPLACE INTO users (id, full_name, role_id, is_active, pin_hash, created_at) VALUES (2, 'Admin2', 3, 1, ?, datetime('now'))`
    ).run('hash');
    // add cashier (cashier is role_id=1)
    db.prepare(
      `INSERT OR REPLACE INTO users (id, full_name, role_id, is_active, pin_hash, created_at) VALUES (3, 'Cashier', 1, 1, ?, datetime('now'))`
    ).run('hash');
    db.close();

    const initialState = getDatabaseUsersState(dbPath);
    const readSecret = async () => '492718';

    // MULTIPLE_ADMINS
    let io = captureIo();
    let result = await runResetCli(['node', 'script', '--db', dbPath], io, { readSecret });
    expect(result).toEqual({ exitCode: 1, code: 'MULTIPLE_ADMINS' });
    expect(getDatabaseUsersState(dbPath)).toEqual(initialState);

    // NOT_ADMIN
    io = captureIo();
    result = await runResetCli(['node', 'script', '--db', dbPath, '--user-id', '3'], io, {
      readSecret,
    });
    expect(result).toEqual({ exitCode: 1, code: 'NOT_ADMIN' });
    expect(getDatabaseUsersState(dbPath)).toEqual(initialState);

    // USER_NOT_FOUND
    io = captureIo();
    result = await runResetCli(['node', 'script', '--db', dbPath, '--user-id', '99'], io, {
      readSecret,
    });
    expect(result).toEqual({ exitCode: 1, code: 'USER_NOT_FOUND' });
    expect(getDatabaseUsersState(dbPath)).toEqual(initialState);
  });

  test('R6 missing db path', async () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'does-not-exist.sqlite');
    const io = captureIo();
    const result = await runResetCli(['node', 'script', '--db', dbPath], io, {});
    expect(result).toEqual({ exitCode: 1, code: 'DB_NOT_FOUND' });
    expect(fs.existsSync(dbPath)).toBe(false); // NO file is created
  });

  test('R7 settings.admin_recovery_key row is deleted', async () => {
    const dir = createTempDir();
    const dbPath = await createTestDb(dir);
    const db = new Database(dbPath);
    db.prepare(
      `INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_recovery_key', 'old_key'), ('other_key', 'val')`
    ).run();
    db.close();

    const io = captureIo();
    const readSecret = async () => '852185';
    await runResetCli(['node', 'script', '--db', dbPath], io, { readSecret });

    const checkDb = new Database(dbPath, { readonly: true });
    const recovery = checkDb
      .prepare(`SELECT * FROM settings WHERE key = 'admin_recovery_key'`)
      .get();
    expect(recovery).toBeUndefined();
    const other = checkDb.prepare(`SELECT * FROM settings WHERE key = 'other_key'`).get();
    expect(other).toBeDefined();
    checkDb.close();
  });

  test('R8 no-db-load', () => {
    const dir = createTempDir();
    const code = `
require('./server/scripts/reset-admin-pin.js');
process.stdout.write(String(Object.keys(require.cache).some(k=>/server[\\\\/]db\\.js$/.test(k))) + '\\n');
process.env.DATABASE_DIR=process.argv[1];
process.env.JWT_SECRET='a'.repeat(32);
require('./server/db.js');
process.stdout.write(String(Object.keys(require.cache).some(k=>/server[\\\\/]db\\.js$/.test(k))) + '\\n');
    `;
    let out = execFileSync(process.execPath, ['-e', code, dir], {
      cwd: repoRoot,
      env: { ...process.env, NODE_ENV: 'test' },
    })
      .toString()
      .trim();
    out = out
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean);
    expect(out[0]).toBe('false');
    expect(out[out.length - 1]).toBe('true');
  });

  test('R9 end-to-end loginWithPin', async () => {
    const dir = createTempDir();
    const dbPath = await createTestDb(dir);
    const io = captureIo();
    const readSecret = async () => '741285';
    await runResetCli(['node', 'script', '--db', dbPath], io, { readSecret });

    const db = new Database(dbPath);
    // loginWithPin old
    const oldRes = await loginWithPin(db, 1, '1234');
    expect(oldRes).toEqual({ ok: false, code: 'INVALID_PIN' });

    // loginWithPin new
    const newRes = await loginWithPin(db, 1, '741285');
    expect(newRes.ok).toBe(true);
    expect(newRes.user.id).toBe(1);
    expect(newRes.user.mustChangeCredentials).toBe(true);
    db.close();
  }, 30000);

  test('R10 inactive admin', async () => {
    const dir = createTempDir();
    const dbPath = await createTestDb(dir);
    const db = new Database(dbPath);
    db.prepare('UPDATE users SET is_active = 0 WHERE id = 1').run();
    db.close();

    const io = captureIo();
    const readSecret = async () => '963285';
    const result = await runResetCli(['node', 'script', '--db', dbPath], io, { readSecret });
    expect(result).toEqual({ exitCode: 0, code: 'OK' });
    expect(io.logs.join('\\n')).toContain('WARNING: The selected admin user is inactive.');

    const checkDb = new Database(dbPath, { readonly: true });
    const admin = checkDb.prepare('SELECT is_active FROM users WHERE id = 1').get();
    expect(admin.is_active).toBe(0);
    checkDb.close();
  });

  test('R11: env SUPERPOS_NEW_PIN', async () => {
    const dir = createTempDir();
    const dbPath = await createTestDb(dir);

    const env = { ...process.env, SUPERPOS_NEW_PIN: '492718' };

    const result = spawnSync('node', ['server/scripts/reset-admin-pin.js', '--db', dbPath], {
      cwd: repoRoot,
      env,
      encoding: 'utf-8',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('PIN reset successfully');
    expect(result.stdout).not.toContain('492718');
    expect(result.stderr).not.toContain('492718');

    const db = new Database(dbPath, { readonly: true });
    const admin = db.prepare('SELECT * FROM users WHERE id = 1').get();
    db.close();

    expect(admin.must_change_credentials).toBe(1);
    const match = await argon2.verify(admin.pin_hash, '492718');
    expect(match).toBe(true);
  }, 30000);

  test('R12: stdin piped (non-TTY)', async () => {
    const dir = createTempDir();
    const dbPath = await createTestDb(dir);
    const initialState = getDatabaseUsersState(dbPath);

    const env = { ...process.env };
    delete env.SUPERPOS_NEW_PIN;

    // a) Mismatch
    const result1 = spawnSync('node', ['server/scripts/reset-admin-pin.js', '--db', dbPath], {
      cwd: repoRoot,
      env,
      input: '492718\n492818\n',
      encoding: 'utf-8',
    });

    expect(result1.status).toBe(1);
    expect(result1.stderr).toContain('PIN_MISMATCH');
    expect(getDatabaseUsersState(dbPath)).toEqual(initialState);

    // b) Match
    const result2 = spawnSync('node', ['server/scripts/reset-admin-pin.js', '--db', dbPath], {
      cwd: repoRoot,
      env,
      input: '492718\n492718\n',
      encoding: 'utf-8',
    });

    expect(result2.status).toBe(0);

    const db = new Database(dbPath, { readonly: true });
    const admin = db.prepare('SELECT * FROM users WHERE id = 1').get();
    db.close();

    expect(admin.must_change_credentials).toBe(1);
    const match = await argon2.verify(admin.pin_hash, '492718');
    expect(match).toBe(true);
  }, 30000);

  test('R13: help flag --help and -h (UX-01)', async () => {
    const io1 = captureIo();
    const res1 = await runResetCli(['node', 'script', '--help'], io1);
    expect(res1).toEqual({ exitCode: 0, code: 'HELP' });
    expect(io1.logs.join('\n')).toContain('Usage:');
    expect(io1.logs.join('\n')).toContain('6–12 digits');

    const io2 = captureIo();
    const res2 = await runResetCli(['node', 'script', '-h'], io2);
    expect(res2).toEqual({ exitCode: 0, code: 'HELP' });
    expect(io2.logs.join('\n')).toContain('Usage:');
  });
});
