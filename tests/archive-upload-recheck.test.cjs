// PDP Clinic "Upload new Excel" 뒤 이미지 재기 (2026-12-03, #167 질문 1 · 3 답)
//   1) 결과 줄은 바로 보여 주고, 뒤에서 이미지를 다 재면 결과 줄의 Needs fix 숫자와 숫자 칸을 저절로 다시 (재는 동안 결과 줄 아래 막대만)
//   3) 파일은 달라도 내용이 전부 같으면 빨간 줄이 아니라 회색 한 줄 "No changes · Same N"
//   합성 엑셀 · 가짜 마켓 이미지 응답만 (네트워크에 닿지 않는다).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-recheck-'));
process.env.ARCHIVE_DIR = ROOT;
process.env.ARCHIVE_IMG_CHECK = '1';    // 1단계(열리는지 · 크기)만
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
const LONG = 'LG OLED evo brings self-lit pixels that switch off completely for perfect black and infinite contrast. The AI Processor tunes picture and sound to what you watch, and webOS puts streaming one click away.';
const IMGS = (n, o) => Array.from({ length: n }, (_, i) => fx.SHOPEE_IMG(`rc${o}x${i}`)).join('\n');
const A = 7910000001, B = 7910000002, C = 7910000003;
// A: 이미지 0장 → 바로 Needs fix · B: 9장인데 열리지 않음(404) → 재고 나면 Needs fix · C: 9장 열림 → Needs fix 아님
const ROWS = [[A, 'LG A สินค้า', LONG, 'MA1', 'Live'], [B, 'LG B สินค้า', `${LONG}\n${IMGS(9, 'b')}`, 'MB1', 'Live'], [C, 'LG C สินค้า', `${LONG}\n${IMGS(9, 'c')}`, 'MC1', 'Live']];
const PNG = (w, h) => { const b = Buffer.alloc(33); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };

test('after upload: result line first, then Needs fix number and tiles refresh when the image check ends; same content in another file = grey line', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  t.mock.method(store, 'enabled', () => false);
  t.mock.method(store, 'whenPulled', async () => true);
  let open = null; const gate = () => new Promise((r) => { open = r; });
  let held = gate();
  t.mock.method(global, 'fetch', async (u, o) => {
    if (/^http:\/\/127\.0\.0\.1/.test(String(u))) return fetchReal(u, o);
    if (/^https:\/\/cf\.shopee\.co\.th\//.test(String(u))) {
      await held;
      return /rcb/.test(String(u)) ? new Response('', { status: 404 }) : new Response(PNG(1000, 1000), { status: 206, headers: { 'Content-Range': 'bytes 0-32/40000' } });
    }
    throw new Error('no network: ' + u);
  });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-recheck-out-')); const old = crawler.OUT_DIR; crawler.OUT_DIR = out;
  t.after(() => { crawler.OUT_DIR = old; fs.rmSync(out, { recursive: true, force: true }); });
  const express = require('express');
  const app = express();
  app.use(archive.router);
  app.use(express.static(path.join(__dirname, '..')));
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { open(); await archive.checksSettled(); await new Promise((r) => { server.close(r); server.closeAllConnections(); }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const summary = async () => (await fetchReal(`${base}/api/v1/archive/summary?market=shopee&country=th`)).json();

  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-recheck-f-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const file = async (name, buf) => { const f = path.join(tmp, name); fs.writeFileSync(f, buf); return f; };
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.route(/cf\.shopee\.co\.th/, (r) => r.fulfill({ status: 404, body: '' }));
  await pg.goto(`${base}/archive/?lang=en&country=th&market=shopee`);
  await pg.waitForFunction(() => document.querySelectorAll('#tiles .st').length === 3);

  // 1) 이미지를 재는 동안: 결과 줄은 바로 (B 는 아직 문제로 세지 않음 → Needs fix 0 → 1) · 결과 줄 아래 막대만 (글 없음)
  const F1 = 'mass_update_sales_info_20261201100000.xlsx';
  await pg.setInputFiles('#file', await file(F1, await fx.shopeeRows(ROWS)));
  await pg.waitForFunction(() => document.getElementById('resT').textContent.startsWith('✓'));
  assert.equal(await pg.textContent('#resR'), 'Needs fix 0 → 1');
  assert.equal(await pg.getAttribute('#resBar', 'class'), 'bar ind');
  assert.equal(await pg.textContent('#tiles [data-g="fix"] b'), '1');
  const s1 = await summary();
  assert.deepEqual([s1.checking, s1.groups.fix], [true, 1]);
  // 다 재면 (B 이미지 404 → Can't open) → 결과 줄 숫자 · 숫자 칸이 저절로 2
  open(); await archive.checksSettled();
  const s2 = await summary();
  assert.deepEqual([s2.checking, s2.groups.fix], [false, 2]);
  await pg.waitForFunction(() => document.getElementById('resR').textContent === 'Needs fix 0 → 2', null, { timeout: 15000 });
  await pg.waitForFunction(() => document.querySelector('#tiles [data-g="fix"] b').textContent === '2');
  assert.equal(await pg.getAttribute('#resBar', 'class'), 'bar');
  assert.equal(await pg.textContent('#resT'), `✓ ${F1} · Products 3 · Live 3 · New 3 · Changed 0 · Same 0`);   // 왼쪽은 그대로

  // 3) 다른 파일 · 내용은 전부 같음 (줄 순서만 다름) → 회색 한 줄
  held = Promise.resolve();
  const F2 = 'mass_update_sales_info_20261202100000.xlsx';
  await pg.setInputFiles('#file', await file(F2, await fx.shopeeRows([...ROWS].reverse())));
  await pg.waitForFunction(() => document.getElementById('res').classList.contains('same'));
  assert.equal(await pg.textContent('#resT'), `${F2} · No changes · Same 3`);
  assert.equal(await pg.textContent('#resR'), '');
  assert.equal(await pg.$eval('#res', (x) => getComputedStyle(x).backgroundColor), 'rgb(246, 243, 235)');   // 회색 (빨강 아님)
  assert.equal(await pg.textContent('#tiles [data-g="fix"] b'), '2');
  assert.deepEqual(errors, []);
});
