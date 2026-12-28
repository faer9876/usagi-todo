const {
  app,
  BrowserWindow,
  ipcMain,
  Notification,
  nativeImage,
  shell,
  dialog,
  net,
  session,
  screen,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const dns = require('dns');
const { spawn } = require('child_process');
try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  /* ignore older node */
}
const {
  normalizeRepeat,
  nextRemindAt,
  isRepeatEnabled,
  reactivateCompletedRepeating,
} = require('./recurrence');
const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
const UPDATE_REPO = 'faer9876/usagi-todo';
const APP_USER_MODEL_ID = 'com.anymate.usagitodo';
const DEFAULT_FOOTER_TEXT =
  '이야 야하야하 우나~ 핫하하! 우나~ 이 야하 뿌릿뿌릿 야하 이야 야다야다';
let mainWindow = null;
let chatWindow = null;
let reminderTimer = null;
/** @type {string|null} sanitized login_id for per-account local data */
let activeAccountId = null;

if (process.platform === 'win32') {
  app.setAppUserModelId(APP_USER_MODEL_ID);
}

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

  const candidates = [];
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    candidates.push(process.env.PORTABLE_EXECUTABLE_DIR);
  }
  if (process.env.PORTABLE_EXECUTABLE_FILE) {
    candidates.push(path.dirname(process.env.PORTABLE_EXECUTABLE_FILE));
  }
  // Some launches put the real portable path in argv
  if (process.argv && process.argv[0] && /\.exe$/i.test(process.argv[0])) {
    candidates.push(path.dirname(process.argv[0]));
  }
  candidates.push(path.dirname(process.execPath));

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const resolved = path.resolve(candidate);
      // Prefer a folder that already has backgrounds/ next to the exe.
      if (fs.existsSync(path.join(resolved, 'backgrounds'))) {
        return resolved;
      }
    } catch {
      // ignore
    }
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      return path.resolve(candidate);
    } catch {
      // ignore
    }
  }

  return path.dirname(process.execPath);
}

function findAssetFile(baseNames) {
  const root = getAppRootDir();
  const dirs = [];
  const accountBg = getAccountBackgroundsDir();
  if (accountBg) dirs.push(accountBg);
  // Shared beside-exe assets only when no account is active (pre-login).
  if (!resolveAccountId()) {
    dirs.push(path.join(root, 'backgrounds'), root);
    if (isDev) {
      dirs.push(path.join(__dirname, '..', 'backgrounds'));
    }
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

function getStableLogoFallbackPath() {
  try {
    const dir = getStableIconDir();
    const candidates = ['app-icon.png', 'app-icon-raw.png', 'app-icon-raw.jpg', 'app-icon-raw.jpeg', 'app-icon-raw.webp', 'app-icon-raw.ico'];
    for (const name of candidates) {
      const full = path.join(dir, name);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        return full;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function getCustomLogoDataUrl() {
  // icon.png도 헤더 로고로 허용 (사용자들이 icon만 넣는 경우가 많음)
  const file = findAssetFile([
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
  ]);
  if (file) return fileToDataUrl(file);
  // Shared stable fallback only before any account is selected.
  if (!resolveAccountId()) {
    const stable = getStableLogoFallbackPath();
    return stable ? fileToDataUrl(stable) : null;
  }
  return null;
}

function getBundledIconPath() {
  const candidates = [
    path.join(__dirname, 'icons', 'icon.ico'),
    path.join(__dirname, 'icons', 'icon.png'),
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(__dirname, '..', 'build', 'icon.png'),
  ];
  for (const full of candidates) {
    try {
      if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
    } catch {
      /* ignore */
    }
  }
  return null;
}

/** User-supplied icon beside the exe / assets folder (not the bundled default). */
function getCustomIconPath() {
  return findAssetFile([
    'icon.png',
    'icon.ico',
    'icon.jpg',
    'icon.jpeg',
    'icon.webp',
    'logo.png',
    'logo.jpg',
    'logo.jpeg',
    'logo.webp',
  ]);
}

function getStableIconDir() {
  const dir = path.join(app.getPath('userData'), 'icons');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** PNG-in-ICO container; Windows shell (taskbar pin, shortcuts) only accepts .ico. */
function buildIcoFromImage(img) {
  const sizes = [256, 48, 32, 16];
  const pngs = sizes.map((size) =>
    img.resize({ width: size, height: size, quality: 'best' }).toPNG()
  );
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);

  const entries = Buffer.alloc(16 * sizes.length);
  let offset = 6 + entries.length;
  sizes.forEach((size, i) => {
    const base = i * 16;
    entries.writeUInt8(size >= 256 ? 0 : size, base);
    entries.writeUInt8(size >= 256 ? 0 : size, base + 1);
    entries.writeUInt8(0, base + 2);
    entries.writeUInt8(0, base + 3);
    entries.writeUInt16LE(1, base + 4);
    entries.writeUInt16LE(32, base + 6);
    entries.writeUInt32LE(pngs[i].length, base + 8);
    entries.writeUInt32LE(offset, base + 12);
    offset += pngs[i].length;
  });
  return Buffer.concat([header, entries, ...pngs]);
}

function writeStableIconFromSource(source, pngPath, icoPath) {
  if (!source) return null;
  try {
    if (path.extname(source).toLowerCase() === '.ico') {
      fs.copyFileSync(source, icoPath);
      return icoPath;
    }
    const img = nativeImage.createFromPath(source);
    if (!img.isEmpty()) {
      fs.writeFileSync(
        pngPath,
        img.resize({ width: 256, height: 256, quality: 'best' }).toPNG()
      );
      fs.writeFileSync(icoPath, buildIcoFromImage(img));
      return icoPath;
    }
    return source;
  } catch {
    return source;
  }
}

/**
 * Taskbar/window icon priority:
 * 1) user image beside exe (or just uploaded)
 * 2) previously saved user icon in userData
 * 3) bundled 뿌릿 default (exe first run only)
 */
function ensureStableAppIcon() {
  const dir = getStableIconDir();
  const pngPath = path.join(dir, 'app-icon.png');
  const icoPath = path.join(dir, 'app-icon.ico');

  const custom = getCustomIconPath();
  if (custom) {
    return writeStableIconFromSource(custom, pngPath, icoPath) || custom;
  }

  // Keep the icon the user set in-app across updates/relaunches.
  if (fs.existsSync(icoPath)) return icoPath;
  if (fs.existsSync(pngPath)) return pngPath;
  const stableFallback = getStableLogoFallbackPath();
  if (stableFallback) return stableFallback;

  const bundled = getBundledIconPath();
  if (bundled) {
    return writeStableIconFromSource(bundled, pngPath, icoPath) || bundled;
  }
  return null;
}

function syncStartMenuShortcut(iconPath) {
  if (process.platform !== 'win32') return;
  try {
    const exePath = getLaunchExePath();
    if (!exePath || !fs.existsSync(exePath)) return;

    const shortcutPath = path.join(
      app.getPath('appData'),
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs',
      'UsagiTodo.lnk'
    );

    const options = {
      target: exePath,
      cwd: path.dirname(exePath),
      description: 'Usagi Todo',
      appUserModelId: APP_USER_MODEL_ID,
    };
    if (iconPath && fs.existsSync(iconPath)) {
      options.icon = iconPath;
      options.iconIndex = 0;
    }

    const operation = fs.existsSync(shortcutPath) ? 'replace' : 'create';
    shell.writeShortcutLink(shortcutPath, operation, options);
  } catch {
    // ignore shortcut failures
  }
  syncPinnedTaskbarShortcuts(iconPath);
}

function syncPinnedTaskbarShortcuts(iconPath) {
  if (process.platform !== 'win32' || !iconPath || !fs.existsSync(iconPath)) return;
  const pinnedDir = path.join(
    app.getPath('appData'),
    'Microsoft',
    'Internet Explorer',
    'Quick Launch',
    'User Pinned',
    'TaskBar'
  );
  let names = [];
  try {
    names = fs.readdirSync(pinnedDir).filter((n) => n.toLowerCase().endsWith('.lnk'));
  } catch {
    return;
  }
  const exePath = getLaunchExePath();
  for (const name of names) {
    const lnk = path.join(pinnedDir, name);
    try {
      const info = shell.readShortcutLink(lnk);
      const target = String(info.target || '').toLowerCase();
      const ours =
        info.appUserModelId === APP_USER_MODEL_ID ||
        /usagitodo/.test(path.basename(target)) ||
        (exePath && target === exePath.toLowerCase());
      if (!ours) continue;
      shell.writeShortcutLink(lnk, 'update', {
        icon: iconPath,
        iconIndex: 0,
        appUserModelId: APP_USER_MODEL_ID,
      });
    } catch {
      // ignore unreadable shortcuts
    }
  }
}

function applyWindowsTaskbarIdentity(win) {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return;

  const iconPath = ensureStableAppIcon();
  const exePath = getLaunchExePath();

  if (iconPath) {
    try {
      win.setIcon(nativeImage.createFromPath(iconPath));
    } catch {
      // ignore
    }
  }

  try {
    const details = {
      appId: APP_USER_MODEL_ID,
      relaunchDisplayName: 'Usagi Todo',
    };
    if (exePath) {
      details.relaunchCommand = `"${exePath}"`;
    }
    if (iconPath) {
      details.appIconPath = iconPath;
      details.appIconIndex = 0;
    }
    win.setAppDetails(details);
  } catch {
    // ignore older Electron / non-Windows
  }

  syncStartMenuShortcut(iconPath);
}

function getDataDir() {
  const dir = path.join(app.getPath('userData'), 'data');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function sanitizeAccountId(loginId) {
  const raw = String(loginId || '')
    .trim()
    .toLowerCase();
  const safe = raw.replace(/[^a-z0-9._-]/g, '_').slice(0, 64);
  return safe || null;
}

function getGlobalSettingsPath() {
  return path.join(getDataDir(), 'global.json');
}

function getLegacySettingsPath() {
  return path.join(getDataDir(), 'settings.json');
}

function getLegacyStorePath() {
  return path.join(getDataDir(), 'todos.json');
}

function getLegacyMigratedFlagPath() {
  return path.join(getDataDir(), '.legacy-migrated');
}

function normalizeGlobalSettings(raw) {
  const parsed = raw && typeof raw === 'object' ? raw : {};
  return {
    autoLaunch: parsed.autoLaunch === false ? false : true,
    chatUrl:
      typeof parsed.chatUrl === 'string' && parsed.chatUrl.trim()
        ? parsed.chatUrl.trim().replace(/\/$/, '')
        : '',
    lastAccountId:
      typeof parsed.lastAccountId === 'string' && parsed.lastAccountId.trim()
        ? sanitizeAccountId(parsed.lastAccountId)
        : null,
  };
}

function readGlobalSettings() {
  const file = getGlobalSettingsPath();
  if (fs.existsSync(file)) {
    try {
      return normalizeGlobalSettings(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch {
      /* fall through */
    }
  }
  // migrate once from legacy settings.json
  const legacy = getLegacySettingsPath();
  if (fs.existsSync(legacy)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(legacy, 'utf8'));
      return normalizeGlobalSettings({
        autoLaunch: parsed.autoLaunch,
        chatUrl: parsed.chatUrl,
      });
    } catch {
      /* ignore */
    }
  }
  return normalizeGlobalSettings({ autoLaunch: true });
}

function writeGlobalSettings(patch) {
  const next = normalizeGlobalSettings({ ...readGlobalSettings(), ...patch });
  fs.writeFileSync(getGlobalSettingsPath(), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function resolveAccountId(explicit) {
  if (explicit) return sanitizeAccountId(explicit);
  if (activeAccountId) return activeAccountId;
  return readGlobalSettings().lastAccountId || null;
}

function getAccountDir(accountId = resolveAccountId()) {
  const id = sanitizeAccountId(accountId);
  if (!id) return null;
  const dir = path.join(getDataDir(), 'accounts', id);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getAccountBackgroundsDir(accountId = resolveAccountId()) {
  const accountDir = getAccountDir(accountId);
  if (!accountDir) return null;
  const dir = path.join(accountDir, 'backgrounds');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getStorePath(accountId = resolveAccountId()) {
  const accountDir = getAccountDir(accountId);
  if (accountDir) return path.join(accountDir, 'todos.json');
  return getLegacyStorePath();
}

function getAccountPrefsPath(accountId = resolveAccountId()) {
  const accountDir = getAccountDir(accountId);
  if (!accountDir) return null;
  return path.join(accountDir, 'prefs.json');
}

function normalizeAccountPrefs(raw) {
  const parsed = raw && typeof raw === 'object' ? raw : {};
  // Allow empty banner text (user cleared it). Only fall back when missing.
  const footerText =
    typeof parsed.footerText === 'string'
      ? String(parsed.footerText).trim()
      : DEFAULT_FOOTER_TEXT;
  return {
    footerText,
    footerMarquee: parsed.footerMarquee === false ? false : true,
    bgName: typeof parsed.bgName === 'string' && parsed.bgName ? parsed.bgName : '__default__',
    filter: typeof parsed.filter === 'string' && parsed.filter ? parsed.filter : 'all',
    lastRepeatReactivateDate:
      typeof parsed.lastRepeatReactivateDate === 'string'
        ? parsed.lastRepeatReactivateDate
        : null,
  };
}

function readAccountPrefs(accountId = resolveAccountId()) {
  const file = getAccountPrefsPath(accountId);
  if (!file || !fs.existsSync(file)) {
    return normalizeAccountPrefs({});
  }
  try {
    return normalizeAccountPrefs(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return normalizeAccountPrefs({});
  }
}

function writeAccountPrefs(patch, accountId = resolveAccountId()) {
  const file = getAccountPrefsPath(accountId);
  if (!file) return normalizeAccountPrefs({});
  const next = normalizeAccountPrefs({ ...readAccountPrefs(accountId), ...patch });
  fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function maybeMigrateLegacyToAccount(accountId) {
  const id = sanitizeAccountId(accountId);
  if (!id) return false;
  const flag = getLegacyMigratedFlagPath();
  if (fs.existsSync(flag)) return false;

  const accountDir = getAccountDir(id);
  const destTodos = path.join(accountDir, 'todos.json');
  if (fs.existsSync(destTodos)) {
    fs.writeFileSync(flag, id, 'utf8');
    return false;
  }

  const legacyTodos = getLegacyStorePath();
  const legacySettings = getLegacySettingsPath();
  let migrated = false;

  if (fs.existsSync(legacyTodos)) {
    try {
      fs.copyFileSync(legacyTodos, destTodos);
      migrated = true;
    } catch {
      /* ignore */
    }
  }

  if (fs.existsSync(legacySettings)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(legacySettings, 'utf8'));
      writeAccountPrefs(
        {
          footerText: parsed.footerText,
          footerMarquee: parsed.footerMarquee,
          lastRepeatReactivateDate: parsed.lastRepeatReactivateDate,
        },
        id
      );
      migrated = true;
    } catch {
      /* ignore */
    }
  }

  if (migrated) {
    fs.writeFileSync(flag, id, 'utf8');
  }
  return migrated;
}

function setActiveAccount(loginId) {
  const id = sanitizeAccountId(loginId);
  if (!id) {
    activeAccountId = null;
    return { ok: false, accountId: null };
  }
  maybeMigrateLegacyToAccount(id);
  getAccountBackgroundsDir(id);
  activeAccountId = id;
  writeGlobalSettings({ lastAccountId: id });
  if (mainWindow && !mainWindow.isDestroyed()) {
    applyWindowsTaskbarIdentity(mainWindow);
  }
  return { ok: true, accountId: id };
}

function clearActiveAccount() {
  activeAccountId = null;
  return { ok: true };
}

function readStore(accountId = resolveAccountId()) {
  const file = getStorePath(accountId);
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

function writeStore(data, accountId = resolveAccountId()) {
  const file = getStorePath(accountId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function localDateKey(day) {
  const d = day instanceof Date ? day : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dayNum = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dayNum}`;
}

/** Combined view for callers that previously used a single settings file. */
function readSettings() {
  const global = readGlobalSettings();
  const prefs = readAccountPrefs();
  return {
    autoLaunch: global.autoLaunch,
    chatUrl: global.chatUrl,
    footerText: prefs.footerText,
    footerMarquee: prefs.footerMarquee,
    lastRepeatReactivateDate: prefs.lastRepeatReactivateDate,
    bgName: prefs.bgName,
    filter: prefs.filter,
  };
}

function writeSettings(settings) {
  const patch = settings && typeof settings === 'object' ? settings : {};
  const globalPatch = {};
  if (Object.prototype.hasOwnProperty.call(patch, 'autoLaunch')) {
    globalPatch.autoLaunch = patch.autoLaunch;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'chatUrl')) {
    globalPatch.chatUrl = patch.chatUrl;
  }
  if (Object.keys(globalPatch).length) {
    writeGlobalSettings(globalPatch);
  }

  const prefsPatch = {};
  for (const key of [
    'footerText',
    'footerMarquee',
    'bgName',
    'filter',
    'lastRepeatReactivateDate',
  ]) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) {
      prefsPatch[key] = patch[key];
    }
  }
  if (Object.keys(prefsPatch).length) {
    writeAccountPrefs(prefsPatch);
  }
  return readSettings();
}

function maybeReactivateRepeatingTodos() {
  const now = new Date();
  const todayKey = localDateKey(now);
  const store = readStore();
  const result = reactivateCompletedRepeating(store.todos || [], now);
  if (!result.changed) {
    return false;
  }
  writeSettings({ lastRepeatReactivateDate: todayKey });
  writeStore({ todos: result.list });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('todos:changed', result.list);
  }
  return true;
}

function getLaunchExePath() {
  if (
    process.env.PORTABLE_EXECUTABLE_FILE &&
    fs.existsSync(process.env.PORTABLE_EXECUTABLE_FILE)
  ) {
    return process.env.PORTABLE_EXECUTABLE_FILE;
  }
  const rootExe = path.join(getAppRootDir(), 'UsagiTodo-Portable.exe');
  if (fs.existsSync(rootExe)) {
    return rootExe;
  }
  return process.execPath;
}

function applyAutoLaunch(enabled) {
  const exePath = getLaunchExePath();
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      openAsHidden: false,
      path: exePath,
      args: [],
      name: 'UsagiTodo',
    });
  } catch {
    // ignore platform limitations
  }
  return {
    enabled: Boolean(enabled),
    path: exePath,
    openAtLogin: app.getLoginItemSettings({ path: exePath }).openAtLogin,
  };
}

function getSharedBackgroundsDir() {
  const besideExe = path.join(getAppRootDir(), 'backgrounds');
  if (fs.existsSync(besideExe)) {
    return besideExe;
  }
  if (isDev) {
    return path.join(__dirname, '..', 'backgrounds');
  }
  const packaged = path.join(process.resourcesPath, 'backgrounds');
  if (fs.existsSync(packaged)) {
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

function getBackgroundsDir() {
  const accountDir = getAccountBackgroundsDir();
  if (accountDir) return accountDir;
  return getSharedBackgroundsDir();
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

const IMAGE_FILTER = {
  name: 'Images',
  extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'],
};

function ensureBackgroundsDir() {
  const dir = getBackgroundsDir();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function uniqueBackgroundName(dir, originalName) {
  let base = path.basename(originalName || 'background.png');
  if (!/\.(png|jpe?g|webp|gif|svg)$/i.test(base)) {
    base = `${base}.png`;
  }
  if (RESERVED_ASSET_NAMES.has(base.toLowerCase())) {
    base = `upload-${base}`;
  }
  const ext = path.extname(base);
  const stem = path.basename(base, ext);
  let candidate = base;
  let i = 1;
  while (fs.existsSync(path.join(dir, candidate))) {
    candidate = `${stem}-${i}${ext}`;
    i += 1;
  }
  return candidate;
}

function clearNamedAssets(dir, names) {
  for (const name of names) {
    const full = path.join(dir, name);
    if (fs.existsSync(full)) {
      try {
        fs.unlinkSync(full);
      } catch {
        // ignore
      }
    }
  }
}

function clearLogoFiles(dir) {
  clearNamedAssets(dir, [
    'logo.png',
    'logo.jpg',
    'logo.jpeg',
    'logo.webp',
    'logo.gif',
    'logo.svg',
  ]);
}

function clearIconFiles(dir) {
  clearNamedAssets(dir, [
    'icon.png',
    'icon.jpg',
    'icon.jpeg',
    'icon.webp',
    'icon.gif',
    'icon.ico',
  ]);
}

async function pickImageFile(title) {
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    title,
    properties: ['openFile'],
    filters: [IMAGE_FILTER],
  });
  if (result.canceled || !result.filePaths || !result.filePaths[0]) {
    return null;
  }
  return result.filePaths[0];
}

function createWindow() {
  const iconPath = ensureStableAppIcon() || getCustomIconPath();
  const winOptions = {
    width: 420,
    height: 700,
    minWidth: 360,
    minHeight: 500,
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
  applyWindowsTaskbarIdentity(mainWindow);
  mainWindow.webContents.on('did-finish-load', () => {
    applyWindowsTaskbarIdentity(mainWindow);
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

function getChatWindowUrl(peerId) {
  const q = peerId ? `?peer=${encodeURIComponent(String(peerId))}` : '';
  if (isDev) {
    const base = String(process.env.VITE_DEV_SERVER_URL || 'http://127.0.0.1:5173').replace(
      /\/$/,
      ''
    );
    return `${base}/chat-window.html${q}`;
  }
  return path.join(__dirname, '..', 'dist', 'chat-window.html');
}

function getChatWindowBoundsBesideMain() {
  const width = 420;
  const height = 700;
  const workArea = screen.getPrimaryDisplay().workArea;
  const centered = {
    width: Math.min(width, workArea.width),
    height: Math.min(height, workArea.height),
    x: Math.round(workArea.x + (workArea.width - Math.min(width, workArea.width)) / 2),
    y: Math.round(workArea.y + (workArea.height - Math.min(height, workArea.height)) / 2),
  };
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    mainWindow.isMinimized() ||
    !mainWindow.isVisible()
  ) {
    return centered;
  }
  const b = mainWindow.getBounds();
  if (
    !Number.isFinite(b.x) ||
    !Number.isFinite(b.y) ||
    b.x <= -10000 ||
    b.y <= -10000 ||
    b.width < 200 ||
    b.height < 200
  ) {
    return centered;
  }
  const gap = 8;
  const displayArea = screen.getDisplayMatching(b).workArea;
  const nextWidth = Math.max(360, Math.min(b.width, displayArea.width));
  const nextHeight = Math.max(500, Math.min(b.height, displayArea.height));
  let x = b.x + b.width + gap;
  if (x + nextWidth > displayArea.x + displayArea.width) {
    x = Math.max(displayArea.x, b.x - nextWidth - gap);
  }
  const y = Math.max(
    displayArea.y,
    Math.min(b.y, displayArea.y + displayArea.height - nextHeight)
  );
  return {
    width: nextWidth,
    height: nextHeight,
    x,
    y,
  };
}

function placeChatWindowBesideMain() {
  if (!chatWindow || chatWindow.isDestroyed()) return;
  const next = getChatWindowBoundsBesideMain();
  chatWindow.setBounds({
    width: next.width,
    height: next.height,
    ...(Number.isFinite(next.x) ? { x: next.x } : {}),
    ...(Number.isFinite(next.y) ? { y: next.y } : {}),
  });
}

function bringWindowToFront(win) {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  if (typeof app.focus === 'function') {
    try {
      app.focus({ steal: true });
    } catch {
      /* ignore */
    }
  }
  if (process.platform === 'win32') {
    try {
      win.setAlwaysOnTop(true, 'screen-saver');
      win.moveTop();
      win.focus();
      win.setAlwaysOnTop(false);
    } catch {
      win.focus();
    }
  } else {
    win.focus();
  }
}

function focusChatWindow(peerId) {
  if (!chatWindow || chatWindow.isDestroyed()) {
    createChatWindow(peerId);
    return;
  }
  if (chatWindow.isMinimized()) chatWindow.restore();
  const cur = chatWindow.getBounds();
  if (cur.x <= -10000 || cur.y <= -10000 || cur.width < 200 || cur.height < 200) {
    placeChatWindowBesideMain();
  }
  bringWindowToFront(chatWindow);
  if (peerId) {
    chatWindow.webContents.send('chat:openPeer', { peer_id: String(peerId) });
  }
}

function createChatWindow(peerId) {
  if (chatWindow && !chatWindow.isDestroyed()) {
    focusChatWindow(peerId);
    return;
  }
  const iconPath = ensureStableAppIcon() || getCustomIconPath();
  const beside = getChatWindowBoundsBesideMain();
  const winOptions = {
    width: beside.width,
    height: beside.height,
    minWidth: 360,
    minHeight: 500,
    title: 'Usagi Chat',
    backgroundColor: '#FFFBEB',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  };
  if (Number.isFinite(beside.x)) winOptions.x = beside.x;
  if (Number.isFinite(beside.y)) winOptions.y = beside.y;
  if (iconPath) winOptions.icon = nativeImage.createFromPath(iconPath);
  chatWindow = new BrowserWindow(winOptions);
  applyWindowsTaskbarIdentity(chatWindow);
  const target = getChatWindowUrl(peerId);
  if (isDev) {
    chatWindow.loadURL(target);
  } else if (peerId) {
    chatWindow.loadFile(target, { query: { peer: String(peerId) } });
  } else {
    chatWindow.loadFile(target);
  }
  chatWindow.once('ready-to-show', () => {
    placeChatWindowBesideMain();
    bringWindowToFront(chatWindow);
  });
  chatWindow.on('closed', () => {
    chatWindow = null;
  });
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
  // Windows: briefly raise so click-to-focus works from toast.
  if (process.platform === 'win32') {
    try {
      mainWindow.setAlwaysOnTop(true);
      mainWindow.setAlwaysOnTop(false);
    } catch {
      /* ignore */
    }
  }
}

const activeNotifications = new Set();

function showAppNotification({ title, body, peerId } = {}) {
  if (!Notification.isSupported()) {
    return { ok: false };
  }
  const n = new Notification({
    title: title || 'Usagi Todo',
    body: body || '',
    silent: false,
  });
  activeNotifications.add(n);
  const cleanup = () => activeNotifications.delete(n);
  n.on('close', cleanup);
  n.on('failed', cleanup);
  n.on('click', () => {
    cleanup();
    if (peerId) {
      focusChatWindow(peerId);
      return;
    }
    focusMainWindow();
  });
  setTimeout(cleanup, 60 * 1000);
  n.show();
  return { ok: true };
}

function showReminder(todo) {
  const body = todo.title || '일정 알림';
  const isPpuritTest = body === '뿌릿! 야하~';
  showAppNotification({
    title: isPpuritTest ? '뿌릿!' : 'Usagi Todo',
    body: isPpuritTest ? '야하~' : body,
  });
}

const REMIND_CATCHUP_MS = 90 * 1000;

function reminderDueState(remindAtIso, now = Date.now()) {
  const at = Date.parse(remindAtIso);
  if (Number.isNaN(at) || at > now) return false;
  if (now - at > REMIND_CATCHUP_MS) return 'missed';
  return 'due';
}

function advanceReminderAfterFire(todo, now) {
  const repeating = isRepeatEnabled(todo.repeat);
  if (repeating) {
    let cursor = todo.remindAt;
    let guard = 0;
    let next = null;
    while (guard < 400) {
      next = nextRemindAt(cursor, todo.repeat, Date.parse(cursor));
      guard += 1;
      if (!next) break;
      if (Date.parse(next) > now) break;
      cursor = next;
    }
    if (next && Date.parse(next) > now) {
      todo.remindAt = next;
      todo.notified = false;
    } else {
      todo.notified = true;
    }
  } else {
    todo.notified = true;
  }
}

function checkReminders() {
  const store = readStore();
  const now = Date.now();
  let changed = false;

  for (const todo of store.todos) {
    if (!todo.remindAt || todo.done) {
      continue;
    }

    todo.repeat = normalizeRepeat(todo.repeat);
    const repeating = isRepeatEnabled(todo.repeat);

    if (!repeating && todo.notified) {
      continue;
    }

    const due = reminderDueState(todo.remindAt, now);
    if (!due) {
      continue;
    }

    // Past reminders (e.g. Dec 2 added on Dec 8) are marked handled without toast.
    if (due === 'due') {
      showReminder(todo);
    }
    changed = true;
    advanceReminderAfterFire(todo, now);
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
  maybeReactivateRepeatingTodos();
  checkReminders();
  reminderTimer = setInterval(() => {
    maybeReactivateRepeatingTodos();
    checkReminders();
  }, 30 * 1000);
}

app.whenReady().then(() => {
  const global = readGlobalSettings();
  if (global.lastAccountId) {
    activeAccountId = global.lastAccountId;
  }
  applyAutoLaunch(global.autoLaunch !== false);
  writeGlobalSettings(global);

  maybeReactivateRepeatingTodos();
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

ipcMain.handle('account:setActive', (_event, loginId) => {
  return setActiveAccount(loginId);
});

ipcMain.handle('account:clear', () => {
  return clearActiveAccount();
});

ipcMain.handle('account:getPrefs', () => {
  const prefs = readAccountPrefs();
  return {
    accountId: resolveAccountId(),
    bgName: prefs.bgName,
    filter: prefs.filter,
    footerText: prefs.footerText,
    footerMarquee: prefs.footerMarquee !== false,
  };
});

ipcMain.handle('account:setPrefs', (_event, payload) => {
  const patch = {};
  if (payload && typeof payload.bgName === 'string') patch.bgName = payload.bgName;
  if (payload && typeof payload.filter === 'string') patch.filter = payload.filter;
  if (payload && typeof payload.footerText === 'string') patch.footerText = payload.footerText;
  if (payload && typeof payload.footerMarquee === 'boolean') {
    patch.footerMarquee = payload.footerMarquee;
  }
  const prefs = writeAccountPrefs(patch);
  return {
    accountId: resolveAccountId(),
    bgName: prefs.bgName,
    filter: prefs.filter,
    footerText: prefs.footerText,
    footerMarquee: prefs.footerMarquee !== false,
  };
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

ipcMain.handle('backgrounds:openFolder', async () => {
  const dir = getBackgroundsDir();
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // ignore
  }
  const result = await shell.openPath(dir);
  return { ok: !result, error: result || null, path: dir };
});

ipcMain.handle('backgrounds:import', async () => {
  const src = await pickImageFile('배경 이미지 선택');
  if (!src) {
    return { ok: false, canceled: true };
  }
  const dir = ensureBackgroundsDir();
  const name = uniqueBackgroundName(dir, path.basename(src));
  const dest = path.join(dir, name);
  fs.copyFileSync(src, dest);
  return {
    ok: true,
    name,
    dataUrl: fileToDataUrl(dest),
    path: dest,
  };
});

ipcMain.handle('brand:getLogo', () => {
  return getCustomLogoDataUrl();
});

ipcMain.handle('brand:importLogo', async () => {
  const src = await pickImageFile('프로필(로고) 이미지 선택');
  if (!src) {
    return { ok: false, canceled: true };
  }
  const dir = ensureBackgroundsDir();
  const ext = path.extname(src).toLowerCase();
  const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext)
    ? ext
    : '.png';
  clearLogoFiles(dir);
  clearIconFiles(dir);
  const dest = path.join(dir, `logo${safeExt}`);
  const iconDest = path.join(dir, `icon${safeExt === '.svg' ? '.png' : safeExt}`);
  fs.copyFileSync(src, dest);
  try {
    if (safeExt !== '.svg') {
      fs.copyFileSync(src, iconDest);
    }
  } catch {
    // ignore icon mirror failure
  }
  applyWindowsTaskbarIdentity(mainWindow);
  return {
    ok: true,
    name: path.basename(dest),
    dataUrl: fileToDataUrl(dest),
    path: dest,
  };
});

ipcMain.handle('app:getPaths', () => {
  return {
    root: getAppRootDir(),
    backgrounds: getBackgroundsDir(),
    execPath: process.execPath,
    portableDir: process.env.PORTABLE_EXECUTABLE_DIR || null,
    portableFile: process.env.PORTABLE_EXECUTABLE_FILE || null,
  };
});

ipcMain.handle('notify:test', (_event, title) => {
  showReminder({ title: title || '테스트 알림' });
  return true;
});

ipcMain.handle('notify:show', (_event, payload = {}) => {
  return showAppNotification({
    title: String(payload.title || 'Usagi Todo'),
    body: String(payload.body || ''),
    peerId: payload.peer_id || payload.peerId || null,
  });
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

async function checkLatestViaRedirect() {
  const res = await fetch(`https://github.com/${UPDATE_REPO}/releases/latest`, {
    method: 'GET',
    redirect: 'follow',
    headers: { 'User-Agent': 'UsagiTodo-Updater' },
  });
  const finalUrl = res.url || '';
  const match = finalUrl.match(/\/releases\/tag\/v?([^/?#]+)/i);
  if (!match) {
    throw new Error('latest redirect parse failed');
  }
  const latest = match[1].replace(/^v/i, '');
  return {
    latest,
    releaseUrl: finalUrl,
    downloadUrl: `https://github.com/${UPDATE_REPO}/releases/download/v${latest}/UsagiTodo-Portable.exe`,
  };
}

async function checkLatestViaApi() {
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
    throw new Error(`HTTP ${res.status}`);
  }
  const data = await res.json();
  const latest = String(data.tag_name || '').replace(/^v/i, '');
  const asset = (data.assets || []).find((item) =>
    /UsagiTodo-Portable\.exe$/i.test(item.name || '')
  );
  return {
    latest,
    releaseUrl: data.html_url || `https://github.com/${UPDATE_REPO}/releases/latest`,
    downloadUrl: asset
      ? asset.browser_download_url
      : `https://github.com/${UPDATE_REPO}/releases/download/v${latest}/UsagiTodo-Portable.exe`,
  };
}

async function checkForUpdate() {
  const current = app.getVersion();
  const errors = [];
  // Prefer GitHub API first: /releases/latest HTML redirect can lag behind after rapid releases.
  const results = [];
  for (const checker of [checkLatestViaApi, checkLatestViaRedirect]) {
    try {
      const info = await checker();
      if (!info.latest) {
        throw new Error('empty latest version');
      }
      results.push(info);
    } catch (err) {
      errors.push(err && err.message ? err.message : String(err));
    }
  }

  if (results.length) {
    let best = results[0];
    for (const info of results.slice(1)) {
      if (isRemoteNewer(info.latest, best.latest)) best = info;
    }
    return {
      updateAvailable: isRemoteNewer(best.latest, current),
      current,
      latest: best.latest,
      releaseUrl: best.releaseUrl,
      downloadUrl: best.downloadUrl,
    };
  }

  return {
    updateAvailable: false,
    current,
    error: errors.join(' | ') || 'update check failed',
    releaseUrl: `https://github.com/${UPDATE_REPO}/releases/latest`,
    downloadUrl: `https://github.com/${UPDATE_REPO}/releases/latest`,
  };
}

ipcMain.handle('app:getVersion', () => app.getVersion());

ipcMain.handle('chat:openWindow', (_event, payload = {}) => {
  createChatWindow(payload?.peer_id || null);
  return { ok: true };
});

ipcMain.handle('chat:closeWindow', () => {
  if (chatWindow && !chatWindow.isDestroyed()) {
    chatWindow.close();
  }
  return { ok: true };
});

ipcMain.handle('chat:isWindowOpen', () => {
  return Boolean(chatWindow && !chatWindow.isDestroyed());
});

ipcMain.handle('chat:setUnreadCount', (_event, count) => {
  const n = Math.max(0, Number(count) || 0);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('chat:unreadCount', n);
  }
  return { ok: true, count: n };
});

ipcMain.handle('app:getAutoLaunch', () => {
  const settings = readSettings();
  const exePath = getLaunchExePath();
  const login = app.getLoginItemSettings({ path: exePath });
  return {
    enabled: settings.autoLaunch !== false,
    openAtLogin: Boolean(login.openAtLogin),
    path: exePath,
  };
});

ipcMain.handle('app:setAutoLaunch', (_event, enabled) => {
  const next = writeSettings({ autoLaunch: Boolean(enabled) });
  return applyAutoLaunch(next.autoLaunch);
});

ipcMain.handle('app:getFooterSettings', () => {
  const settings = readSettings();
  return {
    footerText: settings.footerText,
    footerMarquee: settings.footerMarquee !== false,
  };
});

ipcMain.handle('app:setFooterSettings', (_event, payload) => {
  const patch = {};
  if (payload && typeof payload.footerText === 'string') {
    patch.footerText = payload.footerText;
  }
  if (payload && typeof payload.footerMarquee === 'boolean') {
    patch.footerMarquee = payload.footerMarquee;
  }
  const next = writeSettings(patch);
  return {
    footerText: next.footerText,
    footerMarquee: next.footerMarquee !== false,
  };
});

const DEFAULT_CHAT_URL = 'https://ybkim.anymate.co.kr/usagi-chat';

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host === '::1' || host.endsWith('.local')) return true;
  if (host === '0.0.0.0' || host === '127.0.0.1') return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  return false;
}

function normalizeChatBaseUrl(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return DEFAULT_CHAT_URL;
  try {
    const withProto = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    const u = new URL(withProto);
    if (isPrivateOrLocalHost(u.hostname)) return DEFAULT_CHAT_URL;
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return DEFAULT_CHAT_URL;
    let pathname = u.pathname.replace(/\/$/, '') || '';
    // Public host without /usagi-chat would 404 on /stickers, /messages, etc.
    if (u.hostname === 'ybkim.anymate.co.kr' && pathname !== '/usagi-chat') {
      pathname = '/usagi-chat';
    }
    if (!pathname) return DEFAULT_CHAT_URL;
    return `${u.origin}${pathname}`;
  } catch {
    return DEFAULT_CHAT_URL;
  }
}

function getChatBaseUrl() {
  const settings = readSettings();
  const fromSettings =
    settings && typeof settings.chatUrl === 'string' ? settings.chatUrl.trim() : '';
  const fromEnv =
    typeof process.env.USAGI_CHAT_URL === 'string' ? process.env.USAGI_CHAT_URL.trim() : '';
  const normalized = normalizeChatBaseUrl(fromSettings || fromEnv || DEFAULT_CHAT_URL);
  // Drop persisted LAN URLs so remote installs keep working after update.
  if (fromSettings && normalizeChatBaseUrl(fromSettings) !== fromSettings.replace(/\/$/, '')) {
    writeGlobalSettings({ chatUrl: normalized });
  }
  return normalized;
}

function chatFetch(pathName, { method = 'GET', token, jsonBody, formData } = {}) {
  const base = getChatBaseUrl();
  const url = `${base}${pathName}`;

  // Multipart uploads stay on Node fetch; JSON/API uses Electron net (Chromium TLS/proxy).
  if (formData) {
    return (async () => {
      const headers = { Accept: 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(url, { method, headers, body: formData });
      const text = await res.text();
      let data = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { raw: text };
      }
      return { res, data, base };
    })();
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let req = null;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(value);
    };

    const timer = setTimeout(() => {
      try {
        req?.abort();
      } catch {
        /* ignore */
      }
      finish(new Error('timeout 20s'));
    }, 20000);

    try {
      // Use Chromium session so Windows system/proxy settings apply (Node fetch often ignores them).
      req = net.request({
        url,
        method,
        session: session.defaultSession,
        redirect: 'follow',
      });
    } catch (err) {
      finish(err);
      return;
    }

    req.setHeader('Accept', 'application/json');
    req.setHeader('User-Agent', 'UsagiTodo-Electron');
    if (token) req.setHeader('Authorization', `Bearer ${token}`);

    let bodyBuf = null;
    if (jsonBody != null && method !== 'GET' && method !== 'HEAD') {
      bodyBuf = Buffer.from(String(jsonBody), 'utf8');
      req.setHeader('Content-Type', 'application/json');
      req.setHeader('Content-Length', String(bodyBuf.length));
    }

    const chunks = [];
    req.on('response', (response) => {
      response.on('data', (chunk) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data = {};
        try {
          data = text ? JSON.parse(text) : {};
        } catch {
          data = { raw: text };
        }
        const status = Number(response.statusCode) || 0;
        finish(null, {
          res: {
            ok: status >= 200 && status < 300,
            status,
          },
          data,
          base,
        });
      });
      response.on('error', (err) => finish(err));
    });
    req.on('error', (err) => finish(err));
    req.on('abort', () => finish(new Error('request aborted')));

    try {
      if (bodyBuf) req.write(bodyBuf);
      req.end();
    } catch (err) {
      finish(err);
    }
  });
}

ipcMain.handle('chat:request', async (_event, payload) => {
  try {
    const pathName = String(payload?.path || '');
    if (!pathName.startsWith('/')) {
      return { ok: false, status: 400, error: 'invalid path' };
    }
    const method = String(payload?.method || 'GET').toUpperCase();
    const { res, data, base } = await chatFetch(pathName, {
      method,
      token: payload?.token,
      jsonBody: payload?.jsonBody,
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: data.error || `HTTP ${res.status}`,
        data,
        base,
      };
    }
    return { ok: true, status: res.status, data, base };
  } catch (err) {
    const cause = err && err.cause && err.cause.message ? err.cause.message : '';
    return {
      ok: false,
      status: 0,
      error: `채팅 서버 연결 실패 (${getChatBaseUrl()})${cause ? `: ${cause}` : err && err.message ? `: ${err.message}` : ''}`,
    };
  }
});

function safeUploadFilename(name) {
  const raw = String(name || 'file').replace(/[/\\?%*:|"<>]/g, '_');
  const base = path.basename(raw) || 'file';
  // Keep ASCII for Content-Disposition; original name still sent in form field "name".
  const ascii = base.replace(/[^\x20-\x7E]/g, '_');
  return ascii.trim() || 'file';
}

function multipartUpload(pathName, token, fields, fileField) {
  const https = require('https');
  const http = require('http');
  const { URL } = require('url');

  const boundary = `----UsagiUpload${Date.now()}${Math.random().toString(16).slice(2)}`;
  const parts = [];
  for (const [key, value] of Object.entries(fields)) {
    parts.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`
    );
  }
  if (fileField) {
    const filename = safeUploadFilename(fileField.filename);
    const mime = String(fileField.mime || 'application/octet-stream');
    parts.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="${fileField.name}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`
    );
  }
  const head = Buffer.from(parts.join(''), 'utf8');
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  const body = fileField
    ? Buffer.concat([head, fileField.bytes, tail])
    : Buffer.concat([head, tail]);

  const base = getChatBaseUrl();
  const target = new URL(`${base}${pathName}`);
  const lib = target.protocol === 'https:' ? https : http;

  return new Promise((resolve, reject) => {
    const req = lib.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        path: `${target.pathname}${target.search}`,
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': body.length,
          'User-Agent': 'UsagiTodo-Electron',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        timeout: 60000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let data = {};
          try {
            data = text ? JSON.parse(text) : {};
          } catch {
            data = { raw: text };
          }
          const status = Number(res.statusCode) || 0;
          resolve({
            res: { ok: status >= 200 && status < 300, status },
            data,
            base,
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('upload timeout 60s'));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

ipcMain.handle('chat:uploadSticker', async (_event, payload) => {
  try {
    const bytes = Array.isArray(payload?.bytes) ? Buffer.from(payload.bytes) : null;
    if (!bytes || !bytes.length) {
      return { ok: false, error: 'file required' };
    }
    const filename = String(payload?.filename || 'sticker.png');
    const mime = String(payload?.mime || 'image/png');
    const label = String(payload?.label || 'emoji');
    const { res, data } = await multipartUpload(
      '/stickers',
      payload?.token,
      { label },
      { name: 'file', filename, mime, bytes }
    );
    if (!res.ok) {
      return { ok: false, status: res.status, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status, data };
  } catch (err) {
    return {
      ok: false,
      error: err && err.message ? err.message : 'upload failed',
    };
  }
});

ipcMain.handle('chat:uploadMedia', async (_event, payload) => {
  try {
    const bytes = Array.isArray(payload?.bytes) ? Buffer.from(payload.bytes) : null;
    if (!bytes || !bytes.length) {
      return { ok: false, error: 'file required' };
    }
    if (!payload?.peer_id) {
      return { ok: false, error: 'peer_id required' };
    }
    const filename = String(payload?.filename || 'file');
    const mime = String(payload?.mime || 'application/octet-stream');
    const fields = {
      peer_id: String(payload.peer_id),
      name: filename,
      client_msg_id: String(
        payload?.client_msg_id || `c-${Date.now()}-${Math.random().toString(16).slice(2)}`
      ),
    };
    if (payload?.media_kind) fields.media_kind = String(payload.media_kind);
    const { res, data } = await multipartUpload(
      '/media',
      payload?.token,
      fields,
      { name: 'file', filename, mime, bytes }
    );
    if (!res.ok) {
      return { ok: false, status: res.status, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status, data };
  } catch (err) {
    return {
      ok: false,
      error: err && err.message ? err.message : 'upload failed',
    };
  }
});

// Realtime is polled from the renderer over chat:request; socket hooks kept for API stability.
ipcMain.handle('chat:socketConnect', async () => ({ ok: true }));
ipcMain.handle('chat:socketDisconnect', async () => ({ ok: true }));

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

function sendUpdateProgress(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update:progress', payload);
  }
}

async function downloadFile(url, destination, onProgress) {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: {
      'User-Agent': 'UsagiTodo-Updater',
      Accept: 'application/octet-stream',
    },
  });
  if (!res.ok) {
    throw new Error(`download HTTP ${res.status}`);
  }

  const total = Number(res.headers.get('content-length') || 0);
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(destination, buf);
    if (onProgress) onProgress({ percent: 100, received: buf.length, total: buf.length });
    return;
  }

  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    received += value.byteLength;
    if (onProgress) {
      const percent = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0;
      onProgress({ percent, received, total });
    }
  }
  fs.writeFileSync(destination, Buffer.concat(chunks));
  if (onProgress) onProgress({ percent: 100, received, total: total || received });
}

function launchReplaceAndRestart(exePath, newPath) {
  const pid = process.pid;
  const dir = path.dirname(exePath);
  const tempDir = os.tmpdir();
  const stamp = `${Date.now()}-${pid}`;
  const scriptPath = path.join(tempDir, `usagi-update-${stamp}.cmd`);
  const vbsPath = path.join(tempDir, `usagi-update-${stamp}.vbs`);
  const logPath = path.join(dir, 'usagi-update.log');
  const oldPath = `${exePath}.old`;

  const exeSafe = String(exePath).replace(/"/g, '');
  const newSafe = String(newPath).replace(/"/g, '');
  const oldSafe = String(oldPath).replace(/"/g, '');
  const logSafe = String(logPath).replace(/"/g, '');

  // ping-delay instead of timeout: timeout fails when stdin is redirected (stdio:ignore).
  // Launch via wscript so the updater is not killed with Electron's Windows job object.
  const script = [
    '@echo off',
    'chcp 65001 >nul',
    'setlocal EnableExtensions',
    `set "EXE=${exeSafe}"`,
    `set "NEW=${newSafe}"`,
    `set "OLD=${oldSafe}"`,
    `set "LOG=${logSafe}"`,
    `echo update start %DATE% %TIME% > "%LOG%"`,
    `echo exe=%EXE%>> "%LOG%"`,
    `echo new=%NEW%>> "%LOG%"`,
    `echo pid=${pid}>> "%LOG%"`,
    ':waitpid',
    `tasklist /FI "PID eq ${pid}" 2>NUL | findstr /C:"${pid}" >NUL`,
    'if not errorlevel 1 (',
    '  ping -n 2 127.0.0.1 >NUL',
    '  goto waitpid',
    ')',
    'echo process exited>> "%LOG%"',
    'ping -n 3 127.0.0.1 >NUL',
    'taskkill /F /IM UsagiTodo.exe >NUL 2>&1',
    'taskkill /F /IM UsagiTodo-Portable.exe >NUL 2>&1',
    'taskkill /F /IM electron.exe >NUL 2>&1',
    'ping -n 2 127.0.0.1 >NUL',
    'if not exist "%NEW%" (',
    '  echo missing new file>> "%LOG%"',
    '  exit /b 1',
    ')',
    'set /a TRIES=0',
    ':replace',
    'set /a TRIES+=1',
    'echo replace try %TRIES%>> "%LOG%"',
    'del /f /q "%OLD%" >NUL 2>&1',
    'if exist "%EXE%" (',
    '  move /y "%EXE%" "%OLD%" >NUL 2>&1',
    ')',
    'if exist "%EXE%" (',
    '  del /f /q "%EXE%" >NUL 2>&1',
    ')',
    'if exist "%EXE%" (',
    '  if %TRIES% LSS 40 (',
    '    ping -n 2 127.0.0.1 >NUL',
    '    goto replace',
    '  ) else (',
    '    echo delete failed>> "%LOG%"',
    '    exit /b 2',
    '  )',
    ')',
    'move /y "%NEW%" "%EXE%" >NUL',
    'if not exist "%EXE%" (',
    '  copy /y "%NEW%" "%EXE%" >NUL',
    ')',
    'if not exist "%EXE%" (',
    '  echo replace failed>> "%LOG%"',
    '  if exist "%OLD%" move /y "%OLD%" "%EXE%" >NUL 2>&1',
    '  exit /b 3',
    ')',
    'del /f /q "%NEW%" >NUL 2>&1',
    'del /f /q "%OLD%" >NUL 2>&1',
    'echo launch>> "%LOG%"',
    'start "" "%EXE%"',
    'ping -n 2 127.0.0.1 >NUL',
    `del /f /q "${scriptPath.replace(/"/g, '')}" >NUL 2>&1`,
    `del /f /q "${vbsPath.replace(/"/g, '')}" >NUL 2>&1`,
    'exit /b 0',
    '',
  ].join('\r\n');

  fs.writeFileSync(scriptPath, `\uFEFF${script}`, 'utf8');

  const scriptForVbs = scriptPath.replace(/"/g, '""');
  const vbs = [
    'Set sh = CreateObject("WScript.Shell")',
    `sh.Run "cmd.exe /c ""${scriptForVbs}""", 0, False`,
    '',
  ].join('\r\n');
  fs.writeFileSync(vbsPath, vbs, 'utf8');

  const child = spawn('wscript.exe', [vbsPath], {
    cwd: tempDir,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: process.env,
  });
  child.unref();

  if (!child.pid) {
    throw new Error('업데이트 재시작 스크립트를 실행하지 못했습니다.');
  }
  return { scriptPath, vbsPath, logPath, updaterPid: child.pid };
}

ipcMain.handle('app:installUpdate', async () => {
  sendUpdateProgress({ stage: 'checking', percent: 0 });
  const info = await checkForUpdate();
  if (!info.updateAvailable) {
    throw new Error('이미 최신 버전이거나 업데이트를 확인할 수 없습니다.');
  }
  if (!info.downloadUrl || !/\.exe(\?|$)/i.test(info.downloadUrl)) {
    if (info.latest) {
      info.downloadUrl = `https://github.com/${UPDATE_REPO}/releases/download/v${info.latest}/UsagiTodo-Portable.exe`;
    } else {
      throw new Error('다운로드 주소를 찾지 못했습니다.');
    }
  }

  const exePath = getLaunchExePath();
  const dir = path.dirname(exePath);
  const newPath = path.join(dir, 'UsagiTodo-Portable.exe.new');

  try {
    if (fs.existsSync(newPath)) {
      fs.unlinkSync(newPath);
    }
  } catch {
    // ignore
  }

  sendUpdateProgress({ stage: 'downloading', percent: 0, latest: info.latest });
  await downloadFile(info.downloadUrl, newPath, (p) => {
    sendUpdateProgress({
      stage: 'downloading',
      percent: p.percent,
      latest: info.latest,
    });
  });

  const st = fs.statSync(newPath);
  if (!st || st.size < 1024 * 1024) {
    try {
      fs.unlinkSync(newPath);
    } catch {
      // ignore
    }
    throw new Error('다운로드 파일이 올바르지 않습니다. 다시 시도해 주세요.');
  }

  sendUpdateProgress({ stage: 'restarting', percent: 100, latest: info.latest });
  launchReplaceAndRestart(exePath, newPath);

  // Give wscript/cmd time to detach from Electron's job, then exit so the exe unlocks.
  setTimeout(() => {
    app.exit(0);
  }, 1500);
  return { ok: true, latest: info.latest, exePath, newPath };
});
