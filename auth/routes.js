/**
 * auth/routes.js — 로그인 · 가입 · 비밀번호 · 계정 관리 API (2026-12-02)
 *
 *   GET  /api/v1/auth/me                       → { mode, user | null, pending(관리자만), roles, corps }
 *   POST /api/v1/auth/signup/code { email, lang }  → 메일로 6자리 인증 코드 (10분 · 5번 틀리면 끝 · 60초 뒤 다시 · 메일당 한 시간 5번)
 *   POST /api/v1/auth/signup  { email(= ID), code, password, password2, firstName, lastName, team, corporation(uk·de·th·sg·sa · hsad · other), company(other 일 때) }  — 역할은 관리자가 승인하면서  → 승인 대기로 만들고 로그인 (승인 전엔 안내만). AUTH_ADMIN_EMAILS 면 바로 admin
 *   POST /api/v1/auth/login   { email, password }   → 세션 쿠키. 틀리면 같은 답 (bad_login) · 5번 틀리면 15분 잠금 · 주소당 30번
 *   POST /api/v1/auth/logout
 *   POST /api/v1/auth/password { current, next }    → 본인 비밀번호 변경
 *   POST /api/v1/auth/forgot   { email, lang }      → 메일로 재설정 링크 (60분 · 한 번). 메일이 있는지 없는지는 알려 주지 않는다
 *   GET  /api/v1/auth/reset?token=  · POST /api/v1/auth/reset { token, password }   (링크는 /auth/#reset=<토큰> — # 뒤라 서버 기록 · Referer 에 안 남는다)
 * 관리자 (admin — AUTH_MODE 와 상관없이 늘 검사):
 *   GET  /api/v1/accounts?status=&q=           → { accounts, pending }
 *   POST /api/v1/accounts  { email, name, role, corps, send, lang }   → 초대 (활성 · 비밀번호 정하기 링크 72시간)
 *   POST /api/v1/accounts/:id/{approve|reject|update|suspend|activate}  { role, corps, name }
 *   POST /api/v1/accounts/:id/reset-link { send, lang } → { url, expiresAt } (관리자는 비밀번호를 볼 수 없다 — 링크만)
 *   GET  /api/v1/accounts/:id/events           → 계정 기록
 */
const express = require('express');
const store = require('./store');
const roles = require('./roles');
const guard = require('./guard');

const router = express.Router();
const json = express.json({ limit: '64kb' });
const secure = (req) => req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
function setCookie(req, res, token, maxAgeMs) {
  res.append('Set-Cookie', `${guard.COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAgeMs / 1000)}${secure(req) ? '; Secure' : ''}`);
}
const clearCookie = (req, res) => res.append('Set-Cookie', `${guard.COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure(req) ? '; Secure' : ''}`);
const SESSION_MS = () => Math.max(1, Math.min(30, parseFloat(process.env.AUTH_SESSION_DAYS) || 7)) * 864e5;
const base = (req) => `${secure(req) ? 'https' : req.protocol}://${req.get('host')}`;
const err = (res, r) => res.status(r.status || 400).json({ error: r.error, code: r.error, ...(r.until ? { until: r.until } : {}) });
// 쓰기 요청은 같은 사이트에서만 (다른 사이트의 폼 · 스크립트가 로그인 · 가입을 대신 보내지 못하게)
router.use(['/api/v1/auth', '/api/v1/accounts'], (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.headers.origin) { try { if (new URL(req.headers.origin).host !== req.headers.host) return res.status(403).json({ error: 'cross_site', code: 'cross_site' }); } catch (_) { return res.status(403).json({ error: 'cross_site', code: 'cross_site' }); } }
  next();
});
const userOf = (req) => (req.user && req.user.kind === 'user' ? store.byId(req.user.id) : null);
async function sendLink(a, link, kind, lang, req) {
  const mail = require('../bulk-mail').buildAuthLink({ kind, name: a.name, email: a.email, url: `${base(req)}/auth/#${kind === 'invite' ? 'invite' : 'reset'}=${link.token}`, expiresAt: link.exp, lang, base: base(req) });
  await require('../bulk-jobs').postMail({ to: [a.email], subject: mail.subject, html: mail.html, text: mail.text, ...(mail.attachments && mail.attachments.length ? { attachments: mail.attachments } : {}) });
}

router.get('/api/v1/auth/me', async (req, res) => {
  await store.load();
  const a = userOf(req), admin = a && a.status === 'active' && a.role === 'admin';
  res.json({ mode: guard.mode(), user: a ? { ...store.view(a), caps: a.status === 'active' && roles.ROLES[a.role] ? roles.ROLES[a.role].caps : [], all: a.status === 'active' && roles.allCorps(a.role) } : null,
    ...(admin ? { pending: store.pendingCount() } : {}), roles: Object.keys(roles.ROLES), corps: roles.CORPS, pwMin: store.PW_MIN });
});
// 가입 메일 인증 코드 (AUTH_EMAIL_VERIFY=0 이면 끔 — 메일이 없는 개발 서버용)
const verifyOn = () => process.env.AUTH_EMAIL_VERIFY !== '0';
router.post('/api/v1/auth/signup/code', json, async (req, res) => {
  const b = req.body || {};
  if (!verifyOn()) return res.json({ ok: true, off: true });
  const r = await store.makeCode(b.email, req.ip);
  if (r.error) return err(res, { ...r, ...(r.wait ? { until: Date.now() + r.wait * 1000 } : {}) });
  const mail = require('../bulk-mail').buildAuthCode({ code: r.code, email: store.normEmail(b.email), expiresAt: r.exp, lang: b.lang, base: base(req) });
  try { await require('../bulk-jobs').postMail({ to: [store.normEmail(b.email)], subject: mail.subject, html: mail.html, text: mail.text, ...(mail.attachments && mail.attachments.length ? { attachments: mail.attachments } : {}) }); }
  catch (e) { console.warn('[auth] 인증 메일 실패', e.message); return err(res, { error: 'mail_failed', status: 502 }); }
  res.json({ ok: true, expiresAt: r.exp });
});
router.post('/api/v1/auth/signup', json, async (req, res) => {
  const b = req.body || {};
  if (String(b.password || '') !== String(b.password2 || '')) return err(res, { error: 'password_mismatch' });
  const pre = store.pwProblem(b.password, b.email);
  if (!String(b.firstName || '').trim()) return err(res, { error: 'first_name_required' });
  if (!String(b.lastName || '').trim()) return err(res, { error: 'last_name_required' });
  if (!b.team || !String(b.team).trim()) return err(res, { error: 'team_required' });
  const org = String(b.corporation || '').toLowerCase();
  if (!roles.ORGS.includes(org)) return err(res, { error: 'corp_required' });
  if (org === 'other' && !String(b.company || '').trim()) return err(res, { error: 'company_required' });
  if (pre) return err(res, { error: pre });
  if (verifyOn()) { const v = await store.useCode(b.email, b.code); if (v.error) return err(res, v); }
  const r = await store.signup({ email: b.email, firstName: b.firstName, lastName: b.lastName, password: b.password, corporation: b.corporation, company: b.company, team: b.team });
  if (r.error) return err(res, { ...r, status: r.error === 'email_taken' ? 409 : 400 });
  setCookie(req, res, store.newSession(r.account.id), SESSION_MS());
  res.json({ user: store.view(r.account) });
});
router.post('/api/v1/auth/login', json, async (req, res) => {
  const b = req.body || {};
  const r = await store.login(b.email, b.password, req.ip);
  if (r.error) return err(res, r);
  setCookie(req, res, r.token, SESSION_MS());
  res.json({ user: store.view(r.account) });
});
router.post('/api/v1/auth/logout', async (req, res) => {
  await store.load();
  const raw = (req.headers.cookie || '').split(';').map((x) => x.trim()).find((x) => x.startsWith(guard.COOKIE + '='));
  if (raw) store.endSession(decodeURIComponent(raw.slice(guard.COOKIE.length + 1)));
  clearCookie(req, res); res.json({ ok: true });
});
router.post('/api/v1/auth/password', json, async (req, res) => {
  const a = userOf(req); if (!a) return err(res, { error: 'login_required', status: 401 });
  const r = await store.changePassword(a, (req.body || {}).current, (req.body || {}).next);
  if (r.error) return err(res, r);
  store.endSessions(a.id); setCookie(req, res, store.newSession(a.id), SESSION_MS());   // 다른 기기의 세션은 끝
  res.json({ ok: true });
});
router.post('/api/v1/auth/forgot', json, async (req, res) => {
  const b = req.body || {};
  const r = await store.forgot(b.email, req.ip);
  if (r.error) return err(res, r);
  if (r.link) await sendLink(r.account, r.link, 'reset', b.lang, req).catch((e) => console.warn('[auth] 재설정 메일 실패', e.message));
  res.json({ ok: true });
});
router.get('/api/v1/auth/reset', async (req, res) => {
  const t = await store.peekToken(String(req.query.token || ''));
  if (!t) return err(res, { error: 'link_invalid', status: 410 });
  res.json(t);
});
router.post('/api/v1/auth/reset', json, async (req, res) => {
  const b = req.body || {};
  if (String(b.password || '') !== String(b.password2 || '')) return err(res, { error: 'password_mismatch' });
  const r = await store.useToken(String(b.token || ''), b.password);
  if (r.error) return err(res, r);
  setCookie(req, res, store.newSession(r.account.id), SESSION_MS());
  res.json({ user: store.view(r.account) });
});

// ── 관리자 ──
function admin(req, res, next) {
  const a = userOf(req);
  if (!a) return err(res, { error: 'login_required', status: 401 });
  if (a.status !== 'active' || a.role !== 'admin') return err(res, { error: 'forbidden', status: 403 });
  req.admin = a; next();
}
router.get('/api/v1/accounts', admin, async (req, res) => {
  const st = String(req.query.status || ''), q = String(req.query.q || '').trim().toLowerCase();
  let list = (await store.list()).filter((a) => (!st || a.status === st) && (!q || a.email.includes(q) || a.name.toLowerCase().includes(q)));
  list.sort((x, y) => (x.status === 'pending') - (y.status === 'pending') || y.createdAt - x.createdAt).reverse();
  res.json({ accounts: list.map(store.view), pending: store.pendingCount(), roles: Object.keys(roles.ROLES), corps: roles.CORPS });
});
router.post('/api/v1/accounts', admin, json, async (req, res) => {
  const b = req.body || {};
  const r = await store.invite(req.admin.id, { email: b.email, name: b.name, role: b.role, corps: b.corps, team: b.team });
  if (r.error) return err(res, { ...r, status: r.error === 'email_taken' ? 409 : 400 });
  let sent = false;
  if (b.send) sent = await sendLink(r.account, r.link, 'invite', b.lang, req).then(() => true, () => false);
  res.json({ account: store.view(r.account), url: `${base(req)}/auth/#invite=${r.link.token}`, expiresAt: r.link.exp, sent });
});
for (const op of ['approve', 'reject', 'update', 'suspend', 'activate']) {
  router.post(`/api/v1/accounts/:id/${op}`, admin, json, async (req, res) => {
    const b = req.body || {};
    const r = await store.change(req.admin.id, req.params.id, op, { role: b.role, corps: b.corps, name: b.name, team: b.team });
    if (r.error) return err(res, r);
    res.json({ account: store.view(r.account), pending: store.pendingCount() });
  });
}
router.post('/api/v1/accounts/:id/reset-link', admin, json, async (req, res) => {
  const b = req.body || {};
  const r = await store.adminResetLink(req.admin.id, req.params.id);
  if (r.error) return err(res, r);
  const kind = r.account.pw ? 'reset' : 'invite';
  let sent = false;
  if (b.send) sent = await sendLink(r.account, r.link, kind, b.lang, req).then(() => true, () => false);
  res.json({ url: `${base(req)}/auth/#${kind}=${r.link.token}`, expiresAt: r.link.exp, kind, sent });
});
router.get('/api/v1/accounts/:id/events', admin, async (req, res) => {
  await store.load();
  res.json({ events: store.events({ target: req.params.id, limit: 50 }) });
});

module.exports = { router };
