import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import vm from 'vm';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const {
  getOrCreateDesktopJwtSecret,
  getOrCreateDesktopAuditChainKey,
  getSecretPath,
  getEncryptedSecretPath,
  getAuditChainKeyPath,
  getEncryptedAuditChainKeyPath,
} = require('../electron-secret-helper.cjs');

describe('Wave 1 Electron safeStorage & BrowserWindow Security Hardening', () => {
  let tempDir;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-elec-sec-'));
  });

  afterEach(() => {
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  const mockSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: s => Buffer.from('ENC:' + Buffer.from(s, 'utf8').toString('base64'), 'utf8'),
    decryptString: buf => {
      const text = buf.toString('utf8');
      if (!text.startsWith('ENC:')) throw new Error('Corrupt ciphertext');
      return Buffer.from(text.slice(4), 'base64').toString('utf8');
    },
  };

  it('stores encrypted secret via safeStorage and migrates plaintext jwt.key securely', () => {
    const legacyPlain = getOrCreateDesktopJwtSecret(tempDir);
    expect(fs.existsSync(getSecretPath(tempDir))).toBe(true);
    expect(fs.existsSync(getEncryptedSecretPath(tempDir))).toBe(false);

    // Next call with safeStorage migrates legacy key to jwt.key.enc and removes plaintext jwt.key
    const migratedSecret = getOrCreateDesktopJwtSecret(tempDir, { safeStorage: mockSafeStorage });
    expect(migratedSecret).toBe(legacyPlain);
    expect(fs.existsSync(getEncryptedSecretPath(tempDir))).toBe(true);
    expect(fs.existsSync(getSecretPath(tempDir))).toBe(false);

    // Subsequent reads return exact same decrypted secret
    const secondRead = getOrCreateDesktopJwtSecret(tempDir, { safeStorage: mockSafeStorage });
    expect(secondRead).toBe(legacyPlain);
  });

  it('fails closed if jwt.key.enc is corrupted under safeStorage', () => {
    const encPath = getEncryptedSecretPath(tempDir);
    fs.mkdirSync(path.dirname(encPath), { recursive: true });
    fs.writeFileSync(encPath, 'CORRUPT_DATA');

    expect(() => getOrCreateDesktopJwtSecret(tempDir, { safeStorage: mockSafeStorage })).toThrow(
      /Failed to read or decrypt desktop JWT secret/
    );
  });

  it('stores and migrates desktop audit chain key via safeStorage independently from JWT secret', () => {
    const legacyAudit = getOrCreateDesktopAuditChainKey(tempDir);
    expect(fs.existsSync(getAuditChainKeyPath(tempDir))).toBe(true);
    expect(fs.existsSync(getEncryptedAuditChainKeyPath(tempDir))).toBe(false);

    const migratedAudit = getOrCreateDesktopAuditChainKey(tempDir, {
      safeStorage: mockSafeStorage,
    });
    expect(migratedAudit).toBe(legacyAudit);
    expect(fs.existsSync(getEncryptedAuditChainKeyPath(tempDir))).toBe(true);
    expect(fs.existsSync(getAuditChainKeyPath(tempDir))).toBe(false);
    expect(getOrCreateDesktopAuditChainKey(tempDir, { safeStorage: mockSafeStorage })).toBe(
      legacyAudit
    );
  });

  it('falls back gracefully when safeStorage encryption is unavailable and creates nested dir', () => {
    const unavailableStorage = { isEncryptionAvailable: () => false };
    const nestedDir = path.join(tempDir, 'nested', 'secrets');
    const secret = getOrCreateDesktopJwtSecret(nestedDir, { safeStorage: unavailableStorage });
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(fs.existsSync(getSecretPath(nestedDir))).toBe(true);
    expect(fs.existsSync(getEncryptedSecretPath(nestedDir))).toBe(false);
  });

  it('configures sandbox: true, window open handler, navigation lock, and shell.openExternal allowlist', async () => {
    const electronMainPath = path.resolve(process.cwd(), 'electron-main.cjs');
    const mainRequire = createRequire(electronMainPath);
    const code = fs.readFileSync(electronMainPath, 'utf8');

    let capturedWindowOptions = null;
    let windowOpenHandler = null;
    const wcEvents = {};
    let permHandler = null;
    const openExternalMock = vi.fn(() => Promise.resolve());

    class MockBrowserWindow {
      constructor(opts) {
        capturedWindowOptions = opts;
        this.webContents = {
          openDevTools: vi.fn(),
          setWindowOpenHandler: fn => {
            windowOpenHandler = fn;
          },
          on: (evt, fn) => {
            wcEvents[evt] = fn;
          },
          session: {
            clearStorageData: vi.fn(() => Promise.resolve()),
          },
        };
      }
      loadURL = vi.fn();
      once = vi.fn();
      on = vi.fn();
      show = vi.fn();
      maximize = vi.fn();
      isDestroyed = () => false;
      static getAllWindows() {
        return [];
      }
    }

    const sandbox = {
      require: id => {
        if (id === 'electron') {
          return {
            app: {
              isPackaged: true,
              getPath: () => tempDir,
              requestSingleInstanceLock: () => true,
              whenReady: () => Promise.resolve(),
              on: vi.fn(),
              quit: vi.fn(),
            },
            BrowserWindow: MockBrowserWindow,
            ipcMain: { on: vi.fn() },
            safeStorage: mockSafeStorage,
            shell: { openExternal: openExternalMock },
            session: {
              defaultSession: {
                setPermissionRequestHandler: fn => {
                  permHandler = fn;
                },
              },
            },
          };
        }
        if (id === 'child_process') {
          return {
            spawn: vi.fn(() => ({
              stdout: null,
              stderr: null,
              on: vi.fn(),
              once: vi.fn(),
              kill: vi.fn(),
              exitCode: null,
            })),
          };
        }
        if (id === 'http') {
          return {
            get: vi.fn((_u, cb) => {
              cb({ statusCode: 200 });
              return { on: vi.fn(), setTimeout: vi.fn(), destroy: vi.fn() };
            }),
          };
        }
        if (id === 'electron-updater') throw new Error('not installed');
        if (id === './electron-ipc-auth-helper.cjs') {
          return {
            assertAdminIpcSession: vi.fn(async () => ({
              id: 1,
              roleName: 'admin',
              mustChangeCredentials: false,
            })),
          };
        }
        if (id.startsWith('./') || id.startsWith('../')) return mainRequire(id);
        return require(id);
      },
      process: {
        ...process,
        env: { PORT: '3000' },
        resourcesPath: tempDir,
      },
      __dirname: process.cwd(),
      __filename: electronMainPath,
      console,
      setTimeout,
      clearTimeout,
      Buffer,
      URL,
      Promise,
      encodeURIComponent,
    };

    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);

    await new Promise(r => setImmediate(r));
    await new Promise(r => setImmediate(r));

    expect(capturedWindowOptions.webPreferences.sandbox).toBe(true);
    expect(capturedWindowOptions.webPreferences.nodeIntegration).toBe(false);
    expect(capturedWindowOptions.webPreferences.contextIsolation).toBe(true);

    // Safe local print & customer display popups allowed with hardened options
    expect(windowOpenHandler({ url: 'about:blank' }).action).toBe('allow');
    expect(windowOpenHandler({ url: 'http://127.0.0.1:3000/customer-display' }).action).toBe(
      'allow'
    );

    // WhatsApp links delegated to shell.openExternal and denied as popup BrowserWindow
    expect(windowOpenHandler({ url: 'https://wa.me/213550112233' }).action).toBe('deny');
    expect(openExternalMock).toHaveBeenCalledWith('https://wa.me/213550112233');

    // Untrusted external URL denied without shell.openExternal
    openExternalMock.mockClear();
    expect(windowOpenHandler({ url: 'https://evil.example/phish' }).action).toBe('deny');
    expect(openExternalMock).not.toHaveBeenCalled();

    // Navigation & webview guards
    const navPrevent = vi.fn();
    wcEvents['will-navigate']({ preventDefault: navPrevent }, 'https://evil.example/redirect');
    expect(navPrevent).toHaveBeenCalledTimes(1);

    const webviewPrevent = vi.fn();
    wcEvents['will-attach-webview']({ preventDefault: webviewPrevent });
    expect(webviewPrevent).toHaveBeenCalledTimes(1);

    // Permission handler
    const permCb = vi.fn();
    permHandler({ getURL: () => 'http://127.0.0.1:3000/' }, 'media', permCb);
    expect(permCb).toHaveBeenCalledWith(true);

    const permDenyCb = vi.fn();
    permHandler({ getURL: () => 'https://evil.example/' }, 'geolocation', permDenyCb);
    expect(permDenyCb).toHaveBeenCalledWith(false);
  });

  it('refuses port fallback (3001) in packaged mode when port 3000 is busy to protect Outbox origin', async () => {
    const electronMainPath = path.resolve(process.cwd(), 'electron-main.cjs');
    const mainRequire = createRequire(electronMainPath);
    const code = fs.readFileSync(electronMainPath, 'utf8');

    const loadedUrls = [];
    const spawnSpy = vi.fn();

    class MockBrowserWindow {
      constructor() {
        this.webContents = {
          openDevTools: vi.fn(),
          setWindowOpenHandler: vi.fn(),
          on: vi.fn(),
          session: {
            clearStorageData: vi.fn(() => Promise.resolve()),
          },
        };
      }
      loadURL = vi.fn(u => loadedUrls.push(u));
      once = vi.fn();
      on = vi.fn();
      show = vi.fn();
      maximize = vi.fn();
      isDestroyed = () => false;
      static getAllWindows() {
        return [];
      }
    }

    const busyNetMock = {
      createServer: () => {
        const handlers = {};
        return {
          unref: vi.fn(),
          once: (evt, cb) => {
            handlers[evt] = cb;
          },
          listen: () => {
            if (handlers.error) handlers.error(new Error('EADDRINUSE'));
          },
          close: cb => {
            if (cb) cb();
          },
        };
      },
    };

    const errorConsoleSpy = vi.fn();
    const sandbox = {
      require: id => {
        if (id === 'electron') {
          return {
            app: {
              isPackaged: true,
              getPath: () => tempDir,
              requestSingleInstanceLock: () => true,
              whenReady: () => Promise.resolve(),
              on: vi.fn(),
              quit: vi.fn(),
            },
            BrowserWindow: MockBrowserWindow,
            ipcMain: { on: vi.fn() },
            safeStorage: mockSafeStorage,
            shell: { openExternal: vi.fn() },
            session: {
              defaultSession: { setPermissionRequestHandler: vi.fn() },
            },
          };
        }
        if (id === 'net') return busyNetMock;
        if (id === 'child_process') return { spawn: spawnSpy, execFileSync: vi.fn() };
        if (id === 'electron-updater') throw new Error('not installed');
        if (id === './electron-ipc-auth-helper.cjs') {
          return {
            assertAdminIpcSession: vi.fn(async () => ({
              id: 1,
              roleName: 'admin',
              mustChangeCredentials: false,
            })),
          };
        }
        if (id.startsWith('./') || id.startsWith('../')) return mainRequire(id);
        return require(id);
      },
      process: {
        ...process,
        env: {}, // do not override PORT so packaged boot must check port 3000
        resourcesPath: tempDir,
      },
      __dirname: process.cwd(),
      __filename: electronMainPath,
      console: { ...console, error: errorConsoleSpy },
      setTimeout: (fn, _ms) => setTimeout(fn, 0),
      clearTimeout,
      Buffer,
      URL,
      Promise,
      encodeURIComponent,
    };

    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);

    for (let i = 0; i < 20; i++) {
      await new Promise(r => setTimeout(r, 5));
    }

    expect(spawnSpy).not.toHaveBeenCalled();
    expect(loadedUrls).toHaveLength(1);
    expect(loadedUrls[0]).toMatch(/^data:text\/html;charset=utf-8,/);
    const decoded = decodeURIComponent(loadedUrls[0].split(',')[1]);
    expect(decoded).toContain('3000');
    expect(decoded).toContain('Outbox');
    expect(errorConsoleSpy).toHaveBeenCalledWith(expect.stringContaining('refusing fallback port'));
  });

  it('validates user_version, manifest sha256, and preserves WAL during database:restore IPC', async () => {
    const electronMainPath = path.resolve(process.cwd(), 'electron-main.cjs');
    const mainRequire = createRequire(electronMainPath);
    const serverRequire = createRequire(path.join(process.cwd(), 'server', 'package.json'));
    const Database = serverRequire('better-sqlite3');
    const crypto = await import('crypto');
    const childProcess = await import('child_process');
    const code = fs.readFileSync(electronMainPath, 'utf8');

    const ipcHandlers = {};
    const spawnSpy = vi.fn(() => ({
      stdout: null,
      stderr: null,
      on: vi.fn(),
      once: vi.fn(),
      kill: vi.fn(),
      exitCode: null,
      connected: false,
    }));

    const showOpenDialogMock = vi.fn();
    const sandbox = {
      require: id => {
        if (id === 'electron') {
          return {
            app: {
              isPackaged: true,
              getPath: () => tempDir,
              requestSingleInstanceLock: () => true,
              whenReady: () => new Promise(() => {}),
              on: vi.fn(),
              quit: vi.fn(),
            },
            BrowserWindow: class {
              constructor() {
                this.webContents = {
                  openDevTools: vi.fn(),
                  setWindowOpenHandler: vi.fn(),
                  on: vi.fn(),
                  session: { clearStorageData: vi.fn(() => Promise.resolve()) },
                };
              }
              loadURL = vi.fn();
              once = vi.fn();
              on = vi.fn();
              show = vi.fn();
              maximize = vi.fn();
              reload = vi.fn();
              isDestroyed = () => false;
              static getAllWindows() {
                return [];
              }
            },
            ipcMain: {
              on: vi.fn(),
              handle: (ch, fn) => {
                ipcHandlers[ch] = fn;
              },
            },
            dialog: { showOpenDialog: showOpenDialogMock },
            safeStorage: mockSafeStorage,
            shell: { openExternal: vi.fn() },
            session: { defaultSession: { setPermissionRequestHandler: vi.fn() } },
          };
        }
        if (id === 'child_process') {
          return {
            spawn: spawnSpy,
            execFileSync: childProcess.execFileSync,
          };
        }
        if (id === 'http') {
          return {
            get: vi.fn((_url, cb) => {
              queueMicrotask(() => cb({ statusCode: 200 }));
              return { on: vi.fn(), setTimeout: vi.fn(), destroy: vi.fn() };
            }),
          };
        }
        if (id === 'electron-updater') throw new Error('not installed');
        if (id === './electron-ipc-auth-helper.cjs') {
          return {
            assertAdminIpcSession: vi.fn(async () => ({
              id: 1,
              roleName: 'admin',
              mustChangeCredentials: false,
            })),
          };
        }
        if (id.startsWith('./') || id.startsWith('../')) return mainRequire(id);
        return require(id);
      },
      process: {
        ...process,
        env: { PORT: '3000' },
        resourcesPath: tempDir,
      },
      __dirname: process.cwd(),
      __filename: electronMainPath,
      console,
      setTimeout: (fn, _ms) => setTimeout(fn, 0),
      clearTimeout,
      Buffer,
      URL,
      Promise,
      encodeURIComponent,
    };

    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);

    const trustedEvent = { senderFrame: { url: 'http://127.0.0.1:3000/' } };
    const restoreHandler = ipcHandlers['database:restore'];
    expect(typeof restoreHandler).toBe('function');

    // Create live DB in tempDir/data/database.sqlite with uncommitted WAL write
    const liveDataDir = path.join(tempDir, 'data');
    fs.mkdirSync(liveDataDir, { recursive: true });
    const liveDbPath = path.join(liveDataDir, 'database.sqlite');
    const liveDb = new Database(liveDbPath);
    liveDb.pragma('journal_mode = WAL');
    liveDb.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT)');
    liveDb.prepare('INSERT INTO items (label) VALUES (?)').run('base-row');
    liveDb.pragma('wal_checkpoint(TRUNCATE)');
    liveDb.prepare('INSERT INTO items (label) VALUES (?)').run('wal-uncheckpointed-row');
    liveDb.close();

    const selectBackupHandler = ipcHandlers['dialog:select-backup-file'];
    const approveViaDialog = async filePath => {
      showOpenDialogMock.mockResolvedValueOnce({ canceled: false, filePaths: [filePath] });
      const chosen = await selectBackupHandler(trustedEvent);
      expect(chosen).toBe(filePath);
    };

    // 1. Reject backup newer than code migrations (user_version = 9999)
    const newerBackupPath = path.join(tempDir, 'newer.db');
    const newerDb = new Database(newerBackupPath);
    newerDb.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT)');
    newerDb.pragma('user_version = 9999');
    newerDb.close();
    await approveViaDialog(newerBackupPath);
    await expect(restoreHandler(trustedEvent, newerBackupPath)).rejects.toThrow(
      /BACKUP_NEWER_THAN_CODE/
    );

    // 2. Reject backup with mismatched .manifest.json SHA-256
    const badManifestBackupPath = path.join(tempDir, 'bad-manifest.db');
    const okDb = new Database(badManifestBackupPath);
    okDb.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT)');
    okDb.pragma('user_version = 1');
    okDb.close();
    fs.writeFileSync(
      `${badManifestBackupPath}.manifest.json`,
      JSON.stringify({ sha256: '0'.repeat(64) })
    );
    await approveViaDialog(badManifestBackupPath);
    await expect(restoreHandler(trustedEvent, badManifestBackupPath)).rejects.toThrow(
      /BACKUP_MANIFEST_MISMATCH/
    );

    // 3. Valid backup restore creates pre-restore snapshot with checkpointed WAL data intact and succeeds
    const goodBackupPath = path.join(tempDir, 'good.db');
    const goodDb = new Database(goodBackupPath);
    goodDb.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT)');
    goodDb.prepare('INSERT INTO items (label) VALUES (?)').run('restored-row');
    goodDb.pragma('user_version = 1');
    goodDb.close();
    const goodSha = crypto
      .createHash('sha256')
      .update(fs.readFileSync(goodBackupPath))
      .digest('hex');
    fs.writeFileSync(`${goodBackupPath}.manifest.json`, JSON.stringify({ sha256: goodSha }));

    await approveViaDialog(goodBackupPath);
    const restoreRes = await restoreHandler(trustedEvent, goodBackupPath);
    expect(restoreRes).toEqual({ success: true });
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    // Single-use approval consumed on successful restore
    await expect(restoreHandler(trustedEvent, goodBackupPath)).rejects.toThrow(
      /RESTORE_PATH_NOT_APPROVED/
    );

    const safetyFile = fs
      .readdirSync(liveDataDir)
      .find(f => f.startsWith('database-pre-restore-') && f.endsWith('.sqlite'));
    expect(safetyFile).toBeTruthy();

    const safetyDb = new Database(path.join(liveDataDir, safetyFile), { readonly: true });
    try {
      const labels = safetyDb
        .prepare('SELECT label FROM items ORDER BY id')
        .all()
        .map(r => r.label);
      expect(labels).toEqual(['base-row', 'wal-uncheckpointed-row']);
    } finally {
      safetyDb.close();
    }

    const activeDb = new Database(liveDbPath, { readonly: true });
    try {
      const activeLabels = activeDb
        .prepare('SELECT label FROM items ORDER BY id')
        .all()
        .map(r => r.label);
      expect(activeLabels).toEqual(['restored-row']);
    } finally {
      activeDb.close();
    }
  });

  function runElectronBootInVm({ httpGetMock, spawnMock }) {
    const electronMainPath = path.resolve(process.cwd(), 'electron-main.cjs');
    const mainRequire = createRequire(electronMainPath);
    const code = fs.readFileSync(electronMainPath, 'utf8');
    const loadedUrls = [];

    class MockBrowserWindow {
      constructor() {
        this.webContents = {
          openDevTools: vi.fn(),
          setWindowOpenHandler: vi.fn(),
          on: vi.fn(),
          session: { clearStorageData: vi.fn(() => Promise.resolve()) },
        };
      }
      loadURL = vi.fn(u => loadedUrls.push(u));
      once = vi.fn();
      on = vi.fn();
      show = vi.fn();
      maximize = vi.fn();
      isDestroyed = () => false;
      static getAllWindows() {
        return [];
      }
    }

    const sandbox = {
      require: id => {
        if (id === 'electron') {
          return {
            app: {
              isPackaged: true,
              getPath: () => tempDir,
              requestSingleInstanceLock: () => true,
              whenReady: () => Promise.resolve(),
              on: vi.fn(),
              quit: vi.fn(),
            },
            BrowserWindow: MockBrowserWindow,
            ipcMain: { on: vi.fn(), handle: vi.fn() },
            dialog: { showOpenDialog: vi.fn() },
            safeStorage: mockSafeStorage,
            shell: { openExternal: vi.fn() },
            session: { defaultSession: { setPermissionRequestHandler: vi.fn() } },
          };
        }
        if (id === 'child_process') {
          return {
            spawn: spawnMock,
            execFileSync: vi.fn(),
          };
        }
        if (id === 'http') {
          return { get: httpGetMock };
        }
        if (id === 'electron-updater') throw new Error('not installed');
        if (id === './electron-ipc-auth-helper.cjs') {
          return {
            assertAdminIpcSession: vi.fn(async () => ({
              id: 1,
              roleName: 'admin',
              mustChangeCredentials: false,
            })),
          };
        }
        if (id.startsWith('./') || id.startsWith('../')) return mainRequire(id);
        return require(id);
      },
      process: {
        ...process,
        env: { PORT: '3000' },
        resourcesPath: tempDir,
      },
      __dirname: process.cwd(),
      __filename: electronMainPath,
      console,
      setTimeout: (fn, _ms) => setTimeout(fn, 0),
      clearTimeout,
      Buffer,
      URL,
      Promise,
      encodeURIComponent,
    };

    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);
    return { loadedUrls };
  }

  it('shows startup loading UI, prevents double-retry on req.destroy(), calls res.resume(), and recovers past 40 retries', async () => {
    const resumeSpy = vi.fn();
    let attempts = 0;

    const { loadedUrls } = runElectronBootInVm({
      spawnMock: vi.fn(() => ({
        stdout: null,
        stderr: null,
        on: vi.fn(),
        once: vi.fn(),
        kill: vi.fn(),
        exitCode: null,
      })),
      httpGetMock: vi.fn((_url, cb) => {
        attempts++;
        const handlers = {};
        return {
          on: (evt, fn) => {
            handlers[evt] = fn;
          },
          destroy: () => {
            // Simulate Node emitting 'error' after req.destroy()
            if (handlers.error) handlers.error(new Error('ECONNRESET'));
          },
          setTimeout: (_ms, timeoutCb) => {
            if (attempts <= 45) {
              queueMicrotask(timeoutCb);
            } else {
              queueMicrotask(() => cb({ statusCode: 200, resume: resumeSpy }));
            }
          },
        };
      }),
    });

    for (let i = 0; i < 65; i++) {
      await new Promise(r => setTimeout(r, 2));
    }

    expect(attempts).toBe(46);
    expect(resumeSpy).toHaveBeenCalledTimes(1);
    expect(loadedUrls).toHaveLength(2);
    expect(loadedUrls[0]).toMatch(/^data:text\/html;charset=utf-8,/);
    expect(decodeURIComponent(loadedUrls[0].split(',')[1])).toContain(
      'جاري تشغيل خادم SuperPOS المحلي'
    );
    expect(loadedUrls[1]).toBe('http://127.0.0.1:3000');
  });

  it('aborts waitForServer immediately when backend process exits early and renders safe Retry URL', async () => {
    const exitListeners = [];
    let attempts = 0;

    const { loadedUrls } = runElectronBootInVm({
      spawnMock: vi.fn(() => ({
        stdout: null,
        stderr: null,
        on: vi.fn(),
        once: (evt, fn) => {
          if (evt === 'exit') exitListeners.push(fn);
        },
        kill: vi.fn(),
        exitCode: null,
      })),
      httpGetMock: vi.fn(() => {
        attempts++;
        const handlers = {};
        queueMicrotask(() => {
          for (const fn of exitListeners) fn(1, null);
          if (handlers.error) handlers.error(new Error('ECONNREFUSED'));
        });
        return {
          on: (evt, fn) => {
            handlers[evt] = fn;
          },
          setTimeout: vi.fn(),
          destroy: vi.fn(),
        };
      }),
    });

    for (let i = 0; i < 15; i++) {
      await new Promise(r => setTimeout(r, 2));
    }

    expect(attempts).toBe(1);
    expect(loadedUrls).toHaveLength(2);
    expect(loadedUrls[1]).toMatch(/^data:text\/html;charset=utf-8,/);
    const errHtml = decodeURIComponent(loadedUrls[1].split(',')[1]);
    expect(errHtml).toContain('exit=1');
    expect(errHtml).toContain('window.location.replace("http://127.0.0.1:3000")');
    expect(errHtml).not.toContain('location.reload()');
  });

  it('registers ready-to-show BEFORE loadURL/waitForServer, reveals the window on splash, and resolves packaged dist icon', async () => {
    const electronMainPath = path.resolve(process.cwd(), 'electron-main.cjs');
    const mainRequire = createRequire(electronMainPath);
    const code = fs.readFileSync(electronMainPath, 'utf8');

    const callOrder = [];
    let capturedWindowOpts = null;
    let showSpy = null;
    let maximizeSpy = null;
    let readyToShowCb = null;

    class MockBrowserWindow {
      constructor(opts) {
        capturedWindowOpts = opts;
        showSpy = vi.fn(() => callOrder.push('show'));
        maximizeSpy = vi.fn(() => callOrder.push('maximize'));
        this.show = showSpy;
        this.maximize = maximizeSpy;
        this.webContents = {
          openDevTools: vi.fn(),
          setWindowOpenHandler: vi.fn(),
          on: vi.fn(),
          session: { clearStorageData: vi.fn(() => Promise.resolve()) },
        };
      }
      once = vi.fn((evt, cb) => {
        callOrder.push(`once:${evt}`);
        if (evt === 'ready-to-show') readyToShowCb = cb;
      });
      on = vi.fn();
      loadURL = vi.fn(url => {
        callOrder.push(`loadURL:${url.startsWith('data:') ? 'splash' : url}`);
        // Simulate Chromium firing ready-to-show once immediately after splash loads,
        // BEFORE waitForServer resolves.
        if (url.startsWith('data:') && readyToShowCb) {
          const cb = readyToShowCb;
          readyToShowCb = null;
          cb();
        }
      });
      isDestroyed = () => false;
      static getAllWindows() {
        return [];
      }
    }

    const sandbox = {
      require: id => {
        if (id === 'electron') {
          return {
            app: {
              isPackaged: true,
              getPath: () => tempDir,
              requestSingleInstanceLock: () => true,
              whenReady: () => Promise.resolve(),
              on: vi.fn(),
              quit: vi.fn(),
            },
            BrowserWindow: MockBrowserWindow,
            ipcMain: { on: vi.fn(), handle: vi.fn() },
            dialog: { showOpenDialog: vi.fn() },
            safeStorage: mockSafeStorage,
            shell: { openExternal: vi.fn() },
            session: { defaultSession: { setPermissionRequestHandler: vi.fn() } },
          };
        }
        if (id === 'child_process') {
          return {
            spawn: vi.fn(() => ({
              stdout: null,
              stderr: null,
              on: vi.fn(),
              once: vi.fn(),
              kill: vi.fn(),
              exitCode: null,
            })),
            execFileSync: vi.fn(),
          };
        }
        if (id === 'http') {
          return {
            get: vi.fn((_url, cb) => {
              setTimeout(() => cb({ statusCode: 200, resume: vi.fn() }), 5);
              return { on: vi.fn(), setTimeout: vi.fn(), destroy: vi.fn() };
            }),
          };
        }
        if (id === './electron-ipc-auth-helper.cjs') {
          return { assertAdminIpcSession: vi.fn() };
        }
        if (id.startsWith('./') || id.startsWith('../')) return mainRequire(id);
        return require(id);
      },
      process: { ...process, env: { PORT: '3000' }, resourcesPath: tempDir },
      __dirname: process.cwd(),
      __filename: electronMainPath,
      console,
      setTimeout,
      clearTimeout,
      Buffer,
      URL,
      Promise,
      encodeURIComponent,
    };

    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);

    for (let i = 0; i < 20; i++) {
      await new Promise(r => setTimeout(r, 5));
    }

    expect(callOrder.indexOf('once:ready-to-show')).toBeGreaterThanOrEqual(0);
    expect(callOrder.indexOf('once:ready-to-show')).toBeLessThan(
      callOrder.indexOf('loadURL:splash')
    );
    expect(showSpy).toHaveBeenCalledTimes(1);
    expect(maximizeSpy).toHaveBeenCalledTimes(1);
    if (fs.existsSync(path.join(process.cwd(), 'dist', 'icons', 'icon.ico'))) {
      expect(capturedWindowOpts.icon).toBe(path.join(process.cwd(), 'dist', 'icons', 'icon.ico'));
    }
  });
});
