// PDP Clinic 기준 숫자 (2026-12-09 장혁 · LG전자 3P 주간회의): 기준 시점 · Live · 제외 · 개선 대상 · 다시 Live
//   제외 SKU = 사람이 지정 (현지 자체 제작 · OBS/유통 전용 · 기타) — 묶음 · 개선 대상 · Fix with CLIA 에서 빠진다. 엑셀로 여럿을 한 번에.
//   다시 Live = 바로 앞 기준 엑셀에서 Not live 였는데 지금 기준에서 Live.
//   합성 엑셀만 — 버킷 · 마켓 · LG.com 에 닿지 않는다 (버킷 변수가 있어도 crawl-store 가 쓰지 않게 env 를 비운다).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

for (const k of Object.keys(process.env)) if (/^(CLIA_BUCKET|BUCKET|ACCESS_KEY_ID|SECRET_ACCESS_KEY|ENDPOINT|REGION|AWS_|S3_)/.test(k)) delete process.env[k];
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-base-'));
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
  assert.equal(store.enabled(), false, 'no bucket in tests');
  t.mock.method(store, 'whenPulled', async () => true);
  t.mock.method(global, 'fetch', async (u, o) => {
    if (/^http:\/\/127\.0\.0\.1/.test(String(u))) return fetchReal(u, o);
    throw new Error('no network: ' + u);
  });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-base-out-'));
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

const LONG = 'LG OLED evo brings self-lit pixels that switch off completely for perfect black and infinite contrast, tuned by the AI Processor for every scene you watch, while webOS keeps streaming, sports and games one click away for the family.';
const IMG = (p, n) => Array.from({ length: n }, (_, k) => fx.SHOPEE_IMG(`b${p}x${k}`)).join('\n');
// 진단: fix = 설명 없음 · 테스트 문구 + 이미지 2장 / review = 이미지 5장 / good = 이미지 9장 + 긴 글
const DESC = { fix: () => '', test: (p) => `Test ${p}\n${IMG(p, 2)}`, review: (p) => `${LONG}\n${IMG(p, 5)}`, good: (p) => `${LONG}\n${IMG(p, 9)}` };
let NAME = (pid) => `LG สินค้า ${pid}`;
const row = (pid, kind, st) => [pid, NAME(pid), DESC[kind](pid), `MODEL${pid % 1000}A`, st];
const PREV = 'mass_update_sales_info_20261120100000.xlsx', MAIN = 'mass_update_sales_info_20261201100000.xlsx';
// P+0 fix · P+1 review · P+2 good · P+3 test(fix) · P+4 good(다시 Live) · P+5 good(Not live 그대로) · P+6 fix(새 상품)
async function seed(post, C, P, [pf, mf] = [PREV, MAIN]) {
  const prev = [row(P, 'fix', 'Live'), row(P + 1, 'review', 'Live'), row(P + 2, 'good', 'Live'), row(P + 3, 'test', 'Live'), row(P + 4, 'good', 'Inactive'), row(P + 5, 'good', 'Inactive')];
  assert.equal((await post(pf, await fx.shopeeRows(prev), C)).status, 'recorded');
  const cur = [row(P, 'fix', 'Live'), row(P + 1, 'review', 'Live'), row(P + 2, 'good', 'Live'), row(P + 3, 'test', 'Live'), row(P + 4, 'good', 'Live'), row(P + 5, 'good', 'Inactive'), row(P + 6, 'fix', 'Live')];
  assert.equal((await post(mf, await fx.shopeeRows(cur), C)).status, 'recorded');
}

test('base numbers: as-of date, Live, excluded, to improve, live again; excluded SKUs leave groups and Fix with CLIA', { timeout: 120000 }, async (t) => {
  isolate(t);
  const { post, json } = await serve(t);
  const C = 'th', P = 8830000001, S = (i) => String(P + i);
  await seed(post, C, P);
  const sum = () => json(`/api/v1/archive/summary?market=shopee&country=${C}&status=live`);
  const ids = async (q) => (await json(`/api/v1/archive/list?market=shopee&country=${C}&status=live&ids=1&${q}`)).ids.sort();

  let s = await sum();
  assert.deepEqual(s.base, { at: '2026-12-01T10:00:00', by: 'status-column', skus: 7, live: 6, excluded: 0, target: 4, again: 1, skipAll: 0 });
  assert.equal(s.groups.fix + s.groups.review, s.base.target);
  assert.deepEqual(await ids('again=1'), [S(4)], 'Not live in the 11/20 Excel, Live in the 12/01 Excel');
  const four = (await json(`/api/v1/archive/list?market=shopee&country=${C}&status=live&again=1`)).items[0];
  assert.equal(four.again, true);
  assert.equal((await json(`/api/v1/archive/item?market=shopee&country=${C}&pid=${S(4)}`)).again, true);

  // 제외: P+0 · P+3 (현지 자체 제작)
  const ex = await json('/api/v1/archive/exclude', { market: 'shopee', country: C, pids: [S(0), S(3)], why: 'local' });
  assert.deepEqual([ex.http, ex.changed, ex.total], [200, 2, 2]);
  s = await sum();
  assert.equal(s.base.live, 6, 'Live stays Live');
  assert.equal(s.base.excluded, 2);
  assert.equal(s.base.target, 2);
  assert.equal(s.groups.fix, 1);
  assert.equal(s.total, 4);
  assert.deepEqual(await ids('group=fix'), [S(6)]);
  assert.deepEqual(await ids('group=excluded'), [S(0), S(3)]);
  const exItems = (await json(`/api/v1/archive/list?market=shopee&country=${C}&status=live&group=excluded`)).items;
  assert.deepEqual(exItems.map((x) => x.skip), ['local', 'local']);
  assert.equal((await json(`/api/v1/archive/item?market=shopee&country=${C}&pid=${S(0)}`)).skip, 'local');
  // Fix with CLIA 는 제외 SKU 를 넘기지 않는다
  const fix = await json('/api/v1/archive/clinic', { market: 'shopee', country: C, pids: [S(0), S(6)] });
  assert.deepEqual([fix.inFile, fix.excluded], [1, 1]);
  // 해제 · 이유 바꾸기 · 틀린 값
  assert.equal((await json('/api/v1/archive/exclude', { market: 'shopee', country: C, pids: [S(3)], why: null })).total, 1);
  assert.equal((await sum()).base.target, 3);
  assert.equal((await json('/api/v1/archive/exclude', { market: 'shopee', country: C, pids: [S(0)], why: 'obs' })).changed, 1);
  assert.equal((await json('/api/v1/archive/exclude', { market: 'shopee', country: C, pids: [S(0)], why: 'nope' })).http, 400);
  assert.equal((await json('/api/v1/archive/exclude', { market: 'shopee', country: 'xx1', pids: [S(0)], why: 'obs' })).http, 400);
  const list = await json(`/api/v1/archive/excluded?market=shopee&country=${C}`);
  assert.deepEqual(list.items.map((x) => [x.pid, x.why, x.status]), [[S(0), 'obs', 'live']]);
  // 다른 나라에는 없다
  assert.deepEqual((await json('/api/v1/archive/excluded?market=shopee&country=sg')).items, []);

  // 기준 엑셀을 앞 엑셀로 고르면 그 앞 기준이 없다 → 다시 Live 0
  const prevUp = s.uploads.find((u) => u.fileName === PREV).upload;
  assert.equal((await json('/api/v1/archive/main', { market: 'shopee', country: C, upload: prevUp })).http, 200);
  s = await sum();
  assert.equal(s.base.again, 0);
  assert.equal(s.base.at, '2026-11-20T10:00:00');
  assert.equal(s.base.live, 4);
  assert.equal((await json('/api/v1/archive/main', { market: 'shopee', country: C, upload: null })).http, 200);
});

test('exclude from Excel: only product IDs recorded for that market · country; other numbers are skipped', { timeout: 120000 }, async (t) => {
  isolate(t);
  const { base, post, json } = await serve(t);
  const C = 'sg', P = 8840000001, S = (i) => String(P + i);
  NAME = (pid) => `LG item ${pid}`; t.after(() => { NAME = (pid) => `LG สินค้า ${pid}`; });
  await seed(post, C, P);
  const buf = await fx.sheet([['Product ID', 'Qty', 'Note'], [P + 1, 12, 'HSAD SG local'], [String(P + 2), 3, ''], [999999999, 1, 'not ours'], [P + 1, 12, 'dup']]);
  const up = async (q, b) => { const r = await fetchReal(`${base}/api/v1/archive/exclude/upload?${q}`, { method: 'POST', body: b }); return { http: r.status, ...(await r.json()) }; };
  const r = await up(`market=shopee&country=${C}&why=local&name=local.xlsx`, buf);
  assert.deepEqual([r.http, r.status, r.found, r.changed, r.total, r.unknown], [200, 'excluded', 2, 2, 2, 1]);
  assert.deepEqual((await json(`/api/v1/archive/list?market=shopee&country=${C}&status=live&group=excluded&ids=1`)).ids.sort(), [S(1), S(2)]);
  assert.equal((await up(`market=shopee&country=${C}&name=x.xlsx`, buf)).http, 400, 'reason required');
  assert.equal((await up(`market=shopee&country=${C}&why=obs&name=x.xlsx`, Buffer.from('not a zip'))).code, 'not_excel');
  assert.equal((await up(`market=shopee&country=${C}&why=obs&name=x.xlsx`, await fx.sheet([['ID'], [123456789]]))).code, 'no_rows');
});

test('PDP Clinic top: three numbers with the as-of date, live again, exclude in the viewer, excluded list in Manage Excel — en · ko', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  isolate(t);
  const { base, post } = await serve(t);
  const C = 'uk', P = 8850000001;
  NAME = (pid) => `LG item ${pid}`; t.after(() => { NAME = (pid) => `LG สินค้า ${pid}`; });
  await seed(post, C, P, ['mass_update_sales_info_20261122100000.xlsx', 'mass_update_sales_info_20261203100000.xlsx']);
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/archive/?lang=en&country=${C}&market=shopee`);
  await pg.waitForSelector('#all .nums3');
  const num = (k) => pg.locator(`#all [data-n="${k}"] b`).textContent();
  assert.deepEqual([await num('live'), await num('excluded'), await num('target')], ['6', '0', '4']);
  assert.equal(await pg.locator('#all [data-n="live"] i').textContent(), 'Live · Dec 3');
  assert.match(await pg.locator('#all .sub').textContent(), /7 SKUs/);
  assert.equal(await pg.locator('#again').textContent(), 'Live again 1');
  assert.equal(await pg.locator('#all .lbar').count(), 0, 'no live bar');
  // 다시 Live 만 보기
  await pg.click('#again');
  await pg.waitForFunction(() => document.querySelectorAll('#items .cd').length === 1);
  assert.match(await pg.locator('#items .cd .cm2').textContent(), /Live again/);
  await pg.click('#again');
  await pg.waitForFunction(() => document.querySelector('#again').getAttribute('aria-pressed') === 'false');

  // 한 장 보기에서 제외 (Needs fix 첫 장)
  await pg.click('[data-g="fix"]');
  await pg.waitForFunction(() => document.querySelectorAll('#items .cd').length === 3);
  await pg.locator('#items .cd').first().click();
  await pg.waitForSelector('#vwL select[data-x]');
  await pg.selectOption('#vwL select[data-x]', 'local');
  await pg.waitForFunction(() => /Local-made/.test(document.querySelector('#vwL .xr')?.textContent || ''));
  await pg.click('#vwX');
  await pg.waitForFunction(() => document.querySelector('#all [data-n="excluded"] b')?.textContent === '1');
  assert.equal(await num('target'), '3');
  // 제외 숫자를 누르면 제외한 것만 · 이유가 카드에
  await pg.click('#all [data-n="excluded"]');
  await pg.waitForFunction(() => document.querySelectorAll('#items .cd').length === 1);
  assert.match(await pg.locator('#items .cd .cm2').textContent(), /Local-made/);

  // Manage Excel: 제외 목록 · Include
  await pg.click('#xlBtn');
  await pg.waitForSelector('#skips tbody tr');
  assert.equal(await pg.locator('#skips tbody tr').count(), 1);
  assert.match(await pg.locator('#skips tbody tr').textContent(), /Local-made/);
  await pg.locator('#skips tbody tr button[data-inc]').click();
  await pg.waitForFunction(() => !document.querySelector('#skips tbody tr'));
  await pg.click('#xlX');
  await pg.waitForFunction(() => document.querySelector('#all [data-n="excluded"] b')?.textContent === '0');

  // ko
  await pg.goto(`${base}/archive/?lang=ko&country=${C}&market=shopee`);
  await pg.waitForSelector('#all .nums3');
  assert.equal(await pg.locator('#all [data-n="excluded"] i').textContent(), '제외');
  assert.equal(await pg.locator('#all [data-n="target"] i').textContent(), '개선 대상');
  assert.equal(await pg.locator('#again').textContent(), '다시 Live 1');
  assert.deepEqual(errors, []);
});
