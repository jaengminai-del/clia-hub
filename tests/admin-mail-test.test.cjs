// 관리자 메일 시험 (POST /api/v1/admin/mail-test, 2026-12-16): 관리자만 · 받는 주소는 본인 메일 + MAIL_TEST_ALLOW 만 · 응답은 방식 · 성공 · 실패 종류만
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
const MAIL_KEYS = ['MAIL_TEST_ALLOW', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'RESEND_API_KEY', 'CLIA_MAIL_FROM'];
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

test('admin mail test: admins only, to their own address or MAIL_TEST_ALLOW only (default: first allowed, else self), answers transport + ok/kind only', async (t) => {
  const { post, boss, other } = await setup(t);
  Object.assign(process.env, { SMTP_HOST: 'smtp.example.test', SMTP_USER: 'box@example.test', SMTP_PASS: 'test-placeholder' });
  const sent = [];
  let fail = null;
  mailer._setTransport(() => ({ sendMail: async (m) => { if (fail) throw fail; sent.push(m); return { messageId: '<id@example.test>' }; } }));
  t.mock.method(console, 'warn', () => {}); t.mock.method(console, 'log', () => {});

  assert.equal((await post({ to: 'boss@lge.com' })).status, 401, 'not logged in');
  assert.equal((await post({ to: 'other@lge.com' }, store.newSession(other.id))).status, 403, 'not an admin');
  const sid = store.newSession(boss.id);
  let r = await post({ to: 'someone-else@lge.com' }, sid);
  assert.equal(r.status, 403); assert.equal(r.json.code, 'not_allowed');
  assert.equal(sent.length, 0);

  r = await post({ to: 'Boss@LGE.com' }, sid);
  assert.equal(r.status, 200); assert.deepEqual(r.json, { transport: 'smtp', ok: true, to: 'Bos***@LGE.com' });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ['Boss@LGE.com']); assert.equal(sent[0].subject, 'CLIA mail test'); assert.deepEqual(sent[0].from, { name: 'CLIA Content Hub', address: 'box@example.test' });

  assert.equal((await post({ to: 'boss@lge.com' }, sid)).status, 429, 'one test per 10 seconds');
  const t0 = Date.now();
  t.mock.method(Date, 'now', () => t0 + 11000);
  fail = Object.assign(new Error('Invalid login box@example.test'), { code: 'EAUTH', response: '535 5.7.139 Authentication unsuccessful, basic authentication is disabled' });
  r = await post({ to: 'boss@lge.com' }, sid);
  assert.deepEqual(r.json, { transport: 'smtp', ok: false, error: 'basic_auth_blocked', to: 'bos***@lge.com' });
  assert.doesNotMatch(JSON.stringify(r.json), /box@|535|placeholder/);
  fail = null;

  // to 를 안 주면: MAIL_TEST_ALLOW 가 비어 있으면 관리자 본인
  let at = 22000;
  const tick = () => { at += 11000; Date.now.mock.mockImplementation(() => t0 + at); };
  tick(); r = await post({}, sid);
  assert.deepEqual(r.json, { transport: 'smtp', ok: true, to: 'bos***@lge.com' }); assert.deepEqual(sent.at(-1).to, ['boss@lge.com']);
  // MAIL_TEST_ALLOW: 첫 번째가 기본값 · 적힌 주소는 모두 허용 · 그 외는 거절
  process.env.MAIL_TEST_ALLOW = ' tester@partner.example , second@partner.example';
  tick(); r = await post({}, sid);
  assert.deepEqual(r.json, { transport: 'smtp', ok: true, to: 'tes***@partner.example' }); assert.deepEqual(sent.at(-1).to, ['tester@partner.example']);
  tick(); r = await post({ to: 'Second@Partner.example' }, sid);
  assert.equal(r.json.ok, true); assert.deepEqual(sent.at(-1).to, ['Second@Partner.example']);
  tick(); r = await post({ to: 'boss@lge.com' }, sid);
  assert.equal(r.json.ok, true, 'own address stays allowed');
  const before = sent.length;
  tick(); r = await post({ to: 'third@partner.example' }, sid);
  assert.equal(r.status, 403); assert.equal(r.json.code, 'not_allowed'); assert.equal(sent.length, before);
  assert.deepEqual(sent.at(-1).from, { name: 'CLIA Content Hub', address: 'box@example.test' }, 'sender never changes');
  delete process.env.MAIL_TEST_ALLOW;

  // SMTP 가 없으면 Resend 키가 있어도 안 나간다 — 503 no_smtp (다른 길로 대신 보내지 않음)
  for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS']) delete process.env[k];
  Object.assign(process.env, { RESEND_API_KEY: 'test-placeholder', CLIA_MAIL_FROM: 'clia@example.test' });
  const resend = [];
  t.mock.method(global, 'fetch', async (u) => { resend.push(String(u)); return new Response('{}'); });
  tick();
  r = await post({ to: 'boss@lge.com' }, sid);
  assert.equal(r.status, 503); assert.deepEqual(r.json, { transport: 'smtp', ok: false, error: 'no_smtp' });
  assert.equal(resend.length, 0);
});
