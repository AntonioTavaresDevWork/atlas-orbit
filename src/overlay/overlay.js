/* global orbit */
// Radial bubble overlay. Bubbles are laid out once around the point where the
// shortcut was pressed and never follow the mouse, so they're easy to click.
(() => {
  const stage = document.getElementById('stage');
  const ringLayer = document.getElementById('ring-layer');
  const centerBtn = document.getElementById('center');
  const caption = document.getElementById('caption');
  const glow = document.getElementById('glow');

  let D = 76; // circle diameter (from settings)
  const GAP = 16;
  const ICONS = {
    history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v4h4"/><path d="M12 7v5l3 2"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
    find: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4"/><path d="M14 3v5h5v3"/><circle cx="16.5" cy="16.5" r="3"/><path d="M21 21l-2.3-2.3"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>',
  };

  let state = null; // { x, y, width, height, root, historyMode, history }
  let stack = []; // navigation: array of { kind:'group', item } | { kind:'history' }
  let current = []; // entries shown in the current layer
  let center = { x: 0, y: 0 };
  let kbdIndex = -1;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function isLight(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return false;
    const n = parseInt(m[1], 16);
    const r = (n >> 16) & 255; const g = (n >> 8) & 255; const b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 170;
  }

  // Concentric rings: fill the inner ring first, then grow outward.
  function layout(n) {
    const positions = [];
    let ring = 0;
    let placed = 0;
    const r0 = Math.max(104, Math.min(n, 8) * (D + GAP) / (2 * Math.PI));
    while (placed < n) {
      const r = r0 + ring * (D + GAP + 6);
      const cap = Math.max(1, Math.floor((2 * Math.PI * r) / (D + GAP)));
      const count = Math.min(cap, n - placed);
      const offset = ring % 2 ? Math.PI / count : 0;
      for (let i = 0; i < count; i += 1) {
        const a = -Math.PI / 2 + offset + (i * 2 * Math.PI) / count;
        positions.push({ dx: Math.cos(a) * r, dy: Math.sin(a) * r });
      }
      placed += count;
      ring += 1;
    }
    const outer = positions.reduce((m, p) => Math.max(m, Math.hypot(p.dx, p.dy)), 0);
    return { positions, outer };
  }

  function entriesFor(level) {
    if (!level) {
      return [{ kind: 'history' }, ...state.root.map((item) => ({ kind: item.type, item }))];
    }
    if (level.kind === 'history') {
      return (state.history || []).slice(0, 24).map((h) => ({ kind: 'hist', h }));
    }
    return level.item.children.map((item) => ({ kind: item.type, item }));
  }

  function captionFor(entry) {
    if (!entry) return '';
    if (entry.kind === 'history') {
      return state.historyMode === 'native'
        ? '<span class="dim">Clipboard history</span>\nOpens the Windows clipboard history'
        : `<span class="dim">Clipboard history</span>\n${(state.history || []).length} recent item(s)`;
    }
    if (entry.kind === 'hist') {
      return entry.h.kind === 'image' ? '<span class="dim">Image</span>' : esc(entry.h.text.slice(0, 280));
    }
    const it = entry.item;
    if (it.type === 'group') {
      return `<span class="dim">${esc(it.label || 'Group')}</span>\n${it.children.length} item${it.children.length === 1 ? '' : 's'}`;
    }
    const base = (p) => p.split(/[\/]/).pop();
    let body;
    if (it.content.kind === 'image') body = 'Image';
    else if (it.content.kind === 'files') {
      const n = it.content.paths.length;
      body = `${n} file${n === 1 ? '' : 's'}: ${it.content.paths.slice(0, 4).map(base).join(', ')}${n > 4 ? ', …' : ''}`;
    } else if (it.content.kind === 'ask') body = 'Opens a file picker, then pastes the files you choose';
    else body = it.content.text.slice(0, 280);
    return `<span class="dim">${esc(it.label || 'Clip')}</span>\n${esc(body)}`;
  }

  function showCaption(html, outer) {
    if (!html) { caption.classList.remove('show'); return; }
    caption.innerHTML = html;
    const below = center.y + outer + D / 2 + 36;
    const fitsBelow = below + 90 < state.height;
    const y = fitsBelow ? below : Math.max(8, center.y - outer - D / 2 - 22 - caption.offsetHeight);
    caption.style.setProperty('--capx', `${center.x}px`);
    caption.style.setProperty('--capy', `${y}px`);
    caption.classList.add('show');
  }

  function bubbleFor(entry, i) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'bubble';
    let inner = '';
    if (entry.kind === 'history') {
      el.classList.add('history');
      inner = `<span class="stack">${ICONS.history}<span class="label">History</span></span>`;
    } else if (entry.kind === 'hist') {
      el.classList.add('hist-item');
      el.style.setProperty('--c', '#3B0764');
      if (entry.h.kind === 'image') {
        el.classList.add('has-icon');
        el.style.backgroundImage = `url("${entry.h.thumb}")`;
        inner = '<span class="label">Image</span>';
      } else {
        inner = `<span class="label">${esc(entry.h.text.trim().slice(0, 60))}</span>`;
      }
    } else {
      const it = entry.item;
      el.style.setProperty('--c', it.color || '#6D28D9');
      if (isLight(it.color)) el.classList.add('dark-ink');
      if (it.type === 'group') el.classList.add('group');
      if (it.icon) {
        el.classList.add('has-icon');
        el.style.backgroundImage = `url("${it.icon}")`;
      }
      const label = `<span class="label">${esc(it.label || (it.type === 'group' ? 'Group' : 'Clip'))}</span>`;
      const glyph = it.type === 'clip' && !it.icon && ICONS[{ files: 'file', ask: 'find' }[it.content.kind]];
      inner = glyph ? `<span class="stack">${glyph}${label}</span>` : label;
    }
    if (i < 9) inner += `<span class="num">${i + 1}</span>`;
    el.innerHTML = inner;
    return el;
  }

  function render() {
    const level = stack[stack.length - 1];
    current = entriesFor(level);
    kbdIndex = -1;
    const { positions, outer } = layout(Math.max(current.length, 1));

    // Keep the whole ring on screen; otherwise stay exactly where the shortcut was pressed.
    const margin = outer + D / 2 + 14;
    const clamp = (v, max) => (max < margin * 2 ? max / 2 : Math.min(Math.max(v, margin), max - margin));
    center = { x: clamp(state.x, state.width), y: clamp(state.y, state.height) };

    stage.style.setProperty('--cx', `${center.x}px`);
    stage.style.setProperty('--cy', `${center.y}px`);
    centerBtn.style.setProperty('--cx', `${center.x}px`);
    centerBtn.style.setProperty('--cy', `${center.y}px`);
    glow.style.left = `${center.x}px`;
    glow.style.top = `${center.y}px`;
    const g = (outer + D) * 2 + 120;
    glow.style.width = `${g}px`;
    glow.style.height = `${g}px`;

    centerBtn.innerHTML = level ? ICONS.back : ICONS.close;
    centerBtn.title = level ? 'Back' : 'Close';

    ringLayer.innerHTML = '';
    const levelCaption = !level ? '' : level.kind === 'history'
      ? (current.length ? '' : '<span class="dim">Clipboard history is empty</span>\nCopy something and it will show up here.')
      : (current.length ? '' : `<span class="dim">${esc(level.item.label || 'Group')}</span>\nThis group is empty. Right-click the center to add bubbles.`);

    current.forEach((entry, i) => {
      const el = bubbleFor(entry, i);
      const p = positions[i];
      el.style.setProperty('--cx', `${center.x}px`);
      el.style.setProperty('--cy', `${center.y}px`);
      el.style.setProperty('--x', `${center.x + p.dx}px`);
      el.style.setProperty('--y', `${center.y + p.dy}px`);
      el.style.setProperty('--delay', `${Math.min(i, 14) * 14}ms`);
      el.addEventListener('click', (ev) => { ev.stopPropagation(); activate(entry); });
      el.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (entry.item) orbit.edit(entry.item.id);
        else if (entry.kind === 'history') orbit.edit(null);
      });
      el.addEventListener('mouseenter', () => showCaption(captionFor(entry), outer));
      el.addEventListener('mouseleave', () => showCaption(levelCaption, outer));
      ringLayer.appendChild(el);
    });
    showCaption(levelCaption, outer);

    // next frame -> animate out from the center
    requestAnimationFrame(() => requestAnimationFrame(() => {
      stage.classList.add('open');
      ringLayer.querySelectorAll('.bubble').forEach((b) => b.classList.add('in'));
    }));
  }

  function activate(entry) {
    if (!entry) return;
    if (entry.kind === 'history') {
      if (state.historyMode === 'native') { orbit.nativeHistory(); return; }
      stack.push({ kind: 'history' });
      render();
    } else if (entry.kind === 'hist') {
      orbit.pickHistory(entry.h.index);
    } else if (entry.item.type === 'group') {
      stack.push({ kind: 'group', item: entry.item });
      render();
    } else {
      orbit.pick(entry.item.id);
    }
  }

  function back() {
    if (stack.length) { stack.pop(); render(); } else orbit.close();
  }

  function reset() {
    hot = null;
    stage.classList.remove('open');
    ringLayer.innerHTML = '';
    caption.classList.remove('show');
    stack = [];
    state = null;
  }

  centerBtn.addEventListener('click', (ev) => { ev.stopPropagation(); back(); });
  centerBtn.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const level = stack[stack.length - 1];
    orbit.edit(level && level.kind === 'group' ? level.item.id : null);
  });
  stage.addEventListener('click', () => orbit.close());
  stage.addEventListener('contextmenu', (ev) => { ev.preventDefault(); orbit.close(); });

  function onKey(key) {
    if (!state) return;
    if (key === 'Escape') { if (stack.length) back(); else orbit.close(); return; }
    if (key === 'Backspace') { back(); return; }
    if (key === 'Enter') { if (kbdIndex >= 0) activate(current[kbdIndex]); return; }
    const n = Number(key);
    if (n >= 1 && n <= 9 && current[n - 1]) activate(current[n - 1]);
  }
  orbit.onKey(onKey);
  window.addEventListener('keydown', (e) => onKey(e.key)); // in case the window ever has focus

  // Clicks and hover forwarded by the global mouse hook (Windows).
  let hot = null;
  function targetAt(x, y) {
    const el = document.elementFromPoint(x, y);
    return el ? el.closest('.bubble, .center') : null;
  }
  orbit.onMove(({ x, y }) => {
    if (!state) return;
    const t = targetAt(x, y);
    if (t === hot) return;
    if (hot) { hot.classList.remove('kbd'); hot.dispatchEvent(new MouseEvent('mouseleave')); }
    hot = t;
    if (hot) { hot.classList.add('kbd'); hot.dispatchEvent(new MouseEvent('mouseenter')); }
  });
  orbit.onClick(({ button, x, y, inside }) => {
    if (!state) return;
    const t = inside ? targetAt(x, y) : null;
    if (!t) { orbit.close(); return; }
    hot = null;
    if (button === 2) t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    else t.click();
  });

  orbit.onOpen((data) => {
    reset();
    state = data;
    D = data.size || 76;
    document.documentElement.style.setProperty('--d', `${D}px`);
    document.documentElement.style.setProperty('--op', String(data.opacity || 1));
    render();
  });
  orbit.onReset(reset);
})();
