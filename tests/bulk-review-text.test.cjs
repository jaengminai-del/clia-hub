// Review 카드의 설명 글 (2026-12-14 장혁님): 엑셀 칸에 들어가는 글(이미지 앞 · 뒤)을 카드에 그대로 — 승인 전 행도 (출력 칸 API 는 409 그대로).
//   글의 줄 · 문단을 눌러 수정 요청 (text: { i, q }) → 다시 열면 그 줄에 번호. 합성 작업 서버만 — 운영 데이터 · 메일 없음
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');

let pw = null;
try { pw = require('playwright'); } catch (_) {}
async function launch() {
  try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); }
}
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

test('splitText keeps the text around the images exactly (Shopee plain text, HTML channels)', () => {
  const { _splitText: split } = require('../bulk-jobs');
  assert.deepEqual(split('shopee', 'Title\nPara\n\nจุดเด่น\n- a\nhttps://x/1.jpg\nhttps://x/2.jpg\nTail'),
    { h: 'Title\nPara\n\nจุดเด่น\n- a', t: 'Tail', html: false });
  assert.deepEqual(split('shopee', 'Only text\nline 2'), { h: 'Only text\nline 2', t: '', html: false });
  assert.deepEqual(split('tiktok', '<p>A</p>\n<p>B</p>\n<img src="https://x/1.jpg">\n<img src="https://x/2.jpg">'), { h: '<p>A</p>\n<p>B</p>', t: '', html: true });
  assert.deepEqual(split('lazada', '<div><p>A</p></div><img src="u"><p>T</p>'), { h: '<div><p>A</p></div>', t: '<p>T</p>', html: true });
});

test('a text annotation keeps its line and drops the box', () => {
  const { cleanAnnotations } = require('../review-log');
  const [a, b] = cleanAnnotations([
    { n: 1, x: .3, y: .4, w: .1, h: .1, slice: 2, comment: 'Typo', text: { i: 3, q: 'ภาพคมชัด 4K UHD' } },
    { n: 2, x: .1, y: .1, w: .2, h: .2, comment: 'Box', text: { i: -1, q: 'x' } },
  ]);
  assert.deepEqual(a, { n: 1, x: 0, y: 0, w: 0, h: 0, slice: null, sy: 0, slice2: null, sy2: 0, comment: 'Typo', text: { i: 3, q: 'ภาพคมชัด 4K UHD' } });
  assert.equal(b.text, undefined, 'a broken text mark is dropped, the box stays');
  assert.equal(b.w, 0.2);
});

test('texts API: job + share link, rows not yet approved too; the export cell stays 409', { timeout: 60000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`, rv = await cookieOf(base, 'reviewer');
  const d = await (await fetch(`${base}/api/v1/bulk/jobs/${info.job}/texts`, { headers: { Cookie: rv.h } })).json();
  assert.equal(d.channel, 'shopee');
  const r3 = d.rows[3];
  assert.match(r3.h, /^LG OLED55B4PSA ทีวี/); assert.match(r3.h, /\nจุดเด่นสินค้า\n- ภาพคมชัด 4K UHD\n/);
  assert.ok(!/https?:\/\//.test(r3.h), 'image addresses are not in the text');
  assert.equal(r3.t, 'การรับประกัน 1 ปี'); assert.equal(r3.html, false); assert.ok(r3.d);
  assert.equal((await fetch(`${base}/api/v1/bulk/jobs/${info.job}/cell?row=3`, { headers: { Cookie: rv.h } })).status, 409, 'export cell still blocked before approval');
  assert.equal((await fetch(`${base}/api/v1/share/${info.token}/texts`)).status, 401, 'share link: sign in first');
  const s = await (await fetch(`${base}/api/v1/share/${info.token}/texts`, { headers: { Cookie: rv.h } })).json();
  assert.deepEqual(s.rows[3], r3);
  const uk = await cookieOf(base, 'uk');
  assert.equal((await fetch(`${base}/api/v1/share/${info.token}/texts`, { headers: { Cookie: uk.h } })).status, 403, 'other corporation');
});

test('cards show the text above the images; a text line can be marked and shows again for the editor', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const ctx = async (who) => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const { s } = await cookieOf(base, who); await c.addCookies([{ name: s.cookie, value: s.value, url: base }]);
    const pg = await c.newPage(); pg.on('pageerror', (e) => errors.push(e.message)); return pg;
  };
  const mg = await ctx('reviewer');
  await mg.goto(`${base}/bulk/s/${info.token}?lang=en`);
  // 그리드: 제품 그림이 먼저, 글은 그 아래 (2026-12-24)
  await mg.waitForSelector('#rv .rv-it .gd-mv > .ck-txt', { state: 'attached' });
  const tile = await mg.locator('.rv-it', { hasText: 'OLED55B4PSA' }).evaluate((t) => { const mv = t.querySelector('.gd-mv'); return { first: mv.firstElementChild.className, txt: mv.querySelector('.ck-txt').textContent }; });
  assert.equal(tile.first, 'gd-si'); assert.match(tile.txt, /LG OLED55B4PSA ทีวี/);
  // 하나씩 보기: 상세 칸 안에서 글 → 그림 → 아래 글, 줄바꿈 그대로
  await mg.locator('.rv-it', { hasText: 'OLED55B4PSA' }).locator('.gd-pdp').click();
  await mg.waitForSelector('#dk .dk-cc.dk-on .cm-body > .ck-txt .ck-tp');
  const card = await mg.evaluate(() => {
    const b = document.querySelector('#dk .dk-cc.dk-on .cm-body');
    return { order: [...b.children].map((x) => x.className.split(' ')[0]), lines: [...b.querySelector('.ck-txt').children].map((x) => (x.classList.contains('ck-tb') ? '' : x.textContent)), tail: b.querySelector('.ck-tt').textContent };
  });
  assert.deepEqual(card.order, ['ck-txt', 'ck-imgs', 'ck-txt']);
  assert.deepEqual(card.lines.slice(2, 6), ['', 'จุดเด่นสินค้า', '- ภาพคมชัด 4K UHD', '- webOS พร้อม ThinQ AI']);
  assert.equal(card.tail, 'การรับประกัน 1 ปี');
  // 수정 요청: 글 줄을 누르면 그 줄 + 댓글 칸
  await mg.click('.dk-bar [data-a="changes"]');
  await mg.waitForSelector('#dk .dk-cc.dk-on .an-layer.an-edit');
  const tps = mg.locator('#dk .dk-cc.dk-on .ck-txt .ck-tp');
  await tps.nth(1).click();
  await mg.waitForFunction(() => document.activeElement && document.activeElement.closest('.an-tl .an-ed'));
  await mg.keyboard.type('Typo in the intro'); await mg.keyboard.press('Enter');
  await tps.nth(4).click();
  await mg.waitForFunction(() => document.activeElement && document.activeElement.closest('.an-ed'));
  await mg.keyboard.type('Add the screen size'); await mg.keyboard.press('Enter');
  await tps.nth(1).click();   // 같은 줄을 또 누르면 그 표시를 연다
  assert.deepEqual(await mg.locator('#dk .dk-cc.dk-on .an-txa .an-m').allTextContents(), ['1', '2']);
  await mg.keyboard.press('Enter');
  await mg.click('[data-n="send"]');
  await mg.waitForFunction(() => document.querySelector('#dkUndo:not([hidden])'));
  const evs = await (await fetch(`${base}/api/v1/review-events?job=${info.job}`)).json();
  const anns = (evs.events.find((x) => x.action === 'request_changes' && (x.annotations || []).some((a) => a.text)) || {}).annotations || [];
  assert.deepEqual(anns.map((a) => [a.n, a.comment, a.text.i, a.text.q]), [
    [1, 'Typo in the intro', 1, 'สัมผัสภาพคมชัดระดับ 4K ด้วยโปรเซสเซอร์ α7 AI รุ่นที่ 6 พร้อมเสียงรอบทิศทาง'],
    [2, 'Add the screen size', 4, '- webOS พร้อม ThinQ AI']]);
  await mg.context().close();
  // 에디터: 같은 줄에 번호 (읽기만)
  const ed = await ctx('maker');
  await ed.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await ed.waitForSelector('#rv .rv-it', { state: 'attached' });
  await ed.locator('.rv-it', { hasText: 'OLED55B4PSA' }).locator('.gd-pdp').click();
  await ed.waitForSelector('#dk .dk-cc.dk-on .an-tl .an-txa');
  const marks = await ed.evaluate(() => [...document.querySelectorAll('#dk .dk-cc.dk-on .an-tl .an-txa')].map((m) => m.querySelector('.an-m').textContent));
  assert.deepEqual(marks, ['1', '2']);
  assert.deepEqual(errors, []);
});
