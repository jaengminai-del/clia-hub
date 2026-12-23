/**
 * admin-models.js — 어드민 「제품 등록하기」의 LG 제품 목록 (2026-12-22, /admin/products/)
 *
 * LG Model Management 엑셀을 올리면 사이트(TH · SG …)마다 제품을 단계로 나눠 보여 주고, 신규 · 업데이트를 골라 크롤을 시작한다.
 *   NEW 콘텐츠를 만들 수 있는데 CLIA 에 없음 · UPDATE CLIA 에 있지만 그 뒤 LG 가 페이지를 다시 냄 · RUN 등록(크롤) 중 ·
 *   SAME 변경 없음 · HOLD 조건이 안 맞음 (이유 하나 이상)
 *
 * 판정 (CLIA v3 명세 S02 의 순서 그대로): SKU 없음 → SKU 겹침 → 판매 중 아님 → 스펙 미배정 → AEM 미발행 → PIM 스펙 미준비 →
 *   발행 시각 이상 → Model ID 교체 의심 → 발행 시각이 뒤로 감. 단계는 저장하지 않고 볼 때마다 계산한다 — 다른 화면에서 크롤해도 바로 맞는다.
 *   명세와 다른 점 하나: 명세는 '마지막으로 성공한 콘텐츠의 발행 시각'과 비교하는데 CLIA 에는 그 기록이 없다 →
 *   마지막으로 성공한 크롤 시각과 비교한다 (발행이 크롤보다 나중이면 UPDATE). 발행 시각의 시간대는 UTC 로 본다 (MODEL_AQ_TZ_HOURS 로 바꿈, LG 확인 전).
 * 올리기 규칙 (S01): 사이트마다 기준일이 있다. 예전 날짜 · 같은 날짜의 다른 내용은 받지 않는다. 같은 파일은 건너뛴다.
 *   파일에 없는 제품은 지우지 않는다. 빈 칸은 빈 값으로 덮어쓴다.
 *
 * 저장 (로컬 + 버킷 admin/models/): index.json (사이트 기준일 · 올린 기록) · site-<SITE>.json (지금 목록) · files/<sha256>.xlsx (올린 원본 — 47칸 이력)
 * 마켓 벌크 엑셀(Shopee · Lazada · TikTok Shop)과 연결: admin-markets.js — API 는 아래 /models/market…
 * API (관리자만. 올리기 · 보기는 업로드 토큰으로도 — tokenOk): GET /api/v1/admin/models · GET …/rows · POST …/preview (본문 = .xlsx) · POST …/apply · POST …/register · POST …/confirm
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const store = require('./crawl-store');
const roles = require('./auth/roles');
const imports = require('./admin-imports');
const mk = require('./admin-markets');
const lg = require('./admin-lg');

const DIR = process.env.MODELS_DIR || path.join(__dirname, 'media-cache', 'admin', 'models');
const MAX_MB = 30, PAGE = 50;
const DAY = 864e5;
const tzMs = () => (parseFloat(process.env.MODEL_AQ_TZ_HOURS) || 0) * 36e5;
const HOLD = ['SKU_MISSING', 'SKU_AMBIGUOUS', 'NOT_ACTIVE', 'SPEC_NOT_ASSIGNED', 'AEM_NOT_PUBLISHED', 'PIM_SPEC_NOT_READY', 'AQ_INVALID', 'SOURCE_REPLACEMENT_REVIEW', 'AQ_REGRESSION'];
const STAGES = ['NEW', 'UPDATE', 'RUN', 'HOLD', 'SAME'];
const parser = { parse: (buf) => require('./admin-models-parse').parse(buf) };   // 테스트가 바꿔 끼운다

// ── 저장 ──
const EMPTY = () => ({ sites: {}, uploads: [] });
let index = null;
const lists = new Map();   // SITE → { site, date, rows: { id: 행 } }
async function read(name) {
  const fp = path.join(DIR, name);
  if (fs.existsSync(fp)) return JSON.parse(fs.readFileSync(fp, 'utf8'));
  const b = await store.getBuffer('admin/models/' + name);
  if (!b) {   // getBuffer 는 오류도 null 이다 — 정말 없는지 확인한다 ('없음'으로 보고 빈 목록으로 덮어쓰지 않게)
    if (store.enabled() && [...(await store.listRemote('admin/models/')).keys()].some((k) => k.endsWith('admin/models/' + name))) throw new Error('bucket read failed: ' + name);
    return null;
  }
  fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(fp, b);
  return JSON.parse(b.toString('utf8'));
}
async function write(name, body, type = 'application/json') {   // 버킷이 먼저 — 실패하면 던지고 로컬도 그대로
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  await store.putBuffer('admin/models/' + name, buf, type);
  if (Buffer.isBuffer(body) && store.enabled()) return;   // 원본 엑셀은 버킷에만 (버킷이 없으면 로컬에)
  const fp = path.join(DIR, name);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp + '.tmp', buf); fs.renameSync(fp + '.tmp', fp);
}
async function getIndex() { return index || (index = (await read('index.json')) || EMPTY()); }
async function getList(site) {
  if (!lists.has(site)) { const l = await read(`site-${site}.json`); if (!l) return null; lists.set(site, l); }
  return lists.get(site);
}
let chain = Promise.resolve();
const serial = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

// ── 값 ──
const skuOf = (v) => { const s = String(v || '').trim().toUpperCase(); return ['', '-', '#N/A', 'N/A', 'NA', 'NULL'].includes(s) ? '' : s; };
/** 발행 시각 → ms (UTC). 글자 'YYYY-MM-DD hh:mm:ss' 또는 엑셀 날짜 숫자. 못 읽으면 0 */
function timeOf(v) {
  const s = String(v || '').trim();
  if (/^\d+(\.\d+)?$/.test(s)) { const n = +s; return n > 1 && n < 200000 ? Math.round((n - 25569) * DAY) - tzMs() : 0; }
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d))?(?:\.\d+)?)?\s*(Z|[+-]\d\d:?\d\d)?$/.exec(s);
  if (!m) return 0;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  if (new Date(t).getUTCDate() !== +m[3] || +(m[4] || 0) > 23) return 0;
  if (!m[7]) return t - tzMs();
  const o = /([+-])(\d\d):?(\d\d)/.exec(m[7]);
  return o ? t - (o[1] === '-' ? -1 : 1) * (+o[2] * 60 + +o[3]) * 6e4 : t;
}
/** 크롤할 수 있는 www.lg.com 주소 (상대 주소는 붙인다). 아니면 '' */
function urlOf(v) {
  const s = String(v || '').trim();
  if (!s || /[\s\\]/.test(s) || s.startsWith('//')) return '';
  try {
    const u = new URL(s, 'https://www.lg.com');
    if (u.origin !== 'https://www.lg.com' || u.username || u.password || (!/^https:/i.test(s) && s[0] !== '/')) return '';
    return u.pathname.split('/').filter(Boolean).length >= 3 ? u.origin + u.pathname : '';
  } catch (_) { return ''; }
}
/** 같은 제품이 여러 카테고리 주소에 있다 → 사이트 + 주소 끝 */
function pageKey(url) { try { const s = new URL(url).pathname.toLowerCase().split('/').filter(Boolean); return s.length > 1 ? s[0] + '/' + s[s.length - 1].replace(/\.html?$/, '') : ''; } catch (_) { return ''; } }
const corpOf = (site) => { const c = String(site).slice(0, 2).toLowerCase(); return roles.CORPS.includes(c) ? c : ''; };

// ── CLIA 상태: 크롤된 제품 · 돌고 있는 등록 ──
function cliaPages() {
  const m = new Map();
  for (const p of Object.values(require('./bulk-catalog').productIndex().products)) {
    const k = pageKey(p.url), o = m.get(k);
    if (k && (!o || p.crawled_at > o.crawled_at)) m.set(k, p);
  }
  return m;
}
function work() {
  const m = new Map();
  for (const j of [...imports._jobs.values()].sort((a, b) => a.createdAt - b.createdAt)) {
    const live = j.status === 'running' || j.status === 'paused';
    for (const r of j.rows) {
      const k = pageKey(r.url);
      if (!k) continue;
      if (live && (r.state === 'queued' || r.state === 'running')) m.set(k, { state: r.state, job: j.id });
      else if (r.state === 'failed') m.set(k, { state: 'failed', job: j.id, at: r.at || 0, code: r.code || '' });
      else if (r.state === 'added' || r.state === 'recrawled') m.delete(k);
    }
  }
  return m;
}

// ── 판정 ──
const end = (date) => Date.parse(date + 'T00:00:00Z') + DAY - tzMs();
function gates(r, dup) {
  const e = [], sku = skuOf(r.sku), aq = timeOf(r.aq);
  if (!sku) e.push('SKU_MISSING'); else if (dup.get(sku) > 1) e.push('SKU_AMBIGUOUS');
  if (r.st !== 'Active') e.push('NOT_ACTIVE');
  if (r.spec !== 'Assigned') e.push('SPEC_NOT_ASSIGNED');
  if (r.aem !== 'Y') e.push('AEM_NOT_PUBLISHED');
  if (!(r.pim === 'Y' || (r.pim === 'N' && (r.c1 === 'IT' || r.c2 === 'IT' || r.c2 === 'Computing')))) e.push('PIM_SPEC_NOT_READY');
  if (!aq || aq >= end(r.seen)) e.push('AQ_INVALID');
  if (r.repl && r.repl.length) e.push('SOURCE_REPLACEMENT_REVIEW');
  if (aq && r.okAq && aq < r.okAq) e.push('AQ_REGRESSION');
  return e;
}
function dupes(list) {
  const m = new Map();
  for (const r of Object.values(list.rows)) { const s = skuOf(r.sku); if (s) m.set(s, (m.get(s) || 0) + 1); }
  return m;
}
/** 사이트 목록 → 화면 행 [{ …, stage, reasons, url, page?, work? }] */
function judge(list, pages = cliaPages(), jobs = work()) {
  const dup = dupes(list);
  return Object.values(list.rows).map((r) => {
    const reasons = gates(r, dup), url = urlOf(r.url), k = url && pageKey(url), page = (k && pages.get(k)) || null, w = (k && jobs.get(k)) || null;
    let stage = reasons.length ? 'HOLD' : !page ? 'NEW' : timeOf(r.aq) > page.crawled_at * 1000 ? 'UPDATE' : 'SAME';
    const busy = w && w.state !== 'failed';
    if (busy && stage !== 'HOLD') stage = 'RUN';
    return { r, stage, reasons, url, page, work: busy || (w && !(page && page.crawled_at * 1000 > w.at)) ? w : null };
  });
}
const countOf = (rows) => { const c = { total: rows.length }; for (const s of STAGES) c[s] = 0; for (const x of rows) c[x.stage]++; return c; };

/** 새 파일의 한 사이트를 지금 목록에 합친다 (저장하지 않음) */
function merge(old, site, rows, date, pages = cliaPages()) {
  const next = { site, date, rows: { ...(old ? old.rows : {}) } }, prev = old ? old.rows : {};
  const bySku = new Map(), byPage = new Map(), add = (m, k, id) => { if (k) m.set(k, [...(m.get(k) || []), id]); };
  for (const [id, r] of Object.entries(prev)) { add(bySku, skuOf(r.sku), id); if (urlOf(r.url)) add(byPage, pageKey(urlOf(r.url)) + '|' + skuOf(r.model), id); }
  const stat = { added: 0, changed: 0 };
  for (const x of rows) {
    const { site: _, id, ...v } = x, was = prev[id], sku = skuOf(v.sku);
    const r = { ...v, id, seen: date };
    if (!was) stat.added++;
    else {
      const chg = ['sku', 'url', 'ean'].filter((k) => (was[k] || '') !== (v[k] || ''));
      if (chg.length) r.chg = chg;
      if (Object.keys({ ...was, ...v }).some((k) => !['id', 'seen', 'chg', 'okAq', 'repl', 'kept'].includes(k) && (was[k] || '') !== (v[k] || ''))) stat.changed++;
      if (was.kept) r.kept = was.kept;
      // 마지막으로 콘텐츠에 반영된 발행 시각
      const page = pages.get(pageKey(urlOf(was.url))), aq = timeOf(was.aq);
      const ok = Math.max(was.okAq || 0, page && aq && page.crawled_at * 1000 >= aq ? aq : 0);
      if (ok) r.okAq = ok;
    }
    // 같은 SKU · 같은 페이지가 다른 Model ID 로 옮겨 온 듯하면 사람이 확인할 때까지 보류
    const repl = new Set((was && was.repl) || []);
    if (sku && (!was || skuOf(was.sku) !== sku)) for (const q of bySku.get(sku) || []) if (q !== id) repl.add(q);
    const pk = urlOf(v.url) && pageKey(urlOf(v.url));
    if (!was && pk && pages.has(pk)) for (const q of byPage.get(pk + '|' + skuOf(v.model)) || []) if (q !== id) repl.add(q);
    if (repl.size) r.repl = [...repl];
    next.rows[id] = r;
  }
  return { next, stat };
}

// ── API ──
const { admin } = require('./auth/routes');
// 업로드 토큰 (x-models-token): 서버에는 해시(MODELS_UPLOAD_TOKEN_SHA256)만 둔다. 파일 올리기와 보기만 — 등록(크롤) · 확인 · 마켓 연결은 관리자 계정만
const TOKEN_API = new Set(['POST /preview', 'POST /apply', 'POST /market/preview', 'POST /market/apply', 'GET ', 'GET /rows', 'GET /market/rows'].map((x) => x.replace(' ', ' /api/v1/admin/models')));
/** 이 요청을 업로드 토큰으로 받아도 되는지 (auth/guard.js 도 쓴다) */
function tokenOk(req) {
  const want = String(process.env.MODELS_UPLOAD_TOKEN_SHA256 || '').trim().toLowerCase(), got = String(req.get('x-models-token') || '');
  if (!/^[0-9a-f]{64}$/.test(want) || !got || !TOKEN_API.has(`${req.method} ${req.path}`)) return false;
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(got).digest(), Buffer.from(want, 'hex'));
}
const uploader = (req, res, next) => { if (!tokenOk(req)) return admin(req, res, next); req.admin = { id: 'token:models', name: 'Upload token' }; next(); };
const router = express.Router();
const json = express.json({ limit: '1mb' });
const rawBody = express.raw({ type: () => true, limit: MAX_MB + 'mb' });
const raw = (req, res, next) => rawBody(req, res, (e) => (e ? res.status(e.status === 413 ? 413 : 400).json({ code: e.status === 413 ? 'too_big' : 'no_file', max: MAX_MB }) : next()));
const bad = (res, code, status = 400, extra = {}) => res.status(status).json({ code, ...extra });
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error('[models]', e.message); if (!res.headersSent) bad(res, 'fail', 500); });
// 재배포 직후 제품 목록을 받는 동안에는 모두 「신규」로 보인다 → 기다리라고 답한다
const ready = async (res) => ((await store.whenPulled(5000)) ? true : (bad(res, 'warming_up', 503), false));
const day = (s) => (/^\d{4}-\d\d-\d\d$/.test(String(s || '')) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s ? s : '');
let pending = null;   // 확인만 한 파일 하나 { token, by, at, … } — 메모리를 많이 써서 마지막 것만 30분

/** 사이트를 이 날짜로 올릴 수 있는지: '' · same (같은 파일) · stale (더 새 목록이 있음) · revision (같은 날짜의 다른 내용) */
function blockOf(idx, site, date, sha) {
  const s = idx.sites[site];
  return !s ? '' : s.sha === sha ? 'same' : date < s.date ? 'stale' : date === s.date ? 'revision' : '';
}
router.post('/api/v1/admin/models/preview', uploader, raw, wrap(async (req, res) => {
  const buf = req.body, date = day(req.query.date);
  if (!Buffer.isBuffer(buf) || !buf.length) return bad(res, 'no_file');
  if (!date || Date.parse(date) > Date.now() + DAY) return bad(res, 'bad_date');
  if (!(await ready(res))) return;
  let p;
  try { p = await parser.parse(buf); } catch (e) { return bad(res, e.code || 'not_xlsx', 400, e.extra || {}); }
  const idx = await getIndex(), sha = crypto.createHash('sha256').update(buf).digest('hex'), pages = cliaPages(), jobs = work(), by = new Map();
  for (const r of p.rows) { if (!by.has(r.site)) by.set(r.site, []); by.get(r.site).push(r); }
  const sites = [];
  for (const [site, rows] of by) {
    const block = blockOf(idx, site, date, sha), o = { site, corp: corpOf(site), rows: rows.length, block, was: (idx.sites[site] || {}).date || '' };
    if (!block) { const { next, stat } = merge(await getList(site), site, rows, date, pages); Object.assign(o, stat, { counts: countOf(judge(next, pages, jobs)) }); }
    sites.push(o);
  }
  pending = { token: crypto.randomBytes(12).toString('hex'), by: req.admin.id, at: Date.now(), file: String(req.query.file || '').slice(0, 120), date, sha, buf, bySite: by };
  const mine = pending; setTimeout(() => { if (pending === mine) pending = null; }, 30 * 60 * 1000).unref();
  res.json({ token: pending.token, file: pending.file, date, total: p.rows.length, sites: sortSites(sites) });
}));
router.post('/api/v1/admin/models/apply', uploader, json, wrap(async (req, res) => {
  const p = pending;
  if (!p || p.by !== req.admin.id || p.token !== String((req.body || {}).token || '')) return bad(res, 'preview_expired', 410);
  if (!(await ready(res))) return;
  await serial(async () => {
    const idx = await getIndex(), ok = [...p.bySite.keys()].filter((s) => !blockOf(idx, s, p.date, p.sha));   // 확인한 뒤 다른 사람이 올렸을 수 있다
    if (!ok.length) return bad(res, 'nothing_to_apply', 409);
    await write(`files/${p.sha}.xlsx`, p.buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const next = { ...idx, sites: { ...idx.sites } }, made = [], done = {};
    for (const site of ok) {
      const m = merge(await getList(site), site, p.bySite.get(site), p.date);
      made.push(m.next); done[site] = { rows: p.bySite.get(site).length, ...m.stat };
      next.sites[site] = { date: p.date, sha: p.sha, at: Date.now() };
    }
    for (const l of made) { await write(`site-${l.site}.json`, l); lists.set(l.site, l); }
    next.uploads = [{ kind: 'pim', at: Date.now(), by: req.admin.name || req.admin.email, file: p.file, date: p.date, sha: p.sha, sites: done }, ...idx.uploads].slice(0, 200);
    await write('index.json', next); index = next;
    if (pending === p) pending = null;
    console.log(`[models] ${p.file} (${p.date}): ${ok.join(' · ')}`);
    res.json({ ok: true, sites: ok });
    lg.kick();   // 새 제품의 LG.com 정보를 뒤에서 가져온다
  });
}));

const sortSites = (a) => a.sort((x, y) => (corpOf(y.site) ? 1 : 0) - (corpOf(x.site) ? 1 : 0) || (corpOf(x.site) ? roles.CORPS.indexOf(corpOf(x.site)) - roles.CORPS.indexOf(corpOf(y.site)) : 0) || x.site.localeCompare(y.site));
router.get('/api/v1/admin/models', uploader, wrap(async (req, res) => {
  if (!(await ready(res))) return;
  const idx = await getIndex();
  res.json({ sites: sortSites(Object.entries(idx.sites).map(([site, s]) => ({ site, corp: corpOf(site), date: s.date, at: s.at }))),
    markets: idx.markets || {}, uploads: idx.uploads.map(({ sha, ...u }) => u), max: imports.MAX_ROWS, sec: imports.secPer() });
}));

const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9\u0E00-\u0E7F\uAC00-\uD7A3]/g, '');
// 거르기: 같은 필터 안에서는 하나라도, 필터끼리는 모두 맞는 것. '-' 는 빈 값 (카테고리 없음 · 연결된 마켓 없음)
/** 이 제품의 LG.com 페이지 (admin-lg.js): OK SKU 가 같음 · DIFF SKU 가 다름 · NOSKU 페이지에 SKU 가 없음 · NONE 페이지나 주소가 없음 · WAIT 아직 확인 전 */
function lgOf(x) {
  if (!x.url) return 'NONE';
  if (!x.lg || !lg.known(x.lg)) return 'WAIT';
  if (x.lg.none) return 'NONE';
  return x.lg.nosku ? 'NOSKU' : skuOf(x.lg.sku) === skuOf(x.r.sku) ? 'OK' : 'DIFF';
}
/** PIM · LG.com · 마켓이 SKU 로 이어졌는지 — on = 제품 → 마켓 상품들 (linked) */
function linkOf(x, on) {
  const a = on.get(x.r.id) || [], p = lgOf(x);
  if (a.some((l) => l.status !== 'MATCHED') || p === 'DIFF' || p === 'NOSKU') return 'REVIEW';
  if (p === 'WAIT') return 'WAIT';
  return a.length ? (p === 'OK' ? 'ALL' : 'NO_LG') : p === 'OK' ? 'NO_MARKET' : 'PIM_ONLY';
}
const FILTERS = { stage: (x) => [x.stage], reason: (x) => (x.stage === 'HOLD' ? [x.reasons[0]] : []), cat: (x) => [x.r.c2 || '-'],
  on: (x, on) => { const a = on.get(x.r.id) || []; return a.length ? a.map((l) => l.channel) : ['-']; }, link: (x, on) => [linkOf(x, on)] };
const LINKS = { status: (x) => [x.status], channel: (x) => [x.channel] };
const list1 = (v) => (Array.isArray(v) ? v : v ? [v] : []).slice(0, 50).map(String);
const asked = (keys, get) => Object.fromEntries(Object.keys(keys).map((k) => [k, list1(get(k))]));
const query = (req) => { const p = new URL(req.url, 'http://x').searchParams; return (k) => p.getAll(k).filter(Boolean); };
const fits = (keys, f, x, on, skip) => Object.keys(keys).every((k) => k === skip || !(f[k] || []).length || keys[k](x, on).some((v) => f[k].includes(v)));
/** 화면의 한 줄 = 판매 모델 하나 (사은품 · 묶음은 SKU 만 다르다). 모델이 없으면 그 제품 하나 */
const modelKey = (x) => (x.stage !== 'LOST' && skuOf(x.r.model)) || '|' + x.r.id;
/** 모델마다 [대표, 나머지…]. 대표: 등록할 수 있는 것 → CLIA 에 있는 것 → 마켓에 있는 것 → 앞에 온(최근 발행) 것 */
function byModel(rows, site, on) {
  const m = new Map(), rank = (x) => (canRun(x, site) || x.stage === 'RUN' ? 0 : x.stage === 'SAME' ? 1 : x.page ? 2 : on.has(x.r.id) ? 3 : 4);
  for (const x of rows) { const k = modelKey(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return [...m.values()].map((a) => a.sort((x, y) => rank(x) - rank(y)));
}
// 칸 머리글로 정렬 (sort=칸 · dir=desc): 보이는 대표 SKU 의 값으로. 정해진 순서가 있으면 그 순서, 없으면 글자 순. 빈 값은 어느 쪽이든 맨 뒤
const at = (order, v) => { const i = order.indexOf(v); return i < 0 ? '' : i; };
const saleOf = (x, on, ch) => { const a = (on.get(x.r.id) || []).filter((l) => l.channel === ch); return !a.length ? (x.stage === 'LOST' ? '' : 4) : a.some((l) => l.status === 'REVIEW') ? 3 : a.some((l) => l.live) ? 0 : a.some((l) => l.live === null) ? 1 : 2; };
const SORTS = { sku: (x) => skuOf(x.r.sku) || x.r.model, c1: (x) => x.r.c1, st: (x) => x.r.st, spec: (x) => x.r.spec, pim: (x) => at(['Y', 'N'], x.r.pim), aem: (x) => at(['Y', 'N'], x.r.aem), aq: (x) => timeOf(x.r.aq) || '',
  pdp: (x) => (x.stage === 'LOST' ? '' : at(['OK', 'DIFF', 'NOSKU', 'NONE', 'WAIT'], lgOf(x))), res: (x) => at(['UPDATE', 'NEW', 'RUN', 'SAME', 'HOLD', 'LOST'], x.stage),
  ...Object.fromEntries(mk.CHANNELS.map((ch) => [ch, (x, on) => saleOf(x, on, ch)])) };
/** 모델 묶음을 정렬한다. 값이 같으면 원래 순서(최근 발행 먼저) 그대로 */
function sorted(groups, key, desc, on) {
  if (!Object.hasOwn(SORTS, key)) return groups;
  const a = groups.map((g) => ({ g, v: SORTS[key](g[0], on) ?? '' }));
  a.sort((x, y) => (x.v === '') - (y.v === '') || (desc ? -1 : 1) * (typeof x.v === 'number' && typeof y.v === 'number' ? x.v - y.v : String(x.v).localeCompare(String(y.v), 'en', { numeric: true })));
  return a.map((x) => x.g);
}
/** 필터마다 값별 모델 수: 다른 필터와 검색을 적용한 뒤의 수 — 그 값을 고르면 몇 줄이 나오는지 */
function facets(keys, rows, f, on) {
  const out = {};
  for (const k of Object.keys(keys)) {
    const n = {};
    for (const x of rows) if (fits(keys, f, x, on, k)) for (const v of keys[k](x, on)) (n[v] = n[v] || new Set()).add(x.r ? modelKey(x) : x);
    out[k] = Object.fromEntries(Object.entries(n).map(([v, a]) => [v, a.size]));
  }
  return out;
}
function search(rows, q, on) {
  const k = norm(q);
  return rows.filter((x) => (!k || [x.r.id, x.r.sku, x.r.model, x.r.name, x.r.ean, ...(on.get(x.r.id) || []).flatMap((l) => [l.pid, l.sku, l.name])].some((v) => norm(v).includes(k))));
}
const siteOf = (v) => (/^[A-Z]{2}(_[A-Z]{2})?$/.test(String(v || '')) ? String(v) : '');
const canRun = (x, site) => (x.stage === 'NEW' || x.stage === 'UPDATE') && !!corpOf(site) && !!x.url && !imports.urlProblem(x.url);
router.get('/api/v1/admin/models/rows', uploader, wrap(async (req, res) => {
  if (!(await ready(res))) return;
  const site = siteOf(req.query.site), list = site && (await getList(site));
  if (!list) return bad(res, 'not_found', 404);
  const { on, lost } = await linked(site, list), f = asked(FILTERS, query(req)), state = await lg.getState(site);
  const judged = withLg(judge(list), state);
  const all = [...judged, ...lost.map((l) => ({ r: { id: l.channel + '|' + l.key, sku: l.sku || l.pid, name: l.name }, stage: 'LOST', reasons: [], url: '' }))];   // LOST: 맞는 LG 제품이 없는 마켓 상품
  const found = search(all, req.query.q, on), hit = found.filter((x) => fits(FILTERS, f, x, on));
  hit.sort((a, b) => (a.stage === 'LOST') - (b.stage === 'LOST') || timeOf(b.r.aq) - timeOf(a.r.aq) || String(a.r.sku).localeCompare(String(b.r.sku)));
  const groups = sorted(byModel(hit, site, on), String(req.query.sort || ''), req.query.dir === 'desc', on);
  const pages = Math.max(1, Math.ceil(groups.length / PAGE)), page = Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1));
  const show = (x) => ({ id: x.r.id, site, c1: x.r.c1 || '', st: x.r.st || '', spec: x.r.spec || '', aem: x.r.aem || '', pim: x.r.pim || '', sku: x.r.sku || '', model: x.r.model || '', name: x.r.name || '', cat: [x.r.c2, x.r.c3].filter(Boolean).join(' · '), ean: x.r.ean || '', url: x.url,
    stage: x.stage, reasons: x.reasons, repl: x.r.repl || [], chg: x.r.chg || [], gone: x.r.seen < list.date, aq: timeOf(x.r.aq), crawled: x.page ? Math.round(x.page.crawled_at * 1000) : 0, run: canRun(x, site), work: x.work,
    link: linkOf(x, on), lg: x.stage === 'LOST' ? null : { is: lgOf(x), ...(x.lg || {}) }, mk: on.get(x.r.id) || [] });
  res.json({ site, corp: corpOf(site), date: list.date, lg: lg.progress(site), counts: countOf(judged), facets: facets(FILTERS, found, f, on), found: groups.length, skus: hit.length, runnable: hit.filter((x) => canRun(x, site)).length, page, pages,
    rows: groups.slice((page - 1) * PAGE, page * PAGE).map(([x, ...more]) => ({ ...show(x), more: more.map(show) })) });
}));
router.post('/api/v1/admin/models/register', admin, json, wrap(async (req, res) => {
  if (!(await ready(res))) return;
  const b = req.body || {}, site = siteOf(b.site), list = site && (await getList(site));
  if (!list) return bad(res, 'not_found', 404);
  if (!corpOf(site)) return bad(res, 'not_clia_corp');
  const ids = Array.isArray(b.ids) ? new Set(b.ids.map(String)) : null;
  const f = asked(FILTERS, (k) => b[k]), { on } = await linked(site, list);
  if (!ids && (!f.stage.length || f.stage.some((s) => s !== 'NEW' && s !== 'UPDATE'))) return bad(res, 'nothing_to_run');   // 모두 등록은 NEW · UPDATE 만 골랐을 때
  // 고른 뒤에 단계가 바뀌었을 수 있다 → 지금 단계로 다시 거른다
  const seen = new Set(), ok = search(withLg(judge(list), await lg.getState(site)), ids ? '' : b.q, on).filter((x) => (ids ? ids.has(x.r.id) : fits(FILTERS, f, x, on)) && canRun(x, site) && !seen.has(pageKey(x.url)) && seen.add(pageKey(x.url)));
  if (!ok.length) return bad(res, 'nothing_to_run', 409);
  const rows = ok.slice(0, imports.MAX_ROWS);
  // 업데이트는 이미 CLIA 에 있는 주소로 다시 크롤한다 (카테고리 주소만 다른 같은 제품을 하나 더 만들지 않게)
  const j = await imports.start({ req, file: `${site} · ${list.date}`, existing: 'recrawl', notify: b.notify !== false,
    rows: rows.map((x, i) => ({ row: i + 1, model: x.r.sku || x.r.model || '', url: x.page ? x.page.url : x.url, force: x.stage === 'UPDATE' })) });
  res.json({ id: j.id, rows: rows.length, left: ok.length - rows.length });
}));
/** Model ID 교체 의심을 사람이 확인함 → 보류를 푼다 */
router.post('/api/v1/admin/models/confirm', admin, json, wrap(async (req, res) => {
  const b = req.body || {}, site = siteOf(b.site);
  await serial(async () => {
    const list = site && (await getList(site)), r = list && Object.hasOwn(list.rows, String(b.id)) ? list.rows[String(b.id)] : null;
    if (!r || !r.repl) return bad(res, 'not_found', 404);
    const { repl, ...rest } = r, next = { ...list, rows: { ...list.rows, [r.id]: { ...rest, kept: { was: repl, by: req.admin.name || req.admin.email, at: Date.now() } } } };
    await write(`site-${site}.json`, next); lists.set(site, next);
    res.json({ ok: true });
  });
}));

// ── 마켓 벌크 엑셀 (admin-markets.js) ──
const marketName = (site, ch) => `market-${site}-${ch}.json`;
async function getMarket(site, ch) {
  const k = site + '|' + ch;
  if (!lists.has(k)) { const l = await read(marketName(site, ch)); if (!l) return null; lists.set(k, l); }
  return lists.get(k);
}
/** 한 나라의 마켓 상품 모두 [{ channel, key, m, status, why, ids }] */
async function marketRows(site, list) {
  const ix = mk.indexOf(list, skuOf), out = [];
  for (const channel of mk.CHANNELS) {
    const l = await getMarket(site, channel);
    if (l) for (const [key, m] of Object.entries(l.rows)) out.push({ channel, key, m, ...mk.match(m, ix, skuOf) });
  }
  return out;
}
const listing = (x, list) => ({ channel: x.channel, key: x.key, pid: x.m.pid, vid: x.m.vid, sku: x.m.sku, name: x.m.name, live: mk.liveOf(x.m), date: x.m.seen,
  status: x.status, why: x.why, lg: x.ids.slice(0, 20).map((id) => ({ id, sku: list.rows[id].sku || '', name: list.rows[id].name || '' })), by: x.why === 'CONFIRMED' ? x.m.link.by : '' });
const withLg = (rows, state) => rows.map((x) => ({ ...x, lg: (x.url && state.rows[pageKey(x.url)]) || null }));
/** on: 제품(Model ID) → 그 제품의 마켓 상품들 (확인 필요한 것은 후보마다) · lost: 맞는 LG 제품이 없는 마켓 상품 */
async function linked(site, list) {
  const on = new Map(), lost = [];
  for (const x of await marketRows(site, list)) {
    const l = listing(x, list), ids = x.ids.length ? x.ids : [l.channel + '|' + l.key];
    if (!x.ids.length) lost.push(l);
    for (const id of ids) { if (!on.has(id)) on.set(id, []); on.get(id).push(l); }
  }
  return { on, lost };
}
const waiting = new Map();   // 확인만 한 마켓 파일: token → … (30분, 최대 20개)
router.post('/api/v1/admin/models/market/preview', uploader, raw, wrap(async (req, res) => {
  const buf = req.body, date = day(req.query.date), site = siteOf(req.query.site), file = String(req.query.file || '').slice(0, 120);
  if (!Buffer.isBuffer(buf) || !buf.length) return bad(res, 'no_file');
  if (!date || Date.parse(date) > Date.now() + DAY) return bad(res, 'bad_date');
  if (!(await ready(res))) return;
  const list = site && (await getList(site));
  if (!list) return bad(res, 'no_list', 409);
  let p;
  try { p = await mk.parse(buf, file); } catch (e) { if (!e.code) console.warn('[models] market', e.message); return bad(res, e.code || 'not_market'); }
  const sha = crypto.createHash('sha256').update(buf).digest('hex'), old = await getMarket(site, p.channel), block = mk.blockOf(old, date, sha), prev = old ? old.rows : {};
  const count = (l) => { const ix = mk.indexOf(l, skuOf); return p.rows.map((r) => mk.match({ ...r, link: (prev[r.key] || {}).link }, ix, skuOf)); };
  // 다른 나라 파일을 고른 것 같으면 알린다: SKU 가 똑같은 상품이 다른 나라 목록에 더 많다
  const same = (l) => { const ix = mk.indexOf(l, skuOf); return p.rows.filter((r) => ix.sku.has(skuOf(r.sku))).length; };
  let other = '', best = same(list);
  for (const s of Object.keys((await getIndex()).sites)) if (s !== site) { const n = same(await getList(s)); if (n > best) { best = n; other = s; } }
  for (const [t, w] of waiting) if (Date.now() - w.at > 30 * 60 * 1000 || waiting.size >= 20) waiting.delete(t);
  const token = crypto.randomBytes(12).toString('hex');
  if (!block) waiting.set(token, { by: req.admin.id, at: Date.now(), site, date, file, sha, p, buf });
  res.json({ token: block ? '' : token, file, site, channel: p.channel, rows: p.rows.length, dup: p.dup, block, was: old ? old.date : '', other, added: p.rows.filter((r) => !prev[r.key]).length, counts: mk.countOf(count(list)) });
}));
router.post('/api/v1/admin/models/market/apply', uploader, json, wrap(async (req, res) => {
  const tokens = [...new Set(Array.isArray((req.body || {}).tokens) ? req.body.tokens.map(String) : [])], ws = tokens.map((t) => waiting.get(t));
  if (!ws.length || ws.some((w) => !w || w.by !== req.admin.id)) return bad(res, 'preview_expired', 410);
  if (!(await ready(res))) return;
  await serial(async () => {
    const made = new Map(), ups = [];
    for (const w of ws) {
      const k = w.site + '|' + w.p.channel, old = made.get(k) || (await getMarket(w.site, w.p.channel));
      if (mk.blockOf(old, w.date, w.sha)) continue;   // 확인한 뒤 다른 사람이 올렸거나, 같은 파일을 두 번 고름
      await write(`files/${w.sha}.xlsx`, w.buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      made.set(k, mk.merge(old, w.site, w.p, w.date, w.file, w.sha));
      ups.unshift({ kind: w.p.channel, at: Date.now(), by: req.admin.name || req.admin.email, file: w.file, date: w.date, sha: w.sha, sites: { [w.site]: { rows: w.p.rows.length } } });
    }
    if (!ups.length) return bad(res, 'nothing_to_apply', 409);
    const idx = await getIndex(), markets = { ...(idx.markets || {}) };
    for (const [k, l] of made) { await write(marketName(l.site, l.channel), l); lists.set(k, l); markets[l.site] = { ...(markets[l.site] || {}), [l.channel]: { date: l.date, rows: Object.keys(l.rows).length } }; }
    const next = { ...idx, markets, uploads: [...ups, ...idx.uploads].slice(0, 200) };
    await write('index.json', next); index = next;
    for (const t of tokens) waiting.delete(t);
    res.json({ ok: true, files: ups.length });
  });
}));
router.get('/api/v1/admin/models/market/rows', uploader, wrap(async (req, res) => {
  if (!(await ready(res))) return;
  const site = siteOf(req.query.site), list = site && (await getList(site));
  if (!list) return bad(res, 'not_found', 404);
  const f = asked(LINKS, query(req)), q = norm(req.query.q), all = await marketRows(site, list);
  const found = all.filter((x) => !q || [x.m.pid, x.m.sku, x.m.name].some((v) => norm(v).includes(q))), hit = found.filter((x) => fits(LINKS, f, x));
  const pages = Math.max(1, Math.ceil(hit.length / PAGE)), page = Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1));
  res.json({ site, counts: mk.countOf(all), facets: facets(LINKS, found, f), found: hit.length, page, pages,
    rows: hit.slice((page - 1) * PAGE, page * PAGE).map((x) => listing(x, list)) });
}));
/** 사람이 연결을 확인함: items [{ channel, key, id }] — id 가 없으면 확인을 취소. 지금 후보인 제품만 */
router.post('/api/v1/admin/models/market/link', admin, json, wrap(async (req, res) => {
  const b = req.body || {}, site = siteOf(b.site), items = Array.isArray(b.items) ? b.items.slice(0, 1000) : [];
  await serial(async () => {
    const list = site && (await getList(site));
    if (!list || !items.length) return bad(res, 'not_found', 404);
    const now = new Map((await marketRows(site, list)).map((x) => [x.channel + '|' + x.key, x])), touched = new Map(); let n = 0;
    for (const it of items) {
      const x = it && now.get(it.channel + '|' + it.key);
      if (!x || (it.id ? !skuOf(x.m.sku) || !x.ids.includes(String(it.id)) : !x.m.link)) continue;
      if (!touched.has(x.channel)) { const l = await getMarket(site, x.channel); touched.set(x.channel, { ...l, rows: { ...l.rows } }); }
      const { link, ...m } = x.m;
      touched.get(x.channel).rows[x.key] = it.id ? { ...m, link: { id: String(it.id), sku: skuOf(m.sku), by: req.admin.name || req.admin.email, at: Date.now() } } : m;
      n++;
    }
    if (!n) return bad(res, 'link_changed', 409);
    for (const [ch, l] of touched) { await write(marketName(site, ch), l); lists.set(site + '|' + ch, l); }
    res.json({ ok: true, linked: n });
  });
}));

lg.init({ read, write, getList, urlOf, pageKey, timeOf });
module.exports = { router, tokenOk, judge, merge, timeOf, urlOf, pageKey, countOf, HOLD, STAGES, _parser: parser, _reset: () => { index = null; lists.clear(); pending = null; waiting.clear(); lg._reset(); } };
