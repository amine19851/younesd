const { app, BrowserWindow } = require('electron');
const path = require('path');

let mainWindow;

function createWindow() {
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
      webSecurity: true, // 🔒 حماية الويب مفعّلة (الأصول المحلية تُحمّل من dist)
    },
    icon: path.join(__dirname, 'public/favicon.ico'),
  });

  // Load the Vite dev server URL in development, or the local index.html in production
  const isDev = !app.isPackaged;

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, 'dist/index.html'));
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

const { fork } = require('child_process');
const fs = require('fs');

const { getDatabaseDirectory, shouldCopyInitialDatabase } = require('./electron-db-helper.cjs');

let backendProcess = null;

function startBackend() {
  const isDev = !app.isPackaged;
  const serverDir = path.join(__dirname, 'server');
  const userDataDir = app.getPath('userData');

  const dbDir = getDatabaseDirectory(app.isPackaged, serverDir, userDataDir);

  // Copy initial DB if it doesn't exist in dbDir
  const sourceDb = path.join(serverDir, 'database.sqlite');
  const destDb = path.join(dbDir, 'database.sqlite');

  if (shouldCopyInitialDatabase(sourceDb, destDb)) {
    fs.copyFileSync(path.resolve(sourceDb), path.resolve(destDb), fs.constants.COPYFILE_EXCL);
  }

  const serverPath = path.join(__dirname, 'server', 'index.js');
  backendProcess = fork(serverPath, [], {
    env: { ...process.env, DATABASE_DIR: dbDir },
  });

  backendProcess.on('error', err => {
    console.error('Failed to start backend process.', err);
  });
}

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (event, commandLine, workingDirectory) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  // App lifecycle
  app.whenReady().then(() => {
    startBackend();
    createWindow();

    // Initialize Auto Updater
    try {
      const { autoUpdater } = require('electron-updater');
      // Notify the user natively when an update is downloading/ready
      autoUpdater.checkForUpdatesAndNotify();

      autoUpdater.on('update-downloaded', () => {
        // Could show a dialog here, or just let it silently install on next restart
        // autoUpdater.quitAndInstall();
      });
    } catch (error) {
      console.error('Auto updater not configured or missing', error);
    }
  });

  app.on('will-quit', () => {
    if (backendProcess) {
      backendProcess.kill();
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
