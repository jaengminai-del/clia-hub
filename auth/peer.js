/**
 * auth/peer.js — 계정 원본은 하나 (2026-12-04): 운영이 원본, staging 은 로그인 확인을 운영에 맡긴다
 *
 * 운영 (원본): AUTH_PEER_SECRET 만 — 서명된 서버 요청 두 개만 받는다 (그 밖에는 바뀌는 것이 없다)
 *   POST /api/v1/auth/peer/login   { email, password, ip }  → { account }  비밀번호 확인 (잠금 · IP 제한은 운영 규칙 그대로) · 운영 세션은 만들지 않는다
 *   POST /api/v1/auth/peer/account { id }                   → { account }  상태 · 역할 다시 읽기 (중지 · 삭제가 staging 에 반영되게)
 * staging (사본): AUTH_PEER_URL (운영 주소) + 같은 AUTH_PEER_SECRET
 *   로그인 → 운영에 확인 → 계정 사본(비밀번호 없음)을 만들거나 고치고 세션은 staging 에서 만든다
 *   가입 · 비밀번호(바꾸기 · 잊음 · 재설정) · 초대 · 계정 만들기 · 승인 · 중지는 운영 어드민에서 (staging 은 409 peer_managed)
 *   staging 에서 역할 · 법인을 바꾸면 staging 에만 남는다 (localRole) — 운영 계정은 건드리지 않는다
 *   운영이 내려가 있으면: 새 로그인만 안 된다 (503 peer_unavailable). 이미 로그인한 세션은 마지막으로 읽은 상태로 계속
 * 서명: x-clia-peer: t=<ms>,s=<hex HMAC-SHA256(secret, t + '.' + JSON 본문)> · 5분 안 · 비밀값은 32자 이상일 때만 켜진다
 */
const crypto = require('crypto');

const SECRET = () => String(process.env.AUTH_PEER_SECRET || '').trim();
const BASE = () => String(process.env.AUTH_PEER_URL || '').trim().replace(/\/+$/, '');
const keyOk = () => SECRET().length >= 32;
/** staging: 로그인을 운영에 맡긴다 */
const client = () => !!BASE() && keyOk();
/** 운영: 서명된 요청을 받는다 */
const server = () => !BASE() && keyOk();
const SKEW = 5 * 60 * 1000, REFRESH_MS = Math.max(1000, Number(process.env.AUTH_PEER_REFRESH_MS) || 10 * 60 * 1000);   // 상태 다시 읽기 (기본 10분 — 바꾸는 것은 테스트만)

const sign = (t, body) => crypto.createHmac('sha256', SECRET()).update(t + '.' + body).digest('hex');
function verify(req) {
  const m = /^t=(\d{10,16}),s=([0-9a-f]{64})$/.exec(String(req.get('x-clia-peer') || ''));
  if (!m || Math.abs(Date.now() - Number(m[1])) > SKEW) return false;
  const want = Buffer.from(sign(m[1], JSON.stringify(req.body || {}))), got = Buffer.from(m[2]);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
async function call(p, body) {
  const b = JSON.stringify(body), t = String(Date.now());
  const r = await fetch(BASE() + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-clia-peer': `t=${t},s=${sign(t, b)}` }, body: b, signal: AbortSignal.timeout(8000) });
  return { status: r.status, d: await r.json().catch(() => ({})) };
}
/** 운영 → staging 으로 보내는 계정 (비밀번호 · 잠금 · 토큰 없이) */
const view = (a) => ({ id: a.id, email: a.email, name: a.name || '', firstName: a.firstName || '', lastName: a.lastName || '', team: a.team || '', corporation: a.corporation || '',
  ...(a.company ? { company: a.company } : {}), lang: a.lang || '', role: a.role || null, ...(a.role === 'editor' && a.approver ? { approver: true } : {}), corps: a.corps || [], status: a.status, mustChange: !!a.mustChange });

module.exports = { client, server, verify, call, view, base: BASE, REFRESH_MS };
