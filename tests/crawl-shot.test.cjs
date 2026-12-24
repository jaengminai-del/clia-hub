// 크롤 단계 캡처: 페이지가 그대로일 때만 있는 캡처를 둔다 (crawl-shot.js, 2026-12-22)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { markOf, decide } = require('../crawl-shot');
const img = (n) => `https://www.lg.com/content/dam/${n}.jpg`;
const mirror = (id = 'ST0001', text = 'Hello') => ({ product_title: 'TV', _gallery: [], sections: [1, 2, 3, 4].map((n) => ({ order: n, text, component_id: id, media: [{ pc_url: img('p' + n) }] })) });
const seen = (vis) => ({ jpg_bytes: 900, never: null, items: [1, 2, 3, 4].map((n) => ({ srcs: img('p' + n), vis })) });
const ok = (over = {}) => { const m = over.mirror || mirror(); return { mirror: m, mark: markOf(m), meta: { mark: markOf(m), via: 'direct', at: Date.now() - 3600e3 }, boxes: seen(true), bytes: 900, ...over }; };

test('the same page keeps its capture; any change of text, picture, title or gallery takes a new one', () => {
  assert.deepEqual(decide(ok()), { keep: true, why: 'same page' });
  const was = { mark: markOf(mirror()), via: 'direct', at: Date.now() };
  const changes = [[(m) => { m.sections[0].text = 'New'; }, 'text'], [(m) => { m.sections[1].media[0].pc_url = img('new'); }, 'pictures'], [(m) => { m.product_title = 'TV 2'; }, 'title'],
    [(m) => { m._gallery.push({ pc_url: img('g') }); }, 'gallery'], [(m) => { m.sections.pop(); }, 'text, pictures'], [(m) => { m.sections.reverse(); }, 'text, pictures']];
  for (const [f, part] of changes) { const m = mirror(); f(m); assert.equal(decide(ok({ mirror: m, mark: markOf(m), meta: was })).why, `page changed: ${part}`); }
});
test('source_keys (a hash of the raw HTML, with ids that lg.com makes anew) is not a page change', () => {
  const keyed = (k) => { const m = mirror(); m.sections.forEach((s, i) => { s.source_keys = [`ST0001:${i}:${k}`]; }); return m; };
  const m = keyed('bbbb');
  assert.deepEqual(decide(ok({ mirror: m, mark: markOf(m), meta: { mark: markOf(keyed('aaaa')), via: 'direct', at: Date.now() } })), { keep: true, why: 'same page' });
});
test('anything unknown takes a new one', () => {
  const meta = ok().meta;
  assert.equal(decide(ok({ meta: null })).keep, false);
  assert.equal(decide(ok({ meta: { ...meta, mark: undefined } })).keep, false);
  assert.equal(decide(ok({ mark: '' })).keep, false);
  assert.equal(decide(ok({ meta: { ...meta, mark: 'a'.repeat(40) } })).why, 'no record', 'a mark of the old kind');
  assert.equal(decide(ok({ meta: { ...meta, via: 'crawl' } })).keep, false, 'a Firecrawl picture has no positions');
  assert.equal(decide(ok({ boxes: null })).keep, false);
  assert.equal(decide(ok({ bytes: 901 })).keep, false, 'positions of another capture');
  assert.equal(decide(ok({ meta: { ...meta, at: undefined } })).keep, false);
  assert.equal(decide(ok({ meta: { ...meta, at: Date.now() - 8 * 86400e3 } })).why, 'old');
  assert.equal(markOf({ sections: [] }), ''); assert.equal(markOf(null), '');
});
test('feature sections that lg.com did not show: always a new capture, so the hiding is decided on a new picture', () => {
  assert.equal(decide(ok({ mirror: mirror('AEM:x'), boxes: seen(false) })).why, 'feature sections were not on lg.com');
  assert.equal(decide(ok({ mirror: mirror('AEM:x'), boxes: seen(true) })).keep, true);
});
test('CRAWL_CAPTURE_KEEP_DAYS=0: a new capture at every crawl, as before', (t) => {
  process.env.CRAWL_CAPTURE_KEEP_DAYS = '0'; t.after(() => { delete process.env.CRAWL_CAPTURE_KEEP_DAYS; });
  assert.equal(decide(ok()).why, 'off');
});

test('a capture taken before visibility was recorded is taken once more', () => {
  const { never, ...before } = seen(true);
  assert.equal(decide(ok({ boxes: before })).why, 'no visibility record');
});

test('a capture that was cut short is taken again once (2026-12-24)', () => {
  const boxes = { ...ok().boxes, doc_h: 14964, scale: 0.5, v: 2 };
  assert.equal(decide(ok({ boxes, h: 5611 })).why, 'capture cut short');
  assert.equal(decide(ok({ boxes, h: 7482 })).keep, true, 'the whole page');
  assert.equal(decide(ok({ boxes: { ...boxes, v: 3 }, h: 5611 })).keep, true, 'the new way of capturing');
});
