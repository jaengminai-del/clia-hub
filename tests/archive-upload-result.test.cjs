// PDP Clinic "Upload new Excel" 결과 (2026-12-03, archive.js 업로드 경로 · archive/index.html 결과 한 줄)
//   성공(Products · Live · New · Changed · Same · Needs fix 전 → 후) · 변화 없음(같은 파일) · 나라 다름(TH 화면에 SG 파일) ·
//   설명 칸 없음 · 상태 목록(Live · Not live) · 총 상품 수 · 최근 업로드 목록(기준일 = 엑셀을 받은 날) · 올리는 동안 막대.
//   합성 엑셀만 — 회사 파일 · 버킷 · 마켓 · LG.com 에 닿지 않는다 (이미지 재기 끔).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-upres-'));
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
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-upres-out-'));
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
  const post = async (name, buf, cc = 'th') => {
    const r = await fetchReal(`${base}/api/v1/archive/upload?name=${encodeURIComponent(name)}&country=${cc}&market=shopee`, { method: 'POST', body: buf });
    return { http: r.status, ...(await r.json()) };
  };
  return { base, post };
}

const LONG = 'LG OLED evo brings self-lit pixels that switch off completely for perfect black and infinite contrast, tuned by the AI Processor.';
const P = Array.from({ length: 6 }, (_, i) => 7710000001 + i);
// 태국 파일 (태국어 상품명): 1–3 Live · 4–5 Unlisted — 이미지 0장이라 Live 3개가 Needs fix
const TH_ROWS = P.slice(0, 5).map((p, i) => [p, `LG สินค้า ${i}`, `${LONG} (${i})`, `MODEL${i}A`, i < 3 ? 'Live' : 'Unlisted']);
const F1 = 'mass_update_sales_info_20261201100000.xlsx', F2 = 'mass_update_sales_info_20261202093000.xlsx';

test('upload result: success numbers, same file, wrong country, no description column, status list, totals and recent uploads', async (t) => {
  isolate(t);
  const { base, post } = await serve(t);
  // 1) 첫 업로드: 5개 · Live 3 · 모두 새 상품 · Needs fix 0 → 3
  const a = await post(F1, await fx.shopeeRows(TH_ROWS));
  assert.deepEqual([a.http, a.status, a.fileName, a.market, a.country, a.at], [200, 'recorded', F1, 'shopee', 'th', '2026-12-01T10:00:00']);
  assert.deepEqual([a.products, a.live, a.new, a.changed, a.same, a.fixBefore, a.fixAfter], [5, 3, 5, 0, 0, 0, 3]);
  // 2) 다음 날 파일: 0번 설명을 바꾸고 6번째 상품(Live)을 더함 → New 1 · Changed 1 · Same 4
  const rows2 = [...TH_ROWS.map((r, i) => (i === 0 ? [r[0], r[1], `${LONG} — new copy`, r[3], r[4]] : r)), [P[5], 'LG สินค้า 5', `${LONG} (5)`, 'MODEL5A', 'Live']];
  const buf2 = await fx.shopeeRows(rows2);
  const b = await post(F2, buf2);
  assert.deepEqual([b.status, b.products, b.live, b.new, b.changed, b.same, b.fixBefore, b.fixAfter, b.at], ['recorded', 6, 4, 1, 1, 4, 3, 4, '2026-12-02T09:30:00']);
  // 3) 같은 파일 다시 → 변화 없음 (기록하지 않음), 언제 올린 것인지
  const c = await post('copy of ' + F2, buf2);   // 이름이 달라도 내용이 같으면
  assert.deepEqual([c.http, c.status, c.code, c.at, c.sameFile], [400, 'skip', 'same_file', '2026-12-02T09:30:00', F2]);
  const raw = (name, buf, cc) => post(name, buf, cc);
  // 4) 나라 다름: TH 화면에 SG 파일 (모델 코드 .ESL · 영어 상품명) → 기록하지 않음
  const sg = await fx.shopeeRows([0, 1, 2, 3].map((i) => [7720000001 + i, `LG Monitor ${i}`, LONG, `27GR${i}0Q.ESL`, 'Live']));
  const w = await raw('mass_update_sales_info_20261202100000.xlsx', sg, 'th');
  assert.deepEqual([w.status, w.code, w.selected, w.detected], ['skip', 'wrong_country', 'th', 'sg']);
  // 5) 설명 칸 없음 (상품 ID · 이름뿐, Live 칸도 없음)
  const nd = await raw('Shopee_media_261202.xlsx', await fx.liveList([[P[0], 'MODEL0A', 'LG 0', 'x']], { head: 'Remarks' }), 'th');
  assert.deepEqual([nd.status, nd.code], ['skip', 'no_desc']);
  // 엑셀이 아님
  assert.equal((await raw('notes.xlsx', Buffer.from('hello'), 'th')).code, 'not_excel');
  // 6) 상태 목록: Live 칸 (Live / 빈칸) → Live · Not live 만
  const sl = await raw('Shopee_LG_Mapping_261203.xlsx', await fx.liveList([[P[3], 'MODEL3A', 'LG 3', 'Live'], [P[5], 'MODEL5A', 'LG 5', ''], [7799999999, 'X', 'LG X', 'Live']]), 'th');
  assert.deepEqual([sl.status, sl.live, sl.notLive, sl.pending, sl.at], ['status-list', 1, 1, 1, '2026-12-03']);
  // 7) 총 상품 수 (그 마켓 · 나라 전체) · Live 수 · 최근 업로드 목록
  const s = await (await fetchReal(`${base}/api/v1/archive/summary?market=shopee&country=th`)).json();
  const all = Object.values(s.statuses).reduce((x, y) => x + y, 0);
  assert.deepEqual([all, s.statuses.live], [6, 4]);   // 3 Live 였던 것 + 6번째 → 4; 목록이 4를 Live 로, 6을 Not live 로
  assert.deepEqual(s.recent.map((u) => [u.kind, u.at, u.fileName]), [
    ['status-list', '2026-12-03', 'Shopee_LG_Mapping_261203.xlsx'],
    ['upload', '2026-12-02T09:30:00', F2],
    ['upload', '2026-12-01T10:00:00', F1]]);
  assert.deepEqual([s.recent[1].products, s.recent[1].new, s.recent[1].changed, s.recent[1].same], [6, 1, 1, 4]);
  assert.deepEqual([s.recent[0].live, s.recent[0].notLive], [1, 1]);
  assert.equal(s.dataAt, '2026-12-02T09:30:00');   // 기준일 = 엑셀을 받은 때 (올린 때가 아님)
});

test('Clinic page: result line, red failure line, totals, recent uploads list, progress bar — 5 languages', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  isolate(t);
  const { base, post } = await serve(t);
  const C = 'sg';   // 다른 나라 묶음 (위 테스트와 섞이지 않게)
  const MY = TH_ROWS.map((r, i) => [r[0] + 100, `LG item ${i}`, r[2], r[3], r[4]]);
  assert.equal((await post(F1, await fx.shopeeRows(MY), C)).status, 'recorded');
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-upres-f-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const file = async (name, buf) => { const f = path.join(tmp, name); fs.writeFileSync(f, buf); return f; };
  const f2 = await file(F2, await fx.shopeeRows([...MY.map((r, i) => (i === 0 ? [r[0], r[1], r[2] + ' new', r[3], r[4]] : r)), [P[5] + 100, 'LG item 5', LONG, 'MODEL5A', 'Live']]));
  const open = async (lang) => {
    const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
    await pg.goto(`${base}/archive/?lang=${lang}&country=${C}&market=shopee`);
    await pg.waitForFunction(() => /\d/.test(document.getElementById('tot').textContent));
    t.after(() => pg.close());
    return { pg, errors };
  };
  const { pg, errors } = await open('en');
  assert.equal(await pg.isHidden('#res'), true);
  assert.equal(await pg.textContent('#tot'), 'Live 3 of 5 products');
  assert.equal(await pg.textContent('#data'), 'Data: Dec 1');
  // 올리는 동안: 결과 줄 자리에 파일 이름 · % 막대 (요청을 잠깐 붙잡아 본다)
  let release; const held = new Promise((r) => { release = r; });
  await pg.route(/\/api\/v1\/archive\/upload/, async (r) => { await held; await r.continue(); }, { times: 1 });
  await pg.setInputFiles('#file', f2);
  await pg.waitForFunction(() => !document.getElementById('res').hidden && document.getElementById('res').classList.contains('busy'));
  assert.equal(await pg.textContent('#up'), 'Uploading…');
  assert.match(await pg.textContent('#resT'), new RegExp(`^${F2} · (\\d+%|…)$`));
  release();
  // 성공 한 줄
  await pg.waitForFunction(() => document.getElementById('resT').textContent.startsWith('✓'));
  assert.equal(await pg.textContent('#resT'), `✓ ${F2} · Products 6 · Live 4 · New 1 · Changed 1 · Same 4`);
  assert.equal(await pg.textContent('#resR'), 'Needs fix 3 → 4');
  assert.equal(await pg.textContent('#up'), 'Upload new Excel');
  assert.equal(await pg.textContent('#tot'), 'Live 4 of 6 products');
  assert.equal(await pg.textContent('#data'), 'Data: Dec 2');
  // 버튼 줄 바로 아래
  const [top, res] = await Promise.all(['.top', '#res'].map((s) => pg.$eval(s, (e) => e.getBoundingClientRect().toJSON())));
  assert.ok(Math.abs(res.top - top.bottom) < 1, JSON.stringify([top, res]));
  // 같은 파일 다시 → 빨간 한 줄 (변화 없음)
  await pg.setInputFiles('#file', []); await pg.setInputFiles('#file', f2);
  await pg.waitForFunction(() => document.getElementById('res').classList.contains('bad'));
  assert.equal(await pg.textContent('#resT'), `✕ ${F2} · No change — already uploaded (Dec 2)`);
  // 나라 다름: SG 화면에 TH 파일 (태국어 상품명)
  const th = await file('mass_update_sales_info_20261202110000.xlsx', await fx.shopeeRows([0, 1, 2, 3].map((i) => [7730000001 + i, `LG สินค้า ${i}`, LONG, `MODEL${i}A`, 'Live'])));
  await pg.setInputFiles('#file', th);
  await pg.waitForFunction(() => /SG/.test(document.getElementById('resT').textContent));
  assert.equal(await pg.textContent('#resT'), '✕ mass_update_sales_info_20261202110000.xlsx · Not a SG file (TH)');
  // 상태 목록 → Live · Not live 만
  const sl = await file('Shopee_LG_Mapping_261203.xlsx', await fx.liveList([[MY[3][0], 'MODEL3A', 'LG 3', 'Live'], [MY[4][0], 'MODEL4A', 'LG 4', '']]));
  await pg.setInputFiles('#file', sl);
  await pg.waitForFunction(() => /Not live/.test(document.getElementById('resT').textContent));
  assert.equal(await pg.textContent('#resT'), '✓ Shopee_LG_Mapping_261203.xlsx · Live 1 · Not live 1');
  assert.equal(await pg.textContent('#resR'), '');
  // ✕ 로 닫기
  await pg.click('#resX'); assert.equal(await pg.isHidden('#res'), true);
  // 기준일을 누르면 최근 업로드 목록
  await pg.click('#data');
  assert.deepEqual(await pg.$$eval('#ups > div', (d) => d.map((x) => x.textContent)), [
    'Dec 3Shopee_LG_Mapping_261203.xlsxLive 1 · Not live 1',
    `Dec 2${F2}6 · New 1 · Changed 1`,
    `Dec 1${F1}5 · New 5 · Changed 0`]);
  await pg.mouse.click(700, 600); assert.equal(await pg.isHidden('#ups'), true);
  assert.deepEqual(errors, []);
  // 5개 언어: 총 상품 수 · 실패 문구 (Clinic 이름은 번역하지 않는다)
  const W = { ko: ['전체 6개 중 라이브 5', '설명 칸이 없음'], th: ['Live 5 จาก 6 สินค้า', 'ไม่มีคอลัมน์คำอธิบาย'], de: ['Live 5 von 6 Produkten', 'Keine Beschreibungsspalte'], ar: ['نشط 5 من 6 منتج', 'لا يوجد عمود الوصف'] };
  const nd = await file('Shopee_media_261204.xlsx', await fx.liveList([[MY[0][0], 'MODEL0A', 'LG 0', 'x']], { head: 'Remarks' }));
  for (const [lang, [tot, err]] of Object.entries(W)) {
    const { pg: p, errors: e } = await open(lang);
    assert.equal(await p.textContent('#tot'), tot, lang);
    await p.setInputFiles('#file', nd);
    await p.waitForFunction(() => document.getElementById('res').classList.contains('bad'));
    assert.equal(await p.textContent('#resT'), `✕ Shopee_media_261204.xlsx · ${err}`, lang);
    assert.deepEqual(e, [], lang);
  }
});
