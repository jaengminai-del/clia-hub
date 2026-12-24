// 갤러리 만들기 (2026-12-24) — 장 고르기(compose.js)와 화면 배선. 예시는 모두 지어낸 제품이다
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const C = require('../admin/gallery-maker/compose.js'), read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const img = (n, q = '') => ({ type: 'image', pc_url: 'https://www.lg.com/x/' + n + '.jpg' + q });
const mirror = {
  _gallery: [img('zz-01-side', '?w=800'), img('zz-02-product-front', '?w=800'), img('zz-03-dimension', '?w=800')],
  sections: [
    { text: 'Quiet Fan\n## Sleeps while you sleep\nRuns at 20 dB at night.3)', media: [img('zz-feature-quiet-fan')] },
    { text: 'Fresh Drum\n## Clean inside\nHot air dries the drum.', media: [img('zz-feature-fresh-drum'), { type: 'video', pc_url: 'https://www.lg.com/x/v.mp4' }] },
    { text: '## Specs', specs: [{ k: 1 }], media: [img('zz-spec-quiet')] },
  ],
};
const item = { cards: [{ name: '91-cover', t: 'F' }, { name: '92-dimension-view', t: 'D' }, { name: '93-fresh-drum', t: 'A' }, { name: '94-rooftop', t: 'B' }, { name: '95-quiet', t: 'C' }] };

test('순서표가 있으면 그 순서대로, 맞는 사진이 없는 칸은 비워 둔다', () => {
  const { slides } = C.compose(mirror, item);
  assert.deepEqual(slides.map((s) => s.kind), ['photo', 'photo', 'card', 'card', 'card']);
  assert.equal(slides[0].pics[0], 'https://www.lg.com/x/zz-02-product-front.jpg');   // 정면 사진 · 큰 크기
  assert.equal(slides[1].pics[0], 'https://www.lg.com/x/zz-03-dimension.jpg');
  assert.equal(slides[2].title, 'Fresh Drum'); assert.deepEqual(slides[3].pics, []); assert.equal(slides[3].title, '');
  assert.equal(slides[4].title, 'Quiet Fan'); assert.equal(slides[4].body, 'Runs at 20 dB at night.'); assert.equal(slides[4].note, true);   // 각주 번호는 빼고 표시
});
test('순서표가 없으면 페이지에 나온 순서, 정한 장 수까지. 사양표와 영상은 쓰지 않는다', () => {
  const { slides, sources } = C.compose(mirror, null, 3);
  assert.deepEqual(slides.map((s) => s.title), ['', '', 'Quiet Fan']);
  assert.ok(!sources.some((s) => /spec|mp4/.test(s.url)));
});
test('AI 하나만 겹치는 사진은 맞은 것으로 보지 않는다', () => {
  const m = { _gallery: [], sections: [{ text: '## AI Sound\nLoud.', media: [img('zz-ai-sound')] }] };
  assert.deepEqual(C.compose(m, { cards: [{ name: '91-cover' }, { name: '92-ai-kitchen' }] }).slides[1].pics, []);
});
test('본문은 문장 가운데에서 끊지 않는다', () => { assert.equal(C.brief('One two. ' + 'x'.repeat(200) + '.', 50), 'One two.'); });
test('소수점에서 문장을 나누지 않고, 붙여 쓴 이름(ai-dd = AIDD)도 찾고, 파일 이름의 흔한 말(Type)은 세지 않는다', () => {
  assert.equal(C.brief('Kills 99.9% of germs in the drum. ' + 'x'.repeat(200), 60), 'Kills 99.9% of germs in the drum.');
  const m = { _gallery: [], sections: [{ text: 'QXZZ\n## Soft\nGentle.', media: [img('HA-Type-B-02-QXZZ-desktop')] }] };
  const { slides } = C.compose(m, { cards: [{ name: '91-cover' }, { name: '92-choose-type' }, { name: '93-qx-zz' }] });
  assert.deepEqual(slides.map((s) => s.pics.length), [0, 0, 1]);
});
test('주소 → 나라 · 지역, 분류 → 제품군', () => {
  assert.equal(C.siteOf('https://www.lg.com/my/tvs/abc/'), 'my'); assert.equal(C.siteOf('https://www.lg.com/ca_en/tvs/abc/'), 'ca_en');
  for (const u of ['https://evil.example/my/tvs/a', 'http://www.lg.com/my/a', 'https://www.lg.com.evil.example/my/a', '']) assert.equal(C.siteOf(u), '');
  assert.equal(C.regionOf('my'), 'sea'); assert.equal(C.regionOf('ca_en'), 'na'); assert.equal(C.typeOf(['HA', 'Washing Machines'], ''), 'washer'); assert.equal(C.typeOf(['MS', 'TVs'], ''), 'tv');
});
test('순서표: 같은 나라 · 제품이 먼저, 없으면 같은 제품의 다른 나라', () => {
  const doc = { items: [{ k: 'aa', product: '지어낸 TV' }, { k: 'bb', product: '지어낸 세탁기' }] };
  assert.deepEqual([C.planFor(doc, { site: 'aa', type: 'tv' }).exact, C.planFor(doc, { site: 'bb', type: 'tv' }).exact], [true, false]);
  assert.equal(C.planFor(doc, { site: 'aa', type: 'fridge' }), null); assert.equal(C.planFor(null, { site: 'aa', type: 'tv' }), null);
});
test('화면: 관리자만, 메뉴 한 줄, 스크립트 순서', () => {
  const vm = require('node:vm'), win = {}; vm.runInNewContext(read('admin/admin-shell.js'), { window: win });
  assert.ok(win.CliaAdmin.NAV.some(([id, href]) => id === 'gallery' && href === '/admin/gallery-maker/'));
  assert.equal(require('../auth/roles').pageCap('/admin/gallery-maker/'), 'accounts');
  assert.match(read('admin/gallery-maker/index.html'), /compose\.js"><\/script><script src="\/admin\/gallery-maker\/draw\.js"><\/script><script src="\/admin\/gallery-maker\/maker\.js"/);
});
