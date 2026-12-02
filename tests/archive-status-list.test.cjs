// Archive 상태 목록 업로드 (2026-12-02): 설명 칸이 없고 상품 ID + 'Live'(또는 Status) 칸이 있는 엑셀 → 버전 없이 판매 상태만
//   예: Shopee_LG_Mapping_261105.xlsx (Shopee 내보내기 + 사람이 붙인 'Live' 칸: Live / 빈칸). 합성 엑셀만 — 회사 파일 · 버킷 · 마켓에 닿지 않는다
//   Live / 빈칸 → live / not-live · 파일에 없는 상품은 그대로 · 날짜 우선(파일 이름 YYMMDD) · 같은 날이면 Status 칸 > Live 목록 ·
//   아직 기록이 없는 상품은 처음 기록될 때 · 버전 0 · 업로드 경로(/api/v1/bulk/upload)로도
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-st-'));
process.env.ARCHIVE_DIR = ROOT;
process.on('exit', () => fs.rmSync(ROOT, { recursive: true, force: true }));
const store = require('../crawl-store');
const crawler = require('../crawler-routes');
const archive = require('../archive');
const xlsx = require('../bulk-xlsx');
const fx = require('./fixtures/market-xlsx.cjs');

const T = (iso) => Date.parse(iso);
const fetchReal = global.fetch;
function isolate(t) {
  t.mock.method(store, 'enabled', () => false);
  t.mock.method(store, 'whenPulled', async () => true);
  t.mock.method(global, 'fetch', async (u, o) => {
    if (/^http:\/\/127\.0\.0\.1/.test(String(u))) return fetchReal(u, o);
    if (o && o.method === 'HEAD') return new Response(null, { status: 200 });
    throw new Error('no network: ' + u);
  });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-st-out-'));
  const old = crawler.OUT_DIR; crawler.OUT_DIR = out;
  t.after(() => { crawler.OUT_DIR = old; fs.rmSync(out, { recursive: true, force: true }); });
}
async function upload(id, buf, fileName, at, extra = {}) {
  const wb = await xlsx.load(buf), a = require('../bulk-routes').analyze(wb, fileName);
  return archive.recordAll({ upload: id, buf, wb, analysis: a, rows: archive.rowsOf(a), selected: 'th', fileName, uploadAt: at, ...extra });
}
const item = (pid) => archive.getJson(`archive/items/shopee/th/${pid}.json`);
const st = async (pid) => { const it = await item(pid); return it.status ? [it.status.v, it.status.by, it.status.day] : 'unknown'; };
const versions = async (pids) => Promise.all(pids.map(async (p) => (await item(p)).versions.length));
const textFiles = () => (fs.existsSync(path.join(ROOT, 'archive/text')) ? fs.readdirSync(path.join(ROOT, 'archive/text')).length : 0);

const P = [7400000001, 7400000002, 7400000003, 7400000004];   // 4는 아직 기록 없음
const desc = (i) => `LG product ${i} — perfect picture for every room in your home.`;

test('status list: Live/blank → live/not-live, no versions, missing IDs stay unknown, later records pick it up', async (t) => {
  isolate(t);
  assert.equal((await upload('aaaa100000000001', await fx.shopeeRows(P.slice(0, 3).map((p, i) => [p, `LG ${i} สินค้า`, desc(i), `MODEL${i}A`])), 'mass_update_basic_info_20261101100000.xlsx', T('2026-11-01T03:00:00Z'))).status, 'recorded');
  const v0 = await versions(P.slice(0, 3)), f0 = textFiles();
  // 11/05 매핑 파일: 1 Live · 2 빈칸 · 3 없음 · 4 Live (아직 기록 없음)
  const list = await fx.liveList([[P[0], 'MODEL0A', 'LG 0', 'Live'], [P[1], 'MODEL1A', 'LG 1', ''], [P[3], 'MODEL3A', 'LG 3', 'Live']]);
  const r = await upload('aaaa100000000002', list, 'Shopee_LG_Mapping_261105.xlsx', T('2026-12-02T01:00:00Z'));
  assert.deepEqual([r.status, r.market, r.country, r.day, r.n, r.live, r.notLive, r.pending], ['status-list', 'shopee', 'th', '2026-11-05', 2, 1, 1, 1]);
  assert.equal(r.reason, '상태 갱신 2개 (live 1 / not-live 1) · 아직 기록 없는 상품 1(처음 기록될 때 적용)');
  assert.deepEqual(await st(P[0]), ['live', 'live-list', '2026-11-05']);
  assert.deepEqual(await st(P[1]), ['not-live', 'live-list', '2026-11-05']);
  assert.equal(await st(P[2]), 'unknown');                                   // 파일에 없음 → 그대로
  assert.deepEqual([await versions(P.slice(0, 3)), textFiles()], [v0, f0]);   // 버전 0 · 글 사본 0
  assert.equal((await archive.getJson('archive/uploads/aaaa100000000002.json')).kind, 'status-list');
  // 화면: Live 1 · Not live 1 · Unknown 1, 근거 'Live 목록 11/05'
  const s = await archive.summary({ market: 'shopee', country: 'th', status: 'all' });
  assert.deepEqual(s.statuses, { live: 1, 'not-live': 1, unknown: 1 });
  const l = (await archive.list({ market: 'shopee', country: 'th', status: 'live' })).items[0];
  assert.deepEqual([l.pid, l.stBy, l.stAt, l.stFile], [String(P[0]), 'live-list', '2026-11-05', 'Shopee_LG_Mapping_261105.xlsx']);
  // 같은 파일을 다시: 이미 기록함
  assert.equal((await upload('aaaa100000000002', list, 'Shopee_LG_Mapping_261105.xlsx', T('2026-12-02T01:00:00Z'))).reason, 'already recorded');
  // 상품 4가 나중에 처음 기록되면 목록의 상태를 쓴다
  await upload('aaaa100000000003', await fx.shopeeRows([[P[3], 'LG 3 สินค้า', desc(3), 'MODEL3A']]), 'mass_update_basic_info_20261202100000.xlsx', T('2026-12-02T03:00:00Z'));
  assert.deepEqual(await st(P[3]), ['live', 'live-list', '2026-11-05']);
});

test('date wins; on the same day the Status column beats the Live list; a newer list wins again', async (t) => {
  isolate(t);
  // 더 예전 Status 칸(11/03)은 11/05 목록을 바꾸지 않는다
  await upload('aaaa100000000011', await fx.shopeeRows([[P[1], 'LG 1 สินค้า', desc(1), 'MODEL1A', 'Live']]), 'mass_update_sales_info_20261103090000.xlsx', T('2026-11-03T02:00:00Z'));
  assert.deepEqual(await st(P[1]), ['not-live', 'live-list', '2026-11-05']);
  // 같은 날(11/05) Status 칸 → Status 칸이 이긴다
  await upload('aaaa100000000012', await fx.shopeeRows([[P[0], 'LG 0 สินค้า', desc(0), 'MODEL0A', 'Unlisted']]), 'mass_update_sales_info_20261105180000.xlsx', T('2026-11-05T11:00:00Z'));
  assert.deepEqual(await st(P[0]), ['not-live', 'status-column', '2026-11-05']);
  // 같은 날 Live 목록을 다시 올려도 Status 칸 그대로
  await upload('aaaa100000000013', await fx.liveList([[P[0], 'MODEL0A', 'LG 0', 'Live']]), 'Shopee_LG_Mapping_v2_261105.xlsx', T('2026-12-02T05:00:00Z'));
  assert.deepEqual(await st(P[0]), ['not-live', 'status-column', '2026-11-05']);
  // 더 최근(11/20) Live 목록 → 이긴다
  const r = await upload('aaaa100000000014', await fx.liveList([[P[0], 'MODEL0A', 'LG 0', 'Live'], [P[2], 'MODEL2A', 'LG 2', '']]), 'Shopee_LG_Mapping_261120.xlsx', T('2026-12-02T06:00:00Z'));
  assert.deepEqual([r.n, r.live, r.notLive], [2, 1, 1]);
  assert.deepEqual([await st(P[0]), await st(P[2])], [['live', 'live-list', '2026-11-20'], ['not-live', 'live-list', '2026-11-20']]);
  // 나중에 Status 칸이 있는 Shopee 내보내기(12/01)가 오면 자동으로 그것
  await upload('aaaa100000000015', await fx.shopeeRows([[P[0], 'LG 0 สินค้า', desc(0), 'MODEL0A', 'Live'], [P[2], 'LG 2 สินค้า', desc(2), 'MODEL2A', 'Live']]), 'mass_update_sales_info_20261201090000.xlsx', T('2026-12-01T02:00:00Z'));
  assert.deepEqual([await st(P[0]), await st(P[2])], [['live', 'status-column', '2026-12-01'], ['live', 'status-column', '2026-12-01']]);
  // 'Status' 머리글의 상태 목록(설명 없음)도 — 빈칸은 건너뛴다(모름 그대로가 아니라 기존 값 유지)
  const r2 = await upload('aaaa100000000016', await fx.liveList([[P[1], 'MODEL1A', 'LG 1', 'Active'], [P[2], 'MODEL2A', 'LG 2', '']], { head: 'Status' }), 'status_export_261202.xlsx', T('2026-12-02T07:00:00Z'));
  assert.deepEqual([r2.status, r2.n, r2.live], ['status-list', 1, 1]);
  assert.deepEqual([await st(P[1]), await st(P[2])], [['live', 'status-column', '2026-12-02'], ['live', 'status-column', '2026-12-01']]);
  // 파일 이름에 날짜가 없으면 업로드 날짜
  const r3 = await upload('aaaa100000000017', await fx.liveList([[P[2], 'MODEL2A', 'LG 2', '']]), 'live list.xlsx', T('2026-12-03T01:00:00Z'));
  assert.deepEqual([r3.day, await st(P[2])], ['2026-12-03', ['not-live', 'live-list', '2026-12-03']]);
});

test('the bulk upload route takes a status list and Archive updates status only', async (t) => {
  isolate(t);
  t.mock.method(require('../bulk-sitemap'), 'index', async () => { throw new Error('no LG.com in tests'); });
  const logs = [];
  t.mock.method(console, 'log', (...a) => logs.push(a.join(' ')));
  const express = require('express');
  const app = express(); app.use(require('../bulk-routes').router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => { server.close(r); server.closeAllConnections(); }));
  const buf = await fx.liveList([[P[2], 'MODEL2A', 'LG 2', 'Live']]);
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/bulk/upload?name=Shopee_LG_Mapping_261210.xlsx&country=th`, { method: 'POST', body: buf });
  assert.ok(res.status === 200 || res.status === 400);   // 벌크 흐름은 지금처럼 (설명 칸이 없어 작업은 못 만든다)
  for (let i = 0; i < 50 && (await st(P[2]))[2] !== '2026-12-10'; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(await st(P[2]), ['live', 'live-list', '2026-12-10']);
  assert.ok(logs.some((x) => /^\[archive\] 상태 목록 Shopee_LG_Mapping_261210\.xlsx \(shopee\/th, 2026-12-10\): 상태 갱신 1개 \(live 1 \/ not-live 0\)/.test(x)), logs.join('\n'));
});
