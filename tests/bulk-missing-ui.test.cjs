// LG.com 캡처에서 찾은 누락 — 화면 (2026-12-24, bulk/bulk-missing.js): 표시 → 자리 → 추가 · 되돌리기 · 수정 요청 · 그림 직접 넣기 · 권한
//   합성 서버 (tests/fixtures/bulk-review-server.cjs) — lg.com 요청 없음. 캡처의 글 기록(boxes)만 브라우저에서 합성으로 답한다
process.env.REVIEW_PREWARM = '0';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
let pw = null; try { pw = require('playwright'); } catch (_) {}
const opt = { skip: !pw && 'playwright not installed', timeout: 90000 };
// 캡처: 섹션 하나가 1100px (300 부터). 셋째 섹션의 글 · 그림이 PDP 에 없다고 하자
const LG = { w: 960, top: 300, far: [], pics: [], comps: [0, 1, 2, 3].map((k) => ({ x: 48, y: 330 + k * 1100, w: 864, h: 1040, head: `Heading ${k}`, lines: [`Heading ${k}`, `Body of ${k}`], pics: [] })) };
function server(t, env, file = 'bulk-review-server.cjs') {
  const p = spawn(process.execPath, [path.join(__dirname, 'fixtures', file)], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, FIXTURE_FIX: '1', FIXTURE_SLICES_DIR: path.join(__dirname, 'fixtures', 'pdp-html'), ...env } });
  t.after(() => p.kill());
  return new Promise((ok, no) => { let s = ''; p.on('exit', (c) => no(new Error('fixture exit ' + c))); p.stdout.on('data', (d) => { s += d; for (const l of s.split('\n')) if (/^\{.*\}$/.test(l)) return ok(JSON.parse(l)); }); });
}
async function open(t, { caps = null, share = false, w = 1440, lg = LG, env = {} } = {}) {
  const info = await server(t, env), base = `http://127.0.0.1:${info.port}`;
  const b = await pw.chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {}); t.after(() => b.close());
  const pg = await (await b.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: +process.env.SHOT_DPR || 1 })).newPage();
  await pg.addInitScript(() => { try { localStorage.setItem('clia-review-name', 'Mina'); } catch (_) {} });
  pg.setDefaultTimeout(12000);
  const errors = [], posts = [];
  pg.on('pageerror', (e) => errors.push(e.message));
  pg.on('request', (r) => { if (r.method() === 'POST' && /\/(missing|check)$/.test(r.url())) posts.push(r.postDataJSON()); });
  if (caps) await pg.route('**/api/v1/auth/me', (r) => r.fulfill({ json: { mode: 'on', user: { email: 'x@example.test', role: 'manager', status: 'active', caps } } }));
  await pg.route(/\/missing\?row=/, (r) => r.fulfill({ json: { key: 'f'.repeat(19) + '1', lg } }));
  await pg.goto(share ? `${base}/bulk/s/${info.token}?lang=en&step=review&view=one&row=3` : `${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=3`);
  await pg.waitForSelector('#dkTools:not([hidden])'); await pg.click('#dkLgB'); await pg.waitForSelector('#dkPop .ms-l', { state: 'attached' });
  const job = async () => (await (await fetch(`${base}/api/v1/bulk/jobs/${info.job}`)).json()).items.find((x) => x.row === 3);
  return { pg, posts, errors, job, base };
}
const shot = async (pg, n) => { if (process.env.SHOT_DIR) await pg.screenshot({ path: path.join(process.env.SHOT_DIR, n + '.png') }); };
/** 캡처의 k 번째 섹션이 보이게 하고 그 가운데 (화면 좌표) */
const at = (pg, y, x = 480) => pg.evaluate(([y1, x1]) => { const b = document.querySelector('#dkPopB'), c = b.querySelector('.dk-pop-crop'), z = c.clientWidth / 960; b.scrollTop = Math.max(0, (y1 - 300) * z - 200); const r = c.getBoundingClientRect(); return { x: r.left + x1 * z, y: r.top + (y1 - 300) * z }; }, [y, x]);
const ready = (pg) => pg.waitForFunction(() => { const b = document.querySelector('#dkMs [data-m="add"], #dkMs [data-m="ask"]'); return b && !b.disabled && document.querySelector('.ms-slot'); });

test('click a section: text and picture are filled in, the place is shown, Add to PDP puts it in, Move moves it and Remove takes it out', opt, async (t) => {
  const { pg, posts, errors, job } = await open(t, { env: { FIXTURE_FIX_DOC: '1' } });
  await shot(pg, '1-bar');
  await pg.click('.dk-pop-mk [data-m="mark"]');
  await pg.waitForTimeout(300); await shot(pg, '1b-marking');
  const p = await at(pg, 330 + 1100 + 300); await pg.mouse.move(p.x, p.y); await pg.waitForSelector('.ms-r.hv'); await pg.mouse.click(p.x, p.y);
  await ready(pg); await pg.waitForTimeout(500); await shot(pg, '2-card');
  assert.equal(await pg.inputValue('#msText'), 'Heading 1\nBody of 1');
  assert.ok((await pg.getAttribute('.ms-pv', 'src')).startsWith('data:image/jpeg'), 'the picture is cut from the capture');
  const secs = () => pg.evaluate(() => [...document.querySelector('.dk-on .dk-html').contentDocument.querySelectorAll('.lg-container > section')].map((s) => (s.dataset.ms ? 'NEW' : s.querySelector('h2,h3')?.textContent)));
  const s1 = await secs(); assert.equal(s1.filter((x) => x === 'NEW').length, 1);
  await pg.click('.ms-slot [data-m="md"]'); const s2 = await secs();
  assert.equal(s2.indexOf('NEW'), s1.indexOf('NEW') + 1, 'moved down by one');
  await pg.fill('#msText', 'Heading 1\nEdited body');
  await pg.click('#dkMs [data-m="add"]');
  await pg.waitForSelector('#rvToast:not([hidden])'); assert.match(await pg.textContent('#rvToast'), /^Added to the PDP/);
  const add = posts.find((x) => x.add).add;
  assert.equal(add.text, 'Heading 1\nEdited body'); assert.match(add.img, /\/media\/added\/[0-9a-f]{20}\.jpg$/); assert.ok(add.after.t || add.after.p);
  await pg.waitForSelector('.dk-on .ms-ad'); await pg.waitForSelector('#dkPop .ms-r.ok', { state: 'attached' }); await pg.waitForFunction(() => { const a = document.querySelector('.dk-on .ms-ad').getBoundingClientRect(), s = document.querySelector('.dk-on .dk-sc').getBoundingClientRect(); return a.top > s.top - 4 && a.top < s.bottom - 200; });   // 넣은 곳이 보이게
  await pg.waitForTimeout(300); await shot(pg, '3-added');
  let it = await job(); assert.equal(it.added.length, 1); assert.notEqual(it.check, 'ok');
  // 옮기기 · 빼기는 넣은 섹션 위에 늘 보인다
  assert.deepEqual(await pg.locator('.dk-on .ms-ed .clia-btn').allTextContents(), ['Move', 'Remove']);
  await pg.click('.dk-on .ms-ed [data-m^="mv:"]'); await pg.waitForSelector('.ms-slot'); assert.ok(await pg.isDisabled('#dkMs [data-m="mvs"]'), 'nothing moved yet'); assert.equal(await pg.locator('.dk-on .ms-ad:visible').count(), 0);
  await pg.click('.ms-slot [data-m="mu"]'); await shot(pg, '3b-move'); await pg.click('#dkMs [data-m="mvs"]');
  await pg.waitForFunction(() => /^Moved/.test(document.querySelector('#rvToast').textContent)); assert.ok(posts.some((x) => x.move && x.after));
  await pg.waitForSelector('.dk-on .ms-ed'); assert.equal((await job()).added.length, 1);
  await pg.click('.dk-on .ms-ed [data-m^="undo:"]');
  await pg.waitForFunction(() => !document.querySelector('.ms-ad') && document.querySelector('#dkMs').hidden);
  for (let k = 0; k < 50 && ((await job()).added || []).length; k++) await pg.waitForTimeout(100);
  it = await job(); assert.ok(!(it.added || []).length);
  assert.deepEqual(errors, []);
});

test('drag an area without any text record; Request changes keeps earlier marks and stays on the product', opt, async (t) => {
  const { pg, posts, errors, job } = await open(t, { lg: null });
  for (const [n, y] of [[1, 700], [2, 2900]]) {
    await pg.click('.dk-pop-mk [data-m="mark"]'); await pg.waitForTimeout(200);
    const p = await at(pg, y, 200); await pg.mouse.move(p.x, p.y); await pg.mouse.down(); await pg.mouse.move(p.x + 60, p.y + 30); await pg.mouse.move(p.x + 180, p.y + 90); await pg.mouse.up();
    await ready(pg); assert.equal(await pg.inputValue('#msText'), '');
    await pg.click('#dkMs [data-m="ask"]'); await pg.fill('#msNote', `note ${n}`); if (n === 1) await shot(pg, '4-request');
    await pg.click('#dkMs [data-m="send"]'); await pg.waitForFunction((k) => document.querySelectorAll('#dkPop .ms-r.rq').length === k, n);
  }
  const it = await job(); assert.equal(it.check, 'changes'); assert.equal(it.change.annotations.length, 2); assert.ok(it.change.annotations.every((a) => a.lg && a.lg.img));
  assert.match(it.change.annotations[1].comment, /note 2/); assert.ok(posts.filter((x) => x.action === 'changes').every((x) => x.append === true));
  assert.match(await pg.textContent('#dkCap'), /OLED55B4PSA/); await shot(pg, '5-asked');
  assert.deepEqual(errors, []);
});

test('Esc cancels marking first and leaves the window open; a pasted picture works without the capture', opt, async (t) => {
  const { pg, errors, job } = await open(t);
  await pg.click('.dk-pop-mk [data-m="mark"]'); await pg.keyboard.press('Escape');
  assert.equal(await pg.locator('.ms-l.go').count(), 0); assert.ok(await pg.isVisible('#dkPop'));
  await pg.click('.dk-pop-mk [data-m="mark"]'); await pg.click('.dk-pop-mk [data-m="up"]'); await pg.waitForSelector('#dkMs .ms-drop'); await pg.waitForSelector('.ms-slot');
  assert.ok(await pg.isDisabled('#dkMs [data-m="add"]')); await shot(pg, '6-other');
  const png = Buffer.from(await pg.evaluate(() => { const c = document.createElement('canvas'); c.width = 400; c.height = 200; c.getContext('2d').fillRect(9, 9, 200, 90); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
  await pg.setInputFiles('#dkMs input[type="file"]', { name: 'a.png', mimeType: 'image/png', buffer: png }); await pg.waitForSelector('#dkMs .ms-pv');
  await pg.click('#dkMs [data-m="add"]'); await pg.waitForSelector('.dk-on .ms-ad'); for (let k = 0; k < 50 && !(await job()).added; k++) await pg.waitForTimeout(100);   // 화면이 먼저, 저장은 뒤에
  assert.match((await job()).added[0].img, /\.png$/); assert.deepEqual(errors, []);
});

test('buttons follow the permission: an approver only requests, a maker only adds, a viewer sees no bar', opt, async (t) => {
  for (const [caps, add, ask] of [[['bulk.view', 'review.changes', 'review.approve'], 0, 1], [['bulk.view', 'build'], 1, 0], [['bulk.view'], 0, 0]]) {
    const { pg, errors } = await open(t, { caps });
    if (!add && !ask) { assert.ok(await pg.isHidden('.dk-pop-mk')); assert.ok(await pg.isHidden('.dk-pop-re')); assert.ok(await pg.isVisible('.dk-pop-open')); continue; }
    await pg.click('.dk-pop-mk [data-m="mark"]'); await pg.click('.dk-pop-mk [data-m="up"]'); await pg.waitForSelector('#dkMs textarea');
    assert.deepEqual([await pg.locator('#dkMs [data-m="add"]').count(), await pg.locator('#dkMs [data-m="ask"]').count()], [add, ask]); assert.deepEqual(errors, []);
  }
});

test('narrow window: the panel opens inside the LG.com window', opt, async (t) => {
  const { pg, errors } = await open(t, { w: 820 });
  await pg.click('.dk-pop-mk [data-m="mark"]'); await pg.click('.dk-pop-mk [data-m="up"]'); await pg.waitForSelector('#dkPop #dkMs textarea'); await shot(pg, '7-narrow');
  assert.ok(await pg.isVisible('#dkPop #dkMs textarea')); assert.deepEqual(errors, []);
});

test('Fix: the request has an Add to PDP button that puts the marked content into the document, ready to save', opt, async (t) => {
  const { pg, errors, base, job } = await open(t);
  await pg.click('.dk-pop-mk [data-m="mark"]'); await pg.waitForTimeout(200);
  const p = await at(pg, 330 + 1100 + 300); await pg.mouse.click(p.x, p.y); await ready(pg);
  await pg.click('#dkMs [data-m="ask"]'); await pg.click('#dkMs [data-m="send"]'); await pg.waitForSelector('#dkPop .ms-r.rq', { state: 'attached' });
  const id = new URL(pg.url()).searchParams.get('job');
  await pg.goto(`${base}/shopee-lazada-pdp/index.html?fix=${id}&row=3&channel=shopee&lang=en&from=bulk`);
  await pg.waitForSelector('#fxReq [data-lg]'); await pg.waitForSelector('#previewFrame section'); await shot(pg, '8-fix');
  await pg.click('#fxReq [data-lg]'); await pg.waitForSelector('#previewFrame [data-clia-add]');
  assert.match(await pg.textContent('#previewFrame [data-clia-add]'), /Heading 1[\s\S]*Body of 1/); assert.equal((await pg.textContent('#fxReq [data-lg]')).trim(), 'Added');
  assert.ok(await pg.evaluate(() => _touched), 'Save is on'); await pg.waitForFunction(() => /1\.\s*Heading 1/.test(document.querySelector('#sectionsList').textContent)); await shot(pg, '9-fix-added');
  assert.equal((await job()).check, 'changes'); assert.deepEqual(errors, []);
});

test('one upload for several marketplaces: added to every one that has the product, not to an approved one; the toast says where', opt, async (t) => {
  const info = await server(t, {}, 'bulk-group-server.cjs'), base = `http://127.0.0.1:${info.port}`, url = `${base}/api/v1/bulk/jobs/${info.group}`;
  const view = async () => (await (await fetch(url)).json()).items, post = async (p, b) => (await fetch(url + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
  const of = async (m) => (await view()).filter((x) => x.model === m), settled = async (m) => { for (let k = 0; k < 100; k++) { const r = await of(m); if (!r.some((x) => x.fixing)) return r; await new Promise((ok) => setTimeout(ok, 100)); } throw new Error('still preparing'); };
  const tv = await of('OLED65C4PSA'), one = tv.find((x) => x.channel === 'shopee');
  const r = await post('/missing', { row: one.row, by: 'Mina', add: { text: 'Left out\nBody', after: { first: true } } });
  assert.deepEqual(r.channels, ['shopee', 'lazada']); assert.ok((await settled('OLED65C4PSA')).every((x) => x.added.length === 1 && x.added[0].regions));
  await post('/missing', { row: one.row, by: 'Mina', undo: r.id }); assert.ok((await settled('OLED65C4PSA')).every((x) => !(x.added || []).length));
  const b = await pw.chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {}); t.after(() => b.close());
  const mw = await of('MS2336GIB'), laz = mw.find((x) => x.channel === 'lazada'), sh = mw.find((x) => x.channel === 'shopee');
  await post('/check', { rows: [laz.row], action: 'ok', by: 'Kim', override: true, reviewed: { [laz.row]: { hash: laz.hash, contentDigest: laz.contentDigest } } });
  const pg = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage(), errors = []; pg.setDefaultTimeout(12000); pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.group}&step=review&view=one&row=${sh.row}`); await pg.waitForSelector('#dkTools:not([hidden])'); await pg.click('#dkLgB');
  await pg.click('.dk-pop-mk [data-m="mark"]');   // 캡처가 없는 제품: 바로 그림 · 글 칸
  await pg.fill('#msText', 'Typed heading\nTyped body'); await pg.click('#dkMs [data-m="add"]');
  await pg.waitForSelector('#rvToast:not([hidden])'); assert.match(await pg.textContent('#rvToast'), /^Added to Shopee · Not added to Lazada/);
  const end = await settled('MS2336GIB'); assert.equal(end.find((x) => x.channel === 'shopee').added.length, 1); assert.ok(!(end.find((x) => x.channel === 'lazada').added || []).length);
  assert.deepEqual(errors, []);
});

test('add, move and remove show at once while the server saves; the next one does not wait, and nothing covers the PDP', opt, async (t) => {
  const { pg, posts, errors, job } = await open(t, { env: { FIXTURE_FIX_DOC: '1' } });
  await pg.route(/\/missing$/, async (r) => { await new Promise((ok) => setTimeout(ok, 3000)); await r.continue(); });
  const secs = () => pg.evaluate(() => [...document.querySelector('.dk-on .dk-html').contentDocument.querySelectorAll('.lg-container > section')].map((s) => (s.dataset.cliaAdd ? 'NEW' : s.querySelector('h2,h3')?.textContent)));
  const quick = async (what, f) => { const t0 = Date.now(); await f(); const ms = Date.now() - t0; assert.ok(ms < 2600, `${what} took ${ms} ms`); assert.equal(await pg.locator('.dk-on .dk-ov').count(), 0, what + ': not covered'); };
  await pg.click('.dk-pop-mk [data-m="mark"]'); await pg.waitForTimeout(300); const p = await at(pg, 330 + 1100 + 300); await pg.mouse.click(p.x, p.y); await ready(pg);
  await quick('add', async () => { await pg.click('#dkMs [data-m="add"]'); await pg.waitForSelector('.dk-on .ms-ov .ms-ad .ms-ed'); });
  await pg.waitForFunction(() => document.querySelector('.dk-act[data-a="ok"]').disabled, null, { timeout: 500 });   // 저장이 끝나기 전에는 승인할 수 없다
  await shot(pg, '10-live'); const s1 = await secs(); assert.equal(s1.filter((x) => x === 'NEW').length, 1); 
  await quick('move', async () => { await pg.click('.dk-on .ms-ed [data-m^="mv:"]'); await pg.click('.ms-slot [data-m="md"]'); await pg.click('#dkMs [data-m="mvs"]'); await pg.waitForSelector('.dk-on .ms-ov .ms-ad .ms-ed'); });
  const s2 = await secs(); assert.equal(s2.indexOf('NEW'), s1.indexOf('NEW') + 1);
  let late = false; await pg.route(/\/texts/, async (r) => { const x = await r.fetch(); await (late ? r.fulfill({ response: x }) : r.fulfill({ json: { rows: {} } })).catch(() => {}); });   // 설명 글은 그림보다 늦게 온다
  let slow = 0; await pg.route(/\/media\/slices/, async (r) => { if (/\.json/.test(r.request().url())) return r.continue(); slow++; await new Promise((ok) => setTimeout(ok, 3000)); await r.continue(); });   // 그림이 늦게 와도
  // 저장이 끝나고 새 그림이 와도 덮이지 않고, 보던 자리 그대로 바뀐다
  let cover = 0; await pg.waitForTimeout(700); const top = await pg.evaluate(() => document.querySelector('.dk-on .dk-sc').scrollTop);
  for (let k = 0; k < 80 && !(await pg.locator('.dk-on .dk-si > .ms-ad').count()); k++) { cover += await pg.locator('.dk-on .dk-ov').count(); await pg.waitForTimeout(200); }
  assert.equal(cover, 0); await pg.waitForSelector('.dk-on .dk-si > .ms-ad'); await pg.waitForTimeout(900); assert.ok(slow > 0, 'pictures were slow');
  assert.equal(await pg.locator('.ms-live').count(), 0, 'back to the saved pictures'); const [now, end] = await pg.evaluate(() => { const c = document.querySelector('.dk-on .dk-sc'); return [c.scrollTop, c.scrollHeight - c.clientHeight]; }); assert.ok(Math.abs(now - Math.min(top, end)) < 40, `same place: ${top} → ${now} (end ${end})`); await shot(pg, '11-settled');
  late = true; assert.equal(await pg.locator('.dk-on .ck-txt').count(), 0);
  for (let k = 0; k < 40 && !(await pg.locator('.dk-on .ck-txt').count()); k++) { await pg.evaluate(() => dispatchEvent(new Event('clia-texts'))); await pg.waitForTimeout(200); }
  assert.ok(await pg.locator('.dk-on .ck-txt').count(), 'the text came later'); assert.ok(await pg.evaluate(() => document.querySelector('.dk-on .dk-sc').scrollTop) >= Math.min(top, end) - 40, 'same place after the text');
  await pg.unroute(/\/media\/slices/); await pg.waitForFunction(() => document.querySelector('.dk-on .ck-html .dk-html'));
  await quick('remove', async () => { await pg.click('.dk-on .ms-ed [data-m^="undo:"]'); await pg.waitForFunction(() => !document.querySelector('.dk-on .ms-ad')); });
  await pg.waitForTimeout(250); assert.ok(!(await secs()).includes('NEW'));
  for (let k = 0; k < 60 && ((await job()).added || []).length; k++) await pg.waitForTimeout(200);
  assert.ok(!((await job()).added || []).length); const mine = posts.filter((x) => x.add || x.move || x.undo);
  assert.deepEqual(mine.map((x) => (x.add ? 'add' : x.move ? 'move' : 'undo')), ['add', 'move', 'undo']); assert.ok(mine[0].add.id === mine[1].move && mine[1].move === mine[2].undo);
  assert.deepEqual(errors, []);
});

test('when saving fails the PDP goes back and the filled-in panel opens again', opt, async (t) => {
  const { pg, errors, job } = await open(t, { env: { FIXTURE_FIX_DOC: '1' } });
  await pg.route(/\/missing$/, (r) => r.fulfill({ status: 503, json: { error: 'x', code: 'sys' } }));
  await pg.click('.dk-pop-mk [data-m="mark"]'); await pg.waitForTimeout(300); const p = await at(pg, 330 + 1100 + 300); await pg.mouse.click(p.x, p.y); await ready(pg);
  await pg.fill('#msText', 'Heading 1\nMy words'); await pg.click('#dkMs [data-m="add"]'); await pg.waitForSelector('#dkMs .ms-er');
  assert.equal(await pg.inputValue('#msText'), 'Heading 1\nMy words'); await pg.waitForSelector('.ms-slot'); assert.equal(await pg.locator('.dk-on .ms-ad').count(), 0);
  await pg.click('#dkMs [data-m="x"]'); assert.equal(await pg.locator('.dk-on .dk-html').count(), 0); assert.ok(!((await job()).added || []).length); assert.deepEqual(errors, []);
});

test('new pictures arriving while a section fades out do not leave the screen stuck', opt, async (t) => {
  const { pg, errors, job } = await open(t, { env: { FIXTURE_FIX_DOC: '1', FIXTURE_FIX_DELAY: '900' } });
  await pg.click('.dk-pop-mk [data-m="mark"]'); await pg.waitForTimeout(300); const p = await at(pg, 330 + 1100 + 300); await pg.mouse.click(p.x, p.y); await ready(pg);
  await pg.click('#dkMs [data-m="add"]'); await pg.waitForSelector('.dk-on .ms-ov .ms-ed');
  // 저장된 뒤 새 그림이 오는 여러 순간에 빼고 되풀이한다
  for (const wait of [0, 40, 80]) {
    await pg.waitForFunction(() => document.querySelector('.dk-on .dk-si > .ms-ad') || document.querySelector('.dk-on .ms-ov .ms-ed')); await pg.waitForTimeout(wait);
    await pg.evaluate(() => { document.querySelector('.dk-on .ms-ed [data-m^="undo:"]').click(); });
    for (let k = 0; k < 6; k++) { await pg.evaluate(() => dispatchEvent(new Event('clia-texts'))); await pg.waitForTimeout(30); }
    await pg.waitForFunction(() => !document.querySelector('.dk-on .ms-ad') && document.querySelector('#dkMs').hidden);
    await pg.click('.dk-pop-mk [data-m="mark"]'); await pg.waitForSelector('.ms-l.go', { timeout: 1000, state: 'attached' }); await pg.waitForTimeout(200); const q = await at(pg, 330 + 1100 + 300); await pg.mouse.click(q.x, q.y); await ready(pg); await pg.click('#dkMs [data-m="add"]'); await pg.waitForSelector('.dk-on .ms-ed');
  }
  // 빼고 나면 그리는 동안에도 다시 보이지 않는다
  await pg.waitForTimeout(400); await pg.evaluate(() => { window._back = 0; document.querySelector('.dk-on .ms-ed [data-m^="undo:"]').click(); setTimeout(() => setInterval(() => { const f = document.querySelector('.dk-on .dk-html'); if (document.querySelector('.dk-on .ms-ad') || (f && f.contentDocument.querySelector('[data-clia-add]'))) window._back++; }, 40), 700); });
  await pg.waitForTimeout(5000); assert.equal(await pg.evaluate(() => window._back), 0, 'the removed section stays away');
  for (let k = 0; k < 80 && (((await job()).added || []).length || (await job()).fixing); k++) await pg.waitForTimeout(100);
  assert.equal(((await job()).added || []).length, 0); assert.deepEqual(errors, []);
});
