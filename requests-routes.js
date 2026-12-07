/**
 * requests-routes.js — 요청 티켓 API (2026-12-03, P1: 목록 + 만들기). 화면은 /requests/ (requests/index.html), 저장은 requests-store.js.
 *
 * 계정이 켜져 있을 때만 (ACCOUNTS=on): 꺼져 있으면 auth/guard.js 가 /requests/ 화면을 허브로 보내고 이 API 는 404 accounts_off — 여기서도 한 번 더 막는다.
 * 로그인한 활성 계정만. 법인은 계정의 담당 법인만 (관리자 = 모든 법인). 채널은 Shopee · Lazada 라 법인도 그 두 채널을 쓰는 곳만 (SL_CORPS).
 * 역할 (auth/roles.js — 예전 이름도 같은 뜻으로): Manager = 요청 만들기 · 승인 / Editor = 제작 · 승인 요청 · 댓글 / Viewer = 보기 / Admin = 전체 · 대리 승인
 *   GET  /api/v1/requests?filter=all|reported|assigned|approve      목록 (담당 법인 것만, 새것부터) + 탭 숫자
 *   GET  /api/v1/requests/meta                                       만들기 화면: 고를 수 있는 법인 · 채널 · 유형 · 우선순위 · 만들 수 있는지
 *   GET  /api/v1/requests/people?corp=th                             담당자(Editor · Manager · Admin) · 승인자(Manager · Admin) 후보 — 이름 · 메일만
 *   POST /api/v1/requests/match { corp, models[] }                   모델 → LG.com 매칭 미리보기 (벌크와 같은 코드: CLIA 제품 → 그 나라 LG.com 사이트맵)
 *   POST /api/v1/requests/models/parse?name=  (xlsx 본문)            엑셀에서 모델 목록 + 올려 둔 파일 id (만들 때 첨부로)
 *   POST /api/v1/requests { … }                                      만들기 (Manager · Admin) → 상태 To Do
 *   GET  /api/v1/requests/:key  ·  GET /api/v1/requests/:key/attachments/:id      하나 보기 — 제작 진행(벌크 작업 요약) · 내가 할 수 있는 것(can) 같이
 * 진행 (P2 · P3, 2026-12-03 — 상태 흐름 · 동기화 · 메일은 requests-flow.js):
 *   POST /api/v1/requests/:key/start      제작 시작 → 벌크 주소 (To Do → In Progress · 담당이 없으면 나)
 *   POST /api/v1/requests/:key/submit     승인 요청 (In Progress · Changes Requested → In Review, 준비 끝 · 수정 요청 남은 것 없음)
 *   POST /api/v1/requests/:key/done       마켓에 올림 (Approved → Done)
 *   POST /api/v1/requests/:key/comments   { body } 댓글
 *   POST /api/v1/requests/:key/assign     { assignee: 계정 id | null } — Manager · Admin, Editor 는 비어 있을 때 자기만
 */
const express = require('express');
const guard = require('./auth/guard');
const auth = require('./auth/store');
const rs = require('./requests-store');

const flow = require('./requests-flow');

const router = express.Router();
// 역할 → 이 화면의 뜻 · 담당 법인 (requests-flow.js — 예전 이름 operator · approver · channel 도 같은 뜻으로)
const { SL_CORPS, kindOf, myCorps } = flow;
const canCreate = (who) => ['admin', 'manager'].includes(kindOf(who.role));
const ASSIGNEE = ['admin', 'manager', 'editor'], APPROVER = ['admin', 'manager'];
const MAX_MODELS = 2000, MAX_LABELS = 10;

const err = (res, status, code, extra = {}) => res.status(status).json({ error: code, code, ...extra });

// 계정 스위치 · 로그인 · 활성 계정
router.use('/api/v1/requests', async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!guard.accounts()) return err(res, 404, 'accounts_off');
  const who = req.user;
  if (!who || who.kind !== 'user') return err(res, 401, 'login_required');
  if (who.status !== 'active' || !kindOf(who.role)) return err(res, 403, 'forbidden');
  try { await Promise.all([rs.load(), auth.load()]); } catch (_) {}
  next();
});

// 지금 이름 (바뀌었을 수 있다) — 없으면 만들 때 적은 이름
const fresh = (p) => { if (!p) return null; const a = auth.byId(p.accountId); return a ? { ...p, displayName: a.name || a.email, emailAddress: a.email } : p; };
function row(t) {
  const f = t.fields;
  return { key: t.key, created: t.created, updated: t.updated, summary: f.summary, issuetype: f.issuetype, status: f.status, priority: f.priority, duedate: f.duedate || null,
    channel: f.channel, corporation: f.corporation, labels: f.labels || [], models: (f.models || []).length,
    found: (t.modelMatch || []).filter((m) => m.where).length, reporter: fresh(f.reporter), assignee: fresh(f.assignee), approver: fresh(f.approver) };
}
const mine = (t, who, filter) => {
  const f = t.fields, me = who.id;
  if (filter === 'reported') return f.reporter && f.reporter.accountId === me;
  if (filter === 'assigned') return f.assignee && f.assignee.accountId === me;
  if (filter === 'approve') return f.approver && f.approver.accountId === me;
  return true;
};

router.get('/api/v1/requests', (req, res) => {
  const who = req.user, corps = myCorps(who);
  const filter = ['reported', 'assigned', 'approve'].includes(req.query.filter) ? req.query.filter : 'all';
  const seen = rs.all().filter((t) => corps.includes(t.fields.corporation)).sort((a, b) => b.created.localeCompare(a.created) || b.id - a.id);
  const counts = Object.fromEntries(['all', 'reported', 'assigned', 'approve'].map((k) => [k, seen.filter((t) => mine(t, who, k)).length]));
  res.json({ filter, counts, issues: seen.filter((t) => mine(t, who, filter)).map(row), canCreate: canCreate(who) && corps.length > 0 });
});

router.get('/api/v1/requests/meta', (req, res) => {
  const who = req.user;
  res.json({ project: rs.PROJECT(), corps: myCorps(who), channels: rs.CHANNELS, channelCorps: rs.CHANNEL_CORPS, types: rs.TYPES, priorities: rs.PRIORITIES, statuses: rs.STATUSES, canCreate: canCreate(who), me: rs.person(auth.byId(who.id) || { id: who.id, name: who.name, email: who.email }) });
});

/** 이 법인에서 이 일을 맡을 수 있는 활성 계정들 */
async function people(corp, kinds) {
  return (await auth.list()).filter((a) => a.status === 'active' && !a.mustChange && kinds.includes(kindOf(a.role)) && (kindOf(a.role) === 'admin' || (a.corps || []).includes(corp)))
    .map((a) => ({ ...rs.person(a), role: kindOf(a.role) }))
    .sort((x, y) => x.displayName.localeCompare(y.displayName));
}
router.get('/api/v1/requests/people', async (req, res) => {
  const corp = String(req.query.corp || '').toLowerCase();
  if (!myCorps(req.user).includes(corp)) return err(res, 403, 'corp_forbidden');
  res.json({ assignees: await people(corp, ASSIGNEE), approvers: await people(corp, APPROVER) });
});

// ── 모델 목록 ──
const cleanModels = (list) => {
  const out = [], seen = new Set();
  for (const x of Array.isArray(list) ? list : String(list || '').split(/[\n\r,;\t]+/)) {
    const m = String(x || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    const k = m.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!m || k.length < 3 || seen.has(k)) continue;
    seen.add(k); out.push(m);
    if (out.length >= MAX_MODELS) break;
  }
  return out;
};
// 같은 법인 LG.com 사이트 경로 (sa → sa_en 처럼 다를 때 — 이미 크롤한 그 나라 제품 주소에서, 없으면 법인 코드). bulk-routes.js addLgUrls 와 같은 규칙
function siteOf(corp, idx) {
  for (const p of Object.values(idx.products)) if (p && p.country === corp) { try { return new URL(p.url).pathname.split('/').filter(Boolean)[0] || corp; } catch (_) {} }
  return corp;
}
const SITEMAP_WAIT_MS = () => Math.max(1000, parseInt(process.env.REQUESTS_SITEMAP_WAIT_MS, 10) || 20000);
/** 모델 → { model, where: 'clia'|'lg'|null, url, slug?, title?, fuzzy? } · 사이트맵이 늦으면 where:null + pending */
async function matchModels(corp, models, { waitMs } = {}) {
  const cat = require('./bulk-catalog'), sitemap = require('./bulk-sitemap');
  const idx = cat.productIndex();
  const out = models.map((model) => {
    const hit = cat.matchRow({ sku: model }, idx).candidates.map((s) => idx.products[s]).filter((p) => p && p.country === corp);
    return hit.length ? { model, where: 'clia', url: hit[0].url, slug: hit[0].slug, title: hit[0].title || '', alts: hit.length - 1 } : { model, where: null };
  });
  const todo = out.filter((x) => !x.where);
  let pending = false;
  if (todo.length) {
    const site = siteOf(corp, idx);
    let tm;   // 기다림 타이머는 끝나면 지운다 (자동 크롤은 5분까지 기다린다)
    const ready = sitemap.siteOk(site) ? await Promise.race([sitemap.index(site).then(() => true, () => false), new Promise((r) => { tm = setTimeout(() => r('slow'), waitMs || SITEMAP_WAIT_MS()); })]) : false;
    clearTimeout(tm);
    if (ready === 'slow') pending = true;
    else if (ready) {
      for (const x of todo) {
        const hit = await sitemap.lookup(site, cat.skuKeys(x.model)).catch(() => null);
        if (hit) Object.assign(x, { where: 'lg', url: hit.url, fuzzy: !!hit.fuzzy });
      }
    }
  }
  return { results: out, found: out.filter((x) => x.where).length, total: out.length, pending };
}
router.post('/api/v1/requests/match', async (req, res) => {
  if (!canCreate(req.user)) return err(res, 403, 'forbidden');
  const b = req.body || {}, corp = String(b.corp || '').toLowerCase();
  if (!myCorps(req.user).includes(corp)) return err(res, 403, 'corp_forbidden');
  const models = cleanModels(b.models).slice(0, 500);   // 미리보기는 500개까지 (만들 때는 2000개)
  res.json(await matchModels(corp, models));
});

// 엑셀 → 모델 목록. 머리글이 Model · SKU · Parent SKU 인 칸 (마켓 벌크 엑셀 · 간단한 목록 모두) → 없으면 모델명처럼 생긴 칸
const HEAD = [/^(model|models|model\s*(name|code|no\.?|number)|모델|모델명|รุ่น|modell)$/i, /^(seller\s*sku|sku|variation\s*sku|item\s*sku|sku\s*id)$/i, /^(parent\s*sku|parent\s*sku\s*reference\s*no\.?)$/i];
const looksModel = (s) => { const k = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return k.length >= 5 && k.length <= 30 && /\d/.test(k) && /[A-Z]/.test(k) && !/\s{2,}/.test(s) && String(s).trim().split(/\s+/).length <= 2; };
function modelsFromWorkbook(wb) {
  for (const re of HEAD) {
    for (const s of wb.sheets.filter((x) => !x.hidden)) {
      const rows = [...s.rows.keys()].sort((a, b) => a - b);
      for (const r of rows.slice(0, 12)) {
        for (const [c, v] of s.rows.get(r)) {
          if (!re.test(String(v || '').trim().replace(/^et_title_/i, '').replace(/_/g, ' '))) continue;   // Shopee 내부 키 (et_title_parent_sku) 도
          const vals = rows.filter((x) => x > r).map((x) => s.rows.get(x).get(c)).filter((v2) => looksModel(String(v2 || '').split(/[+&]/)[0]));
          if (vals.length) return cleanModels(vals);
        }
      }
    }
  }
  const vals = [];
  for (const s of wb.sheets.filter((x) => !x.hidden)) for (const cells of s.rows.values()) for (const v of cells.values()) if (looksModel(v)) vals.push(v);
  return cleanModels(vals);
}
const MAX_MB = 20;
router.post('/api/v1/requests/models/parse', express.raw({ type: () => true, limit: MAX_MB + 'mb' }), async (req, res) => {
  if (!canCreate(req.user)) return err(res, 403, 'forbidden');
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!(buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4B)) return err(res, 400, 'not_xlsx');
  let wb;
  try { wb = await require('./bulk-xlsx').load(buf); } catch (_) { return err(res, 400, 'not_xlsx'); }
  const models = modelsFromWorkbook(wb);
  const upload = rs.putUpload(req.user, String(req.query.name || 'models.xlsx'), buf);
  res.json({ models, upload, name: String(req.query.name || 'models.xlsx').slice(-120) });
});

// ── 만들기 ──
const pick = (list, id) => list.find((p) => p.accountId === id) || null;
const ymd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(Date.parse(s + 'T00:00:00Z'));
router.post('/api/v1/requests', async (req, res) => {
  const who = req.user, b = req.body || {};
  if (!canCreate(who)) return err(res, 403, 'forbidden');
  const corp = String(b.corporation || '').toLowerCase();
  if (!myCorps(who).includes(corp)) return err(res, 403, 'corp_forbidden');
  const summary = String(b.summary || '').trim().replace(/\s+/g, ' ');
  if (!summary) return err(res, 400, 'summary_required');
  if (summary.length > 255) return err(res, 400, 'summary_long');
  const description = String(b.description || '').replace(/\r\n/g, '\n').trim();
  if (description.length > 32000) return err(res, 400, 'description_long');
  if (!rs.TYPES.includes(b.issuetype)) return err(res, 400, 'bad_type');
  if (!rs.CHANNELS.includes(b.channel) || !rs.channelOk(b.channel, String(b.corporation || '').toLowerCase())) return err(res, 400, 'bad_channel');   // TikTok 은 TH 만
  const priority = b.priority == null || b.priority === '' ? 'medium' : b.priority;
  if (!rs.PRIORITIES.includes(priority)) return err(res, 400, 'bad_priority');
  const duedate = b.duedate ? String(b.duedate) : null;
  if (duedate && !ymd(duedate)) return err(res, 400, 'bad_due');
  if (duedate && duedate < new Date().toISOString().slice(0, 10)) return err(res, 400, 'due_past');
  const labels = [...new Set((Array.isArray(b.labels) ? b.labels : String(b.labels || '').split(/[,\n]+/)).map((l) => String(l).trim().replace(/\s+/g, '-').slice(0, 40)).filter(Boolean))];   // Jira 레이블은 띄어쓰기가 없다
  if (labels.length > MAX_LABELS) return err(res, 400, 'too_many_labels');
  const models = cleanModels(b.models);
  const uploads = (Array.isArray(b.uploads) ? b.uploads : []).slice(0, 5);
  if (!models.length) return err(res, 400, 'models_required');
  const ppl = { assignees: await people(corp, ASSIGNEE), approvers: await people(corp, APPROVER) };
  const assignee = b.assignee ? pick(ppl.assignees, b.assignee) : null;
  if (b.assignee && !assignee) return err(res, 400, 'bad_assignee');
  const approver = pick(ppl.approvers, b.approver);
  if (!approver) return err(res, 400, b.approver ? 'bad_approver' : 'approver_required');
  if (assignee && assignee.accountId === approver.accountId) return err(res, 400, 'same_person');   // 만든 사람이 자기 작업을 승인하지 않는다
  const strip = ({ role, ...p }) => p;
  const { results } = await matchModels(corp, models.slice(0, 500)).catch(() => ({ results: [] }));
  const t = rs.create(auth.byId(who.id) || { id: who.id, name: who.name, email: who.email }, {
    summary, description, issuetype: b.issuetype, priority, labels, duedate, channel: b.channel, corporation: corp, models,
    assignee: assignee && strip(assignee), approver: strip(approver),
  }, { modelMatch: results.map(({ model, where, url, slug, fuzzy }) => ({ model, where: where || null, url: url || null, ...(slug ? { slug } : {}), ...(fuzzy ? { fuzzy } : {}) })) });
  const atts = uploads.map((id) => rs.takeUpload(who, id, t.key)).filter(Boolean);
  if (atts.length) { t.attachments.push(...atts); rs.save(); }
  if (t.fields.assignee) flow.notify(t, 'assigned', [t.fields.assignee], t.fields.reporter);
  // LG.com 에서 찾은 모델은 바로 크롤 (CLIA 에 넣는다) — 제작자가 시작할 때는 이미 CLIA 에 있게
  flow.autoCrawl(t, (process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '')).catch((e) => console.warn('[requests] auto crawl', t.key, e.message));
  res.json({ ok: true, key: t.key, issue: row(t) });
});

// ── 하나 보기 (상세 화면 /requests/?key=) ──
function visible(req, res) {
  const t = rs.get(req.params.key);
  if (!t || !myCorps(req.user).includes(t.fields.corporation)) { err(res, 404, 'not_found'); return null; }
  return t;
}
const freshLog = (list) => (list || []).map((x) => ({ ...x, author: fresh(x.author) }));
async function view(t, who) {
  const f = t.fields;
  const production = await flow.sync(t, null).catch(() => null) || await flow.production(t).catch(() => null);   // 재배포 · 공유 링크 승인도 여기서 맞춘다
  const crawl = await flow.crawlState(t).catch(() => null);   // 자동 크롤 진행 (모델마다 crawl: running · failed)
  return { issue: { ...row(t), mode: t.mode || (t.job ? 'bulk' : null), description: f.description || '', models: f.models || [], modelMatch: t.modelMatch || [], attachments: t.attachments || [], crawl,
    comments: freshLog(t.comments), changelog: freshLog(t.changelog), job: t.job || null, production, can: flow.can(t, who, production) } };
}
router.get('/api/v1/requests/:key', async (req, res) => {
  const t = visible(req, res); if (!t) return;
  res.json(await view(t, req.user));
});
router.get('/api/v1/requests/:key/attachments/:id', async (req, res) => {
  const t = visible(req, res); if (!t) return;
  const a = await rs.attachment(t, req.params.id);
  if (!a) return err(res, 404, 'not_found');
  res.set('Content-Type', a.att.mimeType || 'application/octet-stream');
  res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(a.att.filename)}`);
  res.send(a.buf);
});

// ── 진행 ──
const bulkUrl = (t) => `/bulk/?check=1&channel=${t.fields.channel}&corp=${t.fields.corporation}&ticket=${encodeURIComponent(t.key)}${t.job ? '&job=' + t.job : ''}`;
const cliaUrl = (t) => `/clia/?corp=${t.fields.corporation}&ticket=${encodeURIComponent(t.key)}`;   // 하나씩 만들기: CLIA 제품 목록 (이 티켓 제품만)
const MODES = ['bulk', 'single'];
async function act(req, res, name, fn) {
  const t = visible(req, res); if (!t) return;
  const prod = await flow.production(t).catch(() => null);
  if (name && !flow.can(t, req.user, prod)[name]) return err(res, 409, 'not_allowed', { status: t.fields.status });
  const r = await fn(t, flow.me(req.user), prod);
  if (r && r.error) return err(res, r.status || 400, r.error);
  res.json({ ...(r || {}), ...(await view(t, req.user)) });
}
// 시작: mode 'bulk' (벌크 엑셀) | 'single' (CLIA 에서 하나씩) — 안 보내면 고른 것 그대로 (처음이면 벌크)
router.post('/api/v1/requests/:key/start', (req, res) => act(req, res, 'start', (t, me) => {
  const f = t.fields, more = [], want = (req.body || {}).mode;
  if (want != null && !MODES.includes(want)) return { error: 'bad_mode' };
  const mode = want || t.mode || 'bulk';
  if (mode !== t.mode) { more.push({ field: 'mode', from: t.mode || null, to: mode }); t.mode = mode; }
  if (!f.assignee && !(f.approver && f.approver.accountId === me.accountId)) { f.assignee = me; more.push({ field: 'assignee', from: null, to: me.displayName }); }
  if (f.status === 'todo' || more.length) flow.move(t, f.status === 'todo' ? 'in_progress' : f.status, me, more);
  return { url: mode === 'single' ? cliaUrl(t) : bulkUrl(t) };
}));
router.post('/api/v1/requests/:key/submit', (req, res) => act(req, res, 'submit', async (t, me, prod) => {
  flow.move(t, 'in_review', me);
  await flow.sync(t, me);   // 이미 모두 승인돼 있으면 바로 Approved
  return {};
}));
router.post('/api/v1/requests/:key/done', (req, res) => act(req, res, 'done', (t, me) => { flow.move(t, 'done', me); return {}; }));
router.post('/api/v1/requests/:key/comments', (req, res) => act(req, res, 'comment', (t, me) => {
  const body = String((req.body || {}).body || '').replace(/\r\n/g, '\n').trim();
  if (!body) return { error: 'comment_required' };
  if (body.length > 8000) return { error: 'comment_long' };
  rs.comment(t, me, body);
  return {};
}));
router.post('/api/v1/requests/:key/assign', (req, res) => act(req, res, null, async (t, me) => {
  const c = flow.can(t, req.user, null), id = (req.body || {}).assignee || null;
  if (!(c.assign || (c.assignSelf && id === req.user.id))) return { error: 'not_allowed', status: 409 };
  const f = t.fields;
  let to = null;
  if (id) {
    to = (await people(f.corporation, ASSIGNEE)).find((p) => p.accountId === id);
    if (!to) return { error: 'bad_assignee' };
    if (f.approver && f.approver.accountId === to.accountId) return { error: 'same_person' };
    const { role, ...p } = to; to = p;
  }
  if ((f.assignee && f.assignee.accountId) === (to && to.accountId)) return {};
  const from = f.assignee ? f.assignee.displayName : null;
  f.assignee = to;
  flow.move(t, f.status, me, [{ field: 'assignee', from, to: to ? to.displayName : null }]);
  if (to) flow.notify(t, 'assigned', [to], me);
  return {};
}));

module.exports = { router, matchModels, modelsFromWorkbook, cleanModels, SL_CORPS, kindOf };
