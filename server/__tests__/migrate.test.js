import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { runMigrations } from '../migrate.js';

describe('SQLite Migration Runner', () => {
  let tempDir;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-migrate-test-'));
  });

  afterAll(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  it('T1: fresh temp DB file + runMigrations -> user_version === 2, idempotent', () => {
    const dbPath = path.join(tempDir, 't1.sqlite');
    const db = new Database(dbPath);

    // We will use the actual migrations dir
    const migrationsDir = path.join(__dirname, '..', 'migrations');

    runMigrations(db, { migrationsDir });

    const version = db.pragma('user_version', { simple: true });
    expect(version).toBe(4);

    const row = db
      .prepare('SELECT * FROM _migrations WHERE name = ?')
      .get('0003_money_cents_extensions.sql');
    expect(row).toBeDefined();

    const row2 = db.prepare('SELECT * FROM _migrations WHERE name = ?').get('0002_full_schema.sql');
    expect(row2).toBeDefined();

    // Second run should be idempotent
    runMigrations(db, { migrationsDir });
    const count = db.prepare('SELECT COUNT(*) as c FROM _migrations').get().c;
    expect(count).toBe(4);
    db.close();
  });

  it('T2: modify a COPY of migrations dir -> throws MIGRATION_TAMPERED', () => {
    const dbPath = path.join(tempDir, 't2.sqlite');
    const db2 = new Database(dbPath);

    const realMigrationsDir = path.join(__dirname, '..', 'migrations');
    const fakeMigrationsDir = path.join(tempDir, 'fake-migrations');
    fs.mkdirSync(fakeMigrationsDir);

    // copy real migration
    fs.copyFileSync(
      path.join(realMigrationsDir, '0001_baseline.sql'),
      path.join(fakeMigrationsDir, '0001_baseline.sql')
    );
    fs.copyFileSync(
      path.join(realMigrationsDir, '0002_full_schema.sql'),
      path.join(fakeMigrationsDir, '0002_full_schema.sql')
    );

    // apply it once
    runMigrations(db2, { migrationsDir: fakeMigrationsDir });

    // tamper the file
    fs.appendFileSync(path.join(fakeMigrationsDir, '0002_full_schema.sql'), '\n-- tampered\n');

    // run again
    expect(() => {
      runMigrations(db2, { migrationsDir: fakeMigrationsDir });
    }).toThrowError(/MIGRATION_TAMPERED/);

    db2.close();
  });

  it('T3: opening db through normal db.js path results in user_version >= 1', () => {
    // The test harness isolates DB using DATABASE_DIR
    const dbModule = require('../db.js');
    const appDb = dbModule.db;

    const version = appDb.pragma('user_version', { simple: true });
    expect(version).toBe(4);

    const count = appDb.prepare('SELECT COUNT(*) as c FROM _migrations').get().c;
    expect(count).toBeGreaterThanOrEqual(4);
  });

  it('T4: integrity_check ok on fresh migrated DB', () => {
    const dbModule = require('../db.js');
    const appDb = dbModule.db;
    const integrity = appDb.pragma('integrity_check', { simple: true });
    expect(integrity).toBe('ok');
  });
});
