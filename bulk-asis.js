/**
 * bulk-asis.js — 바꾸기 전(as-is) 설명 칸 보관 (2026-12-01 샘플, Draft)
 *
 * 벌크 결과 엑셀을 내줄 때(받기 · 메일 첨부) 올린 파일과 결과 파일을 칸 단위로 비교해, 실제로 바뀐 행마다
 * 변경 전 · 후 칸 원문을 남긴다. as-is = 올린 엑셀의 설명 칸 원문 (+ 그 안의 이미지). 따로 크롤하지 않는다.
 *
 * 저장 (버킷 asis/ 접두사 + 같은 경로의 로컬 사본 media-cache/asis/ — 버킷이 없으면 로컬만):
 *   asis/text/<sha256>.txt                  칸 원문. 내용 해시 주소라 같은 글은 한 번만
 *   asis/img/<sha256(url)>  (+ .json)        변경 전 설명 안 이미지 사본 · 메타(주소 · 형식 · 크기 · 실패 이유)
 *   asis/items/<market>-<cc>/<상품키>.json    상품 하나의 기록 v1, v2, v3… (v1 = 처음 원본)
 *   asis/jobs/<job>.json                     이 작업에서 남긴 행 → (상품키, 버전)
 *
 * 한 버전 = { v, before, after (글 해시), cells: {열: {before, after}}, row, job, upload, fileName, uploadedAt, at, images: [{url, key}] }
 *   같은 작업 · 같은 행을 다시 내주면(다시 받기 · 재시도로 결과가 바뀜) 그 버전의 after 만 고친다.
 *   다른 작업이어도 (before, after) 가 이미 있는 버전과 같으면 새 버전을 만들지 않는다.
 *
 * 원복용 엑셀 (별도 파일 — 결과 엑셀 안에 숨은 시트를 넣지 않는다: 시트 목록 · 관계 · 정의된 이름 순서가 바뀌어
 *   마켓 업로더가 거부할 수 있고, 그 시트가 마켓에 그대로 올라간다):
 *   revertJob(j, to)        이 작업의 결과 엑셀에서 바뀐 칸만 되돌림 (to: 'job' 이 작업 직전 · 'first' 처음 원본)
 *   revertFile(buf, …)      지금 마켓에서 받은 엑셀을 올리면 기록이 있는 상품의 칸을 되돌림 (to: 'first' · 'last')
 *   칸 값만 바꾸는 bulk-xlsx 방식 그대로 — 서식 · 숨은 시트 · 데이터 검증은 손대지 않는다.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const xlsx = require('./bulk-xlsx');
const store = require('./crawl-store');

const DIR = process.env.ASIS_DIR || path.join(__dirname, 'media-cache');   // 로컬 사본: <DIR>/asis/…
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const safe = (s) => String(s || '').replace(/[^\w.-]+/g, '_').slice(0, 80);

// ── 저장 (로컬 + 버킷) ──
async function put(key, buf, type) {
  const abs = path.join(DIR, key);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
  await store.putBuffer(key, buf, type).catch((e) => console.warn('[asis] bucket put', key, e.message));
}
async function get(key) {
  const abs = path.join(DIR, key);
  if (fs.existsSync(abs)) return fs.readFileSync(abs);
  const buf = await store.getBuffer(key).catch(() => null);
  if (buf) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, buf); }
  return buf;
}
const getJson = async (key) => { const b = await get(key); try { return b ? JSON.parse(b.toString('utf8')) : null; } catch (_) { return null; } };
const putJson = (key, v) => put(key, Buffer.from(JSON.stringify(v)), 'application/json');
async function putText(text) {
  const h = sha(text);
  const key = `asis/text/${h}.txt`;
  if (!fs.existsSync(path.join(DIR, key))) await put(key, Buffer.from(text, 'utf8'), 'text/plain; charset=utf-8');
  return h;
}
const getText = async (h) => (h && /^[0-9a-f]{64}$/.test(h) ? ((await get(`asis/text/${h}.txt`)) || Buffer.from('')).toString('utf8') : '');

// 같은 키를 동시에 고치지 않게 (같은 상품을 두 작업이 동시에 내줄 때)
const locks = new Map();
function locked(key, fn) {
  const run = (locks.get(key) || Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  locks.set(key, tail);
  tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  return run;
}

// ── 설명 칸 → 이미지 주소 · PDP 블록 ──
const unesc = (s) => String(s).replace(/&(lt|gt|quot|apos|amp|nbsp|#x[0-9a-f]+|#\d+);/gi, (m, e) => {
  const k = e.toLowerCase();
  return { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', nbsp: ' ' }[k] ?? String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
});
const isHtml = (t) => /<(article|div|p|img|span|ul|li|br|h\d)\b/i.test(t);
/** 설명 칸 → [{t:'text', v} | {t:'img', src}] (Shopee: 한 줄에 주소 하나 · Lazada: HTML) */
function blocks(text) {
  const out = [];
  const pushText = (s) => { s = s.replace(/[ \t ]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim(); if (s) out.push({ t: 'text', v: s }); };
  if (isHtml(text)) {
    const re = /<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["'][^>]*>|<\/?(?:p|div|li|ul|ol|h\d|br|article|section|tr|table)\b[^>]*>|<[^>]+>|([^<]+)/gi;
    let buf = '';
    for (const m of String(text).matchAll(re)) {
      if (m[1]) { pushText(buf.replace(/\s*\n\s*/g, '\n')); buf = ''; out.push({ t: 'img', src: unesc(m[1]).trim() }); }
      else if (m[2] != null) buf += unesc(m[2]);
      else if (/^<\/?(p|div|li|ul|ol|h\d|br|article|section|tr|table)\b/i.test(m[0])) buf += '\n';
    }
    pushText(buf.replace(/\s*\n\s*/g, '\n'));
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
// CLIA 가 만든 슬라이스(/media/slices/<해시>/…)는 이미 버킷 media-slices/ 에 있다 — 두 번째 변경부터의 as-is 에 들어 있으므로 복사하지 않는다
const ownSlice = (u) => /\/media\/slices\/[0-9a-f]{20}\//.test(u);
const imageUrls = (text) => [...new Set(blocks(text).filter((b) => b.t === 'img').map((b) => b.src).filter((u) => /^https?:\/\//i.test(u) && !ownSlice(u)))];

// ── 이미지 사본 ──
// 설명 칸은 사용자가 올린 글이라 아무 주소나 들어올 수 있다 → 마켓 이미지 CDN 만 받는다 (서버 안쪽 주소를 부르지 않게)
const DEFAULT_HOSTS = '.shopee.co.th,.shopee.sg,.shopee.com.my,.shopee.ph,.shopee.vn,.shopee.co.id,.shopee.tw,.susercontent.com,.slatic.net,.lazcdn.com,.alicdn.com';
const hostOk = (host) => (process.env.ASIS_IMG_HOSTS || DEFAULT_HOSTS).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  .some((h) => (h.startsWith('.') ? host === h.slice(1) || host.endsWith(h) : host === h));
const IMG_MAX = 15 * 1024 * 1024;
const IMG_CONC = Math.max(1, Math.min(8, parseInt(process.env.ASIS_IMG_CONC, 10) || 4));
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
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Mozilla/5.0 (CLIA as-is copy)' } });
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
  const meta = await getJson(`asis/img/${k}.json`);
  if (meta && meta.ok) return { ...meta, reused: true };
  return slot(async () => {
    try {
      const { buf, type } = await fetchImage(url);
      await put(`asis/img/${k}`, buf, type);
      const m = { ok: true, url, type, bytes: buf.length, at: Date.now() };
      await putJson(`asis/img/${k}.json`, m);
      return m;
    } catch (e) {
      const m = { ok: false, url, err: String(e.message || e).slice(0, 200), at: Date.now() };
      await putJson(`asis/img/${k}.json`, m).catch(() => {});
      return m;
    }
  });
}

// ── 기록 ──
const pending = new Map();   // job id → 진행 중인 기록 (원복 · 보기가 기다린다)
const copies = new Map();    // job id → 진행 중인 이미지 복사
/** 그 작업의 기록 · 이미지 복사가 끝날 때까지 (테스트 · 샘플용) */
async function settled(id) { await pending.get(id); await copies.get(id); }
function cellsOf(sheet) {   // 행 → 열 → 글
  return sheet ? sheet.rows : new Map();
}
/** 작업의 상품 표시 열 (상품 ID · SKU · 상품명) — 업로드 분석과 같은 규칙 */
function idCols(sheet) {
  const { detect } = require('./bulk-routes');
  const f = detect(sheet).found;
  return { id: f.id, sku: f.sku, parentSku: f.parentSku, name: f.name };
}
const itemKey = (pid, sku, row) => safe(pid ? `id-${pid}` : sku ? `sku-${sku}` : `row-${row}`);

/**
 * 결과 엑셀을 내줄 때 부른다 — 기다리지 않아도 된다 (실패해도 받기를 막지 않는다).
 * 올린 파일 · 결과 파일의 작업 시트를 칸 단위로 비교해 바뀐 행마다 버전을 남기고, 이미지는 뒤에서 복사한다.
 */
function record(j, resultBuf) {
  const prev = pending.get(j.id) || Promise.resolve();
  const p = prev.then(() => recordNow(j, resultBuf)).catch((e) => { console.warn('[asis] record', j.id, e.message); return null; });
  pending.set(j.id, p);
  p.finally(() => { if (pending.get(j.id) === p) pending.delete(j.id); });
  return p;
}
async function recordNow(j, resultBuf) {
  const up = await require('./bulk-jobs').readUpload(j.upload);
  if (!up) throw new Error('uploaded file expired');
  const [src, res] = await Promise.all([xlsx.load(up.buf), xlsx.load(resultBuf)]);
  const s0 = src.sheets.find((s) => s.path === j.sheet), s1 = res.sheets.find((s) => s.path === j.sheet);
  if (!s0 || !s1) throw new Error('sheet not found');
  const a = cellsOf(s0), b = cellsOf(s1);
  const cols = idCols(s0);
  const market = j.channel || 'market', cc = require('./bulk-jobs').countryOf(j) || 'xx';
  const group = `${safe(market)}-${safe(cc)}`;
  const manifest = (await getJson(`asis/jobs/${j.id}.json`)) || { job: j.id, upload: j.upload, market, country: cc, group,
    fileName: up.meta.fileName || '', uploadedAt: up.meta.at || null, outName: j.outName || '', sheet: j.sheet, descCol: j.descCol, rows: {} };
  const imgs = new Set();
  let changed = 0;
  for (const row of new Set([...a.keys(), ...b.keys()])) {
    const ra = a.get(row) || new Map(), rb = b.get(row) || new Map();
    const diff = {};
    for (const col of new Set([...ra.keys(), ...rb.keys()])) {
      const x = ra.get(col) || '', y = rb.get(col) || '';
      if (x !== y) diff[xlsx.colName(col)] = { before: await putText(x), after: await putText(y) };
    }
    if (!Object.keys(diff).length) continue;
    changed++;
    const get = (c) => (c ? String(ra.get(c) || '').trim() : '');
    const pid = get(cols.id), sku = get(cols.sku) || get(cols.parentSku), name = get(cols.name).slice(0, 200);
    const key = itemKey(pid, sku, row);
    const desc = diff[xlsx.colName(j.descCol)] || { before: await putText(String(ra.get(j.descCol) || '')), after: await putText(String(rb.get(j.descCol) || '')) };
    const beforeText = String(ra.get(j.descCol) || '');
    const urls = imageUrls(beforeText);
    urls.forEach((u) => imgs.add(u));
    const v = await locked(`${group}/${key}`, async () => {
      const ik = `asis/items/${group}/${key}.json`;
      const item = (await getJson(ik)) || { market, country: cc, key, pid, sku, name, versions: [] };
      Object.assign(item, { pid: pid || item.pid, sku: sku || item.sku, name: name || item.name });
      let ver = item.versions.find((x) => x.job === j.id && x.row === row);
      if (ver) { ver.after = desc.after; ver.cells = diff; ver.at = Date.now(); }   // 같은 작업 · 같은 행: 결과만 갱신
      else ver = item.versions.find((x) => x.before === desc.before && x.after === desc.after);   // 같은 내용이면 새로 만들지 않는다
      if (!ver) {
        ver = { v: item.versions.length + 1, before: desc.before, after: desc.after, cells: diff, row, sheet: j.sheet, col: xlsx.colName(j.descCol),
          job: j.id, upload: j.upload, fileName: manifest.fileName, uploadedAt: manifest.uploadedAt, at: Date.now(),
          images: urls.map((u) => ({ url: u, key: imgKey(u) })) };
        item.versions.push(ver);
      }
      await putJson(ik, item);
      return ver.v;
    });
    manifest.rows[row] = { key, v, pid, sku, name, images: urls.length, cells: Object.keys(diff) };
  }
  manifest.at = Date.now();
  manifest.changed = changed;
  await putJson(`asis/jobs/${j.id}.json`, manifest);
  // 이미지: 뒤에서 (동시 수 제한 · 실패는 메타에만 — 받기를 막지 않는다)
  const copying = Promise.all([...imgs].map(copyImage)).then((r) => {
    const failed = r.filter((x) => !x.ok).length;
    if (failed) console.warn(`[asis] ${j.id}: image copy failed ${failed}/${r.length}`);
    return r;
  });
  copies.set(j.id, copying);
  copying.finally(() => { if (copies.get(j.id) === copying) copies.delete(j.id); });
  return manifest;
}

// ── 원복용 엑셀 ──
async function versionOf(group, key, pick) {
  const item = await getJson(`asis/items/${group}/${safe(key)}.json`);
  if (!item || !item.versions.length) return null;
  const v = pick === 'first' ? item.versions[0] : pick === 'last' ? item.versions[item.versions.length - 1]
    : item.versions.find((x) => x.v === +pick) || null;
  return v && { item, v };
}
async function setBack(wb, sheetPath, row, col, text) {
  if (text === '') wb.clearCell(sheetPath, row, col); else wb.setCell(sheetPath, row, col, text);
}
/** 이 작업의 결과 엑셀 → 바뀐 칸을 되돌린 엑셀. to: 'job' 이 작업 직전 값 · 'first' 그 상품의 처음 원본 */
async function revertJob(j, to = 'job') {
  await pending.get(j.id);
  const man = await getJson(`asis/jobs/${j.id}.json`);
  if (!man) return { status: 404, error: 'no as-is record for this job — download the Excel first', code: 'no_record' };
  const result = await require('./bulk-jobs').deliver(j, undefined, { record: false });
  if (result.error) return result;
  const wb = await xlsx.load(result.bytes);
  let n = 0;
  for (const [row, r] of Object.entries(man.rows)) {
    const hit = await versionOf(man.group, r.key, 'first');
    const item = hit && hit.item;
    const mine = item && item.versions.find((x) => x.v === r.v);
    if (!mine) continue;
    for (const [col, c] of Object.entries(mine.cells)) {
      // 'first': 설명 칸은 처음 원본, 그 밖의 칸(SKU 등)은 이 작업 직전 값
      const h = to === 'first' && col === mine.col ? item.versions[0].before : c.before;
      await setBack(wb, man.sheet, +row, xlsx.colNo(col), await getText(h));
    }
    n++;
  }
  return { bytes: await wb.save(), n, name: String(man.fileName || man.outName || 'clia-bulk.xlsx').replace(/\.xlsx$/i, '') + ' (original).xlsx' };   // 올린 파일 이름 + (original)
}
/** 지금 마켓에서 받은 엑셀 → 기록이 있는 상품의 설명 칸을 되돌림 (to: 'first' · 'last'). 다른 칸 · 기록 없는 행은 그대로 */
async function revertFile(buf, { market, country, to = 'first' }) {
  const wb = await xlsx.load(buf);
  const a = analyzeLite(wb);
  const group = `${safe(market)}-${safe(country)}`;
  let n = 0; const missing = [];
  for (const [row, cells] of a.sheet.rows) {
    if (row <= a.headEnd) continue;
    const get = (c) => (c ? String(cells.get(c) || '').trim() : '');
    const pid = get(a.cols.id), sku = get(a.cols.sku) || get(a.cols.parentSku);
    if (a.cols.id ? !/^\d{3,}$/.test(pid) : !sku) continue;
    const hit = (await versionOf(group, itemKey(pid, sku, row), to)) || (pid && sku ? await versionOf(group, itemKey('', sku, row), to) : null);
    if (!hit) { missing.push(pid || sku); continue; }
    await setBack(wb, a.sheet.path, row, a.cols.desc, await getText(hit.v.before));
    n++;
  }
  return { bytes: n ? await wb.save() : null, n, missing: missing.length };
}
function analyzeLite(wb) {   // 업로드 분석에서 열 찾기만 (매칭은 하지 않는다)
  const { detect } = require('./bulk-routes');
  const best = wb.sheets.map((s) => ({ s, d: detect(s) })).sort((x, y) => (y.d.found.desc ? 1 : 0) - (x.d.found.desc ? 1 : 0) || (x.s.hidden ? 1 : 0) - (y.s.hidden ? 1 : 0))[0];
  if (!best || !best.d.found.desc) throw new Error('description column not found');
  const f = best.d.found;
  return { sheet: best.s, headEnd: best.d.headEnd, cols: { id: f.id, sku: f.sku, parentSku: f.parentSku, desc: f.desc } };
}

// ── 화면용 ──
async function imageSrc(url) {
  const meta = await getJson(`asis/img/${imgKey(url)}.json`);
  return meta && meta.ok ? { src: `/api/v1/asis/img/${imgKey(url)}`, copy: true } : { src: url, copy: false, err: meta ? meta.err || 'failed' : 'copying' };
}
async function view(group, key, v) {
  const item = await getJson(`asis/items/${group}/${safe(key)}.json`);
  if (!item) return null;
  const ver = item.versions.find((x) => x.v === +v) || item.versions[item.versions.length - 1];
  const side = async (h, copy) => Promise.all(blocks(await getText(h)).map(async (b) => (b.t === 'img' && copy ? { ...b, ...(await imageSrc(b.src)) } : b)));
  return { market: item.market, country: item.country, key: item.key, pid: item.pid, sku: item.sku, name: item.name,
    versions: item.versions.map((x) => ({ v: x.v, at: x.uploadedAt || x.at, job: x.job, fileName: x.fileName })), v: ver.v, at: ver.at, fileName: ver.fileName,
    before: await side(ver.before, true), after: await side(ver.after, false) };
}

const router = express.Router();
const jobOf = async (id) => { const j = await require('./bulk-jobs').getJob(id); return j && j.status === 'ready' ? j : null; };
//   GET /api/v1/asis/jobs/:job → 이 작업에서 남긴 행 목록
router.get('/api/v1/asis/jobs/:job', async (req, res) => {
  const j = await jobOf(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  await pending.get(j.id);
  let man = await getJson(`asis/jobs/${j.id}.json`);
  if (!man) {   // 받기 요청보다 먼저 왔을 때 (완료 화면이 받기와 거의 같이 연다): 내줄 수 있는 엑셀이면 지금 기록
    const d = await require('./bulk-jobs').deliver(j);
    if (!d.error) { await pending.get(j.id); man = await getJson(`asis/jobs/${j.id}.json`); }
  }
  if (!man) return res.status(404).json({ error: 'no as-is record yet', code: 'no_record' });
  const items = await Promise.all(Object.entries(man.rows).map(async ([row, r]) => {
    const it = await getJson(`asis/items/${man.group}/${r.key}.json`);
    return { row: +row, key: r.key, v: r.v, versions: it ? it.versions.length : 1, pid: r.pid, sku: r.sku, name: r.name, images: r.images };
  }));
  res.json({ job: j.id, group: man.group, fileName: man.fileName, at: man.at, rows: items.sort((x, y) => x.row - y.row) });
});
//   GET /api/v1/asis/item?group=&key=&v= → 변경 전 · 후 블록 (변경 전 이미지는 사본 주소)
router.get('/api/v1/asis/item', async (req, res) => {
  const v = await view(safe(req.query.group), String(req.query.key || ''), req.query.v);
  if (!v) return res.status(404).json({ error: 'not found' });
  res.json(v);
});
//   GET /api/v1/asis/img/:k → 이미지 사본
router.get('/api/v1/asis/img/:k', async (req, res) => {
  const k = String(req.params.k);
  if (!/^[0-9a-f]{40}$/.test(k)) return res.status(400).end();
  const meta = await getJson(`asis/img/${k}.json`);
  const buf = meta && meta.ok ? await get(`asis/img/${k}`) : null;
  if (!buf) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=31536000, immutable').type(meta.type || 'application/octet-stream').send(buf);
});
//   GET /api/v1/asis/jobs/:job/revert?to=job|first → 원복용 엑셀
router.get('/api/v1/asis/jobs/:job/revert', async (req, res) => {
  const j = await jobOf(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  const r = await revertJob(j, req.query.to === 'first' ? 'first' : 'job').catch((e) => ({ status: 500, error: e.message }));
  if (r.error) return res.status(r.status || 500).json(r);
  res.set('Content-Disposition', `attachment; filename="clia-original.xlsx"; filename*=UTF-8''${encodeURIComponent(r.name)}`);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(r.bytes);
});
//   POST /api/v1/asis/revert?market=&country=&to=first|last (본문 = 지금 마켓 엑셀) → 원복용 엑셀
router.post('/api/v1/asis/revert', express.raw({ type: () => true, limit: '40mb' }), async (req, res) => {
  const market = String(req.query.market || ''), country = String(req.query.country || '');
  if (!['shopee', 'lazada'].includes(market) || !/^[a-z]{2}$/.test(country)) return res.status(400).json({ error: 'market and country required' });
  try {
    const r = await revertFile(req.body, { market, country, to: req.query.to === 'last' ? 'last' : 'first' });
    if (!r.n) return res.status(404).json({ error: 'no row with an as-is record', missing: r.missing });
    res.set('X-Asis-Rows', String(r.n)).set('X-Asis-Missing', String(r.missing));
    res.set('Content-Disposition', 'attachment; filename="clia-original.xlsx"');
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(r.bytes);
  } catch (e) { res.status(400).json({ error: e.message }); }
});

module.exports = { router, record, settled, revertJob, revertFile, view, blocks, imageUrls, copyImage, hostOk, DIR, _getJson: getJson };
