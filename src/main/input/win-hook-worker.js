// Windows input layer. Runs in its own worker thread with its own message loop so
// global low-level keyboard/mouse hooks stay responsive even if the UI thread is busy.
// Hooks can *swallow* the trigger (so Win+V doesn't also open Windows' panel and
// Mouse 4 doesn't also make the browser go back).
const { parentPort } = require('worker_threads');
const koffi = require('koffi');

const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');

const POINT = koffi.struct('POINT', { x: 'int32', y: 'int32' });
const KBDLLHOOKSTRUCT = koffi.struct('KBDLLHOOKSTRUCT', {
  vkCode: 'uint32', scanCode: 'uint32', flags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t',
});
const MSLLHOOKSTRUCT = koffi.struct('MSLLHOOKSTRUCT', {
  pt: POINT, mouseData: 'uint32', flags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t',
});
const MSG = koffi.struct('MSG', {
  hwnd: 'void *', message: 'uint32', wParam: 'uintptr_t', lParam: 'intptr_t', time: 'uint32', pt: POINT, lPrivate: 'uint32',
});
const KEYBDINPUT = koffi.struct('KEYBDINPUT', {
  wVk: 'uint16', wScan: 'uint16', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t',
});
const MOUSEINPUT = koffi.struct('MOUSEINPUT', {
  dx: 'int32', dy: 'int32', mouseData: 'uint32', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t',
});
const INPUT_UNION = koffi.union('INPUT_UNION', { mi: MOUSEINPUT, ki: KEYBDINPUT });
const INPUT = koffi.struct('INPUT', { type: 'uint32', u: INPUT_UNION });

const HookProc = koffi.proto('intptr_t __stdcall HookProc(int nCode, uintptr_t wParam, void *lParam)');
const SetWindowsHookExW = user32.func('void * __stdcall SetWindowsHookExW(int idHook, HookProc *lpfn, void *hmod, uint32 dwThreadId)');
const CallNextHookEx = user32.func('intptr_t __stdcall CallNextHookEx(void *hhk, int nCode, uintptr_t wParam, void *lParam)');
const UnhookWindowsHookEx = user32.func('bool __stdcall UnhookWindowsHookEx(void *hhk)');
const PeekMessageW = user32.func('bool __stdcall PeekMessageW(_Out_ MSG *lpMsg, void *hWnd, uint32 min, uint32 max, uint32 remove)');
const MsgWaitForMultipleObjects = user32.func('uint32 __stdcall MsgWaitForMultipleObjects(uint32 nCount, void *pHandles, bool fWaitAll, uint32 ms, uint32 mask)');
const SendInput = user32.func('uint32 __stdcall SendInput(uint32 cInputs, INPUT *pInputs, int cbSize)');
const MapVirtualKeyW = user32.func('uint32 __stdcall MapVirtualKeyW(uint32 uCode, uint32 uMapType)');
const GetKeyNameTextW = user32.func('int __stdcall GetKeyNameTextW(int32 lParam, _Out_ char16_t *buf, int size)');
const GetModuleHandleW = kernel32.func('void * __stdcall GetModuleHandleW(const char16_t *name)');

const WH_KEYBOARD_LL = 13;
const WH_MOUSE_LL = 14;
const WM_KEYDOWN = 0x100; const WM_KEYUP = 0x101; const WM_SYSKEYDOWN = 0x104; const WM_SYSKEYUP = 0x105;
const LLKHF_EXTENDED = 0x01;
const INPUT_KEYBOARD = 1;
const KEYEVENTF_EXTENDEDKEY = 0x1; const KEYEVENTF_KEYUP = 0x2;
// Tag on everything Orbit injects so the hook can ignore its own keystrokes.
// (Events injected by OTHER software — mouse/keyboard utilities remapping a side
// button to F13, AutoHotkey, etc. — are still honoured as triggers.)
const ORBIT_TAG = 0x4F524254; // 'ORBT'

const MOUSE_MSGS = {
  0x201: [1, true], 0x202: [1, false], // left
  0x204: [2, true], 0x205: [2, false], // right
  0x207: [3, true], 0x208: [3, false], // middle
  0x20B: ['x', true], 0x20C: ['x', false], // X buttons (Mouse 4 / Mouse 5)
};
const WM_MOUSEHWHEEL = 0x20E; // wheel tilt left/right

const MOD_VK = {
  0xA2: 'ctrl', 0xA3: 'ctrl', 0x11: 'ctrl',
  0xA0: 'shift', 0xA1: 'shift', 0x10: 'shift',
  0xA4: 'alt', 0xA5: 'alt', 0x12: 'alt',
  0x5B: 'meta', 0x5C: 'meta',
};
const held = new Set(); // modifier VKs currently down
function mods() {
  const m = { ctrl: false, alt: false, shift: false, meta: false };
  for (const vk of held) m[MOD_VK[vk]] = true;
  return m;
}
function sameMods(a, b) {
  return !!a.ctrl === !!b.ctrl && !!a.alt === !!b.alt && !!a.shift === !!b.shift && !!a.meta === !!b.meta;
}

const KEY_NAMES = {
  0x08: 'Backspace', 0x09: 'Tab', 0x0D: 'Enter', 0x13: 'Pause', 0x14: 'Caps Lock', 0x1B: 'Esc', 0x20: 'Space',
  0x21: 'Page Up', 0x22: 'Page Down', 0x23: 'End', 0x24: 'Home', 0x25: 'Left', 0x26: 'Up', 0x27: 'Right', 0x28: 'Down',
  0x2C: 'Print Screen', 0x2D: 'Insert', 0x2E: 'Delete', 0x5D: 'Menu', 0x5F: 'Sleep', 0x90: 'Num Lock', 0x91: 'Scroll Lock',
  0xA6: 'Browser Back', 0xA7: 'Browser Forward', 0xA8: 'Browser Refresh', 0xA9: 'Browser Stop', 0xAA: 'Browser Search',
  0xAB: 'Browser Favorites', 0xAC: 'Browser Home', 0xAD: 'Volume Mute', 0xAE: 'Volume Down', 0xAF: 'Volume Up',
  0xB0: 'Next Track', 0xB1: 'Previous Track', 0xB2: 'Stop Media', 0xB3: 'Play/Pause', 0xB4: 'Mail',
  0xB5: 'Media Select', 0xB6: 'Launch App 1', 0xB7: 'Launch App 2', 0xFA: 'Play', 0xFB: 'Zoom',
};
for (let i = 1; i <= 24; i += 1) KEY_NAMES[0x6F + i] = `F${i}`;

function keyLabel(vk, scan, flags) {
  if (KEY_NAMES[vk]) return KEY_NAMES[vk];
  if ((vk >= 0x30 && vk <= 0x39) || (vk >= 0x41 && vk <= 0x5A)) return String.fromCharCode(vk);
  if (vk >= 0x60 && vk <= 0x69) return `Num ${vk - 0x60}`;
  if (scan) {
    const buf = Buffer.alloc(128);
    const lp = (scan << 16) | ((flags & LLKHF_EXTENDED) ? (1 << 24) : 0);
    const n = GetKeyNameTextW(lp, buf, 64);
    if (n > 0) {
      const s = buf.toString('utf16le', 0, n * 2);
      if (s) return s.length === 1 ? s.toUpperCase() : s;
    }
  }
  return `Key 0x${vk.toString(16).toUpperCase().padStart(2, '0')}`;
}
const MOUSE_NAMES = { 1: 'Left Click', 2: 'Right Click', 3: 'Middle Click', 4: 'Mouse 4 (Back)', 5: 'Mouse 5 (Forward)', 6: 'Wheel Tilt Left', 7: 'Wheel Tilt Right' };

function comboLabel(m, main) {
  const parts = [];
  if (m.ctrl) parts.push('Ctrl');
  if (m.alt) parts.push('Alt');
  if (m.shift) parts.push('Shift');
  if (m.meta) parts.push('Win');
  parts.push(main);
  return parts.join(' + ');
}

// ---- state shared with the main thread ----
let triggers = [];
let overlayOpen = false;
let recording = false;
const swallowUps = new Set(); // 'k<vk>' / 'm<btn>' whose release must also be swallowed

function post(msg) { parentPort.postMessage(msg); }

// ---- injection ----
function key(vk, up) {
  const scan = MapVirtualKeyW(vk, 0);
  const ext = [0x5B, 0x5C, 0xA3, 0xA5, 0x2D, 0x2E, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28].includes(vk);
  const input = {
    type: INPUT_KEYBOARD,
    u: { ki: { wVk: vk, wScan: scan, dwFlags: (up ? KEYEVENTF_KEYUP : 0) | (ext ? KEYEVENTF_EXTENDEDKEY : 0), time: 0, dwExtraInfo: ORBIT_TAG } },
  };
  SendInput(1, input, koffi.sizeof(INPUT));
}
// Pressing an extra (unassigned) key while Win/Alt is held stops Windows from opening
// the Start menu / menu bar when the user releases Win/Alt after a swallowed hotkey.
function maskKey() { key(0xE8, false); key(0xE8, true); }

function releaseHeldModifiers() {
  for (const vk of [...held]) key(vk, true);
}

function sendPaste() {
  const restore = [...held];
  releaseHeldModifiers();
  key(0xA2, false); key(0x56, false); key(0x56, true); key(0xA2, true);
  // Put back modifiers the user is still physically holding.
  for (const vk of restore) key(vk, false);
}

function sendNativeHistory() {
  releaseHeldModifiers();
  key(0x5B, false); key(0x56, false); key(0x56, true); key(0x5B, true);
}

// ---- hook logic ----
const OVERLAY_KEYS = { 0x1B: 'Escape', 0x08: 'Backspace', 0x0D: 'Enter' };
for (let i = 1; i <= 9; i += 1) { OVERLAY_KEYS[0x30 + i] = String(i); OVERLAY_KEYS[0x60 + i] = String(i); }

function handleKey(vk, scan, flags, down) {
  if (MOD_VK[vk]) {
    if (down) held.add(vk); else held.delete(vk);
    return false; // never swallow modifiers themselves
  }
  const id = `k${vk}`;
  if (!down) {
    if (swallowUps.has(id)) { swallowUps.delete(id); return true; }
    return false;
  }
  if (swallowUps.has(id)) return true; // auto-repeat of a swallowed key

  const m = mods();
  if (recording) {
    if (vk === 0x1B && !m.ctrl && !m.alt && !m.shift && !m.meta) {
      recording = false; post({ type: 'record-cancel' });
    } else {
      recording = false;
      post({ type: 'recorded', binding: { platform: 'win32', device: 'key', code: vk, mods: m, label: comboLabel(m, keyLabel(vk, scan, flags)) } });
      if (m.meta || m.alt) maskKey();
    }
    swallowUps.add(id);
    return true;
  }
  for (const t of triggers) {
    if (t.device === 'key' && t.code === vk && sameMods(t.mods || {}, m)) {
      post({ type: 'trigger' });
      if (m.meta || m.alt) maskKey();
      swallowUps.add(id);
      return true;
    }
  }
  if (overlayOpen && OVERLAY_KEYS[vk] && !m.ctrl && !m.alt && !m.meta) {
    post({ type: 'overlay-key', key: OVERLAY_KEYS[vk] });
    swallowUps.add(id);
    return true;
  }
  return false;
}

function handleMouse(btn, down, pt) {
  const id = `m${btn}`;
  if (!down) {
    if (swallowUps.has(id)) { swallowUps.delete(id); return true; }
    return false;
  }
  const m = mods();
  const plainClick = (btn === 1 || btn === 2) && !m.ctrl && !m.alt && !m.shift && !m.meta;
  if (recording) {
    if (plainClick) return false; // plain left/right clicks stay usable (e.g. the Cancel button)
    recording = false;
    post({ type: 'recorded', binding: { platform: 'win32', device: 'mouse', code: btn, mods: m, label: comboLabel(m, MOUSE_NAMES[btn] || `Mouse ${btn}`) } });
    if (m.meta || m.alt) maskKey();
    if (btn < 6) swallowUps.add(id);
    return true;
  }
  for (const t of triggers) {
    if (t.device === 'mouse' && t.code === btn && sameMods(t.mods || {}, m)) {
      post({ type: 'trigger' });
      if (m.meta || m.alt) maskKey();
      if (btn < 6) swallowUps.add(id);
      return true;
    }
  }
  // While the circles are open, Orbit handles left/right clicks itself (the overlay never
  // takes focus, so Windows doesn't reliably deliver clicks to it). Swallowed, so clicking
  // outside the circles closes them without also clicking the app underneath.
  if (overlayOpen && (btn === 1 || btn === 2)) {
    post({ type: 'overlay-click', button: btn, x: pt.x, y: pt.y });
    swallowUps.add(id);
    return true;
  }
  return false;
}

let lastMove = 0;

const kbProc = koffi.register((nCode, wParam, lParam) => {
  try {
    if (nCode === 0) {
      const k = koffi.decode(lParam, KBDLLHOOKSTRUCT);
      if (Number(k.dwExtraInfo) !== ORBIT_TAG) {
        const w = Number(wParam);
        if (w === WM_KEYDOWN || w === WM_SYSKEYDOWN || w === WM_KEYUP || w === WM_SYSKEYUP) {
          if (handleKey(k.vkCode, k.scanCode, k.flags, w === WM_KEYDOWN || w === WM_SYSKEYDOWN)) return 1;
        }
      }
    }
  } catch (e) { post({ type: 'error', message: String(e && e.stack || e) }); }
  return CallNextHookEx(null, nCode, wParam, lParam);
}, koffi.pointer(HookProc));

const mouseProc = koffi.register((nCode, wParam, lParam) => {
  try {
    if (nCode === 0) {
      const w = Number(wParam);
      if (w === 0x200 && overlayOpen) { // WM_MOUSEMOVE: feed hover while the circles are open
        const now = Date.now();
        if (now - lastMove > 15) {
          lastMove = now;
          const mv = koffi.decode(lParam, MSLLHOOKSTRUCT);
          post({ type: 'overlay-move', x: mv.pt.x, y: mv.pt.y });
        }
      } else if (MOUSE_MSGS[w] || w === WM_MOUSEHWHEEL) {
        const ms = koffi.decode(lParam, MSLLHOOKSTRUCT);
        if (Number(ms.dwExtraInfo) !== ORBIT_TAG) {
          let btn; let down;
          if (w === WM_MOUSEHWHEEL) {
            const delta = (ms.mouseData >>> 16) << 16 >> 16; // signed high word
            btn = delta < 0 ? 6 : 7; down = true;
          } else {
            [btn, down] = MOUSE_MSGS[w];
            if (btn === 'x') btn = ((ms.mouseData >>> 16) & 0xFFFF) === 1 ? 4 : 5;
          }
          if (handleMouse(btn, down, ms.pt)) return 1;
        }
      }
    }
  } catch (e) { post({ type: 'error', message: String(e && e.stack || e) }); }
  return CallNextHookEx(null, nCode, wParam, lParam);
}, koffi.pointer(HookProc));

const hMod = GetModuleHandleW(null);
const kbHook = SetWindowsHookExW(WH_KEYBOARD_LL, kbProc, hMod, 0);
const mouseHook = SetWindowsHookExW(WH_MOUSE_LL, mouseProc, hMod, 0);
if (!kbHook || !mouseHook) post({ type: 'error', message: 'Could not install keyboard/mouse hooks.' });
else post({ type: 'ready' });

let running = true;
parentPort.on('message', (msg) => {
  switch (msg.type) {
    case 'triggers': triggers = msg.triggers || []; break;
    case 'overlay': overlayOpen = !!msg.open; break;
    case 'record': recording = !!msg.on; break;
    case 'paste': sendPaste(); break;
    case 'native-history': sendNativeHistory(); break;
    case 'stop':
      running = false;
      UnhookWindowsHookEx(kbHook); UnhookWindowsHookEx(mouseHook);
      process.exit(0);
      break;
    default: break;
  }
});

// Message pump: hook callbacks are delivered while this thread waits for / peeks messages.
const msgBuf = {};
function pump() {
  if (!running) return;
  MsgWaitForMultipleObjects(0, null, false, 25, 0x04FF /* QS_ALLINPUT */);
  while (PeekMessageW(msgBuf, null, 0, 0, 1 /* PM_REMOVE */)) { /* drain */ }
  setImmediate(pump);
}
pump();
