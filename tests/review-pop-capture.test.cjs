// 벌크 비교 창의 LG.com 캡처 (2026-12-24): 비교 자료에 캡처가 비어 있어도 서버에 있는 캡처를 바로 보여 주고, 권한이 있으면 자료를 채워 맞춘다.
//   새로 찍는 것은 캡처가 없을 때만. 합성 서버 (tests/fixtures/bulk-review-server.cjs) — lg.com 요청 없음
process.env.REVIEW_PREWARM = '0';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
let pw = null; try { pw = require('playwright'); } catch (_) { try { pw = require('playwright-core'); } catch (__) {} }

function startServer(t) {
  const p = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-review-server.cjs')], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => p.kill());
  return new Promise((resolve, reject) => {
    let s = ''; p.on('exit', (c) => reject(new Error('fixture exit ' + c)));
    p.stdout.on('data', (d) => { s += d; for (const l of s.split('\n')) if (/^\{.*\}$/.test(l)) return resolve(JSON.parse(l)); });
  });
}
const launch = () => pw.chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {});
const RAW = { key: 'f'.repeat(19) + '0', src: `/media/fullshot/${'f'.repeat(19)}0.jpg?v=90000` };

/** 2행을 연다. mod(view, n) = n 번째 조회 응답을 바꾼다 → { pg, posts, gets, errors } */
async function openRow(t, mod, { share = false, caps = null, prep = 200 } = {}) {
  const info = await startServer(t), base = `http://127.0.0.1:${info.port}`;
  const b = await launch(); t.after(() => b.close());
  const pg = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await pg.addInitScript(() => { try { localStorage.setItem('clia-review-name', 'Mina'); } catch (_) {} });   // 공유 링크의 이름 묻기 없이
  const errors = [], posts = []; let gets = 0;
  pg.on('pageerror', (e) => errors.push(e.message));
  if (caps) await pg.route('**/api/v1/auth/me', (r) => r.fulfill({ json: { mode: 'on', user: { email: 'x@example.test', role: 'manager', status: 'active', caps } } }));
  await pg.route(share ? /\/compare\/[^/]+\?channel=/ : /\/api\/v1\/review\/item\/[^/?]+(\?|\/prepare)/, async (r) => {
    if (r.request().method() === 'POST') { posts.push(r.request().postDataJSON()); return r.fulfill({ status: prep, json: prep === 200 ? { state: 'pending' } : { error: 'no' } }); }
    const res = await r.fetch().catch(() => null); if (!res) return;   // 시험이 끝나 서버가 먼저 꺼진 뒤의 미리 보기 요청
    const v = await res.json(); gets++;
    return r.fulfill({ json: mod(v, posts.length, gets) });
  });
  await pg.goto(share ? `${base}/bulk/s/${info.token}?lang=en&step=review&view=one&row=2` : `${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=2`);
  await pg.waitForSelector('#dkTools:not([hidden])');
  await pg.click('#dkLgB');
  return { pg, posts, errors, gets: () => gets };
}
const empty = (v, x) => ({ ...v, data: { ...v.data, shot: null, align: null, missing: ['fullshot'], shotLater: true }, ...x });
const opt = { skip: !pw && 'playwright not installed', timeout: 120000 };
const shown = (pg, sel) => pg.waitForFunction((s) => { const im = document.querySelector(s); return im && im.complete && im.naturalWidth > 0; }, sel, { timeout: 15000 });

test('a saved capture shows at once, then the prepared view replaces it and keeps the place', opt, async (t) => {
  let done = false;
  const { pg, posts, errors } = await openRow(t, (v, n) => (!n ? empty(v, { lgShot: RAW }) : done ? v : { ...empty(v, { lgShot: RAW }), state: 'pending', data: null }));
  await shown(pg, '#dkPop .dk-pop-raw img');
  await pg.evaluate(() => { document.querySelector('#dkPopB').scrollTop = 1500; });
  const px = () => pg.evaluate(() => { const b = document.querySelector('#dkPopB'), c = b.querySelector('.dk-pop-crop'), raw = c.classList.contains('dk-pop-raw'); return (b.getBoundingClientRect().top - c.getBoundingClientRect().top) * 960 / c.clientWidth + (raw ? 0 : 300); });
  const at = await px();
  await pg.waitForFunction(() => true); await pg.waitForTimeout(1200);
  assert.match(await pg.locator('#dkPop .dk-pop-sub').textContent(), /Lining up with the PDP…$/);
  assert.deepEqual(posts, [{ channel: 'shopee', force: true, keepShot: true }], 'asked once, and not to capture again');
  done = true;
  await pg.waitForSelector('#dkPop .dk-pop-crop:not(.dk-pop-raw)', { timeout: 10000 });
  await pg.waitForTimeout(300);
  assert.ok(Math.abs(await px() - at) < 8, `same place: ${at} → ${await px()}`);
  assert.deepEqual(errors, []);
});

test('resize: dragging the inner edge changes the width, keeps the PDP card and the next arrow clear, and the width is remembered', opt, async (t) => {
  const { pg, errors } = await openRow(t, (v) => v);
  await shown(pg, '#dkPop .dk-pop-crop img'); await pg.waitForTimeout(500);
  const at = () => pg.evaluate(() => { const q = (s) => document.querySelector(s).getBoundingClientRect(); return { w: q('#dkPop').width, pop: q('#dkPop').left, card: q('.dk-card.dk-on .dk-ph').right, ar: [q('#dkNext').left, q('#dkNext').right] }; });
  const drag = async (dx) => { const b = await pg.locator('#dkPop .dk-pop-rs').boundingBox(); await pg.mouse.move(b.x + 6, b.y + 300); await pg.mouse.down(); await pg.mouse.move(b.x + 6 + dx / 2, b.y + 300); await pg.mouse.move(b.x + 6 + dx, b.y + 300); await pg.mouse.up(); await pg.waitForTimeout(100); };
  assert.equal((await at()).w, 400);
  await drag(-120); let g = await at(); assert.ok(Math.abs(g.w - 520) <= 2, `wider: ${g.w}`); assert.ok(g.ar[1] <= g.pop, 'arrow is not covered');
  await drag(-900); g = await at(); assert.ok(g.pop > g.card + 40 && g.ar[0] >= g.card && g.ar[1] <= g.pop, 'widest: card and arrow stay clear ' + JSON.stringify(g));
  await drag(900); g = await at(); assert.equal(g.w, 280);
  await pg.focus('#dkPop .dk-pop-rs'); const row = new URL(pg.url()).searchParams.get('row');
  await pg.keyboard.press('ArrowLeft'); g = await at(); assert.equal(g.w, 320); assert.equal(new URL(pg.url()).searchParams.get('row'), row, 'the arrow keys on the handle do not change the product');
  await pg.reload(); await pg.waitForSelector('#dkTools:not([hidden])'); await pg.click('#dkLgB'); await pg.waitForTimeout(600);
  assert.equal((await at()).w, 320, 'remembered');
  await pg.dblclick('#dkPop .dk-pop-rs'); assert.equal((await at()).w, 400, 'double click: back to the first width');
  assert.deepEqual(errors, []);
});

test('scroll: the other side follows every notch, never backwards, and glides over a far step', opt, async (t) => {
  // 이미지 2 · 3 · 4 가 lg.com 에서는 한 줄에 있는 것처럼 (같은 높이)
  const { pg, errors } = await openRow(t, (v) => { if (v.data) v.data.align.anchors.forEach((a, k) => { if (k === 1 || k === 2) a.L = v.data.align.anchors[0].L; }); return v; });
  await shown(pg, '#dkPop .dk-pop-crop img'); await pg.waitForTimeout(600);
  await pg.evaluate(() => { const b = document.getElementById('dkPopB'), sc = document.querySelector('.dk-card.dk-on .dk-sc'); window.__l = []; const f = () => { window.__l.push([sc.scrollTop, b.scrollTop]); requestAnimationFrame(f); }; f(); });
  const wheel = async (sel, dy, n) => {
    const q = await pg.locator(sel).boundingBox(); await pg.mouse.move(q.x + q.width / 2, q.y + q.height / 2); await pg.evaluate(() => { window.__l = []; });
    for (let k = 0; k < n; k++) { await pg.mouse.wheel(0, dy); await pg.waitForTimeout(40); } await pg.waitForTimeout(700);
    return pg.evaluate((d) => { const l = window.__l, st = (c) => l.slice(1).map((x, k) => (x[c] - l[k][c]) * d); return { back: [0, 1].map((c) => st(c).filter((x) => x < -1).length), max: [0, 1].map((c) => Math.max(...st(c))), end: l[l.length - 1] }; }, Math.sign(dy));
  };
  const a = await wheel('.dk-card.dk-on .dk-sc', 120, 20); assert.deepEqual(a.back, [0, 0], 'card leads: ' + JSON.stringify(a)); assert.ok(a.end[1] > 300, 'popup followed');
  const b = await wheel('#dkPopB', -120, 20); assert.deepEqual(b.back, [0, 0], 'popup leads: ' + JSON.stringify(b)); assert.ok(b.end[0] < a.end[0] - 300, 'card followed');
  const c = await wheel('#dkPopB', 120, 12); assert.deepEqual(c.back, [0, 0]); assert.ok(c.max[0] < 400, 'no whole-section jump: ' + JSON.stringify(c));
  assert.deepEqual(errors, []);
});

test('the viewer does not pull the card to an issue once the person has scrolled', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'bulk', 'bulk-check.js'), 'utf8');
  assert.match(src, /const from = sc\.scrollTop;/);
  assert.match(src, /if \(mark && Math\.abs\(sc\.scrollTop - from\) <= 2\) sc\.scrollTo\(/);
});

test('look-ahead: after this product is ready the next ones with a saved capture are prepared one at a time, without capturing', opt, async (t) => {
  let first = null, saved = false, busy = 0; const seen = new Set();
  // 첫 제품은 준비됨. 다음 제품들: 처음에는 서버에 캡처가 없음 → 두 번째 화면에서는 있음 (청하면 두 번 기다린 뒤 준비됨)
  const mod = (v, n) => {
    const s = v.product.slug; if (!first) first = s; if (s === first) return v;
    if (!saved) { seen.add(s); return empty({ ...v, data: v.data || {} }, { state: 'ready', lgShot: null }); }
    if (n > busy) { busy = n; return { ...v, state: 'pending', data: null, lgShot: RAW }; }
    return empty({ ...v, data: v.data || {} }, { state: 'ready', lgShot: RAW });
  };
  const { pg, posts } = await openRow(t, mod);
  await shown(pg, '#dkPop .dk-pop-crop img'); await pg.waitForTimeout(1500);
  assert.ok(seen.size >= 2, 'looked at the next products'); assert.equal(posts.length, 0, 'no saved capture: nothing is asked, lg.com is not visited');
  saved = true;
  await pg.click('#dkLgB'); await pg.click('#dkLgB'); await pg.waitForTimeout(800);
  assert.equal(posts.length, 1, 'one at a time'); assert.equal(posts[0].keepShot, true);
  await pg.waitForTimeout(5000); assert.equal(posts.length, 2, 'then the next one');
});

test('no capture yet: says it is capturing, then shows it', opt, async (t) => {
  let done = false;
  const { pg, posts } = await openRow(t, (v, n) => (!n ? empty(v, { lgShot: null }) : done ? v : { ...v, state: 'pending', data: null, lgShot: null }));
  await pg.waitForFunction(() => /Capturing LG\.com/.test(document.querySelector('#dkPopB').textContent));
  assert.equal(await pg.locator('#dkPopB a').count(), 1, 'the lg.com link stays');
  await pg.waitForTimeout(1000); done = true;
  await shown(pg, '#dkPop .dk-pop-crop img');
  assert.equal(posts.length, 1);
});

test('no product page on lg.com: says so and asks for nothing', opt, async (t) => {
  const { pg, posts } = await openRow(t, (v) => empty(v, { lgGone: { at: 1, final: 'https://www.lg.com/th/' }, lgShot: null }));
  await pg.waitForFunction(() => /No product page on LG\.com/.test(document.querySelector('#dkPopB').textContent));
  await pg.waitForTimeout(1200);
  assert.equal(posts.length, 0);
});

test('a capture that failed: short status with Retry, no endless asking', opt, async (t) => {
  const { pg, posts } = await openRow(t, (v) => empty(v, { lgShot: null }));
  await pg.waitForSelector('#dkPopB .dk-pop-none button', { timeout: 10000 });
  assert.match(await pg.locator('#dkPopB').textContent(), /No LG\.com capture yet/);
  await pg.waitForTimeout(2500); assert.equal(posts.length, 1);
  await pg.click('#dkPopB .dk-pop-none button');
  await pg.waitForFunction(() => /Capturing/.test(document.querySelector('#dkPopB').textContent));
  await pg.waitForTimeout(1000); assert.equal(posts.length, 2);
});

test('without the prepare permission (manager, viewer, share link) the saved capture still shows and nothing is asked', opt, async (t) => {
  await Promise.all([{ caps: ['read', 'bulk.view', 'review.read', 'review.approve', 'review.changes'] }, { share: true }].map(async (o) => {
    const { pg, posts, errors } = await openRow(t, (v) => empty(v, { lgShot: RAW }), o);
    await shown(pg, '#dkPop .dk-pop-raw img');
    await pg.waitForTimeout(1500);
    assert.equal(posts.length, 0); assert.deepEqual(errors, []);
  }));
});

test('server: after a deploy the capture is only in the bucket — the item view asks for it, and never starts a capture', async (t) => {
  const review = require('../review'), cr = require('../crawler-routes');
  const url = 'https://www.lg.com/th/zz-test/bucket-shot-x2/', slug = cr.slugify(url), dir = path.join(cr.OUT_DIR, slug);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'source.json'), JSON.stringify({ url, crawled_at: 1 }));
  fs.writeFileSync(path.join(dir, 'mirror.json'), JSON.stringify({ product_title: 'x', sections: [{ component_id: 'a' }] }));
  const rec = (shot) => fs.writeFileSync(path.join(dir, 'review-shopee.json'), JSON.stringify({ v: 6, slices: [], sig: {}, shot }));
  rec(null);
  let st; const asked = [];
  t.mock.method(globalThis, 'fetch', async (u, o = {}) => { asked.push([o.method || 'GET', String(u)]); if (!st) throw new Error('down'); return { ok: true, json: async () => st }; });
  st = { status: 'ready', key: 'k1', src: '/media/fullshot/k1.jpg?v=9' };
  assert.deepEqual((await review.itemViewSaved(slug, 'shopee')).lgShot, { key: 'k1', src: st.src });
  st = { status: 'gone', key: 'k1', final: 'https://www.lg.com/th/' };
  const g = await review.itemViewSaved(slug, 'shopee'); assert.equal(g.lgShot, null); assert.equal(g.lgGone.final, 'https://www.lg.com/th/');
  st = { status: 'none', key: 'k1' }; assert.equal((await review.itemViewSaved(slug, 'shopee')).lgShot, null);
  st = null; assert.equal((await review.itemViewSaved(slug, 'shopee')).lgShot, null, 'the view still answers');
  assert.equal(asked.length, 4);
  assert.ok(asked.every(([m, u]) => m === 'GET' && u.includes('/api/v1/fullshot?url=' + encodeURIComponent(url))));
  rec({ key: 'k', w: 960, h: 100, bytes: 0 }); await review.itemViewSaved(slug, 'shopee');
  assert.equal(asked.length, 4, 'not asked when the comparison has its own');
});

test('server: the saved capture is given only while the comparison has none, and never for a removed page', (t) => {
  const review = require('../review'), cr = require('../crawler-routes'), crypto = require('crypto');
  const url = 'https://www.lg.com/th/zz-test/saved-shot-x1/', slug = cr.slugify(url), dir = path.join(cr.OUT_DIR, slug);
  const key = crypto.createHash('sha1').update(url.replace(/\/+$/, '')).digest('hex').slice(0, 20);
  const FD = path.join(__dirname, '..', 'media-cache', 'fullshot'), jpg = path.join(FD, `${key}.jpg`), meta = path.join(FD, `${key}.json`);
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(jpg, { force: true }); fs.rmSync(meta, { force: true }); });
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(FD, { recursive: true });
  fs.writeFileSync(path.join(dir, 'source.json'), JSON.stringify({ url, crawled_at: 1 }));
  fs.writeFileSync(path.join(dir, 'mirror.json'), JSON.stringify({ product_title: 'x', sections: [{ component_id: 'a' }] }));
  const rec = (shot) => fs.writeFileSync(path.join(dir, 'review-shopee.json'), JSON.stringify({ v: 6, slices: [], sig: {}, shot }));
  rec(null);
  assert.equal(review.itemView(slug, 'shopee').lgShot, null, 'no file');
  fs.writeFileSync(jpg, Buffer.alloc(1000)); assert.equal(review.itemView(slug, 'shopee').lgShot, null, 'an access-denied picture is not a capture');
  fs.writeFileSync(jpg, Buffer.alloc(90000));
  assert.deepEqual(review.itemView(slug, 'shopee').lgShot, { key, src: `/media/fullshot/${key}.jpg?v=90000` });
  fs.writeFileSync(meta, JSON.stringify({ url, final: 'https://www.lg.com/th', gone: true, at: 1 }));
  assert.equal(review.itemView(slug, 'shopee').lgShot, null, 'the home page, not the product');
  fs.rmSync(meta); rec({ key, w: 960, h: 100, bytes: 90000 });
  assert.equal(review.itemView(slug, 'shopee').lgShot, null, 'the comparison has its own');
  const src = fs.readFileSync(path.join(__dirname, '..', 'review.js'), 'utf8');
  assert.match(src, /thin\(a\) && !recapture && !existingOnly && !keepShot &&/, 'keepShot: a saved capture is never taken again');
});

test('no feature section on lg.com: the window says the capture is specs only (2026-12-24)', opt, async (t) => {
  const { pg, errors } = await openRow(t, (v) => ({ ...v, lgNoFeature: { visible: '0/20', at: Date.UTC(2026, 11, 23, 8), hidden: 21 } }));
  await shown(pg, '#dkPop .dk-pop-crop img');
  assert.equal(await pg.locator('#dkPop .dk-pop-nt').textContent(), 'Specs only. LG.com showed no feature section for this product on Dec 23.');
  assert.equal(await pg.locator('#dkPop .dk-pop-nt button').count(), 0);
  assert.deepEqual(errors, []);
});

for (const share of [false, true]) test(`a capture that is partly blank: says so${share ? ', without a button on a share link' : ' and captures again only when asked'}`, opt, async (t) => {
  const { pg, posts, errors } = await openRow(t, (v, n) => (n ? { ...v, data: { ...v.data, shot: { ...v.data.shot, key: 'e'.repeat(20), src: `/media/fullshot/${'e'.repeat(20)}.jpg?v=777`, bytes: 777 } } } : v), { share });
  await pg.route('**/media/fullshot*/**', async (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="1000"><rect width="960" height="1000" fill="#fff"/></svg>' }));
  await pg.click('#dkPop .dk-pop-x'); await pg.click('#dkLgB');
  await pg.waitForSelector('#dkPop .dk-pop-nt:not([hidden])', { timeout: 15000 });
  assert.match(await pg.locator('#dkPop .dk-pop-nt').textContent(), /^Part of this capture is blank\./);
  assert.deepEqual(posts, [], 'lg.com is never visited by itself');
  if (share) return assert.equal(await pg.locator('#dkPop .dk-pop-nt button').count(), 0);
  await pg.route('**/media/fullshot*/eeee*/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="1000"><rect width="960" height="1000" fill="#dcd2c8"/></svg>' }));
  await pg.click('#dkPop .dk-pop-nt button');
  await pg.waitForFunction(() => document.querySelector('#dkPop .dk-pop-nt').hidden, null, { timeout: 15000 });
  assert.deepEqual(posts, [{ channel: 'shopee', force: true, recapture: true }]);
  assert.deepEqual(errors, []);
});

test('the server is still loading products after a deploy (503 warming_up): opens by itself, no error', opt, async (t) => {
  let n = 0;
  const info = await startServer(t), b = await launch(); t.after(() => b.close());
  const pg = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await pg.route(/\/api\/v1\/review\/item\/[^/?]+\?/, (r) => (++n <= 2 ? r.fulfill({ status: 503, json: { error: 'loading', code: 'warming_up' } }) : r.continue()));
  await pg.goto(`http://127.0.0.1:${info.port}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=2`);
  await pg.waitForSelector('#dkTools:not([hidden])'); await pg.click('#dkLgB');
  await shown(pg, '#dkPop .dk-pop-crop img');
  assert.ok(n >= 3, 'asked again by itself (shared/clia-net.js)'); assert.equal(await pg.locator('#dkPop .dk-pop-none').count(), 0);
});

test('three buttons on top: Recapture takes a new capture, says it is working, and still waits after a visit to another product', opt, async (t) => {
  let done = false;
  const fresh = (v) => ({ ...v, data: { ...v.data, shot: { ...v.data.shot, key: 'e'.repeat(20), src: `/media/fullshot/${'e'.repeat(20)}.jpg?v=777`, bytes: 777 } } });
  const { pg, posts, errors } = await openRow(t, (v, n) => (!n ? v : done ? fresh(v) : { ...v, state: 'pending' }));
  await shown(pg, '#dkPop .dk-pop-crop img');
  const names = () => pg.evaluate(() => [...document.querySelectorAll('#dkPop .dk-pop-ac .clia-btn')].filter((b) => b.offsetWidth).map((b) => b.textContent));
  assert.deepEqual(await names(), ['Open lg.com ↗', 'Mark missing in CLIA PDP', 'Recapture']);
  assert.equal(await pg.locator('#dkPop .dk-pop-ft').isVisible(), false, 'no link at the bottom');
  await pg.route('**/media/fullshot*/eeee*/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="1000"><rect width="960" height="1000" fill="#dcd2c8"/></svg>' }));
  await pg.click('#dkPop .dk-pop-re');
  assert.match(await pg.locator('#dkPop .dk-pop-nt').textContent(), /Capturing LG\.com…/); assert.ok(await pg.isDisabled('#dkPop .dk-pop-re'));
  await pg.click('#dkNext'); await pg.waitForTimeout(500); await pg.click('#dkPrev');
  await pg.waitForFunction(() => /Capturing LG\.com…/.test(document.querySelector('#dkPop .dk-pop-nt').textContent) && document.querySelector('#dkPop .dk-pop-re').disabled);
  done = true;
  await pg.waitForSelector('#dkPop .dk-pop-crop img[src*="eeee"]', { timeout: 15000 });
  await pg.waitForFunction(() => !document.querySelector('#dkPop .dk-pop-re').disabled);
  assert.equal(posts.filter((p) => p.recapture).length, 1, 'captured once'); assert.deepEqual(errors, []);
});

test('Recapture that brings nothing new says so and can be pressed again', opt, async (t) => {
  const { pg, posts, errors } = await openRow(t, (v) => v);
  await shown(pg, '#dkPop .dk-pop-crop img'); await pg.click('#dkPop .dk-pop-re');
  await pg.waitForFunction(() => /still the old capture/.test(document.querySelector('#dkPop .dk-pop-nt').textContent));
  assert.ok(await pg.isEnabled('#dkPop .dk-pop-re')); assert.equal(posts.filter((p) => p.recapture).length, 1); assert.deepEqual(errors, []);
});
