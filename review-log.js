/**
 * review-log.js — 검토 결정 기록 (append-only, 2026-12-01)
 *
 * 벌크 Review(직접 · 공유 링크)와 검토·승인 화면(/review/)의 모든 결정을 한 줄씩 덧붙인다. 고치거나 지우지 않는다.
 * 계정이 생기면 actor 칸에 계정 id 만 채우면 된다 (지금은 null — 이름은 검토자가 직접 적은 것이라 by 로만).
 *   { v: 1, id, at(ms), job, rows, slug, slugs(묶음 구성품), model, channel,
 *     action: 'approve' | 'request_changes' | 'remove' | 'restore' | 'retry' | 'reject' | 'reset' | 'share_mail'(공유 링크 메일, to: 받는 사람),
 *     by, actor(계정 id | 'system' | null), via: 'direct' | 'share' | 'review' | …, share(공유 링크 id), comment, pos, annotations(수정 요청 주석 — 번호 · 좌표 · 댓글),
 *     check: 'single' | 'bulk', checklist: { legal, typo, usp, model }(승인 체크리스트 — 승인일 때만, 예전 기록) · final_check(Review complete 체크리스트, 작업당) }
 * 저장: 작업별 media-cache/bulk/events/<job>.jsonl (버킷 bulk/events/<job>.jsonl)
 *       제품별 crawler-py/out/<slug>/approval-events.jsonl (버킷 — crawl-store 가 out/ 를 동기화)
 *   GET /api/v1/review-events?job=<id>[&row=&slug=&limit=] · ?slug=<slug>[&limit=]  → { events: [...] } (새것부터)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

const JOB_DIR = () => path.join(__dirname, 'media-cache', 'bulk', 'events');
const jobOk = (s) => /^[0-9a-f]{16}$/.test(String(s || ''));
const cleanSlug = (s) => path.basename(String(s || ''));
const slugFile = (slug) => path.join(require('./crawler-routes').OUT_DIR, cleanSlug(slug), 'approval-events.jsonl');
const jobFile = (job) => path.join(JOB_DIR(), `${job}.jsonl`);
const store = () => require('./crawl-store');
const ACTIONS = new Set(['approve', 'request_changes', 'remove', 'restore', 'retry', 'reject', 'reset', 'share_mail', 'fixed', 'final_check',
  'upload', 'reattach', 'edit', 'share', 'download', 'hide', 'unhide']);   // 지난 업로드에서 숨김 · 다시 보이기 (2026-12-11, 관리자)   // 작업 기록 (2026-12-10 「Activity」): 업로드 · 엑셀 다시 첨부 · 제품 수정 · 공유 링크 만들기 · 받기
const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, n);

/** 어느 PDP 위치인지 (화면이 보낸 것 — 숫자만 남긴다): { slice, of, issue, kind } */
function cleanPos(p) {
  if (!p || typeof p !== 'object') return null;
  const n = (x) => (Number.isInteger(x) && x >= 0 && x < 10000 ? x : null);
  const out = { slice: n(p.slice), of: n(p.of), issue: n(p.issue), kind: /^[a-zA-Z]{1,20}$/.test(p.kind || '') ? p.kind : null };
  return out.slice == null && out.issue == null ? null : out;
}

/** 수정 요청 주석 (2026-12-01): PDP 위 번호 마커 · 사각형. 위치는 PDP 전체 길이 기준 비율(x, y, w, h) + 슬라이스 번호 · 그 안 비율(slice/sy … slice2/sy2) */
// lg (2026-12-24): LG.com 캡처에서 찾은 누락 — PDP 에는 없는 것이라 무엇이 빠졌는지(글 · 그림 · 캡처의 네모)와 들어갈 자리(after)를 함께 둔다 (shared/pdp-missing.js)
//   done: 그 뒤 [Add to PDP] 로 넣은 것의 id
function cleanLg(g) {
  if (!g || typeof g !== 'object') return null;
  const n = (v) => (Number.isFinite(+v) ? Math.max(0, Math.min(1e6, Math.round(+v))) : 0), text = String(g.text || '').replace(/\r/g, '').slice(0, 4000).trim();
  const img = /^https?:\/\/[^\s"'<>]{4,600}$/i.test(String(g.img || '')) ? String(g.img) : '';
  if (!text && !img) return null;
  const f = g.after && typeof g.after === 'object' ? g.after : null;
  return { key: /^[0-9a-f]{20}$/.test(g.key || '') ? g.key : '', x: n(g.x), y: n(g.y), w: n(g.w), h: n(g.h), text, head: str(g.head, 300), img,
    after: f ? (f.first ? { first: true } : { p: str(f.p, 200), t: str(f.t, 80), n: n(f.n) }) : null, ...(/^[\w-]{1,40}$/.test(g.done || '') ? { done: g.done } : {}) };
}
function cleanAnnotations(a) {
  if (!Array.isArray(a)) return [];
  const f = (v) => (Number.isFinite(+v) ? Math.min(1, Math.max(0, +v)) : 0);
  const i = (v) => (Number.isInteger(v) && v >= 1 && v < 10000 ? v : null);
  return a.filter((x) => x && typeof x === 'object').slice(0, 50).map((x, k) => {
    const X = f(x.x), Y = f(x.y);
    // block (2026-12-10): HTML 로 띄운 PDP 에서 고른 블록 — 경로(#slice-root 아래 자식 번호) · 태그 · 글자 · 그림 파일 · 같은 모양 중 몇 번째. 빌더 Fix 가 이걸로 그 블록을 고른다
    const b = x.block && typeof x.block === 'object' && /^\d{1,4}(\/\d{1,4}){0,40}$/.test(String(x.block.path || '')) && /^[a-z][a-z0-9]{0,11}$/.test(String(x.block.tag || ''))
      ? { path: String(x.block.path), tag: String(x.block.tag), text: str(x.block.text, 160), src: str(x.block.src, 120), k: Number.isInteger(x.block.k) && x.block.k >= 0 && x.block.k < 1000 ? x.block.k : 0 } : null;
    // text (2026-12-14): 카드 위 설명 글(엑셀 칸의 글 부분)의 한 줄 · 문단 — 몇 번째(i) · 그 글 앞부분(q). 자리(x · y)는 쓰지 않는다
    const t = x.text && typeof x.text === 'object' && Number.isInteger(x.text.i) && x.text.i >= 0 && x.text.i < 2000
      ? { i: x.text.i, q: str(x.text.q, 160) } : null;
    const lg = cleanLg(x.lg);
    if (t) return { n: k + 1, x: 0, y: 0, w: 0, h: 0, slice: null, sy: 0, slice2: null, sy2: 0, comment: str(x.comment, 500).trim(), text: t };
    return { n: k + 1, x: X, y: Y, w: Math.min(f(x.w), 1 - X), h: Math.min(f(x.h), 1 - Y), slice: i(x.slice), sy: f(x.sy), slice2: i(x.slice2), sy2: f(x.sy2), comment: str(x.comment, 500).trim(), ...(b ? { block: b } : {}), ...(lg ? { lg } : {}) };
  });
}

function make(e) {
  if (!ACTIONS.has(e.action)) throw new Error('unknown action ' + e.action);
  return {
    v: 1, id: crypto.randomBytes(8).toString('hex'), at: Date.now(),
    job: jobOk(e.job) ? e.job : null,
    rows: Array.isArray(e.rows) ? e.rows.filter(Number.isInteger).slice(0, 200) : [],
    slug: e.slug ? cleanSlug(e.slug) : '', slugs: Array.isArray(e.slugs) ? e.slugs.map(cleanSlug).slice(0, 20) : [],
    model: str(e.model, 120), channel: str(e.channel, 20),
    action: e.action, by: str(e.by, 120).trim(), ...(e.org ? { org: str(e.org, 60) } : {}), actor: e.actor ? str(e.actor, 40) : null,   // org: 소속 한 줄 (2026-12-10)
      // 로그인한 사람의 계정 id (auth/ — 2026-12-02). 공유 링크 · 로그인 전은 null
    via: str(e.via || 'direct', 20), share: e.share ? str(e.share, 24) : null,
    comment: str(e.comment, 2000), pos: cleanPos(e.pos),
    ...(jobOk(e.snap) ? { snap: e.snap } : {}), ...(jobOk(e.undo) ? { undo: e.undo } : {}),   // snap: 이 일 바로 전 상태(fix-snapshots.js) · undo: 되돌린 저장의 snap (2026-12-30)
    ...(e.self ? { self: true } : {}),   // 본인 승인 — 만든 사람(createdBy)이 승인함 (2026-12-03)
    ...(Array.isArray(e.to) ? { to: e.to.map((x) => str(x, 254).toLowerCase()).slice(0, 10) } : {}),
    ...(Array.isArray(e.annotations) && e.annotations.length ? { annotations: cleanAnnotations(e.annotations) } : {}),
    // 승인 체크리스트 (2026-12-02): 항목별 true · 확인 방식 (개별 single · 일괄 bulk) — 없는 승인은 체크 기록 없음
    ...(e.action === 'approve' && (e.check === 'single' || e.check === 'bulk') ? { check: e.check, checklist: require('./bulk/review-checklist').clean(e.checklist) } : {}),
    ...(e.action === 'download' && Array.isArray(e.unchecked) && e.unchecked.length ? { unchecked: e.unchecked.map((x) => str(x, 20)).slice(0, 10) } : {}),   // 체크리스트 확인 전에 받은 BU
    ...(e.action === 'download' && e.left > 0 ? { left: Number(e.left) } : {}),   // 승인이 이만큼 남은 채 확인하고 받음 (2026-12-29)
    // Review complete 체크리스트 (2026-12-08): 작업당 한 번 — 받기 전에 네 항목
    ...(e.action === 'final_check' ? { checklist: require('./bulk/review-checklist').clean(e.checklist) } : {}),
    ...((e.action === 'final_check' || e.action === 'download') && e.bu ? { bu: str(e.bu, 20), n: Number.isInteger(e.n) ? e.n : 0 } : e.action === 'download' && Number.isInteger(e.n) ? { n: e.n } : {}),   // BU 별 (2026-12-10) — 체크리스트 · BU 별 받기 (그 BU · 제품 수)
  };
}

// 작업별 파일: 재배포 뒤 로컬에 없으면 버킷에서 먼저 받아 이어 쓴다 (덧붙이기 전에 한 번)
const restored = new Map();
function restoreJob(job) {
  if (!restored.has(job)) {
    restored.set(job, (async () => {
      if (fs.existsSync(jobFile(job))) return;
      const buf = await store().getBuffer(`bulk/events/${job}.jsonl`).catch(() => null);
      if (buf && !fs.existsSync(jobFile(job))) { fs.mkdirSync(JOB_DIR(), { recursive: true }); fs.writeFileSync(jobFile(job), buf); }
    })().catch(() => {}));
  }
  return restored.get(job);
}

/** 결정들을 덧붙인다 (한 번에 여러 제품). 실패해도 결정 자체는 이미 저장됐으므로 던지지 않는다 → 만든 기록 */
async function append(list) {
  const evs = list.map(make);
  const byJob = new Map(), slugPaths = new Set();
  for (const ev of evs) {
    if (ev.job) { if (!byJob.has(ev.job)) byJob.set(ev.job, []); byJob.get(ev.job).push(ev); }
    for (const s of new Set([ev.slug, ...ev.slugs].filter(Boolean))) {
      const fp = slugFile(s);
      if (!fs.existsSync(path.dirname(fp))) continue;   // 없는 제품 폴더는 만들지 않는다
      try { fs.appendFileSync(fp, JSON.stringify(ev) + '\n'); slugPaths.add(fp); } catch (e) { console.warn('[review-log] 제품 기록 실패', s, e.message); }
    }
  }
  for (const [job, list2] of byJob) {
    await restoreJob(job);
    try {
      fs.mkdirSync(JOB_DIR(), { recursive: true });
      fs.appendFileSync(jobFile(job), list2.map((x) => JSON.stringify(x)).join('\n') + '\n');
      store().putBuffer(`bulk/events/${job}.jsonl`, fs.readFileSync(jobFile(job)), 'application/x-ndjson').catch(() => {});
    } catch (e) { console.warn('[review-log] 작업 기록 실패', job, e.message); }
  }
  if (slugPaths.size) store().pushPaths([...slugPaths]).catch(() => {});
  return evs;
}

const parse = (fp) => {
  let txt = '';
  try { txt = fs.readFileSync(fp, 'utf8'); } catch (_) { return []; }
  const out = [];
  for (const line of txt.split('\n')) { if (!line.trim()) continue; try { out.push(JSON.parse(line)); } catch (_) {} }
  return out;
};
/** 새것부터. 통합 업로드 묶음(bulk-group.js, 2026-12-23)이면 그 작업들의 기록을 합쳐서 */
async function forJob(job, opt = {}) {
  const G = require('./bulk-group');
  return (G.isGid(job) && (await G.events(job, opt, ofJob))) || ofJob(job, opt);
}
async function ofJob(job, { row, slug, limit = 200 } = {}) {
  if (!jobOk(job)) return [];
  await restoreJob(job);
  let evs = parse(jobFile(job));
  if (Number.isInteger(row)) evs = evs.filter((x) => (x.rows || []).includes(row));
  if (slug) evs = evs.filter((x) => x.slug === slug || (x.slugs || []).includes(slug));
  return evs.reverse().slice(0, limit);
}
function forSlug(slug, { limit = 50 } = {}) {
  if (!cleanSlug(slug) || cleanSlug(slug).startsWith('.')) return [];
  return parse(slugFile(slug)).reverse().slice(0, limit);
}

// 옛 기록의 이름 (2026-12-10 장혁 — 운영 Activity 에 「carpediem@hsad.co.kr」): 소속이 없는 기록의 by 가 계정 이메일이거나 계정 id(actor)가 있으면
//   그 계정의 이름 · 소속으로 (새 기록과 같은 모양). 계정에 없으면 그대로 (이메일). 계정 기능이 꺼져 있으면 손대지 않는다 — 읽을 때만, 파일은 그대로
const EMAILISH = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
async function withNames(evs) {
  if (!evs.length || !require('./auth/guard').accounts()) return evs;
  const store = require('./auth/store'), roles = require('./auth/roles');
  try { await store.load(); } catch (_) { return evs; }
  return evs.map((x) => {
    if (x.org) return x;
    const a = (x.actor && store.byId(x.actor)) || (EMAILISH.test(x.by || '') && store.byEmail(x.by)) || null;
    if (!a || !a.name) return x;
    const org = roles.orgLabel(a);
    return { ...x, by: a.name, ...(org ? { org } : {}) };
  });
}

const router = express.Router();
router.get('/api/v1/review-events', async (req, res) => {
  const limit = Math.max(1, Math.min(500, parseInt(req.query.limit, 10) || 100));
  const row = req.query.row != null ? parseInt(req.query.row, 10) : undefined;
  if (req.query.job) {
    if (!jobOk(req.query.job)) return res.status(400).json({ error: 'bad job id' });
    return res.json({ events: await withNames(await forJob(req.query.job, { row, slug: req.query.slug ? cleanSlug(req.query.slug) : '', limit })) });
  }
  if (req.query.slug) return res.json({ events: forSlug(req.query.slug, { limit }) });
  res.status(400).json({ error: 'job or slug required' });
});

module.exports = { router, append, forJob, forSlug, withNames, cleanPos, cleanAnnotations, ACTIONS };
