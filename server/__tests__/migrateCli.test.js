import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'child_process';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import os from 'os';

const migrateScript = path.resolve(__dirname, '..', 'migrate.js');
const realMigrationsDir = path.resolve(__dirname, '..', 'migrations');

describe('server/migrate.js CLI entrypoint (W0-A)', () => {
  let tempRoot;

  beforeAll(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-migrate-cli-'));
  });

  afterAll(() => {
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors on Windows
    }
  });

  it('applies all migrations onto an empty DATABASE_DIR and prints a summary report', () => {
    const dbDir = path.join(tempRoot, 'fresh-dir');
    fs.mkdirSync(dbDir, { recursive: true });

    const expectedFiles = fs.readdirSync(realMigrationsDir).filter(f => f.endsWith('.sql'));
    const expectedVersion = Math.max(
      ...expectedFiles.map(f => parseInt(f.match(/^(\d+)_/)?.[1] || '0', 10))
    );

    const run = spawnSync(process.execPath, [migrateScript], {
      env: { ...process.env, DATABASE_DIR: dbDir, NODE_ENV: 'production' },
      encoding: 'utf8',
    });

    expect(run.status).toBe(0);
    expect(run.stdout).toContain(`user_version=${expectedVersion}`);
    expect(run.stdout).toContain(`applied=${expectedFiles.length}`);

    const dbPath = path.join(dbDir, 'database.sqlite');
    expect(fs.existsSync(dbPath)).toBe(true);

    const db = new Database(dbPath, { readonly: true });
    try {
      const version = db.pragma('user_version', { simple: true });
      expect(version).toBe(expectedVersion);
      const count = db.prepare('SELECT COUNT(*) AS c FROM _migrations').get().c;
      expect(count).toBe(expectedFiles.length);
    } finally {
      db.close();
    }
  });

  it('is idempotent on repeat execution and supports --json output', () => {
    const dbDir = path.join(tempRoot, 'idempotent-dir');
    fs.mkdirSync(dbDir, { recursive: true });

    const expectedFiles = fs.readdirSync(realMigrationsDir).filter(f => f.endsWith('.sql'));
    const expectedVersion = Math.max(
      ...expectedFiles.map(f => parseInt(f.match(/^(\d+)_/)?.[1] || '0', 10))
    );

    const first = spawnSync(process.execPath, [migrateScript, '--json'], {
      env: { ...process.env, DATABASE_DIR: dbDir, NODE_ENV: 'test' },
      encoding: 'utf8',
    });
    expect(first.status).toBe(0);
    const firstPayload = JSON.parse(first.stdout.trim());
    expect(firstPayload.appliedCount).toBe(expectedFiles.length);
    expect(firstPayload.totalApplied).toBe(expectedFiles.length);
    expect(firstPayload.userVersion).toBe(expectedVersion);

    const second = spawnSync(process.execPath, [migrateScript, '--json'], {
      env: { ...process.env, DATABASE_DIR: dbDir, NODE_ENV: 'test' },
      encoding: 'utf8',
    });
    expect(second.status).toBe(0);
    const secondPayload = JSON.parse(second.stdout.trim());
    expect(secondPayload.appliedCount).toBe(0);
    expect(secondPayload.totalApplied).toBe(expectedFiles.length);
    expect(secondPayload.userVersion).toBe(expectedVersion);
  });

  it('exits non-zero when TURSO_DATABASE_URL is set or a migration is tampered', () => {
    const dbDir = path.join(tempRoot, 'fail-dir');
    fs.mkdirSync(dbDir, { recursive: true });

    const tursoRun = spawnSync(process.execPath, [migrateScript], {
      env: { ...process.env, DATABASE_DIR: dbDir, TURSO_DATABASE_URL: 'libsql://example.turso.io' },
      encoding: 'utf8',
    });
    expect(tursoRun.status).toBe(1);
    expect(tursoRun.stderr).toMatch(/TURSO_DATABASE_URL/i);

    const fakeMigDir = path.join(tempRoot, 'tamper-migrations');
    fs.mkdirSync(fakeMigDir, { recursive: true });
    const migFile = path.join(fakeMigDir, '0001_init.sql');
    fs.writeFileSync(migFile, 'CREATE TABLE cli_test (id INTEGER PRIMARY KEY);');

    const okRun = spawnSync(
      process.execPath,
      [migrateScript, '--dir', dbDir, '--migrations-dir', fakeMigDir],
      {
        env: { ...process.env, NODE_ENV: 'test' },
        encoding: 'utf8',
      }
    );
    expect(okRun.status).toBe(0);

    fs.appendFileSync(migFile, '\n-- tampered\n');
    const tamperedRun = spawnSync(
      process.execPath,
      [migrateScript, '--dir', dbDir, '--migrations-dir', fakeMigDir],
      {
        env: { ...process.env, NODE_ENV: 'test' },
        encoding: 'utf8',
      }
    );
    expect(tamperedRun.status).toBe(1);
    expect(tamperedRun.stderr).toMatch(/MIGRATION_TAMPERED/);
  });
});
