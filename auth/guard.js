/**
 * auth/guard.js — 모든 요청의 역할 · 법인 검사 (2026-12-02). 표는 auth/roles.js.
 *
 * ACCOUNTS (기본 off — 2026-12-03, 운영 잠시 원복) — 계정 기능 전체 스위치. on 일 때만 아래 AUTH_MODE 가 뜻이 있다.
 *   off: 허브는 예전 시연 로그인 (#144 이전), 권한 검사 없음 (AUTH_MODE 무시), 계정 파일을 읽지도 쓰지도 않고 계정 메일도 없다.
 *        /auth/ · /accounts/ 화면 → /clia/ 로 (이미 나간 초대 링크가 깨진 화면이 되지 않게). /api/v1/auth/me → { mode:'off', user:null, accounts:false },
 *        나머지 /api/v1/auth/* · /api/v1/accounts* → 404 { error:'accounts_off' }. 버킷의 계정 파일은 그대로라 다시 켜면 기존 계정이 그대로 살아난다.
 *   on : 아래 AUTH_MODE 대로 (2026-12-03 main 과 같다)
 * ADMIN_CONSOLE (기본 off — 2026-12-04) — ACCOUNTS off 여도 어드민(/admin/)만 진짜 로그인으로 연다. 허브는 그대로 시연 로그인 · 권한 검사 없음.
 *   열리는 것 (AUTH_MODE=on 처럼 실제로 막는다 — 활성 관리자만): /admin/… · /auth/ (로그인 · 비밀번호 재설정 · 초대 수락 화면) · 예전 /accounts/ 주소
 *     · /api/v1/admin/* · /api/v1/accounts* · /api/v1/auth/ 의 me · login · logout · password(/code) · forgot · reset · lists · avatar(/…)
 *   가입(/api/v1/auth/signup…)은 닫힌다 (초대제). 그 밖의 경로는 ACCOUNTS off 와 똑같다 — 요청한 사람을 읽지도 않는다.
 *   /api/v1/auth/me 는 accounts:false 그대로라 허브(clia/clia-auth.js)는 시연 로그인 — 어드민 · /auth/ 화면은 user 를 본다.
 *   로그인 전에 /admin/ 화면을 열면 허브가 아니라 /auth/?view=login&next=… 로.
 *   ACCOUNTS on 이면 이 스위치는 뜻이 없다 (어드민은 원래 열려 있다).
 * AUTH_MODE (기본 off)
 *   off  — 지금과 똑같이 (막지 않는다. 허브는 시연 로그인). /auth/ 는 쓸 수 있다
 *          계정 관리(/accounts/ 화면 · 계정 API)는 어느 모드에서나 활성 관리자만 — 화면은 로그인 전이면 /clia/ 로, 관리자가 아니면 /auth/?denied= 로 (2026-12-02)
 *   soft — 로그인은 되고, 막혔을 요청을 막지 않고 기록만 ([auth] would-block …)
 *   on   — 실제로 막는다: API 는 401 (로그인 필요) · 403 (권한 · 법인 밖) JSON, 화면은 로그인(/clia/) · 권한 없음(/auth/?denied=) 으로
 * 누구인가 (차례대로)
 *   1) 서버가 자기 API 를 부를 때: 시작할 때 만든 메모리 전용 값 (x-clia-internal) → system (모든 권한 · 저장하지 않는다)
 *   2) Authorization: Bearer CLIA_API_TOKEN · x-export-token: EXPORT_TOKEN (th-batch 등 다른 서비스) → AUTH_API_TOKEN_ROLE (기본 operator) · 모든 법인
 *      Authorization: Bearer COMPETITORS_UPLOAD_TOKEN → /api/v1/admin/competitors… 에서만 관리자 (경쟁사 캡처 루틴, admin-competitors.js)
 *   3) 세션 쿠키 clia_sid (HttpOnly · Secure · SameSite=Lax) → 계정. 다른 사이트(Origin 이 다름)에서 온 쓰기 요청은 쿠키를 보지 않는다
 * 법인: 역할이 all 이 아니면 계정의 담당 법인(corps) 안의 것만. 법인을 알 수 없는 요청은 권한만 본다.
 */
const crypto = require('crypto');
const roles = require('./roles');
const store = require('./store');
const peer = require('./peer');

const INTERNAL = crypto.randomBytes(24).toString('hex');   // 시작할 때마다 새로 — 메모리에만
// 이 서버가 띄운 파이썬(슬라이스 그리기 · 크롤)이 이 서버의 API(이미지 사본 · lg-fetch · 이미지 중계)를 부를 때도 같은 머리를 붙이게 (2026-12-07).
//   없으면 AUTH_MODE=on 에서 그 요청이 401 로 막혀 슬라이스의 lg.com 이미지가 전부 빈칸이 된다 (staging TikTok TH 22개 → 'Missing lg.com image')
process.env.CLIA_INTERNAL = INTERNAL;
const accounts = () => /^(on|1|true|yes)$/i.test(String(process.env.ACCOUNTS || '').trim());
const adminConsole = () => !accounts() && /^(on|1|true|yes)$/i.test(String(process.env.ADMIN_CONSOLE || '').trim());   // 허브 계정은 끄고 어드민만
const mode = () => (!accounts() ? 'off' : ['soft', 'on'].includes(String(process.env.AUTH_MODE || '').toLowerCase()) ? String(process.env.AUTH_MODE).toLowerCase() : 'off');
const COOKIE = 'clia_sid';
const tokenRole = () => roles.roleOf(process.env.AUTH_API_TOKEN_ROLE) || 'editor';   // 기본 에디터 (제작 · 수정 요청). 예전 이름(operator)도 editor 로

function cookie(req, name) {
  const h = req.headers.cookie || '';
  for (const part of h.split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim()); }
  return '';
}
const safeEq = (a, b) => !!a && !!b && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const crossSite = (req) => {
  const o = req.headers.origin; if (!o || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return false;
  try { return new URL(o).host !== req.headers.host; } catch (_) { return true; }
};
/** 요청한 사람 → { kind: system|token|user, id, name, role, corps, all, account? } | null */
function identify(req) {
  if (safeEq(req.get('x-clia-internal') || '', INTERNAL)) return { kind: 'system', id: 'system', name: 'system', role: 'admin', corps: [], all: true };
  const api = (process.env.CLIA_API_TOKEN || '').trim(), exp = (process.env.EXPORT_TOKEN || '').trim();
  if ((api && safeEq(req.get('authorization') || '', `Bearer ${api}`)) || (exp && safeEq(req.get('x-export-token') || '', exp))) {
    const r = tokenRole(); return { kind: 'token', id: 'token:' + r, name: 'API token', role: r, corps: [], all: true };
  }
  // 경쟁사 콘텐츠 업로드 토큰 (2026-12-10, admin-competitors.js): Bearer COMPETITORS_UPLOAD_TOKEN — /api/v1/admin/competitors… 에서만 통한다 (다른 어드민 API 는 안 됨)
  const comp = require('../admin-competitors');
  if (comp.PATH_RE.test(req.path || '') && comp.tokenOk(req)) return { kind: 'token', id: 'token:competitors', name: 'Competitors upload token', role: 'admin', corps: [], all: true };
  const raw = cookie(req, COOKIE);
  if (!raw || crossSite(req)) return null;
  const a = store.sessionUser(raw);
  if (!a || (peer.client() && !a.peerId)) return null;   // staging 이 운영 계정을 쓰면 (auth/peer.js) 운영 계정의 사본만
  const st = a.status === 'active' && a.mustChange ? 'must_change' : a.status;   // 임시 비밀번호로 들어왔으면 바꾸기 전엔 아무것도 못 한다
  return { kind: 'user', id: a.id, name: a.name, email: a.email, role: st === 'active' ? a.role : null, status: st, corps: a.corps || [], all: st === 'active' && roles.allCorps(a.role), account: a };
}

// ── 법인 찾기 ──
const lgCountry = (u) => { const m = /lg\.com\/([a-z]{2})(?:[/?#]|$)/i.exec(String(u || '')); return m ? m[1].toLowerCase() : null; };
function slugCountry(slug) {
  try {
    const cr = require('../crawler-routes'), s = String(slug || '').split('/').pop();
    const p = require('../bulk-catalog').productIndex().products[s] || cr.productSummary(s);
    return p ? (p.country || lgCountry(p.url)) : null;
  } catch (_) { return null; }
}
async function jobCountry(id) {
  try { const bj = require('../bulk-jobs'); const j = await bj.getJob(id); return j ? (bj.countryOf(j) || null) : null; } catch (_) { return null; }
}
/** 이 요청이 닿는 법인들 → [법인…] (모르면 []) · 'missing' (꼭 있어야 하는데 없음) */
async function corpsOf(req, kind, params) {
  const q = req.query || {}, b = req.body || {};
  const one = (x) => (x ? [String(x).toLowerCase()] : []);
  switch (kind) {
    case 'job': return one(await jobCountry(params.job));
    case 'slug': return one(slugCountry(params.slug));
    case 'q': return one(q.country || q.corp);
    case 'qreq': return q.country || q.corp ? one(q.country || q.corp) : 'missing';
    case 'url': return one(lgCountry(b.url || q.url || b.lgUrl || q.lgUrl));
    case 'body': return one(b.country || q.country || lgCountry(b.url) || (b.slug ? slugCountry(b.slug) : null));
    case 'slugs': {
      const s = Array.isArray(b.slugs) ? b.slugs : String(q.slugs || '').split(',').filter(Boolean);
      if (q.url) return one(lgCountry(q.url));
      return [...new Set(s.slice(0, 2000).map(slugCountry).filter(Boolean))];
    }
    case 'events': return q.job ? one(await jobCountry(q.job)) : q.slug ? one(slugCountry(q.slug)) : [];
    default: return [];
  }
}

/** 결정 → { ok } | { ok: false, status, code, need } */
async function decide(req, who) {
  const path = req.path, method = req.method;
  const m = roles.match(method, path);
  let need, corp = null, params = {};
  if (m) { need = typeof m.cap === 'function' ? m.cap(req) : m.cap; corp = m.corp; params = m.params; }
  else if (/^\/api\//.test(path)) need = 'accounts';   // 표에 없는 API 는 관리자만 (닫힌 쪽)
  else if (method === 'GET' || method === 'HEAD') need = roles.pageCap(path);
  else need = 'accounts';
  if (need === 'public') return { ok: true, need };
  if (!who) return { ok: false, status: 401, code: 'login_required', need };
  if (who.kind === 'user' && who.status !== 'active') return { ok: false, status: 403, code: who.status === 'must_change' ? 'password_change_required' : 'pending', need };
  if (need === 'admin-only') return who.role === 'admin' ? { ok: true, need } : { ok: false, status: 403, code: 'forbidden', need };
  if (!roles.can(who.role, need)) return { ok: false, status: 403, code: 'forbidden', need };
  // 승인은 사람만 (승인자 기록 = 계정 id · 이름). API 토큰은 AUTH_API_TOKEN_ROLE=admin 일 때만 (manager 여도 못 한다)
  if (who.kind === 'token' && need === 'review.approve' && who.role !== 'admin') return { ok: false, status: 403, code: 'forbidden', need };
  if (corp === 'list') { req.authCorps = who.all ? null : who.corps.slice(); return { ok: true, need }; }
  if (corp && !who.all) {
    const cs = await corpsOf(req, corp, params);
    if (cs === 'missing') return { ok: false, status: 403, code: 'corp_required', need };
    const out = cs.filter((c) => !who.corps.includes(c));
    if (out.length) return { ok: false, status: 403, code: 'corp_forbidden', need, corps: out };
  }
  return { ok: true, need };
}

const blocked = new Map();   // soft: 막혔을 요청 수 (경로 · 이유)
/** 모드와 상관없이 늘 막는 화면: 어드민 (/admin/ — 계정 관리 · 계정 메일 등, 2026-12-03) */
const alwaysGuarded = (req) => (req.method === 'GET' || req.method === 'HEAD') && roles.pageCap(req.path) === 'accounts';
/** ACCOUNTS off: 계정 화면 · API 를 닫는다 (권한 검사 · 계정 파일 · 계정 메일 없음). 요청 티켓(/requests/ · /api/v1/requests*, 2026-12-03)도 계정이 있어야 해서 같이 닫는다. 어드민(/admin/ · /api/v1/admin*, 2026-12-03)도 */
const ACC_PAGE = /^\/(auth|accounts|requests|campaign|admin)(\/|\/[^/]+\.html|\/[\w-]+\/?|\/[\w-]+\/[^/]+\.html)?$/, ACC_DIR = /^\/(auth|accounts|requests|campaign|admin|obs)\//, ACC_API = /^\/api\/v1\/(auth|accounts|requests|campaigns|admin)(\/|$)/;
function accountsOff(req, res, next) {
  if (ACC_API.test(req.path)) {
    res.set('Cache-Control', 'no-store');
    if (req.path === '/api/v1/auth/me' && req.method === 'GET') return res.json({ mode: 'off', user: null, accounts: false });
    return res.status(404).json({ error: 'accounts_off', code: 'accounts_off' });
  }
  if (ACC_PAGE.test(req.path) && (req.method === 'GET' || req.method === 'HEAD')) return res.redirect(302, '/clia/');   // 화면 (폴더 · .html) → 허브
  if (ACC_PAGE.test(req.path) || ACC_DIR.test(req.path)) return res.sendStatus(404);   // 그 밖의 파일은 지금처럼 404 (#156)
  return next();
}
// ADMIN_CONSOLE: 이 경로들만 계정으로 (나머지는 ACCOUNTS off 그대로)
const CON_PAGE = /^\/(admin|auth|accounts)(\/|$)/, CON_API = /^\/api\/v1\/(admin|accounts)(\/|$)/;
const CON_AUTH = /^\/api\/v1\/auth\/(me|login|logout|password|password\/code|forgot|reset|lists|avatar|avatar\/[\w.-]+|peer\/login|peer\/account)$/;   // peer: staging 이 맡긴 로그인 (auth/peer.js)
const consolePath = (p) => CON_PAGE.test(p) || CON_API.test(p) || CON_AUTH.test(p);
/** staging: 운영 계정 상태를 10분마다 다시 읽는다 (중지 · 역할 변경 · 삭제가 반영되게). 운영이 안 되면 마지막 상태로 */
async function peerRefresh(a) {
  try {
    const p = await peer.call('/api/v1/auth/peer/account', { id: a.peerId });
    if (p.status === 200 && p.d.account) await store.peerUpsert(p.d.account);
    else if (p.status === 404 && p.d.code === 'not_found') await store.peerGone(a.id);
    else a.peerAt = Date.now() - peer.REFRESH_MS + 60e3;   // 1분 뒤 다시
  } catch (_) { a.peerAt = Date.now() - peer.REFRESH_MS + 60e3; }
}
async function middleware(req, res, next) {
  if (adminConsole()) return consolePath(req.path) ? check(req, res, next, 'on') : accountsOff(req, res, next);
  if (!accounts()) return accountsOff(req, res, next);
  return check(req, res, next, mode());
}
async function check(req, res, next, md) {
  const always = alwaysGuarded(req);
  if (md === 'off' && !always && !req.headers.cookie) return next();
  try { await store.load(); } catch (_) {}
  let who = identify(req);
  if (who && who.kind === 'user' && peer.client() && Date.now() - (who.account.peerAt || 0) > peer.REFRESH_MS) { await peerRefresh(who.account); who = identify(req); }
  if (who) req.user = who;
  if (md === 'off' && !always) return next();
  const d = await decide(req, who);
  if (d.ok) return next();
  if (md === 'soft' && !always) {
    const k = `${req.method} ${req.path} ${d.code}`;
    blocked.set(k, (blocked.get(k) || 0) + 1);
    if (blocked.size > 2000) blocked.clear();
    console.warn(`[auth] would-block ${d.status} ${d.code} ${req.method} ${req.path} who=${who ? who.id + '/' + (who.role || who.status) : '-'} need=${d.need}`);
    return next();
  }
  res.set('Cache-Control', 'no-store');
  if (/^\/api\//.test(req.path) || req.method !== 'GET' || !req.accepts('html')) return res.status(d.status).json({ error: d.code, code: d.code, need: d.need, ...(d.corps ? { corps: d.corps } : {}) });
  if (d.status === 401) return res.redirect(302, (adminConsole() ? '/auth/?view=login&next=' : '/clia/?next=') + encodeURIComponent(req.originalUrl));   // 어드민만 켠 때는 허브(시연)가 아니라 계정 로그인
  return res.redirect(302, '/auth/?denied=' + encodeURIComponent(d.code) + '&from=' + encodeURIComponent(req.path));
}

/** 서버가 자기 API 를 부를 때 붙이는 머리 (bulk-jobs.js · review.js) */
const internalHeaders = () => ({ 'x-clia-internal': INTERNAL });
/** 본인 승인 (2026-12-03 장혁님 결정): 자기가 만든 작업(벌크 작업 createdBy · 제품을 만든 사람)을 승인하는지.
 *  매니저는 해도 된다 (요청 · 제작이 한 사람뿐인 작은 법인) — 기록에 self:true. 관리자는 via admin_override + self:true.
 *  creators: 만든 사람 계정 id 목록 (없으면 예전 작업 — 해당 없음).
 *  → null(본인 것 아님) | 'self'(매니저 본인 승인) | 'admin_override'(관리자) | 'self_approval'(승인 권한이 없는 사람 — 막음, 보통은 그 전에 403) */
function selfApproval(req, creators) {
  const u = req && req.user;
  if (!u || u.kind !== 'user' || !(creators || []).filter(Boolean).includes(u.id)) return null;
  return u.role === 'admin' ? 'admin_override' : roles.can(u.role, 'review.approve') ? 'self' : 'self_approval';
}
/** 기록에 남길 사람: 로그인한 사람이면 계정 id · 계정 이름 */
const actorOf = (req) => (req && req.user && req.user.kind === 'user' ? { actor: req.user.id, by: req.user.name, org: roles.orgLabel(req.user.account) } : req && req.user && req.user.kind === 'system' ? { actor: 'system' } : {});

/** 승인된 행을 되돌리려는데(undo) 승인 권한이 없나 (2026-12-23). 계정이 꺼졌거나 로그인하지 않았으면 다른 검사에 맡긴다 */
function undoDenied(req, j, rows, action) {
  const u = req.user;
  if (action !== 'undo' || !u || !u.role || roles.can(u.role, 'review.approve')) return false;
  const pick = new Set(rows);
  return (j.items || []).some((x) => pick.has(x.row) && x.check === 'ok');
}
module.exports = { undoDenied, middleware, decide, identify, mode, accounts, adminConsole, internalHeaders, actorOf, selfApproval, COOKIE, corpsOf, lgCountry, _blocked: blocked };
