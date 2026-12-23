// @vitest-environment node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findSensitiveFilesForMerge } from '../pre-merge-checklist.mjs';
import {
  collectServerDevPackages,
  createProdFilesList,
  extractFilesEntriesFromBuilderYml,
} from '../build-desktop-win.mjs';
import { scanForPayloadPollution } from '../smoke-packaged-desktop.mjs';
import { validateMigrationsDirectory } from '../guard-migrations.mjs';
import { applySnapshotToState, collectMeasuredRepoSnapshot } from '../sync-state.mjs';

const ROOT_DIR = path.resolve(__dirname, '../..');

describe('Wave 5 (P1-GOV-01 + P2-PKG-01): Governance, CI guards, Sync map & Clean Packaging', () => {
  const tempDirs: string[] = [];

  function makeTempDir(prefix: string) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const d = tempDirs.pop();
      if (d && fs.existsSync(d)) {
        try {
          fs.rmSync(d, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
    }
  });

  it('pre-merge-checklist classifies protected governance, migration, auth and financial paths', () => {
    const mixed = findSensitiveFilesForMerge([
      'src/modules/Sales/POS/index.tsx',
      '.github/workflows/ci.yml',
      '.husky/pre-commit',
      'scripts/guard-git.mjs',
      'server/migrations/0047_future.sql',
      'server/routes/treasuryRoutes.js',
      'server/middleware/auth.js',
      'server/middleware/lockDateGuard.js',
    ]);

    expect(mixed.governance).toEqual([
      '.github/workflows/ci.yml',
      '.husky/pre-commit',
      'scripts/guard-git.mjs',
    ]);
    expect(mixed.sensitive).toEqual([
      '.github/workflows/ci.yml',
      '.husky/pre-commit',
      'scripts/guard-git.mjs',
      'server/migrations/0047_future.sql',
      'server/routes/treasuryRoutes.js',
      'server/middleware/auth.js',
      'server/middleware/lockDateGuard.js',
    ]);

    const benign = findSensitiveFilesForMerge(['src/App.tsx', 'PROJECT_REFERENCE/SYNC_MAP.md']);
    expect(benign.sensitive).toEqual([]);
    expect(benign.governance).toEqual([]);
  });

  it('build-desktop-win excludes vitest/supertest/socket.io-client without dropping production deps', () => {
    const devPackages = collectServerDevPackages(
      path.join(ROOT_DIR, 'server', 'package-lock.json'),
      path.join(ROOT_DIR, 'server', 'package.json')
    );

    expect(devPackages).toContain('vitest');
    expect(devPackages).toContain('supertest');
    expect(devPackages).toContain('socket.io-client');
    expect(devPackages).not.toContain('better-sqlite3');
    expect(devPackages).not.toContain('express');
    expect(devPackages).not.toContain('argon2');

    const ymlContent = fs.readFileSync(path.join(ROOT_DIR, 'electron-builder.yml'), 'utf8');
    const baseEntries = extractFilesEntriesFromBuilderYml(ymlContent);
    expect(baseEntries).toContain('dist/**/*');
    expect(baseEntries).toContain('server/**/*');

    const prodFiles = createProdFilesList(ymlContent, devPackages);
    expect(prodFiles).toContain('!server/node_modules/vitest/**');
    expect(prodFiles).toContain('!server/node_modules/supertest/**');
    expect(prodFiles).toContain('electron-main.cjs');
  });

  it('smoke-packaged-desktop scanForPayloadPollution flags vitest/supertest leaked inside server/node_modules', () => {
    const tmpRes = makeTempDir('w5-smoke-res-');
    const leakedVitest = path.join(tmpRes, 'app.asar.unpacked', 'server', 'node_modules', 'vitest');
    fs.mkdirSync(leakedVitest, { recursive: true });
    fs.writeFileSync(path.join(leakedVitest, 'package.json'), '{}');

    const violations = scanForPayloadPollution(tmpRes);
    expect(violations.some(v => v.includes('vitest'))).toBe(true);
  });

  it('guard-migrations passes on real repo and rejects new duplicate prefixes or invalid/empty files', () => {
    const realRes = validateMigrationsDirectory(path.join(ROOT_DIR, 'server', 'migrations'));
    expect(realRes.ok).toBe(true);
    expect(realRes.files.length).toBeGreaterThanOrEqual(47);

    const fakeDir = makeTempDir('w5-mig-dup-');
    fs.writeFileSync(path.join(fakeDir, '0041_first.sql'), 'SELECT 1;\n');
    fs.writeFileSync(path.join(fakeDir, '0041_second.sql'), 'SELECT 2;\n');
    fs.writeFileSync(path.join(fakeDir, '0042_empty.sql'), '   \n');
    fs.writeFileSync(path.join(fakeDir, 'invalid_name.sql'), 'SELECT 3;\n');

    const fakeRes = validateMigrationsDirectory(fakeDir);
    expect(fakeRes.ok).toBe(false);
    expect(fakeRes.errors.some(e => e.includes('Duplicate migration prefix 0041'))).toBe(true);
    expect(fakeRes.errors.some(e => e.includes('Migration file is empty: 0042_empty.sql'))).toBe(
      true
    );
    expect(
      fakeRes.errors.some(
        e => e.includes('Invalid migration filename') && e.includes('invalid_name.sql')
      )
    ).toBe(true);
  });

  it('PROJECT_REFERENCE/SYNC_MAP.md exists and sync-state --check passes against STATE.json', () => {
    const syncMapPath = path.join(ROOT_DIR, 'PROJECT_REFERENCE', 'SYNC_MAP.md');
    expect(fs.existsSync(syncMapPath)).toBe(true);
    const syncMapContent = fs.readFileSync(syncMapPath, 'utf8');
    expect(syncMapContent).toContain('/api/sync/products');
    expect(syncMapContent).toContain('/api/mobile/counts/:id/approve');
    expect(syncMapContent).toContain('rollbackOutboxItem');

    const snapshot = collectMeasuredRepoSnapshot(ROOT_DIR);
    expect(snapshot.syncMapExists).toBe(true);
    expect(snapshot.migratedSchemaFilesCount).toBeGreaterThanOrEqual(47);

    const statePath = path.join(ROOT_DIR, 'PROJECT_REFERENCE', 'STATE.json');
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const next = applySnapshotToState(state, snapshot);
    const blockersById = Object.fromEntries(
      (next.blockers || []).map((b: { id: string }) => [b.id, b])
    );
    expect(blockersById['GUARD-UNTESTED-01'].status).toBe('FIXED_ON_MAIN');
    expect(blockersById['SYNC-MAP-MISSING-01'].status).toBe('FIXED_ON_MAIN');

    const checkRun = spawnSync(
      process.execPath,
      [path.join(ROOT_DIR, 'scripts', 'sync-state.mjs'), '--check'],
      { cwd: ROOT_DIR, encoding: 'utf8' }
    );
    expect(checkRun.status).toBe(0);
  });

  it('governance, workflow, .gitignore and dead electron-updater invariants hold', () => {
    const prGuard = fs.readFileSync(
      path.join(ROOT_DIR, '.github', 'workflows', 'pr-guard.yml'),
      'utf8'
    );
    expect(prGuard).toContain('".husky/"*');
    expect(prGuard).toContain('"scripts/guard-"*');
    expect(prGuard).toContain('\\.(skip|only)[[:space:]]*\\(');

    const sentinel = fs.readFileSync(
      path.join(ROOT_DIR, '.github', 'workflows', 'sentinel.yml'),
      'utf8'
    );
    const secretMatch = sentinel.match(/JWT_SECRET:\s*['"]([^'"]+)['"]/);
    expect(secretMatch).not.toBeNull();
    expect(secretMatch![1].length).toBeGreaterThanOrEqual(32);

    const gitignore = fs.readFileSync(path.join(ROOT_DIR, '.gitignore'), 'utf8');
    expect(gitignore).toContain('!scripts/guard-no-floats.mjs');
    expect(gitignore).toContain('!scripts/prepush-fast.mjs');
    expect(gitignore).toContain('!scripts/guard-migrations.mjs');
    expect(gitignore).toContain('!scripts/build-desktop-win.mjs');
    expect(gitignore).toContain('!scripts/sync-state.mjs');
    expect(gitignore).toContain('!scripts/mobile-audit-gate.mjs');

    const electronMain = fs.readFileSync(path.join(ROOT_DIR, 'electron-main.cjs'), 'utf8');
    expect(electronMain).not.toContain("require('electron-updater')");
    expect(electronMain).toContain('ELECTRON_UPDATER_NOT_INSTALLED');
  });
});
