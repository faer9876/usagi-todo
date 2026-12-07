const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('usagiTodo', {
  setActiveAccount: (loginId) => ipcRenderer.invoke('account:setActive', loginId),
  clearActiveAccount: () => ipcRenderer.invoke('account:clear'),
  getAccountPrefs: () => ipcRenderer.invoke('account:getPrefs'),
  setAccountPrefs: (payload) => ipcRenderer.invoke('account:setPrefs', payload),
  getTodos: () => ipcRenderer.invoke('todos:get'),
  saveTodos: (todos) => ipcRenderer.invoke('todos:save', todos),
  listBackgrounds: () => ipcRenderer.invoke('backgrounds:list'),
  getBackgroundsPath: () => ipcRenderer.invoke('backgrounds:path'),
  openBackgroundsFolder: () => ipcRenderer.invoke('backgrounds:openFolder'),
  importBackground: () => ipcRenderer.invoke('backgrounds:import'),
  getLogo: () => ipcRenderer.invoke('brand:getLogo'),
  importLogo: () => ipcRenderer.invoke('brand:importLogo'),
  getPaths: () => ipcRenderer.invoke('app:getPaths'),
  getVersion: () => ipcRenderer.invoke('app:getVersion'),
  getAutoLaunch: () => ipcRenderer.invoke('app:getAutoLaunch'),
  setAutoLaunch: (enabled) => ipcRenderer.invoke('app:setAutoLaunch', enabled),
  getFooterSettings: () => ipcRenderer.invoke('app:getFooterSettings'),
  setFooterSettings: (payload) => ipcRenderer.invoke('app:setFooterSettings', payload),
  checkUpdate: () => ipcRenderer.invoke('app:checkUpdate'),
  openUpdate: (url) => ipcRenderer.invoke('app:openUpdate', url),
  installUpdate: () => ipcRenderer.invoke('app:installUpdate'),
  testNotify: (title) => ipcRenderer.invoke('notify:test', title),
  showNotify: (payload) => ipcRenderer.invoke('notify:show', payload),
  onNotifyClicked: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('notify:clicked', handler);
    return () => ipcRenderer.removeListener('notify:clicked', handler);
  },
  onInAppNotify: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('notify:inApp', handler);
    return () => ipcRenderer.removeListener('notify:inApp', handler);
  },
  openChatWindow: (payload) => ipcRenderer.invoke('chat:openWindow', payload || {}),
  closeChatWindow: () => ipcRenderer.invoke('chat:closeWindow'),
  isChatWindowOpen: () => ipcRenderer.invoke('chat:isWindowOpen'),
  setChatUnreadCount: (count) => ipcRenderer.invoke('chat:setUnreadCount', count),
  onChatUnreadCount: (callback) => {
    const handler = (_event, count) => callback(count);
    ipcRenderer.on('chat:unreadCount', handler);
    return () => ipcRenderer.removeListener('chat:unreadCount', handler);
  },
  onChatOpenPeer: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('chat:openPeer', handler);
    return () => ipcRenderer.removeListener('chat:openPeer', handler);
  },
  chatRequest: (payload) => ipcRenderer.invoke('chat:request', payload),
  chatUploadSticker: (payload) => ipcRenderer.invoke('chat:uploadSticker', payload),
  chatUploadMedia: (payload) => ipcRenderer.invoke('chat:uploadMedia', payload),
  chatSocketConnect: (token) => ipcRenderer.invoke('chat:socketConnect', token),
  chatSocketDisconnect: () => ipcRenderer.invoke('chat:socketDisconnect'),
  onChatEvent: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('chat:event', handler);
    return () => ipcRenderer.removeListener('chat:event', handler);
  },
  onTodosChanged: (callback) => {
    const handler = (_event, todos) => callback(todos);
    ipcRenderer.on('todos:changed', handler);
    return () => ipcRenderer.removeListener('todos:changed', handler);
  },
  onUpdateProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('update:progress', handler);
    return () => ipcRenderer.removeListener('update:progress', handler);
  },
});
