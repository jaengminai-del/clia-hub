// BU 는 MS · IT · HS · ES 넷 (2026-12-09 장혁: "IT가 사라졌네" · 노트북 = IT)
//   벌크 서버(bulk-catalog.js)와 허브 목록(clia/index.html)이 같은 규칙인지 — 모니터 · 노트북 · 프로젝터 = IT, TV · 오디오 = MS
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { divOf, grpOf } = require('../bulk-catalog');

const CASES = [
  ['Monitor', 'Gaming Monitor', 'https://www.lg.com/th/monitors/gaming/27gx790a-b/', 'IT', 'Monitor'],
  ['Laptop', 'gram', 'https://www.lg.com/th/laptops/gram/16z90s/', 'IT', 'Laptop'],
  ['', '', 'https://www.lg.com/de/beamer/cinebeam/hu915qe/', 'IT', 'Projector'],
  ['TV', 'OLED', 'https://www.lg.com/th/tvs/oled-tvs/oled65c5psa/', 'MS', 'TV'],
  ['Audio', 'Soundbar', 'https://www.lg.com/th/speakers/home-theater-soundbar/s95tr/', 'MS', 'Audio'],
  ['Fridge', '', 'https://www.lg.com/th/refrigerators/gc-b257kghw/', 'HS', 'Fridge'],
  ['Air', '', 'https://www.lg.com/th/air-conditioners/ixy24a/', 'ES', 'AC'],
  ['Washer', 'Top Load Washing Machine', 'https://www.lg.com/th/laundry/top-load-washing-machine/tv2521dv7b/', 'HS', 'Washer'],   // 모델명이 TV 로 시작하는 세탁기 (2026-12-24)
];

test('bulk server: monitors, laptops and projectors are IT; TV and audio stay MS', () => {
  for (const [cat, sub, url, dv, grp] of CASES) {
    const got = divOf(cat, sub, url);
    assert.equal(got, dv, url);
    assert.equal(grpOf({ cat, sub, url, dv: got }), grp, url);
  }
});

test('hub list (clia/index.html) uses the same four BUs and groups', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'clia', 'index.html'), 'utf8');
  const pick = (re) => { const m = re.exec(html); assert.ok(m, String(re)); return m[0]; };
  const src = [pick(/const DIV_ES=.*\n/), pick(/const DIV_MS=.*\n/), pick(/const DIV_IT=.*\n/), pick(/function divOf\(p\)\{[\s\S]*?\n\}\n/), pick(/function grpOf\(p\)\{[\s\S]*?\n\}\n/), pick(/const GRP_ORDER=.*\n/), pick(/const FLT_DIVS=.*\n/)].join('');
  const hub = new Function(`${src}; return { divOf, grpOf, GRP_ORDER, FLT_DIVS };`)();
  assert.deepEqual(hub.FLT_DIVS, ['MS', 'IT', 'HS', 'ES']);
  assert.deepEqual(Object.keys(hub.GRP_ORDER), ['MS', 'IT', 'HS', 'ES']);
  for (const [cat, sub, url, dv, grp] of CASES) {
    const p = { cat, sub, url }; p.dv = hub.divOf(p);
    assert.equal(p.dv, dv, url);
    assert.equal(hub.grpOf(p), grp, url);
  }
});
