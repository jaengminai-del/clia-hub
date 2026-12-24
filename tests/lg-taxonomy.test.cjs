// LG.com 분류 → 본부 · 제품군 · 세부 (2026-12-24 장혁: Review 왼쪽 목록을 제품 계층에 맞게)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const T = require('../lg-taxonomy');
const { classifyUrl } = require('../bulk-catalog');

test('category levels: business unit, group and type', () => {
  assert.deepEqual(T.parse(['HS', 'Appliance', 'Washer & Dryer', 'Twin Tub']), { dv: 'HS', tax: ['Washer & Dryer', 'Twin Tub'] });
  assert.deepEqual(T.parse(['MS', 'TV/Audio/Video', 'TV']), { dv: 'MS', tax: ['TV', ''] });
  assert.deepEqual(T.parse(['MS', 'IT', 'Monitor', 'Smart Monitor']), { dv: 'IT', tax: ['Monitor', 'Smart Monitor'] }, 'IT stays its own unit');
  assert.deepEqual(T.parse(['ES', 'Air Care', 'Dehumidifier', 'Dehumidifier']), { dv: 'ES', tax: ['Air Care', 'Dehumidifier'] });
  for (const bad of [null, [], ['HS'], ['Appliances', 'Refrigerators', 'French Door'], 'HS']) assert.equal(T.parse(bad), null);
});

test('own category first, then the same LG.com menu only when it agrees, never a guess', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgtax-')); t.after(() => { T.reset(); fs.rmSync(dir, { recursive: true, force: true }); }); T.reset();
  const put = (url, category) => { const d = path.join(dir, url.replace(/[^a-z0-9]+/gi, '-')); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'product.json'), JSON.stringify({ url, category })); };
  const W = (x) => ['HS', 'Appliance', 'Washer & Dryer', x], L = 'https://www.lg.com/th/laundry/';
  put(L + 'top-load-washing-machine/tv2521dv7b/', W('Top Loading Washing Machine'));
  put(L + 'twin-tub/tt1/', W('Twin Tub')); put(L + 'twin-tub/tt2/', W('Top Loading Washing Machine'));
  fs.mkdirSync(path.join(dir, 'broken')); fs.writeFileSync(path.join(dir, 'broken', 'product.json'), '{');
  const of = (url) => { const c = classifyUrl(url); return T.of(url, c.dv, c.grp, dir); };
  assert.deepEqual(of(L + 'top-load-washing-machine/tv2521dv7b'), { dv: 'HS', tax: ['Washer & Dryer', 'Top Loading Washing Machine'] }, 'own, with or without the last slash');
  assert.deepEqual(of(L + 'top-load-washing-machine/t2310/').tax, ['Washer & Dryer', 'Top Loading Washing Machine'], 'same menu');
  assert.deepEqual(of(L + 'twin-tub/tt3/').tax, ['Washer & Dryer', ''], 'the menu disagrees on the type');
  assert.deepEqual(of(L + 'front-load/f1/').tax, ['Washer & Dryer', ''], 'unknown menu, known group');
  assert.equal(of('https://www.lg.com/th/refrigerators/multi-door/g1/'), null);
  assert.equal(of('https://www.lg.com/sg/laundry/twin-tub/tt1/'), null, 'another country is not used');
  assert.equal(T.of('', 'HS', 'Washer', dir), null);
});
