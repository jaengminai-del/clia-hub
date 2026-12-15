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
 *     401 token · 400 bad_url · 403 host_not_allowed · 413 too_large · 429 busy · 429 queue_busy (Retry-After) · 502 fetch_failed · 504 timeout · 503 disabled
 *
 * 안전장치
 *   - 주소: https 만 · 사용자 정보 · 포트 없이 · 호스트는 www.lg.com · lg.com · LG 이미지 호스트(media.us.lg.com · gscs-b2c.lge.com) + LG_PROXY_HOSTS(쉼표).
 *     lg.com 이 다른 곳으로 옮겨 보내면(최종 주소가 목록 밖) 본문을 넘기지 않는다 — 열린 프록시가 되지 않게
 *   - 인증: LG_PROXY_TOKEN (Railway 변수) — 로그인 사용자 권한(auth/guard.js)과 따로. 값이 없으면 이 API 는 꺼져 있다(503)
 *   - 우선순위: lg-rate.js 의 낮은 줄. 보통 줄이 차 있어도 1초 창마다 LG_RATE_LOW_SHARE(기본 1)개는 먼저 — 굶지 않고, 크롤 · 벌크 몫은 약 7/8.
 *     Firecrawl 폴백 없음
 *   - 두 단계로 잰다: ① 줄 대기 — LG_PROXY_QUEUE_MS(기본 10초) 안에 자리를 못 받으면 줄에서 빠지고 429 queue_busy (Retry-After)
 *                    ② lg.com 응답 — LG_PROXY_TIMEOUT_MS(기본 45초) 넘으면 504. 응답 머리 X-Queue-Ms · X-LG-Ms
 *   - 상한: 본문 LG_PROXY_MAX_BYTES(기본 15MB) · 이 API 동시 LG_PROXY_MAX_PENDING(기본 16, 넘으면 429 busy)
 */
const express = require('express');
const crypto = require('crypto');

const intEnv = (n, d, a, b) => Math.max(a, Math.min(b, parseInt(process.env[n], 10) || d));
const cfg = () => ({
  maxBytes: intEnv('LG_PROXY_MAX_BYTES', 15 * 1024 * 1024, 1024, 50 * 1024 * 1024),
  timeoutMs: intEnv('LG_PROXY_TIMEOUT_MS', 45000, 1000, 120000),
  maxPending: intEnv('LG_PROXY_MAX_PENDING', 16, 1, 200),
  queueMs: intEnv('LG_PROXY_QUEUE_MS', 10000, 500, 60000),   // lg-rate 줄 기다림 상한 — 넘으면 429 (2026-12-15 운영: 45초를 줄에서만 기다리다 504)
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

const counts = { requests: 0, ok: 0, blocked: 0, refused: 0, failed: 0, timeouts: 0, busy: 0, queueTimeouts: 0, fetched: 0, bytes: 0,
  queueMsTotal: 0, queueMsMax: 0, lgMsTotal: 0, since: Date.now() };
let pending = 0;

function fail(res, status, error, extra) {
  res.set('X-LG-Proxy-Error', error).set('Cache-Control', 'no-store');
  if (extra && extra.retryAfter) res.set('Retry-After', String(extra.retryAfter));
  return res.status(status).json({ error, ...(extra && extra.detail ? { detail: extra.detail } : {}) });
}

// lg-rate 자리 · lg-fetch 를 바꿔 끼울 수 있게 (시험)
//   자리는 여기서 먼저 받는다 (낮은 줄 · 기다림 상한) → 받은 자리로 lg-fetch 가 첫 요청을 보낸다(held — 줄을 두 번 서지 않는다)
const api = {
  acquire: (maxWaitMs) => require('./lg-rate').acquire({ low: true, maxWaitMs }),
  fetch: (url, kind, opts = {}) => (kind === 'image'
    ? require('./lg-fetch').binary(url, { fallback: false, low: true, held: !!opts.held })
    : require('./lg-fetch').page(url, { fallback: false, low: true, held: !!opts.held })),
};

// 최근 1분 (stats): 끝난 요청의 시각 · 줄 대기 · lg.com 시간
const recent = [];
const pruneRecent = (t) => { while (recent.length && t - recent[0].at >= 60000) recent.shift(); };
const avg = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0);
// 줄이 길 때 다시 올 시간 (초): 낮은 줄 앞의 수 ÷ 초당 낮은 몫 — 2~30초
function retryAfterSec() {
  const s = require('./lg-rate').stats();
  return Math.max(2, Math.min(30, Math.ceil(((s.lowQueued || 0) + 1) * 1.1 / Math.max(1, s.lowShare || 1))));
}

async function handle(req, res) {
  const t0 = Date.now();
  if (!token()) return fail(res, 503, 'disabled', { detail: 'LG_PROXY_TOKEN is not set' });
  if (!tokenOk(req)) return fail(res, 401, 'token');
  counts.requests++;
  const body = req.body || {};
  const chk = checkUrl(body.url);
  if (chk.error) { counts.refused++; return fail(res, chk.error === 'bad_url' ? 400 : 403, chk.error); }
  const { maxBytes, timeoutMs, maxPending, queueMs } = cfg();
  if (pending >= maxPending) { counts.busy++; return fail(res, 429, 'busy', { retryAfter: retryAfterSec() }); }
  const kind = kindOf(chk.url, body.kind);
  pending++;   // lg.com 요청이 정말 끝날 때 줄인다 (시간 초과로 먼저 답해도 요청은 끝까지 간다)

  // 1) 줄: queueMs 안에 자리를 못 받으면 줄에서 빠지고 429 — lg.com 에 가지 않는다
  let release;
  try { release = await api.acquire(queueMs); }
  catch (e) {
    pending--;
    counts.queueTimeouts++;
    res.set('X-Queue-Ms', String(Date.now() - t0));
    return fail(res, 429, 'queue_busy', { retryAfter: retryAfterSec(), detail: `no lg.com slot within ${queueMs}ms (CLIA crawl/bulk are using the line)` });
  }
  const tq = Date.now(), waitMs = tq - t0;
  counts.queueMsTotal += waitMs; counts.queueMsMax = Math.max(counts.queueMsMax, waitMs);

  // 2) lg.com: timeoutMs 안에 (자리는 lg.com 응답이 끝날 때 상태와 함께 돌려준다)
  const job = Promise.resolve().then(() => api.fetch(chk.url.href, kind, { held: true }));
  job.then((r) => release(r && r.statusCode), () => release()).finally(() => {
    pending--;
    const at = Date.now(); recent.push({ at, q: waitMs, lg: at - tq }); pruneRecent(at);
  });
  let timer;
  try {
    const r = await Promise.race([
      job,
      new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error('timeout'), { timeout: true })), timeoutMs); }),
    ]);
    const lgMs = Date.now() - tq;
    counts.lgMsTotal += lgMs; counts.fetched++;
    res.set({ 'X-Queue-Ms': String(waitMs), 'X-LG-Ms': String(lgMs) });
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
    res.set({ 'X-Queue-Ms': String(waitMs), 'X-LG-Ms': String(Date.now() - tq) });
    if (e.timeout) { counts.timeouts++; return fail(res, 504, 'timeout', { detail: `lg.com did not answer within ${timeoutMs}ms (queue wait ${waitMs}ms)` }); }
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
  const s = require('./lg-rate').stats(), t = Date.now();
  pruneRecent(t);
  res.set('Cache-Control', 'no-store').json({
    ...counts, pending, ...cfg(),
    avgQueueMs: Math.round(counts.queueMsTotal / Math.max(1, counts.fetched + counts.queueTimeouts)),   // 줄 대기 (429 로 빠진 것 포함)
    avgLgMs: Math.round(counts.lgMsTotal / Math.max(1, counts.fetched)),                                        // lg.com 응답
    lastMinute: { done: recent.length, avgQueueMs: avg(recent.map((x) => x.q)), avgLgMs: avg(recent.map((x) => x.lg)) },
    lgRate: { lowStarted: s.lowStarted, lowAvgWaitMs: s.lowAvgWaitMs, lowMaxWaitMs: s.lowMaxWaitMs, lowOldestWaitMs: s.lowOldestWaitMs, lowExpired: s.lowExpired,
      lowQueued: s.lowQueued, lowActive: s.lowActive, lowShare: s.lowShare, lowConc: s.lowConc, queued: s.queued, active: s.active, rate: s.rate, lastMinute: s.lastMinute },
  });
});

module.exports = Object.assign(api, { router, checkUrl, kindOf, hosts, _counts: counts });
