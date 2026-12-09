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
// 왼쪽 패널 맨 위 한 줄: ['175 Live', '638 SKUs'] (상태 정보 없으면 ['638 SKUs', 'No live status'])
const topLine = (pg) => pg.$$eval('#all .nums > span:not(.sl)', (x) => x.map((e) => (e.querySelector('b') ? `${e.querySelector('b').textContent} ${e.querySelector('i').textContent}` : e.textContent)));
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

test('upload result: success numbers, same file, wrong country, no description column, status list, totals and upload history', async (t) => {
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
  // 7) 총 상품 수 (그 마켓 · 나라 전체) · Live 수 · 업로드 기록 (올린 때 최근 것부터 — 기록한 것만, 안 된 업로드는 없음)
  const s = await (await fetchReal(`${base}/api/v1/archive/summary?market=shopee&country=th`)).json();
  const all = Object.values(s.statuses).reduce((x, y) => x + y, 0);
  assert.deepEqual([all, s.statuses.live], [6, 4]);   // 3 Live 였던 것 + 6번째 → 4; 목록이 4를 Live 로, 6을 Not live 로
  assert.equal(s.uploadsN, 3);
  assert.deepEqual(s.uploads.map((u) => [u.kind, u.at, u.fileName, u.by]), [
    ['status-list', '2026-12-03', 'Shopee_LG_Mapping_261203.xlsx', ''],
    ['upload', '2026-12-02T09:30:00', F2, ''],
    ['upload', '2026-12-01T10:00:00', F1, '']]);   // 계정이 꺼져 있으면 누가 = ''
  assert.deepEqual([s.uploads[1].products, s.uploads[1].new, s.uploads[1].changed, s.uploads[1].same], [6, 1, 1, 4]);
  assert.deepEqual([s.uploads[2].products, s.uploads[2].new, s.uploads[2].changed, s.uploads[2].same], [5, 5, 0, 0]);
  assert.deepEqual([s.uploads[0].live, s.uploads[0].notLive], [1, 1]);
  const ats = s.uploads.map((u) => u.uploadAt);
  assert.ok(ats.every((x) => Number.isFinite(x) && Math.abs(Date.now() - x) < 120000), JSON.stringify(ats));   // 올린 때 (엑셀 날짜 아님)
  assert.deepEqual(ats, [...ats].sort((x, y) => y - x));
  // 그때 올린 엑셀 다시 받기: 기록마다 원본 사본 (상태 목록 포함) — 바이트 그대로 · 파일 이름 그대로
  assert.ok(s.uploads.every((u) => u.file === true && /^[0-9a-f]{16}$/.test(u.upload)), JSON.stringify(s.uploads));
  const dl = (q) => fetchReal(`${base}/api/v1/archive/upload/file?${new URLSearchParams(q)}`);
  const got = await dl({ market: 'shopee', country: 'th', upload: s.uploads[1].upload });
  assert.equal(got.status, 200);
  assert.ok(Buffer.from(await got.arrayBuffer()).equals(buf2), 'same bytes as uploaded');
  assert.match(got.headers.get('content-disposition'), new RegExp(`filename\\*=UTF-8''${F2.replace(/\./g, '\\.')}$`));
  const sl1 = await dl({ market: 'shopee', country: 'th', upload: s.uploads[0].upload });
  assert.deepEqual([sl1.status, Buffer.from(await sl1.arrayBuffer()).subarray(0, 2).toString()], [200, 'PK']);
  assert.equal((await dl({ market: 'shopee', country: 'sg', upload: s.uploads[1].upload })).status, 404);   // 다른 나라 주소로는 못 받음
  assert.equal((await dl({ market: 'lazada', country: 'th', upload: s.uploads[1].upload })).status, 404);
  assert.equal((await dl({ market: 'shopee', country: 'th', upload: 'f'.repeat(16) })).status, 404);
  assert.equal((await dl({ market: 'shopee', country: 'th', upload: '../x' })).status, 400);
  assert.equal(s.dataAt, '2026-12-02T09:30:00');   // 기준일 = 엑셀을 받은 때 (올린 때가 아님)
});

test('Clinic page: result line, red failure line, totals, SKU total, upload history table, progress bar — 5 languages', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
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
    await pg.waitForFunction(() => /\d/.test(document.getElementById('all').textContent));
    t.after(() => pg.close());
    return { pg, errors };
  };
  const { pg, errors } = await open('en');
  assert.equal(await pg.isHidden('#res'), true);
  assert.deepEqual(await topLine(pg), ['3 Live', '5 SKUs']);
  assert.equal(await pg.$eval('#all .lbar i', (x) => x.style.width), '60%');   // 막대: 전체 5 · 채운 부분 3
  assert.deepEqual(await pg.$eval('#all .lbar', (x) => [getComputedStyle(x).height, getComputedStyle(x).borderRadius]), ['5px', '999px']);
  assert.equal(await pg.$('#tot'), null);   // 예전 'Live N of M products' 줄 · 'SKUs checked' 는 없음
  assert.equal(await pg.textContent('#data'), 'Data: Dec 1');
  // 왼쪽 패널 맨 위 한 줄 (숫자 칸 위): Live 수 (진하게) / SKUs (같은 크기 · 회색)
  assert.ok(await pg.$eval('#all', (x) => x.getBoundingClientRect().bottom) <= await pg.$eval('#tiles', (x) => x.getBoundingClientRect().top));
  const sty = await pg.$$eval('#all .nums b, #all .nums i', (d) => d.map((x) => [getComputedStyle(x).fontSize, getComputedStyle(x).color, getComputedStyle(x).fontWeight]));
  // 문서 순서: [Live 수, 'Live', SKUs 수, 'SKUs']
  assert.deepEqual([sty[0][0], sty[2][0]], ['28px', '28px']);                       // 175 · 638 같은 크기
  assert.notEqual(sty[0][1], sty[2][1]);                                             // 175 진한색 · 638 회색
  assert.deepEqual([sty[1][0], sty[1][2], sty[3][0], sty[3][2]], ['13px', '600', '13px', '400']);   // 'Live' 작게 · 진하게, 'SKUs' 작게
  const [y1, y2] = await pg.$$eval('#all .nums b', (d) => d.map((x) => Math.round(x.getBoundingClientRect().top)));
  assert.equal(y1, y2, 'one line');
  // 맨 위 'Manage Excel' 버튼 하나 → 전체 화면 (주소 #excel): 기본 수치 칸 · 새 엑셀 올리기 칸 · 업로드 기록 (따로 'Upload new Excel' 버튼은 맨 위에 없음)
  assert.equal(await pg.textContent('#xlBtn'), 'Manage Excel');
  assert.equal(await pg.isHidden('#xl'), true); assert.equal(await pg.isHidden('#up'), true);
  await pg.click('#xlBtn');
  assert.equal(await pg.evaluate(() => location.hash), '#excel');
  const [xr, vp] = await Promise.all([pg.$eval('#xl', (x) => x.getBoundingClientRect().toJSON()), pg.evaluate(() => [innerWidth, innerHeight])]);
  assert.deepEqual([xr.left, xr.top, xr.width, xr.height], [0, 0, ...vp]);   // 화면 전체
  assert.deepEqual([await pg.textContent('#xlT'), await pg.textContent('#xlCtx')], ['Manage Excel', 'Shopee · SG']);
  // 기본 수치: 등록된 SKU · Live · Not live (· No live status) · 엑셀 업로드 · 마지막 업로드 — summary 와 같은 수
  const sg = await (await fetchReal(`${base}/api/v1/archive/summary?market=shopee&country=${C}`)).json();
  const st = await pg.$$eval('#xlSt .xs', (d) => d.map((x) => [x.dataset.k, x.querySelector('b').textContent, x.querySelector('span').textContent]));
  assert.deepEqual(st.slice(0, 3), [['live', String(sg.statuses.live), 'Live'], ['regd', '5', 'SKUs'], ['notLive', String(sg.statuses['not-live']), 'Not live']]);   // 왼쪽 패널과 같은 말
  assert.equal(sg.statuses.live + sg.statuses['not-live'] + sg.statuses.unknown, 5);
  assert.deepEqual(st.slice(-2).map((x) => [x[0], x[2]]), [['ups', 'Excel uploads'], ['last', 'Last upload']]);
  assert.equal(st[st.length - 2][1], '1');
  assert.match(st[st.length - 1][1], /^[A-Z][a-z]{2} \d{1,2}, \d\d:\d\d$/);
  assert.deepEqual([await pg.textContent('#up'), await pg.textContent('#upHint'), await pg.textContent('#histH')], ['Upload new Excel', 'or drop the file here', 'Upload history1']);
  const [sb, xup, hh] = await Promise.all(['#xlSt', '#xup', '#histH'].map((q) => pg.$eval(q, (x) => x.getBoundingClientRect().toJSON())));
  assert.ok(sb.bottom <= xup.top && xup.bottom <= hh.top, 'numbers, then upload box, then history');
  // 'Upload new Excel' 을 누르면 파일 고르기
  const [chooser] = await Promise.all([pg.waitForEvent('filechooser'), pg.click('#up')]);
  assert.equal(chooser.isMultiple(), false);
  assert.equal(await pg.isHidden('#xl'), false);   // 고르는 동안은 열린 채로
  await pg.keyboard.press('Escape'); assert.equal(await pg.isHidden('#xl'), true);
  assert.equal(await pg.evaluate(() => location.hash), '');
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
  assert.deepEqual(await topLine(pg), ['4 Live', '6 SKUs']);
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
  // 최신 엑셀(F2)에 Status 칸이 있어 목록은 숫자에 안 쓴다 (2026-12-04 — 기록만)
  assert.equal(await pg.textContent('#resT'), '✓ Shopee_LG_Mapping_261203.xlsx · Live 1 · Not live 1 · Not counted — latest Excel decides');
  assert.deepEqual(await topLine(pg), ['4 Live', '6 SKUs']);
  assert.equal(await pg.textContent('#resR'), '');
  // ✕ 로 닫기
  await pg.click('#resX'); assert.equal(await pg.isHidden('#res'), true);
  // Manage Excel → 업로드 기록 표: 올린 때(날짜 · 시각) · 엑셀 파일 · 상품 · New · Changed · Same — 최근 것이 위 (실패한 업로드는 없음)
  await pg.click('#xlBtn');
  assert.equal(await pg.textContent('#histH b'), '3');
  assert.equal(await pg.textContent('#xlSt [data-k="regd"] b'), '6');
  assert.deepEqual(await pg.$$eval('#ups th', (d) => d.map((x) => x.textContent)), ['Uploaded', 'Excel file', 'Products', 'New', 'Changed', 'Same', '']);   // 계정이 꺼져 있으면 '누가' 칸 없음 · 맨 끝 = 받기
  const rows = await pg.$$eval('#ups tbody tr', (d) => d.map((r) => [...r.cells].map((c) => c.textContent)));
  assert.equal(rows.length, 3);
  for (const r of rows) assert.match(r[0], /^[A-Z][a-z]{2} \d{1,2}, \d\d:\d\d$/, r[0]);   // 올린 때 = 날짜 · 시각 (엑셀 날짜 아님)
  assert.deepEqual(rows.map((r) => r.slice(1)), [
    ['Shopee_LG_Mapping_261203.xlsxLive status', 'Live 1 · Not live 1', 'Download'],
    [F2 + 'Main · latest', '6', '1', '1', '4', 'Download'],   // 기준 엑셀 (고른 것이 없으면 가장 최근, 2026-12-09)
    [F1, '5', '5', '0', '0', 'Use as mainDownload']]);
  // 'Download' = 그때 올린 엑셀 그대로 (파일 이름 그대로)
  const [d2] = await Promise.all([pg.waitForEvent('download'), pg.click('#ups tbody tr:nth-child(2) td.dl a')]);
  assert.equal(d2.suggestedFilename(), F2);
  assert.ok(fs.readFileSync(await d2.path()).equals(fs.readFileSync(f2)), 'downloaded = uploaded bytes');
  assert.equal(await pg.isHidden('#xl'), false);   // 받는 동안 화면은 그대로
  // ✕ · Esc · 브라우저 뒤로 가기로 닫기 · 주소 #excel 로 바로 열기
  await pg.click('#xlX'); assert.equal(await pg.isHidden('#xl'), true);
  await pg.click('#xlBtn'); await pg.goBack(); await pg.waitForFunction(() => document.getElementById('xl').hidden);
  assert.equal(await pg.evaluate(() => location.hash), '');
  await pg.goto(`${base}/archive/?lang=en&country=${C}&market=shopee#excel`);
  await pg.waitForFunction(() => !document.getElementById('xl').hidden && document.querySelectorAll('#ups tbody tr').length === 3);
  await pg.keyboard.press('Escape'); assert.equal(await pg.isHidden('#xl'), true);
  assert.equal(await pg.evaluate(() => location.hash), '');
  // Excel 관리 화면에서 올리면 화면을 닫고 결과 줄을 보여 줌
  await pg.click('#xlBtn');
  const F2R = [...MY.map((r, i) => (i === 0 ? [r[0], r[1], r[2] + ' new', r[3], r[4]] : r)), [P[5] + 100, 'LG item 5', LONG, 'MODEL5A', 'Live']];
  const f3 = await file('mass_update_sales_info_20261203080000.xlsx', await fx.shopeeRows(F2R.map((r) => (r[0] === P[5] + 100 ? [r[0], r[1], LONG + ' v3', r[3], r[4]] : r))));   // 한 상품만 바뀐 새 엑셀 (최신 한 장 = 6개 · Live 수는 그대로)
  await pg.setInputFiles('#file', f3);
  await pg.waitForFunction(() => document.getElementById('resT').textContent.startsWith('✓ mass_update_sales_info_20261203080000'));
  assert.equal(await pg.isHidden('#xl'), true);
  await pg.click('#xlBtn');
  assert.equal(await pg.textContent('#histH b'), '4');
  assert.match(await pg.textContent('#ups tbody tr:first-child'), /mass_update_sales_info_20261203080000\.xlsx/);
  await pg.keyboard.press('Escape');
  assert.deepEqual(errors, []);
  // 5개 언어: 총 상품 수 · SKU 총수 · 업로드 기록 버튼 · 실패 문구 (Clinic 이름은 번역하지 않는다)
  const W = { ko: [['4 라이브', '6 SKU'], '설명 칸이 없음', 'Excel 관리', '업로드 기록', 'SKU'], th: [['4 Live', '6 SKU'], 'ไม่มีคอลัมน์คำอธิบาย', 'จัดการ Excel', 'ประวัติการอัปโหลด', 'SKU'],
    de: [['4 Live', '6 SKUs'], 'Keine Beschreibungsspalte', 'Excel verwalten', 'Upload-Verlauf', 'SKUs'], ar: [['4 نشط', '6 SKU'], 'لا يوجد عمود الوصف', 'إدارة Excel', 'سجل الرفع', 'SKU'] };
  const nd = await file('Shopee_media_261204.xlsx', await fx.liveList([[MY[0][0], 'MODEL0A', 'LG 0', 'x']], { head: 'Remarks' }));
  for (const [lang, [tot, err, xl, hist, regd]] of Object.entries(W)) {
    const { pg: p, errors: e } = await open(lang);
    assert.deepEqual(await topLine(p), tot, lang);
    if (lang === 'ar') {   // 좌우 반전: Live 가 오른쪽(시작) · 막대도 오른쪽부터 채움
      const [lv, sk] = await p.$$eval('#all .nums > span:not(.sl)', (d) => d.map((x) => x.getBoundingClientRect().left));
      assert.ok(lv > sk, 'Live first on the right in RTL');
      const [bar, fill] = await p.$$eval('#all .lbar, #all .lbar i', (d) => d.map((x) => x.getBoundingClientRect().right));
      assert.ok(Math.abs(bar - fill) < 1, 'bar fills from the right in RTL');
    }
    assert.equal(await p.textContent('#xlBtn'), xl, lang);
    await p.click('#xlBtn'); assert.equal(await p.$$eval('#ups tbody tr', (r) => r.length), 4, lang);
    assert.deepEqual([await p.textContent('#xlT'), await p.textContent('#histH'), await p.textContent('#xlSt [data-k="regd"] span')], [xl, hist + '4', regd], lang);
    assert.ok(await p.$$eval('#xlSt .xs span', (d) => d.every((x) => x.scrollWidth <= x.clientWidth)), lang + ': number label cut off');
    await p.keyboard.press('Escape');
    await p.setInputFiles('#file', nd);
    await p.waitForFunction(() => document.getElementById('res').classList.contains('bad'));
    assert.equal(await p.textContent('#resT'), `✕ Shopee_media_261204.xlsx · ${err}`, lang);
    assert.deepEqual(e, [], lang);
  }
});
