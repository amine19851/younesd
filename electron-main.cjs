const { app, BrowserWindow, ipcMain, safeStorage, shell, session, dialog } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');
const os = require('os');
const { spawn, execFileSync } = require('child_process');
const { getDatabaseDirectory, shouldCopyInitialDatabase } = require('./electron-db-helper.cjs');
const { getOrCreateDesktopJwtSecret } = require('./electron-secret-helper.cjs');

let mainWindow;
let backendProcess = null;
const BACKEND_PORT = process.env.PORT || 3000;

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

function verifySqliteFileWithNode(targetFilePath, { checkForeignKeys = false } = {}) {
  const { nodeExecutable, serverDir } = resolveNodeAndServerPaths();
  const serverPkgPath = path.join(serverDir, 'package.json');
  const verifyScript = `
    const { createRequire } = require('module');
    const [dbPath, pkgPath, checkFk] = process.argv.slice(1);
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
    } finally {
      testDb.close();
    }
  `;

  try {
    execFileSync(
      nodeExecutable,
      ['-e', verifyScript, targetFilePath, serverPkgPath, checkForeignKeys ? '1' : '0'],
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
    throw new Error(
      `تعذر فحص قاعدة البيانات عبر Node: ${err && err.message ? err.message : String(err)}`
    );
  }
}

function waitForServer(port, maxRetries = 40) {
  return new Promise(resolve => {
    let retries = 0;
    const check = () => {
      const req = http.get(`http://127.0.0.1:${port}/api/health`, res => {
        if (res.statusCode === 200) {
          resolve(true);
        } else if (++retries < maxRetries) {
          setTimeout(check, 250);
        } else {
          resolve(false);
        }
      });
      req.on('error', () => {
        if (++retries < maxRetries) {
          setTimeout(check, 250);
        } else {
          resolve(false);
        }
      });
      req.setTimeout(1000, () => {
        req.destroy();
        if (++retries < maxRetries) {
          setTimeout(check, 250);
        } else {
          resolve(false);
        }
      });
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

async function createWindow() {
  const iconPath = path.join(__dirname, 'public', 'icons', 'icon-512.png');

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
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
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

  // Support F5 and Ctrl+R for instant hard refresh in Electron
  if (mainWindow.webContents && typeof mainWindow.webContents.on === 'function') {
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (
        input.type === 'keyDown' &&
        ((input.control && input.key.toLowerCase() === 'r') || input.key === 'F5')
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
    await waitForServer(BACKEND_PORT, 20);
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools();
  } else {
    // Wait for the local backend to be healthy before loading
    const serverReady = await waitForServer(BACKEND_PORT);
    if (serverReady) {
      mainWindow.loadURL(`http://127.0.0.1:${BACKEND_PORT}`);
    } else {
      const logPath = path.join(app.getPath('userData'), 'logs', 'backend.log');
      const errHtml = `<!doctype html>
<html dir="rtl" style="font-family:system-ui,sans-serif;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
  <div style="text-align:center;max-width:550px;padding:36px;background:#1e293b;border-radius:16px;box-shadow:0 10px 30px rgba(0,0,0,0.5);border:1px solid #334155;">
    <h1 style="color:#ef4444;font-size:24px;margin-bottom:12px;">⚠️ تعذر تشغيل خادم SuperPOS المحلي</h1>
    <p style="color:#94a3b8;font-size:15px;line-height:1.6;margin-bottom:16px;">لم يتمكن النظام من الاتصال بالخادم المحلي على المنفذ ${BACKEND_PORT}. يرجى التحقق من سجل الأخطاء أدناه.</p>
    <div style="background:#0f172a;padding:12px;border-radius:8px;font-size:12px;color:#cbd5e1;word-break:break-all;text-align:left;direction:ltr;margin-bottom:20px;border:1px solid #1e293b;">
      <strong>Log file:</strong><br/>${logPath}
    </div>
    <button onclick="location.reload()" style="padding:12px 28px;background:#2563eb;color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:15px;font-weight:bold;">إعادة المحاولة</button>
  </div>
</html>`;
      mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(errHtml)}`);
    }
  }

  // Graceful show to prevent flickering
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.maximize();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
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

if (ipcMain && typeof ipcMain.handle === 'function') {
  ipcMain.handle('dialog:select-backup-file', async event => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC caller');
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
    return filePaths[0];
  });

  ipcMain.handle('dialog:select-backup-directory', async event => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC caller');
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'اختر مجلد حفظ النسخ الاحتياطية الخارجية (USB / سحابة متزامنة / NAS)',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (canceled || !filePaths || filePaths.length === 0) return null;
    return filePaths[0];
  });

  ipcMain.handle('database:restore', async (event, backupFilePath, options = {}) => {
    if (!isTrustedIpcSender(event)) throw new Error('Untrusted IPC caller');
    if (!backupFilePath || typeof backupFilePath !== 'string') {
      throw new Error('مسار ملف النسخة الاحتياطية غير صالح');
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
      // Verify backup integrity with the bundled Node + server better-sqlite3 before touching live DB
      verifySqliteFileWithNode(effectiveBackupPath, { checkForeignKeys: true });

      // Stop backend server
      await stopBackendGracefully();

      const serverDir = path.join(__dirname, 'server');
      const userDataDir = path.join(app.getPath('userData'), 'data');
      const dbDir = getDatabaseDirectory(app.isPackaged, serverDir, userDataDir);
      const targetDb = path.join(dbDir, 'database.sqlite');

      // Create an automatic safety backup of current live DB before overwriting
      let safetyBackup = null;
      if (fs.existsSync(targetDb)) {
        safetyBackup = path.join(dbDir, `database-pre-restore-${Date.now()}.sqlite`);
        fs.copyFileSync(targetDb, safetyBackup);
      }

      // Copy backup atomically over live DB and rollback on post-copy verification failure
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
        if (safetyBackup && fs.existsSync(safetyBackup)) {
          try {
            fs.copyFileSync(safetyBackup, targetDb);
            for (const suffix of ['-wal', '-shm']) {
              try {
                if (fs.existsSync(targetDb + suffix)) fs.unlinkSync(targetDb + suffix);
              } catch {
                /* ignore */
              }
            }
          } catch {
            /* ignore rollback failure */
          }
        }
        throw restoreErr;
      }

      // Restore companion attachments and non-attachment product uploads atomically with rollback
      const targetUploadsRoot =
        app.isPackaged || dbDir !== serverDir
          ? path.join(dbDir, 'uploads')
          : path.join(__dirname, 'public', 'uploads');

      const copyDirRecursive = async (srcDir, destDir) => {
        fs.mkdirSync(destDir, { recursive: true });
        const entries = fs.readdirSync(srcDir, { withFileTypes: true });
        for (const entry of entries) {
          const srcEntry = path.join(srcDir, entry.name);
          if (entry.isDirectory()) {
            await copyDirRecursive(srcEntry, path.join(destDir, entry.name));
          } else if (entry.isFile()) {
            if (isEncrypted && entry.name.endsWith('.spbak') && passphrase) {
              const outName = entry.name.replace(/\.spbak$/i, '');
              await decryptBackupFile(srcEntry, path.join(destDir, outName), passphrase);
            } else {
              fs.copyFileSync(srcEntry, path.join(destDir, entry.name));
            }
          }
        }
      };

      const companionBase = isEncrypted
        ? backupFilePath.replace(/\.spbak$/i, '').replace(/\.enc$/i, '')
        : backupFilePath;
      const attDir = fs.existsSync(companionBase + '.attachments')
        ? companionBase + '.attachments'
        : backupFilePath + '.attachments';

      if (fs.existsSync(attDir)) {
        const targetAttDir = path.join(targetUploadsRoot, 'attachments');
        const attBackupDir = fs.existsSync(targetAttDir)
          ? path.join(targetUploadsRoot, `attachments-pre-restore-${Date.now()}`)
          : null;
        try {
          if (attBackupDir) {
            fs.renameSync(targetAttDir, attBackupDir);
          }
          await copyDirRecursive(attDir, targetAttDir);
          if (attBackupDir && fs.existsSync(attBackupDir)) {
            fs.rmSync(attBackupDir, { recursive: true, force: true });
          }
        } catch (attErr) {
          try {
            if (fs.existsSync(targetAttDir)) {
              fs.rmSync(targetAttDir, { recursive: true, force: true });
            }
            if (attBackupDir && fs.existsSync(attBackupDir)) {
              fs.renameSync(attBackupDir, targetAttDir);
            }
          } catch {
            /* ignore attachments rollback failure */
          }
          throw attErr;
        }
      }

      const uploadsBackupSrc = fs.existsSync(companionBase + '.uploads')
        ? companionBase + '.uploads'
        : backupFilePath + '.uploads';
      if (fs.existsSync(uploadsBackupSrc)) {
        fs.mkdirSync(targetUploadsRoot, { recursive: true });
        const nonAttBackupDir = path.join(
          path.dirname(targetUploadsRoot),
          `uploads-pre-restore-${Date.now()}`
        );
        const movedEntries = [];
        try {
          const existingEntries = fs.readdirSync(targetUploadsRoot);
          for (const name of existingEntries) {
            if (name === 'attachments' || name.startsWith('attachments-pre-restore-')) continue;
            fs.mkdirSync(nonAttBackupDir, { recursive: true });
            fs.renameSync(path.join(targetUploadsRoot, name), path.join(nonAttBackupDir, name));
            movedEntries.push(name);
          }
          const incomingEntries = fs.readdirSync(uploadsBackupSrc, { withFileTypes: true });
          for (const entry of incomingEntries) {
            if (entry.name === 'attachments') continue;
            const srcEntry = path.join(uploadsBackupSrc, entry.name);
            if (entry.isDirectory()) {
              await copyDirRecursive(srcEntry, path.join(targetUploadsRoot, entry.name));
            } else if (entry.isFile()) {
              if (isEncrypted && entry.name.endsWith('.spbak') && passphrase) {
                const outName = entry.name.replace(/\.spbak$/i, '');
                await decryptBackupFile(
                  srcEntry,
                  path.join(targetUploadsRoot, outName),
                  passphrase
                );
              } else {
                fs.copyFileSync(srcEntry, path.join(targetUploadsRoot, entry.name));
              }
            }
          }
          if (fs.existsSync(nonAttBackupDir)) {
            fs.rmSync(nonAttBackupDir, { recursive: true, force: true });
          }
        } catch (upErr) {
          try {
            for (const entry of fs.readdirSync(targetUploadsRoot)) {
              if (entry === 'attachments' || entry.startsWith('attachments-pre-restore-')) continue;
              fs.rmSync(path.join(targetUploadsRoot, entry), { recursive: true, force: true });
            }
            for (const name of movedEntries) {
              const bk = path.join(nonAttBackupDir, name);
              if (fs.existsSync(bk)) {
                fs.renameSync(bk, path.join(targetUploadsRoot, name));
              }
            }
            if (fs.existsSync(nonAttBackupDir)) {
              fs.rmSync(nonAttBackupDir, { recursive: true, force: true });
            }
          } catch {
            /* ignore uploads rollback failure */
          }
          throw upErr;
        }
      }

      // Restart backend server
      startBackend();
      const ready = await waitForServer(BACKEND_PORT);
      if (!ready) {
        throw new Error('تعذر إعادة تشغيل الخادم بعد الاستعادة');
      }

      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.reload();
      }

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

  ipcMain.handle('system:set-network-config', async (event, config) => {
    if (!isTrustedIpcSender(event)) {
      throw new Error('Unauthorized IPC sender');
    }
    const allowLan = Boolean(config && config.allowLan);
    const restartBackend = config?.restartBackend !== false;
    const cfgPath = path.join(app.getPath('userData'), 'network-config.json');
    const tmpPath = `${cfgPath}.tmp`;
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify({ allowLan }, null, 2), 'utf8');
    fs.renameSync(tmpPath, cfgPath);

    let restarted = false;
    let ready = true;
    if (restartBackend) {
      await stopBackendGracefully();
      startBackend();
      ready = await waitForServer(BACKEND_PORT);
      restarted = true;
    }

    return { success: true, allowLan, restarted, ready };
  });

  ipcMain.handle('system:check-for-updates', async event => {
    if (!isTrustedIpcSender(event)) {
      throw new Error('Unauthorized IPC sender');
    }
    try {
      const { autoUpdater } = require('electron-updater');
      const res = await autoUpdater.checkForUpdates();
      return {
        supported: true,
        updateAvailable: Boolean(
          res?.updateInfo?.version && res.updateInfo.version !== app.getVersion()
        ),
        version: res?.updateInfo?.version || app.getVersion(),
      };
    } catch {
      return {
        supported: false,
        updateAvailable: false,
        version: app.getVersion(),
        reason: 'ELECTRON_UPDATER_NOT_INSTALLED',
      };
    }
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
  const logDir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(logDir, { recursive: true });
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

  let desktopJwtSecret;
  if (app.isPackaged) {
    try {
      desktopJwtSecret =
        safeStorage && typeof safeStorage.isEncryptionAvailable === 'function'
          ? getOrCreateDesktopJwtSecret(app.getPath('userData'), { safeStorage })
          : getOrCreateDesktopJwtSecret(app.getPath('userData'));
    } catch (secretErr) {
      logStream.write(`[error] Failed to prepare desktop JWT secret: ${secretErr.message}\n`);
      if (typeof logStream.end === 'function') logStream.end();
      console.error('Failed to prepare desktop JWT secret:', secretErr.message);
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
    PORT: String(BACKEND_PORT),
    HOST: resolveBackendHost(),
    NODE_ENV: app.isPackaged ? 'production' : process.env.NODE_ENV || 'development',
  };

  if (app.isPackaged && desktopJwtSecret) {
    childEnv.JWT_SECRET = desktopJwtSecret;
  }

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
  });

  if (typeof backendProcess.once === 'function') {
    backendProcess.once('exit', () => {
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

    startBackend();
    createWindow();

    // Auto Updater hook (aligned with pre-update readiness workflow; safe no-op when electron-updater is omitted)
    try {
      const { autoUpdater } = require('electron-updater');
      autoUpdater.autoDownload = false;
      autoUpdater.on('error', err => {
        console.warn('[updater] error:', err?.message || err);
      });
      autoUpdater.on('update-available', info => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('fromMain', {
            type: 'update-available',
            version: info?.version || null,
          });
        }
      });
      autoUpdater.checkForUpdatesAndNotify();
    } catch {
      // electron-updater is omitted in base packaging wave per ADR-BUILD-02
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
