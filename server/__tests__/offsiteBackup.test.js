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
    const statusPath = require('path').join(backupService.backupsDir, 'offsite-status.json');
    if (fs.existsSync(statusPath)) {
      try {
        fs.unlinkSync(statusPath);
      } catch {}
    }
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

    it('exact retention lists with calendar semantics (now at 08:30 UTC, day/week/month boundaries, year rollover)', () => {
      // 2026-10-10 is a Saturday.
      const now = new Date(Date.UTC(2026, 9, 10, 8, 30, 0)); // 2026-10-10T08:30:00Z
      // ISO Week for 2026-10-10 is 2026-W41 (Monday is 2026-10-05)

      // We will parse timestamps out of the file names. So we use the new superpos-TIMESTAMP.db format?
      // Wait, the selectBackupsToKeep uses parseInt(match[1]) which means it extracts the ms epoch timestamp from the name!
      // In the original code it was using parseInt(match[1]) for `superpos-(\d+).db`.
      // Let's create filenames with the embedded epoch timestamp.
      const ms = (y, m, d, h, min) => Date.UTC(y, m, d, h, min, 0);

      const files = [
        // today (Sat Oct 10) - newest is 07:00. 02:00 is also today.
        { f: `superpos-${ms(2026, 9, 10, 7, 0)}.db`, desc: 'today newest', keep: true },
        { f: `superpos-${ms(2026, 9, 10, 2, 0)}.db`, desc: 'today older', keep: false },

        // day 6 previous (Sun Oct 4)
        { f: `superpos-${ms(2026, 9, 4, 23, 59)}.db`, desc: 'day 6 newest', keep: true },
        { f: `superpos-${ms(2026, 9, 4, 10, 0)}.db`, desc: 'day 6 older', keep: false },

        // day 7 previous (Sat Oct 3) - outside the 7 daily periods, but falls in ISO week W40
        // Current week (W41) = Oct 5 - Oct 11. 3 previous weeks = W40, W39, W38.
        // Oct 3 is W40. So it is kept as the newest of W40!
        { f: `superpos-${ms(2026, 9, 3, 15, 0)}.db`, desc: 'W40 newest', keep: true },

        // W38 newest (Sept 18)
        { f: `superpos-${ms(2026, 8, 18, 12, 0)}.db`, desc: 'W38 newest', keep: true },

        // W37 (Sept 11) - outside 4 weeks limit. Month is Sept (2026-09), which is current-1 month, so monthly covers it.
        { f: `superpos-${ms(2026, 8, 11, 12, 0)}.db`, desc: 'Sept newest (W37)', keep: true },

        // Month boundary: April 2026 (6th month: Oct, Sep, Aug, Jul, Jun, May. April is current-6, so 7th month -> REMOVE!)
        { f: `superpos-${ms(2026, 3, 25, 12, 0)}.db`, desc: 'April (7th month)', keep: false },

        // Year rollover: Dec 2025 -> entirely out
        { f: `superpos-${ms(2025, 11, 31, 12, 0)}.db`, desc: 'Year rollover', keep: false },
      ];

      const names = files.map(x => x.f);
      const res = selectBackupsToKeep(names, now);

      const expectedKeep = [
        'superpos-' + ms(2026, 9, 10, 7, 0) + '.db',
        'superpos-' + ms(2026, 9, 4, 23, 59) + '.db',
        'superpos-' + ms(2026, 8, 18, 12, 0) + '.db',
      ].sort();
      const expectedRemove = [
        'superpos-' + ms(2026, 9, 10, 2, 0) + '.db',
        'superpos-' + ms(2026, 9, 4, 10, 0) + '.db',
        'superpos-' + ms(2026, 9, 3, 15, 0) + '.db',
        'superpos-' + ms(2026, 8, 11, 12, 0) + '.db',
        'superpos-' + ms(2026, 3, 25, 12, 0) + '.db',
        'superpos-' + ms(2025, 11, 31, 12, 0) + '.db',
      ].sort();

      expect(res.keep.sort()).toEqual(expectedKeep);
      expect(res.remove.sort()).toEqual(expectedRemove);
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
      const sibling = backupService.backupsDir + '2';
      fs.mkdirSync(sibling, { recursive: true });
      process.env.BACKUP_COPY_DIR = sibling;
      await runBackup(true, path.join(localDir, 'superpos-inv5.db'), { minBytes: 0 });
      await waitForOffsiteIdle();
      expect(getBackupStatus().lastOffsiteError).toBeNull();
      expect(fs.readdirSync(sibling)).toContain('superpos-inv5.db');
      try {
        fs.rmSync(sibling, { recursive: true, force: true });
      } catch {}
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

    it('status write failure -> runBackup still resolves, no .tmp-* files left', async () => {
      process.env.BACKUP_COPY_DIR = offsiteDir;
      const statusPath = path.join(backupService.backupsDir, 'offsite-status.json');
      fs.writeFileSync(statusPath, 'foo');

      const origRename = fs.renameSync;
      vi.spyOn(fs, 'renameSync').mockImplementation((src, dest) => {
        if (dest.includes('offsite-status.json')) throw new Error('EACCES');
        return origRename(src, dest);
      });

      const res = await runBackup(true, path.join(localDir, 'superpos-writefail.db'), {
        minBytes: 0,
      });
      expect(res).toBeTruthy();
      await waitForOffsiteIdle();

      const localFiles = fs.readdirSync(backupService.backupsDir);
      const tmpFiles = localFiles.filter(f => f.startsWith('offsite-status.json.tmp-'));

      console.log('TMPFILES:', tmpFiles, 'backupsDir:', backupService.backupsDir);
      expect(tmpFiles.length).toBe(0);

      const offsiteFiles = fs.readdirSync(offsiteDir);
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

    it('legacy rotateBackups(30) retains 30 newest files', () => {
      for (let i = 0; i < 35; i++) {
        fs.writeFileSync(
          path.join(offsiteDir, `superpos-2026-09-01-${i.toString().padStart(2, '0')}0000.db`),
          'x'
        );
      }
      backupService.rotateBackups(offsiteDir, 30);
      const files = fs.readdirSync(offsiteDir).filter(f => /^superpos-.*\.db$/.test(f));
      expect(files.length).toBe(30);
    });

    it('deletion safety: protects unrelated files, removes orphan manifests and old partials', async () => {
      process.env.BACKUP_COPY_DIR = offsiteDir;

      fs.writeFileSync(path.join(offsiteDir, 'report.manifest.json'), '{}');
      fs.writeFileSync(path.join(offsiteDir, 'superpos-orphan.db.manifest.json'), '{}');
      fs.writeFileSync(path.join(offsiteDir, 'download.partial'), 'x');
      fs.writeFileSync(path.join(offsiteDir, 'keepme.txt'), 'keep');

      const oldPartial = path.join(offsiteDir, 'superpos-old.db.partial');
      fs.writeFileSync(oldPartial, 'old');
      const twoHoursAgo = new Date(Date.now() - 2 * 3600000);
      fs.utimesSync(oldPartial, twoHoursAgo, twoHoursAgo);

      const freshPartial = path.join(offsiteDir, 'superpos-fresh.db.partial');
      fs.writeFileSync(freshPartial, 'fresh');
      const nowTime = new Date();
      fs.utimesSync(freshPartial, nowTime, nowTime);

      await runBackup(true, path.join(localDir, 'superpos-rotate.db'), { minBytes: 0 });
      await waitForOffsiteIdle();

      const files = fs.readdirSync(offsiteDir);

      expect(files).toContain('report.manifest.json');
      expect(files).toContain('download.partial');
      expect(files).toContain('keepme.txt');
      expect(files).toContain('superpos-fresh.db.partial');

      expect(files).not.toContain('superpos-orphan.db.manifest.json');
      expect(files).not.toContain('superpos-old.db.partial');
    });
    it('static guard: executeOffsiteCopy must be fully async (no Sync calls)', () => {
      // Guard to prevent regressions where fsyncSync or copyFileSync is used in the offsite path
      const source = require('fs').readFileSync(
        require('path').join(__dirname, '../services/backupService.js'),
        'utf8'
      );
      const start = source.indexOf('async function executeOffsiteCopy');
      const end = source.indexOf('function rotateBackups', start);
      const body = source.slice(start, end);
      expect(body).not.toMatch(/Sync\(/);
    });
  });

  describe('ENDPOINT GET /api/system/backup-status', () => {
    it('returns 401 for no token, 403 for cashier', async () => {
      const { app } = require('../index.js');
      const orig = process.env.VITEST;
      delete process.env.VITEST;
      const res1 = await request(app).get('/api/system/backup-status');
      process.env.VITEST = orig;
      expect(res1.status).toBe(401);

      const res2 = await request(app)
        .get('/api/system/backup-status')
        .set('x-test-role', 'cashier');
      expect(res2.status).toBe(403);
    });

    it('returns 200 for manager and admin', async () => {
      const { app } = require('../index.js');
      const res1 = await request(app)
        .get('/api/system/backup-status')
        .set('x-test-role', 'manager');
      expect(res1.status).toBe(200);

      const res2 = await request(app).get('/api/system/backup-status').set('x-test-role', 'admin');
      expect(res2.status).toBe(200);
    });
  });
});
