import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import Database from 'better-sqlite3';
import { spawn, execFileSync } from 'child_process';
import http from 'http';
import { describe, test, expect, afterAll, vi } from 'vitest';
import { fileURLToPath } from 'url';
import { restoreBackup } from '../services/backupService';
import { encryptBackupFile } from '../services/backupCrypto';
import { runRestoreCli } from '../scripts/restore-backup';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const tempDirs = [];

function createTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-test-restore-'));
  tempDirs.push(dir);
  return dir;
}

function setupDummyDB(dir, name, numRows) {
  const dbPath = path.join(dir, name);
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.exec('CREATE TABLE dummy (id INTEGER PRIMARY KEY, val INTEGER)');
  const insert = db.prepare('INSERT INTO dummy (val) VALUES (?)');
  for (let i = 0; i < numRows; i++) insert.run(i);
  db.pragma('user_version = 1');
  db.close();
  return dbPath;
}

function createBackup(livePath, destPath) {
  const db = new Database(livePath, { readonly: true });
  db.prepare('VACUUM INTO ?').run(destPath);
  db.close();

  const manifest = {
    createdAt: new Date().toISOString(),
    destPath,
    sizeBytes: fs.statSync(destPath).size,
    sha256: crypto.createHash('sha256').update(fs.readFileSync(destPath)).digest('hex'),
    user_version: 1,
    rowCounts: { dummy: 2 },
    integrity: 'ok',
  };
  fs.writeFileSync(destPath + '.manifest.json', JSON.stringify(manifest));
}

function captureIo() {
  return {
    logs: [],
    errors: [],
    log(...args) {
      this.logs.push(args.join(' '));
    },
    error(...args) {
      this.errors.push(args.join(' '));
    },
  };
}

describe('Restore CLI', () => {
  afterAll(() => {
    for (const dir of tempDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });

  test('T1 happy path: live DB (WAL, rows A) + backup (rows B) -> restore', async () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 5);
    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(setupDummyDB(dir, 'temp_backup_src.sqlite', 2), backupDbPath);

    const io = captureIo();
    const result = await runRestoreCli(
      {
        from: backupDbPath,
        target: livePath,
        yes: true,
        skipHealthProbe: true,
      },
      io
    );

    expect(result.exitCode).toBe(0);
    expect(result.code).toBe('OK');

    const db = new Database(livePath, { readonly: true });
    const count = db.prepare('SELECT COUNT(*) as c FROM dummy').get().c;
    db.close();
    expect(count).toBe(2); // backup rows

    // rollback has old rows
    const rollbackFile = fs
      .readdirSync(dir)
      .find(f => f.includes('.rollback-') && !f.includes('-wal'));
    expect(rollbackFile).toBeTruthy();
    const rDb = new Database(path.join(dir, rollbackFile), { readonly: true });
    const rCount = rDb.prepare('SELECT COUNT(*) as c FROM dummy').get().c;
    rDb.close();
    expect(rCount).toBe(5);

    // no .tmp- files
    const tmpFiles = fs.readdirSync(dir).filter(f => f.includes('.tmp-'));
    expect(tmpFiles.length).toBe(0);
  });

  test('T2 dry run: target identical before/after', async () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 2);
    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(livePath, backupDbPath);

    const origSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');

    const io = captureIo();
    const result = await runRestoreCli(
      {
        from: backupDbPath,
        target: livePath,
        yes: false,
        skipHealthProbe: true,
      },
      io
    );

    expect(result.exitCode).toBe(0);
    expect(result.code).toBe('DRY_RUN_OK');

    const newSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');
    expect(newSha).toBe(origSha);
  });

  test('T3 wrong manifest sha -> BACKUP_MANIFEST_MISMATCH', async () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 2);
    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(livePath, backupDbPath);
    fs.writeFileSync(backupDbPath + '.manifest.json', JSON.stringify({ sha256: 'wrong' }));

    const origSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');

    const io = captureIo();
    const result = await runRestoreCli(
      {
        from: backupDbPath,
        target: livePath,
        yes: true,
        skipHealthProbe: true,
      },
      io
    );

    expect(result.exitCode).toBe(1);
    expect(result.code).toBe('BACKUP_MANIFEST_MISMATCH');

    const newSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');
    expect(newSha).toBe(origSha);
  });

  test('T4 backup user_version 9999 -> BACKUP_NEWER_THAN_CODE', async () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 2);
    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(livePath, backupDbPath);

    const db = new Database(backupDbPath);
    db.pragma('user_version = 9999');
    db.close();
    const manifestPath = backupDbPath + '.manifest.json';
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.sha256 = crypto
      .createHash('sha256')
      .update(fs.readFileSync(backupDbPath))
      .digest('hex');
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));

    const origSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');

    const io = captureIo();
    const result = await runRestoreCli(
      {
        from: backupDbPath,
        target: livePath,
        yes: true,
        skipHealthProbe: true,
      },
      io
    );

    expect(result.exitCode).toBe(1);
    expect(result.code).toBe('BACKUP_NEWER_THAN_CODE');

    const newSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');
    expect(newSha).toBe(origSha);
  });

  test('T5 vi.spyOn(fs, renameSync) throwing EBUSY -> TARGET_IN_USE', async () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 2);
    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(livePath, backupDbPath);

    const origSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');

    const originalRename = fs.renameSync;
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation((src, dest) => {
      if (dest === livePath) {
        const err = new Error('EBUSY');
        err.code = 'EBUSY';
        throw err;
      }
      return originalRename(src, dest);
    });

    const io = captureIo();
    const result = await runRestoreCli(
      {
        from: backupDbPath,
        target: livePath,
        yes: true,
        skipHealthProbe: true,
      },
      io
    );

    expect(result.exitCode).toBe(1);
    expect(result.code).toBe('TARGET_IN_USE');

    renameSpy.mockRestore();

    const newSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');
    expect(newSha).toBe(origSha);

    const tmpFiles = fs.readdirSync(dir).filter(f => f.includes('.tmp-'));
    expect(tmpFiles.length).toBe(0);

    const rollbackFiles = fs
      .readdirSync(dir)
      .filter(f => f.includes('.rollback-') && !f.includes('-wal'));
    expect(rollbackFiles.length).toBe(0);
  });

  test('T6 target has -wal; fs.unlinkSync throws EPERM -> restoreBackup throws', () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 2);
    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(livePath, backupDbPath);

    fs.writeFileSync(`${livePath}-wal`, 'dummy');
    const origSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');

    const originalUnlink = fs.unlinkSync;
    const unlinkSpy = vi.spyOn(fs, 'unlinkSync').mockImplementation(p => {
      if (p === `${livePath}-wal`) {
        const err = new Error('EPERM');
        err.code = 'EPERM';
        throw err;
      }
      return originalUnlink(p);
    });

    expect(() => restoreBackup(backupDbPath, livePath)).toThrow(
      expect.objectContaining({ code: 'TARGET_IN_USE' })
    );

    unlinkSpy.mockRestore();

    const newSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');
    expect(newSha).toBe(origSha);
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

    const origSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');

    const io = captureIo();
    let result;
    try {
      result = await runRestoreCli(
        {
          from: backupDbPath,
          target: livePath,
          yes: true,
          skipHealthProbe: false,
          port,
        },
        io
      );
    } finally {
      server.close();
    }

    expect(result.exitCode).toBe(1);
    expect(result.code).toBe('SERVER_RUNNING');

    const newSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');
    expect(newSha).toBe(origSha);
  });

  test('T8 no db load', () => {
    const root = path.join(__dirname, '../..');
    const tempDir = createTempDir();
    const out = execFileSync(
      process.execPath,
      [
        '-e',
        "require('./server/services/backupService');require('./server/scripts/restore-backup.js');console.log(Object.keys(require.cache).some(k=>/server[\\\\\\/]db\\.js$/.test(k))); process.env.DATABASE_DIR = process.argv[1]; process.env.JWT_SECRET = 'a'.repeat(32); require('./server/db.js'); console.log(Object.keys(require.cache).some(k=>/server[\\\\\\/]db\\.js$/.test(k)));",
        tempDir,
      ],
      { cwd: root, env: { ...process.env, NODE_ENV: 'test' } }
    );
    const lines = out.toString().trim().split('\n').filter(Boolean);
    expect(lines[0].trim()).toBe('false');
    expect(lines[lines.length - 1].trim()).toBe('true');
  });

  test.runIf(process.platform === 'win32')(
    'T9 Windows only TARGET_IN_USE',
    async () => {
      const dir = createTempDir();
      const livePath = setupDummyDB(dir, 'database.sqlite', 5);
      const backupDbPath = path.join(dir, 'backup.db');
      createBackup(setupDummyDB(dir, 'temp_backup_src.sqlite', 2), backupDbPath);

      const serverDir = path.join(__dirname, '..');
      const child = spawn(
        process.execPath,
        [
          '-e',
          `const Database = require('better-sqlite3'); const db = new Database(${JSON.stringify(livePath)}); db.pragma('journal_mode=WAL'); db.prepare('INSERT INTO dummy (val) VALUES (1)').run(); db.pragma('wal_checkpoint(TRUNCATE)'); console.log('READY'); setInterval(()=>{}, 1000);`,
        ],
        { cwd: serverDir }
      );

      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Child process took too long')), 5000);
        child.stdout.on('data', d => {
          if (d.toString().includes('READY')) {
            clearTimeout(timeout);
            resolve();
          }
        });
      });

      const origSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');

      try {
        const io1 = captureIo();
        const result1 = await runRestoreCli(
          {
            from: backupDbPath,
            target: livePath,
            yes: true,
            skipHealthProbe: true,
          },
          io1
        );

        expect(result1.exitCode).toBe(1);
        expect(result1.code).toBe('TARGET_IN_USE');

        const newSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');
        expect(newSha).toBe(origSha);
      } finally {
        child.kill('SIGKILL');
        await new Promise(r => {
          child.on('exit', r);
          setTimeout(r, 1000);
        });
      }

      const io2 = captureIo();
      const result2 = await runRestoreCli(
        {
          from: backupDbPath,
          target: livePath,
          yes: true,
          skipHealthProbe: true,
        },
        io2
      );

      expect(result2.exitCode).toBe(0);
      expect(result2.code).toBe('OK');

      const db = new Database(livePath, { readonly: true });
      const count = db.prepare('SELECT COUNT(*) as c FROM dummy').get().c;
      db.close();
      expect(count).toBe(2);
    },
    10000
  );

  test('T10 CLI restore restores companion .attachments and .uploads directories atomically', async () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 5);
    const uploadsRoot = path.join(dir, 'uploads');
    fs.mkdirSync(path.join(uploadsRoot, 'attachments'), { recursive: true });
    fs.writeFileSync(path.join(uploadsRoot, 'attachments', 'stale.jpg'), 'stale-att');
    fs.writeFileSync(path.join(uploadsRoot, 'old-prod.png'), 'stale-prod');

    const backupDbPath = path.join(dir, 'backup.db');
    createBackup(setupDummyDB(dir, 'temp_backup_src_comp.sqlite', 2), backupDbPath);
    fs.mkdirSync(`${backupDbPath}.attachments`, { recursive: true });
    fs.writeFileSync(path.join(`${backupDbPath}.attachments`, 'inv-101.jpg'), 'restored-att');
    fs.mkdirSync(`${backupDbPath}.uploads`, { recursive: true });
    fs.writeFileSync(path.join(`${backupDbPath}.uploads`, 'prod-202.png'), 'restored-prod');

    const io = captureIo();
    const result = await runRestoreCli(
      {
        from: backupDbPath,
        target: livePath,
        uploadsDir: uploadsRoot,
        yes: true,
        skipHealthProbe: true,
      },
      io
    );

    expect(result.exitCode).toBe(0);
    expect(result.code).toBe('OK');
    expect(fs.readFileSync(path.join(uploadsRoot, 'attachments', 'inv-101.jpg'), 'utf8')).toBe(
      'restored-att'
    );
    expect(fs.existsSync(path.join(uploadsRoot, 'attachments', 'stale.jpg'))).toBe(false);
    expect(fs.readFileSync(path.join(uploadsRoot, 'prod-202.png'), 'utf8')).toBe('restored-prod');
    expect(fs.existsSync(path.join(uploadsRoot, 'old-prod.png'))).toBe(false);
  });

  test('T11 CLI restore supports encrypted .spbak backups, checks manifest sha256 on plaintext, and decrypts companion assets', async () => {
    const dir = createTempDir();
    const livePath = setupDummyDB(dir, 'database.sqlite', 5);
    const uploadsRoot = path.join(dir, 'uploads');
    fs.mkdirSync(path.join(uploadsRoot, 'attachments'), { recursive: true });
    fs.writeFileSync(path.join(uploadsRoot, 'attachments', 'old-att.txt'), 'stale');

    const plainSrc = path.join(dir, 'plain-src.db');
    createBackup(setupDummyDB(dir, 'temp_enc_src.sqlite', 3), plainSrc);
    const plainManifest = JSON.parse(fs.readFileSync(plainSrc + '.manifest.json', 'utf8'));

    const spbakPath = path.join(dir, 'superpos-2026-12-07-120000.db.spbak');
    await encryptBackupFile(plainSrc, spbakPath, 'StrongCliPass#8');
    fs.writeFileSync(
      path.join(dir, 'superpos-2026-12-07-120000.db.manifest.json'),
      JSON.stringify({ ...plainManifest, encrypted: true, cipher: 'aes-256-gcm' })
    );

    const encAttDir = path.join(dir, 'superpos-2026-12-07-120000.db.attachments');
    fs.mkdirSync(encAttDir, { recursive: true });
    const rawAtt = path.join(dir, 'raw-att.txt');
    fs.writeFileSync(rawAtt, 'decrypted-invoice-attachment', 'utf8');
    await encryptBackupFile(rawAtt, path.join(encAttDir, 'inv-99.txt.spbak'), 'StrongCliPass#8');

    const origSha = crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex');

    // Missing passphrase -> fail cleanly without modifying target DB
    const missingIo = captureIo();
    const missingRes = await runRestoreCli(
      {
        from: spbakPath,
        target: livePath,
        uploadsDir: uploadsRoot,
        yes: true,
        skipHealthProbe: true,
      },
      missingIo
    );
    expect(missingRes.exitCode).toBe(1);
    expect(missingRes.code).toBe('ENCRYPTED_BACKUP_PASSWORD_REQUIRED');
    expect(crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex')).toBe(
      origSha
    );

    // Wrong passphrase -> BACKUP_DECRYPT_FAILED
    const wrongIo = captureIo();
    const wrongRes = await runRestoreCli(
      {
        from: spbakPath,
        target: livePath,
        uploadsDir: uploadsRoot,
        passphrase: 'WrongPassword#8',
        yes: true,
        skipHealthProbe: true,
      },
      wrongIo
    );
    expect(wrongRes.exitCode).toBe(1);
    expect(wrongRes.code).toBe('BACKUP_DECRYPT_FAILED');
    expect(crypto.createHash('sha256').update(fs.readFileSync(livePath)).digest('hex')).toBe(
      origSha
    );

    // Valid passphrase -> decrypts DB & attachments cleanly
    const okIo = captureIo();
    const okRes = await runRestoreCli(
      {
        from: spbakPath,
        target: livePath,
        uploadsDir: uploadsRoot,
        passphrase: 'StrongCliPass#8',
        yes: true,
        skipHealthProbe: true,
      },
      okIo
    );
    expect(okRes.exitCode).toBe(0);
    expect(okRes.code).toBe('OK');

    const restoredDb = new Database(livePath, { readonly: true });
    try {
      expect(restoredDb.prepare('SELECT COUNT(*) as c FROM dummy').get().c).toBe(3);
    } finally {
      restoredDb.close();
    }
    expect(fs.readFileSync(path.join(uploadsRoot, 'attachments', 'inv-99.txt'), 'utf8')).toBe(
      'decrypted-invoice-attachment'
    );
    expect(fs.existsSync(path.join(uploadsRoot, 'attachments', 'old-att.txt'))).toBe(false);
  });
});
