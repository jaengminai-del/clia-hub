// Archive: 합성 · 테스트 업로드 찾기(--list) · 빼기(purge) · 옵트아웃(archive=0) (2026-12-01)
//   가짜 버킷: 실제처럼 보이는 TH 업로드 2개 + 성능 테스트용 합성 업로드 2개(SG 연속 ID · TH 연속 ID 에 실제 상품 하나 섞임)
//   → 채우기 → 목록이 합성만 의심 표시 → 빼기 미리 보기(쓰기 · 지우기 0) → 빼기(합성 상품 삭제, 실제 상품은 원래 버전으로, bulk/ 원본은 그대로)
//   → 다시 빼기(변화 0) → 다시 채우기 · 업로드 경로도 그 업로드를 다시 넣지 않음 → archive=0 업로드는 처음부터 기록 안 됨.
// lg.com 요청은 아래 가짜 fetch 로 (lg-fetch 기본 경로는 curl_cffi 작업자 — 실제 네트워크)
process.env.LG_VIA = 'plain'; process.env.LG_FIRECRAWL_FALLBACK = '0';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-purge-'));
const LOCAL = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-purge-local-'));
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

const S = fx.SHOPEE_ROWS;
const T = (iso) => Date.parse(iso);
const quiet = process.env.BF_LOG ? console.log : () => {};
const B = new Map(), writes = [], deletes = [];
function fakeBucket(t) {
  t.mock.method(store, 'enabled', () => true);
  t.mock.method(store, 'whenPulled', async () => true);
  t.mock.method(store, 'listRemote', async (prefix) => new Map([...B.keys()].filter((k) => k.startsWith(prefix)).sort(() => Math.random() - 0.5).map((k) => [k, { size: B.get(k).length }])));
  t.mock.method(store, 'getBuffer', async (k) => B.get(k) || null);
  t.mock.method(store, 'putBuffer', async (k, buf) => { writes.push(k); B.set(k, buf); return true; });
  t.mock.method(store, 'deleteKeys', async (keys) => { for (const k of keys) { deletes.push(k); B.delete(k); } });
  t.mock.method(global, 'fetch', async (u, o) => { if (/^http:\/\/127\.0\.0\.1/.test(String(u))) return fetchReal(u, o); throw new Error('no network: ' + u); });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-purge-out-'));
  const old = crawler.OUT_DIR; crawler.OUT_DIR = out;
  t.after(() => { crawler.OUT_DIR = old; fs.rmSync(out, { recursive: true, force: true }); });
}
const fetchReal = global.fetch;
const upload = (id, buf, meta) => { B.set(`bulk/${id}/source.xlsx`, buf); B.set(`bulk/${id}/meta.json`, Buffer.from(JSON.stringify(meta))); };
const item = (m, cc, pid) => archive.getJson(`archive/items/${m}/${cc}/${pid}.json`);
const files = (d) => { let n = 0; const walk = (x) => { for (const e of fs.readdirSync(x, { withFileTypes: true })) e.isDirectory() ? walk(path.join(x, e.name)) : n++; }; if (fs.existsSync(d)) walk(d); return n; };

const REAL1 = 'aaaa000000000001', REAL2 = 'aaaa000000000002', SYN_SG = 'bbbb000000000001', SYN_TH = 'bbbb000000000002';

test('list flags synthetic uploads; purge removes them completely; rerun and backfill change nothing; bulk/ originals untouched', async (t) => {
  fakeBucket(t);
  const th = { names: 'th' };
  upload(REAL1, await fx.shopee({}, th), { fileName: 'mass_update_basic_info_20261103091000.xlsx', at: T('2026-11-03T02:20:00Z') });
  upload(SYN_SG, await fx.synthetic(40, 23000000000, { names: 'en' }), { fileName: 'mass_update_perf_sg_1158.xlsx', at: T('2026-11-28T07:00:00Z') });
  B.set('bulk/jobs/cccc000000000001.json', Buffer.from(JSON.stringify({ upload: SYN_SG, channel: 'shopee', country: 'sg', items: [] })));
  // TH 합성: 연속 ID + 실제 상품(OLED) 하나에 가짜 설명
  upload(SYN_TH, await fx.synthetic(30, 91000000, { extra: [[S[0][0], 'Perf OLED text']] }), { fileName: 'bulk_upload_1158.xlsx', at: T('2026-11-29T07:00:00Z') });
  upload(REAL2, await fx.shopee({ 7: 'QNED edited in Seller Center' }, th), { fileName: 'mass_update_basic_info_20261130121726.xlsx', at: T('2026-11-30T05:30:00Z') });

  const ap = await backfill.run({ apply: true }, quiet);
  assert.equal(ap.recorded, 4);
  assert.equal((await archive.list({ market: 'shopee', country: 'sg' })).total, 40);
  assert.equal((await archive.list({ market: 'shopee', country: 'th' })).total, 6);   // 화면 숫자 = 최신 엑셀(11/30) 한 장
  assert.equal(Object.keys(await archive.getJson('archive/index/shopee-th.json')).length, 6 + 30);   // 기록은 전부
  const oled0 = await item('shopee', 'th', S[0][0]);
  assert.deepEqual(oled0.versions.map((x) => x.seen.length), [2, 1]);   // v1 실제(11/03 · 11/30) · v2 합성(11/29)

  // 1) 목록: 합성 둘만 의심 (연속 ID · 둥근 시작 · 파일 이름 · 모델 반복), 실제는 표시 없음
  const L = [];
  const ls = await backfill.listAll((x) => L.push(x));
  assert.deepEqual(ls.suspects.sort(), [SYN_SG, SYN_TH].sort());
  const sg = ls.uploads.find((x) => x.id === SYN_SG);
  assert.deepEqual([sg.where, sg.rows, sg.min, sg.max], ['shopee/sg 기록됨', 40, 23000000000, 23000000039]);
  assert.ok(sg.flags.some((f) => /연속 ID 100%/.test(f)) && sg.flags.includes('파일 이름') && sg.flags.some((f) => /모델 반복/.test(f)));
  assert.deepEqual(ls.uploads.find((x) => x.id === REAL1).flags, []);
  assert.ok(L.some((x) => x === `  ARCHIVE_PURGE_UPLOADS=${ls.suspects.join(',')}`));
  const ids = [SYN_SG, SYN_TH].join(',');

  // 2) 빼기 미리 보기: 쓰기 · 지우기 0
  const w0 = writes.length, d0 = deletes.length, f0 = files(ROOT);
  const dry = await backfill.purge({ ids, apply: false }, quiet);
  assert.equal(writes.length, w0); assert.equal(deletes.length, d0); assert.equal(files(ROOT), f0);
  assert.deepEqual([dry.recorded.length, dry.itemsDeleted, dry.itemsTouched], [2, 40 + 30, 40 + 30 + 1]);
  assert.deepEqual(dry.groups, { 'shopee/sg': { itemsTouched: 40, itemsDeleted: 40 }, 'shopee/th': { itemsTouched: 31, itemsDeleted: 30 } });

  // 3) 빼기
  const done = await backfill.purge({ ids, apply: true }, quiet);
  assert.equal(done.changed, true);
  assert.equal((await archive.list({ market: 'shopee', country: 'sg' })).total, 0);
  const thList = await archive.list({ market: 'shopee', country: 'th' });
  assert.deepEqual(thList.items.map((x) => x.pid).sort(), S.map((r) => String(r[0])).sort());
  const oled = await item('shopee', 'th', S[0][0]);
  assert.deepEqual(oled.versions.map((x) => [x.v, x.seen.map((o) => o.upload).sort().join()]), [[1, [REAL1, REAL2].sort().join()]]);   // 합성 버전 빠지고 번호 다시
  assert.equal((await archive.list({ market: 'shopee', country: 'th', q: String(S[0][0]) })).items[0].n, 1);
  assert.equal(await item('shopee', 'th', 91000000), null);
  assert.equal(await archive.getJson(`archive/uploads/${SYN_SG}.json`), null);
  assert.ok(await archive.getJson(`archive/uploads/${REAL1}.json`));
  assert.ok(deletes.length > d0 && deletes.every((k) => k.startsWith('archive/')));   // archive/ 안만
  for (const id of [SYN_SG, SYN_TH]) { assert.ok(B.has(`bulk/${id}/source.xlsx`)); assert.ok(B.has(`bulk/${id}/meta.json`)); }   // 원본은 그대로
  assert.ok(B.has('archive/purge-report.json'));
  assert.deepEqual(Object.keys((await archive.getJson('archive/excluded.json')).ids).sort(), [SYN_SG, SYN_TH].sort());

  // 4) 다시 빼기: 변화 0 (쓰기 · 지우기 0)
  const w1 = writes.length, d1 = deletes.length;
  const again = await backfill.purge({ ids, apply: true }, quiet);
  assert.deepEqual([again.changed, writes.length, deletes.length], [false, w1, d1]);

  // 5) 다시 채우기 · 업로드 경로: 빼낸 업로드를 다시 넣지 않는다
  const re = await backfill.run({ apply: true }, quiet);
  assert.deepEqual([re.recorded, re.skipped.excluded], [0, 2]);
  const buf = B.get(`bulk/${SYN_SG}/source.xlsx`), wb = await xlsx.load(buf), a = require('../bulk-routes').analyze(wb, 'x.xlsx');
  assert.equal((await archive.recordAll({ upload: SYN_SG, buf, wb, analysis: a, rows: archive.rowsOf(a), selected: 'sg', fileName: 'x.xlsx', uploadAt: Date.now() })).reason, 'excluded');
  assert.equal((await archive.list({ market: 'shopee', country: 'sg' })).total, 0);
});

test('upload with archive=0 is never recorded (upload, job, backfill)', async (t) => {
  fakeBucket(t);
  const express = require('express');
  const app = express(); app.use(require('../bulk-routes').router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const buf = await fx.synthetic(20, 31000000000, { names: 'en' });
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/bulk/upload?name=perf_lazada.xlsx&country=my&archive=0`, { method: 'POST', body: buf });
  assert.equal(res.status, 200);
  const { id } = await res.json();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await archive.list({ market: 'shopee', country: 'my' })).total, 0);
  assert.equal(JSON.parse(B.get(`bulk/${id}/meta.json`).toString()).archive, false);
  assert.equal((await archive.ensureUpload(id, { market: 'shopee', country: 'my' })).reason, 'opted out (archive=0)');   // 작업을 만들 때도
  const r = await backfill.run({ apply: true }, quiet);
  assert.equal(r.skipped['opted out (archive=0)'], 1);
  assert.equal((await archive.list({ market: 'shopee', country: 'my' })).total, 0);
});
