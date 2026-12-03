// Worker-level check: Mouse 5 can be recorded, and Mouse 4 works as a trigger (both swallowed).
const { Worker } = require('worker_threads');
const path = require('path');
const koffi = require('koffi');
const user32 = koffi.load('user32.dll');
const KI = koffi.struct('KI3', { wVk: 'uint16', wScan: 'uint16', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t' });
const MI = koffi.struct('MI3', { dx: 'int32', dy: 'int32', mouseData: 'uint32', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t' });
const IN = koffi.struct('IN3', { type: 'uint32', u: koffi.union('U3', { mi: MI, ki: KI }) });
const SendInput = user32.func('uint32 __stdcall SendInput(uint32 n, IN3 *p, int cb)');
const XDOWN = 0x80, XUP = 0x100;
const xb = (n, up) => SendInput(1, { type: 0, u: { mi: { dx: 0, dy: 0, mouseData: n, dwFlags: up ? XUP : XDOWN, time: 0, dwExtraInfo: 0 } } }, koffi.sizeof(IN));
const w = new Worker(path.join(__dirname, '../src/main/input/win-hook-worker.js'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
w.on('message', (m) => console.log('msg', JSON.stringify(m)));
(async () => {
  await wait(500);
  w.postMessage({ type: 'record', on: true }); await wait(100);
  xb(2, false); xb(2, true); await wait(300);
  w.postMessage({ type: 'triggers', triggers: [{ platform: 'win32', device: 'mouse', code: 4, mods: {} }] }); await wait(100);
  xb(1, false); xb(1, true); await wait(300);
  w.postMessage({ type: 'stop' }); await wait(200); process.exit(0);
})();
