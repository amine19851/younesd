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
  it('backupsDir keeps main behaviour in test env', () => {
    const backupService = require('../services/backupService.js');
    expect(backupService.backupsDir).toBe(path.join(os.tmpdir(), 'superpos_test_backups'));
    expect(backupService.backupsDir).not.toBe(process.env.DATABASE_DIR);
  });

  let origEnvVal;

  beforeEach(() => {
    origEnvVal = process.env.BACKUP_COPY_DIR;
    const statusPath = path.join(backupService.backupsDir, 'offsite-status.json');
    if (fs.existsSync(statusPath)) {
      try {
        fs.unlinkSync(statusPath);
      } catch {
        /* ignore */
      }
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

    it('exact retention lists with calendar semantics (a) minNewest: 1', () => {
      const now = new Date(Date.UTC(2026, 9, 10, 8, 30, 0));
      const A = 'superpos-2026-10-10-070000.db';
      const B = 'superpos-2026-10-10-020000.db';
      const C = 'superpos-2026-10-04-235900.db';
      const D = 'superpos-2026-10-04-100000.db';
      const E = 'superpos-2026-10-03-150000.db';
      const F = 'superpos-2026-09-18-120000.db';
      const G = 'superpos-2026-09-11-120000.db';
      const H = 'superpos-2026-05-25-120000.db';
      const I = 'superpos-2026-04-25-120000.db';
      const J = 'superpos-2025-12-31-120000.db';

      const files = [A, B, C, D, E, F, G, H, I, J];
      const res = backupService.selectBackupsToKeep(files, now, { minNewest: 1 });

      // A newest + today
      // C newest of Sun 10-04 = 7th calendar day AND newest of week of 09-28
      // D/E not newest of any bucket
      // F newest of week of 09-14 and of September
      // G same month/week bucket already taken
      // H newest of May = 6th month
      // I is the 7th month
      // J older
      expect(res.keep).toEqual([A, C, F, H]);
      expect(res.remove).toEqual([B, D, E, G, I, J]);
    });

    it('exact retention lists (b) default options: ten files at 10-min steps', () => {
      const now = new Date(Date.UTC(2026, 9, 10, 8, 30, 0));
      const files = [
        'superpos-2026-10-10-082000.db',
        'superpos-2026-10-10-081000.db',
        'superpos-2026-10-10-080000.db',
        'superpos-2026-10-10-075000.db',
        'superpos-2026-10-10-074000.db',
        'superpos-2026-10-10-073000.db',
        'superpos-2026-10-10-072000.db',
        'superpos-2026-10-10-071000.db',
        'superpos-2026-10-10-070000.db',
        'superpos-2026-10-10-065000.db',
      ];
      const res = backupService.selectBackupsToKeep(files, now);
      expect(res.keep).toEqual(files.slice(0, 8));
      expect(res.remove).toEqual(files.slice(8, 10));
    });

    it('exact retention lists (c) future-dated, unparseable, empty input', () => {
      const now = new Date(Date.UTC(2026, 9, 10, 8, 30, 0));
      const files = [
        'superpos-2026-10-11-100000.db',
        'superpos-invalid.db',
        'other.txt',
        'superpos-1791039600000.db',
      ];
      const res = backupService.selectBackupsToKeep(files, now);
      expect(res.keep).toEqual(files);
      expect(res.remove).toEqual([]);

      const emptyRes = backupService.selectBackupsToKeep([], now);
      expect(emptyRes.keep).toEqual([]);
      expect(emptyRes.remove).toEqual([]);
    });

    it('exact retention lists (d) INTEGRATION GUARD', () => {
      const tempDir = createTempDir('superpos-test-guard-');
      const realNow = new Date();
      const files = [];
      for (let i = 0; i < 12; i++) {
        const d = new Date(realNow.getTime() - i * 4 * 60 * 60 * 1000);
        const y = d.getUTCFullYear();
        const m = String(d.getUTCMonth() + 1).padStart(2, '0');
        const day = String(d.getUTCDate()).padStart(2, '0');
        const h = String(d.getUTCHours()).padStart(2, '0');
        const min = String(d.getUTCMinutes()).padStart(2, '0');
        const s = String(d.getUTCSeconds()).padStart(2, '0');
        const name = `superpos-${y}-${m}-${day}-${h}${min}${s}.db`;
        fs.writeFileSync(path.join(tempDir, name), 'data');
        files.push(name);
      }
      fs.writeFileSync(path.join(tempDir, 'notes.txt'), 'notes');
      fs.writeFileSync(path.join(tempDir, 'superpos-invalid.db'), 'invalid');

      backupService.rotateBackups(tempDir);

      const remaining = fs.readdirSync(tempDir);
      const newest8 = files.slice(0, 8);
      for (const f of newest8) {
        expect(remaining).toContain(f);
      }
      expect(remaining).toContain('notes.txt');
      expect(remaining).toContain('superpos-invalid.db');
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

      expect(fs.readdirSync(offsiteDir)).toContain('superpos-success.db');
      expect(fs.readdirSync(offsiteDir)).toContain('superpos-success.db.manifest.json');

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

      expect(fs.readdirSync(offsiteDir).filter(f => f.endsWith('.db')).length).toBe(0); // final not there yet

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
      const st = getBackupStatus();
      expect(
        st.lastOffsiteError,
        `Expected OFFSITE_DIR_NOT_FOUND, got STATUS: ${JSON.stringify(st)}`
      ).toContain('OFFSITE_DIR_NOT_FOUND');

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
      } catch {
        /* ignore */
      }
    });

    it('corrupted copy (SHA mismatch) -> final .db NOT created, .partial removed', async () => {
      process.env.BACKUP_COPY_DIR = offsiteDir;

      const origCreateWriteStream = fs.createWriteStream;
      vi.spyOn(fs, 'createWriteStream').mockImplementation((...args) => {
        const ws = origCreateWriteStream(...args);
        if (typeof args[0] === 'string' && args[0].endsWith('.partial')) {
          const origWrite = ws.write.bind(ws);
          let done = false;
          ws.write = (chunk, ...rest) => {
            if (!done) {
              const b = Buffer.from(chunk);
              b[0] ^= 0xff;
              done = true;
              return origWrite(b, ...rest);
            }
            return origWrite(chunk, ...rest);
          };
        }
        return ws;
      });

      await runBackup(true, path.join(localDir, 'superpos-corrupt.db'), { minBytes: 0 });
      await waitForOffsiteIdle();

      expect(fs.readdirSync(offsiteDir).filter(f => f.endsWith('.db')).length).toBe(0);
      expect(fs.readdirSync(offsiteDir).filter(f => f.endsWith('.manifest.json')).length).toBe(0);
      expect(fs.readdirSync(offsiteDir).filter(f => f.endsWith('.partial')).length).toBe(0);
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

      expect(tmpFiles.length, `Expected 0 tmpFiles, got: ${JSON.stringify(tmpFiles)}`).toBe(0);

      await waitForOffsiteIdle();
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
      const source = fs.readFileSync(path.join(__dirname, '../services/backupService.js'), 'utf8');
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
