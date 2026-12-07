// 서버가 lg.com 이미지를 못 받은 것은 제작자 문제가 아니다 (2026-12-07, #177) — bulk 밖의 같은 규칙:
//   image-cache settle (막힘이면 풀릴 때까지 기다렸다 다시) · slice-html 캐시 고르기(H4) · 같은 묶음 한 번만 그리기(H6)
//   /review/ 기록의 빈칸 나누기와 다시 받기 상한 · 빌더(이미지형 HTML · ZIP)의 기다렸다 다시 그리기
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ic = require('../image-cache');
const sp = require('../slice-pick');
const review = require('../review');

const A = 'https://www.lg.com/content/dam/a.jpg', B = 'https://www.lg.com/content/dam/b.jpg', X = 'https://example.test/x.jpg';
const blockedErr = () => Object.assign(new Error('lg.com 403'), { status: 403, blocked: true });
const goneErr = () => Object.assign(new Error('lg.com 404'), { status: 404, gone: true });

test('settle waits while lg.com blocks and tries again; other errors fail at once', async (t) => {
  let n = 0;
  t.mock.method(ic, 'get', async (u) => { if (u === A) { n++; if (n < 3) throw blockedErr(); return {}; } if (u === B) throw goneErr(); throw new Error('bad image'); });
  const r = await ic.settle([A, A, B, 'https://www.lg.com/content/dam/c.jpg', X], 10000);
  assert.deepEqual(r.got, [A]);
  assert.equal(n, 3);                                     // 막힘 두 번 → 기다렸다 세 번째에 받음
  assert.deepEqual(r.gone, [B]);
  assert.equal(r.fail.length, 1);                         // lg.com 밖(X)은 받지 않는다
  assert.match(r.fail[0].err, /bad image/);
});

test('settle gives up when lg.com still blocks at the time limit', async (t) => {
  t.mock.method(ic, 'get', async () => { throw blockedErr(); });
  const t0 = Date.now();
  const r = await ic.settle([A], 600);
  assert.ok(Date.now() - t0 < 3000);
  assert.deepEqual(r.got, []);
  assert.equal(r.fail.length, 1);
  assert.equal(r.fail[0].src, A);
});

test('lgSrcs finds lg.com images in src and data-src, once each', () => {
  const html = `<img src="${A}"><img data-src="${A}"><img src="https://www.lg.com/x.jpg?a=1&amp;b=2"><img src="${X}"><img src="http://www.lg.com/y.jpg">`;
  assert.deepEqual(ic.lgSrcs(html), [A, 'https://www.lg.com/x.jpg?a=1&b=2']);
});

test('slice pick: lg.com 404 only is not fixable; fixable sets are not handed to cacheOnly', async () => {
  assert.equal(sp.fixable({ images_loaded: '3/4', broken: [{ src: A, lgGone: 1 }] }), false);
  assert.equal(sp.fixable({ images_loaded: '3/4', broken: [{ src: A, sys: 'fail' }] }), true);
  const man = { images_loaded: '3/4', broken: [{ src: A, sys: 'fail' }] };
  const base = { hash: 'h0', man, key: 'k', kept: async () => null, readFixed: async () => null, lgUrl: ic.lgUrl, hashOf: (k) => 'new:' + k };
  const r = await sp.pick({ ...base, cacheOnly: true, settle: async () => { throw new Error('not called'); } });
  assert.equal(r.miss, true);
  assert.equal(r.blank, true);
  // 아직 못 받음 → 다시 그리지 않고 그대로 (부른 쪽이 뒤에서 다시)
  const still = await sp.pick({ ...base, settle: async () => ({ got: [], gone: [], fail: [{ src: A }] }) });
  assert.deepEqual([still.hash, still.man, still.fixedNow], ['h0', man, false]);
  // 받아짐 → 분 단위 새 해시에 그린다
  const now = Date.UTC(2026, 11, 7, 10, 31, 5);
  const got = await sp.pick({ ...base, now, settle: async () => ({ got: [A], gone: [], fail: [] }) });
  assert.equal(got.hash, 'new:k|img-copy|2026-12-07T10:31');
  assert.equal(got.fixedNow, true);
});

test('slice pick: a clean redraw recorded next to the set is used', async () => {
  const man = { images_loaded: '3/4', broken: [{ src: A, sys: 'fail' }] }, clean = { images_loaded: '4/4', images: [{}] };
  const r = await sp.pick({ hash: 'h0', man, cacheOnly: true, key: 'k', kept: async (h) => (h === 'h1' ? clean : null), readFixed: async () => 'h1',
    settle: async () => { throw new Error('not called'); }, lgUrl: ic.lgUrl, hashOf: () => 'x' });
  assert.deepEqual([r.hash, r.man, r.miss], ['h1', clean, false]);
  // 빈칸 없는 묶음은 그대로, 없으면 cacheOnly 는 miss
  assert.deepEqual(await sp.pick({ hash: 'h', man: clean, cacheOnly: true }), { hash: 'h', man: clean, fixedNow: false, miss: false });
  assert.equal((await sp.pick({ hash: 'h', man: null, cacheOnly: true })).miss, true);
});

test('the same slice set is drawn once when two callers ask together', async () => {
  const map = new Map();
  let draws = 0, release;
  const draw = () => { draws++; return new Promise((r) => { release = r; }); };
  const p1 = sp.once(map, 'h', draw), p2 = sp.once(map, 'h', draw);
  await new Promise((r) => setImmediate(r));
  release({ images: [1] });
  assert.equal(await p1, await p2);
  assert.equal(draws, 1);
  assert.equal(map.size, 0);
  await sp.once(map, 'h', async () => { draws++; });       // 끝난 뒤엔 다시 그릴 수 있다
  assert.equal(draws, 2);
});

test('/review/: only real missing images count; server fetch failures are retried, then stop with one log line', (t) => {
  assert.deepEqual(review._imgSort({ broken: [{ src: A, sys: 'fail' }, { src: B, lgGone: 1 }, { src: X }, { src: 'https://www.lg.com/u.jpg' }] }), { miss: 1, sys: 2 });
  assert.deepEqual(review._imgSort(null, '3/5'), { miss: 0, sys: 2 });   // 예전 기록(빈칸 목록 없음)은 시스템이 다시
  assert.deepEqual(review._imgSort({ broken: [{ src: B, lgGone: 1 }] }), { miss: 0, sys: 0 });
  const warn = t.mock.method(console, 'warn', () => {});
  let rec = null;
  for (let i = 0; i < 5; i++) rec = { img: review._imgTries({ miss: 0, sys: 1 }, rec, 's', 'shopee') };
  assert.equal(rec.img.tries, 4);
  assert.equal(rec.img.gaveUp, true);
  assert.equal(warn.mock.calls.filter((c) => /gave up/.test(c.arguments[0])).length, 1);
  assert.deepEqual(review._imgTries({ miss: 0, sys: 0 }, rec, 's', 'shopee'), { miss: 0, sys: 0 });   // 받아지면 끝
});

test('/review/ page shows a system line while retrying, not a missing-image warning', () => {
  const src = fs.readFileSync(path.join(__dirname, '../review/index.html'), 'utf8');
  const fn = /function imgOf\(d\)\{[\s\S]*?return null;\}/.exec(src)[0];
  const run = vm.runInNewContext(`(${fn.replace('function imgOf', 'function')})`), imgOf = (d) => JSON.parse(JSON.stringify(run(d)));
  assert.deepEqual(imgOf({ img: { miss: 0, sys: 2 } }), { k: 'sys' });
  assert.deepEqual(imgOf({ img: { miss: 0, sys: 2, gaveUp: true } }), { k: 'gaveUp' });
  assert.deepEqual(imgOf({ img: { miss: 1, sys: 2 } }), { k: 'miss', n: 1 });
  assert.equal(imgOf({ img: { miss: 0, sys: 0 } }), null);
  assert.deepEqual(imgOf({ images_loaded: '3/5' }), { k: 'sys' });
  assert.equal(imgOf({ images_loaded: '5/5' }), null);
  for (const k of ['imgSys', 'imgGaveUp']) assert.equal(src.split(`${k}:'`).length - 1, 3);   // ko · en · th
});

function helper(responses) {
  const calls = [];
  const ctx = { window: {}, document: { documentElement: { lang: 'en' } }, setTimeout: (f) => setTimeout(f, 0),
    fetch: async (url) => { calls.push(url); const d = responses[Math.min(calls.length - 1, responses.length - 1)]; return { ok: true, status: 200, json: async () => d }; } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../shared/clia-image-html.js'), 'utf8'), ctx);
  return { lib: ctx.window.CLIAImageHTML, calls };
}
const sliced = (broken) => ({ html: '<div></div>', hash: 'h', count: 2, width: 1000, broken });

test('builder waits and redraws while the server is still getting lg.com images', async () => {
  const { lib, calls } = helper([sliced([{ src: A, sys: 'fail' }]), sliced(null)]);
  const waits = [];
  const b = await lib.build({ html: '<p>x</p>', onWait: (m) => waits.push(m) });
  assert.equal(b.count, 2);
  assert.equal(calls.length, 2);
  assert.deepEqual(waits, ['Getting images from lg.com · retrying automatically']);
});

test('builder holds the export when lg.com images never arrive; 404 and non-lg.com blanks do not wait', async () => {
  const { lib, calls } = helper([sliced([{ src: A, sys: 'fail' }])]);
  await assert.rejects(lib.build({ html: '<p>x</p>' }), (e) => e.fetch === true && /Couldn’t get images from lg.com/.test(e.message));
  assert.equal(calls.length, 3);                           // 처음 + 다시 2번 (30초 · 2분)
  const ok = helper([sliced([{ src: B, lgGone: 1 }, { src: X }])]);
  await ok.lib.build({ html: '<p>x</p>', onWait: () => assert.fail('no wait') });
  assert.equal(ok.calls.length, 1);
});

test('bulk background re-fetch: at most 3 products at once (no 140-product burst on lg.com)', async () => {
  const { _fetchSlot: slot } = require('../bulk-jobs');
  let now = 0, top = 0;
  const go = () => slot(async () => { now++; top = Math.max(top, now); await new Promise((r) => setTimeout(r, 20)); now--; });
  await Promise.all(Array.from({ length: 9 }, go));
  assert.equal(top, 3);
  const src = fs.readFileSync(path.join(__dirname, '../bulk-jobs.js'), 'utf8');
  assert.match(src, /FETCH_GAP\[k\] \* \(0\.75 \+ Math\.random\(\) \* 0\.5\)/);   // 간격 흔들기 ±25%
});
