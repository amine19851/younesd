const { app, BrowserWindow, ipcMain, safeStorage, shell, session, dialog } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const { getDatabaseDirectory, shouldCopyInitialDatabase } = require('./electron-db-helper.cjs');
const {
  getOrCreateDesktopJwtSecret,
  getOrCreateDesktopAuditChainKey,
} = require('./electron-secret-helper.cjs');
const {
  assertAdminIpcSession,
  readSessionCookieFromEvent,
} = require('./electron-ipc-auth-helper.cjs');

let mainWindow;
let backendProcess = null;
let backendExitInfo = null;
let BACKEND_PORT = Number(process.env.PORT) || 3000;

function isWindowAvailable(win) {
  return Boolean(win && (typeof win.isDestroyed !== 'function' || !win.isDestroyed()));
}

function hasBackendExited() {
  return backendExitInfo !== null || !backendProcess || typeof backendProcess.exitCode === 'number';
}

function escapeHtmlText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function appendBackendLog(line) {
  try {
    const logDir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    const logFile = path.join(logDir, 'backend.log');
    fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${line}\n`, 'utf8');
  } catch {
    /* non-fatal logging */
  }
}

function resolveWindowIconPath() {
  const candidates = [
    path.join(__dirname, 'dist', 'icons', 'icon.ico'),
    path.join(__dirname, 'dist', 'icons', 'icon-512.png'),
    path.join(__dirname, 'public', 'icons', 'icon.ico'),
    path.join(__dirname, 'public', 'icons', 'icon-512.png'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function buildStartupLoadingHtml(port) {
  return `<!doctype html>
<html dir="rtl" lang="ar" style="font-family:system-ui,sans-serif;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
  <style>
    @keyframes spin { to { transform: rotate(360deg); } }
    .spinner { width:44px;height:44px;border:4px solid #334155;border-top-color:#3b82f6;border-radius:50%;animation:spin 0.9s linear infinite;margin:0 auto 20px; }
  </style>
  <div style="text-align:center;max-width:480px;padding:36px;background:#1e293b;border-radius:16px;box-shadow:0 10px 30px rgba(0,0,0,0.5);border:1px solid #334155;">
    <div class="spinner"></div>
    <h1 style="color:#f8fafc;font-size:22px;margin:0 0 10px;">جاري تشغيل خادم SuperPOS المحلي</h1>
    <p style="color:#94a3b8;font-size:14px;line-height:1.6;margin:0;">يرجى الانتظار بضع لحظات ريثما تكتمل تهيئة قاعدة البيانات على المنفذ ${escapeHtmlText(port)}...</p>
  </div>
</html>`;
}

function buildStartupErrorHtml({ port, logPath, exitInfo }) {
  const detailText = exitInfo
    ? `توقفت عملية الخادم المحلي قبل الجاهزية (exit=${escapeHtmlText(exitInfo.code ?? 'null')}${exitInfo.signal ? `, signal=${escapeHtmlText(exitInfo.signal)}` : ''}${exitInfo.error ? `, error=${escapeHtmlText(exitInfo.error)}` : ''}). يرجى مراجعة سجل الأخطاء أدناه.`
    : `لم يتمكن النظام من الاتصال بالخادم المحلي على المنفذ ${escapeHtmlText(port)} خلال المهلة المحددة. قد يكون الخادم لا يزال يهيئ قاعدة البيانات أو أن المنفذ محجوز أو محظور من جدار الحماية.`;
  const appUrlLiteral = JSON.stringify(`http://127.0.0.1:${port}`);
  return `<!doctype html>
<html dir="rtl" lang="ar" style="font-family:system-ui,sans-serif;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
  <div style="text-align:center;max-width:550px;padding:36px;background:#1e293b;border-radius:16px;box-shadow:0 10px 30px rgba(0,0,0,0.5);border:1px solid #334155;">
    <h1 style="color:#ef4444;font-size:24px;margin-bottom:12px;">⚠️ تعذر تشغيل خادم SuperPOS المحلي</h1>
    <p style="color:#94a3b8;font-size:15px;line-height:1.6;margin-bottom:16px;">${detailText}</p>
    <div style="background:#0f172a;padding:12px;border-radius:8px;font-size:12px;color:#cbd5e1;word-break:break-all;text-align:left;direction:ltr;margin-bottom:20px;border:1px solid #1e293b;">
      <strong>Log file:</strong><br/>${escapeHtmlText(logPath)}
    </div>
    <button type="button" onclick='window.location.replace(${appUrlLiteral})' style="padding:12px 28px;background:#2563eb;color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:15px;font-weight:bold;">إعادة المحاولة</button>
  </div>
</html>`;
}

function isPortAvailable(port) {
  return new Promise(resolve => {
    let net;
    try {
      net = require('net');
    } catch {
      return resolve(true);
    }
    if (!net || typeof net.createServer !== 'function') {
      return resolve(true);
    }
    const probe = net.createServer();
    probe.unref();
    probe.once('error', () => {
      resolve(false);
    });
    probe.listen(port, '127.0.0.1', () => {
      probe.close(() => resolve(true));
    });
  });
}

async function ensureFixedBackendPortAvailable(
  port = BACKEND_PORT,
  maxAttempts = 12,
  delayMs = 250
) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (await isPortAvailable(port)) {
      return true;
    }
    if (attempt < maxAttempts - 1) {
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
  return false;
}

function getAllowedAppOrigins() {
  const origins = new Set([`http://127.0.0.1:${BACKEND_PORT}`, `http://localhost:${BACKEND_PORT}`]);
  if (!app.isPackaged) {
    origins.add('http://localhost:5173');
    origins.add('http://127.0.0.1:5173');
  }
  return origins;
}

function isAllowedAppOriginUrl(targetUrl) {
  if (!targetUrl || typeof targetUrl !== 'string') return false;
  try {
    const parsed = new URL(targetUrl);
    return getAllowedAppOrigins().has(parsed.origin);
  } catch {
    return false;
  }
}

function isAllowedNavigationUrl(targetUrl) {
  if (!targetUrl || typeof targetUrl !== 'string') return false;
  if (targetUrl === 'about:blank' || targetUrl.startsWith('data:text/html')) return true;
  return isAllowedAppOriginUrl(targetUrl);
}

function isSafeExternalOpenUrl(targetUrl) {
  if (!targetUrl || typeof targetUrl !== 'string') return false;
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'https:') return false;
    return parsed.hostname === 'wa.me' || parsed.hostname === 'api.whatsapp.com';
  } catch {
    return false;
  }
}

function isTrustedIpcSender(event) {
  if (!event || !event.senderFrame || !event.senderFrame.url) return false;
  return isAllowedAppOriginUrl(event.senderFrame.url);
}

function resolveBackendHost() {
  if (process.env.HOST) return process.env.HOST;
  if (process.env.SUPERPOS_ALLOW_LAN === '1') return '0.0.0.0';
  try {
    const configPath = path.join(app.getPath('userData'), 'network-config.json');
    if (fs.existsSync(configPath)) {
      const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (cfg && typeof cfg.allowLan === 'boolean') {
        return cfg.allowLan ? '0.0.0.0' : '127.0.0.1';
      }
    }
  } catch {
    /* ignore invalid network config */
  }
  return app.isPackaged ? '127.0.0.1' : '0.0.0.0';
}

function resolveNodeAndServerPaths() {
  const localServerDir = path.join(__dirname, 'server');
  if (app.isPackaged) {
    // In packaged production, use bundled node.exe to guarantee 100% ABI match with better-sqlite3 (ADR-BUILD-02)
    let nodeExecutable = path.join(process.resourcesPath, 'bin', 'node.exe');
    if (!fs.existsSync(nodeExecutable)) {
      nodeExecutable = 'node';
    }
    let serverDir = path.join(process.resourcesPath, 'app.asar.unpacked', 'server');
    if (!fs.existsSync(path.join(serverDir, 'index.js'))) {
      serverDir = localServerDir;
    }
    return { nodeExecutable, serverDir };
  }
  return { nodeExecutable: 'node', serverDir: localServerDir };
}

function getMaxMigrationVersion(migrationsDir) {
  if (!migrationsDir || !fs.existsSync(migrationsDir)) return 0;
  let highest = 0;
  for (const fileName of fs.readdirSync(migrationsDir)) {
    const match = fileName.match(/^(\d+)_/);
    if (match) {
      const version = parseInt(match[1], 10);
      if (version > highest) highest = version;
    }
  }
  return highest;
}

function hashFileSha256(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(bytesRead === buffer.length ? buffer : buffer.subarray(0, bytesRead));
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

function verifyBackupManifestSha256(backupFilePath, plainSqlitePath) {
  const directManifestPath = `${backupFilePath}.manifest.json`;
  const strippedManifestPath = `${backupFilePath.replace(/\.(spbak|enc)$/i, '')}.manifest.json`;
  const manifestPath = fs.existsSync(directManifestPath)
    ? directManifestPath
    : fs.existsSync(strippedManifestPath)
      ? strippedManifestPath
      : null;
  if (!manifestPath) return;

  let manifestData;
  try {
    manifestData = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    throw new Error(
      'BACKUP_MANIFEST_INVALID: تعذر قراءة ملف بصمة النسخة الاحتياطية (.manifest.json)'
    );
  }

  if (manifestData && typeof manifestData.sha256 === 'string' && manifestData.sha256.trim()) {
    const actualSha256 = hashFileSha256(plainSqlitePath);
    if (actualSha256 !== manifestData.sha256.trim()) {
      throw new Error(
        `BACKUP_MANIFEST_MISMATCH: بصمة التحقق للنسخة الاحتياطية لا تطابق ملف الـ manifest (${actualSha256} != ${manifestData.sha256.trim()})`
      );
    }
  }
}

function verifySqliteFileWithNode(
  targetFilePath,
  { checkForeignKeys = false, maxMigrationVersion = 0 } = {}
) {
  const { nodeExecutable, serverDir } = resolveNodeAndServerPaths();
  const serverPkgPath = path.join(serverDir, 'package.json');
  const verifyScript = `
    const { createRequire } = require('module');
    const [dbPath, pkgPath, checkFk, maxVerStr] = process.argv.slice(1);
    const serverRequire = createRequire(pkgPath);
    const Database = serverRequire('better-sqlite3');
    const testDb = new Database(dbPath, { readonly: true });
    try {
      const integrity = testDb.pragma('integrity_check', { simple: true });
      if (integrity !== 'ok' && integrity?.integrity_check !== 'ok') {
        console.error('INTEGRITY_FAILED');
        process.exit(11);
      }
      if (checkFk === '1') {
        const fkViolations = testDb.pragma('foreign_key_check');
        if (Array.isArray(fkViolations) && fkViolations.length > 0) {
          console.error('FK_FAILED');
          process.exit(12);
        }
      }
      const maxVer = Number(maxVerStr || 0);
      if (Number.isFinite(maxVer) && maxVer > 0) {
        const versionRes = testDb.pragma('user_version', { simple: true });
        const backupVersion = Number(versionRes?.user_version ?? versionRes ?? 0);
        if (backupVersion > maxVer) {
          console.error('BACKUP_NEWER_THAN_CODE:' + backupVersion + '>' + maxVer);
          process.exit(13);
        }
      }
    } finally {
      testDb.close();
    }
  `;

  try {
    execFileSync(
      nodeExecutable,
      [
        '-e',
        verifyScript,
        targetFilePath,
        serverPkgPath,
        checkForeignKeys ? '1' : '0',
        String(maxMigrationVersion || 0),
      ],
      { encoding: 'utf8', timeout: 15000 }
    );
  } catch (err) {
    if (err && err.status === 11) {
      throw new Error(
        checkForeignKeys
          ? 'فحص سلامة النسخة الاحتياطية فشل: الملف تالف أو غير صالح'
          : 'فشل التحقق من قاعدة البيانات بعد الاستعادة'
      );
    }
    if (err && err.status === 12) {
      throw new Error('فحص ترابط البيانات فشل: توجد مراجع تالفة في النسخة الاحتياطية');
    }
    if (err && err.status === 13) {
      throw new Error(
        'BACKUP_NEWER_THAN_CODE: هذه النسخة الاحتياطية من إصدار أحدث من التطبيق الحالي؛ حدّث البرنامج أولاً قبل الاستعادة'
      );
    }
    throw new Error(
      `تعذر فحص قاعدة البيانات عبر Node: ${err && err.message ? err.message : String(err)}`
    );
  }
}

function checkpointSqliteWalWithNode(targetFilePath) {
  if (!targetFilePath || !fs.existsSync(targetFilePath)) return;
  const { nodeExecutable, serverDir } = resolveNodeAndServerPaths();
  const serverPkgPath = path.join(serverDir, 'package.json');
  const checkpointScript = `
    const { createRequire } = require('module');
    const [dbPath, pkgPath] = process.argv.slice(1);
    const serverRequire = createRequire(pkgPath);
    const Database = serverRequire('better-sqlite3');
    const liveDb = new Database(dbPath);
    try {
      liveDb.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
      liveDb.close();
    }
  `;
  try {
    execFileSync(nodeExecutable, ['-e', checkpointScript, targetFilePath, serverPkgPath], {
      encoding: 'utf8',
      timeout: 15000,
    });
  } catch {
    /* best effort; caller also preserves raw -wal/-shm files alongside safetyBackup */
  }
}

function createPreRestoreSafetySnapshot(targetDb, dbDir) {
  if (!fs.existsSync(targetDb)) return null;
  checkpointSqliteWalWithNode(targetDb);
  const safetyBackup = path.join(dbDir, `database-pre-restore-${Date.now()}.sqlite`);
  fs.copyFileSync(targetDb, safetyBackup);
  for (const suffix of ['-wal', '-shm']) {
    if (fs.existsSync(targetDb + suffix)) {
      try {
        fs.copyFileSync(targetDb + suffix, safetyBackup + suffix);
      } catch {
        /* ignore sidecar copy error */
      }
    }
  }
  return safetyBackup;
}

function restorePreRestoreSafetySnapshot(safetyBackup, targetDb) {
  if (!safetyBackup || !fs.existsSync(safetyBackup)) return;
  try {
    fs.copyFileSync(safetyBackup, targetDb);
    for (const suffix of ['-wal', '-shm']) {
      try {
        if (fs.existsSync(safetyBackup + suffix)) {
          fs.copyFileSync(safetyBackup + suffix, targetDb + suffix);
        } else if (fs.existsSync(targetDb + suffix)) {
          fs.unlinkSync(targetDb + suffix);
        }
      } catch {
        /* ignore sidecar rollback failure */
      }
    }
  } catch {
    /* ignore rollback failure */
  }
}

function waitForServer(port, maxRetries = 120, options = {}) {
  const { pollIntervalMs = 250, requestTimeoutMs = 1000, shouldAbort = null } = options || {};
  return new Promise(resolve => {
    let retries = 0;
    let resolved = false;
    let retryTimer = null;

    const finish = ok => {
      if (resolved) return;
      resolved = true;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      resolve(ok);
    };

    const scheduleRetry = () => {
      if (resolved) return;
      if (typeof shouldAbort === 'function' && shouldAbort()) {
        return finish(false);
      }
      if (++retries < maxRetries) {
        retryTimer = setTimeout(check, pollIntervalMs);
      } else {
        finish(false);
      }
    };

    const check = () => {
      if (resolved) return;
      if (typeof shouldAbort === 'function' && shouldAbort()) {
        return finish(false);
      }

      let attemptSettled = false;
      const settleAttempt = ok => {
        if (attemptSettled || resolved) return;
        attemptSettled = true;
        if (ok) {
          finish(true);
        } else {
          scheduleRetry();
        }
      };

      try {
        const req = http.get(`http://127.0.0.1:${port}/api/health`, res => {
          if (res && typeof res.resume === 'function') {
            res.resume();
          }
          settleAttempt(Boolean(res && res.statusCode === 200));
        });
        if (req && typeof req.on === 'function') {
          req.on('error', () => {
            settleAttempt(false);
          });
        }
        if (req && typeof req.setTimeout === 'function') {
          req.setTimeout(requestTimeoutMs, () => {
            try {
              if (typeof req.destroy === 'function') req.destroy();
            } catch {
              /* ignore */
            }
            settleAttempt(false);
          });
        }
      } catch {
        settleAttempt(false);
      }
    };

    check();
  });
}

function applyWindowSecurityGuards(win) {
  if (!win || !win.webContents) return;
  const wc = win.webContents;

  if (typeof wc.setWindowOpenHandler === 'function') {
    wc.setWindowOpenHandler(({ url }) => {
      if (url === 'about:blank' || isAllowedNavigationUrl(url)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            webPreferences: {
              nodeIntegration: false,
              contextIsolation: true,
              sandbox: true,
              webSecurity: true,
              preload: path.join(__dirname, 'preload.js'),
            },
          },
        };
      }
      if (isSafeExternalOpenUrl(url) && shell && typeof shell.openExternal === 'function') {
        Promise.resolve(shell.openExternal(url)).catch(() => {});
      }
      return { action: 'deny' };
    });
  }

  if (typeof wc.on === 'function') {
    wc.on('will-navigate', (event, targetUrl) => {
      if (!isAllowedNavigationUrl(targetUrl)) {
        event.preventDefault();
      }
    });
    wc.on('will-attach-webview', event => {
      event.preventDefault();
    });
  }
}

async function createWindow({ portBlocked = false } = {}) {
  const iconPath = resolveWindowIconPath();

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 960,
    minHeight: 550,
    show: false, // Hide until ready-to-show
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
      webSecurity: true,
    },
    icon: iconPath,
  });

  // Register lifecycle hooks BEFORE any await or loadURL so the initial ready-to-show
  // event from the startup loading screen is never missed.
  mainWindow.once('ready-to-show', () => {
    if (!isWindowAvailable(mainWindow)) return;
    mainWindow.show();
    mainWindow.maximize();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  applyWindowSecurityGuards(mainWindow);

  // Clear any stale Service Workers and HTTP/CacheStorage caches to prevent chunk mismatch in desktop Electron
  if (
    mainWindow.webContents &&
    mainWindow.webContents.session &&
    typeof mainWindow.webContents.session.clearStorageData === 'function'
  ) {
    try {
      await mainWindow.webContents.session.clearStorageData({
        storages: ['serviceworkers', 'cachestorage'],
      });
    } catch (err) {
      console.warn('[ELECTRON] Failed to clear stale storage on boot:', err && err.message);
    }
  }

  // Support Ctrl+R / Cmd+R for instant hard refresh in Electron (F5 is reserved for POS Customer Select)
  if (mainWindow.webContents && typeof mainWindow.webContents.on === 'function') {
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (
        input.type === 'keyDown' &&
        (input.control || input.meta) &&
        !input.alt &&
        typeof input.key === 'string' &&
        input.key.toLowerCase() === 'r'
      ) {
        event.preventDefault();
        if (typeof mainWindow.webContents.reloadIgnoringCache === 'function') {
          mainWindow.webContents.reloadIgnoringCache();
        } else if (typeof mainWindow.reload === 'function') {
          mainWindow.reload();
        }
      }
    });
  }

  const isDev = !app.isPackaged;

  if (isDev) {
    await waitForServer(BACKEND_PORT, 40);
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools();
  } else if (portBlocked) {
    const logPath = path.join(app.getPath('userData'), 'logs', 'backend.log');
    appendBackendLog(
      `[port-blocked] Port ${BACKEND_PORT} is already in use; refusing fallback port to preserve offline Outbox origin.`
    );
    const errHtml = `<!doctype html>
<html dir="rtl" style="font-family:system-ui,sans-serif;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
  <div style="text-align:center;max-width:560px;padding:36px;background:#1e293b;border-radius:16px;box-shadow:0 10px 30px rgba(0,0,0,0.5);border:1px solid #334155;">
    <h1 style="color:#ef4444;font-size:24px;margin-bottom:12px;">⚠️ المنفذ ${escapeHtmlText(BACKEND_PORT)} محجوز حالياً</h1>
    <p style="color:#94a3b8;font-size:15px;line-height:1.7;margin-bottom:16px;">رفض التطبيق الانتقال إلى منفذ بديل لحماية عمليات البيع المحفوظة دون اتصال (Outbox). قد تكون هناك نسخة سابقة من SuperPOS لا تزال تغلق أو برنامج آخر يستخدم المنفذ ${escapeHtmlText(BACKEND_PORT)}. أغلق البرنامج الشاغل ثم أعد تشغيل SuperPOS.</p>
    <div style="background:#0f172a;padding:12px;border-radius:8px;font-size:12px;color:#cbd5e1;word-break:break-all;text-align:left;direction:ltr;margin-bottom:20px;border:1px solid #1e293b;">
      <strong>Log file:</strong><br/>${escapeHtmlText(logPath)}
    </div>
    <button onclick="window.close()" style="padding:12px 28px;background:#dc2626;color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:15px;font-weight:bold;">إغلاق النافذة</button>
  </div>
</html>`;
    mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(errHtml)}`);
  } else {
    // Show immediate loading UI while waiting for local backend health check (avoids slow silent startup)
    mainWindow.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(buildStartupLoadingHtml(BACKEND_PORT))}`
    );

    const serverReady = await waitForServer(BACKEND_PORT, 120, {
      shouldAbort: hasBackendExited,
    });
    if (!isWindowAvailable(mainWindow)) return;

    if (serverReady) {
      mainWindow.loadURL(`http://127.0.0.1:${BACKEND_PORT}`);
    } else {
      const logPath = path.join(app.getPath('userData'), 'logs', 'backend.log');
      const errHtml = buildStartupErrorHtml({
        port: BACKEND_PORT,
        logPath,
        exitInfo: backendExitInfo,
      });
      mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(errHtml)}`);
    }
  }
}

// Window Display & Sizing IPC Handlers with senderFrame verification
if (ipcMain && typeof ipcMain.on === 'function') {
  ipcMain.on('window:set-fullscreen', (event, isFullscreen) => {
    if (!isTrustedIpcSender(event)) return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setFullScreen(Boolean(isFullscreen));
    }
  });

  ipcMain.on('window:set-mode', (event, mode) => {
    if (!isTrustedIpcSender(event)) return;
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mode === 'fullscreen') {
      mainWindow.setFullScreen(true);
    } else if (mode === 'maximized') {
      mainWindow.setFullScreen(false);
      mainWindow.maximize();
    } else if (mode === 'windowed') {
      mainWindow.setFullScreen(false);
      mainWindow.unmaximize();
      mainWindow.setSize(1200, 800);
      mainWindow.center();
    }
  });
}

const APPROVED_RESTORE_TTL_MS = 10 * 60 * 1000;
const approvedRestorePaths = new Map();

function pruneExpiredRestorePaths(now = Date.now()) {
  for (const [resolvedPath, expiresAt] of approvedRestorePaths.entries()) {
    if (expiresAt <= now) {
      approvedRestorePaths.delete(resolvedPath);
    }
  }
}

function approveRestorePath(filePath, now = Date.now()) {
  if (!filePath || typeof filePath !== 'string') return;
  pruneExpiredRestorePaths(now);
  approvedRestorePaths.set(path.resolve(filePath), now + APPROVED_RESTORE_TTL_MS);
}

function isApprovedRestorePath(filePath, now = Date.now()) {
  if (!filePath || typeof filePath !== 'string') return false;
  pruneExpiredRestorePaths(now);
  const expiresAt = approvedRestorePaths.get(path.resolve(filePath));
  return typeof expiresAt === 'number' && expiresAt > now;
}

function consumeApprovedRestorePath(filePath) {
  if (!filePath || typeof filePath !== 'string') return;
  approvedRestorePaths.delete(path.resolve(filePath));
}

const SECURITY_LOG_MAX_BYTES = 5 * 1024 * 1024;

function appendDesktopSecurityEvent(eventType, details = {}) {
  try {
    const logPath = path.join(app.getPath('userData'), 'security-events.log');
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    if (fs.existsSync(logPath) && fs.statSync(logPath).size >= SECURITY_LOG_MAX_BYTES) {
      const rotated = `${logPath}.1`;
      if (fs.existsSync(rotated)) fs.unlinkSync(rotated);
      fs.renameSync(logPath, rotated);
    }
    const entry = JSON.stringify({
      ts: new Date().toISOString(),
      event: eventType,
      ...details,
    });
    fs.appendFileSync(logPath, `${entry}\n`, 'utf8');
  } catch {
    // Non-fatal: security event logging must never crash IPC handling
  }
}

async function requireAdminIpcSession(event, channel) {
  try {
    return await assertAdminIpcSession(event, {
      backendPort: BACKEND_PORT,
      httpModule: http,
    });
  } catch (err) {
    appendDesktopSecurityEvent('ipc_admin_auth_rejected', {
      channel,
      code: err?.code || 'IPC_ADMIN_AUTH_FAILED',
    });
    throw err;
  }
}

if (ipcMain && typeof ipcMain.handle === 'function') {
  ipcMain.handle('dialog:select-backup-file', async event => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC caller');
    await requireAdminIpcSession(event, 'dialog:select-backup-file');
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'اختر ملف النسخة الاحتياطية لاستعادتها',
      filters: [
        {
          name: 'SuperPOS Backup (*.db, *.spbak)',
          extensions: ['db', 'sqlite', 'sqlite3', 'spbak', 'enc'],
        },
        { name: 'All Files (*.*)', extensions: ['*'] },
      ],
      properties: ['openFile'],
    });
    if (canceled || !filePaths || filePaths.length === 0) return null;
    approveRestorePath(filePaths[0]);
    return filePaths[0];
  });

  ipcMain.handle('dialog:select-backup-directory', async event => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC caller');
    await requireAdminIpcSession(event, 'dialog:select-backup-directory');
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'اختر مجلد حفظ النسخ الاحتياطية الخارجية (USB / سحابة متزامنة / NAS)',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (canceled || !filePaths || filePaths.length === 0) return null;
    return filePaths[0];
  });

  ipcMain.handle('dialog:attach-mobile-apk', async event => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC caller');
    await requireAdminIpcSession(event, 'dialog:attach-mobile-apk');
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'اختر ملف تطبيق الهاتف YounesPOS.apk لإرفاقه بالخادم',
      filters: [{ name: 'Android Package (*.apk)', extensions: ['apk'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths || filePaths.length === 0) {
      return { success: false, cancelled: true };
    }
    const { serverDir: resolvedServerDir } = resolveNodeAndServerPaths();
    const candidateUtil = path.join(resolvedServerDir, 'utils', 'apkDownload.js');
    const apkUtilPath = fs.existsSync(candidateUtil)
      ? candidateUtil
      : path.join(__dirname, 'server', 'utils', 'apkDownload.js');
    const { installUserMobileApkFile } = require(apkUtilPath);
    const installed = installUserMobileApkFile(filePaths[0], app.getPath('userData'));
    appendDesktopSecurityEvent('mobile_apk_attached', {
      sizeBytes: installed.sizeBytes,
    });
    return installed;
  });

  ipcMain.handle('database:restore', async (event, backupFilePath, options = {}) => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC caller');
    await requireAdminIpcSession(event, 'database:restore');
    if (!backupFilePath || typeof backupFilePath !== 'string') {
      throw new Error('مسار ملف النسخة الاحتياطية غير صالح');
    }
    if (!isApprovedRestorePath(backupFilePath)) {
      appendDesktopSecurityEvent('restore_rejected_unapproved_path', {});
      throw new Error(
        'RESTORE_PATH_NOT_APPROVED: يجب اختيار ملف النسخة الاحتياطية عبر نافذة اختيار الملف أولاً'
      );
    }
    if (!fs.existsSync(backupFilePath)) {
      throw new Error('ملف النسخة الاحتياطية المحدد غير موجود');
    }

    const { serverDir: resolvedServerDir } = resolveNodeAndServerPaths();
    const { isEncryptedBackupFile, decryptBackupFile } = require(
      path.join(resolvedServerDir, 'services', 'backupCrypto.js')
    );

    const passphrase = typeof options?.passphrase === 'string' ? options.passphrase : '';
    const isEncrypted = await isEncryptedBackupFile(backupFilePath);
    let decryptedTempPath = null;
    let effectiveBackupPath = backupFilePath;

    if (isEncrypted) {
      if (!passphrase) {
        throw new Error('ENCRYPTED_BACKUP_PASSWORD_REQUIRED');
      }
      decryptedTempPath = path.join(os.tmpdir(), `superpos-restore-${Date.now()}.sqlite`);
      await decryptBackupFile(backupFilePath, decryptedTempPath, passphrase);
      effectiveBackupPath = decryptedTempPath;
    }

    try {
      // Verify backup integrity, schema version, and manifest SHA-256 before touching live DB
      const maxMigrationVersion = getMaxMigrationVersion(
        path.join(resolvedServerDir, 'migrations')
      );
      verifySqliteFileWithNode(effectiveBackupPath, {
        checkForeignKeys: true,
        maxMigrationVersion,
      });
      verifyBackupManifestSha256(backupFilePath, effectiveBackupPath);

      // Stop backend server
      await stopBackendGracefully();

      const serverDir = path.join(__dirname, 'server');
      const userDataDir = path.join(app.getPath('userData'), 'data');
      const dbDir = getDatabaseDirectory(app.isPackaged, serverDir, userDataDir);
      const targetDb = path.join(dbDir, 'database.sqlite');

      // Checkpoint WAL and capture pre-restore safety snapshot (DB + -wal/-shm) before overwriting
      const safetyBackup = createPreRestoreSafetySnapshot(targetDb, dbDir);

      // Copy backup over live DB and rollback cleanly on post-copy verification failure
      try {
        fs.copyFileSync(effectiveBackupPath, targetDb);
        for (const suffix of ['-wal', '-shm']) {
          try {
            if (fs.existsSync(targetDb + suffix)) {
              fs.unlinkSync(targetDb + suffix);
            }
          } catch {
            /* ignore */
          }
        }

        verifySqliteFileWithNode(targetDb, { checkForeignKeys: false });
      } catch (restoreErr) {
        restorePreRestoreSafetySnapshot(safetyBackup, targetDb);
        throw restoreErr;
      }

      // Restore companion attachments and non-attachment product uploads atomically with rollback
      const { restoreCompanionDirsAsync } = require(
        path.join(resolvedServerDir, 'services', 'backupCompanionHelper.js')
      );
      const targetUploadsRoot =
        app.isPackaged || dbDir !== serverDir
          ? path.join(dbDir, 'uploads')
          : path.join(__dirname, 'public', 'uploads');

      try {
        await restoreCompanionDirsAsync({
          srcBackupPath: backupFilePath,
          targetUploadsRoot,
          isEncrypted,
          passphrase,
          decryptFileFn: decryptBackupFile,
        });
      } catch (companionErr) {
        restorePreRestoreSafetySnapshot(safetyBackup, targetDb);
        throw companionErr;
      }

      // Restart backend server
      startBackend();
      const ready = await waitForServer(BACKEND_PORT, 120, { shouldAbort: hasBackendExited });
      if (!ready) {
        throw new Error('تعذر إعادة تشغيل الخادم بعد الاستعادة');
      }

      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.reload();
      }

      consumeApprovedRestorePath(backupFilePath);
      appendDesktopSecurityEvent('database_restored', { encrypted: isEncrypted });
      return { success: true };
    } finally {
      if (decryptedTempPath && fs.existsSync(decryptedTempPath)) {
        try {
          fs.unlinkSync(decryptedTempPath);
        } catch {
          /* ignore */
        }
      }
    }
  });

  ipcMain.handle('database:golive-reset', async (event, payload = {}) => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC caller');
    const adminSession = await requireAdminIpcSession(event, 'database:golive-reset');

    const mode = typeof payload?.mode === 'string' ? payload.mode.trim() : '';
    const allowedModes = new Set(['operational_reset', 'clean_slate_keep_setup', 'factory_wipe']);
    if (!allowedModes.has(mode)) {
      throw new Error('INVALID_RESET_MODE: وضع التصفير المحدد غير صالح');
    }

    const confirmationPhrase =
      typeof payload?.confirmationPhrase === 'string' ? payload.confirmationPhrase.trim() : '';
    if (confirmationPhrase !== 'تأكيد الانطلاق') {
      throw new Error('INVALID_CONFIRMATION_PHRASE: عبارة التأكيد غير مطابقة');
    }

    const pin = typeof payload?.pin === 'string' ? payload.pin.trim() : '';
    if (!pin) {
      throw new Error('PIN_REQUIRED: يجب إدخال الرمز السري (PIN) للمدير');
    }

    // 1. Verify Admin PIN + lock state + open shifts against live backend BEFORE stopping it
    const cookieValue = await readSessionCookieFromEvent(event, BACKEND_PORT);
    if (!cookieValue) {
      throw new Error('IPC_ADMIN_SESSION_REQUIRED: جلسة المدير غير صالحة');
    }

    const verifyPinRes = await new Promise((resolve, reject) => {
      const bodyStr = JSON.stringify({ pin });
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: BACKEND_PORT,
          path: '/api/system/golive-reset/verify-pin',
          method: 'POST',
          headers: {
            Cookie: `session_token=${cookieValue}`,
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(bodyStr),
            Accept: 'application/json',
          },
          timeout: 8000,
        },
        res => {
          const chunks = [];
          res.on('data', c => chunks.push(c));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            let parsed = null;
            try {
              parsed = raw ? JSON.parse(raw) : null;
            } catch {
              parsed = null;
            }
            resolve({ status: res.statusCode || 0, body: parsed });
          });
        }
      );
      req.on('timeout', () => req.destroy(new Error('انتهت مهلة التحقق من الرمز السري للمدير')));
      req.on('error', err => reject(err));
      req.write(bodyStr);
      req.end();
    });

    if (verifyPinRes.status !== 200 || !verifyPinRes.body?.verified) {
      appendDesktopSecurityEvent('golive_reset_pin_rejected', {
        mode,
        status: verifyPinRes.status,
        code: verifyPinRes.body?.code || 'PIN_VERIFY_FAILED',
      });
      throw new Error(
        verifyPinRes.body?.error || 'فشل التحقق من الرمز السري للمدير أو أن التصفير مقفل'
      );
    }

    const { nodeExecutable, serverDir: resolvedServerDir } = resolveNodeAndServerPaths();
    const helperScript = path.join(resolvedServerDir, 'scripts', 'run-golive-reset.js');
    const serverDir = path.join(__dirname, 'server');
    const userDataDir = path.join(app.getPath('userData'), 'data');
    const dbDir = getDatabaseDirectory(app.isPackaged, serverDir, userDataDir);
    const targetDb = path.join(dbDir, 'database.sqlite');
    const backupsDir = path.join(dbDir, 'backups');
    const targetUploadsRoot =
      app.isPackaged || dbDir !== serverDir
        ? path.join(dbDir, 'uploads')
        : path.join(__dirname, 'public', 'uploads');

    const stagingDbPath = path.join(
      os.tmpdir(),
      `superpos-golive-staging-${Date.now()}-${process.pid}.sqlite`
    );

    const helperLogDir = path.join(app.getPath('userData'), 'logs');
    const helperEnv = {
      ...process.env,
      DATABASE_DIR: dbDir,
      LOGS_DIR: helperLogDir,
    };
    if (app.isPackaged) {
      const secretOpts =
        safeStorage && typeof safeStorage.isEncryptionAvailable === 'function'
          ? { safeStorage }
          : undefined;
      helperEnv.AUDIT_CHAIN_KEY = getOrCreateDesktopAuditChainKey(
        app.getPath('userData'),
        secretOpts
      );
      try {
        helperEnv.JWT_SECRET = getOrCreateDesktopJwtSecret(app.getPath('userData'), secretOpts);
      } catch {
        /* run-golive-reset.js does not require JWT_SECRET */
      }
    }

    const runGoLiveHelper = helperPayload => {
      try {
        const stdout = execFileSync(nodeExecutable, [helperScript], {
          input: JSON.stringify(helperPayload),
          env: helperEnv,
          encoding: 'utf8',
          timeout: 60000,
        });
        const lines = String(stdout || '')
          .trim()
          .split(/\r?\n/)
          .filter(Boolean);
        return JSON.parse(lines[lines.length - 1] || '{}');
      } catch (err) {
        const stderrText = err?.stderr ? String(err.stderr).trim() : '';
        try {
          const parsedErr = JSON.parse(stderrText.split(/\r?\n/).filter(Boolean).pop() || '{}');
          if (parsedErr?.error) {
            throw new Error(
              parsedErr.code ? `${parsedErr.code}: ${parsedErr.error}` : parsedErr.error
            );
          }
        } catch (nested) {
          if (nested && nested.message && nested !== err && !stderrText.startsWith('{')) {
            /* fall through */
          } else if (nested && nested.message) {
            throw nested;
          }
        }
        throw new Error(
          `تعذر تجهيز قاعدة البيانات النظيفة: ${err && err.message ? err.message : String(err)}`
        );
      }
    };

    // 2. Gracefully stop backend so backup + fresh DB build + swap are 100% atomic with zero writers
    await stopBackendGracefully();

    let prepareResult = null;
    let safetyBackup = null;
    let swapped = false;
    try {
      prepareResult = runGoLiveHelper({
        action: 'prepare',
        sourceDbPath: targetDb,
        stagingDbPath,
        backupsDir,
        uploadsDir: targetUploadsRoot,
        mode,
        options: payload.options || {},
        actor: adminSession.fullName || 'admin',
        actorId: adminSession.id ?? null,
        allowOverrideLock: Boolean(verifyPinRes.body?.allowOverrideLock),
      });

      if (!prepareResult || !prepareResult.ok) {
        throw new Error(prepareResult?.error || 'فشل إنشاء قاعدة البيانات النظيفة');
      }

      // 3. Create pre-swap rollback snapshot & atomically replace live DB
      safetyBackup = createPreRestoreSafetySnapshot(targetDb, dbDir);
      try {
        fs.copyFileSync(stagingDbPath, targetDb);
        for (const suffix of ['-wal', '-shm']) {
          try {
            if (fs.existsSync(targetDb + suffix)) fs.unlinkSync(targetDb + suffix);
          } catch {
            /* ignore */
          }
        }
        verifySqliteFileWithNode(targetDb, { checkForeignKeys: true });
        swapped = true;
      } catch (swapErr) {
        restorePreRestoreSafetySnapshot(safetyBackup, targetDb);
        throw swapErr;
      }

      // 4. Clean up uploads (and optional old test backups in factory_wipe mode)
      let cleanupResult = null;
      try {
        cleanupResult = runGoLiveHelper({
          action: 'post-swap-cleanup',
          uploadsDir: targetUploadsRoot,
          backupsDir,
          keepBackupPath: prepareResult.backupPath,
          mode,
          keepProducts: mode === 'operational_reset' && payload?.options?.keepProducts !== false,
          keptImageNames: prepareResult.keptImageNames || [],
          deleteOldBackups: Boolean(payload?.options?.deleteOldBackups),
        });
      } catch {
        /* non-fatal post-swap media cleanup */
      }

      // 5. Restart backend on the fresh DB and clear cached renderer storage
      startBackend();
      const ready = await waitForServer(BACKEND_PORT, 120, { shouldAbort: hasBackendExited });
      if (!ready) {
        throw new Error('تعذر إعادة تشغيل الخادم بعد التصفير');
      }

      if (
        mainWindow &&
        !mainWindow.isDestroyed() &&
        mainWindow.webContents?.session &&
        typeof mainWindow.webContents.session.clearStorageData === 'function'
      ) {
        try {
          await mainWindow.webContents.session.clearStorageData({
            storages: ['serviceworkers', 'cachestorage'],
          });
        } catch {
          /* non-fatal */
        }
      }

      appendDesktopSecurityEvent('database_golive_reset', {
        mode,
        dbEpoch: prepareResult.dbEpoch,
        backupFileName: prepareResult.backupFileName,
      });

      return {
        success: true,
        mode,
        dbEpoch: prepareResult.dbEpoch,
        preResetBackupPath: prepareResult.backupPath,
        preResetBackupFile: prepareResult.backupFileName,
        preservedCounts: prepareResult.preservedCounts,
        cleanup: cleanupResult,
      };
    } catch (err) {
      if (!swapped) {
        // Ensure backend comes back up cleanly if reset failed before swap
        try {
          startBackend();
          await waitForServer(BACKEND_PORT, 80, { shouldAbort: hasBackendExited });
        } catch {
          /* best effort recovery */
        }
      }
      throw err;
    } finally {
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          if (fs.existsSync(stagingDbPath + suffix)) fs.unlinkSync(stagingDbPath + suffix);
        } catch {
          /* ignore staging cleanup */
        }
      }
    }
  });

  ipcMain.handle('system:set-network-config', async (event, config) => {
    if (!isTrustedIpcSender(event)) {
      throw new Error('Unauthorized IPC sender');
    }
    await requireAdminIpcSession(event, 'system:set-network-config');
    const allowLan = Boolean(config && config.allowLan);
    const restartBackend = config?.restartBackend !== false;
    const onlyIfChanged = Boolean(config && config.onlyIfChanged);
    const cfgPath = path.join(app.getPath('userData'), 'network-config.json');

    let cfgExists = false;
    let previousAllowLan = false;
    try {
      if (fs.existsSync(cfgPath)) {
        cfgExists = true;
        const existingCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        previousAllowLan = Boolean(existingCfg && existingCfg.allowLan);
      }
    } catch {
      previousAllowLan = false;
    }

    if (onlyIfChanged && cfgExists && allowLan === previousAllowLan) {
      return { success: true, allowLan, restarted: false, ready: true };
    }

    if (allowLan && !previousAllowLan && app.isPackaged && dialog && dialog.showMessageBox) {
      const { response } = await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        buttons: ['إلغاء', 'تفعيل الشبكة المحلية'],
        defaultId: 0,
        cancelId: 0,
        title: 'تحذير أمني — تعريض الخادم على الشبكة المحلية',
        message: 'سيتم فتح الخادم المحلي (0.0.0.0) لتمكين اتصال الهواتف على شبكة Wi-Fi المحلية.',
        detail: 'لا تفعّل هذا الخيار إلا على شبكة محل موثوقة ومحمية بكلمة مرور. هل تريد المتابعة؟',
      });
      if (response !== 1) {
        appendDesktopSecurityEvent('network_config_cancelled', {
          previousAllowLan,
          requestedAllowLan: allowLan,
        });
        return {
          success: false,
          cancelled: true,
          allowLan: previousAllowLan,
          restarted: false,
          ready: true,
        };
      }
    }

    const tmpPath = `${cfgPath}.tmp`;
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify({ allowLan }, null, 2), 'utf8');
    fs.renameSync(tmpPath, cfgPath);

    if (allowLan !== previousAllowLan) {
      appendDesktopSecurityEvent('network_config_changed', {
        previousAllowLan,
        allowLan,
        restartBackend,
      });
    }

    let restarted = false;
    let ready = true;
    if (restartBackend) {
      await stopBackendGracefully();
      startBackend();
      ready = await waitForServer(BACKEND_PORT, 120, { shouldAbort: hasBackendExited });
      restarted = true;
    }

    return { success: true, allowLan, restarted, ready };
  });

  ipcMain.handle('system:check-for-updates', async event => {
    if (!isTrustedIpcSender(event)) {
      throw new Error('Unauthorized IPC sender');
    }
    return {
      supported: false,
      updateAvailable: false,
      version: app.getVersion(),
      reason: 'ELECTRON_UPDATER_NOT_INSTALLED',
    };
  });

  ipcMain.handle('system:open-logs-folder', async event => {
    if (!isTrustedIpcSender(event)) {
      throw new Error('Unauthorized IPC sender');
    }
    await requireAdminIpcSession(event, 'system:open-logs-folder');
    const logDir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    if (shell && typeof shell.openPath === 'function') {
      const openErr = await shell.openPath(logDir);
      if (openErr) {
        return { success: false, path: logDir, error: openErr };
      }
    }
    return { success: true, path: logDir };
  });
}

function startBackend() {
  const serverDir = path.join(__dirname, 'server');
  const userDataDir = path.join(app.getPath('userData'), 'data');

  const dbDir = getDatabaseDirectory(app.isPackaged, serverDir, userDataDir);
  fs.mkdirSync(dbDir, { recursive: true });

  // Copy initial DB if it doesn't exist in dbDir
  const sourceDb = path.join(serverDir, 'database.sqlite');
  const destDb = path.join(dbDir, 'database.sqlite');

  if (shouldCopyInitialDatabase(sourceDb, destDb)) {
    try {
      fs.copyFileSync(path.resolve(sourceDb), path.resolve(destDb), fs.constants.COPYFILE_EXCL);
    } catch (copyErr) {
      console.warn('Initial DB copy skipped or failed:', copyErr.message);
    }
  }

  // Set up production logging to %APPDATA%/logs/backend.log with 5MB rotation
  // and migrate any legacy server-errors.jsonl from userData/data/logs so all logs share one folder.
  const logDir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  try {
    const legacyLogsDir = path.join(dbDir, 'logs');
    if (path.resolve(legacyLogsDir) !== path.resolve(logDir) && fs.existsSync(legacyLogsDir)) {
      for (const fname of ['server-errors.jsonl', 'server-errors.jsonl.1']) {
        const legacyPath = path.join(legacyLogsDir, fname);
        const unifiedPath = path.join(logDir, fname);
        if (fs.existsSync(legacyPath) && !fs.existsSync(unifiedPath)) {
          fs.copyFileSync(legacyPath, unifiedPath);
        }
      }
    }
  } catch {
    /* non-fatal legacy log unification */
  }
  const logFile = path.join(logDir, 'backend.log');
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size >= 5 * 1024 * 1024) {
      const rotated = `${logFile}.1`;
      if (fs.existsSync(rotated)) fs.unlinkSync(rotated);
      fs.renameSync(logFile, rotated);
    }
  } catch {
    /* ignore log rotation failure */
  }
  const logStream = fs.createWriteStream(logFile, { flags: 'a' });
  if (typeof logStream.on === 'function') {
    logStream.on('error', () => {
      /* ignore log stream errors so logging failure never crashes main process */
    });
  }

  let desktopJwtSecret;
  let desktopAuditChainKey;
  if (app.isPackaged) {
    const secretOpts =
      safeStorage && typeof safeStorage.isEncryptionAvailable === 'function'
        ? { safeStorage }
        : undefined;
    try {
      desktopJwtSecret = getOrCreateDesktopJwtSecret(app.getPath('userData'), secretOpts);
    } catch (secretErr) {
      backendExitInfo = {
        code: null,
        signal: null,
        error: `JWT_SECRET_ERROR: ${secretErr.message}`,
      };
      logStream.write(`[error] Failed to prepare desktop JWT secret: ${secretErr.message}\n`);
      if (typeof logStream.end === 'function') logStream.end();
      console.error('Failed to prepare desktop JWT secret:', secretErr.message);
      return false;
    }
    try {
      desktopAuditChainKey = getOrCreateDesktopAuditChainKey(app.getPath('userData'), secretOpts);
    } catch (auditErr) {
      backendExitInfo = {
        code: null,
        signal: null,
        error: `AUDIT_CHAIN_KEY_ERROR: ${auditErr.message}`,
      };
      logStream.write(`[error] Failed to prepare desktop audit chain key: ${auditErr.message}\n`);
      if (typeof logStream.end === 'function') logStream.end();
      console.error('Failed to prepare desktop audit chain key:', auditErr.message);
      return false;
    }
  }

  const { nodeExecutable, serverDir: resolvedServerDir } = resolveNodeAndServerPaths();
  const serverPath = path.join(resolvedServerDir, 'index.js');

  logStream.write(
    `[boot] Starting backend via: ${nodeExecutable} ${serverPath} at ${new Date().toISOString()}\n`
  );

  const childEnv = {
    ...process.env,
    DATABASE_DIR: dbDir,
    LOGS_DIR: logDir,
    SUPERPOS_USER_DATA_DIR: app.getPath('userData'),
    SUPERPOS_RESOURCES_PATH: process.resourcesPath || '',
    PORT: String(BACKEND_PORT),
    HOST: resolveBackendHost(),
    NODE_ENV: app.isPackaged ? 'production' : process.env.NODE_ENV || 'development',
  };

  if (app.isPackaged && desktopJwtSecret) {
    childEnv.JWT_SECRET = desktopJwtSecret;
  }
  if (app.isPackaged && desktopAuditChainKey) {
    childEnv.AUDIT_CHAIN_KEY = desktopAuditChainKey;
  }

  backendExitInfo = null;
  backendProcess = spawn(nodeExecutable, [serverPath], {
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });

  if (backendProcess.stdout) {
    backendProcess.stdout.pipe(logStream);
  }
  if (backendProcess.stderr) {
    backendProcess.stderr.pipe(logStream);
  }

  backendProcess.on('error', err => {
    console.error('Failed to start backend process.', err);
    logStream.write(`[error] Failed to start backend: ${err.message}\n`);
    backendExitInfo = {
      code: null,
      signal: null,
      error: err && err.message ? err.message : String(err),
    };
    backendProcess = null;
  });

  if (typeof backendProcess.once === 'function') {
    backendProcess.once('exit', (code, signal) => {
      backendExitInfo = { code, signal };
      backendProcess = null;
      if (typeof logStream.end === 'function') {
        logStream.end();
      }
    });
  }

  return true;
}

function stopBackendGracefully() {
  return new Promise(resolve => {
    if (!backendProcess || backendProcess.exitCode !== null) {
      backendProcess = null;
      return resolve();
    }

    let finished = false;
    const finish = () => {
      if (!finished) {
        finished = true;
        backendProcess = null;
        resolve();
      }
    };

    const timer = setTimeout(() => {
      if (!finished && backendProcess) {
        try {
          backendProcess.kill();
        } catch {
          /* ignore */
        }
        finish();
      }
    }, 45000);

    backendProcess.once('exit', () => {
      clearTimeout(timer);
      finish();
    });

    try {
      if (backendProcess.connected) {
        backendProcess.send({ type: 'SHUTDOWN' });
      } else {
        backendProcess.kill(process.platform === 'win32' ? undefined : 'SIGTERM');
      }
    } catch {
      clearTimeout(timer);
      finish();
    }
  });
}

if (app && app.commandLine && typeof app.commandLine.appendSwitch === 'function') {
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
}

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  // App lifecycle
  app.whenReady().then(() => {
    if (
      session &&
      session.defaultSession &&
      typeof session.defaultSession.setPermissionRequestHandler === 'function'
    ) {
      session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
        const originUrl = typeof webContents?.getURL === 'function' ? webContents.getURL() : '';
        const allowedOrigin = isAllowedNavigationUrl(originUrl);
        if (allowedOrigin && (permission === 'media' || permission === 'clipboard-read')) {
          return callback(true);
        }
        return callback(false);
      });
    }

    if (
      session &&
      session.defaultSession &&
      typeof session.defaultSession.setPermissionCheckHandler === 'function'
    ) {
      session.defaultSession.setPermissionCheckHandler(
        (webContents, permission, requestingOrigin) => {
          const originUrl =
            requestingOrigin ||
            (typeof webContents?.getURL === 'function' ? webContents.getURL() : '');
          const allowedOrigin = isAllowedNavigationUrl(originUrl);
          return Boolean(
            allowedOrigin &&
            (permission === 'media' ||
              permission === 'mediaKeySystem' ||
              permission === 'clipboard-read')
          );
        }
      );
    }

    const bootDesktop = (options = {}) => {
      if (options.portBlocked) {
        createWindow({ portBlocked: true });
        return;
      }
      startBackend();
      createWindow();
    };

    if (!process.env.PORT && app.isPackaged) {
      void ensureFixedBackendPortAvailable(BACKEND_PORT)
        .then(available => {
          if (!available) {
            console.error(
              `[electron] Port ${BACKEND_PORT} is already in use; refusing fallback port to preserve offline Outbox origin.`
            );
            bootDesktop({ portBlocked: true });
            return;
          }
          bootDesktop();
        })
        .catch(() => bootDesktop());
    } else {
      bootDesktop();
    }
  });

  let isQuitting = false;
  app.on('before-quit', async event => {
    if (!isQuitting) {
      isQuitting = true;
      event.preventDefault();
      await stopBackendGracefully();
      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}
