// Archive 목록 화면 (2026-12-01): 숫자 줄 맨 앞 '전체' · 유형별 비율(합 100%, 필터 범위 기준) · 이미지 없는 카드(글 · 스펙 · 비어 있음)
//   서버: archive.js summary · percents · pdpInfo 본문 · 예전 목록 줄 본문 채우기
//   화면: 합성 기록 + archive/index.html 을 크로미움으로 — 5개 언어(아랍어 RTL) · 카드 크기 · 카드 렌더 스냅샷(tests/snapshots/archive-cards.html)
//   Playwright · 크로미움이 없으면 화면 테스트만 건너뛴다. 버킷 · 마켓 · 운영 데이터에 닿지 않는다.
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
const archive = require('../archive');
const xlsx = require('../bulk-xlsx');
const fx = require('./fixtures/market-xlsx.cjs');

let pw = null;
try { pw = require('playwright'); } catch (_) {}
async function launch() {
  try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); }
}

const SNAP = path.join(__dirname, 'snapshots', 'archive-cards.html');
const IMG = (i) => `https://cf.shopee.co.th/file/th-11134207-7r98o-ui${i}`;
const TEXT = 'LG OLED evo – Brilliance in every frame.\n\nSelf-lit pixels switch off completely for perfect black.\nThe α9 AI Processor tunes picture and sound.\n\nWhat\'s in the box: TV, stand, remote.';
const SPEC_PIPE = 'Model | S95TR\nChannels | 9.1.5\nDTS:X | Yes\nPower | 810W';
const SPEC_TWO = 'รุ่น\nF2721HTTV\nความจุ\n21 กก.\nมอเตอร์\nAI Direct Drive';
const sum100 = (pct) => Object.values(pct).reduce((x, y) => x + y, 0);

function isolate(t) {
  t.mock.method(store, 'enabled', () => false);
  t.mock.method(global, 'fetch', async (u, o) => { if (/^http:\/\/127\.0\.0\.1/.test(String(u))) return fetchReal(u, o); throw new Error('no network: ' + u); });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-ui-out-'));
  const old = crawler.OUT_DIR; crawler.OUT_DIR = out;
  t.after(() => { crawler.OUT_DIR = old; fs.rmSync(out, { recursive: true, force: true }); });
}
const fetchReal = global.fetch;
async function record(upload, rows, { country = 'th', at = Date.now() } = {}) {
  const name = `mass_update_basic_info_${new Date(at).toISOString().replace(/\D/g, '').slice(0, 14)}.xlsx`;   // 파일 이름의 export 시각 = 그 업로드 때
  const buf = await fx.shopeeRows(rows), wb = await xlsx.load(buf), a = require('../bulk-routes').analyze(wb, name);
  const r = await archive.recordAll({ upload, buf, wb, analysis: a, rows: archive.rowsOf(a), market: 'shopee', country, fileName: name, uploadAt: at });
  assert.equal(r.status, 'recorded');
}

test('percents add up to 100; the rounding gap goes to the largest type', () => {
  assert.deepEqual(archive.percents({ a: 1, b: 1, c: 1 }, 3), { a: 34, b: 33, c: 33 });
  assert.deepEqual(archive.percents({ a: 2, b: 1, c: 0 }, 3), { a: 67, b: 33, c: 0 });
  const p = archive.percents({ none: 1, text: 1, spec: 1, 'img-1-3': 1, 'img-4-7': 1, 'img-8-11': 1, 'img-12': 1 }, 7);   // 14.29 × 7 = 98 → +2
  assert.equal(sum100(p), 100);
  const q = archive.percents({ a: 90, b: 71, c: 207, d: 36, '?': 1 }, 405);
  assert.deepEqual([sum100(q), q.c], [100, 51]);
  assert.deepEqual(archive.percents({ a: 0, b: 0 }, 0), { a: 0, b: 0 });   // 상품 없음: 0%
  for (let n = 1; n < 60; n++) {   // 여러 크기 · 치우친 분포
    const c = { a: n, b: n * 3 % 7, c: 1, d: n % 5, e: 2 * n };
    assert.equal(sum100(archive.percents(c, Object.values(c).reduce((x, y) => x + y, 0))), 100, `n=${n}`);
  }
});

test('description body for cards: paragraphs kept, spec pairs split on the shared separator', () => {
  assert.equal(archive.pdpInfo(TEXT).body, TEXT);
  assert.deepEqual(archive.pdpInfo(SPEC_PIPE).body, [['Model', 'S95TR'], ['Channels', '9.1.5'], ['DTS:X', 'Yes'], ['Power', '810W']]);
  assert.deepEqual(archive.pdpInfo(SPEC_TWO).body, [['รุ่น', 'F2721HTTV'], ['ความจุ', '21 กก.'], ['มอเตอร์', 'AI Direct Drive']]);
  assert.deepEqual(archive.pdpInfo('Size: 65"\nRes: 4K').body, [['Size', '65"'], ['Res', '4K']]);
  assert.equal(archive.pdpInfo('<article><p>One</p><p>Two</p></article>').body, 'One\nTwo');   // HTML 문단은 줄 하나씩
  assert.ok(archive.pdpInfo('word '.repeat(400)).body.length <= 700);
  assert.equal(archive.pdpInfo('').body, undefined);
  assert.equal(archive.pdpInfo(IMG(1)).body, undefined);
});

test('summary: total and percents follow country, search and date filters; old index rows get a body', async (t) => {
  isolate(t);
  const now = Date.now(), old = now - 40 * 864e5;
  await record('aaaa000000000001', [[7000000001, 'LG OLED', TEXT, 'OLED65C5PSA'], [7000000002, 'LG S95TR', SPEC_PIPE, 'S95TR'], [7000000003, 'LG F2721', SPEC_TWO, 'F2721HTTV'],
    [7000000004, 'LG 43UT', ' ', '43UT8050PSA'], [7000000005, 'LG QNED', `${IMG(1)}\n${IMG(2)}`, 'QNED86']], { at: now });
  await record('aaaa000000000002', [[7000000006, 'LG OLED old', TEXT + ' old', 'OLED55B4PSA'], [7000000007, 'LG XG8T', `${IMG(3)}`, 'XG8T'], [7000000008, 'LG GR', `${IMG(4)}\n${IMG(5)}\n${IMG(6)}\n${IMG(7)}`, 'GRX257']], { at: old });
  await record('aaaa000000000003', [[8000000001, 'LG SG', TEXT, 'OLED77G5PSA'], [8000000002, 'LG SG2', ' ', 'MS2595DIS']], { country: 'sg', at: now });

  const all = await archive.summary({ market: 'shopee', country: 'th' });
  assert.deepEqual([all.total, all.counts, all.unknown], [8, { none: 1, text: 2, spec: 2, 'img-1-3': 2, 'img-4-7': 1, 'img-8-11': 0, 'img-12': 0 }, 0]);
  assert.deepEqual(all.pct, { none: 13, text: 24, spec: 25, 'img-1-3': 25, 'img-4-7': 13, 'img-8-11': 0, 'img-12': 0 });   // 12.5 → 13 둘 = 101, 넘친 1 은 가장 큰 칸(같으면 앞 — text)에서
  assert.equal(sum100(all.pct), 100);
  const sg = await archive.summary({ market: 'shopee', country: 'sg' });
  assert.deepEqual([sg.total, sg.counts.text, sg.counts.none, sg.pct.text, sg.pct.none], [2, 1, 1, 50, 50]);
  const q = await archive.summary({ market: 'shopee', country: 'th', q: 'oled' });
  assert.deepEqual([q.total, q.counts.text, q.pct.text, sum100(q.pct)], [2, 2, 100, 100]);
  const recent = await archive.summary({ market: 'shopee', country: 'th', days: 30 });
  assert.deepEqual([recent.total, recent.counts['img-4-7'], sum100(recent.pct)], [5, 0, 100]);
  const none = await archive.summary({ market: 'shopee', country: 'th', q: 'no such model' });
  assert.deepEqual([none.total, sum100(none.pct)], [0, 0]);
  // 예전 목록 줄(본문 없음) → 목록이 상품 기록에서 채운다
  const ik = path.join(ROOT, 'archive/index/shopee-th.json');
  const idx = JSON.parse(fs.readFileSync(ik, 'utf8'));
  for (const e of Object.values(idx)) delete e.body;
  fs.writeFileSync(ik, JSON.stringify(idx));
  const sp = await archive.list({ market: 'shopee', country: 'th', pdp: 'spec' });
  assert.deepEqual(sp.items.map((x) => x.body[0][0]).sort(), ['Model', 'รุ่น']);
  const tx = await archive.list({ market: 'shopee', country: 'th', pdp: 'text' });
  assert.ok(tx.items.every((x) => x.body.startsWith('LG OLED evo') && x.body.includes('\n\n')));
  assert.ok((await archive.list({ market: 'shopee', country: 'th', pdp: 'none' })).items.every((x) => x.body === undefined));
});

test('page: All tile, percents, 5 languages (Arabic RTL), cards same size, card snapshot', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  isolate(t);
  const now = Date.now();
  await record('bbbb000000000001', [[7100000001, 'LG OLED', TEXT, 'OLED65C5PSA'], [7100000002, 'LG S95TR', SPEC_PIPE, 'S95TR'], [7100000003, 'LG F2721', SPEC_TWO, 'F2721HTTV'],
    [7100000004, 'LG 43UT', ' ', '43UT8050PSA'], [7100000005, 'LG QNED', `${IMG(1)}\n${IMG(2)}`, 'QNED86'], [7100000006, 'LG GR', Array.from({ length: 12 }, (_, i) => IMG(10 + i)).join('\n'), 'GRX257']], { country: 'uk', at: now });
  const express = require('express');
  const app = express();
  app.use(archive.router);
  app.use(express.static(path.join(__dirname, '..')));
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => { server.close(r); server.closeAllConnections(); }));   // 브라우저 keep-alive 연결이 남아 있어도 끝나게
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const open = async (lang, w = 1366) => {
    const pg = await browser.newPage({ viewport: { width: w, height: 900 } });
    const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
    await pg.route(/cf\.shopee\.co\.th/, (r) => r.fulfill({ contentType: 'image/png', body: PNG }));
    await pg.goto(`${base}/archive/?lang=${lang}&country=uk`);
    await pg.waitForSelector('.st >> nth=7');
    await pg.waitForSelector('.cd >> nth=5');
    t.after(() => pg.close());
    return { pg, errors };
  };
  const tiles = (pg) => pg.$$eval('.st', (s) => s.map((b) => ({ t: b.dataset.t, n: b.querySelector('b').textContent, pct: (b.querySelector('i') || {}).textContent || null, label: b.querySelector(':scope > span:last-child').textContent, on: b.getAttribute('aria-pressed') })));

  const ALL = { en: 'All', ko: '전체', th: 'ทั้งหมด', de: 'Alle', ar: 'الكل' };
  for (const lang of Object.keys(ALL)) {
    const { pg, errors } = await open(lang);
    const ts = await tiles(pg);
    assert.equal(ts.length, 8, lang);
    assert.deepEqual([ts[0].t, ts[0].n, ts[0].label, ts[0].on, ts[0].pct], ['', '6', ALL[lang], 'true', null], lang);   // 맨 앞 '전체' · 기본 선택
    assert.equal(ts.slice(1).reduce((x, s) => x + parseInt(s.pct, 10), 0), 100, lang);                                  // 비율 합 100
    assert.equal(ts.slice(1).reduce((x, s) => x + +s.n, 0), 6, lang);                                                     // 합계 = 전체
    assert.equal(await pg.evaluate(() => document.documentElement.dir), lang === 'ar' ? 'rtl' : 'ltr');
    if (lang === 'ar') {   // RTL: '전체' 가 오른쪽 끝(시작), 비율 숫자는 그대로 '17%'
      const [a, b] = await pg.$$eval('.st', (s) => s.slice(0, 2).map((x) => x.getBoundingClientRect().left));
      assert.ok(a > b, 'All tile starts on the right in RTL');
      assert.match(ts[1].pct, /^\d+%$/);
    }
    assert.deepEqual(errors, [], lang);
  }

  const { pg } = await open('en');
  // 유형을 누르면 그것만 · '전체'를 누르면 다시 전체
  await pg.click('.st[data-t="spec"]');
  await pg.waitForFunction(() => document.querySelectorAll('.cd').length === 2);
  assert.equal(await pg.getAttribute('.st[data-t=""]', 'aria-pressed'), 'false');
  await pg.click('.st[data-t=""]');
  await pg.waitForFunction(() => document.querySelectorAll('.cd').length === 6);
  assert.equal(await pg.getAttribute('.st[data-t=""]', 'aria-pressed'), 'true');
  // 검색: 전체 · 비율이 그 범위로
  await pg.fill('#q', 'oled');
  await pg.waitForFunction(() => document.querySelector('.st b').textContent === '1');
  assert.equal(await pg.textContent('.st[data-t="text"] i'), '100%');
  await pg.fill('#q', '');
  await pg.waitForFunction(() => document.querySelector('.st b').textContent === '6');

  // 카드: 이미지 카드와 같은 크기 · 테두리, 이미지 없는 카드는 흰 바탕 + 마켓 띠
  await pg.waitForFunction(() => document.querySelectorAll('.cd img.in').length >= 2);
  const geo = await pg.$$eval('.cd', (cs) => cs.map((c) => { const tb = c.querySelector('.tb'), r = c.getBoundingClientRect(), q = tb.getBoundingClientRect(), s = getComputedStyle(c);
    return { pid: c.dataset.pid, w: Math.round(r.width), h: Math.round(r.height), tw: Math.round(q.width), th: Math.round(q.height), border: s.borderTopWidth + ' ' + s.borderTopColor + ' ' + s.borderRadius,
      bg: getComputedStyle(tb).backgroundColor, band: tb.querySelector('.hd') ? getComputedStyle(tb.querySelector('.hd')).backgroundColor : null }; }));
  for (const k of ['w', 'h', 'tw', 'th', 'border']) assert.equal(new Set(geo.map((g) => g[k])).size, 1, `cards differ in ${k}: ${JSON.stringify(geo)}`);
  const noImg = geo.filter((g) => g.band);
  assert.equal(noImg.length, 4);   // 글 · 스펙 2 · 비어 있음
  assert.ok(noImg.every((g) => g.bg === 'rgb(255, 255, 255)' && g.band === 'rgb(208, 1, 27)'));   // Shopee 색 (bulk-market.css)
  // 글: 문단 · 스펙: 2열 표 · 비어 있음: 글자 없음
  const card = (pid) => pg.locator(`.cd[data-pid="${pid}"] .tb`);
  assert.equal(await card(7100000001).locator('p').count(), 3);
  assert.deepEqual(await card(7100000002).locator('tr').evaluateAll((rs) => rs.map((r) => [...r.children].map((c) => c.textContent))), [['Model', 'S95TR'], ['Channels', '9.1.5'], ['DTS:X', 'Yes'], ['Power', '810W']]);
  assert.equal((await card(7100000004).innerText()).trim(), '');
  // 아래로 흐려짐 · 글자는 카드 너비에 맞춰 7~9줄이 또렷
  const fade = await card(7100000001).locator('.bd').evaluate((b) => getComputedStyle(b).maskImage || getComputedStyle(b).webkitMaskImage);
  assert.match(fade, /linear-gradient/);
  const lines = await card(7100000001).evaluate((tb) => { const b = tb.querySelector('.bd'), lh = parseFloat(getComputedStyle(b).lineHeight); return (b.clientHeight * 0.73) / lh; });
  assert.ok(lines >= 7 && lines <= 10, `clear lines ${lines}`);
  // 카드 렌더 스냅샷 (구조 · 클래스 · 글) — 바꾸려면 UPDATE_SNAPSHOTS=1
  const snap = (await pg.$$eval('.cd', (cs) => cs.filter((c) => c.querySelector('.tb.pg')).map((c) => c.outerHTML))).join('\n')
    .replace(/ data-w="1"/g, '') + '\n';
  if (process.env.UPDATE_SNAPSHOTS || !fs.existsSync(SNAP)) { fs.mkdirSync(path.dirname(SNAP), { recursive: true }); fs.writeFileSync(SNAP, snap); }
  assert.equal(snap, fs.readFileSync(SNAP, 'utf8'));
  // 누르면 기존 상품 화면
  await pg.click(`.cd[data-pid="7100000002"]`);
  await pg.waitForSelector('#pA .ab');
  assert.match(await pg.textContent('#pA .ab'), /S95TR/);
});
