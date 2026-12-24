// 하나씩 보기 카드 화질 (2026-12-02): 카드 폭 × 화면 배율이 400 을 넘으면 1000 WebP(/media/slices-m/) — 지금 제품 · 앞뒤 하나는 바로,
//   나머지는 작은 사본(400 JPEG)에서 큰 사본으로. 그리드 칸은 320 WebP 그대로. 합성 슬라이스(Pillow) · 크로미움 — 없으면 건너뛴다
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');

let pw = null;
try { pw = require('playwright'); } catch (_) {}
const launch = async () => { try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); } };
function startServer(t) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-review-server.cjs')], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, FIXTURE_SLICES: '1' } });
    t.after(() => child.kill('SIGTERM'));
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; const line = buf.split('\n').find((x) => x.startsWith('{"port"')); if (line) resolve(JSON.parse(line)); });
    child.on('exit', (c) => reject(new Error('fixture server exited ' + c)));
  });
}
const srcs = (pg, k) => pg.evaluate((k) => { const c = [...document.querySelectorAll('#dk .dk-cc')].find((x) => x.style.left && x._k === undefined && x.dataset.k === String(k)); return c ? [...c.querySelectorAll('.dk-si img')].map((im) => new URL(im.src).pathname) : null; }, k);

test('one-by-one cards use the 1000px WebP on 2x screens; neighbours swap in without a blank; grid stays 320 WebP', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser; try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  // 2배 화면 1440: 카드 ~520px × 2 = 1040 > 400 → 큰 사본
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const pg = await ctx.newPage(); pg.on('pageerror', (e) => errors.push(e.message));
  const kinds = new Map();
  pg.on('response', (r) => { const m = /\/media\/(slices(?:-[ptm])?)\//.exec(r.url()); if (m) kinds.set(m[1], (kinds.get(m[1]) || 0) + 1); });
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await pg.waitForSelector('#rv .rv-it img', { state: 'attached' });
  const tile = await pg.locator('.rv-it').first().locator('img').first().getAttribute('src');
  assert.match(tile, /^\/media\/slices-p\//, 'larger card (2026-12-24): 400 wide copy on a 2x screen, never the 1000 one');
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=2`);
  await pg.waitForSelector('#dk .dk-cc.dk-on .dk-si img');
  const card = (n) => pg.evaluate((n) => { const cs = [...document.querySelectorAll('#dk .dk-track > .dk-cc')].sort((a, b) => parseFloat(a.style.left) - parseFloat(b.style.left)); return cs[n] ? [...cs[n].querySelectorAll('.dk-si img')].map((im) => new URL(im.src).pathname.split('/')[2]) : null; }, n);
  // 지금(0) · 다음(1)은 처음부터 큰 사본, 그다음(2)은 작은 사본
  assert.deepEqual([...new Set(await card(0))], ['slices-m']);
  assert.deepEqual([...new Set(await card(1))], ['slices-m']);
  assert.deepEqual([...new Set(await card(2))], ['slices-p']);
  const nat = await pg.evaluate(() => new Promise((ok) => { const im = document.querySelector('#dk .dk-cc.dk-on .dk-si img'); const f = () => ok(im.naturalWidth); im.complete ? f() : im.addEventListener('load', f, { once: true }); }));
  assert.equal(nat, 1000);
  // 넘기면 그다음 카드가 큰 사본으로 (다 받은 뒤 바꿈 — 바뀌는 동안 그림이 비지 않는다)
  const blanks = await pg.evaluate(() => { window.__blank = 0; const obs = new MutationObserver(() => { for (const im of document.querySelectorAll('#dk .dk-cc .dk-si img')) if (!im.complete || !im.naturalWidth) window.__blank++; }); obs.observe(document.getElementById('dk'), { attributes: true, subtree: true, attributeFilter: ['src'] }); return 0; });
  await pg.keyboard.press('ArrowRight');
  await pg.waitForFunction(() => /row=3/.test(location.search));
  await pg.waitForFunction(() => { const cs = [...document.querySelectorAll('#dk .dk-track > .dk-cc')].sort((a, b) => parseFloat(a.style.left) - parseFloat(b.style.left)); return cs[2] && [...cs[2].querySelectorAll('.dk-si img')].every((im) => im.src.includes('/slices-m/')); }, null, { timeout: 15000 });
  assert.equal(await pg.evaluate(() => window.__blank), blanks, 'no image went blank while swapping');
  // 주석 모드는 큰 사본 위에
  await pg.click('.dk-bar [data-a="changes"]');
  await pg.waitForSelector('#dk .dk-cc.dk-on .an-layer.an-edit');
  assert.ok(await pg.evaluate(() => [...document.querySelectorAll('#dk .dk-cc.dk-on .dk-si img')].every((im) => im.src.includes('/slices-m/'))));
  await pg.click('[data-n="cancel"]');
  assert.ok(kinds.get('slices-m') > 0 && kinds.get('slices-p') > 0);
  // 1배 좁은 화면: 카드 폭 × 1 ≤ 400 → 작은 사본 그대로 (괜히 큰 것을 받지 않게)
  const small = await browser.newContext({ viewport: { width: 420, height: 860 }, deviceScaleFactor: 1 });
  const sp = await small.newPage(); sp.on('pageerror', (e) => errors.push(e.message));
  await sp.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=2`);
  await sp.waitForSelector('#dk .dk-cc.dk-on .dk-si img');
  assert.ok(await sp.evaluate(() => [...document.querySelectorAll('#dk .dk-cc .dk-si img')].every((im) => im.src.includes('/slices-p/'))));
  // 큰 사본 응답: WebP · 폭 1000
  const r = await fetch(base + (await pg.evaluate(() => new URL(document.querySelector('#dk .dk-cc.dk-on .dk-si img').src).pathname)));
  assert.equal(r.headers.get('content-type'), 'image/webp');
  assert.deepEqual(errors, []);
});
