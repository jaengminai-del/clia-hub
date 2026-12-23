// Archive: 업로드만으로 기록 + 예전 업로드 채우기 (scripts/archive-backfill.js, 2026-12-01)
//   합성 엑셀 여러 개를 가짜 버킷(bulk/<업로드>/source.xlsx · meta.json · bulk/jobs)에 뒤섞인 순서로 두고:
//   최근 업로드 하나는 업로드 경로로 먼저 기록 → 미리 보기(쓰기 0) → 나눠서 적용(--limit · --from) → 다시 적용(변화 0)
//   → 시간순 버전 · 마켓/나라 모름은 보류(목록에 없음) → 지정(assign). 업로드 경로는 LG.com 조회 없이 기록하는지도 본다.
// 실제 버킷 · 마켓 · LG.com 에 닿지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-bf-'));
const LOCAL = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-bf-local-'));
process.env.ARCHIVE_DIR = ROOT;
process.env.BULK_HISTORY_FILE = path.join(ROOT, 'history.json'); fs.writeFileSync(process.env.BULK_HISTORY_FILE, '{}');   // 빈 히스토리로 시작 — 개발용 media-cache 의 기록을 읽거나 쓰지 않는다
process.on('exit', () => { fs.rmSync(ROOT, { recursive: true, force: true }); fs.rmSync(LOCAL, { recursive: true, force: true }); });
const store = require('../crawl-store');
const crawler = require('../crawler-routes');
const archive = require('../archive');
const backfill = require('../scripts/archive-backfill.js');
const xlsx = require('../bulk-xlsx');
const fx = require('./fixtures/market-xlsx.cjs');
backfill.setLocalDir(LOCAL);

const S = fx.SHOPEE_ROWS, L = fx.LAZADA_ROWS;
const item = (m, cc, pid) => archive.getJson(`archive/items/${m}/${cc}/${pid}.json`);
const T = (iso) => Date.parse(iso);
const files = (d) => { const out = []; const walk = (x) => { for (const e of fs.readdirSync(x, { withFileTypes: true })) e.isDirectory() ? walk(path.join(x, e.name)) : out.push(e.name); }; if (fs.existsSync(d)) walk(d); return out.length; };

// 가짜 버킷: key → Buffer (나열 순서는 뒤섞음)
function bucket(t) {
  const B = new Map(), writes = [];
  t.mock.method(store, 'enabled', () => true);
  t.mock.method(store, 'whenPulled', async () => true);
  t.mock.method(store, 'listRemote', async (prefix) => new Map([...B.keys()].filter((k) => k.startsWith(prefix)).sort(() => Math.random() - 0.5).map((k) => [k, { size: B.get(k).length }])));
  t.mock.method(store, 'getBuffer', async (k) => B.get(k) || null);
  t.mock.method(store, 'putBuffer', async (k, buf) => { writes.push(k); B.set(k, buf); return true; });
  return { B, writes, upload: (id, buf, meta) => { B.set(`bulk/${id}/source.xlsx`, buf); if (meta) B.set(`bulk/${id}/meta.json`, Buffer.from(JSON.stringify(meta))); } };
}
function outDir(t) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-bf-out-'));
  const old = crawler.OUT_DIR; crawler.OUT_DIR = out;
  t.after(() => { crawler.OUT_DIR = old; fs.rmSync(out, { recursive: true, force: true }); });
}
const quiet = process.env.BF_LOG ? console.log : () => {};
const crlf = (x) => x.split('\n').map((l) => l + '  ').join('\r\n') + '\r\n';

test('backfill: dry-run writes nothing, apply in chunks, rerun changes nothing, versions in time order, unknowns held back', async (t) => {
  outDir(t);
  const bk = bucket(t);
  t.mock.method(global, 'fetch', async (u) => { throw new Error('no network in backfill: ' + u); });
  const th = { names: 'th' };
  const f1 = await fx.shopee({}, th);                                                     // 11/03 처음
  const f2 = await fx.shopee({ ...Object.fromEntries(S.map((r, i) => [i + 6, crlf(r[2])])), 7: 'QNED edited in Seller Center' }, th);   // 11/09 줄바꿈 + 7행만 진짜 수정
  const f8 = await fx.shopee({ 6: 'OLED newer seller text' }, th);                       // 11/20 (업로드 경로로 이미 기록됨)
  bk.upload('a000000000000001', f1, { fileName: 'mass_update_basic_info_20261103091000.xlsx', at: T('2026-11-03T02:20:00Z') });
  bk.upload('a000000000000002', f2, { fileName: 'mass_update_basic_info_20261109121726.xlsx', at: T('2026-11-09T05:30:00Z') });
  bk.upload('a000000000000003', f2, { fileName: 'mass_update_basic_info_20261109121726.xlsx', at: T('2026-11-09T06:00:00Z') });
  bk.upload('a000000000000004', await fx.lazada(), { fileName: 'pc_product_export_1110-12-00-55.xlsx', at: T('2026-11-10T06:00:00Z') });
  bk.B.set('bulk/jobs/b000000000000004.json', Buffer.from(JSON.stringify({ id: 'b000000000000004', upload: 'a000000000000004', channel: 'lazada', country: 'th', items: [] })));
  bk.upload('a000000000000005', await fx.generic(), { fileName: 'products.xlsx', at: T('2026-11-11T01:00:00Z') });          // 마켓 모름
  bk.upload('a000000000000006', await fx.shopee({ 6: 'Unknown shop text' }), { fileName: 'mass_update_basic_info_20261112.xlsx', at: T('2026-11-12T01:00:00Z') });   // 나라 모름 (영어 · 표시 없음)
  bk.upload('a000000000000007', f1);                                                     // meta 없음
  bk.upload('a000000000000008', f8, { fileName: 'mass_update_basic_info_20261120080000.xlsx', at: T('2026-11-20T01:00:00Z') });
  // 최근 업로드(11/20)는 업로드 경로로 이미 기록 — 나라는 업로드 때 고른 th
  const wb8 = await xlsx.load(f8), a8 = require('../bulk-routes').analyze(wb8, 'mass_update_basic_info_20261120080000.xlsx');
  assert.equal((await archive.recordAll({ upload: 'a000000000000008', buf: f8, wb: wb8, analysis: a8, rows: archive.rowsOf(a8), selected: 'th',
    fileName: 'mass_update_basic_info_20261120080000.xlsx', uploadAt: T('2026-11-20T01:00:00Z') })).status, 'recorded');
  assert.deepEqual((await item('shopee', 'th', String(S[0][0]))).versions.map((x) => x.v), [1]);

  // 1) 미리 보기: 아무것도 쓰지 않는다
  const writes0 = bk.writes.length, files0 = files(ROOT);
  const dry = await backfill.run({}, quiet);
  assert.equal(bk.writes.length, writes0);
  assert.equal(files(ROOT), files0);
  assert.deepEqual([dry.uploads, dry.recorded, dry.pending], [8, 4, 2]);
  assert.deepEqual(dry.byMarketCountry, { 'shopee-th': 6, 'lazada-th': 4 });
  assert.deepEqual([dry.newItems, dry.newVersions], [4, 2]);   // 새 상품: Lazada 4 (Shopee 6개는 11/20 업로드로 이미) · 새 버전: OLED 예전 내용 · QNED 셀러센터 수정
  assert.deepEqual(dry.skipped, { 'meta.json missing (upload time unknown)': 1, 'already recorded': 1 });
  assert.deepEqual(dry.pendingList.map((x) => x.reason).sort(), ['country unknown', 'market unknown']);

  // 2) 나눠서 적용: --limit 2 → 이어서 --from
  const part = await backfill.run({ apply: true, limit: 2 }, quiet);
  assert.equal(part.recorded, 2);
  assert.ok(part.next);
  const rest = await backfill.run({ apply: true, from: part.next }, quiet);
  assert.deepEqual([part.recorded + rest.recorded, rest.pending], [4, 2]);
  // 시간순: 11/20 에 먼저 기록된 내용이 v2, 그보다 오래된 11/03 내용이 v1 (줄바꿈만 다른 11/09 두 업로드는 v1 에 '그때도 같음')
  const oled = await item('shopee', 'th', String(S[0][0]));
  assert.deepEqual(oled.versions.map((x) => [x.v, x.seen.length]), [[1, 3], [2, 1]]);
  assert.equal(fs.readFileSync(path.join(ROOT, 'archive/text', oled.versions[0].text + '.txt'), 'utf8'), S[0][2]);
  const qned = await item('shopee', 'th', String(S[1][0]));
  // 11/20 파일의 QNED 는 처음 내용과 같다 → 새 버전 없이 v1 에 (셀러센터에서 되돌린 것처럼)
  assert.deepEqual(qned.versions.map((x) => [x.v, x.seen.map((o) => o.upload.slice(-1)).sort().join('')]), [[1, '18'], [2, '23']]);
  assert.equal((await item('lazada', 'th', String(L[0][0]))).versions.length, 1);   // 나라는 작업에서
  assert.equal((await item('shopee', 'th', String(S[4][0]))).model, 'IG13ZN');      // SKU 가 없으면 상품명 안의 모델
  // 보류(마켓 · 나라 모름)는 어디에도 안 보인다
  const shopeeTh = await archive.list({ market: 'shopee', country: 'th' });
  assert.equal(shopeeTh.total, 6);
  for (const cc of ['sg', 'my', 'xx']) for (const m of ['shopee', 'lazada']) assert.equal((await archive.list({ market: m, country: cc })).total, 0);
  assert.equal(await item('shopee', 'th', String(S[0][0] + 900000)), null);

  // 3) 다시 적용: 변화 0 (쓰기 0)
  const w = bk.writes.length;
  const again = await backfill.run({ apply: true }, quiet);
  assert.equal(bk.writes.length, w);
  assert.deepEqual([again.recorded, again.newItems, again.newVersions], [0, 0, 0]);
  assert.deepEqual(again.skipped, { 'meta.json missing (upload time unknown)': 1, 'already recorded': 5, 'pending — needs assign': 2 });

  // 4) 나중에 지정: 나라 모름이던 업로드 → Shopee SG
  const r = await backfill.assign({ assign: 'a000000000000006', market: 'shopee', country: 'sg', apply: true }, quiet);
  assert.equal(r.status, 'recorded');
  assert.equal((await archive.list({ market: 'shopee', country: 'sg' })).total, 6);
  assert.equal((await archive.list({ market: 'shopee', country: 'th' })).total, 6);
});

test('upload route records every row with a product ID right away, without LG.com lookups', async (t) => {
  outDir(t);
  bucket(t);
  const external = [];
  const real = global.fetch;
  t.mock.method(global, 'fetch', async (u, o) => { if (/^http:\/\/127\.0\.0\.1/.test(String(u))) return real(u, o); external.push(String(u)); throw new Error('blocked ' + u); });
  const sitemap = require('../bulk-sitemap');
  const looked = t.mock.method(sitemap, 'index', async () => { throw new Error('sitemap should not be needed for Archive'); });
  const express = require('express');
  const app = express(); app.use(require('../bulk-routes').router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const buf = await fx.lazada();
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/bulk/upload?name=pc_my_product_export_1201-09-00-00.xlsx&country=my`, { method: 'POST', body: buf });
  assert.equal(res.status, 200);
  for (let i = 0; i < 50 && (await archive.list({ market: 'lazada', country: 'my', status: 'all' })).total < 4; i++) await new Promise((r) => setTimeout(r, 50));
  const l = await archive.list({ market: 'lazada', country: 'my', status: 'all' });   // Status 칸이 있는 파일 — 비활성까지 전체
  assert.equal(l.total, 4);   // 매칭 안 된 상품도 (CLIA 제품 없음) 모두
  assert.deepEqual(l.items.map((x) => x.model).sort(), ['AS65GDWH0', 'FV1409S4W', 'MS2595DIS', 'OLED65C5PSA']);   // SKU 앞부분
  assert.deepEqual(external.filter((u) => /lg\.com|firecrawl/i.test(u)), []);
  void looked;
});
