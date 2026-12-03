// Orbit's built-in clipboard history (used on Linux, and on Windows when the user
// prefers it over the native Win+V panel). Polls the clipboard and keeps recent items.
const crypto = require('crypto');
const { clipboard } = require('electron');

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

class History {
  constructor() {
    this.items = []; // { kind:'text', text } | { kind:'image', dataURL, thumb }
    this.size = 20;
    this.timer = null;
    this.lastSig = null;
  }

  setSize(n) { this.size = n; this.items = this.items.slice(0, n); }

  start() {
    if (this.timer) return;
    this.lastSig = this.signature();
    this.timer = setInterval(() => this.poll(), 700);
  }

  stop() { clearInterval(this.timer); this.timer = null; }

  clear() { this.items = []; }

  // Orbit's own writes (pasting a bubble, restoring the clipboard) shouldn't land in
  // history: mark whatever is on the clipboard right now as already seen.
  markSeen() {
    if (!this.timer) return;
    try { this.lastSig = this.signature(); } catch { /* ignore */ }
  }

  signature() {
    const formats = clipboard.availableFormats();
    const text = clipboard.readText();
    if (text) return `t:${crypto.createHash('sha1').update(text).digest('hex')}`;
    if (formats.some((f) => f.startsWith('image/'))) {
      const img = clipboard.readImage();
      if (img.isEmpty()) return 'empty';
      const s = img.getSize();
      return `i:${s.width}x${s.height}:${formats.join(',')}:${crypto.createHash('sha1').update(img.resize({ width: 32 }).toBitmap()).digest('hex')}`;
    }
    return 'empty';
  }

  poll() {
    let sig;
    try { sig = this.signature(); } catch { return; }
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    if (sig === 'empty') return;
    let entry = null;
    if (sig.startsWith('t:')) {
      const text = clipboard.readText();
      if (!text.trim()) return;
      entry = { kind: 'text', text, sig };
    } else {
      const img = clipboard.readImage();
      const png = img.toPNG();
      if (png.length > MAX_IMAGE_BYTES) return;
      entry = {
        kind: 'image',
        dataURL: `data:image/png;base64,${png.toString('base64')}`,
        thumb: img.resize({ height: 96 }).toDataURL(),
        sig,
      };
    }
    this.items = [entry, ...this.items.filter((x) => x.sig !== sig)].slice(0, this.size);
  }

  // Lightweight version for the overlay (no full-size images).
  summary() {
    return this.items.map((it, i) => (it.kind === 'text'
      ? { index: i, kind: 'text', text: it.text.slice(0, 400) }
      : { index: i, kind: 'image', thumb: it.thumb }));
  }

  get(index) { return this.items[index] || null; }
}

module.exports = { History };
