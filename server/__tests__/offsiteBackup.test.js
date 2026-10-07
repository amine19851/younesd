import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { selectBackupsToKeep, runBackup, getBackupStatus } from '../services/backupService.js';

const tempDirs = [];
function createTempDir(prefix = 'offsite-backup-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('Offsite Backup & Retention', () => {
  afterEach(() => {
    vi.restoreAllMocks();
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
    });

    it('applies daily/weekly/monthly retention and minNewest', () => {
      const now = new Date('2026-10-07T12:00:00Z');
      const names = [];
      const add = d => {
        const str = d.toISOString().replace(/T/, '-').replace(/:/g, '').split('.')[0];
        names.push(`superpos-${str}.db`);
      };

      for (let i = 0; i < 10; i++) {
        add(new Date(Date.UTC(2026, 9, 7, 12 - i, 0, 0))); // Oct 7
      }

      add(new Date(Date.UTC(2026, 9, 6, 12, 0, 0))); // Oct 6
      add(new Date(Date.UTC(2026, 9, 5, 12, 0, 0))); // Oct 5
      add(new Date(Date.UTC(2026, 9, 4, 12, 0, 0))); // Oct 4

      add(new Date(Date.UTC(2026, 9, 1, 12, 0, 0))); // Oct 1
      add(new Date(Date.UTC(2026, 8, 20, 12, 0, 0))); // Sep 20
      add(new Date(Date.UTC(2026, 7, 15, 12, 0, 0))); // Aug 15
      add(new Date(Date.UTC(2026, 5, 15, 12, 0, 0))); // Jun 15, 2026

      const res = selectBackupsToKeep(names, now, {
        minNewest: 3,
        daily: 7,
        weekly: 4,
        monthly: 6,
      });

      expect(res.keep.length).toBeGreaterThan(5);
      expect(res.remove.length).toBeGreaterThan(0);

      expect(res.keep).toContain(names[0]);
      expect(res.keep).toContain(names[1]);
      expect(res.keep).toContain(names[2]);

      expect(res.keep).toContain('superpos-2026-06-15-120000.db');
      expect(res.remove).toContain(names[4]);
    });
  });

  describe('Offsite Copy & Status', () => {
    let localDir, offsiteDir, origEnv;
    beforeEach(() => {
      localDir = createTempDir('local-');
      offsiteDir = createTempDir('offsite-');
      origEnv = { ...process.env };

      const { db } = require('../db');
      try {
        db.exec('CREATE TABLE IF NOT EXISTS test (id INTEGER PRIMARY KEY)');
      } catch {
        /* ignore */
      }
    });

    afterEach(() => {
      process.env = origEnv;
    });

    it('copy success: copy exists, SHA equals manifest, status updated', async () => {
      process.env.BACKUP_COPY_DIR = offsiteDir;

      await runBackup(true, path.join(localDir, 'superpos-test1.db'));

      const offsiteFiles = fs.readdirSync(offsiteDir);
      expect(offsiteFiles).toContain('superpos-test1.db');
      expect(offsiteFiles).toContain('superpos-test1.db.manifest.json');

      const status = getBackupStatus();
      expect(status.offsiteConfigured).toBe(true);
      expect(status.lastOffsiteError).toBeNull();
      expect(status.lastOffsiteCopyAt).not.toBeNull();
    });

    it('unset BACKUP_COPY_DIR: no file written, no error', async () => {
      delete process.env.BACKUP_COPY_DIR;

      await runBackup(true, path.join(localDir, 'superpos-test2.db'));

      const offsiteFiles = fs.readdirSync(offsiteDir);
      expect(offsiteFiles.length).toBe(0);

      const status = getBackupStatus();
      expect(status.offsiteConfigured).toBe(false);
      expect(status.lastOffsiteError).toBeNull();
    });

    it('invalid dir (nonexistent): runBackup resolves, status has error, no partial left', async () => {
      const badDir = path.join(offsiteDir, 'nope');
      process.env.BACKUP_COPY_DIR = badDir;

      await runBackup(true, path.join(localDir, 'superpos-test3.db'));

      expect(fs.existsSync(badDir)).toBe(false);

      const status = getBackupStatus();
      expect(status.lastOffsiteError).toContain('OFFSITE_DIR_NOT_FOUND');
    });

    it('corrupted copy detected by SHA mismatch, final file NOT created', async () => {
      process.env.BACKUP_COPY_DIR = offsiteDir;

      const origCopy = fs.copyFileSync;
      vi.spyOn(fs, 'copyFileSync').mockImplementation((src, dest) => {
        origCopy(src, dest);
        if (dest.endsWith('.partial')) {
          fs.appendFileSync(dest, 'corrupted');
        }
      });

      await runBackup(true, path.join(localDir, 'superpos-test4.db'));

      const offsiteFiles = fs.readdirSync(offsiteDir);
      expect(offsiteFiles.filter(f => f.endsWith('.db')).length).toBe(0);
      expect(offsiteFiles.filter(f => f.endsWith('.partial')).length).toBe(0);

      const status = getBackupStatus();
      expect(status.lastOffsiteError).toContain('OFFSITE_CORRUPTED');
    });

    it('rotateBackups removes manifests with deleted .db and orphan manifests', async () => {
      process.env.BACKUP_COPY_DIR = offsiteDir;

      fs.writeFileSync(path.join(offsiteDir, 'superpos-orphan.db.manifest.json'), '{}');
      fs.writeFileSync(path.join(offsiteDir, 'keepme.txt'), 'keep');

      // Need enough files to bypass minNewest = 8
      for (let i = 0; i < 9; i++) {
        fs.writeFileSync(path.join(offsiteDir, `superpos-2026-09-0${i + 1}-000000.db`), 'x');
      }

      const oldName = 'superpos-2020-01-01-000000.db';
      fs.writeFileSync(path.join(offsiteDir, oldName), 'old');
      fs.writeFileSync(path.join(offsiteDir, oldName + '.manifest.json'), '{}');

      await runBackup(true, path.join(localDir, 'superpos-test5.db'), { minBytes: 0 });

      const offsiteFiles = fs.readdirSync(offsiteDir);

      expect(offsiteFiles).not.toContain(oldName);
      expect(offsiteFiles).not.toContain(oldName + '.manifest.json');
      expect(offsiteFiles).not.toContain('superpos-orphan.db.manifest.json');
      expect(offsiteFiles).toContain('keepme.txt');
    });
  });
});
