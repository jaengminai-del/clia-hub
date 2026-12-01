/*
 * image-cache.js — lg.com 이미지 사본 (2026-11-28)
 *
 * 슬라이스 그리기(crawler-py/content_gen/slices.py, 크로미움)가 lg.com 이미지를 직접 부르면, 제품을 한꺼번에 많이 그릴 때
 * lg.com 이 서버를 막아 이미지가 빈칸으로 잘린다 — 운영 태국 Shopee Check(Live 140개, 11-28): '이미지 46/46장 로드 실패(빈칸)'가
 * 이어지고 140개 중 121개가 '빠진 이미지'. 같은 제품도 따로 돌리면 통과했다 (WT2116SHBB).
 * 그래서 슬라이스는 이미지를 이 사본으로만 받는다:
 *   로컬 media-cache/img/<키> → 버킷 media-img/<키> → lg.com (2026-12-01부터 Firecrawl 로 — lg-fetch.js, 직접 접속은 LG_DIRECT 일 때만.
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
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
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
function fetchOnce(u, hops = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(u.href, { headers: { 'User-Agent': UA, Referer: 'https://www.lg.com/', Accept: 'image/avif,image/webp,image/png,image/*,*/*;q=0.8' } }, (res) => {
      const status = res.statusCode;
      if (status >= 300 && status < 400 && res.headers.location && hops < 3) {
        res.resume();
        const to = lgUrl(new URL(res.headers.location, u).href);
        return to ? fetchOnce(to, hops + 1).then(resolve, reject) : reject(Object.assign(new Error(`redirect off lg.com (${status})`), { status }));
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
// lg.com 에서 받기 (2026-12-01): Firecrawl 로 (lg-fetch.js — Railway 주소를 lg.com 이 막아서). LG_DIRECT=only 면 예전처럼 직접.
//   대상 사이트가 준 상태(404 · 410 = 없어진 이미지, 403 = 막힘)는 그대로 넘기고, Firecrawl 의 429(요청 한도)는 일시 오류로
async function viaFirecrawl(u) {
  const lf = require('./lg-fetch');
  if (lf.mode() === 'direct') return fetchOnce(u);
  let r;
  try { r = await lf.binary(u.href, { timeout: 45000 }); }
  catch (e) { throw Object.assign(new Error(e.message), { status: e.status === 429 || e.status >= 500 ? 0 : e.status || 0, setup: e.setup }); }
  const type = sniff(r.buf);
  if (r.statusCode === 200 && type && r.buf.length <= MAX_BYTES) return r.buf;
  throw Object.assign(new Error(`lg.com ${r.statusCode}${type ? '' : ' (not an image)'} via ${r.via}`), { status: r.statusCode, gone: r.statusCode === 404 || r.statusCode === 410 });
}
const api = {
  DIR,
  DELAYS: [0, 2000, 6000],
  COOL: 60000,
  fetchRemote: viaFirecrawl,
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
    saveLocal(file, buf);
    store.putBuffer(`media-img/${k}`, buf, type).catch((e) => console.warn('[img-cache] 버킷 업로드 실패', e.message));
    return { buf, type, from: 'lg' };
  })().finally(() => pending.delete(k));
  pending.set(k, job);
  return job;
}
function saveLocal(file, buf) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(`${file}.tmp`, buf); fs.renameSync(`${file}.tmp`, file); } catch (e) { console.warn('[img-cache] 저장 실패', e.message); }
}

let blockedLogged = false;   // 막힌 동안 이미지마다 로그를 남기지 않게 (처음 한 번)
const router = express.Router();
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

module.exports = Object.assign(api, { router, get, lgUrl, sniff });
