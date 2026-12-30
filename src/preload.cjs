const { contextBridge, ipcRenderer } = require('electron');
const overlay = {
  moveOverlay: (dx, dy) => ipcRenderer.send('move-overlay', dx, dy),
  showOverlayContextMenu: () => ipcRenderer.invoke('show-overlay-context-menu')
};
const settings = {
  copyPairing: field => ipcRenderer.invoke('copy-pairing', field),
  libraryFolder: remove => ipcRenderer.invoke('library-folder', remove),
  retryLyrics: () => ipcRenderer.invoke('retry-lyrics'),
  updateSettings: patch => ipcRenderer.invoke('settings-update', patch),
  importLyrics: lyrics => ipcRenderer.invoke('import-lyrics', lyrics),
  previewReadings: text => ipcRenderer.invoke('preview-readings', text),
  applyReadings: text => ipcRenderer.invoke('apply-readings', text),
  pickLyrics: () => ipcRenderer.invoke('pick-lyrics'),
  toggleDemo: () => ipcRenderer.invoke('toggle-demo'),
  openSettings: () => ipcRenderer.invoke('open-settings'),
  setLrcShareKey: value => ipcRenderer.invoke('set-lrcshare-key', value),
  setLrcRedContactEmail: value => ipcRenderer.invoke('set-lrc-red-contact', value),
  openLrcShareDocs: () => ipcRenderer.invoke('open-lrcshare-docs'),
  openLrcRedDocs: () => ipcRenderer.invoke('open-lrc-red-docs'),
  openLrcRedSite: () => ipcRenderer.invoke('open-lrc-red-site'),
  openExtensionFolder: () => ipcRenderer.invoke('open-extension-folder'),
};
const isOverlay = location.pathname.endsWith('/overlay.html');
const allowed = new Set(isOverlay ? ['state', 'playback', 'demo'] :
  ['settings-init', 'settings-state', 'source-status', 'audio-status']);
if (process.isMainFrame && location.protocol === 'file:' && (isOverlay || location.pathname.endsWith('/settings.html'))) {
  contextBridge.exposeInMainWorld('ktv', Object.freeze({
    ...(isOverlay ? overlay : settings),
    isMac: process.platform === 'darwin',
    getState: () => ipcRenderer.invoke('get-state'),
    toggleClickThrough: () => ipcRenderer.invoke('toggle-click-through'),
    on: (channel, callback) => {
      if (!allowed.has(channel)) return () => {};
      const listener = (_event, data) => callback(data);
      ipcRenderer.on(channel, listener);
      return () => ipcRenderer.removeListener(channel, listener);
    }
  }));
}
