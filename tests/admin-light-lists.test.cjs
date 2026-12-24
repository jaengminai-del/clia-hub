// 어드민 (2026-12-24 QA): 경쟁사 목록은 나눠서 그린다 · Register products 는 대상 설명과 CLIA 법인만 · 계정 메일에 스크립트 없음
const test = require('node:test');
const assert = require('node:assert/strict');
const { pw, start } = require('./fixtures/role-ui.cjs');
const fs = require('node:fs'), path = require('node:path');
const skip = !pw && 'playwright not installed';
// 시험 서버는 계정 꺼짐이라 /admin/ 이 홈으로 간다 — 화면 파일을 그대로 띄운다
const files = [/^http:\/\/127\.0\.0\.1:\d+\/admin\//, (r) => {
  let f = path.join(__dirname, '..', new URL(r.request().url()).pathname); if (f.endsWith(path.sep)) f += 'index.html';
  return r.fulfill({ body: fs.readFileSync(f), contentType: f.endsWith('.js') ? 'text/javascript' : 'text/html' });
}];

test('competitors: a dozen products at first, Show more adds, a filter starts over, a link to a later one opens it', { skip, timeout: 60000 }, async (t) => {
  const { open } = await start(t); const shot = (n) => Array.from({ length: n }, (_, k) => ({ t: 'feature', l: 'x' + k, p: k, th: '/t.jpg', w: 9, h: 9 }));
  const items = Array.from({ length: 60 }, (_, i) => ({ id: 'i' + i, pt: 'pdp', bu: 'MS', brand: i % 2 ? 'Samsung' : 'TCL', bg: 'direct', mk: 'Shopee-TH', cc: 'th', at: '2026-12-01', g: shot(9), d: shot(6) }));
  const patterns = Array.from({ length: 60 }, (_, k) => ({ area: 'g', level: 'image', scope: 'cross', t: 'feature', l: 'P' + k, mem: [{ id: 'i' + k, w: 'g', k: 0 }, { id: 'i' + ((k + 1) % 60), w: 'g', k: 0 }] }));
  const { p } = await open('admin', '/admin/competitors/?lang=en', { routes: [files, [/competitors\/items$/, (r) => r.fulfill({ json: { items } })], [/competitors\/insights$/, (r) => r.fulfill({ json: {} })], [/competitors\/patterns$/, (r) => r.fulfill({ json: patterns })]] });
  const n = (s) => p.locator(s).count(); await p.waitForSelector('#list .cp-pdp');
  if (process.env.SHOT) console.log('DOM nodes', await p.evaluate(() => document.querySelectorAll('*').length));
  assert.deepEqual([await n('#list .cp-pdp'), await n('#pats .cp-pat')], [12, 24]); assert.match(await p.locator('#listH').textContent(), /60/, 'the heading still counts all');
  await p.click('#list [data-show]'); assert.equal(await n('#list .cp-pdp'), 36); await p.click('#list [data-show]'); assert.deepEqual([await n('#list .cp-pdp'), await n('#list [data-show]')], [60, 0]);
  await p.selectOption('[data-k=brand]', 'TCL'); assert.equal(await n('#list .cp-pdp'), 12);
  await p.evaluate(() => go(LIST[25].id)); assert.equal(await n('#list .cp-pdp'), 26);
  if (process.env.SHOT) { await p.evaluate(() => document.querySelector('#list [data-show]').scrollIntoView({ block: 'center' })); await p.waitForTimeout(700); await p.screenshot({ path: process.env.SHOT + 'comp.png' }); }
});

test('Register products: only CLIA corporations to choose, and a line that says what is registered', { skip, timeout: 60000 }, async (t) => {
  const { open } = await start(t); const asked = [];
  const { p } = await open('admin', '/admin/products/?lang=en&site=HK', { routes: [files, [/admin\/models$/, (r) => r.fulfill({ json: { sites: [{ site: 'UK', corp: 'uk', date: '2026-12-01', at: 1 }, { site: 'TH', corp: 'th', date: '2026-12-01', at: 1 }, { site: 'HK', corp: '', date: '2026-12-01', at: 1 }, { site: 'ID', corp: '', date: '2026-12-01', at: 1 }], markets: {}, uploads: [], max: 500, sec: 60 } })],
    [/admin\/models\/rows\?/, (r) => { asked.push(new URL(r.request().url()).searchParams.get('site')); r.fulfill({ json: { site: 'UK', corp: 'uk', date: '2026-12-01', lg: null, counts: {}, facets: { link: {}, stage: {}, reason: {}, cat: {}, on: {} }, found: 299, skus: 299, runnable: 299, page: 1, pages: 1, rows: [] } }); }]] });
  await p.waitForFunction(() => /299/.test(document.getElementById('mGo').textContent));
  assert.equal((await p.locator('#mS option').allTextContents()).length, 2); assert.deepEqual([...new Set(asked)], ['UK'], 'an unsupported country in the address falls back');
  assert.match(await p.locator('#mHint').innerText(), /NEW and UPDATE .* LG\.com page/); assert.equal(await p.locator('#mHint').isVisible(), true);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + 'reg.png' });
});

test('account mails carry no script', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'bulk-mail.js'), 'utf8');
  assert.doesNotMatch(src, /<script|javascript:|\son(load|error|click)=/i);
});
