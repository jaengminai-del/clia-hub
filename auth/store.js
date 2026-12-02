/**
 * auth/store.js — 계정 · 세션 · 일회용 링크 · 계정 기록 (2026-12-02)
 *
 * 저장: media-cache/auth/{accounts.json, sessions.json, tokens.json, events.jsonl} + 버킷 auth/… (crawl-store — 재배포 뒤에도 남는다).
 *   서버 한 대 기준 (Railway clia-hub 는 1 replica). 여러 대가 되면 세션 · 횟수 제한을 공용 저장소(DB · Redis)로 옮겨야 한다.
 * 계정: { id, email, name, role, corps[], status: pending|active|suspended|rejected, requestedCorp, pw: { alg, N, r, p, salt, hash },
 *         createdAt, updatedAt, approvedAt, approvedBy, lastLoginAt, failed, lockUntil }   — 개인정보는 메일 · 이름뿐
 * 비밀번호: 평문은 저장 · 기록하지 않는다. scrypt (N=2^15, r=8, p=1, 64바이트) + 계정마다 16바이트 salt. 길이 10~200자.
 * 세션 · 일회용 링크: 32바이트 랜덤 → 서버에는 sha256 만. 세션 7일(AUTH_SESSION_DAYS), 메일 재설정 링크 60분, 관리자가 만든 링크 · 초대 72시간. 한 번 쓰면 끝.
 * 계정 기록(events.jsonl): 가입 · 승인 · 거절 · 역할/법인 변경 · 중지 · 다시 활성 · 초대 · 재설정 링크 · 비밀번호 변경 · 로그인 실패 잠금 — 덧붙이기만.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const roles = require('./roles');

const DIR = () => process.env.AUTH_DIR || path.join(__dirname, '..', 'media-cache', 'auth');
const fp = (n) => path.join(DIR(), n);
const store = () => require('../crawl-store');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const now = () => Date.now();
const PW_MIN = 10, PW_MAX = 200;
const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64 };
const SESSION_MS = () => Math.max(1, Math.min(30, parseFloat(process.env.AUTH_SESSION_DAYS) || 7)) * 864e5;
const RESET_MS = 60 * 60 * 1000, LINK_MS = 72 * 60 * 60 * 1000;
const LOCK_AFTER = 5, LOCK_MS = 15 * 60 * 1000;

let A = null, S = null, T = null;   // accounts · sessions · tokens (메모리)
let loading = null;
const readJson = (n, d) => { try { return JSON.parse(fs.readFileSync(fp(n), 'utf8')); } catch (_) { return d; } };
async function pull(n) {   // 로컬에 없으면(재배포 직후) 버킷에서
  if (fs.existsSync(fp(n))) return;
  const buf = await store().getBuffer(`auth/${n}`).catch(() => null);
  if (buf && !fs.existsSync(fp(n))) { fs.mkdirSync(DIR(), { recursive: true }); fs.writeFileSync(fp(n), buf); }
}
function load() {
  if (!loading) loading = (async () => {
    for (const n of ['accounts.json', 'sessions.json', 'tokens.json', 'events.jsonl']) await pull(n).catch(() => {});
    A = readJson('accounts.json', { accounts: [] }); S = readJson('sessions.json', {}); T = readJson('tokens.json', {});
    seedLists(); seedAdmins();
  })();
  return loading;
}
function save(n, obj) {
  fs.mkdirSync(DIR(), { recursive: true });
  const body = JSON.stringify(obj, null, n === 'accounts.json' ? 1 : 0);
  fs.writeFileSync(fp(n) + '.tmp', body); fs.renameSync(fp(n) + '.tmp', fp(n));
  store().putBuffer(`auth/${n}`, Buffer.from(body), 'application/json').catch((e) => console.warn('[auth] 버킷 저장 실패', n, e.message));
}
const saveA = () => save('accounts.json', A), saveS = () => save('sessions.json', S), saveT = () => save('tokens.json', T);
/** 계정 기록 (덧붙이기만) — actor: 한 사람 id 또는 'system' · target: 대상 계정 id */
function logEvent(type, actor, target, detail = {}) {
  const ev = { at: now(), type, actor: actor || null, target: target || null, ...detail };
  try {
    fs.mkdirSync(DIR(), { recursive: true });
    fs.appendFileSync(fp('events.jsonl'), JSON.stringify(ev) + '\n');
    store().putBuffer('auth/events.jsonl', fs.readFileSync(fp('events.jsonl')), 'application/x-ndjson').catch(() => {});
  } catch (e) { console.warn('[auth] 기록 실패', e.message); }
  return ev;
}
function events({ target, limit = 200 } = {}) {
  let out = [];
  try { out = fs.readFileSync(fp('events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) {}
  if (target) out = out.filter((e) => e.target === target);
  return out.reverse().slice(0, limit);
}

// ── 비밀번호 ──
const normEmail = (e) => String(e || '').trim().toLowerCase();
const EMAIL_RE = /^[^\s@<>"(),;:\\[\]]+@[^\s@<>"(),;:\\[\]]+\.[a-z]{2,}$/i;
function pwProblem(pw, email) {
  const s = String(pw || '');
  if (s.length < PW_MIN) return 'password_short';
  if (s.length > PW_MAX) return 'password_long';
  if (normEmail(s) === normEmail(email)) return 'password_is_email';
  return null;
}
function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  return new Promise((ok, no) => crypto.scrypt(String(pw), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 128 * SCRYPT.N * SCRYPT.r * 2 }, (e, k) => (e ? no(e)
    : ok({ alg: 'scrypt', N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, salt: salt.toString('base64'), hash: k.toString('base64') }))));
}
function checkPw(pw, rec) {
  if (!rec || rec.alg !== 'scrypt') return Promise.resolve(false);
  const want = Buffer.from(rec.hash, 'base64');
  return new Promise((ok) => crypto.scrypt(String(pw), Buffer.from(rec.salt, 'base64'), want.length, { N: rec.N, r: rec.r, p: rec.p, maxmem: 128 * rec.N * rec.r * 2 },
    (e, k) => ok(!e && k.length === want.length && crypto.timingSafeEqual(k, want))));
}
// 없는 메일로 로그인해도 같은 시간이 걸리게
let DUMMY = null; const dummy = async () => (DUMMY = DUMMY || await hashPw('x'.repeat(16)));

// ── 계정 ──
const adminEmails = () => String(process.env.AUTH_ADMIN_EMAILS || '').split(',').map(normEmail).filter(Boolean);
const byEmail = (email) => A.accounts.find((a) => a.email === normEmail(email)) || null;
const byId = (id) => A.accounts.find((a) => a.id === id) || null;
const cleanCorps = (c) => [...new Set((Array.isArray(c) ? c : [c]).map((x) => String(x || '').toLowerCase()).filter((x) => roles.CORPS.includes(x)))];
/** 화면에 내보내는 모양 — 비밀번호 · 잠금 내부 값은 빼고 */
const view = (a) => a && ({ id: a.id, email: a.email, name: a.name, firstName: a.firstName || '', lastName: a.lastName || '', team: a.team || '', corporation: a.corporation || a.requestedCorp || '', company: a.company || '', role: a.role || null, corps: a.corps || [], status: a.status, requestedCorp: a.requestedCorp || '',
  createdAt: a.createdAt, approvedAt: a.approvedAt || null, approvedBy: a.approvedBy || null, lastLoginAt: a.lastLoginAt || null, hasPassword: !!a.pw, mustChange: !!a.mustChange });
const activeAdmins = () => A.accounts.filter((a) => a.status === 'active' && a.role === 'admin');

/** 가입: 같은 메일 불가 · 승인 대기. 첫 관리자(AUTH_ADMIN_EMAILS)면 바로 admin */
/** 가입 (2026-12-02 피드백): 메일(= ID) · 비밀번호 · 이름(first · last) · 팀 · 소속 법인(LG전자 법인 · HSAD · 외부 제작사 이름). 역할은 관리자가 승인하면서 */
async function signup({ email, firstName, lastName, password, corporation, company, team, lang }) {
  await load();
  const e = normEmail(email), fn = String(firstName || '').trim().slice(0, 40), ln = String(lastName || '').trim().slice(0, 40), n = `${fn} ${ln}`.trim();
  const org = String(corporation || '').toLowerCase(), co = String(company || '').trim().slice(0, 80), tm = String(team || '').trim().slice(0, 80);
  if (!EMAIL_RE.test(e) || e.length > 254) return { error: 'bad_email' };
  if (!fn) return { error: 'first_name_required' };
  if (!ln) return { error: 'last_name_required' };
  if (!tm) return { error: 'team_required' };
  if (!roles.ORGS.includes(org)) return { error: 'corp_required' };
  if (org === 'other' && !co) return { error: 'company_required' };
  let org2 = org, co2 = '';
  if (org === 'other') { const known = orgOf(co); if (known) org2 = known; else co2 = canon('companies', co); }
  const tm2 = canon('teams', tm);
  const c = cleanCorps(org2);
  const pp = pwProblem(password, e); if (pp) return { error: pp };
  if (byEmail(e)) return { error: 'email_taken' };
  const boot = adminEmails().includes(e);
  const a = { id: 'u_' + crypto.randomBytes(6).toString('hex'), email: e, name: n, firstName: fn, lastName: ln, role: boot ? 'admin' : null, corps: boot ? [] : [], status: boot ? 'active' : 'pending',
    corporation: org2, ...(org2 === 'other' ? { company: co2 } : {}), requestedCorp: c[0] || '', team: tm2, lang: ['en', 'ko', 'th', 'de', 'ar'].includes(lang) ? lang : 'en', pw: await hashPw(password), createdAt: now(), updatedAt: now(), ...(boot ? { approvedAt: now(), approvedBy: 'system' } : {}), failed: 0, lockUntil: 0 };
  if (byEmail(e)) return { error: 'email_taken' };   // 해시하는 동안 같은 메일이 들어왔으면
  A.accounts.push(a); saveA();
  logEvent('signup', a.id, a.id, { email: e, corporation: org2, ...(org2 === 'other' ? { company: co2 } : {}), team: tm2, ...(boot ? { role: 'admin', via: 'AUTH_ADMIN_EMAILS' } : {}) });
  return { account: a };
}
/** 관리자가 직접 만든 계정 (초대): 활성 · 비밀번호 없음 → 비밀번호 정하기 링크 */
// 팀 · 회사 목록 (2026-12-02 피드백): 가입 화면은 드롭다운 + 직접 입력. 직접 적은 새 팀 · 회사는 목록에 저절로 들어가고,
//   대소문자 · 띄어쓰기 · 기호 차이와 작은 오타(4~7자 1글자 · 8자 이상 2글자)는 이미 있는 하나로 합친다
const normKey = (x) => String(x || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
function lev(a, b) {
  if (a === b) return 0; if (!a.length) return b.length; if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const lists = () => (A.lists = A.lists || { teams: [], companies: [] });
/** 적은 값 → 목록의 이름 (같거나 비슷하면 이미 있는 것, 아니면 새로 넣는다) */
function canon(kind, raw) {
  const label = String(raw || '').normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, 80), k = normKey(label);
  if (!k) return '';
  const L = lists()[kind];
  let hit = L.find((x) => normKey(x) === k);
  if (!hit) {
    const tol = k.length >= 8 ? 2 : k.length >= 4 ? 1 : 0;
    let best = null, bd = 99;
    for (const x of L) { const d = lev(normKey(x), k); if (d < bd) { bd = d; best = x; } }
    if (best && bd <= tol) hit = best;
  }
  if (hit) return hit;
  L.push(label); L.sort((a, b) => a.localeCompare(b));
  return label;
}
// 직접 적은 회사가 HSAD · LG전자 법인이면 그 선택지로
const ORG_NAMES = { hsad: ['hsad', 'hsadinc', 'hsadkorea'], uk: ['unitedkingdom', 'lgeuk'], de: ['germany', 'deutschland', 'lgede', 'lgedg'], th: ['thailand', 'lgeth', 'lgethailand'], sg: ['singapore', 'lgesg', 'lgesl'], sa: ['saudiarabia', 'lgesa', 'lgesr'] };
const orgOf = (raw) => { const k = normKey(raw); for (const [code, names] of Object.entries(ORG_NAMES)) if (names.some((n) => n === k || (k.length >= 6 && lev(n, k) <= 1))) return code; return null; };
function seedLists() {   // 예전 계정의 팀 · 회사도 목록에
  const L = lists();
  for (const a of A.accounts) {
    if (a.team && !L.teams.includes(a.team)) L.teams.push(a.team);
    if (a.corporation === 'other' && a.company && !L.companies.includes(a.company)) L.companies.push(a.company);
  }
  L.teams.sort((a, b) => a.localeCompare(b)); L.companies.sort((a, b) => a.localeCompare(b));
}

// 첫 관리자 (2026-12-02): AUTH_ADMIN_EMAILS 의 메일은 서버가 시작할 때 활성 admin 계정으로 만든다 (비밀번호 없음 —
//   /auth/ 「비밀번호를 잊었어요」 로 메일 링크를 받아 정한다. 비밀번호가 대화 · PR · 기록에 남지 않게)
function seedAdmins() {
  for (const e of adminEmails()) {
    if (!EMAIL_RE.test(e) || byEmail(e)) continue;
    const a = { id: 'u_' + crypto.randomBytes(6).toString('hex'), email: e, name: e.split('@')[0], firstName: e.split('@')[0], lastName: '', team: '', corporation: 'hsad', role: 'admin', corps: [], status: 'active',
      requestedCorp: '', pw: null, createdAt: now(), updatedAt: now(), approvedAt: now(), approvedBy: 'system', failed: 0, lockUntil: 0 };
    A.accounts.push(a); saveA();
    logEvent('seed_admin', 'system', a.id, { email: e, via: 'AUTH_ADMIN_EMAILS' });
  }
}
// 임시 비밀번호: 헷갈리는 글자(0 O 1 l I) 없이 4-4-4 — 관리자 화면에 한 번만 보이고, 첫 로그인 때 바로 바꾸게 한다
const TEMP_CH = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const tempPw = () => Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => TEMP_CH[crypto.randomInt(TEMP_CH.length)]).join('')).join('-');
/** 관리자가 직접 만든 계정: 활성. mode 'temp' = 임시 비밀번호(한 번 보여 줌 · 첫 로그인 때 바꾸기) · 'link' = 비밀번호 정하기 링크(72시간) */
async function invite(actor, { email, name, firstName, lastName, role, corps, team, corporation, company, mode, lang }) {
  await load();
  const fn = String(firstName || '').trim().slice(0, 40), ln = String(lastName || '').trim().slice(0, 40);
  const e = normEmail(email), n = (fn || ln ? `${fn} ${ln}` : String(name || '')).trim().slice(0, 80);
  if (!EMAIL_RE.test(e)) return { error: 'bad_email' };
  if (!n) return { error: 'name_required' };
  if (!roles.ROLES[role]) return { error: 'bad_role' };
  const c = cleanCorps(corps); if (!roles.allCorps(role) && !c.length) return { error: 'corp_required' };
  if (byEmail(e)) return { error: 'email_taken' };
  let org = roles.ORGS.includes(String(corporation || '').toLowerCase()) ? String(corporation).toLowerCase() : (c[0] || '');
  if (org === 'other') { const known = orgOf(company); if (known) org = known; else company = canon('companies', company); }
  team = canon('teams', team);
  const temp = mode === 'temp' ? tempPw() : null;
  const a = { id: 'u_' + crypto.randomBytes(6).toString('hex'), email: e, name: n, firstName: fn, lastName: ln, team: String(team || '').trim().slice(0, 80), corporation: org, ...(org === 'other' && company ? { company } : {}),
    role, corps: roles.allCorps(role) ? [] : c, status: 'active', requestedCorp: c[0] || '', lang: ['en', 'ko', 'th', 'de', 'ar'].includes(lang) ? lang : 'en',
    pw: temp ? await hashPw(temp) : null, ...(temp ? { mustChange: true } : {}), createdAt: now(), updatedAt: now(), approvedAt: now(), approvedBy: actor, failed: 0, lockUntil: 0 };
  if (byEmail(e)) return { error: 'email_taken' };
  A.accounts.push(a); saveA();
  logEvent(temp ? 'create_temp' : 'invite', actor, a.id, { email: e, role, corps: a.corps });
  return temp ? { account: a, temp } : { account: a, link: makeToken(a.id, 'invite', actor) };
}
/** 관리자가 임시 비밀번호를 새로 만든다 (기존 계정) — 그 계정의 세션은 끝, 첫 로그인 때 바꾸기 */
async function tempPassword(actor, id) {
  await load();
  const a = byId(id); if (!a) return { error: 'not_found', status: 404 };
  if (a.status === 'rejected') return { error: 'not_active', status: 409 };
  const temp = tempPw();
  a.pw = await hashPw(temp); a.mustChange = true; a.failed = 0; a.lockUntil = 0; a.updatedAt = now(); saveA();
  endSessions(a.id);
  logEvent('temp_password', actor, a.id, {});
  return { account: a, temp };
}

/** 관리자 변경: approve(역할 · 법인) · reject · update(역할 · 법인 · 이름) · suspend · activate. 마지막 admin 은 중지 · 강등 불가 */
async function change(actor, id, op, { role, corps, name, team } = {}) {
  await load();
  const a = byId(id); if (!a) return { error: 'not_found', status: 404 };
  const lastAdmin = a.role === 'admin' && a.status === 'active' && activeAdmins().length <= 1;
  if (op === 'approve' || op === 'update') {
    if (op === 'approve' && a.status !== 'pending') return { error: 'not_pending', status: 409 };
    const r = role || a.role;
    if (!roles.ROLES[r]) return { error: 'bad_role' };
    const c = roles.allCorps(r) ? [] : cleanCorps(corps != null ? corps : a.corps);
    if (!roles.allCorps(r) && !c.length) return { error: 'corp_required' };
    if (lastAdmin && r !== 'admin') return { error: 'last_admin', status: 409 };
    const before = { role: a.role, corps: a.corps, status: a.status };
    Object.assign(a, { role: r, corps: c, updatedAt: now(), ...(name ? { name: String(name).trim().slice(0, 80) } : {}), ...(team != null && String(team).trim() ? { team: canon('teams', team) } : {}),
      ...(op === 'approve' ? { status: 'active', approvedAt: now(), approvedBy: actor } : {}) });
    saveA();
    logEvent(op === 'approve' ? 'approve' : 'update', actor, a.id, { before, after: { role: a.role, corps: a.corps, status: a.status } });
    if (op === 'update' && (before.role !== a.role || String(before.corps) !== String(a.corps))) endSessions(a.id);   // 권한이 바뀌면 다시 로그인
    return { account: a };
  }
  if (op === 'reject') {
    if (a.status !== 'pending') return { error: 'not_pending', status: 409 };
    Object.assign(a, { status: 'rejected', updatedAt: now() }); saveA();
    logEvent('reject', actor, a.id, {}); endSessions(a.id);
    return { account: a };
  }
  if (op === 'suspend') {
    if (lastAdmin) return { error: 'last_admin', status: 409 };
    if (a.id === actor) return { error: 'self', status: 409 };
    Object.assign(a, { status: 'suspended', updatedAt: now() }); saveA();
    logEvent('suspend', actor, a.id, {}); endSessions(a.id);
    return { account: a };
  }
  if (op === 'activate') {
    if (a.status !== 'suspended') return { error: 'not_suspended', status: 409 };
    if (!a.role) return { error: 'bad_role' };
    Object.assign(a, { status: 'active', updatedAt: now() }); saveA();
    logEvent('activate', actor, a.id, {});
    return { account: a };
  }
  return { error: 'bad_op' };
}

// ── 일회용 링크 (비밀번호 재설정 · 초대) ──
function makeToken(uid, kind, by) {
  const raw = crypto.randomBytes(32).toString('base64url');
  for (const [h, t] of Object.entries(T)) if (t.uid === uid || t.exp < now()) delete T[h];   // 한 계정에 살아 있는 링크는 하나
  T[sha(raw)] = { uid, kind, by: by || null, at: now(), exp: now() + (kind === 'reset' ? RESET_MS : LINK_MS) };
  saveT();
  return { token: raw, exp: T[sha(raw)].exp };
}
/** 링크 확인만 (화면이 이름을 보여 주려고) */
async function peekToken(raw) {
  await load();
  const t = T[sha(raw)];
  if (!t || t.exp < now()) return null;
  const a = byId(t.uid);
  return a && a.status !== 'rejected' ? { kind: t.kind, email: a.email, name: a.name } : null;
}
/** 링크로 비밀번호 정하기 — 한 번 쓰면 끝 · 그 계정의 세션은 모두 끝 */
async function useToken(raw, password) {
  await load();
  const h = sha(raw), t = T[h];
  if (!t || t.exp < now()) { if (t) { delete T[h]; saveT(); } return { error: 'link_invalid', status: 410 }; }
  const a = byId(t.uid);
  if (!a || a.status === 'rejected') return { error: 'link_invalid', status: 410 };
  const pp = pwProblem(password, a.email); if (pp) return { error: pp };
  delete T[h]; saveT();
  a.pw = await hashPw(password); a.failed = 0; a.lockUntil = 0; a.updatedAt = now(); delete a.mustChange; saveA();
  endSessions(a.id);
  logEvent(t.kind === 'invite' ? 'password_set' : 'password_reset', a.id, a.id, { via: t.kind, by: t.by });
  return { account: a };
}

// ── 가입 메일 인증 (2026-12-02): 6자리 코드 · 10분 · 5번 틀리면 끝 · 다시 보내기는 60초 뒤 · 메일당 한 시간 5번 · 주소당 한 시간 20번. 코드는 해시만 ──
const CODE_MS = 10 * 60 * 1000, CODE_TRIES = 5, CODE_GAP = 60 * 1000;
const codeIp = new Map();
async function makeCode(email, ip) {
  await load();
  const e = normEmail(email);
  if (!EMAIL_RE.test(e) || e.length > 254) return { error: 'bad_email' };
  if (byEmail(e)) return { error: 'email_taken', status: 409 };
  const k = 'v:' + e, v = T[k], hour = now() - 3600e3;
  const sends = ((v && v.sends) || []).filter((x) => x > hour);
  if (v && v.sentAt && now() - v.sentAt < CODE_GAP) return { error: 'code_wait', status: 429, wait: Math.ceil((CODE_GAP - (now() - v.sentAt)) / 1000) };
  if (sends.length >= 5) return { error: 'rate_limited', status: 429 };
  const m = codeIp.get(ip); if (!m || now() - m.at > 3600e3) codeIp.set(ip, { n: 1, at: now() }); else if (++m.n > 20) return { error: 'rate_limited', status: 429 };
  if (codeIp.size > 5000) codeIp.clear();
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  T[k] = { h: sha(e + ':' + code), exp: now() + CODE_MS, tries: 0, sentAt: now(), sends: [...sends, now()] };
  saveT();
  return { code, exp: T[k].exp };
}
/** 가입할 때 코드 확인 — 맞으면 없앤다 (한 번만) */
async function useCode(email, code) {
  await load();
  const e = normEmail(email), k = 'v:' + e, v = T[k];
  if (!v || !v.h) return { error: 'code_required' };
  if (v.exp < now()) { delete T[k]; saveT(); return { error: 'code_expired' }; }
  if (v.tries >= CODE_TRIES) return { error: 'code_tries' };
  if (sha(e + ':' + String(code || '').trim()) !== v.h) { v.tries++; saveT(); return { error: v.tries >= CODE_TRIES ? 'code_tries' : 'code_invalid' }; }
  delete T[k]; saveT();
  return { ok: true };
}

// ── 로그인 · 세션 ──
const ipFails = new Map();   // ip → { n, at } (메모리 — 서버 한 대 기준)
const tooManyIp = (ip) => { const m = ipFails.get(ip); return !!m && m.n >= 30 && now() - m.at < LOCK_MS; };
function failIp(ip) { const m = ipFails.get(ip); if (!m || now() - m.at > LOCK_MS) ipFails.set(ip, { n: 1, at: now() }); else m.n++; if (ipFails.size > 5000) ipFails.clear(); }
/** → { account, token } | { error: bad_login | locked | rate_limited, status } — 없는 메일 · 틀린 비밀번호는 같은 답 */
async function login(email, password, ip) {
  await load();
  if (tooManyIp(ip)) return { error: 'rate_limited', status: 429 };
  const a = byEmail(email);
  if (a && a.lockUntil > now()) return { error: 'locked', status: 429, until: a.lockUntil };
  const ok = a && a.pw ? await checkPw(password, a.pw) : (await checkPw(password, await dummy()), false);
  if (!ok) {
    failIp(ip);
    if (a) {
      a.failed = (a.failed || 0) + 1;
      if (a.failed >= LOCK_AFTER) { a.lockUntil = now() + LOCK_MS; a.failed = 0; logEvent('locked', 'system', a.id, { minutes: LOCK_MS / 60000 }); }
      saveA();
    }
    return { error: 'bad_login', status: 401 };
  }
  if (a.status === 'rejected') return { error: 'bad_login', status: 401 };
  if (a.status === 'suspended') return { error: 'suspended', status: 403 };
  a.failed = 0; a.lockUntil = 0; a.lastLoginAt = now(); saveA();
  return { account: a, token: newSession(a.id) };
}
function newSession(uid) {
  const raw = crypto.randomBytes(32).toString('base64url');
  for (const [h, s] of Object.entries(S)) if (s.exp < now()) delete S[h];
  S[sha(raw)] = { uid, at: now(), exp: now() + SESSION_MS() };
  saveS();
  return raw;
}
/** 세션 토큰 → 계정 (만료 · 중지 · 거절이면 null). 동기 — 미리 load() 해 둔다 */
function sessionUser(raw) {
  if (!S || !raw) return null;
  const s = S[sha(raw)];
  if (!s) return null;
  if (s.exp < now()) { delete S[sha(raw)]; saveS(); return null; }
  const a = byId(s.uid);
  return a && (a.status === 'active' || a.status === 'pending') ? a : null;
}
function endSession(raw) { if (S && raw && S[sha(raw)]) { delete S[sha(raw)]; saveS(); } }
function endSessions(uid) { let n = 0; for (const [h, s] of Object.entries(S || {})) if (s.uid === uid) { delete S[h]; n++; } if (n) saveS(); }
async function changePassword(a, current, next) {
  if (!(await checkPw(current, a.pw))) return { error: 'bad_password', status: 400 };
  const pp = pwProblem(next, a.email); if (pp) return { error: pp };
  if (String(current) === String(next)) return { error: 'password_same' };
  a.pw = await hashPw(next); a.updatedAt = now(); delete a.mustChange; saveA();
  logEvent('password_change', a.id, a.id, {});
  return { ok: true };
}
/** 메일 재설정 신청: 활성 계정이면 링크 (없는 메일이어도 같은 답 — 화면이 메일 유무를 알려 주지 않는다) · 메일당 한 시간 3번 */
const forgotHits = new Map();
async function forgot(email, ip) {
  await load();
  const e = normEmail(email), k = e + '|' + ip, m = forgotHits.get(k), tooMany = m && m.n >= 3 && now() - m.at < RESET_MS;
  if (!m || now() - m.at > RESET_MS) forgotHits.set(k, { n: 1, at: now() }); else m.n++;
  if (forgotHits.size > 5000) forgotHits.clear();
  if (tooMany) return { error: 'rate_limited', status: 429 };
  const a = byEmail(e);
  if (!a || a.status !== 'active') return { ok: true };
  logEvent('reset_mail', a.id, a.id, {});
  return { ok: true, account: a, link: makeToken(a.id, 'reset', a.id) };
}
async function adminResetLink(actor, id) {
  await load();
  const a = byId(id); if (!a) return { error: 'not_found', status: 404 };
  if (a.status === 'rejected') return { error: 'not_active', status: 409 };
  logEvent('reset_link', actor, a.id, {});
  return { account: a, link: makeToken(a.id, a.pw ? 'reset' : 'invite', actor) };
}
const list = async () => { await load(); return A.accounts.slice(); };
const pendingCount = () => (A ? A.accounts.filter((a) => a.status === 'pending').length : 0);

const listsView = async () => { await load(); const L = lists(); return { teams: L.teams.slice(), companies: L.companies.slice() }; };
module.exports = { load, listsView, normKey, makeCode, useCode, signup, invite, tempPassword, activeAdmins, change, login, sessionUser, newSession, endSession, endSessions, changePassword, forgot, adminResetLink,
  peekToken, useToken, list, view, byId, byEmail, events, logEvent, pendingCount, pwProblem, PW_MIN, normEmail,
  _reset: () => { A = S = T = null; loading = null; ipFails.clear(); forgotHits.clear(); codeIp.clear(); }, _hashPw: hashPw, _checkPw: checkPw };
