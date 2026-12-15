// 배너 디자이너용 lg.com 접속 빌려주기 (2026-12-15, lg-proxy.js) — 토큰 · lg.com 주소만 · 낮은 우선순위 · 크기 · 시간 상한 · 저장 없음
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const TOKEN = 'test-proxy-token-123';
const JPG = fs.readFileSync(path.join(__dirname, 'fixtures', 'pdp-html', '3e96cf02d46a8b6314a3', 'slice-01.jpg'));

function fresh() {
  for (const m of ['../lg-proxy', '../lg-rate', '../lg-fetch']) delete require.cache[require.resolve(m)];
  return require('../lg-proxy');
}
async function serve(t, router) {
  const app = express(); app.use(router);
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}`;
  return (body, headers = { 'x-lg-proxy-token': TOKEN }) => fetch(`${base}/api/v1/lg-proxy`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
}

test('off without LG_PROXY_TOKEN; wrong or missing token is 401', async (t) => {
  delete process.env.LG_PROXY_TOKEN;
  const px = fresh(); let calls = 0; px.fetch = async () => { calls++; return {}; };
  const post = await serve(t, px.router);
  let r = await post({ url: 'https://www.lg.com/uk/' });
  assert.equal(r.status, 503); assert.equal((await r.json()).error, 'disabled');
  process.env.LG_PROXY_TOKEN = TOKEN;
  r = await post({ url: 'https://www.lg.com/uk/' }, { 'x-lg-proxy-token': 'nope' });
  assert.equal(r.status, 401); assert.equal(r.headers.get('x-lg-proxy-error'), 'token');
  r = await post({ url: 'https://www.lg.com/uk/' }, {});
  assert.equal(r.status, 401);
  assert.equal(calls, 0, 'nothing reaches lg.com');
});

test('only lg.com addresses — no open proxy', async (t) => {
  process.env.LG_PROXY_TOKEN = TOKEN;
  const px = fresh(); let calls = 0; px.fetch = async () => { calls++; return { statusCode: 200, html: 'x' }; };
  const post = await serve(t, px.router);
  const refused = {
    'https://example.com/': 403, 'https://www.lg.com.evil.com/uk/': 403, 'https://evil.com/?u=https://www.lg.com/': 403, 'https://notlg.com/': 403,
    'https://www.lge.co.kr/': 403, 'https://privacy.lg.com/': 403,
    'http://www.lg.com/uk/': 400, 'https://www.lg.com:8443/uk/': 400, 'https://user:pw@www.lg.com/uk/': 400, 'file:///etc/passwd': 400,
    'http://127.0.0.1:8080/api/v1/lg-slot': 400, 'not a url': 400, '': 400,
  };
  for (const [u, code] of Object.entries(refused)) {
    const r = await post({ url: u });
    assert.equal(r.status, code, u);
  }
  assert.equal(calls, 0);
  for (const u of ['https://www.lg.com/uk/tvs/oled83b65la/', 'https://lg.com/th/', 'https://media.us.lg.com/x.jpg', 'https://gscs-b2c.lge.com/a.png']) {
    assert.equal((await post({ url: u })).status, 200, u);
  }
  process.env.LG_PROXY_HOSTS = 'images.lg.example';
  assert.ok(!px.checkUrl('https://images.lg.example/a.jpg').error, 'extra host by setting');
  delete process.env.LG_PROXY_HOSTS;
});

test('passes status, content-type and body through; low priority; no Firecrawl; nothing stored', async (t) => {
  process.env.LG_PROXY_TOKEN = TOKEN;
  const px = fresh();
  const seen = [];
  px.fetch = async (url, kind) => {
    seen.push({ url, kind });
    if (kind === 'image') return { statusCode: 200, url, contentType: 'image/jpeg', buf: JPG, via: 'cffi' };
    if (/gone/.test(url)) return { statusCode: 404, url, contentType: 'text/html', html: '<h1>Not found</h1>', via: 'cffi' };
    if (/\.json$/.test(url)) return { statusCode: 200, url, contentType: 'application/json', html: '{"a":1}', via: 'cffi' };
    if (/blocked/.test(url)) return { statusCode: 403, url, contentType: 'text/html', html: '<title>Access Denied</title>', via: 'cffi', blocked: true };
    return { statusCode: 200, url: url.replace('/old/', '/new/'), contentType: 'text/html; charset=utf-8', html: '<html>£ ฿ OLED83B65LA</html>', via: 'cffi' };
  };
  const post = await serve(t, px.router);
  let r = await post({ url: 'https://www.lg.com/uk/old/oled83b65la/' });
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/html/);
  assert.equal(await r.text(), '<html>£ ฿ OLED83B65LA</html>');
  assert.equal(r.headers.get('x-lg-url'), 'https://www.lg.com/uk/new/oled83b65la/');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  r = await post({ url: 'https://www.lg.com/content/dam/channel/wcms/th/a.jpg' });
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(JPG), 'image bytes unchanged');
  r = await post({ url: 'https://www.lg.com/uk/gone/' });
  assert.equal(r.status, 404); assert.equal(r.headers.get('x-lg-proxy-error'), null, 'lg.com 404, not ours');
  r = await post({ url: 'https://www.lg.com/uk/x.json' });
  assert.deepEqual(await r.json(), { a: 1 });
  r = await post({ url: 'https://www.lg.com/uk/blocked/' });
  assert.equal(r.status, 403); assert.equal(r.headers.get('x-lg-blocked'), '1');
  r = await post({ url: 'https://www.lg.com/uk/content/x', kind: 'image' });
  assert.deepEqual(seen.map((x) => x.kind), ['html', 'image', 'html', 'html', 'html', 'image']);
  // 저장 없음: 이 모듈은 파일 · 버킷을 쓰지 않는다
  const src = fs.readFileSync(path.join(__dirname, '..', 'lg-proxy.js'), 'utf8');
  assert.ok(!/crawl-store|writeFile|image-cache|media-cache/.test(src.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '')), 'no storage in lg-proxy.js');
});

test('redirect off lg.com, too large, timeout, busy', async (t) => {
  process.env.LG_PROXY_TOKEN = TOKEN;
  process.env.LG_PROXY_MAX_BYTES = '2048';
  process.env.LG_PROXY_TIMEOUT_MS = '1000';
  process.env.LG_PROXY_MAX_PENDING = '2';
  t.after(() => { delete process.env.LG_PROXY_MAX_BYTES; delete process.env.LG_PROXY_TIMEOUT_MS; delete process.env.LG_PROXY_MAX_PENDING; });
  const px = fresh();
  px.fetch = async (url) => {
    if (/redir/.test(url)) return { statusCode: 200, url: 'https://evil.example/', html: 'secret' };
    if (/big/.test(url)) return { statusCode: 200, url, html: 'x'.repeat(5000) };
    if (/slow/.test(url)) return new Promise((r) => setTimeout(() => r({ statusCode: 200, url, html: 'late' }), 1500));
    return { statusCode: 200, url, html: 'ok' };
  };
  const post = await serve(t, px.router);
  let r = await post({ url: 'https://www.lg.com/uk/redir/' });
  assert.equal(r.status, 502); const j = await r.json(); assert.equal(j.error, 'redirect_off_lg'); assert.ok(!JSON.stringify(j).includes('secret'));
  r = await post({ url: 'https://www.lg.com/uk/big/' });
  assert.equal(r.status, 413);
  const slow = [post({ url: 'https://www.lg.com/uk/slow/1' }), post({ url: 'https://www.lg.com/uk/slow/2' })];
  await new Promise((res) => setTimeout(res, 100));
  r = await post({ url: 'https://www.lg.com/uk/ok/' });
  assert.equal(r.status, 429); assert.equal((await r.json()).error, 'busy'); assert.ok(+r.headers.get('retry-after') >= 2);
  const [a] = await Promise.all(slow);
  assert.equal(a.status, 504); assert.equal((await a.json()).error, 'timeout');
  await new Promise((res) => setTimeout(res, 600));   // 늦은 lg.com 응답이 끝나야 자리가 빈다
  assert.equal((await post({ url: 'https://www.lg.com/uk/ok/' })).status, 200);
});

const maxIn1s = (ts) => { let m = 0, j = 0; ts = ts.slice().sort((a, b) => a - b); for (let i = 0; i < ts.length; i++) { while (ts[i] - ts[j] >= 1000) j++; m = Math.max(m, i - j + 1); } return m; };

test('lg-rate: the low line never starves — a share per 1-second window even while the normal line stays full; cap of 10/s holds', async () => {
  delete require.cache[require.resolve('../lg-rate')];
  const r = require('../lg-rate'); r._reset();
  const ts = [], lowTs = [], normTs = [];
  let lowNow = 0, lowMax = 0, stop = false;
  // 크롤: 보통 줄을 늘 30개 이상으로 채운다 (운영 12-15: queued 38)
  const crawl = async () => { while (!stop) { const rel = await r.acquire(); const t = Date.now(); ts.push(t); normTs.push(t); await new Promise((x) => setTimeout(x, 40)); rel(200); } };
  const crawlers = Array.from({ length: 34 }, crawl);
  await new Promise((x) => setTimeout(x, 200));
  const t0 = Date.now();
  const lows = Array.from({ length: 6 }, (_, i) => r.acquire({ low: true }).then(async (rel) => {
    const t = Date.now(); ts.push(t); lowTs.push(t - t0); lowNow++; lowMax = Math.max(lowMax, lowNow);
    await new Promise((x) => setTimeout(x, 300)); lowNow--; rel(200);
  }));
  await Promise.all(lows);
  stop = true; await Promise.all(crawlers);
  assert.ok(r.stats().queued >= 0);
  assert.equal(r.stats().lowStarted, 6);
  assert.ok(lowTs[0] < 1500, `first low started after ${lowTs[0]}ms`);
  assert.ok(lowTs[5] < 9000, `6 lows took ${lowTs[5]}ms`);
  assert.ok(lowMax <= 2, `low in flight ${lowMax}`);
  assert.ok(maxIn1s(ts) <= 8, `max ${maxIn1s(ts)} in 1s`);
  // 크롤 몫: 낮은 줄이 가져간 것은 6개뿐 — 같은 시간 동안 보통 줄은 계속 돌았다
  const during = normTs.filter((t) => t >= t0 && t <= t0 + lowTs[5]).length;
  assert.ok(during >= Math.floor((lowTs[5] / 1100) * 8) - 6 - 2, `crawl kept ${during} starts`);
  r._reset();
});

test('lg-rate: a request that waits too long leaves the line and never reaches lg.com', async () => {
  delete require.cache[require.resolve('../lg-rate')];
  const r = require('../lg-rate'); r._reset();
  process.env.LG_RATE_LOW_CONC = '1';
  const hold = await r.acquire({ low: true });                    // 낮은 자리 하나를 쥐고 있는 동안
  const normals = Array.from({ length: 3 }, () => r.acquire().then((rel) => rel(200)));
  await assert.rejects(r.acquire({ low: true, maxWaitMs: 300 }), (e) => e.queueTimeout === true);
  assert.equal(r.stats().lowQueued, 0, 'left the line');
  assert.equal(r.stats().lowExpired, 1);
  hold(200); await Promise.all(normals);
  assert.equal(r.stats().lowStarted, 1, 'the expired one never started');
  delete process.env.LG_RATE_LOW_CONC;
  r._reset();
});

test('proxy: long queue → 429 queue_busy with Retry-After instead of waiting 45s; X-Queue-Ms and X-LG-Ms split the time', async (t) => {
  process.env.LG_PROXY_TOKEN = TOKEN; process.env.LG_PROXY_QUEUE_MS = '600';
  t.after(() => { delete process.env.LG_PROXY_QUEUE_MS; });
  const px = fresh();
  let open = true;
  px.acquire = (ms) => (open ? Promise.resolve(() => {}) : new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('q'), { queueTimeout: true })), ms)));
  px.fetch = async (url) => { await new Promise((x) => setTimeout(x, 120)); return { statusCode: 200, url, html: 'ok' }; };
  const post = await serve(t, px.router);
  let r = await post({ url: 'https://www.lg.com/uk/sitemap.xml' });
  assert.equal(r.status, 200);
  assert.ok(+r.headers.get('x-lg-ms') >= 100 && +r.headers.get('x-queue-ms') < 100, `${r.headers.get('x-queue-ms')} / ${r.headers.get('x-lg-ms')}`);
  open = false;
  const t0 = Date.now();
  r = await post({ url: 'https://www.lg.com/th/sitemap.xml' });
  assert.equal(r.status, 429); assert.equal((await r.json()).error, 'queue_busy');
  assert.ok(Date.now() - t0 < 2000, 'answered quickly');
  assert.ok(+r.headers.get('retry-after') >= 2);
});

test('end to end through lg-fetch (plain): one slot per request (held), CLIA-Bot UA, designer starts while crawl keeps the line full', async (t) => {
  const seen = [];
  const lg = http.createServer((req, res) => {
    seen.push({ path: req.url, ua: req.headers['user-agent'], low: req.headers['x-clia-lg-low'], held: req.headers['x-clia-lg-slot-held'], t: Date.now() });
    setTimeout(() => { if (/\.jpg$/.test(req.url)) { res.setHeader('Content-Type', 'image/jpeg'); res.end(JPG); } else { res.setHeader('Content-Type', 'text/html'); res.end('<html>pdp</html>'); } }, 20);
  });
  await new Promise((r) => lg.listen(0, '127.0.0.1', r));
  t.after(() => lg.close());
  const port = lg.address().port;
  const f0 = globalThis.fetch;
  process.env.LG_VIA = 'plain'; process.env.LG_PROXY_TOKEN = TOKEN; process.env.LG_FIRECRAWL_FALLBACK = '0';
  globalThis.fetch = async (input, init) => {   // www.lg.com → 이 시험 서버 (네트워크로 나가지 않는다). 최종 주소는 lg.com 그대로 보이게
    const res = await f0(String(input).replace(/^https:\/\/www\.lg\.com/, `http://127.0.0.1:${port}`), init);
    if (/^https:\/\/www\.lg\.com/.test(String(input))) Object.defineProperty(res, 'url', { value: String(input) });
    return res;
  };
  const px = fresh();
  const rate = require('../lg-rate'); rate._reset(); rate.install();
  t.after(() => { globalThis.fetch = f0; delete process.env.LG_VIA; delete process.env.LG_FIRECRAWL_FALLBACK; rate._reset(); });
  const post = await serve(t, px.router);
  // 크롤 · 벌크가 lg.com 요청 40개를 줄 세운 상태에서 디자이너 요청 2개
  const crawl = Array.from({ length: 40 }, (_, i) => fetch(`https://www.lg.com/th/crawl/${i}/`).then((x) => x.text()));
  await new Promise((x) => setTimeout(x, 50));
  const t0 = Date.now();
  const [r1, r2] = await Promise.all([post({ url: 'https://www.lg.com/uk/sitemap.xml' }), post({ url: 'https://www.lg.com/content/dam/channel/wcms/th/a.jpg' })]);
  const designerMs = Date.now() - t0;
  await Promise.all(crawl);
  assert.equal(r1.status, 200); assert.equal(await r1.text(), '<html>pdp</html>');
  assert.equal(r2.status, 200); assert.ok(Buffer.from(await r2.arrayBuffer()).equals(JPG));
  assert.ok(designerMs < 3000, `designer done in ${designerMs}ms while 40 crawl requests were queued`);
  assert.ok(rate.stats().queued === 0);
  assert.equal(seen.length, 42, 'one lg.com request per proxy call');
  assert.equal(rate.stats().started, 42, 'each counted once (held slot, not twice)');
  assert.ok(seen.every((x) => x.ua === rate.UA), 'CLIA-Bot UA');
  assert.ok(seen.every((x) => x.low === undefined && x.held === undefined), 'internal markers never leave the server');
  assert.ok(maxIn1s(seen.map((x) => x.t)) <= 8);
  // stats: 낮은 줄 시작 수 · 평균 대기 · 최근 1분
  const base = (await post({ url: 'https://example.com/' })).url.replace(/\/api\/v1\/lg-proxy$/, '');
  const st = await (await fetch(`${base}/api/v1/lg-proxy/stats`, { headers: { 'x-lg-proxy-token': TOKEN } })).json();
  assert.equal(st.lgRate.lowStarted, 2);
  assert.equal(st.lastMinute.done, 2);
  for (const k of ['avgQueueMs', 'avgLgMs', 'queueTimeouts']) assert.equal(typeof st[k], 'number', k);
  for (const k of ['lowAvgWaitMs', 'lowMaxWaitMs', 'lowOldestWaitMs', 'lowExpired']) assert.equal(typeof st.lgRate[k], 'number', k);
  assert.deepEqual(Object.keys(st.lgRate.lastMinute).sort(), ['low', 'normal']);
});
