/**
 * approvals.js — Shopee/Lazada PDP 검토·승인 상태 (2026-11-24)
 *
 * 제품마다 crawler-py/out/<slug>/approval.json 에 마지막 결정을 둔다 (버킷에도 — crawl-store 가 out/ 전체를 동기화).
 *   { state: 'approved' | 'rejected' | 'changes_requested', by, at, via: 'checklist' | 'bulk' | 'share' | …, comment, pos, crawled_at,
 *     check: 'single' | 'bulk', checklist: { legal, typo, usp, model } (벌크 Review 승인 체크리스트 2026-12-02 — 없으면 체크 기록 없음) }
 * 상태(status)
 *   pending   — 결정 없음 (승인 전)
 *   approved  — 승인됨
 *   rejected  — 반려
 *   changes_requested — 수정 요청 (벌크 Review · 공유 링크, 2026-12-01). 사유(comment)는 없어도 된다 · 어느 PDP 위치인지(pos)
 *   stale     — 승인 뒤 다시 크롤했거나 빌더 편집본을 새로 저장해 내용이 바뀜 → 승인 전으로 본다
 *   승인 기록에는 그때 본 슬라이스 묶음 해시(hashes: { shopee, lazada, tiktok })도 남긴다 (검토·승인 화면 /review/)
 *
 * 다운로드 잠금은 서버 설정 APPROVAL_GATE=1 일 때만 켜진다 (기본 꺼짐).
 *   검토·승인 화면이 운영에 생기기 전에 켜면 모든 다운로드가 막히기 때문 — 화면이 생긴 뒤 켠다.
 *   꺼져 있어도 빌더·벌크 화면은 상태 배지를 보여 준다.
 *
 *   GET  /api/v1/approvals?url=<LG.com 주소> | ?slugs=a,b   → { gate, items: { <slug>: { status, ... } } }
 *   POST /api/v1/approvals/:slug   { state: 'approved'|'rejected'|'changes_requested'|'pending', by?, via?, comment?, pos?, hashes?: { shopee, lazada } }
 *   결정은 모두 review-log.js 에 한 줄씩 덧붙인다 (append-only — 나중에 계정 id 만 더하면 된다)
 *   POST /api/v1/approvals         { slugs: [...], state, by?, via?, comment?, hashes?: { <slug>: { shopee, lazada } } }   (목록 화면 「선택 승인」)
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const cr = require('./crawler-routes');

const router = express.Router();
const STATES = new Set(['approved', 'rejected', 'changes_requested']);
const gateOn = () => process.env.APPROVAL_GATE === '1';
const cleanSlug = (s) => path.basename(String(s || ''));
const fileOf = (slug) => path.join(cr.OUT_DIR, cleanSlug(slug), 'approval.json');

function read(slug) {
  try { return JSON.parse(fs.readFileSync(fileOf(slug), 'utf8')); } catch (_) { return null; }
}

/** 제품 하나의 승인 상태. 승인 뒤 다시 크롤했으면(crawled_at 이 늘었으면) stale. */
function status(slug) {
  const a = read(slug);
  if (!a || !STATES.has(a.state)) return { status: 'pending' };
  const sum = cr.productSummary(cleanSlug(slug));
  const now = sum && sum.crawled_at ? Number(sum.crawled_at) : 0;
  if (a.state === 'approved' && a.crawled_at && now > Number(a.crawled_at) + 1) return { ...a, status: 'stale', why: 'recrawled' };
  if (a.state === 'approved') {   // 승인 뒤 빌더에서 편집본을 새로 저장함 (edit-<채널>.json at 은 ms)
    for (const ch of ['shopee', 'lazada', 'tiktok']) {
      let e = null;
      try { e = JSON.parse(fs.readFileSync(path.join(cr.OUT_DIR, cleanSlug(slug), `edit-${ch}.json`), 'utf8')); } catch (_) {}
      if (e && Number(e.at) / 1000 > Number(a.at) + 1) return { ...a, status: 'stale', why: 'edited' };
    }
  }
  return { ...a, status: a.state };
}
const isApproved = (slug) => status(slug).status === 'approved';

// 버킷도 로컬과 같게 — 제품마다 차례로, 그때의 로컬 상태대로 올리거나 지운다 (2026-12-30). 예전엔 되돌린 승인이 버킷에 남아 재배포 뒤 다시 승인으로 보일 수 있었다
const lines = new Map();
function keep(fp) {
  const S = require('./crawl-store');
  const p = (lines.get(fp) || Promise.resolve()).then(() => (fs.existsSync(fp) ? S.pushPaths([fp]) : S.removePaths([fp]))).catch((e) => console.warn('[approvals] 버킷 업로드 실패', e.message));
  lines.set(fp, p); p.then(() => { if (lines.get(fp) === p) lines.delete(fp); });
  return require('./drain').track(p);
}
const cleanHashes = (h) => Object.fromEntries(['shopee', 'lazada', 'tiktok'].filter((ch) => h && /^[0-9a-f]{20}$/.test(h[ch] || '')).map((ch) => [ch, h[ch]]));
function write(slug, { state, by = '', org = '', via = '', comment = '', hashes = null, pos = null, annotations = null, self = false, checklist = null, check = null }) {
  const s = cleanSlug(slug);
  if (!s || s.startsWith('_') || !fs.existsSync(path.join(cr.OUT_DIR, s, 'mirror.json'))) return null;
  const fp = fileOf(s);
  if (state === 'pending') { try { fs.unlinkSync(fp); } catch (_) {} keep(fp); return { status: 'pending' }; }
  const sum = cr.productSummary(s);
  const rec = { state, by: String(by).slice(0, 120), ...(org ? { org: String(org).slice(0, 60) } : {}), at: Date.now() / 1000, via: String(via).slice(0, 20),
    comment: String(comment).slice(0, 2000), pos: require('./review-log').cleanPos(pos), ...(annotations && annotations.length ? { annotations: require('./review-log').cleanAnnotations(annotations) } : {}), crawled_at: sum && sum.crawled_at ? Number(sum.crawled_at) : 0, hashes: cleanHashes(hashes),
    ...(self && state === 'approved' ? { self: true } : {}),   // 본인 승인 (만든 사람 = 승인자)
    ...(state === 'approved' && (check === 'single' || check === 'bulk') ? { check, checklist: require('./bulk/review-checklist').clean(checklist) } : {}) };
  fs.writeFileSync(fp, JSON.stringify(rec, null, 1));
  keep(fp);
  return status(s);
}

/** 승인 되돌리기 (벌크 Review Undo, 2026-12-10): 그 채널의 승인 해시가 이 내용이면 거둔다 — 다른 채널 승인이 남으면 승인 그대로, 없으면 승인 전(pending) */
function revoke(slug, channel, hash) {
  const s = cleanSlug(slug), a = s ? read(s) : null;
  if (!a || a.state !== 'approved' || !a.hashes || !hash || a.hashes[channel] !== hash) return;
  const rest = { ...a.hashes }; delete rest[channel];
  if (!Object.keys(rest).length) { write(s, { state: 'pending' }); return; }
  const fp = fileOf(s);
  fs.writeFileSync(fp, JSON.stringify({ ...a, hashes: rest }, null, 1));
  keep(fp);
}

/** 벌크 엑셀 작업의 행들 중 승인 안 된 제품 (묶음 상품은 구성품 모두) → [{ slug, model, status }] */
function pendingOf(items, channel) {
  const out = new Map();
  for (const it of items || []) {
    if (it.status !== 'ok' || (channel && (it.check === 'removed' || it.check === 'changes'))) continue;   // 이번 엑셀에서 뺀 것 · 수정 요청(원래 내용 유지)
    if (channel) {
      if (it.bundle?.length) {
        if (!it.hash || it.check !== 'ok' || it.checkedChannel !== channel || it.checkedHash !== it.hash ||
            !it.contentDigest || it.checkedContentDigest !== it.contentDigest) {
          out.set(`bundle:${it.row}`, { slug: '', model: it.model || '', status: 'pending' });
        }
      } else {
        const record = status(it.slug);
        if (!it.hash || record.status !== 'approved' || record.hashes?.[channel] !== it.hash) {
          out.set(`${it.slug}:${it.hash}`, { slug: it.slug, model: it.model || '',
            status: record.status === 'approved' ? 'stale' : record.status });
        }
        continue;
      }
    }
    const slugs = it.bundle && it.bundle.length ? it.bundle.map((x) => x.slug) : [it.slug];
    for (const s of slugs) {
      if (!s) {
        if (channel) out.set(`bundle:${it.row}`, { slug: '', model: it.model || '', status: 'pending' });
        continue;
      }
      if (out.has(s)) continue;
      const st = status(s).status;
      if (st !== 'approved') out.set(s, { slug: s, model: it.model || '', status: st });
    }
  }
  return [...out.values()];
}

router.get('/api/v1/approvals', (req, res) => {
  let slugs = String(req.query.slugs || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 2000);
  if (req.query.url) slugs = [cr.slugify(String(req.query.url))];
  const items = {};
  for (const s of slugs) items[cleanSlug(s)] = status(s);
  res.json({ gate: gateOn(), items });
});

async function post(req, res, slugs) {
  const guard = require('./auth/guard');
  const b = { ...(req.body || {}) }, who = guard.actorOf(req);   // 로그인한 사람이면 이름은 계정 이름 · actor 는 계정 id
  if (who.by) b.by = who.by;
  const state = b.state === 'pending' ? 'pending' : STATES.has(b.state) ? b.state : null;
  if (!state) return res.status(400).json({ error: "state must be 'approved', 'rejected', 'changes_requested' or 'pending'" });
  const own = new Set();   // 본인 승인: 벌크로 그 제품을 만든 사람이 승인 → 기록에 self:true (매니저도 된다 · 관리자는 via admin_override). 기록 없는 예전 제품은 해당 없음
  if (state === 'approved') {
    const bj = require('./bulk-jobs'), mine = [];
    for (const s of slugs) {
      const m = await bj.madeByOf(cleanSlug(s)), r = m && guard.selfApproval(req, [m.id]);
      if (r === 'self_approval') mine.push(cleanSlug(s)); else if (r) { own.add(cleanSlug(s)); if (r === 'admin_override') b.via = r; }
    }
    if (mine.length) return res.status(403).json({ error: 'self_approval', code: 'self_approval', slugs: mine });
  }
  if (state === 'rejected' && !String(b.comment || '').trim()) return res.status(400).json({ error: 'comment required to reject' });
  const items = {}, missing = [];
  for (const s of slugs) {
    const r = write(s, { state, by: b.by, via: b.via, self: own.has(cleanSlug(s)), comment: b.comment, pos: b.pos, hashes: b.hashes && b.hashes[cleanSlug(s)] ? b.hashes[cleanSlug(s)] : b.hashes });
    if (r) items[cleanSlug(s)] = r; else missing.push(cleanSlug(s));
  }
  const action = { approved: 'approve', rejected: 'reject', changes_requested: 'request_changes', pending: 'reset' }[state];
  require('./review-log').append(Object.keys(items).map((slug) => ({ slug, action, by: b.by, actor: who.actor, via: b.via || 'review', self: own.has(slug), comment: b.comment, pos: b.pos })))
    .catch((e) => console.warn('[approvals] 기록 실패', e.message));
  console.log(`[approvals] ${state} ${Object.keys(items).length}개${missing.length ? ` (없는 제품 ${missing.length})` : ''} via=${b.via || ''}`);
  res.json({ gate: gateOn(), items, missing });
}
router.post('/api/v1/approvals/:slug', cr.auth, (req, res) => post(req, res, [req.params.slug]).catch((e) => res.status(500).json({ error: e.message })));
router.post('/api/v1/approvals', cr.auth, (req, res) => {
  const slugs = Array.isArray((req.body || {}).slugs) ? req.body.slugs.slice(0, 2000) : [];
  if (!slugs.length) return res.status(400).json({ error: 'slugs required' });
  post(req, res, slugs).catch((e) => res.status(500).json({ error: e.message }));
});

module.exports = { router, status, isApproved, pendingOf, gateOn, write, revoke };   // write: 벌크 Check 확인 (bulk-jobs.js checkAction)
