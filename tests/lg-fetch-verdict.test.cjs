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

test('LG_DIRECT=only rolls back to the old direct requests (no curl_cffi worker, old page check, old image fetch)', async (t) => {
  process.env.LG_DIRECT = 'only';
  t.after(() => { delete process.env.LG_DIRECT; });
  const seen = [];
  t.mock.method(global, 'fetch', async (u, o) => {
    seen.push({ u: String(u), redirect: o && o.redirect, ua: o && o.headers && o.headers['User-Agent'] });
    return new Response('<html><head><title>x</title></head>', { status: 200, headers: { 'content-type': 'text/html' } });
  });
  t.mock.method(lf, 'cffi', async () => { throw new Error('worker must not be used'); });
  // 페이지 확인: 예전 verifyNode (redirect manual, UA 없이 Accept 만)
  await match._verifyPage(new URL(U));
  assert.equal(seen[0].redirect, 'manual');
  assert.equal(seen[0].ua, undefined);
  // lg-fetch 자체도 예전처럼 Node fetch 한 번
  const r = await lf.page('https://www.lg.com/sg/sitemap.xml');
  assert.equal(r.via, 'legacy');
  // 이미지 사본: 예전 https.get(fetchOnce) 을 쓴다 — viaLgFetch(lg-fetch.binary) 를 부르지 않음
  const ic = require('../image-cache');
  t.mock.method(lf, 'binary', async () => { throw new Error('new path must not be used'); });
  await assert.rejects(ic.fetchRemote(new URL('https://www.lg.com/content/dam/x.jpg')), (e) => !/new path/.test(e.message));
});
