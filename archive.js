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
  if (DRY) { DRY.set(key, buf); DRY.delete(key + '\u0000deleted'); return; }
  const abs = path.join(DIR, key);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
  await store.putBuffer(key, buf, type).catch((e) => console.warn('[archive] bucket put', key, e.message));
}
async function get(key) {
  const DRY = dry();
  if (DRY && DRY.has(key)) return DRY.get(key);
  if (DRY && DRY.has(key + '\u0000deleted')) return null;   // 미리 보기 안에서 지운 것
  const abs = path.join(DIR, key);
  if (fs.existsSync(abs)) return fs.readFileSync(abs);
  const buf = await store.getBuffer(key).catch(() => null);
  if (buf && !DRY) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, buf); }
  return buf;
}
const people = require('./auth/people');   // names · emails sealed at rest (2026-12-23)
const getJson = async (key) => { const b = await get(key); try { return b ? people.parse(b) : null; } catch (_) { return null; } };
const putJson = (key, v) => put(key, Buffer.from(people.stringify(v)), 'application/json');
async function putOnce(key, buf, type) { const DRY = dry(); if (!(DRY && DRY.has(key)) && (!fs.existsSync(path.join(DIR, key)) || (DRY && DRY.has(key + '\u0000deleted')))) await put(key, buf, type); }   // 내용 해시 주소 — 이미 있으면 그대로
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
// ── 이미지 재기 (2026-12-03, PDP Clinic) ──
//   1단계: 앞부분만(Range 0-65535) GET → 응답 코드 · 폭 · 높이(PNG IHDR · JPEG SOF · WebP VP8/VP8L/VP8X 헤더) · 용량(Content-Range 전체 · Content-Length)
//   2단계: 원래 크기 그대로 받아 선명도 (Pillow 일꾼 crawler-py/preview_worker.py op 'sharp' — slice-preview.js 일꾼 그대로, 맨 뒤 차례)
//   캐시 = 주소마다 { c 응답 코드, at, w, h, b 바이트, s 선명도(null = 표본 부족 · 모름), sn 표본 수 } — 예전 { c, at } 도 그대로 읽는다
const HEAD_BYTES = 65536, SHARP_CONC = Math.max(1, Math.min(4, parseInt(process.env.ARCHIVE_SHARP_CONC, 10) || 2));
const sharpOn = () => checkOn() && process.env.ARCHIVE_IMG_SHARP !== '0';
/** 이미지 파일 앞부분 → { type, w, h } | null */
function imageHeader(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString('latin1', 12, 16) === 'IHDR') return { type: 'png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { type: 'jpeg', w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      if (m === 0xda) break;   // 그림 데이터 시작 — SOF 가 없었다
      i += 2 + len;
    }
    return null;
  }
  if (b.length >= 16 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const f = b.toString('latin1', 12, 16);
    if (f === 'VP8X' && b.length >= 30) return { type: 'webp', w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (f === 'VP8 ' && b.length >= 30) return { type: 'webp', w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (f === 'VP8L' && b.length >= 25) { const v = b.readUInt32LE(21); return { type: 'webp', w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
  }
  return null;
}
async function readUpTo(r, max, info = {}) {
  if (!r.body) return Buffer.alloc(0);
  const parts = []; let n = 0;
  const rd = r.body.getReader();
  try { for (;;) { const { done, value } = await rd.read(); if (done) { info.whole = true; break; } parts.push(Buffer.from(value)); n += value.length; if (n >= max) break; } }
  finally { rd.cancel().catch(() => {}); }
  info.n = n;
  return Buffer.concat(parts).subarray(0, max);
}
async function openImg(url, range) {   // 마켓 CDN 만 · 넘겨주기 3번까지 → Response | -1 (확인하지 않는 주소)
  let u = url;
  for (let hop = 0; hop < 4; hop++) {
    const x = new URL(u);
    if (!/^https?:$/.test(x.protocol) || !hostOk(x.hostname.toLowerCase())) return -1;
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(range ? 10000 : 30000), headers: { 'User-Agent': 'Mozilla/5.0 (CLIA archive check)', ...(range ? { Range: range } : {}) } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u).href; continue; }
    return r;
  }
  return null;
}
/** 1단계: 주소 하나 → { c, w?, h?, b? } | -1 (확인하지 않는 주소) */
async function probe(url) {
  try {
    const r = await openImg(url, `bytes=0-${HEAD_BYTES - 1}`);
    if (r === -1) return -1;
    if (!r) return { c: 0 };
    if (!r.ok) { r.body && r.body.cancel().catch(() => {}); return { c: r.status }; }
    const got = {}, head = imageHeader(await readUpTo(r, HEAD_BYTES, got));
    const total = +((/\/(\d+)\s*$/.exec(r.headers.get('content-range') || '') || [])[1] || (r.status === 200 ? r.headers.get('content-length') : 0) || 0)
      || (r.status === 200 && got.whole ? got.n : 0);   // 크기를 안 알려 주는 서버: 끝까지 받았으면 받은 크기
    return { c: r.status === 206 ? 200 : r.status, ...(head ? { w: head.w, h: head.h } : {}), ...(total ? { b: total } : {}) };
  } catch (_) { return { c: 0 }; }
}
let sharping = 0; const sharpWait = [];
const sharpSlot = (fn) => new Promise((ok, no) => {
  const go = () => { sharping++; Promise.resolve().then(fn).then(ok, no).finally(() => { sharping--; if (sharpWait.length) sharpWait.shift()(); }); };
  if (sharping < SHARP_CONC) go(); else sharpWait.push(go);
});
/** 2단계: 원래 크기로 받아 선명도 → { s, sn, w, h } | null */
async function sharpOf(url) {
  const r = await openImg(url).catch(() => null);
  if (!r || r === -1 || !r.ok) return null;
  const buf = await readUpTo(r, IMG_MAX);
  const tmp = path.join(require('os').tmpdir(), `clia-sharp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
  fs.writeFileSync(tmp, buf);
  try { const m = await require('./slice-preview').run({ op: 'sharp', src: tmp }, 2); return { s: m.sharp, sn: m.n, w: m.w, h: m.h, hx: sha(buf).slice(0, 16) }; }
  catch (e) { return null; }
  finally { fs.rmSync(tmp, { force: true }); }
}
const fresh_ = (e, now) => e && now - e.at < CHECK_TTL[verdict(e.c)] && (verdict(e.c) !== 'ok' || e.w);   // 예전 {c, at} 은 폭이 없어 다시 잰다
async function saveCheck(market, cc, cache, urls) {
  if (!urls.length || dry()) return;
  await locked(checkPath(market, cc), async () => {
    const cur = (await getJson(checkPath(market, cc))) || {};
    for (const u of urls) cur[u] = cache.get(u);
    await putJson(checkPath(market, cc), cur);
  });
}
/** 1단계를 주소들에 (캐시가 새것이면 그대로). → 새로 저장한 수 */
async function checkUrls(market, cc, urls) {
  const cache = await checkCache(market, cc), now = Date.now(), fresh = [];
  const todo = [...new Set(urls)].filter((u) => { if (fresh_(cache.get(u), now)) return false; const m = unsureMem.get(u); return !(m && now - m < UNSURE_TTL); });
  await Promise.all(todo.map((u) => checkSlot(async () => {
    const m = await probe(u);
    if (m === -1) return;
    if (verdict(m.c) === 'unsure') { unsureMem.set(u, Date.now()); return; }
    const prev = cache.get(u) || {};
    cache.set(u, { ...(prev.s !== undefined && prev.b === m.b ? { s: prev.s, sn: prev.sn } : {}), ...m, at: Date.now() }); fresh.push(u);
  })));
  await saveCheck(market, cc, cache, fresh);
  return fresh.length;
}
/** 2단계를 열리는 주소들에 (선명도가 없는 것만). → 새로 저장한 수 */
async function sharpUrls(market, cc, urls) {
  if (!sharpOn()) return 0;
  const cache = await checkCache(market, cc), done = [];
  const todo = [...new Set(urls)].filter((u) => { const e = cache.get(u); return e && verdict(e.c) === 'ok' && e.s === undefined; });
  await Promise.all(todo.map((u) => sharpSlot(async () => {
    const m = await sharpOf(u);
    if (!m) return;
    const e = cache.get(u);
    cache.set(u, { ...e, s: m.s, sn: m.sn, hx: m.hx, ...(e.w ? {} : { w: m.w, h: m.h }) }); done.push(u);
    if (done.length % 25 === 0) await saveCheck(market, cc, cache, done.splice(0));   // 오래 걸리니 중간중간 저장
  })));
  await saveCheck(market, cc, cache, done);
  return todo.length;
}
const brokenIn = (cache, urls) => urls.filter((u) => cache.has(u) && verdict(cache.get(u).c) === 'bad').length;
const checks = new Set(), checkingMc = new Map();   // 마켓 · 나라마다 뒤에서 재는 중인 수 (화면: 끝나면 결과 줄 · 숫자 칸을 다시)
const checkingOf = (market, cc) => (checkingMc.get(`${market}-${cc}`) || 0) > 0;
/** 기록한 상품들의 이미지를 뒤에서 재고(1단계 → 2단계), 진단이 바뀐 상품만 목록을 다시 쓴다 */
function checkLater(market, cc, pids) {
  if (!checkOn() || !pids.length) return;
  const mc = `${market}-${cc}`; checkingMc.set(mc, (checkingMc.get(mc) || 0) + 1);
  const p = (async () => {
    const texts = (await Promise.all(pids.map(async (pid) => { const it = await getJson(itemPath(market, cc, pid)); return it && it.versions.length ? [pid, imageUrls(await diagText(it))] : null; }))).filter(Boolean);
    const urls = texts.flatMap((x) => x[1]);
    if (!urls.length) return;
    const cache = await checkCache(market, cc);
    const sig = () => new Map(texts.map(([pid, us]) => [pid, JSON.stringify(us.map((u) => cache.get(u) || null))]));
    const resave = async (before) => {
      const after = sig(), changed = texts.filter(([pid]) => after.get(pid) !== before.get(pid)).map((x) => x[0]);
      const items = (await Promise.all(changed.map((pid) => getJson(itemPath(market, cc, pid))))).filter(Boolean);   // 그새 바뀐 기록으로
      if (items.length) await saveIndex(market, cc, items);
    };
    let before = sig();
    await checkUrls(market, cc, urls); await resave(before);
    before = sig();
    if (await sharpUrls(market, cc, urls)) await resave(before);
  })().catch((e) => console.warn('[archive] image check', market, cc, e.message))
    .finally(() => { const n = (checkingMc.get(mc) || 1) - 1; if (n > 0) checkingMc.set(mc, n); else checkingMc.delete(mc); });
  checks.add(p); p.finally(() => checks.delete(p));
}
// 재배포 (drain.js, 2026-12-19): 올린 엑셀의 이미지 확인을 이전 서버가 마치고 끝낸다 — 예전엔 기다리지 않아 확인이 중간에 사라졌다
require('./drain').register({ name: 'archive-check', pause: () => {}, busy: () => checks.size });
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
// 진단 기준 = 가장 최근 '업로드' (CLIA 결과 받기는 진단하지 않는다 — 받은 뒤 다음 업로드 전까지는 'Downloaded')
//   기준 엑셀을 골라 두었고(Manage Excel, 2026-12-09) 그 엑셀에 이 상품이 있으면 그 업로드의 설명 — 뒤에 올린 테스트 엑셀의 글이 아니라
function latestUpload(it) {
  const all = it.versions.flatMap((x) => x.seen.map((o) => ({ o, x }))).sort((a, b) => msOf(a.o) - msOf(b.o));
  const ups = all.filter((y) => y.o.kind !== 'clia');
  const pin = PINS.get(`${it.market}-${it.country}`), mine = pin ? ups.filter((y) => y.o.upload === pin) : [];
  return { up: (mine.length ? mine : ups.length ? ups : all).pop(), clia: all.filter((y) => y.o.kind === 'clia').pop() || null };
}
// ── 기준 엑셀 (2026-12-09 장혁: 테스트로 벌크에 올린 엑셀이 실수로 기준이 된다) ──
//   archive/main/<market>-<cc>.json = { upload, by, at } — 고른 업로드가 그 마켓 · 나라의 기준 (없으면 가장 최근 엑셀).
//   PINS = 읽어 둔 값 (latestUpload 는 동기라 여기서 읽는다 — 진단 · 목록을 만드는 곳이 먼저 loadPin)
const PINS = new Map();
const pinPath = (market, cc) => `archive/main/${market}-${cc}.json`;
async function loadPin(market, cc) {
  const k = `${market}-${cc}`;
  if (!PINS.has(k)) { const x = await getJson(pinPath(market, cc)); PINS.set(k, (x && x.upload) || null); }
  return PINS.get(k);
}
// 업로드 기록(새 것 먼저)에서 기준 엑셀: 고른 것(원본 사본이 있는 설명 파일) → 없으면 가장 최근 설명 파일
const pickMain = (ups, pin, needFile) => (pin && ups.find((m) => m.upload === pin && m.kind !== 'status-list' && m.file)) || ups.find((m) => m.kind !== 'status-list' && (!needFile || m.file)) || null;
const diagText = async (it) => { await loadPin(it.market, it.country); const { up } = latestUpload(it); return getText(up.o.text || up.x.text); };

// ── PDP Clinic 진단 (2026-12-03) — 기준 숫자는 여기 한 곳 ──
//   Needs fix (fix): 설명 없음 · 이미지 0장 · 글 50자 미만(테스트 문구) · 이미지 1–3장 · 안 열리는 이미지 · 폭 700px 미만 · 선명도 0.40 미만
//   Review : 글 200자 미만 · 이미지 4–7장 · 폭 700–799px · 선명도 0.40–0.45 · 같은 이미지 반복(폭 × 높이 × 용량 같음) · 글 없음(이미지만)
//   Good   : 해당 없음. 글 = 태그 · 이미지 주소를 뺀 글 줄(스펙 줄 포함)의 글자 수
//   글 규칙은 나라(법인)마다 — CLINIC_RULES (2026-12-03 장혁님: "글 없이 이미지만 있다고 문제는 아니다. 다만 태국은 설명 맨 위에 글이 반드시 있어야 한다")
//     required (TH): 첫 이미지보다 앞에 글이 없으면 Fix 'No text' · 글 50자 미만 Fix 'Test text' · 50–199자 Review 'Short text'
//     optional (그 밖): 글 없음은 문제 아님 · 50자 미만만 Review 'Short text'
//     '맨 위' = 첫 이미지보다 앞 (Aside 해석)
const CLINIC = { TEST_TEXT: 50, SHORT_TEXT: 200, FEW: 3, MID: 7, SMALL_FIX: 700, SMALL_REVIEW: 800, BLUR_FIX: 0.40, BLUR_REVIEW: 0.45,
  WIDTH: { shopee: 873, lazada: 798 } };   // 마켓 PDP 에 실제로 그려지는 설명 폭 (12/3 실측) — 카드 · 상세가 이 폭을 기준으로 줄여 그린다
const CLINIC_RULES = { th: { text: 'required' }, default: { text: 'optional' } };
const ruleOf = (cc) => CLINIC_RULES[cc] || CLINIC_RULES.default;
const LEVEL = { nodesc: 'fix', noimg: 'fix', testtext: 'fix', few: 'fix', cantopen: 'fix', small: 'fix', blurry: 'fix', notext: 'fix',
  short: 'review', mid: 'review', smallish: 'review', softish: 'review', repeated: 'review' };
/** 그 나라에서 쓰는 문제들 (화면 왼쪽 목록이 나머지를 숨긴다) */
const keysFor = (cc) => (ruleOf(cc).text === 'required' ? Object.keys(LEVEL) : Object.keys(LEVEL).filter((k) => k !== 'notext' && k !== 'testtext'));
const ITEM_KEYS = ['nodesc', 'noimg', 'testtext', 'few', 'short', 'mid', 'notext'];
/**
 * 진단 (순수 함수): { empty, len (글자 수), lead (첫 이미지보다 앞 글자 수), text ('required' | 'optional' — 나라 규칙),
 *   imgs: [재기 결과 { c, w, h, b, s } | null — 설명 안 순서대로, 같은 주소 반복 포함] }
 * → { dx: { 문제: 개수 }, problems: [{ k, level, img?(0부터), v? }] (설명 단위 먼저, 그다음 이미지 순서), level: 'fix' | 'review' | 'good' }
 */
function diagnose({ empty, len = 0, lead = len, text = 'required', imgs = [] }) {
  const P = [];
  if (empty) P.push({ k: 'nodesc' });
  else {
    const n = imgs.length;
    if (!n) P.push({ k: 'noimg' });
    if (text === 'required') {   // 설명 맨 위(첫 이미지보다 앞)에 글이 있어야
      if (n && lead === 0) P.push({ k: 'notext' });
      else if (len > 0 && len < CLINIC.TEST_TEXT) P.push({ k: 'testtext', v: len });
      else if (len >= CLINIC.TEST_TEXT && len < CLINIC.SHORT_TEXT) P.push({ k: 'short', v: len });
    } else if (len > 0 && len < CLINIC.TEST_TEXT) P.push({ k: 'short', v: len });   // 글 없음은 문제 아님 · 짧은 글만 Review
    if (n >= 1 && n <= CLINIC.FEW) P.push({ k: 'few', v: n }); else if (n > CLINIC.FEW && n <= CLINIC.MID) P.push({ k: 'mid', v: n });
    const seen = new Map();
    imgs.forEach((m, i) => {
      if (!m) return;
      if (verdict(m.c) === 'bad') { P.push({ k: 'cantopen', img: i, v: m.c }); return; }
      if (m.w) { if (m.w < CLINIC.SMALL_FIX) P.push({ k: 'small', img: i, v: m.w }); else if (m.w < CLINIC.SMALL_REVIEW) P.push({ k: 'smallish', img: i, v: m.w }); }
      if (m.s != null) { if (m.s < CLINIC.BLUR_FIX) P.push({ k: 'blurry', img: i, v: m.s }); else if (m.s < CLINIC.BLUR_REVIEW) P.push({ k: 'softish', img: i, v: m.s }); }
      // 같은 이미지 = 폭 × 높이 × 용량이 같음. 둘 다 내용 해시(2단계에서 받은 것)가 있으면 해시까지 같아야 (크기만 우연히 같은 다른 그림 — 합성 데모에서 실제로 나왔다)
      if (m.w && m.h && m.b) {
        const k = `${m.w}x${m.h}x${m.b}`, f = (seen.get(k) || []).find((x) => !(x.hx && m.hx && x.hx !== m.hx));
        if (f) P.push({ k: 'repeated', img: i, v: f.i }); else seen.set(k, [...(seen.get(k) || []), { i, hx: m.hx }]);
      }
    });
  }
  P.forEach((x) => { x.level = LEVEL[x.k]; });
  P.sort((a, b) => (a.img ?? -1) - (b.img ?? -1));
  const dx = {};
  for (const x of P) dx[x.k] = (dx[x.k] || 0) + 1;
  return { dx, problems: P, level: P.some((x) => x.level === 'fix') ? 'fix' : P.length ? 'review' : 'good' };
}
const imgSrcs = (text) => blocks(text).filter((b) => b.t === 'img' && /^https?:\/\//i.test(b.src)).map((b) => b.src);
const textChars = (text) => components(text).lines.join('\n').length;
// 첫 이미지보다 앞의 글자 수 (이미지가 없으면 전부)
const leadChars = (text) => { const bs = blocks(text), i = bs.findIndex((b) => b.t === 'img'); return textLines((i < 0 ? bs : bs.slice(0, i)).filter((b) => b.t === 'text').map((b) => b.v).join('\n')).join('\n').length; };
async function diagnoseText(market, cc, text) {
  const cache = market ? await checkCache(market, cc) : new Map();
  const info = pdpInfo(text), srcs = imgSrcs(text);
  return { info, srcs, ...diagnose({ empty: info.combo === 'none', len: textChars(text), lead: leadChars(text), text: ruleOf(cc).text, imgs: srcs.map((u) => cache.get(u) || null) }) };
}
// 마켓이 세는 설명 글자 수 (이미지 주소만 있는 줄은 빼고) — Shopee 3,000자 한도
const textLen = (text) => String(text || '').split(/\r?\n/).filter((l) => !URL_LINE.test(l.trim())).join('\n').trim().length;
async function indexEntry(it) {
  await loadPin(it.market, it.country);
  const { up: occ, clia } = latestUpload(it);
  const text = await getText(occ.o.text || occ.x.text);
  const d = await diagnoseText(it.market, it.country, text), info = d.info;
  const urls = info.imgs ? imageUrls(text) : [];
  const broken = urls.length && it.market ? brokenIn(await checkCache(it.market, it.country), urls) : 0;
  const dl = clia && msOf(clia.o) > msOf(occ.o) ? whenOf(clia.o) : null;   // 마지막 업로드 뒤에 CLIA 결과를 받음 → 다음 업로드 전까지 Downloaded
  return { sku: it.sku || '', model: it.model || '', name: (it.name || '').slice(0, 120), n: it.versions.length,
    last: whenOf(occ.o), lastMs: msOf(occ.o), kind: occ.x.kind, pdp: info.type, imgs: info.imgs, thumb: info.thumb, snippet: info.snippet,
    ...(info.body !== undefined ? { body: info.body } : {}),
    tx: info.tx, sp: info.sp, len: textLen(text), ...(broken ? { broken } : {}),
    lvl: d.level, dx: d.dx, pn: d.problems.length, ...(dl ? { dl } : {}), ...vdEntry(verdictOf(it)),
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
  if (dry()) for (const k of dry().keys()) if (typeof k === 'string' && k.startsWith(prefix) && !k.includes('\u0000')) out.add(k);   // 미리 보기 안에서 새로 쓴 것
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
    if (apply && checkOn()) await checkUrls(market, cc, (await Promise.all(items.map(async (it) => imageUrls(await diagText(it))))).flat());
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
    const lv = Object.values(idx).filter((e) => e.st === 'live'), gc = { fix: 0, review: 0, good: 0, downloaded: 0 };
    for (const e of lv) gc[e.dl ? 'downloaded' : e.lvl || 'good']++;
    log(`  Clinic (live ${lv.length}): fix ${gc.fix} · review ${gc.review} · good ${gc.good} · downloaded ${gc.downloaded}`);
    Object.assign(R.groups[g], { clinic: gc });
    if (apply && sharpOn()) checkLater(market, cc, items.map((it) => it.pid));   // 선명도(2단계)는 오래 걸려 뒤에서 — 끝나는 대로 목록을 다시 쓴다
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
  const R = { mode: apply && !dry() ? 'apply' : 'dry-run', requested: P.size, recorded: [], pending: [], notFound: [], jobs: [], groups: {},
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
  for (const g of groups) { latestMemo.delete(g.replace('/', '-')); scopeMemo.delete(g.replace('/', '-')); }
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
  const done = [], man = { upload: a.upload, market: a.market, country: a.country, fileName: a.fileName || '', uploadAt, exportAt: ex, file, ...(a.by ? { by: a.by } : {}),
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
      if (item.verdict && !verdictOf(item)) dropVerdict(item, { id: 'upload', name: man.fileName }, 'text changed');   // 설명이 바뀌면 사람 판정을 지우고 다시 진단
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
  latestMemo.delete(`${a.market}-${a.country}`);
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
  latestMemo.delete(`${market}-${country}`);
  await putJson(`archive/uploads/${o.upload}.json`, { upload: o.upload, kind: 'status-list', market, country, fileName: o.fileName || '', uploadAt, day, items: {}, stats: R, ...(o.by ? { by: o.by } : {}),
    ...(o.buf ? { file: await putFile(o.buf) } : {}) });   // 원본 사본 (Excel 관리에서 다시 받기 — 예전 상태 목록 기록에는 없음)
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
  // 정한 마켓(탭 · 작업 · 지정)과 엑셀이 가리키는 마켓이 다르면 기록하지 않는다 (2026-12-04 — Lazada 파일이 Shopee TH 로 기록된 일)
  const want = MARKETS.includes(o.market) ? o.market : o.job && MARKETS.includes(o.job.channel) ? o.job.channel : '';
  if (want && MARKETS.includes(a.channel) && a.channel !== want && !o.force) return { status: 'skip', reason: 'wrong market', selected: want, detected: a.channel };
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
    sheet: a.sheet, cols: a.cols, rows: o.rows, by: o.by });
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
function recordDelivery(j, resultBuf, partRows) {
  const prev = pending.get(j.id) || Promise.resolve();
  const p = prev.then(() => deliveryNow(j, resultBuf, partRows)).catch((e) => { console.warn('[archive] delivery', j.id, e.message); return null; });
  pending.set(j.id, p);
  p.finally(() => { if (pending.get(j.id) === p) pending.delete(j.id); });
  return p;
}
async function deliveryNow(j, resultBuf, partRows) {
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
  // BU 별로 내준 파일 (bulk-jobs.js deliverBu, partRows = 그 파일에 지금 내용으로 채운 BU 들의 행): 배치 기록에서 그 행만 고쳐 적는다 — 먼저 적힌 다른 행 · 상품은 지우지 않는다
  //   (이미 나간 행은 파일에 마지막으로 나간 내용으로 늘 실리므로 보통은 위 비교에 다 들어 있다 — bulk-jobs.js keptOf)
  const before = partRows ? await getJson(`archive/jobs/${j.id}.json`) : null;
  if (before && before.upload === j.upload && before.sheet === j.sheet) {
    const mine = new Set(partRows.map(String));
    man.rows = { ...Object.fromEntries(Object.entries(before.rows || {}).filter(([row]) => !mine.has(row))), ...man.rows };
    man.pids = [...new Set(Object.values(man.rows).map((r) => r.pid).filter(Boolean))];
  }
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

/** 이 작업이 마지막으로 내준 파일에서 바뀐 설명 칸 (행 → 내준 내용). bulk-jobs.js loadSent 가 「나간 내용」 기록(sent-<job>.json)이 생기기 전에
 *  전체를 받은 작업에 쓴다 — 그 작업의 나간 내용은 여기 배치 기록에만 있다. 기록이 없으면(Archive 를 끈 업로드 등) 빈 Map */
async function deliveredTexts(j) {
  await pending.get(j.id);
  const man = await getJson(`archive/jobs/${j.id}.json`), col = xlsx.colName(j.descCol), out = new Map();
  if (!man || man.upload !== j.upload || man.sheet !== j.sheet) return out;
  for (const [row, r] of Object.entries(man.rows || {})) { const c = (r.cells || {})[col], t = c ? await getText(c.after) : ''; if (t) out.set(+row, t); }
  return out;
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
  let idx = (await getJson(indexPath(market, country))) || {};
  let pids = Object.keys(idx), b = null, sc = null;
  if (!batch && (sc = await latestScope(market, country))) {   // 최신 엑셀 한 장의 상품만 · 그 기준 상태로 (배치 범위는 그대로)
    const all = idx;
    pids = sc.pids.filter((p) => all[p]);
    idx = { ...all };
    for (const p of pids) idx[p] = scopedEntry(sc, p, all[p]);
  }
  if (batch) {
    b = await getJson(`archive/jobs/${batch}.json`);
    if (!b || b.market !== market || b.country !== country) return { idx, pids: [], b: null, bad: true };
    const keep = new Set(b.pids); pids = pids.filter((p) => keep.has(p));
  }
  const s = String(q || '').trim().toLowerCase();
  if (s) pids = pids.filter((p) => p.includes(s) || [idx[p].model, idx[p].sku, idx[p].name].some((x) => String(x || '').toLowerCase().includes(s)));
  if (+days > 0) pids = pids.filter((p) => idx[p].lastMs >= Date.now() - days * 864e5);
  return { idx, pids, b, sc };
}
// ── PDP Clinic 화면: 판매 상태 범위 · Needs fix / Review / Good / Downloaded · 문제별 ──
//   status: 'live'(화면 API 기본) | 'not-live' | 'unknown' | 'all'(라이브러리 기본)
const GROUPS = ['fix', 'review', 'good', 'downloaded'];
const RAIL = { missing: ['nodesc', 'noimg', 'few', 'testtext'], broken: ['small', 'blurry', 'repeated', 'cantopen'], better: ['mid', 'notext', 'short'] };
const RAIL_OF = { smallish: 'small', softish: 'blurry' };
// 왼쪽 패널 묶음 (화면과 같은 나눔): 글이 필수인 나라(TH)는 'No text' 가 Missing 묶음
const secsOf = (cc) => (ruleOf(cc).text === 'required' ? { missing: [...RAIL.missing, 'notext'], broken: RAIL.broken, better: RAIL.better.filter((k) => k !== 'notext') } : RAIL);   // 레일 한 칸 = Fix 와 Review 단계를 합쳐서 (작은 이미지 · 흐린 이미지)
const railKeys = (dx) => [...new Set(Object.keys(dx || {}).map((k) => RAIL_OF[k] || k))];
// 사람 판정(vd)이 진단보다 먼저. 판정 뒤에 CLIA 결과를 받았으면 Downloaded (그 반대면 판정)
const groupOf = (e) => (e.dl && !(e.vd && e.vdAt > Date.parse(e.dl + (/Z$/.test(e.dl) ? '' : 'Z'))) ? 'downloaded' : e.vd || e.lvl || 'good');
// 구성 요소 (reindex 전 예전 목록 줄은 예전 한 가지 유형으로 짐작)
const elementsOf = (e) => [(e.tx ?? e.pdp === 'text') && 'text', (e.sp ?? e.pdp === 'spec') && 'spec', (e.imgs || 0) > 0 && 'img'].filter(Boolean);
const comboOf = (e) => { const el = elementsOf(e); return comboKey(el.includes('text'), el.includes('spec'), el.includes('img')); };
async function scopeOf(o) {
  const f = await filtered(o);
  if (f.bad) return f;
  const status = [...STATUSES, 'all'].includes(o.status) ? o.status : 'all';   // 화면 API 는 'live' 가 기본 (라우트에서)
  const statuses = Object.fromEntries(STATUSES.map((k) => [k, 0]));
  for (const p of f.pids) statuses[statusOf(f.idx[p])]++;
  const pids = status === 'all' ? f.pids : f.pids.filter((p) => statusOf(f.idx[p]) === status);
  const all = Object.values(f.idx);
  const dataMs = all.reduce((m, e) => Math.max(m, e.lastMs || 0), 0);
  const skip = await skipsOf(o.market, o.country), again = f.sc ? await againOf(o.market, o.country, f.sc) : new Set();
  return { ...f, pids, status, statuses, skip, again, dataAt: f.sc ? f.sc.at : dataMs ? all.find((e) => e.lastMs === dataMs).last : null };
}
// ── 제외 SKU (2026-12-09 장혁 · 3P 주간회의: 현지에서 따로 만든 SKU · OBS/유통 전용 SKU 는 Clinic 에서 뺀다) ──
//   archive/skip/<market>-<cc>.json = { ids: { <상품 ID>: { why: 'local' | 'obs' | 'other', by: { id, name } | 없음, at } } }
//   상품 ID 기준이라 기준 엑셀이 바뀌어도 그대로. 제외한 상품은 묶음(Needs fix · Review · Good · Downloaded) · 개선 대상 · Fix with CLIA 에서 빠진다
//   (Live 수에는 그대로 — 기준 시점의 Live 는 Live). 기록 · 버전은 그대로 남는다
const SKIP_WHY = ['local', 'obs', 'other'];
const skipPath = (market, cc) => `archive/skip/${market}-${cc}.json`;
const skipsOf = async (market, cc) => ((await getJson(skipPath(market, cc))) || {}).ids || {};
/** 제외 지정(why) · 해제(why = null) → { changed, total } */
function setSkips(market, cc, pids, why, by) {
  return locked(skipPath(market, cc), async () => {
    const cur = (await getJson(skipPath(market, cc))) || { ids: {} };
    let changed = 0;
    for (const p of pids) {
      if (why) { if (!cur.ids[p] || cur.ids[p].why !== why) { changed++; cur.ids[p] = { why, ...(by ? { by } : {}), at: Date.now() }; } }
      else if (cur.ids[p]) { delete cur.ids[p]; changed++; }
    }
    if (changed) await putJson(skipPath(market, cc), cur);
    return { changed, total: Object.keys(cur.ids).length };
  });
}
// ── 다시 Live (2026-12-09): 바로 앞 기준(기준 엑셀보다 먼저 받은 설명 엑셀 · 그 기준의 Status 칸 또는 Live 목록)에서 'Not live' 였는데
//   지금 기준에서 Live 인 상품. 앞 기준에 없던 상품(새 상품) · 앞 기준 상태를 모르는 상품은 넣지 않는다 (스냅샷 두 장만 비교)
async function againOf(market, cc, sc) {
  const pv = await prevScope(market, cc);
  if (!pv) return new Set();
  return new Set(sc.pids.filter((p) => scopedStatus(sc, p) === 'live' && scopedStatus(pv, p) === 'not-live'));
}
const PAGE = 60, PAGE_MAX = 200;
// ── PDP Clinic 사람 판정 (2026-12-03 장혁님: "넘기면서 이 PDP 를 Fix now 로 보낼지 Good 으로 보낼지 사용자가 정하게") ──
//   item.verdict = { v: 'fix' | 'good', by: { id, name } | null, at (ms), key (판정한 때 진단 기준 설명의 내용 키) } — 진단보다 우선
//   다음 업로드에서 그 상품 설명이 바뀌면(내용 키가 다르면) 지운다 → 다시 진단. 지우기(되돌리기) = v: null.
//   item.verdicts = 판정 기록 (최근 20건: v · by · at · why)
const VERDICTS = ['fix', 'good'];
const diagKey = (it) => { const { up } = latestUpload(it); return up ? up.x.key || up.x.text : null; };
const verdictOf = (it) => (it.verdict && VERDICTS.includes(it.verdict.v) && it.verdict.key === diagKey(it) ? it.verdict : null);
const vdEntry = (v) => (v ? { vd: v.v, vdAt: v.at, ...(v.by ? { vdBy: v.by.id, vdName: v.by.name } : {}) } : {});
const logVerdict = (it, ev) => { it.verdicts = [...(it.verdicts || []), ev].slice(-20); };
function dropVerdict(it, by, why) { logVerdict(it, { v: null, by, at: Date.now(), why }); delete it.verdict; }
/** 판정 저장 (v: 'fix' | 'good' | null=지우기) → 목록 줄 (묶음 포함). who = 로그인 계정 { id, name } (계정 꺼짐이면 null) */
async function setVerdict(market, cc, pid, v, who) {
  if (v !== null && !VERDICTS.includes(v)) return { error: 'bad verdict' };
  await loadPin(market, cc);
  let entry = null;
  const ok = await locked(itemPath(market, cc, pid), async () => {
    const it = await getJson(itemPath(market, cc, pid));
    if (!it || !it.versions.length) return false;
    const by = who ? { id: String(who.id), name: String(who.name || '').slice(0, 80) } : null;
    if (v) { it.verdict = { v, by, at: Date.now(), key: diagKey(it) }; logVerdict(it, { v, by, at: it.verdict.at }); } else if (it.verdict) dropVerdict(it, by, 'undo');
    await putJson(itemPath(market, cc, pid), it);
    await saveIndex(market, cc, [it]);
    entry = (await getJson(indexPath(market, cc)))[pid];
    return true;
  });
  return ok ? { pid, verdict: entry.vd || null, group: groupOf(entry), vdBy: entry.vdBy || null, vdName: entry.vdName || null, vdAt: entry.vdAt || null } : { error: 'not found' };
}
/** 한 상품의 카드 · 상세용 PDP: 설명을 위에서부터 (글 · 이미지 + 잰 값 + 그 이미지의 문제) · 문제 목록(번호 = 순서) */
async function clinicView(market, cc, pid) {
  const it = await getJson(itemPath(market, cc, pid));
  if (!it || !it.versions.length) return null;
  const text = await diagText(it), d = await diagnoseText(market, cc, text), cache = await checkCache(market, cc);
  let n = -1;
  const pdp = blocks(text).map((b) => {
    if (b.t !== 'img') return { t: 'text', v: b.v.slice(0, 2000) };
    if (!/^https?:\/\//i.test(b.src)) return null;
    n++;
    const m = cache.get(b.src) || {}, i = n;
    return { t: 'img', src: b.src, thumb: thumbUrl(b.src), i, w: m.w || null, h: m.h || null, b: m.b || null, s: m.s ?? null,
      p: d.problems.map((x, k) => (x.img === i ? k : -1)).filter((k) => k >= 0) };
  }).filter(Boolean);
  return { pdp, problems: d.problems, level: d.level, width: CLINIC.WIDTH[market] || 873 };
}
/**
 * 목록 한 쪽. group: fix | review | good | downloaded (없으면 전부) · p: 레일 문제 하나 · status · q · days · batch · offset · limit.
 * 정렬: 문제 많은 것 먼저 → 최근. ids=1 이면 거른 상품 ID 전부만 (Fix 넘기기 · 선택). view=1 이면 쪽마다 PDP · 문제 목록까지
 */
async function list({ market, country, q, days, batch, status, pdp, combo, group, p, again, ids, view, offset = 0, limit = PAGE }) {
  const s = await scopeOf({ market, country, q, days, batch, status });
  if (s.bad) return { items: [], total: 0, offset: 0, next: null, batch: null };
  const idx = s.idx;
  let pids = group === 'excluded' ? s.pids.filter((x) => s.skip[x]) : s.pids.filter((x) => !s.skip[x]);   // 제외한 상품은 'excluded' 로만
  if (again) pids = pids.filter((x) => s.again.has(x));
  if (PDP.TYPES.includes(pdp)) pids = pids.filter((x) => pdpKey(idx[x]) === pdp);   // 예전 한 가지 유형 (호환)
  if (COMBOS.includes(combo)) pids = pids.filter((x) => comboOf(idx[x]) === combo);
  if (GROUPS.includes(group)) pids = pids.filter((x) => groupOf(idx[x]) === group);
  if (p) pids = pids.filter((x) => railKeys(idx[x].dx).includes(p));
  pids.sort((x, y) => (idx[y].pn || 0) - (idx[x].pn || 0) || idx[y].lastMs - idx[x].lastMs || x.localeCompare(y));
  if (ids) return { total: pids.length, ids: pids, status: s.status };
  const o = Math.max(0, +offset || 0), n = Math.min(PAGE_MAX, Math.max(1, +limit || PAGE));
  const page = await Promise.all(pids.slice(o, o + n).map(async (x) => {
    const e = idx[x];
    let thumb = e.thumb ? thumbUrl(e.thumb) : '';
    if (e.thumb && !/\/media\/slices\//.test(e.thumb)) { const m = await getJson(`archive/img/${imgKey(e.thumb)}.json`); if (m && m.ok) thumb = `/api/v1/archive/img/${imgKey(e.thumb)}`; }   // CLIA 사본이 있으면 그것
    const body = !(e.imgs > 0) && elementsOf(e).length && e.body === undefined ? await bodyOf(market, country, x) : e.body;
    return { pid: x, ...e, pdp: pdpKey(e) || '?', combo: comboOf(e), elements: elementsOf(e), status: statusOf(e), group: groupOf(e), rail: railKeys(e.dx),
      ...(s.skip[x] ? { skip: s.skip[x].why } : {}), ...(s.again.has(x) ? { again: true } : {}),
      thumb, full: e.thumb || '', ...(body !== undefined ? { body } : {}), ...(view ? { view: await clinicView(market, country, x) } : {}) };
  }));
  return { total: pids.length, offset: o, next: o + n < pids.length ? o + n : null, items: page, status: s.status,
    batch: s.b && { job: s.b.job, fileName: s.b.outName || s.b.fileName, at: s.b.at } };
}
/**
 * 요약 (같은 거르기 · 판매 상태 범위): groups 묶음별 수 (합 = total) · rail[묶음] 문제별 수 (한 상품이 여러 문제에 들 수 있다) ·
 * statuses 판매 상태별 수 (범위와 상관없이) · dataAt 그 마켓 · 국가의 가장 최근 업로드 시각 · combos (구성 요소 조합, 합 = total)
 */
async function summary(o) {
  const s = await scopeOf(o);
  const zero = (ks) => Object.fromEntries(ks.map((k) => [k, 0]));
  const railZero = () => zero(Object.values(RAIL).flat());
  if (s.bad) return { total: 0, groups: zero(GROUPS), rail: Object.fromEntries(GROUPS.map((g) => [g, railZero()])), status: 'live', statuses: zero(STATUSES), dataAt: null, combos: zero(COMBOS), pct: zero(COMBOS), base: null };
  const kept = s.pids.filter((x) => !s.skip[x]);   // 제외한 상품은 묶음 · 문제 수에서 뺀다
  const groups = zero(GROUPS), rail = Object.fromEntries(GROUPS.map((g) => [g, railZero()])), combos = zero(COMBOS);
  // secs[묶음][Missing · Looks broken · Could be better] = 그 묶음 안 문제가 하나라도 있는 상품 수 (숫자 칸과 같은 단위)
  const SEC = Object.entries(secsOf(o.country)), secs = Object.fromEntries(GROUPS.map((g) => [g, zero(SEC.map((x) => x[0]))]));
  for (const x of kept) {
    const e = s.idx[x], g = groupOf(e), ks = railKeys(e.dx);
    groups[g]++; combos[comboOf(e)]++;
    for (const k of ks) if (k in rail[g]) rail[g][k]++;
    for (const [sec, list] of SEC) if (ks.some((k) => list.includes(k))) secs[g][sec]++;
  }
  // 가장 최근 업로드 파일에 없는 상품 (Fix 로 넘길 수 없다 — 화면이 고른 것 중 몇 개인지 작게)
  const man = await latestUploadOfMemo(o.market, o.country), notInLatest = man ? kept.filter((x) => !(man.items && x in man.items)) : [];
  const keys = keysFor(o.country);
  // 맨 위 기준 숫자 (2026-12-09 3P 주간회의): 기준 시점 · Live · 제외(Live 중) · 개선 대상(Live − 제외 중 Needs fix + Review) · 다시 Live(제외 빼고)
  //   기준 시점 = 판매 상태의 날짜 — 기준 엑셀의 Status 칸이면 그 엑셀 날짜, Live 목록이면 쓴 목록 중 가장 새 날짜 (그 밖엔 기준 엑셀 날짜)
  const sc = s.sc, liveP = sc ? sc.pids.filter((x) => scopedStatus(sc, x) === 'live') : [];
  const base = sc && !o.batch ? { at: sc.by === 'status-list' && sc.lists.length ? sc.lists[0].day : sc.at, by: sc.by, skus: sc.pids.length, live: liveP.length,
    excluded: liveP.filter((x) => s.skip[x]).length, target: s.status === 'live' ? groups.fix + groups.review : liveP.filter((x) => !s.skip[x] && ['fix', 'review'].includes(groupOf(s.idx[x]))).length,
    again: [...s.again].filter((x) => !s.skip[x]).length, skipAll: Object.keys(s.skip).length } : null;
  return { total: kept.length, groups, rail, secs, status: s.status, statuses: s.statuses, dataAt: s.dataAt, base, combos, pct: percents(combos, kept.length),
    ...(await uploadHistory(o.market, o.country)),
    width: CLINIC.WIDTH[o.market] || 873, textRule: ruleOf(o.country).text, railKeys: Object.values(RAIL).flat().filter((k) => keys.includes(k) || (k === 'small' && keys.includes('smallish')) || (k === 'blurry' && keys.includes('softish'))),
    // 재배포 중 (2026-12-19): 이전 서버가 아직 이미지를 재고 있을 수 있다 — 끝날 때까지 「확인 중」 (화면이 숫자를 너무 일찍 굳히지 않게)
    notInLatest, checking: checkingOf(o.market, o.country) || await require('./drain').peerDraining().catch(() => false) };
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
  const r = await list({ market, country, q: req.query.q, days: +req.query.days || 0, batch, pdp: req.query.pdp, combo: req.query.combo,
    status: req.query.status || 'live', group: req.query.group, p: req.query.p, again: req.query.again === '1', ids: req.query.ids === '1', view: req.query.view === '1', offset: req.query.offset, limit: req.query.limit });
  // 사람 판정을 한 사람이 지금 보는 사람인지 (계정이 꺼져 있어 누군지 모르면 false)
  const me = req.user && req.user.kind === 'user' ? req.user.id : null;
  for (const x of r.items || []) if (x.vd) x.vdMine = !!(x.vdBy && me && x.vdBy === me);   // 누가 정했는지 모르면(계정 꺼짐) 화면이 "Set manually"
  res.json(r);
});
//   GET /api/v1/archive/summary?market=&country=&q=&days=&batch= → PDP 유형별 상품 수 (합계 = total)
router.get('/api/v1/archive/summary', async (req, res) => {
  const { market, country } = params(req.query);
  if (!market || !country) return res.status(400).json({ error: 'market and country required' });
  const batch = /^[0-9a-f]{16}$/.test(req.query.batch || '') ? req.query.batch : null;
  res.json(await summary({ market, country, q: req.query.q, days: +req.query.days || 0, batch, status: req.query.status || 'live' }));
});
//   POST /api/v1/archive/verdict { market, country, pid, v: 'fix' | 'good' | null } → { pid, verdict, group, vdBy, vdName, vdAt } — 사람 판정 (null = 되돌리기)
router.post('/api/v1/archive/verdict', express.json(), async (req, res) => {
  const b = req.body || {}, { market, country, pid } = params({ market: b.market, country: b.country, pid: b.pid });
  if (!market || !country || !pid || !(b.v === null || VERDICTS.includes(b.v))) return res.status(400).json({ error: 'market, country, pid and v (fix | good | null) required' });
  const w = req.user && req.user.kind === 'user' ? { id: req.user.id, name: req.user.name } : null;
  const r = await setVerdict(market, country, pid, b.v, w);
  if (r.error) return res.status(r.error === 'not found' ? 404 : 400).json(r);
  res.json(r);
});
//   GET /api/v1/archive/item?market=&country=&pid=&v= → 버전 목록 + 고른 버전과 바로 앞 버전 (PDP 블록, 변경 전 이미지는 사본 주소)
router.get('/api/v1/archive/item', async (req, res) => {
  const { market, country, pid } = params(req.query);
  if (!market || !country || !pid) return res.status(400).json({ error: 'market, country and pid required' });
  const r = await compare(market, country, pid, req.query.v);
  if (!r) return res.status(404).json({ error: 'not found' });
  const sc = await latestScope(market, country);   // 판매 상태 = 최신 엑셀 기준 (목록과 같게)
  if (sc) { const x = sc.st.get(pid); Object.assign(r, { status: x ? x.v : 'unknown', statusAt: x ? x.at : null, statusFile: x ? x.fileName : '', statusBy: x ? x.by : '', inLatest: sc.pids.includes(pid), again: (await againOf(market, country, sc)).has(pid) }); }
  const sk = (await skipsOf(market, country))[pid]; if (sk) r.skip = sk.why;
  res.json({ ...r, clinic: await clinicView(market, country, pid) });   // PDP Clinic 상세: 가장 최근 업로드의 PDP · 문제 목록
});

// ── PDP Clinic: 새 엑셀 기록 · Fix with CLIA 넘기기 (2026-12-03) ──
//   POST /api/v1/archive/upload?name=&country=[&market=] (엑셀 본문) → Archive 에만 기록 (벌크 작업 · LG.com 조회 없음) → 바로 다시 진단
//   응답 (2026-12-03 — 화면이 결과 한 줄을 그린다):
//     성공      { status: 'recorded', fileName, market, country, at (엑셀을 받은 때), products, live, new, changed, same, fixBefore, fixAfter,
//                 checking (이미지를 뒤에서 재는 중 — 화면은 summary.checking 이 false 가 되면 Needs fix 숫자를 다시) }
//     상태 목록 { status: 'status-list', fileName, market, country, at, live, notLive, pending }
//     안 됨     { status: 'skip', code: no_desc | no_id | no_rows | market_unknown | country_unknown | wrong_country(+detected) | wrong_market(+selected, detected) | same_file(+at, sameFile) | not_excel | excluded | not_recorded }
//     unused: true (+latest) = 숫자에 쓰이지 않음 (최신 엑셀보다 오래된 파일 · 목록, 최신 엑셀에 Status 칸이 있을 때의 상태 목록) — 기록만
const SKIP_CODE = { 'no description column': 'no_desc', 'no product ID column': 'no_id', 'no product rows': 'no_rows', 'market unknown': 'market_unknown',
  'country unknown': 'country_unknown', 'status list: market unknown': 'market_unknown', 'status list: country unknown': 'country_unknown', excluded: 'excluded', 'wrong market': 'wrong_market' };
router.post('/api/v1/archive/upload', express.raw({ type: () => true, limit: '40mb' }), async (req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ status: 'skip', code: 'not_excel', error: 'file required (.xlsx body)' });
  const fileName = String(req.query.name || 'upload.xlsx').replace(/[\x00-\x1f\\/:*?"<>|]+/g, '_').slice(0, 150);
  const cc = ccOk(req.query.country) ? req.query.country : '';
  const skip = (code, extra = {}) => { console.log(`[archive] clinic upload ${fileName}: ${code}`); return res.status(400).json({ status: 'skip', code, fileName, ...extra }); };
  let wb, a;
  try { wb = await xlsx.load(buf); a = require('./bulk-routes').analyze(wb, fileName); } catch (e) { return skip('not_excel'); }
  const upload = crypto.randomBytes(8).toString('hex'), uploadAt = Date.now();
  const by = req.user && req.user.kind === 'user' ? { id: req.user.id, name: req.user.name || '' } : null;   // 업로드 기록의 '누가' (계정이 꺼져 있으면 없음)
  // 마켓: 고른 탭(market) — 엑셀(파일 이름 · 칸 · 설명 이미지 주소)이 다른 마켓을 가리키면 기록하지 않는다 (2026-12-04). 탭이 없으면 엑셀 판정
  const tab = MARKETS.includes(req.query.market) ? req.query.market : '';
  if (tab && MARKETS.includes(a.channel) && a.channel !== tab) {
    console.log(`[archive] clinic upload ${fileName}: wrong market (tab ${tab}, file ${a.channel} — ${(a.channelWhy && a.channelWhy.why || []).join(', ')})`);
    return skip('wrong_market', { selected: tab, detected: a.channel });
  }
  const market = tab || (MARKETS.includes(a.channel) ? a.channel : '');
  // 상태 목록 (설명 칸 없음 + 상품 ID · Live/Status 칸): 버전 없이 상태만
  if ((!a.cols || !a.cols.desc) && statusList(wb).size) {
    const r = await recordAll({ upload, buf, wb, analysis: a, rows: rowsOf(a), selected: cc, fileName, uploadAt, by, ...(market ? { market } : {}) });
    if (r.status !== 'status-list') return skip(SKIP_CODE[r.reason] || 'not_recorded');
    // 숫자에 쓰이지 않는 목록 (최신 엑셀에 Status 칸이 있거나, 최신 엑셀보다 오래된 목록) → 기록만 — 화면이 한 줄로
    const sc = await latestScope(r.market, r.country), used = sc && sc.by === 'status-list' && sc.lists.some((l) => l.upload === upload);
    return res.json({ status: 'status-list', fileName, market: r.market, country: r.country, at: r.day, live: r.live, notLive: r.notLive, pending: r.pending,
      ...(sc && !used ? { unused: true, latest: sc.fileName } : {}) });
  }
  if (!a.cols || !a.cols.desc) return skip('no_desc');
  if (!a.cols.id) return skip('no_id');
  const rows = rowsOf(a);
  if (!rows.length) return skip('no_rows');
  if (!market) return skip('market_unknown');
  if (!cc) return skip('country_unknown');
  // 고른 나라와 다른 엑셀 (벌크 업로드와 같은 판정 — 상품 ID 히스토리 · 모델 코드 · 태국 문자) → 기록하지 않는다
  const bad = await require('./bulk-country').check(a, cc, require('./bulk-routes').analyze, (b) => xlsx.load(b));
  if (bad) return skip('wrong_country', { selected: cc, detected: bad.detected });
  // 같은 파일을 이미 올렸음 → 변화 없음
  const fh = sha(buf), same = (await uploadsOf(market, cc)).find((m) => m.file === fh);
  if (same) return skip('same_file', { at: same.at, sameFile: same.fileName });
  const before = (await summary({ market, country: cc, status: 'live' })).groups.fix;
  const r = await recordAll({ upload, buf, wb, analysis: a, rows, selected: cc, fileName, uploadAt, market, country: cc, by });
  if (r.status !== 'recorded') return skip(SKIP_CODE[r.reason] || 'not_recorded', r.detected ? { selected: r.selected, detected: r.detected } : {});
  const pids = Object.keys(r.man.items), sum = await summary({ market, country: cc, status: 'live' }), after = sum.groups.fix;
  const sc = await latestScope(market, cc), mine = sc && sc.upload === r.man.upload;   // 이 파일이 최신 엑셀이면 그 Live 수 (예전 내보내기면 지금 숫자는 그대로)
  console.log(`[archive] clinic upload ${fileName}: recorded ${pids.length} (new ${r.man.stats.newItems} · changed ${r.man.stats.newVersions} · same ${r.man.stats.same}) · fix ${before} → ${after}`);
  res.json({ status: 'recorded', upload, fileName, market, country: cc, at: r.man.exportAt || new Date(uploadAt).toISOString(), products: pids.length,
    live: mine ? sum.statuses.live : pids.filter((x) => scopedStatus(sc, x) === 'live').length, ...(mine ? {} : { unused: true, latest: sc && sc.fileName }), new: r.man.stats.newItems, changed: r.man.stats.newVersions, same: r.man.stats.same,
    fixBefore: before, fixAfter: after, checking: checkingOf(market, cc) });
});
// 그 마켓 · 국가의 업로드 기록 (상태 목록 포함, 최근 것 먼저) — 30초 · 새 업로드를 기록하면 비움
const latestMemo = new Map();
async function uploadsOf(market, cc) {
  const k = `${market}-${cc}`, m = !dry() && latestMemo.get(k);   // 미리 보기(dry-run) 안에서는 기억을 읽지도 쓰지도 않는다
  await loadPin(market, cc);
  if (m && Date.now() - m.at < 30000) return m.v;
  const v = [];
  for (const key of await listKeys('archive/uploads/')) {
    const x = await getJson(key);
    if (!x || x.market !== market || x.country !== cc) continue;
    const at = x.kind === 'status-list' ? x.day : x.exportAt || new Date(x.uploadAt).toISOString();   // 엑셀을 받은 때 (파일 이름의 내보내기 시각, 없으면 올린 때)
    v.push({ ...x, at, ms: x.kind === 'status-list' ? Date.parse(x.day + 'T00:00:00Z') : x.exportAt ? Date.parse(x.exportAt + 'Z') : x.uploadAt });
  }
  v.sort((p, q) => q.ms - p.ms || (q.uploadAt || 0) - (p.uploadAt || 0));
  if (!dry()) latestMemo.set(k, { v, at: Date.now() });
  return v;
}
/**
 * 업로드 기록 (2026-12-03 — 언제 어떤 엑셀을 올렸는지): 올린 때(uploadAt) 최근 것부터 최대 HIST_MAX 개 · uploadsN = 전부
 *   { upload (id), file (원본 사본이 있는지 — GET /api/v1/archive/upload/file), uploadAt (ms), at (엑셀을 받은 때 = 기준일), fileName, kind: 'upload' | 'status-list', by (올린 사람 이름, 계정이 꺼져 있으면 ''),
 *     upload → products · new · changed · same / status-list → live · notLive }
 */
const HIST_MAX = 200;
async function uploadHistory(market, cc) {
  const ups = await uploadsOf(market, cc), pin = PINS.get(`${market}-${cc}`) || null, main = pickMain(ups, pin, false);
  const pinned = !!(pin && main && main.upload === pin);   // 고른 엑셀이 지금 기준인지 (고른 기록이 지워졌으면 false — 가장 최근 엑셀)
  const all = [...ups].sort((p, q) => (q.uploadAt || q.ms || 0) - (p.uploadAt || p.ms || 0));
  return { uploadsN: all.length, mainPinned: pinned, mainUpload: main ? main.upload : null, uploads: all.slice(0, HIST_MAX).map((m) => {
    const st = m.stats || {}, base = { upload: m.upload, file: !!m.file, uploadAt: m.uploadAt || m.ms || null, at: m.at, fileName: m.fileName, kind: m.kind === 'status-list' ? 'status-list' : 'upload', by: m.by ? String(m.by.name || m.by.id || '') : '',
      main: !!main && m.upload === main.upload };
    return m.kind === 'status-list' ? { ...base, live: st.live || 0, notLive: st.notLive || 0 }
      : { ...base, products: Object.keys(m.items || {}).length, new: st.newItems || 0, changed: st.newVersions || 0, same: st.same || 0 };
  }) };
}
const latestUploadOfMemo = async (market, cc) => { const ups = await uploadsOf(market, cc); return pickMain(ups, PINS.get(`${market}-${cc}`), true); };   // 기준 엑셀 (고른 것 → 가장 최근)
/**
 * 숫자의 기준 = 그 마켓 · 나라의 최신 엑셀 한 장 (2026-12-04 장혁님: 누적이 아니라 대체)
 *   상품: 가장 최근 업로드(설명 칸 있는 파일, 상태 목록 말고)에 있는 상품만 — 예전 파일에만 있던 상품은 숫자에서 빠진다 (기록 · 버전은 그대로).
 *   판매 상태: ① 그 파일에 Status 칸이 있으면 그 값만 (빈칸 = 모름) ② 없으면 그 파일과 같은 날이거나 더 새 상태 목록 (새 것 먼저)
 *   ③ 둘 다 없으면 전부 모름 ("No live status"). 예전 파일 · 예전 목록의 상태는 끌어오지 않는다.
 * → { upload, fileName, at, day, pids, st: Map(pid → { v, by, at, fileName }), by: 'status-column' | 'status-list' | 'none', lists } | null (업로드 기록 없음)
 */
const scopeMemo = new Map(), fileStatusMemo = new Map(), listMemo = new Map();
async function listStatuses(m, idx) {   // 상태 목록 하나 → Map(pid → { live, raw, by })
  if (listMemo.has(m.upload)) return listMemo.get(m.upload);
  let out = null;
  try { const buf = m.file ? await getFile(m.file) : null; if (buf) out = statusList(await xlsx.load(buf)); } catch (e) { console.warn('[archive] status list', m.upload, e.message); }
  if (!out) {   // 예전 상태 목록 기록 (원본 사본 없음): 그 목록에서 상태를 받은 상품만 (목록의 날짜 · 파일 이름이 같은 것)
    out = new Map();
    for (const [pid, e] of Object.entries(idx)) if (e.st && e.stFile === m.fileName && String(e.stAt || '').slice(0, 10) === m.day) out.set(pid, { live: e.st === 'live', raw: '', by: e.stBy || 'live-list' });
  } else if (!dry()) listMemo.set(m.upload, out);
  return out;
}
async function latestScope(market, cc) {
  const ups = await uploadsOf(market, cc);
  const man = pickMain(ups, PINS.get(`${market}-${cc}`), false);   // 기준 엑셀 (Manage Excel 에서 고른 것 → 가장 최근, 2026-12-09)
  return man ? scopeAt(market, cc, ups, man, `${market}-${cc}`) : null;
}
/** 바로 앞 기준 (다시 Live 감지, 2026-12-09): 기준 엑셀보다 먼저 받은 설명 엑셀 + 그보다 늦고 기준 엑셀 날짜보다 이른 상태 목록 — 없으면 null */
async function prevScope(market, cc) {
  const ups = await uploadsOf(market, cc), man = pickMain(ups, PINS.get(`${market}-${cc}`), false);
  if (!man) return null;
  const day = String(man.at || '').slice(0, 10);
  const older = ups.filter((m) => m.upload !== man.upload && (m.kind === 'status-list' ? m.day < day : m.ms < man.ms));
  const pm = pickMain(older, null, false);
  return pm ? scopeAt(market, cc, older, pm, `${market}-${cc}-prev`) : null;
}
async function scopeAt(market, cc, ups, man, memoKey) {
  const day = String(man.at || '').slice(0, 10);
  const newer = ups.filter((m) => m.kind === 'status-list' && m.day >= day);   // 최신 엑셀과 같은 날 · 더 새 상태 목록 (uploadsOf 순서 = 새 것 먼저)
  const sig = [man.upload, ...newer.map((m) => m.upload)].join(',');
  const hit = !dry() && scopeMemo.get(memoKey);
  if (hit && hit.sig === sig && Date.now() - hit.t < 30000) return hit.v;
  const pids = Object.keys(man.items || {}), st = new Map();
  let by = 'none';
  const col = man.file ? await statusesOf(man.upload, fileStatusMemo) : null;
  if (col) {
    by = 'status-column';
    for (const p of pids) { const raw = col.get(p); if (raw) st.set(p, { v: liveWord(raw) ? 'live' : 'not-live', by, raw: raw.slice(0, 40), at: man.at, fileName: man.fileName || '' }); }
  } else if (newer.length) {
    by = 'status-list';
    const idx = (await getJson(indexPath(market, cc))) || {};
    for (const m of newer) {
      const l = await listStatuses(m, idx);
      for (const p of pids) { const x = !st.has(p) && l.get(p); if (x) st.set(p, { v: x.live ? 'live' : 'not-live', by: x.by, raw: x.raw, at: m.day, fileName: m.fileName || '' }); }
    }
  }
  const v = { upload: man.upload, fileName: man.fileName || '', at: man.at, day, pids, st, by, lists: newer.map((m) => ({ upload: m.upload, fileName: m.fileName, day: m.day })) };
  if (!dry()) scopeMemo.set(memoKey, { sig, v, t: Date.now() });
  return v;
}
const scopedStatus = (sc, pid) => { const x = sc && sc.st.get(pid); return x ? x.v : 'unknown'; };
/** 목록 줄을 최신 엑셀 기준 상태로 (st · stBy · stAt · stFile 만 바꾼 사본) */
function scopedEntry(sc, pid, e) {
  const { st: _a, stBy: _b, stAt: _c, stFile: _d, ...rest } = e, x = sc.st.get(pid);
  return x ? { ...rest, st: x.v, stBy: x.by, stAt: x.at, stFile: x.fileName } : rest;
}
/** 그 마켓 · 국가의 가장 최근 업로드(상태 목록 말고) 기록 */
async function latestUploadOf(market, cc) { latestMemo.delete(`${market}-${cc}`); return latestUploadOfMemo(market, cc); }
//   GET /api/v1/archive/upload/file?market=&country=&upload= → 그때 올린 엑셀 그대로 (Excel 관리 · 업로드 기록). 기록의 마켓 · 나라가 다르면 404 (다른 법인 것을 주소로 받지 못하게)
router.get('/api/v1/archive/upload/file', async (req, res) => {
  const { market, country } = params(req.query), id = String(req.query.upload || '');
  if (!market || !country || !/^[0-9a-f]{16}$/.test(id)) return res.status(400).json({ error: 'market, country and upload required' });
  const man = await getJson(`archive/uploads/${id}.json`);
  if (!man || man.market !== market || man.country !== country || !man.file) return res.status(404).json({ error: 'not found' });
  const bytes = await getFile(man.file);
  if (!bytes) return res.status(404).json({ error: 'file not found' });
  sendXlsx(res, { name: man.fileName || 'upload.xlsx', bytes });
});
//   POST /api/v1/archive/main { market, country, upload | null } → { market, country, upload, pinned } — 기준 엑셀 고르기 (null = 가장 최근 엑셀로)
//   고른 업로드는 그 마켓 · 나라의 설명 파일(원본 사본 있음)이어야 한다. 바꾸면 그 묶음의 목록을 다시 만든다 (상세 PDP · 숫자가 그 엑셀 기준)
router.post('/api/v1/archive/main', express.json(), async (req, res) => {
  const b = req.body || {}, { market, country } = params(b);
  if (!market || !country || !(b.upload === null || /^[0-9a-f]{16}$/.test(String(b.upload || '')))) return res.status(400).json({ error: 'market, country and upload (or null) required' });
  if (b.upload) {
    const man = await getJson(`archive/uploads/${b.upload}.json`);
    if (!man || man.market !== market || man.country !== country || man.kind === 'status-list' || !man.file) return res.status(404).json({ error: 'not found' });
  }
  const by = req.user && req.user.kind === 'user' ? { id: String(req.user.id), name: String(req.user.name || '').slice(0, 80) } : null;
  await putJson(pinPath(market, country), { upload: b.upload || null, by, at: Date.now() });
  PINS.set(`${market}-${country}`, b.upload || null);
  latestMemo.delete(`${market}-${country}`); scopeMemo.delete(`${market}-${country}`); scopeMemo.delete(`${market}-${country}-prev`);
  const items = [];
  for (const k of await listKeys(`archive/items/${market}/${country}/`)) { const it = await getJson(k); if (it && it.versions.length) items.push(it); }
  if (items.length) await saveIndex(market, country, items);
  console.log(`[archive] main ${market}/${country} → ${b.upload || 'latest'} (${items.length} items)`);
  res.json({ market, country, upload: b.upload || null, pinned: !!b.upload });
});
// ── 제외 SKU (2026-12-09) ──
//   POST /api/v1/archive/exclude { market, country, pids, why: 'local' | 'obs' | 'other' | null } → { changed, total } — 지정 · 해제(null)
//   GET  /api/v1/archive/excluded?market=&country= → { items: [{ pid, sku, model, name, why, by, at, status }] } (최근 것 먼저)
//   POST /api/v1/archive/exclude/upload?market=&country=&why=&name= (엑셀 본문) → { status: 'excluded', fileName, found, changed, total, unknown }
//     엑셀 안의 칸 값 중 그 마켓 · 나라에 기록된 상품 ID 만 (모르는 숫자 — 가격 · 수량 등 — 는 건너뜀)
const whoOf = (req) => (req.user && req.user.kind === 'user' ? { id: String(req.user.id), name: String(req.user.name || '').slice(0, 80) } : null);
router.post('/api/v1/archive/exclude', express.json(), async (req, res) => {
  const b = req.body || {}, { market, country } = params(b);
  const pids = [...new Set((Array.isArray(b.pids) ? b.pids : []).map(String).filter(pidOk))].slice(0, 5000);
  if (!market || !country || !pids.length || !(b.why === null || SKIP_WHY.includes(b.why))) return res.status(400).json({ error: 'market, country, pids and why (local | obs | other | null) required' });
  res.json(await setSkips(market, country, pids, b.why, whoOf(req)));
});
router.get('/api/v1/archive/excluded', async (req, res) => {
  const { market, country } = params(req.query);
  if (!market || !country) return res.status(400).json({ error: 'market and country required' });
  const sk = await skipsOf(market, country), idx = (await getJson(indexPath(market, country))) || {}, sc = await latestScope(market, country);
  const items = Object.entries(sk).map(([pid, x]) => ({ pid, sku: (idx[pid] || {}).sku || '', model: (idx[pid] || {}).model || '', name: (idx[pid] || {}).name || '',
    why: x.why, by: x.by ? x.by.name || x.by.id : '', at: x.at, status: sc ? scopedStatus(sc, pid) : statusOf(idx[pid] || {}) })).sort((a, b) => b.at - a.at || a.pid.localeCompare(b.pid));
  res.json({ items });
});
router.post('/api/v1/archive/exclude/upload', express.raw({ type: () => true, limit: '20mb' }), async (req, res) => {
  const { market, country } = params(req.query), why = SKIP_WHY.includes(req.query.why) ? req.query.why : null;
  const fileName = String(req.query.name || 'exclude.xlsx').replace(/[\x00-\x1f\\/:*?"<>|]+/g, '_').slice(0, 150);
  if (!market || !country || !why) return res.status(400).json({ error: 'market, country and why required' });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ status: 'skip', code: 'not_excel', fileName });
  let wb; try { wb = await xlsx.load(req.body); } catch (_) { return res.status(400).json({ status: 'skip', code: 'not_excel', fileName }); }
  const idx = (await getJson(indexPath(market, country))) || {}, seen = new Set();
  let unknown = 0;
  for (const sh of wb.sheets) for (const cells of sh.rows.values()) for (const v of cells.values()) {
    const t = String(v ?? '').trim(); if (!pidOk(t) || seen.has(t)) continue;
    seen.add(t); if (!idx[t]) unknown++;
  }
  const found = [...seen].filter((p) => idx[p]);
  if (!found.length) return res.status(400).json({ status: 'skip', code: 'no_rows', fileName });
  const r = await setSkips(market, country, found, why, whoOf(req));
  console.log(`[archive] exclude list ${fileName} (${market}/${country}, ${why}): ${found.length} found · ${r.changed} changed · ${unknown} unknown numbers`);
  res.json({ status: 'excluded', fileName, found: found.length, changed: r.changed, total: r.total, unknown });
});
//   POST /api/v1/archive/clinic { market, country, pids } → { token, url, inFile, missing } — 저장해 둔 가장 최근 업로드 파일 전체 + 고른 상품만
router.post('/api/v1/archive/clinic', express.json(), async (req, res) => {
  const b = req.body || {}, market = MARKETS.includes(b.market) ? b.market : null, country = ccOk(b.country) ? b.country : null;
  const pids = [...new Set((Array.isArray(b.pids) ? b.pids : []).map(String).filter(pidOk))].slice(0, 5000);
  if (!market || !country || !pids.length) return res.status(400).json({ error: 'market, country and pids required' });
  const man = await latestUploadOf(market, country);
  if (!man) return res.status(404).json({ error: 'no upload for this market and country', code: 'no_upload' });
  const sk = await skipsOf(market, country), excluded = pids.filter((x) => sk[x]);   // 제외 SKU 는 넘기지 않는다 (2026-12-09)
  const inFile = pids.filter((x) => !sk[x] && man.items && x in man.items), missing = pids.filter((x) => !sk[x] && !(man.items && x in man.items));
  const token = crypto.randomBytes(12).toString('hex');
  await putJson(`archive/clinic/${token}.json`, { token, market, country, pids: inFile, missing, upload: man.upload, file: man.file, fileName: man.fileName, at: Date.now() });
  res.json({ token, inFile: inFile.length, missing, excluded: excluded.length, fileName: man.fileName, url: `/bulk/?check=1&clinic=${token}&channel=${market}&corp=${country}` });
});
const clinicOf = async (t) => (/^[0-9a-f]{24}$/.test(t || '') ? getJson(`archive/clinic/${t}.json`) : null);
// :token 주소는 권한 표만으로 법인을 알 수 없다 → 묶음에 저장된 나라가 로그인 계정의 담당 법인인지 여기서 (guard 와 같은 모드 규칙: on 일 때만 막는다)
function corpOk(req, cc) {
  const g = require('./auth/guard');
  if (!g.accounts() || g.mode() !== 'on') return true;
  const w = req.user;
  return !!(w && (w.all || (w.corps || []).includes(cc)));
}
const corpDenied = (res, cc) => res.status(403).json({ error: 'forbidden', code: 'corp_forbidden', corps: [cc] });
//   GET /api/v1/archive/clinic/:token → { market, country, pids, fileName } · /file → 그 엑셀 (벌크 Check 가 받아 그대로 올린다)
router.get('/api/v1/archive/clinic/:token', async (req, res) => {
  const c = await clinicOf(req.params.token);
  if (!c) return res.status(404).json({ error: 'not found' });
  if (!corpOk(req, c.country)) return corpDenied(res, c.country);
  res.json({ market: c.market, country: c.country, pids: c.pids, missing: c.missing, fileName: c.fileName });
});
router.get('/api/v1/archive/clinic/:token/file', async (req, res) => {
  const c = await clinicOf(req.params.token);
  if (c && !corpOk(req, c.country)) return corpDenied(res, c.country);
  const buf = c && await getFile(c.file);
  if (!buf) return res.status(404).json({ error: 'not found' });
  res.set('Content-Disposition', `attachment; filename="clinic.xlsx"; filename*=UTF-8''${encodeURIComponent(c.fileName || 'clinic.xlsx')}`);
  res.type(XLSX_TYPE).send(buf);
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

module.exports = { router, normText, deliveredTexts, recordUpload, recordAll, ensureUpload, refreshModels, rowsOf, modelOf, countryFor, withDryRun, get, getJson, putJson, purgeUploads, excludedIds, listKeys, pdpInfo, pdpKey, imageType, percents, thumbUrl, PDP, CLINIC, CLINIC_RULES, GROUPS, RAIL, COMBOS, ELEMENTS, components, statusList, dayFromName, checksSettled, checkUrls, sharpUrls, imageHeader, diagnose, clinicView, latestUploadOf, reindex, summary, recordDelivery, settled, fromAnalysis, exportAt, originalForItem, originalForBatch,
  list, compare, setVerdict, blocks, imageUrls, copyImage, hostOk, DIR, _getJson: getJson, latestScope, getFile, forgetMemo: (market, cc) => { latestMemo.delete(`${market}-${cc}`); scopeMemo.delete(`${market}-${cc}`); scopeMemo.delete(`${market}-${cc}-prev`); },
  skipsOf, setSkips, SKIP_WHY, prevScope };
