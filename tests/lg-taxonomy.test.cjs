// LG.com 분류 → 본부 · 제품군 · 세부 (2026-12-24 장혁: Review 왼쪽 목록을 제품 계층에 맞게)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const T = require('../lg-taxonomy');
const { classifyUrl } = require('../bulk-catalog');

test('category levels: business unit, group and type', () => {
  assert.deepEqual(T.parse(['HS', 'Appliance', 'Washer & Dryer', 'Twin Tub']), { dv: 'HS', path: ['HS', 'Appliance', 'Washer & Dryer', 'Twin Tub'] });
  assert.deepEqual(T.parse(['MS', 'TV/Audio/Video', 'TV']), { dv: 'MS', path: ['MS', 'TV/Audio/Video', 'TV'] });
  assert.deepEqual(T.parse(['MS', 'IT', 'Monitor', 'Smart Monitor']), { dv: 'IT', path: ['MS', 'IT', 'Monitor', 'Smart Monitor'] }, 'on screen under MS, in the Excel its own unit');
  assert.deepEqual(T.parse(['ES', 'Air Care', 'Dehumidifier', 'Dehumidifier']), { dv: 'ES', path: ['ES', 'Air Care', 'Dehumidifier'] }, 'the same word twice is one step');
  for (const bad of [null, [], ['HS'], ['Appliances', 'Refrigerators', 'French Door'], 'HS']) assert.equal(T.parse(bad), null);
});

test('own category first, then the same LG.com menu only when it agrees, never a guess', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgtax-')); t.after(() => { T.reset(); fs.rmSync(dir, { recursive: true, force: true }); }); T.reset();
  const put = (url, category) => { const d = path.join(dir, url.replace(/[^a-z0-9]+/gi, '-')); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'product.json'), JSON.stringify({ url, category })); };
  const W = (x) => ['HS', 'Appliance', 'Washer & Dryer', x], G = ['HS', 'Appliance', 'Washer & Dryer'], L = 'https://www.lg.com/th/laundry/';
  put(L + 'top-load-washing-machine/tv2521dv7b/', W('Top Loading Washing Machine'));
  put(L + 'twin-tub/tt1/', W('Twin Tub')); put(L + 'twin-tub/tt2/', W('Top Loading Washing Machine'));
  fs.mkdirSync(path.join(dir, 'broken')); fs.writeFileSync(path.join(dir, 'broken', 'product.json'), '{');
  const of = (url) => { const c = classifyUrl(url); return T.of(url, c.dv, c.grp, dir); };
  assert.deepEqual(of(L + 'top-load-washing-machine/tv2521dv7b'), { dv: 'HS', path: W('Top Loading Washing Machine') }, 'own, with or without the last slash');
  assert.deepEqual(of(L + 'top-load-washing-machine/t2310/').path, W('Top Loading Washing Machine'), 'same menu');
  assert.deepEqual(of(L + 'twin-tub/tt3/').path, G, 'the menu disagrees on the type');
  assert.deepEqual(of(L + 'front-load/f1/').path, G, 'unknown menu, known group');
  assert.deepEqual(of('https://www.lg.com/th/refrigerators/multi-door/g1/').path, ['HS', 'Appliance', 'Refrigerator'], 'nothing known: the LG.com name of the old group, no type');
  assert.deepEqual(of('https://www.lg.com/sg/laundry/top-load-washing-machine/t1/').path, G, 'the type is not taken from another country');
  assert.deepEqual(T.of('', '', '', dir), { dv: '', path: ['Other'] });
});

test('rows of the list: ids, order, missing type, shortest selection', () => {
  const X = require('../shared/clia-tax'), A = ['HS', 'Appliance', 'Washer & Dryer'];
  const t = X.tree([[...A, 'Twin Tub'], A, [...A, 'Dryer'], ['MS', 'IT', 'Monitor'], ['MS', 'TV/Audio/Video', 'TV', 'QNED'], ['ES', 'Air Care', 'Dehumidifier']], (p) => p);
  assert.deepEqual(t.map((n) => [n.name, n.rows.length, n.kids.map((k) => k.name)]), [['MS', 2, ['TV/Audio/Video', 'IT']], ['HS', 3, ['Appliance']], ['ES', 1, ['Air Care']]]);
  const w = X.find(t, 'hs.appliance.washer-dryer');
  assert.deepEqual(w.kids.map((k) => k.id.split('.').pop()), ['dryer', 'twin-tub', '-'], 'no type comes last');
  assert.deepEqual(X.find(t, 'ms.it.monitor').kids, [], 'no extra row when nothing has a type'); assert.deepEqual(X.find(t, 'ms.it').ids, ['ms.it.monitor.-']);
  assert.deepEqual(X.tops(t, new Set(w.ids)).map((n) => n.id), ['hs']); assert.deepEqual(X.tops(t, new Set([w.ids[0]])).map((n) => n.id), [w.ids[0]]);
  assert.equal(X.under('hs.appliance.washer-dryer.dryer', 'hs.appliance.washer'), false);
});
