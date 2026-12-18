// 한 곳에서 크롤해서 나눠 주기 (2026-12-18): 요청 등록 → CLIA 공용 크롤 (campaigns-crawl.js) · CLIA 안의 OBS 빌더 → 같은 결과 (obs-crawl.js)
// 진짜 크롤 · 진짜 OBS 없이 — 공용 크롤 입구(crawler-routes)와 OBS 서버를 가짜로.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'obs-crawl-'));
const slugify = (u) => u.replace(/^https?:\/\//, '').replace(/[^a-z0-9]+/gi, '-').replace(/-+$/, '').toLowerCase();
const MIRROR = {
  product_title: 'LG OLED evo C5 65 inch',
  _gallery: [{ pc_url: 'https://www.lg.com/content/dam/a/gallery-1.jpg', role: 'content' }, { pc_url: 'https://www.lg.com/content/dam/a/gallery-2.jpg?x=1', role: 'content' }],
  sections: [
    { text: '## Perfect black\nSelf-lit pixels.', media: [{ pc_url: 'https://www.lg.com/content/dam/a/feature-1.jpg', role: 'content' }, { pc_url: 'https://www.lg.com/icons/a.svg', role: 'icon' }] },
    { text: '## Specs\n- Size: 65', specs: [{ label: 'Size', value: '65' }], media: [{ pc_url: 'https://www.lg.com/content/dam/a/spec.jpg', role: 'content' }] },
    { text: '## Gaming\nG-Sync.', media: [{ pc_url: 'https://www.lg.com/content/dam/a/gallery-1.jpg', role: 'content' }] },
  ],
  _feature_cards: [{ text: '## Sound', media: [{ pc_url: 'https://www.lg.com/content/dam/a/card.jpg', role: 'content' }] }],
};
const URL_READY = 'https://www.lg.com/th/tvs/oled65c5psa/';
const URL_NEW = 'https://www.lg.com/th/tvs/oled55c5psa/';
fs.mkdirSync(path.join(OUT, slugify(URL_READY)), { recursive: true });
fs.writeFileSync(path.join(OUT, slugify(URL_READY), 'mirror.json'), JSON.stringify(MIRROR));
fs.writeFileSync(path.join(OUT, slugify(URL_READY), 'source.json'), JSON.stringify({ url: URL_READY, crawled_at: Date.now() / 1000 }));
const URL_OLD = 'https://www.lg.com/th/tvs/oled48c5psa/';   // 40일 전에 크롤한 것
fs.mkdirSync(path.join(OUT, slugify(URL_OLD)), { recursive: true });
fs.writeFileSync(path.join(OUT, slugify(URL_OLD), 'mirror.json'), JSON.stringify(MIRROR));
fs.writeFileSync(path.join(OUT, slugify(URL_OLD), 'source.json'), JSON.stringify({ url: URL_OLD, crawled_at: Date.now() / 1000 - 40 * 86400 }));

const calls = [];
let crawling = new Set(), crawlResult = null;
const fakeCr = {
  OUT_DIR: OUT, slugify, cleanUrl: (u) => String(u).trim(),
  crawlingNow: (s) => crawling.has(s),
  crawl: (url, o) => { calls.push({ url, o }); return crawlResult ? Promise.resolve(crawlResult) : new Promise(() => {}); },
};
const oc = require('../obs-crawl');
oc._deps.cr = () => fakeCr;
let requested = new Set();   // 이 사람이 볼 수 있는 요청의 제품 주소
oc._deps.requested = (url, who) => !!who && requested.has(url);
const WHO = { id: 'u1' };

test('CLIA crawl result → OBS /api/crawl-page shape', () => {
  const out = oc.toObs(MIRROR, URL_READY);
  assert.equal(out.productName, 'LG OLED evo C5 65 inch');
  assert.equal(out.modelName, 'OLED65C5PSA');
  assert.deepEqual(out.images.slice(0, 2).map((i) => [i.context, i.fromGallery]), [['Gallery', true], ['Gallery', true]]);
  assert.deepEqual(out.images.slice(2).map((i) => [i.url.split('/').pop(), i.context, i.body]),
    [['feature-1.jpg', 'Perfect black', 'Self-lit pixels.'], ['card.jpg', 'Sound', undefined]], 'icons · spec tables · repeats are left out');
  assert.deepEqual(out.features, ['Perfect black', 'Gaming', 'Sound'], 'headlines of image sections · no spec tables');
});

test('already crawled → answered from CLIA, no new crawl', async () => {
  calls.length = 0;
  const out = await oc.answer(URL_READY);
  assert.equal(out.images.length, 4);
  assert.equal(calls.length, 0);
});

test('not crawled yet, product of a request → waits for the CLIA crawl, never asks OBS (OBS is not whitelisted at LG.com)', async () => {
  calls.length = 0; crawling = new Set(); crawlResult = MIRROR; requested = new Set([URL_NEW]);
  const out = await oc.answer(URL_NEW, WHO);
  assert.equal(out.source, 'clia'); assert.equal(out.modelName, 'OLED55C5PSA');
  assert.deepEqual(calls.map((c) => [c.url, c.o]), [[URL_NEW, undefined]], 'normal priority — does not jump the queue');
  crawlResult = null; requested = new Set();
});

test('product of a request, crawl too slow or failed → an error for OBS to show, not a relay', async () => {
  requested = new Set([URL_NEW]); process.env.OBS_SHARED_CRAWL_WAIT_MS = '30';
  try {
    crawlResult = null;   // never finishes
    assert.deepEqual(await oc.answer(URL_NEW, WHO), { status: 503, error: 'CLIA is still getting this product from LG.com. Try again in a minute.' });
    const failCr = { ...fakeCr, crawl: () => Promise.reject(new Error('blocked')) };
    oc._deps.cr = () => failCr;
    assert.deepEqual(await oc.answer(URL_NEW, WHO), { status: 502, error: "CLIA couldn't get this product from LG.com." });
  } finally { oc._deps.cr = () => fakeCr; delete process.env.OBS_SHARED_CRAWL_WAIT_MS; requested = new Set(); }
});

test('not crawled yet, not in any of my requests → no crawl, OBS answers', async () => {
  calls.length = 0; crawling = new Set();
  assert.equal(await oc.answer(URL_NEW, WHO), null);
  assert.equal(await oc.answer(URL_NEW, null), null);
  assert.equal(calls.length, 0);
});

test('crawled long ago → OBS answers for other URLs; request products are re-crawled, the old result kept if that fails', async () => {
  calls.length = 0;
  assert.equal(await oc.answer(URL_OLD, WHO), null);
  assert.equal(calls.length, 0);
  requested = new Set([URL_OLD]); process.env.OBS_SHARED_CRAWL_WAIT_MS = '30';
  try {
    const out = await oc.answer(URL_OLD, WHO);   // re-crawl never finishes → the old result
    assert.equal(out.images.length, 4);
    assert.deepEqual(calls.map((c) => [c.url, c.o]), [[URL_OLD, { force: true }]]);
  } finally { delete process.env.OBS_SHARED_CRAWL_WAIT_MS; requested = new Set(); }
});

test('crawl already running (from the request) → waits for it', async () => {
  calls.length = 0; crawling = new Set([slugify(URL_NEW)]); crawlResult = MIRROR;
  const out = await oc.answer(URL_NEW, null);
  assert.equal(out.modelName, 'OLED55C5PSA');
  assert.equal(out.images.length, 4);
  crawling = new Set(); crawlResult = null;
});

test('not LG.com · switched off → OBS answers', async () => {
  calls.length = 0;
  assert.equal(await oc.answer('https://example.com/x', WHO), null);
  process.env.OBS_SHARED_CRAWL = 'off';
  try { assert.equal(await oc.answer(URL_READY), null); } finally { delete process.env.OBS_SHARED_CRAWL; }
  assert.equal(calls.length, 0);
});

test('builder inside CLIA: /obs/api/crawl-page answered from CLIA, others relayed to OBS', async (t) => {
  const seen = [];
  const up = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { seen.push({ url: req.url, body: b }); res.setHeader('content-type', 'application/json'); res.end('{"images":[],"from":"obs"}'); }); });
  await new Promise((r) => up.listen(0, '127.0.0.1', r));
  process.env.OBS_UPSTREAM = `http://127.0.0.1:${up.address().port}`;
  const app = express(); app.use(require('../obs-proxy').rootFallback); app.use(require('../obs-proxy').router);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  t.after(() => { up.close(); srv.close(); delete process.env.OBS_UPSTREAM; });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (p, url, ref) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(ref ? { Referer: base + ref } : {}) }, body: JSON.stringify({ url }) }).then((r) => r.json());
  const a = await post('/obs/api/crawl-page', URL_READY);
  assert.equal(a.source, 'clia'); assert.equal(a.images.length, 4);
  const b = await post('/api/crawl-page', URL_READY, '/obs/?from=clia');   // 서비스 워커 없는 옆 패널 — / 로 부른 것도
  assert.equal(b.source, 'clia');
  assert.equal(seen.length, 0, 'OBS was not asked');
  crawling = new Set([slugify(URL_NEW)]); crawlResult = null; process.env.OBS_SHARED_CRAWL_WAIT_MS = '30';   // 요청 등록 크롤이 아직 도는 중
  const e = await fetch(base + '/obs/api/crawl-page', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: URL_NEW }) });
  delete process.env.OBS_SHARED_CRAWL_WAIT_MS; crawling = new Set();
  assert.equal(e.status, 503); assert.match((await e.json()).error, /still getting/);
  assert.equal(seen.length, 0, 'still crawling in CLIA → OBS is not asked');
  const c = await post('/obs/api/crawl-page', 'https://example.com/x');
  assert.equal(c.from, 'obs');
  assert.deepEqual([seen[0].url, JSON.parse(seen[0].body).url], ['/api/crawl-page', 'https://example.com/x'], 'relayed with the same body');
});

test('request registered → products go to the shared crawl once', async () => {
  const cc = require('../campaigns-crawl');
  const started = [], saved = [], store = [];
  cc._deps.cr = () => fakeCr;
  cc._deps.cs = () => ({ save: () => saved.push(1), get: (id) => store.find((x) => x.id === id) || null, all: () => store });
  cc._deps.myCorps = (who) => who.corps;
  cc._deps.imports = () => ({ startFor: async (o) => { started.push(o); return { id: 'imp_x', rows: o.rows }; } });
  cc._deps.match = async (corp, models) => ({ results: models.map((m) => (m === 'OLED77G5' ? { model: m, where: 'lg', url: 'https://www.lg.com/th/tvs/oled77g5psa/' } : { model: m, where: null })) });
  const c = { id: 'REQ-9', corp: 'th', products: [{ model: 'OLED65C5PSA', url: URL_READY }, { model: 'OLED55C5PSA', url: URL_NEW }, { model: 'OLED77G5', url: '' }, { model: 'NOPE1', url: '' }] };
  store.push(c);
  await cc.start(c, { id: 'u1' }, 'http://x');
  assert.equal(started.length, 1);
  assert.deepEqual(started[0].rows.map((r) => r.model), ['OLED55C5PSA', 'OLED77G5'], 'already crawled one is skipped · URL found for the model-only one');
  assert.deepEqual(started[0].source, { campaign: 'REQ-9' });
  assert.equal(c.crawl, 'imp_x');
  assert.deepEqual(c.products.map((p) => cc.state(c, p)), ['ready', 'crawling', 'crawling', null]);
  cc.done({ id: 'imp_other', source: { campaign: 'REQ-9' }, rows: [{ state: 'failed', url: URL_NEW }] });
  assert.equal(cc.state(c, c.products[1]), 'crawling', 'another job is ignored');
  cc.done({ id: 'imp_x', source: { campaign: 'REQ-9' }, rows: [{ state: 'failed', url: URL_NEW }] });
  assert.deepEqual(c.crawlFailed, [slugify(URL_NEW)], 'kept on the request — survives a restart');
  assert.ok(c.crawlDone);
  assert.deepEqual(c.products.map((p) => cc.state(c, p)), ['ready', 'failed', 'failed', null], 'job over and no result = failed, not crawling forever');
  assert.equal(cc.requested(URL_NEW, { corps: ['th'] }), true);
  assert.equal(cc.requested(URL_NEW, { corps: ['sg'] }), false, 'other corp');
  assert.equal(cc.requested('https://www.lg.com/th/tvs/other/', { corps: ['th'] }), false, 'not in a request');
  assert.equal(cc.requested(URL_NEW, null), false);
  assert.equal(await cc.start(c, null, ''), null, 'only once per request');
  process.env.CAMPAIGNS_AUTOCRAWL = 'off';
  try { assert.equal(await cc.start({ id: 'REQ-10', corp: 'th', products: [{ model: 'A1', url: URL_NEW }] }), null); } finally { delete process.env.CAMPAIGNS_AUTOCRAWL; }
  assert.equal(started.length, 1);
});
