// 메일 투 트랙 (mail-send.js + mail-resend.js, 2026-12-17): LG 받는 사람 → MX · 외부 받는 사람 → Resend (MAIL_MX_HOST + RESEND_API_KEY + CLIA_MAIL_FROM 일 때만)
//   LG 받는 사람은 MX 가 실패해도 Resend 로 넘기지 않는다. 전송 · fetch 는 가짜 — 실제 네트워크 · 실제 메일 없음. 주소 · 키는 모두 가짜
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mailer = require('../mail-send');
const resend = require('../mail-resend');

const KEYS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'RESEND_API_KEY', 'CLIA_MAIL_FROM', 'MAIL_MX_HOST', 'MAIL_MX_PORT'];
function withEnv(t, vals) {
  const old = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(vals)) process.env[k] = v;
  t.after(() => { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}
const TWO = { MAIL_MX_HOST: 'on', RESEND_API_KEY: 'test-placeholder', CLIA_MAIL_FROM: 'Old Name <sender@d2c.example.test>' };
function fakeMx(t, behave) {
  const sent = [];
  mailer._setTransport(() => ({ sendMail: async (m) => { sent.push(m); return behave ? behave(m) : { messageId: '<mx@example.test>', rejected: [] }; } }));
  mailer._setMxRetryMs(0);
  t.after(() => { mailer._setTransport(null); mailer._setMxRetryMs(null); });
  return sent;
}
function fakeResend(t, answer) {
  const calls = [];
  t.mock.method(global, 'fetch', async (url, o) => {
    assert.equal(String(url), 'https://api.resend.com/emails');
    calls.push({ auth: o.headers.Authorization, body: JSON.parse(o.body), signal: o.signal });
    if (answer) return answer();
    return new Response('{"id":"re_1"}', { status: 200 });
  });
  return calls;
}
function quiet(t) { const logs = []; t.mock.method(console, 'warn', (...a) => logs.push(a.join(' '))); t.mock.method(console, 'log', (...a) => logs.push(a.join(' '))); return logs; }
const logo = { filename: 'lg-logo.png', content: Buffer.from('PNGDATA').toString('base64'), content_type: 'image/png', content_id: 'clia-lg-logo' };

test('(a) LG recipients only: MX only, Resend is never called', async (t) => {
  withEnv(t, TWO);
  const sent = fakeMx(t);
  const calls = fakeResend(t);
  const r = await mailer.sendMail({ to: ['aa.bb@lge.com'], cc: ['cc.dd@lgepartner.com'], subject: 'S', html: '<img src="cid:clia-lg-logo">', text: 't', attachments: [logo] });
  assert.equal(r.transport, 'mx'); assert.equal(r.id, '<mx@example.test>');
  assert.deepEqual(r.recipients, [{ address: 'aa.bb@lge.com', route: 'mx', ok: true }, { address: 'cc.dd@lgepartner.com', route: 'mx', ok: true }]);
  assert.equal(sent.length, 1); assert.deepEqual(sent[0].from, { name: 'CLIA Content Hub', address: 'clia@lge.com' });
  assert.equal(calls.length, 0);
  assert.equal(mailer.routeFor('aa.bb@lge.com'), 'mx'); assert.equal(mailer.routeFor('x@agency.example.test'), 'resend');
});

test('(b) outside recipients only: Resend only, sender is the CLIA_MAIL_FROM address as CLIA Content Hub, cid logo in the same shape', async (t) => {
  withEnv(t, TWO);
  const sent = fakeMx(t);
  const calls = fakeResend(t);
  const r = await mailer.sendMail({ from: 'ignored@example.test', to: ['person@agency.example.test'], cc: ['other@agency.example.test'], reply_to: 'r@example.test', subject: 'S', html: '<img src="cid:clia-lg-logo">', text: 't', attachments: [{ filename: 'x.xlsx', content: Buffer.from('XL').toString('base64') }, logo] });
  assert.equal(r.transport, 'resend'); assert.equal(r.id, 're_1');
  assert.deepEqual(r.recipients, [{ address: 'person@agency.example.test', route: 'resend', ok: true }, { address: 'other@agency.example.test', route: 'resend', ok: true }]);
  assert.equal(sent.length, 0, 'no MX connection');
  assert.equal(calls.length, 1);
  const b = calls[0].body;
  assert.equal(calls[0].auth, 'Bearer test-placeholder'); assert.ok(calls[0].signal, 'request has a time limit');
  assert.equal(b.from, 'CLIA Content Hub <sender@d2c.example.test>');
  assert.deepEqual(b.to, ['person@agency.example.test']); assert.deepEqual(b.cc, ['other@agency.example.test']); assert.equal(b.reply_to, 'r@example.test');
  assert.equal(b.subject, 'S'); assert.equal(b.html, '<img src="cid:clia-lg-logo">');
  assert.deepEqual(b.attachments[1], logo, 'inline logo keeps filename · content · content_type · content_id');
  assert.equal(b.attachments[0].content_id, undefined);
});

test('(c) mixed: LG part goes by MX, outside part by Resend, separately; one side failing does not stop the other', async (t) => {
  withEnv(t, TWO);
  const logs = quiet(t);
  let sent = fakeMx(t);
  let calls = fakeResend(t);
  const r = await mailer.sendMail({ to: ['person@agency.example.test', 'aa.bb@lge.com'], cc: ['cc.dd@lge.com', 'other@agency.example.test'], subject: 'S', text: 't', attachments: [logo] });
  assert.equal(r.transport, 'mx+resend'); assert.deepEqual(r.ids, { mx: '<mx@example.test>', resend: 're_1' });
  assert.deepEqual(r.recipients, [
    { address: 'aa.bb@lge.com', route: 'mx', ok: true }, { address: 'cc.dd@lge.com', route: 'mx', ok: true },
    { address: 'person@agency.example.test', route: 'resend', ok: true }, { address: 'other@agency.example.test', route: 'resend', ok: true },
  ]);
  assert.deepEqual(sent[0].to, ['aa.bb@lge.com']); assert.deepEqual(sent[0].cc, ['cc.dd@lge.com'], 'MX never sees outside addresses');
  assert.deepEqual(calls[0].body.to, ['person@agency.example.test']); assert.deepEqual(calls[0].body.cc, ['other@agency.example.test'], 'Resend never sees LG addresses');
  assert.equal(sent[0].attachments[0].cid, 'clia-lg-logo'); assert.deepEqual(calls[0].body.attachments, [logo]);

  // Resend 실패 → LG 는 그래도 나감
  calls = fakeResend(t, () => new Response('{"message":"nope"}', { status: 500 }));
  const r2 = await mailer.sendMail({ to: ['aa.bb@lge.com', 'person@agency.example.test'], subject: 'S', text: 't' });
  assert.deepEqual(r2.recipients, [{ address: 'aa.bb@lge.com', route: 'mx', ok: true }, { address: 'person@agency.example.test', route: 'resend', ok: false, code: 'resend_server' }]);
  assert.equal(mailer.status().lastError, 'resend_server');

  // MX 실패 → 외부는 그래도 나감 (LG 는 Resend 로 넘어가지 않는다)
  sent = fakeMx(t, () => { throw Object.assign(new Error('Message failed'), { code: 'EMESSAGE', responseCode: 554, response: '554 5.7.1 blocked as spam' }); });
  calls = fakeResend(t);
  const r3 = await mailer.sendMail({ to: ['aa.bb@lge.com', 'person@agency.example.test'], subject: 'S', text: 't' });
  assert.deepEqual(r3.recipients, [{ address: 'aa.bb@lge.com', route: 'mx', ok: false, code: 'spam_blocked' }, { address: 'person@agency.example.test', route: 'resend', ok: true }]);
  assert.equal(calls.length, 1); assert.deepEqual(calls[0].body.to, ['person@agency.example.test']);
  const all = logs.join('\n');
  assert.match(all, /not sent resend_server via=resend to=per\*\*\*@agency\.example\.test/);
  assert.match(all, /not sent spam_blocked via=mx to=aa\.\*\*\*@lge\.com/);
  assert.doesNotMatch(all, /person@|aa\.bb@|test-placeholder|sender@|nope|554/, 'no full address, key or server text in logs');
});

test('(d) LG recipients are never sent through Resend, whatever MX does (0 Resend calls)', async (t) => {
  withEnv(t, TWO);
  quiet(t);
  const calls = fakeResend(t);
  const failures = [
    () => { throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }); },
    () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ESOCKET' }); },
    () => { throw Object.assign(new Error('Message failed'), { code: 'EMESSAGE', responseCode: 451, response: '451 4.7.1 later' }); },
    () => { throw Object.assign(new Error('cert'), { code: 'ESOCKET', message: 'unable to verify the first certificate' }); },
    () => ({ messageId: '<x@example.test>', rejected: ['aa.bb@lge.com', 'cc.dd@lgepartner.com'] }),
  ];
  for (const f of failures) {
    fakeMx(t, f);
    await assert.rejects(mailer.sendMail({ to: ['aa.bb@lge.com'], cc: ['cc.dd@lgepartner.com'], subject: 'S', text: 't' }), (e) => {
      assert.equal(e.transport, 'mx'); assert.ok(e.recipients.every((x) => x.route === 'mx'));
      return true;
    });
  }
  assert.equal(calls.length, 0, 'Resend never called for LG recipients');
});

test('(e) Resend failures are short kinds: no key, 401/403, 422, 429, 5xx, timeout, connection', async (t) => {
  withEnv(t, TWO);
  const logs = quiet(t);
  fakeMx(t);
  for (const [st, kind] of [[401, 'resend_auth'], [403, 'resend_auth'], [422, 'resend_rejected'], [429, 'resend_rate_limited'], [500, 'resend_server'], [503, 'resend_server'], [400, 'resend_error']]) {
    fakeResend(t, () => new Response(`{"message":"secret text person@agency.example.test"}`, { status: st }));
    await assert.rejects(mailer.sendMail({ to: ['person@agency.example.test'], subject: 'S', text: 't' }), (e) => {
      assert.equal(e.code, kind, String(st)); assert.equal(e.transport, 'resend');
      assert.deepEqual(e.recipients, [{ address: 'person@agency.example.test', route: 'resend', ok: false, code: kind }]);
      assert.doesNotMatch(e.message, /secret|person@|test-placeholder/);
      return true;
    });
  }
  fakeResend(t, () => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); });
  await assert.rejects(mailer.sendMail({ to: ['person@agency.example.test'], subject: 'S', text: 't' }), (e) => e.code === 'timeout');
  fakeResend(t, () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); });
  await assert.rejects(mailer.sendMail({ to: ['person@agency.example.test'], subject: 'S', text: 't' }), (e) => e.code === 'connect_failed');
  assert.equal(resend.classify({ code: 'resend_no_key' }), 'resend_no_key');
  assert.equal(resend.TOTAL_MS, 30000);
  delete process.env.RESEND_API_KEY;
  await assert.rejects(resend.send({ to: ['x@agency.example.test'], subject: 'S' }), (e) => e.code === 'resend_no_key');
  assert.doesNotMatch(logs.join('\n'), /secret|person@|test-placeholder/);
});

test('(f) without the Resend settings (or without MX) nothing changes from before', async (t) => {
  quiet(t);
  // MX 만 (키 · 보내는 주소 중 하나라도 없음): 외부는 external_recipient 로 안 나감, Resend 호출 없음
  for (const vals of [{ MAIL_MX_HOST: 'on' }, { MAIL_MX_HOST: 'on', RESEND_API_KEY: 'test-placeholder' }, { MAIL_MX_HOST: 'on', CLIA_MAIL_FROM: 'sender@d2c.example.test' }]) {
    withEnv(t, vals);
    const sent = fakeMx(t);
    const calls = fakeResend(t);
    assert.equal(mailer.routeFor('person@agency.example.test'), 'none');
    await assert.rejects(mailer.sendMail({ to: ['person@agency.example.test'], subject: 'S', text: 't' }), (e) => e.code === 'external_recipient' && e.transport === 'mx' && e.recipients[0].route === 'none');
    const r = await mailer.sendMail({ to: ['aa.bb@lge.com', 'person@agency.example.test'], subject: 'S', text: 't' });
    assert.equal(r.transport, 'mx');
    assert.deepEqual(r.recipients, [{ address: 'aa.bb@lge.com', route: 'mx', ok: true }, { address: 'person@agency.example.test', route: 'none', ok: false, code: 'external_recipient' }]);
    assert.equal(sent.length, 1); assert.equal(calls.length, 0);
  }
  // MX 도 없음: Resend 설정이 있어도 SMTP 하나 (12/16 동작) — 외부도 SMTP 로, Resend 호출 없음
  withEnv(t, { SMTP_HOST: 'smtp.example.test', SMTP_USER: 'box@example.test', SMTP_PASS: 'test-placeholder', RESEND_API_KEY: 'test-placeholder', CLIA_MAIL_FROM: 'sender@d2c.example.test' });
  const sent = fakeMx(t);
  const calls = fakeResend(t);
  assert.equal(mailer.routeFor('person@agency.example.test'), 'smtp');
  const r = await mailer.sendMail({ to: ['person@agency.example.test'], subject: 'S', text: 't' });
  assert.deepEqual(r, { transport: 'smtp', id: '<mx@example.test>' });
  assert.deepEqual(sent[0].from, { name: 'CLIA Content Hub', address: 'box@example.test' });
  assert.equal(calls.length, 0);
});
