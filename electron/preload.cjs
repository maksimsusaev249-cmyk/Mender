const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('menderDesktop', {
  isElectron: true,
  platform: process.platform,
  arch: process.arch,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  getAppInfo: () => ipcRenderer.invoke('mender:get-app-info'),
  getRemoteOrigin: () => ipcRenderer.invoke('mender:get-remote-origin'),
  setRemoteOrigin: origin => ipcRenderer.invoke('mender:set-remote-origin', origin),
  checkNetworkConnection: () => ipcRenderer.invoke('mender:check-network'),
  applyNetworkProfile: payload => ipcRenderer.invoke('mender:apply-network-profile', payload),
  loginWithGooglePopup: () => ipcRenderer.invoke('mender:google-oauth-popup'),
  minimizeWindow: () => ipcRenderer.invoke('mender:window-minimize'),
  minimizeToTray: () => ipcRenderer.invoke('mender:window-hide-to-tray'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('mender:window-toggle-maximize'),
  closeWindow: () => ipcRenderer.invoke('mender:window-close'),
  quitApp: () => ipcRenderer.invoke('mender:app-quit'),
  isWindowMaximized: () => ipcRenderer.invoke('mender:window-is-maximized'),
  onWindowMaximizedChange: callback => {
    const listener = (_event, isMaximized) => callback(Boolean(isMaximized));
    ipcRenderer.on('mender:window-maximized', listener);
    return () => ipcRenderer.removeListener('mender:window-maximized', listener);
  },
  showNativeNotification: payload => ipcRenderer.invoke('mender:show-notification', payload),
  onNotificationClick: callback => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('mender:notification-click', listener);
    return () => ipcRenderer.removeListener('mender:notification-click', listener);
  },
  saveMediaToDisk: payload => ipcRenderer.invoke('mender:save-media-to-disk', payload),
  openExternalUrl: url => ipcRenderer.invoke('mender:open-external', url),
  readStorageBackupSync: () => {
    try {
      return ipcRenderer.sendSync('mender:kv-read-sync');
    } catch {
      return null;
    }
  },
  writeStorageBackup: entries => ipcRenderer.invoke('mender:kv-sync-all', entries),
  updateCallState: payload => ipcRenderer.invoke('mender:call-update-state', payload),
  clearCallState: () => ipcRenderer.invoke('mender:call-clear-state'),
  onCallAction: callback => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('mender:call-action', listener);
    return () => ipcRenderer.removeListener('mender:call-action', listener);
  },
  onPowerEvent: callback => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('mender:power-event', listener);
    return () => ipcRenderer.removeListener('mender:power-event', listener);
  },
});
