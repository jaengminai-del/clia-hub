// 메일 보내는 한 곳 (mail-send.js, 2026-12-16): 방식 고르기 · SMTP 메시지 모양(cid 로고) · 실패 종류 · 관리자 시험 메일은 본인 주소만
//   전송은 가짜 — 실제 네트워크 · 실제 계정 없음
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mailer = require('../mail-send');

const KEYS = ['MAIL_TRANSPORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'RESEND_API_KEY', 'CLIA_MAIL_FROM'];
function withEnv(t, vals) {
  const old = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(vals)) process.env[k] = v;
  t.after(() => { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}
const SMTP = { SMTP_HOST: 'smtp.example.test', SMTP_USER: 'box@example.test', SMTP_PASS: 'test-placeholder' };
const RESEND = { RESEND_API_KEY: 'test-placeholder', CLIA_MAIL_FROM: 'CLIA <clia@example.test>' };
function fakeSmtp(t, behave) {
  const sent = [], opts = [];
  mailer._setTransport((o) => { opts.push(o); return { sendMail: async (m) => { sent.push(m); return behave ? behave(m) : { messageId: '<x@example.test>' }; } }; });
  t.after(() => mailer._setTransport(null));
  return { sent, opts };
}
function fakeResend(t) {
  const sent = [];
  t.mock.method(global, 'fetch', async (url, o) => {
    assert.equal(String(url), 'https://api.resend.com/emails');
    sent.push({ auth: o.headers.Authorization, body: JSON.parse(o.body) });
    return new Response('{"id":"r1"}', { status: 200 });
  });
  return sent;
}

test('transport: SMTP only when host, user and password are all set; MAIL_TRANSPORT forces one', (t) => {
  withEnv(t, RESEND);
  assert.equal(mailer.transport(), 'resend'); assert.equal(mailer.ready(), true);
  process.env.SMTP_HOST = SMTP.SMTP_HOST; process.env.SMTP_USER = SMTP.SMTP_USER;
  assert.equal(mailer.transport(), 'resend', 'no password yet');
  process.env.SMTP_PASS = SMTP.SMTP_PASS;
  assert.equal(mailer.transport(), 'smtp');
  assert.equal(mailer.fromAddr(), SMTP.SMTP_USER, 'from falls back to SMTP_USER');
  process.env.SMTP_FROM = 'CLIA <box@example.test>';
  assert.equal(mailer.fromAddr(), 'CLIA <box@example.test>');
  process.env.MAIL_TRANSPORT = 'resend';
  assert.equal(mailer.transport(), 'resend'); assert.equal(mailer.fromAddr(), RESEND.CLIA_MAIL_FROM);
  process.env.MAIL_TRANSPORT = 'smtp'; delete process.env.SMTP_PASS;
  assert.equal(mailer.transport(), 'smtp'); assert.equal(mailer.ready(), false, 'forced smtp without a password is not ready');
});

test('Resend path sends the same request as before (from, payload, key)', async (t) => {
  withEnv(t, RESEND);
  const smtp = fakeSmtp(t);
  const sent = fakeResend(t);
  const r = await mailer.sendMail({ to: ['a@example.test'], cc: ['b@example.test'], subject: 'S', html: '<p>h</p>', text: 't', reply_to: 'r@example.test' });
  assert.equal(r.transport, 'resend'); assert.equal(r.id, 'r1');
  assert.equal(sent[0].auth, 'Bearer test-placeholder');
  assert.deepEqual(sent[0].body, { from: RESEND.CLIA_MAIL_FROM, to: ['a@example.test'], cc: ['b@example.test'], subject: 'S', html: '<p>h</p>', text: 't', reply_to: 'r@example.test' });
  assert.equal(smtp.sent.length, 0);
});

test('SMTP path: 587 STARTTLS, timeouts, from = SMTP_FROM, inline logo keeps its cid', async (t) => {
  withEnv(t, { ...SMTP, ...RESEND, SMTP_FROM: 'CLIA <box@example.test>' });
  const smtp = fakeSmtp(t);
  const resend = fakeResend(t);
  const logo = { filename: 'lg-logo.png', content: Buffer.from('PNGDATA').toString('base64'), content_type: 'image/png', content_id: 'clia-lg-logo' };
  const r = await mailer.sendMail({ from: 'ignored@lge-d2c.example', to: ['a@example.test'], cc: ['b@example.test'], subject: 'S', html: '<img src="cid:clia-lg-logo">', text: 't', reply_to: 'r@example.test', attachments: [{ filename: 'x.xlsx', content: Buffer.from('XL').toString('base64') }, logo] });
  assert.equal(r.transport, 'smtp');
  assert.equal(resend.length, 0, 'no Resend call');
  const o = smtp.opts[0];
  assert.equal(o.host, 'smtp.example.test'); assert.equal(o.port, 587); assert.equal(o.secure, false); assert.equal(o.requireTLS, true);
  assert.equal(o.connectionTimeout, 15000); assert.equal(o.greetingTimeout, 15000); assert.equal(o.socketTimeout, 30000);
  const m = smtp.sent[0];
  assert.equal(m.from, 'CLIA <box@example.test>', 'SMTP sends from the mailbox, not CLIA_MAIL_FROM');
  assert.deepEqual(m.to, ['a@example.test']); assert.deepEqual(m.cc, ['b@example.test']); assert.equal(m.replyTo, 'r@example.test');
  assert.equal(m.attachments[0].filename, 'x.xlsx'); assert.equal(m.attachments[0].content.toString(), 'XL'); assert.equal(m.attachments[0].cid, undefined);
  assert.equal(m.attachments[1].cid, 'clia-lg-logo'); assert.equal(m.attachments[1].contentType, 'image/png'); assert.equal(m.attachments[1].content.toString(), 'PNGDATA');
});

test('SMTP failures are reported as short kinds only (no server text, no account)', async (t) => {
  withEnv(t, SMTP);
  const cases = [
    [{ code: 'EAUTH', responseCode: 535, response: '535 5.7.3 Authentication unsuccessful' }, 'smtp_disabled'],
    [{ code: 'EAUTH', responseCode: 535, response: '535 Authentication failed' }, 'auth_rejected'],
    [{ code: 'EAUTH', response: '535 5.7.139 Authentication unsuccessful, SmtpClientAuthentication is disabled for the Tenant.' }, 'smtp_disabled'],
    [{ code: 'EAUTH', response: '535 5.7.139 Authentication unsuccessful, basic authentication is disabled.' }, 'basic_auth_blocked'],
    [{ code: 'EAUTH', response: '535 5.7.30 Basic authentication is not supported for Client Submission.' }, 'basic_auth_blocked'],
    [{ code: 'EAUTH', response: '535 5.7.3 Authentication unsuccessful [AADSTS50076: multi-factor authentication required]' }, 'aadsts'],
    [{ code: 'EAUTH', response: '535 5.7.3 Authentication unsuccessful [AADSTS53003: blocked by conditional access]' }, 'aadsts'],
    [{ code: 'EENVELOPE', response: '554 5.2.252 SendAsDenied; box@example.test not allowed to send as other@example.test' }, 'from_rejected'],
    [{ code: 'ETIMEDOUT', message: 'Connection timeout' }, 'timeout'],
    [{ code: 'ECONNECTION', message: 'connect ECONNREFUSED' }, 'connect_failed'],
  ];
  for (const [err, kind] of cases) assert.equal(mailer.classify(err), kind, JSON.stringify(err));
  // 5.7.3 SMTP AUTH 꺼짐 (메일함 설정)
  assert.equal(mailer.classify({ code: 'EAUTH', response: '535 5.7.3 SmtpClientAuthentication is disabled for the Mailbox' }), 'smtp_disabled');

  const logs = [];
  t.mock.method(console, 'warn', (...a) => logs.push(a.join(' ')));
  fakeSmtp(t, () => { throw Object.assign(new Error('Invalid login: 535 5.7.139 basic authentication is disabled box@example.test'), { code: 'EAUTH', response: '535 5.7.139 basic authentication is disabled' }); });
  await assert.rejects(mailer.sendMail({ to: ['someone@example.test'], subject: 'S', text: 't' }), (e) => {
    assert.equal(e.code, 'basic_auth_blocked'); assert.equal(e.transport, 'smtp');
    assert.doesNotMatch(e.message, /box@|535|test-placeholder/);
    return true;
  });
  assert.equal(logs.length, 1);
  assert.match(logs[0], /smtp failed basic_auth_blocked to=som\*\*\*@example\.test/);
  assert.doesNotMatch(logs[0], /box@|test-placeholder|someone@/);
});

test('SMTP that never answers gives up after the total limit (timeout)', async (t) => {
  withEnv(t, SMTP);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  fakeSmtp(t, () => new Promise(() => {}));
  t.mock.method(console, 'warn', () => {});
  const p = mailer.sendMail({ to: ['a@example.test'], subject: 'S', text: 't' });
  await Promise.resolve(); await Promise.resolve();
  t.mock.timers.tick(mailer.SMTP_TOTAL_MS);
  await assert.rejects(p, (e) => e.code === 'timeout');
});

test('bulk-jobs postMail and mailReady go through the same sender', async (t) => {
  withEnv(t, SMTP);
  const smtp = fakeSmtp(t);
  const jobs = require('../bulk-jobs');
  assert.equal(jobs.mailReady(), true);
  const r = await jobs.postMail({ to: ['a@example.test'], subject: 'S', text: 't' });
  assert.equal(r.transport, 'smtp'); assert.equal(smtp.sent.length, 1);
  for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS']) delete process.env[k];
  assert.equal(jobs.mailReady(), false, 'no SMTP and no Resend → not set up');
});
