const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');
const { spawn } = require('child_process');
const { getDatabaseDirectory, shouldCopyInitialDatabase } = require('./electron-db-helper.cjs');
const { getOrCreateDesktopJwtSecret } = require('./electron-secret-helper.cjs');

let mainWindow;
let backendProcess = null;
const BACKEND_PORT = process.env.PORT || 3000;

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
      preload: path.join(__dirname, 'preload.js'),
      webSecurity: true,
    },
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
  });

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

// Window Display & Sizing IPC Handlers
if (ipcMain && typeof ipcMain.on === 'function') {
  ipcMain.on('window:set-fullscreen', (event, isFullscreen) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setFullScreen(Boolean(isFullscreen));
    }
  });

  ipcMain.on('window:set-mode', (event, mode) => {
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

  // Set up production logging to %APPDATA%/logs/backend.log
  const logDir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, 'backend.log');
  const logStream = fs.createWriteStream(logFile, { flags: 'a' });

  let desktopJwtSecret;
  if (app.isPackaged) {
    try {
      desktopJwtSecret = getOrCreateDesktopJwtSecret(app.getPath('userData'));
    } catch (secretErr) {
      logStream.write(`[error] Failed to prepare desktop JWT secret: ${secretErr.message}\n`);
      console.error('Failed to prepare desktop JWT secret:', secretErr.message);
      return;
    }
  }

  let nodeExecutable;
  let serverPath;

  if (app.isPackaged) {
    // In packaged production, use bundled node.exe to guarantee 100% ABI match with better-sqlite3 (ADR-BUILD-02)
    nodeExecutable = path.join(process.resourcesPath, 'bin', 'node.exe');
    if (!fs.existsSync(nodeExecutable)) {
      nodeExecutable = 'node'; // Fallback to system node
    }
    serverPath = path.join(process.resourcesPath, 'app.asar.unpacked', 'server', 'index.js');
    if (!fs.existsSync(serverPath)) {
      serverPath = path.join(__dirname, 'server', 'index.js');
    }
  } else {
    nodeExecutable = 'node';
    serverPath = path.join(__dirname, 'server', 'index.js');
  }

  logStream.write(
    `[boot] Starting backend via: ${nodeExecutable} ${serverPath} at ${new Date().toISOString()}\n`
  );

  const childEnv = {
    ...process.env,
    DATABASE_DIR: dbDir,
    PORT: String(BACKEND_PORT),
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
}

function stopBackendGracefully() {
  return new Promise(resolve => {
    if (!backendProcess) return resolve();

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
    }, 4000);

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
    startBackend();
    createWindow();

    // Auto Updater hook (safe no-op when electron-updater is not installed)
    try {
      const { autoUpdater } = require('electron-updater');
      autoUpdater.checkForUpdatesAndNotify();
    } catch {
      // electron-updater is not active in base packaging wave per ADR-BUILD-02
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
