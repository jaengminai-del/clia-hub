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
const MAIL_KEYS = ['MAIL_TRANSPORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'RESEND_API_KEY', 'CLIA_MAIL_FROM'];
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

test('admin mail test: admins only, only to their own address, answers transport + ok/kind only', async (t) => {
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
  assert.equal(r.status, 403); assert.equal(r.json.code, 'not_self');
  assert.equal(sent.length, 0);

  r = await post({ to: 'Boss@LGE.com' }, sid);
  assert.equal(r.status, 200); assert.deepEqual(r.json, { transport: 'smtp', ok: true });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ['Boss@LGE.com']); assert.equal(sent[0].subject, 'CLIA mail test'); assert.equal(sent[0].from, 'box@example.test');

  assert.equal((await post({ to: 'boss@lge.com' }, sid)).status, 429, 'one test per 10 seconds');
  const t0 = Date.now();
  t.mock.method(Date, 'now', () => t0 + 11000);
  fail = Object.assign(new Error('Invalid login box@example.test'), { code: 'EAUTH', response: '535 5.7.139 Authentication unsuccessful, basic authentication is disabled' });
  r = await post({ to: 'boss@lge.com' }, sid);
  assert.deepEqual(r.json, { transport: 'smtp', ok: false, error: 'basic_auth_blocked' });
  assert.doesNotMatch(JSON.stringify(r.json), /box@|535|placeholder/);

  // SMTP 를 지우면 Resend 로 (되돌리기)
  for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS']) delete process.env[k];
  Object.assign(process.env, { RESEND_API_KEY: 'test-placeholder', CLIA_MAIL_FROM: 'clia@example.test' });
  const resend = [];
  const realFetch = global.fetch;
  t.mock.method(global, 'fetch', async (u, o) => { if (String(u) === 'https://api.resend.com/emails') { resend.push(JSON.parse(o.body)); return new Response('{"id":"r"}'); } return realFetch(u, o); });
  Date.now.mock.mockImplementation(() => t0 + 22000);
  r = await post({ to: 'boss@lge.com' }, sid);
  assert.deepEqual(r.json, { transport: 'resend', ok: true });
  assert.equal(resend.length, 1); assert.equal(resend[0].from, 'clia@example.test');

  // 아무 설정도 없으면 503 no_mail
  for (const k of ['RESEND_API_KEY', 'CLIA_MAIL_FROM']) delete process.env[k];
  Date.now.mock.mockImplementation(() => t0 + 33000);
  r = await post({ to: 'boss@lge.com' }, sid);
  assert.equal(r.status, 503); assert.equal(r.json.error, 'no_mail');
});
