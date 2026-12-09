import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  copyDirRecursiveAsync,
  startBackupSchedule,
  stopBackupSchedule,
} from '../services/backupService.js';

describe('Backup Async Companion Copy & Deferred Startup Schedule', () => {
  const tempDirs = [];

  afterEach(() => {
    stopBackupSchedule();
    vi.useRealTimers();
    for (const dir of tempDirs.splice(0)) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });

  it('copyDirRecursiveAsync copies nested files, skips excluded dirs, and returns copied count', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-async-copy-'));
    tempDirs.push(root);

    const srcDir = path.join(root, 'uploads');
    const excludedDir = path.join(srcDir, 'attachments');
    const nestedDir = path.join(srcDir, 'products', 'sub');
    fs.mkdirSync(excludedDir, { recursive: true });
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.writeFileSync(path.join(excludedDir, 'skip.txt'), 'skip');
    fs.writeFileSync(path.join(srcDir, 'root-img.png'), 'img1');
    fs.writeFileSync(path.join(nestedDir, 'nested-img.png'), 'img2');

    const destDir = path.join(root, 'dest-uploads');
    const copiedCount = await copyDirRecursiveAsync(srcDir, destDir, new Set(['attachments']));

    expect(copiedCount).toBe(2);
    expect(fs.existsSync(path.join(destDir, 'root-img.png'))).toBe(true);
    expect(fs.existsSync(path.join(destDir, 'products', 'sub', 'nested-img.png'))).toBe(true);
    expect(fs.existsSync(path.join(destDir, 'attachments'))).toBe(false);

    // When directory only contains excluded entries, target directory must not be created unnecessarily
    const onlyExcludedSrc = path.join(root, 'only-excluded');
    fs.mkdirSync(path.join(onlyExcludedSrc, 'attachments'), { recursive: true });
    fs.writeFileSync(path.join(onlyExcludedSrc, 'attachments', 'a.txt'), 'a');
    const emptyDest = path.join(root, 'empty-dest');
    const emptyCount = await copyDirRecursiveAsync(
      onlyExcludedSrc,
      emptyDest,
      new Set(['attachments'])
    );
    expect(emptyCount).toBe(0);
    expect(fs.existsSync(emptyDest)).toBe(false);
  });

  it('startBackupSchedule defers initial backup cleanly and stopBackupSchedule cancels initial + interval timers', () => {
    vi.useFakeTimers();

    const timer = startBackupSchedule(600_000, 15_000);
    expect(timer).toBeTruthy();

    // Immediately after boot, initial backup timer is pending (1 initial timeout + 1 recurring interval)
    expect(vi.getTimerCount()).toBe(2);

    // Stopping before initialDelayMs elapses must clear BOTH timers so shutdown exits cleanly
    stopBackupSchedule();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('server/index.js defers initAutoBackupSchedule inside server.listen instead of running before listen', () => {
    const serverIndexSource = fs.readFileSync(path.resolve(__dirname, '../index.js'), 'utf8');
    const listenIdx = serverIndexSource.indexOf('server.listen(PORT, HOST');
    const callIdx = serverIndexSource.indexOf('initAutoBackupSchedule();');

    expect(listenIdx).toBeGreaterThan(-1);
    expect(callIdx).toBeGreaterThan(listenIdx);
  });
});
