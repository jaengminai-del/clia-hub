/**
 * bulk-share.js — 벌크 Review 공유 링크 (2026-12-01)
 *
 * 작업 소유자가 Review 화면에서 [공유하기] → 로그인 없이(계정이 아직 없다) 그 작업의 Review 만 열어 PDP 를 보고 승인 · 수정 요청 · 삭제.
 *   토큰: 32바이트 랜덤(base64url 43자) — 작업 id 와 별개. 서버엔 sha256 해시만 둔다 (j.shares[] + 찾기용 shares 색인)
 *   만료: BULK_SHARE_DAYS (기본 14일) · [링크 끄기] 로 폐기 · 새로 만들면 이전 링크는 꺼진다 (한 작업에 켜진 링크 하나)
 *   공유 링크로 되는 것: 이 작업의 Review 보기(작업 id · 업로드 id · 엑셀 링크는 뺀 보기) · 승인 · 수정 요청 · 삭제 · 되돌리기 · 이 작업의 결정 기록.
 *   안 되는 것: 엑셀 받기 · 셀 내용 · 다시 준비 · 알림 · 중단 · 다른 작업 · 허브 (그런 API 가 이 경로 아래에 없다)
 *
 *   POST   /api/v1/bulk/jobs/:job/share            { by? }  → { url: '/bulk/s/<token>', id, expiresAt }   (소유자 — 작업 id 를 아는 화면)
 *   DELETE /api/v1/bulk/jobs/:job/share                     → { ok, off: n }                              ([링크 끄기])
 *   GET    /bulk/s/:token                                   → 벌크 화면 (공유 모드, Referrer-Policy: no-referrer · no-store)
 *   GET    /api/v1/share/:token[?wait=1&v=]                 → 공유용 작업 보기
 *   POST   /api/v1/share/:token/check  { rows, action: ok|changes|remove|undo, by, reviewed, comment, pos } → 공유용 작업 보기
 *   GET    /api/v1/share/:token/events[?row=&limit=]        → { events }  (이 작업 것만)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const bulkJobs = require('./bulk-jobs');
const reviewLog = require('./review-log');

const router = express.Router();
const DAYS = () => Math.max(1, Math.min(90, parseInt(process.env.BULK_SHARE_DAYS, 10) || 14));
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const hashOf = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const INDEX = () => path.join(bulkJobs.DIR, 'shares.json');
const store = () => require('./crawl-store');

// 해시 → 작업 id 색인 (로컬 + 버킷 bulk/shares.json). 재배포 뒤 로컬에 없으면 버킷에서
let index = null, indexLoad = null;
async function loadIndex() {
  if (index) return index;
  if (!indexLoad) {
    indexLoad = (async () => {
      let buf = null;
      try { buf = fs.readFileSync(INDEX()); } catch (_) { buf = await store().getBuffer('bulk/shares.json').catch(() => null); }
      try { index = buf ? JSON.parse(buf.toString('utf8')) : {}; } catch (_) { index = {}; }
      return index;
    })().finally(() => { indexLoad = null; });
  }
  return indexLoad;
}
async function saveIndex() {
  const now = Date.now();
  for (const [h, x] of Object.entries(index)) if (x.expiresAt < now - 30 * 864e5) delete index[h];   // 만료 30일 지난 것은 색인에서만 정리
  const buf = Buffer.from(JSON.stringify(index));
  fs.mkdirSync(path.dirname(INDEX()), { recursive: true });
  fs.writeFileSync(INDEX(), buf);
  await store().putBuffer('bulk/shares.json', buf, 'application/json').catch(() => {});
}

async function create(j, by) {
  const token = crypto.randomBytes(32).toString('base64url');
  const hash = hashOf(token), now = Date.now();
  const rec = { id: hash.slice(0, 12), hash, createdAt: now, expiresAt: now + DAYS() * 864e5, revokedAt: null, by: String(by || '').slice(0, 120) };
  j.shares = j.shares || [];
  for (const s of j.shares) if (!s.revokedAt) s.revokedAt = now;   // 한 작업에 켜진 링크는 하나
  j.shares.push(rec);
  await bulkJobs.persistNow(j);
  await loadIndex();
  index[hash] = { job: j.id, expiresAt: rec.expiresAt };
  await saveIndex();
  return { token, rec };
}
async function revoke(j) {
  const now = Date.now();
  let n = 0;
  for (const s of j.shares || []) if (!s.revokedAt) { s.revokedAt = now; n++; }
  if (n) await bulkJobs.persistNow(j);
  return n;
}

// 틀린 토큰을 계속 넣는 것 (같은 주소에서 10분에 30번) — 잠깐 막는다
const misses = new Map();
const tooMany = (ip) => { const m = misses.get(ip); return !!m && m.n >= 30 && Date.now() - m.at < 10 * 60 * 1000; };
function miss(ip) {
  const m = misses.get(ip);
  if (!m || Date.now() - m.at > 10 * 60 * 1000) misses.set(ip, { n: 1, at: Date.now() }); else m.n++;
  if (misses.size > 5000) misses.clear();
}

/** 토큰 → { j, rec } 또는 { status, code } (없음 404 · 꺼짐 410 · 만료 410) */
async function resolve(token, ip) {
  if (tooMany(ip)) return { status: 429, code: 'share_rate_limited' };
  if (!TOKEN_RE.test(String(token || ''))) { miss(ip); return { status: 404, code: 'share_not_found' }; }
  const hash = hashOf(token);
  await loadIndex();
  const at = index[hash];
  const j = at && (await bulkJobs.getJob(at.job));
  const rec = j && (j.shares || []).find((s) => s.hash === hash);
  if (!rec || !j.check) { miss(ip); return { status: 404, code: 'share_not_found' }; }
  if (rec.revokedAt) return { status: 410, code: 'share_revoked' };
  if (rec.expiresAt <= Date.now()) return { status: 410, code: 'share_expired' };
  return { j, rec };
}
const ERR = { share_not_found: 'This link does not exist', share_revoked: 'This link was turned off', share_expired: 'This link has expired', share_rate_limited: 'Too many attempts' };
async function gate(req, res, next) {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  const r = await resolve(req.params.token, req.ip);
  if (!r.j) return res.status(r.status).json({ error: ERR[r.code], code: r.code });
  req.share = r;
  next();
}

/** 공유용 보기: 작업 id · 업로드 id · 엑셀 링크 · 알림 · 파일명은 뺀다 (받는 사람이 다른 API 를 부를 수 없게) */
function shareView(j, rec) {
  const v = bulkJobs.jobView(j);
  for (const k of ['id', 'upload', 'file', 'fileName', 'notify', 'skus', 'share']) delete v[k];
  return { ...v, role: 'share', shareInfo: { id: rec.id, expiresAt: rec.expiresAt } };
}

// ── 소유자 ──
router.post('/api/v1/bulk/jobs/:job/share', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  if (!j.check) return res.status(400).json({ error: 'only Check jobs can be shared', code: 'not_check' });
  const { token, rec } = await create(j, (req.body || {}).by);
  console.log(`[bulk-share] on ${j.id} share=${rec.id} until ${new Date(rec.expiresAt).toISOString()}`);
  res.set('Cache-Control', 'no-store');
  res.json({ url: `/bulk/s/${token}`, id: rec.id, createdAt: rec.createdAt, expiresAt: rec.expiresAt, days: DAYS() });
});
router.delete('/api/v1/bulk/jobs/:job/share', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  const n = await revoke(j);
  console.log(`[bulk-share] off ${j.id} (${n})`);
  res.json({ ok: true, off: n });
});

// ── 공유 링크 ──
let pageHtml = null;
router.get('/bulk/s/:token', (req, res) => {
  // 토큰이 틀려도 같은 화면 (화면이 API 로 확인하고 '링크가 만료됨' 등을 보여 준다) — 주소로는 아무것도 알려 주지 않는다
  if (!pageHtml) pageHtml = fs.readFileSync(path.join(__dirname, 'bulk', 'index.html'), 'utf8').replace('<head>', '<head>\n<base href="/bulk/">');
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Content-Security-Policy': "frame-ancestors 'none'" });
  res.type('html').send(pageHtml);
});
router.get('/api/v1/share/:token', gate, async (req, res) => {
  let { j, rec } = req.share;
  if (req.query.wait && /^\d+$/.test(req.query.v || '') && (j.status === 'running' || j.status === 'queued')) {
    await bulkJobs.whenChanged(j.id, +req.query.v, 20 * 1000);
    j = (await bulkJobs.getJob(j.id)) || j;
  }
  if (j.status !== 'running' && j.status !== 'queued') await require('./crawl-store').whenPulled(75 * 1000);
  res.json(shareView(j, rec));
});
const SHARE_ACTIONS = new Set(['ok', 'changes', 'remove', 'undo']);
router.post('/api/v1/share/:token/check', gate, async (req, res) => {
  const { j, rec } = req.share, b = req.body || {};
  const action = String(b.action || '');
  if (!SHARE_ACTIONS.has(action)) return res.status(403).json({ error: 'not allowed with a shared link', code: 'share_forbidden' });
  const by = String(b.by || '').trim().slice(0, 120);
  if (!by) return res.status(400).json({ error: 'reviewer name required', code: 'name_required' });
  const rows = (Array.isArray(b.rows) ? b.rows : [b.row]).map((x) => parseInt(x, 10)).filter((x) => x >= 1).slice(0, 5000);
  const r = await bulkJobs.checkAction(j, rows, action, by, true, b.reviewed, { via: 'share', share: rec.id, comment: b.comment, pos: b.pos, annotations: b.annotations })
    .catch((e) => ({ error: e.message, status: 500 }));
  if (r.error) return res.status(r.status || 400).json({ error: r.error, code: r.code });
  res.json(shareView(j, rec));
});
router.get('/api/v1/share/:token/events', gate, async (req, res) => {
  const row = req.query.row != null ? parseInt(req.query.row, 10) : undefined;
  const limit = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 50));
  const evs = await reviewLog.forJob(req.share.j.id, { row, limit });
  res.json({ events: evs.map(({ job, ...x }) => x) });   // 작업 id 는 빼고
});

module.exports = { router, resolve, shareView, hashOf, _resetIndex: () => { index = null; } };
