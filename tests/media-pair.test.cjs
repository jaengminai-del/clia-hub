// PC · 모바일 짝 · LG 구독 · 반복 그림 (2026-12-14, shared/media-pair.js) — crawler-py/media_pair.py 와 같은 사례 파일로
const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../shared/media-pair');
const cases = require('./fixtures/media-pair-cases.json');
const vis = require('../lg-visibility');

test('pair: name alone is enough (score >= NAME_MIN)', () => {
  for (const [a, b, why] of cases.pair) assert.ok(P.nameScore(a, b) >= P.NAME_MIN, `${why}: ${a} / ${b} → ${P.stem(a)} | ${P.stem(b)}`);
});
test('near: only the trailing number differs — image check candidate, not paired by name', () => {
  for (const [a, b, why] of cases.near) assert.equal(P.nameScore(a, b), P.NEAR, why);
});
test('no: different pictures stay apart', () => {
  for (const [a, b, why] of cases.no) assert.ok(P.nameScore(a, b) < P.NEAR, `${why}: ${P.nameScore(a, b)}`);
});
test('device token anywhere in the name, else the folder', () => {
  for (const [u, d] of cases.device) assert.equal(P.deviceOf(u), d, u);
});
test('pairMedia: the F2515RTGV broken pairs become one item each, nothing left', () => {
  const base = 'https://www.lg.com/content/dam/channel/wcms/th/x/';
  for (const [a, b] of cases.pair) {
    const r = P.pairMedia([{ pc_url: base + a, mobile_url: '', type: 'image' }, { pc_url: base + b, mobile_url: base + b, type: 'image' }]);
    assert.equal(r.media.length, 1, a); assert.equal(r.media[0].mobile_url, base + b); assert.equal(r.left, 0);
  }
  const r = P.pairMedia([{ pc_url: base + 'a-01-d.jpg', mobile_url: '' }, { pc_url: base + 'a-02-m.jpg', mobile_url: base + 'a-02-m.jpg' }]);
  assert.equal(r.media.length, 2); assert.equal(r.left, 1);
});
test('subscribe blocks: program images / LG Subscribe text out, TV free-subscription feature stays', () => {
  for (const s of cases.subscribe.yes) assert.ok(P.isSubscribe(s), JSON.stringify(s).slice(0, 120));
  for (const s of cases.subscribe.no) assert.ok(!P.isSubscribe(s), JSON.stringify(s).slice(0, 120));
});
test('cleanSections: the same picture is not attached again to a later section (RV10VHP4B sweater)', () => {
  const d = 'https://www.lg.com/content/dam/th/rv10/dryer-festure/desktop/';
  const m = 'https://www.lg.com/content/dam/th/rv10/dryer-festure/mobile/';
  const secs = [
    { order: 1, text: 'care', media: [{ pc_url: d + 'pdp-06-2023-desktop_v1.jpg', mobile_url: d + 'pdp-06-2023-mobile_v1.jpg' }] },
    { order: 2, text: 'teddy', media: [{ pc_url: d + 'pdp-06-2023-desktop.jpg', mobile_url: m + 'pdp-06-2023-mobile.jpg' }, { pc_url: d + 'pdp-07-2023-desktop(thumbnail).jpg', mobile_url: m + 'pdp-07-2023-mobile(thumbnail).jpg' }] },
    { order: 3, text: '', media: [{ pc_url: 'https://www.lg.com/content/dam/other/Desktop-3.jpg', mobile_url: '' }] },
    { order: 4, text: '', media: [{ pc_url: 'https://www.lg.com/content/dam/th/rv10/dryer-festure/desktop/Desktop-3.jpg', mobile_url: '' }] },
  ];
  const r = P.cleanSections(secs);
  assert.equal(r.sections[1].media.length, 1);
  assert.match(r.sections[1].media[0].pc_url, /07-2023/);
  assert.equal(r.sections.length, 4, 'a common name in another folder is a different picture');
  assert.equal(r.stats.repeat_images_dropped, 1);
});
test('lg-visibility stem uses the shared rule (Dv2/Mv2 are one picture)', () => {
  assert.equal(vis.stem('https://x/WD-TopGun2-01-2-AIDD-Dv2.jpg'), vis.stem('https://x/WD-TopGun2-01-2-AIDD-Mv2.jpg'));
});
test('desktopGuesses: mobile name → desktop candidates (server.js page script)', () => {
  assert.ok(P.desktopGuesses('https://x/a/WD-TopGun2-01-2-AIDD-Mv2.jpg').includes('https://x/a/WD-TopGun2-01-2-AIDD-Dv2.jpg'));
  assert.ok(P.desktopGuesses('https://x/mobile/feature-mobile-01.jpg').some((u) => u.endsWith('feature-desktop-01.jpg')));
  assert.deepEqual(P.desktopGuesses('https://x/desktop/feature-d.jpg'), []);
});
