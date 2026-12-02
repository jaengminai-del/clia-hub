/**
 * archive.js — Archive: 마켓 벌크 엑셀 설명 칸의 시점별 기록 (2026-12-01, Draft)
 *
 * 엑셀을 업로드(첨부)하기만 해도 상품 ID 가 있는 모든 행의 설명 칸을 그 시점 상태로 남기고 (매칭 · LG.com 조회를 기다리지 않는다,
 *   마켓 · 국가를 못 정하면 archive/pending/ 에 따로 — 목록에 섞이지 않고 나중에 지정),
 * CLIA 결과 엑셀을 내줄 때(받기 · 메일 첨부) 바뀐 행의 새 칸을 'CLIA' 버전으로 남긴다.
 *   상품 = 마켓 + 국가 + 마켓 상품 ID (Shopee item id · Lazada product id). SKU 는 화면 표시용.
 *   버전 = 서로 다른 내용. 다음 업로드에서 이미 있는 버전과 같으면 새 버전 없이 그 버전에 '그때도 같았음'(seen)만 더한다 —
 *          그래서 셀러센터에서 직접 고친 것도 다음 업로드 때 새 버전으로 잡힌다.
 *          '같다'는 정규화한 글로 본다 (normKey: 줄바꿈 \r\n · 줄 끝 공백 · 앞뒤 공백 · 빈 줄, Lazada HTML 은 태그 사이 공백 · 속성 따옴표 · '/>').
 *          실제 TH 파일 두 개(636행)에서 523개가 줄바꿈 · 공백만 달라 모두 v2 가 되던 것 (2026-12-01). 원문은 그대로 저장한다(원복용 엑셀).
 *   종류 = 'upload' (업로드한 상태) · 'clia' (CLIA 가 만든 결과)
 *   시점 = 업로드 시각 + 파일 이름의 export 시각 (Shopee …_20261109121726 · Lazada …_1109-12-00-55, 셀러센터 현지 시각, 화면은 이것 먼저)
 *
 * 저장 (버킷 archive/ 접두사 + 같은 경로의 로컬 사본 media-cache/archive/ — 버킷이 없으면 로컬만):
 *   archive/text/<sha256>.txt                 칸 원문 (내용 해시 — 같은 글은 한 번)
 *   archive/files/<sha256>.xlsx               올린 파일 · 내준 결과 파일 (원복용 엑셀의 바탕)
 *   archive/items/<market>/<cc>/<상품 ID>.json  상품 하나의 버전 v1, v2, v3…
 *   archive/index/<market>-<cc>.json          목록 (상품 ID → 모델 · SKU · 버전 수 · 마지막 변경)
 *   archive/uploads/<upload>.json · archive/jobs/<job>.json   한 번의 업로드 · 한 작업(배치)에 든 상품
 *   archive/pending/<upload>.json             마켓 · 국가를 못 정한 업로드 (어디에도 안 보임 — assign 으로 지정)
 * 버전 번호는 시간 순서 (그 내용이 처음 보인 때) — 예전 업로드를 나중에 채워도(scripts/archive-backfill.js) v1 이 가장 오래된 내용
 *   archive/img/<sha256(url)> (+ .json)       이미지 사본 — CLIA 가 실제로 바꾸는 행의 변경 전 이미지만 (매칭된 행 전부는 용량이 커서)
 *
 * 원복용 엑셀 = 별도 파일, 칸 값만 바꾸는 bulk-xlsx 방식 (결과 엑셀 안에 숨은 시트를 넣지 않는다: 시트 목록 · 관계 ·
 *   정의된 이름의 시트 순서가 바뀌어 마켓 업로더가 거부할 수 있고, 그 시트가 마켓에 그대로 올라간다).
 *   상품: 고른 버전이 들어 있던 파일(가장 최근)에서 그 상품의 설명 칸만 바로 앞 버전으로
 *   배치: 그 작업의 결과 파일에서 바뀐 칸을 모두 업로드 때 값으로
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const xlsx = require('./bulk-xlsx');
const store = require('./crawl-store');

const DIR = process.env.ARCHIVE_DIR || path.join(__dirname, 'media-cache');   // 로컬 사본: <DIR>/archive/…
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const MARKETS = ['shopee', 'lazada'];
const ccOk = (c) => /^[a-z]{2}$/.test(String(c || ''));
const pidOk = (p) => /^\d{3,20}$/.test(String(p || ''));
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// ── 저장 (로컬 + 버킷) ──
// 미리 보기(dry-run, scripts/archive-backfill.js): 쓰기는 메모리에만, 읽기는 메모리 → 로컬 → 버킷 (로컬 캐시도 쓰지 않는다).
//   withDryRun(fn) 안의 비동기 흐름에만 적용된다 (AsyncLocalStorage) — 서버에서 미리 보기를 돌리는 동안 들어온 실제 업로드는 그대로 기록
const dryCtx = new (require('async_hooks').AsyncLocalStorage)();
const dry = () => dryCtx.getStore() || null;
const withDryRun = (fn) => dryCtx.run(new Map(), fn);
async function put(key, buf, type) {
  const DRY = dry();
  if (DRY) { DRY.set(key, buf); return; }
  const abs = path.join(DIR, key);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
  await store.putBuffer(key, buf, type).catch((e) => console.warn('[archive] bucket put', key, e.message));
}
async function get(key) {
  const DRY = dry();
  if (DRY && DRY.has(key)) return DRY.get(key);
  const abs = path.join(DIR, key);
  if (fs.existsSync(abs)) return fs.readFileSync(abs);
  const buf = await store.getBuffer(key).catch(() => null);
  if (buf && !DRY) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, buf); }
  return buf;
}
const getJson = async (key) => { const b = await get(key); try { return b ? JSON.parse(b.toString('utf8')) : null; } catch (_) { return null; } };
const putJson = (key, v) => put(key, Buffer.from(JSON.stringify(v)), 'application/json');
async function putOnce(key, buf, type) { const DRY = dry(); if (!(DRY && DRY.has(key)) && !fs.existsSync(path.join(DIR, key))) await put(key, buf, type); }   // 내용 해시 주소 — 이미 있으면 그대로
async function putText(text) { const h = sha(text); await putOnce(`archive/text/${h}.txt`, Buffer.from(text, 'utf8'), 'text/plain; charset=utf-8'); return h; }
const getText = async (h) => (/^[0-9a-f]{64}$/.test(h || '') ? ((await get(`archive/text/${h}.txt`)) || Buffer.from('')).toString('utf8') : '');
async function putFile(buf) { const h = sha(buf); await putOnce(`archive/files/${h}.xlsx`, buf, XLSX_TYPE); return h; }
const getFile = (h) => (/^[0-9a-f]{64}$/.test(h || '') ? get(`archive/files/${h}.xlsx`) : null);

const locks = new Map();
function locked(key, fn) {
  const run = (locks.get(key) || Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  locks.set(key, tail);
  tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  return run;
}
async function pool(items, n, fn) { const q = [...items]; await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await fn(q.shift()); })); }

// ── export 시각 (파일 이름) ──
const pad = (n) => String(n).padStart(2, '0');
function naive(y, mo, d, h, mi, s) {
  const t = Date.UTC(y, mo - 1, d, h, mi, s), x = new Date(t);
  if (x.getUTCMonth() !== mo - 1 || x.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null;
  return `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s)}`;
}
/** 파일 이름 → 셀러센터 export 시각 'YYYY-MM-DDTHH:MM:SS' (현지 시각 그대로, 시간대 없음) 또는 null */
function exportAt(fileName, uploadAt = Date.now()) {
  const n = String(fileName || '');
  let m = /(?:^|\D)(20\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?!\d)/.exec(n);   // Shopee …_20261109121726
  if (m) return naive(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6]);
  m = /(?:^|\D)(\d{2})(\d{2})-(\d{2})-(\d{2})-(\d{2})(?!\d)/.exec(n);           // Lazada …_1109-12-00-55 (해는 없음 → 업로드 시각 기준)
  if (m) {
    let y = new Date(uploadAt).getUTCFullYear();
    if (Date.UTC(y, +m[1] - 1, +m[2]) > uploadAt + 2 * 864e5) y--;
    return naive(y, +m[1], +m[2], +m[3], +m[4], +m[5]);
  }
  return null;
}
const msOf = (o) => (o.exportAt ? Date.parse(o.exportAt + 'Z') : o.at);   // 정렬 · 날짜 필터용 (export 시각은 시간대 없이 근사)
const whenOf = (o) => o.exportAt || new Date(o.at).toISOString();          // 화면: export 시각 먼저

// ── 설명 칸 → PDP 블록 · 이미지 주소 ──
const unesc = (s) => String(s).replace(/&(lt|gt|quot|apos|amp|nbsp|#x[0-9a-f]+|#\d+);/gi, (m, e) => {
  const k = e.toLowerCase();
  return { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', nbsp: ' ' }[k] ?? String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
});
const isHtml = (t) => /<(article|div|p|img|span|ul|li|br|h\d)\b/i.test(t);
/** 설명 칸 → [{t:'text', v} | {t:'img', src}] (Shopee: 한 줄에 주소 하나 · Lazada: HTML) */
function blocks(text) {
  const out = [];
  const pushText = (s) => { s = s.replace(/[ \t ]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim(); if (s) out.push({ t: 'text', v: s }); };
  const flat = (s) => s.replace(/\s*\n\s*/g, '\n');
  if (isHtml(text)) {
    const re = /<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["'][^>]*>|<\/?(?:p|div|li|ul|ol|h\d|br|article|section|tr|table)\b[^>]*>|<[^>]+>|([^<]+)/gi;
    let buf = '';
    for (const m of String(text).matchAll(re)) {
      if (m[1]) { pushText(flat(buf)); buf = ''; out.push({ t: 'img', src: unesc(m[1]).trim() }); }
      else if (m[2] != null) buf += unesc(m[2]);
      else if (/^<\/?(p|div|li|ul|ol|h\d|br|article|section|tr|table)\b/i.test(m[0])) buf += '\n';
    }
    pushText(flat(buf));
    return out;
  }
  let buf = '';
  for (const line of String(text).split(/\r?\n/)) {
    const l = line.trim();
    if (/^https?:\/\/\S+$/i.test(l)) { pushText(buf); buf = ''; out.push({ t: 'img', src: l }); }
    else buf += line + '\n';
  }
  pushText(buf);
  return out;
}
// 버전 비교용 정규화 — 보기에 같은 글이면 같은 키. 원문은 따로 그대로 보관한다
const URL_LINE = /^https?:\/\/\S+$/i;
function normText(text) {
  const t = String(text || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  if (isHtml(t)) {
    return t.replace(/\s+/g, ' ')                              // 공백 · 줄바꿈 한 칸으로
      .replace(/>\s+</g, '><').replace(/\s*(\/?>)/g, '$1')     // 태그 사이 · 태그 끝 공백
      .replace(/\s*\/>/g, '>')                                 // <img …/> = <img …>
      .replace(/\s*=\s*'([^']*)'/g, '="$1"').replace(/\s*=\s*"/g, '="')   // 속성 따옴표
      .replace(/<\/?[A-Za-z][\w-]*/g, (m) => m.toLowerCase())   // 태그 이름 대소문자
      .trim();
  }
  const lines = t.split('\n').map((l) => (URL_LINE.test(l.trim()) ? l.trim() : l.replace(/[ \t]+$/, '')));
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l === '') {
      if (!out.length || out[out.length - 1] === '') continue;           // 빈 줄은 한 줄까지
      const prev = out[out.length - 1], next = lines.slice(i + 1).find((x) => x !== '');
      if (URL_LINE.test(prev) && next && URL_LINE.test(next)) continue;   // 이미지 주소 줄 사이 빈 줄은 없는 것으로 (주소 순서 · 개수만 본다)
    }
    out.push(l);
  }
  return out.join('\n').trim();
}
const normKey = (text) => sha(normText(text));

// CLIA 가 만든 슬라이스(/media/slices/<해시>/…)는 이미 버킷 media-slices/ 에 있다 — 복사하지 않는다
const ownSlice = (u) => /\/media\/slices\/[0-9a-f]{20}\//.test(u);
const imageUrls = (text) => [...new Set(blocks(text).filter((b) => b.t === 'img').map((b) => b.src).filter((u) => /^https?:\/\//i.test(u) && !ownSlice(u)))];

// ── 이미지 사본 (CLIA 가 바꾸는 행만) ──
// 설명 칸은 사용자가 올린 글이라 아무 주소나 들어올 수 있다 → 마켓 이미지 CDN 만 받는다 (서버 안쪽 주소를 부르지 않게)
const DEFAULT_HOSTS = '.shopee.co.th,.shopee.sg,.shopee.com.my,.shopee.ph,.shopee.vn,.shopee.co.id,.shopee.tw,.susercontent.com,.slatic.net,.lazcdn.com,.alicdn.com';
const hostOk = (host) => (process.env.ARCHIVE_IMG_HOSTS || DEFAULT_HOSTS).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  .some((h) => (h.startsWith('.') ? host === h.slice(1) || host.endsWith(h) : host === h));
const IMG_MAX = 15 * 1024 * 1024;
const IMG_CONC = Math.max(1, Math.min(8, parseInt(process.env.ARCHIVE_IMG_CONC, 10) || 4));
let active = 0; const waiting = [];
const slot = (fn) => new Promise((ok, no) => {
  const go = () => { active++; Promise.resolve().then(fn).then(ok, no).finally(() => { active--; if (waiting.length) waiting.shift()(); }); };
  if (active < IMG_CONC) go(); else waiting.push(go);
});
const imgKey = (url) => sha(url).slice(0, 40);
async function fetchImage(url) {
  let u = url;
  for (let hop = 0; hop < 4; hop++) {
    const x = new URL(u);
    if (!/^https?:$/.test(x.protocol) || !hostOk(x.hostname.toLowerCase())) throw new Error('host not allowed: ' + x.hostname);
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Mozilla/5.0 (CLIA archive copy)' } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u).href; continue; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const type = (r.headers.get('content-type') || '').split(';')[0].trim();
    if (!/^image\//.test(type)) throw new Error('not an image: ' + (type || 'no type'));
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > IMG_MAX) throw new Error('too large');
    return { buf, type };
  }
  throw new Error('too many redirects');
}
/** 이미지 하나 사본 (이미 받은 것은 그대로 · 실패한 것은 다음에 다시) → 메타 */
async function copyImage(url) {
  const k = imgKey(url);
  const meta = await getJson(`archive/img/${k}.json`);
  if (meta && meta.ok) return { ...meta, reused: true };
  return slot(async () => {
    try {
      const { buf, type } = await fetchImage(url);
      await put(`archive/img/${k}`, buf, type);
      const m = { ok: true, url, type, bytes: buf.length, at: Date.now() };
      await putJson(`archive/img/${k}.json`, m);
      return m;
    } catch (e) {
      const m = { ok: false, url, err: String(e.message || e).slice(0, 200), at: Date.now() };
      await putJson(`archive/img/${k}.json`, m).catch(() => {});
      return m;
    }
  });
}

// ── 설명 안 이미지가 열리는지 (진단 '이미지 깨짐') ──
//   마켓 CDN 주소만(hostOk) HEAD (안 받으면 GET 0바이트), 동시 CHECK_CONC 개. 판단은 실제 응답 코드: 2xx·3xx 열림, 404·410 깨짐,
//   그 밖(시간 초과 · 403 · 429 · 5xx)은 '모름' — 저장하지 않고 이 서버 메모리에 1시간만. 결과는 마켓 · 국가마다 한 파일 archive/imgcheck/<마켓>-<국가>.json
const CHECK_CONC = Math.max(1, Math.min(16, parseInt(process.env.ARCHIVE_IMG_CHECK_CONC, 10) || 6));
const CHECK_TTL = { ok: 7 * 864e5, bad: 864e5 }, UNSURE_TTL = 3600e3;
const checkOn = () => process.env.ARCHIVE_IMG_CHECK !== '0';
let checking = 0; const checkWait = [];
const checkSlot = (fn) => new Promise((ok, no) => {
  const go = () => { checking++; Promise.resolve().then(fn).then(ok, no).finally(() => { checking--; if (checkWait.length) checkWait.shift()(); }); };
  if (checking < CHECK_CONC) go(); else checkWait.push(go);
});
const verdict = (c) => (c >= 200 && c < 400 ? 'ok' : c === 404 || c === 410 ? 'bad' : 'unsure');
const checkPath = (market, cc) => `archive/imgcheck/${market}-${cc}.json`;
const checkMem = new Map(), unsureMem = new Map();
async function checkCache(market, cc) {
  const k = `${market}-${cc}`;
  if (!checkMem.has(k)) checkMem.set(k, new Map(Object.entries((await getJson(checkPath(market, cc))) || {})));
  return checkMem.get(k);
}
async function headCode(url) {
  let u = url;
  try {
    for (let hop = 0; hop < 4; hop++) {
      const x = new URL(u);
      if (!/^https?:$/.test(x.protocol) || !hostOk(x.hostname.toLowerCase())) return -1;   // 마켓 CDN 이 아니면 확인하지 않는다
      const opt = { redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'Mozilla/5.0 (CLIA archive check)' } };
      let r = await fetch(u, { ...opt, method: 'HEAD' });
      if (r.status === 405 || r.status === 501) r = await fetch(u, { ...opt, headers: { ...opt.headers, Range: 'bytes=0-0' } });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u).href; continue; }
      return r.status;
    }
    return 0;
  } catch (_) { return 0; }
}
/** 주소들을 확인 (캐시가 새것이면 그대로). → 새로 저장한 수 */
async function checkUrls(market, cc, urls) {
  const cache = await checkCache(market, cc), now = Date.now(), fresh = [];
  const todo = [...new Set(urls)].filter((u) => { const e = cache.get(u); if (e && now - e.at < CHECK_TTL[verdict(e.c)]) return false;
    const m = unsureMem.get(u); return !(m && now - m < UNSURE_TTL); });
  await Promise.all(todo.map((u) => checkSlot(async () => {
    const c = await headCode(u);
    if (c < 0) return;
    if (verdict(c) === 'unsure') { unsureMem.set(u, Date.now()); return; }
    cache.set(u, { c, at: Date.now() }); fresh.push(u);
  })));
  if (fresh.length && !dry()) await locked(checkPath(market, cc), async () => {
    const cur = (await getJson(checkPath(market, cc))) || {};
    for (const u of fresh) cur[u] = cache.get(u);
    await putJson(checkPath(market, cc), cur);
  });
  return fresh.length;
}
const brokenIn = (cache, urls) => urls.filter((u) => cache.has(u) && verdict(cache.get(u).c) === 'bad').length;
const checks = new Set();
/** 기록한 상품들의 이미지를 뒤에서 확인하고, 깨짐 수가 바뀐 상품만 목록을 다시 쓴다 */
function checkLater(market, cc, pids) {
  if (!checkOn() || !pids.length) return;
  const p = (async () => {
    const texts = await Promise.all(pids.map(async (pid) => { const it = await getJson(itemPath(market, cc, pid)); return it && it.versions.length ? [pid, imageUrls(await latestText(it))] : null; }));
    const urls = texts.filter(Boolean).flatMap((x) => x[1]);
    if (!urls.length) return;
    const cache = await checkCache(market, cc), before = new Map(texts.filter(Boolean).map(([pid, us]) => [pid, brokenIn(cache, us)]));
    if (!(await checkUrls(market, cc, urls))) return;
    const changed = texts.filter(Boolean).filter(([pid, us]) => brokenIn(cache, us) !== before.get(pid)).map((x) => x[0]);
    const items = (await Promise.all(changed.map((pid) => getJson(itemPath(market, cc, pid))))).filter(Boolean);   // 그새 바뀐 기록으로
    if (items.length) await saveIndex(market, cc, items);
  })().catch((e) => console.warn('[archive] image check', market, cc, e.message));
  checks.add(p); p.finally(() => checks.delete(p));
}
/** 테스트 · 화면: 뒤에서 하던 이미지 확인이 끝날 때까지 */
const checksSettled = async () => { while (checks.size) await Promise.all([...checks]); };

// ── 기록 ──
const itemPath = (market, cc, pid) => `archive/items/${market}/${cc}/${pid}.json`;
const indexPath = (market, cc) => `archive/index/${market}-${cc}.json`;
// 모델명: CLIA 제품과 하나로 매칭되면 그 모델(match), 아니면 SKU 앞부분(sku), 그다음 상품명 안의 모델처럼 생긴 낱말(name)
const MODEL_RANK = { name: 1, sku: 2, match: 3 };
const modelish = (t) => t.length >= 4 && /\d/.test(t) && /[A-Z]/.test(t);
function modelOf(r, products = {}) {
  const c = r.candidates || [];
  const m = (c.length === 1 && (products[c[0]] || {}).model) || (r.lg && r.lg.model);
  if (m) return { model: m, by: 'match' };
  const sku = String(r.parentSku || r.sku || '').toUpperCase().split(/[.\s+/]+/)[0] || '';
  if (modelish(sku)) return { model: sku, by: 'sku' };
  const tok = String(r.name || '').toUpperCase().split(/[^A-Z0-9-]+/).find((x) => x.length >= 5 && modelish(x));
  return tok ? { model: tok, by: 'name' } : { model: '', by: '' };
}
/** 업로드 분석(bulk-routes analyze) → 기록할 행: 상품 ID 가 있는 모든 행. 분석 직후(매칭이 행을 고치기 전에) 부른다 */
function rowsOf(a) {
  return (a.rows || []).filter((r) => pidOk(String(r.id || '').trim())).map((r) => ({ row: r.row, ...modelOf(r, a.products) }));
}
const fromAnalysis = (a) => ({ market: a.channel, sheet: a.sheet, headEnd: a.headEnd, cols: a.cols, rows: rowsOf(a) });
// 한 행 묶음(같은 상품 ID) → 상품 기록에 한 번 (같은 내용이면 seen, 다르면 새 버전)
// h = 원문 해시 (보관 · 원복), k = 정규화한 글의 해시 (같은 버전인지). 그 업로드의 원문은 occ.text 에도 남긴다
function applyOccurrence(item, kind, h, k, occ) {
  const last = item.versions.reduce((a, x) => (!a || firstMs(x) >= firstMs(a) ? x : a), null);   // 시간상 마지막 버전
  occ.text = h;
  if (occ.job) {   // 같은 작업을 다시 내줌(재시도 · 다시 받기): 그 버전을 고친다 (뒤에 다른 버전이 생겼으면 그대로)
    const mine = item.versions.find((x) => x.kind === 'clia' && x.seen[0].job === occ.job);
    if (mine) { if (mine === last) { Object.assign(mine, { text: h, key: k }); mine.seen[0] = occ; } return mine; }
  }
  // 같은 업로드가 이미 들어 있으면 그대로 (기록하다 서버가 꺼져 다시 돌릴 때 — 상품 기록은 썼지만 업로드 기록을 못 쓴 경우)
  if (occ.upload && !occ.job) { const had = item.versions.find((x) => x.seen.some((o) => o.upload === occ.upload && !o.job)); if (had) return had; }
  // 내용이 같은 버전이 이미 있으면(마지막 것이 아니어도) 그 버전에 '그때도 같았음'만 — 같은 페이지가 v1 · v3 로 갈라지지 않게 (2026-12-01)
  const same = item.versions.find((x) => (x.key || x.text) === k);
  if (same) { same.seen.push(occ); renumber(item); return same; }
  const v = { v: 0, kind, text: h, key: k, seen: [occ] };
  item.versions.push(v);
  renumber(item);
  return v;
}
// 버전 번호 = 그 내용이 처음 보인 때 순서 (예전 업로드를 나중에 채워도 v1 이 가장 오래된 내용). 같은 때면 들어온 순서
const firstMs = (x) => Math.min(...x.seen.map(msOf));
function renumber(item) {
  item.versions = item.versions.map((x, i) => [x, i]).sort((a, b) => firstMs(a[0]) - firstMs(b[0]) || a[1] - b[1]).map(([x], i) => Object.assign(x, { v: i + 1 }));
}
// 버전 수 = 서로 다른 내용 수 · 마지막 = 가장 최근에 기록된 때 (업로드 · CLIA 결과)
// ── PDP 유형 (목록 요약 · 갤러리 · 필터) — 판별 규칙은 여기 한 곳 ──
//   최신 기록(가장 최근에 본 버전)의 설명 칸을 본다. TYPES 중 정확히 하나 (합계 = 상품 수)
//   none        비었거나 공백 · 제로폭 문자뿐
//   img-<a>-<b> 이미지 a ~ b 장 (IMAGE_BUCKETS) — 마지막 칸은 그 이상 전부 (img-12 = 12장 이상)
//   spec        이미지 없음 · 모든 줄이 짧고(≤ SPEC_LINE_MAX 글자) '항목 / 값' 쌍이 SPEC_MIN_PAIRS 개 이상
//               (두 줄씩 항목 · 값, 또는 한 줄에 '항목: 값' / '항목 | 값' / 탭) — 마케팅 문단이 없다
//   text        이미지 없음 · 위가 아닌 글 (마케팅 문단)
//   내용만 보고 나눈다 (누가 만든 설명인지는 보지 않는다)
const IMAGE_BUCKETS = [[1, 3], [4, 7], [8, 11], [12, Infinity]];   // 이미지 장수 경계 — 여기 한 곳. 12 = Shopee 설명 이미지 최대
const bucketKey = ([a, b]) => (b === Infinity || a === b ? `img-${a}` : `img-${a}-${b}`);
const PDP = {
  IMAGE_BUCKETS,
  SPEC_LINE_MAX: 40,      // 스펙 한 줄 최대 글자 (예: 'ความจุ', '21 กก.', 'TX2521DT5O')
  SPEC_MIN_PAIRS: 2,      // 쌍이 이만큼은 있어야 스펙표로 본다 (한두 줄짜리 짧은 글은 '글만')
  TYPES: ['none', 'text', 'spec', ...IMAGE_BUCKETS.map(bucketKey)],
};
/** 이미지 장수 → 유형 키 (1 이상) */
function imageType(n) {
  const b = IMAGE_BUCKETS.find(([a, z]) => n >= a && n <= z);
  return b ? bucketKey(b) : null;
}
/** 인덱스 항목의 유형 — 예전 키(image-part · image-full)는 저장된 장수로 새 키로 (reindex 전에도 '?' 가 되지 않게) */
function pdpKey(e) {
  if (!e) return null;
  if (PDP.TYPES.includes(e.pdp)) return e.pdp;
  if ((e.pdp === 'image-part' || e.pdp === 'image-full') && +e.imgs > 0) return imageType(+e.imgs);
  return null;
}
const INVISIBLE = /[\s ​-‍⁠﻿]/g;
const SEP_LINE = /^[^:|\t]{1,40}\s*[:|\t]\s*\S/;
// ── 구성 요소 (2026-12-02): 설명 하나에 글(마케팅 문단) · 스펙표 · 이미지가 같이 있을 수 있다 — 겹쳐서 센다. 규칙은 여기 한 곳 ──
//   줄 = 이미지 주소 줄을 뺀 글 줄 (HTML 은 태그를 지우고 줄 단위: <p> · <br> · <tr> · <li> … = 줄바꿈, <td> · <th> 사이 = 탭)
//   스펙 줄 묶음 = 짧은 줄(≤ SPEC_LINE_MAX 글자, '항목: 값' · '항목 | 값' · 탭 줄은 ≤ 2배)이 이어진 덩어리 중
//                 '항목: 값' 줄이 SPEC_MIN_PAIRS 개 이상이거나, 짧은 줄이 SPEC_MIN_PAIRS × 2 줄 이상(두 줄씩 항목 · 값)인 것
//   글 = 스펙 묶음에 들지 않은 줄이 하나라도 있음 (글자 · 숫자가 있는 줄만)
//   이미지 = http(s) 이미지 주소 수. 비어 있음 = 셋 다 없음
const COMBOS = ['text-spec-img', 'text-img', 'spec-img', 'img', 'text-spec', 'text', 'spec', 'none'];   // 서로 겹치지 않음 (합계 = 전체)
const ELEMENTS = ['text', 'spec', 'img'];                                                             // 겹침 허용
const comboKey = (tx, sp, img) => [tx && 'text', sp && 'spec', img && 'img'].filter(Boolean).join('-') || 'none';
function textLines(raw) {
  let t = String(raw || '').replace(/\r\n?/g, '\n');
  if (isHtml(t)) {
    t = t.replace(/<img\b[^>]*>/gi, '\n').replace(/<\/t[dh]>\s*<t[dh]\b[^>]*>/gi, '\t')
      .replace(/<\/?(?:p|div|li|ul|ol|h\d|br|article|section|tr|table|tbody|thead)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, '');
    t = unesc(t);
  }
  return t.split('\n').map((l) => l.replace(/[​-‍⁠﻿]/g, '').replace(/[  ]+/g, ' ').trim())
    .filter((l) => l && !URL_LINE.test(l) && /[\p{L}\p{N}]/u.test(l));
}
function components(raw) {
  const lines = textLines(raw);
  const sepOk = (l) => SEP_LINE.test(l) && l.length <= PDP.SPEC_LINE_MAX * 2;
  const short = (l) => l.length <= PDP.SPEC_LINE_MAX || sepOk(l);
  const role = lines.map(() => 'text');
  for (let i = 0; i < lines.length;) {
    if (!short(lines[i])) { i++; continue; }
    let j = i; while (j < lines.length && short(lines[j])) j++;
    const run = lines.slice(i, j);
    if (run.filter(sepOk).length >= PDP.SPEC_MIN_PAIRS || run.length >= PDP.SPEC_MIN_PAIRS * 2) for (let k = i; k < j; k++) role[k] = 'spec';
    i = j;
  }
  return { lines, role, tx: role.includes('text'), sp: role.includes('spec') };
}
/** 설명 칸 → { type (이미지 장수 구간 · 예전 한 가지 유형), imgs, thumb (첫 이미지), snippet, body (카드용), tx (글), sp (스펙), combo } */
function pdpInfo(text) {
  const raw = String(text || '');
  if (!raw.replace(INVISIBLE, '')) return { type: 'none', imgs: 0, thumb: '', snippet: '', tx: false, sp: false, combo: 'none' };
  const bs = blocks(raw);
  const imgs = bs.filter((b) => b.t === 'img' && /^https?:\/\//i.test(b.src));
  const c = components(raw);
  const snippet = c.lines.join(' ').split(/\s+/).slice(0, 8).join(' ').slice(0, 60);
  const combo = comboKey(c.tx, c.sp, imgs.length);
  const specLines = c.lines.filter((l, i) => c.role[i] === 'spec');
  const pairs = c.sp ? specPairs(specLines, specLines.every((l) => SEP_LINE.test(l))) : null;
  // 카드용 본문: 글만 → 문단 그대로 · 스펙만 → 항목 · 값 쌍 · 글 + 스펙 → { text (글 줄), pairs }
  const body = c.tx && c.sp ? { text: c.lines.filter((l, i) => c.role[i] === 'text').join('\n').slice(0, BODY_MAX), pairs } : c.tx ? textBody(bs) : pairs || undefined;
  const base = { imgs: imgs.length, thumb: imgs.length ? imgs[0].src : '', snippet, tx: c.tx, sp: c.sp, combo, ...(body !== undefined && !imgs.length ? { body } : {}) };
  if (imgs.length) return { type: imageType(imgs.length), ...base };
  return { type: c.tx ? 'text' : c.sp ? 'spec' : 'none', ...base };
}
// 갤러리 카드용 본문 (글 · 스펙만): 실제 설명처럼 줄바꿈 · 문단을 지킨 앞부분 / 항목 · 값 쌍 — 카드에는 7~9줄만 보인다
const BODY_MAX = 700, PAIRS_MAX = 12;
function textBody(bs) {
  let t = bs.filter((b) => b.t === 'text').map((b) => b.v).join('\n\n').replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .split('\n').map((l) => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (t.length > BODY_MAX) t = t.slice(0, BODY_MAX).replace(/\s+\S*$/, '');
  return t;
}
function specPairs(lines, sep) {
  const out = [];
  // 한 줄 '항목 · 값': 모든 줄에 있는 구분자로 (탭 → | → :) — 'DTS:X | Yes' 는 | 에서
  const ch = sep && ['\t', '|', ':'].find((c) => lines.every((l) => l.includes(c)));
  if (ch) for (const l of lines) { const i = l.indexOf(ch); out.push([l.slice(0, i).trim(), l.slice(i + 1).trim()]); }
  else if (sep) for (const l of lines) { const m = /^([^:|\t]+?)\s*[:|\t]\s*(.*)$/.exec(l); out.push([m[1], m[2]]); }
  else for (let i = 0; i < lines.length; i += 2) out.push([lines[i], lines[i + 1] || '']);
  return out.slice(0, PAIRS_MAX);
}
// 작은 썸네일 주소: CLIA 사본 → CLIA 슬라이스의 그리드용 작은 그림 → 마켓 CDN 리사이즈 주소 (화면은 안 되면 원래 주소로)
function thumbUrl(url) {
  const u = String(url || '');
  if (/\/media\/slices\/[0-9a-f]{20}\//.test(u)) return u.replace('/media/slices/', '/media/slices-t/');
  if (/\/file\/[\w-]+$/.test(u) && /shopee|susercontent/.test(u)) return u + '@resize_w360_nl';                  // Shopee
  const m = /\.(jpe?g|png|webp)$/i.exec(u);
  if (m && /slatic\.net|lazcdn\.com|alicdn\.com/.test(u)) return `${u}_360x360q75.${m[1].toLowerCase() === 'png' ? 'png' : 'jpg'}_.webp`;   // Lazada
  return u;
}

function latestVersion(it) {
  return it.versions.flatMap((x) => x.seen.map((o) => ({ o, x }))).sort((a, b) => msOf(a.o) - msOf(b.o)).pop();
}
const latestText = async (it) => { const occ = latestVersion(it); return getText(occ.o.text || occ.x.text); };
// 마켓이 세는 설명 글자 수 (이미지 주소만 있는 줄은 빼고) — Shopee 3,000자 한도
const textLen = (text) => String(text || '').split(/\r?\n/).filter((l) => !URL_LINE.test(l.trim())).join('\n').trim().length;
async function indexEntry(it) {
  const occ = latestVersion(it);
  const text = await getText(occ.o.text || occ.x.text);
  const info = pdpInfo(text);
  const urls = info.imgs ? imageUrls(text) : [];
  const broken = urls.length && it.market ? brokenIn(await checkCache(it.market, it.country), urls) : 0;
  return { sku: it.sku || '', model: it.model || '', name: (it.name || '').slice(0, 120), n: it.versions.length,
    last: whenOf(occ.o), lastMs: msOf(occ.o), kind: occ.x.kind, pdp: info.type, imgs: info.imgs, thumb: info.thumb, snippet: info.snippet,
    ...(info.body !== undefined ? { body: info.body } : {}),
    tx: info.tx, sp: info.sp, len: textLen(text), ...(broken ? { broken } : {}),
    ...(it.status ? { st: it.status.v, stBy: it.status.by, stAt: it.status.at, stFile: it.status.fileName } : {}) };
}
// 예전 목록 줄(본문 없음): 그 쪽에 보일 글 · 스펙 카드만 상품 기록에서 바로 (reindex 가 목록에 채운다)
async function bodyOf(market, cc, pid) {
  const it = await getJson(itemPath(market, cc, pid));
  if (!it || !it.versions.length) return undefined;
  const occ = latestVersion(it);
  return pdpInfo(await getText(occ.o.text || occ.x.text)).body;
}
async function saveIndex(market, cc, items) {
  const entries = await Promise.all(items.map(async (it) => [it.pid, await indexEntry(it)]));
  await locked(indexPath(market, cc), async () => {
    const idx = (await getJson(indexPath(market, cc))) || {};
    for (const [pid, e] of entries) idx[pid] = e;
    await putJson(indexPath(market, cc), idx);
  });
}

// ── 빼기 · 지우기 (테스트 · 합성 업로드) ──
// archive/excluded.json { ids: { <업로드>: { at, why } } } — 여기 든 업로드는 다시 기록하지 않는다 (업로드 경로 · 작업 · 채우기 모두)
async function excludedIds() { const e = await getJson('archive/excluded.json'); return new Set(Object.keys((e && e.ids) || {})); }
/** archive/ 아래 키 목록 (버킷 + 로컬 사본) */
async function listKeys(prefix) {
  if (!prefix.startsWith('archive/')) throw new Error('archive/ only');
  const out = new Set();
  if (store.enabled()) for (const k of (await store.listRemote(prefix)).keys()) out.add(k);
  const walk = (d, rel) => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of es) { if (e.isDirectory()) walk(path.join(d, e.name), rel + e.name + '/'); else out.add(rel + e.name); } };
  walk(path.join(DIR, prefix), prefix);
  return [...out].filter((k) => !(dry() && dry().has(k + '\u0000deleted')));
}
/** 지우기 — archive/ 접두사 안만 (원본 업로드 bulk/<업로드>/ 등 다른 것은 절대 지우지 않는다) */
async function del(keys) {
  if (!keys.length) return;
  const bad = keys.find((k) => !/^archive\/[\w.\/-]+$/.test(k) || k.includes('..'));
  if (bad) throw new Error('refusing to delete outside archive/: ' + bad);
  const DRY = dry();
  if (DRY) { for (const k of keys) { DRY.delete(k); DRY.set(k + '\u0000deleted', true); } return; }
  for (const k of keys) fs.rmSync(path.join(DIR, k), { force: true });
  if (store.enabled()) await store.deleteKeys(keys);
}

/**
 * 목록(index)을 상품 기록에서 다시 계산 (PDP 유형 · 썸네일이 없는 예전 목록) — apply 가 아니면 세기만. 같으면 쓰지 않는다 (멱등)
 * → { groups: { 'shopee/th': { items, changed, counts, hist } }, changed }
 */
/** 업로드 원본의 상품 ID → Status 칸 값 (칸이 없으면 null) — 벌크 analyze 로 읽기만 */
async function statusesOf(upload, memo) {
  if (memo.has(upload)) return memo.get(upload);
  let m = null;
  try {
    const man = await getJson(`archive/uploads/${upload}.json`), buf = man && await getFile(man.file);
    if (buf) {
      const a = require('./bulk-routes').analyze(await xlsx.load(buf), man.fileName || 'upload.xlsx');
      if (a.cols && a.cols.status) { m = new Map(); for (const r of a.rows) { const pid = String(r.id || '').trim(), st = String(r.status || '').trim(); if (pidOk(pid) && st && !m.has(pid)) m.set(pid, st); } }
    }
  } catch (e) { console.warn('[archive] status of', upload, e.message); }
  memo.set(upload, m);
  return m;
}
async function reindex({ apply = false, log = () => {} } = {}) {
  const R = { mode: apply ? 'apply' : 'dry-run', groups: {}, changed: 0, items: 0 };
  const statusMemo = new Map();
  const groups = new Set((await listKeys('archive/items/')).map((k) => /^archive\/items\/([a-z]+)\/([a-z]{2})\//.exec(k)).filter(Boolean).map((m) => `${m[1]}/${m[2]}`));
  for (const g of [...groups].sort()) {
    const [market, cc] = g.split('/');
    const old = (await getJson(indexPath(market, cc))) || {}, idx = {};
    const counts = Object.fromEntries(COMBOS.map((t) => [t, 0])), els = Object.fromEntries(ELEMENTS.map((t) => [t, 0])), hist = {}, lives = { live: 0, 'not-live': 0, unknown: 0, found: 0 };
    let changed = 0;
    const items = [];
    for (const k of await listKeys(`archive/items/${market}/${cc}/`)) {
      const it = await getJson(k);
      if (it && it.versions.length) items.push(it);
    }
    // 판매 상태 근거가 없는 예전 기록: 그 상품이 든 업로드 원본(archive/files)에 Status 칸이 있으면 그 값 (최근 업로드부터)
    for (const it of items) {
      if (it.status) continue;
      const ups = it.versions.flatMap((x) => x.seen).filter((o) => o.kind === 'upload' && o.upload).sort((a, b) => msOf(b) - msOf(a));
      for (const o of ups) {
        const m = await statusesOf(o.upload, statusMemo);
        if (m && m.has(it.pid)) { setStatus(it, m.get(it.pid), o); lives.found++; if (apply) await locked(itemPath(market, cc, it.pid), () => putJson(itemPath(market, cc, it.pid), it)); break; }
      }
    }
    // 설명 안 이미지 확인 (저장할 때만 — 미리 보기는 마켓에 요청하지 않는다)
    if (apply && checkOn()) await checkUrls(market, cc, (await Promise.all(items.map(async (it) => imageUrls(await latestText(it))))).flat());
    let broken = 0;
    for (const it of items) {
      const e = await indexEntry(it);
      lives[statusOf(e)]++; if (e.broken) broken++;
      idx[it.pid] = e; counts[comboOf(e)]++; for (const k of elementsOf(e)) els[k]++;
      const b = e.imgs >= 13 ? '13+' : String(e.imgs); hist[b] = (hist[b] || 0) + 1;
      if (JSON.stringify(old[it.pid]) !== JSON.stringify(e)) changed++;
      await new Promise((r) => setImmediate(r));
    }
    const removed = Object.keys(old).filter((p) => !idx[p]).length;
    changed += removed;
    R.groups[g] = { items: Object.keys(idx).length, changed, counts, hist };
    R.items += Object.keys(idx).length; R.changed += changed;
    log(`${g}: 상품 ${Object.keys(idx).length} · 바뀜 ${changed} · ${COMBOS.map((t) => `${t} ${counts[t]}`).join(' · ')}`);
    log(`  요소(겹침): ${ELEMENTS.map((t) => `${t} ${els[t]}`).join(' · ')}`);
    log(`  이미지 장수: ${Object.keys(hist).sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).map((b) => `${b}장 ${hist[b]}`).join(' · ')}`);
    log(`  Status: live ${lives.live} · not-live ${lives['not-live']} · unknown ${lives.unknown} (업로드 원본 Status 칸에서 새로 ${lives.found}) · 이미지 깨짐 상품 ${broken}`);
    Object.assign(R.groups[g], { els, lives, broken });
    if (apply && changed) await locked(indexPath(market, cc), () => putJson(indexPath(market, cc), idx));
  }
  return R;
}

/**
 * 업로드 기록을 Archive 에서 완전히 뺀다 (지정한 업로드 ID 들 — 합성 · 테스트 업로드).
 *   그 업로드(와 그 업로드로 만든 작업의 CLIA 결과)의 '그때 내용' 기록을 상품마다 빼고, 남은 기록이 없는 버전 · 상품은 지운다.
 *   버전은 내용 · 시간 기준이라, 남은 업로드만으로 시간순 다시 반영한 것과 같은 결과다 (남은 버전 번호도 다시 매김).
 *   그 마켓 · 국가 목록(index)은 남은 상품으로 다시 만들고, 업로드 · 작업 기록, 다른 데서 안 쓰는 파일 · 글 사본도 지운다.
 *   지운 업로드는 archive/excluded.json 에 넣어 업로드 경로 · 작업 · 채우기가 다시 기록하지 않게 한다.
 *   apply 가 아니면 세기만 한다 (쓰기 · 지우기 없음). 다시 돌려도 할 일이 없으면 아무것도 바꾸지 않는다.
 */
async function purgeUploads(ids, { apply = false, log = () => {} } = {}) {
  const P = new Set((ids || []).map((x) => String(x).trim().toLowerCase()).filter((x) => /^[0-9a-f]{16}$/.test(x)));
  const R = { mode: apply ? 'apply' : 'dry-run', requested: P.size, recorded: [], pending: [], notFound: [], jobs: [], groups: {},
    itemsTouched: 0, itemsDeleted: 0, versionsRemoved: 0, occurrencesRemoved: 0, files: 0, texts: 0, excludedAdded: 0, changed: false };
  if (!P.size) return R;
  const groups = new Set(), files = new Set(), dropKeys = [];
  for (const id of P) {
    const man = await getJson(`archive/uploads/${id}.json`), pend = await getJson(`archive/pending/${id}.json`);
    if (man) { R.recorded.push(id); groups.add(`${man.market}/${man.country}`); files.add(man.file); dropKeys.push(`archive/uploads/${id}.json`); }
    if (pend) { if (!man) R.pending.push(id); files.add(pend.file); dropKeys.push(`archive/pending/${id}.json`); }
    if (!man && !pend) R.notFound.push(id);
  }
  for (const k of await listKeys('archive/jobs/')) {
    const j = await getJson(k);
    if (j && P.has(j.upload)) { R.jobs.push(j.job); groups.add(`${j.market}/${j.country}`); files.add(j.file); dropKeys.push(k); }
  }
  const ex = await excludedIds(), add = [...P].filter((id) => !ex.has(id));
  R.excludedAdded = add.length;
  // 상품마다: 지울 업로드의 기록을 뺀다
  const removedTexts = new Set(), writes = [], itemDel = [];
  for (const g of groups) {
    const [market, cc] = g.split('/');
    let n = 0, gone = 0;
    for (const k of await listKeys(`archive/items/${market}/${cc}/`)) {
      const item = await getJson(k);
      if (!item) continue;
      let changed = false;
      for (const v of item.versions) {
        const keep = v.seen.filter((o) => !P.has(o.upload));
        if (keep.length === v.seen.length) continue;
        changed = true;
        R.occurrencesRemoved += v.seen.length - keep.length;
        v.seen.filter((o) => P.has(o.upload)).forEach((o) => o.text && removedTexts.add(o.text));
        removedTexts.add(v.text);
        v.seen = keep;
        if (keep.length) { const first = keep.slice().sort((a, b) => msOf(a) - msOf(b))[0]; v.text = first.text || v.text; v.kind = first.kind; }
      }
      if (!changed) continue;
      const before = item.versions.length;
      item.versions = item.versions.filter((v) => v.seen.length);
      R.versionsRemoved += before - item.versions.length;
      n++;
      if (!item.versions.length) { gone++; itemDel.push(k); } else { renumber(item); writes.push([k, item]); }
    }
    R.groups[g] = { itemsTouched: n, itemsDeleted: gone };
    R.itemsTouched += n; R.itemsDeleted += gone;
  }
  // 다른 데서 안 쓰는 파일 · 글 사본 (남은 업로드 · 작업 · 보류 기록과 남은 상품 전부를 본다)
  const keepFiles = new Set();
  for (const pre of ['archive/uploads/', 'archive/jobs/', 'archive/pending/']) {
    for (const k of await listKeys(pre)) { if (dropKeys.includes(k)) continue; const m = await getJson(k); if (m && m.file) keepFiles.add(m.file); }
  }
  const delFiles = [...files].filter((h) => h && !keepFiles.has(h)).map((h) => `archive/files/${h}.xlsx`);
  const keepTexts = new Set();
  const rewritten = new Map(writes), deletedItems = new Set(itemDel);
  if (removedTexts.size) {
    for (const k of await listKeys('archive/items/')) {
      if (deletedItems.has(k)) continue;
      const it = rewritten.get(k) || await getJson(k);
      for (const v of (it && it.versions) || []) { keepTexts.add(v.text); v.seen.forEach((o) => o.text && keepTexts.add(o.text)); }
    }
  }
  const delTexts = [...removedTexts].filter((h) => h && !keepTexts.has(h)).map((h) => `archive/text/${h}.txt`);
  R.files = delFiles.length; R.texts = delTexts.length;
  R.changed = !!(R.recorded.length || R.pending.length || R.jobs.length || R.itemsTouched || add.length);
  log(`${R.mode}: 업로드 ${P.size}개 (기록됨 ${R.recorded.length} · 보류 ${R.pending.length} · 없음 ${R.notFound.length}) · 작업 ${R.jobs.length}`);
  for (const [g, x] of Object.entries(R.groups)) log(`  ${g}: 상품 ${x.itemsTouched}개에서 빼기 → 그중 ${x.itemsDeleted}개는 남는 기록이 없어 삭제`);
  log(`  버전 -${R.versionsRemoved} · 그때 기록 -${R.occurrencesRemoved} · 파일 사본 -${R.files} · 글 사본 -${R.texts}`);
  if (!apply || !R.changed) return R;
  // 쓰기 순서: 제외 목록 → 상품 → 목록(index) → 지우기 (중간에 꺼져도 다시 돌리면 이어진다)
  if (add.length) {
    const e = (await getJson('archive/excluded.json')) || { ids: {} };
    for (const id of add) e.ids[id] = { at: new Date().toISOString(), why: 'purged' };
    await putJson('archive/excluded.json', e);
  }
  for (const [k, it] of writes) await locked(k, () => putJson(k, it));
  await del(itemDel);
  for (const g of groups) {
    const [market, cc] = g.split('/');
    await locked(indexPath(market, cc), async () => {
      const idx = {};
      for (const k of await listKeys(`archive/items/${market}/${cc}/`)) { const it = await getJson(k); if (it && it.versions.length) idx[it.pid] = await indexEntry(it); }
      await putJson(indexPath(market, cc), idx);
    });
  }
  await del([...dropKeys, ...delFiles, ...delTexts]);
  return R;
}

/**
 * 업로드(첨부) 때: 매칭된 행의 설명 칸을 그 시점 상태로 (기다리지 않아도 된다 — 업로드 응답을 늦추지 않게)
 * { upload, buf, wb?, market, country, fileName, uploadAt, sheet, cols: {id, sku, parentSku, name, desc}, rows: [{row, model}] }
 */
async function recordUpload(a) {
  if (!MARKETS.includes(a.market) || !ccOk(a.country) || !a.cols || !a.cols.desc || !a.cols.id) return null;
  if (await getJson(`archive/uploads/${a.upload}.json`)) return null;   // 이미 기록함
  const wb = a.wb || await xlsx.load(a.buf);
  const sheet = wb.sheets.find((s) => s.path === a.sheet);
  if (!sheet) return null;
  const uploadAt = a.uploadAt || Date.now(), ex = exportAt(a.fileName, uploadAt), file = await putFile(a.buf);
  const get = (cells, c) => (c ? String(cells.get(c) || '').trim() : '');
  const byPid = new Map();
  for (const r of a.rows) {
    const cells = sheet.rows.get(r.row); if (!cells) continue;
    const pid = get(cells, a.cols.id); if (!pidOk(pid)) continue;
    if (!byPid.has(pid)) byPid.set(pid, { pid, rows: [], text: String(cells.get(a.cols.desc) || ''), sku: get(cells, a.cols.sku) || get(cells, a.cols.parentSku),
      name: get(cells, a.cols.name), model: r.model || '', by: r.by || (r.model ? 'match' : ''), status: null });
    byPid.get(pid).rows.push(r.row);
    const st = get(cells, a.cols.status);   // 판매 상태 칸 (Shopee Live · Lazada Active) — 그 상품의 첫 값
    if (st && byPid.get(pid).status == null) byPid.get(pid).status = st.slice(0, 40);
  }
  const pendSt = (await getJson(statusPendingPath(a.market, a.country))) || {};   // 상태 목록이 먼저 온 상품
  const done = [], man = { upload: a.upload, market: a.market, country: a.country, fileName: a.fileName || '', uploadAt, exportAt: ex, file,
    sheet: a.sheet, col: a.cols.desc, items: {}, stats: { newItems: 0, newVersions: 0, same: 0 } };
  await pool([...byPid.values()], 8, async (p) => {
    const h = await putText(p.text);
    const occ = { kind: 'upload', upload: a.upload, fileName: man.fileName, at: uploadAt, exportAt: ex, file, sheet: a.sheet, col: a.cols.desc, rows: p.rows,
      ...(p.status != null ? { status: p.status } : {}) };
    await locked(itemPath(a.market, a.country, p.pid), async () => {
      const item = (await getJson(itemPath(a.market, a.country, p.pid))) || { market: a.market, country: a.country, pid: p.pid, versions: [] };
      Object.assign(item, { sku: p.sku || item.sku, name: p.name || item.name });
      setModel(item, p.model, p.by);
      const before = item.versions.length;
      const v = applyOccurrence(item, 'upload', h, normKey(p.text), occ);
      if (!item.status && pendSt[p.pid]) applyStatus(item, pendSt[p.pid]);
      if (p.status != null) setStatus(item, p.status, occ);
      await putJson(itemPath(a.market, a.country, p.pid), item);
      man.items[p.pid] = v.v;
      if (before === 0) man.stats.newItems++; else if (item.versions.length > before) man.stats.newVersions++; else man.stats.same++;
      done.push(item);
    });
  });
  await saveIndex(a.market, a.country, done);
  await putJson(`archive/uploads/${a.upload}.json`, man);
  if (!dry()) checkLater(a.market, a.country, done.map((it) => it.pid));   // 설명 안 이미지가 열리는지 (기다리지 않는다)
  return man;
}
// ── 판매 상태 (Status) ── item.status = { v: 'live' | 'not-live', by: 'status-column', raw, at, ms, upload, fileName }. 없으면 'unknown'
//   근거: 그 업로드의 Status 칸 — 벌크 Check 와 같은 판정(bulk-check-match.live: Live · Active 만 라이브, 그 밖의 값은 라이브 아님).
//   Status 칸이 있는 가장 최근 업로드의 값을 쓴다 (칸이 없는 업로드는 바꾸지 않는다). 벌크에 따로 쓰는 라이브 목록은 없다 (2026-12-02 코드 확인)
const liveWord = (st) => require('./bulk-check-match').live({ status: st }, { status: true });
const STATUSES = ['live', 'not-live', 'unknown'];
// 근거 고르기: 더 최근 날짜가 이긴다. 같은 날이면 마켓 내보내기의 Status 칸 > 사람이 만든 Live 목록, 그다음 나중에 들어온 것
const STATUS_RANK = { 'live-list': 1, 'status-column': 2 };
const dayOf = (ev) => ev.day || String(ev.at || '').slice(0, 10);
const wins = (a, b) => !b || dayOf(a) > dayOf(b) || (dayOf(a) === dayOf(b) && ((STATUS_RANK[a.by] || 0) > (STATUS_RANK[b.by] || 0)
  || ((STATUS_RANK[a.by] || 0) === (STATUS_RANK[b.by] || 0) && a.ms >= b.ms)));
function applyStatus(item, ev) { if (!wins(ev, item.status)) return false; item.status = ev; return true; }
function setStatus(item, raw, occ) {
  const at = whenOf(occ);
  return applyStatus(item, { v: liveWord(raw) ? 'live' : 'not-live', by: 'status-column', raw: String(raw).slice(0, 40), at, day: at.slice(0, 10), ms: msOf(occ), upload: occ.upload, fileName: occ.fileName || '' });
}

// ── 상태 목록 업로드 (2026-12-02): 설명 칸이 없고 상품 ID + 'Live'(또는 Status · สถานะ) 칸이 있는 엑셀 ──
//   예: Shopee_LG_Mapping_261105.xlsx — Shopee 내보내기에 사람이 'Live' 칸을 붙인 것 (Live / 빈칸). 버전은 만들지 않고 상태만.
//   'Live' 칸: Live(· Active · Y · Yes · O · ✓)면 live, 빈칸 · 그 밖이면 not-live. Status 칸: 벌크와 같은 판정, 빈칸은 건너뜀.
//   날짜 = 파일 이름의 YYMMDD(261105 → 2026-11-05), 없으면 업로드 날짜. 파일에 없는 상품은 그대로(모름이면 모름)
const LIVE_HEAD = /^\s*live\s*$/i, LIVE_YES = /^(live|active|y|yes|true|1|o|✓|✔)$/i;
const statusPendingPath = (market, cc) => `archive/status/${market}-${cc}.json`;   // 아직 기록이 없는 상품의 상태 — 처음 기록될 때 쓴다
function statusList(wb) {
  const { detect } = require('./bulk-routes');
  const out = new Map();
  for (const sheet of wb.sheets) {
    const d = detect(sheet);
    if (!d.found.id || d.found.desc) continue;
    const head = (c) => c.labels.some((l, n) => c.rows[n] <= d.headEnd && LIVE_HEAD.test(l));
    const liveCol = (d.cols.find(head) || {}).col, col = liveCol || d.found.status;
    if (!col) continue;
    const by = liveCol ? 'live-list' : 'status-column';
    for (const [r, cells] of sheet.rows) {
      if (r <= d.headEnd) continue;
      const pid = String(cells.get(d.found.id) || '').trim(), raw = String(cells.get(col) || '').trim();
      if (!pidOk(pid) || (by === 'status-column' && !raw)) continue;
      const live = by === 'live-list' ? LIVE_YES.test(raw) : liveWord(raw);
      const prev = out.get(pid);
      if (!prev || (live && !prev.live)) out.set(pid, { live, raw: raw.slice(0, 40), by });   // 시트 여럿이면 한 곳이라도 Live 면 live
    }
  }
  return out;
}
function dayFromName(fileName) {
  const m = /(?:^|\D)(\d{2})(\d{2})(\d{2})(?:\D|$)/.exec(String(fileName || '').replace(/\.xlsx$/i, ''));
  if (!m) return '';
  const [y, mo, d] = [2000 + +m[1], +m[2], +m[3]];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(mo)}-${pad(d)}` : '';
}
async function recordStatusList(o, a, list) {
  const market = MARKETS.includes(o.market) ? o.market : o.job && MARKETS.includes(o.job.channel) ? o.job.channel : MARKETS.includes(a.channel) ? a.channel : '';
  // 나라: 그 마켓에서 목록의 상품 ID 가 이미 가장 많이 기록된 나라 → (아무 나라에도 없으면) 업로드 때 고른 나라 → 업로드와 같은 판정
  let country = ccOk(o.country) ? o.country : '';
  if (!country && market) {
    const pids = [...list.keys()], hits = [];
    for (const k of await listKeys('archive/index/')) {
      const m = new RegExp(`^archive/index/${market}-([a-z]{2})\\.json$`).exec(k); if (!m) continue;
      const idx = (await getJson(k)) || {};
      hits.push([m[1], pids.filter((p) => idx[p]).length]);
    }
    const best = hits.sort((x, y) => y[1] - x[1])[0];
    country = best && best[1] ? best[0] : ccOk(o.selected) ? o.selected
      : await countryFor(a, o.selected, { job: o.job, hist: o.hist, fileName: o.fileName });
  }
  if (!market || !country) return { status: 'skip', reason: `status list: ${!market ? 'market' : 'country'} unknown` };
  const uploadAt = o.uploadAt || Date.now();
  const day = dayFromName(o.fileName) || new Date(uploadAt).toISOString().slice(0, 10);
  const R = { n: 0, live: 0, notLive: 0, older: 0, pending: 0 }, done = [], pend = {};
  await pool([...list.entries()], 8, async ([pid, x]) => {
    const ev = { v: x.live ? 'live' : 'not-live', by: x.by, raw: x.raw, at: day, day, ms: uploadAt, upload: o.upload, fileName: o.fileName || '' };
    await locked(itemPath(market, country, pid), async () => {
      const item = await getJson(itemPath(market, country, pid));
      if (!item || !item.versions.length) { pend[pid] = ev; R.pending++; return; }
      if (!applyStatus(item, ev)) { R.older++; return; }
      await putJson(itemPath(market, country, pid), item);
      done.push(item); R.n++; R[x.live ? 'live' : 'notLive']++;
    });
  });
  if (done.length) await saveIndex(market, country, done);
  if (Object.keys(pend).length) await locked(statusPendingPath(market, country), async () => {
    const cur = (await getJson(statusPendingPath(market, country))) || {};
    for (const [pid, ev] of Object.entries(pend)) if (wins(ev, cur[pid])) cur[pid] = ev;
    await putJson(statusPendingPath(market, country), cur);
  });
  await putJson(`archive/uploads/${o.upload}.json`, { upload: o.upload, kind: 'status-list', market, country, fileName: o.fileName || '', uploadAt, day, items: {}, stats: R });
  const reason = `상태 갱신 ${R.n}개 (live ${R.live} / not-live ${R.notLive})${R.older ? ` · 더 최근 근거가 있어 그대로 ${R.older}` : ''}${R.pending ? ` · 아직 기록 없는 상품 ${R.pending}(처음 기록될 때 적용)` : ''}`;
  console.log(`[archive] 상태 목록 ${o.fileName || o.upload} (${market}/${country}, ${day}): ${reason}`);
  return { status: 'status-list', reason, market, country, day, ...R };
}
const statusOf = (e) => (e.st === 'live' || e.st === 'not-live' ? e.st : 'unknown');
function setModel(item, model, by) {
  if (model && (!item.model || (MODEL_RANK[by] || 0) >= (MODEL_RANK[item.modelBy] || 0))) Object.assign(item, { model, modelBy: by || '' });
}

// ── 업로드만으로 기록 (마켓 · 국가 정하기) ──
const enough = (n, all) => n >= Math.max(3, Math.ceil(all * 0.1));
const CC_IN_NAME = /(?:^|[_\-\s.])(th|sg|my|ph|vn|id|tw)(?:[_\-\s.]|$)/i;
/**
 * 국가: 작업에 정해진 나라 → 업로드 때 고른 나라(엑셀 증거가 다른 나라를 가리키면 그 나라, 어느 나라인지 모르면 '') →
 *   (고른 나라가 없을 때) 상품 ID 히스토리 → 모델 코드 · 태국 문자(bulk-country.guess) → 파일 이름의 _th_ 같은 표시. 못 정하면 ''
 * hist 를 주면(읽기 전용, 예전 업로드 채우기) 그것만 쓰고, 안 주면 업로드 경로와 같은 bulk-country.check (히스토리 읽기)
 */
async function countryFor(a, selected, { job, hist, fileName } = {}) {
  const bc = require('./bulk-country');
  if (job && ccOk(job.country)) return job.country;
  const sig = bc.signals(a);
  if (ccOk(selected)) {
    const bad = hist ? bc.judge(sig, selected, hist) : await bc.check(a, selected, require('./bulk-routes').analyze, (b) => xlsx.load(b));
    return !bad ? selected : ccOk(bad.detected) ? bad.detected : '';
  }
  if (hist && sig.ids.length) {
    const best = Object.entries(hist).map(([c, set]) => [c, sig.ids.filter((x) => set.has(x)).length]).sort((x, y) => y[1] - x[1])[0];
    if (best && enough(best[1], sig.ids.length)) return best[0];
  }
  const g = bc.guess(sig);
  if (g) return g;
  const m = CC_IN_NAME.exec(String(fileName || '').replace(/\.xlsx$/i, ''));
  return m ? m[1].toLowerCase() : '';
}
const uploading = new Map();   // upload → 기록 중 (모델 갱신 · 작업 만들기가 기다린다)
/**
 * 업로드(첨부)만으로: 상품 ID 가 있는 모든 행을 그 시점 상태로 (매칭 · LG.com 조회 없이). 마켓 · 국가를 못 정하면 pending 으로만.
 * { upload, buf, wb, analysis (bulk-routes analyze), rows (rowsOf — 분석 직후), selected, fileName, uploadAt, job?, hist?, market?, country? }
 * → { status: 'recorded', man } | { status: 'pending', reason } | { status: 'skip', reason }
 */
function recordAll(o) {
  const p = (uploading.get(o.upload) || Promise.resolve()).then(() => recordAllNow(o));
  uploading.set(o.upload, p.catch(() => {}));
  p.catch(() => {}).finally(() => { if (uploading.get(o.upload) === p) uploading.delete(o.upload); });
  return p;
}
async function recordAllNow(o) {
  if (o.optOut) return { status: 'skip', reason: 'opted out (archive=0)' };
  if ((await excludedIds()).has(o.upload)) return { status: 'skip', reason: 'excluded' };
  if (await getJson(`archive/uploads/${o.upload}.json`)) return { status: 'skip', reason: 'already recorded' };
  const forced = MARKETS.includes(o.market) && ccOk(o.country);
  const held = await getJson(`archive/pending/${o.upload}.json`);
  if (held && !held.resolved && !forced) return { status: 'skip', reason: 'pending — needs assign' };   // 다시 돌려도 그대로 (지정해야 기록)
  const a = o.analysis;
  if (!a.cols || !a.cols.desc) {   // 설명 칸 없음 + 상품 ID · Live(Status) 칸 → 상태 목록 (버전 없이 상태만)
    const list = statusList(o.wb || await xlsx.load(o.buf));
    if (list.size) return recordStatusList(o, a, list);
  }
  const market = MARKETS.includes(o.market) ? o.market : o.job && MARKETS.includes(o.job.channel) ? o.job.channel : MARKETS.includes(a.channel) ? a.channel : '';
  const country = ccOk(o.country) ? o.country : await countryFor(a, o.selected, { job: o.job, hist: o.hist, fileName: o.fileName });
  const reason = !a.cols || !a.cols.desc ? 'no description column' : !a.cols.id ? 'no product ID column' : !(o.rows || []).length ? 'no product rows'
    : !market ? 'market unknown' : !country ? 'country unknown' : '';
  if (reason === 'market unknown' || reason === 'country unknown') {   // 나중에 지정할 수 있게 따로 (어디에도 안 보인다)
    await putJson(`archive/pending/${o.upload}.json`, { upload: o.upload, reason, market, country, fileName: o.fileName || '', uploadAt: o.uploadAt,
      exportAt: exportAt(o.fileName, o.uploadAt), rows: o.rows.length, file: await putFile(o.buf), at: Date.now() });
    return { status: 'pending', reason, market, country };
  }
  if (reason) return { status: 'skip', reason };
  const man = await recordUpload({ upload: o.upload, buf: o.buf, wb: o.wb, market, country, fileName: o.fileName, uploadAt: o.uploadAt,
    sheet: a.sheet, cols: a.cols, rows: o.rows });
  if (!man) return { status: 'skip', reason: 'sheet not found' };
  const pend = await getJson(`archive/pending/${o.upload}.json`);
  if (pend && !pend.resolved) await putJson(`archive/pending/${o.upload}.json`, { ...pend, resolved: { market, country, at: Date.now() } });
  return { status: 'recorded', man };
}
/** 작업을 만들 때 · CLIA 결과를 내줄 때 · 나중에 지정할 때(assign): 그 업로드를 정한 마켓 · 국가로 (이미 했으면 그대로) */
async function ensureUpload(upload, { market, country }) {
  await uploading.get(upload);
  if (await getJson(`archive/uploads/${upload}.json`)) return { status: 'skip', reason: 'already recorded' };
  let up = await require('./bulk-jobs').readUpload(upload);
  if (!up) {   // 나라가 달라 업로드가 거절된 것(벌크에는 저장 안 됨)도 Archive 에는 파일이 있다
    const pend = await getJson(`archive/pending/${upload}.json`), buf = pend && await getFile(pend.file);
    if (buf) up = { buf, meta: { fileName: pend.fileName, at: pend.uploadAt } };
  }
  if (!up) return { status: 'skip', reason: 'upload not found' };
  if (up.meta.archive === false) return { status: 'skip', reason: 'opted out (archive=0)' };
  const wb = await xlsx.load(up.buf), analysis = require('./bulk-routes').analyze(wb, up.meta.fileName || 'upload.xlsx');
  return recordAll({ upload, buf: up.buf, wb, analysis, rows: rowsOf(analysis), fileName: up.meta.fileName, uploadAt: up.meta.at, market, country });
}
/** 매칭이 끝난 뒤(업로드 경로): 매칭된 모델로 모델명을 갱신 (SKU 에서 짐작한 것보다 우선) */
async function refreshModels(upload, out) {
  await uploading.get(upload);
  const man = await getJson(`archive/uploads/${upload}.json`);
  if (!man) return 0;
  const done = [];
  await pool((out.rows || []).map((r) => [String(r.id || '').trim(), modelOf(r, out.products)]).filter(([pid, m]) => pidOk(pid) && m.by === 'match'), 8, async ([pid, m]) => {
    await locked(itemPath(man.market, man.country, pid), async () => {
      const item = await getJson(itemPath(man.market, man.country, pid));
      if (!item || item.modelBy === 'match' && item.model === m.model) return;
      setModel(item, m.model, m.by);
      await putJson(itemPath(man.market, man.country, pid), item);
      done.push(item);
    });
  });
  if (done.length) await saveIndex(man.market, man.country, done);
  return done.length;
}

const pending = new Map(), copies = new Map();
/** 그 작업의 기록 · 이미지 복사가 끝날 때까지 (테스트 · 화면이 기다린다) */
async function settled(id) { await pending.get(id); await copies.get(id); }
/** CLIA 결과 엑셀을 내줄 때: 바뀐 행의 새 칸을 'clia' 버전으로, 그 행의 변경 전 이미지를 사본으로. 기다리지 않아도 되고 실패해도 받기는 그대로 */
function recordDelivery(j, resultBuf) {
  const prev = pending.get(j.id) || Promise.resolve();
  const p = prev.then(() => deliveryNow(j, resultBuf)).catch((e) => { console.warn('[archive] delivery', j.id, e.message); return null; });
  pending.set(j.id, p);
  p.finally(() => { if (pending.get(j.id) === p) pending.delete(j.id); });
  return p;
}
async function deliveryNow(j, resultBuf) {
  const jobs = require('./bulk-jobs');
  const market = j.channel, cc = jobs.countryOf(j);
  if (!MARKETS.includes(market) || !ccOk(cc)) return null;
  const up = await jobs.readUpload(j.upload);
  if (!up) throw new Error('uploaded file expired');
  if (up.meta.archive === false || (await excludedIds()).has(j.upload)) return null;   // 기록하지 않기로 한 업로드 (archive=0 · 지운 업로드)
  await ensureUpload(j.upload, { market, country: cc });
  const [src, res] = await Promise.all([xlsx.load(up.buf), xlsx.load(resultBuf)]);
  const s0 = src.sheets.find((s) => s.path === j.sheet), s1 = res.sheets.find((s) => s.path === j.sheet);
  if (!s0 || !s1) throw new Error('sheet not found');
  const f = require('./bulk-routes').detect(s0).found;
  if (!f.id) return null;
  const file = await putFile(resultBuf), at = Date.now();
  const man = { job: j.id, upload: j.upload, market, country: cc, fileName: up.meta.fileName || '', outName: j.outName || '', at, file, sheet: j.sheet, rows: {}, pids: [] };
  const byPid = new Map(), imgs = new Set();
  for (const row of new Set([...s0.rows.keys(), ...s1.rows.keys()])) {
    const ra = s0.rows.get(row) || new Map(), rb = s1.rows.get(row) || new Map();
    const cells = {};
    for (const col of new Set([...ra.keys(), ...rb.keys()])) {
      const x = ra.get(col) || '', y = rb.get(col) || '';
      if (x !== y) cells[xlsx.colName(col)] = { before: await putText(x), after: await putText(y) };
    }
    if (!Object.keys(cells).length) continue;
    const pid = String(ra.get(f.id) || '').trim();
    man.rows[row] = { pid: pidOk(pid) ? pid : '', cells };
    if (!pidOk(pid)) continue;
    if (!byPid.has(pid)) byPid.set(pid, { rows: [], text: String(rb.get(j.descCol) || '') });
    byPid.get(pid).rows.push(row);
    imageUrls(String(ra.get(j.descCol) || '')).forEach((u) => imgs.add(u));
  }
  const done = [];
  await pool([...byPid.entries()], 8, async ([pid, p]) => {
    const h = await putText(p.text);
    const occ = { kind: 'clia', job: j.id, upload: j.upload, fileName: man.outName || man.fileName, at, exportAt: null, file, sheet: j.sheet, col: j.descCol, rows: p.rows };
    await locked(itemPath(market, cc, pid), async () => {
      const item = (await getJson(itemPath(market, cc, pid))) || { market, country: cc, pid, versions: [] };
      applyOccurrence(item, 'clia', h, normKey(p.text), occ);
      await putJson(itemPath(market, cc, pid), item);
      done.push(item);
    });
  });
  man.pids = [...byPid.keys()];
  await saveIndex(market, cc, done);
  await putJson(`archive/jobs/${j.id}.json`, man);
  const copying = Promise.all([...imgs].map(copyImage)).then((r) => {
    const failed = r.filter((x) => !x.ok).length;
    if (failed) console.warn(`[archive] ${j.id}: image copy failed ${failed}/${r.length}`);
    return r;
  });
  copies.set(j.id, copying);
  copying.finally(() => { if (copies.get(j.id) === copying) copies.delete(j.id); });
  return man;
}

// ── 원복용 엑셀 ──
const setBack = (wb, sheet, row, col, text) => (text === '' ? wb.clearCell(sheet, row, col) : wb.setCell(sheet, row, col, text));
/** 상품: 버전 v 가 들어 있던 가장 최근 파일에서 그 상품의 설명 칸만 v-1 로 */
async function originalForItem(market, cc, pid, v) {
  const item = await getJson(itemPath(market, cc, pid));
  const after = item && item.versions[+v - 1], before = item && item.versions[+v - 2];
  if (!after || !before) return { status: 404, error: 'no earlier version' };
  const latest = (x) => x.seen.slice().sort((a, b) => msOf(a) - msOf(b)).pop();
  const occ = latest(after);
  const buf = await getFile(occ.file);
  if (!buf) return { status: 404, error: 'file not found' };
  const raw = latest(before).text || before.text;   // 그 버전이 마지막으로 보인 업로드의 원문 그대로 (줄바꿈 등 정규화 전)
  const wb = await xlsx.load(buf), text = await getText(raw);
  for (const row of occ.rows) setBack(wb, occ.sheet, row, occ.col, text);
  const base = String(occ.fileName || 'market.xlsx').replace(/\.xlsx$/i, '');
  return { bytes: await wb.save(), name: `${base} (${item.sku || pid} v${before.v}).xlsx` };
}
/** 배치: 그 작업의 결과 파일에서 바뀐 칸을 모두 업로드 때 값으로 (= 올린 파일과 같은 칸 값) */
async function originalForBatch(job) {
  await pending.get(job);
  const man = await getJson(`archive/jobs/${job}.json`);
  const buf = man && await getFile(man.file);
  if (!buf) return { status: 404, error: 'no record for this batch' };
  const wb = await xlsx.load(buf);
  for (const [row, r] of Object.entries(man.rows)) for (const [col, c] of Object.entries(r.cells)) setBack(wb, man.sheet, +row, xlsx.colNo(col), await getText(c.before));
  return { bytes: await wb.save(), name: String(man.fileName || 'market.xlsx').replace(/\.xlsx$/i, '') + ' (original).xlsx' };
}

// ── 화면용 ──
async function imageSrc(url) {
  const meta = await getJson(`archive/img/${imgKey(url)}.json`);
  return meta && meta.ok ? { src: `/api/v1/archive/img/${imgKey(url)}`, copy: true } : { src: url, copy: false };
}
// when · until = 그 내용이 처음 · 마지막으로 기록된 때, uploads = 그 내용으로 올라온 업로드 수
const verView = (x) => { const ts = x.seen.slice().sort((a, b) => msOf(a) - msOf(b));
  return { v: x.v, kind: x.kind, when: whenOf(ts[0]), until: ts.length > 1 ? whenOf(ts[ts.length - 1]) : null, uploads: x.seen.filter((o) => o.kind === 'upload').length, fileName: x.seen[0].fileName || '' }; };
// 목록 · 요약이 같이 쓰는 거르기 (유형 필터 전까지) — 유형이 없는 예전 인덱스는 reindex 전까지 '?' 로 센다 (예전 이미지 키는 장수로 새 키)
async function filtered({ market, country, q, days, batch }) {
  const idx = (await getJson(indexPath(market, country))) || {};
  let pids = Object.keys(idx), b = null;
  if (batch) {
    b = await getJson(`archive/jobs/${batch}.json`);
    if (!b || b.market !== market || b.country !== country) return { idx, pids: [], b: null, bad: true };
    const keep = new Set(b.pids); pids = pids.filter((p) => keep.has(p));
  }
  const s = String(q || '').trim().toLowerCase();
  if (s) pids = pids.filter((p) => p.includes(s) || [idx[p].model, idx[p].sku, idx[p].name].some((x) => String(x || '').toLowerCase().includes(s)));
  if (+days > 0) pids = pids.filter((p) => idx[p].lastMs >= Date.now() - days * 864e5);
  return { idx, pids, b };
}
// ── 진단: 판매 상태 범위 · 구성 요소 · CLIA 준비 · 고칠 것 ──
//   status: 'live'(기본) | 'not-live' | 'unknown' | 'all'. 숫자 · 비율 · 고칠 것 모두 그 범위로
const FIX = ['empty', 'noimg', 'few', 'broken', 'imgonly', 'over'];   // 이 순서가 우선순위
const SHOPEE_MAX = { chars: 3000, imgs: 12 };
// 구성 요소: reindex 전 예전 목록 줄(tx · sp 없음)은 예전 한 가지 유형으로 짐작 (이미지가 있으면 글 · 스펙은 모름 → 이미지만)
const elementsOf = (e) => [(e.tx ?? e.pdp === 'text') && 'text', (e.sp ?? e.pdp === 'spec') && 'spec', (e.imgs || 0) > 0 && 'img'].filter(Boolean);
const comboOf = (e) => { const el = elementsOf(e); return comboKey(el.includes('text'), el.includes('spec'), el.includes('img')); };
const bucketOf = (e) => ((e.imgs || 0) > 0 ? imageType(e.imgs) : null);
const readyMemo = new WeakMap();
const normModel = (m) => String(m || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** CLIA 준비됨 = 같은 나라 CLIA 제품(크롤 · PDP)이 그 모델로 있다 — 벌크와 같은 제품 목록 · SKU 매칭(bulk-catalog, 읽기만) */
function readyOf(cc, e) {
  const cat = require('./bulk-catalog'), idx = cat.productIndex();
  let m = readyMemo.get(idx); if (!m) readyMemo.set(idx, (m = new Map()));
  const k = [cc, e.sku, e.model, e.name].join('\u0000');
  if (!m.has(k)) {
    const hit = [...cat.matchRow({ sku: e.sku || e.model, parentSku: '', name: e.name }, idx).candidates, ...(idx.byModel.get(normModel(e.model)) || [])];
    m.set(k, hit.some((slug) => (idx.products[slug] || {}).country === cc));
  }
  return m.get(k);
}
async function scopeOf(o) {
  const f = await filtered(o);
  if (f.bad) return f;
  const status = [...STATUSES, 'all'].includes(o.status) ? o.status : 'all';   // 화면 API 는 'live' 가 기본 (라우트에서)
  const statuses = Object.fromEntries(STATUSES.map((k) => [k, 0]));
  for (const p of f.pids) statuses[statusOf(f.idx[p])]++;
  const pids = status === 'all' ? f.pids : f.pids.filter((p) => statusOf(f.idx[p]) === status);
  const flagsOf = (p) => {
    const e = f.idx[p], c = comboOf(e), out = [];
    if (c === 'none') out.push('empty'); else if (!(e.imgs > 0)) out.push('noimg'); else if (bucketOf(e) === 'img-1-3') out.push('few');
    if (e.broken) out.push('broken');
    if (c === 'img') out.push('imgonly');
    if (o.market === 'shopee' && ((e.len || 0) > SHOPEE_MAX.chars || (e.imgs || 0) > SHOPEE_MAX.imgs)) out.push('over');
    return out;
  };
  const flags = new Map(pids.map((p) => [p, flagsOf(p)]));
  const ready = new Map(pids.map((p) => [p, readyOf(o.country, f.idx[p])]));
  return { ...f, pids, status, statuses, flags, ready };
}
const rankOf = (fl) => { const i = FIX.findIndex((k) => fl.includes(k)); return i < 0 ? FIX.length : i; };
const PAGE = 60, PAGE_MAX = 200;
/**
 * 목록 한 쪽. 거르기: status · combo(조합 하나) · el(요소 하나, 겹침) · ib(이미지 장수 구간 img-1-3 …) · fix(고칠 것 하나 또는 any) · ready(1 · 0).
 * 정렬: 고칠 것 우선순위(비어 있음 > 이미지 없음 > 1–3장 > 깨짐 > 이미지만 > 한도 초과), 같은 단계는 CLIA 준비됨 먼저, 그다음 최근 것.
 * ids=1 이면 거른 상품 ID 전부만 (복사용). next = 다음 쪽 offset (없으면 null)
 */
async function list({ market, country, q, days, batch, status, pdp, combo, el, ib, fix, ready, ids, offset = 0, limit = PAGE }) {
  const s = await scopeOf({ market, country, q, days, batch, status });
  if (s.bad) return { items: [], total: 0, offset: 0, next: null, batch: null };
  const idx = s.idx;
  let pids = s.pids;
  if (PDP.TYPES.includes(pdp)) pids = pids.filter((p) => pdpKey(idx[p]) === pdp);   // 예전 한 가지 유형 (호환)
  if (COMBOS.includes(combo)) pids = pids.filter((p) => comboOf(idx[p]) === combo);
  if (ELEMENTS.includes(el)) pids = pids.filter((p) => elementsOf(idx[p]).includes(el));
  if (PDP.TYPES.includes(ib) && /^img-/.test(ib)) pids = pids.filter((p) => bucketOf(idx[p]) === ib);
  if (fix === 'any') pids = pids.filter((p) => s.flags.get(p).length);
  else if (FIX.includes(fix)) pids = pids.filter((p) => s.flags.get(p).includes(fix));
  if (ready === '1' || ready === '0') pids = pids.filter((p) => s.ready.get(p) === (ready === '1'));
  const rank = new Map(pids.map((p) => [p, rankOf(s.flags.get(p))]));
  pids.sort((x, y) => rank.get(x) - rank.get(y) || (s.ready.get(y) - s.ready.get(x)) || idx[y].lastMs - idx[x].lastMs || x.localeCompare(y));
  if (ids) return { total: pids.length, ids: pids, status: s.status };
  const o = Math.max(0, +offset || 0), n = Math.min(PAGE_MAX, Math.max(1, +limit || PAGE));
  const page = await Promise.all(pids.slice(o, o + n).map(async (p) => {
    const e = idx[p];
    let thumb = e.thumb ? thumbUrl(e.thumb) : '';
    if (e.thumb && !/\/media\/slices\//.test(e.thumb)) { const m = await getJson(`archive/img/${imgKey(e.thumb)}.json`); if (m && m.ok) thumb = `/api/v1/archive/img/${imgKey(e.thumb)}`; }   // CLIA 사본이 있으면 그것
    const body = !(e.imgs > 0) && elementsOf(e).length && e.body === undefined ? await bodyOf(market, country, p) : e.body;
    return { pid: p, ...e, pdp: pdpKey(e) || '?', combo: comboOf(e), elements: elementsOf(e), status: statusOf(e), thumb, full: e.thumb || '',
      ...(body !== undefined ? { body } : {}), flags: s.flags.get(p), ready: s.ready.get(p) };
  }));
  return { total: pids.length, offset: o, next: o + n < pids.length ? o + n : null, items: page, status: s.status,
    batch: s.b && { job: s.b.job, fileName: s.b.outName || s.b.fileName, at: s.b.at } };
}
/**
 * 요약 (같은 거르기 · 판매 상태 범위, 다른 필터 없이):
 *   combos 조합별 수(겹치지 않음, 합 = total) · pct(합 100) · elements 요소별 수(겹침, 합 ≥ total) · buckets 이미지 장수 구간(이미지 있는 것 안)
 *   statuses 판매 상태별 수(범위와 상관없이) · fix 고칠 것별 { n, ready } (한 상품이 여러 항목에 들 수 있다) · fixTotal · fixReady
 */
async function summary(o) {
  const s = await scopeOf(o);
  const zero = (ks) => Object.fromEntries(ks.map((k) => [k, 0]));
  if (s.bad) return { total: 0, combos: zero(COMBOS), pct: zero(COMBOS), elements: zero(ELEMENTS), buckets: zero(IMAGE_BUCKETS.map(bucketKey)), status: 'live', statuses: zero(STATUSES), fix: {}, fixTotal: 0, fixReady: 0 };
  const combos = zero(COMBOS), elements = zero(ELEMENTS), buckets = zero(IMAGE_BUCKETS.map(bucketKey));
  for (const p of s.pids) { const e = s.idx[p]; combos[comboOf(e)]++; for (const k of elementsOf(e)) elements[k]++; const b = bucketOf(e); if (b) buckets[b]++; }
  const fix = Object.fromEntries(FIX.filter((k) => k !== 'over' || o.market === 'shopee').map((k) => [k, { n: 0, ready: 0 }]));
  let fixTotal = 0, fixReady = 0;
  for (const p of s.pids) {
    const fl = s.flags.get(p), r = s.ready.get(p);
    for (const k of fl) { fix[k].n++; if (r) fix[k].ready++; }
    if (fl.length) { fixTotal++; if (r) fixReady++; }
  }
  return { total: s.pids.length, combos, pct: percents(combos, s.pids.length), elements, buckets, status: s.status, statuses: s.statuses, fix, fixTotal, fixReady };
}
function percents(counts, total) {
  const pct = Object.fromEntries(Object.keys(counts).map((k) => [k, total ? Math.round((counts[k] * 100) / total) : 0]));
  if (!total) return pct;
  const big = Object.keys(counts).reduce((a, k) => (counts[k] > counts[a] ? k : a));
  pct[big] += 100 - Object.values(pct).reduce((x, y) => x + y, 0);
  return pct;
}
async function compare(market, cc, pid, v) {
  const item = await getJson(itemPath(market, cc, pid));
  if (!item) return null;
  const n = Math.min(Math.max(1, +v || item.versions.length), item.versions.length);
  const side = async (x) => (x ? { ...verView(x), blocks: await Promise.all(blocks(await getText(x.text)).map(async (b) => (b.t === 'img' ? { ...b, ...(await imageSrc(b.src)) } : b))) } : null);
  return { pid, sku: item.sku, model: item.model, name: item.name, status: item.status ? item.status.v : 'unknown', statusAt: item.status ? item.status.at : null, statusFile: item.status ? item.status.fileName : '', statusBy: item.status ? item.status.by : '',
    versions: item.versions.map(verView).reverse(), v: n,
    before: await side(item.versions[n - 2]), after: await side(item.versions[n - 1]) };
}

const router = express.Router();
const params = (q) => ({ market: MARKETS.includes(q.market) ? q.market : null, country: ccOk(q.country) ? q.country : null, pid: pidOk(q.pid) ? q.pid : null });
const sendXlsx = (res, r) => {
  if (r.error) return res.status(r.status || 500).json(r);
  res.set('Content-Disposition', `attachment; filename="clia-original.xlsx"; filename*=UTF-8''${encodeURIComponent(r.name)}`);
  res.type(XLSX_TYPE).send(r.bytes);
};
//   GET /api/v1/archive/list?market=&country=&q=&days=&batch= → 상품 목록 (그 법인 · 마켓 것만)
router.get('/api/v1/archive/list', async (req, res) => {
  const { market, country } = params(req.query);
  if (!market || !country) return res.status(400).json({ error: 'market and country required' });
  const batch = /^[0-9a-f]{16}$/.test(req.query.batch || '') ? req.query.batch : null;
  if (batch && !(await getJson(`archive/jobs/${batch}.json`))) {   // 벌크 완료 화면에서 받기와 거의 같이 열 때: 기록을 기다리고, 없으면 지금
    await pending.get(batch);
    const j = await require('./bulk-jobs').getJob(batch);
    if (j && j.status === 'ready' && !(await getJson(`archive/jobs/${batch}.json`))) { const d = await require('./bulk-jobs').deliver(j); if (!d.error) await pending.get(batch); }
  }
  res.json(await list({ market, country, q: req.query.q, days: +req.query.days || 0, batch, pdp: req.query.pdp, fix: req.query.fix, ready: req.query.ready,
    status: req.query.status || 'live', combo: req.query.combo, el: req.query.el, ib: req.query.ib, ids: req.query.ids === '1', offset: req.query.offset, limit: req.query.limit }));
});
//   GET /api/v1/archive/summary?market=&country=&q=&days=&batch= → PDP 유형별 상품 수 (합계 = total)
router.get('/api/v1/archive/summary', async (req, res) => {
  const { market, country } = params(req.query);
  if (!market || !country) return res.status(400).json({ error: 'market and country required' });
  const batch = /^[0-9a-f]{16}$/.test(req.query.batch || '') ? req.query.batch : null;
  res.json(await summary({ market, country, q: req.query.q, days: +req.query.days || 0, batch, status: req.query.status || 'live' }));
});
//   GET /api/v1/archive/item?market=&country=&pid=&v= → 버전 목록 + 고른 버전과 바로 앞 버전 (PDP 블록, 변경 전 이미지는 사본 주소)
router.get('/api/v1/archive/item', async (req, res) => {
  const { market, country, pid } = params(req.query);
  if (!market || !country || !pid) return res.status(400).json({ error: 'market, country and pid required' });
  const r = await compare(market, country, pid, req.query.v);
  if (!r) return res.status(404).json({ error: 'not found' });
  res.json(r);
});
//   GET /api/v1/archive/item/original?market=&country=&pid=&v= → 원복용 엑셀 (그 상품 설명 칸만 v-1)
router.get('/api/v1/archive/item/original', async (req, res) => {
  const { market, country, pid } = params(req.query);
  if (!market || !country || !pid) return res.status(400).json({ error: 'market, country and pid required' });
  sendXlsx(res, await originalForItem(market, country, pid, req.query.v).catch((e) => ({ status: 500, error: e.message })));
});
//   GET /api/v1/archive/batch/:job/original → 원복용 엑셀 (그 배치에서 바뀐 칸 모두)
router.get('/api/v1/archive/batch/:job/original', async (req, res) => {
  if (!/^[0-9a-f]{16}$/.test(req.params.job)) return res.status(400).end();
  sendXlsx(res, await originalForBatch(req.params.job).catch((e) => ({ status: 500, error: e.message })));
});
//   GET /api/v1/archive/img/:k → 이미지 사본
router.get('/api/v1/archive/img/:k', async (req, res) => {
  const k = String(req.params.k);
  if (!/^[0-9a-f]{40}$/.test(k)) return res.status(400).end();
  const meta = await getJson(`archive/img/${k}.json`);
  const buf = meta && meta.ok ? await get(`archive/img/${k}`) : null;
  if (!buf) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=31536000, immutable').type(meta.type || 'application/octet-stream').send(buf);
});

module.exports = { router, normText, recordUpload, recordAll, ensureUpload, refreshModels, rowsOf, modelOf, countryFor, withDryRun, get, getJson, putJson, purgeUploads, excludedIds, listKeys, pdpInfo, pdpKey, imageType, percents, thumbUrl, PDP, FIX, COMBOS, ELEMENTS, components, statusList, dayFromName, checksSettled, checkUrls, readyOf, reindex, summary, recordDelivery, settled, fromAnalysis, exportAt, originalForItem, originalForBatch,
  list, compare, blocks, imageUrls, copyImage, hostOk, DIR, _getJson: getJson };
