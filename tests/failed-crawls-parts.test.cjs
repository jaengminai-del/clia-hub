// 실패한 크롤은 「Ready」 가 아니고, 부품은 따로, 이미 다시 크롤한 것은 최근 삭제에 없다 (2026-12-24 QA)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const check = require('../crawl-check');
const { pw, start } = require('./fixtures/role-ui.cjs');
const skip = !pw && 'playwright not installed';

test('what counts as a failed crawl, and as a part (cases from production, 2026-12-22)', () => {
  const f = (title, sections, gallery) => check.failed({ title, sections, gallery });
  for (const x of [['Page Not Found', 2, 0], ['Page Not Available', 1, 0], ['Seite nicht verfügbar', 1, 0], ['Es tut uns leid. Die von dir angeforderte Seite ist nicht da', 2, 0], ['Access Denied', 5, 0], ['Access Denied', 1, 8], ['www-lg-com-de-x', 0, 0]]) assert.equal(f(...x), true, x[0]);
  for (const x of [['ตู้เย็น', 0, 6], ['4.5 cu. ft. Washer', 13, 0], ['LG 404L Fridge', 9, 5]]) assert.equal(f(...x), false, x[0]);
  for (const u of ['sg/care-accessories/tvs/remote-control/akb76039305/', 'de/haushaltsgeraete-zubehoer/dstbk/', 'de/tvs-und-soundbars/tv-zubehoer/fc25xa/']) assert.equal(check.isPart('https://www.lg.com/' + u), true, u);
  for (const u of ['th/laundry/washing-machines/fdv1110b/', 'sg/tvs-soundbars/oled-evo/oled55c6psa/']) assert.equal(check.isPart('https://www.lg.com/' + u), false, u);
});

test('server: failed crawls and parts are marked and are not "Write PDP info" targets', async (t) => {
  const cr = require('../crawler-routes'), cat = require('../bulk-catalog'), dirs = [], id = 'qa' + process.pid;
  t.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); cat.invalidate(); });
  const put = (url, title, n) => { const s = cr.slugify(url), d = path.join(cr.OUT_DIR, s); fs.mkdirSync(d, { recursive: true }); dirs.push(d); fs.writeFileSync(path.join(d, 'source.json'), JSON.stringify({ url, crawled_at: 1 })); fs.writeFileSync(path.join(d, 'mirror.json'), JSON.stringify({ product_title: title, sections: [], _gallery: Array(n).fill({ pc_url: 'x' }) })); return s; };
  const bad = put(`https://www.lg.com/sg/tvs/${id}x/`, 'Page Not Found', 0), part = put(`https://www.lg.com/sg/care-accessories/tvs/${id}r/`, 'Remote', 3), ok = put(`https://www.lg.com/sg/tvs/${id}ok/`, 'TV', 3);
  cat.invalidate(); const p = cat.productIndex().products;
  assert.deepEqual([p[bad].failed, p[bad].part, p[part].part, p[part].failed, p[ok].failed, p[ok].part], [true, undefined, true, undefined, undefined, undefined]);
  const app = require('express')(); app.use(require('../sg-listing').router); const srv = app.listen(0); await new Promise((r) => srv.once('listening', r)); t.after(() => srv.close());
  const st = async (s) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/v1/sg-text?country=sg&slug=${s}`); const j = await r.json().catch(() => ({})); return [r.status, (j.products || []).length]; };
  assert.deepEqual([(await st(ok))[1], (await st(bad))[1], (await st(part))[1]], [1, 0, 0]);
});

const row = (country, m, title, extra = {}) => ({ slug: `${country}-${m}`, url: `https://www.lg.com/${country}/tvs/${m}/`, title, country, crawled_at: 1765000000, path: ['MS', 'TVs'], ...extra });
test('hub: tabs, status, counts and "Crawl again"', { skip, timeout: 60000 }, async (t) => {
  const { open } = await start(t); const crawls = [];
  const trash = (m, recrawled) => ({ slug: 'th-' + m, url: `https://www.lg.com/th/tvs/${m}/`, country: 'th', model: m.toUpperCase(), title: '', stamp: '2026', deleted_at: 1765000000, recrawled });
  const { p } = await open('editor', '/clia/', { routes: [[/th-live\.json/, (r) => r.fulfill({ status: 404, body: '' })],
    [/\/api\/v1\/products$/, (r) => r.fulfill({ json: { products: [row('th', 'aa1', 'First TV'), row('th', 'aa2', 'Second TV'), row('th', 'akb1', 'Remote', { part: true }), row('th', 'y', 'Page Not Found', { failed: true })] } })],
    [/products-trash$/, (r) => r.fulfill({ json: { items: [trash('old1', false), trash('aa1', true)] } })],
    [/\/api\/v1\/crawl$/, (r) => { crawls.push(r.request().postDataJSON().url); r.fulfill({ status: 500, json: {} }); }]] });
  const tabs = () => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#viewTabs [data-tab]')].map((b) => [b.dataset.tab, +b.querySelector('b').textContent])));
  await p.waitForFunction(() => document.querySelector('[data-tab=trash]')); const names = () => p.locator('#pl tr b').allTextContents();
  assert.deepEqual(await tabs(), { all: 2, part: 1, fail: 1, trash: 1 }); assert.deepEqual((await names()).sort(), ['AA1', 'AA2']);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + 'fail0.png' });
  await p.evaluate(() => sch('second')); assert.equal((await tabs()).all, 1, 'All counts what the search shows'); await p.evaluate(() => sch(''));
  await p.evaluate(() => { fltOff.add(CliaTax.leafId(['MS', 'TVs'])); renderList(); }); assert.equal((await tabs()).all, 0, 'All counts what the filter shows'); await p.evaluate(() => { fltOff.clear(); renderList(); });
  await p.click('[data-tab=part]'); assert.deepEqual(await names(), ['AKB1']);
  await p.click('[data-tab=fail]'); assert.deepEqual(await names(), ['Y']); assert.equal(await p.locator('#pl .st-ok').count(), 0); assert.equal(await p.locator('#pl .st-fail').count(), 1);
  await p.click('#pl tr'); await p.waitForSelector('.crawl-box .crawl-btn'); assert.equal(await p.locator('#rp .ch-main').count(), 0, 'no marketplace buttons');
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + 'fail1.png' });
  await p.click('.crawl-box .crawl-btn'); await p.waitForTimeout(400); assert.deepEqual(crawls, ['https://www.lg.com/th/tvs/y/']);
});
