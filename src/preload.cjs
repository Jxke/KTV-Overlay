const { contextBridge, ipcRenderer } = require('electron');
const allowed = new Set(['state', 'playback', 'demo', 'settings-init', 'settings-state', 'source-status', 'audio-status']);
contextBridge.exposeInMainWorld('ktv', Object.freeze({
  getState: () => ipcRenderer.invoke('get-state'),
  moveOverlay: (dx, dy) => ipcRenderer.send('move-overlay', dx, dy),
  libraryFolder: remove => ipcRenderer.invoke('library-folder', remove),
  retryLyrics: () => ipcRenderer.invoke('retry-lyrics'),
  updateSettings: patch => ipcRenderer.invoke('settings-update', patch),
  importLyrics: lyrics => ipcRenderer.invoke('import-lyrics', lyrics),
  previewReadings: text => ipcRenderer.invoke('preview-readings', text),
  applyReadings: text => ipcRenderer.invoke('apply-readings', text),
  pickLyrics: () => ipcRenderer.invoke('pick-lyrics'),
  toggleClickThrough: () => ipcRenderer.invoke('toggle-click-through'),
  toggleDemo: () => ipcRenderer.invoke('toggle-demo'),
  openSettings: () => ipcRenderer.invoke('open-settings'),
  setLrcShareKey: value => ipcRenderer.invoke('set-lrcshare-key', value),
  setLrcRedContactEmail: value => ipcRenderer.invoke('set-lrc-red-contact', value),
  openLrcShareDocs: () => ipcRenderer.invoke('open-lrcshare-docs'),
  openLrcRedDocs: () => ipcRenderer.invoke('open-lrc-red-docs'),
  openLrcRedSite: () => ipcRenderer.invoke('open-lrc-red-site'),
  showOverlayContextMenu: () => ipcRenderer.invoke('show-overlay-context-menu'),
  openExtensionFolder: () => ipcRenderer.invoke('open-extension-folder'),
  on: (channel, callback) => {
    if (!allowed.has(channel)) return () => {};
    const listener = (_event, data) => callback(data);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  }
}));
