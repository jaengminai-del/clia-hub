// 깨진 썸네일 · 흰 타일 (2026-12-24 QA): 축소본 → 사본 → 원본 파일 → 아이콘, 띠 그림 → 모바일 그림 → 제목 글자
const test = require('node:test');
const assert = require('node:assert/strict');
const { pw, start } = require('./fixtures/role-ui.cjs');
const skip = !pw && 'playwright not installed';
const svg = (w, h, c) => ({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${c}"/></svg>` });
const L = 'https://www.lg.com/content/dam/', REN = '/jcr:content/renditions/thum-1600x1062.jpeg?w=800';

test('list thumbnails try the original file; title strips and missing images never leave an empty tile', { skip, timeout: 60000 }, async (t) => {
  const { open } = await start(t); const asked = [];
  const pr = (m, thumb) => ({ slug: 'th-' + m, url: `https://www.lg.com/th/tvs/${m}/`, title: m, country: 'th', crawled_at: 1765000000, path: ['MS', 'TVs'], thumb });
  const sec = (n, pc, mob = '') => ({ order: n, text: `## Feature ${n}\nBody`, media: [{ type: 'image', role: 'content', pc_url: L + pc, mobile_url: mob && L + mob }] });
  const pic = (r) => { const u = decodeURIComponent(r.request().url()); asked.push(u);
    if (/strip/.test(u)) return r.fulfill(svg(1600, 50, '#fff')); if (/dead|renditions/.test(u)) return r.fulfill({ status: 404, body: '' }); return r.fulfill(svg(300, 200, '#58a')); };
  const { p } = await open('editor', '/clia/', { routes: [[/th-live\.json/, (r) => r.fulfill({ status: 404, body: '' })], [/^https:\/\/www\.lg\.com\//, pic], [/\/api\/v1\/img-(cache|thumb)\?/, pic],
    [/\/api\/v1\/products$/, (r) => r.fulfill({ json: { products: [pr('aa1', L + 'a/ok.jpg' + REN), pr('aa2', L + 'a/dead.jpg' + REN)] } })],
    [/products\/th-aa1$/, (r) => r.fulfill({ json: { mirror: { product_title: 'aa1', _gallery: [{ pc_url: L + 'g.jpg' }], sections: [sec(1, 'good.jpg'), sec(2, 'strip.jpg', 'mobile.jpg'), sec(3, 'strip.jpg', 'strip-m.jpg'), sec(4, 'dead2.jpg')] }, geo: { qa: [] } } })]] });
  await p.waitForFunction(() => { const i = document.querySelector('#pl tr img.thumb'); return i && i.complete && i.naturalWidth === 300; });
  await p.waitForFunction(() => document.querySelectorAll('#pl .thumb-ph').length === 1);   // 원본도 없으면 아이콘
  assert.ok(asked.some((u) => /img-cache\?url=.*ok\.jpg$/.test(u)), 'the original file was asked for');
  await p.click('#pl tr:has-text("AA1")'); await p.waitForFunction(() => document.querySelectorAll('.feat-thumb.ft-text').length === 2);
  await p.waitForTimeout(400);
  const tiles = await p.evaluate(() => [...document.querySelectorAll('.feat-thumb')].map((x) => { const i = x.querySelector('img'), b = x.querySelector('.ft-overlay b'); return i ? i.naturalWidth : b.textContent + (getComputedStyle(b.parentElement).opacity === '1' && b.getBoundingClientRect().height > 10 ? '' : ' (hidden)'); }));
  assert.deepEqual(tiles, [300, 300, 'Feature 3', 'Feature 4']);
  if (process.env.SHOT) { await p.waitForTimeout(300); await p.screenshot({ path: process.env.SHOT + 'img.png' }); }
});
