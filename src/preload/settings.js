const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('orbit', {
  get: () => ipcRenderer.invoke('cfg:get'),
  save: (cfg) => ipcRenderer.invoke('cfg:save', cfg),
  recordStart: () => ipcRenderer.invoke('rec:start'),
  recordStop: () => ipcRenderer.invoke('rec:stop'),
  onRecorded: (fn) => ipcRenderer.on('rec:result', (_e, b) => fn(b)),
  onRecordCancel: (fn) => ipcRenderer.on('rec:cancel', () => fn()),
  pickImage: (opts) => ipcRenderer.invoke('img:pick', opts),
  pickFiles: () => ipcRenderer.invoke('files:pick'),
  pickFolder: () => ipcRenderer.invoke('folder:pick'),
  filesExist: (list) => ipcRenderer.invoke('files:exist', list),
  clearHistory: () => ipcRenderer.invoke('hist:clear'),
  exportBubbles: () => ipcRenderer.invoke('cfg:export'),
  importBubbles: () => ipcRenderer.invoke('cfg:import'),
  updateState: () => ipcRenderer.invoke('upd:get'),
  checkUpdates: () => ipcRenderer.invoke('upd:check'),
  installUpdate: () => ipcRenderer.invoke('upd:install'),
  onUpdateState: (fn) => ipcRenderer.on('upd:state', (_e, st) => fn(st)),
  preview: () => ipcRenderer.invoke('overlay:preview'),
  onFocusItem: (fn) => ipcRenderer.on('settings:focus-item', (_e, id) => fn(id)),
});
