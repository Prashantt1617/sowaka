const { chromium } = require(process.env.PLAYWRIGHT);
const out = process.argv[2];
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let bad = 0; const check = (name, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!ok) bad++; };
  try {
    const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2 });
    const page = await context.newPage(); const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message || e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const q = new URLSearchParams({ fx: 'person-both', route: 'person', params: JSON.stringify({ userId: 'aarav', name: 'Aarav Sharma', initials: 'AS', role: 'Product designer' }), chrome: 'shot', w: '393', h: '852', reduce: '1' });
    await page.goto('http://localhost:5199/?' + q);
    await page.waitForFunction(() => window.__growReady > 0); await page.waitForTimeout(500);
    const top = () => page.frames()[page.frames().length - 1];
    const calls = () => page.evaluate(() => window.__growCalls.map((c) => c.method + ' ' + c.path));
    const depth = () => page.evaluate(() => window.__growStack.length);
    const d0 = await depth();
    check('opens on Feedback', await top().locator('.rc-tab.is-on').innerText() === 'Feedback');
    check('one read of the person', (await calls()).join() === 'GET /grow/people/aarav', (await calls()).join(' | '));
    await page.screenshot({ path: out + '/1-feedback.png' });
    await top().locator('.rc-tab').nth(1).click(); await page.waitForTimeout(500);
    check('Goals shows in place (no new screen)', await depth() === d0, 'depth ' + (await depth()));
    check('Goals tab is on', (await top().locator('.gl-tabs-tab[aria-selected="true"]').innerText()).startsWith('Goals'));
    check('goals were read', (await calls()).includes('GET /grow/people/aarav/goals'), (await calls()).join(' | '));
    await page.screenshot({ path: out + '/2-goals.png' });
    const before = (await calls()).length;
    await top().locator('.gl-tabs-tab').first().click(); await page.waitForTimeout(500);
    check('Feedback again, in place', await depth() === d0 && await top().locator('.rc-tab.is-on').innerText() === 'Feedback');
    check('what is to do read again on return', (await calls()).slice(before).join() === 'GET /grow/people/aarav', (await calls()).slice(before).join(' | '));
    await page.screenshot({ path: out + '/3-feedback-again.png' });
    await top().locator('.rc-tab').nth(1).click(); await page.waitForTimeout(400);
    check('Goals a second time', (await top().locator('.gl-tabs-tab[aria-selected="true"]').count()) === 1);
    // the "Review" to-do on Feedback also lands on Goals
    await top().locator('.gl-tabs-tab').first().click(); await page.waitForTimeout(400);
    const review = top().locator('.rc-todo button, .rc-todo .rc-text-button', { hasText: 'Review' });
    if (await review.count()) { await review.first().click(); await page.waitForTimeout(400); check('"Review" to-do opens Goals in place', await depth() === d0 && (await top().locator('.gl-tabs-tab[aria-selected="true"]').count()) === 1); }
    else check('"Review" to-do present', false);
    // the bar's back arrow, from Goals, leaves the person in one press
    await top().locator('.g-bar button').first().click(); await page.waitForTimeout(500);
    check('back from Goals leaves the person in one press', await depth() === d0 - 1, 'depth ' + (await depth()) + ' from ' + d0);
    check('no page errors', errors.length === 0, errors.join(' | '));
  } finally { await browser.close(); }
  process.exit(bad ? 1 : 0);
})();
