/**
 * requests-flow.js — 요청 티켓 진행 (2026-12-03, P2 상세 · P3 제작 연결). 화면: /requests/?key= (상세) · /bulk/?ticket= (벌크 위 티켓 줄)
 *
 * 티켓 하나 = 벌크 작업 하나 (t.job). 제품별 승인 · 수정 요청은 지금처럼 벌크 Review 에서 — 티켓 상태는 그 결과로 저절로 바뀐다:
 *   To Do ─(제작자가 [Start production] · 벌크에서 준비 시작)→ In Progress ─([Request approval])→ In Review
 *   In Review ─(승인자가 Review 에서 한 제품이라도 수정 요청)→ Changes Requested ─(고친 뒤 [Request approval])→ In Review
 *   In Review ─(포함된 제품 모두 승인 · 엑셀 받을 수 있음)→ Approved ─(마켓에 올린 뒤 [Mark as uploaded])→ Done
 *   Approved 뒤에 수정 요청 · 되돌리기가 생기면 다시 Changes Requested · In Review 로.
 * 동기화: 벌크 Check 버튼(bulk-jobs checkAction)이 끝날 때 onJob(j) + 티켓을 열 때마다 한 번 더 (재배포 · 공유 링크 승인도 놓치지 않게).
 * 메일: 담당 · 승인 요청 · 수정 요청 · 승인 · 완료 — 받는 사람 계정 언어 (bulk-mail.js buildRequestMail). 메일 설정이 없으면 보내지 않는다.
 * 자동 크롤 (2026-12-03): 요청을 만들면 LG.com 에서 찾은 모델(CLIA 에 아직 없는 것)을 바로 크롤해 CLIA 에 넣는다 — 관리자 「제품 등록하기」와 같은 엔진
 *   (admin-imports.js startFor: 벌크와 같은 크롤 줄 · LG.com 이 막으면 멈췄다 30분 뒤 이어 함 · 재시작해도 이어 함). 만들 때 사이트맵이 늦어 못 찾은 모델은 끝까지 기다려 다시 찾는다.
 *   t.crawl = 그 작업 id. 상세 화면은 모델마다 Crawling · Crawl failed 를 보이고, 끝나면 In CLIA. REQUESTS_AUTOCRAWL=off 로 끈다.
 * 역할 (auth/roles.js 예전 이름도 같은 뜻으로): Manager = 만들기 · 승인 / Editor = 제작 · 승인 요청 · 댓글 / Viewer = 보기 / Admin = 전체
 */
const rs = require('./requests-store');
const auth = require('./auth/store');
const roles = () => require('./auth/roles');

const SL_CORPS = ['th', 'sg'];   // Shopee · Lazada 법인 (clia/index.html SL_CORPS 와 같다)
const KIND = { admin: 'admin', manager: 'manager', approver: 'manager', editor: 'editor', operator: 'editor', viewer: 'viewer', channel: 'viewer' };
const kindOf = (role) => KIND[role] || null;
const isAll = (who) => !!who.all || kindOf(who.role) === 'admin';
const myCorps = (who) => (isAll(who) ? SL_CORPS.slice() : SL_CORPS.filter((c) => (who.corps || []).includes(c)));
const me = (who) => rs.person(auth.byId(who.id) || { id: who.id, name: who.name, email: who.email });
const is = (p, who) => !!(p && p.accountId === who.id);

const OPEN = ['todo', 'in_progress', 'changes_requested'];   // 제작자가 손댈 수 있는 상태

/** 이 사람이 이 티켓에서 할 수 있는 것 (화면 버튼 · API 검사 같은 표) */
function can(t, who, prod) {
  const k = kindOf(who.role), f = t.fields, st = f.status;
  const corp = myCorps(who).includes(f.corporation);
  const boss = k === 'admin' || (k === 'manager' && corp);
  // 만드는 사람: 담당자 (비어 있으면 그 법인 에디터 누구나) · 법인 매니저 · 관리자 — 승인자는 빼고 (자기 작업을 승인하지 않는다. 관리자는 예외)
  const maker = corp && ['admin', 'manager', 'editor'].includes(k) && (!f.assignee || is(f.assignee, who) || boss) && (k === 'admin' || !is(f.approver, who));
  const approver = is(f.approver, who) || k === 'admin';
  const ready = !!(prod && prod.status === 'ready');
  return {
    start: maker && OPEN.includes(st),
    submit: maker && ['in_progress', 'changes_requested'].includes(st) && ready && prod.prepared > 0 && prod.changes === 0,
    review: approver && ['in_review', 'approved'].includes(st) && !!(t.job || t.mode === 'single') && roles().can(who.role, 'review.approve'),
    download: !!(prod && prod.file) && corp && roles().can(who.role, 'bulk.download'),   // 역할 표 그대로 (main 의 approver 는 받기 권한이 없다)
    done: st === 'approved' && !!(prod && (prod.file || prod.mode === 'single')) && (maker || approver || is(f.reporter, who)),   // 하나씩 만들면 엑셀이 없다
    comment: corp && ['admin', 'manager', 'editor'].includes(k),
    assign: boss && st !== 'done',
    assignSelf: corp && k === 'editor' && !f.assignee && st !== 'done' && !is(f.approver, who),
  };
}

// ── 제작 진행 (벌크 작업) ──
const unitsOf = (its) => { const m = new Map(); for (const it of its) { const k = it.bundle ? 'b:' + it.row : it.slug || it.url || 'r:' + it.row; if (!m.has(k)) m.set(k, []); m.get(k).push(it); } return [...m.values()]; };
/** 티켓의 벌크 작업 요약 (제품 기준 — 같은 제품의 여러 행은 하나) · 작업이 없으면 null */
async function production(t) {
  if (t.mode === 'single') return single(t);
  if (!t.job) return null;
  const bj = require('./bulk-jobs');
  const j = await bj.getJob(t.job).catch(() => null);
  if (!j) return { job: t.job, missing: true, status: 'missing', products: 0, prepared: 0, failed: 0, approved: 0, changes: 0, removed: 0, pending: 0, file: null };
  const v = bj.jobView(j), us = unitsOf(v.items || []);
  const ok = (u) => u.every((x) => x.status === 'ok');
  const out = (u) => u.some((x) => bj.excluded(x));
  return {
    job: v.id, status: v.status, pct: v.pct, rows: v.total, fileName: v.fileName, file: v.file, at: v.at, finishedAt: v.finishedAt || null,
    products: us.length,
    prepared: us.filter(ok).length,
    failed: us.filter((u) => u.some((x) => x.status === 'failed')).length,
    approved: us.filter((u) => u.every((x) => x.check === 'ok')).length,
    changes: us.filter((u) => u.some((x) => x.check === 'changes')).length,
    removed: us.filter((u) => u.every((x) => x.check === 'removed')).length,
    pending: us.filter((u) => ok(u) && !out(u) && !u.every((x) => x.check === 'ok')).length,
  };
}
// 하나씩 만들기 (start mode 'single', 2026-12-04): CLIA 제품 화면에서 제품마다 만든다 — 벌크 작업 · 엑셀 없이 제품별 승인(approvals.js)으로 진행을 센다
const slugsOf = (t) => [...new Set((t.modelMatch || []).filter((m) => m.where === 'clia' && m.slug).map((m) => m.slug))];
//   제품 상태: approved · changes (수정 요청 · 반려 — 그 뒤 빌더에서 다시 저장했거나 다시 크롤했으면 고친 것으로 보고 pending) · pending
function single(t) {
  const ap = require('./approvals'), mm = (t.modelMatch || []).filter((m) => m.where);
  const items = slugsOf(t).map((slug) => {
    const a = ap.status(slug), x = a.status;
    return { slug, state: x === 'approved' ? 'approved' : (x === 'changes_requested' || x === 'rejected') && !ap.changedAfter(slug, a) ? 'changes' : 'pending' };
  });
  const n = (k) => items.filter((i) => i.state === k).length;
  return { mode: 'single', status: mm.some((m) => m.crawl === 'running') ? 'running' : 'ready', products: mm.length, prepared: items.length,
    failed: mm.filter((m) => m.crawl === 'failed').length, approved: n('approved'), changes: n('changes'), removed: 0, pending: n('pending'), file: null, items };
}
/** 작업 결과로 정해지는 상태 — 'changes' | 'approved' | null */
const verdict = (p) => (!p || p.missing || p.status !== 'ready' ? null : p.changes > 0 ? 'changes' : p.approved > 0 && p.pending === 0 && (p.file || p.mode === 'single') ? 'approved' : null);

// ── 메일 ──
let sender = null;   // 테스트가 바꿔 낀다 (실제 메일 없이)
const setMailer = (fn) => { sender = fn; };
function notify(t, kind, to, actor, extra = {}) {
  const bj = require('./bulk-jobs');
  const send = sender || (bj.mailReady() ? (p) => bj.postMail(p) : null);
  if (!send) return;
  const seen = new Set();
  for (const p of to) {
    if (!p || !p.accountId || seen.has(p.accountId) || (actor && p.accountId === actor.accountId)) continue;
    seen.add(p.accountId);
    const a = auth.byId(p.accountId);
    if (!a || a.status !== 'active' || !a.email) continue;
    let m;
    try {
      m = require('./bulk-mail').buildRequestMail(kind, { key: t.key, summary: t.fields.summary, channel: rs.JIRA.channel[t.fields.channel], corporation: t.fields.corporation,
        duedate: t.fields.duedate, by: actor ? actor.displayName : '', name: a.name || a.email, base: process.env.PUBLIC_BASE_URL || '', ...extra }, a.lang);
    } catch (e) { console.warn('[requests] mail build', t.key, kind, e.message); continue; }
    Promise.resolve(send({ to: [a.email], subject: m.subject, html: m.html, text: m.text, attachments: m.attachments }))
      .then(() => console.log(`[requests] mail ${kind} ${t.key}`))
      .catch((e) => console.warn('[requests] mail', t.key, kind, e.code || e.message));
  }
}

// ── 상태 바꾸기 (changelog 에 남는다) ──
function move(t, to, actor, more = []) {
  const from = t.fields.status;
  if (from === to && !more.length) return false;
  rs.change(t, actor, [...(from !== to ? [{ field: 'status', from, to }] : []), ...more]);
  const f = t.fields;
  if (from === to) return true;
  if (to === 'in_review') notify(t, 'review', [f.approver], actor);
  else if (to === 'changes_requested') notify(t, 'changes', [f.assignee || f.reporter], actor);
  else if (to === 'approved') notify(t, 'approved', [f.reporter, f.assignee], actor);
  else if (to === 'done') notify(t, 'done', [f.reporter, f.assignee, f.approver], actor);
  return true;
}

/** 작업 결과에 맞춰 상태를 옮긴다 (In Review · Approved · Changes Requested 일 때만) */
async function sync(t, actor) {
  if (!(t.job || t.mode === 'single') || !['in_review', 'approved', 'changes_requested'].includes(t.fields.status)) return null;
  const p = await production(t), v = verdict(p), st = t.fields.status;
  const by = actor || null;
  if (v === 'changes' && st !== 'changes_requested') move(t, 'changes_requested', by);
  else if (v === 'approved' && st !== 'approved') move(t, 'approved', by);   // 승인자가 수정 요청한 것을 직접 승인해 모두 끝났을 때도
  else if (v !== 'approved' && v !== 'changes' && st === 'approved') move(t, 'in_review', by);
  return p;
}
/** 벌크 Check 버튼 뒤 (bulk-jobs checkAction) — 이 작업에 붙은 티켓이 있으면 상태를 맞춘다. 계정이 꺼져 있으면 아무것도 안 한다 */
async function onJob(j, actorId) {
  try {
    if (!require('./auth/guard').accounts()) return;
    await Promise.all([rs.load(), auth.load()]);
    const t = rs.all().find((x) => x.job === j.id);
    if (!t) return;
    const a = actorId ? auth.byId(actorId) : null;
    await sync(t, a ? rs.person(a) : null);
  } catch (e) { console.warn('[requests] sync', j && j.id, e.message); }
}

/** 제품 승인 · 수정 요청 뒤 (approvals.js POST) — 하나씩 만드는 티켓 중 그 제품이 든 것의 상태를 맞춘다 */
async function onApprovals(slugs, actorId) {
  try {
    if (!require('./auth/guard').accounts()) return;
    await Promise.all([rs.load(), auth.load()]);
    const set = new Set(slugs), a = actorId ? auth.byId(actorId) : null;
    for (const t of rs.all().filter((x) => x.mode === 'single' && slugsOf(x).some((s) => set.has(s)))) await sync(t, a ? rs.person(a) : null);
  } catch (e) { console.warn('[requests] approvals sync', e.message); }
}

// ── 벌크 준비 시작과 티켓 잇기 (bulk-routes.js /api/v1/bulk/build) ──
/** 만들기 전에: 이 티켓으로 준비해도 되는지 → { ticket } | { status, error, code } */
async function forBuild(req, key, { channel, country }) {
  if (!key) return {};
  const guard = require('./auth/guard');
  if (!guard.accounts()) return { status: 404, error: 'requests are off', code: 'accounts_off' };
  const who = req.user;
  if (!who || who.kind !== 'user') return { status: 401, error: 'login required', code: 'login_required' };
  await Promise.all([rs.load(), auth.load()]);
  const t = rs.get(key);
  if (!t || !myCorps(who).includes(t.fields.corporation)) return { status: 404, error: 'ticket not found', code: 'ticket_not_found' };
  if (!can(t, who, null).start) return { status: 403, error: 'you cannot work on this ticket', code: 'ticket_forbidden' };
  if (t.fields.channel !== channel) return { status: 400, error: 'channel differs from the ticket', code: 'ticket_channel' };
  if (country && t.fields.corporation !== country) return { status: 400, error: 'corporation differs from the ticket', code: 'ticket_corp' };
  return { ticket: t };
}
/** 만든 뒤: 티켓에 작업을 붙인다 (예전 작업이 있으면 바꾼다) · To Do 면 In Progress 로 · 담당이 없으면 시작한 사람 */
function link(t, j, who) {
  const actor = me(who), f = t.fields;
  const more = [{ field: 'job', from: t.job || null, to: j.id }];
  if (!f.assignee && kindOf(who.role) !== 'viewer' && !is(f.approver, who)) { more.push({ field: 'assignee', from: null, to: actor.displayName }); f.assignee = actor; }
  t.job = j.id;
  move(t, f.status === 'todo' ? 'in_progress' : f.status, actor, more);
}

// ── 요청하면 LG.com 제품 자동 크롤 ──
const autoOn = () => !/^(0|off|no|false)$/i.test(String(process.env.REQUESTS_AUTOCRAWL || '').trim());
const imports = () => require('./admin-imports');
const RESOLVE_WAIT_MS = () => Math.max(1000, parseInt(process.env.REQUESTS_RESOLVE_WAIT_MS, 10) || 5 * 60 * 1000);
/** 만든 뒤 (응답은 먼저 나간다): 못 찾은 모델 다시 찾기 → LG.com 주소들을 크롤 작업으로 */
async function autoCrawl(t, base) {
  if (!autoOn() || t.crawl) return null;
  const mm = t.modelMatch || (t.modelMatch = []);
  const miss = mm.filter((m) => !m.where).map((m) => m.model);
  if (miss.length) {   // 만들 때 사이트맵이 늦었던 것 (pending) — 이번엔 끝까지 기다린다
    const { results } = await require('./requests-routes').matchModels(t.fields.corporation, miss, { waitMs: RESOLVE_WAIT_MS() }).catch(() => ({ results: [] }));
    for (const r of results) {
      const m = r.where && mm.find((x) => x.model === r.model && !x.where);
      if (m) Object.assign(m, { where: r.where, url: r.url || null, ...(r.slug ? { slug: r.slug } : {}), ...(r.fuzzy ? { fuzzy: true } : {}) });
    }
    rs.save();
  }
  const todo = mm.filter((m) => m.where === 'lg' && m.url);
  if (!todo.length || t.crawl) return null;
  const a = auth.byId(t.fields.reporter && t.fields.reporter.accountId);
  const j = await imports().startFor({ rows: todo.map((m) => ({ model: m.model, url: m.url })), by: a ? { id: a.id, name: a.name, email: a.email, lang: a.lang } : null,
    base, file: t.key, source: { ticket: t.key } });
  t.crawl = j.id;
  rs.change(t, null, [{ field: 'crawl', from: null, to: String(todo.length) }]);   // 기록: CLIA 가 LG.com 크롤을 시작
  console.log(`[requests] ${t.key} auto crawl ${j.id}: ${todo.length}`);
  if (j.status === 'done') await crawlDone(j);
  return j;
}
/** 크롤 작업의 행 → 모델 매칭에 반영 (CLIA 에 들어간 것은 where: clia) · 진행 요약 */
function applyCrawl(t, j) {
  const by = new Map(j.rows.map((r) => [r.url, r]));
  const cleanUrl = (u) => { try { return require('./crawler-routes').cleanUrl(u); } catch (_) { return u; } };
  let changed = false;
  for (const m of t.modelMatch || []) {
    if (m.where !== 'lg' || !m.url) { delete m.crawl; continue; }
    const r = by.get(m.url) || by.get(cleanUrl(m.url));
    if (!r) continue;
    if (['added', 'recrawled', 'skipped'].includes(r.state)) { m.where = 'clia'; if (r.slug) m.slug = r.slug; delete m.crawl; changed = true; }
    else m.crawl = r.state === 'failed' || r.state === 'invalid' ? 'failed' : 'running';
  }
  const c = imports().counts(j);
  return { changed, state: { id: j.id, status: j.status, total: c.total, done: c.added + c.recrawled + c.skipped, failed: c.failed + c.invalid, left: c.queued + c.running } };
}
/** 상세 화면 (GET /:key): 진행 · 모델마다 상태 */
async function crawlState(t) {
  if (!t.crawl) return null;
  const j = await imports().load(t.crawl);
  if (!j) return null;
  const { changed, state } = applyCrawl(t, j);
  if (changed) rs.save();
  return state;
}
/** 크롤 작업이 끝나면 (admin-imports onFinish): 티켓에 반영 + 기록 */
async function crawlDone(j) {
  const key = j.source && j.source.ticket;
  if (!key) return;
  await rs.load();
  const t = rs.get(key);
  if (!t || t.crawl !== j.id) return;
  const { state } = applyCrawl(t, j);
  rs.change(t, null, [{ field: 'crawled', from: null, to: `${state.done}/${state.total}`, failed: state.failed }]);
}
try { require('./admin-imports').onFinish(crawlDone); } catch (_) {}

module.exports = { onApprovals, slugsOf, autoCrawl, crawlState, crawlDone, applyCrawl, SL_CORPS, KIND, kindOf, isAll, myCorps, me, can, production, verdict, move, sync, onJob, forBuild, link, notify, setMailer, unitsOf, OPEN };
