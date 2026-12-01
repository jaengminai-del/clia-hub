// lg.com 요청은 Firecrawl 로 (lg-fetch.js): 페이지 rawHtml · 파일 rawBase64 · 키 없음 · LG_DIRECT 폴백 — 업로드 매칭의 페이지 확인도 그 길로
const { test } = require('node:test');
const assert = require('node:assert/strict');
const lf = require('../lg-fetch');

function setup(t, env) {
  const old = { key: process.env.FIRECRAWL_API_KEY, direct: process.env.LG_DIRECT, post: lf.post, dir: lf.direct };
  t.after(() => { process.env.FIRECRAWL_API_KEY = old.key || ''; if (old.direct == null) delete process.env.LG_DIRECT; else process.env.LG_DIRECT = old.direct; lf.post = old.post; lf.direct = old.dir; });
  process.env.FIRECRAWL_API_KEY = 'fc-test';
  if (env.LG_DIRECT == null) delete process.env.LG_DIRECT; else process.env.LG_DIRECT = env.LG_DIRECT;
  const calls = [], direct = [];
  lf.post = async (p, body) => { calls.push({ p, body }); return env.post(p, body); };
  lf.direct = async (url, o) => { direct.push(url); return env.direct ? env.direct(url, o) : { body: '', statusCode: 200, url, contentType: '' }; };
  return { calls, direct };
}

test('pages and files go through Firecrawl v2 by default; lg.com is never opened directly', async (t) => {
  const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const { calls, direct } = setup(t, { post: async (p, b) => (b.formats[0] === 'rawBase64'
    ? { success: true, data: { rawBase64: JPG.toString('base64'), metadata: { statusCode: 200, contentType: 'image/jpeg' } } }
    : { success: true, data: { rawHtml: '<html><head></head></html>', metadata: { statusCode: 200, url: 'https://www.lg.com/sg/x/' } } }) });
  assert.equal(lf.mode(), 'firecrawl');
  const pg = await lf.page('https://www.lg.com/sg/x/');
  assert.equal(pg.via, 'firecrawl'); assert.equal(pg.statusCode, 200); assert.match(pg.rawHtml, /<head>/);
  const f = await lf.binary('https://www.lg.com/content/dam/a.jpg');
  assert.deepEqual(f.buf, JPG); assert.equal(f.contentType, 'image/jpeg');
  assert.deepEqual(calls.map((c) => [c.p, c.body.formats[0], c.body.proxy]), [['/v2/scrape', 'rawHtml', 'auto'], ['/v2/scrape', 'rawBase64', 'auto']]);
  assert.equal(direct.length, 0);
});

test('when Firecrawl fails: error by default, direct only with LG_DIRECT=1; LG_DIRECT=only skips Firecrawl', async (t) => {
  const fail = async () => { throw Object.assign(new Error('firecrawl 500'), { status: 500 }); };
  let env = setup(t, { post: fail });
  await assert.rejects(lf.page('https://www.lg.com/sg/x/'));
  assert.equal(env.direct.length, 0);
  process.env.LG_DIRECT = '1';
  const r = await lf.page('https://www.lg.com/sg/x/');
  assert.equal(r.via, 'direct'); assert.equal(env.direct.length, 1);
  process.env.LG_DIRECT = 'only';
  const before = env.calls.length;
  await lf.binary('https://www.lg.com/a.jpg');
  assert.equal(env.calls.length, before);   // Firecrawl 을 부르지 않음
});

test('without FIRECRAWL_API_KEY nothing is sent and the error says why', async (t) => {
  const env = setup(t, { post: async () => ({ success: true, data: {} }) });
  process.env.FIRECRAWL_API_KEY = '';
  await assert.rejects(lf.page('https://www.lg.com/sg/x/'), (e) => e.setup && /FIRECRAWL_API_KEY/.test(e.message));
  assert.equal(env.calls.length, 0);
});

test('upload matching checks the page through Firecrawl: redirect to a category = gone, noindex = hidden, canonical page = public', async (t) => {
  const m = require('../bulk-check-match');
  const pages = {
    'https://www.lg.com/sg/washers/fc1/': { url: 'https://www.lg.com/sg/washers/', statusCode: 200, html: '<html><head><title>x</title></head>' },
    'https://www.lg.com/sg/washers/fc2/': { url: 'https://www.lg.com/sg/washers/fc2/', statusCode: 200, html: '<html><head><meta name="robots" content="noindex"></head>' },
    'https://www.lg.com/sg/washers/fc3/': { url: 'https://www.lg.com/sg/washers/fc3/', statusCode: 200, html: '<html><head><link rel="canonical" href="https://www.lg.com/sg/washers/fc3/"><script type="application/ld+json">{"@type":"Product"}</script></head>' },
    'https://www.lg.com/sg/washers/fc4/': { url: 'https://www.lg.com/sg/washers/fc4/', statusCode: 404, html: '' },
  };
  setup(t, { post: async (p, b) => { const x = pages[b.url]; return { success: true, data: { rawHtml: x.html, metadata: { statusCode: x.statusCode, url: x.url } } }; } });
  assert.equal(await m.publicPage('https://www.lg.com/sg/washers/fc1/'), false);
  assert.equal(await m.publicPage('https://www.lg.com/sg/washers/fc2/'), false);
  assert.equal(await m.publicPage('https://www.lg.com/sg/washers/fc3/'), true);
  assert.equal(await m.publicPage('https://www.lg.com/sg/washers/fc4/'), false);
});
