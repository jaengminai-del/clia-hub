// lg.com 에서 사라진 제품 (lg-gone.js, 2026-12-19): 404 · 410 이면 표시 → 목록에서 빠지고 자동 다시 크롤 · 미리 준비가 손대지 않는다
process.env.REVIEW_PREWARM = '0';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cr = require('../crawler-routes');
const lgGone = require('../lg-gone');

const URL1 = 'https://www.lg.com/th/zz-test/lg-gone/zzgone1/';
const SLUG = cr.slugify(cr.cleanUrl(URL1));
const DIR = path.join(cr.OUT_DIR, SLUG);
function seed() {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, 'source.json'), JSON.stringify({ url: URL1, crawled_at: 1 }));
  fs.writeFileSync(path.join(DIR, 'mirror.json'), JSON.stringify({ product_title: 'ZZGONE1', sections: [] }));
}
const clean = () => fs.rmSync(DIR, { recursive: true, force: true });

test('only lg.com 404 / 410 counts as gone — not a block, a timeout or an empty page', () => {
  assert.equal(lgGone.goneDetail('✗ HTML too short (0 chars) [server via cffi lg 404 · 0 bytes]'), true);
  assert.equal(lgGone.goneDetail('RuntimeError: 제품 페이지를 받지 못함 — direct: HTML too short (0 chars) [server via cffi lg 404 · 749780 bytes]'), true, 'production line, 2026-12-19');
  assert.equal(lgGone.goneDetail('RuntimeError: 제품 페이지를 받지 못함 — direct: HTML too short (0 chars) [server via cffi lg 403 · 0 bytes]'), false, 'production 403 block');
  assert.equal(lgGone.goneDetail('direct lg 410 · 0 chars'), true);
  assert.equal(lgGone.goneDetail('redirected to https://www.lg.com/th/errors/404'), true);
  assert.equal(lgGone.goneDetail('server via cffi lg 403 · 0 bytes · blocked'), false);
  assert.equal(lgGone.goneDetail('HTML too short (0 chars) [timed out]'), false);
  assert.equal(lgGone.goneDetail(''), false);
});

test('mark → product leaves the list, clear → it comes back; a product with no crawl is never marked', (t) => {
  t.after(clean);
  clean();
  assert.equal(lgGone.mark(SLUG, { why: 'lg 404' }), false, 'no mirror.json → nothing to hide');
  seed();
  assert.equal(cr.productSummary(SLUG).gone, undefined);
  assert.equal(lgGone.mark(SLUG, { why: 'lg 404' }), true);
  assert.equal(lgGone.mark(SLUG, { why: 'lg 404' }), false, 'marking again is not new');
  const s = cr.productSummary(SLUG);
  assert.equal(s.gone.src, 'crawl');
  assert.ok(s.gone.at > 0);
  assert.ok(fs.existsSync(path.join(DIR, 'mirror.json')), 'the last crawl result is kept');
  assert.equal(lgGone.clear(SLUG, 'capture'), false, 'a capture check does not clear a crawl verdict');
  assert.equal(lgGone.clear(SLUG), true);
  assert.equal(cr.productSummary(SLUG).gone, undefined);
});

test('automatic re-crawls (bulk prio 1, precrawl low) of a gone product do not go to lg.com; a person\'s re-crawl does', (t) => {
  t.after(clean);
  seed();
  lgGone.mark(SLUG, { why: 'lg 404' });
  assert.equal(cr.startCrawl(URL1, { force: true, prio: 1 }).cached, true);
  assert.equal(cr.startCrawl(URL1, { force: true, prio: 2, low: true }).cached, true);
  const src = fs.readFileSync(path.join(__dirname, '..', 'crawler-routes.js'), 'utf8');
  assert.match(src, /if \(force && !html && \(prio > 0 \|\| low\) && lgGone\.read\(slug\)/, 'prio 0 (a person) still re-crawls');
  assert.match(src, /if \(f\.code === 'not_product' && lgGone\.goneDetail\(f\.detail\)\)/, 'a failed crawl marks it');
  assert.match(src, /\} else \{ try \{ lgGone\.clear\(slug\); \} catch \(_\) \{\} \}/, 'a good crawl clears it');
  assert.match(src, /const list = all\.filter\(\(p\) => !p\.gone\), gone = /, '/api/v1/products lists it apart');
});

test('precrawl counts a gone product as known but never refreshes it', () => {
  const pre = require('../precrawl');
  const have = new Map([['g', { url: 'G', at: 0, gone: true }], ['a', { url: 'A', at: 1 }]]);
  const base = { have, fresh: ['G'], now: 1e12, refreshMs: 1, slugify: (u) => u.toLowerCase(), failed: new Map() };
  assert.deepEqual(pre.pick({ ...base, turnNo: 1 }), { url: 'A', force: true, kind: 'refresh' });
  assert.equal(pre.pick({ ...base, have: new Map([['g', have.get('g')]]), turnNo: 1 }), null, 'not fresh, not stale');
});

test('review: list hides gone products and prewarm / sweeps skip them; hub has the Removed tab', () => {
  const rv = fs.readFileSync(path.join(__dirname, '..', 'review.js'), 'utf8');
  assert.match(rv, /const inCountry = inCountryAll\.filter\(\(p\) => !p\.gone\)/);
  assert.match(rv, /PREWARM_COUNTRIES\.has\(p\.country\) && !p\.gone && !markCaptureGone\(p\)/);
  assert.match(rv, /PREWARM_COUNTRIES\.has\(x\.country\) && !x\.gone/, 'lg-visibility sweep');
  assert.match(rv, /PREWARM_COUNTRIES\.has\(p\.country\) && !p\.gone\)\.sort/, 'upgrade candidates');
  const hub = fs.readFileSync(path.join(__dirname, '..', 'clia', 'index.html'), 'utf8');
  assert.match(hub, /&&liveShown\(p\)&&!p\._gone\)/);
  for (const k of ['tab.gone', 'gone.hint', 'gone.when', 'gone.count']) assert.equal((hub.match(new RegExp(`'${k.replace('.', '\\.')}':`, 'g')) || []).length, 4, k + ' in en, de, th, ar');
  const page = fs.readFileSync(path.join(__dirname, '..', 'review', 'index.html'), 'utf8');
  assert.equal((page.match(/goneN:n=>/g) || []).length, 3, 'goneN in ko, en, th');
});
