const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const request = require('supertest');
const { app } = require('../index');
const {
  resolveDownloadableApkPath,
  getDownloadableApkMeta,
  installUserMobileApkFile,
} = require('../utils/apkDownload');

const VALID_APK_BYTES = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.alloc(128, 0x41),
]);

describe('Wave APK-PERSIST-1 — Permanent userData APK storage, HEAD Content-Length & Admin IPC picker', () => {
  let tmpRoot;
  let savedEnv;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-apk-persist-'));
    savedEnv = {
      SUPERPOS_APK_PATH: process.env.SUPERPOS_APK_PATH,
      SUPERPOS_USER_DATA_DIR: process.env.SUPERPOS_USER_DATA_DIR,
      DATABASE_DIR: process.env.DATABASE_DIR,
      SUPERPOS_RESOURCES_PATH: process.env.SUPERPOS_RESOURCES_PATH,
    };
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv || {})) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('resolves APK paths strictly in priority order and exposes metadata without leaking filesystem paths', () => {
    const explicitPath = path.join(tmpRoot, 'explicit.apk');
    const userDataDir = path.join(tmpRoot, 'userData');
    const dbDir = path.join(tmpRoot, 'dbDir');
    const resourcesDir = path.join(tmpRoot, 'resources');

    const userDataApk = path.join(userDataDir, 'mobile', 'YounesPOS.apk');
    const dbDirApk = path.join(dbDir, 'mobile', 'YounesPOS.apk');
    const resourcesApk = path.join(resourcesDir, 'YounesPOS.apk');
    const resourcesFallbackApk = path.join(resourcesDir, 'app.apk');

    fs.mkdirSync(path.dirname(userDataApk), { recursive: true });
    fs.mkdirSync(path.dirname(dbDirApk), { recursive: true });
    fs.mkdirSync(resourcesDir, { recursive: true });

    // 1. Explicit SUPERPOS_APK_PATH wins over everything
    fs.writeFileSync(explicitPath, VALID_APK_BYTES);
    fs.writeFileSync(userDataApk, VALID_APK_BYTES);
    fs.writeFileSync(dbDirApk, VALID_APK_BYTES);
    fs.writeFileSync(resourcesApk, VALID_APK_BYTES);
    fs.writeFileSync(resourcesFallbackApk, VALID_APK_BYTES);

    const envAll = {
      SUPERPOS_APK_PATH: explicitPath,
      SUPERPOS_USER_DATA_DIR: userDataDir,
      DATABASE_DIR: dbDir,
      SUPERPOS_RESOURCES_PATH: resourcesDir,
    };
    expect(resolveDownloadableApkPath(envAll)).toBe(explicitPath);

    // 2. SUPERPOS_USER_DATA_DIR/mobile/YounesPOS.apk beats DATABASE_DIR & resources
    expect(
      resolveDownloadableApkPath({
        SUPERPOS_USER_DATA_DIR: userDataDir,
        DATABASE_DIR: dbDir,
        SUPERPOS_RESOURCES_PATH: resourcesDir,
      })
    ).toBe(userDataApk);

    // 3. DATABASE_DIR/mobile/YounesPOS.apk beats resources
    expect(
      resolveDownloadableApkPath({
        DATABASE_DIR: dbDir,
        SUPERPOS_RESOURCES_PATH: resourcesDir,
      })
    ).toBe(dbDirApk);

    // 4. SUPERPOS_RESOURCES_PATH/YounesPOS.apk beats app.apk (when workspace public/release absent)
    const meta = getDownloadableApkMeta({ SUPERPOS_USER_DATA_DIR: userDataDir });
    expect(meta.available).toBe(true);
    expect(meta.sizeBytes).toBe(VALID_APK_BYTES.length);
    expect(typeof meta.updatedAt).toBe('string');
    expect(meta).not.toHaveProperty('path');
    expect(meta).not.toHaveProperty('apkPath');

    // 5. Resources fallback works when earlier tiers don't exist
    fs.unlinkSync(userDataApk);
    fs.unlinkSync(dbDirApk);
    const repoPublicApk = path.resolve(__dirname, '..', '..', 'public', 'app.apk');
    const repoReleaseApk = path.resolve(__dirname, '..', '..', 'release', 'YounesPOS.apk');
    if (!fs.existsSync(repoPublicApk) && !fs.existsSync(repoReleaseApk)) {
      expect(resolveDownloadableApkPath({ SUPERPOS_RESOURCES_PATH: resourcesDir })).toBe(
        resourcesApk
      );
      fs.unlinkSync(resourcesApk);
      expect(resolveDownloadableApkPath({ SUPERPOS_RESOURCES_PATH: resourcesDir })).toBe(
        resourcesFallbackApk
      );
      fs.unlinkSync(resourcesFallbackApk);
      expect(resolveDownloadableApkPath({ SUPERPOS_RESOURCES_PATH: resourcesDir })).toBeNull();
      expect(getDownloadableApkMeta({ SUPERPOS_RESOURCES_PATH: resourcesDir })).toEqual({
        available: false,
        sizeBytes: null,
        updatedAt: null,
      });
    }
  });

  it('HEAD /download-app returns Content-Type + exact Content-Length when APK exists and 404 when absent', async () => {
    const userDataDir = path.join(tmpRoot, 'liveUserData');
    const userDataApk = path.join(userDataDir, 'mobile', 'YounesPOS.apk');
    fs.mkdirSync(path.dirname(userDataApk), { recursive: true });
    fs.writeFileSync(userDataApk, VALID_APK_BYTES);

    delete process.env.SUPERPOS_APK_PATH;
    process.env.SUPERPOS_USER_DATA_DIR = userDataDir;

    const headRes = await request(app).head('/download-app');
    expect(headRes.status).toBe(200);
    expect(headRes.headers['content-type']).toContain('application/vnd.android.package-archive');
    expect(headRes.headers['content-length']).toBe(String(VALID_APK_BYTES.length));

    const netRes = await request(app).get('/api/system/network').set('x-test-role', 'admin');
    expect(netRes.status).toBe(200);
    expect(netRes.body.apkAvailable).toBe(true);
    expect(netRes.body.apkMeta).toBeTruthy();
    expect(netRes.body.apkMeta.sizeBytes).toBe(VALID_APK_BYTES.length);
    expect(typeof netRes.body.apkMeta.updatedAt).toBe('string');

    // When absent everywhere (and no workspace APK), returns 404
    fs.unlinkSync(userDataApk);
    const repoPublicApk = path.resolve(__dirname, '..', '..', 'public', 'app.apk');
    const repoReleaseApk = path.resolve(__dirname, '..', '..', 'release', 'YounesPOS.apk');
    if (!fs.existsSync(repoPublicApk) && !fs.existsSync(repoReleaseApk)) {
      const missingRes = await request(app).head('/download-app');
      expect(missingRes.status).toBe(404);
    }
  });

  it('installUserMobileApkFile validates ZIP/APK magic bytes, size caps, and performs clean atomic install', () => {
    const userDataDir = path.join(tmpRoot, 'installTarget');
    const badMagicFile = path.join(tmpRoot, 'fake.apk');
    fs.writeFileSync(badMagicFile, Buffer.alloc(128, 0x20));
    expect(() => installUserMobileApkFile(badMagicFile, userDataDir)).toThrow(
      /INVALID_APK_SIGNATURE/
    );

    const tinyFile = path.join(tmpRoot, 'tiny.apk');
    fs.writeFileSync(tinyFile, Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    expect(() => installUserMobileApkFile(tinyFile, userDataDir)).toThrow(/INVALID_APK_FILE/);

    const validFile = path.join(tmpRoot, 'YounesPOS-v1.4.0.apk');
    fs.writeFileSync(validFile, VALID_APK_BYTES);
    expect(() => installUserMobileApkFile(validFile, userDataDir, { maxBytes: 100 })).toThrow(
      /APK_TOO_LARGE/
    );

    const installed = installUserMobileApkFile(validFile, userDataDir);
    expect(installed.success).toBe(true);
    expect(installed.sizeBytes).toBe(VALID_APK_BYTES.length);
    const finalApk = path.join(userDataDir, 'mobile', 'YounesPOS.apk');
    expect(fs.existsSync(finalApk)).toBe(true);
    expect(fs.readFileSync(finalApk).equals(VALID_APK_BYTES)).toBe(true);
    const leftovers = fs
      .readdirSync(path.join(userDataDir, 'mobile'))
      .filter(f => f.endsWith('.tmp'));
    expect(leftovers).toHaveLength(0);
  });

  it('electron-main.cjs enforces trusted sender + admin session on dialog:attach-mobile-apk and passes userData/resources env', async () => {
    const electronMainPath = path.resolve(__dirname, '..', '..', 'electron-main.cjs');
    const mainRequire = createRequire(electronMainPath);
    const code = fs.readFileSync(electronMainPath, 'utf8');

    expect(code).toContain("SUPERPOS_USER_DATA_DIR: app.getPath('userData')");
    expect(code).toContain("SUPERPOS_RESOURCES_PATH: process.resourcesPath || ''");

    const validSource = path.join(tmpRoot, 'picked.apk');
    fs.writeFileSync(validSource, VALID_APK_BYTES);

    function loadHandlers({ dialogResult, adminRejected = false }) {
      const handlers = new Map();
      const sandbox = {
        require: id => {
          if (id === 'electron') {
            return {
              app: {
                isPackaged: true,
                getPath: () => tmpRoot,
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
                handle: (ch, fn) => handlers.set(ch, fn),
              },
              safeStorage: { isEncryptionAvailable: () => false },
              shell: { openExternal: vi.fn() },
              session: { defaultSession: { setPermissionRequestHandler: vi.fn() } },
              dialog: { showOpenDialog: vi.fn(async () => dialogResult), showMessageBox: vi.fn() },
            };
          }
          if (id === './electron-ipc-auth-helper.cjs') {
            return {
              assertAdminIpcSession: vi.fn(async () => {
                if (adminRejected) {
                  const err = new Error('IPC_ADMIN_FORBIDDEN');
                  err.code = 'IPC_ADMIN_FORBIDDEN';
                  throw err;
                }
                return { id: 1, roleName: 'admin', mustChangeCredentials: false };
              }),
              readSessionCookieFromEvent: vi.fn(async () => 'tok'),
            };
          }
          return mainRequire(id);
        },
        process: {
          ...process,
          env: { ...process.env, PORT: '3000' },
          resourcesPath: tmpRoot,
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
      return handlers;
    }

    const trustedEvent = { senderFrame: { url: 'http://127.0.0.1:3000/' } };
    const untrustedEvent = { senderFrame: { url: 'https://evil.example/' } };

    // Untrusted sender rejected
    const h1 = loadHandlers({ dialogResult: { canceled: false, filePaths: [validSource] } });
    await expect(h1.get('dialog:attach-mobile-apk')(untrustedEvent)).rejects.toThrow(
      /Untrusted IPC caller/
    );

    // Non-admin rejected
    const hNonAdmin = loadHandlers({
      dialogResult: { canceled: false, filePaths: [validSource] },
      adminRejected: true,
    });
    await expect(hNonAdmin.get('dialog:attach-mobile-apk')(trustedEvent)).rejects.toThrow(
      /IPC_ADMIN_FORBIDDEN/
    );

    // Cancelled dialog returns cancelled: true
    const hCancel = loadHandlers({ dialogResult: { canceled: true, filePaths: [] } });
    const cancelRes = await hCancel.get('dialog:attach-mobile-apk')(trustedEvent);
    expect(cancelRes).toEqual({ success: false, cancelled: true });

    // Valid admin selection copies atomically into <userData>/mobile/YounesPOS.apk
    const okRes = await h1.get('dialog:attach-mobile-apk')(trustedEvent);
    expect(okRes.success).toBe(true);
    expect(okRes.sizeBytes).toBe(VALID_APK_BYTES.length);
    expect(fs.existsSync(path.join(tmpRoot, 'mobile', 'YounesPOS.apk'))).toBe(true);
  });
});
