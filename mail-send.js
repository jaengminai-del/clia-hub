/**
 * mail-send.js — CLIA 메일을 보내는 한 곳 (2026-12-16, 장혁님: CLIA 메일은 clia@lge.com 으로만)
 *
 * 모든 메일(벌크 완료 · 담당자 알림 · 공유 링크 · 계정 안내 · 어드민 제품 등록)은 sendMail() 하나를 거친다.
 *   sendMail({ to, cc?, subject, html, text, attachments?, reply_to? }) → { transport: 'smtp' | 'mx', id?, recipients? }
 *   attachments 는 지금까지의 모양 그대로: { filename, content(base64), content_type?, content_id? }
 *     — content_id 가 있으면 본문의 src="cid:…" 로 보이는 붙인 그림(로고). 어느 길이든 cid 로 붙인다.
 *
 * 보내는 길은 SMTP · MX · (외부 받는 사람만) Resend — 실패한 메일을 다른 길로 대신 보내는 일은 없다. 안 나가면 code(짧은 종류)가 붙은 Error.
 *
 * 1) SMTP (기본 — MAIL_MX_HOST 가 없을 때. LG 메일 Microsoft 365: SMTP_HOST · 587 STARTTLS 필수 · 아이디 · 비밀번호 로그인)
 *    SMTP_HOST · SMTP_USER · SMTP_PASS 가 없거나 SMTP 가 실패하면 메일은 「안 나감」.
 *    보내는 주소는 항상 로그인한 메일함 주소(SMTP_USER = clia@lge.com), 표시 이름 「CLIA Content Hub」.
 *    M365 는 보내는 주소가 로그인한 메일함과 다르면 거절한다(554 5.2.252 SendAsDenied). 그래서 SMTP_FROM 은 받지 않는다
 *    (있으면 무시 — 다르면 시작할 때 경고). 호출하는 쪽이 from 을 줘도 무시한다.
 *
 * 2) MX 직접 발송 (2026-12-17, opt-in: MAIL_MX_HOST 가 있을 때만. 사내 릴레이는 Railway 에서 닿지 않아서)
 *    LG 메일 수신 서버(MX)에 바로 넘긴다: MAIL_MX_HOST(on · 1 · true · default 면 기본 호스트 lgesmtp.lge.com) · MAIL_MX_PORT(기본 25).
 *    로그인 없음. STARTTLS 는 서버가 주면 쓰고 없으면 평문 — 인증서 검증은 켠 채로 (검증 실패면 tls_failed 로 안 나감).
 *    받는 사람은 LG 도메인(lge.com · lgepartner.com)만 — MX 가 다른 도메인은 받지 않는다(554 5.1.2 User unknown).
 *      LG 가 아닌 받는 사람은 이 길로 보내지 않고, SMTP 로도 대신 보내지 않는다: 그 사람만 「안 나감」(external_recipient).
 *      섞여 있으면 LG 받는 사람에게는 나가고, 결과 recipients: [{ address, ok, code? }] 로 누가 못 받았는지 돌려준다.
 *      아무에게도 안 나가면 Error (code · recipients 가 붙음). 외부(대행사) 받는 사람 길은 아직 없다 — 따로 정한다.
 *    보내는 주소는 SMTP 와 같게 항상 clia@lge.com · 「CLIA Content Hub」 (SMTP_USER · SMTP_FROM · 호출하는 쪽 from 은 쓰지 않는다).
 *    4xx(일시 오류)는 잠깐 쉬고 한 번만 다시 시도한다 (전체 제한 시간 안에서).
 *
 * 3) 투 트랙 — 외부 받는 사람만 Resend (2026-12-17, 장혁님 승인. mail-resend.js)
 *    예외: 12/16 의 「CLIA 메일은 clia@lge.com 으로만」 규칙은 외부(LG 가 아닌) 받는 사람에 한해 예외로 한다.
 *      이유: 사내 SMTP 는 아직 Railway 에서 닿지 않고, MX 는 LG 도메인만 받는다. lge.com 도메인 인증(SPF · DKIM)을 우리가 할 수 없어서
 *      Resend 로 clia@lge.com 을 보내는 주소로 쓸 수 없다 — 그래서 외부는 우리가 인증한 도메인 주소(CLIA_MAIL_FROM)로 보낸다.
 *    켜지는 조건: MAIL_MX_HOST 가 켜져 있고 RESEND_API_KEY · CLIA_MAIL_FROM 이 둘 다 있을 때만. 아니면 외부는 「안 나감」(external_recipient) 그대로.
 *    보내는 주소는 CLIA_MAIL_FROM 의 주소, 표시 이름은 「CLIA Content Hub」 (값은 코드 · 로그에 적지 않는다).
 *    섞인 메일은 LG 쪽은 MX, 외부 쪽은 Resend 로 따로 보내고, 한쪽이 실패해도 다른 쪽은 나간다.
 *      결과 recipients: [{ address, route: 'mx' | 'resend' | 'none', ok, code? }] · transport: 'mx' | 'resend' | 'mx+resend'.
 *    LG 받는 사람은 MX 가 실패해도 Resend 로 넘기지 않는다 (조용한 대체 발송 금지 — 테스트로 확인).
 *    걷어내기: 사내 SMTP 가 열리면 `const EXTERNAL = require('./mail-resend');` 한 줄을 `const EXTERNAL = null;` 로 (또는 RESEND_API_KEY 를 지움).
 *
 * 제한 시간: 연결 15초 · 전체 30초 — 요청이 매달리지 않게 (두 길 같음).
 * 안전: 아이디 · 비밀번호는 환경 변수에서만 읽는다. 로그 · 오류에는 실패 종류만 — 서버 응답 원문이나 비밀번호는 적지 않는다.
 *   받는 주소는 앞 3글자 + 도메인(maskMail). msg.label: 어드민 보낸 메일 목록에 남길 제목 (제목에 사람 이름이 있을 때 이름을 뺀 것) · msg.by: 보내게 한 사람의 계정 id.
 */
const SMTP_CONNECT_MS = 15000;
const SMTP_TOTAL_MS = 30000;
const FROM_NAME = 'CLIA Content Hub';
const EXPECTED_USER = 'clia@lge.com';

const MX_DEFAULT_HOST = 'lgesmtp.lge.com';
const MX_DEFAULT_PORT = 25;
const LG_DOMAINS = ['lge.com', 'lgepartner.com'];   // MX 가 받는 도메인 (이 밖은 554 5.1.2 User unknown)
let mxRetryMs = 2000;                                // 4xx 뒤 다시 시도하기 전 쉬는 시간 (한 번만)

// 투 트랙 (2026-12-17): 외부 받는 사람만 Resend 로 (mail-resend.js). 사내 SMTP 가 열리면 아래 한 줄을 `const EXTERNAL = null;` 로 — 외부는 다시 「안 나감」(external_recipient)
const EXTERNAL = require('./mail-resend');

const env = (k) => String(process.env[k] || '').trim();
const smtpReady = () => !!(env('SMTP_HOST') && env('SMTP_USER') && process.env.SMTP_PASS);
// MAIL_MX_HOST: 없으면 MX 길을 안 쓴다 · on/1/true/default 면 기본 호스트 · 호스트 이름 모양이 아니면 안 쓴다(시작할 때 경고)
function mxHost() {
  const v = env('MAIL_MX_HOST');
  if (!v) return '';
  if (/^(on|1|true|default)$/i.test(v)) return MX_DEFAULT_HOST;
  return /^[a-z0-9](?:[a-z0-9-]{0,62}\.)+[a-z0-9-]{1,63}$/i.test(v) && v.length <= 253 ? v.toLowerCase() : '';
}
const mxPort = () => { const n = Number(env('MAIL_MX_PORT')); return Number.isInteger(n) && n > 0 && n < 65536 ? n : MX_DEFAULT_PORT; };
const mxOn = () => !!mxHost();
const ready = () => mxOn() || smtpReady();
const transport = () => (mxOn() ? 'mx' : 'smtp');
const fromAddr = () => ({ name: FROM_NAME, address: env('SMTP_USER') });
const mxFrom = () => ({ name: FROM_NAME, address: EXPECTED_USER });
const maskMail = (e) => { const [u, d] = String(e || '').split('@'); return `${(u || '').slice(0, 3)}***@${d || ''}`; };
const bareAddr = (a) => { const s = String(a || '').trim(), m = s.match(/<([^<>]+)>\s*$/); return (m ? m[1] : s).trim(); };
const domainOf = (a) => { const s = bareAddr(a), i = s.lastIndexOf('@'); return i < 0 ? '' : s.slice(i + 1).toLowerCase(); };
const isLg = (a) => LG_DOMAINS.includes(domainOf(a));

// 마지막 실패 (관리자 mail-test 응답에 보여 준다 — 종류 · 시각만)
let lastFailure = null;
const status = () => ({ transport: transport(), ready: ready(), ...(mxOn() ? { mxPort: mxPort() } : {}), ...(lastFailure ? { lastError: lastFailure.kind, lastErrorAt: lastFailure.at } : {}) });

// 시작할 때 한 번: 설정이 빠졌거나 보내는 주소가 다르면 경고 (값은 적지 않는다 — 주소는 가린 모양)
function checkConfig(log = console.warn) {
  const warns = [];
  if (env('MAIL_MX_HOST') && !mxOn()) warns.push('[mail] MAIL_MX_HOST is not a host name — MX direct sending is OFF');
  if (mxOn()) {
    warns.push(EXTERNAL && EXTERNAL.ready()
      ? `[mail] MX direct sending is ON (port ${mxPort()}) for ${LG_DOMAINS.join(' · ')} recipients; other recipients go via Resend (two-track)`
      : `[mail] MX direct sending is ON (port ${mxPort()}) — only ${LG_DOMAINS.join(' · ')} recipients get mail; others are NOT sent (external_recipient)`);
    for (const w of warns) log(w);
    return warns;
  }
  if (!ready()) warns.push('[mail] SMTP is not set up (SMTP_HOST · SMTP_USER · SMTP_PASS) — CLIA mail will NOT be sent');
  const user = env('SMTP_USER').toLowerCase();
  if (user && user !== EXPECTED_USER) warns.push(`[mail] SMTP_USER is ${maskMail(user)}, expected ${maskMail(EXPECTED_USER)} — mail goes out from the login mailbox`);
  if (env('SMTP_FROM') && env('SMTP_FROM').toLowerCase().replace(/^.*<|>.*$/g, '') !== user) warns.push('[mail] SMTP_FROM is ignored — mail always goes out from SMTP_USER');
  for (const w of warns) log(w);
  return warns;
}

// SMTP · MX 실패를 짧은 종류로 (응답 원문은 남기지 않는다)
//   MX (2026-12-17): recipient_unknown (5.1.x User unknown) · temp_failure (4xx 일시 오류 — 한 번 다시 시도) · spam_blocked (스팸 · 평판 차단 5xx)
//     · tls_failed (STARTTLS 인증서 검증 실패) · external_recipient (LG 도메인이 아니라 보내지 않음 — sendMail 이 붙인다)
function classify(e) {
  if (e && (e.code === 'no_smtp' || e.code === 'external_recipient')) return e.code;
  const s = `${(e && e.code) || ''} ${(e && e.responseCode) || ''} ${(e && e.response) || ''} ${(e && e.message) || ''}`;
  const rc = Number((e && e.responseCode) || (String((e && e.response) || '').match(/^\s*([2-5]\d\d)\b/) || [])[1]) || 0;
  if (/AADSTS\d+/.test(s)) return 'aadsts';                                    // 2단계 인증 · 접속 위치(조건부 액세스) 등 Entra 로그인 거부
  if (/SmtpClientAuthentication is disabled/i.test(s)) return 'smtp_disabled';   // 메일함 · 테넌트의 SMTP AUTH 꺼짐 (코드가 5.7.139 여도)
  if (/\b5\.7\.(30|139)\b/.test(s) || /basic auth(entication)? is (disabled|not supported)/i.test(s)) return 'basic_auth_blocked';   // 기본 인증 막힘
  // 5.7.3: M365 는 SMTP AUTH 꺼짐에 주로 쓰지만 비밀번호가 틀려도 같은 코드를 줄 때가 있다 — 이 종류로 보고, 비밀번호도 함께 확인
  if (/\b5\.7\.3\b/.test(s)) return 'smtp_disabled';
  if (/\b5\.2\.252\b|SendAsDenied/i.test(s)) return 'from_rejected';          // 보내는 주소가 로그인 메일함과 다름
  if (rc >= 400 && rc < 500) return 'temp_failure';                                 // 4xx: 일시 오류 (그레이리스트 · 바쁨 · 한도) — MX 길은 한 번 다시 시도
  if (/CERT_|certificate|self[- ]signed|UNABLE_TO_VERIFY|ERR_TLS|Hostname\/IP does not match/i.test(s)) return 'tls_failed';   // STARTTLS 인증서 검증 실패
  if (rc >= 500 && /user unknown|unknown user|no such user|mailbox unavailable|does not exist/i.test(s)) return 'recipient_unknown';   // 554 5.1.x User unknown
  if (rc >= 500 && /spam|blacklist|blocklist|block list|blocked|reputation|\bRBL\b|\bDNSBL\b|content rejected|polic(y|ies)/i.test(s)) return 'spam_blocked';   // 스팸 · 평판 · 정책 차단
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
function fail(kind, to, via = 'smtp', extra = {}) {
  lastFailure = { kind, at: Date.now() };
  console.warn(`[mail] not sent ${kind}${via === 'mx' ? ' via=mx' : ''} to=${(list(to) || []).map(maskMail).join(',')}`);
  return Object.assign(new Error(`mail not sent: ${kind}`), { code: kind, transport: via, ...extra });
}
function buildMail(msg, from, to, cc) {
  return {
    from, to, cc: cc && cc.length ? cc : undefined, replyTo: msg.reply_to || msg.replyTo || undefined,
    subject: msg.subject, html: msg.html, text: msg.text,
    attachments: (msg.attachments || []).map((a) => ({
      filename: a.filename, content: Buffer.isBuffer(a.content) ? a.content : Buffer.from(String(a.content || ''), 'base64'),
      ...(a.content_type ? { contentType: a.content_type } : {}), ...(a.content_id ? { cid: a.content_id } : {}),
    })),
  };
}

// ── MX 직접 발송 (MAIL_MX_HOST 가 있을 때만) ──
// 로그인 없음 · STARTTLS 는 서버가 주면 쓰고(requireTLS 아님, ignoreTLS 아님) 없으면 평문 · 인증서 검증은 기본(켬)
function mxOptions() {
  const host = mxHost();
  return {
    host, port: mxPort(), secure: false, requireTLS: false, ignoreTLS: false,
    connectionTimeout: SMTP_CONNECT_MS, greetingTimeout: SMTP_CONNECT_MS, socketTimeout: SMTP_TOTAL_MS,
    tls: { minVersion: 'TLSv1.2', servername: host },
  };
}
let mxCached = null, mxKey = '';
function mxTransport() {
  const key = `${mxHost()}|${mxPort()}`;
  if (mxCached && mxKey === key) return mxCached;
  mxCached = makeTransport(mxOptions());
  mxKey = key;
  return mxCached;
}
const lower = (a) => bareAddr(a).toLowerCase();
// 받는 주소 하나의 길: 'smtp'(MX 꺼짐) · 'mx'(LG) · 'resend'(외부 + 투 트랙) · 'none'(외부, 투 트랙 꺼짐 — 안 나감)
const routeFor = (addr) => (!mxOn() ? 'smtp' : isLg(addr) ? 'mx' : EXTERNAL && EXTERNAL.ready() ? 'resend' : 'none');
// LG 받는 사람 → MX (실패해도 Resend 로 넘기지 않는다). → { id?, recipients: [{ address, route: 'mx', ok, code? }] } — 던지지 않는다
async function mxPart(msg, lgTo, lgCc) {
  const lg = [...lgTo, ...lgCc];
  const mail = buildMail(msg, mxFrom(), lgTo, lgCc);
  const deadline = Date.now() + SMTP_TOTAL_MS;
  let info;
  for (let attempt = 0; ; attempt++) {
    let timer;
    try {
      const left = Math.max(1, deadline - Date.now());
      info = await Promise.race([
        mxTransport().sendMail(mail),
        new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), left); }),
      ]);
      break;
    } catch (e) {
      const kind = classify(e);
      if (kind === 'timeout' || kind === 'connect_failed') mxCached = null;
      if (attempt === 0 && kind === 'temp_failure' && deadline - Date.now() > mxRetryMs) {
        console.warn(`[mail] mx temp_failure — retry once to=${lg.map(maskMail).join(',')}`);
        await new Promise((r) => setTimeout(r, mxRetryMs));
        continue;
      }
      return { recipients: lg.map((a) => ({ address: a, route: 'mx', ok: false, code: kind })) };
    } finally { clearTimeout(timer); }
  }
  // 일부만 거절된 경우 (nodemailer: info.rejected · info.rejectedErrors)
  const rejected = new Map();
  for (const a of (info && info.rejected) || []) rejected.set(lower(a), 'recipient_rejected');
  for (const e of (info && info.rejectedErrors) || []) if (e && e.recipient) rejected.set(lower(e.recipient), classify(e));
  return {
    id: info && info.messageId ? String(info.messageId).slice(0, 200) : undefined,
    recipients: lg.map((a) => (rejected.has(lower(a)) ? { address: a, route: 'mx', ok: false, code: rejected.get(lower(a)) } : { address: a, route: 'mx', ok: true })),
  };
}
// 외부 받는 사람 → Resend (투 트랙이 켜져 있을 때만). → { id?, recipients: [{ address, route: 'resend', ok, code? }] } — 던지지 않는다
async function resendPart(msg, exTo, exCc) {
  const all = [...exTo, ...exCc];
  try {
    const r = await EXTERNAL.send({ to: exTo, cc: exCc, reply_to: msg.reply_to || msg.replyTo || undefined, subject: msg.subject, html: msg.html, text: msg.text, attachments: msg.attachments });
    return { id: r.id, recipients: all.map((a) => ({ address: a, route: 'resend', ok: true })) };
  } catch (e) {
    const kind = (e && e.code) || EXTERNAL.classify(e);
    return { recipients: all.map((a) => ({ address: a, route: 'resend', ok: false, code: kind })) };
  }
}
// LG 는 MX, 외부는 (투 트랙이면) Resend — 둘을 따로 보내고 한쪽이 실패해도 다른 쪽은 나간다
async function sendMx(msg) {
  const to = list(msg.to) || [], cc = list(msg.cc) || [];
  const split = (a, b) => { if (!a.length) return [b, []]; return [a, b]; };   // To 가 비면 참조(CC) 를 To 로
  const [lgTo, lgCc] = split(to.filter(isLg), cc.filter(isLg));
  const [exTo, exCc] = split(to.filter((a) => !isLg(a)), cc.filter((a) => !isLg(a)));
  const twoTrack = !!(EXTERNAL && EXTERNAL.ready());
  const [mx, ex] = await Promise.all([
    lgTo.length ? mxPart(msg, lgTo, lgCc) : null,
    exTo.length ? (twoTrack ? resendPart(msg, exTo, exCc) : { recipients: [...exTo, ...exCc].map((a) => ({ address: a, route: 'none', ok: false, code: 'external_recipient' })) }) : null,
  ]);
  const recipients = [...((mx && mx.recipients) || []), ...((ex && ex.recipients) || [])];
  const bad = recipients.filter((r) => !r.ok);
  for (const r of bad) console.warn(`[mail] not sent ${r.code} via=${r.route === 'none' ? 'mx' : r.route} to=${maskMail(r.address)}`);
  if (bad.length) lastFailure = { kind: bad[0].code, at: Date.now() }; else lastFailure = null;
  const via = [mx && 'mx', ex && twoTrack && 'resend'].filter(Boolean).join('+') || 'mx';
  if (bad.length === recipients.length) throw Object.assign(new Error(`mail not sent: ${bad[0].code}`), { code: bad[0].code, transport: via, recipients });   // 아무에게도 안 나감
  const id = (mx && mx.id) || (ex && ex.id);
  return { transport: via, id, ...(mx && ex && ex.id ? { ids: { mx: mx.id, resend: ex.id } } : {}), recipients };
}

/** 메일 서버에 연결되는지만 (인사 · 로그인까지, 메일은 보내지 않는다) — system-check.js. 안 되면 { code } 가 붙은 Error */
async function check() {
  let timer;
  try {
    await Promise.race([(mxOn() ? mxTransport() : smtpTransport()).verify(),
      new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), SMTP_TOTAL_MS); })]);
  } catch (e) { throw Object.assign(new Error('mail server check failed'), { code: classify(e) }); }
  finally { clearTimeout(timer); }
}

/** 한 통 보내기. MAIL_MX_HOST 가 있으면 LG 는 MX 직접 발송 · 외부는 투 트랙이면 Resend, 아니면 안 나감 (sendMx). 없으면 SMTP.
 *  아무에게도 안 나가면 { code: 실패 종류, transport: 'smtp' | 'mx' | 'resend' | 'mx+resend', recipients?(mx) } 가 붙은 Error.
 *  opts.port · opts.plain 은 관리자 mail-test 전용: 그 한 번만 SMTP 로 새 연결 (MX 가 켜져 있어도 SMTP 시험 — 운영 발송은 늘 SMTP_PORT · STARTTLS 필수). */
async function sendMail(msg, opts = {}) {
  const sys = require('./system-status');
  try { const r = await deliver(msg, opts); sys.note('mail', true); sys.mail(msg, r.recipients); return r; }
  catch (e) {
    sys.mail(msg, e.recipients, e.code || 'failed');   // 보낸 메일 목록
    // 받는 사람 주소 문제 · 설정 없음은 메일 연결 실패가 아니다
    if (!['no_smtp', 'bad_port', 'external_recipient', 'recipient_unknown', 'recipient_rejected'].includes(e.code)) sys.note('mail', false, e.code);
    throw e;
  }
}
async function deliver(msg, opts) {
  const once = opts.port != null || opts.plain;
  if (once && (!TEST_PORTS.includes(opts.port) || (opts.plain && opts.port !== 25))) throw Object.assign(new Error('bad port'), { code: 'bad_port', transport: 'smtp' });
  if (!once && mxOn()) return sendMx(msg);
  if (!smtpReady()) throw fail('no_smtp', msg.to);
  const mail = buildMail(msg, fromAddr(), list(msg.to), list(msg.cc));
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

module.exports = { sendMail, check, transport, ready, smtpReady, mxOn, mxPort, isLg, routeFor, LG_DOMAINS, status, defaultPort, TEST_PORTS, fromAddr, checkConfig, classify, maskMail, FROM_NAME, SMTP_CONNECT_MS, SMTP_TOTAL_MS,
  _setTransport: (fn) => { makeTransport = fn || realMake; cached = null; cachedKey = ''; mxCached = null; mxKey = ''; lastFailure = null; },
  _setMxRetryMs: (ms) => { mxRetryMs = ms == null ? 2000 : ms; } };
