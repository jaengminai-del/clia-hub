// 허브 제품 목록의 분류 = LG.com 제품 계층 (2026-12-24 장혁: "클리아의 제품 분류는 lg.com에서 가져온 제품 hierarchy로")
const test = require('node:test');
const assert = require('node:assert/strict');
const { pw, start } = require('./fixtures/role-ui.cjs');
const p = (url, path) => ({ slug: url.replace(/\W+/g, '-'), url: `https://www.lg.com/th/${url}/`, title: url, country: 'th', crawled_at: 1765000000, ...(path ? { path } : {}) });
const W = (x) => ['HS', 'Appliance', 'Washer & Dryer', x];
const LIST = [p('laundry/top-load/tv2521dv7b', W('Top Loading Washing Machine')), p('laundry/twin-tub/tt14', W('Twin Tub')), p('laundry/wash/f1', ['HS', 'Appliance', 'Washer & Dryer']),
  p('monitors/gaming/27gx', ['MS', 'IT', 'Monitor', 'UltraGear Gaming']), p('tvs/oled/oled65', ['MS', 'TV/Audio/Video', 'TV', 'OLED evo']), p('dehumidifier/md16'), p('air-conditioners/wall/ac1', ['ES', 'Residential Air Conditioner', 'Wall Air Conditioner']), p('air-conditioners/x/ac2')];

test('hub list: business unit and the levels below follow LG.com, IT under MS', { skip: !pw && 'playwright not installed', timeout: 60000 }, async (t) => {
  const { open } = await start(t);
  const init = () => { sessionStorage.setItem('clia_corp', 'th'); sessionStorage.setItem('clia_user', 'Role Test'); };
  const { p: pg } = await open('editor', '/clia/', { init, routes: [[/\/api\/v1\/products$/, (r) => r.fulfill({ json: { products: LIST } })], [/th-live\.json/, (r) => r.fulfill({ status: 404, body: '' })]] });
  const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.waitForFunction(() => document.getElementById('loginView').classList.contains('hidden') && document.querySelector('#pl tr .lt-act'), null, { timeout: 20000 });
  const mine = () => pg.evaluate((ids) => [...document.querySelectorAll('#pl tr b')].map((b) => b.textContent).filter((x) => ids.includes(x)).sort(), ['TV2521DV7B', 'TT14', 'F1', '27GX', 'OLED65', 'MD16', 'AC1', 'AC2']);
  assert.equal((await mine()).length, 8);
  await pg.click('#dvBtn');
  assert.deepEqual(await pg.locator('#dvPop .opt').evaluateAll((o) => o.map((x) => x.dataset.g)), ['ms', 'hs', 'es']);
  await pg.click('#dvPop [data-g="ms"]'); assert.deepEqual(await mine(), ['AC1', 'AC2', 'F1', 'MD16', 'TT14', 'TV2521DV7B'], 'monitors go with MS, the washer named TV… stays');
  await pg.click('#dvPop [data-g="ms"]');
  await pg.click('#grpBtn');
  // 처음에는 제품군까지만 · 세부 분류는 펼칠 때만 (2026-12-24 장혁)
  const W3 = 'hs.appliance.washer-dryer', ids = () => pg.locator('#grpPop .opt').evaluateAll((o) => o.map((x) => x.dataset.g)), fold = (id) => pg.locator(`#grpPop [data-fold="${id}"]`);
  const GROUPS = ['ms.tv-audio-video', 'ms.tv-audio-video.tv', 'ms.it', 'ms.it.monitor', 'hs.appliance', W3, 'es.residential-air-conditioner', 'es.air-care', 'es.air-care.dehumidifier'];
  assert.deepEqual(await ids(), GROUPS);
  assert.deepEqual(await pg.locator('#grpPop button.fold').evaluateAll((b) => b.map((x) => x.dataset.fold)), ['ms.tv-audio-video.tv', 'ms.it.monitor', W3, 'es.residential-air-conditioner'], 'only groups with types can open');
  if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT });
  assert.ok(await pg.locator('#grpPop').evaluate((x) => x.scrollHeight <= x.clientHeight && x.getBoundingClientRect().bottom <= innerHeight), 'every group is in sight without scrolling');
  await fold(W3).click();
  assert.equal(await pg.locator('#grpPop').isVisible(), true); assert.equal((await mine()).length, 8, 'opening does not change the list');
  assert.deepEqual((await ids()).filter((x) => !GROUPS.includes(x)), [W3 + '.top-loading-washing-machine', W3 + '.twin-tub', W3 + '.-']);
  assert.equal(await fold(W3).getAttribute('aria-expanded'), 'true');
  const right = await pg.locator('#grpPop .opt .n').evaluateAll((n) => [...new Set(n.map((x) => Math.round(x.getBoundingClientRect().right)))]); assert.equal(right.length, 1, 'the numbers line up');
  if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT.replace('.png', '2.png') });
  // 하나 끄기 → 위쪽 줄은 반쯤 · 분류 이름으로 찾기 · 목록의 작은 글씨
  await pg.click('#grpPop [data-g="hs.appliance.washer-dryer.twin-tub"]'); assert.equal((await mine()).includes('TT14'), false);
  for (const id of ['hs.appliance.washer-dryer', 'hs.appliance']) assert.equal(await pg.getAttribute(`#grpPop [data-g="${id}"]`, 'aria-checked'), 'mixed', id);
  assert.match(await pg.locator('#grpBtn').textContent(), /5 selected/, 'the button counts product groups, not the hidden types');
  await fold(W3).click(); assert.deepEqual(await ids(), GROUPS); assert.equal(await pg.getAttribute(`#grpPop [data-g="${W3}"]`, 'aria-checked'), 'mixed', 'folded: the group still shows that a part is off');
  await pg.click('#grpPop [data-g="hs.appliance.washer-dryer"]'); assert.equal((await mine()).includes('TT14'), true, 'a mixed row turns everything below on');
  await pg.click('#grpPop [data-g="hs.appliance.washer-dryer"]'); assert.deepEqual(await mine(), ['27GX', 'AC1', 'AC2', 'MD16', 'OLED65']);
  await pg.click('#grpPop [data-g="hs.appliance.washer-dryer"]');
  await pg.evaluate(() => sch('ultragear')); assert.deepEqual(await mine(), ['27GX']);
  assert.equal(await pg.locator('#pl tr', { hasText: '27GX' }).locator('.lt-sub').textContent(), 'UltraGear Gaming');
  // 요청 보기: CLIA 에 아직 없고 LG.com 주소도 모르는 제품도 줄로 나온다 (분류를 몰라도 목록이 멈추지 않는다)
  await pg.evaluate(() => { sch(''); TK = { ...(TK || {}), req: { corp: 'th', products: [{ model: 'NOURL1', cat: 'TV' }] } }; });
  assert.deepEqual(await pg.evaluate(() => { const r = rqRows(); return [r[0].path, fltShown(r[0]), taxName(r[0]), fltTree(r).map((n) => n.name)]; }), [['Other'], true, 'TV', ['Other']]);
  assert.deepEqual(errors, []);
});
