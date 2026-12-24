// 보기만 해서는 AI · 크롤 · 캡처를 부르지 않는다 (2026-12-24): 제품 고르기(GEO) · 빌더 열기(크롤 · lg.com 캡처)
const test = require('node:test');
const assert = require('node:assert/strict');
const { pw, start } = require('./fixtures/role-ui.cjs');
const skip = !pw && 'playwright not installed';
const none = [/th-live\.json/, (r) => r.fulfill({ status: 404, body: '' })];
const URL1 = 'https://www.lg.com/th/laundry/wash-tower/aa1/';

test('hub: choosing a product does not call GEO; the button does, once', { skip, timeout: 60000 }, async (t) => {
  const { open } = await start(t); const geo = []; let hold = null;
  const { p } = await open('editor', '/clia/', { routes: [none,
    [/\/api\/v1\/products$/, (r) => r.fulfill({ json: { products: [{ slug: 'th-aa1', url: URL1, title: 'A', country: 'th', crawled_at: 1765000000 }] } })],
    [/products\/th-aa1$/, (r) => r.fulfill({ json: { mirror: { product_title: 'Title aa1', sections: [], _gallery: [] }, geo: null } })],
    [/\/geo$/, (r) => { geo.push(r.request().method()); hold = r; }]] });
  await p.click('#pl tr:has-text("AA1")'); await p.click('[data-tab=sGeo]'); await p.waitForSelector('.geo-gen button');
  await p.waitForTimeout(400); assert.deepEqual(geo, []);
  if (process.env.SHOT) await p.locator('#rp').screenshot({ path: process.env.SHOT + 'geo.png' });
  await p.click('.geo-gen button'); await p.waitForSelector('.geo-gen .spinner'); assert.equal(await p.locator('.geo-gen button').count(), 0);
  while (!hold) await p.waitForTimeout(20); await hold.fulfill({ json: { qa: [{ q: 'Made by the button?', a: 'Yes' }], keywords: ['k'] } });
  await p.waitForFunction(() => !document.querySelector('.geo-gen')); assert.deepEqual(geo, ['POST']);
});

const card = (inner, h = 3600) => `<div class="lg-section" style="min-height:${h}px">${inner}</div>`;
const page = `${card('<h2>With a title</h2>')}${card('<p>First words of the card</p>')}${card('<img src="/x.png" alt="">')}${card('<h2>Four</h2>')}${Array.from({ length: 12 }, (_, i) => card(`<h2>S${i}</h2>`)).join('')}`;
test('builder: opening reads the saved crawl only, no capture, names every card, says when over 12 images', { skip, timeout: 60000 }, async (t) => {
  const { open } = await start(t); const posts = []; let crawled = true;
  const routes = [['**/api/pcg-vision', (r) => { const b = r.request().postDataJSON(); posts.push(['crawl', !!b.cacheOnly]); if (!crawled && b.cacheOnly) return r.fulfill({ status: 404, json: { error: 'no-vision-cache' } }); return r.fulfill({ json: { sections: [{ order: 1, text: 'x', media: [] }] } }); }],
    ['**/api/ebay-generate', (r) => r.fulfill({ json: { html: page } })], ['**/api/v1/edits?*', (r) => r.fulfill({ json: null })], ['**/api/v1/fullshot*', (r) => { posts.push(['shot']); r.fulfill({ json: { status: 'none' } }); }]];
  const q = `/shopee-lazada-pdp/index.html?url=${encodeURIComponent(URL1)}&channel=shopee&lang=en`;
  const { p } = await open('editor', q, { routes });
  await p.reload(); await p.waitForSelector('.clia-card-item'); await p.waitForTimeout(600);
  assert.ok(posts.length && posts.every(([k, only]) => k === 'crawl' && only), JSON.stringify(posts));
  const names = await p.locator('.clia-card-item').allInnerTexts(); assert.ok(names.length > 1, names.join('|') + (await p.locator('#previewFrame').innerHTML()).slice(0, 900)); assert.ok(!names.some((x) => /no title/i.test(x)), names.join('|'));
  await p.waitForFunction(() => /only allows 12 images/.test(document.getElementById('complianceBar').innerText)); assert.equal(await p.locator('#complianceBar').isVisible(), true, await p.evaluate(() => { const b = document.getElementById('complianceBar'), c = getComputedStyle(b); return b.outerHTML + c.display + b.getBoundingClientRect().height + ' ' + document.getElementById('mainWorkspace').style.display; }));
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + 'over.png' });
  crawled = false; posts.length = 0;
  const { p: n } = await open('editor', q, { routes }); await n.waitForSelector('#btnCrawlNow'); assert.deepEqual(posts, [['crawl', true]]);
  if (process.env.SHOT) await n.screenshot({ path: process.env.SHOT + 'nocrawl.png' });
  await n.click('#btnCrawlNow'); await n.waitForSelector('.clia-card-item'); assert.deepEqual(posts[1], ['crawl', false]);
});

test('no saved edit is an empty answer, not a 404', (t) => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), cr = require('../crawler-routes'), old = cr.OUT_DIR;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-edits-')); cr.OUT_DIR = tmp; t.after(() => { cr.OUT_DIR = old; fs.rmSync(tmp, { recursive: true, force: true }); });
  const get = require('../edits').router.stack.find((l) => l.route && l.route.path === '/api/v1/edits' && l.route.methods.get).route.stack[0].handle;
  const ask = () => { const o = { code: 200 }; get({ query: { url: URL1, channel: 'shopee' } }, { status(c) { o.code = c; return this; }, json(b) { o.body = b; } }); return o; };
  assert.equal(ask().code, 404, 'not crawled: still an error');
  const dir = path.join(tmp, cr.slugify(URL1)); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'mirror.json'), '{}');
  assert.deepEqual(ask(), { code: 200, body: null });
});

test('Amazon builder: opening an uncrawled product does not crawl; Create does', { skip, timeout: 60000 }, async (t) => {
  const { open } = await start(t); const posts = [];
  const { p } = await open('editor', `/amazon-aplus/index-test3.html?url=${encodeURIComponent('https://www.lg.com/us/tvs/aa1/')}&lang=en`, { routes: [
    ['**/api/pcg', (r) => { posts.push('pcg'); r.fulfill({ status: 500, json: {} }); }], ['**/api/analyze', (r) => { posts.push('analyze'); r.fulfill({ status: 500, json: {} }); }],
    ['**/api/pcg-vision', (r) => { const c = !!r.request().postDataJSON().cacheOnly; posts.push(c ? 'read' : 'crawl'); r.fulfill({ status: c ? 404 : 500, json: { error: 'no-vision-cache' } }); }]] });
  p.on('dialog', (d) => d.dismiss().catch(() => {}));
  await p.waitForFunction(() => /not been crawled/.test(document.getElementById('introStatusText').textContent) && document.getElementById('introStatus').classList.contains('visible'));
  assert.deepEqual(posts, ['read']); assert.equal(await p.locator('#introStatus > :not(#introStatusText)').first().isVisible(), false, 'no spinner while nothing runs'); await p.waitForTimeout(1500);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + 'amz.png' });
  await p.click('#btnIntroCreate'); await p.waitForTimeout(500); assert.equal(posts[1], 'crawl');
});
