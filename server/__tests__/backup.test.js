import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Database from 'better-sqlite3';
import {
  runBackup,
  createBackup,
  verifyBackupFile,
  restoreBackup,
} from '../services/backupService.js';
import { fileURLToPath } from 'url';

const currentDir =
  typeof __dirname !== 'undefined' ? __dirname : path.dirname(fileURLToPath(import.meta.url));

describe('Backup and Restore (Server)', () => {
  const backupDest = path.join(currentDir, 'test_backup.db');
  const tempRestoreDbPath = path.join(currentDir, 'test_restored.sqlite');
  let db;

  beforeAll(() => {
    // Dynamically require db to avoid issues with ESM/CJS interop
    const dbModule = require('../db');
    db = dbModule.db;
  });

  afterAll(() => {
    try {
      if (fs.existsSync(backupDest)) fs.unlinkSync(backupDest);
    } catch {
      /* ignore */
    }
    try {
      if (fs.existsSync(backupDest + '.manifest.json'))
        fs.unlinkSync(backupDest + '.manifest.json');
    } catch {
      /* ignore */
    }
    try {
      if (fs.existsSync(tempRestoreDbPath)) fs.unlinkSync(tempRestoreDbPath);
    } catch {
      /* ignore */
    }
    try {
      const rollbacks = fs
        .readdirSync(currentDir)
        .filter(f => f.startsWith('test_restored.sqlite.rollback-'));
      for (const f of rollbacks) {
        fs.unlinkSync(path.join(currentDir, f));
      }
    } catch {
      /* ignore */
    }
    try {
      db.exec(`DROP TABLE IF EXISTS test_backup_tbl`);
    } catch {
      // ignore
    }
  });

  it('T1: Happy path backup creates verified file and manifest', async () => {
    db.exec(`CREATE TABLE IF NOT EXISTS test_backup_tbl (msg TEXT)`);
    db.exec(`DELETE FROM test_backup_tbl`);
    db.exec(`INSERT INTO test_backup_tbl (msg) VALUES ('hello_backup_t1')`);

    // Create bulk data to ensure the database spans multiple pages.
    // This is required for T3 (corrupt byte test) to reliably trigger an integrity failure.
    db.exec(`
      WITH RECURSIVE cnt(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM cnt WHERE x<10000)
      INSERT INTO test_backup_tbl (msg)
      SELECT 'padding-' || hex(randomblob(16)) FROM cnt;
    `);

    // Use a small minBytes because the test db might be tiny
    const dest = await runBackup(true, backupDest, { minBytes: 1024 });

    expect(fs.existsSync(dest)).toBe(true);
    const stat = fs.statSync(dest);
    expect(stat.size).toBeGreaterThanOrEqual(1024);

    const manifestPath = dest + '.manifest.json';
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    expect(manifest.integrity).toBe('ok');
    expect(manifest.rowCounts.test_backup_tbl).toBe(10001);

    const tempDb = new Database(dest, { readonly: true });
    const row = tempDb.prepare(`SELECT msg FROM test_backup_tbl`).get();
    expect(row.msg).toBe('hello_backup_t1');
    tempDb.close();
  });

  it('T2: Reject too-small backup via verifyBackupFile', () => {
    const tinyPath = path.join(currentDir, 'tiny_backup.db');
    fs.writeFileSync(tinyPath, 'tiny');

    expect(() => {
      verifyBackupFile(tinyPath, db, 1024);
    }).toThrow(/BACKUP_TOO_SMALL/);

    try {
      if (fs.existsSync(tinyPath)) fs.unlinkSync(tinyPath);
    } catch {
      /* ignore */
    }
  });

  it('T3: Corrupt byte throws in verify', async () => {
    const corruptPath = path.join(currentDir, 'corrupt_backup.db');
    fs.copyFileSync(backupDest, corruptPath);

    const tempDb = new Database(corruptPath, { readonly: true });
    const pageSizeRes = tempDb.pragma('page_size', { simple: true });
    const pageSize = pageSizeRes?.page_size ?? pageSizeRes;
    const rootpage = tempDb
      .prepare(`SELECT rootpage FROM sqlite_master WHERE type='table' AND name='test_backup_tbl'`)
      .get().rootpage;
    tempDb.close();

    expect(rootpage).toBeGreaterThan(1);
    const offset = (rootpage - 1) * pageSize;

    const buffer = fs.readFileSync(corruptPath);
    expect(offset).toBeLessThan(buffer.length);
    buffer[offset] = 0xff; // Invalid B-tree page type byte
    fs.writeFileSync(corruptPath, buffer);

    expect(() => {
      verifyBackupFile(corruptPath, db, 0);
    }).toThrow(/BACKUP_VERIFY_FAILED|file is not a database|database disk image is malformed/);

    try {
      if (fs.existsSync(corruptPath)) fs.unlinkSync(corruptPath);
    } catch {
      /* ignore */
    }
  });

  it('T4: restoreBackup verified source and integrity', () => {
    // Wipe live marker
    db.exec(`DELETE FROM test_backup_tbl`);

    restoreBackup(backupDest, tempRestoreDbPath);

    const tempDb = new Database(tempRestoreDbPath);
    const checkRes = tempDb.pragma('integrity_check', { simple: true });
    const check = checkRes?.integrity_check ?? checkRes;
    expect(check).toBe('ok');

    const row = tempDb
      .prepare(`SELECT msg FROM test_backup_tbl WHERE msg = 'hello_backup_t1'`)
      .get();
    expect(row).toBeDefined();
    expect(row.msg).toBe('hello_backup_t1');
    tempDb.close();
  });

  it('T5: createBackup acts same as runBackup', () => {
    expect(createBackup).toBe(runBackup);
  });
});
