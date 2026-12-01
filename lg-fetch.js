/**
 * lg-fetch.js — 서버가 lg.com 에 가는 요청은 모두 여기로 (2026-12-01, 장혁 결정)
 *
 * Railway 주소는 lg.com(Akamai)이 자주 막는다 (운영 SG Check 12-01 01:45~01:54: 이미지 '로드 실패'가 이어지고 lg.com 캡처는 access denied).
 * 그래서 lg.com 페이지 · 이미지는 Firecrawl 로 받는다 (기존 FIRECRAWL_API_KEY 만 쓴다).
 *   page(url, { formats, actions, timeout })  → { rawHtml?, html?, markdown?, statusCode, url (최종 주소), contentType }
 *   binary(url)                                → { buf, contentType, statusCode }   (이미지 · 동영상 — Firecrawl v2 rawBase64)
 *   credits()                                  → { remainingCredits, planCredits, ... } (Firecrawl v2 team/credit-usage)
 *   usage()                                    → 이 서버가 시작한 뒤 부른 수 (종류별 · 실패) — 비용 확인용
 * 직접 접속(예전 방식)은 LG_DIRECT=1 일 때만 Firecrawl 이 실패한 뒤 (기본 끔). LG_DIRECT=only 면 Firecrawl 없이 직접만 (로컬 개발 · 시험).
 * 이미 받은 것(로컬 · 버킷 사본)을 먼저 쓰는 것은 부르는 쪽(image-cache.js 등)의 몫 — 여기는 '정말 lg.com 에 가야 할 때'만.
 */
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = (process.env.FIRECRAWL_API_BASE || 'https://api.firecrawl.dev').replace(/\/$/, '');
const CONC = Math.max(1, Math.min(50, parseInt(process.env.FIRECRAWL_CONC, 10) || 8));

const mode = () => {
  const d = String(process.env.LG_DIRECT || '').toLowerCase();
  return d === 'only' ? 'direct' : d === '1' || d === 'true' || d === 'fallback' ? 'firecrawl+direct' : 'firecrawl';
};
const key = () => process.env.FIRECRAWL_API_KEY || '';
const isLg = (u) => { try { const h = new URL(u).hostname; return h === 'lg.com' || h.endsWith('.lg.com'); } catch (_) { return false; } };

function limiter(n) {
  let active = 0; const q = [];
  const next = () => { if (active >= n || !q.length) return; active++; const { fn, ok, no } = q.shift(); Promise.resolve().then(fn).then(ok, no).finally(() => { active--; next(); }); };
  return (fn) => new Promise((ok, no) => { q.push({ fn, ok, no }); next(); });
}
const slot = limiter(CONC);

const counts = { page: 0, binary: 0, failed: 0, direct: 0, since: Date.now() };
const usage = () => ({ ...counts, firecrawlCalls: counts.page + counts.binary, mode: mode(), conc: CONC });

const api = {
  // 시험에서 바꿔 끼운다
  post: async (path, body, timeoutMs) => {
    const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key()}` },
      body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.success === false) throw Object.assign(new Error(`firecrawl ${r.status}${j.error ? ': ' + String(j.error).slice(0, 160) : ''}`), { status: r.status, firecrawl: true });
    return j;
  },
  get: async (path, timeoutMs) => {
    const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${key()}` }, signal: AbortSignal.timeout(timeoutMs) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(`firecrawl ${r.status}`), { status: r.status });
    return j;
  },
  direct: async (url, { as = 'text', timeoutMs = 30000, headers = {} } = {}) => {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://www.lg.com/', ...headers }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    const body = as === 'buffer' ? Buffer.from(await r.arrayBuffer()) : await r.text();
    return { body, statusCode: r.status, url: r.url, contentType: r.headers.get('content-type') || '' };
  },
};

const noKey = () => Object.assign(new Error('FIRECRAWL_API_KEY is not set (lg.com requests go through Firecrawl; LG_DIRECT=1 allows a direct fallback)'), { status: 0, setup: true });

/** 페이지: formats 기본 rawHtml. actions 는 Firecrawl v2 actions 그대로 */
async function page(url, { formats = ['rawHtml'], actions, timeout = 90000, waitFor } = {}) {
  const m = mode();
  if (m === 'direct') { counts.direct++; const d = await api.direct(url, { timeoutMs: timeout }); return { rawHtml: d.body, html: d.body, statusCode: d.statusCode, url: d.url, contentType: d.contentType, via: 'direct' }; }
  try {
    if (!key()) throw noKey();
    counts.page++;
    const j = await slot(() => api.post('/v2/scrape', { url, formats, onlyMainContent: false, proxy: 'auto', timeout,
      ...(actions ? { actions } : {}), ...(waitFor ? { waitFor } : {}) }, timeout + 30000));
    const d = j.data || {}, md = d.metadata || {};
    return { rawHtml: d.rawHtml || '', html: d.html || '', markdown: d.markdown || '', screenshot: d.screenshot || '', actions: d.actions || null,
      statusCode: md.statusCode || 0, url: md.url || md.sourceURL || url, contentType: md.contentType || '', via: 'firecrawl' };
  } catch (e) {
    counts.failed++;
    if (m !== 'firecrawl+direct') throw e;
    counts.direct++;
    const d = await api.direct(url, { timeoutMs: Math.min(timeout, 60000) });
    return { rawHtml: d.body, html: d.body, statusCode: d.statusCode, url: d.url, contentType: d.contentType, via: 'direct' };
  }
}

/** 파일(이미지 · 동영상): Firecrawl v2 rawBase64 — 응답 본문 그대로 */
async function binary(url, { timeout = 60000 } = {}) {
  const m = mode();
  const viaDirect = async () => { counts.direct++; const d = await api.direct(url, { as: 'buffer', timeoutMs: timeout }); return { buf: d.body, contentType: d.contentType, statusCode: d.statusCode, via: 'direct' }; };
  if (m === 'direct') return viaDirect();
  try {
    if (!key()) throw noKey();
    counts.binary++;
    const j = await slot(() => api.post('/v2/scrape', { url, formats: ['rawBase64'], proxy: 'auto', timeout }, timeout + 30000));
    const d = j.data || {}, md = d.metadata || {};
    const b64 = typeof d.rawBase64 === 'string' ? d.rawBase64.replace(/^data:[^,]*,/, '') : '';
    return { buf: Buffer.from(b64, 'base64'), contentType: md.contentType || '', statusCode: md.statusCode || (b64 ? 200 : 0), via: 'firecrawl' };
  } catch (e) {
    counts.failed++;
    if (m !== 'firecrawl+direct') throw e;
    return viaDirect();
  }
}

/** 남은 크레딧 (Firecrawl v2) */
async function credits() {
  if (!key()) throw noKey();
  const j = await api.get('/v2/team/credit-usage', 15000);
  return j.data || j;
}

module.exports = Object.assign(api, { page, binary, credits, usage, mode, isLg, UA, _counts: counts });
