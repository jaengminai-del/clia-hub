// 미리 받기가 동영상을 이미지로 받지 않는지 (2026-12-17)
//   운영 12-15: 동영상 섹션 포스터의 data-video-src="….mp4" 가 lgSrcs 에 잡혀, 미리 받기가 매번 120초 상한까지 기다렸다
const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

// 이 시험에 필요 없는 npm 모듈이 설치되어 있지 않아도 불러오기만 되게
const realLoad = Module._load;
Module._load = function (req) {
  try { return realLoad.apply(this, arguments); }
  catch (e) {
    if (e.code !== 'MODULE_NOT_FOUND' || req.startsWith('.') || req.startsWith('/')) throw e;
    const p = new Proxy(function () {}, { get: (t, k) => (k === '__esModule' ? false : k === Symbol.toPrimitive ? () => '' : p), apply: () => p, construct: () => p });
    return p;
  }
};
const ic = require('../image-cache');

const POSTER = 'https://www.lg.com/content/dam/channel/wcms/th/tv/poster.jpg';
const MP4 = 'https://www.lg.com/content/dam/channel/wcms/th/tv/feature.mp4';
const IMG = 'https://www.lg.com/content/dam/channel/wcms/th/tv/a.png';

test('lgSrcs skips data-video-src on a video poster', () => {
  const html = `<img src="${POSTER}" data-video-src="${MP4}" alt="x"><img data-src="${IMG}">`;
  assert.deepStrictEqual(ic.lgSrcs(html), [POSTER, IMG]);
});

test('lgSrcs skips video files even in src', () => {
  const html = `<video src="${MP4}"></video><source src="${MP4.replace('.mp4', '.webm')}"><img\nsrc="${IMG}">`;
  assert.deepStrictEqual(ic.lgSrcs(html), [IMG]);
});

test('lgSrcs does not read other attributes that end in src', () => {
  const html = `<div data-bg-src="${IMG}" data-mobile-src="${POSTER}"></div><img src="${POSTER}">`;
  assert.deepStrictEqual(ic.lgSrcs(html), [POSTER]);
});

test('settle never asks for a video file', async (t) => {
  const asked = [];
  t.mock.method(ic, 'get', async (u) => { asked.push(u); return {}; });
  const r = await ic.settle([POSTER, MP4, IMG], 5000);
  assert.deepStrictEqual(asked.sort(), [IMG, POSTER].sort());
  assert.deepStrictEqual(r.got.sort(), [IMG, POSTER].sort());
  assert.strictEqual(r.fail.length, 0);
});
