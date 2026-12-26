const { contextBridge, ipcRenderer, webFrame } = require('electron');

// Expose safe APIs to the renderer process
contextBridge.exposeInMainWorld('electron', {
  // We can expose specific IPC channels here
  // For example, to send messages to main process:
  send: (channel, data) => {
    // whitelist channels
    let validChannels = ['toMain', 'window:set-fullscreen', 'window:set-mode'];
    if (validChannels.includes(channel)) {
      ipcRenderer.send(channel, data);
    }
  },
  receive: (channel, func) => {
    let validChannels = ['fromMain'];
    if (validChannels.includes(channel) && typeof func === 'function') {
      // Deliberately strip event as it includes `sender`
      const subscription = (_event, ...args) => func(...args);
      ipcRenderer.on(channel, subscription);
      return () => ipcRenderer.removeListener(channel, subscription);
    }
    return () => {};
  },
  setZoomFactor: factor => {
    try {
      if (typeof factor === 'number' && factor >= 0.5 && factor <= 2.0) {
        webFrame.setZoomFactor(factor);
      }
    } catch {
      /* ignore */
    }
  },
  getZoomFactor: () => {
    try {
      return webFrame.getZoomFactor();
    } catch {
      return 1.0;
    }
  },
  setFullscreen: isFullscreen => {
    ipcRenderer.send('window:set-fullscreen', Boolean(isFullscreen));
  },
  setWindowMode: mode => {
    ipcRenderer.send('window:set-mode', String(mode));
  },
  selectBackupFile: () => ipcRenderer.invoke('dialog:select-backup-file'),
  selectBackupDirectory: () => ipcRenderer.invoke('dialog:select-backup-directory'),
  attachMobileApk: () => ipcRenderer.invoke('dialog:attach-mobile-apk'),
  restoreBackup: (filePath, options) => ipcRenderer.invoke('database:restore', filePath, options),
  goliveReset: payload => ipcRenderer.invoke('database:golive-reset', payload),
  setNetworkConfig: config => ipcRenderer.invoke('system:set-network-config', config),
  checkForUpdates: () => ipcRenderer.invoke('system:check-for-updates'),
  openLogsFolder: () => ipcRenderer.invoke('system:open-logs-folder'),
  // Basic environment info
  versions: {
    node: () => process.versions.node,
    chrome: () => process.versions.chrome,
    electron: () => process.versions.electron,
  },
  platform: process.platform,
});
