const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('orbit', {
  onOpen: (fn) => ipcRenderer.on('ov:open', (_e, data) => fn(data)),
  onReset: (fn) => ipcRenderer.on('ov:reset', () => fn()),
  onKey: (fn) => ipcRenderer.on('ov:key', (_e, key) => fn(key)),
  onClick: (fn) => ipcRenderer.on('ov:click', (_e, d) => fn(d)),
  onMove: (fn) => ipcRenderer.on('ov:move', (_e, d) => fn(d)),
  pick: (id) => ipcRenderer.send('ov:pick', id),
  pickHistory: (index) => ipcRenderer.send('ov:pick-history', index),
  nativeHistory: () => ipcRenderer.send('ov:native-history'),
  edit: (id) => ipcRenderer.send('ov:edit', id),
  close: () => ipcRenderer.send('ov:close'),
});
