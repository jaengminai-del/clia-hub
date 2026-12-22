// 벌크 SKU 연결 (2026-12-22): TikTok 'SKU information actions' 칸 · 접미사 전용 페이지(사은품 · 묶음)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../bulk-catalog');
const sitemap = require('../bulk-sitemap');
const match = require('../bulk-check-match');
const routes = require('../bulk-routes');

const u = (m) => `https://www.lg.com/th/tvs/${m}/`;
const PAGES = ['oled42c6psa', 'oled42c6psa-grab', 'wt2116shbb'];
const pages = new Map(PAGES.map((m) => [catalog.norm(m), [{ url: u(m), lastmod: '' }]]));
const index = (models) => {
  const products = Object.fromEntries(models.map((m) => [m, { slug: m, url: u(m), country: 'th', model: m.toUpperCase() }]));
  return { products, byModel: new Map(models.map((m) => [catalog.norm(m), [m]])) };
};
const select = async (sku, idx, extra = {}) => {
  const r = await match.select({ cols: {}, rows: [{ row: 1, sku, ...extra }] }, 'th', idx, async () => true);
  return (r.hits.get(1) || []).map((p) => p.url);
};

test('TikTok: the Seller SKU column, not "SKU information actions" (Update(1)) or the numeric SKU ID', () => {
  const keys = ['product_id', 'product_name', 'product_status', 'sku_action', 'sku_id', 'product_description', 'seller_sku'];
  const names = ['Product ID', 'Product name', 'Product status', 'SKU information actions', 'SKU ID', 'Product description', 'Seller SKU'];
  const row = ['1731880023456789011', 'LG TV', 'Live(1)', 'Update(1)', '1731880023456790011', '<p>x</p>', 'OLED42C6PSA.ATM.EATH.TH.C'];
  const cells = (a) => new Map(a.map((v, i) => [i + 1, v]));
  assert.equal(routes.detect({ rows: new Map([[1, cells(keys)], [3, cells(names)], [6, cells(row)]]) }).found.sku, 7);
  // 판매자 SKU 칸이 없으면 동작 칸을 대신 쓰지 않는다
  assert.equal(routes.detect({ rows: new Map([[1, cells(keys.slice(0, 6))], [3, cells(names.slice(0, 6))], [6, cells(row.slice(0, 6))]]) }).found.sku, null);
  // 'Seller SKU' 가 아닌 그냥 'SKU' 칸도 예전처럼 찾는다
  assert.equal(routes.detect({ rows: new Map([[1, cells(['Product ID', 'SKU'])], [2, cells(['12345', 'A1B2C3'])]]) }).found.sku, 2);
});

test('Check: a suffix with its own LG.com page wins over the base model; other suffixes still go to the base model', async (t) => {
  t.mock.method(sitemap, 'index', async () => ({ idx: pages }));
  const idx = index(['oled42c6psa', 'wt2116shbb', 'gnx-b202', 'gnx']);
  assert.deepEqual(await select('OLED42C6PSA.GRAB.EATH.TH.C', idx), [u('oled42c6psa-grab')]);
  assert.deepEqual(await select('OLED42C6PSA.ATM.EATH.TH.C', idx), [u('oled42c6psa')]);
  assert.deepEqual(await select('OLED42C6PSA', idx), [u('oled42c6psa')]);
  assert.deepEqual(await select('OLED42C6PSA.GRAB + WT2116SHBB.ABC', idx, { bundle: true }), [u('oled42c6psa-grab'), u('wt2116shbb')]);
});

test('Check without a sitemap: the crawled suffix product, not the base model', async (t) => {
  t.mock.method(sitemap, 'index', async () => { throw new Error('blocked'); });
  assert.deepEqual(await select('OLED42C6PSA.GRAB.EATH.TH.C', index(['oled42c6psa', 'oled42c6psa-grab'])), [u('oled42c6psa-grab')]);
  assert.deepEqual(await select('OLED42C6PSA.ATM.EATH.TH.C', index(['oled42c6psa', 'oled42c6psa-grab'])), [u('oled42c6psa')]);
});

test('matchRow: same rule for crawled products', () => {
  const idx = index(['oled42c6psa', 'oled42c6psa-grab']);
  assert.deepEqual(catalog.matchRow({ sku: 'OLED42C6PSA.GRAB.EATH.TH.C' }, idx).candidates, ['oled42c6psa-grab']);
  assert.deepEqual(catalog.matchRow({ sku: 'OLED42C6PSA.ATM' }, idx).candidates, ['oled42c6psa']);
});
