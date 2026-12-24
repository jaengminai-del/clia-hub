/**
 * auth/routes.js — 로그인 · 가입 · 비밀번호 · 계정 관리 API (2026-12-02)
 *
 *   GET  /api/v1/auth/lists                    → { teams, companies } (가입 화면 드롭다운 — 직접 적은 것이 저절로 쌓이고, 오타 · 띄어쓰기 차이는 하나로)
 *   GET  /api/v1/auth/me                       → { mode, user | null, pending(관리자만), roles, corps }
 *   POST /api/v1/auth/signup/code { email, lang }  → 메일로 6자리 인증 코드 (10분 · 5번 틀리면 끝 · 60초 뒤 다시 · 메일당 한 시간 5번)
 *   POST /api/v1/auth/signup  { email(= ID), code, password, password2, firstName, lastName, team, corporation(uk·de·th·sg·sa · hq · hsad · hsadth · other), company(other 일 때) }  — 역할은 관리자가 승인하면서  → 승인 대기로 만들고 로그인 (승인 전엔 안내만). AUTH_ADMIN_EMAILS 면 바로 admin
 *   GET  /api/v1/auth/join?token=              → 가입 초대 링크 (/auth/#join=<토큰>, 2026-12-10): { role, corporation, orgName, exp } · 끄거나 만료 410 link_invalid
 *        가입은 위 signup 에 join: <토큰> — 소속 · 역할 · 담당 법인은 링크의 것, 바로 활성 (승인 대기 · 관리자 알림 메일 없음)
 *   POST /api/v1/auth/login   { email, password }   → 세션 쿠키. 틀리면 같은 답 (bad_login) · 5번 틀리면 15분 잠금 · 주소당 30번
 *   POST /api/v1/auth/logout
 *   POST /api/v1/auth/password/code { lang }        → 로그인한 본인 메일로 6자리 코드 (비밀번호 바꾸기 — 메일 주인임을 다시 확인)
 *   POST /api/v1/auth/password { current, next, code } → 본인 비밀번호 변경 (code: 위 메일 코드. 임시 비밀번호로 처음 들어온 때는 필요 없음)
 *   POST /api/v1/auth/avatar (그림 바이트 · image/jpeg|png|webp · 300KB) · DELETE /api/v1/auth/avatar → 내 프로필 사진 (2026-12-02)
 *   GET  /api/v1/auth/avatar/:id               → 프로필 사진 (로그인한 사람만)
 *   POST /api/v1/auth/avatar/skip              → 처음 로그인 때의 프로필 사진 고르기를 건너뛴다 (/me 의 user.askAvatar 가 false 로)
 *   POST /api/v1/auth/avatar/ai { style, words } → AI 그림 2장 (data URL — 저장하지 않는다. 고른 것을 위 POST 로) · 하루 한도 (auth/ai-avatar.js)
 *   POST /api/v1/auth/forgot   { email, lang }      → 메일로 재설정 링크 (60분 · 한 번). 메일이 있는지 없는지는 알려 주지 않는다
 *   GET  /api/v1/auth/reset?token=  · POST /api/v1/auth/reset { token, password, password2, firstName, lastName, team, corporation, company }
 *        (링크는 /auth/#reset=<토큰> — # 뒤라 서버 기록 · Referer 에 안 남는다. 이름 · 팀 · 소속은 초대 · 첫 관리자처럼 아직 안 적은 계정만)
 * 관리자 (admin — AUTH_MODE 와 상관없이 늘 검사):
 *   GET  /api/v1/accounts?status=&q=           → { accounts, pending }
 *   POST /api/v1/accounts  { email, name, role, corps, send, lang }   → 관리자가 만든 계정 (mode temp | link)
 *   POST /api/v1/accounts  { mode: 'open', emails[], role, corps, send, lang } → 초대 (2026-12-02): 메일 여러 개 · 받는 사람이 이름 · 팀 · 소속 · 비밀번호를 직접 적는다
 *        → { results: [{ email, ok, error, url, expiresAt, sent, account }] }
 *   POST /api/v1/accounts/:id/{approve|reject|update|suspend|activate}  { role, corps, name }
 *   POST /api/v1/accounts  { mode: 'set', email, firstName, lastName, team, corporation, role, corps, org, password, mustChange, send, lang } → { account, sent }
 *        (2026-12-15: 비밀번호를 관리자가 직접 정한다 — 응답 · 메일 · 기록에 비밀번호 없음. 「Create many accounts」 표도 줄마다 이것 하나)
 *   POST /api/v1/accounts/:id/set-password { password, mustChange, send } → { ok, sent } (그 계정의 세션은 끝 · 기록은 set_password 종류만)
 *   POST /api/v1/accounts/:id/reset-link { send, lang } → { url, expiresAt } (관리자는 비밀번호를 볼 수 없다 — 링크만)
 *   GET  /api/v1/accounts/:id/events           → 계정 기록
 *   GET  /api/v1/accounts/join-links           → { links } 가입 초대 링크 (만든 사람 · 소속 · 역할 · 만료 · 가입 수 · 상태 on|off|expired)
 *   POST /api/v1/accounts/join-links { corporation(hsadth · uk · de · th · sg · sa), role(editor · manager · viewer), days(1~30, 기본 14) } → { link }
 *   POST /api/v1/accounts/join-links/:id/off   → 끄기 (다시 켜지 않는다 — 새로 만든다)
 */
const express = require('express');
const store = require('./store');
const roles = require('./roles');
const guard = require('./guard');
const aiAvatar = require('./ai-avatar');
const peer = require('./peer');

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
// ── 계정 원본은 하나 (2026-12-04, auth/peer.js) ──
// staging (AUTH_PEER_URL): 계정을 바꾸는 것은 운영 어드민에서 — 가입 · 비밀번호 · 초대 · 만들기 · 승인 · 중지는 409 peer_managed (역할 · 법인 update 만 staging 에 남는다)
const PEER_MANAGED = [/^\/api\/v1\/auth\/(signup|signup\/code|forgot|reset|password|password\/code)$/, /^\/api\/v1\/accounts$/, /^\/api\/v1\/accounts\/join-links(\/|$)/, /^\/api\/v1\/accounts\/[^/]+\/(approve|reject|suspend|activate|reset-link|temp-password|set-password|delete)$/];
router.use((req, res, next) => {
  if (!peer.client() || req.method === 'GET' || !PEER_MANAGED.some((r) => r.test(req.path))) return next();
  res.status(409).json({ error: 'peer_managed', code: 'peer_managed', manage: peer.base() + '/admin/accounts/' });
});
// 운영: staging 이 맡긴 로그인 확인 · 계정 다시 읽기 (서명된 서버 요청만 — 운영 세션은 만들지 않는다)
router.post('/api/v1/auth/peer/login', json, async (req, res) => {
  if (!peer.server()) return err(res, { error: 'not_found', status: 404 });
  if (!peer.verify(req)) return err(res, { error: 'bad_signature', status: 401 });
  const b = req.body || {};
  const r = await store.login(b.email, b.password, 'peer:' + String(b.ip || '').slice(0, 64), { session: false });   // 잠금 · 시도 제한은 운영 규칙 그대로 (사람 IP 기준)
  if (r.error) return err(res, r);
  store.logEvent('peer_login', r.account.id, r.account.id, {});
  res.json({ account: peer.view(r.account) });
});
router.post('/api/v1/auth/peer/account', json, async (req, res) => {
  if (!peer.server()) return err(res, { error: 'not_found', status: 404 });
  if (!peer.verify(req)) return err(res, { error: 'bad_signature', status: 401 });
  await store.load();
  const a = store.byId(String((req.body || {}).id || ''));
  if (!a) return err(res, { error: 'not_found', status: 404 });
  res.json({ account: peer.view(a) });
});
// 계정 메일 보내기 + 기록 (2026-12-02): 받는 주소마다 성공 · 실패를 서버 로그에 남긴다 (주소는 앞 3글자 + 도메인 · 메일 id · 보낸 방식).
//   계정이 정해진 메일은 그 계정의 기록(관리자 화면 → 기록)에도 남긴다: 「Email sent · 제목」 / 「Email not sent · 제목」.
//   보내는 곳은 mail-send.js 한 군데 (LG 메일 SMTP, clia@lge.com 에서만). SMTP 가 없거나 실패하면 안 나가고 실패 종류(code)를 기록에 남긴다.
//   서버가 받았다는 뜻이지 받은 편지함에 들어갔다는 뜻은 아니다 (반송은 clia@lge.com 메일함에서 확인)
const mailer = require('../mail-send');
const maskMail = mailer.maskMail;
async function deliver(kind, to, mail, target, by) {   // by: 보내게 한 관리자의 계정 id (어드민 보낸 메일 목록) — 없으면 자동
  try {
    const r = await mailer.sendMail({ to: [to], subject: mail.subject, label: mail.label, by, html: mail.html, text: mail.text, ...(mail.attachments && mail.attachments.length ? { attachments: mail.attachments } : {}) });
    console.log(`[auth] mail sent ${kind} to=${maskMail(to)}${r && r.id ? ' id=' + String(r.id).slice(0, 64) : ''} via=${r.transport}`);
    if (target) store.logEvent('mail', 'system', target, { kind, ok: true, subject: mail.subject });
    return r;
  } catch (e) {
    console.warn(`[auth] mail failed ${kind} to=${maskMail(to)} ${e.code || e.message}`); e.logged = true;
    if (target) store.logEvent('mail', 'system', target, { kind, ok: false, subject: mail.subject, error: String(e.code || 'failed').slice(0, 40) });
    throw e;
  }
}
// 초대 링크인데 이름 · 팀 · 소속을 아직 안 적은 계정이면 「초대」 메일 (역할 · 초대한 사람)
async function sendLink(a, link, kind, lang, req, { by } = {}) {
  const L = roles.ROLE_LABEL[lang] ? lang : 'en', join = kind === 'invite' && a.profileOpen;
  const mail = require('../bulk-mail').buildAuthLink({ kind: join ? 'join' : kind, name: a.name || a.email.split('@')[0], email: a.email, url: `${base(req)}/auth/#${kind === 'invite' ? 'invite' : 'reset'}=${link.token}`, expiresAt: link.exp, lang: L, base: base(req), corp: a.corporation,   // 만료 시각은 받는 사람 법인 시간대 (2026-12-03)
    ...(join ? { role: roles.roleTextOf(a, L), by: by || '' } : {}) });
  await deliver(join ? 'join' : kind, a.email, mail, a.id, req.admin && req.admin.id);
}

// 계정 메일 (bulk-mail.js buildAccountMail) — 보내기 실패는 흐름을 막지 않는다 (기록만)
const CORP_NAME = { uk: 'United Kingdom', de: 'Germany', th: 'Thailand', sg: 'Singapore', sa: 'Saudi Arabia', hsad: 'HSAD' };
const orgLabel = (a) => (a.corporation === 'other' ? a.company || '' : roles.ORG_NAME[a.corporation] || '');   // 소속: 법인 코드 (LGETH …) · LGE HQ · HSAD
function mailFacts(a, lang, by) {
  const L = roles.ROLE_LABEL[lang] ? lang : 'en';
  return { name: a.name, email: a.email, corporation: orgLabel(a), team: a.team || '', role: a.role ? roles.roleTextOf(a, L) : '',   // 「권한 · 역할」 (Member · Manager · 관리자는 Admin)
    access: a.role ? (roles.allCorps(a.role) ? require('../bulk-mail').ACC_TX[L].all : (a.corps || []).map((c) => CORP_NAME[c] || c.toUpperCase()).join(', ')) : '', by: by || '' };
}
async function sendAcc(kind, a, req, { to, by, lang } = {}) {
  const L = lang || a.lang || 'en';
  try {
    const m = require('../bulk-mail').buildAccountMail(kind, { ...mailFacts(a, L, by), base: base(req) }, L);
    if (!to) { await deliver(kind, a.email, m, a.id, req.admin && req.admin.id); return true; }
    // 여러 관리자에게 (새 가입 알림): 한 사람이 실패해도 나머지에게는 보낸다 · 계정 기록에는 한 줄 (보낸 수 / 전체)
    let sent = 0, error = '';
    for (const r of to) { try { await deliver(kind, r, m, null); sent++; } catch (e) { error = String(e.code || 'failed').slice(0, 40); } }
    if (to.length) store.logEvent('mail', 'system', a.id, { kind, ok: sent > 0, subject: m.subject, sent, of: to.length, ...(sent ? {} : { error }) });
    return sent > 0;
  } catch (e) { if (!e.logged) console.warn('[auth] 메일 실패', kind, e.message); return false; }
}

const verifyOn = () => process.env.AUTH_EMAIL_VERIFY !== '0';
// 가입 메일 코드만 따로 (2026-12-11 장혁님): LG 메일이 코드 메일을 막거나 스팸으로 보내서 기본은 끔 — AUTH_SIGNUP_CODE=1 이면 다시 켠다.
//   비밀번호 바꾸기 · 재설정 코드는 AUTH_EMAIL_VERIFY 그대로 (이 설정과 상관없다). 끈 동안은 가입 시도를 주소당 한 시간 20번으로 막는다
const signupCodeOn = () => verifyOn() && process.env.AUTH_SIGNUP_CODE === '1';
// 첫 관리자 (AUTH_ADMIN_EMAILS) 를 새로 만들면 바로 초대 메일 (2026-12-02 피드백) — 이름 · 팀 · 소속 · 비밀번호는 본인이 적는다.
//   AUTH_ADMIN_INVITE=0 이면 보내지 않는다 (그때는 /auth/ 「비밀번호를 잊었어요」 또는 관리자 화면의 「초대 다시 보내기」). 주소는 PUBLIC_BASE_URL (없으면 운영 주소)
store.onSeeded(async (a) => {
  if (process.env.AUTH_ADMIN_INVITE === '0') return;
  const r = await store.adminResetLink('system', a.id); if (r.error) return;
  const b = require('../bulk-mail').publicBase();
  await sendLink(r.account, r.link, 'invite', 'en', { secure: true, protocol: 'https', get: () => new URL(b).host, headers: {} });   // 기록은 deliver 가
});
// 가입 화면의 팀 · 회사 드롭다운 (직접 적은 것이 쌓인 목록 — 이름만)
router.get('/api/v1/auth/lists', async (req, res) => res.json(await store.listsView()));
// accounts: 허브 계정이 켜졌나 (ADMIN_CONSOLE 만 켠 때는 false — 허브 clia-auth.js 는 시연 그대로, 어드민 · /auth/ 화면은 user 를 본다 · 가입 없음)
router.get('/api/v1/auth/me', async (req, res) => {
  await store.load();
  const a = userOf(req), admin = a && a.status === 'active' && a.role === 'admin';
  const ok = a && a.status === 'active' && !a.mustChange;
  res.json({ mode: guard.mode(), accounts: guard.accounts(), ...(guard.adminConsole() ? { console: true, signup: false } : {}), ...(peer.client() ? { peer: peer.base(), signup: false } : {}), user: a ? { ...store.view(a), orgLabel: roles.orgLabel(a), caps: ok && roles.ROLES[a.role] ? roles.capsOf(a) : [], all: ok && roles.allCorps(a.role) } : null,
    ...(admin ? { pending: store.pendingCount() } : {}), ...(ok ? { aiAvatar: { on: aiAvatar.on(), left: aiAvatar.left(a), styles: aiAvatar.STYLES } } : {}), roles: Object.keys(roles.ROLES), orgs: roles.ORG_TYPES, corps: roles.CORPS, pwMin: store.PW_MIN, verify: verifyOn(), signupCode: signupCodeOn() });
});
// 가입 메일 인증 코드 (AUTH_SIGNUP_CODE=1 일 때만 · AUTH_EMAIL_VERIFY=0 이면 비밀번호 바꾸기 코드와 같이 꺼진다)
router.post('/api/v1/auth/signup/code', json, async (req, res) => {
  const b = req.body || {};
  if (!signupCodeOn()) return res.json({ ok: true, off: true });
  const r = await store.makeCode(b.email, req.ip);
  if (r.error) return err(res, { ...r, ...(r.wait ? { until: Date.now() + r.wait * 1000 } : {}) });
  const mail = require('../bulk-mail').buildAuthCode({ code: r.code, email: store.normEmail(b.email), expiresAt: r.exp, lang: b.lang, base: base(req) });
  try { await deliver('code', store.normEmail(b.email), mail, null); }   // 아직 계정이 없다 — 서버 로그만
  catch (e) { return err(res, { error: 'mail_failed', status: 502 }); }
  res.json({ ok: true, expiresAt: r.exp });
});
router.post('/api/v1/auth/signup', json, async (req, res) => {
  const b = req.body || {};
  if (String(b.password || '') !== String(b.password2 || '')) return err(res, { error: 'password_mismatch' });
  const pre = store.pwProblem(b.password, b.email);
  if (!String(b.firstName || '').trim()) return err(res, { error: 'first_name_required' });
  if (!String(b.lastName || '').trim()) return err(res, { error: 'last_name_required' });
  if (!b.team || !String(b.team).trim()) return err(res, { error: 'team_required' });
  const join = b.join != null && b.join !== '' ? String(b.join) : null;   // 가입 초대 링크 — 소속은 링크의 것 (적은 값은 안 본다)
  const jl = join ? await store.peekJoin(join) : null;
  if (join && !jl) return err(res, { error: 'link_invalid', status: 410 });   // 코드를 쓰기 전에 (끈 링크로 코드만 날리지 않게)
  if (jl) { b.corporation = jl.corporation; b.company = ''; }
  const org = String(b.corporation || '').toLowerCase();
  if (!roles.ORGS.includes(org)) return err(res, { error: 'corp_required' });
  if (org === 'other' && !String(b.company || '').trim()) return err(res, { error: 'company_required' });
  if (pre) return err(res, { error: pre });
  const coded = signupCodeOn();
  if (coded) { const v = await store.useCode(b.email, b.code); if (v.error) return err(res, v); }
  else { const t = store.signupTry(req.ip); if (t.error) return err(res, t); }   // 코드가 없으니 시도 수로 막는다
  const r = await store.signup({ email: b.email, firstName: b.firstName, lastName: b.lastName, password: b.password, corporation: b.corporation, company: b.company, team: b.team, lang: b.lang, ...(join ? { join } : {}), ...(coded ? {} : { noCode: true }) });
  if (r.error) return err(res, { ...r, status: r.status || (r.error === 'email_taken' ? 409 : 400) });
  if (r.account.status === 'pending') {   // 가입한 사람에게 접수 메일 · 관리자들에게 새 가입 알림
    sendAcc('signup_received', r.account, req);
    const admins = store.activeAdmins().map((x) => x.email);
    if (admins.length) sendAcc('signup_admin', r.account, req, { to: admins, lang: 'en' });
  }
  setCookie(req, res, store.newSession(r.account.id), SESSION_MS());
  res.json({ user: store.view(r.account) });
});
router.get('/api/v1/auth/join', async (req, res) => {
  const j = await store.peekJoin(String(req.query.token || ''));
  if (!j) return err(res, { error: 'link_invalid', status: 410 });
  res.json(j);
});
router.post('/api/v1/auth/login', json, async (req, res) => {
  const b = req.body || {};
  if (peer.client()) {   // staging: 운영에 확인 → 계정 사본 → staging 세션
    let p;
    try { p = await peer.call('/api/v1/auth/peer/login', { email: String(b.email || ''), password: String(b.password || ''), ip: req.ip }); }
    catch (e) { console.warn('[auth] peer login', e.name, e.message); return err(res, { error: 'peer_unavailable', status: 503 }); }
    if (p.status !== 200 || !p.d.account) return err(res, p.status >= 500 || !p.d.code ? { error: 'peer_unavailable', status: 503 } : { error: p.d.code, status: p.status, until: p.d.until });
    const a = await store.peerUpsert(p.d.account);
    if (a.status === 'suspended') return err(res, { error: 'suspended', status: 403 });
    if (a.mustChange) return err(res, { error: 'peer_password', status: 403 });   // 운영의 임시 비밀번호 — 운영에서 먼저 바꾼다
    setCookie(req, res, store.newSession(a.id), SESSION_MS());
    return res.json({ user: store.view(a) });
  }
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
// 비밀번호 바꾸기 (2026-12-02 피드백): 지금 비밀번호 + 본인 메일로 받은 6자리 코드. 임시 비밀번호로 처음 들어온 때는 코드 없이
router.post('/api/v1/auth/password/code', json, async (req, res) => {
  const a = userOf(req); if (!a) return err(res, { error: 'login_required', status: 401 });
  if (!verifyOn()) return res.json({ ok: true, off: true });
  const r = await store.makeCode(a.email, req.ip, 'password');
  if (r.error) return err(res, { ...r, ...(r.wait ? { until: Date.now() + r.wait * 1000 } : {}) });
  const b = req.body || {}, mail = require('../bulk-mail').buildAuthCode({ code: r.code, email: a.email, expiresAt: r.exp, lang: b.lang || a.lang, base: base(req), purpose: 'password' });
  try { await deliver('code_password', a.email, mail, a.id); }
  catch (e) { return err(res, { error: 'mail_failed', status: 502 }); }
  res.json({ ok: true, expiresAt: r.exp });
});
router.post('/api/v1/auth/password', json, async (req, res) => {
  const a = userOf(req); if (!a) return err(res, { error: 'login_required', status: 401 });
  const b = req.body || {};
  const r = await store.changePassword(a, b.current, b.next, { code: b.code, needCode: verifyOn() && !a.mustChange });
  if (r.error) return err(res, r);
  store.endSessions(a.id); setCookie(req, res, store.newSession(a.id), SESSION_MS());   // 다른 기기의 세션은 끝
  sendAcc('password_changed', a, req);
  res.json({ ok: true });
});
// 프로필 사진 (2026-12-02 피드백): 브라우저가 256×256 으로 잘라 보낸다. 바꾸기 · 지우기는 본인만, 보기는 로그인한 사람만
const rawImg = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '300kb' });
router.post('/api/v1/auth/avatar', (req, res, next) => rawImg(req, res, (e) => (e ? err(res, { error: e.type === 'entity.too.large' ? 'image_too_big' : 'bad_image', status: e.type === 'entity.too.large' ? 413 : 400 }) : next())), async (req, res) => {
  const a = userOf(req); if (!a || a.status !== 'active') return err(res, { error: 'login_required', status: 401 });
  const r = await store.setAvatar(a, req.body, req.query.pick); if (r.error) return err(res, r);   // pick: 캐릭터로 만든 사진이면 'joy.smile.0'
  res.json({ user: store.view(a) });
});
router.post('/api/v1/auth/avatar/skip', async (req, res) => {   // 처음 로그인 창 [나중에 할게요]
  const a = userOf(req); if (!a || a.status !== 'active') return err(res, { error: 'login_required', status: 401 });
  store.skipAvatar(a); res.json({ user: store.view(a) });
});
router.delete('/api/v1/auth/avatar', async (req, res) => {
  const a = userOf(req); if (!a || a.status !== 'active') return err(res, { error: 'login_required', status: 401 });
  await store.removeAvatar(a); res.json({ user: store.view(a) });
});
router.post('/api/v1/auth/avatar/ai', json, async (req, res) => {
  const a = userOf(req); if (!a || a.status !== 'active' || a.mustChange) return err(res, { error: 'login_required', status: 401 });
  const b = req.body || {};
  const r = await aiAvatar.generate(a, { style: String(b.style || ''), words: b.words }, { save: store.saveAccounts, log: (d) => store.logEvent('avatar_ai', a.id, a.id, d) });
  if (r.error) return err(res, r);
  res.json(r);
});
router.get('/api/v1/auth/avatar/:id', async (req, res) => {
  await store.load();
  const me = userOf(req); if (!me || me.status !== 'active') return err(res, { error: 'login_required', status: 401 });
  const r = await store.getAvatar(String(req.params.id)); if (!r) return res.status(404).end();
  res.set({ 'Content-Type': r.type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
  res.send(r.buf);
});
router.post('/api/v1/auth/forgot', json, async (req, res) => {
  const b = req.body || {};
  const r = await store.forgot(b.email, req.ip);
  if (r.error) return err(res, r);
  if (r.link) await sendLink(r.account, r.link, 'reset', b.lang, req).catch((e) => { if (!e.logged) console.warn('[auth] 재설정 메일 실패', e.message); });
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
  const r = await store.useToken(String(b.token || ''), b.password, { firstName: b.firstName, lastName: b.lastName, team: b.team, corporation: b.corporation, company: b.company });
  if (r.error) return err(res, r);
  setCookie(req, res, store.newSession(r.account.id), SESSION_MS());
  if (!r.accepted) sendAcc('password_changed', r.account, req);   // 초대를 받은 때는 「비밀번호 바뀜」 알림 없이
  res.json({ user: store.view(r.account), accepted: !!r.accepted });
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
  res.json({ accounts: list.map(store.view), pending: store.pendingCount(), roles: Object.keys(roles.ROLES), orgs: roles.ORG_TYPES, corps: roles.CORPS });
});
router.post('/api/v1/accounts', admin, json, async (req, res) => {
  const b = req.body || {};
  if (b.mode === 'open') {   // 초대: 메일 여러 개 (쉼표 · 줄바꿈) — 하나씩 결과
    const emails = [...new Set((Array.isArray(b.emails) ? b.emails : String(b.emails || b.email || '').split(/[\s,;]+/)).map(store.normEmail).filter(Boolean))];
    if (!emails.length) return err(res, { error: 'bad_email' });
    if (emails.length > 50) return err(res, { error: 'too_many' });
    const results = [];
    for (const email of emails) {
      const r = await store.invite(req.admin.id, { email, role: b.role, corps: b.corps, org: b.org, mode: 'open', lang: b.lang });
      if (r.error) { results.push({ email, ok: false, error: r.error }); if (r.error === 'bad_role' || r.error === 'corp_required') return err(res, r); continue; }
      const sent = b.send ? await sendLink(r.account, r.link, 'invite', b.lang, req, { by: req.admin.name }).then(() => true, () => false) : false;
      results.push({ email, ok: true, account: store.view(r.account), url: `${base(req)}/auth/#invite=${r.link.token}`, expiresAt: r.link.exp, sent });
    }
    return res.json({ results });
  }
  const r = await store.invite(req.admin.id, { email: b.email, name: b.name, firstName: b.firstName, lastName: b.lastName, role: b.role, corps: b.corps, org: b.org, team: b.team, corporation: b.corporation, company: b.company, mode: b.mode, lang: b.lang,
    ...(b.mode === 'set' ? { password: b.password, mustChange: b.mustChange === true } : {}) });
  if (r.error) return err(res, { ...r, status: r.error === 'email_taken' ? 409 : 400 });
  // 비밀번호를 관리자가 직접 정함 (2026-12-15): 응답 · 메일 어디에도 비밀번호 없음 — 메일은 「계정이 만들어졌어요」 알림만
  //   (표에서 여러 개를 만들 때도 줄 하나 = 이 요청 하나)
  if (b.mode === 'set') { const sent = b.send ? await sendAcc(r.account.mustChange ? 'created' : 'created_set', r.account, req, { by: req.admin.name, lang: b.lang }) : false; return res.json({ account: store.view(r.account), sent }); }
  // 임시 비밀번호: 화면에 한 번만 (메일에는 넣지 않는다 — 계정이 생겼다는 알림만) · 링크: 비밀번호 정하기 메일
  if (r.temp) { const sent = b.send ? await sendAcc('created', r.account, req, { by: req.admin.name, lang: b.lang }) : false; return res.json({ account: store.view(r.account), temp: r.temp, sent }); }
  let sent = false;
  if (b.send) sent = await sendLink(r.account, r.link, 'invite', b.lang, req).then(() => true, () => false);
  res.json({ account: store.view(r.account), url: `${base(req)}/auth/#invite=${r.link.token}`, expiresAt: r.link.exp, sent });
});
// 가입 초대 링크 (관리자, 2026-12-10)
const joinUrl = (req, l) => `${base(req)}/auth/#join=${l.token}`;
const joinView = (req, l) => { const by = store.byId(l.by), off = l.off ? store.byId(l.offBy) : null;
  return { id: l.id, url: joinUrl(req, l), corporation: l.corporation, orgName: roles.ORG_NAME[l.corporation] || '', role: l.role, by: by ? by.name || by.email : '', at: l.at, exp: l.exp,
    off: l.off || null, offBy: off ? off.name || off.email : '', joins: l.joins.length, state: l.off ? 'off' : l.exp <= Date.now() ? 'expired' : 'on' }; };
router.get('/api/v1/accounts/join-links', admin, async (req, res) => res.json({ links: (await store.listJoins()).map((l) => joinView(req, l)), maxDays: store.JOIN_MAX_DAYS }));
router.post('/api/v1/accounts/join-links', admin, json, async (req, res) => {
  const b = req.body || {};
  const r = await store.createJoin(req.admin.id, { corporation: b.corporation, role: b.role, days: b.days });
  if (r.error) return err(res, r);
  res.json({ link: joinView(req, r.link) });
});
router.post('/api/v1/accounts/join-links/:id/off', admin, async (req, res) => {
  const r = await store.offJoin(req.admin.id, req.params.id);
  if (r.error) return err(res, r);
  res.json({ link: joinView(req, r.link) });
});
for (const op of ['approve', 'reject', 'update', 'suspend', 'activate']) {
  router.post(`/api/v1/accounts/:id/${op}`, admin, json, async (req, res) => {
    const b = req.body || {};
    const r = await store.change(req.admin.id, req.params.id, op, { role: b.role, approver: b.approver, corps: b.corps, org: b.org, name: b.name, team: b.team, corporation: b.corporation, company: b.company });
    if (r.error) return err(res, r);
    // 수정(update)은 권한 · 역할 · 담당 법인이 실제로 바뀌었을 때만 알린다 (관리자끼리 바꿔도 같다 — 2026-12-03). 소속만 바꾸면 메일 없음
    const kind = { approve: 'approved', reject: 'rejected', suspend: 'suspended', activate: 'activated', update: r.changed ? 'access_changed' : null }[op];
    if (kind && b.notify !== false) sendAcc(kind, r.account, req, { by: req.admin.name });
    res.json({ account: store.view(r.account), pending: store.pendingCount() });
  });
}
// 계정 지우기 (2026-12-16) — 중지 · 거절된 계정만, body.confirm = 그 계정 메일. 메일은 보내지 않는다
router.post('/api/v1/accounts/:id/delete', admin, json, async (req, res) => {
  const r = await store.removeAccount(req.admin.id, req.params.id, { confirm: (req.body || {}).confirm });
  if (r.error) return err(res, r);
  res.json({ ok: true, id: r.id, pending: store.pendingCount() });
});
router.post('/api/v1/accounts/:id/reset-link', admin, json, async (req, res) => {
  const b = req.body || {};
  const r = await store.adminResetLink(req.admin.id, req.params.id);
  if (r.error) return err(res, r);
  const kind = r.account.pw ? 'reset' : 'invite';
  let sent = false;
  // 받는 사람 언어로 (2026-12-03: 어드민 화면은 영어 · 한국어만 — 메일은 계정에 적힌 그 사람 언어, 없으면 보낸 값)
  if (b.send) sent = await sendLink(r.account, r.link, kind, r.account.lang || b.lang, req, { by: req.admin.name }).then(() => true, () => false);
  res.json({ url: `${base(req)}/auth/#${kind}=${r.link.token}`, expiresAt: r.link.exp, kind, sent });
});
router.post('/api/v1/accounts/:id/temp-password', admin, json, async (req, res) => {
  const b = req.body || {};
  const r = await store.tempPassword(req.admin.id, req.params.id);
  if (r.error) return err(res, r);
  const sent = b.send ? await sendAcc('temp_password', r.account, req, { by: req.admin.name, lang: r.account.lang || b.lang }) : false;
  res.json({ temp: r.temp, sent });
});
// 비밀번호 직접 정하기 (기존 계정, 2026-12-15): { password, mustChange, send } → { ok, sent } — 비밀번호는 돌려주지 않는다 · 그 계정의 세션은 끝.
//   알림 메일(send)에도 비밀번호 없음: 첫 로그인 때 바꾸기면 「관리자가 초기화」 · 아니면 「비밀번호가 바뀌었어요」
router.post('/api/v1/accounts/:id/set-password', admin, json, async (req, res) => {
  const b = req.body || {};
  const r = await store.setPassword(req.admin.id, req.params.id, b.password, { mustChange: b.mustChange === true });
  if (r.error) return err(res, r);
  const sent = b.send ? await sendAcc(r.account.mustChange ? 'temp_password' : 'password_changed', r.account, req, { by: req.admin.name, lang: r.account.lang || b.lang }) : false;
  res.json({ ok: true, sent });
});
// 메일 시험 보내기 (관리자, 2026-12-16): SMTP(clia@lge.com)로 한 통 — to 를 안 주면 로그인한 관리자 본인에게.
//   2026-12-17: 사내 릴레이가 막히는 게 받는 도메인 때문인지 보려고, 관리자는 다른 주소 한 곳(메일 형식 1개, 254자까지)에도 보낼 수 있다.
//   형식이 틀리거나 여러 개(쉼표 · 공백 · 배열)면 400 bad_to. 제목 · 본문은 고정 「CLIA mail test」, 로그 · 응답의 주소는 maskMail 로 가린다.
//   응답은 방식 · 성공 여부 · 실패 종류(mail-send.js classify — 예: auth_rejected, smtp_disabled, basic_auth_blocked, aadsts, timeout)만.
//   비밀번호 · 서버 응답 원문은 내주지 않는다.
//   선택 port (25 · 465 · 587 · 2525 만, 그 밖은 400 bad_port): 그 한 번만 그 포트로 접속 — 안 주면 SMTP_PORT(기본 587).
//     465 는 처음부터 TLS, 그 밖은 STARTTLS 필수. mode=plain(port 25 만, 그 밖은 400 bad_mode): STARTTLS 가 있으면 쓰고 없으면 그냥 — 이 시험에서만, 운영 발송에는 안 쓴다
//   2026-12-17: MAIL_MX_HOST 가 있으면 (port · mode 를 안 줄 때) 운영과 같은 MX 직접 발송 길로 — 응답 transport 가 'mx' · port 는 MX 포트.
//     LG 도메인(lge.com · lgepartner.com) 이 아닌 주소는 보내지 않고 error: external_recipient. port · mode 를 주면 MX 가 켜져 있어도 SMTP 시험.
//     투 트랙(RESEND_API_KEY · CLIA_MAIL_FROM 도 있음)이면 외부 주소는 Resend 로 — 응답 { transport: 'resend', route: 'resend' } (port 없음). MX 길 응답엔 route 가 붙는다.
const mailTestAt = new Map();   // 관리자 id → 마지막 시각 (10초에 한 번)
router.post('/api/v1/admin/mail-test', admin, json, async (req, res) => {
  const self = String(req.admin.email || '').trim(), given0 = (req.body || {}).to;
  if (given0 != null && typeof given0 !== 'string') return err(res, { error: 'bad_to', status: 400 });
  const to = String(given0 || '').trim() || self;
  if (!to) return err(res, { error: 'bad_to', status: 400 });
  if (to !== self && (to.length > 254 || !store.EMAIL_RE.test(to))) return err(res, { error: 'bad_to', status: 400 });
  const b = req.body || {}, given = b.port != null && b.port !== '';
  let port = given ? Number(b.port) : mailer.defaultPort();
  if (given && !mailer.TEST_PORTS.includes(port)) return err(res, { error: 'bad_port', status: 400 });
  const mode = String(b.mode || '').trim();
  if (mode && (mode !== 'plain' || port !== 25)) return err(res, { error: 'bad_mode', status: 400 });
  // 길 (2026-12-17): MAIL_MX_HOST 가 있고 port · mode 를 안 주면 MX 직접 발송(LG 받는 사람만 — 외부 주소는 external_recipient 로 안 나감), 그 밖은 SMTP
  // 투 트랙 (2026-12-17): MX 길에서 받는 주소가 외부이고 Resend 가 켜져 있으면 route resend (port 없음) · 응답에 route 를 보여 준다
  const route = given || mode || !mailer.mxOn() ? null : mailer.routeFor(to);
  const transport = route === 'resend' ? 'resend' : given || mode ? 'smtp' : mailer.transport();
  if (transport === 'mx') port = mailer.mxPort();
  const where = (o) => (route ? { transport, route, ...(route === 'resend' ? {} : { port }), ...o } : { transport, ...o, port });
  if (transport === 'smtp' && !mailer.smtpReady()) return res.status(503).json({ transport, ok: false, error: 'no_smtp', port });
  const last = mailTestAt.get(req.admin.id) || 0;
  if (Date.now() - last < 10000) return res.status(429).json({ transport, ok: false, error: 'too_soon', port });
  mailTestAt.set(req.admin.id, Date.now());
  try {
    await mailer.sendMail({ to: [to], subject: 'CLIA mail test', by: req.admin.id, text: `CLIA mail test via ${transport}.`, html: `<p>CLIA mail test via ${transport}.</p>` }, given || mode ? { port, plain: mode === 'plain' } : {});
    console.log(`[auth] mail test sent via=${transport}${route === 'resend' ? '' : ' port=' + port}${mode ? ' mode=' + mode : ''} to=${maskMail(to)}`);
    res.json(where({ ok: true, to: maskMail(to) }));
  } catch (e) {
    const kind = String(e.code || 'failed').slice(0, 40);
    console.warn(`[auth] mail test failed via=${transport}${route === 'resend' ? '' : ' port=' + port}${mode ? ' mode=' + mode : ''} ${kind} to=${maskMail(to)}`);
    res.json(where({ ok: false, error: kind, to: maskMail(to) }));
  }
});
// 메일 미리 보기 (관리자): 어떤 메일이 언제 가는지 — 견본 값으로. 로고는 메일의 첨부(cid) 대신 같은 그림 파일
const PREVIEW_KINDS = ['code', 'join', 'code_password', 'signup_received', 'signup_admin', 'approved', 'rejected', 'suspended', 'activated', 'access_changed', 'created', 'created_set', 'temp_password', 'invite', 'reset', 'password_changed'];
router.get('/api/v1/accounts/mail-preview', admin, (req, res) => {
  const kind = String(req.query.kind || ''), lang = String(req.query.lang || 'en'), mail = require('../bulk-mail');
  if (!PREVIEW_KINDS.includes(kind)) return res.json({ kinds: PREVIEW_KINDS });
  const sample = { name: 'Somchai Kittisak', email: 'somchai.k@example.com', corporation: 'th', team: 'TH OBS · D2C', role: 'editor', corps: ['th'], lang };
  const exp = Date.now() + (/^code/.test(kind) ? 600e3 : kind === 'reset' ? 3600e3 : 72 * 3600e3);
  const L = roles.ROLE_LABEL[lang] ? lang : 'en';
  const m = /^code/.test(kind) ? mail.buildAuthCode({ code: '482913', email: sample.email, expiresAt: exp, lang, base: base(req), purpose: kind === 'code_password' ? 'password' : 'signup' })
    : kind === 'join' ? mail.buildAuthLink({ kind, email: sample.email, url: `${base(req)}/auth/#invite=SAMPLE`, expiresAt: exp, lang, base: base(req), role: roles.roleText('admin', L), by: req.admin.name })
    : kind === 'invite' || kind === 'reset' ? mail.buildAuthLink({ kind, name: sample.name, email: sample.email, url: `${base(req)}/auth/#${kind}=SAMPLE`, expiresAt: exp, lang, base: base(req), corp: sample.corporation })
    : mail.buildAccountMail(kind, { ...mailFacts(sample, lang, req.admin.name), base: base(req) }, lang);
  res.set('Content-Security-Policy', "default-src 'none'; img-src 'self' https: data:; style-src 'unsafe-inline'");
  // ?dark=1 (2026-12-03): Outlook 다크 모드 모의 — 인라인 색을 Outlook 처럼 바꿔서 (mail-darksim.js)
  const html = req.query.dark === '1' ? require('../mail-darksim').outlookHtml(m.html) : m.html;
  res.type('html').send(html.replace(/src="cid:[^"]+"/g, 'src="/shared/assets/lg-logo-mail.png"').replace('<head>', `<head><meta name="clia-subject" content="${m.subject.replace(/"/g, '&quot;')}">`));
});
router.get('/api/v1/accounts/:id/events', admin, async (req, res) => {
  await store.load();
  res.json({ events: store.events({ target: req.params.id, limit: 50 }) });
});

module.exports = { router };
module.exports.admin = admin;   // 관리자만 (어드민 API — admin-imports.js 도 쓴다)
