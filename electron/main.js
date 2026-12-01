const { app, BrowserWindow, ipcMain, Notification, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
const UPDATE_REPO = 'faer9876/usagi-todo';
let mainWindow = null;
let reminderTimer = null;

const RESERVED_ASSET_NAMES = new Set([
  'logo.png',
  'logo.jpg',
  'logo.jpeg',
  'logo.webp',
  'logo.gif',
  'logo.svg',
  'icon.png',
  'icon.jpg',
  'icon.jpeg',
  'icon.webp',
  'icon.gif',
  'icon.ico',
]);

function mimeForExt(ext) {
  const e = ext.toLowerCase();
  if (e === 'svg') return 'image/svg+xml';
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg';
  if (e === 'webp') return 'image/webp';
  if (e === 'gif') return 'image/gif';
  if (e === 'ico') return 'image/x-icon';
  return 'image/png';
}

function fileToDataUrl(fullPath) {
  const buf = fs.readFileSync(fullPath);
  const ext = path.extname(fullPath).slice(1).toLowerCase();
  return `data:${mimeForExt(ext)};base64,${buf.toString('base64')}`;
}

/** Folder that contains UsagiTodo-Portable.exe (not the temp unpack dir). */
function getAppRootDir() {
  if (isDev) {
    return path.join(__dirname, '..');
  }
  // electron-builder portable sets this to the directory of the .exe the user launched
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    return process.env.PORTABLE_EXECUTABLE_DIR;
  }
  if (process.env.PORTABLE_EXECUTABLE_FILE) {
    return path.dirname(process.env.PORTABLE_EXECUTABLE_FILE);
  }
  return path.dirname(process.execPath);
}

function findAssetFile(baseNames) {
  const root = getAppRootDir();
  const dirs = [path.join(root, 'backgrounds'), root];
  if (isDev) {
    dirs.push(path.join(__dirname, '..', 'backgrounds'));
  }

  const seen = new Set();
  for (const dir of dirs) {
    if (!dir || seen.has(dir) || !fs.existsSync(dir)) continue;
    seen.add(dir);
    for (const name of baseNames) {
      const full = path.join(dir, name);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        return full;
      }
    }
  }
  return null;
}

function getCustomLogoDataUrl() {
  const file = findAssetFile([
    'logo.png',
    'logo.jpg',
    'logo.jpeg',
    'logo.webp',
    'logo.gif',
    'logo.svg',
  ]);
  return file ? fileToDataUrl(file) : null;
}

function getCustomIconPath() {
  return findAssetFile([
    'icon.png',
    'icon.ico',
    'icon.jpg',
    'icon.jpeg',
    'icon.webp',
    'logo.png',
  ]);
}

function getDataDir() {
  const dir = path.join(app.getPath('userData'), 'data');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getStorePath() {
  return path.join(getDataDir(), 'todos.json');
}

function readStore() {
  const file = getStorePath();
  if (!fs.existsSync(file)) {
    return { todos: [] };
  }
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.todos)) {
      return { todos: [] };
    }
    return parsed;
  } catch {
    return { todos: [] };
  }
}

function writeStore(data) {
  fs.writeFileSync(getStorePath(), JSON.stringify(data, null, 2), 'utf8');
}

function getBackgroundsDir() {
  const besideExe = path.join(getAppRootDir(), 'backgrounds');
  if (fs.existsSync(besideExe)) {
    return besideExe;
  }
  if (isDev) {
    return path.join(__dirname, '..', 'backgrounds');
  }
  const packaged = path.join(process.resourcesPath, 'backgrounds');
  if (fs.existsSync(packaged)) {
    // Still prefer creating/using the folder next to the real portable exe.
    try {
      fs.mkdirSync(besideExe, { recursive: true });
      return besideExe;
    } catch {
      return packaged;
    }
  }
  try {
    fs.mkdirSync(besideExe, { recursive: true });
    return besideExe;
  } catch {
    return packaged;
  }
}

function listCustomBackgrounds() {
  const dir = getBackgroundsDir();
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs
    .readdirSync(dir)
    .filter((name) => /\.(png|jpe?g|webp|gif|svg)$/i.test(name))
    .filter((name) => !RESERVED_ASSET_NAMES.has(name.toLowerCase()))
    .map((name) => {
      const full = path.join(dir, name);
      return {
        name,
        dataUrl: fileToDataUrl(full),
      };
    });
}

function createWindow() {
  const iconPath = getCustomIconPath();
  const winOptions = {
    width: 420,
    height: 720,
    minWidth: 360,
    minHeight: 560,
    title: 'Usagi Todo',
    backgroundColor: '#FFFBEB',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  };
  if (iconPath) {
    winOptions.icon = nativeImage.createFromPath(iconPath);
  }

  mainWindow = new BrowserWindow(winOptions);

  if (isDev) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function showReminder(todo) {
  if (!Notification.isSupported()) {
    return;
  }
  const n = new Notification({
    title: 'Usagi Todo',
    body: todo.title || '일정 알림',
    silent: false,
  });
  n.show();
}

function checkReminders() {
  const store = readStore();
  const now = Date.now();
  let changed = false;

  for (const todo of store.todos) {
    if (!todo.remindAt || todo.done || todo.notified) {
      continue;
    }
    const at = Date.parse(todo.remindAt);
    if (Number.isNaN(at)) {
      continue;
    }
    if (at <= now) {
      showReminder(todo);
      todo.notified = true;
      changed = true;
    }
  }

  if (changed) {
    writeStore(store);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('todos:changed', store.todos);
    }
  }
}

function startReminderLoop() {
  if (reminderTimer) {
    clearInterval(reminderTimer);
  }
  checkReminders();
  reminderTimer = setInterval(checkReminders, 30 * 1000);
}

app.whenReady().then(() => {
  createWindow();
  startReminderLoop();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (reminderTimer) {
    clearInterval(reminderTimer);
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

ipcMain.handle('todos:get', () => {
  return readStore().todos;
});

ipcMain.handle('todos:save', (_event, todos) => {
  if (!Array.isArray(todos)) {
    throw new Error('todos must be an array');
  }
  writeStore({ todos });
  return true;
});

ipcMain.handle('backgrounds:list', () => {
  return listCustomBackgrounds();
});

ipcMain.handle('backgrounds:path', () => {
  return getBackgroundsDir();
});

ipcMain.handle('brand:getLogo', () => {
  return getCustomLogoDataUrl();
});

ipcMain.handle('notify:test', (_event, title) => {
  showReminder({ title: title || '테스트 알림' });
  return true;
});

function parseVersionParts(version) {
  return String(version || '')
    .replace(/^v/i, '')
    .split(/[.-]/)
    .filter(Boolean)
    .map((part) => {
      const n = parseInt(part, 10);
      return Number.isNaN(n) ? 0 : n;
    });
}

function isRemoteNewer(remoteVersion, localVersion) {
  const remote = parseVersionParts(remoteVersion);
  const local = parseVersionParts(localVersion);
  const len = Math.max(remote.length, local.length);
  for (let i = 0; i < len; i += 1) {
    const r = remote[i] || 0;
    const l = local[i] || 0;
    if (r > l) return true;
    if (r < l) return false;
  }
  return false;
}

async function checkForUpdate() {
  const current = app.getVersion();
  try {
    const res = await fetch(
      `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'UsagiTodo-Updater',
        },
      }
    );
    if (!res.ok) {
      return { updateAvailable: false, current, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    const latestTag = data.tag_name || '';
    const latest = latestTag.replace(/^v/i, '');
    const asset = (data.assets || []).find((item) =>
      /UsagiTodo-Portable\.exe$/i.test(item.name || '')
    );
    return {
      updateAvailable: isRemoteNewer(latest, current),
      current,
      latest,
      releaseUrl: data.html_url || `https://github.com/${UPDATE_REPO}/releases/latest`,
      downloadUrl: asset
        ? asset.browser_download_url
        : data.html_url || `https://github.com/${UPDATE_REPO}/releases/latest`,
    };
  } catch (err) {
    return {
      updateAvailable: false,
      current,
      error: err && err.message ? err.message : 'update check failed',
    };
  }
}

ipcMain.handle('app:getVersion', () => app.getVersion());

ipcMain.handle('app:checkUpdate', async () => {
  return checkForUpdate();
});

ipcMain.handle('app:openUpdate', async (_event, url) => {
  const target =
    typeof url === 'string' && url.startsWith('https://')
      ? url
      : `https://github.com/${UPDATE_REPO}/releases/latest`;
  await shell.openExternal(target);
  return true;
});
