// 하나씩 보기 PDP = 슬라이스를 찍은 같은 HTML (2026-12-10 장혁님): 슬라이스 해시의 doc.json 이 있으면 sandbox iframe 으로, 없으면 슬라이스 그대로.
//   수정 요청은 HTML 블록(제목 · 문단 · 이미지 · 목록 항목)을 마우스로 올려 보고 눌러 고른다 → 블록 표시(경로 · 모양) + 자리 저장,
//   에디터 화면에도 그 블록에, 빌더 Fix 는 그 블록을 고른 채로 (빌더 문서는 틀이 달라도 모양으로 찾는다).
//   합성 작업 서버 + tests/fixtures/pdp-html (진짜 slices.py 로 자른 합성 태국어 PDP 2개 · doc.json). 운영 데이터 · 메일 없음
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

let pw = null;
try { pw = require('playwright'); } catch (_) {}
async function launch() {
  try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); }
}
const SLICES = path.join(__dirname, 'fixtures', 'pdp-html');
function startServer(t, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-review-server.cjs')], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, FIXTURE_SLICES_DIR: SLICES, ...env } });
    t.after(() => child.kill('SIGTERM'));
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; const line = buf.split('\n').find((x) => x.startsWith('{"port"')); if (line) resolve(JSON.parse(line)); });
    child.on('exit', (c) => reject(new Error('fixture server exited ' + c)));
  });
}

test('fixture slice bundles carry the document they were cut from (one cut more than slices)', () => {
  for (const h of fs.readdirSync(SLICES)) {
    const d = JSON.parse(fs.readFileSync(path.join(SLICES, h, 'doc.json'), 'utf8')), n = fs.readdirSync(path.join(SLICES, h)).filter((f) => f.endsWith('.jpg')).length;
    assert.equal(d.v, 1); assert.equal(d.vw, 1600); assert.equal(d.cuts.length, n + 1, h);
    assert.equal(d.cuts[d.cuts.length - 1], d.height); assert.ok(d.content_width > 0 && d.content_left >= 0);
  }
});

test('annotations keep a sane block mark and drop a broken one', () => {
  const { cleanAnnotations } = require('../review-log');
  const ok = { path: '0/1/2', tag: 'h2', text: 'WD-V12BK', src: '', k: 0 };
  const [a, b, c] = cleanAnnotations([
    { n: 1, x: .1, y: .1, w: .5, h: .02, comment: 'Title', block: ok },
    { n: 2, x: .1, y: .3, w: .5, h: .02, comment: 'Bad', block: { path: '../x', tag: 'H2<script>', text: 'x' } },
    { n: 3, x: .1, y: .5, w: 0, h: 0, comment: 'Pin' },
  ]);
  assert.deepEqual(a.block, ok);
  assert.equal(b.block, undefined, 'a broken block mark is dropped, the box stays');
  assert.equal(b.comment, 'Bad');
  assert.equal(c.block, undefined);
});

test('one-by-one shows the same HTML; changes pick HTML blocks; editor sees them; Fix opens the builder on that block', { skip: !pw && 'playwright not installed', timeout: 240000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_AUTH: '1' });
  const base = `http://127.0.0.1:${info.port}`, api = null;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const ctx = async (who) => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const s = await (await fetch(`${base}/__test/session?who=${who}`)).json(); await c.addCookies([{ name: s.cookie, value: s.value, url: base }]);
    const pg = await c.newPage(); pg.on('pageerror', (e) => errors.push(e.message)); return pg;
  };
  // doc.json: 묶음마다 · 없는 묶음은 404 (화면은 슬라이스 그대로)
  const h1 = fs.readdirSync(SLICES).sort()[0];
  assert.equal((await fetch(`${base}/media/slices/${h1}/doc.json`)).status, 200);
  assert.equal((await fetch(`${base}/media/slices/${'0'.repeat(20)}/doc.json`)).status, 404);

  // ── 매니저(승인자) · 공유 링크 · 하나씩 보기 ──
  const mg = await ctx('reviewer');
  await mg.goto(`${base}/bulk/s/${info.token}?lang=en`);
  await mg.waitForSelector('#rv .rv-it', { state: 'attached' });
  await mg.locator('.rv-it', { hasText: 'OLED55B4PSA' }).locator('.gd-pdp').click();
  // 평소엔 슬라이스 이미지 그대로 (속도 — HTML 은 [수정 요청] 동안만, 2026-12-10 장혁님)
  await mg.waitForSelector('#dk .dk-cc.dk-on .dk-si img');
  await mg.waitForTimeout(800);
  assert.equal(await mg.locator('iframe.dk-html').count(), 0, 'no HTML while just looking');
  await mg.click('.dk-bar [data-a="changes"]');
  await mg.waitForSelector('#dk .dk-cc.dk-on .an-layer.an-edit');
  await mg.waitForSelector('#dk .dk-cc.dk-on .ck-html', { timeout: 30000 });
  assert.equal(await mg.locator('iframe.dk-html').count(), 1, 'only the product being marked');
  const view = await mg.evaluate(() => {
    const c = document.querySelector('#dk .dk-cc.dk-on'), f = c.querySelector('iframe.dk-html'), box = c.querySelector('.ck-imgs');
    return { sandbox: f.getAttribute('sandbox'), h2: f.contentDocument.querySelector('#slice-root h2').textContent, scripts: f.contentDocument.scripts.length,
      cuts: [...box.querySelectorAll('.dk-si + .dk-si')].map((s) => parseFloat(getComputedStyle(s, '::before').borderTopWidth)),
      hidden: [...box.querySelectorAll('.dk-si img')].every((i) => getComputedStyle(i).visibility === 'hidden'),
      w: Math.round(f.getBoundingClientRect().width * 860 / 1600), boxW: box.clientWidth };
  });
  assert.equal(view.sandbox, 'allow-same-origin', 'no scripts in the PDP frame');
  assert.equal(view.h2, 'WD-V12BK');
  assert.equal(view.cuts.length, 2); assert.ok(view.cuts.every((w) => w > 0 && w <= 1), 'a thin line where the 3 slices are cut');
  assert.ok(view.hidden, 'slice pictures stay underneath for size, hidden');

  // 블록에 마우스 → 테두리 · 누르면 그 블록 + 댓글 칸
  const at = (sel, nth = 0) => mg.evaluate(([sel, nth]) => {
    const f = document.querySelector('#dk .dk-cc.dk-on iframe.dk-html'), fr = f.getBoundingClientRect(), z = fr.width / 1600, el = f.contentDocument.querySelectorAll(sel)[nth], r = el.getBoundingClientRect();
    el.scrollIntoView({ block: 'center' });
    const r2 = el.getBoundingClientRect(), fr2 = f.getBoundingClientRect();
    return { x: fr2.left + (r2.left + Math.min(40, r2.width / 2)) * z, y: fr2.top + (r2.top + r2.height / 2) * z, w: r.width * z, h: r.height * z };
  }, [sel, nth]);
  let p = await at('#slice-root h2');
  await mg.mouse.move(p.x, p.y); await mg.mouse.move(p.x + 4, p.y);
  const hov = await mg.locator('#dk .dk-cc.dk-on .an-hov').evaluate((h) => { const b = h.getBoundingClientRect(); return { hidden: h.hidden, w: b.width, h: b.height }; });
  assert.equal(hov.hidden, false, 'the block under the mouse is outlined');
  assert.ok(Math.abs(hov.w - (p.w + 8)) < 3 && Math.abs(hov.h - (p.h + 8)) < 3, `outline fits the heading (${hov.w}x${hov.h} vs ${p.w}x${p.h})`);
  await mg.mouse.click(p.x, p.y);
  await mg.waitForFunction(() => document.activeElement && document.activeElement.closest('.an-ed'));
  await mg.keyboard.type('Capacity is 12 kg, not 10 kg'); await mg.keyboard.press('Enter');
  p = await at('#slice-root li', 1);
  await mg.mouse.move(p.x, p.y); await mg.mouse.click(p.x, p.y);
  await mg.waitForFunction(() => document.activeElement && document.activeElement.closest('.an-ed'));
  await mg.keyboard.type('Energy label must be 2026'); await mg.keyboard.press('Enter');
  assert.deepEqual(await mg.locator('#dk .dk-cc.dk-on .an-a.an-blk .an-m').allTextContents(), ['1', '2']);
  assert.equal(await mg.locator('#dk .dk-cc.dk-on .an-blk .an-h').count(), 0, 'block marks have no resize handle');
  // 같은 블록을 또 누르면 새 표시가 아니라 그 표시를 연다
  p = await at('#slice-root h2');
  await mg.mouse.click(p.x + 60, p.y);
  assert.equal(await mg.locator('#dk .dk-cc.dk-on .an-a').count(), 2);
  await mg.click('[data-n="send"]');
  await mg.waitForFunction(() => document.querySelector('#dkUndo:not([hidden])'));
  assert.equal(await mg.locator('iframe.dk-html').count(), 0, 'sent → back to the slice images');
  const evs = await (await fetch(`${base}/api/v1/review-events?job=${info.job}`)).json();
  const anns = (evs.events.find((x) => x.action === 'request_changes' && x.row === 3) || evs.events.find((x) => x.action === 'request_changes' && (x.annotations || []).some((a) => a.block)) || {}).annotations || [];
  assert.deepEqual(anns.map((a) => [a.n, a.comment, a.block && a.block.tag, a.block && a.block.text]), [
    [1, 'Capacity is 12 kg, not 10 kg', 'h2', 'WD-V12BK'],
    [2, 'Energy label must be 2026', 'li', 'Energy label 2026 · A+++']]);
  assert.match(anns[0].block.path, /^\d+(\/\d+)*$/);
  assert.ok(anns.every((a) => a.w > 0 && a.h > 0 && a.slice >= 1), 'the place on the PDP is kept too (slice copy, old screens)');
  await mg.context().close();

  // ── 에디터 · 작업 화면: 같은 블록에 표시 · 위 줄 [Fix] ──
  const ed = await ctx('maker');
  await ed.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await ed.waitForSelector('#rv .rv-it', { state: 'attached' });
  await ed.locator('.rv-it', { hasText: 'OLED55B4PSA' }).locator('.gd-pdp').click();
  await ed.waitForSelector('#dk .dk-cc.dk-on .an-ro .an-blk');
  await ed.waitForTimeout(800);
  assert.equal(await ed.locator('iframe.dk-html').count(), 0, 'editor: slice images, no HTML');
  // 저장한 블록 자리에 테두리 + 번호 (슬라이스 이미지 위 — 제목 줄 자리)
  const mark = await ed.evaluate(() => { const c = document.querySelector('#dk .dk-cc.dk-on'), L = c.querySelector('.an-layer').getBoundingClientRect(), b = c.querySelector('.an-ro .an-blk .an-box').getBoundingClientRect(); return { w: b.width / L.width, h: b.height, n: [...c.querySelectorAll('.an-ro .an-blk .an-m')].map((m) => m.textContent), bg: getComputedStyle(c.querySelector('.an-ro .an-blk .an-box')).backgroundColor }; });
  assert.deepEqual(mark.n, ['1', '2']);
  assert.ok(mark.w > 0.8 && mark.h > 10 && mark.h < 60, `heading-sized border (${mark.w}, ${mark.h})`);
  assert.equal(mark.bg, 'rgba(0, 0, 0, 0)', 'border only, no fill');
  await ed.click('.dk-bar [data-a="fix"]');
  await ed.waitForFunction(() => /[?&]fix=/.test(document.getElementById('edFrame').src));
  await ed.context().close();

  // ── 빌더 Fix: 그 블록을 고른 채로 (빌더 문서는 틀이 다르다 — 모양으로 찾는다). ann=2 → 목록 항목 ──
  const bd = await ctx('maker');
  await bd.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.fulfill({ status: 404, body: '' }));
  await bd.goto(`${base}/shopee-lazada-pdp/index.html?fix=${info.job}&row=3&channel=shopee&lang=en&from=bulk&ann=2`);
  await bd.waitForSelector('.fx-pin.fx-blk.fx-on', { state: 'attached', timeout: 30000 });
  const sel = await bd.evaluate(() => {
    const on = document.querySelector('.fx-pin.fx-on .fx-pbox').getBoundingClientRect(), a = document.activeElement;
    const li = [...document.querySelectorAll('#previewFrame li')].find((x) => x.textContent.trim() === 'Energy label 2026 · A+++'), r = li.getBoundingClientRect();
    return { tag: a.tagName, text: a.textContent.trim(), editable: a.isContentEditable, dx: Math.abs(on.left - r.left + 4), dy: Math.abs(on.top - r.top + 4), n: document.querySelector('.fx-pin.fx-on .fx-pm').textContent,
      inView: r.top >= 0 && r.bottom <= innerHeight, pins: document.querySelectorAll('.fx-pin.fx-blk').length };
  });
  assert.deepEqual([sel.tag, sel.text, sel.editable, sel.n, sel.pins], ['LI', 'Energy label 2026 · A+++', true, '2', 2], 'the list item is selected (caret in it)');
  assert.ok(sel.dx < 3 && sel.dy < 3, `pin box on the block (${sel.dx}, ${sel.dy})`);
  assert.ok(sel.inView, 'scrolled to the block');
  // 요청 목록의 번호를 누르면 그 블록으로
  await bd.click('#fxReq li[data-n="1"]');
  await bd.waitForFunction(() => document.querySelector('.fx-pin.fx-on .fx-pm') && document.querySelector('.fx-pin.fx-on .fx-pm').textContent === '1');
  assert.equal(await bd.evaluate(() => document.activeElement.tagName + ' ' + document.activeElement.firstChild.textContent.trim()), 'H2 WD-V12BK');
  await bd.context().close();

  // ── 찍은 문서가 없는 묶음 (예전 제품): 슬라이스 그대로 ──
  const vw = await ctx('reviewer');
  await vw.goto(`${base}/bulk/s/${info.token}?lang=en`);
  await vw.waitForSelector('#rv .rv-it', { state: 'attached' });
  await vw.locator('.rv-it', { hasText: 'FV1450S2B' }).locator('.gd-pdp').click();
  await vw.waitForSelector('#dk .dk-cc.dk-on .dk-si img');
  await vw.waitForTimeout(1500);
  assert.equal(await vw.locator('#dk .dk-cc.dk-on .ck-html, #dk .dk-cc.dk-on iframe.dk-html').count(), 0, 'no document → slices');
  assert.deepEqual(await vw.evaluate(() => [BulkPdpHtml._hashOf(['/media/slices/aaaaaaaaaaaaaaaaaaaa/slice-01.jpg', '/media/slices/bbbbbbbbbbbbbbbbbbbb/slice-02.jpg']), BulkPdpHtml._hashOf(['/fixture/pdp.svg?i=1'])]), [null, null], 'mixed bundles or other pictures → slices');
  await vw.context().close();
  assert.deepEqual(errors, []);
});

// Shopee keeps only the first 12 slices (SG PDPs are long, so nearly always — 2026-12-21). The first N of a bundle still get
//   the HTML, cut at the bottom of slice N; a set that is not slice-01, 02 … in order keeps the slices.
test('SG Shopee: first slices of a longer bundle still get the HTML, cut at the last slice used', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_AUTH: '1', FIXTURE_SG: '1', FIXTURE_TEXT: '1', FIXTURE_IMG_CAP: '2' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const s = await (await fetch(`${base}/__test/session?who=reviewer`)).json(); await c.addCookies([{ name: s.cookie, value: s.value, url: base }]);
  const pg = await c.newPage(); pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/bulk/s/${info.token}?lang=en`);
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  await pg.locator('.rv-it', { hasText: 'OLED55B4PSA' }).locator('.gd-pdp').click();
  await pg.waitForSelector('#dk .dk-cc.dk-on .dk-si img');
  await pg.click('.dk-bar [data-a="changes"]');
  await pg.waitForSelector('#dk .dk-cc.dk-on .ck-html', { timeout: 30000 });
  const v = await pg.evaluate(() => {
    const card = document.querySelector('#dk .dk-cc.dk-on'), f = card.querySelector('iframe.dk-html'), box = card.querySelector('.ck-imgs');
    return { slices: box.querySelectorAll('.dk-si').length, cuts: card._html.doc.cuts, bottom: card._html.bottom, h: parseFloat(f.style.height),
      fh: f.getBoundingClientRect().height, boxH: box.getBoundingClientRect().height };
  });
  assert.equal(v.slices, 2, 'the job keeps 2 of 3 slices');
  assert.equal(v.cuts.length, 4);
  assert.equal(v.bottom, v.cuts[2]); assert.equal(v.h, v.cuts[2], 'document shown down to the bottom of slice 2');
  assert.ok(Math.abs(v.fh - v.boxH) < 3, `HTML as tall as the 2 slices (${v.fh} vs ${v.boxH})`);
  // a block in the shown part can be picked
  const p = await pg.evaluate(() => {
    const f = document.querySelector('#dk .dk-cc.dk-on iframe.dk-html'), z = f.getBoundingClientRect().width / 1600, el = f.contentDocument.querySelector('#slice-root h2');
    el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(), fr = f.getBoundingClientRect();
    return { x: fr.left + (r.left + 20) * z, y: fr.top + (r.top + r.height / 2) * z };
  });
  await pg.mouse.click(p.x, p.y);
  await pg.waitForFunction(() => document.activeElement && document.activeElement.closest('.an-ed'));
  assert.equal(await pg.locator('#dk .dk-cc.dk-on .an-a.an-blk').count(), 1, 'block picked on an SG card');
  // not slice-01, 02 … in order → no prefix match
  const unordered = await pg.evaluate(async () => {
    const card = document.createElement('div'); card.innerHTML = '<div class="ck-imgs"></div>'; document.body.appendChild(card);
    const h = document.querySelector('#dk .dk-cc.dk-on')._html.hash;
    const ok = await BulkPdpHtml.attach(card, [`/media/slices/${h}/slice-02.jpg`]); card.remove(); return ok;
  });
  assert.equal(unordered, false, 'a set that does not start at slice-01 keeps the slices');
  assert.deepEqual(errors, []);
});
