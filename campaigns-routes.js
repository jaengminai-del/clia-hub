/**
 * campaigns-routes.js — 캠페인 API (2026-12-16, staging 먼저). 화면은 /campaign/ (campaign/index.html), 저장은 campaigns-store.js.
 *
 * 계정이 켜져 있을 때만 (ACCOUNTS=on): 꺼져 있으면 auth/guard.js 가 /campaign/ 화면을 허브로 보내고 이 API 는 404 accounts_off — 여기서도 한 번 더 막는다.
 * 로그인한 활성 계정만. 법인은 계정의 담당 법인만 (관리자 = 모든 법인).
 * 역할 (auth/roles.js): Manager = 요청자 (캠페인 등록 · 검수 · 승인) / Editor = 제작자 (결과물 올리기 · 검수 요청) / Admin = 둘 다 / Viewer = 보기
 *   GET    /api/v1/campaigns                                   목록 (담당 법인 것만, 새것부터) + 나 (역할 · 할 수 있는 것)
 *   POST   /api/v1/campaigns                                   등록 (Manager · Admin) { name, corp, market, start, end, reviewBy, producer, products[], kinds[] }
 *   GET    /api/v1/campaigns/:id                               하나
 *   POST   /api/v1/campaigns/:id/contents/:kind/start          제작 시작 (Not started → In progress)
 *   POST   /api/v1/campaigns/:id/contents/:kind/draft?name=&slot=   그림 하나 올리기 (PNG · JPEG 본문, Editor · Admin). PDP = 제품 HTML (slot = 모델)
 *   DELETE /api/v1/campaigns/:id/contents/:kind/draft/:file    올린 그림 빼기
 *   POST   /api/v1/campaigns/:id/send { kinds[] }              검수 요청 (draft → 새 버전)
 *   POST   /api/v1/campaigns/:id/contents/:kind/comments { x, y, f, text, shape, el }   그림 · HTML 위 코멘트 (검수 중인 최신 버전, Manager · Admin)
 *   POST   /api/v1/campaigns/:id/contents/:kind/comments/:cid/fixed { fixed }   고침 표시 (수정 요청 중, 제작자)
 *   DELETE /api/v1/campaigns/:id/contents/:kind/comments/:cid  아직 안 보낸 내 코멘트 지우기
 *   POST   /api/v1/campaigns/:id/contents/:kind/review { state: approved|changes, note }   콘텐츠 하나 검수
 *   POST   /api/v1/campaigns/:id/review { state, kinds[], note }   캠페인 전체 — approved 는 검수 중인 것 모두 (막는 상태가 없을 때만), changes 는 고른 것 + 메모
 *   POST   /api/v1/campaigns/:id/undo                          내 마지막 검수 되돌리기
 *   GET    /api/v1/campaigns/:id/files/:file                   그림
 *   GET|PUT /api/v1/campaigns/:id/contents/:kind/obs-work?slot=   OBS 빌더 작업 저장본 (CLIA 안의 OBS embed — 갤러리는 SKU 마다, Editor · Admin)
 *   GET    /api/v1/campaigns/:id/obs-products?models=          OBS embed 에 보낼 제품 데이터 (이미 크롤한 것만, Editor · Admin)
 *   PATCH  /api/v1/campaigns/:id { brief, refs[], dues{kind:date} }   브리프 · 참고 링크 · 마감 고치기 (요청자)
 *   DELETE /api/v1/campaigns/:id                               Delete a request (the person who sent it, or an admin)
 *   POST   /api/v1/campaigns/inbox/read { ids[] | 없음=모두 }   내 알림 읽음
 * 알림 (2026-12-17 장혁님 — 서로서로): 화면 안 알림함 (목록 응답의 inbox) + 메일 (requests-flow.js 와 같은 Resend 길 · staging 은 staging.js 가 허용 도메인 말고는 막는다)
 *   등록 → 그 법인 에디터 / 검수 요청 → 등록한 요청자 / 수정 요청 · 승인 → 그 버전을 보낸 제작자 (없으면 법인 에디터) / 브리프 · 마감 변경 → 법인 에디터
 */
const express = require('express');
const guard = require('./auth/guard');
const auth = require('./auth/store');
const roles = require('./auth/roles');
const cs = require('./campaigns-store');
const { kindOf } = require('./requests-flow');

const router = express.Router();
// 메일: 테스트가 바꿔 낀다 (실제 메일 없이)
let sender = null;
const setMailer = (fn) => { sender = fn; };
const MAX_MB = 30, MAX_PRODUCTS = 300;
const err = (res, status, code, extra = {}) => res.status(status).json({ error: code, code, ...extra });

const isAdmin = (who) => !!who.all || kindOf(who.role) === 'admin';
const myCorps = (who) => (isAdmin(who) ? roles.CORPS.slice() : roles.CORPS.filter((c) => (who.corps || []).includes(c)));
const canRequest = (who) => ['admin', 'manager'].includes(kindOf(who.role));
const canProduce = (who) => ['admin', 'editor'].includes(kindOf(who.role));
const canDelete = (c, who) => canRequest(who) && (isAdmin(who) || !!(c.requester && c.requester.accountId === who.id));
const actorOf = (who) => { const a = auth.byId(who.id); return { id: who.id, name: (a && a.name) || who.name || who.email, email: (a && a.email) || who.email }; };

const KIND_LABEL = { shopinshop: 'Shop-in-shop', gallery: 'Gallery', banner: 'Banner', pdp: 'PDP' };
const mdDate = (d) => (d ? `${+d.slice(5, 7)}/${+d.slice(8, 10)}` : '');
/** 계정의 회사 이름 (가입 때 고른 소속): HSAD · 외부 제작사 이름 · LG 법인 코드 */
const orgName = (a) => (a.corporation === 'hsad' ? 'HSAD' : a.corporation === 'other' ? roles.corpText(clean(a.company, 80)) || 'Other' : roles.CORP_CODE[a.corporation] || '');
const editorsOf = async (corp) => (await auth.list()).filter((a) => a.status === 'active' && kindOf(a.role) === 'editor' && (a.corps || []).includes(corp));
/** 그 법인 제작사 (회사 이름 · 사람 수) — 등록 화면 「Send to」 */
async function agencies(corps) {
  const out = {};
  for (const corp of corps) {
    const m = new Map();
    for (const a of await editorsOf(corp)) { const n = orgName(a); if (n) m.set(n, (m.get(n) || 0) + 1); }
    out[corp] = [...m].map(([name, n]) => ({ name, n })).sort((x, y) => (y.name === 'HSAD') - (x.name === 'HSAD') || y.n - x.n || x.name.localeCompare(y.name));
  }
  return out;
}
/** 받는 제작자 계정 id — 고른 회사 사람만 (그 회사 사람이 없으면 그 법인 에디터 모두) */
async function producersOf(c) {
  const all = await editorsOf(c.corp), mine = all.filter((a) => orgName(a) === c.producer);
  return (mine.length ? mine : all).map((a) => a.id);
}
/** 알림함 + 메일. ev: registered | sent | changes | approved | updated */
function notify(c, ev, toIds, actor, kinds = []) {
  const ids = cs.notifyIn(c, ev, toIds, actor, kinds);
  const bj = require('./bulk-jobs');
  const send = sender || (bj.mailReady() ? (p) => bj.postMail(p) : null);
  if (!send) return ids;
  const dues = kinds.map((k) => c.contents[k] && c.contents[k].due).filter(Boolean).sort();
  for (const id of ids) {
    const a = auth.byId(id);
    if (!a || a.status !== 'active' || !a.email) continue;
    let m;
    try {
      m = require('./bulk-mail').buildCampaignMail(ev, { id: c.id, name: c.name, corp: c.corp, kinds: kinds.map((k) => KIND_LABEL[k] || k).join(' · '), due: mdDate(dues[0] || ''),
        by: actor ? actor.name : '', view: ['sent'].includes(ev) ? 'review' : 'work', base: process.env.PUBLIC_BASE_URL || '' }, a.lang);
    } catch (e) { console.warn('[campaigns] mail build', c.id, ev, e.message); continue; }
    Promise.resolve(send({ to: [a.email], subject: m.subject, html: m.html, text: m.text, attachments: m.attachments }))
      .then(() => console.log(`[campaigns] mail ${ev} ${c.id}`))
      .catch((e) => console.warn('[campaigns] mail', c.id, ev, e.code || e.message));
  }
  return ids;
}
/** 수정 요청 · 승인을 받을 제작자: 그 버전을 보낸 사람 (없으면 법인 에디터) */
async function sendersOf(c, kinds) {
  const ids = kinds.map((k) => { const v = cs.latest(c.contents[k]); return v && v.byId; }).filter(Boolean);
  return ids.length ? ids : producersOf(c);
}
const inboxOut = (who) => { const all = cs.inbox(who.id); return { unread: all.filter((m) => !m.read).length, items: all.slice(0, 30) }; };

router.use('/api/v1/campaigns', async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!guard.accounts()) return err(res, 404, 'accounts_off');
  const who = req.user;
  if (!who || who.kind !== 'user') return err(res, 401, 'login_required');
  if (who.status !== 'active' || !kindOf(who.role)) return err(res, 403, 'forbidden');
  try { await Promise.all([cs.load(), auth.load()]); } catch (_) {}
  next();
});

/** 화면에 보낼 모양: 파일 주소 · 내가 되돌릴 수 있는지 · 코멘트 주인 표시 (계정 id 는 빼고) */
function view(c, who) {
  const fileOut = (f) => ({ ...f, url: `/api/v1/campaigns/${c.id}/files/${f.id}` });
  const contents = {};
  for (const [k, ct] of Object.entries(c.contents)) {
    contents[k] = { status: ct.status, due: ct.due || c.reviewBy, draft: (ct.draft || []).map(fileOut), works: ct.works || {},
      versions: ct.versions.map(({ byId, ...v }) => ({ ...v, files: v.files.map(fileOut), comments: v.comments.map(({ byId, ...m }) => ({ ...m, mine: byId === who.id })) })) };
  }
  if (contents.pdp) { contents.pdp.items = cs.pdpItems(c); contents.pdp.ready = cs.pdpReady(c); }
  const { undo, ...rest } = c;
  const crawl = require('./campaigns-crawl');
  return { ...rest, products: (c.products || []).map((p) => ({ ...p, crawl: crawl.state(c, p) })), contents, canUndo: cs.undoable(c, who.id) >= 0, canDelete: canDelete(c, who), mine: !!(c.requester && c.requester.accountId === who.id) };   // mine: 내가 보낸 요청 (My requests, 2026-12-17)
}
function me(who) {
  const k = kindOf(who.role);
  return { name: actorOf(who).name, kind: k, corps: myCorps(who), canRequest: canRequest(who), canProduce: canProduce(who), view: k === 'editor' ? 'producer' : 'requester', both: k === 'admin' };
}
/** :id 캠페인 — 담당 법인이 아니면 없는 것으로 */
function load(req, res) {
  const c = cs.get(req.params.id);
  if (!c || !myCorps(req.user).includes(c.corp)) { err(res, 404, 'campaign_not_found'); return null; }
  return c;
}
function content(req, res) {
  const c = load(req, res); if (!c) return null;
  const k = req.params.kind;
  if (!c.contents[k]) { err(res, 404, 'content_not_found'); return null; }
  return { c, k, ct: c.contents[k] };
}

router.get('/api/v1/campaigns', async (req, res) => {
  const who = req.user, corps = myCorps(who);
  const list = cs.all().filter((c) => corps.includes(c.corp)).sort((a, b) => b.at - a.at).map((c) => view(c, who));
  res.json({ campaigns: list, me: me(who), kinds: cs.KINDS, corps: corps.map((c) => ({ id: c, code: roles.CORP_CODE[c] || c.toUpperCase() })), inbox: inboxOut(who), agencies: canRequest(who) ? await agencies(corps) : {} });
});
router.post('/api/v1/campaigns/inbox/read', (req, res) => {
  const ids = Array.isArray((req.body || {}).ids) ? req.body.ids.map(String) : null;
  cs.markRead(req.user.id, ids);
  res.json({ inbox: inboxOut(req.user) });
});

// ── 등록 ──
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const clean = (s, n) => String(s == null ? '' : s).replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, n);
const text = (s, n) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\x00-\x09\x0b-\x1f]+/g, ' ').trim().slice(0, n);   // 줄바꿈은 둔다
function refs(list) {   // 참고 링크 — https 만, 10개까지
  return [...new Set((Array.isArray(list) ? list : []).map((u) => clean(u, 500)).filter((u) => /^https:\/\/[^\s]+$/i.test(u)))].slice(0, 10);
}
/** dues { kind: 'YYYY-MM-DD' } — 틀린 날짜면 null */
function dues(obj, kinds) {
  const out = {};
  for (const [k, d] of Object.entries(obj && typeof obj === 'object' ? obj : {})) {
    if (!kinds.includes(k) || d == null || d === '') continue;
    if (!DATE.test(String(d))) return null;
    out[k] = String(d);
  }
  return out;
}
/** 표에 사용자가 더한 열 이름 (정가 · 세일가 · 혜택 …) — 8개까지 */
function cols(list) {
  const out = [];
  for (const c of Array.isArray(list) ? list : []) { const n = clean(c, 40); if (n && !out.some((x) => x.toLowerCase() === n.toLowerCase()) && !/^(model|lg\.com page)$/i.test(n)) out.push(n); if (out.length >= 8) break; }
  return out;
}
function products(list, cl = []) {
  const out = [], seen = new Set();
  for (const p of Array.isArray(list) ? list : []) {
    const model = clean(p && p.model, 60).toUpperCase(), url = clean(p && p.url, 500);
    if (!model || seen.has(model)) continue;
    if (url && !/^https:\/\/(www\.)?lg\.com\//i.test(url)) continue;
    seen.add(model);
    const x = {}; for (const c of cl) { const v = clean(p.x && p.x[c], 200); if (v) x[c] = v; }
    out.push({ model, cat: clean(p.cat, 40), url, price: clean(p.price, 40), x });
    if (out.length >= MAX_PRODUCTS) break;
  }
  return out;
}
/** Models whose LG.com page is not of this corporation (/uk/ in an LGETH request, 2026-12-22): the crawl and the builders would use the wrong country */
const wrongCorp = (list, corp) => list.filter((p) => p.url && (new URL(p.url).pathname.split('/')[1] || '').toLowerCase().split('_')[0] !== corp).map((p) => p.model);
require('./campaigns-crawl');   // 서버가 뜰 때 크롤 작업 끝 알림을 건다 (재시작 뒤 끝나는 작업도 요청에 적히게)
router.post('/api/v1/campaigns', async (req, res) => {
  const who = req.user;
  if (!canRequest(who)) return err(res, 403, 'requester_only');
  const b = req.body || {};
  const f = { name: clean(b.name, 120), corp: clean(b.corp, 4).toLowerCase(), market: clean(b.market, 60) || 'Shopee + Lazada', start: clean(b.start, 10), end: clean(b.end, 10),
    reviewBy: clean(b.reviewBy, 10), producer: clean(b.producer, 80) || 'HSAD', cols: cols(b.cols), kinds: cs.KINDS.filter((k) => (b.kinds || []).includes(k)),
    brief: text(b.brief, 4000), refs: refs(b.refs) };
  f.products = products(b.products, f.cols);
  f.dues = dues(b.dues, f.kinds);
  if (!f.dues) return err(res, 400, 'due_invalid');
  if (!f.name) return err(res, 400, 'name_required');
  if (!myCorps(who).includes(f.corp)) return err(res, 403, 'corp_forbidden');
  // 기간은 캠페인일 때만 (2026-12-17 — PDP 몇 개 같은 요청은 기간 없이). 하나만 쓰면 하루짜리
  if (f.start && !f.end) f.end = f.start; if (f.end && !f.start) f.start = f.end;
  if ((f.start && !DATE.test(f.start)) || (f.end && !DATE.test(f.end)) || f.end < f.start) return err(res, 400, 'period_invalid');
  if (f.reviewBy && !DATE.test(f.reviewBy)) return err(res, 400, 'review_by_invalid');
  if (!f.reviewBy) f.reviewBy = f.start;
  if (!f.reviewBy && !Object.keys(f.dues || {}).length) return err(res, 400, 'due_required');
  if (!f.products.length) return err(res, 400, 'products_required');
  if (!f.kinds.length) return err(res, 400, 'contents_required');
  const wrong = wrongCorp(f.products, f.corp);
  if (wrong.length) return err(res, 400, 'product_corp_mismatch', { models: wrong });
  const a = actorOf(who), c = cs.create(a, f);
  notify(c, 'registered', await producersOf(c), a, Object.keys(c.contents));
  res.status(201).json({ campaign: view(c, who) });
  // 제품을 CLIA 공용 크롤로 한 번 — 허브 · PDP · CLIA 안의 OBS 빌더가 같은 결과를 쓴다 (campaigns-crawl.js, 2026-12-18)
  require('./campaigns-crawl').start(c, { id: who.id, name: who.name, email: who.email, lang: who.lang },
    (process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '')).catch((e) => console.warn('[campaigns] auto crawl', c.id, e.message));
});
router.patch('/api/v1/campaigns/:id', async (req, res) => {
  if (!canRequest(req.user)) return err(res, 403, 'requester_only');
  const c = load(req, res); if (!c) return;
  const b = req.body || {}, d = dues(b.dues, Object.keys(c.contents));
  if (!d) return err(res, 400, 'due_invalid');
  const a = actorOf(req.user);
  const changed = cs.update(c, a, { brief: b.brief == null ? null : text(b.brief, 4000), refs: b.refs == null ? null : refs(b.refs), dues: d });
  if (changed.length) notify(c, 'updated', await producersOf(c), a, Object.keys(d).filter((k) => changed.some((x) => x.startsWith(k + ' '))));
  res.json({ changed, campaign: view(c, req.user) });
});

router.delete('/api/v1/campaigns/:id', async (req, res) => {
  if (!canRequest(req.user)) return err(res, 403, 'requester_only');
  const c = load(req, res); if (!c) return;
  if (!canDelete(c, req.user)) return err(res, 403, 'not_your_request');
  const a = actorOf(req.user), to = await producersOf(c);
  cs.remove(c, a);
  cs.notifyIn(c, 'deleted', to, a, Object.keys(c.contents));   // in the app only, no mail
  res.json({ id: c.id });
});
router.get('/api/v1/campaigns/:id', (req, res) => {
  const c = load(req, res); if (!c) return;
  res.json({ campaign: view(c, req.user), me: me(req.user) });
});

// ── 제작자 ──
const producerOnly = (req, res) => { if (canProduce(req.user)) return true; err(res, 403, 'producer_only'); return false; };
router.post('/api/v1/campaigns/:id/contents/:kind/start', (req, res) => {
  if (!producerOnly(req, res)) return; const x = content(req, res); if (!x) return;
  cs.start(x.c, x.k);
  res.json({ campaign: view(x.c, req.user) });
});
router.post('/api/v1/campaigns/:id/contents/:kind/draft', express.raw({ type: () => true, limit: MAX_MB + 'mb' }), (req, res) => {
  if (!producerOnly(req, res)) return; const x = content(req, res); if (!x) return;
  if (['in_review', 'approved'].includes(x.ct.status)) return err(res, 409, 'content_locked', { status: x.ct.status });
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!buf.length) return err(res, 400, 'file_required');
  const f = cs.addDraft(x.c, x.k, actorOf(req.user), { name: req.query.name, slot: req.query.slot, buf });
  if (!f) return err(res, 415, x.k === 'pdp' ? 'html_only' : 'image_only');
  res.status(201).json({ file: f, campaign: view(x.c, req.user) });
});
router.delete('/api/v1/campaigns/:id/contents/:kind/draft/:file', (req, res) => {
  if (!producerOnly(req, res)) return; const x = content(req, res); if (!x) return;
  if (!cs.removeDraft(x.c, x.k, req.params.file)) return err(res, 404, 'file_not_found');
  res.json({ campaign: view(x.c, req.user) });
});
// OBS 빌더 작업 저장본 (CLIA 안의 OBS embed, 2026-12-18): 칸 = 갤러리 SKU · 배너/샵인샵은 비워 둔다
router.get('/api/v1/campaigns/:id/contents/:kind/obs-work', async (req, res) => {
  if (!producerOnly(req, res)) return; const x = content(req, res); if (!x) return;
  res.json({ work: await cs.getWork(x.c, x.k, req.query.slot) });
});
router.put('/api/v1/campaigns/:id/contents/:kind/obs-work', express.json({ limit: Math.ceil(cs.MAX_WORK_BYTES / 1048576) + 1 + 'mb' }), (req, res) => {
  if (!producerOnly(req, res)) return; const x = content(req, res); if (!x) return;
  if (['in_review', 'approved'].includes(x.ct.status)) return err(res, 409, 'content_locked', { status: x.ct.status });
  const meta = cs.putWork(x.c, x.k, req.query.slot, actorOf(req.user), req.body);
  if (meta === 'too_large') return err(res, 413, 'work_too_large');
  if (!meta) return err(res, 400, 'work_invalid');
  res.json({ work: meta, campaign: view(x.c, req.user) });
});
// OBS embed 를 열 때 같이 보낼 제품 데이터: 이 요청 제품 중 CLIA 가 이미 크롤한 것 (OBS /api/crawl-page 모양 · 기다리지 않음)
router.get('/api/v1/campaigns/:id/obs-products', (req, res) => {
  if (!producerOnly(req, res)) return; const c = load(req, res); if (!c) return;
  const want = String(req.query.models || '').toLowerCase().split(',').filter(Boolean);
  const products = {};
  for (const p of c.products || []) {
    if (!p.url || (want.length && !want.includes(String(p.model || '').toLowerCase()))) continue;
    const out = require('./obs-crawl').cached(p.url); if (out) products[p.url] = out;
  }
  res.json({ products });
});
router.post('/api/v1/campaigns/:id/send', (req, res) => {
  if (!producerOnly(req, res)) return; const c = load(req, res); if (!c) return;
  const kinds = (Array.isArray((req.body || {}).kinds) ? req.body.kinds : []).filter((k) => c.contents[k]);
  if (!kinds.length) return err(res, 400, 'kinds_required');
  const a = actorOf(req.user), sent = cs.send(c, kinds, a);
  if (!sent.length) return err(res, 409, kinds.includes('pdp') && c.contents.pdp.draft.length && !cs.pdpReady(c) ? 'pdp_incomplete' : 'nothing_to_send');
  notify(c, 'sent', [c.requester && c.requester.accountId], a, sent.map((x) => x.split(' ')[0]));
  res.json({ sent, campaign: view(c, req.user) });
});

// ── 요청자 (검수) ──
const reviewerOnly = (req, res) => { if (canRequest(req.user)) return true; err(res, 403, 'requester_only'); return false; };
const reviewable = (ct) => ct.status === 'in_review' && cs.latest(ct);
/** Box or pen drawn with a comment, in % of the image. Anything else is dropped (the comment stays a pin) */
function shapeOf(b, x, y, k = 10) {
  const s = b && typeof b === 'object' ? b : {}, n1 = (v, hi) => Math.round(Math.max(0, Math.min(hi, Number(v) || 0)) * k) / k;
  if (s.t === 'box') { const w = n1(s.w, 100 - x), h = n1(s.h, 100 - y); return w && h ? { t: 'box', w, h } : null; }
  if (s.t === 'pen' && Array.isArray(s.p)) { const p = s.p.slice(0, 200).filter((q) => Array.isArray(q) && q.length === 2).map((q) => [n1(q[0], 100), n1(q[1], 100)]); return p.length > 1 ? { t: 'pen', p } : null; }
  return null;
}
/** What was selected in a PDP HTML: child indexes from <body>, its kind and a short label. Anything else is dropped */
function elOf(b) {
  if (!b || typeof b !== 'object' || !['text', 'picture', 'section'].includes(b.kind) || !Array.isArray(b.path) || !b.path.length || b.path.length > 60) return null;
  if (!b.path.every((i) => Number.isInteger(i) && i >= 0 && i < 10000)) return null;
  return { path: b.path, kind: b.kind, label: clean(b.label, 80) };
}
router.post('/api/v1/campaigns/:id/contents/:kind/comments', (req, res) => {
  if (!reviewerOnly(req, res)) return; const x = content(req, res); if (!x) return;
  if (!reviewable(x.ct)) return err(res, 409, 'not_in_review');
  const b = req.body || {}, text = clean(b.text, 1000);
  if (!text) return err(res, 400, 'text_required');
  const num = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
  const files = cs.latest(x.ct).files, f = num(b.f, -1, Math.max(0, files.length - 1));
  const html = !!files[f] && files[f].type === cs.HTML, k = html ? 100 : 1;   // a PDP page is thousands of pixels long: whole percents are too coarse
  const pos = (v) => Math.max(0, Math.min(100, Math.round((Number(v) || 0) * k) / k));
  const px = pos(b.x), py = pos(b.y);
  const m = cs.addComment(x.c, x.k, actorOf(req.user), { x: px, y: py, shape: shapeOf(b.shape, px, py, html ? 100 : 10), el: html ? elOf(b.el) : null, f, text });
  res.status(201).json({ comment: m.id, campaign: view(x.c, req.user) });
});
router.post('/api/v1/campaigns/:id/contents/:kind/comments/:cid/fixed', (req, res) => {
  if (!producerOnly(req, res)) return; const x = content(req, res); if (!x) return;
  if (x.ct.status !== 'changes' || !cs.latest(x.ct)) return err(res, 409, 'not_in_changes');
  if (!cs.setFixed(x.c, x.k, req.params.cid, (req.body || {}).fixed !== false)) return err(res, 404, 'comment_not_found');
  res.json({ campaign: view(x.c, req.user) });
});
router.delete('/api/v1/campaigns/:id/contents/:kind/comments/:cid', (req, res) => {
  if (!reviewerOnly(req, res)) return; const x = content(req, res); if (!x) return;
  if (!reviewable(x.ct) || !cs.removeComment(x.c, x.k, actorOf(req.user), req.params.cid)) return err(res, 404, 'comment_not_found');
  res.json({ campaign: view(x.c, req.user) });
});
router.post('/api/v1/campaigns/:id/contents/:kind/review', async (req, res) => {
  if (!reviewerOnly(req, res)) return; const x = content(req, res); if (!x) return;
  if (!reviewable(x.ct)) return err(res, 409, 'not_in_review');
  const state = (req.body || {}).state, note = clean((req.body || {}).note, 2000);
  if (!['approved', 'changes'].includes(state)) return err(res, 400, 'state_invalid');
  if (state === 'changes' && !note && !cs.latest(x.ct).comments.some((m) => !m.sent)) return err(res, 400, 'comment_required');
  const a = actorOf(req.user);
  cs.review(x.c, [x.k], a, state, note);
  notify(x.c, state, await sendersOf(x.c, [x.k]), a, [x.k]);
  res.json({ campaign: view(x.c, req.user) });
});
router.post('/api/v1/campaigns/:id/review', async (req, res) => {
  if (!reviewerOnly(req, res)) return; const c = load(req, res); if (!c) return;
  const b = req.body || {}, state = b.state, note = clean(b.note, 2000);
  const inRev = Object.keys(c.contents).filter((k) => reviewable(c.contents[k]));
  if (!inRev.length) return err(res, 409, 'nothing_in_review');
  const picked = (Array.isArray(b.kinds) ? b.kinds : []).filter((k) => inRev.includes(k));
  if (state === 'approved') {
    // kinds given = approve those now, the rest can still be in production (review by campaign, 2026-12-22)
    const block = Object.keys(c.contents).filter((k) => cs.BLOCKING.includes(c.contents[k].status));
    if (!Array.isArray(b.kinds) && block.length) return err(res, 409, 'contents_not_ready', { kinds: block });
    const kinds = Array.isArray(b.kinds) ? picked : inRev;
    if (!kinds.length) return err(res, 400, 'kinds_required');
    cs.review(c, kinds, actorOf(req.user), 'approved', note);
    notify(c, 'approved', await sendersOf(c, kinds), actorOf(req.user), kinds);
  } else if (state === 'changes') {
    if (!picked.length) return err(res, 400, 'kinds_required');
    // Comments on every picked content say enough; without them a note is needed
    if (!note && !picked.every((k) => cs.latest(c.contents[k]).comments.some((m) => !m.sent))) return err(res, 400, 'note_required');
    cs.review(c, picked, actorOf(req.user), 'changes', note);
    notify(c, 'changes', await sendersOf(c, picked), actorOf(req.user), picked);
  } else return err(res, 400, 'state_invalid');
  res.json({ campaign: view(c, req.user) });
});
router.post('/api/v1/campaigns/:id/undo', (req, res) => {
  if (!reviewerOnly(req, res)) return; const c = load(req, res); if (!c) return;
  if (!cs.undo(c, actorOf(req.user))) return err(res, 409, 'nothing_to_undo');
  res.json({ campaign: view(c, req.user) });
});

// ── 그림 ──
router.get('/api/v1/campaigns/:id/files/:file', async (req, res) => {
  const c = load(req, res); if (!c) return;
  const r = await cs.file(c, req.params.file);
  if (!r) return err(res, 404, 'file_not_found');
  res.set({ 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  // Someone uploaded this HTML: opened on its own address it must not run scripts or act as CLIA
  if (r.meta.type === cs.HTML) res.set({ 'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self' https: data:; media-src 'self' https:; style-src 'unsafe-inline' https:; font-src https: data:", 'Referrer-Policy': 'no-referrer' });
  res.type(r.meta.type || 'application/octet-stream').send(r.buf);
});

module.exports = { router, myCorps, canRequest, canProduce, setMailer };
