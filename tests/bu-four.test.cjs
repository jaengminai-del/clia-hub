// BU 는 MS · IT · HS · ES 넷 (2026-12-09 장혁: "IT가 사라졌네" · 노트북 = IT)
//   2026-12-24 장혁: 이 넷은 엑셀(받기 · 승인)의 단위. 화면의 분류는 LG.com 제품 계층이라 IT 는 MS 아래 (shared/clia-tax.js)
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

test('hub list (clia/index.html): same rule, shown in the LG.com hierarchy', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'clia', 'index.html'), 'utf8');
  const pick = (re) => { const m = re.exec(html); assert.ok(m, String(re)); return m[0]; };
  const src = [pick(/const DIV_ES=.*\n/), pick(/const DIV_MS=.*\n/), pick(/const DIV_IT=.*\n/), pick(/function divOf\(p\)\{[\s\S]*?\n\}\n/), pick(/function grpOf\(p\)\{[\s\S]*?\n\}\n/), pick(/function taxSet\(p,path\).*\n/)].join('\n');
  const hub = new Function('CliaTax', `${src}; return { divOf, grpOf, taxSet };`)(require('../shared/clia-tax'));
  for (const [cat, sub, url, dv, grp] of CASES) {
    const p = { cat, sub, url }; p.dv = hub.divOf(p);
    assert.equal(p.dv, dv, url);
    assert.equal(hub.grpOf(p), grp, url);
    hub.taxSet(p); assert.equal(p.dv, dv === 'IT' ? 'MS' : dv, 'on screen IT is under MS (2026-12-24)'); assert.equal(p.path[1] === 'IT', dv === 'IT', url);
  }
  assert.deepEqual(hub.taxSet({ cat: 'TV', sub: '', url: '' }, ['HS', 'Appliance', 'Washer & Dryer']).dv, 'HS', 'what the server says wins');
});
