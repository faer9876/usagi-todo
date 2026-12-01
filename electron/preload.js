const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('usagiTodo', {
  getTodos: () => ipcRenderer.invoke('todos:get'),
  saveTodos: (todos) => ipcRenderer.invoke('todos:save', todos),
  listBackgrounds: () => ipcRenderer.invoke('backgrounds:list'),
  getBackgroundsPath: () => ipcRenderer.invoke('backgrounds:path'),
  getLogo: () => ipcRenderer.invoke('brand:getLogo'),
  getVersion: () => ipcRenderer.invoke('app:getVersion'),
  checkUpdate: () => ipcRenderer.invoke('app:checkUpdate'),
  openUpdate: (url) => ipcRenderer.invoke('app:openUpdate', url),
  testNotify: (title) => ipcRenderer.invoke('notify:test', title),
  onTodosChanged: (callback) => {
    const handler = (_event, todos) => callback(todos);
    ipcRenderer.on('todos:changed', handler);
    return () => ipcRenderer.removeListener('todos:changed', handler);
  },
});
