// Builds Windows + Linux and publishes a GitHub release that installed copies update from.
// Usage: npm run release -- "What changed in this version"
// Bump "version" in package.json first.
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const { owner, repo } = pkg.build.publish[0];
const v = pkg.version;
const tag = `v${v}`;
const notes = process.argv[2] || `Atlas Orbit ${v}`;
const run = (cmd, opts = {}) => execSync(cmd, { cwd: root, stdio: 'inherit', ...opts });

try {
  execSync(`gh release view ${tag} --repo ${owner}/${repo}`, { stdio: 'ignore' });
  console.error(`Release ${tag} already exists. Bump "version" in package.json first.`);
  process.exit(1);
} catch { /* good: not released yet */ }

fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });
console.log(`Building Windows ${tag}…`);
run('npx electron-builder --win nsis --x64 --publish never');
console.log(`Building Linux ${tag} in WSL…`);
const winPath = path.join(root, 'scripts', 'build-linux-wsl.sh').split(path.sep).join('/');
const wslScript = `/mnt/${winPath[0].toLowerCase()}${winPath.slice(2)}`; // C:/x -> /mnt/c/x
run(`wsl -d Ubuntu -- bash "${wslScript}"`);

const d = (f) => path.join('dist', f);
const files = [
  `Atlas-Orbit-Setup-${v}.exe`, `Atlas-Orbit-Setup-${v}.exe.blockmap`, 'latest.yml',
  `Atlas-Orbit-${v}-x86_64.AppImage`, `Atlas-Orbit-${v}-amd64.deb`, 'latest-linux.yml',
].map(d);
for (const f of files) if (!fs.existsSync(path.join(root, f))) { console.error(`Missing ${f}`); process.exit(1); }
console.log(`Publishing ${tag} to github.com/${owner}/${repo}…`);
run(`gh release create ${tag} ${files.map((f) => `"${f}"`).join(' ')} --repo ${owner}/${repo} --title "Atlas Orbit ${v}" --notes ${JSON.stringify(notes)}`);
console.log(`Done: https://github.com/${owner}/${repo}/releases/tag/${tag}`);
