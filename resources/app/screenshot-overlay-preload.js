const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('screenshotOverlayApi', {
  onInit: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on('screenshot-overlay:init', handler);
    return () => ipcRenderer.removeListener('screenshot-overlay:init', handler);
  },
  copyAndClose: (payload) => ipcRenderer.invoke('screenshot-overlay:copy-close', payload),
  saveAndClose: (payload) => ipcRenderer.invoke('screenshot-overlay:save-close', payload),
  close: () => ipcRenderer.invoke('screenshot-overlay:close')
});
