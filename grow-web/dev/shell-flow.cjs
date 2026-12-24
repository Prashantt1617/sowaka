// What the app's shell can ask of the page, in the bench: a part of the tab picked from outside ('go'),
// and the page handing the tab back to the app's own Grow for a company without feedback from all round.
//   PLAYWRIGHT=<playwright-core> node grow-web/dev/shell-flow.cjs      (needs the bench: node grow-web/dev/serve.mjs)
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright-core');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let bad = 0; const check = (name, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!ok) bad++; };
  try {
    const context = await browser.newContext({ viewport: { width: 393, height: 852 } });
    const open = async (fx, extra) => {
      const page = await context.newPage(); const errors = [];
      page.on('pageerror', (e) => errors.push(String(e.message || e)));
      const q = new URLSearchParams(Object.assign({ fx, route: '', params: '{}', chrome: 'shot', w: '393', h: '852', reduce: '1' }, extra || {}));
      await page.goto('http://localhost:5199/?' + q);
      return { page, errors };
    };
    {
      const { page, errors } = await open('give-open');
      await page.waitForFunction(() => window.__growReady > 0); await page.waitForTimeout(400);
      const top = () => page.frames()[page.frames().length - 1];
      const on = () => top().locator('.g-section.is-on').innerText();
      check('opens on Received', (await on()).startsWith('Received'));
      await top().evaluate(() => window.onSowakaGrow({ kind: 'go', section: 'goals' })); await page.waitForTimeout(200);
      check('"go" shows Goals', (await on()).startsWith('Goals'), await on());
      await top().evaluate(() => window.onSowakaGrow({ kind: 'go', section: 'give' })); await page.waitForTimeout(200);
      check('"go" shows Give', (await on()).startsWith('Give'));
      await top().evaluate(() => window.onSowakaGrow({ kind: 'go', section: 'nowhere' })); await page.waitForTimeout(200);
      check('an unknown part changes nothing', (await on()).startsWith('Give'));
      const kept = await top().evaluate(async () => { await G.store.set('draft.x', { a: 1 }); const v = await G.store.get('draft.x'); await G.store.set('draft.x', null); return [v, await G.store.get('draft.x')]; });
      check('the page keeps and reads back a draft', JSON.stringify(kept) === '[{"a":1},null]', JSON.stringify(kept));
      check('no page errors', errors.length === 0, errors.join(' | '));
      await page.close();
    }
    {
      const { page, errors } = await open('shell-no-360');
      await page.waitForTimeout(900);
      const frame = page.frames()[page.frames().length - 1];
      check('without feedback from all round the page asks for the app’s own Grow', await frame.evaluate(() => window.__askedNative === true));
      check('and draws no tab of its own', (await frame.locator('.g-section').count()) === 0);
      check('no page errors', errors.length === 0, errors.join(' | '));
    }
  } finally { await browser.close(); }
  process.exit(bad ? 1 : 0);
})();
