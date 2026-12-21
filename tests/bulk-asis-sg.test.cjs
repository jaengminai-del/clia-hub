// As is description (2026-12-15 장혁님): 올린 엑셀의 원래 설명 — SG 도 TH 와 똑같이. 벌크 Review(하나씩 보기) · 공유 링크 · LG.com 비교 팝업 옆 어디서든.
//   SG 행은 실제 파일 모양 (원래 글 + cf.shopee.sg 이미지 주소, tests/fixtures/shopee-sg-rows.cjs) — 글자 하나 안 바뀌고 나온다. 합성 데이터만 (운영 데이터 · 메일 없음)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const SG = require('./fixtures/shopee-sg-rows.cjs');
let pw = null; try { pw = require('playwright'); } catch (_) {}

const ROOT = path.join(__dirname, '..');
const SHOT = process.env.REVIEW_SHOT_DIR || '';
const MODELS = /OLED65C4PSA|OLED55B4PSA|75QNED86TSA/g;
function startServer(t, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-review-server.cjs')], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, FIXTURE_TEXT: '1', FIXTURE_AUTH: '1', ...env } });
    t.after(() => child.kill('SIGTERM'));
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; const line = buf.split('\n').find((x) => x.startsWith('{"port"')); if (line) resolve(JSON.parse(line)); });
    child.on('exit', (c) => reject(new Error('fixture server exited ' + c)));
  });
}
const cookieOf = async (base, who) => { const s = await (await fetch(`${base}/__test/session?who=${who}`)).json(); return { s, h: `${s.cookie}=${s.value}` }; };
const launch = async () => { try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); } };

test('As is API: SG gives the uploaded cell to the character (owner and share link), same shape as TH', { timeout: 60000 }, async (t) => {
  const out = {};
  for (const [k, env] of [['sg', { FIXTURE_SG: '1' }], ['th', {}]]) {
    const info = await startServer(t, env);
    const base = `http://127.0.0.1:${info.port}`, ad = await cookieOf(base, 'admin'), rv = await cookieOf(base, 'reviewer');
    const job = await (await fetch(`${base}/api/v1/bulk/jobs/${info.job}`, { headers: { Cookie: ad.h } })).json();
    assert.equal(job.country, k);
    const model = (row) => job.items.find((x) => x.row === row).model;
    out[k] = [];
    for (const row of [2, 3, 4]) {
      const own = await fetch(`${base}/api/v1/bulk/jobs/${info.job}/asis?row=${row}`, { headers: { Cookie: ad.h } });
      const shr = await fetch(`${base}/api/v1/share/${info.token}/asis?row=${row}`, { headers: { Cookie: rv.h } });
      assert.equal(own.status, 200); assert.equal(shr.status, 200);
      const a = await own.json(), b = await shr.json();
      assert.deepEqual(Object.keys(a).sort(), ['row', 'text']);
      assert.deepEqual(b, a, 'share link gives the same as the owner');
      const want = k === 'sg' ? [SG.A, SG.B, SG.C][row - 2].replace(MODELS, model(row)) : `${model(row)} input`;
      assert.equal(a.text, want, `${k} row ${row}: the uploaded cell, unchanged`);
      out[k].push(a);
    }
  }
  // SG: 원래 글 그대로 — 보이지 않는 문자 · 기호 · 원래 Shopee 이미지 주소까지
  const a = out.sg[0].text;
  for (const ch of ['​', '﻿', ' ', '●', '®']) assert.ok(a.includes(ch), JSON.stringify(ch));
  assert.ok(a.includes('15-Day Return Policy') && /https:\/\/cf\.shopee\.sg\/file\//.test(a));
  assert.ok(out.sg[1].text.endsWith('*Terms & conditions apply. Gift colour may vary.'));
});

test('As is has no country rule anywhere: server, popup, one-by-one tools; /review/ has no As is for any country', () => {
  const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const asis = src('bulk-jobs.js').match(/async function asisOf[\s\S]*?\n}\n/)[0];
  assert.ok(!/country|keepsText|\bsg\b|\bth\b/.test(asis), 'asisOf reads any job the same way');
  const routes = src('bulk-share.js').match(/async function asisRes[\s\S]*?router\.get\('\/api\/v1\/share\/:token\/asis'[^\n]*/)[0];
  assert.ok(!/country|\bsg\b/.test(routes));
  assert.ok(!/country|\bsg\b|REVIEW_HIDDEN|reviewHide/.test(src('bulk/review-pop.js')));
  const tools = src('bulk/bulk-check.js').match(/function toolsDraw[\s\S]*?pop\.follow\(u\[0\], el\);/)[0];
  assert.ok(!/country|\bsg\b|REVIEW_HIDDEN|reviewHide/.test(tools), 'LG.com · As is buttons show the same for every country');
  assert.ok(!/asis|As is/i.test(src('review/index.html')), 'the /review/ page has no As is (TH or SG)');
});

test('SG one by one: As is opens like TH — owner, next to the LG.com popup, and on the share link', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_SG: '1' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const ctx = async () => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await c.addInitScript(() => { try { localStorage.setItem('clia-review-name', 'Mina'); } catch (_) {} });
    await c.route('https://cf.shopee.sg/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: png }));
    await c.route('https://www.lg.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>lg.com</p>' }));
    return c;
  };
  // 만든 사람 화면 (하나씩 보기)
  const c1 = await ctx();
  const { s } = await cookieOf(base, 'admin'); await c1.addCookies([{ name: s.cookie, value: s.value, url: base }]);
  const pg = await c1.newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  const calls = []; pg.on('request', (r) => { if (/\/asis\?row=/.test(r.url())) calls.push(new URL(r.url()).pathname); });
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=2`);
  await pg.waitForSelector('#dkTools:not([hidden])');
  assert.deepEqual(await pg.locator('#dkTools .clia-btn').allTextContents(), ['Compare with LG.com', 'As is description', 'Edit text']);   // SG: + Edit text (2026-12-21)
  // LG.com 비교 팝업 → 같은 자리에서 As is 로
  await pg.click('#dkLgB'); await pg.waitForSelector('#dkPop[data-kind="lg"] .dk-pop-crop img');
  await pg.click('#dkAsB'); await pg.waitForSelector('#dkPop[data-kind="asis"] .dk-pop-txt');
  assert.equal(await pg.locator('#dkPopT').textContent(), 'As is description');
  assert.equal(await pg.locator('#dkPop .dk-pop-sub').textContent(), 'Excel · row 2');
  const body = await pg.locator('#dkPop .dk-pop-txt').textContent();
  for (const x of ['15-Day Return Policy', 'α9 AI Processor Gen7®', 'Warranty']) assert.ok(body.includes(x), x);
  assert.equal(await pg.locator('#dkPop .dk-pop-txt img').count(), 8, 'the 8 original Shopee images in the cell show as pictures');
  assert.deepEqual(await pg.locator('#dkTools [data-pop]').evaluateAll((xs) => xs.map((x) => x.getAttribute('aria-pressed'))), ['false', 'true']);
  if (SHOT) await pg.screenshot({ path: path.join(SHOT, 'bulk-sg-asis.png') });
  // 다음 제품 (이미지 뒤에 글이 있는 행) — 열린 As is 가 그 행으로
  await pg.keyboard.press('ArrowRight');
  await pg.waitForFunction(() => new URLSearchParams(location.search).get('row') === '3');
  await pg.waitForFunction(() => /row 3/.test(document.querySelector('#dkPop .dk-pop-sub').textContent) && document.querySelector('#dkPop .dk-pop-txt'));
  assert.match(await pg.locator('#dkPop .dk-pop-txt').textContent(), /Gift colour may vary\.\s*$/);
  assert.ok(calls.length && calls.every((p) => p === `/api/v1/bulk/jobs/${info.job}/asis`));
  assert.deepEqual(errors, []);
  await c1.close();

  // 공유 링크 (리뷰어) — 같은 버튼 · 공유 링크 API
  const c2 = await ctx();
  const r2 = (await cookieOf(base, 'reviewer')).s; await c2.addCookies([{ name: r2.cookie, value: r2.value, url: base }]);
  const gp = await c2.newPage(); const e2 = []; gp.on('pageerror', (e) => e2.push(e.message));
  const sc = []; gp.on('request', (r) => { if (/\/asis\?row=/.test(r.url())) sc.push(new URL(r.url()).pathname); });
  await gp.goto(`${base}/bulk/s/${info.token}?lang=en&view=one&row=4`);
  await gp.waitForSelector('#dkTools:not([hidden])');
  await gp.click('#dkAsB'); await gp.waitForSelector('#dkPop[data-kind="asis"] .dk-pop-txt');
  const t4 = await gp.locator('#dkPop .dk-pop-txt').textContent();
  assert.ok(t4.includes('15-Day Return Policy'));
  assert.equal(await gp.locator('#dkPop .dk-pop-txt img').count(), 0, 'a row without images has text only');
  assert.ok(sc.length && sc.every((p) => p === `/api/v1/share/${info.token}/asis`));
  assert.deepEqual(e2, []);
  await c2.close();
});
