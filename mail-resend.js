/**
 * mail-resend.js — 외부(LG 가 아닌) 받는 사람에게만 쓰는 Resend 길 (2026-12-17, 장혁님 승인: 메일 「투 트랙」)
 *
 * mail-send.js 의 MX 직접 발송이 켜져 있을 때(MAIL_MX_HOST) 외부 받는 사람만 여기로 온다. LG 받는 사람은 절대 오지 않는다.
 *   켜지는 조건: RESEND_API_KEY · CLIA_MAIL_FROM 이 둘 다 있을 때 (ready()). 없으면 외부는 「안 나감」(external_recipient).
 *   보내는 주소는 CLIA_MAIL_FROM 의 주소, 표시 이름은 항상 「CLIA Content Hub」 (값은 코드 · 로그에 적지 않는다).
 *
 * 요청 모양은 12/16 에 걷어낸 Resend 코드(git ef72a39 mail-send.js sendResend) 그대로:
 *   POST https://api.resend.com/emails · Authorization: Bearer 키 · { from, to, cc?, reply_to?, subject, html, text, attachments? }
 *   attachments 는 호출하는 쪽의 모양 그대로 { filename, content(base64), content_type?, content_id? } —
 *   content_id 가 있으면 Resend 도 본문의 src="cid:…" 로 붙인 그림(로고)으로 보여 준다.
 *
 * 제한 시간: 전체 30초(AbortSignal). 연결은 Node fetch(undici) 기본 연결 제한(10초)이 먼저 걸린다 — 15초보다 짧다.
 * 실패는 짧은 종류만 (classify): resend_no_key · resend_auth(401/403) · resend_rejected(422 주소 · 보내는 주소 거절)
 *   · resend_rate_limited(429) · resend_server(5xx) · resend_error(그 밖 4xx) · timeout · connect_failed.
 *   응답 원문 · 키 · 주소는 오류 메시지 · 로그에 넣지 않는다.
 */
const RESEND_URL = 'https://api.resend.com/emails';
const TOTAL_MS = 30000;
const FROM_NAME = 'CLIA Content Hub';

const env = (k) => String(process.env[k] || '').trim();
const bareAddr = (a) => { const s = String(a || '').trim(), m = s.match(/<([^<>]+)>\s*$/); return (m ? m[1] : s).trim(); };
const fromAddress = () => bareAddr(env('CLIA_MAIL_FROM'));
const ready = () => !!(env('RESEND_API_KEY') && /^[^\s@<>"]+@[^\s@<>"]+$/.test(fromAddress()));

function classify(e) {
  if (!e) return 'resend_error';
  if (e.code === 'resend_no_key') return e.code;
  const st = Number(e.status) || 0;
  if (st === 401 || st === 403) return 'resend_auth';
  if (st === 422) return 'resend_rejected';
  if (st === 429) return 'resend_rate_limited';
  if (st >= 500) return 'resend_server';
  if (st >= 400) return 'resend_error';
  const s = `${e.name || ''} ${e.code || ''} ${e.message || ''} ${(e.cause && (e.cause.code || e.cause.name)) || ''}`;
  if (/AbortError|TimeoutError|timeout|timed out|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT/i.test(s)) return 'timeout';
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|UND_ERR_SOCKET/i.test(s)) return 'connect_failed';
  return 'resend_error';
}

/** 한 통 (외부 받는 사람만). → { id? } · 실패면 code(classify 종류)가 붙은 Error. */
async function send({ to, cc, reply_to, subject, html, text, attachments }) {
  const key = env('RESEND_API_KEY');
  if (!ready()) throw Object.assign(new Error('mail not sent: resend_no_key'), { code: 'resend_no_key' });
  const body = {
    from: `${FROM_NAME} <${fromAddress()}>`, to, ...(cc && cc.length ? { cc } : {}), ...(reply_to ? { reply_to } : {}),
    subject, html, text, ...(attachments && attachments.length ? { attachments } : {}),
  };
  let r;
  try {
    r = await fetch(RESEND_URL, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(TOTAL_MS) });
  } catch (e) {
    const kind = classify(e);
    throw Object.assign(new Error(`mail not sent: ${kind}`), { code: kind });
  }
  if (!r.ok) {
    const kind = classify({ status: r.status });
    throw Object.assign(new Error(`mail not sent: ${kind}`), { code: kind });
  }
  const j = await r.json().catch(() => ({}));   // { id } — Resend 의 메일 id (기록용)
  return { id: j && j.id ? String(j.id).slice(0, 200) : undefined };
}

module.exports = { send, ready, classify, RESEND_URL, TOTAL_MS };
