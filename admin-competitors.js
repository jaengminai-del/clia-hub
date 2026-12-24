/**
 * admin-competitors.js — 어드민 「경쟁사 콘텐츠 (Competitor content)」 (2026-12-10, /admin/competitors/)
 *
 * 3P 마켓(Lazada · Shopee · eBay …)의 경쟁사 PDP 캡처를 모아 보는 화면의 저장 · API. 캡처는 Aside 가 매주 루틴으로 올린다.
 * 데이터 · 이미지는 GitHub 에 넣지 않는다 (공개 레포 · 경쟁사 이미지) — 레일웨이 버킷(clia-data)의 competitors/ 아래 + 로컬 사본.
 *   버킷 키 (로컬은 COMPETITORS_DIR, 기본 media-cache/competitors/ 아래 같은 경로 — 정적 파일로 내보내지 않는 폴더):
 *     competitors/items/<id>.json          제품 하나 (아래 스키마, bu · group 은 category 로 서버가 다시 채운다)
 *     competitors/images/<id>/<name>.jpg   큰 이미지 (JPEG, 가로 기준 — 아래 KINDS)
 *     competitors/thumbs/<id>/<name>.jpg   썸네일 (JPEG, 가로 기준 — 아래 KINDS)
 *     competitors/videos/<id>/<name>.mp4   갤러리 영상 (원본 그대로)
 *     competitors/dims/<id>.json           이미지마다 썸네일 · 큰 이미지 가로 · 세로 (화면이 불러오기 전에 칸 모양을 안다)
 *   이미지 크기 (2026-12-10 장혁님): 원본 비율 그대로 가로 기준으로 줄이고 절대 키우지 않는다 (원본이 작으면 원본 크기).
 *     PDP 이미지(갤러리 · 설명)   썸네일 가로 360 · 큰 이미지 가로 1200 이하 (2x 화면에서 칸 180px 까지 선명)
 *     샵인샵 모듈                 썸네일 가로 960 · 큰 이미지 가로 1600 이하
 *     전체 화면 캡처              썸네일 가로 1080 · 큰 이미지 가로 1440 이하 (예전 640 썸네일은 POST …/thumbs/rebuild 로 다시)
 *     JPEG 품질 썸네일 84 · 큰 이미지 86. 종류는 ?kind=pdp|module|screen, 없으면 이름으로 (m01… = 모듈, f01… · full… · top · desc = 전체 화면, 그 밖 = PDP)
 *   item 종류: PDP (gallery[], description.images[]) · 샵인샵 page_type:"store" (modules[], screens.full[]) — 이미지마다 { pos, file, type, label, link, module_kind }
 *     competitors/insights.json            BU 별 인사이트 카드 { ALL:[{t,b,lg,ev:[id…]}], MS:[…], IT:[…], HS:[…], ES:[…] }
 *       issue (이번 호, 선택): { vol, from, to, updated, headline, top3:[{bu, idx}], lead:{t, bars:[{label, value, lg}], unit, src, use}, teardown:{item, pins:[{pos, note}], lg:[…]}, method }
 *       카드 주간 필드: adoption{n,m,lg_n,lg_m}, confidence strong|medium|weak, verdict adopt|adapt|avoid|watch, actions:[{role marketing|content, text, due}], valid_until
 *       카드 필드 (모두 선택): t, brand, cc, bu, position, leads:[price|feature|lifestyle|benefit], change, strategy, lg, todo, b, ev, src:[{title, url(http/https만), date}]
 *     competitors/patterns.json            반복 콘텐츠 묶음 (아래 patterns)
 *   비공개: 버킷 객체는 ACL 없이(비공개) 올리고, 브라우저에는 버킷 주소 · presigned URL 을 내보내지 않는다 — 이미지도 서버가 관리자 확인 뒤 보낸다.
 *   응답은 no-store (이미지만 private, max-age=86400 — 공유 캐시 금지). 로그에 제품 id · 이름 · 내용을 남기지 않는다.
 *   버킷 변수가 없으면(로컬 개발) 로컬에만.
 *
 * API — 전부 관리자 전용 (이미지 GET 포함):
 *   GET    /api/v1/admin/competitors/items                       화면용 가벼운 목록 { generated, count, items:[…] }
 *   GET    /api/v1/admin/competitors/items/:id                   원본 JSON 그대로
 *   PUT    /api/v1/admin/competitors/items/:id                   JSON 저장 (같은 id 면 덮어쓰기 · 멱등)
 *   DELETE /api/v1/admin/competitors/items/:id                   JSON + 이미지 · 썸네일 모두 지우기 (없어도 200)
 *   PUT    /api/v1/admin/competitors/items/:id/images/:name      이미지 바이트(jpg · png · webp) → 큰 이미지 + 썸네일 (Pillow 일꾼, slice-preview.js)
 *   GET    /api/v1/admin/competitors/items/:id/images/:name?size=thumb|full
 *   GET    /api/v1/admin/competitors/insights · PUT (같은 형식, 통째로 바꾼다)
 *   GET    /api/v1/admin/competitors/patterns · PUT  반복 콘텐츠 묶음 (Aside 가 계산해 올린다, 통째로 바꾼다)
 *   PUT    /api/v1/admin/competitors/items/:id/videos/:name   갤러리 영상 mp4 (원본 그대로, 최대 50MB) → videos/<id>/<name>.mp4 · GET 같은 경로 (관리자만, Range 206)
 *   POST   /api/v1/admin/competitors/thumbs/rebuild?kind=screen  저장된 큰 이미지에서 썸네일 다시 만들기 (다시 올리지 않고, 이미 그 크기면 건너뜀)
 *            [{ level:'image'|'layout', area:'g'|'d'|'s', t:type, l:label, brands:[…], mks:['lazada-th'], pdp:N, n:N, scope:'brand|brand-multi|platform|cross', lg:bool, dates:[…],
 *               mem:[{ id, w:'g'|'d'|'s'|'f', k:index, pos }] }]   (w: 갤러리 · 설명 · 샵인샵 모듈 · 전체 화면)
 *   GET    /api/v1/admin/competitors/proposals · PUT (통째로 바꾼다)  LG 갤러리 제안 (2026-12-24, 화면 admin/competitors/gallery.js) → competitors/proposals.json. 모양은 normProposals
 *     제안 이미지는 위 이미지 API 로 올린다: items/lg-gallery-<k>/images/<name>?kind=proposal (제품 JSON 이 없는 id 라 목록에는 나오지 않는다)
 *   GET    /api/v1/admin/competitors/proposals/:k/zip            그 제안의 이미지 전부 + alt-text.txt
 * 인증: 관리자 로그인 세션(auth/routes.js admin) 또는 루틴용 업로드 토큰 — Authorization: Bearer <COMPETITORS_UPLOAD_TOKEN>.
 *   토큰은 이 API 에서만 통한다 (auth/guard.js identify). 토큰이 없거나 틀리면 401, 관리자가 아닌 계정은 403.
 *   ACCOUNTS off · ADMIN_CONSOLE off 면 다른 어드민 API 처럼 404 accounts_off (auth/guard.js).
 * id · name 은 [a-z0-9-] 만 (name 은 .jpg · .jpeg · .png · .webp 확장자를 붙여도 된다 — 저장은 늘 .jpg). 경로 조작은 400.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const store = require('./crawl-store');

const router = express.Router();
const PREFIX = 'competitors/';
/** 로그용 오류 문구 — 경로 · 키 · 제품 id 를 지운다 (경쟁사 데이터를 로그에 남기지 않는다) */
const clean = (e) => String((e && e.message) || e).replace(/(competitors\/|\/)[^\s'"]*/g, '…').slice(0, 200);
const api = {
  DIR: process.env.COMPETITORS_DIR || path.join(__dirname, 'media-cache', 'competitors'),
  resize: (job) => require('./slice-preview').run(job),   // { src, dst, w, h, q } → JPEG (crawler-py/preview_worker.py)
};
const KINDS = {
  pdp: { thumb: 360, full: 1200 },
  module: { thumb: 960, full: 1600 },
  proposal: { thumb: 480, full: 2010 },   // LG 갤러리 제안 — 내려받아 그대로 쓰는 크기 (?kind=proposal 로만)
  screen: { thumb: 1080, full: 1440 },   // 1080 (2026-12-10 장혁님: 세로 열 칸 ≈ 470px, 2x 에서 글자가 또렷하게)
};
const Q_THUMB = 84, Q_FULL = 86;
/** 이미지 종류: ?kind= 또는 이름 (m01 = 샵인샵 모듈, f01 · full · top · desc = 전체 화면) */
const kindOf = (name, q) => (KINDS[q] ? q : /^m\d/.test(name) ? 'module' : /^(f\d|full|top$|desc$|screen)/.test(name) ? 'screen' : 'pdp');
const BUS = ['ALL', 'MS', 'IT', 'HS', 'ES'];

// ── 이름 검사 ──
const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,158}[a-z0-9])?$/;
const NAME_RE = /^([a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?)(?:\.(jpg|jpeg|png|webp))?$/;
const okId = (s) => typeof s === 'string' && ID_RE.test(s);
/** 'g01' · 'g01.png' → 'g01' (아니면 null) */
const VNAME_RE = /^([a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?)(?:\.mp4)?$/;
const vidName = (s) => { const m = typeof s === 'string' ? VNAME_RE.exec(s) : null; return m ? m[1] : null; };
const VIDEO_MAX = 50 * 1024 * 1024;   // 갤러리 영상 50MB (Lazada 720p 30~45초 · 4.4~8MB)
const baseName = (s) => { const m = typeof s === 'string' ? NAME_RE.exec(s) : null; return m ? m[1] : null; };

// ── 사업부 · 제품군 (CLIA divOf 규칙: TV · 오디오 = MS, 모니터 · 노트북 · 프로젝터 = IT, 에어 솔루션 = ES, 나머지 = HS) ──
const BU_OF = { tv: 'MS', audio: 'MS', monitor: 'IT', laptop: 'IT', projector: 'IT', aircon: 'ES', purifier: 'ES', dehumidifier: 'ES' };
const GROUP_OF = { tv: 'TV', audio: 'Audio', monitor: 'Monitor', laptop: 'Laptop', projector: 'Projector', fridge: 'Fridge', washer: 'Washer', dryer: 'Dryer',
  dishwasher: 'Dishwasher', cooking: 'Cooking', vacuum: 'Vacuum', styler: 'Styler', aircon: 'Aircon', purifier: 'Purifier', dehumidifier: 'Dehumidifier', other: 'Other' };
const catOf = (c) => { const k = String(c || '').toLowerCase().trim(); return GROUP_OF[k] ? k : 'other'; };
const buOf = (c) => BU_OF[catOf(c)] || 'HS';
const groupOf = (c) => GROUP_OF[catOf(c)];
const MK = { lazada: 'Lazada', shopee: 'Shopee', ebay: 'eBay', amazon: 'Amazon', tiktok: 'TikTok', qoo10: 'Qoo10', tokopedia: 'Tokopedia', noon: 'noon' };
const mkOf = (it) => {
  const m = String(it.marketplace || '').toLowerCase().trim();
  const name = MK[m] || (m ? m[0].toUpperCase() + m.slice(1) : '');
  return [name, String(it.country || '').toUpperCase()].filter(Boolean).join(' ') || String(it.site || '');
};

// ── 파일 ──
const keyOf = (rel) => PREFIX + rel;
const absOf = (rel) => path.join(api.DIR, ...rel.split('/'));
const itemRel = (id) => `items/${id}.json`;
const vidRel = (id, name) => `videos/${id}/${name}.mp4`;
const imgRel = (id, name, size) => `${size === 'thumb' ? 'thumbs' : 'images'}/${id}/${name}.jpg`;
const INSIGHTS = 'insights.json', PATTERNS = 'patterns.json', PROPOSALS = 'proposals.json';
const dimsRel = (id) => `dims/${id}.json`;
function writeLocal(rel, buf) {
  const abs = absOf(rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.part-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, abs);
}
/** 로컬 + 버킷. 버킷이 있는데 못 올렸으면 예외 (루틴이 다시 올리게) */
async function save(rel, buf, type) {
  writeLocal(rel, buf);
  if (store.enabled()) await store.putBuffer(keyOf(rel), buf, type);
}
/** 로컬 → 없으면 버킷에서 받아 로컬에 둔다 → 없으면 null */
async function load(rel) {
  const abs = absOf(rel);
  if (fs.existsSync(abs)) return fs.readFileSync(abs);
  const b = await store.getBuffer(keyOf(rel)).catch(() => null);
  if (b && b.length) { writeLocal(rel, b); return b; }
  return null;
}

// ── 목록 (메모리) — 처음 읽을 때 로컬 폴더 + 버킷에서 한 번 맞춘다 ──
let index = null;   // Map id → item
let syncing = null;
const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');
async function pullItems() {
  if (!store.enabled()) return;
  const todo = [...await store.listRemote(PREFIX + 'items/')];
  // 16개씩 함께 받는다 (2026-12-22): 한 개씩 차례로 받았다 — 재배포 뒤 첫 목록이 32초 걸린 주된 까닭으로 본다 (12-21 운영)
  const next = async () => {
    for (let e; (e = todo.shift());) {
      const [key, meta] = e, m = /^competitors\/items\/([^/]+)\.json$/.exec(key);
      if (!m || !okId(m[1])) continue;
      const abs = absOf(itemRel(m[1]));
      if (fs.existsSync(abs) && (meta.etag.includes('-') || md5(fs.readFileSync(abs)) === meta.etag)) continue;
      const b = await store.getBuffer(key).catch(() => null);
      if (b && b.length) writeLocal(itemRel(m[1]), b);
    }
  };
  await Promise.all(Array.from({ length: 16 }, next));
}
function readLocalIndex() {
  const out = new Map(), dir = absOf('items');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const m = /^(.+)\.json$/.exec(f);
    if (!m || !okId(m[1])) continue;
    try { out.set(m[1], JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch (_) {}
  }
  return out;
}
async function items(refresh) {
  if (index && !refresh) return index;
  if (!syncing) {
    syncing = (async () => {
      try { await pullItems(); } catch (e) { console.warn('[competitors] 버킷 목록 실패', clean(e)); }
      index = readLocalIndex();
    })().finally(() => { syncing = null; });
  }
  await syncing;
  return index;
}

// ── 저장할 모양 ──
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
/** 받은 JSON → 저장할 item. 잘못이면 { error } */
function normalize(id, body) {
  if (!isObj(body)) return { error: 'bad_json' };
  if (body.id != null && body.id !== id) return { error: 'id_mismatch' };
  const it = { ...body, id };
  it.page_type = String(body.page_type || '').toLowerCase() === 'store' ? 'store' : 'pdp';
  if (it.page_type === 'store' && !body.category) { it.category = null; it.bu = null; it.group = null; }   // 샵인샵: 여러 사업부 — 「전체」에만
  else { it.category = catOf(body.category); it.bu = buOf(it.category); it.group = groupOf(it.category); }
  if (!['direct', 'chinese', 'lg'].includes(it.brand_group)) it.brand_group = /^lg$/i.test(String(it.brand || '').trim()) ? 'lg' : (it.brand_group || null);
  if (!Array.isArray(it.gallery)) it.gallery = [];
  if (!isObj(it.description)) it.description = { format: null, text_chars: null, first_text: null, images: [] };
  if (!Array.isArray(it.description.images)) it.description.images = [];
  if (it.page_type === 'store') {
    if (!Array.isArray(it.modules)) it.modules = [];
    if (!isObj(it.screens)) it.screens = {};
    if (!Array.isArray(it.screens.full)) it.screens.full = it.screens.full ? [it.screens.full] : [];
  }
  return { item: it };
}
// 인사이트 카드가 앞세우는 것 — 이 4개만 받는다
const LEADS = ['price', 'feature', 'lifestyle', 'benefit'];
const CONFIDENCE = ['strong', 'medium', 'weak'], VERDICTS = ['adopt', 'adapt', 'avoid', 'watch'], ROLES = ['marketing', 'content'];
function normInsights(body) {
  if (!isObj(body)) return { error: 'bad_json' };
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    if (k === 'issue') continue;
    if (!BUS.includes(k)) return { error: 'bad_bu', bu: k };
    if (!Array.isArray(v)) return { error: 'bad_cards', bu: k };
    const cards = [];
    for (const c of v.filter(isObj)) {
      const o = { t: String(c.t || ''), b: String(c.b || ''), lg: String(c.lg || ''), ev: (Array.isArray(c.ev) ? c.ev : []).map(String).filter(okId) };
      // 새 필드 (없으면 넣지 않음 — 옛 카드는 모양 그대로)
      for (const f of ['brand', 'cc', 'bu', 'position', 'change', 'strategy', 'todo']) {
        if (c[f] != null && String(c[f]).trim()) o[f] = String(c[f]).trim().slice(0, f === 'brand' || f === 'cc' || f === 'bu' ? 40 : 600);
      }
      if (c.leads != null) {
        const ls = Array.isArray(c.leads) ? c.leads : [c.leads];
        if (ls.some((x) => !LEADS.includes(x))) return { error: 'bad_leads', bu: k };
        if (ls.length) o.leads = [...new Set(ls)];
      }
      if (c.src != null) {
        if (!Array.isArray(c.src)) return { error: 'bad_src', bu: k };
        const src = [];
        for (const x of c.src) {
          if (!isObj(x) || !/^https?:\/\/[^\s]+$/i.test(String(x.url || ''))) return { error: 'bad_src_url', bu: k };
          src.push({ title: String(x.title || '').slice(0, 200), url: String(x.url).slice(0, 2000), date: String(x.date || '').slice(0, 40) });
        }
        if (src.length) o.src = src.slice(0, 20);
      }
      // 주간 발행물 필드 (2026-12-11)
      if (c.adoption != null) {
        const a = c.adoption, ok = (x) => x == null || (Number.isInteger(x) && x >= 0 && x <= 100000);
        if (!isObj(a) || !Number.isInteger(a.n) || !Number.isInteger(a.m) || !ok(a.n) || !ok(a.m) || !ok(a.lg_n) || !ok(a.lg_m)) return { error: 'bad_adoption', bu: k };
        o.adoption = { n: a.n, m: a.m };
        if (a.lg_n != null && a.lg_m != null) { o.adoption.lg_n = a.lg_n; o.adoption.lg_m = a.lg_m; }
      }
      if (c.confidence != null) { if (!CONFIDENCE.includes(c.confidence)) return { error: 'bad_confidence', bu: k }; o.confidence = c.confidence; }
      if (c.verdict != null) { if (!VERDICTS.includes(c.verdict)) return { error: 'bad_verdict', bu: k }; o.verdict = c.verdict; }
      if (c.actions != null) {
        if (!Array.isArray(c.actions)) return { error: 'bad_actions', bu: k };
        const acts = [];
        for (const x of c.actions) {
          if (!isObj(x) || !ROLES.includes(x.role) || !String(x.text || '').trim()) return { error: 'bad_actions', bu: k };
          const a = { role: x.role, text: String(x.text).trim().slice(0, 600) };
          if (x.due != null && String(x.due).trim()) a.due = String(x.due).trim().slice(0, 40);
          acts.push(a);
        }
        if (acts.length) o.actions = acts.slice(0, 10);
      }
      if (c.valid_until != null && String(c.valid_until).trim()) o.valid_until = String(c.valid_until).trim().slice(0, 40);
      cards.push(o);
    }
    out[k] = cards;
  }
  if (body.issue != null) {
    const r = normIssue(body.issue, out);
    if (r.error) return r;
    out.issue = r.issue;
  }
  return { insights: out };
}
// 이번 호 (issue): 없으면 화면에서 블록 전체를 숨긴다. top3 는 카드 위치 {bu, idx} 로 가리킨다
const str = (x, n = 600) => (x == null ? '' : String(x).trim().slice(0, n));
function normIssue(v, cards) {
  if (!isObj(v)) return { error: 'bad_issue' };
  const o = {};
  if (v.vol != null && str(v.vol, 20)) o.vol = str(v.vol, 20);
  for (const f of ['from', 'to', 'updated']) if (str(v[f], 40)) o[f] = str(v[f], 40);
  if (str(v.headline)) o.headline = str(v.headline);
  if (v.top3 != null) {
    if (!Array.isArray(v.top3)) return { error: 'bad_top3' };
    o.top3 = [];
    for (const t of v.top3.slice(0, 3)) {
      if (!isObj(t) || !BUS.includes(t.bu) || !Number.isInteger(t.idx) || t.idx < 0 || !(cards[t.bu] || [])[t.idx]) return { error: 'bad_top3' };
      o.top3.push({ bu: t.bu, idx: t.idx });
    }
  }
  if (v.lead != null) {
    const l = v.lead;
    if (!isObj(l)) return { error: 'bad_lead' };
    const bars = [];
    for (const b of Array.isArray(l.bars) ? l.bars.slice(0, 12) : []) {
      if (!isObj(b) || typeof b.value !== 'number' || !Number.isFinite(b.value) || b.value < 0) return { error: 'bad_lead' };
      bars.push(Object.assign({ label: str(b.label, 120), value: b.value }, b.lg ? { lg: true } : {}));
    }
    o.lead = { t: str(l.t), bars, unit: str(l.unit, 20), src: str(l.src), use: str(l.use) };
  }
  if (v.teardown != null) {
    const d = v.teardown;
    if (!isObj(d) || (d.item != null && !okId(String(d.item)))) return { error: 'bad_teardown' };
    const pins = [];
    for (const p of Array.isArray(d.pins) ? d.pins.slice(0, 9) : []) {
      if (!isObj(p) || !Number.isInteger(p.pos) || p.pos < 1) return { error: 'bad_teardown' };
      pins.push({ pos: p.pos, note: str(p.note, 300) });
    }
    o.teardown = { item: d.item != null ? String(d.item) : '', pins, lg: (Array.isArray(d.lg) ? d.lg : []).slice(0, 12).map((x) => str(x, 300)).filter(Boolean) };
  }
  if (v.method != null) {
    // 글 한 덩어리, 줄 목록, 또는 {cycle, countries, criteria, limits …}
    if (typeof v.method === 'string') o.method = str(v.method, 2000);
    else if (Array.isArray(v.method)) o.method = v.method.slice(0, 12).map((x) => str(x, 400)).filter(Boolean);
    else if (isObj(v.method)) { o.method = {}; for (const [mk, mv] of Object.entries(v.method).slice(0, 12)) if (/^[a-z_]{1,24}$/.test(mk) && str(mv, 400)) o.method[mk] = str(mv, 400); }
    else return { error: 'bad_method' };
  }
  return { issue: o };
}
const SCOPES = ['brand', 'brand-multi', 'platform', 'cross'];
const strs = (a, max = 40) => (Array.isArray(a) ? a : []).slice(0, max).map((x) => String(x == null ? '' : x).slice(0, 120));
function normPatterns(body) {
  if (!Array.isArray(body)) return { error: 'bad_json' };
  if (body.length > 5000) return { error: 'too_many' };
  const out = [];
  for (const p of body) {
    if (!isObj(p) || !Array.isArray(p.mem)) return { error: 'bad_pattern' };
    if (!SCOPES.includes(p.scope)) return { error: 'bad_scope' };
    if (p.level != null && !['image', 'layout'].includes(p.level)) return { error: 'bad_level' };
    if (p.area != null && !['g', 'd', 's'].includes(p.area)) return { error: 'bad_area' };
    const mem = [];
    for (const m of p.mem.slice(0, 500)) {
      if (!isObj(m) || !okId(m.id) || !['g', 'd', 's', 'f'].includes(m.w) || !Number.isInteger(m.k) || m.k < 0 || m.k > 999) return { error: 'bad_member' };
      mem.push({ id: m.id, w: m.w, k: m.k, ...(Number.isInteger(m.pos) ? { pos: m.pos } : {}) });
    }
    if (!mem.length) return { error: 'bad_member' };
    const area = p.area || (mem[0].w === 'f' ? 's' : mem[0].w);
    const num = (v) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : null);
    out.push({ level: p.level || 'image', area, t: String(p.t || 'other'), l: String(p.l || '').slice(0, 300), brands: strs(p.brands), mks: strs(p.mks), pdp: num(p.pdp), n: num(p.n), scope: p.scope, lg: !!p.lg, dates: strs(p.dates, 60), mem });
  }
  return { patterns: out };
}

// LG 갤러리 제안: { updated, roles:{역할:설명}, groups:{k:{t,s,note,heads[]}}, compare:{제품:글}, items:[…] } — 글은 모두 데이터에만 있다 (공개 레포)
//   items[]: { k, g(묶음), area, country, product, type, summary, base, unit, qnote, qextra, questions:[{t,n,by:[사진 번호],part(일부만 답함),alt(사진 말고 답하는 곳)}],
//              now:{text,src,date,total,images:[이미지]}, refs:[이미지 + {n,brand}], cards:[이미지 + {t,role,tag,effect,alt}], feature:{t,effect,note,img}, checks:[], sources:[{t,s,url}] }
//   이미지: { id, name, label } — 이미 올라온 제품 이미지 또는 lg-gallery-<k> 이미지
const KEY_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
function normProposals(body) {
  if (!isObj(body) || !Array.isArray(body.items)) return { error: 'bad_json' };
  if (body.items.length > 200) return { error: 'too_many' };
  const list = (a, n) => (Array.isArray(a) ? a : []).slice(0, n), num = (x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
  const texts = (o, n) => Object.fromEntries(Object.entries(isObj(o) ? o : {}).slice(0, 40).map(([k, v]) => [str(k, 60), str(v, n)]));
  let err = null;
  const pic = (x) => {
    const name = isObj(x) ? baseName(x.name) : null;
    if (!name || !okId(x.id)) { err = err || 'bad_image_ref'; return {}; }
    return { id: x.id, name, label: str(x.label, 300) };
  };
  const out = { updated: str(body.updated, 40), roles: texts(body.roles, 300), groups: {}, compare: texts(body.compare, 1000), items: [] };
  for (const [k, g] of Object.entries(isObj(body.groups) ? body.groups : {}).slice(0, 10)) {
    if (!KEY_RE.test(k) || !isObj(g)) return { error: 'bad_group' };
    out.groups[k] = { t: str(g.t, 60), s: str(g.s, 120), note: str(g.note, 300), heads: list(g.heads, 40).map((x) => str(x, 60)) };
  }
  const seen = new Set();
  for (const v of body.items) {
    if (!isObj(v) || typeof v.k !== 'string' || !KEY_RE.test(v.k) || seen.has(v.k)) return { error: 'bad_key' };
    if (typeof v.g !== 'string' || !Object.hasOwn(out.groups, v.g)) return { error: 'bad_group' };
    seen.add(v.k);
    const o = { k: v.k, g: v.g, base: num(v.base), unit: str(v.unit, 8) };
    for (const f of ['area', 'country', 'product', 'type']) o[f] = str(v[f], 60);
    for (const f of ['summary', 'qnote', 'qextra']) o[f] = str(v[f], 300);
    o.cards = list(v.cards, 40).map((c) => ({ ...pic(c), t: str(c && c.t, 120), role: str(c && c.role, 60), tag: str(c && c.tag, 40), effect: str(c && c.effect, 300), alt: str(c && c.alt, 500) }));
    if (!o.cards.length) return { error: 'no_cards' };
    o.questions = list(v.questions, 12).filter(isObj).map((q) => ({ t: str(q.t, 120), n: num(q.n) || 0, by: list(q.by, 40).filter((n) => Number.isInteger(n) && n >= 1 && n <= o.cards.length), part: q.part === true, alt: str(q.alt, 120) }));
    const w = isObj(v.now) ? v.now : {};
    o.now = { text: str(w.text), src: str(w.src, 120), date: str(w.date, 20), total: num(w.total), images: list(w.images, 20).map(pic) };
    o.refs = list(v.refs, 12).map((x) => ({ ...pic(x), brand: str(x && x.brand, 80), n: x && Number.isInteger(x.n) ? x.n : null }));
    if (isObj(v.feature)) o.feature = { ...pic(v.feature.img), t: str(v.feature.t, 120), effect: str(v.feature.effect, 300), note: str(v.feature.note, 300) };
    o.checks = list(v.checks, 30).map((x) => str(x, 300)).filter(Boolean);
    o.sources = [];
    for (const x of list(v.sources, 20)) {
      if (!isObj(x) || (x.url && !/^https?:\/\/[^\s]+$/i.test(String(x.url)))) return { error: 'bad_src_url' };
      o.sources.push({ t: str(x.t, 300), s: str(x.s, 120), url: x.url ? String(x.url).slice(0, 2000) : '' });
    }
    if (err) return { error: err };
    out.items.push(o);
  }
  return { proposals: out };
}
async function readProposals() {
  const b = await load(PROPOSALS);
  try { const v = b ? JSON.parse(b.toString('utf8')) : null; return isObj(v) && Array.isArray(v.items) ? v : { items: [] }; } catch (_) { return { items: [] }; }
}

// ── 화면용 가벼운 모양 (시안 JS 의 DB.items) ──
const IMG_URL = (id, name, size) => `/api/v1/admin/competitors/items/${id}/images/${name}?size=${size}`;
/** "images/<id>/g01.jpg" → 'g01' (이 제품의 이미지 파일일 때만) */
function fileName(id, file) {
  const m = /^images\/([^/]+)\/([^/]+)$/.exec(String(file || ''));
  return m && m[1] === id ? baseName(m[2]) : null;
}
function shot(id, x, k, dims) {
  if (typeof x === 'string') x = { file: x };
  const n = fileName(id, x && x.file), dm = n && dims && dims[n];
  const o = { p: (x && x.pos) || k + 1, t: (x && x.type) || 'other', l: (x && x.label) || '', th: n ? IMG_URL(id, n, 'thumb') : '', f: n ? IMG_URL(id, n, 'full') : '' };
  if (dm && dm.t) { o.w = dm.t[0]; o.h = dm.t[1]; o.th += `&v=${dm.t[0]}`; }   // 썸네일 가로 · 세로 — 칸 모양 (늘리거나 자르지 않게). v = 썸네일 가로: 다시 만들면 주소가 바뀌어 브라우저가 옛것을 쓰지 않는다
  const link = x && x.link;
  if (link && /^https?:\/\//i.test(String(link))) o.u = String(link).slice(0, 600);   // 배너 링크
  if (x && x.module_kind) o.mk = String(x.module_kind).slice(0, 40);
  const v = x && x.video;
  if (v && typeof v === 'object') {   // 갤러리 영상 — 재생은 GET …/videos/<name> (관리자만), 프레임은 이미지
    const m = /^videos\/([^/]+)\/([^/]+)$/.exec(String(v.file || '')), vn = m && m[1] === id ? vidName(m[2]) : null;
    const fr = (Array.isArray(v.frames) ? v.frames : []).slice(0, 12).map((f) => {
      const n = typeof f === 'string' && !f.includes('/') ? baseName(f) : fileName(id, typeof f === 'string' ? f : f && f.file);
      if (!n) return null; const dm = dims && dims[n];
      return { th: IMG_URL(id, n, 'thumb') + (dm && dm.t ? `&v=${dm.t[0]}` : ''), f: IMG_URL(id, n, 'full'), ...(dm && dm.t ? { w: dm.t[0], h: dm.t[1] } : {}) };
    }).filter(Boolean);
    const num = (n) => (Number.isFinite(+n) && n !== null && n !== '' ? +n : null);
    o.v = { u: vn ? `/api/v1/admin/competitors/items/${id}/videos/${vn}` : '', dur: num(v.duration_s), w: num(v.w), h: num(v.h), bytes: num(v.bytes), fr, sum: String(v.summary || '').slice(0, 2000) };
    if (!o.th && fr[0]) { o.th = fr[0].th; o.f = fr[0].f; if (fr[0].w) { o.w = fr[0].w; o.h = fr[0].h; } }
  }
  return o;
}
// 고른 이유 (2026-12-15 장혁님: 베스트셀러 · 프로모션 · 신제품 · 후기 많음 · LG 비교를 구분) — item.pick { why, orig_why, label_ko, basis }
//   watch(다시 캡처)는 원래 분류(orig_why) + rc. why 가 없거나 unknown · 목록 밖이면 null (배지 없음)
const WHYS = ['bestseller', 'promo', 'new', 'reviews', 'lg_pair'];
function pickOf(it) {
  const p = it && it.pick;
  if (!isObj(p)) return null;
  let w = String(p.why || '').toLowerCase().trim(), rc = false;
  if (w === 'watch') { rc = true; w = String(p.orig_why || '').toLowerCase().trim(); }
  if (!WHYS.includes(w)) return null;
  const bs = String(p.basis || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const lk = String(p.label_ko || '').trim().slice(0, 30);
  return { w, ...(rc ? { rc: true } : {}), ...(bs ? { bs } : {}), ...(lk ? { lk } : {}) };
}
function view(it, dims) {
  const d = it.description || {}, store = it.page_type === 'store';
  const sc = (it.screens && it.screens.full) || [];
  return {
    pt: store ? 'store' : 'pdp', cc: String(it.country || '').toUpperCase(),
    id: it.id, bu: store && !it.category ? '' : (it.bu || buOf(it.category)), grp: store && !it.category ? '' : (it.group || groupOf(it.category)), brand: String(it.brand || ''), bg: it.brand_group || 'direct',
    mk: mkOf(it), title: it.title || '', model: it.model || '', url: it.url || '', seller: it.seller || '', official: it.official == null ? null : !!it.official,
    price: it.price == null ? '' : String(it.price), po: it.price_original == null ? '' : String(it.price_original), rating: it.rating ?? null, reviews: it.reviews ?? null,
    sold: it.sold == null ? '' : String(it.sold), campaign: it.campaign || '', video: !!it.gallery_video, notes: it.notes || '',
    at: String(it.captured_at || '').slice(0, 10), src: it.source || '',
    pk: pickOf(it),
    g: (it.gallery || []).map((x, k) => shot(it.id, x, k, dims)),
    d: ((d.images) || []).map((x, k) => shot(it.id, x, k, dims)),
    s: store ? (it.modules || []).map((x, k) => shot(it.id, x, k, dims)) : [],
    f: store ? (Array.isArray(sc) ? sc : [sc]).map((x, k) => shot(it.id, x, k, dims)) : [],
    df: { fmt: d.format || '', chars: d.text_chars || 0, first: d.first_text || '' },
  };
}

// ── 이미지 ──
function sniff(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47) return 'png';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}
/** JPEG 의 가로 · 세로 (SOF 표시) */
function jpegSize(b) {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
    const len = b.readUInt16BE(i + 2);
    if ((m >= 0xc0 && m <= 0xcf) && ![0xc4, 0xc8, 0xcc].includes(m)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
    i += 2 + len;
  }
  return null;
}
// 제품마다 이미지 가로 · 세로 (dims/<id>.json) — 같은 제품을 동시에 올려도 차례로 고친다
const dimsCache = new Map(), dimsLock = new Map();
async function readDims(id) {
  if (dimsCache.has(id)) return dimsCache.get(id);
  const b = await load(dimsRel(id));
  let v = {};
  try { v = b ? JSON.parse(b.toString('utf8')) : {}; } catch (_) {}
  dimsCache.set(id, v);
  return v;
}
function setDims(id, fn) {
  const run = (dimsLock.get(id) || Promise.resolve()).then(async () => {
    const v = { ...(await readDims(id)) };
    fn(v);
    await save(dimsRel(id), Buffer.from(JSON.stringify(v)), 'application/json');
    dimsCache.set(id, v);
  });
  dimsLock.set(id, run.catch(() => {}));
  return run;
}
async function putImage(id, name, buf, kindQ) {
  const fmt = sniff(buf);
  if (!fmt) return { error: 'bad_image', status: 415 };
  const kind = kindOf(name, kindQ), K = KINDS[kind];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-comp-'));
  try {
    const src = path.join(tmp, `src.${fmt}`), full = path.join(tmp, 'full.jpg'), th = path.join(tmp, 'thumb.jpg');
    fs.writeFileSync(src, buf);
    // 가로 기준 · 비율 그대로 · 키우지 않음 (preview_worker.py: h 가 없으면 가로만 보고, 원본보다 크게 만들지 않는다)
    await Promise.all([api.resize({ src, dst: full, w: K.full, q: Q_FULL, loose: true }), api.resize({ src, dst: th, w: K.thumb, q: Q_THUMB, loose: true })]);
    const fb = fs.readFileSync(full), tb = fs.readFileSync(th), fd = jpegSize(fb), td = jpegSize(tb);
    await save(imgRel(id, name, 'full'), fb, 'image/jpeg');
    await save(imgRel(id, name, 'thumb'), tb, 'image/jpeg');
    await setDims(id, (v) => { v[name] = { t: td ? [td.w, td.h] : null, f: fd ? [fd.w, fd.h] : null, k: kind }; });
    return { kind, full: { ...fd, bytes: fb.length }, thumb: { ...td, bytes: tb.length } };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/** 이 제품이 가리키는 이미지 이름들 (갤러리 · 설명 · 모듈 · 화면) + 이미 올라온 것(dims) */
function namesOf(it, dims) {
  const out = new Set(Object.keys(dims || {}));
  const add = (x) => { const n = fileName(it.id, typeof x === 'string' ? x : x && x.file); if (n) out.add(n); };
  (it.gallery || []).forEach(add); ((it.description || {}).images || []).forEach(add); (it.modules || []).forEach(add);
  const sc = it.screens || {};
  for (const v of Object.values(sc)) (Array.isArray(v) ? v : [v]).forEach(add);
  return [...out];
}
/** 저장된 큰 이미지에서 썸네일을 다시 만든다 (다시 올리지 않고). 가로 기준 · 키우지 않음. 이미 그 크기면 건너뜀 (force 면 다시) */
async function rebuildThumbs({ kind = 'screen', id = null, force = false } = {}) {
  const K = KINDS[kind], m = await items(), r = { kind, thumb: K.thumb, checked: 0, rebuilt: 0, skipped: 0, missing: 0, failed: 0 };
  for (const [iid, it] of m) {
    if (id && iid !== id) continue;
    const dims = await readDims(iid);
    for (const name of namesOf(it, dims)) {
      const d = dims[name];
      if ((d && d.k ? d.k : kindOf(name)) !== kind) continue;
      r.checked++;
      if (!force && d && d.t && d.f && d.t[0] === Math.min(K.thumb, d.f[0])) { r.skipped++; continue; }
      const fb = await load(imgRel(iid, name, 'full'));
      if (!fb) { r.missing++; continue; }
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-comp-'));
      try {
        const src = path.join(tmp, 'full.jpg'), th = path.join(tmp, 'thumb.jpg');
        fs.writeFileSync(src, fb);
        await api.resize({ src, dst: th, w: K.thumb, q: Q_THUMB });
        const tb = fs.readFileSync(th), td = jpegSize(tb), fd = jpegSize(fb);
        await save(imgRel(iid, name, 'thumb'), tb, 'image/jpeg');
        await setDims(iid, (v) => { v[name] = { ...(v[name] || {}), t: td ? [td.w, td.h] : null, f: fd ? [fd.w, fd.h] : (v[name] || {}).f || null, k: kind }; });
        r.rebuilt++;
      } catch (e) { r.failed++; console.warn('[competitors] 썸네일 다시 만들기 실패', clean(e)); }
      finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    }
  }
  return r;
}

// ── 인증: 업로드 토큰 또는 관리자 세션 ──
const safeEq = (a, b) => !!a && !!b && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** Authorization 이 COMPETITORS_UPLOAD_TOKEN 과 같은지 (auth/guard.js 도 쓴다) */
const tokenOk = (req) => { const t = String(process.env.COMPETITORS_UPLOAD_TOKEN || '').trim(); return !!t && safeEq(String(req.get('authorization') || ''), `Bearer ${t}`); };
const PATH_RE = /^\/api\/v1\/admin\/competitors(\/|$)/;
function gate(req, res, next) {
  res.set('Cache-Control', 'no-store');
  if (tokenOk(req)) { req.competitorsBy = 'token'; return next(); }
  if (/^bearer\s/i.test(String(req.get('authorization') || ''))) return res.status(401).json({ error: 'bad_token', code: 'bad_token' });
  return require('./auth/routes').admin(req, res, () => { req.competitorsBy = req.admin.id; next(); });
}
const bad = (res, code, status = 400, extra = {}) => res.status(status).json({ error: code, code, ...extra });
const json = express.json({ limit: '4mb', type: () => true });
const raw = express.raw({ limit: '30mb', type: () => true });
const rawVideo = express.raw({ limit: VIDEO_MAX, type: () => true });
const withVName = (req, res, next) => { const n = vidName(req.params.name); if (!n) return bad(res, 'bad_name'); req.vidName = n; next(); };
const P = '/api/v1/admin/competitors';
const withId = (req, res, next) => (okId(req.params.id) ? next() : bad(res, 'bad_id'));
const withName = (req, res, next) => { const n = baseName(req.params.name); if (!n) return bad(res, 'bad_name'); req.imgName = n; next(); };

router.get('/api/v1/admin/competitors/items', gate, async (req, res) => {
  const m = await items(req.query.refresh === '1');
  const all = [...m.values()];
  const dims = await Promise.all(all.map((it) => readDims(it.id).catch(() => ({}))));
  const list = all.map((it, k) => view(it, dims[k]));
  const generated = [...m.values()].map((x) => String(x.captured_at || '')).sort().pop() || '';
  res.json({ generated, count: list.length, items: list });
});
router.get('/api/v1/admin/competitors/items/:id', gate, withId, async (req, res) => {
  const b = await load(itemRel(req.params.id));
  if (!b) return bad(res, 'not_found', 404);
  res.type('application/json').send(b);
});
router.put('/api/v1/admin/competitors/items/:id', gate, withId, json, async (req, res) => {
  const id = req.params.id;
  const r = normalize(id, req.body);
  if (r.error) return bad(res, r.error);
  const m = await items();
  const created = !m.has(id);
  try { await save(itemRel(id), Buffer.from(JSON.stringify(r.item, null, 1)), 'application/json'); }
  catch (e) { console.warn('[competitors] 저장 실패', clean(e)); return bad(res, 'store_failed', 502); }
  m.set(id, r.item);
  res.json({ ok: true, id, created, bu: r.item.bu, group: r.item.group });
});
router.delete('/api/v1/admin/competitors/items/:id', gate, withId, async (req, res) => {
  const id = req.params.id, m = await items();
  const existed = m.delete(id) || fs.existsSync(absOf(itemRel(id)));
  for (const rel of [itemRel(id), dimsRel(id), `images/${id}`, `thumbs/${id}`, `videos/${id}`]) fs.rmSync(absOf(rel), { recursive: true, force: true });
  dimsCache.delete(id);
  if (store.enabled()) {
    try {
      const keys = [keyOf(itemRel(id)), keyOf(dimsRel(id))];
      for (const pre of [`images/${id}/`, `thumbs/${id}/`, `videos/${id}/`]) keys.push(...(await store.listRemote(keyOf(pre))).keys());
      await store.removeKeys(keys);
    } catch (e) { console.warn('[competitors] 버킷 삭제 실패', clean(e)); return bad(res, 'store_failed', 502); }
  }
  res.json({ ok: true, id, existed });
});
router.put('/api/v1/admin/competitors/items/:id/images/:name', gate, withId, withName, raw, async (req, res) => {
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!buf.length) return bad(res, 'empty');
  try {
    const r = await putImage(req.params.id, req.imgName, buf, String(req.query.kind || ''));
    if (r.error) return bad(res, r.error, r.status);
    res.json({ ok: true, id: req.params.id, name: req.imgName, file: `images/${req.params.id}/${req.imgName}.jpg`, ...r });
  } catch (e) {
    console.warn('[competitors] 이미지 실패', clean(e));
    const broken = /preview|PIL|cannot identify|truncated|broken/i.test(e.message);   // 그림이 깨졌으면 415 — 502 는 「저장소 문제」 뜻인데 깨진 그림도 502 로 답했다 (2026-12-22)
    bad(res, broken ? 'bad_image' : 'store_failed', broken ? 415 : 502);
  }
});
router.get('/api/v1/admin/competitors/items/:id/images/:name', gate, withId, withName, async (req, res) => {
  const size = req.query.size === 'thumb' ? 'thumb' : 'full';
  const b = await load(imgRel(req.params.id, req.imgName, size));
  if (!b) return bad(res, 'not_found', 404);
  res.set('Cache-Control', 'private, max-age=86400').type('image/jpeg').send(b);
});
// 갤러리 영상 — 원본 mp4 그대로 (변환 · 재인코딩 없음), 최대 50MB. 읽기는 관리자만, Range(206) 지원, 공개 · presigned URL 없음
router.put('/api/v1/admin/competitors/items/:id/videos/:name', gate, withId, withVName, rawVideo, async (req, res) => {
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!buf.length) return bad(res, 'empty');
  if (!(buf.length > 12 && buf.toString('ascii', 4, 8) === 'ftyp')) return bad(res, 'bad_video', 415);   // mp4 (ISO BMFF) 만
  try {
    await save(vidRel(req.params.id, req.vidName), buf, 'video/mp4');
    res.json({ ok: true, id: req.params.id, name: req.vidName, file: vidRel(req.params.id, req.vidName), bytes: buf.length });
  } catch (e) { console.warn('[competitors] 영상 실패', clean(e)); bad(res, 'store_failed', 502); }
});
router.get('/api/v1/admin/competitors/items/:id/videos/:name', gate, withId, withVName, async (req, res) => {
  const b = await load(vidRel(req.params.id, req.vidName));
  if (!b) return bad(res, 'not_found', 404);
  res.set({ 'Cache-Control': 'private, max-age=86400', 'Accept-Ranges': 'bytes', 'Content-Type': 'video/mp4' });
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.get('range') || '').trim());
  if (!req.get('range')) return res.send(b);
  let a = m && m[1] !== '' ? +m[1] : null, z = m && m[2] !== '' ? +m[2] : null;
  if (m && a === null && z !== null) { a = Math.max(0, b.length - z); z = b.length - 1; }   // bytes=-N (끝에서 N)
  if (z === null || z >= b.length) z = b.length - 1;
  if (!m || a === null || a > z || a >= b.length) { res.set('Content-Range', `bytes */${b.length}`); return res.status(416).end(); }
  res.status(206).set('Content-Range', `bytes ${a}-${z}/${b.length}`).send(b.subarray(a, z + 1));
});
// 썸네일 다시 만들기 — POST …/thumbs/rebuild?kind=screen[&id=<id>][&force=1] (기본 전체 화면만). 큰 이미지에서 만든다
router.post('/api/v1/admin/competitors/thumbs/rebuild', gate, async (req, res) => {
  const kind = String(req.query.kind || 'screen'), id = req.query.id == null ? null : String(req.query.id);
  if (!KINDS[kind]) return bad(res, 'bad_kind');
  if (id != null && !ID_RE.test(id)) return bad(res, 'bad_id');
  try { res.json({ ok: true, ...(await rebuildThumbs({ kind, id, force: req.query.force === '1' })) }); }
  catch (e) { console.warn('[competitors] 썸네일 다시 만들기 실패', clean(e)); bad(res, 'store_failed', 502); }
});
router.get('/api/v1/admin/competitors/insights', gate, async (req, res) => {
  const b = await load(INSIGHTS);
  let v = {};
  try { v = b ? JSON.parse(b.toString('utf8')) : {}; } catch (_) {}
  res.json(v);
});
router.put('/api/v1/admin/competitors/insights', gate, json, async (req, res) => {
  const r = normInsights(req.body);
  if (r.error) return bad(res, r.error, 400, r.bu ? { bu: r.bu } : {});
  try { await save(INSIGHTS, Buffer.from(JSON.stringify(r.insights, null, 1)), 'application/json'); }
  catch (e) { console.warn('[competitors] 인사이트 저장 실패', clean(e)); return bad(res, 'store_failed', 502); }
  const bus = Object.keys(r.insights).filter((k) => k !== 'issue');
  res.json({ ok: true, bus, cards: bus.reduce((n, k) => n + r.insights[k].length, 0), issue: !!r.insights.issue });
});
router.get('/api/v1/admin/competitors/patterns', gate, async (req, res) => {
  const b = await load(PATTERNS);
  let v = [];
  try { v = b ? JSON.parse(b.toString('utf8')) : []; } catch (_) {}
  res.json(Array.isArray(v) ? v : []);
});
router.put('/api/v1/admin/competitors/patterns', gate, json, async (req, res) => {
  const r = normPatterns(req.body);
  if (r.error) return bad(res, r.error);
  try { await save(PATTERNS, Buffer.from(JSON.stringify(r.patterns)), 'application/json'); }
  catch (e) { console.warn('[competitors] 반복 콘텐츠 저장 실패', clean(e)); return bad(res, 'store_failed', 502); }
  res.json({ ok: true, patterns: r.patterns.length });
});
// LG 갤러리 제안
router.get('/api/v1/admin/competitors/proposals', gate, async (req, res) => res.json(await readProposals()));
router.put('/api/v1/admin/competitors/proposals', gate, json, async (req, res) => {
  const r = normProposals(req.body);
  if (r.error) return bad(res, r.error);
  try { await save(PROPOSALS, Buffer.from(JSON.stringify(r.proposals, null, 1)), 'application/json'); }
  catch (e) { console.warn('[competitors] 갤러리 제안 저장 실패', clean(e)); return bad(res, 'store_failed', 502); }
  res.json({ ok: true, items: r.proposals.items.length, cards: r.proposals.items.reduce((n, x) => n + x.cards.length, 0) });
});
router.get('/api/v1/admin/competitors/proposals/:k/zip', gate, async (req, res) => {
  const it = (await readProposals()).items.find((x) => x.k === req.params.k);
  if (!it) return bad(res, 'not_found', 404);
  const zip = new (require('jszip'))(), pics = [...it.cards, ...(it.feature ? [it.feature] : [])];
  for (const p of pics) {
    const b = await load(imgRel(p.id, p.name, 'full'));
    if (!b) return bad(res, 'image_missing', 502);   // 빠진 채로 내려주지 않는다
    zip.file(`${p.name}.jpg`, b);
  }
  const alts = it.cards.filter((c) => c.alt).map((c) => `${c.name}.jpg\t${c.alt}`);
  if (alts.length) zip.file('alt-text.txt', alts.join('\n') + '\n');
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
  res.set('Content-Disposition', `attachment; filename="lg-gallery-${it.k}.zip"`).type('application/zip').send(buf);
});
// 본문이 너무 크거나 JSON 이 깨졌을 때도 JSON 으로
router.use(P, (err, req, res, next) => {
  if (!err) return next();
  if (err.type === 'entity.too.large') return bad(res, 'too_large', 413);
  if (err.type === 'entity.parse.failed') return bad(res, 'bad_json');
  next(err);
});

const _reset = () => { index = null; syncing = null; dimsCache.clear(); dimsLock.clear(); };
module.exports = Object.assign(api, { router, tokenOk, PATH_RE, okId, baseName, buOf, groupOf, view, pickOf, WHYS, normalize, normInsights, normPatterns, normProposals, LEADS, KINDS, kindOf, vidName, VIDEO_MAX, jpegSize, sniff, _reset });
