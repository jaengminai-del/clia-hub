// 경쟁사 콘텐츠 — 고른 이유(pick.why) 배지 · 필터 · 아시아 마켓 (2026-12-15 장혁님:
//   "50개 중 베스트셀러가 뭐고, 프로모션이 무슨 제품이고, 신제품이 뭐고, 후기 많은 게 무엇인지 구분돼야").
//   데이터는 가짜 (경쟁사 실데이터는 저장소에 넣지 않는다).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const comp = require('../admin-competitors');

const base = { id: 'x', marketplace: 'shopee', country: 'my', brand: 'Brand A', category: 'fridge', captured_at: '2026-12-15T02:00:00Z' };

test('pick.why → one badge class; watch keeps the original class + recapture; unknown or missing → no badge', () => {
  const pk = (pick) => comp.pickOf({ ...base, pick });
  assert.deepEqual(comp.WHYS, ['bestseller', 'promo', 'new', 'reviews', 'lg_pair']);
  for (const w of comp.WHYS) assert.deepEqual(pk({ why: w }), { w });
  assert.deepEqual(pk({ why: 'Bestseller' }), { w: 'bestseller' }, 'case does not matter');
  assert.deepEqual(pk({ why: 'watch', orig_why: 'promo' }), { w: 'promo', rc: true });
  assert.equal(pk({ why: 'watch' }), null, 'watch without the original class has no badge');
  assert.equal(pk({ why: 'unknown' }), null);
  assert.equal(pk({ why: 'something-else' }), null);
  assert.equal(pk({}), null);
  assert.equal(comp.pickOf(base), null, 'no pick at all');
  assert.equal(pk('bestseller'), null, 'pick must be an object');
  assert.deepEqual(pk({ why: 'bestseller', basis: '  Fake market fridge  sales rank #1,\n 2.1K sold ', label_ko: '베스트셀러' }),
    { w: 'bestseller', bs: 'Fake market fridge sales rank #1, 2.1K sold', lk: '베스트셀러' });
  assert.equal(pk({ why: 'new', basis: 'x'.repeat(500) }).bs.length, 200, 'basis is one short line');
});

test('list view carries pk; items without pick are unchanged (pk null)', () => {
  assert.deepEqual(comp.view({ ...base, pick: { why: 'reviews', basis: 'Fake: 3.4K reviews' } }, {}).pk, { w: 'reviews', bs: 'Fake: 3.4K reviews' });
  assert.equal(comp.view(base, {}).pk, null);
});

test('market filter: Lazada MY/PH/VN/ID and Shopee TH/SG/MY/PH/VN/ID/TW come out as their own markets', () => {
  const mk = (marketplace, country) => comp.view({ ...base, marketplace, country }, {}).mk;
  const want = [['lazada', 'my'], ['lazada', 'ph'], ['lazada', 'vn'], ['lazada', 'id'],
    ['shopee', 'th'], ['shopee', 'sg'], ['shopee', 'my'], ['shopee', 'ph'], ['shopee', 'vn'], ['shopee', 'id'], ['shopee', 'tw']];
  const got = want.map(([m, c]) => mk(m, c));
  assert.deepEqual(got, ['Lazada MY', 'Lazada PH', 'Lazada VN', 'Lazada ID', 'Shopee TH', 'Shopee SG', 'Shopee MY', 'Shopee PH', 'Shopee VN', 'Shopee ID', 'Shopee TW']);
  assert.equal(new Set(got).size, got.length, 'each is a separate filter value');
  assert.deepEqual(got.map((m) => comp.view({ ...base, marketplace: m.split(' ')[0].toLowerCase(), country: m.split(' ')[1] }, {}).cc), got.map((m) => m.split(' ')[1]));
});

test('competitors page: why chips sit in the filter bar, work with the other filters, and the badge is on each card', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'admin', 'competitors', 'index.html'), 'utf8');
  // 다섯 언어 모두 다섯 분류 + 재캡처 + 오늘
  const tx6 = /const TX6=\{(.*)\};\n/.exec(html)[1];
  for (const l of ['en', 'ko', 'th', 'de', 'ar']) assert.match(tx6, new RegExp(`(^|,)${l}:\\{why:\\{bestseller:'[^']+',promo:'[^']+',new:'[^']+',reviews:'[^']+',lg_pair:'[^']+'\\},recap:'[^']+',today:'[^']+'\\}`), l);
  assert.match(tx6, /ko:\{why:\{bestseller:'베스트셀러',promo:'프로모션',new:'신제품',reviews:'후기 많음',lg_pair:'LG 비교'\},recap:'재캡처',today:'오늘 수집'\}/);
  assert.match(html, /<div class="cp-fbar" id="fbar">[^\n]*<div class="cp-whys" id="whys"><\/div><\/div>/, 'chips row inside the sticky filter bar');
  // 같은 base() 로 거른다 — 나라 · 브랜드 · 날짜 · 검색과 함께
  assert.match(html, /const base=\(noWhy,noDate\)=>\{[^\n]*\(!S\.mk\|\|i\.mk===S\.mk\)&&\(!S\.brand\|\|i\.brand===S\.brand\)[^\n]*\(noWhy\|\|!S\.why\|\|whyOf\(i\)===S\.why\)/);
  assert.match(html, /<div class="cp-pdp-hd"><b>'\+esc\(i\.brand\)\+' '\+esc\(i\.model\|\|''\)\+'<\/b>'\+whyB\(i\)\+/, 'badge right after the product name');
  assert.match(html, /S\.why=''\;/, 'reset clears it');
  assert.match(html, /class="cp-lb-why"/, 'basis line in the detail');
  const css = fs.readFileSync(path.join(__dirname, '..', 'shared', 'clia-ui.css'), 'utf8');
  for (const w of comp.WHYS) assert.match(css, new RegExp(`\\.cp-why-${w} \\{`), w);
});
