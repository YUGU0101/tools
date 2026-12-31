const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('promptDialogApi', {
  onInit: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on('prompt-dialog:init', handler);
    return () => ipcRenderer.removeListener('prompt-dialog:init', handler);
  },
  resolve: (requestId, value) => ipcRenderer.send('prompt-dialog:resolve', { requestId, value })
});
