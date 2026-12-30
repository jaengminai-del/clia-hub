/*
 * image-cache.js — lg.com 이미지 사본 (2026-11-28)
 *
 * 슬라이스 그리기(crawler-py/content_gen/slices.py, 크로미움)가 lg.com 이미지를 직접 부르면, 제품을 한꺼번에 많이 그릴 때
 * lg.com 이 서버를 막아 이미지가 빈칸으로 잘린다 — 운영 태국 Shopee Check(Live 140개, 11-28): '이미지 46/46장 로드 실패(빈칸)'가
 * 이어지고 140개 중 121개가 '빠진 이미지'. 같은 제품도 따로 돌리면 통과했다 (WT2116SHBB).
 * 그래서 슬라이스는 이미지를 이 사본으로만 받는다:
 *   로컬 media-cache/img/<키> → 버킷 media-img/<키> → lg.com (2026-12-01부터 lg-fetch.js — Chrome 페이지 안에서, 막히면 Firecrawl.
 *   서버 전체 동시 IMG_FETCH_CONC(기본 6)개, 막히면 잠깐 기다렸다 다시). 한 번 받은 이미지는 다시 lg.com 에 가지 않는다.
 *
 *   GET /api/v1/img-cache?url=<https://www.lg.com/...>   lg.com 주소만. 없어진 이미지(404 · 410)는 404, 끝내 못 받으면 502
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const store = require('./crawl-store');

const DIR = path.join(__dirname, 'media-cache', 'img');
const CONC = Math.max(1, Math.min(16, parseInt(process.env.IMG_FETCH_CONC, 10) || 6));
const MAX_BYTES = 25 * 1024 * 1024;

// lg.com 의 https 주소만 (아무 주소나 받아 주는 중계가 되지 않게)
function lgUrl(value) {
  try {
    const u = new URL(String(value || ''));
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    if (u.hostname !== 'lg.com' && !u.hostname.endsWith('.lg.com')) return null;
    u.hash = '';
    return u;
  } catch (_) { return null; }
}
const keyOf = (u) => crypto.createHash('sha1').update(u.href).digest('hex');

// 저장할 때 형식을 따로 두지 않고 내용 앞부분으로 알아낸다
function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp' && /^avi[fs]/.test(buf.subarray(8, 12).toString('latin1'))) return 'image/avif';
  const head = buf.subarray(0, 512).toString('utf8').trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head)) return 'image/svg+xml';
  return null;
}

function limiter(n) {
  let active = 0;
  const q = [];
  const next = () => { if (active >= n || !q.length) return; active++; const { fn, ok, no } = q.shift(); new Promise((r) => r(fn())).then(ok, no).finally(() => { active--; next(); }); };
  return (fn) => new Promise((ok, no) => { q.push({ fn, ok, no }); next(); });
}
const slot = limiter(CONC);

// lg.com 에서 한 번 받기 — /api/proxy-image 와 같은 방식(Node https). 이미지가 아니면(막힘 안내 페이지 등) 실패
//   (2026-12-14) lg-rate.js 의 줄을 선 뒤에 보낸다 · UA 는 CLIA-Bot
async function fetchOnce(u, hops = 0) {
  const release = await require('./lg-rate').acquire();
  let status = null;
  let r;
  try { r = await rawOnce(u, hops, (s) => { status = s; }); } finally { release(status, null, u.href); }
  return r && r.redirect ? fetchOnce(r.redirect, hops + 1) : r;   // 옮겨 가기: 자리를 돌려준 뒤 새로 줄을 선다 (자리를 쥔 채 기다리지 않게)
}
function rawOnce(u, hops, onStatus) {
  return new Promise((resolve, reject) => {
    const req = https.get(u.href, { agent: require('./lg-relay').agent(u.href), headers: { 'User-Agent': require('./lg-rate').UA, Referer: 'https://www.lg.com/', Accept: 'image/avif,image/webp,image/png,image/*,*/*;q=0.8' } }, (res) => {
      const status = res.statusCode; onStatus(status);
      if (status >= 300 && status < 400 && res.headers.location && hops < 3) {
        res.resume();
        const to = lgUrl(new URL(res.headers.location, u).href);
        return to ? resolve({ redirect: to }) : reject(Object.assign(new Error(`redirect off lg.com (${status})`), { status }));
      }
      const parts = []; let size = 0;
      res.on('data', (d) => { size += d.length; if (size > MAX_BYTES) { req.destroy(new Error('image too large')); return; } parts.push(d); });
      res.on('end', () => {
        const buf = Buffer.concat(parts), type = sniff(buf);
        if (status === 200 && type) return resolve(buf);
        reject(Object.assign(new Error(`lg.com ${status}${type ? '' : ' (not an image)'}`), { status, gone: status === 404 || status === 410 }));
      });
      res.on('error', reject);
    });
    req.setTimeout(12000, () => req.destroy(Object.assign(new Error('timeout'), { status: 0 })));
    req.on('error', reject);
  });
}

// 막힘 · 실패 (2026-12-01 다시): lg.com 이 서버를 막는 동안(403 · 429)에는 기다리지 않고 바로 실패로 돌려준다.
//   운영 SG Check(12-01, 94행): lg.com 이 01:45~01:54 막는 동안 이미지마다 4 · 12 · 25 · 40초 뒤 다시 두드리고 슬라이스는 이미지 하나를
//   90초씩 기다려 한 장 그리기가 약 125초 — 그래도 이미지는 전부 빈칸(20/20)이었다. 기다려서 얻은 것이 없다.
//   그래서: 막혔다는 걸 알면(COOL 동안) 새 요청은 바로 실패 → 슬라이스는 몇 초 만에 끝나고 '빠진 이미지'로 표시, 벌크가 작업 뒤에 다시 그린다.
//   시간 초과 · 5xx 같은 일시 오류만 짧게 다시 (0 · 2 · 6초). 없어진 이미지(404 · 410)는 바로 끝.
// lg.com 에서 받기 (2026-12-01, 장혁 결정): lg-fetch.js — 상시 Chrome 페이지 안에서 받아 Chrome 과 같은 지문(쿠키 · TLS · HTTP2)으로,
//   막히면 그쪽이 쉬었다 다시 · 마지막엔 Firecrawl. 예전 Node https.get(UA · Referer 만)은 운영에서 자주 막혔다 (11/28 · 12/1)
async function viaLgFetch(u) {
  const r = await require('./lg-fetch').binary(u.href);
  const buf = r.buf || Buffer.alloc(0), type = sniff(buf);
  if (r.statusCode === 200 && type && buf.length <= MAX_BYTES) return buf;
  throw Object.assign(new Error(`lg.com ${r.statusCode}${type ? '' : ' (not an image)'} via ${r.via}`), { status: r.statusCode, gone: r.statusCode === 404 || r.statusCode === 410 });
}
const api = {
  DIR,
  DELAYS: [0, 2000, 6000],
  COOL: 60000,
  fetchRemote: (u) => (process.env.LG_DIRECT === 'only' ? fetchOnce(u) : viaLgFetch(u)),   // LG_DIRECT=only: 예전 https.get 그대로 (롤백)
};
let coolUntil = 0;
const blocked = () => Object.assign(new Error('lg.com is blocking image downloads right now'), { status: 503, blocked: true });
async function fromLg(u) {
  let last;
  for (const wait of api.DELAYS) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    if (Date.now() < coolUntil) throw blocked();
    try { return await slot(async () => { if (Date.now() < coolUntil) throw blocked(); return api.fetchRemote(u); }); }
    catch (e) {
      last = e;
      if (e.gone || e.blocked) break;
      if (e.status === 403 || e.status === 429) { coolUntil = Math.max(coolUntil, Date.now() + api.COOL); last = Object.assign(blocked(), { cause: e.message }); break; }
    }
  }
  throw last;
}

// 이 서버가 lg.com 에서 직접 받은 시각 (2026-12-22) — 캡처는 FRESH_MS 안에 받은 것만 다시 쓴다 (fresh).
//   로컬 · 버킷의 오래된 사본은 lg.com 이 같은 주소의 그림을 바꿨어도 옛 그림이라, lg.com 화면 그대로여야 하는 캡처에는 쓰지 않는다.
//   메모리에만 둔다 — 서버가 다시 뜨면 「모름」 = 쓰지 않음
const FRESH_MS = 24 * 3600 * 1000;
const gotAt = new Map();
function fresh(value) {
  const u = lgUrl(value), k = u && keyOf(u), at = k && gotAt.get(k);
  if (!at) return null;
  if (Date.now() - at > FRESH_MS) { gotAt.delete(k); return null; }
  try { const buf = fs.readFileSync(path.join(api.DIR, k)), type = sniff(buf); return type ? { buf, type } : null; } catch (_) { return null; }
}

const pending = new Map();
// 사본: 로컬 → 버킷 → lg.com. 돌려주는 것 { buf, type, from }
function get(value) {
  const u = lgUrl(value);
  if (!u) return Promise.reject(Object.assign(new Error('lg.com https image URL only'), { status: 400 }));
  const k = keyOf(u), file = path.join(api.DIR, k);
  if (pending.has(k)) return pending.get(k);
  const job = (async () => {
    try { const buf = fs.readFileSync(file); const type = sniff(buf); if (type) return { buf, type, from: 'local' }; } catch (_) {}
    const kept = await store.getBuffer(`media-img/${k}`).catch(() => null);
    if (kept && sniff(kept)) { saveLocal(file, kept); return { buf: kept, type: sniff(kept), from: 'bucket' }; }
    const buf = await fromLg(u), type = sniff(buf);
    saveLocal(file, buf); gotAt.set(k, Date.now());
    store.putBuffer(`media-img/${k}`, buf, type).catch((e) => console.warn('[img-cache] 버킷 업로드 실패', e.message));
    return { buf, type, from: 'lg' };
  })().finally(() => pending.delete(k));
  pending.set(k, job);
  return job;
}
function saveLocal(file, buf) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(`${file}.tmp`, buf); fs.renameSync(`${file}.tmp`, file); } catch (e) { console.warn('[img-cache] 저장 실패', e.message); }
}

// 사본에 이미 있는지만 (로컬 → 버킷 — lg.com 에는 가지 않는다, 2026-12-18). 크롤의 그림 확인(_clean_media)이 먼저 묻는다:
//   썸네일 · 슬라이스 · 검토가 이미 받아 둔 그림은 lg.com 에 다시 묻지 않는다 → 처음 크롤하는 제품도 lg.com 요청이 준다
async function peek(value) {
  const u = lgUrl(value);
  if (!u) return null;
  const k = keyOf(u), file = path.join(api.DIR, k);
  try { const st = fs.statSync(file); if (st.size) return { bytes: st.size, from: 'local' }; } catch (_) {}
  const kept = await store.getBuffer(`media-img/${k}`).catch(() => null);
  if (kept && sniff(kept)) { saveLocal(file, kept); return { bytes: kept.length, from: 'bucket' }; }
  return null;
}

let blockedLogged = false;   // 막힌 동안 이미지마다 로그를 남기지 않게 (처음 한 번)
const router = express.Router();
router.get('/api/v1/img-cache/has', async (req, res) => {
  const got = await peek(req.query.url).catch(() => null);
  res.json(got ? { have: true, ...got } : { have: false });
});
// 캡처 작업자(fullshot_worker.py)가 묻는다: 방금 받은 그림이면 그대로, 아니면 204 (lg.com 에는 가지 않는다)
router.get('/api/v1/img-cache/fresh', (req, res) => {
  const got = fresh(req.query.url);
  if (!got) return res.status(204).end();
  res.set('Content-Type', got.type).send(got.buf);
});
router.get('/api/v1/img-cache', async (req, res) => {
  try {
    const { buf, type } = await get(req.query.url);
    res.set('Content-Type', type).set('Cache-Control', 'public, max-age=86400').send(buf);
  } catch (e) {
    const code = e.status === 400 ? 400 : e.gone ? 404 : e.blocked ? 503 : 502;
    if (code === 502 || (code === 503 && !blockedLogged)) console.warn(`[img-cache] 못 받음 ${String(req.query.url).slice(0, 160)} — ${e.message}`);
    if (code === 503) { blockedLogged = true; setTimeout(() => { blockedLogged = false; }, api.COOL).unref?.(); }
    res.status(code).type('text/plain').send(e.message);
  }
});

// lg.com 이 막는 중이면 풀릴 때까지 남은 시간 (ms, 0 = 안 막힘)
const coolLeft = () => Math.max(0, coolUntil - Date.now());
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * 여러 lg.com 이미지를 사본으로 받아 둔다 (2026-12-07, H3 — 슬라이스 그리기 · 벌크 · 검토 · 빌더가 같이 쓴다).
 * 막힘(COOL) 동안은 바로 실패하므로, 막혀서 실패한 것은 막힘이 풀릴 때까지 기다렸다 다시 — 시간 한도(waitMs) 안에서.
 * → { got: [src], gone: [src], fail: [{ src, err }] }   (gone = lg.com 404 · 410, fail = 서버가 못 받음)
 */
async function settle(srcs, waitMs = 120000) {
  const until = Date.now() + waitMs;
  const left = new Set([...new Set(srcs || [])].filter((s) => { const u = lgUrl(s); return u && !isVideo(u); }));   // 동영상은 받지 않는다 (2026-12-17)
  const out = { got: [], gone: [], fail: [] };
  for (let round = 0; left.size; round++) {
    const res = await Promise.all([...left].map((s) => module.exports.get(s).then(() => [s, null], (e) => [s, e])));
    const again = [];
    for (const [s, e] of res) {
      if (!e) out.got.push(s); else if (e.gone) out.gone.push(s); else if (e.blocked) again.push([s, e]);   // 막힘만 기다렸다 다시 — 그 밖은 fromLg 가 이미 다시 해 봤다
      else out.fail.push({ src: s, err: String(e.message || e).slice(0, 120) });
      if (!e || !e.blocked) left.delete(s);
    }
    const wait = coolLeft() + 250 * (round + 1);
    if (!again.length || Date.now() + wait > until) { for (const [s, e] of again) out.fail.push({ src: s, err: String(e.message || e).slice(0, 120) }); break; }
    await nap(wait);
  }
  return out;
}
/** HTML 안의 lg.com 이미지 주소 (src · data-src) */
// 동영상 파일 (2026-12-17) — 이미지 사본으로 받지 않는다
const VIDEO_RE = /\.(mp4|webm|mov|m4v|m3u8)$/i;
const isVideo = (u) => VIDEO_RE.test(u.pathname);
// 그림 안의 lg.com 이미지 주소 (src · data-src 속성만).
//   (2026-12-17) 예전 식은 앞 글자를 보지 않아 동영상 섹션 포스터의 data-video-src="….mp4" 까지 이미지로 잡았다 →
//   미리 받기가 mp4 를 받느라 매번 120초 상한까지 기다렸다 (운영 12-15: SG 벌크 여러 행 'images … 12xxxx', TEST-173b 85QNED70BSA 134초).
//   mp4 는 그림에 쓰이지 않고(포스터 이미지가 그려진다) 이미지로 저장도 안 돼 다음에도 또 받으러 갔다.
function lgSrcs(html) {
  const urls = new Set();
  for (const m of String(html || '').matchAll(/(?:^|[\s"'<])(?:src|data-src)\s*=\s*"(https:\/\/[^"]+)"/g)) {
    const u = lgUrl(m[1].replace(/&amp;/g, '&'));
    if (u && !isVideo(u)) urls.add(u.href);
  }
  return [...urls];
}
/**
 * 그린 뒤 빈칸 이미지 나누기 (2026-12-07, 장혁 결정 — 서버가 못 받은 것은 제작자 문제가 아니다). broken 항목에 표시를 단다:
 *   lgGone  lg.com 404 · 410 — lg.com 에도 없다 (문제 아님)
 *   sys     'got' 사본이 지금은 있음(다시 그리면 채워짐) · 'fail' 서버가 못 받음(막힘 · 시간 초과) — 뒤에서 다시 받고 다시 그린다
 *   표시 없음 — lg.com 이 아닌 주소 등, 예전처럼 빠진 이미지
 */
async function sortBroken(list, waitMs = 30000) {
  const lg = (list || []).filter((b) => b && lgUrl(b.src));
  if (!lg.length) return list;
  const r = await settle(lg.map((b) => b.src), waitMs);
  const got = new Set(r.got), gone = new Set(r.gone), fail = new Map(r.fail.map((x) => [x.src, x.err]));
  for (const b of lg) {
    delete b.sys; delete b.lgGone; delete b.err;
    if (gone.has(b.src)) b.lgGone = 1;
    else if (got.has(b.src)) b.sys = 'got';
    else { b.sys = 'fail'; b.err = fail.get(b.src) || ''; }
  }
  return list;
}

module.exports = Object.assign(api, { router, get, fresh, _gotAt: gotAt, lgUrl, sniff, coolLeft, settle, lgSrcs, sortBroken });
