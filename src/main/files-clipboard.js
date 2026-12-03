// Puts real files on the clipboard (like Ctrl+C on a file in Explorer / a file manager),
// so pasting drops the files themselves into Explorer, email, chat apps and upload fields.
const fs = require('fs');
const { clipboard } = require('electron');

const IS_WIN = process.platform === 'win32';
let api = null;

function win() {
  if (api) return api;
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  api = {
    koffi,
    OpenClipboard: user32.func('bool __stdcall OpenClipboard(void *hWnd)'),
    EmptyClipboard: user32.func('bool __stdcall EmptyClipboard()'),
    CloseClipboard: user32.func('bool __stdcall CloseClipboard()'),
    SetClipboardData: user32.func('void * __stdcall SetClipboardData(uint32 fmt, void *hMem)'),
    IsClipboardFormatAvailable: user32.func('bool __stdcall IsClipboardFormatAvailable(uint32 fmt)'),
    RegisterClipboardFormatW: user32.func('uint32 __stdcall RegisterClipboardFormatW(const char16_t *name)'),
    GetForegroundWindow: user32.func('intptr_t __stdcall GetForegroundWindow()'),
    SetForegroundWindow: user32.func('bool __stdcall SetForegroundWindow(intptr_t hWnd)'),
    BringWindowToTop: user32.func('bool __stdcall BringWindowToTop(intptr_t hWnd)'),
    GetWindowThreadProcessId: user32.func('uint32 __stdcall GetWindowThreadProcessId(intptr_t hWnd, void *pid)'),
    AttachThreadInput: user32.func('bool __stdcall AttachThreadInput(uint32 idAttach, uint32 idAttachTo, bool fAttach)'),
    GetCurrentThreadId: kernel32.func('uint32 __stdcall GetCurrentThreadId()'),
    GlobalAlloc: kernel32.func('void * __stdcall GlobalAlloc(uint32 flags, uintptr_t bytes)'),
    GlobalLock: kernel32.func('void * __stdcall GlobalLock(void *hMem)'),
    GlobalUnlock: kernel32.func('bool __stdcall GlobalUnlock(void *hMem)'),
    GlobalFree: kernel32.func('void * __stdcall GlobalFree(void *hMem)'),
  };
  return api;
}

const CF_HDROP = 15;
const GHND = 0x0042; // GMEM_MOVEABLE | GMEM_ZEROINIT

function sleepSync(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

function globalFrom(bytes) {
  const a = win();
  const h = a.GlobalAlloc(GHND, bytes.length);
  if (!h) return null;
  const p = a.GlobalLock(h);
  a.koffi.encode(p, a.koffi.array('uint8_t', bytes.length), new Uint8Array(bytes));
  a.GlobalUnlock(h);
  return h;
}

function writeFilesWindows(paths) {
  const a = win();
  // DROPFILES header: pFiles=20, pt=(0,0), fNC=0, fWide=1, then UTF-16 paths, double-null terminated.
  const header = Buffer.alloc(20);
  header.writeUInt32LE(20, 0);
  header.writeUInt32LE(1, 16);
  const list = Buffer.from(`${paths.join('\0')}\0\0`, 'utf16le');
  const drop = globalFrom(Buffer.concat([header, list]));
  const effect = Buffer.alloc(4);
  effect.writeUInt32LE(1, 0); // DROPEFFECT_COPY: paste copies, never moves
  const eff = globalFrom(effect);
  if (!drop || !eff) return false;

  let opened = false;
  for (let i = 0; i < 10 && !opened; i += 1) {
    opened = a.OpenClipboard(null);
    if (!opened) sleepSync(25); // another app is holding the clipboard
  }
  if (!opened) { a.GlobalFree(drop); a.GlobalFree(eff); return false; }
  try {
    a.EmptyClipboard();
    const okDrop = !!a.SetClipboardData(CF_HDROP, drop); // clipboard now owns the memory
    if (!okDrop) a.GlobalFree(drop);
    if (!a.SetClipboardData(a.RegisterClipboardFormatW('Preferred DropEffect'), eff)) a.GlobalFree(eff);
    return okDrop;
  } finally {
    a.CloseClipboard();
  }
}

function writeFilesLinux(paths) {
  const uris = paths.map((p) => `file://${p.split('/').map(encodeURIComponent).join('/')}`);
  clipboard.writeBuffer('text/uri-list', Buffer.from(`${uris.join('\r\n')}\r\n`));
  return true;
}

// Returns { ok, missing } — files that no longer exist are skipped.
function writeFiles(paths) {
  const existing = (paths || []).filter((p) => { try { return fs.statSync(p).isFile() || fs.statSync(p).isDirectory(); } catch { return false; } });
  const missing = (paths || []).filter((p) => !existing.includes(p));
  if (!existing.length) return { ok: false, missing };
  const ok = IS_WIN ? writeFilesWindows(existing) : writeFilesLinux(existing);
  return { ok, missing };
}

function clipboardHasFiles() {
  if (IS_WIN) return win().IsClipboardFormatAvailable(CF_HDROP);
  return clipboard.readBuffer('text/uri-list').length > 0;
}

// The "pick a file" dialog must come to the front, and afterwards the app the user was in
// must get focus back. Windows only lets the foreground app hand out focus, so briefly join
// the foreground thread's input queue (the documented AttachThreadInput approach).
function foregroundWindow() { return IS_WIN ? win().GetForegroundWindow() : null; }

function forceForeground(hwnd) {
  if (!IS_WIN || !hwnd) return;
  const a = win();
  const fg = a.GetForegroundWindow();
  const cur = a.GetCurrentThreadId();
  const fgThread = fg ? a.GetWindowThreadProcessId(fg, null) : 0;
  const attach = fgThread && fgThread !== cur;
  if (attach) a.AttachThreadInput(cur, fgThread, true);
  a.BringWindowToTop(hwnd);
  a.SetForegroundWindow(hwnd);
  if (attach) a.AttachThreadInput(cur, fgThread, false);
}

function hwndOf(browserWindow) {
  const b = browserWindow.getNativeWindowHandle();
  return Number(b.length >= 8 ? b.readBigUInt64LE(0) : b.readUInt32LE(0));
}

function restoreForeground(h) { forceForeground(h); }

module.exports = { writeFiles, clipboardHasFiles, foregroundWindow, restoreForeground, forceForeground, hwndOf };
