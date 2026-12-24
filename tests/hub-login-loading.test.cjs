// 허브: 로그인 전에는 제품을 부르지 않는다 · 제품을 바꾸면 바로 「불러오는 중」 · 검색 결과 없음 (2026-12-24)
const test = require('node:test');
const assert = require('node:assert/strict');
const { pw, start, me } = require('./fixtures/role-ui.cjs');
const skip = !pw && 'playwright not installed';
const LIST = ['aa1', 'bb2'].map((m) => ({ slug: 'th-' + m, url: `https://www.lg.com/th/tvs/${m}/`, title: 'TV ' + m, country: 'th', crawled_at: 1765000000 }));
const none = [/th-live\.json/, (r) => r.fulfill({ status: 404, body: '' })];
const shell = (p) => p.locator('.wrap').evaluate((e) => getComputedStyle(e).visibility);

test('signed out: no product call, no shell behind the card, products load after sign-in', { skip, timeout: 60000 }, async (t) => {
  const { open } = await start(t); let who = null; const calls = [];
  const { p } = await open(null, '/clia/', { routes: [none,
    ['**/api/v1/auth/me', (r) => r.fulfill({ json: who ? me(who) : { mode: 'on', accounts: true, user: null } })],
    ['**/api/v1/auth/login', (r) => { who = 'editor'; r.fulfill({ json: { user: me('editor').user } }); }],
    [/\/api\/v1\/products(-trash)?$/, (r) => { calls.push(who); r.fulfill(who ? { json: { products: LIST, items: [] } } : { status: 401, json: {} }); }]] });
  await p.waitForSelector('#loginLinks', { state: 'attached' }); await p.waitForFunction(() => !document.documentElement.classList.contains('cg-auth')); await p.waitForTimeout(600);
  assert.deepEqual(calls, []); assert.equal(await shell(p), 'hidden');
  assert.doesNotMatch(await p.locator('body').innerText(), /localhost|not responding|could not be loaded/);
  await p.fill('#loginId', 'a@example.test'); await p.fill('#loginPw', 'x'); await p.click('.clia-login-btn');
  await p.waitForSelector('#pl tr:has-text("AA1")'); assert.equal(await shell(p), 'visible'); assert.ok(!calls.includes(null));
});

test('switching products shows loading at once; no match clears the detail; a failed load leaves no old product', { skip, timeout: 60000 }, async (t) => {
  const { open } = await start(t); let hold = null;
  const one = (m) => ({ json: { mirror: { product_title: 'Title ' + m, sections: [], _gallery: [] }, geo: { qa: [], keywords: [] } } });
  const { p } = await open('editor', '/clia/', { routes: [none, [/\/api\/v1\/products$/, (r) => r.fulfill({ json: { products: LIST } })],
    [/products\/th-aa1$/, (r) => r.fulfill(one('aa1'))], [/products\/th-bb2$/, (r) => { hold = r; }]] });
  await p.waitForSelector('#pl tr:has-text("AA1")'); await p.click('#pl tr:has-text("AA1")'); await p.waitForFunction(() => /Title aa1/.test(document.getElementById('rp').textContent));
  await p.click('#pl tr:has-text("BB2")');
  assert.match(await p.locator('#rp').innerText(), /BB2[\s\S]*(Loading product|กำลังโหลด)/); assert.doesNotMatch(await p.locator('#rp').innerText(), /Title aa1/);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + 'load.png' });
  while (!hold) await p.waitForTimeout(20); await hold.fulfill({ status: 500, json: {} });
  await p.waitForSelector('.cerr-ov'); assert.equal(await p.locator('#rp .rp-load').count(), 0); await p.click('.cerr-ov button');
  await p.click('#pl tr:has-text("AA1")'); await p.waitForFunction(() => /Title aa1/.test(document.getElementById('rp').textContent));
  await p.fill('#prodSearch', 'zzz'); assert.match(await p.locator('#pl').innerText(), /No products match|ไม่พบ/); assert.doesNotMatch(await p.locator('#rp').innerText(), /Title aa1/);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + 'none.png' });
  await p.fill('#prodSearch', ''); assert.equal(await p.locator('#pl tr:has-text("AA1")').count(), 1);
});
