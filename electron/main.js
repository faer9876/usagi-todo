const { app, BrowserWindow, ipcMain, Notification } = require('electron');
const path = require('path');
const fs = require('fs');

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
let mainWindow = null;
let reminderTimer = null;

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
  // Prefer a folder next to the .exe so users can drop their own images.
  const besideExe = path.join(path.dirname(process.execPath), 'backgrounds');
  if (!isDev && fs.existsSync(besideExe)) {
    return besideExe;
  }
  if (isDev) {
    return path.join(__dirname, '..', 'backgrounds');
  }
  const packaged = path.join(process.resourcesPath, 'backgrounds');
  if (fs.existsSync(packaged)) {
    return packaged;
  }
  // Create beside the portable exe on first run so the path is obvious.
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
    .map((name) => {
      const full = path.join(dir, name);
      const buf = fs.readFileSync(full);
      const ext = path.extname(name).slice(1).toLowerCase();
      const mime =
        ext === 'svg'
          ? 'image/svg+xml'
          : ext === 'jpg' || ext === 'jpeg'
            ? 'image/jpeg'
            : ext === 'webp'
              ? 'image/webp'
              : ext === 'gif'
                ? 'image/gif'
                : 'image/png';
      return {
        name,
        dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
      };
    });
}

function createWindow() {
  mainWindow = new BrowserWindow({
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
  });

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

ipcMain.handle('notify:test', (_event, title) => {
  showReminder({ title: title || '테스트 알림' });
  return true;
});
