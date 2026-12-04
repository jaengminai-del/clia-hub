// PDP Clinic 숫자 = 그 마켓 · 나라의 최신 엑셀 한 장 (2026-12-04 장혁님) — 운영에서 본 일을 합성 데이터로 재현
//   운영 Shopee TH "Live 265" = 11/5 Live 목록 141 + 12/3 19:03 에 Shopee TH 로 기록된 Lazada 파일(247행 · active 124)
//   12/3 19:00 Shopee 파일의 3행 "Status (12/3/2026)" 칸(Active 175 · Inactive 463)은 예전 머리글 판정이 못 읽었다.
//   기대: 옮긴 뒤 Shopee TH Live 175 of 638 · Lazada TH Live 124 of 247. 상품 ID · 모델 · 이미지 주소는 꾸며낸 것 (회사 파일 아님).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-scope-'));
process.env.ARCHIVE_DIR = ROOT;
process.env.ARCHIVE_IMG_CHECK = '0';
process.env.ARCHIVE_IMG_SHARP = '0';
process.on('exit', () => fs.rmSync(ROOT, { recursive: true, force: true }));
const store = require('../crawl-store');
const crawler = require('../crawler-routes');
const archive = require('../archive');
const backfill = require('../scripts/archive-backfill');
const routes = require('../bulk-routes');
const xlsx = require('../bulk-xlsx');
const fx = require('./fixtures/market-xlsx.cjs');

const fetchReal = global.fetch;
function isolate(t) {
  t.mock.method(store, 'enabled', () => false);
  t.mock.method(store, 'whenPulled', async () => true);
  t.mock.method(global, 'fetch', async (u, o) => {
    if (/^http:\/\/127\.0\.0\.1/.test(String(u))) return fetchReal(u, o);
    throw new Error('no network: ' + u);
  });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-scope-out-'));
  const old = crawler.OUT_DIR; crawler.OUT_DIR = out;
  const bulk = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-scope-bulk-'));
  backfill.setLocalDir(bulk);
  t.after(() => { crawler.OUT_DIR = old; backfill.setLocalDir(null); fs.rmSync(out, { recursive: true, force: true }); fs.rmSync(bulk, { recursive: true, force: true }); });
}
const T = (s) => Date.parse(s);
const LONG = 'LG product story — self-lit pixels, AI processor and a design that fits every room. Built for years of daily use.';
const SIMG = (i, k) => `https://cf.shopee.co.th/file/th-11134207-7r98o-s${i}x${k}`;
const sDesc = (i) => `${LONG}\n${[1, 2, 3, 4, 5, 6, 7, 8].map((k) => SIMG(i, k)).join('\n')}`;
const lDesc = (i) => fx.lzArticle('LG', LONG, [1, 2, 3, 4, 5, 6, 7, 8].map((k) => `l${i}x${k}`));   // https://th-live-01.slatic.net/p/…

const SP = Array.from({ length: 638 }, (_, i) => 25000000000 + i);   // Shopee TH 상품 (12/3 파일)
const OLD_ONLY = Array.from({ length: 20 }, (_, i) => 25000009000 + i);   // 예전 파일에만 있던 Shopee 상품
const LP = Array.from({ length: 247 }, (_, i) => 4200000000 + i);   // Lazada 목록 (12/3) — 앞 107개는 Lazada TH 에 이미 있음
const LZ_EARLY = [...LP.slice(0, 107), ...Array.from({ length: 43 }, (_, i) => 4200009000 + i)];

const rec = async (upload, buf, fileName, uploadAt, market, country, extra = {}) => {
  const wb = await xlsx.load(buf), a = routes.analyze(wb, fileName);
  return archive.recordAll({ upload, buf, wb, analysis: a, rows: archive.rowsOf(a), fileName, uploadAt, market, country, ...extra });
};
// 12/3 19:00 Shopee 목록: Shopee 내보내기 머리글 2줄 + 3행 "Status (12/3/2026)" — 앞 175개 Active, 나머지 463개 Inactive
const shopeeDec3 = () => fx.sheet([
  ['et_title_product_id', 'et_title_product_name', 'et_title_product_description', 'et_title_parent_sku', ''],
  ['Product ID', 'Product Name', 'Product Description', 'Parent SKU', ''],
  ['', '', '', '', 'Status (12/3/2026)'],
  ...SP.map((p, i) => [p, `LG item ${i} สินค้า`, sDesc(i), `MDL${i % 40}A`, i < 175 ? 'Active' : 'Inactive'])], 'Template');
// 12/3 19:03 Lazada 목록: catId · Main Description(lzd-article, slatic.net) · Status (active 124) — 매핑용 "Shopee Item ID" 칸이 있다
const LZ_HEAD = [['catId', 'ItemId', 'name', 'description', 'SellerSku', '', 'status'], ['Category', 'Product ID', 'Product Name', 'Main Description', 'SellerSku', 'Shopee Item ID', 'Status']];
const lazadaDec3 = () => fx.sheet([...LZ_HEAD,
  ...LP.map((p, i) => [10003462, p, `LG item L${i}`, lDesc(i), `MDL${i % 40}A.ATH`, 25000000000 + i, i < 124 ? 'active' : 'inactive'])], 'Products');

test('latest Excel per market and country: Shopee TH 175 of 638, Lazada TH 124 of 247 after moving the Lazada file', { timeout: 180000 }, async (t) => {
  isolate(t);
  const sum = async (m, cc) => (await archive.summary({ market: m, country: cc, status: 'live' })).statuses;
  const liveOf = (st) => [st.live, st.live + st['not-live'] + st.unknown];

  // ── 운영과 같은 상태 만들기 ──
  // Shopee TH: 11/4 업로드(638 + 예전에만 있던 20, Status 칸 없음) → 11/5 Live 목록(141 Live)
  assert.equal((await rec('5a00000000000001', await fx.shopeeRows([...SP, ...OLD_ONLY].map((p, i) => [p, `LG item ${i} สินค้า`, sDesc(i), `MDL${i % 40}A`])),
    'mass_update_basic_info_20261104100000.xlsx', T('2026-11-04T03:00:00Z'), 'shopee', 'th')).status, 'recorded');
  assert.equal((await rec('5a00000000000002', await fx.liveList(SP.map((p, i) => [p, `MDL${i % 40}A`, `LG ${i}`, i < 141 ? 'Live' : ''])),
    'Shopee_LiveList_261105.xlsx', T('2026-11-05T03:00:00Z'), 'shopee', 'th')).status, 'status-list');
  // Lazada TH: 11/10 업로드 150개 (12/3 목록과 107개 겹침)
  assert.equal((await rec('5a00000000000003', await fx.lazadaRows(LZ_EARLY.map((p, i) => [p, `LG item E${i}`, lDesc(i), `MDL${i % 40}A.ATH`, 'Active'])),
    'pc_product_export_1110-12-00-55.xlsx', T('2026-11-10T06:00:00Z'), 'lazada', 'th')).status, 'recorded');
  // 12/3 19:00 KST Shopee 목록 · 19:03 KST Lazada 목록 — 예전 코드처럼 Lazada 파일이 Shopee TH 로 기록됨 (force = 지금은 막히는 기록을 흉내)
  const sBuf = await shopeeDec3(), lBuf = await lazadaDec3();
  assert.equal((await rec('5a00000000000004', sBuf, 'Shopee_List update_20261203.xlsx', T('2026-12-03T10:00:00Z'), 'shopee', 'th')).status, 'recorded');
  const BAD = '7662b833e863dc6b';
  assert.equal((await rec(BAD, lBuf, 'Lazada_List update_20261203.xlsx', T('2026-12-03T10:03:00Z'), 'shopee', 'th', { force: true })).status, 'recorded');

  // ── 머리글 · 마켓 판정 ──
  const sa = routes.analyze(await xlsx.load(sBuf), 'Shopee_List update_20261203.xlsx'), la = routes.analyze(await xlsx.load(lBuf), 'Lazada_List update_20261203.xlsx');
  assert.match(sa.columns.find((c) => c.col === sa.cols.status).label, /^Status \(12\/3\/2026\) \/ Active/);   // 벌크 Check 도 같은 detect
  assert.deepEqual([sa.channel, la.channel], ['shopee', 'lazada']);
  assert.ok(la.channelWhy.why.some((x) => /lazada: images 247\/247/.test(x)) && la.channelWhy.why.includes('lazada: file name'), la.channelWhy.why.join(', '));
  // 지금은 막힌다: Shopee 탭 · 작업 채널 Shopee 로 Lazada 파일을 기록하지 않음
  const again = await rec('5a00000000000009', lBuf, 'Lazada_List update_20261203.xlsx', Date.now(), 'shopee', 'th');
  assert.deepEqual([again.status, again.reason, again.selected, again.detected], ['skip', 'wrong market', 'shopee', 'lazada']);

  // ── 원인 진단 (읽기 전용) — 예전 판정은 머리글 "Shopee Item ID" 의 'shopee' 를 먼저 봐서 Shopee ──
  const W = [], D = await archive.withDryRun(() => backfill.why(BAD, (x) => W.push(x)));
  assert.deepEqual([D.recorded, D.source, D.oldGuess, D.newGuess, D.shopeeColumns], ['shopee/th', 'clinic', 'shopee', 'lazada', ['F: Shopee Item ID']]);
  assert.match(D.cause, /예전 마켓 판정이 'shopee'/);

  // ── 지금(옮기기 전) 숫자: 최신 = 19:03 Lazada 파일 → Shopee TH 가 Lazada 숫자를 보여 준다 (그래서 정리가 먼저 필요) ──
  assert.deepEqual(liveOf(await sum('shopee', 'th')), [124, 247]);
  const sIdx = await archive.getJson('archive/index/shopee-th.json');
  assert.equal(Object.keys(sIdx).length, 638 + 20 + 247);   // 기록은 누적 그대로

  // ── 옮기기 미리 보기 (Aside 가 운영에서: ARCHIVE_BACKFILL=move-dry · ARCHIVE_PURGE_UPLOADS=<ID> · ARCHIVE_MOVE_TO=lazada/th · ARCHIVE_MOVE_FROM=shopee/th) ──
  const noGate = async () => {};
  assert.equal(backfill.auto({ mode: 'move-dry', purgeIds: BAD, delayMs: 0, log: () => {}, gate: noGate }), null);   // 옮길 곳이 없으면 실행 안 함
  assert.equal(backfill.auto({ mode: 'move-dry', purgeIds: `${BAD},5a00000000000004`, moveTo: 'lazada/th', delayMs: 0, log: () => {}, gate: noGate }), null);   // 하나만
  const L = [], dry = await backfill.auto({ mode: 'move-dry', purgeIds: BAD, moveTo: 'lazada/th', moveFrom: 'shopee/th', delayMs: 0, log: (x) => L.push(x), gate: noGate });
  backfill._resetAuto();
  assert.equal(dry.mode, 'dry-run');
  assert.deepEqual([dry.before['shopee/th'].live, dry.before['shopee/th'].of, dry.before['lazada/th'].live, dry.before['lazada/th'].of], [124, 247, 150, 150]);
  assert.deepEqual([dry.after['shopee/th'].live, dry.after['shopee/th'].of, dry.after['lazada/th'].live, dry.after['lazada/th'].of], [175, 638, 124, 247]);
  assert.deepEqual([dry.after['shopee/th'].latest, dry.after['shopee/th'].statusBy, dry.after['lazada/th'].latest, dry.after['lazada/th'].statusBy],
    ['Shopee_List update_20261203.xlsx', 'status-column', 'Lazada_List update_20261203.xlsx', 'status-column']);
  assert.deepEqual([dry.purge.itemsTouched, dry.purge.itemsDeleted], [247, 247]);   // Shopee TH 에 잘못 들어간 247개 (Lazada ID — Shopee 상품과 겹치지 않음)
  assert.ok(L.some((x) => x.startsWith('후 shopee/th: Live 175 of 638 (not live 463 · no status 0)')), L.join('\n'));
  assert.ok(L.some((x) => x.startsWith('후 lazada/th: Live 124 of 247 (not live 123 · no status 0)')), L.join('\n'));
  assert.ok(await archive.getJson(`archive/uploads/${BAD}.json`), 'dry-run wrote nothing');
  assert.deepEqual(liveOf(await sum('shopee', 'th')), [124, 247]);
  assert.deepEqual(liveOf(await sum('lazada', 'th')), [150, 150]);
  assert.equal((await archive.excludedIds()).has(BAD), false);

  // ── 실제로 옮기기 ──
  const ap = await backfill.move({ id: BAD, market: 'lazada', country: 'th', from: 'shopee/th', apply: true }, () => {});
  assert.equal(ap.mode, 'apply');
  assert.deepEqual(liveOf(await sum('shopee', 'th')), [175, 638]);
  assert.deepEqual(liveOf(await sum('lazada', 'th')), [124, 247]);
  assert.equal(await archive.getJson(`archive/uploads/${BAD}.json`), null);
  assert.ok((await archive.excludedIds()).has(BAD));   // 옛 ID 는 다시 기록되지 않는다
  const nm = await archive.getJson(`archive/uploads/${ap.newId}.json`);
  assert.deepEqual([nm.market, nm.country, nm.fileName, nm.uploadAt, nm.movedFrom.upload], ['lazada', 'th', 'Lazada_List update_20261203.xlsx', T('2026-12-03T10:03:00Z'), BAD]);
  // 예전에만 있던 20개 · 11/5 목록은 숫자에서 빠지지만 기록 · History 는 남는다
  assert.ok(await archive.compare('shopee', 'th', String(OLD_ONLY[0])));
  const sh = await archive.summary({ market: 'shopee', country: 'th', status: 'live' });
  assert.ok(sh.uploads.some((u) => u.fileName === 'Shopee_LiveList_261105.xlsx'));
  assert.ok(!sh.uploads.some((u) => u.fileName === 'Lazada_List update_20261203.xlsx'));
  // 상품 하나: 11/5 목록에서 Live 가 아니었지만(빈칸) 12/3 파일에서 Active → Live (12/3 파일 값만)
  const one = (await archive.list({ market: 'shopee', country: 'th', status: 'live', q: String(SP[150]) })).items[0];
  assert.deepEqual([one.status, one.stFile], ['live', 'Shopee_List update_20261203.xlsx']);
  const it = await (await archive.compare('shopee', 'th', String(SP[150])));
  assert.ok(it);
  // 다시 돌려도 할 일 없음
  const re = await backfill.move({ id: BAD, market: 'lazada', country: 'th', apply: true }, () => {});
  assert.deepEqual([re.changed, re.done], [false, true]);
});

test('status rule: no Status column → only a status list from the same day or later; older lists are ignored', { timeout: 60000 }, async (t) => {
  isolate(t);
  const P = Array.from({ length: 5 }, (_, i) => 8300000000 + i);
  const st = async () => (await archive.summary({ market: 'shopee', country: 'my', status: 'all' })).statuses;
  assert.equal((await rec('5b00000000000001', await fx.liveList(P.map((p) => [p, 'M', 'LG', 'Live'])), 'Shopee_LiveList_261130.xlsx', T('2026-11-30T03:00:00Z'), 'shopee', 'my')).status, 'status-list');
  assert.equal((await rec('5b00000000000002', await fx.shopeeRows(P.map((p, i) => [p, `LG ${i}`, sDesc(i), 'M'])), 'mass_update_basic_info_20261201100000.xlsx', T('2026-12-01T03:00:00Z'), 'shopee', 'my')).status, 'recorded');
  assert.deepEqual(await st(), { live: 0, 'not-live': 0, unknown: 5 });   // 11/30 목록은 12/1 파일보다 오래됨 → No live status
  assert.equal((await rec('5b00000000000003', await fx.liveList(P.slice(0, 3).map((p, i) => [p, 'M', 'LG', i < 2 ? 'Live' : ''])), 'Shopee_LiveList_261201.xlsx', T('2026-12-01T09:00:00Z'), 'shopee', 'my')).status, 'status-list');
  assert.deepEqual(await st(), { live: 2, 'not-live': 1, unknown: 2 });   // 같은 날 목록 → 그 목록에 있는 상품만, 없는 상품은 예전 것을 끌어오지 않음
});

test('Clinic upload: a Lazada file on the Shopee tab is not recorded — "Lazada file — switch to Lazada"', { timeout: 60000 }, async (t) => {
  isolate(t);
  const express = require('express');
  const app = express(); app.use(archive.router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => { server.close(r); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (name, buf, market) => (await fetchReal(`${base}/api/v1/archive/upload?name=${encodeURIComponent(name)}&country=th&market=${market}`, { method: 'POST', body: buf })).json();
  const buf = await fx.sheet([...LZ_HEAD,
    ...[0, 1, 2].map((i) => [10003462, 4300000000 + i, `LG item ${i} สินค้า`, lDesc(i), `M${i}.ATH`, 25000000000 + i, 'active'])], 'Products');
  const n0 = (await archive.listKeys('archive/uploads/')).length;
  const r = await post('Lazada_List update_20261203.xlsx', buf, 'shopee');
  assert.deepEqual([r.status, r.code, r.selected, r.detected], ['skip', 'wrong_market', 'shopee', 'lazada']);
  assert.equal((await archive.listKeys('archive/uploads/')).length, n0);   // 기록하지 않음
  // Lazada 탭이면 기록 — 칸 이름이 그 말 하나인 Status 도 (active → Live)
  const ok = await post('Lazada_List update_20261203.xlsx', buf, 'lazada');
  assert.deepEqual([ok.status, ok.market, ok.products, ok.live], ['recorded', 'lazada', 3, 3]);
  // 상태 목록도: Shopee 탭에 Lazada 이름 · 칸
  const ls = await fx.sheet([['catId', 'Product ID', 'SellerSku', 'Status'], [10003462, 4300000000, 'M0.ATH', 'active']], 'Products');
  assert.equal((await post('Lazada_Active_261204.xlsx', ls, 'shopee')).code, 'wrong_market');
});
