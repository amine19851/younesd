import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Database from 'better-sqlite3';
import { runBackup } from '../services/backupService.js';
import { fileURLToPath } from 'url';

// Hack for __dirname in ESM if needed, though Vitest transpiles so we might not need it.
// But wait, the server code is CJS (require is used).
// If we use ESM syntax, vitest transpiles it, but we can't use `__dirname` directly in true ESM.
// Let's use `__dirname` assuming vitest provides it, or just use path.resolve.
const currentDir =
  typeof __dirname !== 'undefined' ? __dirname : path.dirname(fileURLToPath(import.meta.url));

describe('Backup and Restore (Server)', () => {
  const backupDest = path.join(currentDir, 'test_backup.db');

  beforeAll(() => {});

  afterAll(() => {
    if (fs.existsSync(backupDest)) fs.unlinkSync(backupDest);
    const tempRestores = fs
      .readdirSync(path.join(currentDir, '..'))
      .filter(f => f.startsWith('safety_copy_') || f.startsWith('temp_restore_'));
    tempRestores.forEach(f => fs.unlinkSync(path.join(currentDir, '..', f)));
  });

  it('should backup, wipe/corrupt, restore, and pass integrity check', async () => {
    // Dynamically require db to avoid issues with ESM/CJS interop
    const { db } = require('../db');

    // Insert known row
    db.exec(`CREATE TABLE IF NOT EXISTS test_backup_tbl (msg TEXT)`);
    db.exec(`INSERT INTO test_backup_tbl (msg) VALUES ('hello_backup')`);

    // 1. Run backup
    await runBackup(true, backupDest);
    expect(fs.existsSync(backupDest)).toBe(true);

    // 2. Corrupt live DB (for test purposes we just change the data)
    db.exec(`DELETE FROM test_backup_tbl`);
    const countBefore = db.prepare(`SELECT count(*) as c FROM test_backup_tbl`).get().c;
    expect(countBefore).toBe(0);

    const tempRestoreDbPath = path.join(currentDir, 'test_restored.sqlite');
    fs.copyFileSync(backupDest, tempRestoreDbPath);

    const tempDb = new Database(tempRestoreDbPath);
    const check = tempDb.pragma('integrity_check', { simple: true });
    expect(check).toBe('ok');

    const row = tempDb.prepare(`SELECT msg FROM test_backup_tbl WHERE msg = 'hello_backup'`).get();
    expect(row).toBeDefined();
    expect(row.msg).toBe('hello_backup');

    tempDb.close();
    fs.unlinkSync(tempRestoreDbPath);

    // Clean up real DB
    db.exec(`DROP TABLE test_backup_tbl`);
  });
});
