/**
 * mail-send.js — CLIA 메일을 보내는 한 곳 (2026-12-16)
 *
 * 모든 메일(벌크 완료 · 담당자 알림 · 공유 링크 · 계정 안내 · 어드민 제품 등록)은 sendMail() 하나를 거친다.
 *   sendMail({ from?, to, cc?, subject, html, text, attachments?, reply_to? }, { ms? }) → { transport, id? }
 *   attachments 는 지금까지의 Resend 모양 그대로: { filename, content(base64), content_type?, content_id? }
 *     — content_id 가 있으면 본문의 src="cid:…" 로 보이는 붙인 그림(로고). SMTP 에서도 cid 로 같게 붙인다.
 *
 * 보내는 방식 (transport()):
 *   MAIL_TRANSPORT=smtp | resend 이면 그것으로 강제.
 *   아니면 SMTP_HOST · SMTP_USER · SMTP_PASS 가 모두 있으면 SMTP, 없으면 지금처럼 Resend (RESEND_API_KEY + CLIA_MAIL_FROM).
 *   → 되돌리기: SMTP_* 환경 변수를 지우면(또는 MAIL_TRANSPORT=resend) Resend 로.
 *
 * SMTP (Microsoft 365 등): 포트 SMTP_PORT(기본 587) · STARTTLS 필수(requireTLS) · 아이디 · 비밀번호 로그인.
 *   보내는 주소는 SMTP_FROM, 없으면 SMTP_USER. M365 는 보내는 주소가 로그인한 메일함 주소(또는 그 별칭 · Send As 권한이 있는 주소)와
 *   다르면 거절한다(554 5.2.252 SendAsDenied) — CLIA_MAIL_FROM(lge-d2c.com) 을 SMTP 에 그대로 쓰지 않는 까닭.
 *   제한 시간: 연결 15초 · 전체 30초 — 요청이 매달리지 않게.
 *
 * 안전: 아이디 · 비밀번호는 환경 변수에서만 읽는다. 로그 · 오류에는 실패 종류(kind)만 — 서버 응답 원문이나 계정은 적지 않는다.
 *   받는 주소는 앞 3글자 + 도메인.
 */
const SMTP_CONNECT_MS = 15000;
const SMTP_TOTAL_MS = 30000;

const env = (k) => String(process.env[k] || '').trim();
const smtpReady = () => !!(env('SMTP_HOST') && env('SMTP_USER') && process.env.SMTP_PASS);
const resendReady = () => !!(env('RESEND_API_KEY') && env('CLIA_MAIL_FROM'));
function transport() {
  const forced = env('MAIL_TRANSPORT').toLowerCase();
  if (forced === 'smtp' || forced === 'resend') return forced;
  return smtpReady() ? 'smtp' : 'resend';
}
const ready = () => (transport() === 'smtp' ? smtpReady() : resendReady());
const fromAddr = () => (transport() === 'smtp' ? env('SMTP_FROM') || env('SMTP_USER') : env('CLIA_MAIL_FROM'));
const maskMail = (e) => { const [u, d] = String(e || '').split('@'); return `${(u || '').slice(0, 3)}***@${d || ''}`; };

// SMTP 실패를 짧은 종류로 (응답 원문은 남기지 않는다)
function classify(e) {
  const s = `${(e && e.code) || ''} ${(e && e.responseCode) || ''} ${(e && e.response) || ''} ${(e && e.message) || ''}`;
  if (/AADSTS\d+/.test(s)) return 'aadsts';                                    // 2단계 인증 · 접속 위치(조건부 액세스) 등 Entra 로그인 거부
  if (/SmtpClientAuthentication is disabled/i.test(s)) return 'smtp_disabled';   // 메일함 · 테넌트의 SMTP AUTH 꺼짐 (코드가 5.7.139 여도)
  if (/\b5\.7\.(30|139)\b/.test(s) || /basic auth(entication)? is (disabled|not supported)/i.test(s)) return 'basic_auth_blocked';   // 기본 인증 막힘
  // 5.7.3: M365 는 SMTP AUTH 꺼짐에 주로 쓰지만 비밀번호가 틀려도 같은 코드를 줄 때가 있다 — 둘 다 이 종류로 보고, 비밀번호를 먼저 확인
  if (/\b5\.7\.3\b/.test(s)) return 'smtp_disabled';
  if (/\b5\.2\.252\b|SendAsDenied/i.test(s)) return 'from_rejected';          // 보내는 주소가 로그인 메일함과 다름
  if (/timeout|timed out|ETIMEDOUT|ETIME\b/i.test(s)) return 'timeout';
  if ((e && e.code) === 'EAUTH' || /\b535\b/.test(s)) return 'auth_rejected';   // 아이디 · 비밀번호 거부
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNECTION|ESOCKET|ECONNRESET/.test(s)) return 'connect_failed';
  return 'smtp_error';
}

// 테스트에서 가짜 전송으로 바꾼다 (실제 네트워크 없이)
let makeTransport = (opts) => require('nodemailer').createTransport(opts);
let cached = null, cachedKey = '';
function smtpTransport() {
  const port = Number(env('SMTP_PORT')) || 587;
  const key = `${env('SMTP_HOST')}|${port}|${env('SMTP_USER')}|${process.env.SMTP_PASS}`;
  if (cached && cachedKey === key) return cached;
  cached = makeTransport({
    host: env('SMTP_HOST'), port, secure: port === 465, requireTLS: port !== 465,
    auth: { user: env('SMTP_USER'), pass: process.env.SMTP_PASS },
    connectionTimeout: SMTP_CONNECT_MS, greetingTimeout: SMTP_CONNECT_MS, socketTimeout: SMTP_TOTAL_MS,
    tls: { minVersion: 'TLSv1.2' },
  });
  cachedKey = key;
  return cached;
}

async function sendSmtp(msg) {
  const list = (v) => (v == null ? undefined : [].concat(v).filter(Boolean));
  const mail = {
    from: fromAddr(), to: list(msg.to), cc: list(msg.cc), replyTo: msg.reply_to || msg.replyTo || undefined,
    subject: msg.subject, html: msg.html, text: msg.text,
    attachments: (msg.attachments || []).map((a) => ({
      filename: a.filename, content: Buffer.isBuffer(a.content) ? a.content : Buffer.from(String(a.content || ''), 'base64'),
      ...(a.content_type ? { contentType: a.content_type } : {}), ...(a.content_id ? { cid: a.content_id } : {}),
    })),
  };
  let timer;
  try {
    const r = await Promise.race([
      smtpTransport().sendMail(mail),
      new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), SMTP_TOTAL_MS); }),
    ]);
    return { transport: 'smtp', id: r && r.messageId ? String(r.messageId).slice(0, 200) : undefined };
  } catch (e) {
    const kind = classify(e);
    if (kind === 'timeout' || kind === 'connect_failed') { cached = null; }   // 다음 번엔 새 연결
    console.warn(`[mail] smtp failed ${kind} to=${list(msg.to).map(maskMail).join(',')}`);
    throw Object.assign(new Error(`mail SMTP ${kind}`), { code: kind, transport: 'smtp' });
  } finally { clearTimeout(timer); }
}

// Resend — 지금까지와 같은 요청 (opts.key 가 있으면 그 키로: 예전 호출 모양 그대로)
async function sendResend(msg, { ms = 30000, key } = {}) {
  key = key || env('RESEND_API_KEY');
  const from = msg.from || env('CLIA_MAIL_FROM');
  if (!key || !from) throw Object.assign(new Error('mail is not set up'), { code: 'no_mail' });
  const { from: _f, ...rest } = msg;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, ...rest }), signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw Object.assign(new Error(`mail HTTP ${r.status}`), { code: `http_${r.status}`, transport: 'resend' });
  const j = await r.json().catch(() => ({}));   // { id } — Resend 의 메일 id (기록용)
  return { ...j, transport: 'resend' };
}

/** 한 통 보내기. 실패하면 { code, transport } 가 붙은 Error. */
async function sendMail(msg, opts = {}) {
  if (opts.key) return sendResend(msg, opts);   // 키를 직접 준 예전 호출 — Resend
  if (transport() === 'smtp') {
    if (!smtpReady()) throw Object.assign(new Error('mail is not set up'), { code: 'no_mail', transport: 'smtp' });
    return sendSmtp(msg);
  }
  return sendResend(msg, opts);
}

module.exports = { sendMail, transport, ready, fromAddr, classify, maskMail, SMTP_CONNECT_MS, SMTP_TOTAL_MS,
  _setTransport: (fn) => { makeTransport = fn || ((o) => require('nodemailer').createTransport(o)); cached = null; cachedKey = ''; } };
