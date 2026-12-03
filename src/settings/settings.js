/* global orbit */
(() => {
  const $ = (s) => document.querySelector(s);
  const SWATCHES = ['#2E1065', '#4C1D95', '#6D28D9', '#7C3AED', '#8B5CF6', '#A855F7', '#C026D3', '#DB2777',
    '#E11D48', '#EA580C', '#CA8A04', '#16A34A', '#0D9488', '#0284C7', '#2563EB', '#475569'];
  const SVG = {
    up: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
    open: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    history: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v4h4"/><path d="M12 7v5l3 2"/></svg>',
    folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  };

  let info = null; // from main: platform, defaults, ...
  let cfg = null; // working copy
  let path = []; // ids of the groups we're inside
  let selectedId = null;
  let recording = false;

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const baseName = (p) => String(p).split(/[\/]/).pop();
  const uid = () => `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const isLight = (hex) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return false;
    const n = parseInt(m[1], 16);
    return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 170;
  };

  // ---------- saving ----------
  let saveTimer = null;
  let statusTimer = null;
  function status(text) {
    const el = $('#status');
    el.textContent = text;
    el.style.opacity = 1;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { el.style.opacity = 0; }, 1600);
  }
  function scheduleSave(now) {
    clearTimeout(saveTimer);
    const run = async () => {
      try {
        await orbit.save(JSON.parse(JSON.stringify(cfg, (k, v) => (k === '_stash' ? undefined : v))));
        status('Saved ✓');
      } catch (e) {
        status('Could not save');
      }
    };
    if (now) run(); else saveTimer = setTimeout(run, 350);
  }

  // ---------- tree helpers ----------
  function find(id, items = cfg.root, parent = null) {
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      if (it.id === id) return { item: it, list: items, index: i, parent };
      if (it.type === 'group') {
        const f = find(id, it.children, it);
        if (f) return f;
      }
    }
    return null;
  }
  function currentGroup() {
    if (!path.length) return null;
    const f = find(path[path.length - 1]);
    return f ? f.item : null;
  }
  function currentList() {
    const g = currentGroup();
    return g ? g.children : cfg.root;
  }
  function contains(group, id) {
    return group.children.some((c) => c.id === id || (c.type === 'group' && contains(c, id)));
  }
  function allGroups(items = cfg.root, depth = 1, out = [{ id: '', label: 'Home (first ring)', depth: 0 }]) {
    for (const it of items) {
      if (it.type === 'group') {
        out.push({ id: it.id, label: it.label || 'Untitled group', depth, item: it });
        allGroups(it.children, depth + 1, out);
      }
    }
    return out;
  }
  function pathTo(id, items = cfg.root, trail = []) {
    for (const it of items) {
      if (it.id === id) return trail;
      if (it.type === 'group') {
        const r = pathTo(id, it.children, [...trail, it.id]);
        if (r) return r;
      }
    }
    return null;
  }

  // ---------- bubbles page ----------
  function renderCrumbs() {
    const el = $('#crumbs');
    const parts = [{ id: null, label: 'Home' }];
    for (const id of path) {
      const f = find(id);
      if (f) parts.push({ id, label: f.item.label || 'Untitled group' });
    }
    el.innerHTML = parts.map((p, i) => {
      const last = i === parts.length - 1;
      return `${i ? '<span>›</span>' : ''}<button type="button" class="${last ? 'here' : ''}" data-depth="${i}">${esc(p.label)}</button>`;
    }).join('');
    el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const depth = Number(b.dataset.depth);
      if (depth === path.length) return;
      path = path.slice(0, depth);
      selectedId = null;
      renderBubbles();
    }));
  }

  function subtitle(it) {
    if (it.type === 'group') return `Group · ${it.children.length} item${it.children.length === 1 ? '' : 's'}`;
    if (it.content.kind === 'image') return 'Image';
    if (it.content.kind === 'ask') return 'Opens a file picker';
    if (it.content.kind === 'files') {
      const n = it.content.paths.length;
      return n ? `${n === 1 ? 'File' : `${n} files`} · ${it.content.paths.map(baseName).join(', ')}` : 'No files chosen yet';
    }
    const t = it.content.text.replace(/\s+/g, ' ').trim();
    return t ? t.slice(0, 80) : 'Empty clip';
  }

  function dotHtml(it) {
    const style = `--c:${it.color};${it.icon ? `background-image:url('${it.icon}')` : ''}`;
    const glyph = it.icon ? '' : (it.type === 'group' ? SVG.folder : '');
    return `<span class="dot ${it.type === 'group' ? 'group' : ''}" style="${style}">${glyph}</span>`;
  }

  let dragId = null;
  function renderList() {
    const list = currentList();
    const ul = $('#list');
    let html = '';
    if (!path.length) {
      html += `<li class="row locked" title="The clipboard history bubble is always first in the first ring.">
        <span class="dot" style="--c:#2E1065">${SVG.history}</span>
        <span class="row-text"><div class="row-title">Clipboard history</div><div class="row-sub">Always first · built in</div></span></li>`;
    }
    list.forEach((it, i) => {
      html += `<li class="row ${it.id === selectedId ? 'selected' : ''}" data-id="${it.id}" draggable="true">
        ${dotHtml(it)}
        <span class="row-text"><div class="row-title">${esc(it.label || (it.type === 'group' ? 'Untitled group' : 'Untitled clip'))}</div><div class="row-sub">${esc(subtitle(it))}</div></span>
        <span class="row-btns">
          <button class="icon-btn" data-act="up" title="Move up" ${i === 0 ? 'disabled' : ''}>${SVG.up}</button>
          <button class="icon-btn" data-act="down" title="Move down" ${i === list.length - 1 ? 'disabled' : ''}>${SVG.down}</button>
          ${it.type === 'group' ? `<button class="icon-btn" data-act="open" title="Open group">${SVG.open}</button>` : ''}
        </span></li>`;
    });
    if (!list.length) {
      html += `<li class="empty">${path.length ? 'This group is empty.' : 'No bubbles yet.'}<br>Add a clip or a group above.</li>`;
    }
    ul.innerHTML = html;

    ul.querySelectorAll('.row[data-id]').forEach((row) => {
      const id = row.dataset.id;
      row.addEventListener('click', (e) => {
        const act = e.target.closest('[data-act]');
        const f = find(id);
        if (!f) return;
        if (act) {
          e.stopPropagation();
          const a = act.dataset.act;
          if (a === 'open') { openGroup(id); return; }
          const j = a === 'up' ? f.index - 1 : f.index + 1;
          if (j < 0 || j >= f.list.length) return;
          [f.list[f.index], f.list[j]] = [f.list[j], f.list[f.index]];
          renderList();
          scheduleSave();
          return;
        }
        selectedId = id;
        renderList();
        renderEditor();
      });
      row.addEventListener('dblclick', () => { const f = find(id); if (f && f.item.type === 'group') openGroup(id); });
      row.addEventListener('dragstart', (e) => { dragId = id; e.dataTransfer.effectAllowed = 'move'; });
      row.addEventListener('dragover', (e) => { if (dragId && dragId !== id) { e.preventDefault(); row.classList.add('drag-over'); } });
      row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        row.classList.remove('drag-over');
        const from = find(dragId);
        dragId = null;
        if (!from) return;
        const [moved] = from.list.splice(from.index, 1);
        const to = find(id);
        to.list.splice(to.index, 0, moved);
        renderList();
        scheduleSave();
      });
    });
  }

  function openGroup(id) {
    path.push(id);
    selectedId = null;
    renderBubbles();
  }

  function renderEditor() {
    const ed = $('#editor');
    const f = selectedId ? find(selectedId) : null;
    if (!f) {
      const g = currentGroup();
      ed.innerHTML = `<div class="placeholder">Select a bubble to edit it.<br>
        ${g ? `You're inside <b>${esc(g.label || 'a group')}</b>. Its bubbles appear when you click it in the ring.` : 'Bubbles here make up the first ring, right after Clipboard history.'}<br><br>
        Tip: right-click a bubble in the ring to jump straight here.</div>`;
      return;
    }
    const it = f.item;
    const isGroup = it.type === 'group';
    const groups = allGroups().filter((g) => g.id !== it.id && !(isGroup && g.item && (g.item === it || contains(it, g.id))));
    const parentId = f.parent ? f.parent.id : '';
    const content = it.content || {};
    ed.innerHTML = `
      <div class="ed-head">
        <div id="ed-prev" class="ed-preview"></div>
        <div><div class="ed-kind">${isGroup ? 'Group' : 'Clip'}</div><div id="ed-title" class="ed-name"></div></div>
      </div>
      <div class="field"><label for="f-label">Name</label>
        <input id="f-label" class="input" maxlength="40" placeholder="${isGroup ? 'e.g. Work' : 'e.g. Email'}" value="${esc(it.label)}"></div>
      ${isGroup ? '' : `
      <div class="field"><span class="lbl">What it pastes</span>
        <div class="seg" id="f-kind">${[['text', 'Text'], ['image', 'Image'], ['files', 'Files'], ['ask', 'Pick a file']]
    .map(([k, l]) => `<button type="button" data-k="${k}" class="${content.kind === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div id="content-box" style="margin-top:10px"></div>
      </div>`}
      <div class="field"><span class="lbl">Color</span>
        <div class="swatches" id="f-colors">
          ${SWATCHES.map((c) => `<button type="button" class="sw-c ${c.toLowerCase() === (it.color || '').toLowerCase() ? 'on' : ''}" style="--c:${c}" data-c="${c}" title="${c}"></button>`).join('')}
          <label class="custom-color" title="Custom color"><input id="f-custom" type="color" value="${esc(it.color || '#6D28D9')}"><span>+</span></label>
        </div></div>
      <div class="field"><span class="lbl">Bubble picture (optional)</span>
        <div class="img-row">
          <button id="f-icon" type="button" class="btn small">${it.icon ? 'Change picture' : 'Choose picture'}</button>
          ${it.icon ? '<button id="f-icon-rm" type="button" class="btn ghost small">Remove</button>' : ''}
        </div></div>
      <div class="field"><label for="f-move">Location</label>
        <select id="f-move" class="input">
          ${groups.map((g) => `<option value="${g.id}" ${g.id === parentId ? 'selected' : ''}>${'   '.repeat(g.depth)}${esc(g.label)}</option>`).join('')}
        </select></div>
      <div class="ed-foot">
        ${isGroup ? '<button id="f-open" type="button" class="btn">Open group ›</button>' : '<span></span>'}
        <button id="f-del" type="button" class="btn danger">Delete</button>
      </div>`;

    const refreshHead = () => {
      const prev = $('#ed-prev');
      prev.style.setProperty('--c', it.color);
      prev.style.backgroundImage = it.icon ? `url('${it.icon}')` : '';
      prev.className = `ed-preview${it.icon ? ' icon' : ''}${isLight(it.color) ? ' dark-ink' : ''}`;
      prev.textContent = it.label || '';
      $('#ed-title').textContent = it.label || (isGroup ? 'Untitled group' : 'Untitled clip');
    };
    refreshHead();

    const changed = () => { refreshHead(); renderList(); scheduleSave(); };

    $('#f-label').addEventListener('input', (e) => { it.label = e.target.value; changed(); });
    $('#f-colors').addEventListener('click', (e) => {
      const b = e.target.closest('[data-c]');
      if (!b) return;
      it.color = b.dataset.c;
      ed.querySelectorAll('.sw-c').forEach((x) => x.classList.toggle('on', x === b));
      changed();
    });
    $('#f-custom').addEventListener('input', (e) => {
      it.color = e.target.value;
      ed.querySelectorAll('.sw-c').forEach((x) => x.classList.remove('on'));
      changed();
    });
    $('#f-icon').addEventListener('click', async () => {
      const url = await orbit.pickImage({ maxSize: 160, title: 'Choose a picture for the bubble' });
      if (!url) return;
      it.icon = url;
      changed();
      renderEditor();
    });
    const rm = $('#f-icon-rm');
    if (rm) rm.addEventListener('click', () => { it.icon = null; changed(); renderEditor(); });
    $('#f-move').addEventListener('change', (e) => {
      const target = e.target.value ? find(e.target.value).item.children : cfg.root;
      const cur = find(it.id);
      cur.list.splice(cur.index, 1);
      target.push(it);
      path = pathTo(it.id) || [];
      renderBubbles();
      scheduleSave();
    });
    const del = $('#f-del');
    del.addEventListener('click', () => {
      if (!del.classList.contains('armed')) {
        del.classList.add('armed');
        del.textContent = isGroup && it.children.length ? `Delete group and its ${it.children.length} item(s)?` : 'Click again to delete';
        setTimeout(() => { if (del.isConnected) { del.classList.remove('armed'); del.textContent = 'Delete'; } }, 3000);
        return;
      }
      const cur = find(it.id);
      cur.list.splice(cur.index, 1);
      selectedId = null;
      renderBubbles();
      scheduleSave();
    });
    const op = $('#f-open');
    if (op) op.addEventListener('click', () => openGroup(it.id));

    if (!isGroup) {
      const renderContent = () => {
        const box = $('#content-box');
        if (it.content.kind === 'image') {
          box.innerHTML = `${it.content.dataURL ? `<img class="img-prev" src="${it.content.dataURL}" alt="">` : ''}
            <button id="f-img" type="button" class="btn small">${it.content.dataURL ? 'Change image' : 'Choose image'}</button>`;
          $('#f-img').addEventListener('click', async () => {
            const url = await orbit.pickImage({ maxSize: 2400, title: 'Choose the image to paste' });
            if (!url) return;
            it.content = { kind: 'image', dataURL: url };
            renderContent();
            changed();
          });
        } else if (it.content.kind === 'files') {
          const paths = it.content.paths;
          box.innerHTML = `<ul class="file-list">${paths.map((p, i) => `<li data-i="${i}">
              <span class="f-name">${esc(baseName(p))}</span><span class="f-dir">${esc(p)}</span>
              <button class="icon-btn" data-rm="${i}" title="Remove">${SVG.x}</button></li>`).join('')}</ul>
            <p class="hint" style="margin:0 0 10px">${paths.length ? 'Pasting drops these files in, like copying them in your file manager.' : 'Choose the files this circle pastes. They are linked, not copied: keep them where they are.'}</p>
            <button id="f-add-files" type="button" class="btn small">+ Add files</button>`;
          box.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => {
            paths.splice(Number(b.dataset.rm), 1);
            renderContent();
            changed();
          }));
          $('#f-add-files').addEventListener('click', async () => {
            const picked = await orbit.pickFiles();
            if (!picked.length) return;
            for (const p of picked) if (!paths.includes(p)) paths.push(p);
            if (!it.label || it.label === 'New clip') { it.label = baseName(picked[0]).replace(/\.[^.]+$/, '').slice(0, 40); $('#f-label').value = it.label; }
            renderContent();
            changed();
          });
          orbit.filesExist(paths).then((ok) => ok.forEach((exists, i) => {
            const li = box.querySelector(`li[data-i="${i}"]`);
            if (li && !exists) li.classList.add('missing');
          }));
        } else if (it.content.kind === 'ask') {
          box.innerHTML = `<p class="hint" style="margin:0 0 10px">Clicking this circle opens a file picker (with search). The files you choose are pasted right away.</p>
            <div class="img-row"><span class="f-dir" style="flex:1;min-width:0">Starts in: ${esc(it.content.dir || 'the last folder you used')}</span>
            <button id="f-dir" type="button" class="btn small">Choose folder</button>
            ${it.content.dir ? '<button id="f-dir-rm" type="button" class="btn ghost small">Use last folder</button>' : ''}</div>`;
          $('#f-dir').addEventListener('click', async () => {
            const d = await orbit.pickFolder();
            if (!d) return;
            it.content.dir = d;
            renderContent();
            changed();
          });
          const rmDir = $('#f-dir-rm');
          if (rmDir) rmDir.addEventListener('click', () => { it.content.dir = null; renderContent(); changed(); });
        } else {
          box.innerHTML = '<textarea id="f-text" class="input" placeholder="The text this circle pastes"></textarea>';
          const ta = $('#f-text');
          ta.value = it.content.text || '';
          ta.addEventListener('input', () => { it.content.text = ta.value; changed(); });
        }
      };
      $('#f-kind').addEventListener('click', (e) => {
        const b = e.target.closest('[data-k]');
        if (!b || b.dataset.k === it.content.kind) return;
        it._stash = it._stash || {};
        it._stash[it.content.kind] = it.content;
        const fresh = {
          text: { kind: 'text', text: '' }, image: { kind: 'image', dataURL: '' }, files: { kind: 'files', paths: [] }, ask: { kind: 'ask', dir: null },
        };
        it.content = it._stash[b.dataset.k] || fresh[b.dataset.k];
        $('#f-kind').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        renderContent();
        changed();
      });
      renderContent();
    }
  }

  function renderBubbles() {
    if (selectedId && !find(selectedId)) selectedId = null;
    path = path.filter((id) => find(id));
    renderCrumbs();
    renderList();
    renderEditor();
  }

  function addItem(type) {
    const list = currentList();
    const n = list.length;
    const item = type === 'group'
      ? { id: uid(), type: 'group', label: 'New group', color: SWATCHES[(n + 2) % SWATCHES.length], icon: null, children: [] }
      : { id: uid(), type: 'clip', label: 'New clip', color: SWATCHES[(n + 3) % SWATCHES.length], icon: null, content: { kind: 'text', text: '' } };
    list.push(item);
    selectedId = item.id;
    renderBubbles();
    scheduleSave();
    const input = $('#f-label');
    if (input) { input.focus(); input.select(); }
  }

  // ---------- shortcut page ----------
  function renderTriggers() {
    const mine = cfg.triggers.filter((t) => t.platform === info.platform);
    const el = $('#triggers');
    if (!mine.length) {
      el.innerHTML = '<div class="no-triggers">No shortcut set. You can still open the bubbles from the tray icon.</div>';
      return;
    }
    el.innerHTML = mine.map((t, i) => `<div class="trigger" data-i="${i}">
      <span class="keys">${t.label.split(' + ').map((k) => `<span class="kbd">${esc(k)}</span>`).join('<span class="plus">+</span>')}</span>
      <button class="icon-btn" data-rm="${i}" title="Remove">${SVG.x}</button></div>`).join('');
    el.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => {
      const t = mine[Number(b.dataset.rm)];
      cfg.triggers = cfg.triggers.filter((x) => x !== t);
      renderTriggers();
      scheduleSave(true);
    }));
  }

  function setRecording(on) {
    recording = on;
    $('#recorder').classList.toggle('hidden', !on);
    $('#add-trigger').disabled = on;
    if (on) { $('#trigger-msg').textContent = ''; orbit.recordStart(); } else orbit.recordStop();
  }

  const sameBinding = (a, b) => a.device === b.device && a.code === b.code
    && ['ctrl', 'alt', 'shift', 'meta'].every((k) => !!(a.mods || {})[k] === !!(b.mods || {})[k]);

  orbit.onRecorded((b) => {
    if (!recording) return;
    setRecording(false);
    const msg = $('#trigger-msg');
    msg.classList.remove('err');
    const mine = cfg.triggers.filter((t) => t.platform === info.platform);
    const dup = mine.findIndex((t) => sameBinding(t, b));
    if (dup >= 0) {
      msg.textContent = `${b.label} is already one of your shortcuts.`;
      const row = document.querySelector(`.trigger[data-i="${dup}"]`);
      if (row) { row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash'); }
      return;
    }
    const noMods = !b.mods.ctrl && !b.mods.alt && !b.mods.shift && !b.mods.meta;
    const common = b.device === 'key' && noMods && ((b.code >= 0x30 && b.code <= 0x5A && info.platform === 'win32') || b.label.length === 1);
    cfg.triggers.push(b);
    renderTriggers();
    scheduleSave(true);
    msg.textContent = common
      ? `Added ${b.label}. Heads-up: a plain letter or number key will no longer type in other apps while Orbit runs.`
      : `Added ${b.label}.`;
  });
  orbit.onRecordCancel(() => { if (recording) setRecording(false); });

  // ---------- options page ----------
  function renderOptions() {
    const hm = $('#history-mode');
    const win = info.platform === 'win32';
    hm.innerHTML = (win ? `
      <label class="radio"><input type="radio" name="historyMode" value="native"><span><b>Windows clipboard history</b><small>The History bubble opens the normal Win+V panel. Turn it on in Windows Settings › System › Clipboard.</small></span></label>` : '')
      + `<label class="radio"><input type="radio" name="historyMode" value="builtin"><span><b>Orbit's own history</b><small>Recent copies show up as bubbles. Kept in memory only, never saved to disk.</small></span></label>`;
    hm.querySelectorAll('input').forEach((r) => {
      r.checked = r.value === cfg.historyMode;
      r.addEventListener('change', () => { cfg.historyMode = r.value; renderOptions(); scheduleSave(true); });
    });
    $('#history-size-row').classList.toggle('hidden', cfg.historyMode !== 'builtin');
    $('#history-size').value = cfg.historySize;
    document.querySelectorAll('input[name="pasteMode"]').forEach((r) => { r.checked = r.value === cfg.pasteMode; });
    $('#restore').checked = !!cfg.restoreClipboard;
    $('#restore').closest('.toggle').classList.toggle('hidden', cfg.pasteMode !== 'paste');
    $('#startup').checked = !!cfg.launchAtStartup;
    document.querySelectorAll('#theme [data-t]').forEach((b) => b.classList.toggle('on', b.dataset.t === cfg.theme));
    renderAppearance();
  }

  function renderAppearance() {
    const size = cfg.circleSize || 76;
    const op = cfg.circleOpacity || 1;
    $('#circle-size').value = size;
    $('#circle-opacity').value = Math.round(op * 100);
    $('#circle-size-val').textContent = `${size}px`;
    $('#circle-opacity-val').textContent = `${Math.round(op * 100)}%`;
    // preview at 75% scale so the largest size still fits the card
    document.querySelectorAll('#appearance-preview span').forEach((el) => {
      const px = Math.round(size * 0.75);
      el.style.width = `${px}px`;
      el.style.height = `${px}px`;
      el.style.opacity = op;
    });
  }

  function wireOptions() {
    $('#history-size').addEventListener('change', (e) => {
      cfg.historySize = Math.min(100, Math.max(5, Number(e.target.value) || 20));
      e.target.value = cfg.historySize;
      scheduleSave(true);
    });
    $('#clear-history').addEventListener('click', async () => { await orbit.clearHistory(); status('History cleared'); });
    document.querySelectorAll('input[name="pasteMode"]').forEach((r) => r.addEventListener('change', () => {
      cfg.pasteMode = r.value; renderOptions(); scheduleSave(true);
    }));
    $('#restore').addEventListener('change', (e) => { cfg.restoreClipboard = e.target.checked; scheduleSave(true); });
    $('#startup').addEventListener('change', (e) => { cfg.launchAtStartup = e.target.checked; scheduleSave(true); });
    $('#circle-size').addEventListener('input', (e) => { cfg.circleSize = Number(e.target.value); renderAppearance(); scheduleSave(); });
    $('#circle-opacity').addEventListener('input', (e) => { cfg.circleOpacity = Number(e.target.value) / 100; renderAppearance(); scheduleSave(); });
    document.querySelectorAll('#theme [data-t]').forEach((b) => b.addEventListener('click', () => {
      cfg.theme = b.dataset.t;
      renderOptions();
      scheduleSave(true);
    }));
    $('#appearance-reset').addEventListener('click', () => { cfg.circleSize = 76; cfg.circleOpacity = 1; renderAppearance(); scheduleSave(true); });
    $('#export').addEventListener('click', async () => {
      const ok = await orbit.exportBubbles();
      $('#backup-msg').textContent = ok ? 'Bubbles exported.' : '';
    });
    $('#import').addEventListener('click', async () => {
      const r = await orbit.importBubbles();
      const msg = $('#backup-msg');
      msg.classList.remove('err');
      if (!r) return;
      if (r.error) { msg.classList.add('err'); msg.textContent = `Couldn't import: ${r.error}`; return; }
      cfg.root = r;
      path = [];
      selectedId = null;
      renderBubbles();
      scheduleSave(true);
      msg.textContent = 'Bubbles imported.';
    });
  }

  function focusItem(id) {
    const trail = pathTo(id);
    if (trail === null) return;
    show('bubbles');
    path = trail;
    selectedId = id;
    renderBubbles();
  }

  // ---------- updates ----------
  function renderUpdate(st) {
    const el = $('#update-status');
    const btn = $('#update-btn');
    btn.disabled = false;
    btn.classList.remove('primary');
    btn.textContent = 'Check for updates';
    const text = {
      idle: 'Checks for new versions automatically.',
      checking: 'Checking for updates…',
      current: "You're on the latest version.",
      downloading: `Downloading version ${st.version || ''}${st.percent ? ` (${st.percent}%)` : ''}…`,
      ready: `Version ${st.version} is ready to install.`,
      error: "Couldn't check for updates. Check your internet connection and try again.",
      unsupported: info && info.platform === 'linux'
        ? 'Automatic updates work in the AppImage. With the .deb, install the new .deb over this one.'
        : 'Updates work in the installed app.',
    }[st.status] || '';
    el.textContent = text;
    if (st.status === 'ready') { btn.textContent = 'Restart to update'; btn.classList.add('primary'); }
    if (st.status === 'checking' || st.status === 'downloading' || st.status === 'unsupported') btn.disabled = true;
  }

  // ---------- nav / boot ----------
  function show(page) {
    document.querySelectorAll('.nav').forEach((n) => n.classList.toggle('active', n.dataset.page === page));
    document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${page}`));
    if (page !== 'shortcut' && recording) setRecording(false);
  }

  async function boot() {
    info = await orbit.get();
    cfg = info.config;
    $('#version').textContent = `v${info.version}`;
    $('#meta-name').textContent = info.platform === 'win32' ? 'Win' : 'Super (⌘)';
    if (info.platform !== 'win32') document.querySelectorAll('.win-only').forEach((e) => e.classList.add('hidden'));
    if (info.platform === 'linux') {
      const note = $('#linux-note');
      note.classList.remove('hidden');
      note.innerHTML = `On Linux, Orbit listens alongside your desktop instead of replacing its shortcuts, so pick a combination
        your desktop doesn't already use (GNOME uses Super+V for notifications; you can change that in its Keyboard settings).
        ${info.wayland ? '<br><br><b>Wayland:</b> global shortcuts from apps only work inside some windows. For a shortcut that works everywhere, add a custom shortcut in your desktop\'s Keyboard settings that runs:' : '<br><br>You can also bind this command to any desktop shortcut:'}
        <code class="cmd">${esc(info.showCommand)}</code>`;
    }

    document.querySelectorAll('.nav').forEach((n) => n.addEventListener('click', () => show(n.dataset.page)));
    $('#add-clip').addEventListener('click', () => addItem('clip'));
    $('#add-group').addEventListener('click', () => addItem('group'));
    $('#preview').addEventListener('click', () => orbit.preview());
    $('#add-trigger').addEventListener('click', () => setRecording(true));
    $('#rec-cancel').addEventListener('click', () => setRecording(false));
    $('#reset-trigger').addEventListener('click', () => {
      cfg.triggers = [...cfg.triggers.filter((t) => t.platform !== info.platform), ...info.defaultTriggers];
      renderTriggers();
      scheduleSave(true);
      $('#trigger-msg').textContent = 'Default shortcut restored.';
    });
    wireOptions();
    $('#about-version').textContent = `v${info.version}`;
    $('#update-btn').addEventListener('click', async () => {
      const st = await orbit.updateState();
      if (st.status === 'ready') orbit.installUpdate();
      else renderUpdate(await orbit.checkUpdates());
    });
    orbit.onUpdateState(renderUpdate);
    renderUpdate(await orbit.updateState());

    renderBubbles();
    renderTriggers();
    renderOptions();
  }

  let pendingFocus = null;
  orbit.onFocusItem((id) => { if (cfg) focusItem(id); else pendingFocus = id; });

  boot().then(() => { if (pendingFocus) focusItem(pendingFocus); });
})();
