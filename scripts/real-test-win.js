// Real install-and-use test on Windows: drives the actual mouse and keyboard through the OS.
// Run only when the PC is free. Uses a throwaway Orbit profile (ORBIT_USERDATA).
// Usage: node scripts/real-test-win.js <path-to-installed-Orbit.exe> <outdir>
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const koffi = require('koffi');

const exe = process.argv[2];
const out = process.argv[3];
fs.mkdirSync(out, { recursive: true });

const user32 = koffi.load('user32.dll');
const SetProcessDpiAwarenessContext = user32.func('bool __stdcall SetProcessDpiAwarenessContext(intptr_t v)');
SetProcessDpiAwarenessContext(-4);
const KI = koffi.struct('RKI', { wVk: 'uint16', wScan: 'uint16', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t' });
const MI = koffi.struct('RMI', { dx: 'int32', dy: 'int32', mouseData: 'uint32', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t' });
const IN = koffi.struct('RIN', { type: 'uint32', u: koffi.union('RU', { mi: MI, ki: KI }) });
const RECT = koffi.struct('RRECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
const SendInput = user32.func('uint32 __stdcall SendInput(uint32 n, RIN *p, int cb)');
const SetCursorPos = user32.func('bool __stdcall SetCursorPos(int x, int y)');
const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int i)');
const GetDpiForSystem = user32.func('uint32 __stdcall GetDpiForSystem()');
const FindWindowW = user32.func('intptr_t __stdcall FindWindowW(const char16_t *c, const char16_t *t)');
const FindWindowExW = user32.func('intptr_t __stdcall FindWindowExW(intptr_t p, intptr_t a, const char16_t *c, const char16_t *t)');
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(intptr_t h, _Out_ RRECT *r)');
const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()');
const GetClassNameW = user32.func('int __stdcall GetClassNameW(intptr_t h, _Out_ char16_t *buf, int n)');
const SendMessageW = user32.func('intptr_t __stdcall SendMessageW(intptr_t h, uint32 m, uintptr_t w, _Out_ char16_t *l)');
const PostMessageW = user32.func('bool __stdcall PostMessageW(intptr_t h, uint32 m, uintptr_t w, intptr_t l)');
const sz = koffi.sizeof(IN);
const kernel32 = koffi.load('kernel32.dll');
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(intptr_t h)');
const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(intptr_t h)');
const GetWindowThreadProcessId = user32.func('uint32 __stdcall GetWindowThreadProcessId(intptr_t h, void *pid)');
const AttachThreadInput = user32.func('bool __stdcall AttachThreadInput(uint32 a, uint32 b, bool f)');
const GetCurrentThreadId = kernel32.func('uint32 __stdcall GetCurrentThreadId()');
// Bring a window to the front and refuse to continue if it isn't (never click/type into the wrong app).
async function front(h, what) {
  for (let i = 0; i < 5 && GetForegroundWindow() !== h; i += 1) {
    const fgT = GetWindowThreadProcessId(GetForegroundWindow(), null);
    const cur = GetCurrentThreadId();
    AttachThreadInput(cur, fgT, true); BringWindowToTop(h); SetForegroundWindow(h); AttachThreadInput(cur, fgT, false);
    await wait(300);
  }
  if (GetForegroundWindow() !== h) { console.log(`ABORT: ${what} is not in front`); process.exit(2); }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const key = (vk, up) => SendInput(1, { type: 1, u: { ki: { wVk: vk, wScan: 0, dwFlags: up ? 2 : 0, time: 0, dwExtraInfo: 0 } } }, sz);
const tap = (vk) => { key(vk, false); key(vk, true); };
const typeText = (s) => { for (const ch of s) { const c = ch.charCodeAt(0); SendInput(1, { type: 1, u: { ki: { wVk: 0, wScan: c, dwFlags: 4, time: 0, dwExtraInfo: 0 } } }, sz); SendInput(1, { type: 1, u: { ki: { wVk: 0, wScan: c, dwFlags: 6, time: 0, dwExtraInfo: 0 } } }, sz); } };
const mouse = (flags) => SendInput(1, { type: 0, u: { mi: { dx: 0, dy: 0, mouseData: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }, sz);
async function clickAt(x, y) { SetCursorPos(Math.round(x), Math.round(y)); await wait(120); mouse(0x2); await wait(40); mouse(0x4); await wait(60); }
async function winV() { key(0x5B, false); key(0x56, false); key(0x56, true); key(0x5B, true); await wait(800); }
const className = (h) => { const b = Buffer.alloc(512); const n = GetClassNameW(h, b, 255); return b.toString('utf16le', 0, n * 2); };
const rectOf = (h) => { const r = {}; GetWindowRect(h, r); return r; };
function shot(name) {
  const file = path.join(out, `${name}.png`);
  execSync(`powershell -NoProfile -Command "Add-Type 'using System.Runtime.InteropServices; public class D { [DllImport(\\\"user32.dll\\\")] public static extern bool SetProcessDPIAware(); }'; [D]::SetProcessDPIAware() | Out-Null; Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $bmp.Save('${file}')"`);
}
function notepadText(np) {
  const edit = FindWindowExW(np, 0, 'Edit', null);
  const buf = Buffer.alloc(8192);
  const n = Number(SendMessageW(edit, 0x0D, 4000, buf));
  return buf.toString('utf16le', 0, n * 2);
}

const results = [];
const check = (name, ok, extra = '') => { const l = `${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`; results.push(l); console.log(l); };

(async () => {
  const W = GetSystemMetrics(0); const H = GetSystemMetrics(1);
  const s = GetDpiForSystem() / 96;
  const C = { x: Math.round(W / 2), y: Math.round(H / 2) };
  const R = 104 * s; // first-ring radius in physical px (default size, 4 circles)
  const at = (dx, dy) => ({ x: C.x + dx * R, y: C.y + dy * R });

  const ud = path.join(os.tmpdir(), 'orbit-real-profile');
  fs.rmSync(ud, { recursive: true, force: true });
  fs.mkdirSync(ud, { recursive: true });
  const writeCfg = (extra) => fs.writeFileSync(path.join(ud, 'orbit-config.json'), JSON.stringify({ firstRunDone: true, ...extra }));
  writeCfg({});
  let orbit = spawn(exe, ['--hidden'], { env: { ...process.env, ORBIT_USERDATA: ud }, detached: false });
  await wait(3500);

  // 1) Win+V -> pick Personal -> LinkedIn, pasted into Notepad
  const np = spawn('notepad.exe');
  await wait(1500);
  const npw = FindWindowW('Notepad', null);
  const nr = rectOf(npw);
  await front(npw, 'Notepad');
  SetCursorPos(C.x, C.y); await wait(200);
  await winV();
  shot('1-circles-open');
  if (GetForegroundWindow() !== npw) { console.log('ABORT: Notepad lost focus before picking'); process.exit(2); }
  await clickAt(at(0, 1).x, at(0, 1).y); // Personal (bottom)
  await wait(600);
  shot('2-personal-group');
  await clickAt(at(0, -1).x, at(0, -1).y); // LinkedIn (top of the group ring)
  await wait(1500);
  const text = notepadText(npw);
  check('Win+V, click Personal > LinkedIn pastes into Notepad', text.includes('https://www.linkedin.com/in/your-profile'), JSON.stringify(text));
  check('Windows clipboard panel did not open / Notepad kept focus', GetForegroundWindow() === npw, className(GetForegroundWindow()));

  // 2) X closes; click on empty space closes without clicking the app underneath
  SetCursorPos(C.x, C.y); await wait(150);
  await winV();
  await clickAt(C.x, C.y);
  await wait(500);
  shot('3-after-X');
  SetCursorPos(C.x, C.y); await wait(150);
  await winV();
  await clickAt(C.x + 450 * s, C.y + 260 * s);
  await wait(500);
  shot('4-after-click-outside');
  check('Notepad text unchanged by X / outside clicks', notepadText(npw) === text);

  // 3) Pick a file -> pasted into an Explorer folder
  const src = path.join(os.tmpdir(), 'orbit-real-src');
  const dst = path.join(os.tmpdir(), 'orbit-real-dst');
  for (const d of [src, dst]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d); }
  const srcFile = path.join(src, 'orbit-test-file.txt');
  fs.writeFileSync(srcFile, 'hello from Orbit');
  spawn('explorer.exe', [dst]);
  await wait(2500);
  const ex = FindWindowW('CabinetWClass', null);
  await front(ex, 'Explorer');
  SetCursorPos(C.x, C.y); await wait(150);
  await winV();
  await clickAt(at(-1, 0).x, at(-1, 0).y); // Find a file (left)
  await wait(2000);
  const fg = GetForegroundWindow();
  shot('5-file-picker');
  check('File picker opens in front', className(fg) === '#32770', className(fg));
  if (className(GetForegroundWindow()) !== '#32770') { console.log('ABORT: picker not in front, not typing'); process.exit(2); }
  typeText(srcFile);
  await wait(300);
  tap(0x0D);
  await wait(3500);
  shot('6-file-pasted');
  check('Picked file gets pasted into the Explorer folder', fs.existsSync(path.join(dst, 'orbit-test-file.txt')));
  PostMessageW(ex, 0x10, 0, 0);

  // 4) Light theme
  orbit.kill(); await wait(1500);
  writeCfg({ theme: 'light' });
  orbit = spawn(exe, ['--hidden'], { env: { ...process.env, ORBIT_USERDATA: ud } });
  await wait(3500);
  await front(npw, 'Notepad');
  SetCursorPos(C.x, C.y); await wait(150);
  await winV();
  shot('7-light-theme');
  tap(0x1B); // Esc closes
  await wait(500);
  shot('8-after-esc');

  orbit.kill();
  try { execSync(`taskkill /PID ${np.pid} /F`, { stdio: 'ignore' }); } catch { /* already closed */ }
  fs.writeFileSync(path.join(out, 'results.txt'), results.join('\n'));
  process.exit(0);
})();
