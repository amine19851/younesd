// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

describe('Wave GL-W1: Electron database:golive-reset IPC security & preload wiring', () => {
  it('preload.js exposes goliveReset invoking database:golive-reset', () => {
    const preloadSrc = fs.readFileSync(path.resolve(process.cwd(), 'preload.js'), 'utf8');
    expect(preloadSrc).toContain(
      "goliveReset: payload => ipcRenderer.invoke('database:golive-reset', payload)"
    );
  });

  it('electron-main.cjs registers database:golive-reset and enforces sender trust, admin session, mode, phrase, and PIN', async () => {
    const electronMainPath = path.resolve(process.cwd(), 'electron-main.cjs');
    const mainRequire = createRequire(electronMainPath);
    const code = fs.readFileSync(electronMainPath, 'utf8');

    const handlers = new Map();
    const assertAdminMock = vi.fn(async () => ({ id: 1, fullName: 'Admin', roleName: 'admin' }));

    const electronMock = {
      app: {
        isPackaged: false,
        getPath: () => process.cwd(),
        getVersion: () => '1.1.1',
        requestSingleInstanceLock: () => false,
        quit: vi.fn(),
        on: vi.fn(),
        whenReady: () => Promise.resolve(),
      },
      BrowserWindow: class {},
      ipcMain: {
        on: vi.fn(),
        handle: (channel, fn) => handlers.set(channel, fn),
      },
      safeStorage: { isEncryptionAvailable: () => false },
      shell: { openExternal: vi.fn(), openPath: vi.fn() },
      session: { defaultSession: { setPermissionRequestHandler: vi.fn() } },
      dialog: { showOpenDialog: vi.fn(), showMessageBox: vi.fn() },
    };

    const customRequire = id => {
      if (id === 'electron') return electronMock;
      if (id === './electron-ipc-auth-helper.cjs') {
        return {
          assertAdminIpcSession: assertAdminMock,
          readSessionCookieFromEvent: vi.fn(async () => 'mock-session-cookie'),
        };
      }
      return mainRequire(id);
    };

    const sandbox = {
      require: customRequire,
      module: { exports: {} },
      exports: {},
      __filename: electronMainPath,
      __dirname: path.dirname(electronMainPath),
      process,
      console,
      Buffer,
      URL,
      setTimeout,
      clearTimeout,
    };

    vm.runInNewContext(code, sandbox, { filename: electronMainPath });

    const handler = handlers.get('database:golive-reset');
    expect(typeof handler).toBe('function');

    // 1. Untrusted sender rejected before auth check
    await expect(handler({ senderFrame: { url: 'https://evil.example.com' } }, {})).rejects.toThrow(
      /Untrusted IPC caller/
    );

    const trustedEvent = { senderFrame: { url: 'http://127.0.0.1:3000/' } };

    // 2. Invalid mode rejected
    await expect(
      handler(trustedEvent, {
        mode: 'drop_everything',
        confirmationPhrase: 'تأكيد الانطلاق',
        pin: '123456',
      })
    ).rejects.toThrow(/INVALID_RESET_MODE/);

    // 3. Wrong confirmation phrase rejected
    await expect(
      handler(trustedEvent, { mode: 'operational_reset', confirmationPhrase: 'مسح', pin: '123456' })
    ).rejects.toThrow(/INVALID_CONFIRMATION_PHRASE/);

    // 4. Empty PIN rejected
    await expect(
      handler(trustedEvent, {
        mode: 'operational_reset',
        confirmationPhrase: 'تأكيد الانطلاق',
        pin: '',
      })
    ).rejects.toThrow(/PIN_REQUIRED/);

    expect(assertAdminMock).toHaveBeenCalledTimes(3);
  });
});
