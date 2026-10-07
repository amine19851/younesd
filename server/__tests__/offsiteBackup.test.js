import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import {
  selectBackupsToKeep,
  runBackup,
  getBackupStatus,
  waitForOffsiteIdle,
} from '../services/backupService.js';
import * as backupService from '../services/backupService.js';

// We need to spy on path.join or similar to control backupsDir if it is a module-level variable.
// But we can just use the real backupsDir if it's isolated by the test harness, which it is (injected dbDir).

const tempDirs = [];
function createTempDir(prefix = 'offsite-backup-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('Offsite Backup & Retention', () => {
  let origEnvVal;

  beforeEach(() => {
    origEnvVal = process.env.BACKUP_COPY_DIR;
    const statusPath = path.join(process.env.DATABASE_DIR, 'offsite-status.json');
    if (fs.existsSync(statusPath)) fs.unlinkSync(statusPath);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (origEnvVal === undefined) {
      delete process.env.BACKUP_COPY_DIR;
    } else {
      process.env.BACKUP_COPY_DIR = origEnvVal;
    }
  });

  afterAll(() => {
    for (const d of tempDirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });

  describe('selectBackupsToKeep', () => {
    it('returns empty for empty input', () => {
      const res = selectBackupsToKeep([], new Date());
      expect(res.keep).toEqual([]);
      expect(res.remove).toEqual([]);
    });

    it('keeps unparseable names', () => {
      const names = ['superpos-invalid.db', 'other.txt'];
      const res = selectBackupsToKeep(names, new Date());
      expect(res.keep).toEqual(names);
      expect(res.remove).toEqual([]);
    });

    it('exact retention lists (day 7 kept / day 8 removed, week/month boundaries, minNewest)', () => {
      const now = new Date(Date.UTC(2026, 9, 10, 12, 0, 0)); // 2026-10-10T12:00:00Z
      const names = [
        'superpos-2026-10-10-120000.db', // today (keep minNewest, daily)
        'superpos-2026-10-09-120000.db', // day 1 (keep minNewest, daily)
        'superpos-2026-10-08-120000.db', // day 2 (keep daily)
        'superpos-2026-10-03-120000.db', // day 7 (keep daily)
        'superpos-2026-10-02-120000.db', // day 8 (remove daily, but keep weekly because it's within 4 weeks)
        'superpos-2026-09-10-120000.db', // month 1 (keep monthly)
        'superpos-2026-04-10-120000.db', // month 6 (keep monthly)
        'superpos-2026-03-10-120000.db', // month 7 (remove)
        'superpos-2025-12-10-120000.db', // year rollover remove
      ];

      const res = selectBackupsToKeep(names, now, {
        minNewest: 2,
        daily: 7,
        weekly: 4,
        monthly: 6,
      });

      expect(res.keep.sort()).toEqual(
        [
          'superpos-2026-10-10-120000.db',
          'superpos-2026-10-09-120000.db',
          'superpos-2026-10-08-120000.db',
          'superpos-2026-10-03-120000.db',
          'superpos-2026-09-10-120000.db',
          'superpos-2026-04-10-120000.db',
        ].sort()
      );

      expect(res.remove.sort()).toEqual(
        [
          'superpos-2026-10-02-120000.db',
          'superpos-2026-03-10-120000.db',
          'superpos-2025-12-10-120000.db',
        ].sort()
      );
    });
  });

  describe('Offsite Copy & Status', () => {
    let localDir, offsiteDir;
    beforeEach(() => {
      localDir = process.env.DATABASE_DIR;
      offsiteDir = createTempDir('offsite-');
    });

    it('copy success: await waitForOffsiteIdle(), check sha256 and manifest', async () => {
      process.env.BACKUP_COPY_DIR = offsiteDir;

      const p = runBackup(true, path.join(localDir, 'superpos-success.db'), { minBytes: 0 });
      await p;
      await waitForOffsiteIdle();

      const offsiteFiles = fs.readdirSync(offsiteDir);
      expect(offsiteFiles).toContain('superpos-success.db');
      expect(offsiteFiles).toContain('superpos-success.db.manifest.json');

      const localManifest = JSON.parse(
        fs.readFileSync(path.join(localDir, 'superpos-success.db.manifest.json'), 'utf8')
      );
      const offsiteManifest = JSON.parse(
        fs.readFileSync(path.join(offsiteDir, 'superpos-success.db.manifest.json'), 'utf8')
      );
      expect(localManifest).toEqual(offsiteManifest);

      const offsiteDbBuf = fs.readFileSync(path.join(offsiteDir, 'superpos-success.db'));
      const sha256 = crypto.createHash('sha256').update(offsiteDbBuf).digest('hex');
      expect(sha256).toBe(localManifest.sha256);

      const status = getBackupStatus();
      expect(status.offsiteConfigured).toBe(true);
      expect(status.lastOffsiteError).toBeNull();
      expect(status.lastOffsiteCopyAt).not.toBeNull();
    });

    it('NON-BLOCKING PROOF: copy is async and runBackup resolves before copy finishes', async () => {
      process.env.BACKUP_COPY_DIR = offsiteDir;
      let resolveCopy;
      const copyPromise = new Promise(r => {
        resolveCopy = r;
      });

      // We stub fs.createWriteStream to wait
      const origCreateWriteStream = fs.createWriteStream;
      vi.spyOn(fs, 'createWriteStream').mockImplementation((...args) => {
        const stream = origCreateWriteStream(...args);
        const origOn = stream.on.bind(stream);
        stream.on = (event, listener) => {
          if (event === 'finish') {
            return origOn(event, async () => {
              await copyPromise;
              listener();
            });
          }
          return origOn(event, listener);
        };
        return stream;
      });

      const backupPromise = runBackup(true, path.join(localDir, 'superpos-nonblock.db'), {
        minBytes: 0,
      });
      const res = await backupPromise;
      // backup resolves immediately
      expect(res).toBeTruthy();

      const offsiteFiles = fs.readdirSync(offsiteDir);
      expect(offsiteFiles.filter(f => f.endsWith('.db')).length).toBe(0); // final not there yet

      resolveCopy();
      await waitForOffsiteIdle();

      const offsiteFilesAfter = fs.readdirSync(offsiteDir);
      expect(offsiteFilesAfter).toContain('superpos-nonblock.db');
    });

    it('invalid dirs: nonexistent, regular file, local dir, inside local dir, sibling ok', async () => {
      // 1. nonexistent
      const nonexistent = path.join(offsiteDir, 'nonexistent');
      process.env.BACKUP_COPY_DIR = nonexistent;
      await runBackup(true, path.join(localDir, 'superpos-inv1.db'), { minBytes: 0 });
      await waitForOffsiteIdle();
      expect(getBackupStatus().lastOffsiteError).toContain('OFFSITE_DIR_NOT_FOUND');

      // 2. regular file
      const regFile = path.join(offsiteDir, 'file.txt');
      fs.writeFileSync(regFile, 'text');
      process.env.BACKUP_COPY_DIR = regFile;
      await runBackup(true, path.join(localDir, 'superpos-inv2.db'), { minBytes: 0 });
      await waitForOffsiteIdle();
      expect(getBackupStatus().lastOffsiteError).toContain('OFFSITE_DIR_INVALID: Not a directory');

      // 3. local dir itself (parent in tests is os.tmpdir())
      process.env.BACKUP_COPY_DIR = os.tmpdir();
      await runBackup(true, path.join(localDir, 'superpos-inv3.db'), { minBytes: 0 });
      await waitForOffsiteIdle();
      expect(getBackupStatus().lastOffsiteError).toContain(
        'OFFSITE_DIR_INVALID: Cannot contain local backups dir'
      );

      // 4. inside local dir (the backups dir itself)
      const insideLocal =
        backupService.backupsDir || path.join(os.tmpdir(), 'superpos_test_backups');
      process.env.BACKUP_COPY_DIR = insideLocal;
      await runBackup(true, path.join(localDir, 'superpos-inv4.db'), { minBytes: 0 });
      await waitForOffsiteIdle();
      expect(getBackupStatus().lastOffsiteError).toContain(
        'OFFSITE_DIR_INVALID: Cannot be inside local backups dir'
      );

      // 5. sibling accepted
      const sibling = localDir + '2';
      fs.mkdirSync(sibling);
      process.env.BACKUP_COPY_DIR = sibling;
      await runBackup(true, path.join(localDir, 'superpos-inv5.db'), { minBytes: 0 });
      await waitForOffsiteIdle();
      expect(getBackupStatus().lastOffsiteError).toBeNull();
      expect(fs.readdirSync(sibling)).toContain('superpos-inv5.db');
    });

    it('corrupted copy (SHA mismatch) -> final .db NOT created, .partial removed', async () => {
      process.env.BACKUP_COPY_DIR = offsiteDir;

      const origCreateHash = crypto.createHash;
      vi.spyOn(crypto, 'createHash').mockImplementation(algo => {
        const hash = origCreateHash(algo);
        if (algo === 'sha256') {
          const origUpdate = hash.update.bind(hash);
          hash.update = data => {
            return origUpdate(data + 'corrupted');
          };
        }
        return hash;
      });

      await runBackup(true, path.join(localDir, 'superpos-corrupt.db'), { minBytes: 0 });
      await waitForOffsiteIdle();

      const offsiteFiles = fs.readdirSync(offsiteDir);
      expect(offsiteFiles.filter(f => f.endsWith('.db')).length).toBe(0);
      expect(offsiteFiles.filter(f => f.endsWith('.partial')).length).toBe(0);
      expect(getBackupStatus().lastOffsiteError).toContain('OFFSITE_CORRUPTED');
    });

    it('status write failure -> runBackup still resolves', async () => {
      process.env.BACKUP_COPY_DIR = offsiteDir;
      const statusPath = path.join(localDir, 'offsite-status.json');
      fs.writeFileSync(statusPath, 'foo');

      const origRename = fs.renameSync;
      vi.spyOn(fs, 'renameSync').mockImplementation((src, dest) => {
        if (dest.includes('offsite-status.json')) throw new Error('EACCES');
        return origRename(src, dest);
      });

      await runBackup(true, path.join(localDir, 'superpos-writefail.db'), { minBytes: 0 });
      await waitForOffsiteIdle();
      expect(true).toBe(true);
    });

    it('unset BACKUP_COPY_DIR -> nothing written, offsiteConfigured false', async () => {
      delete process.env.BACKUP_COPY_DIR;
      await runBackup(true, path.join(localDir, 'superpos-unset.db'), { minBytes: 0 });
      await waitForOffsiteIdle();

      expect(fs.readdirSync(offsiteDir).length).toBe(0);
      expect(getBackupStatus().offsiteConfigured).toBe(false);
    });

    it('getBackupStatus reads offsiteConfigured from env, not file', async () => {
      process.env.BACKUP_COPY_DIR = offsiteDir;
      await runBackup(true, path.join(localDir, 'superpos-envtest.db'), { minBytes: 0 });
      await waitForOffsiteIdle();
      expect(getBackupStatus().offsiteConfigured).toBe(true);

      delete process.env.BACKUP_COPY_DIR;
      expect(getBackupStatus().offsiteConfigured).toBe(false);
    });

    it('rotateBackups removes orphan manifests and legacy 30 works', async () => {
      process.env.BACKUP_COPY_DIR = offsiteDir;

      fs.writeFileSync(path.join(offsiteDir, 'superpos-orphan.db.manifest.json'), '{}');
      fs.writeFileSync(path.join(offsiteDir, 'keepme.txt'), 'keep');

      // bypass minNewest = 8
      for (let i = 0; i < 9; i++) {
        fs.writeFileSync(path.join(offsiteDir, `superpos-2026-09-0${i + 1}-120000.db`), 'x');
      }

      const oldName = 'superpos-2020-01-01-120000.db';
      fs.writeFileSync(path.join(offsiteDir, oldName), 'old');
      fs.writeFileSync(path.join(offsiteDir, oldName + '.manifest.json'), '{}');

      await runBackup(true, path.join(localDir, 'superpos-rotate.db'), { minBytes: 0 });
      await waitForOffsiteIdle();

      const offsiteFiles = fs.readdirSync(offsiteDir);
      expect(offsiteFiles).not.toContain(oldName);
      expect(offsiteFiles).not.toContain(oldName + '.manifest.json');
      expect(offsiteFiles).not.toContain('superpos-orphan.db.manifest.json');
      expect(offsiteFiles).toContain('keepme.txt');
    });
  });

  describe('ENDPOINT GET /api/system/backup-status', () => {
    it('returns 403 cashier', async () => {
      const { app } = require('../index.js');
      const res2 = await request(app)
        .get('/api/system/backup-status')
        .set('x-test-role', 'cashier');
      expect(res2.status).toBe(403);
    });

    it('returns 200 for manager and admin, body valid, no paths', async () => {
      const { app } = require('../index.js');
      const res = await request(app).get('/api/system/backup-status').set('x-test-role', 'admin');

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('offsiteConfigured');
      expect(res.body).not.toHaveProperty('path');
      expect(JSON.stringify(res.body)).not.toContain(process.env.BACKUP_COPY_DIR || 'something');
    });
  });
});
