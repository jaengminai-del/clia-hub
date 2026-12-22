// PDP Clinic: the check after an upload must end by itself (2026-12-22). It used to ask every 2 seconds forever when the summary failed.
//   No server and no network: the page is served from disk and every API answer is made here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
let pw = null;
try { pw = require('playwright'); } catch (_) {}
const launch = async () => { try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); } };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const EMPTY = { groups: {}, rail: {}, statuses: {}, uploads: [], uploadsN: 0, dataAt: null };

/** Upload one file; after that `answer(n)` gives the n-th summary answer as [status, body]. Returns how often it was asked. */
async function run(browser, answer, minutes) {
  const ctx = await browser.newContext(), page = await ctx.newPage(), st = { asked: 0, armed: false };
  await page.clock.install({ time: new Date('2026-12-22T00:00:00Z') });
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url()), json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (u.pathname === '/api/v1/archive/upload') return json(200, { status: 'recorded', fileName: 'a.xlsx', market: 'shopee', country: 'th', products: 1, live: 1, new: 1, changed: 0, same: 0, fixBefore: 0, fixAfter: 1, checking: true });
    if (u.pathname === '/api/v1/archive/summary') {
      if (!st.armed) return json(200, EMPTY);
      return json(...answer(++st.asked));
    }
    if (u.pathname === '/api/v1/archive/list') return json(200, { items: [], ids: [], total: 0, next: null });
    if (u.pathname === '/api/v1/auth/me') return json(200, { accounts: false });
    if (u.pathname.startsWith('/api/')) return json(200, {});
    const f = path.join(ROOT, u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname);
    if (u.hostname !== 'clia.test' || !fs.existsSync(f)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ status: 200, contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
  });
  await page.goto('http://clia.test/archive/?country=th&market=shopee');
  await page.setInputFiles('input[type=file]', { name: 'a.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
  await page.waitForSelector('#resFa', { state: 'attached' });
  await page.waitForFunction(() => document.getElementById('resBar').className === 'bar ind');
  st.armed = true;
  for (let s = 0; s < minutes * 60; s += 2) { await page.clock.runFor(2000); await page.evaluate(() => 0); }
  const out = { asked: st.asked, bar: await page.$eval('#resBar', (e) => e.className), fix: await page.$eval('#resFa', (e) => e.textContent) };
  await ctx.close();
  return out;
}

test('PDP Clinic check after an upload ends by itself', { skip: !pw }, async (t) => {
  const browser = await launch();
  t.after(() => browser.close());
  for (const code of [401, 403]) assert.deepEqual(await run(browser, () => [code, { error: 'no' }], 1), { asked: 1, bar: 'bar', fix: '1' }, String(code));
  const down = await run(browser, () => [500, { error: 'down' }], 8);
  assert.deepEqual([down.asked, down.bar], [10, 'bar']);
  // A short failure (a deploy) does not end it: the number still updates
  const back = await run(browser, (n) => (n < 4 ? [502, {}] : n === 4 ? [200, { ...EMPTY, checking: true }] : [200, { ...EMPTY, checking: false, groups: { fix: 7 } }]), 1);
  assert.deepEqual([back.bar, back.fix], ['bar', '7']);
  // A check that never finishes stops after 30 minutes
  const never = await run(browser, () => [200, { ...EMPTY, checking: true }], 32);
  assert.equal(never.bar, 'bar');
  assert.ok(never.asked > 600 && never.asked <= 900, String(never.asked));
});
