/**
 * lg-proxy.js — 배너 디자이너(lge-d2c-banner-designer)에게 lg.com 접속만 빌려준다 (2026-12-15, 장혁 결정)
 *
 * lg.com 허용 목록(고정 IP 3개 + CLIA-Bot UA + 초당 10회)은 CLIA 서버에만 있다. 디자이너는 lg.com 에 직접 가지 않고 여기에 묻는다.
 * 제품 목록 · 캐시 · 이미지 저장 · 제품 정보 가공은 전부 디자이너 몫 — CLIA 는 받은 것을 그대로 돌려줄 뿐 아무것도 저장하지 않는다.
 *
 *   POST /api/v1/lg-proxy  { url, kind? }      머리 X-LG-Proxy-Token: <LG_PROXY_TOKEN>
 *     → lg.com 의 상태 코드 · Content-Type · 본문(HTML · JSON · 이미지) 그대로
 *       X-LG-Url (최종 주소) · X-LG-Via (cffi | plain | …) · X-LG-Blocked: 1 (lg.com 이 막음) · X-Proxy-Ms (이 서버에서 걸린 시간)
 *     kind: 'image' | 'html' — 없으면 주소 끝(.jpg · .png · .webp · .avif · .gif · .svg)으로 정한다. lg-fetch 의 이미지 · 페이지 세션 풀이 따로라서
 *   이 서버가 거절할 때는 JSON { error } + X-LG-Proxy-Error 머리 (lg.com 의 상태 코드와 헷갈리지 않게):
 *     401 token · 400 bad_url · 403 host_not_allowed · 413 too_large · 429 busy (Retry-After) · 502 fetch_failed · 504 timeout · 503 disabled
 *
 * 안전장치
 *   - 주소: https 만 · 사용자 정보 · 포트 없이 · 호스트는 www.lg.com · lg.com · LG 이미지 호스트(media.us.lg.com · gscs-b2c.lge.com) + LG_PROXY_HOSTS(쉼표).
 *     lg.com 이 다른 곳으로 옮겨 보내면(최종 주소가 목록 밖) 본문을 넘기지 않는다 — 열린 프록시가 되지 않게
 *   - 인증: LG_PROXY_TOKEN (Railway 변수) — 로그인 사용자 권한(auth/guard.js)과 따로. 값이 없으면 이 API 는 꺼져 있다(503)
 *   - 우선순위: lg-rate.js 의 낮은 줄 (보통 줄이 비었을 때만 · 동시 LG_RATE_LOW_CONC) → 크롤 · 벌크가 밀리지 않는다. Firecrawl 폴백 없음
 *   - 상한: 본문 LG_PROXY_MAX_BYTES(기본 15MB) · 시간 LG_PROXY_TIMEOUT_MS(기본 45초) · 이 API 동시 LG_PROXY_MAX_PENDING(기본 16, 넘으면 429)
 */
const express = require('express');
const crypto = require('crypto');

const intEnv = (n, d, a, b) => Math.max(a, Math.min(b, parseInt(process.env[n], 10) || d));
const cfg = () => ({
  maxBytes: intEnv('LG_PROXY_MAX_BYTES', 15 * 1024 * 1024, 1024, 50 * 1024 * 1024),
  timeoutMs: intEnv('LG_PROXY_TIMEOUT_MS', 45000, 1000, 120000),
  maxPending: intEnv('LG_PROXY_MAX_PENDING', 16, 1, 200),
});
const HOSTS = ['www.lg.com', 'lg.com', 'media.us.lg.com', 'gscs-b2c.lge.com'];
const hosts = () => [...HOSTS, ...String(process.env.LG_PROXY_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)];

/** 허용된 lg.com 주소면 URL, 아니면 { error } */
function checkUrl(value) {
  let u;
  try { u = new URL(String(value || '')); } catch (_) { return { error: 'bad_url' }; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return { error: 'bad_url' };
  if (!hosts().includes(u.hostname.toLowerCase())) return { error: 'host_not_allowed' };
  u.hash = '';
  return { url: u };
}
const headerUrl = (u, d) => { try { return new URL(u || d).href; } catch (_) { return d; } };
const IMG_EXT = /\.(jpe?g|png|webp|avif|gif|svg)$/i;
const kindOf = (u, k) => (k === 'image' || k === 'html' ? k : IMG_EXT.test(u.pathname) ? 'image' : 'html');

const token = () => String(process.env.LG_PROXY_TOKEN || '').trim();
const tokenOk = (req) => {
  const want = token(), got = String(req.get('x-lg-proxy-token') || '');
  return !!want && got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
};

const counts = { requests: 0, ok: 0, blocked: 0, refused: 0, failed: 0, timeouts: 0, busy: 0, bytes: 0, since: Date.now() };
let pending = 0;

function fail(res, status, error, extra) {
  res.set('X-LG-Proxy-Error', error).set('Cache-Control', 'no-store');
  if (extra && extra.retryAfter) res.set('Retry-After', String(extra.retryAfter));
  return res.status(status).json({ error, ...(extra && extra.detail ? { detail: extra.detail } : {}) });
}

// lg-fetch 를 바꿔 끼울 수 있게 (시험)
const api = { fetch: (url, kind) => (kind === 'image'
  ? require('./lg-fetch').binary(url, { fallback: false, low: true })
  : require('./lg-fetch').page(url, { fallback: false, low: true })) };

async function handle(req, res) {
  const t0 = Date.now();
  if (!token()) return fail(res, 503, 'disabled', { detail: 'LG_PROXY_TOKEN is not set' });
  if (!tokenOk(req)) return fail(res, 401, 'token');
  counts.requests++;
  const body = req.body || {};
  const chk = checkUrl(body.url);
  if (chk.error) { counts.refused++; return fail(res, chk.error === 'bad_url' ? 400 : 403, chk.error); }
  const { maxBytes, timeoutMs, maxPending } = cfg();
  if (pending >= maxPending) { counts.busy++; return fail(res, 429, 'busy', { retryAfter: 2 }); }
  const kind = kindOf(chk.url, body.kind);
  pending++;   // lg.com 요청이 정말 끝날 때 줄인다 (시간 초과로 먼저 답해도 요청은 lg-rate 줄 안에서 끝까지 간다)
  const job = Promise.resolve().then(() => api.fetch(chk.url.href, kind));
  job.catch(() => {}).finally(() => { pending--; });
  let timer;
  try {
    const r = await Promise.race([
      job,
      new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error('timeout'), { timeout: true })), timeoutMs); }),
    ]);
    if (!r) { counts.failed++; return fail(res, 502, 'fetch_failed'); }
    // 옮겨 간 끝이 목록 밖이면 본문을 넘기지 않는다
    if (r.url && checkUrl(r.url).error) { counts.refused++; return fail(res, 502, 'redirect_off_lg', { detail: String(r.url).slice(0, 200) }); }
    const buf = r.buf || Buffer.from(r.html || '', 'utf8');
    if (buf.length > maxBytes) { counts.failed++; return fail(res, 413, 'too_large', { detail: `${buf.length} > ${maxBytes}` }); }
    const status = Number(r.statusCode) || 0;
    if (status < 100 || status > 599) { counts.failed++; return fail(res, 502, 'fetch_failed', { detail: r.error ? String(r.error).slice(0, 200) : `status ${status}` }); }
    const blocked = !!r.blocked || status === 403 || status === 429;
    if (blocked) counts.blocked++; else counts.ok++;
    counts.bytes += buf.length;
    res.set({
      'Content-Type': r.contentType || (kind === 'image' ? 'application/octet-stream' : 'text/html; charset=utf-8'),
      'X-LG-Url': headerUrl(r.url, chk.url.href), 'X-LG-Via': r.via || '', 'X-Proxy-Ms': String(Date.now() - t0),
      'Cache-Control': 'no-store',   // 저장은 디자이너 몫
      ...(blocked ? { 'X-LG-Blocked': '1' } : {}),
    });
    return res.status(status).send(buf);
  } catch (e) {
    if (e.timeout) { counts.timeouts++; return fail(res, 504, 'timeout'); }
    counts.failed++;
    return fail(res, 502, 'fetch_failed', { detail: String(e.message || e).slice(0, 200) });
  } finally { clearTimeout(timer); }
}

const router = express.Router();
router.post('/api/v1/lg-proxy', express.json({ limit: '8kb' }), handle);
// 쓰임 (같은 토큰) — 요청 · 막힘 · 거절 수, 지금 기다리는 수
router.get('/api/v1/lg-proxy/stats', (req, res) => {
  if (!token()) return fail(res, 503, 'disabled');
  if (!tokenOk(req)) return fail(res, 401, 'token');
  const s = require('./lg-rate').stats();
  res.set('Cache-Control', 'no-store').json({ ...counts, pending, ...cfg(), lgRate: { lowQueued: s.lowQueued, lowActive: s.lowActive, lowStarted: s.lowStarted, queued: s.queued, active: s.active, rate: s.rate } });
});

module.exports = Object.assign(api, { router, checkUrl, kindOf, hosts, _counts: counts });
