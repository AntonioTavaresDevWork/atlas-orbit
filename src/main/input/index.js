// Platform-neutral input facade.
// Events: 'trigger', 'overlay-key' (key), 'recorded' (binding), 'record-cancel', 'error' (message)
const { EventEmitter } = require('events');
const path = require('path');

class WindowsInput extends EventEmitter {
  constructor() {
    super();
    this.worker = null;
    this.triggers = [];
    this.canSwallow = true;
  }

  start() {
    const { Worker } = require('worker_threads');
    const file = path.join(__dirname, 'win-hook-worker.js');
    this.worker = new Worker(file);
    this.worker.on('message', (m) => {
      if (m.type === 'trigger') this.emit('trigger');
      else if (m.type === 'overlay-key') this.emit('overlay-key', m.key);
      else if (m.type === 'overlay-click') this.emit('overlay-click', m.button, m.x, m.y);
      else if (m.type === 'overlay-move') this.emit('overlay-move', m.x, m.y);
      else if (m.type === 'recorded') this.emit('recorded', m.binding);
      else if (m.type === 'record-cancel') this.emit('record-cancel');
      else if (m.type === 'error') this.emit('error', m.message);
      else if (m.type === 'ready') this.emit('ready');
    });
    this.worker.on('error', (e) => this.emit('error', String(e && e.stack || e)));
    this.worker.on('exit', (code) => {
      if (!this.stopping) {
        this.emit('error', `Input worker exited (${code}); restarting.`);
        setTimeout(() => this.start(), 1000);
      }
    });
    this.send({ type: 'triggers', triggers: this.triggers });
  }

  send(msg) { if (this.worker) this.worker.postMessage(msg); }

  setTriggers(list) {
    this.triggers = (list || []).filter((t) => t.platform === 'win32');
    this.send({ type: 'triggers', triggers: this.triggers });
  }

  setOverlayOpen(open) { this.send({ type: 'overlay', open }); }
  startRecording() { this.send({ type: 'record', on: true }); }
  stopRecording() { this.send({ type: 'record', on: false }); }
  paste() { this.send({ type: 'paste' }); }
  openNativeHistory() { this.send({ type: 'native-history' }); }

  stop() {
    this.stopping = true;
    this.send({ type: 'stop' });
  }
}

class LinuxInput extends EventEmitter {
  constructor() {
    super();
    this.triggers = [];
    this.overlayOpen = false;
    this.recording = false;
    this.canSwallow = false;
    this.available = false;
  }

  start() {
    let mod;
    try {
      mod = require('uiohook-napi');
    } catch (e) {
      this.emit('error', `Global input hooks unavailable: ${e.message}`);
      return;
    }
    const { uIOhook, UiohookKey } = mod;
    this.hook = uIOhook;
    this.K = UiohookKey;
    this.names = {};
    for (const [name, code] of Object.entries(UiohookKey)) {
      if (this.names[code] === undefined) this.names[code] = name;
    }
    const modCodes = new Set([UiohookKey.Ctrl, UiohookKey.CtrlRight, UiohookKey.Alt, UiohookKey.AltRight,
      UiohookKey.Shift, UiohookKey.ShiftRight, UiohookKey.Meta, UiohookKey.MetaRight]);
    const overlayKeys = { [UiohookKey.Escape]: 'Escape', [UiohookKey.Backspace]: 'Backspace', [UiohookKey.Enter]: 'Enter' };
    for (let i = 1; i <= 9; i += 1) {
      overlayKeys[UiohookKey[String(i)]] = String(i);
      overlayKeys[UiohookKey[`Numpad${i}`]] = String(i);
    }
    const modsOf = (e) => ({ ctrl: !!e.ctrlKey, alt: !!e.altKey, shift: !!e.shiftKey, meta: !!e.metaKey });
    const same = (a, b) => !!a.ctrl === !!b.ctrl && !!a.alt === !!b.alt && !!a.shift === !!b.shift && !!a.meta === !!b.meta;
    this.downKeys = new Set();

    uIOhook.on('keydown', (e) => {
      if (modCodes.has(e.keycode)) return;
      if (this.downKeys.has(e.keycode)) return; // auto-repeat
      this.downKeys.add(e.keycode);
      const m = modsOf(e);
      if (this.recording) {
        this.recording = false;
        if (e.keycode === UiohookKey.Escape && !m.ctrl && !m.alt && !m.shift && !m.meta) this.emit('record-cancel');
        else this.emit('recorded', { platform: process.platform, device: 'key', code: e.keycode, mods: m, label: this.combo(m, this.keyName(e.keycode)) });
        return;
      }
      for (const t of this.triggers) {
        if (t.device === 'key' && t.code === e.keycode && same(t.mods || {}, m)) { this.emit('trigger'); return; }
      }
      if (this.overlayOpen && overlayKeys[e.keycode] && !m.ctrl && !m.alt && !m.meta) this.emit('overlay-key', overlayKeys[e.keycode]);
    });
    uIOhook.on('keyup', (e) => { this.downKeys.delete(e.keycode); });
    uIOhook.on('mousedown', (e) => {
      const m = modsOf(e);
      const btn = e.button;
      const plain = (btn === 1 || btn === 2) && !m.ctrl && !m.alt && !m.shift && !m.meta;
      if (this.recording) {
        if (plain) return;
        this.recording = false;
        this.emit('recorded', { platform: process.platform, device: 'mouse', code: btn, mods: m, label: this.combo(m, this.mouseName(btn)) });
        return;
      }
      for (const t of this.triggers) {
        if (t.device === 'mouse' && t.code === btn && same(t.mods || {}, m)) { this.emit('trigger'); return; }
      }
    });
    try {
      uIOhook.start();
      this.available = true;
      this.emit('ready');
    } catch (e) {
      this.emit('error', `Could not start global input hooks: ${e.message}`);
    }
  }

  keyName(code) {
    const n = this.names[code];
    if (!n) return `Key ${code}`;
    return n.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^Numpad/, 'Num ');
  }

  mouseName(btn) {
    return { 1: 'Left Click', 2: 'Right Click', 3: 'Middle Click', 4: 'Mouse 4 (Back)', 5: 'Mouse 5 (Forward)' }[btn] || `Mouse ${btn}`;
  }

  combo(m, main) {
    const p = [];
    if (m.ctrl) p.push('Ctrl');
    if (m.alt) p.push('Alt');
    if (m.shift) p.push('Shift');
    if (m.meta) p.push('Super (⌘)');
    p.push(main);
    return p.join(' + ');
  }

  setTriggers(list) { this.triggers = (list || []).filter((t) => t.platform === process.platform); }
  setOverlayOpen(open) { this.overlayOpen = open; }
  startRecording() { this.recording = true; }
  stopRecording() { this.recording = false; }

  paste() {
    if (!this.available) return;
    try { this.hook.keyTap(this.K.V, [this.K.Ctrl]); } catch (e) { this.emit('error', e.message); }
  }

  openNativeHistory() {}

  stop() { try { if (this.hook) this.hook.stop(); } catch { /* ignore */ } }
}

function createInput() {
  return process.platform === 'win32' ? new WindowsInput() : new LinuxInput();
}

module.exports = { createInput };
