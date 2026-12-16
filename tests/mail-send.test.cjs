// 메일 보내는 한 곳 (mail-send.js, 2026-12-16): SMTP 만 (Resend 로 대신 보내지 않음) · 보내는 주소 고정 · cid 로고 · 실패 종류
//   전송은 가짜 — 실제 네트워크 · 실제 계정 없음
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mailer = require('../mail-send');

const KEYS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'RESEND_API_KEY', 'CLIA_MAIL_FROM'];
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

test('SMTP is the only way: ready only with host, user and password; Resend settings alone send nothing', async (t) => {
  withEnv(t, RESEND);
  const resend = fakeResend(t);
  t.mock.method(console, 'warn', () => {});
  assert.equal(mailer.transport(), 'smtp'); assert.equal(mailer.ready(), false);
  await assert.rejects(mailer.sendMail({ to: ['a@example.test'], subject: 'S', text: 't' }), (e) => e.code === 'no_smtp' && e.transport === 'smtp');
  assert.equal(resend.length, 0, 'never falls back to Resend');
  assert.equal(mailer.status().lastError, 'no_smtp');
  process.env.SMTP_HOST = SMTP.SMTP_HOST; process.env.SMTP_USER = SMTP.SMTP_USER;
  assert.equal(mailer.ready(), false, 'no password yet');
  process.env.SMTP_PASS = SMTP.SMTP_PASS;
  assert.equal(mailer.ready(), true);
});

test('sender is always the login mailbox with the name CLIA Content Hub; SMTP_FROM and a caller from are ignored', async (t) => {
  withEnv(t, { ...SMTP, SMTP_FROM: 'Someone <other@example.test>' });
  const smtp = fakeSmtp(t);
  await mailer.sendMail({ from: 'x@lge-d2c.example', to: ['a@example.test'], subject: 'S', text: 't' });
  assert.deepEqual(smtp.sent[0].from, { name: 'CLIA Content Hub', address: 'box@example.test' });
  // 시작할 때 경고: SMTP_FROM 무시 · clia@lge.com 이 아님 (주소는 가린 모양)
  const w = mailer.checkConfig(() => {});
  assert.equal(w.length, 2); assert.match(w.join('\n'), /SMTP_FROM is ignored/); assert.match(w.join('\n'), /box\*\*\*@example\.test, expected cli\*\*\*@lge\.com/);
  process.env.SMTP_USER = 'clia@lge.com'; delete process.env.SMTP_FROM;
  assert.deepEqual(mailer.checkConfig(() => {}), []);
  process.env.SMTP_FROM = 'CLIA <CLIA@lge.com>';
  assert.deepEqual(mailer.checkConfig(() => {}), [], 'same address is fine');
  for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM']) delete process.env[k];
  assert.match(mailer.checkConfig(() => {})[0], /will NOT be sent/);
});

test('SMTP path: 587 STARTTLS, timeouts, inline logo keeps its cid, no Resend call', async (t) => {
  withEnv(t, { ...SMTP, ...RESEND });
  const smtp = fakeSmtp(t);
  const resend = fakeResend(t);
  const logo = { filename: 'lg-logo.png', content: Buffer.from('PNGDATA').toString('base64'), content_type: 'image/png', content_id: 'clia-lg-logo' };
  const r = await mailer.sendMail({ to: ['a@example.test'], cc: ['b@example.test'], subject: 'S', html: '<img src="cid:clia-lg-logo">', text: 't', reply_to: 'r@example.test', attachments: [{ filename: 'x.xlsx', content: Buffer.from('XL').toString('base64') }, logo] });
  assert.equal(r.transport, 'smtp');
  assert.equal(resend.length, 0, 'no Resend call');
  const o = smtp.opts[0];
  assert.equal(o.host, 'smtp.example.test'); assert.equal(o.port, 587); assert.equal(o.secure, false); assert.equal(o.requireTLS, true);
  assert.equal(o.connectionTimeout, 15000); assert.equal(o.greetingTimeout, 15000); assert.equal(o.socketTimeout, 30000);
  const m = smtp.sent[0];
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
    [{ code: 'EENVELOPE', response: '550 5.1.1 Recipient address rejected' }, 'recipient_rejected'],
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
  assert.match(logs[0], /not sent basic_auth_blocked to=som\*\*\*@example\.test/);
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
  process.env.RESEND_API_KEY = 'test-placeholder'; process.env.CLIA_MAIL_FROM = 'clia@example.test';
  assert.equal(jobs.mailReady(), false, 'Resend settings alone do not make mail ready');
});
