/**
 * Retail OBS 를 CLIA 안에서 보여 주기 (2026-12-16, 장혁님: OBS repo 는 바꾸지 않고 CLIA 에서 볼 때만 바꾼다)
 *
 * /obs/<경로> → OBS_UPSTREAM/<경로> 를 그대로 중계한다 (같은 주소가 되어야 CLIA 가 빌더 화면을 만질 수 있다).
 *   - OBS 위쪽 바 숨기기 · 그 바의 Back / Download 버튼을 CLIA 정보 바로 옮기기 · 내려받기를 결과물 칸으로 받기는 campaign/index.html 이 한다.
 *   - OBS 화면이 /assets/… 처럼 앞에 / 를 붙여 부르는 파일은 /obs/__clia_sw.js (서비스 워커, 범위 /obs/) 가 /obs/… 로 돌린다.
 *     그래서 OBS 페이지는 /obs/__clia_boot.html 을 먼저 거친다 (워커를 켠 뒤 OBS 로).
 * 지키는 것
 *   - 정해진 한 곳(OBS_UPSTREAM)으로만 보낸다. 주소는 경로만 붙인다 (다른 호스트로 못 간다).
 *   - CLIA 쿠키 · 인증 머리는 OBS 로 보내지 않는다. OBS 쪽 Set-Cookie 도 버린다.
 *   - 로그인한 계정만 (auth/roles.js ROUTES '/obs/*' user). 계정이 꺼져 있으면 404 (auth/guard.js).
 */
const express = require('express');
const path = require('path');

const router = express.Router();
const UP = () => String(process.env.OBS_UPSTREAM || 'https://retail-obs-content-builder.lge-d2c.com').replace(/\/+$/, '');
const EMBED = path.join(__dirname, 'obs-embed');
const PASS_REQ = ['accept', 'accept-language', 'content-type', 'range', 'if-none-match', 'if-modified-since'];
const PASS_RES = ['content-type', 'cache-control', 'etag', 'last-modified', 'content-range', 'accept-ranges', 'expires'];
// OBS 위쪽 바(AppHeader: header.h-16.border-b)는 화면 밖으로 — 버튼은 살아 있어서 CLIA 바에서 누를 수 있다. 처음부터 안 보이게 HTML 에 넣는다
//  OBS 왼쪽 메뉴(NavRail: div.w-16.group/rail)도 숨긴다 (2026-12-16 장혁님 6번) — 빌더 오가기는 CLIA 메뉴로만. 버튼은 살아 있어서 CLIA 가 누를 수 있다
const HIDE = '<style id="clia-embed">header.h-16.border-b{position:fixed!important;left:-20000px!important;top:0!important;width:1600px!important}div.shrink-0.w-16[class~="group/rail"]{display:none!important}</style>';
// 처음 열 때 10초 흰 화면 (2026-12-16 5번): 빌드 파일(/assets/… 이름에 해시)은 서버 메모리에 담아 두고 브라우저도 오래 갖고 있게 한다
const CACHE = new Map(); let cacheBytes = 0; const CACHE_MAX = 80 * 1024 * 1024;
//  /assets/… (이름에 해시) = 바뀌지 않는다 → 오래. 그 밖의 정적 파일(템플릿 그림 /thumbnail/… · 폰트 /fonts/… 등, 2026-12-18)과
//  OBS 첫 화면 HTML 은 OBS 배포로 바뀔 수 있어 서버 메모리에 잠깐만 (STATIC_TTL · HTML_TTL) — 브라우저 쪽 캐시 머리는 OBS 가 준 그대로
const hashed = (rest) => /^\/assets\/[^?]+\.(js|css|woff2?|png|jpe?g|webp|svg)$/i.test(rest);
const staticFile = (rest) => /^\/[^?]+\.(js|css|woff2?|otf|ttf|png|jpe?g|webp|gif|svg|ico)(\?[^/]*)?$/i.test(rest);
const cacheable = (rest) => hashed(rest) || staticFile(rest);
const htmlPage = (rest) => /^\/(\?[^/]*)?$/.test(rest);   // OBS 첫 화면 (/obs/?from=clia)
const STATIC_TTL = 60 * 60 * 1000, HTML_TTL = 5 * 60 * 1000;
function fresh(key) {
  const v = CACHE.get(key); if (!v) return null;
  if (v.until && v.until < Date.now()) { CACHE.delete(key); cacheBytes -= v.buf.length; return null; }
  return v;
}
function remember(key, v) {
  if (v.buf.length > 8 * 1024 * 1024) return;
  const old = CACHE.get(key); if (old) { CACHE.delete(key); cacheBytes -= old.buf.length; }
  CACHE.set(key, v); cacheBytes += v.buf.length;
  for (const [k, x] of CACHE) { if (cacheBytes <= CACHE_MAX) break; CACHE.delete(k); cacheBytes -= x.buf.length; }
}

router.get(['/obs/__clia_sw.js', '/obs/__clia_boot.html'], (req, res) => {
  res.set({ 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/obs/' });
  res.sendFile(path.join(EMBED, path.basename(req.path)));
});

// OBS 빌더가 제품을 부를 때 (POST /api/crawl-page) CLIA 공용 크롤 결과로 답한다 — 못 하면 아래 중계로 (obs-crawl.js, 2026-12-18)
router.post('/obs/api/crawl-page', express.json({ limit: '64kb' }), (req, res, next) => require('./obs-crawl').route(req, res, next));

// Product pictures in the builders (GET /api/proxy-image?url=…): lg.com pictures come from CLIA's own copies (image-cache.js).
//   The OBS server gets 403 from lg.com, so every picture was broken in the builders (2026-12-22). Other hosts still go to OBS.
router.get('/obs/api/proxy-image', async (req, res, next) => {
  const cache = require('./image-cache');
  const u = cache.lgUrl(req.query.url); if (!u) return next();
  // The builders also ask for product videos here. They are not pictures: answer at once, or they hold the picture queue for minutes
  if (/\.(mp4|webm|mov|m4v)$/i.test(u.pathname)) return res.status(415).json({ error: 'not_an_image' });
  try {
    const { buf, type } = await cache.get(req.query.url);
    res.set({ 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" }).send(buf);
  } catch (e) { res.status(e.gone ? 404 : e.blocked ? 503 : 502).json({ error: 'image_unavailable' }); }
});

router.all(/^\/obs(\/.*)?$/, express.raw({ type: () => true, limit: '20mb' }), async (req, res) => {
  const rest = req.url.replace(/^\/obs/, '') || '/';   // req.url — rootFallback 이 돌린 주소도 (originalUrl 은 처음 주소)
  if (!rest.startsWith('/') || rest.startsWith('//')) return res.sendStatus(400);
  const url = UP() + rest;
  const hit = req.method === 'GET' && (cacheable(rest) || htmlPage(rest)) && fresh(rest);
  if (hit) { res.status(200).set(hit.headers).set('X-Content-Type-Options', 'nosniff'); return res.send(hit.buf); }
  const headers = {};
  for (const h of PASS_REQ) if (req.headers[h]) headers[h] = req.headers[h];
  let body;
  if (!['GET', 'HEAD'].includes(req.method)) {
    body = Buffer.isBuffer(req.body) ? req.body : req.body && typeof req.body === 'object' ? Buffer.from(JSON.stringify(req.body)) : undefined;
    if (body && !Buffer.isBuffer(req.body)) headers['content-type'] = 'application/json';
  }
  let r;
  try { r = await fetch(url, { method: req.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(90e3) }); }
  catch (e) { return res.status(502).json({ error: 'obs_unreachable', code: 'obs_unreachable' }); }
  res.status(r.status);
  for (const h of PASS_RES) { const v = r.headers.get(h); if (v) res.set(h, v); }
  const loc = r.headers.get('location');
  if (loc) { try { const u = new URL(loc, UP() + '/'); if (u.origin === new URL(UP()).origin) res.set('location', '/obs' + u.pathname + u.search); } catch (_) {} }
  res.set('X-Content-Type-Options', 'nosniff');
  if (req.method === 'HEAD') return res.end();
  const buf = Buffer.from(await r.arrayBuffer());
  if (/text\/html/i.test(r.headers.get('content-type') || '')) {
    const html = buf.toString('utf8');
    const out = inject(html);
    res.set('Cache-Control', 'no-cache');
    if (req.method === 'GET' && r.status === 200 && htmlPage(rest)) remember(rest, { headers: { 'content-type': r.headers.get('content-type'), 'cache-control': 'no-cache' }, buf: out, until: Date.now() + HTML_TTL });
    return res.send(out);
  }
  if (req.method === 'GET' && r.status === 200 && cacheable(rest)) remember(rest, keep(rest, r, buf));
  if (CACHE.has(rest)) res.set('Cache-Control', CACHE.get(rest).headers['cache-control']);
  res.send(buf);
});

const inject = (html) => Buffer.from(html.includes('</head>') ? html.replace('</head>', HIDE + '</head>') : HIDE + html);
// 담아 둘 응답: 해시 파일은 1년 · 그 밖의 정적 파일은 OBS 캐시 머리 그대로(없으면 1시간), 서버 메모리는 STATIC_TTL 동안
function keep(rest, r, buf) {
  const headers = {}; for (const h of ['content-type', 'etag', 'last-modified']) { const v = r.headers.get(h); if (v) headers[h] = v; }
  if (hashed(rest)) return { headers: { ...headers, 'cache-control': 'public, max-age=31536000, immutable' }, buf };
  return { headers: { ...headers, 'cache-control': r.headers.get('cache-control') || 'public, max-age=3600' }, buf, until: Date.now() + STATIC_TTL };
}

// 서버가 뜰 때 OBS 첫 화면 · 빌드 파일 · 그 안에서 부르는 정적 파일(템플릿 그림 · 폰트)을 미리 받아 둔다 (2026-12-18 장혁님 「빌더가 뜨는 게 오래 걸린다」)
//  → 누가 처음 빌더를 열어도 OBS 까지 다녀오지 않고 이 서버 메모리에서 바로. OBS_WARM=0 이면 하지 않음 · 테스트(node --test) 안에서는 하지 않음
async function warm({ fetchImpl = fetch, log = (m) => console.log('[obs] ' + m) } = {}) {
  const t0 = Date.now(); let n = 0, bytes = 0;
  const get = async (rest) => {
    if (fresh(rest)) return CACHE.get(rest).buf;
    const r = await fetchImpl(UP() + rest, { signal: AbortSignal.timeout(30e3) }); if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (htmlPage(rest)) remember(rest, { headers: { 'content-type': r.headers.get('content-type'), 'cache-control': 'no-cache' }, buf: inject(buf.toString('utf8')), until: Date.now() + HTML_TTL });
    else if (cacheable(rest)) { remember(rest, keep(rest, r, buf)); n++; bytes += buf.length; }
    return buf;
  };
  try {
    const html = (await get('/?from=clia') || Buffer.from('')).toString('utf8');
    const assets = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))].slice(0, 20);
    const texts = await Promise.all(assets.map((a) => get(a).catch(() => null)));
    // 빌드 파일(js · css) 안에 적힌 정적 파일 주소 — /thumbnail/… · /fonts/… 처럼 앞에 / 가 붙은 것만
    const re = /["'(](\/(?!assets\/|obs\/|api\/)[A-Za-z0-9_\-./]+\.(?:webp|png|jpe?g|svg|woff2?|otf|ttf)(?:\?v=\d+)?)["')]/g;
    const found = new Set();
    for (const b of texts) if (b && b.length < 8 * 1024 * 1024) { const t = b.toString('utf8'); for (const m of t.matchAll(re)) found.add(m[1]); for (const u of templated(t)) found.add(u); }
    const list = [...found].slice(0, 150);
    for (let i = 0; i < list.length; i += 8) await Promise.all(list.slice(i, i + 8).map((u) => get(u).catch(() => null)));
    log(`warm: ${n} files · ${Math.round(bytes / 1024)}KB in ${Date.now() - t0}ms`);
  } catch (e) { log('warm failed: ' + e.message); }
  return { n, bytes };
}
// 실행 중에 만드는 주소: 템플릿 그림은 St=i=>`/thumbnail/${i}.webp?v=${fh}` + St("default") 처럼 이름을 붙여 만든다 (OBS 빌드 2026-12)
function templated(js) {
  const out = [];
  const fnRe = /([A-Za-z_$][\w$]*)=\(?([A-Za-z_$][\w$]*)\)?=>`(\/[\w\-/]+\/)\$\{\2\}\.(webp|png|jpe?g|svg)(?:\?v=\$\{([A-Za-z_$][\w$]*)\})?`/g;
  for (const m of js.matchAll(fnRe)) {
    const [, fn, , dir, ext, verVar] = m;
    const ver = verVar ? (js.match(new RegExp('[,;{\\s]' + verVar.replace(/\$/g, '\\$') + '=(\\d+)[,;]')) || [])[1] : null;
    if (verVar && !ver) continue;
    const call = new RegExp('(?:^|[^\\w$])' + fn.replace(/\$/g, '\\$') + '\\("([\\w-]+)"\\)', 'g');
    for (const c of js.matchAll(call)) out.push(`${dir}${c[1]}.${ext}${ver ? '?v=' + ver : ''}`);
  }
  return [...new Set(out)];
}
function autoWarm() {
  if (process.env.OBS_WARM === '0' || process.env.NODE_TEST_CONTEXT) return;
  setTimeout(() => warm(), 5000).unref();
  setInterval(() => warm(), STATIC_TTL - 5 * 60 * 1000).unref();   // 메모리 기간이 끝나기 전에 다시 채운다
}

// 서비스 워커가 없는 브라우저 (Claude 앱 옆 패널 등, 2026-12-18 장혁님 "빌더 안 켜져"): OBS 화면이 / 를 붙여 부르는 요청을 서버가 /obs/… 로 돌린다.
//   OBS 화면(/obs/…)이나 OBS 스타일 파일(/assets/….css 안의 폰트)에서 온 요청만 — CLIA 자체 요청(/api/v1 · /fonts 등)은 출처가 CLIA 화면이라 그대로.
//   /assets/… 는 CLIA 에 없는 경로라 출처와 상관없이 OBS 로. 주소는 바꾸지 않고 서버 안에서만 돌린다 (JS 모듈 주소가 그대로여야 React 가 한 벌).
//   auth/guard 보다 앞에 건다 — guard 는 /obs/* 규칙(로그인한 계정)으로 검사한다.
function fromObs(req) {
  const r = req.headers.referer || req.headers.referrer; if (!r) return false;
  try { const u = new URL(r); return u.host === req.headers.host && (u.pathname.startsWith('/obs/') || u.pathname === '/obs' || u.pathname.startsWith('/assets/')); } catch (_) { return false; }
}
function rootFallback(req, res, next) {
  const p = req.path;
  if (p === '/obs' || p.startsWith('/obs/')) return next();
  // 같은 주소가 어느 화면에서 불렀냐에 따라 CLIA 것 · OBS 것이 될 수 있다 → 캐시가 섞이지 않게 Vary: Referer (2026-12-18 보안 리뷰).
  //   /assets 는 늘 OBS 라 필요 없다. OBS 로 돌린 요청과, OBS 와 겹치는 CLIA 경로(/fonts · /api) 응답 모두에 붙인다
  if (p.startsWith('/assets/')) req.url = '/obs' + req.url;
  else if (fromObs(req)) { res.vary('Referer'); req.url = '/obs' + req.url; }
  else if (p.startsWith('/fonts/') || p.startsWith('/api/')) res.vary('Referer');
  next();
}

module.exports = { router, rootFallback, UP, warm, autoWarm, _cache: CACHE, _cacheable: cacheable, _templated: templated };
