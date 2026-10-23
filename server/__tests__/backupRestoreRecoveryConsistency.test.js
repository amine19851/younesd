import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import argon2 from 'argon2';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { enrollRecoveryCode, recoverOwnerPin, loginWithPin } from '../services/auth.service';

describe('Consistent Backup & Restore Recovery Verifier Evidence', () => {
  let tempDir;
  let liveDbPath;
  let backupPath;
  let liveDb;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-backup-test-'));
    liveDbPath = path.join(tempDir, 'superpos_live.db');
    backupPath = path.join(tempDir, 'superpos_backup.db');

    liveDb = new Database(liveDbPath);
    liveDb.pragma('journal_mode = WAL');

    liveDb.exec(`
      CREATE TABLE roles (id INTEGER PRIMARY KEY, name TEXT, permissions TEXT);
      CREATE TABLE users (id INTEGER PRIMARY KEY, full_name TEXT, pin_hash TEXT, is_active INTEGER, role_id INTEGER, must_change_credentials INTEGER);
      CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER, created_at TEXT, expires_at TEXT, last_activity_at TEXT, revoked_at TEXT);
      CREATE TABLE audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, entity_type TEXT, entity_id TEXT, details TEXT, ip_address TEXT, created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE login_attempts (key TEXT PRIMARY KEY, fail_count INTEGER DEFAULT 0, window_start_ms INTEGER DEFAULT 0, locked_until_ms INTEGER DEFAULT 0, updated_at_ms INTEGER DEFAULT 0);
    `);

    liveDb
      .prepare("INSERT INTO roles (id, name, permissions) VALUES (1, 'admin', '[\"*\"]')")
      .run();

    const pinHash = await argon2.hash('4827');
    liveDb
      .prepare(
        "INSERT INTO users (id, full_name, pin_hash, is_active, role_id, must_change_credentials) VALUES (1, 'Younes Owner', ?, 1, 1, 0)"
      )
      .run(pinHash);
  });

  afterEach(() => {
    if (liveDb && liveDb.open) {
      liveDb.close();
    }
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('proves consistent snapshot (VACUUM INTO) captures enrolled verifier and survives live mutation then restore', async () => {
    // 1. Enroll recovery code in live DB
    const enrollRes = await enrollRecoveryCode(liveDb, 1, '4827');
    expect(enrollRes.ok).toBe(true);
    const code = enrollRes.recoveryCode;

    // Verify key in live DB
    const keyBefore = liveDb
      .prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'")
      .get();
    expect(keyBefore).toBeDefined();

    // 2. Perform atomic consistent snapshot using SQLite VACUUM INTO
    liveDb.prepare('VACUUM INTO ?').run(backupPath);
    expect(fs.existsSync(backupPath)).toBe(true);

    // Verify backup integrity
    const backupDb = new Database(backupPath, { readonly: true });
    const integrity = backupDb.pragma('integrity_check', { simple: true });
    expect(integrity).toBe('ok');
    const backupKey = backupDb
      .prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'")
      .get();
    expect(backupKey.value).toBe(keyBefore.value);
    backupDb.close();

    // 3. Mutate live DB: consume recovery code to change PIN to 8392
    const recoverRes = await recoverOwnerPin(liveDb, code, '8392');
    expect(recoverRes.ok).toBe(true);

    // Live DB now has no recovery key, and PIN 4827 no longer works
    const liveKeyAfter = liveDb
      .prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'")
      .get();
    expect(liveKeyAfter).toBeUndefined();
    const oldLoginLive = await loginWithPin(liveDb, 1, '4827');
    expect(oldLoginLive.ok).toBe(false);
    const newLoginLive = await loginWithPin(liveDb, 1, '8392');
    expect(newLoginLive.ok).toBe(true);

    // 4. Simulate restore: close live DB, atomically overwrite live DB from consistent backup snapshot
    liveDb.close();
    fs.copyFileSync(backupPath, liveDbPath);

    // Reopen restored DB and verify integrity
    liveDb = new Database(liveDbPath);
    expect(liveDb.pragma('integrity_check', { simple: true })).toBe('ok');

    // 5. Prove restored DB preserves exact recovery verifier and original PIN
    const restoredKey = liveDb
      .prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'")
      .get();
    expect(restoredKey).toBeDefined();
    expect(restoredKey.value).toBe(keyBefore.value);

    const oldLoginRestored = await loginWithPin(liveDb, 1, '4827');
    expect(oldLoginRestored.ok).toBe(true);

    // The recovery code from step 1 can be successfully consumed again on restored DB
    const recoverRestored = await recoverOwnerPin(liveDb, code, '9283');
    expect(recoverRestored.ok).toBe(true);
  });
});
