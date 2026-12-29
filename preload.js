const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nest', {
  call: async (method, ...args) => {
    const res = await ipcRenderer.invoke('api', method, ...args);
    if (res.error) throw new Error(res.error);
    return res.ok;
  },
  on: (channel, fn) => {
    if (['state', 'shortcut', 'focus-account', 'welcome'].includes(channel)) ipcRenderer.on(channel, (_e, data) => fn(data));
  },
});
