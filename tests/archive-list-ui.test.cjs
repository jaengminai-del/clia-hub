// Archive → PDP Clinic 화면 (2026-12-02 · 12-03): 판매 상태(Status) · 구성 요소(글 · 스펙 · 이미지, 겹침) · Needs fix / Review / Good
//   서버: archive.js pdpInfo(구성 요소) · setStatus · summary · list · 이미지 확인(가짜 CDN 404) · reindex 가 예전 기록의 Status 채우기
//   화면: 합성 기록 + archive/index.html(PDP Clinic) 을 크로미움으로 — 5개 언어(아랍어 RTL) · 기본 Live · 숫자 칸 · 레일 · 상세 번호 · Fix 넘기기 · 카드 렌더 스냅샷
//   Playwright · 크로미움이 없으면 화면 테스트만 건너뛴다. 버킷 · 마켓 · 운영 데이터 · LG.com 에 닿지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-ui-'));
process.env.ARCHIVE_DIR = ROOT;
process.env.ARCHIVE_IMG_SHARP = '0';   // 선명도(2단계)는 archive-clinic.test.cjs 에서 — 여기선 응답 코드 · 크기만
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
    if (o && o.headers && o.headers.Range) return /gone/.test(String(u)) ? new Response('gone', { status: 404 }) : new Response(Buffer.alloc(8), { status: 206, headers: { 'content-range': 'bytes 0-7/50000' } });   // 가짜 마켓 CDN (앞부분만)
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

test('status from the Status column; summary, Needs fix / Review / Good, broken images, reindex', async (t) => {
  isolate(t);
  // Lazada TH — Status 열 있음
  await record('ffff000000000001', await fx.lazadaRows(Object.values(L)), { market: 'lazada', at: T('2026-11-11T03:00:00Z'), fileName: 'pc_product_export_1111-10-00-00.xlsx' });
  const live = await archive.summary({ market: 'lazada', country: 'th', status: 'live' });
  assert.deepEqual(live.statuses, { live: 7, 'not-live': 1, unknown: 0 });
  assert.equal(live.total, 7);
  assert.deepEqual(live.combos, { 'text-spec-img': 1, 'text-img': 2, 'spec-img': 1, img: 1, 'text-spec': 0, text: 1, spec: 0, none: 1 });
  assert.equal(sumOf(live.combos), live.total);                     // 조합: 겹치지 않음
  assert.equal(sumOf(live.pct), 100);
  // TH = 설명 맨 위에 글 필수. Needs fix: 비어 있음 · 글만(이미지 0장) · 3장 · 2장 · 안 열리는 이미지 · 이미지만(맨 위 글 없음) / Review: 글 98자(12장)
  assert.deepEqual(live.groups, { fix: 6, review: 1, good: 0, downloaded: 0 });
  assert.equal(sumOf(live.groups), live.total);
  const f = live.rail.fix;
  assert.deepEqual([f.nodesc, f.noimg, f.few, f.cantopen, f.mid, f.short, f.testtext, f.notext], [1, 1, 2, 1, 2, 4, 0, 1]);
  assert.deepEqual([live.rail.review.notext, live.rail.review.mid, live.rail.review.short], [0, 0, 1]);
  const fix = await archive.list({ market: 'lazada', country: 'th', status: 'live', group: 'fix' });
  assert.deepEqual(fix.items.map((x) => x.pid).sort(), [L.empty, L.text, L.all3, L.si2, L.broken, L.img5].map((r) => String(r[0])).sort());
  for (const k of Object.keys(f)) assert.equal((await archive.list({ market: 'lazada', country: 'th', status: 'live', group: 'fix', p: k })).total, f[k], k);   // 레일 숫자 = 그 목록
  const br = (await archive.list({ market: 'lazada', country: 'th', status: 'live', group: 'fix', p: 'cantopen', view: true })).items[0];
  assert.deepEqual([br.pid, br.broken, br.imgs, br.dx], [String(L.broken[0]), 1, 4, { short: 1, mid: 1, cantopen: 1 }]);   // 가짜 CDN 404 한 장
  assert.deepEqual(br.view.problems.map((x) => [x.k, x.img ?? null, x.v]), [['short', null, 98], ['mid', null, 4], ['cantopen', 3, 404]]);
  const chk = JSON.parse(fs.readFileSync(path.join(ROOT, 'archive/imgcheck/lazada-th.json'), 'utf8'));
  assert.deepEqual([chk[LZ('gone1')].c, chk[LZ('a0')].c, chk[LZ('a0')].b], [404, 200, 50000]);
  // 상태 범위 바꾸기: 전체 8 · 비활성 1 (스펙만)
  assert.deepEqual([(await archive.summary({ market: 'lazada', country: 'th', status: 'all' })).total, (await archive.summary({ market: 'lazada', country: 'th', status: 'not-live' })).combos.spec], [8, 1]);
  const it1 = await item('lazada', 'th', L.all3[0]);
  assert.deepEqual([it1.status.v, it1.status.by, it1.status.raw, it1.status.upload], ['live', 'status-column', 'Active', 'ffff000000000001']);

  // Shopee TH — Status 열 없음 → 모름. 그다음 Status 열이 있는 파일 → 그 값, 그 뒤 Status 없는 파일은 바꾸지 않음, 더 예전 날짜 파일도 바꾸지 않음
  const S1 = [6300000001, 'LG OLED', `${LONG}\n${SP('s1')}`, 'OLED55C5ZSA'], S2 = [6300000002, 'LG ISC10E', ids(13, 's2_').map(SP).join('\n'), 'ISC10E'], S3 = [6300000003, 'LG XG8T', PARA, 'XG8T'];
  await record('ffff000000000002', await fx.shopeeRows([S1, S2, S3]), { market: 'shopee', at: T('2026-11-05T03:00:00Z'), fileName: 'mass_update_basic_info_20261105100000.xlsx' });
  let sh = await archive.summary({ market: 'shopee', country: 'th', status: 'all' });
  assert.deepEqual(sh.statuses, { live: 0, 'not-live': 0, unknown: 3 });
  assert.equal((await archive.summary({ market: 'shopee', country: 'th', status: 'live' })).total, 0);   // 라이브 근거 없음 → 라이브 0
  // Shopee 3,000자 · 12장 초과는 진단에서 뺐다 (12/3) — S1(3,000자 넘음 · 1장) 은 '이미지 1–3장' 만, S2(13장 · 글 없음) 는 TH 라 'No text'
  const unk = await archive.summary({ market: 'shopee', country: 'th', status: 'unknown' });
  assert.deepEqual([unk.groups.fix, unk.groups.review, unk.rail.fix.few, unk.rail.fix.notext], [3, 0, 1, 1]);
  await record('ffff000000000003', await fx.shopeeRows([[...S1, 'Unlisted'], [...S3, 'Live']]), { market: 'shopee', at: T('2026-11-11T03:00:00Z'), fileName: 'mass_update_sales_info_20261111100000.xlsx' });
  await record('ffff000000000004', await fx.shopeeRows([S1, S2, S3]), { market: 'shopee', at: T('2026-11-20T03:00:00Z'), fileName: 'mass_update_basic_info_20261120100000.xlsx' });
  await record('ffff000000000005', await fx.shopeeRows([[...S3, 'Banned']]), { market: 'shopee', at: T('2026-11-01T03:00:00Z'), fileName: 'mass_update_sales_info_20261101100000.xlsx' });
  // 숫자 = 최신 엑셀 한 장 (2026-12-04): 최신(11/20)에 Status 칸이 없고 그 뒤 상태 목록도 없음 → 예전(11/11) Status 를 끌어오지 않고 전부 모름
  sh = await archive.summary({ market: 'shopee', country: 'th', status: 'all' });
  assert.deepEqual(sh.statuses, { live: 0, 'not-live': 0, unknown: 3 });
  // 더 새 파일(11/25)에 Status 칸 → 그 값만 (빈칸 = 모름)
  await record('ffff000000000006', await fx.shopeeRows([[...S1, 'Unlisted'], [...S2, ''], [...S3, 'Live']]), { market: 'shopee', at: T('2026-11-25T03:00:00Z'), fileName: 'mass_update_sales_info_20261125100000.xlsx' });
  sh = await archive.summary({ market: 'shopee', country: 'th', status: 'all' });
  assert.deepEqual(sh.statuses, { live: 1, 'not-live': 1, unknown: 1 });
  const s3 = (await archive.list({ market: 'shopee', country: 'th', status: 'live' })).items[0];
  assert.deepEqual([s3.pid, s3.status, s3.stAt, s3.stFile], [String(S3[0]), 'live', '2026-11-25T10:00:00', 'mass_update_sales_info_20261125100000.xlsx']);
  assert.equal((await item('shopee', 'th', S1[0])).status.v, 'not-live');

  // reindex: Status 가 없는 예전 기록 → 업로드 원본의 Status 칸에서 (미리 보기는 쓰지 않음)
  const ip = path.join(ROOT, `archive/items/lazada/th/${L.text[0]}.json`), ik = path.join(ROOT, 'archive/index/lazada-th.json');
  const old = JSON.parse(fs.readFileSync(ip, 'utf8')); delete old.status; fs.writeFileSync(ip, JSON.stringify(old));
  const idx = JSON.parse(fs.readFileSync(ik, 'utf8')); delete idx[L.text[0]].st; delete idx[L.text[0]].stAt; delete idx[L.text[0]].stFile; fs.writeFileSync(ik, JSON.stringify(idx));
  // 화면 숫자는 최신 엑셀 원본의 Status 칸을 직접 읽는다 → 목록 줄의 상태가 지워져도 그대로
  assert.equal((await archive.summary({ market: 'lazada', country: 'th', status: 'all' })).statuses.unknown, 0);
  const logs = [];
  const dry = await backfill.reindexAll({ apply: false }, (x) => logs.push(x));
  assert.deepEqual([dry.groups['lazada/th'].lives.found, JSON.parse(fs.readFileSync(ip, 'utf8')).status], [1, undefined]);
  assert.ok(logs.includes('  Status: live 7 · not-live 1 · unknown 0 (업로드 원본 Status 칸에서 새로 1) · 이미지 깨짐 상품 1'), logs.join('\n'));
  assert.ok(logs.includes('  Clinic (live 7): fix 6 · review 1 · good 0 · downloaded 0'), logs.join('\n'));
  await backfill.reindexAll({ apply: true }, () => {});
  assert.equal(JSON.parse(fs.readFileSync(ip, 'utf8')).status.raw, 'Active');
  assert.deepEqual((await archive.summary({ market: 'lazada', country: 'th', status: 'all' })).statuses, { live: 7, 'not-live': 1, unknown: 0 });
  const again = await backfill.reindexAll({ apply: true }, () => {});
  assert.equal(again.changed, 0);   // 멱등
});

test('PDP Clinic page: Live only, left panel (tiles · section cards), cards, one-at-a-time view, History, verdict, Fix hand-off, 5 languages (Arabic RTL), snapshot', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  isolate(t);
  const express = require('express');
  const app = express();
  app.use(archive.router);
  app.use(express.static(path.join(__dirname, '..')));
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => { server.close(r); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await (await fetchReal(`${base}/api/v1/archive/summary?market=lazada&country=th`)).json()).total, 7);   // 화면 API 기본 = 라이브
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const open = async (lang, w = 1440) => {
    const pg = await browser.newPage({ viewport: { width: w, height: 900 } });
    const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
    await pg.route(/slatic\.net|shopee\.co\.th/, (r) => r.fulfill({ status: 404, body: '' }));
    await pg.goto(`${base}/archive/?lang=${lang}&country=th&market=lazada`);
    await pg.waitForFunction(() => document.querySelectorAll('.cd').length === 6 && !document.getElementById('selAll').hidden);
    assert.deepEqual([await pg.$$eval('.cd .ck:checked', (c) => c.length), await pg.isDisabled('#fix')], [0, true], 'nothing is selected at first');
    await pg.click('#selAll');
    await pg.waitForFunction(() => /\d/.test(document.getElementById('fix').textContent));
    t.after(() => pg.close());
    return { pg, errors };
  };
  const LBL = { en: ['Needs fix', 'Fix 6 with CLIA', 'No description', 'Upload new Excel'], ko: ['수정 필요', 'CLIA로 6개 고치기', '설명 없음', '새 엑셀 올리기'],
    th: ['ต้องแก้ไข', 'แก้ 6 รายการด้วย CLIA', 'ไม่มีคำอธิบาย', 'อัปโหลด Excel ใหม่'], de: ['Korrektur nötig', '6 mit CLIA beheben', 'Keine Beschreibung', 'Neues Excel hochladen'],
    ar: ['يحتاج إصلاح', 'أصلح 6 بـ CLIA', 'بلا وصف', 'رفع Excel جديد'] };
  for (const lang of Object.keys(LBL)) {
    const { pg, errors } = await open(lang);
    const [tile, fixB, rail, up] = LBL[lang];
    assert.deepEqual(await pg.$$eval('#tiles .st', (s) => s.map((x) => [x.dataset.g, x.querySelector('b').textContent])), [['fix', '6'], ['review', '1'], ['good', '0']], lang);
    assert.equal(await pg.textContent('#tiles [data-g="fix"] span'), tile, lang);
    assert.ok(await pg.$$eval('#tiles .st span', (s) => s.every((x) => x.scrollWidth <= x.clientWidth)), lang + ': tile label cut off');   // 좁은 칸에서도 자르지 않음
    assert.equal(await pg.textContent('#fix'), fixB, lang);                                           // after Select all
    assert.equal(await pg.textContent('#secs [data-p="nodesc"] span'), rail, lang);
    const GOOD = { en: ['Good', 'Undo'], ko: ['양호', '되돌리기'], th: ['ดี', 'เลิกทำ'], de: ['Gut', 'Rückgängig'], ar: ['جيد', 'تراجع'] }[lang];
    assert.deepEqual([await pg.textContent('#vwFix'), await pg.textContent('#vwGood'), await pg.textContent('#vwUndo')], [tile, ...GOOD], lang);   // 한 장 보기 맨 위 버튼
    assert.equal(await pg.textContent('#up'), up, lang);
    assert.equal(await pg.$$eval('.cd .ck', (c) => c.every((x) => x.checked)), true, lang);
    assert.equal(await pg.evaluate(() => document.documentElement.dir), lang === 'ar' ? 'rtl' : 'ltr');
    if (lang === 'ar') {   // RTL: 첫 숫자 칸이 오른쪽(시작) · 왼쪽 패널은 오른쪽에
      const [a, b] = await pg.$$eval('#tiles .st', (s) => s.slice(0, 2).map((x) => x.getBoundingClientRect().left));
      assert.ok(a > b, 'first tile on the right in RTL');
      assert.ok(await pg.$eval('#side', (x) => x.getBoundingClientRect().left) > 720, 'panel on the right in RTL (left menu 200px on the far right)');
    }
    assert.deepEqual(errors, [], lang);
  }

  const { pg } = await open('en');
  // 왼쪽 패널: 버튼 줄 아래부터 바닥까지 · 폭 300 · 흰 바탕 · 패널 안에서만 스크롤
  const side = await pg.$eval('#side', (x) => { const r = x.getBoundingClientRect(), c = getComputedStyle(x); return { top: Math.round(r.top), bottom: Math.round(r.bottom), w: Math.round(r.width), bg: c.backgroundColor, oy: c.overflowY, top0: Math.round(document.querySelector('.top').getBoundingClientRect().bottom) }; });
  assert.deepEqual([side.top, side.bottom, side.w, side.bg, side.oy], [side.top0, 900, 300, 'rgb(255, 255, 255)', 'auto']);
  // 맨 위 (2026-12-09): 기준 시점 Live · Excluded · To improve 세 칸 + 작은 줄 '8 SKUs' — 숫자 칸 바로 위, 막대 없음
  assert.deepEqual(await pg.$$eval('#all .nums3 > *', (x) => x.map((e) => e.querySelector('b').textContent)), ['7', '0', String(await pg.$$eval('#tiles .st b', (b) => +b[0].textContent + +b[1].textContent))]);
  assert.match(await pg.textContent('#all [data-n=live] i'), /^Live · /);
  assert.equal(await pg.textContent('#all .sub'), '8 SKUs');
  assert.equal(await pg.$('#all .lbar'), null);
  assert.ok(await pg.$eval('#all', (x) => x.getBoundingClientRect().bottom) <= await pg.$eval('#tiles', (x) => x.getBoundingClientRect().top));
  assert.equal(await pg.$('#tot'), null);
  // 상태 정보가 없는 마켓 (Shopee SG — Status 칸 없는 파일): 3 SKUs + No live status, 막대 없음
  await record('ffff0000000000a1', await fx.shopeeRows([0, 1, 2].map((i) => [6400000001 + i, `LG SG ${i}`, PARA, 'XG8T'])), { market: 'shopee', country: 'sg', at: T('2026-12-01T03:00:00Z'), fileName: 'mass_update_basic_info_20261201100000.xlsx' });
  const q0 = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await q0.route(/slatic\.net|shopee\.co\.th/, (r) => r.fulfill({ status: 404, body: '' }));
  await q0.goto(`${base}/archive/?lang=en&country=sg&market=shopee`);
  await q0.waitForFunction(() => !document.getElementById('all').hidden);
  assert.deepEqual(await q0.$$eval('#all .nums > span', (x) => x.map((e) => e.textContent)), ['3SKUs', 'No live status']);
  assert.equal(await q0.$('#all .lbar'), null);
  await q0.close();
  assert.equal(await pg.$('#chips'), null); assert.equal(await pg.$('#rail'), null);
  // Downloaded 칸: 0 이면 안 그림 (3칸) · 있으면 4칸이 한 줄에, 글자는 자르지 않음 (5개 언어)
  assert.equal(await pg.$('#tiles [data-g="downloaded"]'), null);
  for (const lang of ['en', 'ko', 'th', 'de', 'ar']) {
    const q4 = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await q4.route(/\/api\/v1\/archive\/summary/, async (r) => { const res = await r.fetch(); const j = await res.json(); j.groups.downloaded = 12; await r.fulfill({ response: res, json: j }); });
    await q4.goto(`${base}/archive/?lang=${lang}&country=th&market=lazada`);
    await q4.waitForSelector('#tiles [data-g="downloaded"]');
    const t4 = await q4.$$eval('#tiles .st', (s) => { const sd = document.getElementById('side').getBoundingClientRect(); return s.map((x) => { const r = x.getBoundingClientRect(), sp = x.querySelector('span'); return [Math.round(r.top), r.left >= sd.left && r.right <= sd.right, sp.scrollWidth <= sp.clientWidth]; }); });   // 패널 안 (ar 은 오른쪽)
    assert.equal(t4.length, 4, lang);
    assert.ok(t4.every((x) => x[0] === t4[0][0] && x[1] && x[2]), lang + ' ' + JSON.stringify(t4));
    await q4.close();
  }
  // 묶음 카드 3개: 머리줄 = 점 + 대문자 이름 + 합계 · 줄 = 문제 이름(14.5px) + 개수 알약 · 0 은 맨 아래 흐린 한 줄 · 아이콘 없음
  const secs = await pg.$$eval('#secs .sec', (ss) => ss.map((x) => ({ sec: x.dataset.sec, head: getComputedStyle(x.querySelector('h3')).textTransform + ' ' + x.querySelector('h3 span').textContent, total: x.querySelector('h3 b').textContent,
    dot: getComputedStyle(x.querySelector('h3 i')).backgroundColor, rows: [...x.querySelectorAll('.rw')].map((r) => [r.dataset.p, r.querySelector('b').textContent]), zero: [...x.querySelectorAll('.z span')].map((z) => z.textContent) })));
  // 머리줄 합계 = 그 묶음 문제가 하나라도 있는 상품 수 (숫자 칸과 같은 단위 — 줄 알약의 합이 아님). 목록 API 의 상품별 문제로 따로 센다
  const fixItems = (await (await fetchReal(`${base}/api/v1/archive/list?market=lazada&country=th&group=fix&limit=100`)).json()).items;
  const SECK = { missing: ['nodesc', 'noimg', 'few', 'testtext', 'notext'], broken: ['small', 'blurry', 'repeated', 'cantopen'], better: ['mid', 'short'] };
  const want = Object.fromEntries(Object.entries(SECK).map(([k, ks]) => [k, String(fixItems.filter((x) => x.rail.some((r) => ks.includes(r))).length)]));
  assert.deepEqual(secs.map((x) => [x.sec, x.head, x.total, x.rows]), [
    ['missing', 'uppercase Missing', want.missing, [['nodesc', '1'], ['noimg', '1'], ['few', '2'], ['notext', '1']]],
    ['broken', 'uppercase Looks broken', want.broken, [['cantopen', '1']]],
    ['better', 'uppercase Could be better', want.better, [['mid', '2'], ['short', '4']]]]);
  assert.ok(+want.better < 6, 'a product with two "better" problems is counted once: ' + want.better);   // 알약 합(2 + 4)보다 적다
  assert.ok(secs.every((x) => +x.total <= 6));   // 어느 묶음도 Needs fix 6개를 넘지 않는다
  assert.deepEqual(secs.map((x) => x.dot), ['rgb(165, 0, 52)', 'rgb(165, 0, 52)', 'rgb(168, 162, 154)']);   // Fix 쪽 heritage · Could be better 회색
  for (const x of secs) assert.ok(x.zero.every((z) => / · 0$/.test(z)), JSON.stringify(x.zero));
  assert.ok(secs[0].zero.includes('Test text · 0'), JSON.stringify(secs[0].zero));
  const rw = await pg.$eval('#secs .rw', (r) => { const c = getComputedStyle(r), b = getComputedStyle(r.querySelector('b')); return [c.fontSize, Math.round(r.getBoundingClientRect().height), b.backgroundColor, b.color]; });
  assert.deepEqual(rw, ['14.5px', 42, 'rgb(251, 239, 243)', 'rgb(165, 0, 52)']);
  assert.equal(await pg.$eval('#secs .sec.better .rw b', (b) => getComputedStyle(b).color), 'rgb(74, 69, 64)');
  assert.equal(await pg.$$eval('#side svg, #side img, #side .lg', (x) => x.length), 0);
  assert.equal(await pg.$('#secs [data-p="all"]'), null);
  // 고른 줄: 연한 빨강 바탕 + 왼쪽 3px heritage 막대 + 굵게 → 그 문제만 · 다시 누르면 전부
  await pg.click('#secs [data-p="short"]');
  await pg.waitForFunction(() => document.querySelectorAll('.cd').length === 4);
  assert.deepEqual(await pg.$eval('#secs [data-p="short"]', (r) => { const c = getComputedStyle(r), m = getComputedStyle(r, '::before'); return [r.getAttribute('aria-pressed'), c.backgroundColor, c.fontWeight, m.width, m.backgroundColor]; }),
    ['true', 'rgb(251, 239, 243)', '700', '3px', 'rgb(165, 0, 52)']);
  await pg.click('#secs [data-p="short"]');
  await pg.waitForFunction(() => document.querySelectorAll('.cd').length === 6);
  // 카드 격자: 패널 오른쪽 전체 · 1440 에서 한 줄 5개 (2026-12-17 왼쪽 메뉴 200px 가 생김 — 예전 6개) · 세로 3:4
  const tops = await pg.$$eval('.cd', (cs) => cs.map((c) => Math.round(c.getBoundingClientRect().top)));
  assert.equal(tops.filter((x) => x === tops[0]).length, 5);
  assert.equal(await pg.$eval('.gal', (g) => getComputedStyle(g).gridTemplateColumns.split(' ').length), 5);
  assert.ok(await pg.$eval('.cd', (c) => c.getBoundingClientRect().left) > 300);
  const cv = await pg.$eval('.cv', (c) => c.getBoundingClientRect());
  assert.ok(Math.abs(cv.height / cv.width - 4 / 3) < 0.02, JSON.stringify(cv));
  // 이미지 없음 카드: 글 아래 빈 자리 빗금
  assert.ok(await pg.$(`.cd[data-pid="${L.text[0]}"] .pg.noimg .fill`));
  assert.equal(await pg.isHidden('#notin'), true);
  // 카드: 문제 수 빨간 숫자 · 아래 한 줄 · 설명 없음은 통째로 빗금
  const brCard = `.cd[data-pid="${L.broken[0]}"]`;
  assert.deepEqual([await pg.textContent(`${brCard} .n`), await pg.textContent(`${brCard} .cm2 span`)], ['3', "Can't open · 4–7 images · Short text"]);
  assert.equal(await pg.textContent(`.cd[data-pid="${L.empty[0]}"] .pg.nodesc`), 'No description');
  assert.equal(await pg.$$eval(`${brCard} .im.bad`, (x) => x.length), 1);   // 안 열리는 이미지만 빨간 테두리
  // 선택 해제 → Fix 5
  await pg.click(`.cd[data-pid="${L.empty[0]}"] .ck`);
  assert.equal(await pg.textContent('#fix'), 'Fix 5 with CLIA');
  // 한 장씩 보기 (오른쪽 패널 없음): 가운데 큰 PDP · 옆 문제 목록 (번호 1:1) · 맨 위 n / N · [Needs fix] [Good] · ✕
  const order = await pg.$$eval('.cd', (cs) => cs.map((c) => c.dataset.pid));
  const bi = order.indexOf(String(L.broken[0]));
  await pg.click(`${brCard} .cv`);
  await pg.waitForSelector('#vw:not([hidden]) #vwL [data-k]');
  assert.equal(await pg.$('#dp'), null);
  assert.equal(await pg.textContent('#vwN'), `Needs fix · ${bi + 1} / 6`);   // 묶음 이름 · n / N
  assert.deepEqual([await pg.textContent('#vwFix'), await pg.textContent('#vwGood'), await pg.isHidden('#vwUndo')], ['Needs fix', 'Good', true]);
  assert.match(await pg.textContent('#vwCap'), new RegExp(String(L.broken[0])));
  assert.deepEqual(await pg.$$eval('#vwL [data-k]', (b) => b.map((x) => x.textContent)), ['1Short text · 98 chars', '24 images', "3Can't open · image 4 · HTTP 404"]);
  const on = '#vw .vc.on';
  assert.equal(await pg.textContent(`${on} .blk.im.bad .mk b`), '3');
  assert.deepEqual(await pg.$$eval(`${on} .top0 b`, (b) => b.map((x) => x.textContent)), ['1', '2']);   // 설명 단위 문제는 맨 위 자리에
  // 가운데 카드가 크고(목록 카드의 2배 넘게), 문제 목록은 바로 옆, 이전 · 다음 장은 양옆에 일부
  const [cc, ll] = await Promise.all([pg.$eval(on, (c) => c.getBoundingClientRect().toJSON()), pg.$eval('#vwL', (c) => c.getBoundingClientRect().toJSON())]);
  assert.ok(cc.width > 400 && cc.height > 600, JSON.stringify(cc));
  assert.ok(ll.left > cc.right && ll.left - cc.right < 24 && Math.abs(ll.top - cc.top) < 2, JSON.stringify([cc, ll]));
  const sides = await pg.$$eval('#vw .vc:not(.on)', (cs) => cs.map((c) => c.getBoundingClientRect()).filter((r) => r.right > 0 && r.left < innerWidth).length);
  assert.ok(sides >= 1);
  // 가운데 PDP 는 기본이 원본 그대로: 빨간 테두리 · 번호 · 빗금 · 회색 칸 · 흐리게 없음 (양옆 카드도)
  await pg.mouse.move(5, 890);
  const look = () => pg.evaluate(() => {
    const c = document.querySelector('#vw .vc.on'), im = c.querySelector('.blk.im.bad');
    return { mking: document.getElementById('vw').classList.contains('mking'), border: getComputedStyle(c).borderTopColor,
      badges: [...c.querySelectorAll('.mk')].filter((x) => getComputedStyle(x).display !== 'none').length, top0: getComputedStyle(c.querySelector('.top0')).display,
      ring: getComputedStyle(im.querySelector('i')).boxShadow, hatch: [...c.querySelectorAll('.pg .im')].some((x) => getComputedStyle(x).backgroundImage !== 'none'),
      dim: [...c.querySelectorAll('[data-p] .mk')].filter((x) => getComputedStyle(x).opacity !== '1').length, lit: c.querySelector('.vsc .lit') === im, pick: c.querySelector('.vsc').classList.contains('pick'),
      side: [...document.querySelectorAll('#vw .vc:not(.on)')].every((x) => [...x.querySelectorAll('.mk')].every((m) => getComputedStyle(m).display === 'none') && [...x.querySelectorAll('.im.bad i')].every((i) => getComputedStyle(i).boxShadow === 'none')) };
  });
  const L0 = await look();
  assert.deepEqual([L0.mking, L0.badges, L0.top0, L0.ring, L0.hatch, L0.side, L0.border === 'rgb(165, 0, 52)'], [false, 0, 'none', 'none', false, true, false], JSON.stringify(L0));
  // 문제 목록 위에 마우스 → 모든 문제 마킹 (가운데 카드만)
  const lb = await pg.$eval('#vwL', (x) => x.getBoundingClientRect().toJSON());
  await pg.mouse.move(lb.right - 6, lb.bottom - 4);
  await pg.waitForFunction(() => document.getElementById('vw').classList.contains('mking'));
  const L1 = await look();
  assert.deepEqual([L1.badges > 0, L1.top0, /253, 49, 46/.test(L1.ring), L1.pick, L1.dim, L1.side, L1.border], [true, 'flex', true, false, 0, true, 'rgb(165, 0, 52)'], JSON.stringify(L1));
  // 한 줄에 마우스 → 그 문제 마킹은 진하게 (나머지는 옅게) · 그 자리로 스크롤
  await pg.hover('#vwL [data-k="2"]');
  await pg.waitForFunction(() => document.querySelector('#vw .vc.on .vsc').classList.contains('pick'));
  const L2 = await look();
  assert.ok(L2.lit && /5px/.test(L2.ring), JSON.stringify(L2));
  await pg.waitForFunction(() => { const sc = document.querySelector('#vw .vc.on .vsc'), b = sc.querySelector('.blk.lit'); return Math.abs(sc.scrollTop - Math.min(b.offsetTop - 24, sc.scrollHeight - sc.clientHeight)) < 4; });
  // 목록을 벗어나면 다시 원본
  await pg.mouse.move(5, 890);
  await pg.waitForFunction(() => !document.getElementById('vw').classList.contains('mking'));
  assert.equal((await look()).badges, 0);
  // 줄을 누르면 고정 (목록을 벗어나도 남음 — 터치 화면도) · 다시 누르거나 Esc 로 해제 (Esc 는 먼저 해제, 그다음 닫기)
  await pg.click('#vwL [data-k="2"]');
  await pg.mouse.move(5, 890);
  const L3 = await look();
  assert.deepEqual([L3.mking, L3.pick, L3.lit, await pg.$eval('#vwL [data-k="2"]', (b) => b.classList.contains('on'))], [true, true, true, true]);
  await pg.keyboard.press('Escape');
  assert.deepEqual([(await look()).mking, await pg.isHidden('#vw')], [false, false]);
  await pg.click('#vwL [data-k="2"]'); await pg.mouse.move(5, 890);
  await pg.click('#vwL [data-k="2"]'); await pg.mouse.move(5, 890);
  assert.equal((await look()).mking, false);
  // 목록 화면의 카드 썸네일 마킹은 그대로
  assert.equal(await pg.$eval(`${brCard} .blk.im.bad i`, (i) => /253, 49, 46/.test(getComputedStyle(i).boxShadow)), true);
  // ← → · 화살표 · 옆 장 누르기
  await pg.keyboard.press('ArrowRight');
  await pg.waitForFunction((n) => document.getElementById('vwN').textContent.endsWith(` ${n} / 6`), bi + 2);
  await pg.keyboard.press('ArrowLeft');
  await pg.waitForFunction((n) => document.getElementById('vwN').textContent.endsWith(` ${n} / 6`), bi + 1);
  // History (버전 · 원래 엑셀) — 문제 목록 아래 작은 글자 링크 (버튼 모양 아님)
  assert.deepEqual(await pg.$eval('#vwL [data-h="1"]', (b) => { const c = getComputedStyle(b); return [b.textContent, c.borderTopStyle, c.textDecorationLine, parseFloat(c.fontSize) < 13, c.backgroundColor]; }),
    ['History', 'none', 'underline', true, 'rgba(0, 0, 0, 0)']);
  await pg.click('#vwL [data-h="1"]');
  await pg.waitForSelector('#vwL .vs button');
  assert.match(await pg.textContent('#vwL .vs button'), /^v1 Uploaded/);
  await pg.click('#vwL [data-h="0"]');
  await pg.waitForSelector('#vwL [data-k]');
  await pg.keyboard.press('Escape');
  assert.equal(await pg.isHidden('#vw'), true);
  // 카드 렌더 스냅샷 (구조 · 클래스 · 글) — 바꾸려면 UPDATE_SNAPSHOTS=1
  const snap = (await pg.$$eval('.cd', (cs) => cs.map((c) => c.outerHTML))).join('\n').replace(/ data-w="1"/g, '').replace(/ style="--k:[^"]*"/g, '') + '\n';
  if (process.env.UPDATE_SNAPSHOTS || !fs.existsSync(SNAP)) { fs.mkdirSync(path.dirname(SNAP), { recursive: true }); fs.writeFileSync(SNAP, snap); }
  assert.equal(snap, fs.readFileSync(SNAP, 'utf8'));
  // Fix 5 with CLIA → 저장해 둔 가장 최근 업로드 + 고른 5개 → 벌크 Check
  //   벌크 화면은 저장해 둔 파일을 받아 그대로 올린다 (여기선 올리기 요청만 잡아서 본다 — 매칭 · 준비는 bulk 테스트)
  let posted = null;
  await pg.route(/\/api\/v1\/bulk\/upload/, (r) => { posted = { url: r.request().url(), body: r.request().postDataBuffer() }; r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"test stop"}' }); });
  await pg.route(/\/api\/v1\/bulk\/config/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await pg.click('#fix');
  await pg.waitForURL(/\/bulk\/\?check=1&clinic=[0-9a-f]{24}&channel=lazada&corp=th&lang=en/);
  const token = /clinic=([0-9a-f]{24})/.exec(pg.url())[1];
  const info = await (await fetchReal(`${base}/api/v1/archive/clinic/${token}`)).json();
  assert.deepEqual(info.pids.sort(), [L.text, L.all3, L.si2, L.broken, L.img5].map((r) => String(r[0])).sort());
  await pg.waitForFunction(() => !document.getElementById('clinicTag').classList.contains('hidden'));
  assert.equal(await pg.textContent('#clinicTag'), 'From Clinic');
  for (let i = 0; i < 50 && !posted; i++) await pg.waitForTimeout(100);
  const file = Buffer.from(await (await fetchReal(`${base}/api/v1/archive/clinic/${token}/file`)).arrayBuffer());
  assert.ok(posted && posted.body.equals(file), 'bulk page uploads the stored file as is');
  assert.match(posted.url, /name=pc_product_export_1111-10-00-00\.xlsx&country=th&check=1&async=1/);

  // 사람 판정: [Good] → 저장 → 다음 장 · 돌아가면 눌린 모양 + 'Set manually'(계정 꺼짐) · Undo · 닫으면 묶음이 바뀜 · 마지막 장 뒤엔 목록으로
  const { pg: q, errors: qe } = await open('en');
  const first = await q.$eval('.cd', (c) => c.dataset.pid);
  await q.click('.cd .cv');
  await q.waitForSelector('#vw:not([hidden]) .vc.on');
  assert.equal(await q.textContent('#vwN'), 'Needs fix · 1 / 6');
  await q.click('#vwGood');
  await q.waitForFunction(() => document.getElementById('vwN').textContent === 'Needs fix · 2 / 6');
  await q.keyboard.press('ArrowLeft');
  await q.waitForFunction(() => document.getElementById('vwN').textContent === 'Needs fix · 1 / 6');
  assert.deepEqual([await q.getAttribute('#vwGood', 'aria-pressed'), await q.getAttribute('#vwFix', 'aria-pressed'), await q.isHidden('#vwUndo'), await q.textContent('#vwCap em')], ['true', 'false', false, 'Set manually']);
  await q.click('#vwUndo');
  await q.waitForFunction(() => document.getElementById('vwUndo').hidden);
  assert.equal(await q.getAttribute('#vwGood', 'aria-pressed'), 'false');
  await q.click('#vwGood');
  await q.waitForFunction(() => document.getElementById('vwN').textContent === 'Needs fix · 2 / 6');
  await q.keyboard.press('Escape');
  await q.waitForFunction(() => document.querySelector('#tiles [data-g="good"] b').textContent === '1');
  assert.equal(await q.textContent('#tiles [data-g="fix"] b'), '5');
  assert.equal(await q.textContent('#fix'), 'Fix 5 with CLIA');   // Good 으로 보낸 것은 Fix with CLIA 대상에서 빠짐
  await q.click('#tiles [data-g="good"]');
  await q.waitForFunction((p) => !!document.querySelector(`.cd[data-pid="${p}"]`), first);
  // Good 묶음 카드: 빨간 숫자 · 빨간 테두리 · 빗금 없이 'Set manually' 작은 표시만 (계정이 꺼져 있어 누군지 모름)
  assert.equal(await q.textContent(`.cd[data-pid="${first}"] .cm2 em`), 'Set manually');
  assert.deepEqual(await q.$eval(`.cd[data-pid="${first}"]`, (c) => [c.classList.contains('ok'), !!c.querySelector('.n'), !!c.querySelector('.cm2 span'),
    [...c.querySelectorAll('.pg .im, .pg .fill, .pg.nodesc')].every((x) => getComputedStyle(x).backgroundImage === 'none'),
    [...c.querySelectorAll('.pg .im.bad i')].every((x) => getComputedStyle(x).boxShadow === 'none')]), [true, false, false, true, true]);
  // 한 장 보기에서는 진단(문제 목록)이 그대로
  await q.click(`.cd[data-pid="${first}"]`);
  await q.waitForFunction(() => document.getElementById('vwN').textContent === 'Good · 1 / 1');
  assert.ok(await q.$$eval('#vwL [data-k]', (b) => b.length) > 0);
  await q.keyboard.press('Escape');
  const it = await item('lazada', 'th', first);
  assert.deepEqual([it.verdict.v, it.verdicts.map((x) => x.v)], ['good', ['good', null, 'good']]);
  // 마지막 장에서 정하면 목록으로
  await q.click('#tiles [data-g="fix"]');
  await q.waitForFunction(() => document.querySelectorAll('.cd').length === 5);
  await q.click('.cd >> nth=4');
  await q.waitForFunction(() => document.getElementById('vwN').textContent === 'Needs fix · 5 / 5');
  await q.click('#vwFix');
  await q.waitForFunction(() => document.getElementById('vw').hidden);
  assert.deepEqual(qe, []);
});
