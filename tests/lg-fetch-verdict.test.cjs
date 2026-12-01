// lg.com 페이지 확인 판정 — 직접(curl_cffi) 결과와 Firecrawl 폴백 결과를 다르게 (2026-12-01 Railway 측정)
process.env.LG_FIRECRAWL_FALLBACK = '0';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const lf = require('../lg-fetch');
const match = require('../bulk-check-match');
const U = 'https://www.lg.com/sg/tvs-soundbars/oled-evo/oled48c6psa/';
const head = (canon, product = true) => `<html><head><link rel="canonical" href="${canon}">${product ? '<script type="application/ld+json">{"@type":"Product"}</script>' : ''}</head><body>`;
async function verdict(r) {
  const orig = lf.page; lf.page = async () => r;
  try { return await match._verifyPage(new URL(U)); } finally { lf.page = orig; }
}

test('direct: public product, other canonical, 404, redirect to a category', async () => {
  assert.equal(await verdict({ via: 'cffi', statusCode: 200, url: U, html: head(U) }), true);
  assert.equal(await verdict({ via: 'cffi', statusCode: 200, url: U, html: head('https://www.lg.com/sg/tvs-soundbars/oled-evo/oled55c6psa/') }), false);
  assert.equal(await verdict({ via: 'cffi', statusCode: 404, url: U, html: '' }), false);
  assert.equal(await verdict({ via: 'cffi', statusCode: 200, url: 'https://www.lg.com/sg/tvs-soundbars/', html: head('https://www.lg.com/sg/tvs-soundbars/', false) }), false);
  assert.equal(await verdict({ via: 'cffi', statusCode: 403, url: U, html: '' }), null);
});

test('Firecrawl fallback never marks a product gone except on 404/410', async () => {
  assert.equal(await verdict({ via: 'firecrawl', statusCode: 200, url: U, html: head(U) }), true);
  // Firecrawl 이 다른 주소 · 다른 정식 주소를 돌려줘도 '없음'이 아니라 '확인 못 함'
  assert.equal(await verdict({ via: 'firecrawl', statusCode: 200, url: 'https://www.lg.com/sg/', html: head('https://www.lg.com/sg/', false) }), null);
  assert.equal(await verdict({ via: 'firecrawl', statusCode: 200, url: U, html: head('https://www.lg.com/sg/tvs-soundbars/') }), null);
  assert.equal(await verdict({ via: 'firecrawl', statusCode: 404, url: U, html: '' }), false);
});
