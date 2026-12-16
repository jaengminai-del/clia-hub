/**
 * mail-send.js — CLIA 메일을 보내는 한 곳 (2026-12-16, 장혁님: CLIA 메일은 clia@lge.com 으로만)
 *
 * 모든 메일(벌크 완료 · 담당자 알림 · 공유 링크 · 계정 안내 · 어드민 제품 등록)은 sendMail() 하나를 거친다.
 *   sendMail({ to, cc?, subject, html, text, attachments?, reply_to? }) → { transport: 'smtp', id? }
 *   attachments 는 지금까지의 모양 그대로: { filename, content(base64), content_type?, content_id? }
 *     — content_id 가 있으면 본문의 src="cid:…" 로 보이는 붙인 그림(로고). SMTP 에서도 cid 로 붙인다.
 *
 * 보내는 방식은 SMTP 하나 (LG 메일 Microsoft 365: SMTP_HOST=smtp.office365.com · 587 STARTTLS 필수 · 아이디 · 비밀번호 로그인).
 *   SMTP_HOST · SMTP_USER · SMTP_PASS 가 없거나 SMTP 가 실패하면 메일은 「안 나감」 — 다른 길(Resend 등)로 대신 보내지 않는다.
 *   실패는 code(짧은 종류)가 붙은 Error 로 돌려주고 로그에도 그 종류만 남긴다.
 *
 * 보내는 주소는 항상 로그인한 메일함 주소(SMTP_USER = clia@lge.com), 표시 이름 「CLIA Content Hub」.
 *   M365 는 보내는 주소가 로그인한 메일함과 다르면 거절한다(554 5.2.252 SendAsDenied). 그래서 SMTP_FROM 은 받지 않는다
 *   (있으면 무시 — 다르면 시작할 때 경고). 호출하는 쪽이 from 을 줘도 무시한다.
 *
 * 제한 시간: 연결 15초 · 전체 30초 — 요청이 매달리지 않게.
 * 안전: 아이디 · 비밀번호는 환경 변수에서만 읽는다. 로그 · 오류에는 실패 종류만 — 서버 응답 원문이나 비밀번호는 적지 않는다.
 *   받는 주소는 앞 3글자 + 도메인.
 */
const SMTP_CONNECT_MS = 15000;
const SMTP_TOTAL_MS = 30000;
const FROM_NAME = 'CLIA Content Hub';
const EXPECTED_USER = 'clia@lge.com';

const env = (k) => String(process.env[k] || '').trim();
const ready = () => !!(env('SMTP_HOST') && env('SMTP_USER') && process.env.SMTP_PASS);
const transport = () => 'smtp';
const fromAddr = () => ({ name: FROM_NAME, address: env('SMTP_USER') });
const maskMail = (e) => { const [u, d] = String(e || '').split('@'); return `${(u || '').slice(0, 3)}***@${d || ''}`; };

// 마지막 실패 (관리자 mail-test 응답에 보여 준다 — 종류 · 시각만)
let lastFailure = null;
const status = () => ({ transport: 'smtp', ready: ready(), ...(lastFailure ? { lastError: lastFailure.kind, lastErrorAt: lastFailure.at } : {}) });

// 시작할 때 한 번: 설정이 빠졌거나 보내는 주소가 다르면 경고 (값은 적지 않는다 — 주소는 가린 모양)
function checkConfig(log = console.warn) {
  const warns = [];
  if (!ready()) warns.push('[mail] SMTP is not set up (SMTP_HOST · SMTP_USER · SMTP_PASS) — CLIA mail will NOT be sent');
  const user = env('SMTP_USER').toLowerCase();
  if (user && user !== EXPECTED_USER) warns.push(`[mail] SMTP_USER is ${maskMail(user)}, expected ${maskMail(EXPECTED_USER)} — mail goes out from the login mailbox`);
  if (env('SMTP_FROM') && env('SMTP_FROM').toLowerCase().replace(/^.*<|>.*$/g, '') !== user) warns.push('[mail] SMTP_FROM is ignored — mail always goes out from SMTP_USER');
  for (const w of warns) log(w);
  return warns;
}

// SMTP 실패를 짧은 종류로 (응답 원문은 남기지 않는다)
function classify(e) {
  if (e && e.code === 'no_smtp') return 'no_smtp';
  const s = `${(e && e.code) || ''} ${(e && e.responseCode) || ''} ${(e && e.response) || ''} ${(e && e.message) || ''}`;
  if (/AADSTS\d+/.test(s)) return 'aadsts';                                    // 2단계 인증 · 접속 위치(조건부 액세스) 등 Entra 로그인 거부
  if (/SmtpClientAuthentication is disabled/i.test(s)) return 'smtp_disabled';   // 메일함 · 테넌트의 SMTP AUTH 꺼짐 (코드가 5.7.139 여도)
  if (/\b5\.7\.(30|139)\b/.test(s) || /basic auth(entication)? is (disabled|not supported)/i.test(s)) return 'basic_auth_blocked';   // 기본 인증 막힘
  // 5.7.3: M365 는 SMTP AUTH 꺼짐에 주로 쓰지만 비밀번호가 틀려도 같은 코드를 줄 때가 있다 — 이 종류로 보고, 비밀번호도 함께 확인
  if (/\b5\.7\.3\b/.test(s)) return 'smtp_disabled';
  if (/\b5\.2\.252\b|SendAsDenied/i.test(s)) return 'from_rejected';          // 보내는 주소가 로그인 메일함과 다름
  if (/timeout|timed out|ETIMEDOUT|ETIME\b/i.test(s)) return 'timeout';
  if ((e && e.code) === 'EAUTH' || /\b535\b/.test(s)) return 'auth_rejected';   // 아이디 · 비밀번호 거부
  if (/\b5\.1\.\d\b|recipient.*rejected|EENVELOPE/i.test(s)) return 'recipient_rejected';
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNECTION|ESOCKET|ECONNRESET/.test(s)) return 'connect_failed';
  return 'smtp_error';
}

// 테스트에서 가짜 전송으로 바꾼다 (실제 네트워크 없이)
const realMake = (opts) => require('nodemailer').createTransport(opts);
let makeTransport = realMake;
let cached = null, cachedKey = '';
const TEST_PORTS = [25, 465, 587, 2525];   // 관리자 mail-test 에서 한 번만 바꿔 볼 수 있는 포트
// 465 는 처음부터 TLS(secure) · 그 밖은 STARTTLS 필수(requireTLS). plain(25 만, 관리자 mail-test 에서만): STARTTLS 가 있으면 쓰고 없으면 그냥
function transportOptions(port, plain) {
  return {
    host: env('SMTP_HOST'), port, secure: port === 465, requireTLS: port !== 465 && !plain,
    auth: { user: env('SMTP_USER'), pass: process.env.SMTP_PASS },
    connectionTimeout: SMTP_CONNECT_MS, greetingTimeout: SMTP_CONNECT_MS, socketTimeout: SMTP_TOTAL_MS,
    tls: { minVersion: 'TLSv1.2' },
  };
}
const defaultPort = () => Number(env('SMTP_PORT')) || 587;
function smtpTransport() {
  const port = defaultPort();
  const key = `${env('SMTP_HOST')}|${port}|${env('SMTP_USER')}|${process.env.SMTP_PASS}`;
  if (cached && cachedKey === key) return cached;
  cached = makeTransport(transportOptions(port, false));
  cachedKey = key;
  return cached;
}

const list = (v) => (v == null ? undefined : [].concat(v).filter(Boolean));
function fail(kind, to) {
  lastFailure = { kind, at: Date.now() };
  console.warn(`[mail] not sent ${kind} to=${(list(to) || []).map(maskMail).join(',')}`);
  return Object.assign(new Error(`mail not sent: ${kind}`), { code: kind, transport: 'smtp' });
}

/** 한 통 보내기 (SMTP 만). 안 나가면 { code: 실패 종류, transport: 'smtp' } 가 붙은 Error.
 *  opts.port · opts.plain 은 관리자 mail-test 전용 (그 한 번만 새 연결 — 운영 발송은 늘 SMTP_PORT · STARTTLS 필수). */
async function sendMail(msg, opts = {}) {
  const once = opts.port != null || opts.plain;
  if (once && (!TEST_PORTS.includes(opts.port) || (opts.plain && opts.port !== 25))) throw Object.assign(new Error('bad port'), { code: 'bad_port', transport: 'smtp' });
  if (!ready()) throw fail('no_smtp', msg.to);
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
      (once ? makeTransport(transportOptions(opts.port, !!opts.plain)) : smtpTransport()).sendMail(mail),
      new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), SMTP_TOTAL_MS); }),
    ]);
    lastFailure = null;
    return { transport: 'smtp', id: r && r.messageId ? String(r.messageId).slice(0, 200) : undefined };
  } catch (e) {
    const kind = classify(e);
    if (!once && (kind === 'timeout' || kind === 'connect_failed')) cached = null;   // 다음 번엔 새 연결
    throw fail(kind, msg.to);
  } finally { clearTimeout(timer); }
}

module.exports = { sendMail, transport, ready, status, defaultPort, TEST_PORTS, fromAddr, checkConfig, classify, maskMail, FROM_NAME, SMTP_CONNECT_MS, SMTP_TOTAL_MS,
  _setTransport: (fn) => { makeTransport = fn || realMake; cached = null; cachedKey = ''; lastFailure = null; } };
