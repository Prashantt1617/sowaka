// Photographs the page in the test bench, at the size the app's screenshot tests use (393 x 852 at 2x).
//   node grow-web/dev/shots.cjs <list.json> <out-folder>
// list.json: [{ "name": "01-give-list-open", "fx": "give-open", "route": "", "params": {}, "chrome": "shot",
//               "steps": "async (page, top) => { ... }", "full": false, "wait": 300 }]
// `steps` runs after the screen is drawn: `page` is Playwright's, `top()` the frame of the screen on top.
// Needs the bench running (node grow-web/dev/serve.mjs) and Chrome. Set PLAYWRIGHT to playwright-core's folder.
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright-core');

(async () => {
  const [listFile, outDir] = process.argv.slice(2);
  const list = JSON.parse(fs.readFileSync(listFile, 'utf8'));
  fs.mkdirSync(outDir, { recursive: true });
  const base = process.env.BENCH || 'http://localhost:5199';
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let failed = 0;
  try {
    for (const shot of list) {
      const w = shot.w || 393, h = shot.h || 852;
      const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e.message || e)));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      const q = new URLSearchParams({ fx: shot.fx || '', route: shot.route || '', params: JSON.stringify(shot.params || {}), chrome: shot.chrome || 'shot', w: String(w), h: String(h) });
      if (shot.ts) q.set('ts', String(shot.ts));
      q.set('reduce', '1');
      try {
        await page.goto(`${base}/?${q}`);
        await page.waitForFunction(() => window.__growReady > 0, null, { timeout: 15000 });
        const top = () => page.frames()[page.frames().length - 1];
        await page.waitForTimeout(shot.wait ?? 350);
        if (shot.steps) await eval(`(${shot.steps})`)(page, top);
        if (shot.steps) await page.waitForTimeout(shot.wait ?? 350);
        await page.evaluate(() => document.fonts && document.fonts.ready);
        const file = path.join(outDir, `${shot.name}.png`);
        if (shot.full) {
          // The whole of the screen on top, however long: the frame is grown to its scroller's content.
          const extra = await top().evaluate(() => { const s = document.querySelector('.g-pane.is-on .g-scroll') || document.querySelector('.g-scroll'); return s ? Math.max(0, s.scrollHeight - s.clientHeight) : 0; });
          if (extra > 0) {
            await page.setViewportSize({ width: w, height: h + extra });
            await page.evaluate((grow) => { const p = document.getElementById('phone'); p.style.height = (p.offsetHeight + grow) + 'px'; for (const f of p.querySelectorAll('iframe')) f.style.height = (f.offsetHeight + grow) + 'px'; }, extra);
            await page.waitForTimeout(200);
          }
        }
        await page.locator('#phone').screenshot({ path: file });
        console.log(`${errors.length ? 'ERR ' : 'ok  '} ${shot.name}${errors.length ? ' — ' + errors.slice(0, 2).join(' | ') : ''}`);
        if (errors.length) failed += 1;
      } catch (error) {
        failed += 1;
        console.log(`FAIL ${shot.name} — ${String(error.message || error).split('\n')[0]}${errors.length ? ' | ' + errors[0] : ''}`);
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
  process.exit(failed ? 1 : 0);
})();
