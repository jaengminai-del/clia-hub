// /review/ 상품 하나 화면의 마켓 머리글 (2026-12-15 장혁님, #238 벌크 카드 틀과 같은 규칙):
//   그 상품 · 작업의 나라 기준 — TH · 모름 = 태국어 그대로, SG 등 TH 아닌 나라 = 영어. API 는 가짜(page.route) — 운영 데이터 없음
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { once } = require('node:events');

const ROOT = path.join(__dirname, '..');
let pw = null;
try { pw = require('playwright'); } catch (_) {}
const launch = async () => { try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); } };

test('header text: helpers follow the product URL country, then the page country; unknown stays Thai', () => {
  const html = fs.readFileSync(path.join(ROOT, 'review/index.html'), 'utf8');
  const src = ['mkCountry', 'mkLang', 'mkHead'].map((n) => html.match(new RegExp(`function ${n}\\(.*`))[0]).join('\n');
  const run = (url, country, shp) => new Function('C', 'S', src + '\nreturn mkHead(' + shp + ');')({ p: { url } }, { country });
  assert.equal(run('https://www.lg.com/sg/tvs/oled55b4psa/', '', true), 'Shopee · Product Description');
  assert.equal(run('https://www.lg.com/sg/tvs/oled55b4psa/', 'th', false), 'Lazada · Product Details');   // 상품 주소가 먼저
  assert.equal(run('https://www.lg.com/th/tvs/oled55b4psa/', '', true), 'Shopee · รายละเอียดสินค้า');
  assert.equal(run('', 'sg', true), 'Shopee · Product Description');
  assert.equal(run('', '', true), 'Shopee · รายละเอียดสินค้า');
  assert.equal(run('', '', false), 'Lazada · รายละเอียดสินค้า');
  assert.doesNotMatch(html, /'Lazada'\} · รายละเอียดสินค้า/, 'no fixed Thai header left');
});

async function page(t, browser, country, shot) {
  const app = express(); app.use(express.static(ROOT));
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const url = `https://www.lg.com/${country}/tvs/lg-oled55b4psa/`;
  const img = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="860" height="1200"><rect width="860" height="1200" fill="#3b3329"/><text x="60" y="140" font-size="72" fill="#fff" font-family="sans-serif">OLED55B4PSA</text></svg>');
  const product = { slug: 'oled55b4psa', model: 'OLED55B4PSA', title: 'LG OLED evo B4 55 inch 4K Smart TV', url, dv: 'HE', grp: 'TV', approval: { status: 'pending' }, prep: { shopee: { state: 'ready' }, lazada: { state: 'ready' } } };
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shot ? 2 : 1 });
  const pg = await c.newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.route('**/api/**', (r) => {
    const u = new URL(r.request().url());
    let body = {};
    if (u.pathname === '/api/v1/auth/me') body = { user: { name: 'Fixture', caps: ['review.read', 'review.approve', 'review.prepare'] } };
    else if (u.pathname === '/api/v1/review/list') body = { products: [product], gate: false };
    else if (u.pathname.startsWith('/api/v1/review/item/')) body = { state: 'ready', product, approval: { status: 'pending' }, data: { slices: [{ src: img, w: 860, h: 1200 }], shopeeN: 1, sumText: country === 'th' ? 'LG OLED55B4PSA ทีวี 4K' : 'LG OLED55B4PSA 4K Smart TV', sum: '<p>LG OLED55B4PSA</p>', hash: 'h-' + country, missing: [] } };
    return r.fulfill({ json: body });
  });
  await pg.goto(`${base}/review/?lang=en&country=${country}&url=${encodeURIComponent(url)}`);
  await pg.waitForSelector('#mvR .mk .h');
  return { pg, errors, c };
}

test('/review/ compare screen: SG header in English, TH header in Thai', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const browser = await launch(); t.after(() => browser.close());
  const dir = process.env.REVIEW_SHOT_DIR;
  for (const [country, want] of [['sg', 'Shopee · Product Description'], ['th', 'Shopee · รายละเอียดสินค้า']]) {
    const { pg, errors, c } = await page(t, browser, country, !!dir);
    const h = pg.locator('#mvR .mk .h');
    assert.equal(await h.evaluate((x) => x.firstChild.textContent), want);
    assert.equal(await h.getAttribute('lang'), country === 'th' ? 'th' : 'en');
    if (dir) { await pg.waitForTimeout(1200); await pg.screenshot({ path: path.join(dir, `review-${country}.png`) }); }
    assert.deepEqual(errors, []);
    await c.close();
  }
});
