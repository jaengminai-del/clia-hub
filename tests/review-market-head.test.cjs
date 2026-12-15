// /review/ 상품 하나 화면 (2026-12-15 장혁님) — API 는 가짜(page.route), 운영 데이터 없음
//   · 마켓 머리글: 그 상품 · 작업의 나라 기준 (#238 벌크 카드 틀과 같은 규칙) — TH · 모름 = 태국어, 그 밖 = 영어
//   · TikTok 탭: 벌크 TikTok 과 같은 내용 (요약 <p> + PDP 이미지 · 인증 라벨 자리), 승인 조건 · 문구는 세 채널
//   · 싱가포르는 잠시 숨김: shared/clia-flags.js reviewHide 한 곳 — 입구 숨김, 주소로 열어도 안내만
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { once } = require('node:events');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'review/index.html'), 'utf8');
let pw = null;
try { pw = require('playwright'); } catch (_) {}
const launch = async () => { try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); } };

test('header text: product URL country first, then the page country; unknown stays Thai; TikTok too', () => {
  const src = ['mkCountry', 'mkLang'].map((n) => HTML.match(new RegExp(`function ${n}\\(.*`))[0]).join('\n') + '\n' + HTML.match(/const MK_NAME=.*/)[0] + '\n' + HTML.match(/function mkHead\(.*/)[0];
  const run = (url, country, ch) => new Function('C', 'S', src + '\nreturn mkHead(' + JSON.stringify(ch) + ');')({ p: { url } }, { country });
  assert.equal(run('https://www.lg.com/sg/tvs/oled55b4psa/', '', 'shopee'), 'Shopee · Product Description');
  assert.equal(run('https://www.lg.com/sg/tvs/oled55b4psa/', 'th', 'lazada'), 'Lazada · Product Details');   // 상품 주소가 먼저
  assert.equal(run('https://www.lg.com/sg/tvs/oled55b4psa/', '', 'tiktok'), 'TikTok Shop · Product Description');
  assert.equal(run('https://www.lg.com/th/tvs/oled55b4psa/', '', 'shopee'), 'Shopee · รายละเอียดสินค้า');
  assert.equal(run('https://www.lg.com/th/tvs/oled55b4psa/', '', 'tiktok'), 'TikTok Shop · รายละเอียดสินค้า');
  assert.equal(run('', 'sg', 'shopee'), 'Shopee · Product Description');
  assert.equal(run('', '', 'lazada'), 'Lazada · รายละเอียดสินค้า');
  assert.doesNotMatch(HTML, /'Lazada'\} · รายละเอียดสินค้า/, 'no fixed Thai header left');
});

test('three channels: tab, server channel list, approval texts and hashes', () => {
  assert.match(HTML, /const CHS=\['shopee','lazada','tiktok'\]/);
  assert.match(HTML, /data-c="tiktok" onclick="setCh\('tiktok'\)">TikTok</);
  assert.match(HTML, /scroll all three channels to the end/);
  assert.match(HTML, /All three channels must be prepared before approval/);
  assert.doesNotMatch(HTML, /both channels|Both channels|ทั้ง 2 ช่องทาง|두 채널/);
  assert.match(HTML, /hashes:Object\.fromEntries\(CHS\.map/);
  const rv = fs.readFileSync(path.join(ROOT, 'review.js'), 'utf8');
  assert.match(rv, /const CHANNELS = new Set\(\['shopee', 'lazada', 'tiktok'\]\)/);
  assert.match(rv, /listing: ch !== 'shopee'/, 'TikTok uses the listing HTML like bulk (pdpHtml)');
  assert.match(rv, /require\('\.\/bulk-tiktok'\)\.description\(/, 'TikTok image count = bulk TikTok rule (30 · 10,000)');
  const ap = fs.readFileSync(path.join(ROOT, 'approvals.js'), 'utf8');
  assert.match(ap, /\['shopee', 'lazada', 'tiktok'\]/, 'approval record keeps the TikTok hash');
});

test('one switch: reviewHide hides SG only; hub and builder entries read it', () => {
  global.window = {};
  delete require.cache[require.resolve('../shared/clia-flags.js')];
  require('../shared/clia-flags.js');
  assert.deepEqual(global.window.CLIA_FLAGS.reviewHide, ['sg']);
  assert.equal(global.window.CLIA_REVIEW_HIDDEN('SG'), true);
  assert.equal(global.window.CLIA_REVIEW_HIDDEN('th'), false);
  assert.equal(global.window.CLIA_REVIEW_HIDDEN(''), false);
  delete global.window;
  const hub = fs.readFileSync(path.join(ROOT, 'clia/index.html'), 'utf8');
  assert.match(hub, /const REVIEW_PAGE_ON=\(\)=>.*reviewPage\)&&!\(window\.CLIA_REVIEW_HIDDEN&&window\.CLIA_REVIEW_HIDDEN\(CORP\)\)/);
  const builder = fs.readFileSync(path.join(ROOT, 'shopee-lazada-pdp/index.html'), 'utf8');
  assert.match(builder, /const reviewPageOn = \(url\) => .*CLIA_REVIEW_HIDDEN/);
  assert.match(HTML, /<script src="\/shared\/clia-flags\.js"><\/script>/);
});

const IMG = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="860" height="1200"><rect width="860" height="1200" fill="#3b3329"/><text x="60" y="140" font-size="72" fill="#fff" font-family="sans-serif">OLED55B4PSA</text></svg>');
async function open(t, browser, { country, flags, shot, compare } = {}) {
  const app = express(); app.use(express.static(ROOT));
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const url = `https://www.lg.com/${country}/tvs/lg-oled55b4psa/`;
  const product = { slug: 'oled55b4psa', model: 'OLED55B4PSA', title: 'LG OLED evo B4 55 inch 4K Smart TV', url, dv: 'HE', grp: 'TV', approval: { status: 'pending' }, prep: { shopee: { state: 'ready' }, lazada: { state: 'ready' }, tiktok: { state: 'ready' } } };
  const th = country === 'th';
  const sumText = th ? 'LG OLED55B4PSA ทีวี OLED evo 4K ขนาด 55 นิ้ว\nภาพคมชัดด้วย AI Processor\n\nจุดเด่นสินค้า\n- webOS พร้อม ThinQ AI\n- Dolby Vision · Dolby Atmos' : 'LG OLED55B4PSA 4K Smart TV';
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shot ? 2 : 1 });
  if (flags) await c.addInitScript((f) => { window.CLIA_FLAGS = f; }, flags);
  const pg = await c.newPage(); const errors = [], calls = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.route('**/api/**', (r) => {
    const u = new URL(r.request().url()); calls.push(u.pathname + u.search);
    let body = {};
    if (u.pathname === '/api/v1/auth/me') body = { user: { name: 'Fixture', caps: ['review.read', 'review.approve', 'review.prepare'] } };
    else if (u.pathname === '/api/v1/review/list') body = { products: [product], gate: false };
    else if (u.pathname.startsWith('/api/v1/review/item/')) {
      const ch = u.searchParams.get('channel');
      body = { state: 'ready', product, approval: { status: 'pending' }, data: { slices: [{ src: IMG, w: 860, h: 1200 }, { src: IMG, w: 860, h: 1200 }], shopeeN: 2, ...(ch === 'tiktok' ? { tiktokN: 2 } : {}),
        sumText: ch === 'lazada' ? '' : sumText, sum: ch === 'lazada' ? '<p>LG OLED55B4PSA</p>' : '', hash: (ch + '-' + country + '00000000000000000000').slice(0, 20), missing: [] } };
    }
    return r.fulfill({ json: body });
  });
  await pg.goto(compare ? `${base}/review/?compare=oled55b4psa&ch=shopee&lang=en` : `${base}/review/?lang=en&country=${country}&url=${encodeURIComponent(url)}`);
  return { pg, errors, c, calls };
}

test('/review/ header: TH Thai; SG English once SG is switched back on', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const browser = await launch(); t.after(() => browser.close());
  for (const [country, flags, want] of [['th', null, 'Shopee · รายละเอียดสินค้า'], ['sg', { reviewHide: [] }, 'Shopee · Product Description']]) {
    const { pg, errors, c } = await open(t, browser, { country, flags });
    const h = pg.locator('#mvR .mk .h'); await h.waitFor();
    assert.equal(await h.evaluate((x) => x.firstChild.textContent), want);
    assert.equal(await h.getAttribute('lang'), country === 'th' ? 'th' : 'en');
    assert.deepEqual(errors, []);
    await c.close();
  }
});

test('/review/ TikTok tab: summary <p> + PDP images + label slot, Thai header, three-channel checklist', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const browser = await launch(); t.after(() => browser.close());
  const dir = process.env.REVIEW_SHOT_DIR;
  const { pg, errors, c } = await open(t, browser, { country: 'th', shot: !!dir });
  await pg.waitForSelector('#mvR .mk .h');
  await pg.click('#chSeg button[data-c="tiktok"]');
  await pg.waitForFunction(() => document.querySelector('#chSeg button[data-c="tiktok"]').classList.contains('on'));
  const h = pg.locator('#mvR .mk .h');
  assert.equal(await h.evaluate((x) => x.firstChild.textContent), 'TikTok Shop · รายละเอียดสินค้า');
  assert.equal(await pg.locator('#mvR .tsum p').count(), 2, 'summary as <p> paragraphs (blank line = new paragraph)');
  assert.equal(await pg.locator('#mvR .tsum p br').count(), 3, 'line breaks inside a paragraph stay <br>');
  assert.equal(await pg.locator('#mvR img.sl').count(), 2);
  assert.equal(await pg.locator('#mvR .lblslot').count(), 1);
  assert.match(await pg.locator('#mvR .mk .h small').textContent(), /2\/2 images/);
  assert.match(await pg.locator('#cSt, .cst, body').first().textContent(), /scroll all three channels to the end/);
  if (dir) { await pg.waitForTimeout(1200); await pg.screenshot({ path: path.join(dir, 'review-th-tiktok.png') }); }
  assert.deepEqual(errors, []);
  await c.close();
});

test('/review/ SG: notice instead of the screen (SG corp list, SG product compare link); TH still opens', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const browser = await launch(); t.after(() => browser.close());
  const dir = process.env.REVIEW_SHOT_DIR;
  for (const how of [{ country: 'sg' }, { country: 'sg', compare: true }]) {
    const { pg, errors, c, calls } = await open(t, browser, { ...how, shot: !!dir && !how.compare });
    await pg.waitForSelector('#vHide.on');
    assert.equal(await pg.locator('#hideTx').textContent(), 'Not available for Singapore yet');
    assert.equal(await pg.locator('#vList.on, #vCmp.on').count(), 0);
    assert.equal(await pg.locator('#mvR img.sl').count(), 0, 'no product content drawn');
    assert.ok(!calls.some((x) => x.includes('/prepare')), 'nothing prepared or written');
    if (!how.compare) assert.ok(!calls.some((x) => x.startsWith('/api/v1/review/list')), 'SG list is not even read');
    if (dir && !how.compare) { await pg.waitForTimeout(600); await pg.screenshot({ path: path.join(dir, 'review-sg-hidden.png') }); }
    assert.deepEqual(errors, []);
    await c.close();
  }
  const { pg, c } = await open(t, browser, { country: 'th' });
  await pg.waitForSelector('#vCmp.on #mvR .mk .h');
  assert.equal(await pg.locator('#vHide.on').count(), 0);
  await c.close();
});
