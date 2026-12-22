// 빌더(Retail OBS) 첫 열기 빠르게 (2026-12-18, obs-proxy.js): 템플릿 그림 · 폰트 · OBS 첫 화면도 서버 메모리에 담고, 서버가 뜰 때 미리 받는다.
// 서비스 워커를 막는 브라우저(Claude 앱 옆 패널 등)에서도 빌더가 뜬다: 서버가 OBS 화면의 / 요청을 /obs/… 로 돌린다 (obs-proxy.js rootFallback).
// 진짜 OBS 대신 로컬 가짜 서버(OBS_UPSTREAM)로 — 네트워크 없음.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const ROOT = path.join(__dirname, '..');
const hits = [];
const FILES = {
  '/': { type: 'text/html', cc: 'public, max-age=0', body: '<html><head><script type="module" src="/assets/index-abc.js"></script><link rel="stylesheet" href="/assets/index-abc.css"></head><body></body></html>' },
  '/assets/index-abc.js': { type: 'text/javascript', cc: 'public, max-age=31536000, immutable', body: 'const a="/thumbnail/default.webp?v=3",b="/thumbnail/usp.webp?v=3";fetch("/api/x");' },
  '/assets/index-abc.css': { type: 'text/css', cc: 'public, max-age=31536000, immutable', body: '@font-face{src:url(/fonts/lineseed/Sans.otf)}' },
  '/thumbnail/default.webp': { type: 'image/webp', cc: 'public, max-age=86400', body: 'W1' },
  '/thumbnail/usp.webp': { type: 'image/webp', cc: 'public, max-age=86400', body: 'W2' },
  '/fonts/lineseed/Sans.otf': { type: 'font/otf', cc: 'public, max-age=31536000, immutable', body: 'F1' },
  '/api/x': { type: 'application/json', cc: '', body: '{"n":1}' },
};
let up, app, base;

test.before(async () => {
  up = http.createServer((req, res) => {
    const p = req.url.split('?')[0]; hits.push(req.url);
    const f = FILES[p]; if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': f.type, ...(f.cc ? { 'cache-control': f.cc } : {}) }); res.end(f.body);
  });
  await new Promise((r) => up.listen(0, '127.0.0.1', r));
  process.env.OBS_UPSTREAM = `http://127.0.0.1:${up.address().port}`;
  delete require.cache[require.resolve('../obs-proxy')];
  const obs = require('../obs-proxy');
  app = express().use(obs.router).listen(0, '127.0.0.1');
  await new Promise((r) => app.once('listening', r));
  base = `http://127.0.0.1:${app.address().port}`;
});
test.after(() => { up.close(); app.close(); delete process.env.OBS_UPSTREAM; });
const obs = () => require('../obs-proxy');
const count = (u) => hits.filter((h) => h === u).length;

test('cacheable: hashed assets, other static files (with ?v=), not API or HTML', () => {
  const c = obs()._cacheable;
  for (const u of ['/assets/index-abc.js', '/thumbnail/usp.webp?v=3', '/fonts/lineseed/Sans.otf', '/lg-logo.svg']) assert.ok(c(u), u);
  for (const u of ['/api/x', '/', '/?from=clia', '/assets/x.js/../../api', '/api/img.png/../x']) assert.ok(!c(u) || !/^\/api\//.test(u), u);
  assert.ok(!c('/api/x')); assert.ok(!c('/?from=clia'));
});

test('template image is kept in server memory: second open does not go to OBS, OBS cache header kept', async () => {
  obs()._cache.clear(); hits.length = 0;
  const r1 = await fetch(base + '/obs/thumbnail/usp.webp?v=3');
  assert.equal(await r1.text(), 'W2'); assert.equal(r1.headers.get('cache-control'), 'public, max-age=86400');
  const r2 = await fetch(base + '/obs/thumbnail/usp.webp?v=3');
  assert.equal(await r2.text(), 'W2'); assert.equal(r2.headers.get('cache-control'), 'public, max-age=86400', 'not turned into immutable');
  assert.equal(count('/thumbnail/usp.webp?v=3'), 1, 'OBS asked once');
});

test('OBS start page is kept for a few minutes (header hidden style still added, browser still revalidates)', async () => {
  obs()._cache.clear(); hits.length = 0;
  for (let i = 0; i < 2; i++) {
    const r = await fetch(base + '/obs/?from=clia');
    const h = await r.text();
    assert.ok(h.includes('id="clia-embed"'), 'hide style injected'); assert.equal(r.headers.get('cache-control'), 'no-cache');
  }
  assert.equal(count('/?from=clia'), 1);
});

test('API calls are never kept', async () => {
  obs()._cache.clear(); hits.length = 0;
  await (await fetch(base + '/obs/api/x')).text(); await (await fetch(base + '/obs/api/x')).text();
  assert.equal(count('/api/x'), 2);
});

test('warm(): start page, build files and the images/fonts they name are ready before anyone opens a builder', async () => {
  obs()._cache.clear(); hits.length = 0;
  const logs = []; const { n } = await obs().warm({ log: (m) => logs.push(m) });
  assert.equal(n, 5, 'js, css, 2 thumbnails, 1 font');
  for (const k of ['/?from=clia', '/assets/index-abc.js', '/assets/index-abc.css', '/thumbnail/default.webp?v=3', '/thumbnail/usp.webp?v=3', '/fonts/lineseed/Sans.otf']) assert.ok(obs()._cache.has(k), k);
  assert.ok(!obs()._cache.has('/api/x'), 'API path in the bundle is not fetched');
  assert.match(logs[0], /^warm: 5 files/);
  hits.length = 0;
  await (await fetch(base + '/obs/thumbnail/default.webp?v=3')).text();
  await (await fetch(base + '/obs/?from=clia')).text();
  assert.equal(hits.length, 0, 'served from memory');
});

test('warm(): template images whose names are built at runtime (St=i=>`/thumbnail/${i}.webp?v=${fh}`) are found', () => {
  const js = 'const tn={w:1200},fh=3,St=i=>`/thumbnail/${i}.webp?v=${fh}`,ud=[{images:{horizontal:St("default")}},{images:{horizontal:St("gwp-h"),vertical:St("gwp-v")}}];xSt("no")';
  assert.deepEqual(obs()._templated(js), ['/thumbnail/default.webp?v=3', '/thumbnail/gwp-h.webp?v=3', '/thumbnail/gwp-v.webp?v=3']);
  assert.deepEqual(obs()._templated('const P=i=>`/icons/${i}.svg`;P("a")'), ['/icons/a.svg'], 'without version');
  assert.deepEqual(obs()._templated('const St=i=>`/thumbnail/${i}.webp?v=${zz}`;St("a")'), [], 'unknown version: skip rather than guess');
});

test('browser without service workers (Claude app side panel): boot page goes on, server sends OBS root requests to /obs/', () => {
  const boot = fs.readFileSync(path.join(ROOT, 'obs-embed', '__clia_boot.html'), 'utf8');
  assert.match(boot, /dataset\.cliaBoot = 'nosw';\s*go\(\);/);
  const vary = [];
  const run = (url, referer) => { const req = { url, path: url.split('?')[0], headers: { host: 'clia.test', ...(referer ? { referer } : {}) } }; let called = false; obs().rootFallback(req, { vary: (h) => vary.push(url + ' ' + h) }, () => { called = true; }); assert.ok(called); return req.url; };
  assert.equal(run('/assets/index-abc.js'), '/obs/assets/index-abc.js', '/assets is never CLIA');
  assert.equal(run('/api/templates?x=1', 'https://clia.test/obs/?from=clia'), '/obs/api/templates?x=1', 'OBS screen calls its API');
  assert.equal(run('/fonts/LG.woff2', 'https://clia.test/assets/index-abc.css'), '/obs/fonts/LG.woff2', 'font from OBS stylesheet');
  assert.equal(run('/thumbnail/default.webp?v=3', 'https://clia.test/obs/?from=clia'), '/obs/thumbnail/default.webp?v=3');
  assert.equal(run('/api/v1/campaigns', 'https://clia.test/contents/'), '/api/v1/campaigns', 'CLIA screens untouched');
  assert.equal(run('/fonts/clia.woff2', 'https://clia.test/home/'), '/fonts/clia.woff2', 'CLIA fonts untouched');
  assert.equal(run('/api/v1/me'), '/api/v1/me', 'no referer: untouched');
  assert.equal(run('/api/x', 'https://evil.test/obs/'), '/api/x', 'other host: untouched');
  assert.equal(run('/obs/assets/a.js', 'https://clia.test/obs/'), '/obs/assets/a.js', 'already /obs');
  // 같은 주소가 출처에 따라 다른 파일 → 캐시가 섞이지 않게 (보안 리뷰 2026-12-18)
  assert.ok(vary.includes('/fonts/LG.woff2 Referer') && vary.includes('/fonts/clia.woff2 Referer') && vary.includes('/api/v1/campaigns Referer'), vary.join(' | '));
  assert.ok(!vary.some((v) => v.startsWith('/assets/')), '/assets is always OBS');
  const page = fs.readFileSync(path.join(ROOT, 'campaign', 'index.html'), 'utf8');
  assert.match(page, /chrome\(r\);\n  if \(ME && ME\.canProduce\) warmObs\(\);/, 'Home warms the builder too');
  assert.match(fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8'), /rootFallback\);[^\n]*\napp\.use\(require\('\.\/auth\/guard'\)/, 'before the guard');
});

test('lg.com pictures in the builders come from CLIA copies, other hosts still go to OBS (2026-12-22)', async (t) => {
  const cache = require('../image-cache'), asked = [];
  let fail = null;
  t.mock.method(cache, 'get', async (u) => { asked.push(u); if (fail) throw fail; return { buf: Buffer.from('PIC'), type: 'image/png' }; });
  const ask = (u) => fetch(base + '/obs/api/proxy-image?v=2&url=' + encodeURIComponent(u));
  const lg = 'https://www.lg.com/content/dam/a.png', n = hits.length;
  let r = await ask(lg);
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/png'); assert.equal(await r.text(), 'PIC');
  assert.deepEqual(asked, [lg]); assert.equal(hits.length, n, 'OBS not asked');
  fail = Object.assign(new Error('gone'), { gone: true }); r = await ask(lg); assert.equal(r.status, 404);
  fail = new Error('x'); r = await ask(lg); assert.equal(r.status, 502);
  assert.equal(hits.length, n, 'a failed lg.com picture is not sent to OBS, which cannot get it either');
  await ask('https://example.com/a.png'); assert.equal(hits.length, n + 1); assert.equal(asked.length, 3);
  r = await ask('https://www.lg.com/content/dam/a.MP4?x=1'); assert.equal(r.status, 415); assert.equal(asked.length, 3, 'a video does not take a place in the picture queue');
});
