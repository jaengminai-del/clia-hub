// 하나씩 보기의 옆 팝업 (2026-12-08): LG.com 과 비교 · As is description — 짝 맞추기(카피 + 이미지 세트) · 1:1 스크롤 · 원래 설명 정리 · 다섯 언어
const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../bulk/review-pop');

test('pairs sync on the top of each copy + image set (Lt / Rt), not on the image top', () => {
  // lg.com: 카피가 이미지 위 (세트 위 Lt < 이미지 윗변 L) · CLIA: 카피가 이미지 아래 (세트 위 Rt = 이미지 윗변 R)
  const align = { anchors: [{ L: 1400, Lt: 1250, R: 1000, Rt: 1000 }, { L: 2600, Lt: 2450, R: 2300, Rt: 2200 }] };
  const shot = { w: 960, h: 4000, top: 300, bottom: 3500 };
  assert.deepEqual(P.pairs(align, shot, 3000), [{ l: 300, r: 0 }, { l: 1250, r: 1000 }, { l: 2450, r: 2200 }, { l: 3500, r: 3000 }]);
  // 예전 준비 결과 (Lt · Rt 없음) → 이미지 윗변
  assert.deepEqual(P.pairs({ anchors: [{ L: 1400, R: 1000 }] }, shot, 3000), [{ l: 300, r: 0 }, { l: 1400, r: 1000 }, { l: 3500, r: 3000 }]);
  // 거꾸로 가는 점 · 범위 밖은 버리거나 자른다
  assert.deepEqual(P.pairs({ anchors: [{ L: 2000, R: 2000 }, { L: 1000, R: 2500 }, { L: 9000, R: 9000 }] }, shot, 3000),
    [{ l: 300, r: 0 }, { l: 2000, r: 2000 }, { l: 3500, r: 3000 }]);
  assert.deepEqual(P.pairs(null, shot, 3000), [{ l: 300, r: 0 }, { l: 3500, r: 3000 }]);
});

test('sections side by side on lg.com but stacked in the PDP: only the first of the row is matched', () => {
  const shot = { w: 960, h: 6000, top: 0, bottom: 5000 };
  assert.deepEqual(P.pairs({ anchors: [{ L: 1000, R: 1000 }, { L: 1000, R: 2100 }, { L: 1040, R: 3200 }, { L: 1700, R: 4300 }] }, shot, 6000),
    [{ l: 0, r: 0 }, { l: 1000, r: 1000 }, { l: 1700, r: 4300 }, { l: 5000, r: 6000 }]);
  // lg.com 에 따로 긴 내용이 있는 자리와 맨 처음 맞춤은 그대로
  assert.deepEqual(P.pairs({ anchors: [{ L: 20, R: 1200 }, { L: 3000, R: 1400 }] }, shot, 6000), [{ l: 0, r: 0 }, { l: 20, r: 1200 }, { l: 3000, r: 1400 }, { l: 5000, r: 6000 }]);
});

test('map is piecewise linear both ways; a side that has nothing waits', () => {
  const pts = [{ a: 0, b: 0 }, { a: 100, b: 300 }, { a: 100, b: 500 }, { a: 300, b: 700 }];
  assert.equal(P.map(pts, 50, 'a', 'b'), 150);
  assert.equal(P.map(pts, 200, 'a', 'b'), 600);
  assert.equal(P.map(pts, 400, 'a', 'b'), 800, 'past the end keeps the same speed');
  assert.equal(P.map(pts, 150, 'b', 'a'), 50);
  assert.equal(P.map(pts, 400, 'b', 'a'), 100, 'while b moves alone, a waits');
  assert.equal(P.map(pts, -20, 'a', 'b'), 0);
  assert.equal(P.map([], 10, 'a', 'b'), 0);
});

test('As is description: HTML is cleaned (no script, iframe, handlers, javascript: links) and plain text stays text', () => {
  const html = '<p onclick="x()">Hi <b>there</b></p><script>alert(1)</script><iframe src="https://x.test"></iframe><a href="javascript:alert(1)">a</a><img src="x" onerror="y()"><style>p{}</style>';
  const out = P.cleanHtml(html);
  assert.doesNotMatch(out, /script|iframe|onclick|onerror|javascript:|<style/i);
  assert.match(out, /<b>there<\/b>/);
  assert.equal(P.isHtml('<p>a</p>'), true);
  assert.equal(P.isHtml('Line 1\nLine 2 < 3'), false);
});

test('popup text in five languages', () => {
  for (const L of ['en', 'th', 'ko', 'de', 'ar']) {
    const t = P.tx(L);
    for (const k of ['lg', 'asis', 'lgB', 'asisB', 'open', 'close', 'noShot', 'empty', 'err']) assert.ok(t[k], `${L}.${k}`);
    assert.equal(typeof t.row(3), 'string');
  }
  assert.equal(P.tx('en').asisB, 'As is description');
  assert.equal(P.tx('en').lgB, 'Compare with LG.com');
  assert.equal(P.tx('xx').lg, 'LG.com');
});

test('As is description: image addresses in plain text show as pictures, other text stays text', () => {
  const text = 'Big screen <3\nhttps://cf.shopee.test/file/abc.jpg\nSee https://img.test/a.png here\njavascript:alert(1)\nhttp://x.test/"onerror="y';
  const out = P.textHtml(text);
  assert.match(out, /<img src="https:\/\/cf\.shopee\.test\/file\/abc\.jpg" alt="" loading="lazy" referrerpolicy="no-referrer">/);
  assert.match(out, /<img src="https:\/\/img\.test\/a\.png"/);
  assert.match(out, /Big screen &lt;3/);
  assert.match(out, /See /);
  assert.match(out, / here/);
  assert.doesNotMatch(out, /<img[^>]*javascript|onerror="/);
  assert.equal(P.textHtml('Line 1\nLine 2'), 'Line 1\nLine 2');
  assert.equal(P.hasUrl('Line 1\nhttps://a.test/x.jpg'), true);
  assert.equal(P.hasUrl('Line 1\nLine 2'), false);
});

// 카드 그림 ↔ 비교 자료 그림 (2026-12-24): 잘렸거나 사이에 섹션이 더 있어도 같은 그림의 자리를 찾는다
test('matchRows finds the same pictures when sections were added, and nothing for other pictures', async () => {
  const P = require('../bulk/review-pop.js'), C = P.COLS;
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pic = (n) => Uint8Array.from({ length: n * C }, () => Math.floor(rnd() * 256));
  const join = (...x) => { const px = new Uint8Array(x.reduce((q, y) => q + y.length, 0)); let o = 0; for (const y of x) { px.set(y, o); o += y.length; } return { px, n: px.length / C }; };
  const a = pic(120), b = pic(120), extra = pic(200), white = new Uint8Array(60 * C).fill(255);
  const m = await P.matchRows(join(a, white, b), join(a, extra, white, b));
  assert.ok(m.some((x) => x.a < 96 && x.b === x.a), 'first section');
  assert.ok(m.some((x) => x.a >= 180 && x.b === x.a + 200), 'moved section');
  assert.ok(m.every((x) => x.b === x.a || x.b === x.a + 200));
  assert.deepEqual(await P.matchRows(join(a), join(extra, b)), []);
});
