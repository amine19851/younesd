/// <reference types="node" />
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';

interface ProductRow {
  barcode: string;
  name: string;
  buyPrice: number;
  sellPrice: number;
  shopStock: number;
}

interface CustomerRow {
  name: string;
  currentDebt: number;
}

interface DocumentRow {
  id: string;
  amount: number;
}

let testDbDir: string;

type TestDatabase = {
  close(): void;
  exec(sql: string): unknown;
  pragma(sql: string): unknown;
  prepare<T = unknown>(
    sql: string
  ): {
    get(): T | undefined;
  };
  constructor: new (path: string) => TestDatabase;
};

let db: TestDatabase;
let runBackup: (
  db: TestDatabase,
  isManual?: boolean,
  overrideDest?: string | null
) => Promise<string>;
let restoreBackup: (srcPath: string, targetDbPath: string) => void;

describe('Backup and Restore Integration', () => {
  let backupFile: string;

  beforeAll(async () => {
    testDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-backup-test-'));
    backupFile = path.join(testDbDir, 'test-backup.sqlite');

    vi.resetModules();
    process.env.DATABASE_DIR = testDbDir;

    const { initDatabase } = await import('../../../../server/db');
    const dbCtx = initDatabase(testDbDir) as unknown as { db: TestDatabase };
    db = dbCtx.db;
    const backupService =
      (await import('../../../../server/services/backupService')) as unknown as {
        runBackup: (
          db: TestDatabase,
          isManual?: boolean,
          overrideDest?: string | null
        ) => Promise<string>;
        restoreBackup: (srcPath: string, targetDbPath: string) => void;
      };
    runBackup = backupService.runBackup;
    restoreBackup = backupService.restoreBackup;

    // Clean left-over data from previous failed runs
    db.exec(`
      PRAGMA foreign_keys = OFF;
      DELETE FROM inventory_adjustments WHERE productId IN (SELECT id FROM products WHERE barcode = 'BK-123');
      DELETE FROM products WHERE barcode = 'BK-123';
      DELETE FROM customers WHERE name = 'Backup Customer';
      DELETE FROM documents WHERE id = 'DOC-BAK-1';
      PRAGMA foreign_keys = ON;
    `);

    // Seed the isolated test DB
    db.exec(`
      INSERT INTO products (barcode, name, buyPrice, sellPrice, shopStock) VALUES ('BK-123', 'Backup Test Product', 500, 1000, 10);
      INSERT INTO customers (name, currentDebt) VALUES ('Backup Customer', 5000);
      INSERT INTO documents (id, type, amount) VALUES ('DOC-BAK-1', 'sale', 1000);
    `);
  });

  afterAll(() => {
    // Cleanup everything
    if (db) {
      try {
        db.close();
      } catch {
        // ignore if already closed
      }
    }

    // Slight delay to ensure Windows releases file locks
    setTimeout(() => {
      try {
        if (fs.existsSync(testDbDir)) {
          fs.rmSync(testDbDir, { recursive: true, force: true });
        }
      } catch (e) {
        console.warn('Cleanup error:', e);
      }
    }, 100);
  });

  it('should backup, mutate data, and restore back to original state perfectly', async () => {
    // 1. Take a manual backup of the PRE-MUTATED state
    const createdBackupPath = await runBackup(db, true, backupFile);
    expect(fs.existsSync(createdBackupPath)).toBe(true);

    // 2. Wipe/mutate the DB
    db.exec(`
      UPDATE products SET name = 'Bad Product' WHERE barcode = 'BK-123';
      UPDATE customers SET currentDebt = 0 WHERE name = 'Backup Customer';
      UPDATE documents SET amount = 9999 WHERE id = 'DOC-BAK-1';
    `);

    // Verify mutation
    const pBad = db.prepare<ProductRow>("SELECT * FROM products WHERE barcode = 'BK-123'").get();
    expect(pBad?.name).toBe('Bad Product');

    const docBad = db
      .prepare<DocumentRow>("SELECT amount FROM documents WHERE id = 'DOC-BAK-1'")
      .get();
    expect(docBad?.amount).toBe(9999);

    // 3. Run restore from that backup
    // Since we are connected via db (better-sqlite3), we cannot just overwrite the file safely while open in WAL mode.
    // For a real restore, we close the app. Here, we close the DB, run the restore wrapper, and reopen to assert.
    // Truncate WAL before closing to ensure everything is written to main file
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.close();

    const dbPath2 = path.join(testDbDir, 'database_restored.sqlite');
    restoreBackup(createdBackupPath, dbPath2);

    // Reopen DB to verify using the constructor property from our previous db instance
    const DatabaseConstructor = db.constructor;
    const restoredDb = new DatabaseConstructor(dbPath2);

    // 4. Assert restored data EXACTLY equals the seed
    try {
      const p = restoredDb.prepare("SELECT * FROM products WHERE barcode = 'BK-123'").get() as
        ProductRow | undefined;
      expect(p).toBeDefined();
      expect(p?.name).toBe('Backup Test Product');
      expect(p?.buyPrice).toBe(500);
      expect(p?.sellPrice).toBe(1000);
      expect(p?.shopStock).toBe(10);

      const c = restoredDb
        .prepare("SELECT * FROM customers WHERE name = 'Backup Customer'")
        .get() as CustomerRow | undefined;
      expect(c).toBeDefined();
      expect(c?.currentDebt).toBe(5000);

      const doc = restoredDb
        .prepare("SELECT amount FROM documents WHERE id = 'DOC-BAK-1'")
        .get() as DocumentRow | undefined;
      expect(doc?.amount).toBe(1000);
    } finally {
      restoredDb.close();
    }
  });
});
