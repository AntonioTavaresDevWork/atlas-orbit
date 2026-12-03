// Orbit: a radial clipboard palette. Main process.
const path = require('path');
const fs = require('fs');
const os = require('os');
const {
  app, BrowserWindow, Tray, Menu, ipcMain, screen, clipboard, nativeImage, dialog, Notification, shell, nativeTheme,
} = require('electron');
const config = require('./config');
const { createInput } = require('./input');
const { History } = require('./history');
const files = require('./files-clipboard');

const IS_WIN = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
const ASSETS = path.join(__dirname, '..', 'assets');

if (IS_LINUX) {
  // Global hooks, cursor position and always-on-top overlays need X11 (XWayland on Wayland desktops).
  app.commandLine.appendSwitch('ozone-platform', 'x11');
  app.commandLine.appendSwitch('enable-transparent-visuals');
}

// Lets tests run against a throwaway profile.
if (process.env.ORBIT_USERDATA) app.setPath('userData', process.env.ORBIT_USERDATA);

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let tray = null;
let overlay = null;
let overlayReady = false;
let pendingOpen = null;
let settingsWin = null;
let input = null;
let paused = false;
const history = new History();
const logFile = () => path.join(app.getPath('userData'), 'orbit.log');

function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.join(' ')}\n`;
  try { fs.appendFileSync(logFile(), line); } catch { /* ignore */ }
  if (!app.isPackaged) process.stdout.write(line);
}

// ---------- overlay ----------
function createOverlay() {
  overlay = new BrowserWindow({
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'overlay.js'),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  if (!IS_WIN) overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayReady = false;
  overlay.webContents.once('did-finish-load', () => {
    overlayReady = true;
    if (pendingOpen) { overlay.webContents.send('ov:open', pendingOpen); pendingOpen = null; }
  });
  overlay.loadFile(path.join(__dirname, '..', 'overlay', 'index.html'));
  overlay.on('closed', () => { overlay = null; overlayReady = false; });
}

function overlayVisible() { return overlay && !overlay.isDestroyed() && overlay.isVisible(); }

function openOverlay(at) {
  if (!overlay || overlay.isDestroyed()) createOverlay();
  const cfg = config.get();
  const pt = at || screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(pt);
  const b = display.bounds;
  overlay.setBounds(b);
  overlay.setBounds(b); // twice: mixed-DPI setups settle on the second call
  const payload = {
    x: pt.x - b.x,
    y: pt.y - b.y,
    width: b.width,
    height: b.height,
    root: cfg.root,
    size: cfg.circleSize,
    opacity: cfg.circleOpacity,
    historyMode: cfg.historyMode,
    history: cfg.historyMode === 'builtin' ? history.summary() : null,
    platform: process.platform,
  };
  if (overlayReady) overlay.webContents.send('ov:open', payload);
  else pendingOpen = payload;
  overlay.showInactive();
  overlay.setAlwaysOnTop(true, 'screen-saver');
  input.setOverlayOpen(true);
}

function closeOverlay() {
  if (overlay && !overlay.isDestroyed()) {
    overlay.webContents.send('ov:reset');
    overlay.hide();
  }
  if (input) input.setOverlayOpen(false);
}

function toggleOverlay() {
  if (paused) return;
  if (overlayVisible()) closeOverlay();
  else openOverlay();
}

// ---------- clipboard / paste ----------
function snapshotClipboard() {
  const formats = clipboard.availableFormats();
  const text = clipboard.readText();
  if (text) return { text, html: formats.includes('text/html') ? clipboard.readHTML() : undefined, rtf: formats.includes('text/rtf') ? clipboard.readRTF() : undefined };
  const img = clipboard.readImage();
  if (!img.isEmpty()) return { image: img };
  return null;
}

function restoreClipboard(snap) {
  if (!snap) return;
  const data = {};
  if (snap.text !== undefined) data.text = snap.text;
  if (snap.html) data.html = snap.html;
  if (snap.rtf) data.rtf = snap.rtf;
  if (snap.image) data.image = snap.image;
  clipboard.write(data);
}

function notify(body) {
  if (Notification.isSupported()) new Notification({ title: 'Atlas Orbit', body }).show();
}

function writeContent(content) {
  if (content.kind === 'files') {
    const r = files.writeFiles(content.paths);
    if (r.missing.length) notify(`Couldn't find: ${r.missing.map((p) => path.basename(p)).join(', ')}`);
    return r.ok;
  }
  if (content.kind === 'image') {
    const img = nativeImage.createFromDataURL(content.dataURL);
    if (img.isEmpty()) return false;
    clipboard.writeImage(img);
  } else {
    clipboard.writeText(content.text || '');
  }
  return true;
}

// "Pick a file" circle: open a file picker, then paste what the user chose.
async function askAndPaste(content) {
  closeOverlay();
  const prev = files.foregroundWindow();
  const cfg = config.get();
  const startIn = content.dir || cfg.lastFileDir || app.getPath('documents');
  // A tiny invisible host window, pulled to the front, so the picker opens on top and focused.
  const pt = screen.getCursorScreenPoint();
  const host = new BrowserWindow({
    x: pt.x, y: pt.y, width: 1, height: 1, frame: false, transparent: true, skipTaskbar: true,
    resizable: false, alwaysOnTop: true, show: false, opacity: 0,
  });
  let r;
  try {
    host.showInactive();
    if (IS_WIN) files.forceForeground(files.hwndOf(host));
    host.focus();
    r = await dialog.showOpenDialog(host, {
      title: 'Pick files to paste',
      defaultPath: startIn,
      properties: ['openFile', 'multiSelections'],
    });
  } finally {
    files.restoreForeground(prev);
    host.destroy();
  }
  if (r.canceled || !r.filePaths.length) return;
  if (!content.dir) config.save({ ...config.get(), lastFileDir: path.dirname(r.filePaths[0]) });
  setTimeout(() => deliver({ kind: 'files', paths: r.filePaths }), 200);
}

function deliver(content) {
  if (content.kind === 'ask') { askAndPaste(content).catch((e) => log('file picker failed', e.message)); return; }
  const cfg = config.get();
  closeOverlay();
  const before = cfg.pasteMode === 'paste' && cfg.restoreClipboard ? snapshotClipboard() : null;
  if (!writeContent(content)) return;
  history.markSeen();
  if (cfg.pasteMode !== 'paste') return;
  setTimeout(() => {
    input.paste();
    // Files are read by the target app a bit later (e.g. Explorer copies in the background).
    if (before) setTimeout(() => { restoreClipboard(before); history.markSeen(); }, content.kind === 'files' ? 1500 : 700);
  }, 90);
}

// ---------- settings window ----------
function openSettings(focusId) {
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (settingsWin.isMinimized()) settingsWin.restore();
    settingsWin.show();
    settingsWin.focus();
    if (focusId) settingsWin.webContents.send('settings:focus-item', focusId);
    return;
  }
  settingsWin = new BrowserWindow({
    width: 1000,
    height: 680,
    minWidth: 820,
    minHeight: 560,
    title: 'Atlas Orbit',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0F0A1A' : '#F7F5FB',
    autoHideMenuBar: true,
    icon: path.join(ASSETS, 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'settings.js'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  settingsWin.setMenu(null);
  settingsWin.loadFile(path.join(__dirname, '..', 'settings', 'index.html'));
  settingsWin.once('ready-to-show', () => {
    settingsWin.show();
    if (focusId) settingsWin.webContents.send('settings:focus-item', focusId);
  });
  settingsWin.on('closed', () => {
    settingsWin = null;
    if (input) input.stopRecording();
  });
  settingsWin.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

// ---------- config application ----------
function linuxAutostart(enable) {
  const dir = path.join(os.homedir(), '.config', 'autostart');
  const file = path.join(dir, 'atlas-orbit.desktop');
  try { fs.unlinkSync(path.join(dir, 'orbit-clipboard.desktop')); } catch { /* old name */ }
  if (!enable) { try { fs.unlinkSync(file); } catch { /* ignore */ } return; }
  const exec = process.env.APPIMAGE || process.execPath;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, [
    '[Desktop Entry]', 'Type=Application', 'Name=Atlas Orbit', 'Comment=Radial clipboard palette',
    `Exec="${exec}" --hidden`, 'X-GNOME-Autostart-enabled=true', 'Terminal=false', '',
  ].join('\n'));
}

function applyConfig(cfg) {
  // Drives prefers-color-scheme in every Orbit window (settings + circles) and native dialogs.
  nativeTheme.themeSource = cfg.theme;
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#0F0A1A' : '#F7F5FB');
  input.setTriggers(paused ? [] : cfg.triggers);
  history.setSize(cfg.historySize);
  if (cfg.historyMode === 'builtin') history.start(); else history.stop();
  if (app.isPackaged) {
    try {
      if (IS_WIN) app.setLoginItemSettings({ openAtLogin: cfg.launchAtStartup, args: ['--hidden'] });
      else if (IS_LINUX) linuxAutostart(cfg.launchAtStartup);
    } catch (e) { log('startup setting failed', e.message); }
  }
  updateTray();
}

// ---------- updates (GitHub Releases via electron-updater) ----------
let updater = null;
let updateState = { status: 'idle', version: null, percent: 0, error: null };
const UPDATE_EVERY = 6 * 60 * 60 * 1000;

function setUpdate(patch) {
  updateState = { ...updateState, ...patch };
  updateTray();
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('upd:state', updateState);
}

function checkForUpdates() {
  if (!updater) { setUpdate({ status: 'unsupported' }); return; }
  if (updateState.status === 'ready' || updateState.status === 'downloading') return;
  updater.checkForUpdates().catch((e) => setUpdate({ status: 'error', error: e.message }));
}

function setupUpdates() {
  const testing = !!process.env.ORBIT_UPDATETEST;
  if (!app.isPackaged && !testing) { updateState.status = 'unsupported'; return; }
  try {
    ({ autoUpdater: updater } = require('electron-updater'));
  } catch (e) {
    log('updater unavailable', e.message);
    updateState.status = 'unsupported';
    return;
  }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true; // a downloaded update also installs whenever the app quits
  updater.logger = { info() {}, warn: (m) => log('update', m), error: (m) => log('update error', m), debug() {} };
  if (testing) updater.forceDevUpdateConfig = true;
  updater.on('checking-for-update', () => setUpdate({ status: 'checking', error: null }));
  updater.on('update-not-available', () => setUpdate({ status: 'current' }));
  updater.on('update-available', (i) => setUpdate({ status: 'downloading', version: i.version, percent: 0 }));
  updater.on('download-progress', (p) => setUpdate({ status: 'downloading', percent: Math.round(p.percent || 0) }));
  updater.on('update-downloaded', (i) => {
    setUpdate({ status: 'ready', version: i.version });
    notify(`Version ${i.version} is ready. Choose "Restart to update" in the tray menu or in Options.`);
  });
  updater.on('error', (e) => setUpdate({ status: 'error', error: (e && e.message) || String(e) }));
  if (!testing) {
    setTimeout(checkForUpdates, 15 * 1000);
    setInterval(checkForUpdates, UPDATE_EVERY);
  }
}

function installUpdate() {
  if (updater && updateState.status === 'ready') {
    if (input) input.stop();
    if (tray) { tray.destroy(); tray = null; }
    updater.quitAndInstall(true, true); // silent install, then start the new version
  }
}

// ---------- tray ----------
function updateTray() {
  if (!tray) return;
  const cfg = config.get();
  const keys = cfg.triggers.filter((t) => t.platform === process.platform).map((t) => t.label).join(', ') || 'no shortcut set';
  tray.setToolTip(paused ? 'Atlas Orbit (paused)' : `Atlas Orbit: ${keys}`);
  const upd = updateState.status === 'ready'
    ? [{ label: `Restart to update (v${updateState.version})`, click: installUpdate }, { type: 'separator' }]
    : [];
  tray.setContextMenu(Menu.buildFromTemplate([
    ...upd,
    { label: 'Show bubbles', click: () => setTimeout(openOverlay, 150) },
    { label: 'Settings…', click: () => openSettings() },
    { type: 'separator' },
    { label: paused ? 'Resume shortcuts' : 'Pause shortcuts', click: () => { paused = !paused; applyConfig(config.get()); } },
    { type: 'separator' },
    { label: updateState.status === 'checking' ? 'Checking for updates…' : 'Check for updates', enabled: !!updater && updateState.status !== 'checking', click: () => checkForUpdates() },
    { label: 'Quit Atlas Orbit', click: () => app.quit() },
  ]));
}

function createTray() {
  const img = nativeImage.createFromPath(path.join(ASSETS, IS_WIN ? 'tray.png' : 'tray-linux.png'));
  tray = new Tray(img.isEmpty() ? nativeImage.createFromPath(path.join(ASSETS, 'icon.png')).resize({ width: 16 }) : img);
  tray.on('click', () => openSettings());
  updateTray();
}

// ---------- IPC ----------
function registerIpc() {
  ipcMain.handle('cfg:get', () => ({
    config: config.get(),
    platform: process.platform,
    version: app.getVersion(),
    canSwallow: !!input.canSwallow,
    wayland: IS_LINUX && (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY),
    historyCount: history.items.length,
    defaultTriggers: config.defaultTriggers(),
    showCommand: IS_LINUX ? `"${process.env.APPIMAGE || process.execPath}" --show` : null,
  }));
  ipcMain.handle('cfg:save', (_e, cfg) => {
    const saved = config.save(cfg);
    applyConfig(saved);
    return saved;
  });
  ipcMain.handle('upd:get', () => updateState);
  ipcMain.handle('upd:check', () => { checkForUpdates(); return updateState; });
  ipcMain.handle('upd:install', () => { installUpdate(); return true; });
  ipcMain.handle('rec:start', () => { input.startRecording(); return true; });
  ipcMain.handle('rec:stop', () => { input.stopRecording(); return true; });
  ipcMain.handle('img:pick', async (_e, opts = {}) => {
    const r = await dialog.showOpenDialog(settingsWin, {
      title: opts.title || 'Choose an image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    let img = nativeImage.createFromPath(r.filePaths[0]);
    if (img.isEmpty()) return null;
    const max = opts.maxSize || 160;
    const s = img.getSize();
    if (Math.max(s.width, s.height) > max) {
      img = s.width >= s.height ? img.resize({ width: max, quality: 'best' }) : img.resize({ height: max, quality: 'best' });
    }
    return img.toDataURL();
  });
  ipcMain.handle('files:pick', async () => {
    const r = await dialog.showOpenDialog(settingsWin, { title: 'Choose files to paste', properties: ['openFile', 'multiSelections'] });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('folder:pick', async () => {
    const r = await dialog.showOpenDialog(settingsWin, { title: 'Start the file picker in…', properties: ['openDirectory'] });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });
  ipcMain.handle('files:exist', (_e, list) => (list || []).map((p) => fs.existsSync(p)));
  ipcMain.handle('hist:clear', () => { history.clear(); return true; });
  ipcMain.handle('cfg:export', async () => {
    const r = await dialog.showSaveDialog(settingsWin, { defaultPath: 'orbit-bubbles.json', filters: [{ name: 'Orbit bubbles', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return false;
    const { root } = config.get();
    fs.writeFileSync(r.filePath, JSON.stringify({ orbit: 1, root }, null, 2));
    return true;
  });
  ipcMain.handle('cfg:import', async () => {
    const r = await dialog.showOpenDialog(settingsWin, { properties: ['openFile'], filters: [{ name: 'Orbit bubbles', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    try {
      const data = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
      if (!Array.isArray(data.root)) throw new Error('No bubbles in this file.');
      return config.normalize({ ...config.get(), root: data.root }).root;
    } catch (e) {
      return { error: e.message };
    }
  });
  ipcMain.handle('overlay:preview', () => { setTimeout(openOverlay, 120); return true; });

  ipcMain.on('ov:close', () => closeOverlay());
  ipcMain.on('ov:pick', (_e, id) => {
    const it = config.findItem(id);
    try { if (it && it.type === 'clip') deliver(it.content); } catch (e) { log('deliver failed', e.stack); }
  });
  ipcMain.on('ov:pick-history', (_e, index) => {
    const it = history.get(index);
    if (!it) return;
    deliver(it.kind === 'image' ? { kind: 'image', dataURL: it.dataURL } : { kind: 'text', text: it.text });
  });
  ipcMain.on('ov:native-history', () => {
    closeOverlay();
    setTimeout(() => input.openNativeHistory(), 80);
  });
  ipcMain.on('ov:edit', (_e, id) => { closeOverlay(); openSettings(id || undefined); });
}

// ---------- lifecycle ----------
app.on('second-instance', (_e, argv) => {
  if (argv.includes('--show') || argv.includes('--toggle')) toggleOverlay();
  else openSettings();
});

app.whenReady().then(() => {
  if (IS_WIN) app.setAppUserModelId('com.atlas.orbit');
  const cfg = config.load();
  input = createInput();
  input.on('trigger', () => toggleOverlay());
  input.on('overlay-key', (key) => { if (overlayVisible()) overlay.webContents.send('ov:key', key); });
  // Windows: clicks/hover on the circles arrive through the global mouse hook (physical px).
  const toOverlay = (x, y) => {
    const p = IS_WIN ? screen.screenToDipPoint({ x, y }) : { x, y };
    const b = overlay.getBounds();
    const rx = p.x - b.x; const ry = p.y - b.y;
    return { x: rx, y: ry, inside: rx >= 0 && ry >= 0 && rx < b.width && ry < b.height };
  };
  input.on('overlay-click', (button, x, y) => {
    if (overlayVisible()) overlay.webContents.send('ov:click', { button, ...toOverlay(x, y) });
  });
  input.on('overlay-move', (x, y) => {
    if (overlayVisible()) overlay.webContents.send('ov:move', toOverlay(x, y));
  });
  input.on('recorded', (binding) => { if (settingsWin) settingsWin.webContents.send('rec:result', binding); });
  input.on('record-cancel', () => { if (settingsWin) settingsWin.webContents.send('rec:cancel'); });
  let warned = false;
  input.on('error', (msg) => {
    log('input error:', msg);
    if (!warned && Notification.isSupported()) {
      warned = true;
      new Notification({ title: 'Atlas Orbit', body: 'Global shortcuts could not start. You can still open bubbles from the tray icon.' }).show();
    }
  });
  input.start();
  registerIpc();
  createOverlay();
  createTray();
  applyConfig(cfg);
  setupUpdates();

  const argv = process.argv;
  if (!cfg.firstRunDone) {
    config.save({ ...cfg, firstRunDone: true });
    openSettings();
  } else if (argv.includes('--show')) {
    setTimeout(openOverlay, 300);
  } else if (!argv.includes('--hidden')) {
    openSettings();
  }
  log('Orbit started', app.getVersion(), process.platform);
  if (process.env.ORBIT_SHOTS) runShots(process.env.ORBIT_SHOTS);
  if (process.env.ORBIT_SELFTEST) runSelfTest();
  if (process.env.ORBIT_CLICKTEST) runClickTest();
  if (process.env.ORBIT_UPDATETEST) runUpdateTest();
});

// Test helper: renders each screen to PNG files, then quits.
async function runShots(dir) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (win, name) => {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, `${name}.png`), img.toPNG());
  };
  const js = (win, code) => win.webContents.executeJavaScript(code);
  fs.mkdirSync(dir, { recursive: true });
  openSettings();
  await wait(1800);
  await shot(settingsWin, 'settings-bubbles');
  await js(settingsWin, "document.querySelector('.row[data-id]').click()");
  await wait(300);
  await shot(settingsWin, 'settings-editor-group');
  await js(settingsWin, "document.querySelector('[data-act=open]').click(); setTimeout(()=>document.querySelector('.row[data-id]').click(),50)");
  await wait(400);
  await shot(settingsWin, 'settings-editor-clip');
  await js(settingsWin, `(() => { const b = [...document.querySelectorAll('.crumbs button')][0]; b.click(); })()`);
  await wait(200);
  await js(settingsWin, "document.querySelectorAll('.row[data-id]')[2].click()");
  await wait(300);
  await shot(settingsWin, 'settings-editor-ask');
  await js(settingsWin, "document.querySelector('[data-k=files]').click()");
  await wait(300);
  await shot(settingsWin, 'settings-editor-files');
  await js(settingsWin, "document.querySelector('[data-k=ask]').click()");
  await wait(200);
  await js(settingsWin, "document.querySelector('[data-page=shortcut]').click()");
  await wait(300);
  await shot(settingsWin, 'settings-shortcut');
  await js(settingsWin, "document.querySelector('#add-trigger').click()");
  await wait(300);
  await shot(settingsWin, 'settings-recording');
  await js(settingsWin, "document.querySelector('#rec-cancel').click(); document.querySelector('[data-page=options]').click(); const r=document.querySelector('#circle-opacity'); r.value=70; r.dispatchEvent(new Event('input'))");
  await wait(300);
  await shot(settingsWin, 'settings-options');
  const d = screen.getPrimaryDisplay().bounds;
  openOverlay({ x: d.x + Math.round(d.width / 2), y: d.y + Math.round(d.height / 2) });
  await wait(900);
  await js(overlay, "document.querySelectorAll('.bubble')[1].dispatchEvent(new MouseEvent('mouseenter'))");
  await wait(200);
  await shot(overlay, 'overlay-root');
  await js(overlay, "document.querySelectorAll('.bubble')[1].click()");
  await wait(900);
  await shot(overlay, 'overlay-group');
  closeOverlay();
  openOverlay({ x: d.x + 40, y: d.y + 40 });
  await wait(900);
  await shot(overlay, 'overlay-corner');
  closeOverlay();
  applyConfig(config.save({ ...config.get(), theme: 'light' }));
  await js(settingsWin, "document.querySelector('[data-page=bubbles]').click(); document.querySelector('.row[data-id]').click()");
  await wait(500);
  await shot(settingsWin, 'light-settings-bubbles');
  await js(settingsWin, "document.querySelector('[data-page=options]').click()");
  await wait(300);
  await shot(settingsWin, 'light-settings-options');
  openOverlay({ x: d.x + Math.round(d.width / 2), y: d.y + Math.round(d.height / 2) });
  await wait(900);
  await js(overlay, "document.querySelectorAll('.bubble')[1].classList.add('kbd'); document.querySelectorAll('.bubble')[1].dispatchEvent(new MouseEvent('mouseenter'))");
  await wait(200);
  await shot(overlay, 'light-overlay');
  closeOverlay();
  app.quit();
}

app.on('window-all-closed', (e) => { e.preventDefault(); }); // keep running in the tray
// Remove the tray icon explicitly so Windows doesn't leave a ghost icon behind.
app.on('before-quit', () => { if (input) input.stop(); history.stop(); if (tray) { tray.destroy(); tray = null; } });

// Test helper: drives the overlay over IPC (no synthetic keystrokes) and checks the clipboard.
async function runSelfTest() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const results = [];
  const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`);
  const userClip = snapshotClipboard();
  try {
    let cfg = config.get();
    config.save({ ...cfg, pasteMode: 'copy' });
    const d = screen.getPrimaryDisplay().bounds;
    openOverlay({ x: d.x + 300, y: d.y + 300 });
    await wait(500);
    check('overlay opens', overlayVisible());
    overlay.webContents.send('ov:key', '3'); // Personal group
    await wait(300);
    const n = await overlay.webContents.executeJavaScript("document.querySelectorAll('.bubble').length");
    check('group opens with its bubbles', n === 1, `${n} bubble(s)`);
    overlay.webContents.send('ov:key', '1'); // LinkedIn clip
    await wait(400);
    check('clip copied', clipboard.readText() === 'https://www.linkedin.com/in/your-profile', clipboard.readText());
    check('overlay closes after pick', !overlayVisible());

    openOverlay({ x: d.x + 300, y: d.y + 300 });
    await wait(300);
    overlay.webContents.send('ov:key', '2');
    await wait(200);
    overlay.webContents.send('ov:key', 'Escape');
    await wait(200);
    const back = await overlay.webContents.executeJavaScript("document.querySelectorAll('.bubble').length");
    check('Esc inside a group goes back to the first ring', back === 4, `${back}`);
    overlay.webContents.send('ov:key', 'Escape');
    await wait(200);
    check('Esc on first ring closes', !overlayVisible());

    const png = nativeImage.createFromPath(path.join(ASSETS, 'icon.png'));
    deliver({ kind: 'image', dataURL: png.toDataURL() });
    await wait(200);
    check('image clip copied', !clipboard.readImage().isEmpty(), JSON.stringify(clipboard.readImage().getSize()));

    deliver({ kind: 'files', paths: [path.join(ASSETS, 'icon.png')] });
    await wait(200);
    check('file clip puts a real file on the clipboard', files.clipboardHasFiles());

    clipboard.writeText('before');
    const snap = snapshotClipboard();
    clipboard.writeText('after');
    restoreClipboard(snap);
    check('clipboard restore', clipboard.readText() === 'before');

    config.save({ ...config.get(), historyMode: 'builtin' });
    applyConfig(config.get());
    await wait(800);
    clipboard.writeText('history-probe');
    await wait(1100);
    check('built-in history records copies', history.items[0] && history.items[0].text === 'history-probe');
    openOverlay({ x: d.x + 300, y: d.y + 300 });
    await wait(300);
    overlay.webContents.send('ov:key', '1');
    await wait(300);
    const hb = await overlay.webContents.executeJavaScript("document.querySelectorAll('.bubble.hist-item').length");
    check('history bubble opens recent items', hb >= 1, `${hb}`);
    closeOverlay();

    const root = config.get().root;
    check('history stays first, user bubbles after', root[0].label === 'Work');
    check('default config has a file-picker circle', root.some((x) => x.content && x.content.kind === 'ask'));
  } catch (e) {
    results.push(`FAIL exception ${e.stack}`);
  }
  restoreClipboard(userClip);
  process.stdout.write(['SELFTEST', ...results, ''].join(String.fromCharCode(10)));
  app.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}

// Test helper: feeds fake hook events (physical screen coords, like the real mouse hook)
// into the app and checks the circles react. Never moves the user's mouse.
async function runClickTest() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  const check = (name, ok, extra = '') => out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`);
  const d = screen.getPrimaryDisplay().bounds;
  const c = { x: d.x + 500, y: d.y + 420 };
  const phys = (p) => (IS_WIN ? screen.dipToScreenPoint(p) : p);
  const click = async (p, button = 1) => { const q = phys(p); input.emit('overlay-click', button, q.x, q.y); await wait(350); };
  const js = (code) => overlay.webContents.executeJavaScript(`(() => { try { return ${code}; } catch (e) { return 'ERR ' + e.message; } })()`);
  config.save({ ...config.get(), circleSize: 100, circleOpacity: 0.6 });

  openOverlay(c); await wait(700);
  check('size setting applies', (await js("document.querySelector('.bubble').offsetWidth")) === 100);
  check('opacity setting applies', (await js("getComputedStyle(document.querySelector('.bubble')).opacity")) === '0.6');
  await click(c);
  check('X (center) closes', !overlayVisible());

  openOverlay(c); await wait(700);
  await click({ x: c.x + 400, y: c.y + 250 });
  check('click on empty space closes', !overlayVisible());

  openOverlay(c); await wait(700);
  const work = await js("(() => { const r = document.querySelectorAll('.bubble')[1].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
  const b = overlay.getBounds();
  const q = phys({ x: b.x + work.x, y: b.y + work.y });
  input.emit('overlay-move', q.x, q.y); await wait(200);
  const cap = await js("document.getElementById('caption').classList.contains('show') && document.getElementById('caption').textContent");
  check('hover shows caption', String(cap).startsWith('Work'), String(cap));
  await click({ x: b.x + work.x, y: b.y + work.y });
  check('click on a group opens it', overlayVisible() && (await js("document.querySelectorAll('.bubble').length")) === 2);
  await click(c);
  check('X inside a group goes back', overlayVisible() && (await js("document.querySelectorAll('.bubble').length")) === 4);
  await click(c);
  check('X on first ring closes', !overlayVisible());
  process.stdout.write(['CLICKTEST', ...out, ''].join(String.fromCharCode(10)));
  app.exit(out.some((l) => l.startsWith('FAIL')) ? 1 : 0);
}

// Test helper: pretends to be an old version, checks GitHub Releases and downloads the
// latest update (verifies the feed and the download checksum; does not install).
async function runUpdateTest() {
  // Use the updater's own semver copy so its version checks accept the object.
  const { SemVer } = require(require.resolve('semver', { paths: [path.dirname(require.resolve('electron-updater'))] }));
  updater.currentVersion = new SemVer('0.0.1');
  const done = new Promise((resolve) => {
    updater.once('update-downloaded', (i) => resolve(`PASS downloaded v${i.version}`));
    updater.once('error', (e) => resolve(`FAIL ${e.message}`));
    setTimeout(() => resolve(`FAIL timeout (state ${updateState.status})`), 240000);
  });
  updater.checkForUpdates().catch(() => {});
  process.stdout.write(['UPDATETEST', await done, ''].join(String.fromCharCode(10)));
  app.exit(0);
}
