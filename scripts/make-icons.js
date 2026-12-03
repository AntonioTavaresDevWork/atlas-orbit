// Renders the Orbit icon SVG to PNGs. Run: npx electron scripts/make-icons.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const bubbles = (cx, cy, R, r, n, colors) => Array.from({ length: n }, (_, i) => {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
  return `<circle cx="${(cx + Math.cos(a) * R).toFixed(1)}" cy="${(cy + Math.sin(a) * R).toFixed(1)}" r="${r}" fill="${colors[i % colors.length]}"/>`;
}).join('');

const appIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4C1D95"/><stop offset="1" stop-color="#1E0B47"/></linearGradient></defs>
  <rect x="16" y="16" width="480" height="480" rx="112" fill="url(#g)"/>
  <circle cx="256" cy="256" r="150" fill="none" stroke="#A78BFA" stroke-opacity=".28" stroke-width="6"/>
  ${bubbles(256, 256, 150, 46, 5, ['#C4B5FD', '#A78BFA', '#8B5CF6', '#DDD6FE', '#7C3AED'])}
  <circle cx="256" cy="256" r="34" fill="#F5F3FF"/>
</svg>`;
const trayIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <circle cx="32" cy="32" r="30" fill="#5B21B6"/>
  ${bubbles(32, 32, 17, 6.5, 5, ['#F5F3FF'])}
  <circle cx="32" cy="32" r="5" fill="#C4B5FD"/>
</svg>`;

async function render(svg, size, out) {
  const win = new BrowserWindow({ width: size, height: size, show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } });
  const html = `<html><body style="margin:0;background:transparent"><img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" width="${size}" height="${size}" style="display:block"></body></html>`;
  await win.loadURL(`data:text/html;base64,${Buffer.from(html).toString('base64')}`);
  await new Promise((r) => setTimeout(r, 300));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  fs.writeFileSync(out, img.resize({ width: size, height: size, quality: 'best' }).toPNG());
  win.destroy();
  console.log('wrote', out);
}

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const assets = path.join(__dirname, '..', 'src', 'assets');
  const build = path.join(__dirname, '..', 'build');
  fs.mkdirSync(assets, { recursive: true });
  fs.mkdirSync(build, { recursive: true });
  fs.writeFileSync(path.join(build, 'icon.svg'), appIcon);
  await render(appIcon, 512, path.join(build, 'icon.png'));
  await render(appIcon, 256, path.join(assets, 'icon.png'));
  await render(trayIcon, 16, path.join(assets, 'tray.png'));
  await render(trayIcon, 32, path.join(assets, 'tray@2x.png'));
  await render(trayIcon, 24, path.join(assets, 'tray-linux.png'));
  app.quit();
});
