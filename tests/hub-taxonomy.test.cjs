// 허브 제품 목록의 분류 = LG.com 제품 계층 (2026-12-24 장혁: "클리아의 제품 분류는 lg.com에서 가져온 제품 hierarchy로")
const test = require('node:test');
const assert = require('node:assert/strict');
const { pw, start } = require('./fixtures/role-ui.cjs');
const p = (url, path) => ({ slug: url.replace(/\W+/g, '-'), url: `https://www.lg.com/th/${url}/`, title: url, country: 'th', crawled_at: 1765000000, ...(path ? { path } : {}) });
const W = (x) => ['HS', 'Appliance', 'Washer & Dryer', x];
const LIST = [p('laundry/top-load/tv2521dv7b', W('Top Loading Washing Machine')), p('laundry/twin-tub/tt14', W('Twin Tub')), p('laundry/wash/f1', ['HS', 'Appliance', 'Washer & Dryer']),
  p('monitors/gaming/27gx', ['MS', 'IT', 'Monitor', 'UltraGear Gaming']), p('tvs/oled/oled65', ['MS', 'TV/Audio/Video', 'TV', 'OLED evo']), p('dehumidifier/md16')];

test('hub list: business unit and the levels below follow LG.com, IT under MS', { skip: !pw && 'playwright not installed', timeout: 60000 }, async (t) => {
  const { open } = await start(t);
  const init = () => { sessionStorage.setItem('clia_corp', 'th'); sessionStorage.setItem('clia_user', 'Role Test'); };
  const { p: pg } = await open('editor', '/clia/', { init, routes: [[/\/api\/v1\/products$/, (r) => r.fulfill({ json: { products: LIST } })], [/th-live\.json/, (r) => r.fulfill({ status: 404, body: '' })]] });
  const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.waitForFunction(() => document.getElementById('loginView').classList.contains('hidden') && document.querySelector('#pl tr .lt-act'), null, { timeout: 20000 });
  const mine = () => pg.evaluate((ids) => [...document.querySelectorAll('#pl tr b')].map((b) => b.textContent).filter((x) => ids.includes(x)).sort(), ['TV2521DV7B', 'TT14', 'F1', '27GX', 'OLED65', 'MD16']);
  assert.equal((await mine()).length, 6);
  await pg.click('#dvBtn');
  assert.deepEqual(await pg.locator('#dvPop .opt').evaluateAll((o) => o.map((x) => x.dataset.g)), ['ms', 'hs', 'es']);
  await pg.click('#dvPop [data-g="ms"]'); assert.deepEqual(await mine(), ['F1', 'MD16', 'TT14', 'TV2521DV7B'], 'monitors go with MS, the washer named TV… stays');
  await pg.click('#dvPop [data-g="ms"]');
  await pg.click('#grpBtn');
  const ids = await pg.locator('#grpPop .opt').evaluateAll((o) => o.map((x) => x.dataset.g));
  for (const id of ['ms.it', 'ms.it.monitor', 'hs.appliance.washer-dryer', 'hs.appliance.washer-dryer.twin-tub', 'hs.appliance.washer-dryer.-', 'es.air-care.dehumidifier']) assert.ok(ids.includes(id), id + ' in ' + ids);
  if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT });
  // 하나 끄기 → 위쪽 줄은 반쯤 · 분류 이름으로 찾기 · 목록의 작은 글씨
  await pg.click('#grpPop [data-g="hs.appliance.washer-dryer.twin-tub"]'); assert.equal((await mine()).includes('TT14'), false);
  for (const id of ['hs.appliance.washer-dryer', 'hs.appliance']) assert.equal(await pg.getAttribute(`#grpPop [data-g="${id}"]`, 'aria-checked'), 'mixed', id);
  await pg.click('#grpPop [data-g="hs.appliance.washer-dryer"]'); assert.equal((await mine()).includes('TT14'), true, 'a mixed row turns everything below on');
  await pg.click('#grpPop [data-g="hs.appliance.washer-dryer"]'); assert.deepEqual(await mine(), ['27GX', 'MD16', 'OLED65']);
  await pg.click('#grpPop [data-g="hs.appliance.washer-dryer"]');
  await pg.evaluate(() => sch('ultragear')); assert.deepEqual(await mine(), ['27GX']);
  assert.equal(await pg.locator('#pl tr', { hasText: '27GX' }).locator('.lt-sub').textContent(), 'UltraGear Gaming');
  assert.deepEqual(errors, []);
});
