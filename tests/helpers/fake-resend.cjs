// 가짜 Resend — 스테이징 벌크 메일(bulk-jobs.js resend(), staging.js guardMail 을 지난다)을 실제로 보내지 않고 모은다.
//   쓰는 법은 fake-smtp.cjs 와 같다: sent[] = Resend 요청 모양. onSend(mail) 가 Error 를 던지면 그 메일은 실패.
module.exports = function fakeResend(t, { onSend, user = 'clia@example.test' } = {}) {
  const KEYS = ['RESEND_API_KEY', 'CLIA_MAIL_FROM', 'MAIL_MX_HOST'], old = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  delete process.env.MAIL_MX_HOST;
  Object.assign(process.env, { RESEND_API_KEY: 'test-placeholder', CLIA_MAIL_FROM: user });
  const sent = [], real = global.fetch;
  t.mock.method(global, 'fetch', async (url, opt) => {
    if (String(url) !== 'https://api.resend.com/emails') return real(url, opt);
    const m = JSON.parse(opt.body);
    try { if (onSend) await onSend(m); } catch (_) { return new Response('{}', { status: 500 }); }
    sent.push(m);
    return new Response('{"id":"fake"}', { status: 200 });
  });
  t.after(() => { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  return sent;
};
