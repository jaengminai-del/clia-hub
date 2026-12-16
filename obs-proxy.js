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
const cacheable = (rest) => /^\/assets\/[^?]+\.(js|css|woff2?|png|jpe?g|webp|svg)$/i.test(rest);
function remember(key, v) {
  if (v.buf.length > 8 * 1024 * 1024) return;
  CACHE.set(key, v); cacheBytes += v.buf.length;
  for (const [k, x] of CACHE) { if (cacheBytes <= CACHE_MAX) break; CACHE.delete(k); cacheBytes -= x.buf.length; }
}

router.get(['/obs/__clia_sw.js', '/obs/__clia_boot.html'], (req, res) => {
  res.set({ 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/obs/' });
  res.sendFile(path.join(EMBED, path.basename(req.path)));
});

router.all(/^\/obs(\/.*)?$/, express.raw({ type: () => true, limit: '20mb' }), async (req, res) => {
  const rest = req.originalUrl.replace(/^\/obs/, '') || '/';
  if (!rest.startsWith('/') || rest.startsWith('//')) return res.sendStatus(400);
  const url = UP() + rest;
  const hit = req.method === 'GET' && cacheable(rest) && CACHE.get(rest);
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
    res.set('Cache-Control', 'no-cache');
    return res.send(html.includes('</head>') ? html.replace('</head>', HIDE + '</head>') : HIDE + html);
  }
  if (req.method === 'GET' && r.status === 200 && cacheable(rest)) {
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    const headers = {}; for (const h of ['content-type', 'etag', 'last-modified']) { const v = r.headers.get(h); if (v) headers[h] = v; }
    remember(rest, { headers: { ...headers, 'cache-control': 'public, max-age=31536000, immutable' }, buf });
  }
  res.send(buf);
});

module.exports = { router, UP, _cache: CACHE };
