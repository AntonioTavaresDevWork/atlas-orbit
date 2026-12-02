# Atlas Orbit

Your saved snippets as circles around your mouse. Press the shortcut, click a circle, and it pastes.

## Download

Get the latest version from **[Releases](../../releases/latest)**:

- **Windows:** `Atlas-Orbit-Setup-<version>.exe`. Run it. It installs for your user only (no admin rights needed) and starts right away. Windows may say "Windows protected your PC" because the app isn't signed: click **More info → Run anyway**.
- **Linux (x64):** `Atlas-Orbit-<version>-x86_64.AppImage` (any distro: `chmod +x` it and run it) or `Atlas-Orbit-<version>-amd64.deb` (Ubuntu/Debian: `sudo apt install ./Atlas-Orbit-<version>-amd64.deb`).

Atlas Orbit lives in the system tray. Click the tray icon for settings, or right-click it to pause or quit.

## Updates

Atlas Orbit checks for new versions by itself, downloads them in the background and asks you to restart when one is ready, and your circles and settings are kept. (On Linux this works for the AppImage; with the `.deb`, install the new `.deb` over the old one.) You can also check from the tray menu or from **Options → About**.

## Use

- Press **Win + V** (Linux: **Super + V**, the ⌘ key on Mac keyboards). Circles appear around the mouse and stay where they are, so they're easy to click.
- **Clipboard history** is always the first circle. Your clips and groups follow.
- Click a group to open its circles, and click the center (×) to go back or close. Press `1`–`9` to pick by number and `Esc` to go back or close.
- Right-click any circle to edit it.

## Settings

- **Bubbles:** clips and groups (groups can hold more groups). A clip pastes **text**, an **image**, **files** (the files themselves), or **Pick a file**, which opens a file picker and pastes what you choose. Each has a name, a color and an optional picture.
- **Shortcut:** as many as you like. Any key or combination works, including F13–F24, media and macro keys, Mouse 4/5 side buttons, middle click, and wheel tilt (Windows). For mice with more buttons (MB6+), map the button to F13–F24 in the mouse's own software, then record it.
- **Options:** theme (System / Dark / Light), circle size and opacity, history source, paste or only copy, restore the previous clipboard, start at sign-in, export/import your circles.

### Linux notes
- Atlas Orbit can't block a shortcut your desktop already uses (GNOME uses Super + V for notifications), so change it there or pick another shortcut.
- On Wayland, add a custom shortcut in your desktop's Keyboard settings that runs `atlas-orbit --show`.

---
© Atlas
