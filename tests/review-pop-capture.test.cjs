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
    const res = await r.fetch(), v = await res.json(); gets++;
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
  assert.deepEqual(posts, [{ channel: 'shopee', force: true, keepShot: true }], 'asked once, and not to capture again');
  done = true;
  await pg.waitForSelector('#dkPop .dk-pop-crop:not(.dk-pop-raw)', { timeout: 10000 });
  await pg.waitForTimeout(300);
  assert.ok(Math.abs(await px() - at) < 8, `same place: ${at} → ${await px()}`);
  assert.deepEqual(errors, []);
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
