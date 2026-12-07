import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  runMigrations,
  createPreMigrationSnapshot,
  prunePreMigrationSnapshots,
} from '../migrate.js';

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

  it('T5: pre-migration backup snapshot is created via VACUUM INTO before applying pending migrations on an existing DB (maxVersion > 0)', () => {
    const dbPath = path.join(tempDir, 't5-pre-mig.sqlite');
    const backupsDir = path.join(tempDir, 't5-backups');
    const migDir = path.join(tempDir, 't5-migrations');
    fs.mkdirSync(migDir, { recursive: true });
    fs.mkdirSync(backupsDir, { recursive: true });

    fs.writeFileSync(
      path.join(migDir, '0001_init.sql'),
      "CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO items (name) VALUES ('item-before-v2');"
    );

    const db5 = new Database(dbPath);
    // First boot (maxAppliedVersion === 0): should NOT create a pre-migration snapshot even with preMigrationBackup: true
    const firstRun = runMigrations(db5, {
      migrationsDir: migDir,
      preMigrationBackup: true,
      backupsDir,
    });
    expect(firstRun.appliedCount).toBe(1);
    expect(firstRun.preMigrationBackupPath).toBeNull();
    expect(fs.readdirSync(backupsDir).length).toBe(0);

    // Add migration 0002 (simulating an app update on an existing store database)
    fs.writeFileSync(
      path.join(migDir, '0002_add_col.sql'),
      "ALTER TABLE items ADD COLUMN note TEXT DEFAULT 'v2';"
    );

    const secondRun = runMigrations(db5, {
      migrationsDir: migDir,
      preMigrationBackup: true,
      backupsDir,
    });
    expect(secondRun.appliedCount).toBe(1);
    expect(secondRun.maxAppliedVersion).toBe(2);
    expect(secondRun.preMigrationBackupPath).toBeTruthy();
    expect(fs.existsSync(secondRun.preMigrationBackupPath)).toBe(true);
    expect(path.basename(secondRun.preMigrationBackupPath)).toMatch(
      /^pre-migration-v1-to-v2-.*\.db$/
    );

    // Verify snapshot integrity and that it captured the pre-v2 schema & data
    const snapDb = new Database(secondRun.preMigrationBackupPath, { readonly: true });
    const snapIntegrityRes = snapDb.pragma('integrity_check', { simple: true });
    const snapIntegrity = snapIntegrityRes?.integrity_check ?? snapIntegrityRes;
    expect(snapIntegrity).toBe('ok');
    const snapVersionRes = snapDb.pragma('user_version', { simple: true });
    const snapVersion = snapVersionRes?.user_version ?? snapVersionRes;
    expect(snapVersion).toBe(1);
    const snapRow = snapDb.prepare('SELECT * FROM items WHERE name = ?').get('item-before-v2');
    expect(snapRow).toBeDefined();
    expect(snapRow.note).toBeUndefined();
    snapDb.close();

    db5.close();
  });

  it('T6: createPreMigrationSnapshot removes leftover .partial file on error (e.g. failure during VACUUM INTO)', () => {
    const snapDir = path.join(tempDir, 't6-partial-cleanup');
    fs.mkdirSync(snapDir, { recursive: true });
    const failingDb = {
      prepare() {
        return {
          run(partialPath) {
            fs.writeFileSync(partialPath, 'incomplete-partial-data');
            throw new Error('ENOSPC: no space left on device');
          },
        };
      },
    };

    expect(() => createPreMigrationSnapshot(failingDb, 1, 2, snapDir)).toThrow(/ENOSPC/);
    const leftovers = fs.readdirSync(snapDir);
    expect(leftovers).toEqual([]);
  });

  it('T7: prunePreMigrationSnapshots keeps only latest maxSnapshots pre-migration backups', () => {
    const rotDir = path.join(tempDir, 't7-rotation');
    fs.mkdirSync(rotDir, { recursive: true });

    for (let i = 1; i <= 4; i++) {
      const f = path.join(
        rotDir,
        `pre-migration-v${i}-to-v${i + 1}-2026-12-0${i}T00-00-00-000Z.db`
      );
      fs.writeFileSync(f, `snap-${i}`);
      const t = new Date(2026, 11, i, 12, 0, 0);
      fs.utimesSync(f, t, t);
    }

    const removed = prunePreMigrationSnapshots(rotDir, 2);
    expect(removed).toBe(2);
    const remaining = fs.readdirSync(rotDir).sort();
    expect(remaining).toHaveLength(2);
    expect(remaining[0]).toContain('v3-to-v4');
    expect(remaining[1]).toContain('v4-to-v5');
  });

  it('T8: server/migrations contains valid non-empty SQL files and no unexpected duplicate numeric prefixes', () => {
    const migrationsDir = path.join(__dirname, '..', 'migrations');
    const files = fs
      .readdirSync(migrationsDir)
      .filter(f => f.endsWith('.sql'))
      .sort();
    const byPrefix = new Map();
    for (const f of files) {
      const m = f.match(/^(\d{4})_([a-z0-9_]+)\.sql$/);
      expect(m, `Invalid filename: ${f}`).not.toBeNull();
      const content = fs.readFileSync(path.join(migrationsDir, f), 'utf8').trim();
      expect(content.length, `Empty migration: ${f}`).toBeGreaterThan(0);
      const prefix = m[1];
      if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
      byPrefix.get(prefix).push(f);
    }
    for (const [prefix, list] of byPrefix.entries()) {
      if (prefix === '0040') {
        expect(list).toEqual([
          '0040_phase3_mobile_count_barcodes.sql',
          '0040_return_document_indexes.sql',
        ]);
      } else {
        expect(list, `Duplicate prefix ${prefix}`).toHaveLength(1);
      }
    }
  });
});
