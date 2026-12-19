import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import vm from 'vm';
import { createRequire } from 'module';

describe('Wave W1-B — Electron IPC Security & Android APK Build Config', () => {
  let tempDir;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-w1b-ipc-'));
  });

  afterEach(() => {
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  function loadElectronIpcHandlers({
    dialogOpenResult = { canceled: true, filePaths: [] },
    messageBoxResult = { response: 0 },
    isPackaged = true,
  } = {}) {
    const electronMainPath = path.resolve(process.cwd(), 'electron-main.cjs');
    const mainRequire = createRequire(electronMainPath);
    const code = fs.readFileSync(electronMainPath, 'utf8');
    const handlers = new Map();

    const showOpenDialog = vi.fn(async () => dialogOpenResult);
    const showMessageBox = vi.fn(async () => messageBoxResult);

    const sandbox = {
      require: id => {
        if (id === 'electron') {
          return {
            app: {
              isPackaged,
              getPath: () => tempDir,
              getVersion: () => '1.1.1',
              requestSingleInstanceLock: () => true,
              whenReady: () => new Promise(() => {}),
              on: vi.fn(),
              quit: vi.fn(),
            },
            BrowserWindow: class {
              static getAllWindows() {
                return [];
              }
              isDestroyed() {
                return false;
              }
            },
            ipcMain: {
              on: vi.fn(),
              handle: (channel, fn) => handlers.set(channel, fn),
            },
            safeStorage: { isEncryptionAvailable: () => false },
            shell: { openExternal: vi.fn() },
            session: { defaultSession: { setPermissionRequestHandler: vi.fn() } },
            dialog: { showOpenDialog, showMessageBox },
          };
        }
        if (id === './electron-ipc-auth-helper.cjs') {
          return {
            assertAdminIpcSession: vi.fn(async () => ({
              id: 1,
              roleName: 'admin',
              mustChangeCredentials: false,
            })),
          };
        }
        return mainRequire(id);
      },
      process: {
        ...process,
        env: { ...process.env, PORT: '3000' },
        resourcesPath: tempDir,
        platform: process.platform,
        pid: process.pid,
      },
      console,
      Buffer,
      URL,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      queueMicrotask,
      __dirname: path.dirname(electronMainPath),
      __filename: electronMainPath,
      module: { exports: {} },
      exports: {},
    };

    vm.runInNewContext(code, sandbox, { filename: electronMainPath });
    return { handlers, showOpenDialog, showMessageBox };
  }

  const trustedEvent = {
    senderFrame: {
      url: 'http://127.0.0.1:3000/',
    },
  };

  it('W1-B1: database:restore rejects any path not selected via dialog:select-backup-file', async () => {
    const fakeBackup = path.join(tempDir, 'unapproved.db');
    fs.writeFileSync(fakeBackup, 'not-a-db');

    const { handlers } = loadElectronIpcHandlers({
      dialogOpenResult: { canceled: true, filePaths: [] },
    });

    const restoreHandler = handlers.get('database:restore');
    expect(typeof restoreHandler).toBe('function');

    await expect(restoreHandler(trustedEvent, fakeBackup)).rejects.toThrow(
      /RESTORE_PATH_NOT_APPROVED/
    );

    // Selecting the file via dialog:select-backup-file approves that exact path (no RESTORE_PATH_NOT_APPROVED)
    const approved = loadElectronIpcHandlers({
      dialogOpenResult: { canceled: false, filePaths: [fakeBackup] },
    });
    const picked = await approved.handlers.get('dialog:select-backup-file')(trustedEvent);
    expect(picked).toBe(fakeBackup);
    await expect(
      approved.handlers.get('database:restore')(trustedEvent, path.join(tempDir, 'other.db'))
    ).rejects.toThrow(/RESTORE_PATH_NOT_APPROVED/);
    // Selected non-sqlite file now clears the allowlist gate and fails deeper at SQLite verification
    await expect(
      approved.handlers.get('database:restore')(trustedEvent, fakeBackup)
    ).rejects.not.toThrow(/RESTORE_PATH_NOT_APPROVED/);
  });

  it('W1-B2: system:set-network-config prompts native confirmation in packaged mode when enabling allowLan and logs changes', async () => {
    const cfgPath = path.join(tempDir, 'network-config.json');
    const secLogPath = path.join(tempDir, 'security-events.log');

    // Case 1: user cancels confirmation dialog -> config file NOT written, cancelled: true
    const cancelled = loadElectronIpcHandlers({
      messageBoxResult: { response: 0 },
      isPackaged: true,
    });
    const setNetCancelled = cancelled.handlers.get('system:set-network-config');
    const resCancel = await setNetCancelled(trustedEvent, {
      allowLan: true,
      restartBackend: false,
    });
    expect(cancelled.showMessageBox).toHaveBeenCalledTimes(1);
    expect(resCancel.success).toBe(false);
    expect(resCancel.cancelled).toBe(true);
    expect(fs.existsSync(cfgPath)).toBe(false);

    // Case 2: user confirms -> config written & audit log appended
    const confirmed = loadElectronIpcHandlers({
      messageBoxResult: { response: 1 },
      isPackaged: true,
    });
    const setNetConfirm = confirmed.handlers.get('system:set-network-config');
    const resConfirm = await setNetConfirm(trustedEvent, {
      allowLan: true,
      restartBackend: false,
    });
    expect(confirmed.showMessageBox).toHaveBeenCalledTimes(1);
    expect(resConfirm.success).toBe(true);
    expect(resConfirm.allowLan).toBe(true);
    expect(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).allowLan).toBe(true);

    const logText = fs.readFileSync(secLogPath, 'utf8');
    expect(logText).toContain('network_config_changed');
    expect(logText).toContain('"allowLan":true');
  });

  it('W1-B3: mobile build targets phone ABIs only (arm64-v8a, armeabi-v7a) and extends APK workflow timeout to 75 min', () => {
    const appJson = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'mobile', 'app.json'), 'utf8')
    );
    const bpPlugin = appJson.expo.plugins.find(
      p => Array.isArray(p) && p[0] === 'expo-build-properties'
    );
    expect(bpPlugin).toBeTruthy();
    expect(bpPlugin[1].android.buildArchs).toEqual(['arm64-v8a', 'armeabi-v7a']);

    const workflow = fs.readFileSync(
      path.resolve(process.cwd(), '.github', 'workflows', 'mobile-build.yml'),
      'utf8'
    );
    expect(workflow).toContain('timeout-minutes: 75');
    expect(workflow).toContain('reactNativeArchitectures=arm64-v8a,armeabi-v7a');
  });
});
