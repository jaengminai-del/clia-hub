// Archive 채우기를 서버가 스스로 (ARCHIVE_BACKFILL=dry|apply, scripts/archive-backfill.js auto, 2026-12-01)
//   가짜 버킷에 예전 업로드 12개 → dry(쓰기 0, 그동안 들어온 실제 업로드는 그대로 기록) → apply(기록 · 요약을 버킷에)
//   → 같은 설정으로 다시 시작(변화 0 · 쓰기 0) → 새 업로드가 생긴 뒤 다시 시작해도 서버 요청이 막히지 않는지.
// 실제 버킷 · 마켓 · LG.com 에 닿지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-auto-'));
const LOCAL = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-auto-local-'));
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
const hex = (n) => n.toString(16).padStart(16, '0');
const noGate = async () => false;

const B = new Map(), writes = [];
function fakeBucket(t) {
  B.clear(); writes.length = 0;
  t.mock.method(store, 'enabled', () => true);
  t.mock.method(store, 'whenPulled', async () => true);
  t.mock.method(store, 'listRemote', async (prefix) => new Map([...B.keys()].filter((k) => k.startsWith(prefix)).sort(() => Math.random() - 0.5).map((k) => [k, { size: B.get(k).length }])));
  t.mock.method(store, 'getBuffer', async (k) => B.get(k) || null);
  t.mock.method(store, 'putBuffer', async (k, buf) => { writes.push(k); B.set(k, buf); return true; });
  t.mock.method(global, 'fetch', async (u) => { throw new Error('no network: ' + u); });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-auto-out-'));
  const old = crawler.OUT_DIR; crawler.OUT_DIR = out;
  t.after(() => { crawler.OUT_DIR = old; fs.rmSync(out, { recursive: true, force: true }); });
}
async function seed(n0, n, day0) {   // 업로드 n 개: 하루에 하나, 3개마다 7행(QNED) 설명이 바뀜
  for (let i = n0; i < n0 + n; i++) {
    const at = T(day0) + i * 864e5;
    const buf = await fx.shopee({ 7: `QNED text ${Math.floor(i / 3)}` }, { names: 'th' });
    B.set(`bulk/${hex(i + 1)}/source.xlsx`, buf);
    B.set(`bulk/${hex(i + 1)}/meta.json`, Buffer.from(JSON.stringify({ fileName: `mass_update_basic_info_${i}.xlsx`, at })));
  }
}
const logger = () => { const lines = []; const f = (x) => lines.push(x); f.lines = lines; return f; };

test('ARCHIVE_BACKFILL: off by default, dry writes nothing, apply records, restart does nothing', async (t) => {
  fakeBucket(t);
  await seed(0, 12, '2026-10-01T03:00:00Z');
  assert.equal(backfill.auto({ mode: '' }), null);          // 없음 · 빈 값 = 아무것도 안 함
  assert.equal(backfill.auto({ mode: 'yes' }), null);       // 잘못된 값도 실행 안 함

  // dry — 그동안 들어온 실제 업로드는 미리 보기에 섞이지 않고 진짜로 기록된다
  const L1 = logger();
  const dryRun = backfill.auto({ mode: 'dry', delayMs: 0, pauseMs: 5, log: L1, gate: noGate });
  const live = await fx.lazada(), wbL = await xlsx.load(live), aL = require('../bulk-routes').analyze(wbL, 'pc_product_export_1201-10-00-00.xlsx');
  const liveR = await archive.recordAll({ upload: 'feedfeedfeedfeed', buf: live, wb: wbL, analysis: aL, rows: archive.rowsOf(aL), selected: 'my',   // 영어 상품명 → 태국이 아닌 나라
    fileName: 'pc_product_export_1201-10-00-00.xlsx', uploadAt: Date.now() });
  const dry = await dryRun;
  assert.equal(liveR.status, 'recorded');
  assert.deepEqual([dry.mode, dry.recorded, dry.newVersions], ['dry-run', 12, 3]);
  assert.ok(writes.length > 0 && writes.every((k) => !/backfill-report/.test(k)));
  assert.deepEqual([...B.keys()].filter((k) => /^archive\/uploads\//.test(k)), ['archive/uploads/feedfeedfeedfeed.json']);   // 미리 보기는 하나도 안 씀
  assert.match(L1.lines[0], /dry-run — 0초 뒤 시작/);
  assert.ok(L1.lines.some((x) => /^start DRY-RUN/.test(x)));
  assert.ok(L1.lines.some((x) => /^10\/12 · 기록 10 · 보류 0/.test(x)));
  assert.ok(L1.lines.some((x) => /^done \(dry-run, \d+초\): 업로드 12개 중 기록 12 · 보류 0/.test(x)));

  // apply — 기록 + 요약을 버킷에
  backfill._resetAuto();
  const L2 = logger();
  const ap = await backfill.auto({ mode: 'apply', delayMs: 0, pauseMs: 0, log: L2, gate: noGate });
  assert.deepEqual([ap.recorded, ap.newItems, ap.newVersions], [12, 6, 3]);
  const qned = await archive.getJson(`archive/items/shopee/th/${S[1][0]}.json`);
  assert.deepEqual(qned.versions.map((x) => x.seen.length), [3, 3, 3, 3]);
  const report = JSON.parse(B.get('archive/backfill-report.json').toString('utf8'));
  assert.deepEqual([report.mode, report.recorded, report.byMarketCountry], ['apply', 12, { 'shopee-th': 6 }]);
  assert.ok(L2.lines.includes('요약 → archive/backfill-report.json'));

  // 같은 설정으로 다시 시작: 할 일 없음 · 쓰기 0
  backfill._resetAuto();
  const w = writes.length, L3 = logger();
  const again = await backfill.auto({ mode: 'apply', delayMs: 0, pauseMs: 0, log: L3, gate: noGate });
  assert.deepEqual([again.recorded, again.skipped['already recorded']], [0, 12]);
  assert.equal(writes.length, w);
  assert.ok(L3.lines.includes('할 일 없음 — 버킷에 쓰지 않음'));
});

test('backfill in the server does not block requests, and stops cleanly on redeploy', async (t) => {
  fakeBucket(t);
  await seed(100, 25, '2026-09-01T03:00:00Z');
  const express = require('express');
  const app = express();
  app.get('/ping', (req, res) => res.json({ ok: true }));
  app.use(require('../bulk-routes').router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const real = global.fetch.mock ? null : global.fetch;
  void real;
  backfill._resetAuto();
  const t0 = Date.now();
  const L = logger();
  const job = backfill.auto({ mode: 'apply', delayMs: 0, pauseMs: 0, log: L, gate: noGate });
  assert.ok(Date.now() - t0 < 50);   // 서버 시작을 붙잡지 않는다
  // 채우는 동안 요청: 하나하나 빨리 답한다
  const http = require('node:http');
  const get = (p) => new Promise((ok, no) => http.get(base + p, (r) => { r.resume(); r.on('end', () => ok(r.statusCode)); }).on('error', no));
  const lat = [];
  while (!L.lines.some((x) => /^done/.test(x))) {
    const s = Date.now();
    assert.equal(await get('/ping'), 200);
    assert.equal(await get('/api/v1/archive/list?market=shopee&country=th'), 200);
    lat.push(Date.now() - s);
    await new Promise((r) => setTimeout(r, 5));
  }
  const S2 = await job;
  assert.equal(S2.recorded, 25);
  assert.ok(lat.length >= 3, 'requests were served while backfilling');
  assert.ok(Math.max(...lat) < 1000, `slowest request ${Math.max(...lat)}ms`);

  // 재배포(drain): 다음 업로드를 시작하지 않고 멈춤 → 다시 시작하면 이어서
  await seed(200, 6, '2026-08-01T03:00:00Z');
  backfill._resetAuto();
  const drain = require('../drain');
  const before = drain.busy();
  const L4 = logger();
  const p = backfill.auto({ mode: 'apply', delayMs: 0, pauseMs: 30, log: L4, gate: noGate });
  while (!L4.lines.some((x) => /^start/.test(x))) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 40));
  // drainAndExit 대신 등록된 pause 만 부른다 (프로세스를 끝내지 않게)
  t.mock.method(process, 'exit', () => {});
  t.mock.method(store, 'putBuffer', async (k, buf) => { writes.push(k); B.set(k, buf); return true; });
  const stopped = await Promise.race([drain.drainAndExit('TEST').then(() => p), new Promise((r) => setTimeout(() => r('timeout'), 15000))]);
  assert.notEqual(stopped, 'timeout');
  assert.equal(stopped.stopped, true);
  assert.ok(stopped.recorded < 6);
  assert.ok(L4.lines.some((x) => /^멈춤 \(재배포\)/.test(x)));
  void before;
});
