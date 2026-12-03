/**
 * auth/guard.js — 모든 요청의 역할 · 법인 검사 (2026-12-02). 표는 auth/roles.js.
 *
 * AUTH_MODE (기본 off)
 *   off  — 지금과 똑같이 (막지 않는다. 허브는 시연 로그인). /auth/ 는 쓸 수 있다
 *          계정 관리(/accounts/ 화면 · 계정 API)는 어느 모드에서나 활성 관리자만 — 화면은 로그인 전이면 /clia/ 로, 관리자가 아니면 /auth/?denied= 로 (2026-12-02)
 *   soft — 로그인은 되고, 막혔을 요청을 막지 않고 기록만 ([auth] would-block …)
 *   on   — 실제로 막는다: API 는 401 (로그인 필요) · 403 (권한 · 법인 밖) JSON, 화면은 로그인(/clia/) · 권한 없음(/auth/?denied=) 으로
 * 누구인가 (차례대로)
 *   1) 서버가 자기 API 를 부를 때: 시작할 때 만든 메모리 전용 값 (x-clia-internal) → system (모든 권한 · 저장하지 않는다)
 *   2) Authorization: Bearer CLIA_API_TOKEN · x-export-token: EXPORT_TOKEN (th-batch 등 다른 서비스) → AUTH_API_TOKEN_ROLE (기본 operator) · 모든 법인
 *   3) 세션 쿠키 clia_sid (HttpOnly · Secure · SameSite=Lax) → 계정. 다른 사이트(Origin 이 다름)에서 온 쓰기 요청은 쿠키를 보지 않는다
 * 법인: 역할이 all 이 아니면 계정의 담당 법인(corps) 안의 것만. 법인을 알 수 없는 요청은 권한만 본다.
 */
const crypto = require('crypto');
const roles = require('./roles');
const store = require('./store');

const INTERNAL = crypto.randomBytes(24).toString('hex');   // 시작할 때마다 새로 — 메모리에만
const mode = () => (['soft', 'on'].includes(String(process.env.AUTH_MODE || '').toLowerCase()) ? String(process.env.AUTH_MODE).toLowerCase() : 'off');
const COOKIE = 'clia_sid';
const tokenRole = () => roles.roleOf(process.env.AUTH_API_TOKEN_ROLE) || 'editor';   // 예전 이름(operator)도 editor 로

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
/** 요청한 사람 → { kind: system|token|user, id, name, role, duties, corps, all, account? } | null */
function identify(req) {
  if (safeEq(req.get('x-clia-internal') || '', INTERNAL)) return { kind: 'system', id: 'system', name: 'system', role: 'admin', corps: [], all: true };
  const api = (process.env.CLIA_API_TOKEN || '').trim(), exp = (process.env.EXPORT_TOKEN || '').trim();
  if ((api && safeEq(req.get('authorization') || '', `Bearer ${api}`)) || (exp && safeEq(req.get('x-export-token') || '', exp))) {
    const r = tokenRole(); return { kind: 'token', id: 'token:' + r, name: 'API token', role: r, duties: r === 'editor' ? ['request', 'produce'] : [], corps: [], all: true };   // 에디터 토큰 = 제작 · 수정 요청 (승인은 사람만)
  }
  const raw = cookie(req, COOKIE);
  if (!raw || crossSite(req)) return null;
  const a = store.sessionUser(raw);
  if (!a) return null;
  const st = a.status === 'active' && a.mustChange ? 'must_change' : a.status;   // 임시 비밀번호로 들어왔으면 바꾸기 전엔 아무것도 못 한다
  return { kind: 'user', id: a.id, name: a.name, email: a.email, role: st === 'active' ? a.role : null, status: st, corps: a.corps || [], duties: a.duties || [], all: st === 'active' && roles.allCorps(a.role), account: a };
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
  if (!roles.can(who.role, need, who.duties || [])) return { ok: false, status: 403, code: 'forbidden', need };   // 역할 + 담당 (auth/roles.js capsOf)
  // 승인은 사람만 (승인자 기록 = 계정 id · 이름). 2026-12-03 에디터가 승인할 수 있게 되면서 기본 에디터인 API 토큰은 승인에서 뺀다 — AUTH_API_TOKEN_ROLE=admin 일 때만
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
/** 모드와 상관없이 늘 막는 화면: 계정 관리 (/accounts/ · /accounts/mails.html) */
const alwaysGuarded = (req) => (req.method === 'GET' || req.method === 'HEAD') && roles.pageCap(req.path) === 'accounts';
async function middleware(req, res, next) {
  const md = mode(), always = alwaysGuarded(req);
  if (md === 'off' && !always && !req.headers.cookie) return next();
  try { await store.load(); } catch (_) {}
  const who = identify(req);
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
  if (d.status === 401) return res.redirect(302, '/clia/?next=' + encodeURIComponent(req.originalUrl));
  return res.redirect(302, '/auth/?denied=' + encodeURIComponent(d.code) + '&from=' + encodeURIComponent(req.path));
}

/** 서버가 자기 API 를 부를 때 붙이는 머리 (bulk-jobs.js · review.js) */
const internalHeaders = () => ({ 'x-clia-internal': INTERNAL });
/** 기록에 남길 사람: 로그인한 사람이면 계정 id · 계정 이름 */
/** 본인 승인 (2026-12-03 장혁님 결정): 자기가 만든 작업(벌크 작업 createdBy · 제품을 만든 사람)은 승인 못 한다.
 *  creators: 만든 사람 계정 id 목록 (없으면 예전 작업 — 제한 없음). → null(괜찮음) | 'self_approval'(막음) | 'admin_override'(관리자 대리 승인, 기록에 남긴다) */
function selfApproval(req, creators) {
  const u = req && req.user;
  if (!u || u.kind !== 'user' || !(creators || []).filter(Boolean).includes(u.id)) return null;
  return u.role === 'admin' ? 'admin_override' : 'self_approval';
}
const actorOf = (req) => (req && req.user && req.user.kind === 'user' ? { actor: req.user.id, by: req.user.name } : req && req.user && req.user.kind === 'system' ? { actor: 'system' } : {});

module.exports = { middleware, decide, identify, mode, internalHeaders, actorOf, selfApproval, COOKIE, corpsOf, lgCountry, _blocked: blocked };
