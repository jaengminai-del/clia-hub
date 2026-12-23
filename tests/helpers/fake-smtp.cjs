// 가짜 SMTP (mail-send.js _setTransport) — 실제 네트워크 · 실제 계정 없이 보낸 메일을 모은다.
//   sent[] 는 예전 Resend 요청 모양으로 바꿔 둔다: { from, to, cc, subject, html, text, reply_to, attachments: [{ filename, content(base64), content_type, content_id }] }
//   onSend(mail) 가 Error 를 던지면 그 메일은 실패, { messageId } 를 돌려주면 그 id.
const mailer = require('../../mail-send');
const KEYS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'];
module.exports = function fakeSmtp(t, { onSend, user = 'clia@example.test' } = {}) {
  const old = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, { SMTP_HOST: 'smtp.example.test', SMTP_USER: user, SMTP_PASS: 'test-placeholder' });
  const sent = [];
  mailer._setTransport(() => ({ sendMail: async (m) => {
    const shaped = {
      from: typeof m.from === 'object' ? `${m.from.name} <${m.from.address}>` : m.from,
      to: m.to, ...(m.cc ? { cc: m.cc } : {}), subject: m.subject, html: m.html, text: m.text, ...(m.replyTo ? { reply_to: m.replyTo } : {}),
      ...(m.attachments && m.attachments.length ? { attachments: m.attachments.map((a) => ({ filename: a.filename, content: a.content.toString('base64'), ...(a.contentType ? { content_type: a.contentType } : {}), ...(a.cid ? { content_id: a.cid } : {}) })) } : {}),
    };
    const r = onSend ? await onSend(shaped) : null;
    sent.push(shaped);
    return r || { messageId: '<fake@example.test>' };
  } }));
  t.after(() => { mailer._setTransport(null); for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  return sent;
};
