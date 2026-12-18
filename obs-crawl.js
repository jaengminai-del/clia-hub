/**
 * obs-crawl.js — CLIA 안의 OBS 빌더가 제품을 부를 때 CLIA 공용 크롤 결과로 답한다 (2026-12-18 장혁님 "한 곳에서 크롤해서 나눠줄 수 있도록")
 *
 * OBS 빌더(Gallery · Shop-in-shop · Banner)는 모두 POST /api/crawl-page {url} 하나로 LG.com 제품을 가져온다.
 *   CLIA 안에서는 그 요청이 /obs/api/crawl-page 로 이 서버를 거친다 (obs-proxy.js). 여기서 받아
 *   CLIA 공용 크롤(crawler-routes.js startCrawl · crawl — 허브 · PDP · 벌크 · 요청 자동 크롤이 다 쓰는 입구,
 *   URL 하나에 결과 한 벌 crawler-py/out/<slug>/mirror.json, 크롤 중이면 합류, 버킷 공유)의 결과를 OBS 모양으로 바꿔 돌려준다.
 *   OBS 응답 모양 (OBS 화면 코드에서 읽음): { images:[{ url, context, body?, fromGallery? }], modelName?, productName?, features?:[문구] }
 *     - images: OBS 이미지 고르기는 첫 장 + context 가 있는 것만 보이고, 'Gallery only' 는 fromGallery 만 본다
 *     - features: OBS 는 앞 3개를 '• 문구' 줄로 쓴다
 * 요청 제품 (이 사람이 볼 수 있는 요청 · campaigns-crawl.js requested) 또는 이미 크롤 중인 주소 — OBS 서버로 넘기지 않는다 (2026-12-18 장혁님):
 *   LG.com 화이트리스트는 CLIA 크롤뿐이라 OBS 서버 크롤은 403 이 난다. 요청 등록 때 CLIA 가 이미 크롤하므로 OBS 가 다시 크롤할 이유가 없다.
 *   - 결과가 없거나 MAX_AGE_DAYS(기본 30일)보다 오래됐으면 공용 크롤(합류 · 오래됐으면 다시)을 WAIT_MS(기본 120초)까지 기다린다
 *   - 다시 크롤이 안 되면 예전 결과라도 준다. 아무것도 없으면 { error } 로 답한다 (503 아직 크롤 중 · 502 못 받음) — OBS 화면이 그 문구를 보여 준다
 * 요청에 없는 주소 — 크롤하지 않고 예전처럼 OBS 서버로 넘긴다 (화이트리스트 크롤을 아무 주소에나 쓰지 않게, 리뷰 2026-12-18).
 * 결과에 그림이 하나도 없으면 요청 제품은 502, 그 밖은 OBS 서버로.
 * OBS_SHARED_CRAWL=off 로 끈다 (그러면 예전처럼 늘 OBS 서버로).
 */
const fs = require('fs');
const path = require('path');

const on = () => !/^(0|off|no|false)$/i.test(String(process.env.OBS_SHARED_CRAWL || '').trim());
const WAIT_MS = () => Math.max(0, parseInt(process.env.OBS_SHARED_CRAWL_WAIT_MS, 10) || 120 * 1000);   // 요청 제품 크롤을 기다리는 최대 시간
const MAX_AGE_MS = () => Math.max(1, parseFloat(process.env.OBS_SHARED_CRAWL_MAX_AGE_DAYS) || 30) * 864e5;
const LG = /^https:\/\/(www\.)?lg\.com\/[a-z]{2}(_[a-z]{2})?\//i;
const deps = {
  cr: () => require('./crawler-routes'),
  requested: (url, who) => require('./campaigns-crawl').requested(url, who),
};

/** mirror 섹션 글(text, '## 제목' 줄 + 본문 줄) → { head, body } */
function textOf(s) {
  const lines = String((s && s.text) || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const head = (lines.find((l) => /^##\s/.test(l)) || '').replace(/^#+\s*/, '');
  const body = lines.filter((l) => !/^#/.test(l) && !/^-\s/.test(l) && !/^\*/.test(l)).join(' ');
  return { head, body };
}
const urlOf = (m) => (m && (m.pc_url || m.unified_url || m.mobile_url)) || '';

/** LG.com 주소 마지막 조각 = 모델 (…/oled65c5psa/ → OLED65C5PSA) */
function modelOf(url) {
  try { const seg = new URL(url).pathname.split('/').filter(Boolean).pop() || ''; return /\d/.test(seg) && /^[a-z0-9.-]+$/i.test(seg) ? seg.toUpperCase() : ''; } catch (_) { return ''; }
}

/** CLIA mirror.json → OBS /api/crawl-page 응답 */
function toObs(mirror, url) {
  const seen = new Set(), images = [];
  const add = (m, extra) => {
    const u = urlOf(m); if (!u || (m && m.role === 'icon')) return;
    const k = u.split('?')[0].toLowerCase(); if (seen.has(k)) return;
    seen.add(k); images.push({ url: u, ...extra });
  };
  for (const g of mirror._gallery || []) add(g, { context: 'Gallery', fromGallery: true });
  const features = [];
  for (const s of [...(mirror.sections || []), ...(mirror._feature_cards || [])]) {
    if (!s || (s.specs && s.specs.length)) continue;   // 스펙 표는 그림 · 특징 문구가 아니다
    const { head, body } = textOf(s);
    for (const m of s.media || []) add(m, { context: head || 'Feature', ...(body ? { body: body.slice(0, 600) } : {}) });
    if (head && (s.media || []).length && features.length < 6 && !features.includes(head)) features.push(head);
  }
  const productName = String(mirror.product_title || '').trim();
  const modelName = modelOf(url);
  return { images, ...(modelName ? { modelName } : {}), ...(productName ? { productName } : {}), ...(features.length ? { features } : {}), source: 'clia' };
}

function readMirror(slug) {
  try { return JSON.parse(fs.readFileSync(path.join(deps.cr().OUT_DIR, slug, 'mirror.json'), 'utf8')); } catch (_) { return null; }
}
/** 크롤한 때 (ms) — source.json crawled_at, 없으면 mirror.json 파일 시각 */
function crawledAt(slug) {
  const dir = path.join(deps.cr().OUT_DIR, slug);
  try { const t = JSON.parse(fs.readFileSync(path.join(dir, 'source.json'), 'utf8')).crawled_at; if (t) return t * 1000; } catch (_) {}
  try { return fs.statSync(path.join(dir, 'mirror.json')).mtimeMs; } catch (_) { return 0; }
}

/** 공용 크롤 결과로 답할 수 있으면 응답 본문, 아니면 null (→ OBS 서버로), 요청 제품인데 못 받았으면 { error, status }.
 *  who = 로그인한 계정 (새 크롤을 시작해도 되는지)
 *  요청 제품은 OBS 서버로 넘기지 않는다 (2026-12-18 장혁님): LG.com 화이트리스트는 CLIA 크롤뿐이라 OBS 서버 크롤은 403 —
 *  등록 때 CLIA 가 이미 크롤하니 그 결과를 기다리고, 못 받으면 그렇다고 말한다. 요청에 없는 주소는 예전처럼 OBS 서버가 답한다 */
const TIMEOUT = Symbol('timeout');
async function answer(rawUrl, who) {
  if (!on()) return null;
  const cr = deps.cr();
  const url = cr.cleanUrl(String(rawUrl || ''));
  if (!LG.test(url)) return null;
  const slug = cr.slugify(url);
  let mirror = readMirror(slug);
  const stale = !!mirror && Date.now() - crawledAt(slug) > MAX_AGE_MS();
  if (mirror && !stale) { const out = toObs(mirror, url); return out.images.length ? out : null; }
  const running = cr.crawlingNow(slug);   // 요청 등록 때 시작한 크롤 등
  if (!running && !deps.requested(url, who)) return null;   // 요청에 없는 주소는 크롤하지 않는다 — OBS 서버가 답한다
  // 공용 입구 — 크롤 중이면 그 작업에 합류, 아니면 새로 (오래된 결과면 다시). 결과는 허브 · PDP 도 같이 쓴다
  const job = cr.crawl(url, stale && !running ? { force: true } : undefined);
  let tm;
  const got = await Promise.race([job.then((m) => m || readMirror(slug), (e) => { console.warn('[obs] shared crawl', url, e.message); return null; }),
    new Promise((r) => { tm = setTimeout(() => r(TIMEOUT), WAIT_MS()); })]);
  clearTimeout(tm);
  const fresh = got && got !== TIMEOUT ? got : null;
  const use = fresh || mirror;   // 다시 크롤이 안 되면 예전 결과라도 (OBS 서버로 넘기면 403)
  if (use) { const out = toObs(use, url); if (out.images.length) { if (!fresh) console.warn('[obs] serving an old CLIA crawl', url); return out; } }
  if (got === TIMEOUT) return { status: 503, error: 'CLIA is still getting this product from LG.com. Try again in a minute.' };
  return { status: 502, error: use ? 'CLIA found no product images on this LG.com page.' : "CLIA couldn't get this product from LG.com." };
}

/** 이미 받아 둔 크롤만 OBS 모양으로 (기다리지 않는다 · 새로 크롤하지 않는다) — CLIA 가 OBS embed 를 열 때 제품 데이터로 같이 보낸다.
 *  없거나 그림이 없으면 null (그 제품은 OBS 가 /obs/api/crawl-page 로 부르고, 위 answer 가 기다려 준다) */
function cached(rawUrl) {
  if (!on()) return null;
  const cr = deps.cr();
  const url = cr.cleanUrl(String(rawUrl || ''));
  if (!LG.test(url)) return null;
  const mirror = readMirror(cr.slugify(url));
  if (!mirror) return null;
  const out = toObs(mirror, url);
  return out.images.length ? out : null;
}

/** obs-proxy 라우터에 건다: POST /obs/api/crawl-page — 답하면 끝, 못 하면 next() (OBS 서버로 중계) */
async function route(req, res, next) {
  try {
    const out = await answer(req.body && req.body.url, req.user);
    if (!out) return next();
    if (out.error) { console.warn(`[obs] crawl-page from CLIA failed: ${out.error} · ${req.body.url}`); return res.status(out.status).set('Cache-Control', 'no-store').json({ error: out.error }); }
    console.log(`[obs] crawl-page from CLIA: ${out.images.length} images · ${req.body.url}`);
    res.set('Cache-Control', 'no-store').json(out);
  } catch (e) {
    console.warn('[obs] crawl-page', e.message);
    next();
  }
}

module.exports = { route, answer, cached, toObs, textOf, modelOf, _deps: deps };
