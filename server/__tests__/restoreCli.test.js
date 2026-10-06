const fs = require('fs');
const os = require('os');
const path = require('path');
const child_process = require('child_process');
const http = require('http');
const Database = require('better-sqlite3');
const crypto = require('crypto');
import { test, expect, describe, afterAll, vi } from 'vitest';

const { restoreBackup } = require('../services/backupService');
const { runRestoreCli } = require('../scripts/restore-backup');

let tempDirs = [];

function createTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-cli-test-'));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function setupDummyDB(dir, name, rows = 1) {
  const dbPath = path.join(dir, name);
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.exec('DROP TABLE IF EXISTS dummy');
  db.exec('CREATE TABLE dummy (id INTEGER PRIMARY KEY, val TEXT)');
  for (let i = 0; i < rows; i++) {
    db.prepare('INSERT INTO dummy (val) VALUES (?)').run(`row-${i}`);
  }
  db.close();
  return dbPath;
}

function createBackup(sourceDbPath, backupDestPath) {
  const db = new Database(sourceDbPath);
  db.prepare('VACUUM INTO ?').run(backupDestPath);
  db.close();
}

describe('Restore CLI', () => {
  test('T1 happy path: live DB (WAL, rows A) + backup (rows B) -> restore', async () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 2);
    const backupSource = setupDummyDB(dir, 'source.sqlite', 5);
    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(backupSource, backupDbPath);

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error('EXIT_' + code);
    });

    try {
      await runRestoreCli({
        from: backupDbPath,
        target: livePath,
        yes: true,
        skipHealthProbe: true,
      });
    } catch (e) {
      if (e.message !== 'EXIT_0') throw e;
    }

    const liveDb = new Database(livePath);
    const count = liveDb.prepare('SELECT count(*) as c FROM dummy').get().c;
    liveDb.close();
    expect(count).toBe(5);

    const files = fs.readdirSync(dir);
    const rollback = files.find(f => f.includes('rollback-') && !f.includes('rollback-wal'));
    expect(rollback).toBeTruthy();

    const rbDb = new Database(path.join(dir, rollback));
    const rbCount = rbDb.prepare('SELECT count(*) as c FROM dummy').get().c;
    rbDb.close();
    expect(rbCount).toBe(2);

    const tmpFiles = files.filter(f => f.includes('.tmp-'));
    expect(tmpFiles.length).toBe(0);

    logSpy.mockRestore();
    exitSpy.mockRestore();
  });

  test('T2 dry run: target identical before/after', async () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 2);
    const backupSource = setupDummyDB(dir, 'source.sqlite', 5);
    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(backupSource, backupDbPath);

    const statBefore = fs.statSync(livePath);
    const shaBefore = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error('EXIT_' + code);
    });

    try {
      await runRestoreCli({
        from: backupDbPath,
        target: livePath,
        yes: false,
        skipHealthProbe: true,
      });
    } catch (e) {
      if (e.message !== 'EXIT_0') throw e;
    }

    const statAfter = fs.statSync(livePath);
    const shaAfter = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');

    expect(shaAfter).toBe(shaBefore);
    expect(statAfter.size).toBe(statBefore.size);

    logSpy.mockRestore();
    exitSpy.mockRestore();
  });

  test('T3 wrong manifest sha -> BACKUP_MANIFEST_MISMATCH', async () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 2);
    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(livePath, backupDbPath);
    fs.writeFileSync(backupDbPath + '.manifest.json', JSON.stringify({ sha256: 'wrong' }));

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error('EXIT_' + code);
    });

    try {
      await runRestoreCli({
        from: backupDbPath,
        target: livePath,
        yes: true,
        skipHealthProbe: true,
      });
    } catch (e) {
      if (e.message !== 'EXIT_1') throw e;
    }

    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('BACKUP_MANIFEST_MISMATCH'));
    expect(exitSpy).toHaveBeenCalledWith(1);

    logSpy.mockRestore();
    exitSpy.mockRestore();
  });

  test('T4 backup user_version 9999 -> BACKUP_NEWER_THAN_CODE', async () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 2);
    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(livePath, backupDbPath);

    const db = new Database(backupDbPath);
    db.pragma('user_version = 9999');
    db.close();

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error('EXIT_' + code);
    });

    try {
      await runRestoreCli({
        from: backupDbPath,
        target: livePath,
        yes: true,
        skipHealthProbe: true,
      });
    } catch (e) {
      if (e.message !== 'EXIT_1') throw e;
    }

    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('BACKUP_NEWER_THAN_CODE'));
    expect(exitSpy).toHaveBeenCalledWith(1);

    logSpy.mockRestore();
    exitSpy.mockRestore();
  });

  test('T5 vi.spyOn(fs, renameSync) throwing EBUSY -> err.code===TARGET_IN_USE', async () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 2);
    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(livePath, backupDbPath);

    const originalRename = fs.renameSync;
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation((src, dest) => {
      if (dest === livePath) {
        const err = new Error('EBUSY');
        err.code = 'EBUSY';
        throw err;
      }
      return originalRename(src, dest);
    });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error('EXIT_' + code);
    });

    try {
      await runRestoreCli({
        from: backupDbPath,
        target: livePath,
        yes: true,
        skipHealthProbe: true,
      });
    } catch (e) {
      if (e.message !== 'EXIT_1') throw e;
    }

    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Database file is in use'));
    expect(exitSpy).toHaveBeenCalledWith(1);

    renameSpy.mockRestore();
    logSpy.mockRestore();
    errorSpy.mockRestore();
    exitSpy.mockRestore();

    const tmpFiles = fs.readdirSync(dir).filter(f => f.includes('.tmp-'));
    expect(tmpFiles.length).toBe(0);
  });

  test('T6 target has -wal; fs.unlinkSync throws EPERM -> restoreBackup throws', () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 2);
    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(livePath, backupDbPath);

    fs.writeFileSync(`${livePath}-wal`, 'dummy');

    const originalUnlink = fs.unlinkSync;
    const unlinkSpy = vi.spyOn(fs, 'unlinkSync').mockImplementation(p => {
      if (p === `${livePath}-wal`) {
        const err = new Error('EPERM');
        err.code = 'EPERM';
        throw err;
      }
      return originalUnlink(p);
    });

    try {
      restoreBackup(backupDbPath, livePath);
    } catch (e) {
      expect(e.message).toMatch(/Database file is in use/);
    }

    unlinkSpy.mockRestore();
  });

  test('T7 SERVER_RUNNING: tiny http server answers 200', async () => {
    const server = http.createServer((req, res) => {
      res.writeHead(200);
      res.end('OK');
    });

    await new Promise(r => server.listen(0, r));
    const port = server.address().port;

    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 2);
    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(livePath, backupDbPath);

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error('EXIT_' + code);
    });

    try {
      try {
        await runRestoreCli({
          from: backupDbPath,
          target: livePath,
          yes: true,
          skipHealthProbe: false,
          port,
        });
      } catch (e) {
        if (e.message !== 'EXIT_1') throw e;
      }
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('SERVER_RUNNING'));
      expect(exitSpy).toHaveBeenCalledWith(1);
    } finally {
      server.close();
      logSpy.mockRestore();
      errorSpy.mockRestore();
      exitSpy.mockRestore();
    }
  });

  test('T8 no db load', () => {
    const root = path.join(__dirname, '../..');
    const out = child_process.execFileSync(
      process.execPath,
      [
        '-e',
        "require('./server/services/backupService');require('./server/scripts/restore-backup.js');console.log(Object.keys(require.cache).some(k=>/server[\\\\\\/]db\\.js$/.test(k)))",
      ],
      { cwd: root, env: { ...process.env, NODE_ENV: 'test' } }
    );
    expect(out.toString().trim()).toBe('false');
  });

  test.runIf(process.platform === 'win32')('T9 Windows only TARGET_IN_USE', async () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 2);
    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(livePath, backupDbPath);

    const serverDir = path.join(__dirname, '..');
    const child = child_process.spawn(
      process.execPath,
      [
        '-e',
        `const Database = require('better-sqlite3'); const db = new Database(${JSON.stringify(livePath)}); db.pragma('journal_mode=WAL'); db.prepare('INSERT INTO dummy (val) VALUES (1)').run(); console.log('READY'); setInterval(()=>{}, 1000);`,
      ],
      { cwd: serverDir }
    );

    let childReady = false;
    child.stdout.on('data', d => {
      if (d.toString().includes('READY')) childReady = true;
    });

    for (let i = 0; i < 50; i++) {
      if (childReady) break;
      await new Promise(r => setTimeout(r, 100));
    }
    expect(childReady).toBe(true);

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error('EXIT_' + code);
    });

    try {
      try {
        await runRestoreCli({
          from: backupDbPath,
          target: livePath,
          yes: true,
          skipHealthProbe: true,
        });
      } catch (e) {
        if (e.message !== 'EXIT_1') throw e;
      }
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Stop the SuperPOS server'));
      expect(exitSpy).toHaveBeenCalledWith(1);
    } finally {
      child.kill('SIGKILL');
      logSpy.mockRestore();
      errorSpy.mockRestore();
      exitSpy.mockRestore();
    }

    // Now re-run, it should succeed
    const logSpy2 = vi.spyOn(console, 'log').mockImplementation(() => {});
    const exitSpy2 = vi.spyOn(process, 'exit').mockImplementation(code => {
      throw new Error('EXIT_' + code);
    });
    try {
      await runRestoreCli({
        from: backupDbPath,
        target: livePath,
        yes: true,
        skipHealthProbe: true,
      });
    } catch (e) {
      if (e.message !== 'EXIT_0') throw e;
    }

    expect(exitSpy2).not.toHaveBeenCalledWith(1);

    logSpy2.mockRestore();
    exitSpy2.mockRestore();
  });
});
