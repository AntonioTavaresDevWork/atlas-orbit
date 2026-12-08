# Atlas Orbit

Your saved snippets as circles around your mouse. Press a shortcut, click a circle, and it pastes.

Keep your email, LinkedIn link, address, canned replies, images or files one click away, in any app,
on Windows and Linux.

![Atlas Orbit settings](preview/settings-options.png)

## Features

- **Radial palette** that opens around the cursor and stays put, so circles are easy to hit.
- **Clipboard history** is always the first circle.
- **Groups inside groups**: organize clips into nested rings.
- **Four kinds of clip**: text, image, files & folders (pasted as the real items, like copying them in
  Explorer, or set to open them instead: files in their app, folders in the file manager),
  and **Pick a file**, which opens a searchable file picker and pastes your choice.
- **Any shortcut**: key combos, F13–F24, macro and media keys, Mouse 4/5 side buttons, middle click,
  wheel tilt. On Windows, Orbit swallows the trigger, so Win + V doesn't also open the Windows panel
  and Mouse 4 doesn't go "back".
- **Themes** (System / Dark / Light), circle size and opacity, paste right away or copy only,
  restore the previous clipboard, start at sign-in.
- **Export / import** your circles as JSON.
- **Automatic updates** in the background.

## Install

Download from [Releases](https://github.com/AntonioTavaresDevWork/atlas-orbit/releases/latest).

**Windows 10 / 11:** run `Atlas-Orbit-Setup-<version>.exe`. It installs for your user only (no admin
rights needed) and starts right away. Windows may say *"Windows protected your PC"* because the app
isn't signed: click **More info → Run anyway**.

**Linux (x64):**
- Ubuntu / Debian: `sudo apt install ./Atlas-Orbit-<version>-amd64.deb`, then open **Atlas Orbit**.
- Any distro: `chmod +x Atlas-Orbit-<version>-x86_64.AppImage` and run it.

Orbit lives in the system tray. Click the tray icon for settings; right-click it to pause or quit.

## Use

- Press **Win + V** (Linux: **Super + V**). Circles appear around the mouse.
- Click a group to open it and the center to go back. Press `1`–`9` to pick by number, `Esc` to go
  back or close.
- Shift+click a files & folders circle to do its other action (open instead of paste, or the reverse).
- Right-click any circle to edit it.
- For mice with extra buttons (MB6+), map the button to F13–F24 in the mouse's own software, then
  record it as a shortcut in Orbit.

### Linux notes
- Orbit can't block a shortcut your desktop already uses. GNOME uses Super + V for notifications:
  change that in GNOME's Keyboard settings or pick another shortcut.
- On Wayland, add a custom desktop shortcut that runs `atlas-orbit --show`.

## Updates

Installed copies check for new versions on startup and every 6 hours, download them in the
background and show **Restart to update** (tray menu, or Options → About). This works for the Windows
installer and the Linux AppImage; `.deb` users install the new `.deb`.

## Built with

Electron · Node.js · native Windows keyboard and mouse hooks (koffi, in a worker thread) ·
uiohook-napi on Linux · electron-builder + electron-updater · GitHub Releases.

| folder | what it is |
|---|---|
| `src/main/` | Main process: tray, config, clipboard history, file clips, updates |
| `src/main/input/` | Global shortcut capture: Windows low-level hooks (koffi worker), Linux uiohook |
| `src/overlay/` | The circles around the cursor |
| `src/settings/` | Settings window: bubbles, shortcuts, options |
| `scripts/` | Icon generation, hook tests, Linux build in WSL, release script |

## Build from source

```bash
npm install          # npm 11 asks to approve install scripts: approve electron and koffi
npm start            # run from source
npm run dist:win     # Windows installer in dist/
npm run dist:linux   # AppImage + .deb in dist/ (on Linux or WSL)
```

Self-checks run against a throwaway profile and never press real keys:

```bash
ORBIT_USERDATA=/tmp/o ORBIT_SELFTEST=1 npx electron . --hidden    # 13 checks
ORBIT_USERDATA=/tmp/o ORBIT_CLICKTEST=1 npx electron . --hidden   # 8 click/hover checks
```

Electron is pinned to 43.x on purpose: Electron 44 removed the clipboard image API that image clips use.

## License

MIT

---

Made by [Atlas](https://github.com/AntonioTavaresDevWork) · Antonio Tavares
