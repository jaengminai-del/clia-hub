/**
 * auth/store.js — 계정 · 세션 · 일회용 링크 · 계정 기록 (2026-12-02)
 *
 * 암호화: 키(AWS KMS, auth/keys.js)가 있으면 모든 파일을 AES-256-GCM 으로 (auth/seal.js) — 디스크 · 버킷 사본만으로는 메일 · 이름이 안 보인다.
 * 저장: AUTH_DIR (기본 앱 폴더 밖 $TMPDIR/clia-auth)/{accounts.json, sessions.json, tokens.json, events.jsonl} + 버킷 auth/… (crawl-store — 재배포 뒤에도 남는다).
 *   서버 한 대 기준 (Railway clia-hub 는 1 replica). 여러 대가 되면 세션 · 횟수 제한을 공용 저장소(DB · Redis)로 옮겨야 한다.
 * 계정: { id, email, name, role(admin · manager · editor · viewer — auth/roles.js), roleCheck?, corps[], status: pending|active|suspended|rejected, requestedCorp, pw: { alg, N, r, p, salt, hash },
 *         createdAt, updatedAt, approvedAt, approvedBy, lastLoginAt, failed, lockUntil }   — 개인정보는 메일 · 이름뿐
 * 비밀번호: 평문은 저장 · 기록하지 않는다. scrypt (N=2^15, r=8, p=1, 64바이트) + 계정마다 16바이트 salt. 길이 10~200자.
 * 세션 · 일회용 링크: 32바이트 랜덤 → 서버에는 sha256 만. 세션 7일(AUTH_SESSION_DAYS), 메일 재설정 링크 60분, 관리자가 만든 링크 · 초대 72시간. 한 번 쓰면 끝.
 * 계정 기록(events.jsonl): 가입 · 승인 · 거절 · 역할/법인 변경 · 중지 · 다시 활성 · 초대 · 재설정 링크 · 비밀번호 변경 · 로그인 실패 잠금 — 덧붙이기만.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const roles = require('./roles');
const seal = require('./seal');   // data keys (auth/keys.js) → files sealed at rest (2026-12-21)

// 기본 위치는 앱 폴더 밖 (2026-12-03) — 앱 폴더 안(media-cache/auth)이면 정적 파일로 열릴 수 있었다. 재배포 뒤에는 버킷에서 다시 읽는다
const DIR = () => process.env.AUTH_DIR || path.join(os.tmpdir(), 'clia-auth');
const fp = (n) => path.join(DIR(), n);
const store = () => require('../crawl-store');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const now = () => Date.now();
const PW_MIN = 10, PW_MAX = 200;
const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64 };
const SESSION_MS = () => Math.max(1, Math.min(30, parseFloat(process.env.AUTH_SESSION_DAYS) || 7)) * 864e5;
const RESET_MS = 60 * 60 * 1000, LINK_MS = 72 * 60 * 60 * 1000;
const LOCK_AFTER = 5, LOCK_MS = 15 * 60 * 1000;

let A = null, S = null, T = null, J = null;   // accounts · sessions · tokens · 가입 초대 링크 (메모리)
let loading = null;
// A sealed file that can't be opened (no key · wrong key) throws — never read as empty, or the next save would wipe it
const readJson = (n, d) => {
  let raw; try { raw = fs.readFileSync(fp(n), 'utf8'); } catch (_) { return d; }
  const text = seal.open(raw);
  try { return JSON.parse(text); } catch (_) { return d; }
};
const readLines = () => { try { return fs.readFileSync(fp('events.jsonl'), 'utf8').split('\n').filter(Boolean); } catch (_) { return []; } };
// With a key loaded, files written before it (plain, or sealed with an older key) are rewritten sealed — on the disk and in the bucket
function sealOld() {
  if (!seal.on()) return;
  for (const [n, obj] of [['accounts.json', A], ['sessions.json', S], ['tokens.json', T], ['joinlinks.json', J]]) {
    let raw = null; try { raw = fs.readFileSync(fp(n), 'utf8'); } catch (_) {}
    if (raw !== null && !seal.isCurrent(raw)) save(n, obj);
  }
  const L = readLines();
  if (L.some((l) => !seal.isCurrent(l))) {
    const body = L.map((l) => { if (seal.isCurrent(l)) return l; try { return seal.seal(seal.open(l)); } catch (_) { return l; } }).join('\n') + '\n';
    fs.writeFileSync(fp('events.jsonl') + '.tmp', body); fs.renameSync(fp('events.jsonl') + '.tmp', fp('events.jsonl'));
    store().putBuffer('auth/events.jsonl', Buffer.from(body), 'application/x-ndjson').catch(() => {});
  }
}
async function pull(n) {   // 로컬에 없으면(재배포 직후) 버킷에서
  if (fs.existsSync(fp(n))) return;
  const buf = await store().getBuffer(`auth/${n}`).catch(() => null);
  if (buf && !fs.existsSync(fp(n))) { fs.mkdirSync(DIR(), { recursive: true }); fs.writeFileSync(fp(n), buf); }
}
function load() {
  if (!loading) loading = (async () => {
    for (const n of ['accounts.json', 'sessions.json', 'tokens.json', 'events.jsonl', 'joinlinks.json']) await pull(n).catch(() => {});
    A = readJson('accounts.json', { accounts: [] }); S = readJson('sessions.json', {}); T = readJson('tokens.json', {}); J = readJson('joinlinks.json', { links: [] });
    dropSavedLists(); migrateRoles(); seedAdmins(); sealOld();
  })();
  return loading;
}
function save(n, obj) {
  fs.mkdirSync(DIR(), { recursive: true });
  const body = seal.seal(JSON.stringify(obj, null, n === 'accounts.json' ? 1 : 0));
  fs.writeFileSync(fp(n) + '.tmp', body); fs.renameSync(fp(n) + '.tmp', fp(n));
  store().putBuffer(`auth/${n}`, Buffer.from(body), 'application/json').catch((e) => console.warn('[auth] 버킷 저장 실패', n, e.message));
}
const saveA = () => save('accounts.json', A), saveS = () => save('sessions.json', S), saveT = () => save('tokens.json', T), saveJ = () => save('joinlinks.json', J);
/** 계정 기록 (덧붙이기만) — actor: 한 사람 id 또는 'system' · target: 대상 계정 id */
function logEvent(type, actor, target, detail = {}) {
  const ev = { at: now(), type, actor: actor || null, target: target || null, ...detail };
  try {
    fs.mkdirSync(DIR(), { recursive: true });
    fs.appendFileSync(fp('events.jsonl'), seal.seal(JSON.stringify(ev)) + '\n');
    store().putBuffer('auth/events.jsonl', fs.readFileSync(fp('events.jsonl')), 'application/x-ndjson').catch(() => {});
  } catch (e) { console.warn('[auth] 기록 실패', e.message); }
  return ev;
}
function events({ target, limit = 200 } = {}) {
  let out = [];
  out = readLines().map((l) => { try { return JSON.parse(seal.open(l)); } catch (_) { return null; } }).filter(Boolean);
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
// 관리자가 정하는 비밀번호 (2026-12-15 장혁님 — 계정 하나 Set it myself · Manage Set password · 여러 계정 표): 빈칸(공백만)만 막는다.
//   길이 · 메일과 같음 규칙(pwProblem)은 사용자가 직접 정할 때만 — 가입 · 초대 링크 · 재설정 · 첫 로그인 때 바꾸기 · 비밀번호 변경
function adminPwProblem(pw) { return String(pw ?? '').trim() ? null : 'password_required'; }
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
  createdAt: a.createdAt, approvedAt: a.approvedAt || null, approvedBy: a.approvedBy || null, lastLoginAt: a.lastLoginAt || null, hasPassword: !!a.pw, mustChange: !!a.mustChange, invited: !a.pw && !!a.profileOpen,
  avatar: a.avatar ? `/api/v1/auth/avatar/${a.id}?v=${a.avatar.at}` : null, avatarPick: (a.avatar && a.avatar.pick) || null,
  askAvatar: a.status === 'active' && !a.avatar && !a.avatarAsked,   // 처음 로그인 때 프로필 사진 고르기 (한 번)
  needsCorp: a.status === 'active' && !!a.role && !roles.allCorps(a.role) && !(a.corps || []).length,   // 담당 법인이 없어 아무것도 못 본다 → 계정 관리에 「법인 지정 필요」
  org: roles.orgOf(a.org),   // 소속 (hsad · corp · hq · publisher — auth/roles.js ORG_TYPES). 저장 · 표시만, 권한은 역할로
  needsRole: a.status !== 'rejected' && !!a.roleCheck });   // 예전 역할에서 옮길 때 애매해서 뷰어로 둔 계정 → 「역할 확인 필요」 (관리자가 역할을 저장하면 풀린다)
const activeAdmins = () => A.accounts.filter((a) => a.status === 'active' && a.role === 'admin');

/** 이름 · 팀 · 소속 확인 (가입 · 초대 받기가 같이 쓴다) → { error } | 값. 목록에는 아직 넣지 않는다 */
function checkProfile({ firstName, lastName, team, corporation, company }) {
  const fn = String(firstName || '').trim().slice(0, 40), ln = String(lastName || '').trim().slice(0, 40);
  const org = String(corporation || '').toLowerCase(), co = String(company || '').trim().slice(0, 80), tm = String(team || '').trim().slice(0, 80);
  if (!fn) return { error: 'first_name_required' };
  if (!ln) return { error: 'last_name_required' };
  if (!tm) return { error: 'team_required' };
  if (!roles.ORGS.includes(org)) return { error: 'corp_required' };
  if (org === 'other' && !co) return { error: 'company_required' };
  return { fn, ln, org, co, tm };
}
/** 확인된 값 → 계정에 넣을 모양 (직접 적은 팀 · 회사는 이때 목록에 — 오타 · 띄어쓰기 차이는 하나로) */
function profileFields(p) {
  let org = p.org, co = '';
  if (org === 'other') { const known = orgOf(p.co); if (known) org = known; else co = canon('companies', p.co); }
  return { firstName: p.fn, lastName: p.ln, name: `${p.fn} ${p.ln}`.trim(), corporation: org, ...(org === 'other' ? { company: co } : {}), team: canon('teams', p.tm) };
}
/** 가입 (2026-12-02 피드백): 메일(= ID) · 비밀번호 · 이름(first · last) · 팀 · 소속 법인(LG전자 법인 · HSAD · 마케팅 · 광고 대행사 이름). 역할은 관리자가 승인하면서.
 *  같은 메일 불가 · 승인 대기. 첫 관리자(AUTH_ADMIN_EMAILS)면 바로 admin */
async function signup({ email, firstName, lastName, password, corporation, company, team, lang, join, noCode }) {
  await load();
  const e = normEmail(email);
  if (!EMAIL_RE.test(e) || e.length > 254) return { error: 'bad_email' };
  // 가입 초대 링크 (2026-12-10): 소속 · 역할 · 담당 법인은 링크의 것 — 적은 값은 보지 않는다. 승인 대기 없이 바로 활성
  const jl = join != null ? liveJoin(join) : null;
  if (join != null && !jl) return { error: 'link_invalid', status: 410 };
  if (jl) { corporation = jl.corporation; company = ''; }
  const p = checkProfile({ firstName, lastName, team, corporation, company }); if (p.error) return p;
  const f = profileFields(p), org2 = f.corporation, co2 = f.company || '', tm2 = f.team, fn = f.firstName, ln = f.lastName, n = f.name;
  const c = cleanCorps(roles.corpOfOrg(org2));
  const pp = pwProblem(password, e); if (pp) return { error: pp };
  if (byEmail(e)) return { error: 'email_taken' };
  const boot = adminEmails().includes(e);
  if (jl && !boot) {
    if (!liveJoin(join)) return { error: 'link_invalid', status: 410 };   // 해시하는 동안 링크가 꺼졌으면
    const a = { id: 'u_' + crypto.randomBytes(6).toString('hex'), email: e, name: n, firstName: fn, lastName: ln, role: jl.role, corps: [...jl.corps], org: jl.org, status: 'active',
      corporation: org2, requestedCorp: c[0] || '', team: tm2, lang: ['en', 'ko', 'th', 'de', 'ar'].includes(lang) ? lang : 'en', pw: await hashPw(password), createdAt: now(), updatedAt: now(), approvedAt: now(), approvedBy: jl.by, joinLink: jl.id, failed: 0, lockUntil: 0 };
    if (byEmail(e)) return { error: 'email_taken' };
    if (!liveJoin(join)) return { error: 'link_invalid', status: 410 };
    A.accounts.push(a); saveA();
    jl.joins.push(a.id); saveJ();
    logEvent('signup', a.id, a.id, { email: e, corporation: org2, team: tm2, via: 'join', link: jl.id, role: jl.role, corps: a.corps, by: jl.by, ...(noCode ? { noCode: true } : {}) });
    return { account: a, joined: true };
  }
  const a = { id: 'u_' + crypto.randomBytes(6).toString('hex'), email: e, name: n, firstName: fn, lastName: ln, role: boot ? 'admin' : null, corps: boot ? [] : [], status: boot ? 'active' : 'pending',
    corporation: org2, ...(org2 === 'other' ? { company: co2 } : {}), requestedCorp: c[0] || '', team: tm2, lang: ['en', 'ko', 'th', 'de', 'ar'].includes(lang) ? lang : 'en', pw: await hashPw(password), createdAt: now(), updatedAt: now(), ...(boot ? { approvedAt: now(), approvedBy: 'system' } : {}), failed: 0, lockUntil: 0 };
  if (byEmail(e)) return { error: 'email_taken' };   // 해시하는 동안 같은 메일이 들어왔으면
  A.accounts.push(a); saveA();
  logEvent('signup', a.id, a.id, { email: e, corporation: org2, ...(org2 === 'other' ? { company: co2 } : {}), team: tm2, ...(boot ? { role: 'admin', via: 'AUTH_ADMIN_EMAILS' } : {}), ...(noCode ? { noCode: true } : {}) });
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
// 팀 기본 목록 (2026-12-02 피드백): D2C Contents · OBS · AX Contents — 늘 맨 위, 직접 적은 팀은 그 아래 가나다순. 비슷하게 적으면 이 이름으로 합친다
const TEAM_PRESETS = ['D2C Contents', 'OBS', 'AX Contents'];
// 목록은 저장하지 않고 계정에서 그때그때 만든다 (2026-12-10 장혁님 — 거절된 테스트 가입의 팀 · 회사가 누구에게나 보였다)
//   보이는 목록 (가입 · 초대 화면) = 기본 팀 + 활성 계정의 값뿐. 승인 대기 · 거절 · 중지 계정의 값은 절대 안 보인다
//   오타 합치기는 그 목록 + 승인 대기 계정의 값으로 (같은 날 같은 팀이 둘 가입하면 한 이름으로) — 거절 · 중지 값과는 합치지 않는다
const listOf = (kind, sts) => {
  const xs = [];
  for (const a of A.accounts) {
    if (!sts.includes(a.status)) continue;
    const v = kind === 'teams' ? a.team : a.corporation === 'other' ? a.company : '';
    if (v && !xs.includes(v)) xs.push(v);
  }
  if (kind === 'teams') for (const t of TEAM_PRESETS) if (!xs.includes(t)) xs.push(t);
  return xs.sort((a, b) => a.localeCompare(b));
};
const orderTeams = (xs) => [...TEAM_PRESETS, ...xs.filter((x) => !TEAM_PRESETS.includes(x)).sort((a, b) => a.localeCompare(b))];
/** 적은 값 → 목록의 이름 (같거나 비슷하면 이미 있는 것, 아니면 새로 넣는다) */
function canon(kind, raw) {
  const label = String(raw || '').normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, 80), k = normKey(label);
  if (!k) return '';
  const L = listOf(kind, ['active', 'pending']);
  let hit = L.find((x) => normKey(x) === k);
  if (!hit) {
    const tol = k.length >= 8 ? 2 : k.length >= 4 ? 1 : 0;
    let best = null, bd = 99;
    for (const x of L) { const d = lev(normKey(x), k); if (d < bd) { bd = d; best = x; } }
    if (best && bd <= tol) hit = best;
  }
  return hit || label;
}
// 직접 적은 회사가 HSAD · HSAD TH · LGE HQ · LG전자 법인이면 그 선택지로
const ORG_NAMES = { hsadth: ['hsadth', 'hsadthailand', 'hsadthai'], hsad: ['hsad', 'hsadinc', 'hsadkorea'], hq: ['lgehq', 'lghq', 'lgeheadquarters', 'lgelectronicshq', 'lgelectronicsheadquarters', 'lgheadquarters'], uk: ['unitedkingdom', 'lgeuk'], de: ['germany', 'deutschland', 'lgede', 'lgedg'], th: ['thailand', 'lgeth', 'lgethailand'], sg: ['singapore', 'lgesg', 'lgesl'], sa: ['saudiarabia', 'lgesa', 'lgesr', 'lgesj'] };
const orgOf = (raw) => { const k = normKey(raw); for (const [code, names] of Object.entries(ORG_NAMES)) if (names.some((n) => n === k || (k.length >= 6 && lev(n, k) <= 1))) return code; return null; };
// 역할 4개로 옮기기 (2026-12-09 장혁님 결정 — admin · editor · manager · viewer + 소속 org). 한 번만 (A.rolesV)
//   operator → editor / approver → manager / channel → editor + 소속 「게시」(publisher) / viewer → viewer / admin → admin
//   예전(v3 이전) editor 는 담당(duties)으로: 승인 → manager · 제작 → editor · 그 밖 → viewer + 「역할 확인 필요」 (roleCheck)
//   모르는 이름 → viewer + 「역할 확인 필요」
const ROLES_V = 4;
function migrateTo(a, old) {
  if (!a.role || a.role === 'admin') return null;
  if (a.role === 'channel') return { role: 'editor', org: 'publisher' };
  if (roles.LEGACY[a.role]) return { role: roles.LEGACY[a.role] };
  if (a.role === 'manager' || a.role === 'viewer') return null;
  if (a.role === 'editor') {
    if (!old) return null;   // v3 뒤의 editor 는 지금 뜻 그대로
    const d = Array.isArray(a.duties) ? a.duties : [];
    return d.includes('approve') ? { role: 'manager' } : d.includes('produce') ? { role: 'editor' } : { role: 'viewer', check: true };
  }
  return { role: 'viewer', check: true };
}
function migrateRoles() {
  let n = 0, check = 0;
  const v = Number(A.rolesV) || 0, old = v < 3;   // v3 (역할 3개) 에서 넘어오면 이름만 바뀐 것이 없다 — 모르는 이름만 옮긴다
  for (const a of A.accounts) {
    const to = old ? migrateTo(a, true) : (a.role && !roles.ROLES[a.role] ? migrateTo(a, false) : null);   // 버전을 단 뒤에도 모르는 이름이 오면 (예전 백업 · 운영 사본) 옮긴다
    const had = a.duties; delete a.duties;   // 담당(duties)은 이제 없다 — 역할에 들어갔다
    if (!to) { if (had !== undefined) n++; continue; }
    logEvent('role_migrated', 'system', a.id, { from: a.role, to: to.role, ...(to.org ? { org: to.org } : {}), ...(had ? { duties: had } : {}), ...(to.check ? { check: true } : {}) });
    a.role = to.role; if (to.org && !a.org) a.org = to.org; if (to.check) { a.roleCheck = true; check++; } a.updatedAt = now(); n++;
  }
  if (v !== ROLES_V) { A.rolesV = ROLES_V; n++; }
  if (n) { saveA(); console.log(`[auth] 역할 4개로 옮김 (operator → 에디터, approver → 매니저, channel → 에디터 · 게시, viewer → 뷰어)${check ? ` — 역할 확인 필요 ${check}개` : ''}`); }
  // 담당 법인이 없는 비관리자는 아무것도 못 본다. 법인을 짐작해 넣지 않는다 — 계정 관리 목록에 「법인 지정 필요」 (view().needsCorp)
  const empty = A.accounts.filter((a) => a.status === 'active' && a.role && !roles.allCorps(a.role) && !(a.corps || []).length).length;
  if (empty) console.log(`[auth] 담당 법인이 없는 활성 계정 ${empty}개 — 계정 관리에서 법인을 지정해야 한다`);
}
function dropSavedLists() {   // 예전 코드가 accounts.json 에 쌓아 둔 목록 (거절된 가입의 값까지) — 이제 안 쓴다. 따로 저장하지 않고 다음 저장 때 빠진다
  delete A.lists;
}

// 첫 관리자 (2026-12-02): AUTH_ADMIN_EMAILS 의 메일은 서버가 시작할 때 활성 admin 계정으로 만든다 (비밀번호 없음 —
//   /auth/ 「비밀번호를 잊었어요」 로 메일 링크를 받아 정한다. 비밀번호가 대화 · PR · 기록에 남지 않게)
//   이름 · 팀 · 소속은 비어 있다 (profileOpen) — 링크로 비밀번호를 정할 때 본인이 적는다 (관리자 초대와 같은 화면)
function seedAdmins() {
  if (require('./peer').client()) return;   // staging 이 운영 계정을 쓰면 (auth/peer.js) 관리자도 운영에서 — 여기서 만들지 않는다
  for (const e of adminEmails()) {
    if (!EMAIL_RE.test(e) || byEmail(e)) continue;
    const a = { id: 'u_' + crypto.randomBytes(6).toString('hex'), email: e, name: '', firstName: '', lastName: '', team: '', corporation: '', role: 'admin', corps: [], status: 'active',
      requestedCorp: '', pw: null, profileOpen: true, createdAt: now(), updatedAt: now(), approvedAt: now(), approvedBy: 'system', failed: 0, lockUntil: 0 };
    A.accounts.push(a); saveA();
    logEvent('seed_admin', 'system', a.id, { email: e, via: 'AUTH_ADMIN_EMAILS' });
    seeded.push(a.id);
  }
  flushSeeded();
}
// 새로 만든 첫 관리자 → 초대 메일 (auth/routes.js 가 onSeeded 로 건다 — 저장소는 메일을 모른다). 한 계정에 한 번 (만들 때만)
const seeded = []; let seededFn = null;
function flushSeeded() { if (!seededFn) return; while (seeded.length) { const a = byId(seeded.shift()); if (a && !a.pw) Promise.resolve().then(() => seededFn(a)).catch((e) => console.warn('[auth] 첫 관리자 초대 실패', e.message)); } }
function onSeeded(fn) { seededFn = fn; if (A) flushSeeded(); }
// 임시 비밀번호: 헷갈리는 글자(0 O 1 l I) 없이 4-4-4 — 관리자 화면에 한 번만 보이고, 첫 로그인 때 바로 바꾸게 한다
const TEMP_CH = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const tempPw = () => Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => TEMP_CH[crypto.randomInt(TEMP_CH.length)]).join('')).join('-');
/** 관리자가 직접 만든 계정: 활성. mode 'temp' = 임시 비밀번호(한 번 보여 줌 · 첫 로그인 때 바꾸기) · 'link' = 비밀번호 정하기 링크(72시간)
 *  · 'set' = 관리자가 비밀번호를 직접 정한다 (2026-12-15 장혁님 — 이름 First · Last 필요 · mustChange 는 고른 때만). 평문은 저장 · 기록 · 응답하지 않는다 */
async function invite(actor, { email, name, firstName, lastName, role, corps, org: orgType, team, corporation, company, mode, lang, password, mustChange }) {
  await load();
  if (role === 'channel' && orgType == null) orgType = 'publisher';   // 예전 이름 (게시 담당) — 에디터 · 소속 게시
  role = roles.roleOf(role) || role;
  if (mode === 'open') return inviteOpen(actor, { email, role, corps, org: orgType, lang });
  const fn = String(firstName || '').trim().slice(0, 40), ln = String(lastName || '').trim().slice(0, 40);
  const e = normEmail(email), n = (fn || ln ? `${fn} ${ln}` : String(name || '')).trim().slice(0, 80);
  if (!EMAIL_RE.test(e)) return { error: 'bad_email' };
  if (!n) return { error: 'name_required' };
  const set = mode === 'set';
  if (set && !fn) return { error: 'first_name_required' };
  if (set && !ln) return { error: 'last_name_required' };
  if (!roles.ROLES[role]) return { error: 'bad_role' };
  const c = cleanCorps(corps); if (!roles.allCorps(role) && !c.length) return { error: 'corp_required' };
  if (set && !roles.ORGS.includes(String(corporation || '').toLowerCase())) return { error: 'corp_required' };   // 소속 법인 (표의 Corporation 칸)
  if (set && String(corporation).toLowerCase() === 'other' && !String(company || '').trim()) return { error: 'company_required' };
  if (set) { const pp = adminPwProblem(password); if (pp) return { error: pp }; }
  if (byEmail(e)) return { error: 'email_taken' };
  let org = roles.ORGS.includes(String(corporation || '').toLowerCase()) ? String(corporation).toLowerCase() : (c[0] || '');
  if (org === 'other') { const known = orgOf(company); if (known) org = known; else company = canon('companies', company); }
  team = canon('teams', team);
  const temp = mode === 'temp' ? tempPw() : null;
  const a = { id: 'u_' + crypto.randomBytes(6).toString('hex'), email: e, name: n, firstName: fn, lastName: ln, team: String(team || '').trim().slice(0, 80), corporation: org, ...(org === 'other' && company ? { company } : {}),
    role, corps: roles.allCorps(role) ? [] : c, ...(roles.orgOf(orgType) ? { org: roles.orgOf(orgType) } : {}), status: 'active', requestedCorp: c[0] || '', lang: ['en', 'ko', 'th', 'de', 'ar'].includes(lang) ? lang : 'en',
    pw: temp ? await hashPw(temp) : set ? await hashPw(password) : null, ...(temp || (set && mustChange) ? { mustChange: true } : {}), createdAt: now(), updatedAt: now(), approvedAt: now(), approvedBy: actor, failed: 0, lockUntil: 0 };
  if (byEmail(e)) return { error: 'email_taken' };
  A.accounts.push(a); saveA();
  logEvent(temp ? 'create_temp' : set ? 'create_set' : 'invite', actor, a.id, { email: e, role, corps: a.corps, ...(set && mustChange ? { mustChange: true } : {}) });
  return temp ? { account: a, temp } : set ? { account: a } : { account: a, link: makeToken(a.id, 'invite', actor) };
}
/** 초대 (2026-12-02 피드백): 관리자는 메일 · 역할 · 담당 법인만 정한다. 받는 사람이 링크(72시간 · 한 번)에서
 *  이름 · 팀 · 소속과 비밀번호를 직접 적으면 그 역할로 바로 쓴다 (승인을 다시 거치지 않는다 — 관리자가 보낸 초대이므로).
 *  메일 링크를 연 것으로 그 메일의 주인임을 확인한다 */
async function inviteOpen(actor, { email, role, corps, org, lang }) {   // 소속(corporation · requestedCorp)은 받는 사람이 적는다 — 그 전엔 비어 있다
  const e = normEmail(email);
  if (!EMAIL_RE.test(e) || e.length > 254) return { error: 'bad_email' };
  if (!roles.ROLES[role]) return { error: 'bad_role' };
  const c = cleanCorps(corps); if (!roles.allCorps(role) && !c.length) return { error: 'corp_required' };
  if (byEmail(e)) return { error: 'email_taken' };
  const a = { id: 'u_' + crypto.randomBytes(6).toString('hex'), email: e, name: '', firstName: '', lastName: '', team: '', corporation: '', role, corps: roles.allCorps(role) ? [] : c, ...(roles.orgOf(org) ? { org: roles.orgOf(org) } : {}), status: 'active',
    requestedCorp: '', lang: ['en', 'ko', 'th', 'de', 'ar'].includes(lang) ? lang : 'en', pw: null, profileOpen: true, createdAt: now(), updatedAt: now(), approvedAt: now(), approvedBy: actor, failed: 0, lockUntil: 0 };
  A.accounts.push(a); saveA();
  logEvent('invite', actor, a.id, { email: e, role, corps: a.corps, open: true });
  return { account: a, link: makeToken(a.id, 'invite', actor) };
}
/** 관리자가 임시 비밀번호를 새로 만든다 (기존 계정) — 그 계정의 세션은 끝, 첫 로그인 때 바꾸기 */
async function tempPassword(actor, id) {
  await load();
  const a = byId(id); if (!a) return { error: 'not_found', status: 404 };
  if (a.status === 'rejected') return { error: 'not_active', status: 409 };
  if (a.profileOpen) return { error: 'invite_open', status: 409 };   // 초대를 아직 받지 않았다 — 초대 링크를 다시 보낸다
  const temp = tempPw();
  a.pw = await hashPw(temp); a.mustChange = true; a.failed = 0; a.lockUntil = 0; a.updatedAt = now(); saveA();
  endSessions(a.id);
  logEvent('temp_password', actor, a.id, {});
  return { account: a, temp };
}
/** 관리자가 비밀번호를 직접 정한다 (기존 계정, 2026-12-15) — 빈칸만 막는다 (adminPwProblem) · 그 계정의 세션은 끝 · 기록에는 종류만 (set_password) */
async function setPassword(actor, id, password, { mustChange } = {}) {
  await load();
  const a = byId(id); if (!a) return { error: 'not_found', status: 404 };
  if (a.status === 'rejected') return { error: 'not_active', status: 409 };
  if (a.profileOpen) return { error: 'invite_open', status: 409 };
  const pp = adminPwProblem(password); if (pp) return { error: pp };
  a.pw = await hashPw(password); a.failed = 0; a.lockUntil = 0; a.updatedAt = now();
  if (mustChange) a.mustChange = true; else delete a.mustChange;
  saveA();
  endSessions(a.id);
  logEvent('set_password', actor, a.id, {});
  return { account: a };
}

const FIXED_COMPANY = { hsadth: 'HSAD TH', hsad: 'HSAD' };   // 회사가 정해진 소속
/** 관리자 변경: approve(역할 · 법인) · reject · update(역할 · 법인 · 이름 · 소속) · suspend · activate. 마지막 admin 은 중지 · 강등 불가 */
async function change(actor, id, op, { role, corps, org, name, team, corporation, company } = {}) {
  await load();
  const orgGiven = org != null;   // 예전 이름 channel 이 붙이는 그룹은 회사 이름을 묻지 않는다
  if (role === 'channel' && org == null) org = 'publisher';   // 예전 이름도 받는다 (operator → editor · approver → manager · channel → editor + 게시)
  if (role) role = roles.roleOf(role) || role;
  const a = byId(id); if (!a) return { error: 'not_found', status: 404 };
  const lastAdmin = a.role === 'admin' && a.status === 'active' && activeAdmins().length <= 1;
  if (op === 'approve' || op === 'update') {
    if (op === 'approve' && a.status !== 'pending') return { error: 'not_pending', status: 409 };
    const r = role || a.role;
    if (!roles.ROLES[r]) return { error: 'bad_role' };
    const c = roles.allCorps(r) ? [] : cleanCorps(corps != null ? corps : a.corps);
    if (!roles.allCorps(r) && !c.length) return { error: 'corp_required' };
    if (lastAdmin && r !== 'admin') return { error: 'last_admin', status: 409 };
    if (org != null && org !== '' && !roles.orgOf(org)) return { error: 'bad_org' };
    // 소속 (2026-12-10 장혁님 — 시스템이 만든 관리자는 비어 있다): 관리 창에서 관리자가 고친다. 가입과 같은 검사 · 같은 이름 합치기.
    //   그룹 · 볼 수 있는 법인은 따라 바꾸지 않는다. 안 보내거나 '' 면 그대로
    let corp = null;
    if (op === 'update' && corporation != null && String(corporation) !== '') {
      const o = String(corporation).toLowerCase(), co = String(company || '').trim().slice(0, 80);
      if (!roles.ORGS.includes(o)) return { error: 'corp_required' };
      if (o === 'other' && !co) return { error: 'company_required' };
      let o2 = o, co2 = '';
      if (o === 'other') { const known = orgOf(co); if (known) o2 = known; else co2 = canon('companies', co); }
      if (o2 !== (a.corporation || '') || (o2 === 'other' && co2 !== (a.company || ''))) corp = { corporation: o2, company: co2 };
    }
    // 그룹 Marketing / Ad agency(publisher)는 회사 이름이 있어야 한다 (2026-12-11 장혁님). HSAD TH · HSAD 소속은 회사가 정해져 있다
    let pubCo = '';
    if (orgGiven && roles.orgOf(org) === 'publisher') {
      const o = corp ? corp.corporation : (a.corporation || ''), have = corp ? corp.company : (a.company || '');
      if (!FIXED_COMPANY[o]) {
        const co = o === 'other' ? have : (String(company || '').trim().slice(0, 80) || have);
        if (!co) return { error: 'company_required' };
        if (o !== 'other') pubCo = canon('companies', co);
      }
    }
    const before = { role: a.role, corps: a.corps, org: a.org || '', status: a.status };
    if (role) delete a.roleCheck;   // 관리자가 역할을 골라 저장했다 → 「역할 확인 필요」 풀림
    Object.assign(a, { role: r, corps: c, updatedAt: now(), ...(org != null ? { org: roles.orgOf(org) } : {}), ...(name ? { name: String(name).trim().slice(0, 80) } : {}), ...(team != null && String(team).trim() ? { team: canon('teams', team) } : {}),
      ...(op === 'approve' ? { status: 'active', approvedAt: now(), approvedBy: actor } : {}), ...(op === 'update' && a.peerId ? { localRole: true } : {}) });   // 운영 계정의 사본이면 staging 에만 남는 역할 · 법인
    const was = { corporation: a.corporation || '', company: a.company || '' };
    if (corp) { a.corporation = corp.corporation; if (corp.company) a.company = corp.company; else delete a.company; }
    if (pubCo) a.company = pubCo;
    saveA();
    const same = before.role === a.role && String(before.corps) === String(a.corps) && before.org === (a.org || '') && !name && !(team != null && String(team).trim());
    if (corp) logEvent('corp_change', actor, a.id, { before: was, after: { corporation: a.corporation, company: a.company || '' } });
    if (!(corp && same && op === 'update')) logEvent(op === 'approve' ? 'approve' : 'update', actor, a.id, { before, after: { role: a.role, corps: a.corps, org: a.org || '', status: a.status } });   // 소속만 바꿨으면 그 한 줄만
    const changed = before.role !== a.role || String(before.corps) !== String(a.corps);
    if (op === 'update' && changed) endSessions(a.id);   // 권한이 바뀌면 다시 로그인
    return { account: a, changed };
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

/** 계정 지우기 (2026-12-16 장혁님 — 테스트 계정 정리). 관리자만 · 중지 또는 거절된 계정만 · 본인 · 마지막 관리자는 안 된다.
 *  confirm 에 그 계정 메일을 그대로 적어야 지운다 (화면 확인창과 같은 검사).
 *  세션 · 일회용 링크 · 프로필 사진을 같이 지우고, 기록(events.jsonl)에는 메일 · 이름 · 역할을 남긴다 — 계정이 없어도 누가 언제 지웠는지 보인다.
 *  지운 뒤에는 같은 메일로 다시 가입하거나 초대할 수 있다 (byEmail 이 더는 찾지 못한다). */
async function removeAccount(actor, id, { confirm } = {}) {
  await load();
  const a = byId(id); if (!a) return { error: 'not_found', status: 404 };
  if (a.id === actor) return { error: 'self', status: 409 };
  if (a.role === 'admin' && a.status === 'active' && activeAdmins().length <= 1) return { error: 'last_admin', status: 409 };
  if (a.status !== 'suspended' && a.status !== 'rejected') return { error: 'not_suspended', status: 409 };
  if (normEmail(confirm) !== a.email) return { error: 'confirm_mismatch', status: 400 };
  if (a.avatar) await dropAvatarFile(a.id, a.avatar.type);
  endSessions(a.id);
  let t = 0; for (const [h, x] of Object.entries(T || {})) if (x.uid === a.id) { delete T[h]; t++; } if (t) saveT();
  A.accounts = A.accounts.filter((x) => x.id !== a.id); saveA();
  logEvent('delete', actor, a.id, { email: a.email, name: a.name || '', role: a.role || null, status: a.status });
  return { ok: true, id: a.id, email: a.email };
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
  if (!a || a.status === 'rejected') return null;
  const by = t.by && t.by !== a.id ? byId(t.by) : null;
  // profile: 이름 · 팀 · 소속을 아직 안 적었다 (초대 · 첫 관리자) → 화면이 그 칸도 보여 준다
  return { kind: t.kind, email: a.email, name: a.name, profile: !!a.profileOpen, ...(a.profileOpen ? { role: a.role, corps: a.corps || [], by: by ? by.name : '' } : {}) };
}
/** 링크로 비밀번호 정하기 — 한 번 쓰면 끝 · 그 계정의 세션은 모두 끝 */
async function useToken(raw, password, profile) {
  await load();
  const h = sha(raw), t = T[h];
  if (!t || t.exp < now()) { if (t) { delete T[h]; saveT(); } return { error: 'link_invalid', status: 410 }; }
  const a = byId(t.uid);
  if (!a || a.status === 'rejected') return { error: 'link_invalid', status: 410 };
  let pf = null;
  // 관리자 (2026-12-02 피드백): 모든 법인을 다루므로 소속(법인)은 묻지도 저장하지도 않는다 (HSAD 도 아니다 — 비워 둔다)
  if (a.profileOpen) { pf = checkProfile(a.role === 'admin' ? { ...(profile || {}), corporation: 'hsad', company: '' } : profile || {}); if (pf.error) return pf; }
  const pp = pwProblem(password, a.email); if (pp) return { error: pp };
  delete T[h]; saveT();
  a.pw = await hashPw(password); a.failed = 0; a.lockUntil = 0; a.updatedAt = now(); delete a.mustChange;
  if (pf) { const f = profileFields(pf); delete a.company; Object.assign(a, f); if (a.role === 'admin') a.corporation = ''; if (!a.requestedCorp) a.requestedCorp = roles.corpOfOrg(f.corporation); delete a.profileOpen; }
  saveA();
  endSessions(a.id);
  logEvent(t.kind === 'invite' ? 'password_set' : 'password_reset', a.id, a.id, { via: t.kind, by: t.by });
  if (pf) logEvent('invite_accept', a.id, a.id, { name: a.name, team: a.team, corporation: a.corporation, ...(a.company ? { company: a.company } : {}), role: a.role });
  return { account: a, accepted: !!pf };
}

// ── 가입 초대 링크 (2026-12-10 장혁님 — 메일 주소를 미리 모르는 여러 명용, 예: 태국 첫 사용) ──
//   관리자가 소속(LGE 법인 · HSAD TH) · 역할(admin 은 안 된다) · 만료(기본 14일 · 최대 30일)를 정한다. 링크를 연 사람은 메일 6자리 코드 확인 →
//   그 역할 · 소속 · 담당 법인으로 바로 활성 (승인 대기 없음). 끄거나 만료되면 가입 불가. 1명 초대(#invite=) · 일반 가입 · 재설정과는 따로다.
//   링크 글자는 관리자 목록에서 다시 복사하려고 그대로 둔다 (관리자만 본다 — 여러 사람에게 나눠 주는 링크라 1명용 토큰처럼 해시만 두지 않는다)
const JOIN_ORGS = ['hsadth', ...roles.CORPS], JOIN_ROLES = ['editor', 'manager', 'viewer'];
const JOIN_DAYS = 14, JOIN_MAX_DAYS = 30;
const joinGroup = (org) => (org === 'hsadth' ? 'publisher' : 'corp');   // 소속 구분: HSAD TH → 마케팅 · 광고 대행사 · LGE 법인 → LGE Subsidiary (어드민 orgGuess 와 같다)
function liveJoin(raw) {
  const r = String(raw || '');
  if (!J || r.length < 20 || r.length > 64) return null;
  const want = sha(r);
  const l = J.links.find((x) => crypto.timingSafeEqual(Buffer.from(sha(x.token)), Buffer.from(want)));
  return l && !l.off && l.exp > now() ? l : null;
}
async function createJoin(actor, { corporation, role, days } = {}) {
  await load();
  const org = String(corporation || '').toLowerCase(), rl = roles.roleOf(role) || String(role || '');
  if (!JOIN_ROLES.includes(rl)) return { error: 'bad_role' };   // admin 은 링크로 만들 수 없다
  if (!JOIN_ORGS.includes(org)) return { error: 'corp_required' };
  const d = days == null || days === '' ? JOIN_DAYS : Number(days);
  if (!Number.isInteger(d) || d < 1 || d > JOIN_MAX_DAYS) return { error: 'bad_days' };
  const l = { id: 'j_' + crypto.randomBytes(6).toString('hex'), token: crypto.randomBytes(24).toString('base64url'), corporation: org, role: rl, corps: [roles.corpOfOrg(org)], org: joinGroup(org),
    by: actor, at: now(), exp: now() + d * 864e5, off: 0, offBy: null, joins: [] };
  J.links.push(l); saveJ();
  logEvent('join_link', actor, null, { link: l.id, corporation: org, role: rl, exp: l.exp });
  return { link: l };
}
async function offJoin(actor, id) {
  await load();
  const l = J.links.find((x) => x.id === id); if (!l) return { error: 'not_found', status: 404 };
  if (!l.off) { l.off = now(); l.offBy = actor; saveJ(); logEvent('join_link_off', actor, null, { link: l.id }); }
  return { link: l };
}
async function listJoins() { await load(); return [...J.links].sort((a, b) => b.at - a.at); }
/** 링크 화면이 보여 줄 것 (역할 · 소속 · 만료) — 끄거나 만료되면 null */
async function peekJoin(raw) {
  await load();
  const l = liveJoin(raw);
  return l ? { role: l.role, corporation: l.corporation, orgName: roles.ORG_NAME[l.corporation] || '', exp: l.exp } : null;
}

// ── 메일 인증 코드 (2026-12-02): 6자리 · 10분 · 5번 틀리면 끝 · 다시 보내기는 60초 뒤 · 메일당 한 시간 5번 · 주소당 한 시간 20번. 코드는 해시만 ──
//   purpose 'signup' = 가입 (아직 없는 메일) · 'password' = 비밀번호 바꾸기 (로그인한 본인 메일로 — 메일 주인임을 다시 확인)
const CODE_MS = 10 * 60 * 1000, CODE_TRIES = 5, CODE_GAP = 60 * 1000;
const codeIp = new Map();
const codeKey = (e, purpose) => (purpose === 'password' ? 'p:' : 'v:') + e;
async function makeCode(email, ip, purpose = 'signup') {
  await load();
  const e = normEmail(email);
  if (!EMAIL_RE.test(e) || e.length > 254) return { error: 'bad_email' };
  if (purpose === 'signup' && byEmail(e)) return { error: 'email_taken', status: 409 };
  if (purpose === 'password' && !byEmail(e)) return { error: 'not_found', status: 404 };
  const k = codeKey(e, purpose), v = T[k], hour = now() - 3600e3;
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
// 가입 코드를 끈 동안 (2026-12-11): 주소당 한 시간 20번 — 코드 보내기와 같은 수
const signupIp = new Map();
function signupTry(ip) {
  const m = signupIp.get(ip); if (!m || now() - m.at > 3600e3) signupIp.set(ip, { n: 1, at: now() }); else if (++m.n > 20) return { error: 'rate_limited', status: 429 };
  if (signupIp.size > 5000) signupIp.clear();
  return { ok: true };
}
/** 가입할 때 코드 확인 — 맞으면 없앤다 (한 번만) */
async function useCode(email, code, purpose = 'signup') {
  await load();
  const e = normEmail(email), k = codeKey(e, purpose), v = T[k];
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
async function login(email, password, ip, { session = true } = {}) {   // session:false — 확인만 (staging 이 맡긴 로그인, auth/peer.js)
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
  return { account: a, token: session ? newSession(a.id) : null };
}
// ── 운영 계정의 사본 (staging, auth/peer.js) ── 운영 계정 id 로 잇는다 (처음에는 같은 메일의 staging 계정에 — 기존 staging 기록이 그대로 이어진다)
//   비밀번호는 두지 않는다 (staging 에서 따로 로그인할 수 없다). staging 에서 바꾼 역할 · 법인(localRole)은 그대로 둔다
//   역할 이름이 이쪽 표에 없으면 (main ↔ staging 표가 다를 때) 비슷한 것으로: approver ↔ manager · operator ↔ editor · channel → viewer
const PEER_ROLE = { approver: 'manager', manager: 'approver', operator: 'editor', editor: 'operator', channel: 'viewer' };
const peerRole = (r) => (!r ? null : roles.ROLES[r] ? r : roles.ROLES[PEER_ROLE[r]] ? PEER_ROLE[r] : roles.ROLES.viewer ? 'viewer' : null);
async function peerUpsert(p) {
  await load();
  let a = A.accounts.find((x) => x.peerId === p.id) || byEmail(p.email);
  if (!a) { a = { id: 'u_' + crypto.randomBytes(6).toString('hex'), createdAt: now(), failed: 0, lockUntil: 0 }; A.accounts.push(a); logEvent('peer_copy', 'system', a.id, { email: normEmail(p.email) }); }
  const keep = a.localRole ? { role: a.role, corps: a.corps } : { role: peerRole(p.role), corps: cleanCorps(p.corps) };
  Object.assign(a, { peerId: p.id, email: normEmail(p.email), name: String(p.name || '').slice(0, 80), firstName: p.firstName || '', lastName: p.lastName || '', team: p.team || '', corporation: p.corporation || '',
    lang: p.lang || a.lang || '', status: ['active', 'pending', 'suspended', 'rejected'].includes(p.status) ? p.status : 'suspended', ...keep, pw: null, peerAt: now(), updatedAt: now() });
  if (p.company) a.company = p.company; else delete a.company;
  if (p.mustChange) a.mustChange = true; else delete a.mustChange;
  delete a.profileOpen;
  saveA();
  return a;
}
/** 운영에서 지워진 계정 → staging 사본은 중지 (세션도 끝) */
async function peerGone(id) { await load(); const a = byId(id); if (!a || a.status === 'suspended') return; a.status = 'suspended'; a.peerAt = now(); saveA(); endSessions(a.id); logEvent('peer_gone', 'system', a.id, {}); }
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
/** 본인 비밀번호 바꾸기. needCode: 메일로 받은 6자리 코드도 맞아야 한다 (임시 비밀번호로 처음 들어온 때는 빼고 — 관리자가 준 비밀번호라) */
async function changePassword(a, current, next, { code, needCode } = {}) {
  if (!(await checkPw(current, a.pw))) return { error: 'bad_password', status: 400 };
  const pp = pwProblem(next, a.email); if (pp) return { error: pp };
  if (String(current) === String(next)) return { error: 'password_same' };
  if (needCode) { const v = await useCode(a.email, code, 'password'); if (v.error) return v; }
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

// ── 프로필 사진 (2026-12-02 피드백): 브라우저가 256×256 으로 잘라 보낸 작은 그림만 (JPEG · PNG · WebP · 300KB 까지).
//   AUTH_DIR/avatars/<id>.<ext> + 버킷 auth/avatars/… — 내용이 정말 그 형식인지 첫 바이트로 확인한다
const AV_MAX = 300 * 1024;
const AV_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
const avPath = (id, type) => fp(path.join('avatars', `${id}.${AV_TYPES[type]}`));
async function setAvatar(a, buf, pick) {
  if (!Buffer.isBuffer(buf) || !buf.length) return { error: 'bad_image' };
  if (buf.length > AV_MAX) return { error: 'image_too_big', status: 413 };
  const type = sniff(buf); if (!type) return { error: 'bad_image' };
  const old = a.avatar;
  fs.mkdirSync(fp('avatars'), { recursive: true }); fs.writeFileSync(avPath(a.id, type), buf);
  await store().putBuffer(`auth/avatars/${a.id}.${AV_TYPES[type]}`, buf, type).catch((e) => console.warn('[auth] 사진 버킷 저장 실패', e.message));
  if (old && old.type !== type) await dropAvatarFile(a.id, old.type);
  const pk = typeof pick === 'string' && /^[a-z]{2,12}\.[a-z]{2,12}\.\d{1,2}$/.test(pick) ? pick : '';   // 캐릭터 · 표정 · 배경 (다음에 열면 이것부터) — 올린 사진 · AI 그림은 없음
  a.avatar = { type, at: now(), size: buf.length, ...(pk ? { pick: pk } : {}) }; a.avatarAsked = true; a.updatedAt = now(); saveA();
  logEvent('avatar_set', a.id, a.id, {});
  return { ok: true };
}
async function dropAvatarFile(id, type) {
  try { fs.unlinkSync(avPath(id, type)); } catch (_) {}
  await store().removeKeys([`auth/avatars/${id}.${AV_TYPES[type]}`]).catch(() => {});
}
async function removeAvatar(a) {
  if (!a.avatar) return { ok: true };
  await dropAvatarFile(a.id, a.avatar.type);
  delete a.avatar; a.updatedAt = now(); saveA();
  logEvent('avatar_remove', a.id, a.id, {});
  return { ok: true };
}
/** 처음 로그인 창에서 [나중에 할게요] — 다시 묻지 않는다 */
function skipAvatar(a) { if (!a.avatarAsked) { a.avatarAsked = true; a.updatedAt = now(); saveA(); logEvent('avatar_skip', a.id, a.id, {}); } return { ok: true }; }
/** → { type, buf } | null (로컬에 없으면 버킷에서) */
async function getAvatar(id) {
  await load();
  const a = byId(id); if (!a || !a.avatar) return null;
  const p = avPath(a.id, a.avatar.type);
  if (!fs.existsSync(p)) { const b = await store().getBuffer(`auth/avatars/${a.id}.${AV_TYPES[a.avatar.type]}`).catch(() => null); if (!b) return null; fs.mkdirSync(fp('avatars'), { recursive: true }); fs.writeFileSync(p, b); }
  return { type: a.avatar.type, buf: fs.readFileSync(p) };
}

const listsView = async () => { await load(); return { teams: orderTeams(listOf('teams', ['active'])), companies: listOf('companies', ['active']) }; };
module.exports = { EMAIL_RE, removeAccount, createJoin, offJoin, listJoins, peekJoin, JOIN_ORGS, JOIN_ROLES, JOIN_MAX_DAYS, peerUpsert, peerGone, peerRole, saveAccounts: () => saveA(), skipAvatar, setAvatar, removeAvatar, getAvatar, onSeeded, load, listsView, normKey, makeCode, useCode, signupTry, signup, invite, tempPassword, setPassword, activeAdmins, change, login, sessionUser, newSession, endSession, endSessions, changePassword, forgot, adminResetLink,
  peekToken, useToken, list, view, byId, byEmail, events, logEvent, pendingCount, pwProblem, adminPwProblem, PW_MIN, normEmail,
  _reset: () => { A = S = T = J = null; loading = null; seeded.length = 0; ipFails.clear(); forgotHits.clear(); codeIp.clear(); signupIp.clear(); }, _hashPw: hashPw, _checkPw: checkPw };
