import { describe, it, expect, afterAll } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';
import Database from 'better-sqlite3';
import { runBackup, restoreBackup } from '../services/backupService.js';
import { db } from '../db.js';

describe('Safe Restore and Rollback Protection (TREASURY-UNSAFE-RESTORE-01)', () => {
  const tmpDir = os.tmpdir();
  const createdFiles = [];

  const getTempPath = (prefix, ext) => {
    const p = path.join(
      tmpDir,
      `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2)}${ext}`
    );
    createdFiles.push(p);
    return p;
  };

  afterAll(() => {
    createdFiles.forEach(f => {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
        if (fs.existsSync(`${f}-wal`)) fs.unlinkSync(`${f}-wal`);
        if (fs.existsSync(`${f}-shm`)) fs.unlinkSync(`${f}-shm`);
      } catch {
        /* ignore */
      }
    });
  });

  it('T1: creates rollback snapshot and restores valid backup cleanly', async () => {
    const liveTargetDbPath = getTempPath('test_safe_restore_t1_target', '.sqlite');
    const validBackupPath = getTempPath('test_safe_restore_t1_valid', '.db');

    // Create a live target DB with initial secret data
    const liveDb = new Database(liveTargetDbPath);
    liveDb.exec(`
      CREATE TABLE IF NOT EXISTS live_secrets (id INTEGER PRIMARY KEY, secret TEXT);
      DELETE FROM live_secrets;
      INSERT INTO live_secrets (secret) VALUES ('untouched_original_data');
    `);
    liveDb.close();

    // 1. Create a valid backup
    db.exec(`CREATE TABLE IF NOT EXISTS test_tbl_safe (msg TEXT)`);
    db.prepare(`INSERT INTO test_tbl_safe (msg) VALUES ('restored_marker_data')`).run();
    await runBackup(true, validBackupPath, { minBytes: 0 });

    // 2. Perform restore on live target
    const result = restoreBackup(validBackupPath, liveTargetDbPath, { minBytes: 0 });

    expect(result.success).toBe(true);
    expect(result.rollbackPath).toBeDefined();
    expect(fs.existsSync(result.rollbackPath)).toBe(true);
    createdFiles.push(result.rollbackPath);

    // 3. Verify target DB now has restored data
    const targetDb = new Database(liveTargetDbPath, { readonly: true });
    const row = targetDb
      .prepare(`SELECT msg FROM test_tbl_safe WHERE msg = 'restored_marker_data'`)
      .get();
    expect(row).toBeDefined();
    expect(row.msg).toBe('restored_marker_data');
    targetDb.close();

    // 4. Verify rollback snapshot contains the original data
    const rollbackDb = new Database(result.rollbackPath, { readonly: true });
    const origRow = rollbackDb.prepare(`SELECT secret FROM live_secrets`).get();
    expect(origRow).toBeDefined();
    expect(origRow.secret).toBe('untouched_original_data');
    rollbackDb.close();
  });

  it('T2: rejects corrupt backup and leaves live target DB 100% untouched', () => {
    const liveTargetDbPath = getTempPath('test_safe_restore_t2_target', '.sqlite');
    const corruptBackupPath = getTempPath('test_safe_restore_t2_corrupt', '.db');

    // Create a live target DB with initial secret data
    const liveDb = new Database(liveTargetDbPath);
    liveDb.exec(`
      CREATE TABLE IF NOT EXISTS live_secrets (id INTEGER PRIMARY KEY, secret TEXT);
      DELETE FROM live_secrets;
      INSERT INTO live_secrets (secret) VALUES ('untouched_original_data');
    `);
    liveDb.close();

    // Create a corrupted backup file (garbage data)
    fs.writeFileSync(corruptBackupPath, Buffer.from('NOT_A_SQLITE_DATABASE_FILE_HEADER'));

    // Attempt restore should fail
    expect(() => {
      restoreBackup(corruptBackupPath, liveTargetDbPath, { minBytes: 0 });
    }).toThrow();

    // Verify live target was NEVER modified
    const targetDb = new Database(liveTargetDbPath, { readonly: true });
    const row = targetDb.prepare(`SELECT secret FROM live_secrets`).get();
    expect(row).toBeDefined();
    expect(row.secret).toBe('untouched_original_data');
    targetDb.close();
  });
});
