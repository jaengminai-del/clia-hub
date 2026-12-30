// Shopee 이미지 한도로 잘리는 자리 표시 (2026-12-23) — 진짜 server.js(계정 꺼짐) + 크로미움. 벌크 API · 그림 응답만 합성.
//   카드가 잘리는 자리로 가고, 굵은 선 아래에 안내 띠와 엑셀에 안 들어가는 장이 흐리게 보인다. 주석 · 문제 자리 기준(.ck-imgs)은 들어가는 장만.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
let pw = null;
try { pw = require('playwright'); } catch (_) {}
const launch = async () => { try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); } };
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

test('Shopee image limit: the card shows where the Excel stops and what is cut', { skip: !pw && 'playwright not installed', timeout: 60000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-bulk-cut-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: tmp, env: { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, PORT: String(port), NODE_ENV: 'test', PYTHON_DOTENV_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (b) => { log += b; }); child.stderr.on('data', (b) => { log += b; });
  t.after(() => child.kill('SIGKILL'));
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) assert.fail('server exited: ' + log.slice(-2000));
    try { if ((await fetch(base + '/api/health')).ok) break; } catch (_) {}
    if (i > 300) assert.fail('server did not start: ' + log.slice(-2000));
    await new Promise((r) => setTimeout(r, 100));
  }
  const browser = await launch();
  t.after(() => browser.close());

  const JOB = 'aaaaaaaaaaaaaaaa', H = (c) => c.repeat(20);
  const urls = (h, n) => Array.from({ length: n }, (_, k) => `https://clia.lge-d2c.com/media/slices/${h}/slice-${String(k + 1).padStart(2, '0')}.jpg`);
  const item = (row, model, imgs, n12) => ({ row, slug: 's' + row, url: `https://www.lg.com/th/x/${model}/`, model, status: 'ok', ai: [{ k: 'img', ok: true }, { k: 'n12', ok: !(n12.all > n12.used), cut: n12.all > n12.used, ...n12 }], imgs, images: imgs.length, dv: 'HS', grp: 'Washer', check: null });
  const odd = urls(H('c'), 12); odd[11] = odd[11].replace('slice-12', 'slice-14');
  const items = [item(1, 'CUT15', urls(H('a'), 12), { used: 12, all: 15 }), item(2, 'WHOLE', urls(H('b'), 5), { used: 5, all: 5 }), item(3, 'ODD', odd, { used: 12, all: 15 })];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const asked = new Set();
  await ctx.route('**/media/slices*/**', (r) => {
    const u = r.request().url(); asked.add(u.replace(/^.*\/slices[^/]*\//, ''));
    if (/a{20}\/slice-15/.test(u)) return r.fulfill({ status: 404, body: '' });   // 한 장은 못 받는다
    return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1200"><rect width="1000" height="1200" fill="#9bc"/></svg>' });
  });
  await ctx.route('**/api/v1/bulk/**', (r) => {
    const u = new URL(r.request().url()), json = (o) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
    if (u.pathname.endsWith('/jobs/' + JOB)) return json({ id: JOB, v: 1, status: 'ready', phase: 'done', channel: 'shopee', country: 'th', upload: 'bbbbbbbbbbbbbbbb', total: 3, done: 3, ok: 3, failed: 0, pct: 100, check: {}, skus: [], items });
    if (u.pathname.endsWith('/texts')) return json({ rows: {} });
    return json({});
  });
  const errors = [], p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message));
  const open = async (row) => { await p.goto(`${base}/bulk/?check=1&lang=en&channel=shopee&job=${JOB}&step=review&view=one&row=${row}`); await p.waitForSelector('#dk .dk-cc.dk-on .dk-si'); };
  const on = '#dk .dk-cc.dk-on ';

  await open(1);
  // 카드가 잘리는 자리로 내려가 있다: 안내 띠가 카드 안에 보인다
  await p.waitForFunction((s) => { const h = document.querySelector(s + '.ck-cut-h'), sc = document.querySelector(s + '.dk-sc'); if (!h) return false; const a = h.getBoundingClientRect(), b = sc.getBoundingClientRect(); return sc.scrollTop > 0 && a.top > b.top && a.bottom < b.bottom; }, on, { timeout: 10000 });
  assert.equal(await p.textContent(on + '.ck-cut-h'), 'Not in Excel from here · 3 images');
  assert.equal(await p.locator(on + '.dk-bad.gone.dk-cur').count(), 1, 'the thick line marks the cut');
  const g = await p.evaluate((s) => { const q = (x) => document.querySelector(s + x).getBoundingClientRect(); return { line: q('.dk-bad.gone').top, last: q('.dk-si:last-child').bottom, band: q('.ck-cut-h').top }; }, on);
  assert.ok(Math.abs(g.line - g.last) < 4 && Math.abs(g.band - g.last) < 4, JSON.stringify(g));
  assert.match(await p.textContent('#dkCmp'), /cut to fit Shopee limits[\s\S]*Shopee only shows the first 12 images/);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
  // 엑셀에 들어가는 장의 기준은 그대로 12장 · 못 받은 그림은 빠지고 띠는 남는다
  assert.equal(await p.locator(on + '.ck-imgs img').count(), 12);
  await p.evaluate((s) => { const sc = document.querySelector(s + '.dk-sc'); sc.scrollTop = sc.scrollHeight; }, on);
  await p.waitForFunction((s) => document.querySelectorAll(s + '.ck-cut img').length === 2, on, { timeout: 10000 });
  assert.deepEqual([13, 14, 15].map((n) => asked.has(`${H('a')}/slice-${n}.jpg`)), [true, true, true]);

  // 잘리지 않은 제품 · 이름이 차례가 아닌 묶음(어느 장이 빠졌는지 모름)에는 그리지 않는다
  await open(2); assert.equal(await p.locator(on + '.ck-cut').count(), 0); assert.equal(await p.locator(on + '.dk-bad').count(), 0);
  await open(3); assert.equal(await p.locator(on + '.ck-cut').count(), 0);
  assert.deepEqual(errors, []);
});
