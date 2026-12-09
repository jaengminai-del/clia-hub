// PDP Clinic 기준 엑셀 고르기 (2026-12-09 장혁: 테스트로 벌크에 올린 엑셀이 실수로 기준이 된다)
//   Manage Excel 에서 고른 엑셀이 그 마켓 · 나라의 기준 — 뒤에 새 엑셀을 올려도 고른 것이 기준 (숫자 · 상세 PDP · Fix with CLIA · 기준일).
//   고르지 않으면 예전처럼 가장 최근 엑셀. 합성 엑셀만 — 버킷 · 마켓 · LG.com 에 닿지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-main-'));
process.env.ARCHIVE_DIR = ROOT;
process.env.ARCHIVE_IMG_CHECK = '0';
process.env.ARCHIVE_IMG_SHARP = '0';
process.on('exit', () => fs.rmSync(ROOT, { recursive: true, force: true }));
const store = require('../crawl-store');
const crawler = require('../crawler-routes');
const archive = require('../archive');
const fx = require('./fixtures/market-xlsx.cjs');

let pw = null;
try { pw = require('playwright'); } catch (_) {}
const launch = async () => { try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); } };

const fetchReal = global.fetch;
function isolate(t) {
  t.mock.method(store, 'enabled', () => false);
  t.mock.method(store, 'whenPulled', async () => true);
  t.mock.method(global, 'fetch', async (u, o) => {
    if (/^http:\/\/127\.0\.0\.1/.test(String(u))) return fetchReal(u, o);
    throw new Error('no network: ' + u);
  });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-main-out-'));
  const old = crawler.OUT_DIR; crawler.OUT_DIR = out;
  t.after(() => { crawler.OUT_DIR = old; fs.rmSync(out, { recursive: true, force: true }); });
}
async function serve(t) {
  const express = require('express');
  const app = express();
  app.use(archive.router);
  app.use(express.static(path.join(__dirname, '..')));
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => { server.close(r); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (name, buf, cc) => (await fetchReal(`${base}/api/v1/archive/upload?name=${encodeURIComponent(name)}&country=${cc}&market=shopee`, { method: 'POST', body: buf })).json();
  const json = async (u, body) => { const r = await fetchReal(base + u, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}); return { http: r.status, ...(await r.json()) }; };
  return { base, post, json };
}

const LONG = 'LG OLED evo brings self-lit pixels that switch off completely for perfect black and infinite contrast, tuned by the AI Processor.';
const rows = (base, n, tag) => Array.from({ length: n }, (_, i) => [base + i, `LG สินค้า ${i}`, `${LONG} ${tag} (${i})`, `MODEL${i}A`, 'Live']);
// 진짜 엑셀(4개, 12/1) → 테스트 엑셀(2개, 12/2 — 첫 상품 설명이 다름) → 또 테스트 엑셀(1개, 12/3)
const REAL = 'mass_update_sales_info_20261201100000.xlsx', TEST1 = 'mass_update_sales_info_20261202100000.xlsx', TEST2 = 'mass_update_sales_info_20261203100000.xlsx';

test('main Excel: picked upload stays the base after newer uploads; unpick goes back to the latest', { timeout: 120000 }, async (t) => {
  isolate(t);
  const { post, json } = await serve(t);
  const C = 'th', P0 = 8810000001;
  assert.equal((await post(REAL, await fx.shopeeRows(rows(P0, 4, 'real')), C)).status, 'recorded');
  assert.equal((await post(TEST1, await fx.shopeeRows(rows(P0, 2, 'test')), C)).status, 'recorded');
  const sum = () => json(`/api/v1/archive/summary?market=shopee&country=${C}&status=all`);
  const clinicText = async (pid) => (await json(`/api/v1/archive/item?market=shopee&country=${C}&pid=${pid}`)).clinic.pdp.filter((b) => b.t === 'text').map((b) => b.v).join('\n');

  // 고르기 전: 가장 최근(테스트) 엑셀이 기준
  let s = await sum();
  assert.equal(s.total, 2);
  assert.equal(s.mainPinned, false);
  assert.match(await clinicText(P0), /test/);
  const real = s.uploads.find((u) => u.fileName === REAL), test1 = s.uploads.find((u) => u.fileName === TEST1);
  assert.equal(test1.main, true, 'latest is the main when nothing is picked');
  assert.equal(real.main, false);

  // 진짜 엑셀을 기준으로
  const r = await json('/api/v1/archive/main', { market: 'shopee', country: C, upload: real.upload });
  assert.equal(r.http, 200);
  assert.equal(r.upload, real.upload);
  s = await sum();
  assert.equal(s.total, 4);
  assert.equal(s.mainPinned, true);
  assert.equal(s.uploads.find((u) => u.upload === real.upload).main, true);
  assert.equal(s.uploads.filter((u) => u.main).length, 1);
  assert.equal(String(s.dataAt).slice(0, 10), '2026-12-01');
  assert.match(await clinicText(P0), /real/, 'detail PDP comes from the picked Excel');
  assert.doesNotMatch(await clinicText(P0), /test/);

  // 뒤에 또 테스트 엑셀을 올려도 기준은 그대로
  assert.equal((await post(TEST2, await fx.shopeeRows(rows(P0, 1, 'again')), C)).status, 'recorded');
  s = await sum();
  assert.equal(s.total, 4);
  assert.equal(s.uploads.find((u) => u.upload === real.upload).main, true);
  assert.match(await clinicText(P0), /real/);
  const lst = await json(`/api/v1/archive/list?market=shopee&country=${C}&status=all`);
  assert.equal(lst.total, 4);
  // Fix with CLIA 도 고른 엑셀 파일로
  const fix = await json('/api/v1/archive/clinic', { market: 'shopee', country: C, pids: [String(P0 + 3)] });
  assert.equal(fix.fileName, REAL);
  assert.equal(fix.inFile, 1);

  // 틀린 값은 막는다 (다른 나라 · 없는 업로드 · 모양이 틀린 id)
  assert.equal((await json('/api/v1/archive/main', { market: 'shopee', country: 'sg', upload: real.upload })).http, 404);
  assert.equal((await json('/api/v1/archive/main', { market: 'shopee', country: C, upload: 'f'.repeat(16) })).http, 404);
  assert.equal((await json('/api/v1/archive/main', { market: 'shopee', country: C, upload: 'nope' })).http, 400);

  // 고른 것 풀기 → 다시 가장 최근 엑셀
  assert.equal((await json('/api/v1/archive/main', { market: 'shopee', country: C, upload: null })).http, 200);
  s = await sum();
  assert.equal(s.total, 1);
  assert.equal(s.mainPinned, false);
  assert.equal(s.uploads.find((u) => u.fileName === TEST2).main, true);
  assert.match(await clinicText(P0), /again/);
});

test('Manage Excel: "Use as main" on an older upload, Main badge, Use latest — en and ko', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  isolate(t);
  const { base, post } = await serve(t);
  const C = 'sg', P0 = 8820000001;
  const sg = (n, tag) => rows(P0, n, tag).map((r, i) => [r[0], `LG item ${i}`, r[2], r[3], r[4]]);
  assert.equal((await post(REAL, await fx.shopeeRows(sg(4, 'real')), C)).status, 'recorded');
  assert.equal((await post(TEST1, await fx.shopeeRows(sg(2, 'test')), C)).status, 'recorded');
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/archive/?lang=en&country=${C}&market=shopee#excel`);
  await pg.waitForSelector('#ups tbody tr');
  const row = (name) => pg.locator('#ups tbody tr', { hasText: name });
  // 고르기 전: 최신 줄에 Main (Latest) · 다른 줄에 Use as main
  assert.equal(await row(TEST1).locator('.mn').textContent(), 'Main · latest');
  assert.equal(await row(REAL).locator('button.pin').textContent(), 'Use as main');
  assert.equal(await row(TEST1).locator('button.pin').count(), 0);
  await row(REAL).locator('button.pin').click();
  await pg.waitForFunction(() => /Main/.test([...document.querySelectorAll('#ups tbody tr')].find((x) => /20261201/.test(x.textContent))?.querySelector('.mn')?.textContent || ''));
  assert.equal(await row(REAL).locator('.mn').textContent(), 'Main');
  assert.equal(await row(TEST1).locator('.mn').count(), 0);
  assert.equal(await row(TEST1).locator('button.pin').textContent(), 'Use as main');
  assert.equal(await pg.locator('#xlSt .xs[data-k="regd"] b').textContent(), '4', 'numbers follow the picked Excel');
  assert.equal(await pg.locator('#xlMain button').textContent(), 'Use latest');
  // 다시 들어와도 그대로 (서버에 저장)
  await pg.reload(); await pg.waitForSelector('#ups tbody tr');
  assert.equal(await row(REAL).locator('.mn').textContent(), 'Main');
  // 최신으로 되돌리기
  await pg.click('#xlMain button');
  await pg.waitForFunction(() => document.querySelector('#xlSt .xs[data-k="regd"] b')?.textContent === '2');
  assert.equal(await row(TEST1).locator('.mn').textContent(), 'Main · latest');
  assert.equal(await pg.locator('#xlMain button').count(), 0);
  // ko
  await pg.goto(`${base}/archive/?lang=ko&country=${C}&market=shopee#excel`);
  await pg.waitForSelector('#ups tbody tr');
  assert.equal(await row(TEST1).locator('.mn').textContent(), '기준 · 최신');
  assert.equal(await row(REAL).locator('button.pin').textContent(), '기준으로');
  assert.deepEqual(errors, []);
});
