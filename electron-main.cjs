const { app, BrowserWindow } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');
const { fork } = require('child_process');
const { getDatabaseDirectory, shouldCopyInitialDatabase } = require('./electron-db-helper.cjs');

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
    minWidth: 1024,
    minHeight: 768,
    show: false, // Hide until ready-to-show
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
      webSecurity: true,
    },
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
  });

  const isDev = !app.isPackaged;

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools();
  } else {
    // Wait for the local backend to be healthy before loading
    await waitForServer(BACKEND_PORT);
    mainWindow.loadURL(`http://127.0.0.1:${BACKEND_PORT}`);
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

  const serverPath = path.join(__dirname, 'server', 'index.js');
  backendProcess = fork(serverPath, [], {
    env: {
      ...process.env,
      DATABASE_DIR: dbDir,
      PORT: String(BACKEND_PORT),
      NODE_ENV: app.isPackaged ? 'production' : process.env.NODE_ENV || 'development',
    },
  });

  backendProcess.on('error', err => {
    console.error('Failed to start backend process.', err);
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
