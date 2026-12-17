// 관리자 메일 시험 (POST /api/v1/admin/mail-test, 2026-12-16): 관리자만 · 받는 주소는 본인 메일만 · 응답은 방식 · 성공 · 실패 종류만
//   전송은 가짜 (mail-send.js _setTransport · fetch 가짜) — 실제 메일 없음
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');

process.env.ACCOUNTS = 'on';
process.env.AUTH_MODE = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-mailtest-auth-'));
const MAIL_KEYS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'RESEND_API_KEY', 'CLIA_MAIL_FROM', 'MAIL_MX_HOST', 'MAIL_MX_PORT'];
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$)/.test(k) || MAIL_KEYS.includes(k)) delete process.env[k];
const store = require('../auth/store');
const guard = require('../auth/guard');
const cstore = require('../crawl-store');
const mailer = require('../mail-send');

async function setup(t) {
  store._reset();
  fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.mkdirSync(process.env.AUTH_DIR, { recursive: true });
  t.mock.method(cstore, 'putBuffer', async () => {});
  t.mock.method(cstore, 'getBuffer', async () => null);
  t.mock.method(cstore, 'pushPaths', async (ps) => ps.length);
  await store.load();
  const env = process.env.AUTH_ADMIN_EMAILS, inv = process.env.AUTH_ADMIN_INVITE;
  process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com'; process.env.AUTH_ADMIN_INVITE = '0';
  t.after(() => {
    for (const [k, v] of [['AUTH_ADMIN_EMAILS', env], ['AUTH_ADMIN_INVITE', inv]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    for (const k of MAIL_KEYS) delete process.env[k];
    mailer._setTransport(null);
  });
  const boss = (await store.signup({ email: 'boss@lge.com', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ', lang: 'ko' })).account;
  const other = (await store.signup({ email: 'other@lge.com', firstName: 'Ot', lastName: 'Her', password: 'correct horse 1', corporation: 'th', team: 'TH' })).account;
  const a = express();
  a.use(guard.middleware); a.use(require('../auth/routes').router); a.use(require('../admin-routes').router);
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const realFetch = global.fetch;
  const post = async (body, sid) => { const r = await realFetch(base + '/api/v1/admin/mail-test', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(sid ? { Cookie: `${guard.COOKIE}=${sid}` } : {}) }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
  return { post, boss, other };
}

test('admin mail test: admins only, to themselves by default or one other valid address, answers transport + ok/kind only', async (t) => {
  const { post, boss, other } = await setup(t);
  Object.assign(process.env, { SMTP_HOST: 'smtp.example.test', SMTP_USER: 'box@example.test', SMTP_PASS: 'test-placeholder' });
  const sent = [];
  let fail = null;
  mailer._setTransport(() => ({ sendMail: async (m) => { if (fail) throw fail; sent.push(m); return { messageId: '<id@example.test>' }; } }));
  t.mock.method(console, 'warn', () => {}); t.mock.method(console, 'log', () => {});

  assert.equal((await post({ to: 'boss@lge.com' })).status, 401, 'not logged in');
  assert.equal((await post({ to: 'other@lge.com' }, store.newSession(other.id))).status, 403, 'not an admin');
  const sid = store.newSession(boss.id);
  // 2026-12-17: 다른 주소는 한 곳, 메일 형식일 때만 — 아니면 400 bad_to (보내지 않고, 10초 제한도 안 쓴다)
  let r;
  for (const to of ['not-an-address', 'a@example.test, b@example.test', 'a@example.test b@example.test', ['a@example.test'], 'a@example.test\r\nBcc: c@example.test', 'x'.repeat(250) + '@example.test']) {
    r = await post({ to }, sid);
    assert.equal(r.status, 400, JSON.stringify(to).slice(0, 40)); assert.equal(r.json.code, 'bad_to');
  }
  assert.equal(sent.length, 0);

  r = await post({ to: 'Boss@LGE.com' }, sid);
  assert.equal(r.status, 200); assert.deepEqual(r.json, { transport: 'smtp', ok: true, port: 587, to: 'Bos***@LGE.com' });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ['Boss@LGE.com']); assert.equal(sent[0].subject, 'CLIA mail test'); assert.deepEqual(sent[0].from, { name: 'CLIA Content Hub', address: 'box@example.test' });

  assert.equal((await post({ to: 'boss@lge.com' }, sid)).status, 429, 'one test per 10 seconds');
  const t0 = Date.now();
  t.mock.method(Date, 'now', () => t0 + 11000);
  fail = Object.assign(new Error('Invalid login box@example.test'), { code: 'EAUTH', response: '535 5.7.139 Authentication unsuccessful, basic authentication is disabled' });
  r = await post({ to: 'boss@lge.com' }, sid);
  assert.deepEqual(r.json, { transport: 'smtp', ok: false, error: 'basic_auth_blocked', port: 587, to: 'bos***@lge.com' });
  assert.doesNotMatch(JSON.stringify(r.json), /box@|535|placeholder/);
  fail = null;

  // to 를 안 주면 로그인한 관리자 본인에게
  let at = 22000;
  const tick = () => { at += 11000; Date.now.mock.mockImplementation(() => t0 + at); };
  tick(); r = await post({}, sid);
  assert.deepEqual(r.json, { transport: 'smtp', ok: true, port: 587, to: 'bos***@lge.com' }); assert.deepEqual(sent.at(-1).to, ['boss@lge.com']);
  assert.deepEqual(sent.at(-1).from, { name: 'CLIA Content Hub', address: 'box@example.test' }, 'sender never changes');

  // 다른 주소 한 곳 (받는 도메인 시험) — 그 한 곳에만, 제목 · 본문 고정, 로그 · 응답은 가린 주소
  const logs = [];
  console.log.mock.mockImplementation((...a) => logs.push(a.join(' ')));
  tick(); r = await post({ to: 'tester@agency.example.test' }, sid);
  assert.equal(r.status, 200); assert.deepEqual(r.json, { transport: 'smtp', ok: true, port: 587, to: 'tes***@agency.example.test' });
  assert.deepEqual(sent.at(-1).to, ['tester@agency.example.test']);
  assert.equal(sent.at(-1).subject, 'CLIA mail test'); assert.match(sent.at(-1).text, /^CLIA mail test via smtp\.$/);
  assert.ok(logs.some((l) => /mail test sent .*to=tes\*\*\*@agency\.example\.test/.test(l)));
  assert.ok(!logs.some((l) => l.includes('tester@')), 'full address never logged');
  assert.equal((await post({ to: 'tester@agency.example.test' }, sid)).status, 429, 'same 10-second limit');

  // SMTP 가 없으면 Resend 키가 있어도 안 나간다 — 503 no_smtp (다른 길로 대신 보내지 않음)
  for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS']) delete process.env[k];
  Object.assign(process.env, { RESEND_API_KEY: 'test-placeholder', CLIA_MAIL_FROM: 'clia@example.test' });
  const resend = [];
  t.mock.method(global, 'fetch', async (u) => { resend.push(String(u)); return new Response('{}'); });
  tick();
  r = await post({ to: 'boss@lge.com' }, sid);
  assert.equal(r.status, 503); assert.deepEqual(r.json, { transport: 'smtp', ok: false, error: 'no_smtp', port: 587 });
  assert.equal(resend.length, 0);
});

test('admin mail test port: 25 / 465 / 587 / 2525 once only, 465 is TLS from the start, mode=plain only on 25; failures keep their kinds', async (t) => {
  const { post, boss } = await setup(t);
  Object.assign(process.env, { SMTP_HOST: 'mail.example.test', SMTP_USER: 'box@example.test', SMTP_PASS: 'test-placeholder' });
  const opts = [], sent = [];
  let fail = null;
  mailer._setTransport((o) => { opts.push(o); return { sendMail: async (m) => { if (fail) throw fail; sent.push(m); return { messageId: '<id@example.test>' }; } }; });
  const logs = [];
  t.mock.method(console, 'warn', (...a) => logs.push(a.join(' '))); t.mock.method(console, 'log', (...a) => logs.push(a.join(' ')));
  const sid = store.newSession(boss.id);
  const t0 = Date.now();
  let at = 0;
  t.mock.method(Date, 'now', () => t0 + at);
  const send = async (body) => { at += 11000; return post(body, sid); };

  // 허용 값만 (그 밖은 400 — 보내지 않는다)
  for (const port of [24, 443, '587x', 0, 99999]) {
    const r = await send({ port });
    assert.equal(r.status, 400, String(port)); assert.equal(r.json.code, 'bad_port');
  }
  for (const body of [{ mode: 'plain' }, { port: 587, mode: 'plain' }, { port: 465, mode: 'plain' }, { port: 25, mode: 'tls' }]) {
    const r = await send(body);
    assert.equal(r.status, 400, JSON.stringify(body)); assert.equal(r.json.code, 'bad_mode');
  }
  assert.equal(sent.length, 0); assert.equal(opts.length, 0);

  // 포트별 접속 방식 (그 한 번만 새 연결)
  const cases = [[25, { secure: false, requireTLS: true }], [465, { secure: true, requireTLS: false }], [587, { secure: false, requireTLS: true }], [2525, { secure: false, requireTLS: true }]];
  for (const [port, want] of cases) {
    const r = await send({ port: String(port) });
    assert.deepEqual(r.json, { transport: 'smtp', ok: true, port, to: 'bos***@lge.com' });
    const o = opts.at(-1);
    assert.equal(o.port, port); assert.equal(o.host, 'mail.example.test'); assert.equal(o.secure, want.secure, String(port)); assert.equal(o.requireTLS, want.requireTLS, String(port));
    assert.equal(o.connectionTimeout, 15000);
  }
  // 25 + mode=plain: STARTTLS 를 강제하지 않는다 (있으면 nodemailer 가 쓴다)
  let r = await send({ port: 25, mode: 'plain' });
  assert.deepEqual(r.json, { transport: 'smtp', ok: true, port: 25, to: 'bos***@lge.com' });
  assert.equal(opts.at(-1).secure, false); assert.equal(opts.at(-1).requireTLS, false); assert.notEqual(opts.at(-1).ignoreTLS, true);
  assert.deepEqual(sent.at(-1).from, { name: 'CLIA Content Hub', address: 'box@example.test' }, 'sender never changes');

  // 운영 발송은 그대로: SMTP_PORT(기본 587) · STARTTLS 필수 — 시험 포트가 남지 않는다
  const n = opts.length;
  await mailer.sendMail({ to: ['x@example.test'], subject: 'S', text: 't' });
  await mailer.sendMail({ to: ['x@example.test'], subject: 'S', text: 't' });
  assert.equal(opts.length, n + 1, 'production transport is created once and reused');
  assert.equal(opts.at(-1).port, 587); assert.equal(opts.at(-1).requireTLS, true);
  // plain 은 25 에서만 · 허용 밖 포트는 mail-send 에서도 거절
  for (const o of [{ port: 587, plain: true }, { port: 443 }]) await assert.rejects(mailer.sendMail({ to: ['x@example.test'], subject: 'S', text: 't' }, o), (e) => e.code === 'bad_port');

  // 실패 종류: 연결 실패 · 시간 초과 · 로그인 거부가 구분된다 (port 도 함께)
  for (const [err, kind] of [
    [Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:2525'), { code: 'ESOCKET' }), 'connect_failed'],
    [Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' }), 'timeout'],
    [Object.assign(new Error('Invalid login: 535 Authentication failed'), { code: 'EAUTH', responseCode: 535, response: '535 Authentication failed' }), 'auth_rejected'],
  ]) {
    fail = err;
    r = await send({ port: 2525 });
    assert.deepEqual(r.json, { transport: 'smtp', ok: false, error: kind, port: 2525, to: 'bos***@lge.com' });
  }
  fail = null;
  const all = logs.join('\n');
  assert.match(all, /mail test failed via=smtp port=2525 auth_rejected/);
  assert.doesNotMatch(all, /test-placeholder|box@example\.test|boss@lge\.com/, 'no password, no full addresses in logs');
});

// 2026-12-17: MAIL_MX_HOST 가 있으면 시험도 MX 직접 발송 길로 — 응답 transport 'mx' · MX 포트. 외부 주소는 안 나감(external_recipient). port 를 주면 SMTP 시험
test('admin mail test over MX: transport mx, LG address goes out from clia@lge.com, outside address is not sent, port forces SMTP', async (t) => {
  const { post, boss } = await setup(t);
  Object.assign(process.env, { MAIL_MX_HOST: 'on' });   // SMTP 설정 없음 — MX 길은 로그인이 필요 없다
  const opts = [], sent = [];
  mailer._setTransport((o) => { opts.push(o); return { sendMail: async (m) => { sent.push(m); return { messageId: '<id@example.test>', rejected: [] }; } }; });
  const logs = [];
  t.mock.method(console, 'warn', (...a) => logs.push(a.join(' '))); t.mock.method(console, 'log', (...a) => logs.push(a.join(' ')));
  const sid = store.newSession(boss.id);
  const t0 = Date.now();
  let at = 0;
  t.mock.method(Date, 'now', () => t0 + at);
  const send = async (body) => { at += 11000; return post(body, sid); };

  let r = await send({});
  assert.equal(r.status, 200); assert.deepEqual(r.json, { transport: 'mx', route: 'mx', ok: true, port: 25, to: 'bos***@lge.com' });
  assert.equal(opts.at(-1).host, 'lgesmtp.lge.com'); assert.equal(opts.at(-1).auth, undefined);
  assert.deepEqual(sent.at(-1).from, { name: 'CLIA Content Hub', address: 'clia@lge.com' });
  assert.equal(sent.at(-1).subject, 'CLIA mail test'); assert.match(sent.at(-1).text, /^CLIA mail test via mx\.$/);
  assert.equal((await post({}, sid)).status, 429, 'same 10-second limit');

  const n = sent.length;
  r = await send({ to: 'tester@agency.example.test' });
  assert.deepEqual(r.json, { transport: 'mx', route: 'none', ok: false, error: 'external_recipient', port: 25, to: 'tes***@agency.example.test' });
  assert.equal(sent.length, n, 'outside address never sent');

  // port 를 주면 SMTP 시험 — SMTP 설정이 없으니 503 no_smtp
  r = await send({ port: 587 });
  assert.equal(r.status, 503); assert.deepEqual(r.json, { transport: 'smtp', ok: false, error: 'no_smtp', port: 587 });
  assert.ok(!logs.join('\n').includes('tester@'), 'full address never logged');
});

// 투 트랙 (2026-12-17): MX 가 켜져 있고 RESEND_API_KEY · CLIA_MAIL_FROM 이 있으면 외부 주소 시험은 route resend (LG 주소는 그대로 mx)
test('admin mail test two-track: outside address goes via resend with route shown, LG address stays on mx, failures keep short kinds', async (t) => {
  const { post, boss } = await setup(t);
  Object.assign(process.env, { MAIL_MX_HOST: 'on', RESEND_API_KEY: 'test-placeholder', CLIA_MAIL_FROM: 'Sender <sender@d2c.example.test>' });
  const sent = [];
  mailer._setTransport(() => ({ sendMail: async (m) => { sent.push(m); return { messageId: '<id@example.test>', rejected: [] }; } }));
  const calls = [];
  let status = 200;
  t.mock.method(global, 'fetch', async (url, o) => { if (!String(url).startsWith('https://api.resend.com/')) throw new Error('unexpected fetch'); calls.push(JSON.parse(o.body)); return new Response(status === 200 ? '{"id":"r1"}' : '{"message":"no"}', { status }); });
  const logs = [];
  t.mock.method(console, 'warn', (...a) => logs.push(a.join(' '))); t.mock.method(console, 'log', (...a) => logs.push(a.join(' ')));
  const sid = store.newSession(boss.id);
  const t0 = Date.now();
  let at = 0;
  t.mock.method(Date, 'now', () => t0 + at);
  // post() 는 진짜 fetch 를 쓴다 (setup 이 잡아 둔 realFetch)
  const send = async (body) => { at += 11000; return post(body, sid); };

  let r = await send({ to: 'tester@agency.example.test' });
  assert.equal(r.status, 200); assert.deepEqual(r.json, { transport: 'resend', route: 'resend', ok: true, to: 'tes***@agency.example.test' });
  assert.equal(calls.length, 1); assert.deepEqual(calls[0].to, ['tester@agency.example.test']);
  assert.equal(calls[0].from, 'CLIA Content Hub <sender@d2c.example.test>'); assert.equal(calls[0].subject, 'CLIA mail test');
  assert.equal(sent.length, 0, 'outside address never goes to MX');
  assert.equal((await post({ to: 'tester@agency.example.test' }, sid)).status, 429, 'same 10-second limit');

  r = await send({});
  assert.deepEqual(r.json, { transport: 'mx', route: 'mx', ok: true, port: 25, to: 'bos***@lge.com' });
  assert.equal(calls.length, 1, 'LG address never goes to Resend'); assert.equal(sent.length, 1);

  status = 422;
  r = await send({ to: 'tester@agency.example.test' });
  assert.deepEqual(r.json, { transport: 'resend', route: 'resend', ok: false, error: 'resend_rejected', to: 'tes***@agency.example.test' });
  const all = logs.join('\n');
  assert.doesNotMatch(all, /tester@|test-placeholder|sender@/, 'no full address, no key in logs');
});
