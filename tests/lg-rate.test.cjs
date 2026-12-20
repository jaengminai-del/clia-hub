// lg.com 속도 상한 (2026-12-14, lg-rate.js) — 화이트리스트 조건: 초당 10회를 넘지 않는다 (상한 8, 설정값)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');

const fresh = () => { delete require.cache[require.resolve('../lg-rate')]; return require('../lg-rate'); };
// 시작 시각 목록에서 어떤 1초 창의 최대 개수
const maxIn1s = (ts) => { let m = 0, j = 0; ts.sort((a, b) => a - b); for (let i = 0; i < ts.length; i++) { while (ts[i] - ts[j] >= 1000) j++; m = Math.max(m, i - j + 1); } return m; };

test('lg hosts: lg.com and every *.lg.com, extra asset hosts by setting; others are free', () => {
  const r = fresh();
  for (const u of ['https://www.lg.com/th/tvs/x/', 'https://lg.com/', 'https://gscs-b2c.lge.com.lg.com/a.jpg', 'https://media.us.lg.com/x.png']) assert.ok(r.isLgHost(u), u);
  for (const u of ['https://clia.lge-d2c.com/', 'https://notlg.com/', 'https://api.firecrawl.dev/v2/scrape', 'nonsense']) assert.ok(!r.isLgHost(u), u);
  process.env.LG_RATE_HOSTS = 'lge.com';
  assert.ok(r.isLgHost('https://gscs-b2c.lge.com/x.jpg'));
  delete process.env.LG_RATE_HOSTS;
  assert.equal(r.UA, 'Mozilla/5.0 (compatible; CLIA-Bot/1.0; +https://clia.lge-d2c.com)');
});

test('200 requests at once: no 1-second window has more than 8 starts, never more than 6 in flight', async () => {
  const r = fresh(); r._reset();
  const ts = []; let inFlight = 0, maxFlight = 0;
  await Promise.all(Array.from({ length: 60 }, async () => {
    const release = await r.acquire();
    ts.push(Date.now()); inFlight++; maxFlight = Math.max(maxFlight, inFlight);
    await new Promise((res) => setTimeout(res, 20 + Math.random() * 60));
    inFlight--; release(200);
  }));
  assert.ok(maxIn1s(ts) <= 8, `max ${maxIn1s(ts)} in 1s`);
  assert.ok(maxIn1s(ts) <= 10);
  assert.ok(maxFlight <= 6, `in flight ${maxFlight}`);
  assert.equal(r.stats().maxInWindow <= 8, true);
});

test('high lane (bulk Check, 2026-12-18): a waiting user request starts before a full normal queue, under the same caps', async () => {
  const r = fresh(); r._reset();
  const order = [], ts = []; let inFlight = 0, maxFlight = 0;
  const job = async (name, opts) => {
    const release = await r.acquire(opts);
    order.push(name); ts.push(Date.now()); inFlight++; maxFlight = Math.max(maxFlight, inFlight);
    await new Promise((res) => setTimeout(res, 30));
    inFlight--; release(200);
  };
  const bg = Array.from({ length: 40 }, (_, i) => job('bg' + i));   // background captures fill the normal queue first
  await new Promise((res) => setTimeout(res, 20));
  const hi = Array.from({ length: 3 }, (_, i) => job('hi' + i, { high: true }));
  await Promise.all([...bg, ...hi]);
  const firstHi = order.indexOf('hi0'), lastHi = Math.max(...['hi0', 'hi1', 'hi2'].map((x) => order.indexOf(x)));
  assert.ok(lastHi < 12, `high requests start right after the ones already running, got positions ${firstHi}..${lastHi} of ${order.length}`);
  assert.ok(maxIn1s(ts) <= 8, 'still at most 8 starts in any 1 s');
  assert.ok(maxFlight <= 6, 'still at most 6 in flight');
  assert.equal(r.stats().highQueued, 0);
});

test('high lane does not take the low lane its share: designer requests still start while high and normal are full', async () => {
  const r = fresh(); r._reset();
  const order = [];
  const job = async (name, opts) => { const release = await r.acquire(opts); order.push(name); await new Promise((res) => setTimeout(res, 20)); release(200); };
  await Promise.all([...Array.from({ length: 24 }, (_, i) => job('hi' + i, { high: true })), job('low', { low: true })]);
  assert.ok(order.indexOf('low') < 16, `low got a slot within ~2 s windows (position ${order.indexOf('low')})`);
});

test('a waiter whose caller hung up leaves the line and uses no start (lg-slot: closed Python capture, 2026-12-18)', async () => {
  const r = fresh(); r._reset();
  const held = await Promise.all(Array.from({ length: 6 }, () => r.acquire()));   // 6 자리 모두 사용 중
  const ac = new AbortController();
  const gone = Array.from({ length: 20 }, () => r.acquire({ signal: ac.signal }).then(() => 'got', (e) => (e.aborted ? 'aborted' : 'err')));
  const live = r.acquire();
  ac.abort();
  assert.deepEqual([...new Set(await Promise.all(gone))], ['aborted']);
  const before = r.stats().started;
  held[0](200);
  (await live)(200);
  assert.equal(r.stats().started, before + 1);   // 끊긴 20개는 자리를 쓰지 않고 다음 산 요청이 바로
  for (const h of held.slice(1)) h(200);
  assert.ok(r.stats().dropped >= 20);
});

test('LG_RATE is a setting, capped at 10', async () => {
  const r = fresh(); r._reset();
  process.env.LG_RATE = '50';
  assert.equal(r._cfg().rate, 10, 'never above 10');
  process.env.LG_RATE = '3';
  const ts = [];
  await Promise.all(Array.from({ length: 9 }, async () => { const rel = await r.acquire(); ts.push(Date.now()); rel(200); }));
  assert.ok(maxIn1s(ts) <= 3, `max ${maxIn1s(ts)}`);
  delete process.env.LG_RATE;
});

test('429 / 503 pause everyone (Retry-After first); a success resets the backoff', async () => {
  const r = fresh(); r._reset();
  (await r.acquire())(429, '1');
  const t0 = Date.now(); (await r.acquire())(200);
  assert.ok(Date.now() - t0 >= 950, 'waited for Retry-After 1s');
  (await r.acquire())(503);   // 첫 쉬기 5초
  assert.ok(r.stats().restingMs > 4000);
  r._reset();
});

test('patched fetch: every lg.com fetch queues and carries the CLIA-Bot UA; other hosts untouched', async (t) => {
  const seen = [];
  const srv = http.createServer((req, res) => { seen.push({ t: Date.now(), ua: req.headers['user-agent'], host: req.headers.host }); setTimeout(() => res.end('ok'), 30); });
  await new Promise((res) => srv.listen(0, '127.0.0.1', res));
  t.after(() => srv.close());
  const port = srv.address().port;
  // lg.com 이름을 이 시험 서버로 (네트워크로 나가지 않는다): fetch 를 감싸기 전에 주소를 바꾸는 층
  const f0 = globalThis.fetch;
  globalThis.fetch = (input, init) => f0(String(input).replace(/^https:\/\/www\.lg\.com/, `http://127.0.0.1:${port}`).replace(/^https:\/\/other\.test/, `http://127.0.0.1:${port}`), init);
  const r = fresh(); r._reset();
  t.after(() => { globalThis.fetch = f0; });
  r.install();
  await Promise.all(Array.from({ length: 30 }, (_, i) => fetch(`https://www.lg.com/th/x${i}`, { headers: { 'User-Agent': 'Chrome-ish' } }).then((x) => x.text())));
  const lg = seen.map((x) => x.t);
  assert.equal(seen.length, 30);
  assert.ok(seen.every((x) => x.ua === r.UA), 'CLIA-Bot UA on every lg.com request');
  assert.ok(maxIn1s(lg) <= 8, `max ${maxIn1s(lg)} in 1s`);
  seen.length = 0;
  const t0 = Date.now();
  await Promise.all(Array.from({ length: 20 }, () => fetch('https://other.test/').then((x) => x.text())));
  assert.ok(Date.now() - t0 < 900, 'other hosts are not queued');
  assert.ok(seen.every((x) => x.ua !== r.UA));
});

test('server code that calls http(s).get / request and talks to LG hosts queues through lg-rate acquire()', () => {
  // http(s).get 은 fetch 처럼 자동으로 줄을 세울 수 없다 — LG 호스트를 다루는 파일이 쓰면 acquire() 로 직접 감싸야 한다
  const root = path.join(__dirname, '..'), bad = [], seen = [];
  for (const f of fs.readdirSync(root).filter((x) => x.endsWith('.js'))) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    if (!/\b(https?|lib)\.(get|request)\(/.test(s) || !/lge?\.com/.test(s)) continue;
    seen.push(f);
    if (!/require\('\.\/lg-rate'\)/.test(s) || !/\.acquire\((\)|\{)/.test(s)) bad.push(f);   // acquire() · acquire({ high }) (video-frames.js, 2026-12-19)
  }
  assert.deepEqual(bad, []);
  assert.ok(seen.includes('image-cache.js') && seen.includes('video-frames.js'), seen.join(','));
});

test('lg-probe: reads a PDP (product, spec block, images, assets) and spots challenge pages; spreads picks over product groups', () => {
  const p = require('../lg-probe');
  const html = `<html><head><title>OLED TV | LG Thailand</title><link rel="stylesheet" href="/etc.clientlibs/a.css"><script src="https://www.lg.com/_next/static/x.js"></script>
    <script type="application/ld+json">{"@type":"Product"}</script></head><body><div class="c-specs"><dl><dt>Size</dt><dd>65</dd><dt>Panel</dt><dd>OLED</dd></dl></div>
    <img src="/content/dam/channel/wcms/th/a.jpg"><img src="https://www.lg.com/content/dam/channel/wcms/th/b.webp"><img src="/content/dam/channel/wcms/th/a.jpg"></body></html>`;
  const f = p.pageFacts(html);
  assert.equal(f.product, true); assert.equal(f.spec, true); assert.equal(f.specRows, 2); assert.equal(f.images, 2); assert.equal(f.challenge, null);
  assert.deepEqual(p.assetsOf(html), ['https://www.lg.com/etc.clientlibs/a.css', 'https://www.lg.com/_next/static/x.js']);
  assert.equal(p.challengeOf('<title>Access Denied</title>'), 'access-denied');
  assert.equal(p.challengeOf('<p>Pardon Our Interruption</p>'), 'pardon-interruption');
  const items = ['tv', 'tv', 'tv', 'wm', 'ref', 'ref'].map((g, i) => ({ g, i }));
  assert.deepEqual(p.pickSpread(items, 4, (x) => x.g).map((x) => x.g), ['tv', 'wm', 'ref', 'tv']);
});

test('only the probe may skip the queue with the held-slot header', () => {
  const root = path.join(__dirname, '..'), users = [];
  for (const f of fs.readdirSync(root).filter((x) => x.endsWith('.js'))) if (/\bHELD\b|x-clia-lg-slot-held/.test(fs.readFileSync(path.join(root, f), 'utf8'))) users.push(f);
  // lg-fetch.js 는 부른 쪽이 자리를 이미 받아 둔 때(held)만 넘긴다 — 그렇게 부르는 곳은 lg-proxy.js 하나 (자리를 먼저 받고 release 한다, 2026-12-15)
  assert.deepEqual(users.sort(), ['lg-fetch.js', 'lg-probe.js', 'lg-rate.js']);
  const holders = fs.readdirSync(root).filter((x) => x.endsWith('.js') && x !== 'lg-fetch.js' && /\bheld:\s*(true|!!)/.test(fs.readFileSync(path.join(root, x), 'utf8')));
  assert.deepEqual(holders, ['lg-proxy.js']);
});

test('python side (crawler-py/lg_rate.py) on its own: 40 slots at once never exceed 8 in any 1 s', { timeout: 30000 }, (t) => {
  const { spawnSync } = require('child_process');
  const code = `
import threading, time, lg_rate
ts=[]; L=threading.Lock()
def w():
    with lg_rate.slot("https://www.lg.com/th/x") as d:
        with L: ts.append(time.monotonic())
        d(200)
th=[threading.Thread(target=w) for _ in range(40)]
[x.start() for x in th]; [x.join() for x in th]
ts.sort(); m=0; j=0
for i in range(len(ts)):
    while ts[i]-ts[j]>=1.0: j+=1
    m=max(m,i-j+1)
print(m, len(ts))`;
  const env = { ...process.env }; delete env.CLIA_LG_SLOT; delete env.LG_RATE;
  const r = spawnSync('python3', ['-c', code], { cwd: path.join(__dirname, '..', 'crawler-py'), env, encoding: 'utf8' });
  if (r.error) return t.skip('no python3');
  const [m, n] = String(r.stdout).trim().split(/\s+/).map(Number);
  assert.equal(n, 40, r.stderr);
  assert.ok(m <= 8, `max ${m} in 1s`);
});

// Puppeteer 페이지의 lg.com 정적 파일은 페이지끼리 나눠 쓴다 (2026-12-18) — 가짜 페이지 · 가짜 요청으로 guardPage 의 흐름만 본다
function fakePage() {
  const h = {};
  const page = {
    setRequestInterception: async () => {},
    on: (ev, f) => { (h[ev] = h[ev] || []).push(f); },
    emit: async (ev, x) => { for (const f of h[ev] || []) await f(x); },
  };
  return page;
}
function fakeReq(url, type = 'script') {
  const req = { done: null, url: () => url, method: () => 'GET', resourceType: () => type, headers: () => ({ 'user-agent': 'x' }),
    isInterceptResolutionHandled: () => !!req.done,
    continue: async (o) => { req.done = ['continue', o]; }, abort: async () => { req.done = ['abort']; },
    respond: async (o) => { req.done = ['respond', o]; } };
  return req;
}
const fakeRes = (req, headers = { 'content-type': 'text/javascript', 'cache-control': 'private, max-age=600', 'server-timing': 'a\nb', 'content-encoding': 'gzip' }) =>
  ({ request: () => req, status: () => 200, headers: () => headers, buffer: async () => Buffer.from('console.log(1)') });

test('guardPage: a second page gets an lg.com script from the shared cache without a slot; tracking is blocked', async () => {
  const r = fresh(); r._reset();
  const JS = 'https://www.lg.com/_ncms/asia/packages/site.js';
  const a = fakePage(), b = fakePage();
  await r.guardPage(a); await r.guardPage(b);
  const q1 = fakeReq(JS);
  await a.emit('request', q1);
  assert.equal(q1.done[0], 'continue');
  await a.emit('response', fakeRes(q1));
  const started = r.stats().started;
  const q2 = fakeReq(JS);
  await b.emit('request', q2);
  assert.equal(q2.done[0], 'respond');
  assert.equal(r.stats().started, started);   // lg.com 에 가지 않았다
  assert.equal(q2.done[1].body.toString(), 'console.log(1)');
  assert.deepEqual(Object.keys(q2.done[1].headers).sort(), ['cache-control', 'content-type']);   // 여러 줄 · 압축 머리는 뺀다
  for (const u of ['https://eu.sst.lg.com/g/collect?v=2', 'https://www.lg.com/p8qqb33/as/x', 'https://www.googletagmanager.com/gtm.js']) {
    const t = fakeReq(u, 'fetch'); await a.emit('request', t); assert.equal(t.done[0], 'abort', u);
  }
  const doc = fakeReq('https://www.lg.com/th/p/', 'document'); await a.emit('request', doc);
  assert.equal(doc.done[0], 'continue');   // 문서는 담지 않는다
});

test('guardPage: a page that closes before its file arrives does not leave other pages waiting', async () => {
  const r = fresh(); r._reset();
  const IMG = 'https://www.lg.com/content/dam/a.jpg';
  const a = fakePage(), b = fakePage();
  await r.guardPage(a); await r.guardPage(b);
  await a.emit('request', fakeReq(IMG, 'image'));   // a 가 받기 시작
  await a.emit('close');                            // 응답 전에 닫힘
  const q = fakeReq(IMG, 'image'), t0 = Date.now();
  await b.emit('request', q);
  assert.equal(q.done[0], 'continue');
  assert.ok(Date.now() - t0 < 2000);
});

test('LG_ASSET_CACHE_MB=0 turns the shared cache off', async () => {
  process.env.LG_ASSET_CACHE_MB = '0';
  try {
    const r = fresh(); r._reset();
    const p = fakePage(); await r.guardPage(p);
    const q = fakeReq('https://www.lg.com/x.js'); await p.emit('request', q); await p.emit('response', fakeRes(q));
    assert.equal(r.assetStats().items, 0);
  } finally { delete process.env.LG_ASSET_CACHE_MB; }
});

test('a minute line says how many lg.com requests went out, the busiest second and the blocks (2026-12-19)', async () => {
  const r = fresh(); r._reset();
  assert.equal(r._minuteLine(), null);                                  // 조용한 분은 쓰지 않는다
  const rel = await Promise.all(Array.from({ length: 3 }, () => r.acquire()));
  rel.forEach((f) => f(200));
  r.note(403); r.note(403);
  const line = r._minuteLine();
  assert.match(line, /lg\.com 요청 3 · 가장 바쁜 1초 3\/8 · 403 2/);
  assert.equal(r._minuteLine(), null);                                  // 쓰고 나면 0 부터
  r._reset();
});

test('egress IP is logged at start and on a 403 streak (compared with LG_EGRESS_IPS)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'lg-rate.js'), 'utf8');
  assert.match(src, /if \(strikes === 3\) \{ console\.warn\([^]*?logEgress\(`lg\.com \$\{s\} 연달아`\); \}/);
  assert.match(src, /setTimeout\(\(\) => \{ egressAt = 0; logEgress\('시작'\); \}, 5000\)/);
  assert.match(src, /want\.includes\(ip\) \? 'LG 허용 IP 맞음' : '⚠ LG 허용 IP 아님'/);
});
