// Builds the Grow tab's page: one self-contained HTML file the app shows in
// its Grow tab and in every screen opened over it (`backend/app-pages/grow-home.html`,
// uploaded with `backend/src/scripts/app-pages.ts`, key `grow-home`).
//
//   node grow-web/build.mjs            build
//   node grow-web/build.mjs --icons    first cut the icon font again from icons.txt
//                                      (needs pyftsubset and the Flutter SDK's MaterialIcons)
//
// Sources: src/index.html (the frame), src/css/*.css and src/js/*.js (joined in
// name order), assets/** (inlined; a script reads one with G.asset('icons/x.png')).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'backend', 'app-pages', 'grow-home.html');

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
};

function walk(dir) {
  return readdirSync(dir).sort().flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const dataUri = (path) => `data:${MIME[extname(path)] ?? 'application/octet-stream'};base64,${readFileSync(path).toString('base64')}`;

/** The icons the page may draw, by Flutter's name, and where each sits in the font. */
function icons() {
  const names = readFileSync(join(here, 'icons.txt'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const flutter = process.env.FLUTTER_ROOT || '/opt/homebrew/share/flutter';
  const table = join(flutter, 'bin/cache/artifacts/material_fonts/codepoints');
  const kept = join(here, 'assets', 'fonts', 'icons.json');
  if (!process.argv.includes('--icons')) {
    const map = JSON.parse(readFileSync(kept, 'utf8'));
    const missing = names.filter((n) => !map[n]);
    if (missing.length) throw new Error(`icons.txt names icons the kept font does not have: ${missing.join(', ')}. Run: node grow-web/build.mjs --icons`);
    return map;
  }
  const codes = Object.fromEntries(readFileSync(table, 'utf8').split('\n').filter(Boolean).map((l) => l.split(' ')));
  const map = {};
  for (const name of names) {
    if (!codes[name]) throw new Error(`No Material icon called ${name}`);
    map[name] = codes[name];
  }
  execFileSync(process.env.PYFTSUBSET || 'pyftsubset', [
    join(flutter, 'bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf'),
    `--unicodes=${Object.values(map).map((c) => `U+${c}`).join(',')}`,
    '--flavor=woff2', '--no-layout-closure', `--output-file=${join(here, 'assets', 'fonts', 'icons.woff2')}`,
  ], { stdio: 'inherit' });
  writeFileSync(kept, `${JSON.stringify(map, null, 1)}\n`);
  return map;
}

const iconMap = icons();
const css = walk(join(here, 'src', 'css')).filter((p) => p.endsWith('.css')).map((p) => `/* ${relative(here, p)} */\n${readFileSync(p, 'utf8')}`).join('\n');
const js = walk(join(here, 'src', 'js')).filter((p) => p.endsWith('.js')).map((p) => `// ${relative(here, p)}\n${readFileSync(p, 'utf8')}`).join('\n;\n');

const assetsDir = join(here, 'assets');
const assets = {};
for (const path of walk(assetsDir)) {
  const key = relative(assetsDir, path).split('\\').join('/');
  if (key.startsWith('fonts/')) continue;
  assets[key] = dataUri(path);
}

const fonts = `
@font-face { font-family: 'Sora'; font-weight: 100 800; font-style: normal; font-display: block; src: url(${dataUri(join(assetsDir, 'fonts', 'sora.woff2'))}) format('woff2'); }
@font-face { font-family: 'GrowIcons'; font-weight: 400; font-style: normal; font-display: block; src: url(${dataUri(join(assetsDir, 'fonts', 'icons.woff2'))}) format('woff2'); }
`;

// A closing script tag inside the page's own script would end it early.
const safe = (text) => text.replace(/<\/script/gi, '<\\/script');
const data = `window.GROW_ASSETS = ${JSON.stringify(assets)};\nwindow.GROW_ICONS = ${JSON.stringify(iconMap)};\n`;

const html = readFileSync(join(here, 'src', 'index.html'), 'utf8')
  .replace('/*__CSS__*/', () => `${fonts}\n${css}`)
  .replace('/*__JS__*/', () => safe(`${data}\n${js}`));

if (!existsSync(dirname(out))) mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`grow-home.html: ${(html.length / 1024).toFixed(0)} KB (${Object.keys(assets).length} assets, ${Object.keys(iconMap).length} icons)`);
