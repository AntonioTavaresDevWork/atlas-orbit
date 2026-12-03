// Loads and saves the user's Orbit configuration (bubbles, triggers, options).
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const PLATFORM = process.platform;
const FILE = () => path.join(app.getPath('userData'), 'orbit-config.json');

let counter = 0;
function newId() {
  counter += 1;
  return `i${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function defaultTriggers() {
  if (PLATFORM === 'win32') {
    return [{ platform: 'win32', device: 'key', code: 0x56, mods: { ctrl: false, alt: false, shift: false, meta: true }, label: 'Win + V' }];
  }
  // uiohook keycode for V is 47
  return [{ platform: PLATFORM, device: 'key', code: 47, mods: { ctrl: false, alt: false, shift: false, meta: true }, label: 'Super (⌘) + V' }];
}

function defaultConfig() {
  return {
    version: 1,
    triggers: defaultTriggers(),
    historyMode: PLATFORM === 'win32' ? 'native' : 'builtin',
    historySize: 20,
    pasteMode: 'paste', // 'paste' = copy + paste into the active app, 'copy' = only copy
    restoreClipboard: true,
    launchAtStartup: true,
    firstRunDone: false,
    lastFileDir: null,
    theme: 'dark', // 'system' | 'dark' | 'light'
    circleSize: 76, // px
    circleOpacity: 1, // 0.3 - 1
    root: [
      {
        id: newId(), type: 'group', label: 'Work', color: '#6D28D9', icon: null,
        children: [
          { id: newId(), type: 'clip', label: 'Email', color: '#7C3AED', icon: null, content: { kind: 'text', text: 'name@company.com' } },
          { id: newId(), type: 'clip', label: 'Signature', color: '#8B5CF6', icon: null, content: { kind: 'text', text: 'Best regards,\nYour Name' } },
        ],
      },
      {
        id: newId(), type: 'group', label: 'Personal', color: '#9333EA', icon: null,
        children: [
          { id: newId(), type: 'clip', label: 'LinkedIn', color: '#A855F7', icon: null, content: { kind: 'text', text: 'https://www.linkedin.com/in/your-profile' } },
        ],
      },
      { id: newId(), type: 'clip', label: 'Find a file', color: '#4C1D95', icon: null, content: { kind: 'ask', dir: null } },
    ],
  };
}

// Make sure every node has the fields the app relies on.
function normalizeItems(items) {
  if (!Array.isArray(items)) return [];
  return items.filter((it) => it && (it.type === 'clip' || it.type === 'group')).map((it) => {
    const base = {
      id: typeof it.id === 'string' && it.id ? it.id : newId(),
      type: it.type,
      label: typeof it.label === 'string' ? it.label : '',
      color: typeof it.color === 'string' ? it.color : '#6D28D9',
      icon: typeof it.icon === 'string' ? it.icon : null,
    };
    if (it.type === 'group') base.children = normalizeItems(it.children);
    else {
      const c = it.content || {};
      if (c.kind === 'image' && typeof c.dataURL === 'string') base.content = { kind: 'image', dataURL: c.dataURL };
      else if (c.kind === 'files') base.content = { kind: 'files', paths: Array.isArray(c.paths) ? c.paths.filter((x) => typeof x === 'string') : [] };
      else if (c.kind === 'ask') base.content = { kind: 'ask', dir: typeof c.dir === 'string' && c.dir ? c.dir : null };
      else base.content = { kind: 'text', text: typeof c.text === 'string' ? c.text : '' };
    }
    return base;
  });
}

function normalize(cfg) {
  const d = defaultConfig();
  const out = { ...d, ...(cfg && typeof cfg === 'object' ? cfg : {}) };
  out.root = normalizeItems(cfg && cfg.root !== undefined ? cfg.root : d.root);
  out.triggers = Array.isArray(out.triggers)
    ? out.triggers.filter((t) => t && (t.device === 'key' || t.device === 'mouse') && Number.isFinite(t.code))
    : d.triggers;
  if (!['native', 'builtin'].includes(out.historyMode) || (PLATFORM !== 'win32' && out.historyMode === 'native')) {
    out.historyMode = d.historyMode;
  }
  if (!['paste', 'copy'].includes(out.pasteMode)) out.pasteMode = 'paste';
  if (!['system', 'dark', 'light'].includes(out.theme)) out.theme = 'dark';
  out.circleSize = Math.min(120, Math.max(52, Math.round(Number(out.circleSize) || 76)));
  out.circleOpacity = Math.min(1, Math.max(0.3, Number(out.circleOpacity) || 1));
  out.historySize = Math.min(100, Math.max(5, Number(out.historySize) || 20));
  return out;
}

let current = null;

// The app was called "Orbit" before 1.1.0; its settings lived in a folder with that name.
function migrateFromOldName() {
  const oldFile = path.join(app.getPath('appData'), 'Orbit', 'orbit-config.json');
  if (process.env.ORBIT_USERDATA || fs.existsSync(FILE()) || !fs.existsSync(oldFile)) return;
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  fs.copyFileSync(oldFile, FILE());
}

function load() {
  try { migrateFromOldName(); } catch { /* start fresh */ }
  try {
    const raw = fs.readFileSync(FILE(), 'utf8');
    current = normalize(JSON.parse(raw));
  } catch {
    current = defaultConfig();
    save(current);
  }
  return current;
}

function save(cfg) {
  current = normalize(cfg);
  const file = FILE();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(current, null, 2), 'utf8');
  fs.renameSync(tmp, file);
  return current;
}

function get() {
  return current || load();
}

function findItem(id, items = get().root) {
  for (const it of items) {
    if (it.id === id) return it;
    if (it.type === 'group') {
      const f = findItem(id, it.children);
      if (f) return f;
    }
  }
  return null;
}

module.exports = { load, save, get, findItem, defaultConfig, defaultTriggers, normalize, newId, file: FILE };
