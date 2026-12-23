// 막힘 모드 (lg-fetch.js, 2026-12-20): lg.com 이 연달아 막으면 직접 받기는 2분에 한 번만 시험 · 나머지는 바로 Firecrawl
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.FIRECRAWL_API_KEY = process.env.FIRECRAWL_API_KEY || 'fc-test';
delete process.env.LG_VIA; delete process.env.LG_DIRECT; delete process.env.LG_FIRECRAWL_FALLBACK;
const lf = require('../lg-fetch');

function setup(t, cffi) {
  const calls = { cffi: 0, fc: 0 };
  const o = { cffi: lf.cffi, firecrawl: lf.firecrawl };
  lf.cffi = async (url) => { calls.cffi++; return cffi(url); };
  lf.firecrawl = async (url) => { calls.fc++; return { statusCode: 200, url, html: '<html>fc</html>', via: 'firecrawl' }; };
  lf._reset();
  t.after(() => { Object.assign(lf, o); lf._reset(); });
  return calls;
}
const blocked = (url) => ({ statusCode: 403, url, html: '', via: 'cffi', blocked: true });
const ok = (url) => ({ statusCode: 200, url, html: '<html>ok</html>', via: 'cffi' });

test('after 3 blocks in a row, lg.com is not asked again until the probe time — Firecrawl answers', async (t) => {
  const calls = setup(t, blocked);
  for (let i = 0; i < 3; i++) assert.equal((await lf.page('https://www.lg.com/th/a/' + i)).via, 'firecrawl');
  assert.deepEqual(calls, { cffi: 3, fc: 3 });
  assert.ok(lf._blk.on > 0, 'blocked mode on');
  for (let i = 0; i < 5; i++) assert.equal((await lf.page('https://www.lg.com/th/b/' + i)).via, 'firecrawl');
  assert.deepEqual(calls, { cffi: 3, fc: 8 }, 'no more lg.com requests while blocked');
  assert.equal(lf.usage().skipped, 5);
});

test('fc=0 in blocked mode answers blocked (403) at once — the pipeline calls Firecrawl itself', async (t) => {
  const calls = setup(t, blocked);
  for (let i = 0; i < 3; i++) await lf.page('https://www.lg.com/th/a/' + i, { fallback: false });
  const r = await lf.page('https://www.lg.com/th/x/', { fallback: false });
  assert.equal(r.statusCode, 403); assert.equal(r.blocked, true); assert.equal(r.via, 'skip');
  assert.deepEqual(calls, { cffi: 3, fc: 0 });
});

test('the probe goes to lg.com after the probe time; a good answer ends blocked mode', async (t) => {
  let block = true;
  const calls = setup(t, (u) => (block ? blocked(u) : ok(u)));
  for (let i = 0; i < 3; i++) await lf.page('https://www.lg.com/th/a/' + i);
  lf._blk.probeAt = Date.now() - 10 * 60 * 1000;   // 시험 차례
  block = false;
  assert.equal((await lf.page('https://www.lg.com/th/p/')).via, 'cffi');
  assert.equal(lf._blk.on, 0, 'back to direct');
  assert.equal((await lf.page('https://www.lg.com/th/q/')).via, 'cffi');
  assert.equal(calls.cffi, 5);
});

test('a 404 is not a block — it never starts blocked mode', async (t) => {
  setup(t, (u) => ({ statusCode: 404, url: u, html: '<title>404</title>', via: 'cffi' }));
  for (let i = 0; i < 5; i++) assert.equal((await lf.page('https://www.lg.com/th/g/' + i)).statusCode, 404);
  assert.equal(lf._blk.on, 0);
});
