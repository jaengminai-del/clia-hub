// 회원 가입 스위치 AUTH_SIGNUP (2026-12-03) — 합성 계정 · 임시 폴더만, 실제 메일 없음 (메일 변수 없음 → 보내기는 기록만)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');

process.env.ACCOUNTS = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-signup-'));
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|RESEND_|CLIA_MAIL_FROM$)/.test(k)) delete process.env[k];
process.env.AUTH_EMAIL_VERIFY = '0';
const store = require('../auth/store');
const guard = require('../auth/guard');
const cstore = require('../crawl-store');
const ROOT = path.join(__dirname, '..');

async function setup(t, signup) {
  const keep = {}; for (const k of ['AUTH_SIGNUP', 'AUTH_MODE', 'AUTH_ADMIN_EMAILS']) keep[k] = process.env[k];
  t.after(() => { for (const k of Object.keys(keep)) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; } });
  if (signup === undefined) delete process.env.AUTH_SIGNUP; else process.env.AUTH_SIGNUP = signup;
  process.env.AUTH_MODE = 'on'; process.env.AUTH_ADMIN_EMAILS = 'boss@hsad.co.kr';
  store._reset();
  fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.mkdirSync(process.env.AUTH_DIR, { recursive: true });
  t.mock.method(cstore, 'putBuffer', async () => {}); t.mock.method(cstore, 'getBuffer', async () => null);
  await store.load();
  const a = express(); a.use(express.json()); a.use(guard.middleware); a.use(require('../auth/routes').router);
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, p, { body, sid } = {}) => {
    const r = await fetch(base + p, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(sid ? { Cookie: `${guard.COOKIE}=${sid}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json().catch(() => null), cookie: r.headers.get('set-cookie') || '' };
  };
  // 첫 관리자 (AUTH_ADMIN_EMAILS — 서버가 시작할 때 만든다, 비밀번호 없음)
  const boss = store.byEmail('boss@hsad.co.kr');
  const sent = []; t.mock.method(require('../bulk-jobs'), 'postMail', async (m) => { sent.push(m); return { id: 'fake' }; });   // 실제 메일 없음
  return { call, boss, sent };
}
const ME = { email: 'new.person@hsad.co.kr', firstName: 'New', lastName: 'Person', team: 'QA', corporation: 'hsad', password: 'correct horse 1', password2: 'correct horse 1' };
const P = { firstName: 'Invited', lastName: 'Person', team: 'TH OBS', corporation: 'th', password: 'invited pass 1', password2: 'invited pass 1' };

test('AUTH_SIGNUP=off: sign-up API closed (403 signup_closed); invites, the first admin and "Forgot password?" still work', async (t) => {
  const { call, boss, sent } = await setup(t, 'off');
  let r = await call('GET', '/api/v1/auth/me');
  assert.equal(r.json.signup, false);
  r = await call('POST', '/api/v1/auth/signup/code', { body: { email: ME.email } });
  assert.deepEqual([r.status, r.json.code], [403, 'signup_closed']);
  r = await call('POST', '/api/v1/auth/signup', { body: ME });
  assert.deepEqual([r.status, r.json.code], [403, 'signup_closed']);
  assert.equal(store.byEmail(ME.email), null, 'no account made');

  // 첫 관리자: 「Forgot password?」 → 링크로 비밀번호 (초대 메일 없이)
  assert.ok(boss && boss.status === 'active' && boss.role === 'admin' && !boss.pw, 'seeded admin, no password yet');
  r = await call('POST', '/api/v1/auth/forgot', { body: { email: boss.email, lang: 'en' } });
  assert.equal(r.status, 200);
  const mail = sent.find((m) => m.to[0] === boss.email);
  assert.ok(mail, 'reset mail built (fake sender)');
  const tok = /\/auth\/#reset=([A-Za-z0-9_-]{43})/.exec(mail.text)[1];
  r = await call('POST', '/api/v1/auth/reset', { body: { token: tok, firstName: 'Boss', lastName: 'Kim', team: 'HQ', corporation: 'hsad', password: 'boss password 1', password2: 'boss password 1' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await call('POST', '/api/v1/auth/login', { body: { email: boss.email, password: 'boss password 1' } });
  assert.equal(r.status, 200, 'first admin signs in');
  const sid = /clia_sid=([^;]+)/.exec(r.cookie)[1];

  // 관리자 초대 → 받기 (가입이 닫혀 있어도)
  r = await call('POST', '/api/v1/accounts', { sid, body: { mode: 'open', emails: 'invited@hsad.co.kr', role: 'viewer', corps: ['th'], send: false, lang: 'en' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const inv = r.json.results[0];
  assert.ok(inv.ok && inv.url, 'invite link');
  const itok = /#invite=([A-Za-z0-9_-]+)/.exec(inv.url)[1];
  r = await call('POST', '/api/v1/auth/reset', { body: { token: itok, ...P } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.accepted, true);
  r = await call('POST', '/api/v1/auth/login', { body: { email: 'invited@hsad.co.kr', password: P.password } });
  assert.equal(r.status, 200, 'invited person signs in');
  // 이미 있는 계정의 「Forgot password?」
  r = await call('POST', '/api/v1/auth/forgot', { body: { email: 'invited@hsad.co.kr' } });
  assert.deepEqual([r.status, r.json.ok], [200, true]);
  assert.ok(store.events({ target: store.byEmail('invited@hsad.co.kr').id }).some((e) => e.type === 'reset_mail'), 'reset link made');
});

test('AUTH_SIGNUP unset (default on): sign-up works as before', async (t) => {
  const { call } = await setup(t, undefined);
  assert.equal((await call('GET', '/api/v1/auth/me')).json.signup, true);
  assert.equal((await call('POST', '/api/v1/auth/signup/code', { body: { email: ME.email } })).status, 200);
  const r = await call('POST', '/api/v1/auth/signup', { body: ME });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(store.byEmail(ME.email).status, 'pending');
});

test('screens: sign-up link and view hidden when closed, message in 5 languages', () => {
  const html = fs.readFileSync(path.join(ROOT, 'auth', 'index.html'), 'utf8');
  assert.equal((html.match(/signup_closed:'[^']+'/g) || []).length, 5, 'en ko th de ar');
  assert.match(html, /signup_closed:'Sign-up is closed\. Ask an admin to invite you\.'/);
  assert.match(html, /const su=ME\.signup!==false;/);
  assert.match(html, /linkRow\(su\?`<button class="clia-link" type="button" id="toS">/, 'login card: "Create an account" only when open');
  assert.match(html, /if\(v==='signup'\)return ME\.signup===false\?login\('signup_closed'\):signup\(\);/, '/auth/?view=signup → sign-in with the note');
  const hub = fs.readFileSync(path.join(ROOT, 'clia', 'clia-auth.js'), 'utf8');
  assert.match(hub, /\$\{ME\.signup === false \? '' : `<a class="clia-link" id="loginSignup"/, 'hub sign-in card: no "Create an account" when closed');
});
