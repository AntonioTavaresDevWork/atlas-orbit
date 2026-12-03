#!/bin/bash
# Builds the Linux packages inside WSL (Linux binaries can't be built on Windows) and copies
# them back to dist/. Node for WSL lives in ~/.local/node. Run via: npm run release
export PATH="$HOME/.local/node/bin:/usr/local/bin:/usr/bin:/bin"
set -e
SRC="$(cd "$(dirname "$0")/.." && pwd)"
BUILD="$HOME/atlas-orbit-build"
mkdir -p "$BUILD"
cd "$BUILD"
cp "$SRC/package.json" package.json
rm -rf src build dist && cp -r "$SRC/src" "$SRC/build" .
npm install --no-audit --no-fund >/dev/null 2>&1
npx electron-builder --linux AppImage deb --x64 --publish never 2>&1 | grep -E "building|⨯" || true
mkdir -p "$SRC/dist"
cp dist/*.AppImage dist/*.deb dist/latest-linux.yml "$SRC/dist/"
echo "linux build done"
