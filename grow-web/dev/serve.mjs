// The test bench's server: this folder's files, the built page, and fixtures.
//   node grow-web/dev/serve.mjs [port]      then open http://localhost:5199/
// It rebuilds the page on every request for it, so an edit shows on reload.
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const port = Number(process.argv[2] || 5199);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png' };

createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    if (path === '/page.html') {
      execFileSync(process.execPath, [join(root, 'build.mjs')], { stdio: 'ignore' });
      const built = await readFile(join(root, '..', 'backend', 'app-pages', 'grow-home.html'));
      res.writeHead(200, { 'content-type': TYPES['.html'], 'cache-control': 'no-store' });
      res.end(built);
      return;
    }
    const file = normalize(join(here, path === '/' ? 'harness.html' : path));
    if (!file.startsWith(here)) throw new Error('outside');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch (error) {
    if (!res.headersSent) res.writeHead(404, { 'content-type': 'text/plain' });
    res.end(String(error.message || error));
  }
}).listen(port, '127.0.0.1', () => console.log(`grow test bench: http://localhost:${port}/`));
