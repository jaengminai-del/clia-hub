/**
 * bulk-group.js — 통합 벌크 업로드 (2026-12-23): 마켓플레이스 엑셀 1~3개(Shopee · Lazada · TikTok)를 한 묶음으로.
 *
 * 왜: 마켓플레이스마다 따로 올리면 겹치는 제품을 두 번 검토했다 (TH 12-23: Shopee 174 · Lazada 133 가운데 105개가 같은 제품).
 *
 * 어떻게: 마켓플레이스별 작업(bulk-jobs.js)은 그대로 하나씩 돈다 — 준비 · 엑셀 쓰기 · 승인 규칙 · 받기 잠금이 모두 그 작업의 것.
 *   묶음은 그 작업들을 가리키는 얇은 기록이고, 묶음 id 는 작업 id 처럼 쓸 수 있다: bulk-jobs.js 가 내보내는 함수를 감싸(attach) 묶음이면 여기 함수로 보낸다.
 *   그래서 작업 화면 · 공유 링크 · Activity · 메일의 주소가 묶음 id 로 그대로 동작한다.
 *   행 번호: 묶음 안에서는 마켓플레이스마다 자리를 띄운다 (Shopee +0 · Lazada +1,000,000 · TikTok +2,000,000). 화면에는 srcRow (엑셀의 행)를 보인다.
 *
 * 안전: 여러 제품을 한 번에 승인할 때 ① 이미지가 잘리는 제품(Shopee 12장 · TikTok 30장)과 ② 마켓플레이스마다 내용이 다른데 아직 다 열어 보지 않은 제품은 빼고 승인한다 (checkAction).
 *
 * 저장: bulk/groups/<id>.json (로컬 + 버킷). 작업 기록에는 j.group (묶음 id) 만.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./crawl-store');

const CHANNELS = ['shopee', 'lazada', 'tiktok'];
const STEP = 1000000;
const NAMES = { shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok Shop' };
const enc = (ch, row) => CHANNELS.indexOf(ch) * STEP + row;
const dec = (n) => ({ ch: CHANNELS[Math.floor(n / STEP)], row: n % STEP });
// 묶음 id 는 앞 네 자리로 알아본다 — 보통 작업을 열 때마다 버킷에 묶음이 있는지 묻지 않게
const PRE = 'c11a';
const isGid = (id) => new RegExp(`^${PRE}[0-9a-f]{12}$`).test(String(id || ''));

let J = null, B = null;   // J: 감싸기 전 bulk-jobs 함수 · B: 감싼 모듈 (module.exports 그 객체)
const groups = new Map(), loading = new Map();
const DIR = () => path.join(B.DIR, 'groups');
const fileOf = (id) => path.join(DIR(), `${id}.json`);
const running = (j) => j.status === 'running' || j.status === 'queued';

class Group {
  constructor(rec) { Object.assign(this, rec); Object.defineProperty(this, 'kids', { value: {}, enumerable: false }); }
  get isGroup() { return true; }
  get list() { return CHANNELS.filter((c) => this.kids[c]).map((c) => this.kids[c]); }
  get channel() { return 'multi'; }
  get check() { return { group: true, skipModels: this.list.reduce((n, j) => n + ((j.check || {}).skipModels || 0), 0) }; }
  get status() { const s = this.list; return s.some(running) ? 'running' : s.some((j) => j.status === 'ready') ? 'ready' : (s[0] || {}).status || 'failed'; }
  get items() { return this.list.flatMap((j) => (j.items || []).map((it) => ({ ...it, row: enc(j.channel, it.row), srcRow: it.row, channel: j.channel }))); }
  get outName() { return this.list.map((j) => nameOf(j)).join(' · '); }
  get creators() { return [...new Set([this.createdBy, ...this.list.map((j) => j.createdBy)].map((x) => x && x.id).filter(Boolean))]; }
}
const nameOf = (j) => String(j.outName || '').replace(/-clia-[a-z]+\.xlsx$/i, '.xlsx');

async function save(g) {
  J._touch(g);
  const buf = Buffer.from(JSON.stringify({ ...g }));   // 자기 필드만 (kids · 계산하는 값은 빼고)
  fs.mkdirSync(DIR(), { recursive: true });
  fs.writeFileSync(fileOf(g.id), buf);
  await store.putBuffer(`bulk/groups/${g.id}.json`, buf, 'application/json').catch((e) => console.warn('[bulk-group] save', g.id, e.message));
}
async function load(id) {
  if (groups.has(id)) return groups.get(id);
  if (!loading.has(id)) loading.set(id, (async () => {
    let rec = null;
    try { rec = JSON.parse(fs.readFileSync(fileOf(id), 'utf8')); } catch (_) {}
    if (!rec) { const b = await store.getBuffer(`bulk/groups/${id}.json`).catch(() => null); try { rec = b && JSON.parse(b.toString('utf8')); } catch (_) {} }
    if (!rec || !rec.jobs) return null;
    const g = new Group(rec);
    groups.set(id, g);
    return g;
  })().finally(() => loading.delete(id)));
  return loading.get(id);
}
/** 묶음 + 그 작업들 (늘 지금 사본으로) — 없으면 null */
async function get(id) {
  const g = await load(id);
  if (!g) return null;
  await Promise.all(CHANNELS.map(async (c) => { const j = g.jobs[c] ? await J.getJob(g.jobs[c]) : null; if (j) g.kids[c] = j; else delete g.kids[c]; }));
  if (!g.list.length) return null;
  if (!g.list.some(running)) await Promise.all(g.list.map(readTexts));
  return g;
}

// ── 만들기 · 마켓플레이스 더하기 ──
async function usable(id, ch, country) {
  const j = isGid(id) ? null : await J.getJob(id);
  if (!j || !j.check) return { error: 'job not found', status: 404 };
  if (j.channel !== ch || J.countryOf(j) !== country) return { error: 'this file is for another marketplace or country', status: 400, code: 'wrong_part' };
  if (j.group) return { error: 'this file is already in another upload', status: 409, code: 'in_group' };
  return { j };
}
async function create({ country, jobs, createdBy, by, lang, base }) {
  const want = CHANNELS.filter((c) => jobs && jobs[c]);
  if (!want.length || !country) return { error: 'country and jobs required', status: 400 };
  const got = [];
  for (const c of want) { const r = await usable(jobs[c], c, country); if (r.error) return r; got.push(r.j); }
  const g = new Group({ id: PRE + crypto.randomBytes(6).toString('hex'), country, jobs: Object.fromEntries(got.map((j) => [j.channel, j.id])), at: Date.now(),
    createdBy: createdBy || null, by: String(by || '').slice(0, 120), lang: lang || 'en', base: base || '' });
  groups.set(g.id, g);
  for (const j of got) j.group = g.id;
  await save(g);
  await Promise.all(got.map((j) => J.persistNow(j)));
  return { g: await get(g.id) };
}
async function add(g, id, ch) {
  if (!CHANNELS.includes(ch)) return { error: 'unknown marketplace', status: 400 };
  if (g.jobs[ch]) return { error: 'this marketplace already has a file', status: 409, code: 'has_part' };
  const r = await usable(id, ch, g.country);
  if (r.error) return r;
  g.jobs[ch] = id; r.j.group = g.id;
  if (g.notify) g.notify.sent = false;
  await save(g);
  await J.persistNow(r.j);
  return { g: await get(g.id) };
}

// ── 같은 내용인가 ──
//   이미지는 묶음 해시(it.hash — 그린 HTML 이 같으면 같다), 글은 모양(HTML · 글머리표 · 띄어쓰기 · 이미지 주소)을 뺀 글자만으로 비교한다
const textKeys = new Map();   // 작업 id → Map(행 → { d: contentDigest, k })
const plain = (s, html) => (html ? String(s || '').replace(/<[^>]+>/g, ' ').replace(/&(?:#\d+|#x[0-9a-f]+|[a-z]+\d*);/gi, ' ') : String(s || '')).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
async function readTexts(j) {
  const have = textKeys.get(j.id) || new Map();
  const need = (j.items || []).filter((it) => it.status === 'ok' && it.contentDigest && (have.get(it.row) || {}).d !== it.contentDigest);
  if (need.length) {
    const texts = await J.loadTexts(j).catch(() => new Map());
    for (const it of need) {
      const t = texts.get(it.row), x = t == null ? null : J._splitText(j.channel, t);
      have.set(it.row, { d: it.contentDigest, k: x ? crypto.createHash('sha1').update(plain(x.h, x.html) + '|' + plain(x.t, x.html)).digest('hex') : 'none:' + it.contentDigest });
    }
  }
  textKeys.set(j.id, have);
  while (textKeys.size > 60) textKeys.delete(textKeys.keys().next().value);
}
const live = (it) => it.status === 'ok' && it.check !== 'removed' && !!it.hash;
const sameKey = (it, row = it.srcRow) => `${it.hash}|${((textKeys.get(it.part) || new Map()).get(row) || {}).k || it.contentDigest}`;
const isCut = (it) => (it.ai || []).some((a) => a.k === 'n12' && a.all > a.used) || (['shopee', 'tiktok'].includes(it.channel) && it.allImages - ((it.outImgs || {}).list || []).length > it.images);
const keyOf = (it) => (it.bundle ? 'b:' + it.row : it.slug || it.url || 'r:' + it.row);   // 화면 · bulk-jobs units 와 같은 기준. 묶음 상품은 합치지 않는다
function unitsOf(items) {
  const m = new Map();
  for (const it of items) { const k = keyOf(it); if (!m.has(k)) m.set(k, []); m.get(k).push(it); }
  return [...m.values()];
}
const withPart = (g) => g.list.flatMap((j) => (j.items || []).map((it) => ({ ...it, row: enc(j.channel, it.row), srcRow: it.row, channel: j.channel, part: j.id })));
const differs = (u) => new Set(u.filter(live).map((it) => sameKey(it))).size > 1;

// ── 화면에 보내는 값 ──
const version = (g) => J.version(g.id) + g.list.reduce((n, j) => n + J.version(j.id), 0);
function jobView(g) {
  const kids = g.list, busy = kids.some(running), done = !busy;
  const views = new Map(kids.map((j) => [j.channel, J.jobView(j)]));
  const items = kids.flatMap((j) => views.get(j.channel).items.map((it) => ({ ...it, row: enc(j.channel, it.row), srcRow: it.row, channel: j.channel, part: j.id })));
  const us = unitsOf(items);
  for (const u of us) {
    if (done && new Set(u.map((x) => x.channel)).size > 1 && differs(u)) for (const it of u) it.diff = true;
    for (const it of u) if (it.status === 'ok' && isCut(it)) it.cut = true;
  }
  const chs = kids.map((j) => j.channel), V = [...views.values()], sum = (k) => V.reduce((n, v) => n + (v[k] || 0), 0);
  const regs = kids.map((j) => J._regProgress(j)), all = new Set(regs.flatMap((r) => [...r.all])), left = new Set(regs.flatMap((r) => [...r.all].filter((x) => !r.done.has(x))));
  const etas = V.map((v) => v.eta).filter(Boolean).sort((a, b) => b.mid - a.mid);
  const every = (u, st) => u.every((x) => x.check === st);
  const parts = Object.fromEntries(kids.map((j) => {
    const v = views.get(j.channel);
    return [j.channel, { job: j.id, status: v.status, error: v.error, errorSys: v.errorSys, total: v.total, products: unitsOf(j.items || []).length, done: v.done, failed: v.failed, sys: v.sys, fileName: nameOf(j), outName: j.outName,
      check: v.check, dlLock: v.dlLock, ready: !!v.file, downloadedAt: j.downloadedAt || 0, downloadedBy: v.downloadedBy, phase: v.phase }];
  }));
  for (const it of items) delete it.part;
  const file0 = V[0];
  return { id: g.id, v: version(g), group: true, channels: chs, parts, createdBy: g.createdBy || null, downloadedBy: V.map((v) => v.downloadedBy).filter(Boolean).sort((a, b) => b.at - a.at)[0] || null,
    status: g.status, error: done ? file0.error : undefined, errorSys: V.some((v) => v.errorSys), channel: 'multi', country: g.country, phase: busy ? (V.find((v) => v.status === 'running') || file0).phase : 'done',
    total: items.length, products: us.length, done: sum('done'), ok: sum('ok'), failed: sum('failed'), sys: sum('sys'), replaced: sum('replaced'), crawlTotal: sum('crawlTotal'), crawlDone: sum('crawlDone'),
    reg: { total: all.size, done: all.size - left.size }, eta: etas[0] || null, pct: +(V.reduce((n, v) => n + v.pct * v.total, 0) / Math.max(1, items.length)).toFixed(1),
    review: sum('review'), notify: g.notify ? { email: !!g.notify.email, sent: !!g.notify.sent } : null, skus: [], items, file: null,
    dlLock: V.every((v) => v.file) ? null : (V.find((v) => v.dlLock) || {}).dlLock || null,
    check: { skipModels: V.reduce((n, v) => n + ((v.check || {}).skipModels || 0), 0), skipRows: V.reduce((n, v) => n + ((v.check || {}).skipRows || 0), 0),
      confirmed: us.filter((u) => u.some((x) => x.check === 'ok') && u.every((x) => ['ok', 'removed'].includes(x.check) || J._skipped(x))).length, removed: us.filter((u) => every(u, 'removed')).length, changes: us.filter((u) => every(u, 'changes')).length,
      changesGate: (file0.check || {}).changesGate, finalCheck: V.every((v) => v.check && v.check.finalCheck) ? file0.check.finalCheck : null, buChecks: buChecks(V), dl: dlOf(g) },
    share: J.shareInfo(g), fixShare: J.shareInfo(g, 'fix'),
    approval: done ? { gate: V.some((v) => v.approval && v.approval.gate), pending: V.reduce((n, v) => n + ((v.approval || {}).pending || 0), 0), models: [...new Set(V.flatMap((v) => (v.approval || {}).models || []))].slice(0, 20) } : null };
}
// BU 체크리스트: 그 BU 가 있는 마켓플레이스 모두에서 확인했을 때만 확인된 것
function buChecks(V) {
  const out = {};
  for (const bu of new Set(V.flatMap((v) => Object.keys((v.check || {}).buChecks || {})))) {
    const has = V.filter((v) => ((v.check || {}).dl || { bus: [] }).bus.some((x) => x.bu === bu));
    if (has.length && has.every((v) => v.check.buChecks[bu])) out[bu] = has.map((v) => v.check.buChecks[bu]).sort((a, b) => b.at - a.at)[0];
  }
  return out;
}
// 받기 메뉴의 BU 별 남은 수 — 제품은 마켓플레이스를 합쳐 하나로 센다. 어느 한 곳이라도 남았으면 남은 것
function dlOf(g) {
  const kids = g.list.filter((j) => j.status === 'ready');
  if (!kids.length || kids.length !== g.list.length) return null;
  const seen = new Map();   // 제품 → { bu, left, gone }
  for (const j of kids) {
    const open = J._reviewLeft(j);
    for (const u of J._units(j.items)) {
      const it = u[0], k = it.bundle ? `b:${j.channel}:${it.row}` : it.slug || it.url || `r:${j.channel}:${it.row}`;
      const x = seen.get(k) || { bu: J._buOf(it), left: false, gone: true, decide: false };
      if (open(u)) x.left = true;
      if (!u.every(J._skipped)) x.gone = false;
      if (!J._noDecision(u)) x.decide = true;
      seen.set(k, x);
    }
  }
  const count = (xs) => ({ ok: xs.filter((x) => !x.gone && !x.left).length, left: xs.filter((x) => x.left).length }), states = kids.map((j) => J.buState(j));
  const list = [...seen.values()];
  return { ...count(list), bus: J._BUS.map((bu) => [bu, list.filter((x) => x.bu === bu && x.decide)]).filter(([, xs]) => xs.length)
    .map(([bu, xs]) => ({ bu, n: xs.length, ...count(xs), checked: states.every((s) => { const b = s.bus.find((y) => y.bu === bu); return !b || b.checked; }) })) };
}

// ── 결정 ──
const byPart = (g, rows) => {
  const m = new Map();
  for (const n of rows) { const { ch, row } = dec(n), j = ch && g.kids[ch]; if (!j) continue; if (!m.has(j)) m.set(j, []); m.get(j).push(row); }
  return m;
};
async function checkAction(g, rows, action, by, override, reviewed, meta = {}) {
  if (g.list.some(running) && action !== 'remove') { if ([...byPart(g, rows).keys()].some(running)) return { error: 'job is not ready', status: 409 }; }
  const want = new Set(rows), all = unitsOf(withPart(g)), hit = all.map((u) => u.filter((it) => want.has(it.row))).filter((u) => u.length);
  if (!hit.length) return { error: 'not found', status: 404 };
  let take = hit.flat(), skipped = [];
  if (action === 'ok') {
    // 이미 승인한 것은 다시 적지 않는다 (승인한 사람 · 시각이 바뀌지 않게)
    take = take.filter((it) => it.check !== 'ok');
    if (hit.length > 1) {   // 여러 제품을 한 번에: 잘리는 제품 · 마켓플레이스마다 다른 제품은 하나씩 열어 본 뒤에 (화면도 빼고 보내지만 여기서 한 번 더)
      const opened = new Set((Array.isArray(meta.opened) ? meta.opened : []).map(Number));
      const no = new Set(all.filter((u) => u.some((it) => want.has(it.row)) && (differs(u) || u.some((it) => live(it) && isCut(it) && it.check !== 'ok'))
        && !u.filter((it) => live(it) && it.check !== 'ok').every((it) => opened.has(it.row))).flat().map((it) => it.row));
      skipped = take.filter((it) => no.has(it.row)).map((it) => it.row);
      take = take.filter((it) => !no.has(it.row));
    }
    if (!take.length) return skipped.length ? { error: 'Open these products first', status: 409, code: 'open_first', skipped } : { ok: true, skipped };
  } else if (action === 'undo') { const d = take.filter((it) => it.check); if (d.length) take = d; }
  const partial = [];
  let ok = 0;
  for (const [j, rs] of byPart(g, take.map((it) => it.row))) {
    const seen = reviewed ? Object.fromEntries(rs.map((r) => [r, reviewed[enc(j.channel, r)]])) : reviewed;
    const r = await J.checkAction(j, rs, action, by, override, seen, { ...meta }).catch((e) => ({ error: e.message, status: 500 }));
    if (r.error) partial.push({ channel: j.channel, rows: rs.map((x) => enc(j.channel, x)), error: r.error, code: r.code, status: r.status, missing: r.missing }); else ok++;
  }
  if (ok) await noteSum(g).catch((e) => console.warn('[bulk-group] sum', g.id, e.message));
  if (!ok) return partial[0];
  return { ok: true, ...(skipped.length ? { skipped } : {}), ...(partial.length ? { partial: partial.map(({ status, missing, ...x }) => x) } : {}) };
}
async function finalCheck(g, list, by, meta = {}) {
  let done = 0, first = null;
  for (const j of g.list) {
    if (meta.bu != null) {   // 그 BU 가 있고 · 다 끝났고 · 아직 확인 전인 마켓플레이스만 — 아직 남은 곳은 그곳이 끝났을 때
      const st = ((J.buState(j) || { bus: [] }).bus).find((x) => x.bu === String(meta.bu));
      if (!st) continue;
      if (st.checked) { done++; continue; }
      if (st.left) { first = first || { status: 409, error: 'This BU still has products to review', code: 'bu_not_done' }; continue; }
    }
    const r = await J.finalCheck(j, list, by, { ...meta });
    if (r.error) first = first || r; else done++;
  }
  return done ? { ok: true } : first || { status: 400, error: 'unknown BU', code: 'unknown_bu' };
}

// 지난 업로드 목록의 수 (제품을 합쳐 센 것) — 목록에서 작업을 모두 읽지 않게 묶음에 적어 둔다
async function noteSum(g) {
  const us = unitsOf(withPart(g)).filter((u) => !J._noDecision(u));
  g.sum = { N: us.length, n: us.filter((u) => u.every((x) => x.check === 'ok' || x.check === 'removed' || J._skipped(x))).length };
  await save(g);
}

// ── 한 행짜리 일은 그 작업으로 ──
const at = (j, row) => { if (!j || !j.isGroup) return { j, row }; const x = dec(row); return { j: (x.ch && j.kids[x.ch]) || null, row: x.row }; };
const NOROW = { status: 404, error: 'row not found' };
const rowFn = (name) => async (g, row, ...a) => { const x = at(g, row); if (!x.j) return NOROW; const r = await J[name](x.j, x.row, ...a); return r && r.row != null ? { ...r, row } : r; };
// Shopee SG 글 편집은 Shopee 작업만 (행 번호는 +0 이라 그대로)
const sgFn = (name) => async (g, ...a) => (g.kids.shopee ? J[name](g.kids.shopee, ...a) : { status: 404, error: 'not a Shopee SG review job' });
async function reviewTexts(g) {
  const out = {};
  for (const j of g.list) for (const [r, x] of Object.entries(await J.reviewTexts(j))) out[enc(j.channel, +r)] = x;
  return out;
}

// ── Fix (빌더) ──
//   같은 내용으로 수정 요청된 제품은 한 번만 고친다: 목록에 한 줄, 저장하면 같은 제품의 다른 마켓플레이스에도.
//   Lazada · TikTok 빌더의 HTML 에는 리스팅 문구가 들어 있어 Shopee 로는 옮기지 않는다 (Shopee 를 먼저 연다)
//   설명 글을 한쪽만 고쳐 둔 제품은 따로 (2026-12-28) — 그 마켓플레이스에서 고친 글을 덮어쓰지 않게
const descOf = (it) => (it.descEdit && it.descEdit.text) || '';
const twinsOf = (g, it) => (it.bundle || it.check !== 'changes' ? [] : withPart(g).filter((x) => x.part !== it.part && x.slug === it.slug && !x.bundle && x.check === 'changes' && x.hash === it.hash && descOf(x) === descOf(it) && (it.channel === 'shopee' || x.channel !== 'shopee')));
function fixView(g) {
  const all = withPart(g), byRow = new Map(all.map((it) => [it.row, it])), out = [], covered = new Set();
  const many = new Map(); for (const it of all) if (!it.bundle) { const s = many.get(it.slug) || new Set(); s.add(it.channel); many.set(it.slug, s); }
  for (const j of g.list) for (const u of J.fixView(j).units) {
    const row = enc(j.channel, u.row); if (covered.has(row)) continue;
    const it = byRow.get(row), tw = twinsOf(g, it), rows = [...u.rows.map((r) => enc(j.channel, r)), ...tw.map((x) => x.row)];
    rows.forEach((r) => covered.add(r));
    const chs = [...new Set([j.channel, ...tw.map((x) => x.channel)])];
    out.push({ ...u, row, rows, channel: j.channel, channels: chs, model: (many.get(it.slug) || new Set()).size > 1 ? `${u.model} · ${chs.map((c) => NAMES[c]).join(' + ')}` : u.model });
  }
  return { v: version(g), status: g.status, channel: g.list[0].channel, country: g.country, group: true, units: out };
}
async function fixSave(g, row, html, who, desc) {
  const x = at(g, row); if (!x.j) return NOROW;
  const it = withPart(g).find((y) => y.row === row), tw = it ? twinsOf(g, it) : [];
  // 화면이 본 표 (fixPdp 의 seen): 첫 줄 = 이 행, 그 뒤 = 함께 저장되는 다른 마켓플레이스. 하나라도 그 뒤 바뀌었으면 아무 데도 저장하지 않는다
  const [mine, ...rest] = String(who.seen || '').split('\n'), saw = new Map(rest.map((l) => { const i = l.indexOf(' '); return [+l.slice(0, i), l.slice(i + 1)]; }));
  for (const y of tw) if (saw.has(y.row) && saw.get(y.row) !== seenAt(g, y.row)) return { status: 409, error: 'someone else changed this product after it was opened', code: 'changed' };
  who = { ...who, seen: mine, parts: [it, ...tw].filter(Boolean).map((y) => y.channel), set: require('./fix-snapshots').newId() };   // set: 함께 저장한 것은 함께 되돌린다 (fixUndo)
  const r = await J.fixSave(x.j, x.row, html, who, desc);
  if (r.error) return r;
  const seen = new Set(); let now = r.seen;
  for (const y of tw) {   // 같은 작업에 같은 제품의 행이 여럿이면 한 번만 (fixSave 가 그 제품의 행을 함께 고친다)
    if (seen.has(y.part)) continue; seen.add(y.part);
    const s = at(g, y.row), q = await J.fixSave(s.j, s.row, html, { ...who, seen: saw.get(y.row) || '' }, r.text ? desc : undefined, r.text);   // 글이 그대로면 옮기지 않는다 — 칸마다 띄어쓰기가 달라 그쪽에서는 바뀐 글로 보인다 (#408)
    if (q.error) console.warn('[bulk-group] fix twin', g.id, y.channel, y.srcRow, q.error);   // 그 마켓플레이스는 수정 요청으로 남는다 — 따로 고칠 수 있다
    now += `\n${y.row} ${q.seen || saw.get(y.row) || ''}`;
  }
  return { ...r, seen: now };
}

const seenAt = (g, row) => { const s = at(g, row); return s.j ? J.fixSeen(s.j, s.row) : ''; };
const seenRest = (g, row) => { const it = withPart(g).find((y) => y.row === row); return it ? twinsOf(g, it).map((y) => `\n${y.row} ${seenAt(g, y.row)}`).join('') : ''; };
async function fixPdp(g, row) { const rest = seenRest(g, row), r = await rowFn('fixPdp')(g, row); return r.seen ? { ...r, seen: r.seen + rest } : r; }

/** 되돌리기: 함께 저장한 다른 마켓플레이스도. 그 뒤 승인했거나 또 고친 곳은 그대로 두고 어디인지 알린다 → { ok, skipped: [{ channel, code }] } */
async function fixUndo(g, row, id, who) {
  const x = at(g, row); if (!x.j) return NOROW;
  const it = withPart(g).find((y) => y.row === row), set = it && it.fixUndo && it.fixUndo.id === id ? it.fixUndo.set : '', seen = new Set(it ? [it.part] : []);
  const tw = set ? withPart(g).filter((y) => y.fixUndo && y.fixUndo.set === set && !seen.has(y.part) && seen.add(y.part)).map((y) => ({ row: y.row, channel: y.channel, id: y.fixUndo.id })) : [];
  const r = await J.fixUndo(x.j, x.row, id, who); if (r.error) return r;
  // 함께 저장했는데 그 뒤 따로 또 저장한 곳은 그대로 둔다
  const skipped = (it && set && it.fixUndo.parts || []).filter((c) => c !== it.channel && !tw.some((y) => y.channel === c) && withPart(g).some((y) => y.channel === c && y.slug === it.slug && y.fixUndo && y.fixUndo.at > it.fixUndo.at)).map((channel) => ({ channel, code: 'changed' }));
  for (const y of tw) { const s = at(g, y.row), q = await J.fixUndo(s.j, s.row, y.id, who).catch((e) => ({ error: e.message })); if (q.error) skipped.push({ channel: y.channel, code: q.code || 'other' }); }
  return { ...r, skipped };
}

// 빠진 것 넣기 (2026-12-24, bulk-jobs.js missingAdd): 보고 있는 마켓플레이스에 넣고, 같은 제품의 다른 마켓플레이스에도 — LG.com 에서 빠진 것은 같은 크롤에서 빠진 것이라
//   대개 함께 빠져 있다. 이미 있는 곳 · 승인했거나 뺀 곳은 건너뛰고 화면에 어디에 넣었는지 알린다
const sameElse = (g, row) => { const all = withPart(g), it = all.find((y) => y.row === row), seen = new Set(it ? [it.part] : []); return !it || it.bundle ? [] : all.filter((y) => y.slug === it.slug && !y.bundle && !seen.has(y.part) && seen.add(y.part)); };
async function missingAdd(g, row, x, who) {
  const a = at(g, row); if (!a.j) return NOROW;
  const r = await J.missingAdd(a.j, a.row, x, who); if (r.error) return r;
  const channels = [a.j.channel], skipped = [];
  await Promise.all(sameElse(g, row).map(async (y) => {
    const s = at(g, y.row), q = await J.missingAdd(s.j, s.row, { ...x, other: true }, who).catch((e) => ({ error: e.message, code: 'other' }));
    if (q.error) skipped.push({ channel: y.channel, code: q.code || 'other' }); else if (!q.had) channels.push(y.channel);
  }));
  return { ...r, channels: CHANNELS.filter((c) => channels.includes(c)), skipped };
}
async function missingUndo(g, row, id, who) {
  const a = at(g, row); if (!a.j) return NOROW;
  const r = await J.missingUndo(a.j, a.row, id, who); if (r.error) return r;
  for (const y of sameElse(g, row)) if ((y.added || []).some((k) => k.id === id)) { const s = at(g, y.row); await J.missingUndo(s.j, s.row, id, who); }
  return r;
}
async function missingMove(g, row, id, after, who) {   // 같은 섹션이 없는 마켓플레이스는 그 자리 그대로
  const a = at(g, row); if (!a.j) return NOROW;
  const r = await J.missingMove(a.j, a.row, id, after, who); if (r.error) return r;
  for (const y of sameElse(g, row)) if ((y.added || []).some((k) => k.id === id)) { const s = at(g, y.row); await J.missingMove(s.j, s.row, id, after, who); }
  return r;
}
async function missingRetry(g, row, who) {
  const a = at(g, row); if (!a.j) return NOROW;
  const r = await J.missingRetry(a.j, a.row, who); if (r.error) return r;
  for (const y of sameElse(g, row)) if (y.missErr || y.missing) { const s = at(g, y.row); await J.missingRetry(s.j, s.row, who); }
  return r;
}

// ── Activity: 작업들의 기록 + 묶음의 기록(공유 · 메일). 한 번의 결정이 마켓플레이스마다 남긴 줄은 한 줄로 ──
async function events(id, { row, slug, limit = 200 } = {}, forJob) {
  const g = await get(id);
  if (!g) return null;
  const want = row != null ? dec(row) : null, out = [];
  for (const j of g.list) {
    if (want && want.ch !== j.channel) continue;
    for (const x of await forJob(j.id, { row: want ? want.row : undefined, slug, limit })) out.push({ ...x, channel: j.channel, rows: (x.rows || []).map((r) => enc(j.channel, r)) });
  }
  if (!want) out.push(...await forJob(id, { slug, limit }));
  out.sort((a, b) => b.at - a.at);
  const kept = [];
  for (const x of out) {
    const y = x.channel && x.slug ? kept.slice(-60).find((p) => p.slug === x.slug && p.action === x.action && p.by === x.by && p.channel && !p.channels.includes(x.channel) && p.at - x.at < 10000 && p.comment === x.comment) : null;
    if (y) { y.channels.push(x.channel); y.rows.push(...x.rows); } else kept.push({ ...x, ...(x.channel ? { channels: [x.channel] } : {}) });
  }
  return kept.slice(0, limit);
}

// ── 목록 ──
async function listGroups({ country } = {}) {
  const ids = new Set(groups.keys());
  try { for (const f of fs.readdirSync(DIR())) { const m = /^([0-9a-f]{16})\.json$/.exec(f); if (m) ids.add(m[1]); } } catch (_) {}
  if (store.enabled && store.enabled()) for (const k of (await (store.listRemoteSoon || store.listRemote)('bulk/groups/').catch(() => new Map())).keys()) { const m = /([0-9a-f]{16})\.json$/.exec(k); if (m) ids.add(m[1]); }
  const gs = [];
  const todo = [...ids];
  for (let i = 0; i < todo.length; i += 16) gs.push(...(await Promise.all(todo.slice(i, i + 16).map((id) => load(id)))).filter((g) => g && (!country || g.country === country)));
  const jobs = await J.listJobs({ country }), kid = new Map(jobs.map((x) => [x.id, x]));   // 작업 요약은 이미 기억해 둔 것 (작업을 새로 열지 않는다)
  // 버튼이 하나가 되어(2026-12-24) 예전에 마켓플레이스 하나로 올린 작업도 같은 목록에 — 묶음에 든 작업은 묶음으로만
  const inG = new Set(gs.flatMap((g) => Object.values(g.jobs)));
  return jobs.filter((x) => !inG.has(x.id)).map((x) => ({ ...x, channels: [x.channel].filter(Boolean) })).concat(gs.map((g) => {
    const ks = CHANNELS.map((c) => kid.get(g.jobs[c])).filter(Boolean); if (!ks.length) return null;
    const is = (s) => ks.some((x) => x.state === s), all = (s) => ks.every((x) => x.state === s);
    const state = is('prep') ? 'prep' : all('fail') ? 'fail' : all('stop') ? 'stop' : all('got') ? 'got' : ks.every((x) => ['ready', 'got'].includes(x.state)) ? 'ready' : 'review';
    const add2 = (k) => ks.reduce((n, x) => n + x[k], 0), s = state === 'review' && g.sum ? g.sum : { n: add2('n'), N: add2('N') };
    return { id: g.id, file: ks.map((x) => x.file).join(' · '), files: Object.fromEntries(ks.map((x) => [x.channel, x.file])), channels: ks.map((x) => x.channel), by: g.by || (g.createdBy && g.createdBy.name) || '', at: g.at || 0,
      rows: add2('rows'), country: g.country, channel: 'multi', state, n: s.n, N: s.N, ...(g.hidden ? { hidden: true } : {}) };
  }).filter(Boolean)).sort((a, b) => b.at - a.at);
}

// ── 끝났을 때: 메일은 묶음에 한 통 ──
const mailing = new Set();
async function mailIfDone(g) {
  const to = g.notify && g.notify.email;
  if (!to || g.notify.sent || mailing.has(g.id) || g.list.some(running) || !J.mailReady()) return;
  mailing.add(g.id);
  try {
    const m = require('./bulk-mail').build({ id: g.id, status: g.status, check: g.check, lang: g.lang, notify: g.notify, outName: g.outName, items: unitsOf(g.items).map((u) => u.find((x) => x.status !== 'ok') || u[0]) },
      { base: (process.env.PUBLIC_BASE_URL || g.base || '').replace(/\/$/, ''), reviewRequired: true });
    await J.postMail({ to: [to], subject: m.subject, html: m.html, text: m.text, ...(m.attachments && m.attachments.length ? { attachments: m.attachments } : {}) });
    g.notify.sent = true;
    await save(g);
  } finally { mailing.delete(g.id); }
}
async function setNotify(g, email, lang) {
  g.notify = { email, lang: lang || g.lang || 'en' };
  await save(g);
  await mailIfDone(g);
  return g;
}
/** 작업 하나가 끝날 때마다 (bulk-jobs.js start) */
async function childDone(j) {
  if (!j.group) return;
  const g = await get(j.group);
  if (!g) return;
  J._touch(g);
  await noteSum(g);
  await mailIfDone(g);
}
async function cancel(g) {
  let n = 0;
  for (const j of g.list) if (await J.cancel(j)) n++;
  if (n) await save(g);
  return n > 0;
}
/** 묶음이 바뀔 때까지 — 묶음 자신이나 작업 가운데 하나라도 */
function whenChanged(id, v, ms) {
  const g = groups.get(id);
  if (!g) return J.whenChanged(id, v, ms);
  if (version(g) !== v) return Promise.resolve(true);
  return Promise.race([J.whenChanged(id, J.version(id), ms), ...g.list.map((j) => J.whenChanged(j.id, J.version(j.id), ms))]);
}

/** bulk-jobs.js 가 내보내는 함수를 감싼다: 첫 인자가 묶음이면 여기 함수로. 그 파일 안에서 서로 부르는 것은 그대로다 */
function attach(mod) {
  B = mod; J = { ...mod };
  const FN = { jobView, checkAction, finalCheck, reviewTexts, cancel, setNotify, fixView, fixSave, fixUndo, missingAdd, missingUndo, missingMove, missingRetry, persistNow: save, countryOf: (g) => g.country,
    asisOf: rowFn('asisOf'), fixPdp, sgTextOf: rowFn('sgTextOf'), textSave: rowFn('textSave'), textDone: rowFn('textDone'), textsSave: sgFn('textsSave'), sectionSave: sgFn('sectionSave'), sgSections: sgFn('sgSections') };
  for (const [k, f] of Object.entries(FN)) { const orig = mod[k]; mod[k] = (j, ...a) => (j && j.isGroup ? f(j, ...a) : orig(j, ...a)); }
  mod.getJob = async (id) => (isGid(id) && (await get(id))) || J.getJob(id);
  mod.whenChanged = (id, v, ms) => (isGid(id) ? whenChanged(id, v, ms) : J.whenChanged(id, v, ms));
  const stale = mod.forgetStale;
  mod.forgetStale = () => { groups.clear(); return stale(); };
  mod.at = at;
  mod.creatorsOf = (j) => (j.isGroup ? j.creators : [j.createdBy && j.createdBy.id]);
}

module.exports = { attach, create, add, get, isGid, events, listGroups, childDone, enc, dec, CHANNELS, _plain: plain, _reset: () => { groups.clear(); textKeys.clear(); } };
