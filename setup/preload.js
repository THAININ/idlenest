const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('setup', {
  call: async (method, ...args) => {
    const res = await ipcRenderer.invoke('setup', method, ...args);
    if (res.error) throw new Error(res.error);
    return res.ok;
  },
  onProgress: (fn) => ipcRenderer.on('progress', (_e, p) => fn(p)),
});
