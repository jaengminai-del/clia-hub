// TH · SG PDP 직접 1순위 (2026-12-14) — 서버 lg-fetch 의 fc=0: 직접이 막혀도 Firecrawl 폴백을 하지 않는다 (파이프라인이 마지막에 따로 부른다)
//   유료 Firecrawl 은 부르지 않는다 (lf.firecrawl · lf.cffi 를 바꿔 끼운다)
process.env.FIRECRAWL_API_KEY = process.env.FIRECRAWL_API_KEY || 'fc-test';
delete process.env.LG_FIRECRAWL_FALLBACK; delete process.env.LG_VIA; delete process.env.LG_DIRECT;
const { test } = require('node:test');
const assert = require('node:assert/strict');
const lf = require('../lg-fetch');
const U = 'https://www.lg.com/th/laundry/top-load-washing-machine/tx2723st5j/';

test('page(fallback:false): blocked direct result comes back as is, Firecrawl not called', async (t) => {
  t.mock.method(lf, 'cffi', async () => ({ statusCode: 403, url: U, html: '<title>Access Denied</title>', via: 'cffi', blocked: true }));
  const fc = t.mock.method(lf, 'firecrawl', async () => { throw new Error('Firecrawl must not be called'); });
  const r = await lf.page(U, { fallback: false });
  assert.equal(r.statusCode, 403);
  assert.equal(fc.mock.callCount(), 0);
});

test('page() default (other callers, PDP_FETCH_ORDER=firecrawl): Firecrawl stays the last fallback', async (t) => {
  t.mock.method(lf, 'cffi', async () => ({ statusCode: 403, url: U, html: '', via: 'cffi', blocked: true }));
  const fc = t.mock.method(lf, 'firecrawl', async () => ({ statusCode: 200, url: U, html: '<html>ok</html>', via: 'firecrawl' }));
  const r = await lf.page(U);
  assert.equal(r.via, 'firecrawl');
  assert.equal(fc.mock.callCount(), 1);
});

test('page(fallback:false): direct success is used, Firecrawl not called', async (t) => {
  t.mock.method(lf, 'cffi', async () => ({ statusCode: 200, url: U, html: '<html>product</html>', via: 'cffi' }));
  const fc = t.mock.method(lf, 'firecrawl', async () => { throw new Error('Firecrawl must not be called'); });
  assert.equal((await lf.page(U, { fallback: false })).via, 'cffi');
  assert.equal(fc.mock.callCount(), 0);
});

test('server route passes fc=0 as fallback:false', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'server.js'), 'utf8');
  const route = src.slice(src.indexOf("app.get('/api/v1/lg-fetch'"), src.indexOf("app.get('/api/v1/lg-fetch'") + 1200);
  assert.match(route, /fallback: req\.query\.fc !== '0'/);
});
