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

  it('T1: fresh temp DB file + runMigrations -> user_version === latest, idempotent', () => {
    const dbPath = path.join(tempDir, 't1.sqlite');
    const db = new Database(dbPath);
    const migrationsDir = path.join(__dirname, '..', 'migrations');
    const expectedVersion = Math.max(
      ...fs
        .readdirSync(migrationsDir)
        .filter(f => f.endsWith('.sql'))
        .map(f => parseInt(f.match(/^(\d+)_/)?.[1] || '0', 10))
    );
    runMigrations(db, { migrationsDir });

    const getVersion = db.prepare('PRAGMA user_version');
    const finalVersion = getVersion.get().user_version;
    expect(finalVersion).toBe(expectedVersion);
    db.close();
  });

  it('runs all migrations in order', () => {
    const dbPath = path.join(tempDir, 't1-order.sqlite');
    const db = new Database(dbPath);
    const migrationsDir = path.join(__dirname, '..', 'migrations');
    const expectedFiles = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql'));
    const expectedCount = expectedFiles.length;
    const expectedVersion = Math.max(
      ...expectedFiles.map(f => parseInt(f.match(/^(\d+)_/)?.[1] || '0', 10))
    );
    runMigrations(db, { migrationsDir });
    let versionRes = db.pragma('user_version', { simple: true });
    const version = versionRes?.user_version ?? versionRes;
    expect(version).toBe(expectedVersion);

    const row = db.prepare('SELECT * FROM _migrations WHERE name = ?').get('0001_baseline.sql');
    expect(row).toBeDefined();

    const countRes = db.prepare('SELECT COUNT(*) as c FROM _migrations').get();
    const count = countRes?.c ?? countRes;
    expect(count).toBe(expectedCount);

    // Second run should be idempotent
    runMigrations(db, { migrationsDir });
    const count2 = db.prepare('SELECT COUNT(*) as c FROM _migrations').get().c;
    expect(count2).toBe(expectedCount);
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
    const migrationsDir = path.join(__dirname, '..', 'migrations');
    const expectedFiles = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql'));
    const expectedCount = expectedFiles.length;
    const expectedVersion = Math.max(
      ...expectedFiles.map(f => parseInt(f.match(/^(\d+)_/)?.[1] || '0', 10))
    );

    let versionRes2 = appDb.pragma('user_version', { simple: true });
    const version = versionRes2?.user_version ?? versionRes2;
    expect(version).toBe(expectedVersion);

    const count = appDb.prepare('SELECT COUNT(*) as c FROM _migrations').get().c;
    expect(count).toBe(expectedCount);
  });

  it('T4: integrity_check ok on fresh migrated DB', () => {
    const dbModule = require('../db.js');
    const appDb = dbModule.db;
    const integrityRes = appDb.pragma('integrity_check', { simple: true });
    const integrity = integrityRes?.integrity_check ?? integrityRes;
    expect(integrity).toBe('ok');
  });
});
