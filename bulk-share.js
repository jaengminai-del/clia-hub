/**
 * bulk-share.js — 벌크 Review 공유 링크 (2026-12-01)
 *
 * 권한 (2026-12-10 장혁님): 계정 기능이 켜진 서버에서 링크는 「어느 작업인지」만 정한다 — 보기 · 승인 · 수정 요청 · 빼기 · 체크리스트 · 엑셀 받기는
 *   로그인한 계정의 역할 · 담당 법인으로, 작업 화면과 같은 규칙 (아래 capDenial · auth/roles.js checkCapOf). 아래 「로그인 없이」 설명은 계정 기능이 꺼진 서버의 것
 *
 * 작업 소유자가 Review 화면에서 [공유하기] → 로그인 없이(계정이 아직 없다) 그 작업의 Review 만 열어 PDP 를 보고 승인 · 수정 요청 · 삭제.
 *   토큰: 32바이트 랜덤(base64url 43자) — 작업 id 와 별개. 서버엔 sha256 해시만 둔다 (j.shares[] + 찾기용 shares 색인)
 *   만료: BULK_SHARE_DAYS (기본 14일) · [링크 끄기] 로 폐기 · 새로 만들면 이전 링크는 꺼진다 (한 작업에 켜진 링크 하나)
 *   공유 링크로 되는 것: 이 작업의 Review 보기(작업 id · 업로드 id · 엑셀 링크는 뺀 보기) · 승인 · 수정 요청 · 삭제 · 되돌리기 · 이 작업의 결정 기록.
 *     엑셀 받기 (2026-12-10, BU 별 받기 — 내부 화면과 같은 버튼): 계정 기능이 켜진 서버에서, 로그인한 사람의 역할이 엑셀 받기(bulk.download)를 가졌고
 *     그 작업의 법인이 담당 법인일 때만 (dlDenial). 계정 기능이 꺼진 서버는 예전처럼 공유 링크로 받지 못한다 (404)
 *   안 되는 것: 셀 내용 · 다시 준비 · 알림 · 중단 · 다른 작업 · 허브 (그런 API 가 이 경로 아래에 없다)
 *
 *   POST   /api/v1/bulk/jobs/:job/share            { by? }  → { url: '/bulk/s/<token>', id, expiresAt }   (소유자 — 작업 id 를 아는 화면)
 *   DELETE /api/v1/bulk/jobs/:job/share                     → { ok, off: n }                              ([링크 끄기])
 *   POST   /api/v1/bulk/jobs/:job/share/mail  { to: [메일…], by, lang } → 새 링크를 만들어(이전 링크는 꺼짐) 받는 사람마다 한 통씩
 *          → { sent, failed: [메일], url, id, expiresAt, replaced }   (SMTP clia@lge.com — bulk-jobs.js postMail → mail-send.js. 내용 bulk-mail.js buildShare)
 *          남용 방지: 받는 사람 최대 10명 · 형식 검사 · BULK_SHARE_MAIL_DOMAINS(쉼표, 비면 모두) ·
 *          작업당 한 시간에 BULK_SHARE_MAIL_PER_HOUR(기본 10)번 · 받는 사람 합계 BULK_SHARE_MAIL_RCPT_PER_HOUR(기본 30). 발송은 결정 기록에 (share_mail)
 *   GET    /bulk/s/:token                                   → 벌크 화면 (공유 모드, Referrer-Policy: no-referrer · no-store)
 *   GET    /api/v1/share/:token[?wait=1&v=]                 → 공유용 작업 보기
 *   POST   /api/v1/share/:token/check  { rows, action: ok|changes|remove|undo, by, reviewed, comment, pos, checklist, checkMode } → 공유용 작업 보기
 *          승인(ok)에 체크리스트는 묻지 않는다 (2026-12-08 — Review complete 에서 한 번, POST /final-check)
 *   POST   /api/v1/share/:token/final-check { by, checklist } → Review complete 체크리스트 (네 항목 모두)
 *   GET    /api/v1/share/:token/asis?row=  → { row, text } 올린 엑셀의 원래 설명 (As is description)
 *   GET    /api/v1/share/:token/events[?row=&limit=]        → { events }  (이 작업 것만)
 *   GET    /api/v1/share/:token/file[?bu=HS]                → 결과 엑셀 (전체 · BU 하나) — 위 조건일 때만, 잠김 규칙은 작업 화면과 같다 (bulk-routes.js sendFile)
 *   LG.com 과 비교 (2026-12-02, 읽기만):
 *   GET    /api/v1/bulk/jobs/:job/lg?row= · /api/v1/share/:token/lg?row=  → { slug, url, compare(캡처 있음), usps(lg.com USP 이름), copyDiff(카피 차이 수 | null) }
 *   GET    /api/v1/share/:token/compare/:slug?channel=      → 검토·승인 화면의 제품 보기 (이 작업 제품만 · 승인 기록 · 준비 작업 빼고)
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

const roleOf = (x) => (x === 'fix' ? 'fix' : '');   // '' = 검토 링크 · 'fix' = 수정용 링크 (Fix = Build, 2026-12-08)
async function create(j, by, role) {
  const token = crypto.randomBytes(32).toString('base64url');
  const hash = hashOf(token), now = Date.now(), r = roleOf(role);
  const rec = { id: hash.slice(0, 12), hash, createdAt: now, expiresAt: now + DAYS() * 864e5, revokedAt: null, by: String(by || '').slice(0, 120), ...(r ? { role: r } : {}) };
  j.shares = j.shares || [];
  for (const s of j.shares) if (!s.revokedAt && roleOf(s.role) === r) s.revokedAt = now;   // 한 작업에 켜진 링크는 종류마다 하나 (검토 · 수정용)
  j.shares.push(rec);
  await bulkJobs.persistNow(j);
  await loadIndex();
  index[hash] = { job: j.id, expiresAt: rec.expiresAt };
  await saveIndex();
  return { token, rec };
}
async function revoke(j, role) {
  const now = Date.now(), r = roleOf(role);
  let n = 0;
  for (const s of j.shares || []) if (!s.revokedAt && roleOf(s.role) === r) { s.revokedAt = now; n++; }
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
async function resolve(token, ip, role) {
  if (tooMany(ip)) return { status: 429, code: 'share_rate_limited' };
  if (!TOKEN_RE.test(String(token || ''))) { miss(ip); return { status: 404, code: 'share_not_found' }; }
  const hash = hashOf(token);
  await loadIndex();
  const at = index[hash];
  const j = at && (await bulkJobs.getJob(at.job));
  const rec = j && (j.shares || []).find((s) => s.hash === hash);
  if (!rec || !j.check || roleOf(rec.role) !== roleOf(role)) { miss(ip); return { status: 404, code: 'share_not_found' }; }   // 수정용 링크로는 검토 API 를, 검토 링크로는 Fix API 를 못 부른다
  if (rec.revokedAt) return { status: 410, code: 'share_revoked' };
  if (rec.expiresAt <= Date.now()) return { status: 410, code: 'share_expired' };
  return { j, rec };
}
const ERR = { share_not_found: 'This link does not exist', share_revoked: 'This link was turned off', share_expired: 'This link has expired', share_rate_limited: 'Too many attempts' };
const gateFor = (role) => async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  const r = await resolve(req.params.token, req.ip, role);
  if (!r.j) return res.status(r.status).json({ error: ERR[r.code], code: r.code });
  // 검토 링크는 로그인한 사람만 (2026-12-10 장혁님 — 이름만 적고 들어가는 방식은 없앰). 승인 대기 · 비밀번호 바꾸기 전 계정도 못 본다.
  //   계정 기능이 꺼진 서버(ACCOUNTS off)는 로그인이 없으니 예전처럼 (Fix 링크는 이번 범위 밖 — 그대로)
  if (!role && require('./auth/guard').accounts()) {
    const u = req.user;
    if (!u || u.kind !== 'user') return res.status(401).json({ error: 'Sign in to review', code: 'login_required' });
    if (u.status !== 'active') return res.status(403).json({ error: 'Your account is not active yet', code: u.status === 'must_change' ? 'password_change_required' : 'pending' });
    const no = capDenial(req, r.j, 'review.read');   // 보기: 검토 보기 권한 + 담당 법인 (작업 화면과 같다 — 링크만으로는 다른 법인의 작업을 못 본다)
    if (no) return res.status(no.status).json(no);
  }
  req.share = r;
  next();
};
const gate = gateFor(''), fixGate = gateFor('fix');

// 공유 링크의 권한 (2026-12-10 장혁님 — 운영 테스트): 링크는 「어느 작업인지」만 정한다. 무엇을 할 수 있는지는 작업 화면과 같은 규칙 (auth/roles.js) —
//   보기 = review.read + 담당 법인 · 승인 · 빼기 · 되돌리기 = review.approve · 수정 요청 = review.changes · 체크리스트 = review.approve · 본인 승인 막기도 같다.
//   그전에는 로그인한 활성 계정이면 누구든(에디터 · 뷰어 · 다른 법인 매니저 · 작업을 만든 본인) 링크로 승인 · 수정 요청 · 빼기 · 체크리스트를 할 수 있었다.
//   계정 기능이 켜진 서버에서는 AUTH_MODE 와 상관없이 늘 본다 (로그인을 요구하는 것과 같은 조건). 계정 기능이 꺼진 서버는 예전처럼 (로그인이 없다)
function capDenial(req, j, cap) {
  if (!require('./auth/guard').accounts()) return null;
  const u = req.user, cc = bulkJobs.countryOf(j);
  if (!u || u.kind !== 'user' || !require('./auth/roles').can(u, cap)) return { status: 403, error: 'forbidden', code: 'forbidden' };
  if (!u.all && cc && !(u.corps || []).includes(cc)) return { status: 403, error: 'forbidden', code: 'corp_forbidden' };
  return null;
}

// 공유 링크로 엑셀 받기 (2026-12-10): 계정 기능이 켜져 있고(gate 가 로그인한 활성 계정임을 이미 봤다), 그 사람의 역할이 엑셀 받기를 가졌고,
//   작업의 법인이 담당 법인일 때만 — 작업 화면의 /file 과 같은 조건 (auth/roles.js). AUTH_MODE 와 상관없이 늘 본다 (링크만으로는 못 받게)
function dlDenial(req, j) {
  if (!require('./auth/guard').accounts()) return { status: 404, error: 'not found', code: 'not_found' };
  return capDenial(req, j, 'bulk.download');
}
/** 공유용 보기: 작업 id · 업로드 id · 엑셀 링크 · 알림 · 파일명은 뺀다 (받는 사람이 다른 API 를 부를 수 없게). dl: 이 사람이 이 링크로 엑셀을 받을 수 있는지 */
function shareView(j, rec, dl = false, fix = false) {
  const v = bulkJobs.jobView(j);
  for (const k of ['id', 'upload', 'file', 'fileName', 'notify', 'skus', 'share']) delete v[k];
  if (v.parts) v.parts = Object.fromEntries(Object.entries(v.parts).map(([k, { job, fileName, outName, ...x }]) => [k, x]));   // 통합 업로드: 마켓플레이스별 작업 id · 파일명도 빼고
  if (v.createdBy) v.createdBy = { name: v.createdBy.name || '', org: v.createdBy.org || '', at: v.createdBy.at || 0 };   // 만든 사람은 이름 · 소속만 (계정 id 는 빼고)
  return { ...v, role: 'share', dl: !!dl, ...(fix ? { fixJob: j.id } : {}), shareInfo: { id: rec.id, expiresAt: rec.expiresAt } };
}
// fixJob: 수정(Fix)을 할 수 있는 계정(제작 권한 + 담당 법인)에게만 작업 id — 수정 요청을 받은 제품을 이 화면에서 바로 빌더(Fix)로 연다.
//   그 계정은 작업 화면도 열 수 있으니 새로 알려 주는 것이 없고, Fix API 는 작업 화면의 것 그대로 (권한 · 법인은 auth/guard.js 가 본다)
const fixOk = (req, j) => require('./auth/guard').accounts() && !capDenial(req, j, 'build');
const viewFor = (req, j = req.share.j) => shareView(j, req.share.rec, !dlDenial(req, j), fixOk(req, j));

// ── 소유자 ──
router.post('/api/v1/bulk/jobs/:job/share', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  if (!j.check) return res.status(400).json({ error: 'only Check jobs can be shared', code: 'not_check' });
  const role = roleOf((req.body || {}).role);
  const who = require('./auth/guard').actorOf(req), { token, rec } = await create(j, who.by || (req.body || {}).by, role);
  reviewLog.append([{ job: j.id, action: 'share', by: who.by || (req.body || {}).by || '', org: who.org, actor: who.actor, via: 'direct', share: rec.id, comment: role || '' }]).catch(() => {});   // Activity (2026-12-10)
  console.log(`[bulk-share] on ${j.id} ${role || 'share'}=${rec.id} until ${new Date(rec.expiresAt).toISOString()}`);
  res.set('Cache-Control', 'no-store');
  res.json({ url: role === 'fix' ? `/bulk/f/${token}` : `/bulk/s/${token}`, role, id: rec.id, createdAt: rec.createdAt, expiresAt: rec.expiresAt, days: DAYS() });
});
router.delete('/api/v1/bulk/jobs/:job/share', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  const n = await revoke(j, req.query.role);
  console.log(`[bulk-share] off ${j.id} ${roleOf(req.query.role) || 'share'} (${n})`);
  res.json({ ok: true, off: n });
});

// ── 이메일로 공유 (2026-12-01) ──
const MAIL_MAX_TO = 10;
const perHour = () => Math.max(1, parseInt(process.env.BULK_SHARE_MAIL_PER_HOUR, 10) || 10);
const rcptPerHour = () => Math.max(1, parseInt(process.env.BULK_SHARE_MAIL_RCPT_PER_HOUR, 10) || 30);
const MAIL_RE = /^[^\s@<>"(),;:\\[\]]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/i;
function mailAllowed(e) {
  const x = String(e || '').trim().toLowerCase();
  if (x.length > 254 || !MAIL_RE.test(x)) return false;
  const allow = String(process.env.BULK_SHARE_MAIL_DOMAINS || '').split(',').map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
  const dom = x.split('@')[1];
  return !allow.length || allow.some((d) => dom === d || dom.endsWith('.' + d));
}
/** 메일 주소 → 그 계정의 소속 법인 (계정 기능이 켜져 있을 때만 · 못 찾으면 '') */
async function recipientCorp() {
  try {
    if (!require('./auth/guard').accounts()) return () => '';
    const store = require('./auth/store');
    await store.load();
    return (addr) => { const a = store.byEmail(addr); return (a && a.corporation) || ''; };
  } catch (_) { return () => ''; }
}
const mailing = new Set();   // 작업 하나에 한 번에 한 요청 (두 번 눌러 두 번 보내지 않게)
router.post('/api/v1/bulk/jobs/:job/share/mail', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  if (!j.check) return res.status(400).json({ error: 'only Check jobs can be shared', code: 'not_check' });
  if (!bulkJobs.mailReady()) return res.status(503).json({ error: 'mail is not set up', code: 'no_mail' });
  const b = req.body || {};
  const to = [...new Set((Array.isArray(b.to) ? b.to : []).map((x) => String(x || '').trim().toLowerCase()).filter(Boolean))];
  if (!to.length) return res.status(400).json({ error: 'recipients required', code: 'no_recipients' });
  if (to.length > MAIL_MAX_TO) return res.status(400).json({ error: `at most ${MAIL_MAX_TO} recipients`, code: 'too_many_recipients', max: MAIL_MAX_TO });
  const bad = to.filter((x) => !mailAllowed(x));
  if (bad.length) return res.status(400).json({ error: 'email address not allowed', code: 'bad_email', rejected: bad });
  const hour = Date.now() - 3600 * 1000;
  const recent = (j.shareMails || []).filter((x) => x.at > hour);
  if (recent.length >= perHour() || recent.reduce((n, x) => n + x.n, 0) + to.length > rcptPerHour()) {
    return res.status(429).json({ error: 'too many emails for this job, try again later', code: 'mail_limit' });
  }
  if (mailing.has(j.id)) return res.status(409).json({ error: 'already sending', code: 'busy' });
  mailing.add(j.id);
  try {
    // 한도는 보내기 전에 센다 (실패해도 횟수에 든다 — 되풀이해서 부르는 것을 막으려고)
    j.shareMails = [...recent, { at: Date.now(), n: to.length }];
    const replaced = !!bulkJobs.shareInfo(j);
    const who = require('./auth/guard').actorOf(req), by = String(who.by || b.by || '').trim().slice(0, 80);   // 로그인한 사람이면 계정 이름 · actor
    const { token, rec } = await create(j, by);
    const base = (process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const url = `${base}/bulk/s/${token}`;
    const products = new Set(j.items.map((it) => (it.bundle ? 'b:' + it.row : it.slug || it.url || 'r:' + it.row))).size;
    const lang = /^[a-z]{2}$/.test(b.lang || '') ? b.lang : j.lang;
    const corpOf = await recipientCorp();
    const sent = [], failed = [];
    for (const addr of to) {   // 한 사람에 한 통 (받는 사람끼리 주소가 보이지 않게)
      // 만료 시각은 받는 사람 계정의 법인 시간대 (2026-12-03) — 계정이 없으면 남은 날 수
      const m = require('./bulk-mail').buildShare(j, { base, url, lang, by, expiresAt: rec.expiresAt, products, corp: corpOf(addr) });
      try { await bulkJobs.postMail({ to: [addr], by: req.user && req.user.kind === 'user' ? req.user.id : '', subject: m.subject, html: m.html, text: m.text, ...(m.attachments && m.attachments.length ? { attachments: m.attachments } : {}) }); sent.push(addr); }   // 로고(cid)
      catch (e) { failed.push(addr); console.warn('[bulk-share] mail failed', j.id, e.message); }
    }
    await reviewLog.append([{ job: j.id, action: 'share_mail', by, org: who.org, actor: who.actor, via: 'direct', share: rec.id, to: sent, comment: failed.length ? `failed: ${failed.length}` : '' }])
      .catch((e) => console.warn('[bulk-share] log', e.message));
    console.log(`[bulk-share] mail ${j.id} share=${rec.id} sent=${sent.length} failed=${failed.length}`);   // 주소는 로그에 남기지 않는다 (결정 기록에만)
    res.status(sent.length ? 200 : 502).json({ sent: sent.length, failed, url: `/bulk/s/${token}`, id: rec.id, createdAt: rec.createdAt, expiresAt: rec.expiresAt, replaced,
      ...(sent.length ? {} : { error: 'mail failed', code: 'mail_failed' }) });
  } finally { mailing.delete(j.id); }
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
  let { j } = req.share;
  if (req.query.wait && /^\d+$/.test(req.query.v || '') && (j.status === 'running' || j.status === 'queued' || req.query.all === '1')) {   // all=1: 끝난 작업도 (Review 화면이 다른 사람의 결정 · Fix 다시 준비를 새로고침 없이, 2026-12-10)
    await bulkJobs.whenChanged(j.id, +req.query.v, 20 * 1000);
    j = (await bulkJobs.getJob(j.id)) || j;
  }
  if (j.status !== 'running' && j.status !== 'queued') await require('./crawl-store').whenListed(75 * 1000);
  res.json(viewFor(req, j));
});
// Review 카드의 설명 글 (2026-12-14) — 작업 화면 /api/v1/bulk/jobs/:job/texts 와 같다
router.get('/api/v1/share/:token/texts', gate, async (req, res) => {
  if (!(await bulkJobs.draftsReady(req.share.j))) return res.status(503).json(require('./sg-draft').WARMING);
  res.json({ channel: req.share.j.channel, rows: await bulkJobs.reviewTexts(req.share.j) });
});
const SHARE_ACTIONS = new Set(['ok', 'changes', 'remove', 'undo']);
router.post('/api/v1/share/:token/check', gate, async (req, res) => {
  const { j, rec } = req.share, b = req.body || {};
  const action = String(b.action || '');
  if (!SHARE_ACTIONS.has(action)) return res.status(403).json({ error: 'not allowed with a shared link', code: 'share_forbidden' });
  const guard = require('./auth/guard'), no = capDenial(req, j, require('./auth/roles').checkCapOf(action));   // 작업 화면과 같은 권한 (위 capDenial)
  if (no) return res.status(no.status).json(no);
  const self = action === 'ok' ? guard.selfApproval(req, bulkJobs.creatorsOf(j)) : null;   // 본인이 만든 작업은 다른 승인자가 — 관리자는 admin_override (bulk-routes.js 와 같다)
  if (self === 'self_approval') return res.status(403).json({ error: 'self_approval', code: 'self_approval' });
  const who = guard.actorOf(req), by = String(who.by || b.by || '').trim().slice(0, 120);   // 로그인한 사람은 계정 이름 · 소속 (2026-12-10) — 적은 이름은 로그인 안 했을 때만
  if (!by) return res.status(400).json({ error: 'reviewer name required', code: 'name_required' });
  const rows = (Array.isArray(b.rows) ? b.rows : [b.row]).map((x) => parseInt(x, 10)).filter((x) => x >= 1).slice(0, 6000);
  const r = await bulkJobs.checkAction(j, rows, action, by, true, b.reviewed, { via: self === 'admin_override' ? self : 'share', self: !!self, share: rec.id, actor: who.actor, org: who.org, comment: b.comment, pos: b.pos, annotations: b.annotations, append: b.append === true, opened: b.opened })
    .catch((e) => ({ error: e.message, status: 500 }));
  if (r.error) return res.status(r.status || 400).json({ error: r.error, code: r.code, missing: r.missing, skipped: r.skipped });
  res.json({ ...viewFor(req, j), ...(r.skipped ? { skipped: r.skipped } : {}), ...(r.partial ? { partial: r.partial } : {}) });
});
router.post('/api/v1/share/:token/final-check', gate, async (req, res) => {
  const { j, rec } = req.share, b = req.body || {};
  const no = capDenial(req, j, 'review.approve');   // 체크리스트는 승인자의 확인 (작업 화면의 /final-check 와 같은 권한)
  if (no) return res.status(no.status).json(no);
  const who = require('./auth/guard').actorOf(req), by = String(who.by || b.by || '').trim().slice(0, 120);
  if (!by) return res.status(400).json({ error: 'reviewer name required', code: 'name_required' });
  const r = await bulkJobs.finalCheck(j, b.checklist, by, { via: 'share', share: rec.id, actor: who.actor, org: who.org, bu: b.bu || undefined }).catch((e) => ({ error: e.message, status: 500 }));
  if (r.error) return res.status(r.status || 400).json({ error: r.error, code: r.code, missing: r.missing });
  res.json(viewFor(req, j));
});
router.get('/api/v1/share/:token/file', gate, (req, res) => {
  const no = dlDenial(req, req.share.j);
  if (no) return res.status(no.status).json(no);
  return require('./bulk-routes').sendFile(req, res, req.share.j, { via: 'share', share: req.share.rec.id });
});
router.get('/api/v1/share/:token/events', gate, async (req, res) => {
  const row = req.query.row != null ? parseInt(req.query.row, 10) : undefined;
  const limit = Math.max(1, Math.min(500, parseInt(req.query.limit, 10) || 50));   // Activity 는 작업 전체 (소유자 화면과 같은 500)
  const evs = await reviewLog.withNames(await reviewLog.forJob(req.share.j.id, { row, limit }));   // 옛 기록의 이메일 → 계정 이름 · 소속 (2026-12-10)
  res.json({ events: evs.map(({ job, actor, ...x }) => x) });   // 작업 id · 계정 id 는 빼고
});

// ── 수정용 링크 (Fix = Build, 2026-12-08): 작업당 하나 · 이름 한 번 — 이 작업의 Fix 모드 빌더만 (승인 · 결정 · 엑셀 받기 · 다른 작업 없음) ──
//   GET  /bulk/f/:token[?row=]               → 빌더 화면 (Fix 모드, <base href="/shopee-lazada-pdp/">)
//   GET  /api/v1/fix/:token                  → Fix 목록 (작업 id 없음)
//   GET  /api/v1/fix/:token/pdp?row=         → 빌더가 열 PDP (크롤 데이터 · 생성 HTML · 저장한 편집본)
//   POST /api/v1/fix/:token/save { row, html, by } → 편집본 저장 → 다시 준비 → Fixed
let fixHtml = null;
router.get('/bulk/f/:token', (req, res) => {
  if (!fixHtml) fixHtml = fs.readFileSync(path.join(__dirname, 'shopee-lazada-pdp', 'index.html'), 'utf8').replace('<head>', '<head>\n<base href="/shopee-lazada-pdp/">');
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Content-Security-Policy': "frame-ancestors 'self'" });
  res.type('html').send(fixHtml);
});
router.get('/api/v1/fix/:token', fixGate, (req, res) => {
  res.json({ ...bulkJobs.fixView(req.share.j), role: 'fix', shareInfo: { id: req.share.rec.id, expiresAt: req.share.rec.expiresAt } });
});
router.get('/api/v1/fix/:token/pdp', fixGate, async (req, res) => {
  const r = await bulkJobs.fixPdp(req.share.j, parseInt(req.query.row, 10)).catch((e) => ({ status: 503, error: 'could not open this product now', code: 'sys', detail: e.message }));
  if (r.error) { if (r.detail) console.warn('[bulk-share] fix pdp', r.detail); return res.status(r.status).json({ error: r.error, code: r.code }); }
  res.json(r);
});
router.post('/api/v1/fix/:token/save', fixGate, async (req, res) => {
  const { j, rec } = req.share, b = req.body || {};
  const who = require('./auth/guard').actorOf(req), by = String(who.by || b.by || '').trim().slice(0, 120);
  if (!by) return res.status(400).json({ error: 'name required', code: 'name_required' });
  const w = { by, org: who.org, actor: who.actor, via: 'fix', share: rec.id, seen: typeof b.seen === 'string' ? b.seen : '' }, row = parseInt(b.row, 10);
  const r = await (b.undo ? bulkJobs.fixUndo(j, row, String(b.undo), w) : bulkJobs.fixSave(j, row, b.html, w, b.desc)).catch((e) => ({ status: 500, error: e.message }));
  if (r.error) return res.status(r.status || 400).json({ error: r.error, code: r.code });
  res.json({ ...bulkJobs.fixView(j), ...(r.skipped && r.skipped.length ? { skipped: r.skipped } : {}), ...(r.seen ? { seen: r.seen } : {}), role: 'fix', shareInfo: { id: rec.id, expiresAt: rec.expiresAt } });
});

// ── LG.com 과 비교 (2026-12-02): 이 작업의 제품만 · 읽기만 ──
/** 행 → 비교할 제품 (묶음은 첫 구성품) */
function slugOfRow(j, row) {
  const it = j.items.find((x) => x.row === row);
  if (!it) return null;
  return it.bundle && it.bundle.length ? (it.bundle.find((x) => x.slug) || {}).slug || '' : it.slug || '';
}
const jobSlugs = (j) => new Set(j.items.flatMap((it) => [it.slug, ...((it.bundle || []).map((x) => x.slug))]).filter(Boolean));
async function lgOf(j, req, res) {
  const slug = slugOfRow(j, parseInt(req.query.row, 10)), part = bulkJobs.at(j, parseInt(req.query.row, 10)).j;
  if (slug == null) return res.status(404).json({ error: 'row not found' });
  if (!slug) return res.json({ slug: '', url: '', compare: false, usps: [], copyDiff: null });
  if (!(await require('./review').loaded(slug, res))) return;
  res.json(require('./review').lgFacts(slug, (part || j).channel));
}
router.get('/api/v1/bulk/jobs/:job/lg', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j || !j.check) return res.status(404).json({ error: 'job not found' });
  lgOf(j, req, res);
});
router.get('/api/v1/share/:token/lg', gate, (req, res) => lgOf(req.share.j, req, res));
// As is description (2026-12-08): 올린 엑셀의 원래 설명 칸
async function asisRes(j, req, res) {
  const r = await bulkJobs.asisOf(j, parseInt(req.query.row, 10)).catch((e) => ({ status: 503, error: 'could not read the original file now', code: 'sys', detail: e.message }));
  if (r.error) { if (r.detail) console.warn('[bulk-share] asis', r.detail); return res.status(r.status).json({ error: r.error, code: r.code }); }
  res.set('Cache-Control', 'no-store'); res.json(r);
}
router.get('/api/v1/bulk/jobs/:job/asis', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j || !j.check) return res.status(404).json({ error: 'job not found' });
  asisRes(j, req, res);
});
router.get('/api/v1/share/:token/asis', gate, (req, res) => asisRes(req.share.j, req, res));
// 비교 전용 화면 (/review/?compare=) 이 읽는 것 — 검토·승인 화면과 같은 모양에서 승인 기록 · 준비 작업은 뺀다
router.get('/api/v1/share/:token/compare/:slug', gate, async (req, res) => {
  const slug = path.basename(String(req.params.slug || ''));
  if (!jobSlugs(req.share.j).has(slug)) return res.status(404).json({ error: 'product not found' });
  if (!(await require('./review').loaded(slug, res))) return;
  const v = await require('./review').itemViewSaved(slug, req.query.channel);
  if (!v) return res.status(404).json({ error: 'product not found' });
  res.json({ ...v, approval: { status: v.approval.status }, job: null, gate: false });
});

module.exports = { router, gate, capDenial, resolve, shareView, hashOf, mailAllowed, _resetIndex: () => { index = null; } };
