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
 * 크롤 결과가 아직 없으면
 *   - 이미 크롤 중이면 WAIT_MS 까지 기다렸다 답한다
 *   - 아니면 OBS 서버로 넘긴다 (빌더가 멈추지 않게). 그 주소가 이 사람이 볼 수 있는 요청의 제품이면(campaigns-crawl.js requested)
 *     공용 크롤도 뒤에서 시작한다 — 아무 주소나 크롤하지 않는다 (요청 크롤 줄을 막지 않고, 다른 법인 제품이 허브에 들어가지 않게, 리뷰 2026-12-18)
 *   - 결과에 그림이 하나도 없어도 OBS 서버로 넘긴다
 * 크롤 결과가 MAX_AGE_DAYS(기본 30일)보다 오래되면 쓰지 않고 OBS 서버로 넘긴다 (LG.com 이 바뀌었을 수 있다) — 요청 제품이면 다시 크롤한다.
 * OBS_SHARED_CRAWL=off 로 끈다 (그러면 예전처럼 늘 OBS 서버로).
 */
const fs = require('fs');
const path = require('path');

const on = () => !/^(0|off|no|false)$/i.test(String(process.env.OBS_SHARED_CRAWL || '').trim());
const WAIT_MS = () => Math.max(0, parseInt(process.env.OBS_SHARED_CRAWL_WAIT_MS, 10) || 30 * 1000);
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

/** 공용 크롤 결과로 답할 수 있으면 응답 본문, 아니면 null (→ OBS 서버로). who = 로그인한 계정 (새 크롤을 시작해도 되는지) */
async function answer(rawUrl, who) {
  if (!on()) return null;
  const cr = deps.cr();
  const url = cr.cleanUrl(String(rawUrl || ''));
  if (!LG.test(url)) return null;
  const slug = cr.slugify(url);
  let mirror = readMirror(slug);
  if (mirror && Date.now() - crawledAt(slug) > MAX_AGE_MS()) {   // 오래된 결과 — 이번엔 OBS 가 새로, 요청 제품이면 공용 크롤도 새로
    if (!cr.crawlingNow(slug) && deps.requested(url, who)) cr.crawl(url, { force: true }).catch((e) => console.warn('[obs] shared recrawl', url, e.message));
    return null;
  }
  if (!mirror) {
    const already = cr.crawlingNow(slug);   // 요청 등록 때 시작한 크롤 등 — 끝나기를 잠깐 기다린다
    if (!already && !deps.requested(url, who)) return null;   // 요청에 없는 주소는 크롤하지 않는다 — OBS 서버가 답한다
    const job = cr.crawl(url);   // 공용 입구 — 크롤 중이면 그 작업에 합류, 아니면 새로 (결과는 허브 · PDP 도 같이 쓴다)
    job.catch((e) => console.warn('[obs] shared crawl', url, e.message));
    if (already && WAIT_MS() > 0) {
      let tm;
      mirror = await Promise.race([job.catch(() => null), new Promise((r) => { tm = setTimeout(() => r(null), WAIT_MS()); })]);
      clearTimeout(tm);
    }
    if (!mirror) mirror = readMirror(slug);
    if (!mirror) return null;
  }
  const out = toObs(mirror, url);
  return out.images.length ? out : null;
}

/** obs-proxy 라우터에 건다: POST /obs/api/crawl-page — 답하면 끝, 못 하면 next() (OBS 서버로 중계) */
async function route(req, res, next) {
  try {
    const out = await answer(req.body && req.body.url, req.user);
    if (!out) return next();
    console.log(`[obs] crawl-page from CLIA: ${out.images.length} images · ${req.body.url}`);
    res.set('Cache-Control', 'no-store').json(out);
  } catch (e) {
    console.warn('[obs] crawl-page', e.message);
    next();
  }
}

module.exports = { route, answer, toObs, textOf, modelOf, _deps: deps };
