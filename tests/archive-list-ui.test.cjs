// Archive 진단 화면 (2026-12-02): 판매 상태(Status) · 구성 요소(글 · 스펙 · 이미지, 겹침) · 지금 고칠 것 · CLIA 준비
//   서버: archive.js pdpInfo(구성 요소) · setStatus · summary · list · 이미지 확인(가짜 CDN HEAD 404) · reindex 가 예전 기록의 Status 채우기
//   화면: 합성 기록 + archive/index.html 을 크로미움으로 — 5개 언어(아랍어 RTL) · 기본 Live · 카드 크기 · 카드 렌더 스냅샷(tests/snapshots/archive-cards.html)
//   Playwright · 크로미움이 없으면 화면 테스트만 건너뛴다. 버킷 · 마켓 · 운영 데이터 · LG.com 에 닿지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-ui-'));
process.env.ARCHIVE_DIR = ROOT;
process.on('exit', () => fs.rmSync(ROOT, { recursive: true, force: true }));
const store = require('../crawl-store');
const crawler = require('../crawler-routes');
const catalog = require('../bulk-catalog');
const archive = require('../archive');
const backfill = require('../scripts/archive-backfill.js');
const xlsx = require('../bulk-xlsx');
const fx = require('./fixtures/market-xlsx.cjs');

let pw = null;
try { pw = require('playwright'); } catch (_) {}
async function launch() {
  try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); }
}

const SNAP = path.join(__dirname, 'snapshots', 'archive-cards.html');
const LZ = (h) => `https://th-live-01.slatic.net/p/${h}.png`;
const SP = (h) => `https://cf.shopee.co.th/file/th-11134207-7r98o-${h}`;
const PARA = 'Self-lit OLED pixels switch off completely for perfect black and infinite contrast in every scene.';
const TABLE = [['Model', 'OLED65C5PSA'], ['Screen size', '65"'], ['Resolution', '3840 x 2160'], ['HDR', 'Dolby Vision']];
const art = ({ p = [], spec = [], im = [] }) => `<article class="lzd-article">${p.map((x) => `<p>${x}</p>`).join('')}${spec.length ? `<table>${spec.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>` : ''}${im.map((h) => `<div class="lzd-article-image"><img src="${LZ(h)}"/></div>`).join('')}</article>`;
const ids = (n, tag) => Array.from({ length: n }, (_, i) => `${tag}${i}`);
const sumOf = (o) => Object.values(o).reduce((x, y) => x + y, 0);
const T = (iso) => Date.parse(iso);

// Lazada TH (Status 열 있음): 라이브 7 · 비활성 1
const L = {
  all3: [4300000001, 'LG OLED65C5PSA', art({ p: [PARA], spec: TABLE, im: ids(3, 'a') }), 'OLED65C5PSA.ATM', 'Active'],     // 글+스펙+이미지 3장 · CLIA 준비됨
  ti12: [4300000002, 'LG XG8T', art({ p: [PARA], im: ids(12, 'b') }), 'XG8T.ATH', 'Active'],                              // 글+이미지 12장
  img5: [4300000003, 'LG GP9', art({ im: ids(5, 'c') }), 'GP9.ATH', 'active'],                                            // 이미지만 (소문자 값도 라이브)
  empty: [4300000004, 'LG 43UT8050PSA', '', '43UT8050PSA.ATH', 'Active'],                                                  // 비어 있음
  text: [4300000005, 'LG F2721HTTV', art({ p: [PARA, 'The α9 AI Processor tunes picture and sound to what you watch, automatically.'] }), 'F2721HTTV.ATH', 'Active'],   // 글만
  specOff: [4300000006, 'LG S95TR', art({ spec: TABLE }), 'S95TR.ATH', 'Inactive'],                                       // 스펙만 · 비활성
  broken: [4300000007, 'LG MS2595DIS', art({ p: [PARA], im: [...ids(3, 'd'), 'gone1'] }), 'MS2595DIS.ATH', 'Active'],      // 글+이미지 4장 중 하나 404
  si2: [4300000008, 'LG AS65GDWH0', art({ spec: TABLE, im: ids(2, 'e') }), 'AS65GDWH0.ATH', 'Active'],                    // 스펙+이미지 2장
};
const LONG = Array.from({ length: 50 }, (_, i) => `Line ${i} of a very long marketing paragraph that keeps going for a while.`).join('\n');   // 3,000자 넘음

function isolate(t) {
  t.mock.method(store, 'enabled', () => false);
  t.mock.method(global, 'fetch', async (u, o) => {
    if (/^http:\/\/127\.0\.0\.1/.test(String(u))) return fetchReal(u, o);
    if (o && o.method === 'HEAD') return new Response(null, { status: /gone/.test(String(u)) ? 404 : 200 });   // 가짜 마켓 CDN
    throw new Error('no network: ' + u);
  });
  // CLIA 에 크롤된 제품 하나 (OLED65C5PSA, 태국) — CLIA 준비됨
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-ui-out-'));
  fs.mkdirSync(path.join(out, 'oled65c5psa'));
  t.mock.method(crawler, 'productSummary', (slug) => (slug === 'oled65c5psa' ? { slug, url: 'https://www.lg.com/th/tvs/oled-tvs/oled65c5psa/', country: 'th', title: 'OLED65C5PSA', thumb: '', crawled_at: 0 } : null));
  const old = crawler.OUT_DIR; crawler.OUT_DIR = out; catalog.invalidate();
  t.after(() => { crawler.OUT_DIR = old; catalog.invalidate(); fs.rmSync(out, { recursive: true, force: true }); });
}
const fetchReal = global.fetch;
async function record(upload, buf, { market, country = 'th', at, fileName }) {
  const wb = await xlsx.load(buf), a = require('../bulk-routes').analyze(wb, fileName);
  const r = await archive.recordAll({ upload, buf, wb, analysis: a, rows: archive.rowsOf(a), market, country, fileName, uploadAt: at });
  assert.equal(r.status, 'recorded');
  await archive.checksSettled();
  return r;
}
const item = (m, cc, pid) => archive.getJson(`archive/items/${m}/${cc}/${pid}.json`);

test('percents add up to 100; the rounding gap goes to the largest', () => {
  assert.deepEqual(archive.percents({ a: 1, b: 1, c: 1 }, 3), { a: 34, b: 33, c: 33 });
  assert.deepEqual(archive.percents({ a: 0, b: 0 }, 0), { a: 0, b: 0 });
  for (let n = 1; n < 60; n++) {
    const c = { a: n, b: n * 3 % 7, c: 1, d: n % 5, e: 2 * n, f: 0, g: 3, h: n % 2 };
    assert.equal(sumOf(archive.percents(c, sumOf(c))), 100, `n=${n}`);
  }
});

test('components: text, specs and images can overlap; HTML is read line by line', () => {
  const c = (x) => archive.pdpInfo(x).combo;
  assert.deepEqual(archive.COMBOS, ['text-spec-img', 'text-img', 'spec-img', 'img', 'text-spec', 'text', 'spec', 'none']);
  assert.equal(c(''), 'none');
  assert.equal(c('<article class="lzd-article"><p> </p></article>'), 'none');
  assert.equal(c(PARA), 'text');
  assert.equal(c('Perfect black.\nα9 AI Processor.'), 'text');                            // 짧은 줄 둘 = 글
  assert.equal(c('รุ่น\nTX2521DT5O\nประเภท\nเครื่องซักผ้า'), 'spec');                       // 두 줄씩 항목 · 값
  assert.equal(c('Size: 65"\nHDR: Dolby Vision, HDR10, HLG, HDR10 Pro and Filmmaker Mode'), 'spec');   // '항목: 값' 둘 (긴 값도)
  assert.equal(c(`${PARA}\nModel: OLED65\nSize: 65"\n${SP('x')}`), 'text-spec-img');      // 셋 다
  assert.equal(c(`${SP('x')}\n${SP('y')}`), 'img');
  assert.equal(c(`Model | S95TR\nPower | 810W\n${SP('x')}`), 'spec-img');
  assert.equal(c(L.all3[2]), 'text-spec-img');                                              // Lazada HTML 표(<td>)
  assert.equal(c(L.si2[2]), 'spec-img');
  assert.equal(c(L.text[2]), 'text');
  const both = archive.pdpInfo(`${PARA}\nModel: OLED65\nSize: 65"`);
  assert.deepEqual(both.body, { text: PARA, pairs: [['Model', 'OLED65'], ['Size', '65"']] });   // 글 + 스펙 카드: 문단 뒤 표
  assert.deepEqual(archive.pdpInfo(L.specOff[2]).body, TABLE);                               // HTML 표 → 항목 · 값
  assert.deepEqual(archive.pdpInfo('Model | S95TR\nDTS:X | Yes').body, [['Model', 'S95TR'], ['DTS:X', 'Yes']]);
  assert.equal(archive.pdpInfo(`${PARA}\n${SP('x')}`).body, undefined);                     // 이미지가 있으면 카드는 썸네일
});

test('status from the Status column; summary, diagnostics, priority, broken images, CLIA ready, reindex', async (t) => {
  isolate(t);
  // Lazada TH — Status 열 있음
  await record('ffff000000000001', await fx.lazadaRows(Object.values(L)), { market: 'lazada', at: T('2026-11-11T03:00:00Z'), fileName: 'pc_product_export_1111-10-00-00.xlsx' });
  const live = await archive.summary({ market: 'lazada', country: 'th', status: 'live' });
  assert.deepEqual(live.statuses, { live: 7, 'not-live': 1, unknown: 0 });
  assert.equal(live.total, 7);
  assert.deepEqual(live.combos, { 'text-spec-img': 1, 'text-img': 2, 'spec-img': 1, img: 1, 'text-spec': 0, text: 1, spec: 0, none: 1 });
  assert.equal(sumOf(live.combos), live.total);                     // 조합: 겹치지 않음
  assert.equal(sumOf(live.pct), 100);
  assert.deepEqual(live.elements, { text: 4, spec: 2, img: 5 });   // 요소: 겹침 (합 > 전체)
  assert.deepEqual(live.buckets, { 'img-1-3': 2, 'img-4-7': 2, 'img-8-11': 0, 'img-12': 1 });
  // 지금 고칠 것 (라이브만): 비어 있음 1 · 이미지 없음 1 · 1–3장 2 · 깨짐 1 · 이미지만 1 (Lazada 는 글자 · 장수 한도 없음)
  assert.deepEqual(live.fix, { empty: { n: 1, ready: 0 }, noimg: { n: 1, ready: 0 }, few: { n: 2, ready: 1 }, broken: { n: 1, ready: 0 }, imgonly: { n: 1, ready: 0 } });
  assert.deepEqual([live.fixTotal, live.fixReady], [6, 1]);
  for (const k of Object.keys(live.fix)) assert.equal((await archive.list({ market: 'lazada', country: 'th', status: 'live', fix: k })).total, live.fix[k].n, k);   // 숫자 = 그 목록
  const any = await archive.list({ market: 'lazada', country: 'th', status: 'live', fix: 'any' });
  assert.equal(any.total, live.fixTotal);
  // 우선순위: 비어 있음 > 이미지 없음 > 1–3장(CLIA 준비됨 먼저) > 깨짐 > 이미지만
  assert.deepEqual(any.items.map((x) => x.pid), [L.empty, L.text, L.all3, L.si2, L.broken, L.img5].map((r) => String(r[0])));
  assert.deepEqual(any.items.map((x) => x.ready), [false, false, true, false, false, false]);
  assert.equal((await archive.list({ market: 'lazada', country: 'th', status: 'live', fix: 'any', ready: '1' })).total, live.fixReady);
  assert.equal((await archive.list({ market: 'lazada', country: 'th', status: 'live', fix: 'any', ready: '0' })).total, live.fixTotal - live.fixReady);
  const br = (await archive.list({ market: 'lazada', country: 'th', status: 'live', fix: 'broken' })).items[0];
  assert.deepEqual([br.pid, br.broken, br.imgs, br.flags], [String(L.broken[0]), 1, 4, ['broken']]);   // 가짜 CDN 404 한 장
  const chk = JSON.parse(fs.readFileSync(path.join(ROOT, 'archive/imgcheck/lazada-th.json'), 'utf8'));
  assert.deepEqual([chk[LZ('gone1')].c, chk[LZ('a0')].c], [404, 200]);
  // 요소 · 조합 · 구간 거르기
  assert.equal((await archive.list({ market: 'lazada', country: 'th', status: 'live', el: 'spec' })).total, 2);
  assert.equal((await archive.list({ market: 'lazada', country: 'th', status: 'live', combo: 'text-img' })).total, 2);
  assert.equal((await archive.list({ market: 'lazada', country: 'th', status: 'live', ib: 'img-4-7' })).total, 2);
  // 상태 범위 바꾸기: 전체 8 · 비활성 1 (스펙만)
  assert.deepEqual([(await archive.summary({ market: 'lazada', country: 'th', status: 'all' })).total, (await archive.summary({ market: 'lazada', country: 'th', status: 'not-live' })).combos.spec], [8, 1]);
  const copied = await archive.list({ market: 'lazada', country: 'th', status: 'live', fix: 'any', ids: true });
  assert.deepEqual(copied.ids, any.items.map((x) => x.pid));          // ID 복사 = 그 목록 순서 그대로
  const it1 = await item('lazada', 'th', L.all3[0]);
  assert.deepEqual([it1.status.v, it1.status.by, it1.status.raw, it1.status.upload], ['live', 'status-column', 'Active', 'ffff000000000001']);

  // Shopee TH — Status 열 없음 → 모름. 그다음 Status 열이 있는 파일 → 그 값, 그 뒤 Status 없는 파일은 바꾸지 않음, 더 예전 날짜 파일도 바꾸지 않음
  const S1 = [6300000001, 'LG OLED', `${LONG}\n${SP('s1')}`, 'OLED55C5ZSA'], S2 = [6300000002, 'LG ISC10E', ids(13, 's2_').map(SP).join('\n'), 'ISC10E'], S3 = [6300000003, 'LG XG8T', PARA, 'XG8T'];
  await record('ffff000000000002', await fx.shopeeRows([S1, S2, S3]), { market: 'shopee', at: T('2026-11-05T03:00:00Z'), fileName: 'mass_update_basic_info_20261105100000.xlsx' });
  let sh = await archive.summary({ market: 'shopee', country: 'th', status: 'all' });
  assert.deepEqual(sh.statuses, { live: 0, 'not-live': 0, unknown: 3 });
  assert.equal((await archive.summary({ market: 'shopee', country: 'th', status: 'live' })).total, 0);   // 라이브 근거 없음 → 라이브 0
  // Shopee 한도: 3,000자 초과(S1) · 12장 초과(S2) — 모름 범위에서
  const unk = await archive.summary({ market: 'shopee', country: 'th', status: 'unknown' });
  assert.deepEqual([unk.fix.over.n, unk.fix.imgonly.n, unk.fix.few.n, unk.fix.noimg.n], [2, 1, 1, 1]);
  await record('ffff000000000003', await fx.shopeeRows([[...S1, 'Unlisted'], [...S3, 'Live']]), { market: 'shopee', at: T('2026-11-11T03:00:00Z'), fileName: 'mass_update_sales_info_20261111100000.xlsx' });
  await record('ffff000000000004', await fx.shopeeRows([S1, S2, S3]), { market: 'shopee', at: T('2026-11-20T03:00:00Z'), fileName: 'mass_update_basic_info_20261120100000.xlsx' });
  await record('ffff000000000005', await fx.shopeeRows([[...S3, 'Banned']]), { market: 'shopee', at: T('2026-11-01T03:00:00Z'), fileName: 'mass_update_sales_info_20261101100000.xlsx' });
  sh = await archive.summary({ market: 'shopee', country: 'th', status: 'all' });
  assert.deepEqual(sh.statuses, { live: 1, 'not-live': 1, unknown: 1 });
  const s3 = (await archive.list({ market: 'shopee', country: 'th', status: 'live' })).items[0];
  assert.deepEqual([s3.pid, s3.status, s3.stAt, s3.stFile], [String(S3[0]), 'live', '2026-11-11T10:00:00', 'mass_update_sales_info_20261111100000.xlsx']);

  // reindex: Status 가 없는 예전 기록 → 업로드 원본의 Status 칸에서 (미리 보기는 쓰지 않음)
  const ip = path.join(ROOT, `archive/items/lazada/th/${L.text[0]}.json`), ik = path.join(ROOT, 'archive/index/lazada-th.json');
  const old = JSON.parse(fs.readFileSync(ip, 'utf8')); delete old.status; fs.writeFileSync(ip, JSON.stringify(old));
  const idx = JSON.parse(fs.readFileSync(ik, 'utf8')); delete idx[L.text[0]].st; delete idx[L.text[0]].stAt; delete idx[L.text[0]].stFile; fs.writeFileSync(ik, JSON.stringify(idx));
  assert.equal((await archive.summary({ market: 'lazada', country: 'th', status: 'all' })).statuses.unknown, 1);
  const logs = [];
  const dry = await backfill.reindexAll({ apply: false }, (x) => logs.push(x));
  assert.deepEqual([dry.groups['lazada/th'].lives.found, JSON.parse(fs.readFileSync(ip, 'utf8')).status], [1, undefined]);
  assert.ok(logs.includes('  Status: live 7 · not-live 1 · unknown 0 (업로드 원본 Status 칸에서 새로 1) · 이미지 깨짐 상품 1'), logs.join('\n'));
  await backfill.reindexAll({ apply: true }, () => {});
  assert.equal(JSON.parse(fs.readFileSync(ip, 'utf8')).status.raw, 'Active');
  assert.deepEqual((await archive.summary({ market: 'lazada', country: 'th', status: 'all' })).statuses, { live: 7, 'not-live': 1, unknown: 0 });
  const again = await backfill.reindexAll({ apply: true }, () => {});
  assert.equal(again.changed, 0);   // 멱등
});

test('page: Live by default, fix row, combinations, 5 languages (Arabic RTL), cards same size, snapshot, copy IDs', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  isolate(t);
  const express = require('express');
  const app = express();
  app.use(archive.router);
  app.use(express.static(path.join(__dirname, '..')));
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => { server.close(r); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  // 화면 API 의 기본은 라이브
  assert.equal((await (await fetchReal(`${base}/api/v1/archive/summary?market=lazada&country=th`)).json()).total, 7);
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const open = async (lang, w = 1366) => {
    const pg = await browser.newPage({ viewport: { width: w, height: 900 } });
    const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
    await pg.route(/slatic\.net|shopee\.co\.th/, (r) => r.fulfill({ contentType: 'image/png', body: PNG }));
    await pg.goto(`${base}/archive/?lang=${lang}&country=th&market=lazada`);
    await pg.waitForSelector('#fix .st >> nth=5');
    await pg.waitForFunction(() => document.querySelectorAll('.cd').length === 7);
    t.after(() => pg.close());
    return { pg, errors };
  };
  const nums = (pg, sel) => pg.$$eval(sel, (bs) => bs.map((b) => b.querySelector('b').textContent));
  const LABELS = { en: ['Live', 'To fix', 'All', 'Text+Specs+Images'], ko: ['라이브', '고칠 것', '전체', '글+스펙+이미지'], th: ['ไลฟ์', 'ต้องแก้', 'ทั้งหมด', 'ข้อความ+สเปก+รูป'],
    de: ['Live', 'Zu beheben', 'Alle', 'Text+Specs+Bilder'], ar: ['نشط', 'للإصلاح', 'الكل', 'نص+مواصفات+صور'] };
  for (const lang of Object.keys(LABELS)) {
    const { pg, errors } = await open(lang);
    const [stLive, fixAll, all, c1] = LABELS[lang];
    assert.equal(await pg.textContent('#stSeg [aria-pressed="true"] bdi'), stLive, lang);                        // 기본 Live
    assert.equal(await pg.textContent('#fix [data-f="any"] > span:last-child'), fixAll, lang);
    assert.equal(await pg.textContent('#sum [data-c=""] > span:last-child'), all, lang);
    assert.equal(await pg.textContent('#sum [data-c="text-spec-img"] > span:last-child'), c1, lang);
    assert.deepEqual(await nums(pg, '#fix .st'), ['6', '1', '1', '2', '1', '1'], lang);                                // 고칠 것 · 항목별
    const combos = await nums(pg, '#sum .st');
    assert.equal(combos.slice(1).reduce((x, y) => x + +y, 0), +combos[0], lang);                                        // 조합 합 = 전체
    assert.equal((await pg.$$eval('#sum .st i', (is) => is.map((i) => parseInt(i.textContent, 10)))).reduce((x, y) => x + y, 0), 100, lang);
    assert.equal(await pg.evaluate(() => document.documentElement.dir), lang === 'ar' ? 'rtl' : 'ltr');
    if (lang === 'ar') {
      const [a, b] = await pg.$$eval('#sum .st', (s) => s.slice(0, 2).map((x) => x.getBoundingClientRect().left));
      assert.ok(a > b, 'All tile starts on the right in RTL');
    }
    assert.deepEqual(errors, [], lang);
  }

  const { pg } = await open('en');
  // 고칠 것 우선순위 순서 · CLIA 준비됨 표시 · 상태 표시
  await pg.click('#fix [data-f="any"]');
  await pg.waitForFunction(() => document.querySelectorAll('.cd').length === 6);
  assert.deepEqual(await pg.$$eval('.cd', (cs) => cs.map((c) => c.dataset.pid)), [L.empty, L.text, L.all3, L.si2, L.broken, L.img5].map((r) => String(r[0])));
  assert.equal(await pg.textContent(`.cd[data-pid="${L.all3[0]}"] .mk`), 'CLIA');
  assert.equal(await pg.textContent(`.cd[data-pid="${L.broken[0]}"] .mk`), '1 broken');
  assert.match(await pg.textContent(`.cd[data-pid="${L.all3[0]}"] .lv`), /^Live · Status/);
  assert.deepEqual(await pg.$$eval(`.cd[data-pid="${L.all3[0]}"] .r3 .e`, (es) => es.map((e) => [e.textContent, e.classList.contains('y')])), [['Text', true], ['Specs', true], ['Images 3', true]]);
  // 바로 교체 → 1개 · ID 복사
  await pg.click('#fix [data-r="1"]');
  await pg.waitForFunction(() => document.querySelectorAll('.cd').length === 1);
  await pg.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (x) => { window.__copied = x; }; });
  await pg.click('#copy');
  await pg.waitForFunction(() => window.__copied !== null);
  assert.equal(await pg.evaluate(() => window.__copied), String(L.all3[0]));
  assert.equal(await pg.textContent('#copy'), 'Copied 1');
  // 전체 · Not live
  await pg.click('#sum [data-c=""]');
  await pg.waitForFunction(() => document.querySelectorAll('.cd').length === 7);
  await pg.click('#stSeg [data-st="not-live"]');
  await pg.waitForFunction(() => document.querySelectorAll('.cd').length === 1);
  assert.match(await pg.textContent('.cd .lv'), /^Not live/);
  await pg.click('#stSeg [data-st="live"]');
  await pg.waitForFunction(() => document.querySelectorAll('.cd').length === 7);

  // 카드: 모두 같은 크기 · 테두리, 이미지 없는 카드는 흰 바탕 + 마켓 띠
  await pg.waitForFunction(() => document.querySelectorAll('.cd img.in').length >= 5);
  const geo = await pg.$$eval('.cd', (cs) => cs.map((c) => { const tb = c.querySelector('.tb'), r = c.getBoundingClientRect(), q = tb.getBoundingClientRect(), s = getComputedStyle(c);
    return { w: Math.round(r.width), h: Math.round(r.height), tw: Math.round(q.width), th: Math.round(q.height), border: s.borderTopWidth + ' ' + s.borderTopColor + ' ' + s.borderRadius,
      bg: getComputedStyle(tb).backgroundColor, band: tb.querySelector('.hd') ? getComputedStyle(tb.querySelector('.hd')).backgroundColor : null }; }));
  for (const k of ['w', 'h', 'tw', 'th', 'border']) assert.equal(new Set(geo.map((g) => g[k])).size, 1, `cards differ in ${k}: ${JSON.stringify(geo)}`);
  const noImg = geo.filter((g) => g.band);
  assert.equal(noImg.length, 2);   // 비어 있음 · 글만
  assert.ok(noImg.every((g) => g.bg === 'rgb(255, 255, 255)' && g.band === 'rgb(255, 0, 102)'));   // Lazada 색 (bulk-market.css)
  // 카드 렌더 스냅샷 (이미지 없는 카드 — 구조 · 클래스 · 글) — 바꾸려면 UPDATE_SNAPSHOTS=1
  const snap = (await pg.$$eval('.cd', (cs) => cs.filter((c) => c.querySelector('.tb.pg')).map((c) => c.outerHTML))).join('\n').replace(/ data-w="1"/g, '') + '\n';
  if (process.env.UPDATE_SNAPSHOTS || !fs.existsSync(SNAP)) { fs.mkdirSync(path.dirname(SNAP), { recursive: true }); fs.writeFileSync(SNAP, snap); }
  assert.equal(snap, fs.readFileSync(SNAP, 'utf8'));
  // 누르면 기존 상품 화면 (판매 상태 근거가 위에 작게)
  await pg.click(`.cd[data-pid="${L.text[0]}"]`);
  await pg.waitForSelector('#pA .ab');
  assert.match(await pg.textContent('#iPid'), /Live · Status/);
});
