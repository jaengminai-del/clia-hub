// MX 직접 발송 (mail-send.js, 2026-12-17): MAIL_MX_HOST 가 있을 때만 · LG 받는 사람(lge.com · lgepartner.com)만 ·
//   외부 받는 사람은 안 나감(external_recipient, 다른 길로 대신 보내지 않음) · 4xx 는 한 번 다시 시도 · 실패 종류
//   전송은 가짜 — 실제 네트워크 · 실제 메일 없음. 주소는 모두 가짜(example.test 모양 또는 lge.com 의 없는 이름)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mailer = require('../mail-send');

const KEYS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'RESEND_API_KEY', 'CLIA_MAIL_FROM', 'MAIL_MX_HOST', 'MAIL_MX_PORT'];
function withEnv(t, vals) {
  const old = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(vals)) process.env[k] = v;
  t.after(() => { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}
const SMTP = { SMTP_HOST: 'smtp.example.test', SMTP_USER: 'box@example.test', SMTP_PASS: 'test-placeholder' };
function fake(t, behave) {
  const sent = [], opts = [];
  mailer._setTransport((o) => { opts.push(o); return { sendMail: async (m) => { sent.push(m); return behave ? behave(m, sent.length) : { messageId: '<x@example.test>', accepted: [].concat(m.to, m.cc || []), rejected: [] }; } }; });
  mailer._setMxRetryMs(0);
  t.after(() => { mailer._setTransport(null); mailer._setMxRetryMs(null); });
  return { sent, opts };
}
function noFetch(t) { const calls = []; t.mock.method(global, 'fetch', async (u) => { calls.push(String(u)); return new Response('{}'); }); return calls; }
function quiet(t) { const logs = []; t.mock.method(console, 'warn', (...a) => logs.push(a.join(' '))); t.mock.method(console, 'log', (...a) => logs.push(a.join(' '))); return logs; }
const logo = { filename: 'lg-logo.png', content: Buffer.from('PNGDATA').toString('base64'), content_type: 'image/png', content_id: 'clia-lg-logo' };

test('(a) LG recipients only: MX host/port 25, no login, STARTTLS if offered with cert check on, sender clia@lge.com, cid logo kept', async (t) => {
  withEnv(t, { ...SMTP, MAIL_MX_HOST: 'on', SMTP_FROM: 'Other <other@example.test>' });
  const { sent, opts } = fake(t);
  const fetches = noFetch(t);
  assert.equal(mailer.transport(), 'mx'); assert.equal(mailer.ready(), true);
  const r = await mailer.sendMail({ from: 'x@example.test', to: ['aa.bb@lge.com'], cc: ['cc.dd@LGEPartner.com'], subject: 'S', html: '<img src="cid:clia-lg-logo">', text: 't', reply_to: 'r@example.test', attachments: [logo] });
  assert.equal(r.transport, 'mx');
  assert.deepEqual(r.recipients, [{ address: 'aa.bb@lge.com', route: 'mx', ok: true }, { address: 'cc.dd@LGEPartner.com', route: 'mx', ok: true }]);
  const o = opts[0];
  assert.equal(o.host, 'lgesmtp.lge.com'); assert.equal(o.port, 25);
  assert.equal(o.auth, undefined, 'no login');
  assert.equal(o.secure, false); assert.equal(o.requireTLS, false); assert.equal(o.ignoreTLS, false);
  assert.notEqual(o.tls.rejectUnauthorized, false, 'certificate check stays on');
  assert.equal(o.connectionTimeout, 15000); assert.equal(o.greetingTimeout, 15000); assert.equal(o.socketTimeout, 30000);
  const m = sent[0];
  assert.deepEqual(m.from, { name: 'CLIA Content Hub', address: 'clia@lge.com' }, 'never SMTP_USER / SMTP_FROM / caller from');
  assert.deepEqual(m.to, ['aa.bb@lge.com']); assert.deepEqual(m.cc, ['cc.dd@LGEPartner.com']); assert.equal(m.replyTo, 'r@example.test');
  assert.equal(m.attachments[0].cid, 'clia-lg-logo'); assert.equal(m.attachments[0].contentType, 'image/png'); assert.equal(m.attachments[0].content.toString(), 'PNGDATA');
  assert.equal(fetches.length, 0);
  // 호스트 · 포트를 직접 줄 수도 있다 (모양이 틀리면 꺼짐 + 경고)
  process.env.MAIL_MX_HOST = 'mx.example.test'; process.env.MAIL_MX_PORT = '2525';
  await mailer.sendMail({ to: ['aa.bb@lge.com'], subject: 'S', text: 't' });
  assert.equal(opts.at(-1).host, 'mx.example.test'); assert.equal(opts.at(-1).port, 2525);
  process.env.MAIL_MX_HOST = 'bad host!';
  assert.equal(mailer.transport(), 'smtp');
  assert.match(mailer.checkConfig(() => {})[0], /MAIL_MX_HOST is not a host name/);
  process.env.MAIL_MX_HOST = '1';
  assert.match(mailer.checkConfig(() => {}).join('\n'), /MX direct sending is ON \(port 2525\).*NOT sent \(external_recipient\)/);
});

test('(b) external recipients only: nothing is sent (no SMTP, no Resend), external_recipient per address, masked log', async (t) => {
  withEnv(t, { ...SMTP, MAIL_MX_HOST: 'on', RESEND_API_KEY: 'test-placeholder' });   // 투 트랙은 RESEND_API_KEY · CLIA_MAIL_FROM 둘 다 있을 때만 (2026-12-17)
  const { sent, opts } = fake(t);
  const fetches = noFetch(t);
  const logs = quiet(t);
  await assert.rejects(mailer.sendMail({ to: ['person@agency.example.test'], cc: ['x@lge.com.example.test'], subject: 'S', text: 't' }), (e) => {
    assert.equal(e.code, 'external_recipient'); assert.equal(e.transport, 'mx');
    assert.deepEqual(e.recipients, [{ address: 'person@agency.example.test', route: 'none', ok: false, code: 'external_recipient' }, { address: 'x@lge.com.example.test', route: 'none', ok: false, code: 'external_recipient' }]);
    return true;
  });
  assert.equal(sent.length, 0); assert.equal(opts.length, 0, 'no SMTP connection either'); assert.equal(fetches.length, 0);
  assert.equal(mailer.status().lastError, 'external_recipient');
  assert.match(logs.join('\n'), /not sent external_recipient via=mx to=per\*\*\*@agency\.example\.test[\s\S]*not sent external_recipient via=mx to=x\*\*\*@lge\.com\.example\.test/);
  assert.doesNotMatch(logs.join('\n'), /person@/);
});

test('(c) mixed: LG recipients get it, the rest come back as not sent; MX partial rejections are per address too', async (t) => {
  withEnv(t, { MAIL_MX_HOST: 'on' });
  const { sent } = fake(t);
  const logs = quiet(t);
  const r = await mailer.sendMail({ to: ['ext@agency.example.test', 'aa.bb@lge.com'], cc: ['other@agency.example.test', 'cc.dd@lge.com'], subject: 'S', text: 't' });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ['aa.bb@lge.com']); assert.deepEqual(sent[0].cc, ['cc.dd@lge.com'], 'external addresses never reach MX');
  assert.deepEqual(r.recipients, [
    { address: 'aa.bb@lge.com', route: 'mx', ok: true }, { address: 'cc.dd@lge.com', route: 'mx', ok: true },
    { address: 'ext@agency.example.test', route: 'none', ok: false, code: 'external_recipient' }, { address: 'other@agency.example.test', route: 'none', ok: false, code: 'external_recipient' },
  ]);
  assert.ok(logs.some((l) => /not sent external_recipient via=mx to=oth\*\*\*@agency\.example\.test/.test(l)));
  // To 가 전부 외부면 LG 참조가 To 로
  await mailer.sendMail({ to: ['ext@agency.example.test'], cc: ['cc.dd@lge.com'], subject: 'S', text: 't' });
  assert.deepEqual(sent.at(-1).to, ['cc.dd@lge.com']); assert.equal(sent.at(-1).cc, undefined);

  // MX 가 한 사람만 거절 (554 5.1.1 User unknown) — 나머지는 나감
  mailer._setTransport(() => ({ sendMail: async (m) => ({ messageId: '<y@example.test>', accepted: ['aa.bb@lge.com'], rejected: ['nobody.zz@lge.com'],
    rejectedErrors: [Object.assign(new Error('Recipient command failed'), { code: 'EENVELOPE', responseCode: 554, response: '554 5.1.1 <nobody.zz@lge.com>: Recipient address rejected: User unknown', recipient: 'nobody.zz@lge.com' })] }) }));
  const r2 = await mailer.sendMail({ to: ['aa.bb@lge.com', 'nobody.zz@lge.com'], subject: 'S', text: 't' });
  assert.deepEqual(r2.recipients, [{ address: 'aa.bb@lge.com', route: 'mx', ok: true }, { address: 'nobody.zz@lge.com', route: 'mx', ok: false, code: 'recipient_unknown' }]);
  assert.ok(logs.some((l) => /not sent recipient_unknown via=mx to=nob\*\*\*@lge\.com/.test(l)));
  assert.ok(!logs.some((l) => /nobody\.zz@|554|User unknown/.test(l)), 'no full address, no server text in logs');
  // 전부 거절이면 「안 나감」 Error (recipients 함께)
  mailer._setTransport(() => ({ sendMail: async () => ({ messageId: '<w@example.test>', accepted: [], rejected: ['nobody.zz@lge.com'] }) }));
  await assert.rejects(mailer.sendMail({ to: ['nobody.zz@lge.com'], subject: 'S', text: 't' }), (e) => e.code === 'recipient_rejected' && e.recipients[0].ok === false);
});

test('(d) 4xx is retried once after a short pause; a second 4xx or a 5xx is not retried', async (t) => {
  withEnv(t, { MAIL_MX_HOST: 'on' });
  quiet(t);
  const temp = () => Object.assign(new Error('Message failed'), { code: 'EMESSAGE', responseCode: 451, response: '451 4.7.1 Try again later' });
  let n = 0;
  fake(t, () => { n++; if (n === 1) throw temp(); return { messageId: '<z@example.test>', rejected: [] }; });
  const r = await mailer.sendMail({ to: ['aa.bb@lge.com'], subject: 'S', text: 't' });
  assert.equal(n, 2); assert.equal(r.transport, 'mx'); assert.deepEqual(r.recipients, [{ address: 'aa.bb@lge.com', route: 'mx', ok: true }]);

  n = 0;
  fake(t, () => { n++; throw temp(); });
  await assert.rejects(mailer.sendMail({ to: ['aa.bb@lge.com'], subject: 'S', text: 't' }), (e) => e.code === 'temp_failure' && e.transport === 'mx' && e.recipients[0].code === 'temp_failure');
  assert.equal(n, 2, 'only one retry');

  n = 0;
  fake(t, () => { n++; throw Object.assign(new Error('Message failed'), { code: 'EMESSAGE', responseCode: 554, response: '554 5.7.1 Message rejected as spam by content filter' }); });
  await assert.rejects(mailer.sendMail({ to: ['aa.bb@lge.com'], subject: 'S', text: 't' }), (e) => e.code === 'spam_blocked');
  assert.equal(n, 1, '5xx is not retried');
});

test('MX failure kinds: user unknown / 4xx / spam block / TLS certificate, existing SMTP kinds unchanged', () => {
  const cases = [
    [{ code: 'EENVELOPE', responseCode: 554, response: '554 5.1.2 <someone@example.test>: Recipient address rejected: User unknown' }, 'recipient_unknown'],
    [{ code: 'EENVELOPE', responseCode: 550, response: '550 5.1.1 User unknown' }, 'recipient_unknown'],
    [{ code: 'EENVELOPE', responseCode: 450, response: '450 4.2.0 Greylisted, please try again' }, 'temp_failure'],
    [{ code: 'EPROTOCOL', response: '421 4.3.2 Service not available, closing channel' }, 'temp_failure'],
    [{ code: 'EMESSAGE', responseCode: 554, response: '554 5.7.1 Service unavailable; client host blocked using a DNSBL' }, 'spam_blocked'],
    [{ code: 'EMESSAGE', responseCode: 550, response: '550 5.7.1 Message rejected due to poor reputation' }, 'spam_blocked'],
    [{ code: 'ESOCKET', message: 'unable to verify the first certificate', reason: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }, 'tls_failed'],
    [{ code: 'ESOCKET', message: "Hostname/IP does not match certificate's altnames" }, 'tls_failed'],
    [{ code: 'external_recipient' }, 'external_recipient'],
    // 기존 (SMTP) 종류는 그대로
    [{ code: 'EENVELOPE', response: '550 5.1.1 Recipient address rejected' }, 'recipient_rejected'],
    [{ code: 'EAUTH', response: '535 5.7.3 Authentication unsuccessful [AADSTS53003: blocked by conditional access]' }, 'aadsts'],
    [{ code: 'ETIMEDOUT', message: 'Connection timeout' }, 'timeout'],
  ];
  for (const [err, kind] of cases) assert.equal(mailer.classify(err), kind, JSON.stringify(err));
});

test('(e) without MAIL_MX_HOST nothing changes: SMTP 587 STARTTLS with login, SMTP_USER sender, every recipient domain', async (t) => {
  withEnv(t, SMTP);
  const { sent, opts } = fake(t);
  assert.equal(mailer.transport(), 'smtp'); assert.equal(mailer.mxOn(), false);
  const r = await mailer.sendMail({ to: ['person@agency.example.test'], cc: ['aa.bb@lge.com'], subject: 'S', text: 't' });
  assert.deepEqual(r, { transport: 'smtp', id: '<x@example.test>' }, 'same result shape as before');
  assert.equal(opts[0].host, 'smtp.example.test'); assert.equal(opts[0].port, 587); assert.equal(opts[0].requireTLS, true); assert.deepEqual(opts[0].auth, { user: 'box@example.test', pass: 'test-placeholder' });
  assert.deepEqual(sent[0].from, { name: 'CLIA Content Hub', address: 'box@example.test' });
  assert.deepEqual(sent[0].to, ['person@agency.example.test']); assert.deepEqual(sent[0].cc, ['aa.bb@lge.com']);
  // MX 가 켜져 있어도 관리자 시험용 port 를 주면 그 한 번은 SMTP
  process.env.MAIL_MX_HOST = 'on';
  const r2 = await mailer.sendMail({ to: ['aa.bb@lge.com'], subject: 'S', text: 't' }, { port: 587 });
  assert.equal(r2.transport, 'smtp'); assert.equal(opts.at(-1).host, 'smtp.example.test');
});
