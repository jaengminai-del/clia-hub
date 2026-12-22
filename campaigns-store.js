/**
 * campaigns-store.js — 캠페인 · 콘텐츠 4종 · 버전 · 검수 저장 (2026-12-16, staging 먼저)
 *
 * 저장: CAMPAIGNS_DIR (기본 $TMPDIR/clia-campaigns)/campaigns.json + files/<캠페인 id>/<파일 id> · 버킷 campaigns/… (crawl-store — 재배포 뒤에도 남는다).
 *   requests-store.js 와 같은 방식 · 서버 한 대 기준. ACCOUNTS off 면 campaigns-routes.js 가 아예 부르지 않는다.
 * 모양:
 *   { id:'CMP-3', name, corp:'th', market, start, end, reviewBy, producer, products:[{ model, cat, url, price }], at, updated,
 *     requester: { accountId, displayName },
 *     contents: { shopinshop|gallery|banner|pdp: { status, versions:[{ n, at, by, files:[파일], review:{ state, by, at, note }|null, comments:[{ id, x, y, f, text, by, byId, at, sent, shape?:{ t:box,w,h | t:pen,p:[[x,y]] } (% of the image), fixed? }] }], draft:[파일] } },
 *     log:[{ at, who, act, what }], undo:[{ byId, at, logLen, snap:[{ kind, status, review, comments }] }] }
 *   파일: { id, name, w, h, size, type, slot } — 그림은 files/<캠페인>/<id>
 *   PDP = 제품마다 HTML 하나 (type text/html · slot = 모델 소문자, 2026-12-22). 코멘트 el = { path, kind: text|picture|section, label } — HTML 에서 고른 곳
 *   contents[k].works: { <칸>: { at, by, size, builder, title } } — OBS 빌더 작업 저장본 요약 (본문 files/<캠페인>/work-<kind>-<칸>.json, putWork · getWork)
 *   상태: not_started · in_progress · in_review · changes · approved (화면 말은 campaign/index.html)
 * 2026-12-17 장혁님 (2): 이름 캠페인 → 요청 (Requests · 새 번호 REQ-n, 예전 CMP-n 그대로) · 제품 표에 사용자 열 (cols · products[].x) · 기간은 선택 ·
 *   producer = 받는 제작사 이름 (가입 때 회사, 알림은 그 회사 에디터)
 * 2026-12-17 장혁님: 브리프 (brief 글 + refs 참고 링크) · 콘텐츠별 마감일 (contents[k].due, reviewBy = 가장 이른 마감) ·
 *   알림 (D.inbox — 등록 → 제작자 / 검수 요청 → 요청자 / 수정 요청 · 승인 → 보낸 제작자 / 브리프 · 마감 변경 → 제작자). 메일은 campaigns-routes.js
 *   inbox: [{ id, to(계정 id), at, cmp, ev, kinds, by, read }] — 계정마다 최근 200개
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const DIR = () => process.env.CAMPAIGNS_DIR || path.join(os.tmpdir(), 'clia-campaigns');
const fp = (...n) => path.join(DIR(), ...n);
const bucket = () => require('./crawl-store');

const KINDS = ['shopinshop', 'gallery', 'banner', 'pdp'];
const STATUS = require('./shared/status.js');   // 상태 이름 · 차례 = 화면과 같은 파일 (2026-12-18)
const STATUSES = STATUS.ORDER;
const BLOCKING = STATUS.BLOCKING;   // 캠페인 전체 승인을 막는 상태 = 제작자 차례 (not_started · in_progress · changes)

let D = null;          // { next, campaigns: [], inbox: [] }
let loading = null;
async function pull(key, abs) {   // 로컬에 없으면(재배포 직후) 버킷에서
  if (fs.existsSync(abs)) return;
  const buf = await bucket().getBuffer(key).catch(() => null);
  if (buf && !fs.existsSync(abs)) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, buf); }
}
function load() {
  if (!loading) loading = (async () => {
    await pull('campaigns/campaigns.json', fp('campaigns.json')).catch(() => {});
    try { D = JSON.parse(fs.readFileSync(fp('campaigns.json'), 'utf8')); } catch (_) { D = null; }
    if (!D || !Array.isArray(D.campaigns)) D = { next: 1, campaigns: [] };
    if (!Array.isArray(D.inbox)) D.inbox = [];
    D.next = Math.max(D.next || 1, ...D.campaigns.map((c) => +String(c.id).split('-').pop() + 1 || 1));
  })();
  return loading;
}
function save() {
  fs.mkdirSync(DIR(), { recursive: true });
  const body = JSON.stringify(D, null, 1);
  fs.writeFileSync(fp('campaigns.json.tmp'), body); fs.renameSync(fp('campaigns.json.tmp'), fp('campaigns.json'));
  bucket().putBuffer('campaigns/campaigns.json', Buffer.from(body), 'application/json').catch((e) => console.warn('[campaigns] 버킷 저장 실패', e.message));
}

const person = (a) => (a ? { accountId: a.id, displayName: a.name || a.email } : null);
const nameOf = (a) => (a && (a.name || a.email)) || 'Someone';
const latest = (ct) => ct.versions[ct.versions.length - 1] || null;
const get = (id) => D.campaigns.find((c) => !c.removed && c.id === String(id || '').toUpperCase()) || null;
const all = () => D.campaigns.filter((c) => !c.removed);
function log(c, actor, act, what) { c.log.push({ at: Date.now(), who: nameOf(actor), act, what }); c.updated = Date.now(); }

/** 새 캠페인 — 값 검사는 campaigns-routes.js 가 끝낸 뒤 */
function create(actor, f) {
  const n = D.next++;
  const contents = {};
  for (const k of KINDS) if (f.kinds.includes(k)) contents[k] = { status: 'not_started', due: (f.dues || {})[k] || f.reviewBy, versions: [], draft: [] };
  const c = { id: `REQ-${n}`, name: f.name, corp: f.corp, market: f.market, start: f.start, end: f.end, reviewBy: f.reviewBy, producer: f.producer,
    brief: f.brief || '', refs: f.refs || [], cols: f.cols || [], products: f.products, at: Date.now(), updated: Date.now(), requester: person(actor), contents, log: [], undo: [] };
  c.reviewBy = firstDue(c);
  log(c, actor, 'registered', `the request · ${f.products.length} product${f.products.length === 1 ? '' : 's'}`);
  D.campaigns.push(c);
  save();
  return c;
}

/** Delete a request (2026-12-22): it leaves every list. The record and its files stay in storage, so a mistake can be undone by hand */
function remove(c, actor) {
  c.removed = { at: Date.now(), by: actor.id };
  log(c, actor, 'deleted', 'the request');
  save();
}

const firstDue = (c) => Object.values(c.contents).map((x) => x.due).filter(Boolean).sort()[0] || c.reviewBy;
/** 브리프 · 참고 링크 · 마감일 고치기 (요청자). 바뀐 것 이름 목록 */
function update(c, actor, f) {
  const changed = [];
  if (f.brief != null && f.brief !== (c.brief || '')) { c.brief = f.brief; changed.push('brief'); }
  if (f.refs && JSON.stringify(f.refs) !== JSON.stringify(c.refs || [])) { c.refs = f.refs; changed.push('links'); }
  for (const [k, d] of Object.entries(f.dues || {})) if (c.contents[k] && d && c.contents[k].due !== d) { c.contents[k].due = d; changed.push(`${k} due ${d}`); }
  if (!changed.length) return changed;
  c.reviewBy = firstDue(c);
  log(c, actor, 'updated', changed.join(' · '));
  save();
  return changed;
}

// ── 알림함 ──
const INBOX_MAX = 200;
function notifyIn(c, ev, toIds, actor, kinds = []) {
  const ids = [...new Set(toIds.filter((x) => x && (!actor || x !== actor.id)))];
  if (!ids.length) return [];
  for (const to of ids) D.inbox.push({ id: crypto.randomBytes(6).toString('hex'), to, at: Date.now(), cmp: c.id, ev, kinds, by: nameOf(actor), read: false });
  const per = {};
  for (let i = D.inbox.length - 1; i >= 0; i--) { const m = D.inbox[i]; per[m.to] = (per[m.to] || 0) + 1; if (per[m.to] > INBOX_MAX) D.inbox.splice(i, 1); }
  save();
  return ids;
}
const inbox = (uid) => D.inbox.filter((m) => m.to === uid).sort((a, b) => b.at - a.at);
function markRead(uid, ids) {
  let n = 0;
  for (const m of D.inbox) if (m.to === uid && !m.read && (!ids || ids.includes(m.id))) { m.read = true; n++; }
  if (n) save();
  return n;
}

// ── 그림 크기 (PNG · JPEG 머리만 읽는다) ──
function imageSize(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { type: 'image/png', w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { type: 'image/jpeg', w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
    return { type: 'image/jpeg', w: 0, h: 0 };
  }
  if (buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { type: 'image/webp', w: 0, h: 0 };
  return null;
}
const safeName = (s) => String(s || 'file.png').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/^\.+/, '').slice(-120) || 'file.png';

// ── PDP HTML (2026-12-22): one HTML file per product. The page is shown to the reviewer in a sandboxed frame, scripts never run ──
const HTML = 'text/html', MAX_HTML_BYTES = 8 * 1024 * 1024;
function isHtml(buf) {
  if (!buf.length || buf.includes(0)) return false;
  return /^\uFEFF?\s*(<!--[\s\S]*?-->\s*)*<(!doctype html|html|head|meta|body|style|link|div|section|article|main|table|center|img|p|h[1-6])\b/i.test(buf.toString('utf8', 0, 4000));
}
const productSlots = (c) => (c.products || []).map((p) => String(p.model).toLowerCase());
/** PDP, product by product: todo · added · fix (n comments, a new file is needed) · same (kept from the version before) */
function pdpItems(c) {
  const ct = c.contents.pdp, v = latest(ct), locked = ['in_review', 'approved'].includes(ct.status);
  const find = (list, slot) => (list || []).find((f) => f.type === HTML && f.slot === slot);
  return productSlots(c).map((slot, i) => {
    const model = c.products[i].model, d = !locked && find(ct.draft, slot), old = v && find(v.files, slot);
    const n = v && old && ct.status === 'changes' ? v.comments.filter((m) => m.f === v.files.indexOf(old)).length : 0;
    if (d) return { model, state: 'added', file: d.id, n };
    if (old) return { model, state: locked ? 'added' : n ? 'fix' : 'same', file: old.id, n };
    return { model, state: 'todo', file: null, n: 0 };
  });
}
const hasHtml = (ct) => (ct.draft || []).some((f) => f.type === HTML);
const pdpReady = (c) => { const ct = c.contents.pdp; return !['in_review', 'approved'].includes(ct.status) && hasHtml(ct) && pdpItems(c).every((x) => x.state === 'added' || x.state === 'same'); };

/** 제작자가 올린 그림 → 그 콘텐츠의 draft (같은 칸은 바꾼다). 그림이 아니면 null. PDP 는 제품 HTML 도 (제품을 모르면 null) */
function addDraft(c, kind, actor, { name, slot, buf }) {
  let info = imageSize(buf);
  if (!info && kind === 'pdp' && buf.length <= MAX_HTML_BYTES && productSlots(c).includes(String(slot || '').toLowerCase()) && isHtml(buf)) { info = { type: HTML, w: 0, h: 0 }; slot = String(slot).toLowerCase(); }
  if (!info) return null;
  const ct = c.contents[kind];
  const f = { id: crypto.randomBytes(10).toString('hex'), name: safeName(name), w: info.w, h: info.h, size: buf.length, type: info.type, slot: String(slot || '').slice(0, 60) || null, by: nameOf(actor), at: Date.now() };
  fs.mkdirSync(fp('files', c.id), { recursive: true });
  fs.writeFileSync(fp('files', c.id, f.id), buf);
  bucket().putBuffer(`campaigns/files/${c.id}/${f.id}`, buf, info.type).catch((e) => console.warn('[campaigns] 파일 버킷 저장 실패', e.message));
  ct.draft = (ct.draft || []).filter((x) => !f.slot || x.slot !== f.slot);
  ct.draft.push(f);
  if (ct.status === 'not_started') ct.status = 'in_progress';
  c.updated = Date.now();
  save();
  return f;
}
function removeDraft(c, kind, fileId) {
  const ct = c.contents[kind], before = (ct.draft || []).length;
  ct.draft = (ct.draft || []).filter((x) => x.id !== fileId);
  if (ct.draft.length !== before) { c.updated = Date.now(); save(); return true; }
  return false;
}
function start(c, kind) {
  const ct = c.contents[kind];
  if (ct.status !== 'not_started') return false;
  ct.status = 'in_progress'; c.updated = Date.now(); save();
  return true;
}
/** draft → 새 버전 (검수 요청). 보낸 콘텐츠 목록 */
function send(c, kinds, actor) {
  const sent = [];
  for (const k of kinds) {
    const ct = c.contents[k];
    if (!ct || !(ct.draft || []).length || ct.status === 'approved' || ct.status === 'in_review') continue;
    let files = ct.draft;
    if (k === 'pdp' && hasHtml(ct)) {   // every product, in the order of the request: new files + the ones nobody commented on
      if (!pdpReady(c)) continue;
      const known = [...ct.draft, ...(latest(ct) ? latest(ct).files : [])];
      files = pdpItems(c).map((x) => known.find((f) => f.id === x.file));
    }
    const n = (latest(ct) ? latest(ct).n : 0) + 1;
    ct.versions.push({ n, at: Date.now(), by: nameOf(actor), byId: actor && actor.id, files, review: null, comments: [] });
    ct.draft = []; ct.status = 'in_review';
    sent.push(`${k} v${n}`);
  }
  if (sent.length) { log(c, actor, 'sent', sent.join(' · ')); save(); }
  return sent;
}
function addComment(c, kind, actor, { x, y, f, text, shape, el }) {
  const v = latest(c.contents[kind]);
  const m = { id: crypto.randomBytes(6).toString('hex'), x, y, f, text, by: nameOf(actor), byId: actor.id, at: Date.now(), sent: false, ...(shape ? { shape } : {}), ...(el ? { el } : {}) };
  v.comments.push(m); c.updated = Date.now(); save();
  return m;
}
function removeComment(c, kind, actor, id) {
  const v = latest(c.contents[kind]);
  const i = v.comments.findIndex((m) => m.id === id && m.byId === actor.id && !m.sent);
  if (i < 0) return false;
  v.comments.splice(i, 1); c.updated = Date.now(); save();
  return true;
}
/** The producer ticks a comment off while fixing (only while changes are requested, newest version) */
function setFixed(c, kind, id, fixed) {
  const m = latest(c.contents[kind]).comments.find((z) => z.id === id);
  if (!m) return false;
  if (fixed) m.fixed = true; else delete m.fixed;
  c.updated = Date.now(); save();
  return true;
}
/** 검수 (콘텐츠 하나 또는 여러 개 — 캠페인 전체). state: approved | changes */
function review(c, kinds, actor, state, note) {
  const snap = kinds.map((k) => { const ct = c.contents[k], v = latest(ct); return { kind: k, n: v.n, status: ct.status, review: v.review, comments: v.comments.length }; });
  for (const k of kinds) {
    const ct = c.contents[k], v = latest(ct);
    ct.status = state;
    v.review = { state, by: nameOf(actor), at: Date.now(), note: note || '' };
    v.comments.forEach((m) => { m.sent = true; });
    if (note) v.comments.push({ id: crypto.randomBytes(6).toString('hex'), x: 50, y: 50, f: -1, text: note, by: nameOf(actor), byId: actor.id, at: Date.now(), sent: true });
  }
  c.undo.push({ byId: actor.id, at: Date.now(), logLen: c.log.length, snap });
  if (c.undo.length > 20) c.undo.shift();
  log(c, actor, state === 'approved' ? 'approved' : 'requested changes', kinds.map((k) => `${k} v${latest(c.contents[k]).n}`).join(' · '));
  save();
}
/** Index of the review this person can take back, or -1: only their last one, and only while the reviewed version is still the newest.
 *  Without the version check, undoing a v1 review would wipe someone else's review and comments on v2 (2026-12-22) */
function undoable(c, id) {
  const list = c.undo || [];
  for (let i = list.length - 1; i >= 0; i--) {
    const u = list[i];
    if (u.byId !== id) continue;
    return u.snap.every((s) => { const ct = c.contents[s.kind], v = latest(ct); return v && v.review && (s.n ? v.n === s.n : v.at <= u.at) && ['approved', 'changes'].includes(ct.status); }) ? i : -1;
  }
  return -1;
}
/** 내 마지막 검수 되돌리기 (그 뒤에 제작자가 새 버전을 보냈으면 못 한다) */
function undo(c, actor) {
  const i = undoable(c, actor.id);
  if (i < 0) return false;
  const u = c.undo[i];
  for (const s of u.snap) { const ct = c.contents[s.kind], v = latest(ct); ct.status = s.status; v.review = s.review; v.comments = v.comments.slice(0, s.comments); }
  c.undo.splice(i, 1);
  log(c, actor, 'undid', 'the last review');
  save();
  return true;
}
// ── OBS 빌더 작업 저장본 (CLIA 안의 OBS embed, 2026-12-18 옵션 C) ──
// OBS 「Save for Later」 · 내려받기 때 OBS 가 보낸 작업(JSON)을 요청 · 콘텐츠 · 칸(갤러리 = SKU)마다 하나 둔다 — 같은 칸이면 덮어쓴다.
// 수정 요청 뒤 다시 열면 이걸로 이어 간다 (예전: 브라우저 IndexedDB · 기기마다 따로 · 20개 넘으면 지워짐).
// 본문은 files/<캠페인>/work-<kind>-<칸> · 버킷 campaigns/files/… , 요약은 contents[k].works[칸] = { at, by, size, builder, title }
const MAX_WORK_BYTES = 25 * 1024 * 1024;
const workSlot = (slot) => String(slot || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '_').slice(0, 60) || '_';
const workName = (kind, slot) => `work-${kind}-${workSlot(slot)}.json`;
function putWork(c, kind, slot, actor, work) {
  if (!work || typeof work !== 'object' || typeof work.builder !== 'string' || !Number.isInteger(work.schemaVersion) || work.payload === undefined) return null;
  const body = Buffer.from(JSON.stringify({ builder: work.builder.slice(0, 40), title: String(work.title || '').slice(0, 200), lang: String(work.lang || '').slice(0, 10), schemaVersion: work.schemaVersion, payload: work.payload }));
  if (body.length > MAX_WORK_BYTES) return 'too_large';
  const ct = c.contents[kind], name = workName(kind, slot);
  fs.mkdirSync(fp('files', c.id), { recursive: true });
  fs.writeFileSync(fp('files', c.id, name), body);
  bucket().putBuffer(`campaigns/files/${c.id}/${name}`, body, 'application/json').catch((e) => console.warn('[campaigns] 작업 저장본 버킷 저장 실패', e.message));
  const meta = { at: Date.now(), by: nameOf(actor), size: body.length, builder: work.builder.slice(0, 40), title: String(work.title || '').slice(0, 200) };
  ct.works = { ...(ct.works || {}), [workSlot(slot)]: meta };
  if (ct.status === 'not_started') ct.status = 'in_progress';
  c.updated = Date.now();
  save();
  return meta;
}
async function getWork(c, kind, slot) {
  const ct = c.contents[kind];
  if (!ct || !(ct.works || {})[workSlot(slot)]) return null;
  const name = workName(kind, slot);
  await pull(`campaigns/files/${c.id}/${name}`, fp('files', c.id, name)).catch(() => {});
  try { return JSON.parse(fs.readFileSync(fp('files', c.id, name), 'utf8')); } catch (_) { return null; }
}

async function file(c, fileId) {
  if (!/^[a-f0-9]{20}$/.test(String(fileId || ''))) return null;
  let meta = null;
  for (const ct of Object.values(c.contents)) for (const f of [...(ct.draft || []), ...ct.versions.flatMap((v) => v.files)]) if (f.id === fileId) meta = f;
  if (!meta) return null;
  await pull(`campaigns/files/${c.id}/${fileId}`, fp('files', c.id, fileId)).catch(() => {});
  try { return { meta, buf: fs.readFileSync(fp('files', c.id, fileId)) }; } catch (_) { return null; }
}

module.exports = { KINDS, STATUSES, BLOCKING, load, save, create, update, remove, notifyIn, inbox, markRead, get, all, latest, addDraft, HTML, pdpItems, pdpReady, removeDraft, start, send, addComment, setFixed, removeComment, review, undo, undoable, file, imageSize, person, putWork, getWork, MAX_WORK_BYTES,
  _reset: () => { D = null; loading = null; } };
