// 관리자가 정하는 비밀번호에는 길이 · 규칙 검사가 없다 (2026-12-15 장혁님 — 운영에서 5자 12345 가 표에서 빨갛게 막혔다).
//   빈칸(공백만)만 막는다. 사람이 직접 정할 때(가입 · 초대 링크 · 재설정 · 첫 로그인 때 바꾸기 · 비밀번호 변경)는 pwProblem(10자 …) 그대로.
//   관리자가 정한 짧은 비밀번호로 로그인 · /me · 첫 로그인 때 바꾸기 · staging(peer) 로그인. 합성 계정 · 임시 폴더 · 가짜 메일만
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { once } = require('node:events');
const { spawn, execFileSync } = require('node:child_process');
const express = require('express');

process.env.ACCOUNTS = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-auth-pwany-'));
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|AUTH_PEER_URL$|AUTH_PEER_SECRET$|RESEND_API_KEY$)/.test(k)) delete process.env[k];
const store = require('../auth/store');
const guard = require('../auth/guard');
const cstore = require('../crawl-store');
const paste = require('../shared/clia-acc-paste');

async function app(t) {
  store._reset();
  fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.mkdirSync(process.env.AUTH_DIR, { recursive: true });
  t.mock.method(cstore, 'putBuffer', async () => {}); t.mock.method(cstore, 'getBuffer', async () => null);
  await store.load();
  const old = process.env.AUTH_MODE; process.env.AUTH_MODE = 'on';
  const oldVerify = process.env.AUTH_EMAIL_VERIFY; process.env.AUTH_EMAIL_VERIFY = '0';
  t.after(() => {
    if (old === undefined) delete process.env.AUTH_MODE; else process.env.AUTH_MODE = old;
    if (oldVerify === undefined) delete process.env.AUTH_EMAIL_VERIFY; else process.env.AUTH_EMAIL_VERIFY = oldVerify;
  });
  const a = express();
  a.use(express.json());
  a.use(guard.middleware);
  a.use(require('../auth/routes').router);
  a.use((req, res) => res.json({ ok: true }));
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, p, { body, sid } = {}) => {
    const r = await fetch(base + p, { method, redirect: 'manual', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(sid ? { Cookie: `${guard.COOKIE}=${sid}` } : {}), Accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: r.status, json, text, headers: r.headers };
  };
  const boss = (await store.signup({ email: 'boss@lge.com', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ' })).account;
  await store.change(boss.id, boss.id, 'approve', { role: 'admin' }).catch(() => {});
  Object.assign(store.byEmail('boss@lge.com'), { role: 'admin', status: 'active' }); store.saveAccounts();
  return { call, admin: store.newSession(boss.id) };
}
const sidOf = (r) => ((r.headers.get('set-cookie') || '').match(new RegExp(guard.COOKIE + '=([^;]+)')) || [])[1];
const one = (o) => ({ email: 'nara@lge.com', firstName: 'Nara', lastName: 'Park', corporation: 'sg', role: 'editor', corps: ['sg'], mode: 'set', password: '12345', send: false, lang: 'en', ...o });

test('admin sets 12345 (no change at first login): created, signs in (200 · session cookie), /me normal, no change-password screen', async (t) => {
  const ctx = await app(t);
  const r = await ctx.call('POST', '/api/v1/accounts', { sid: ctx.admin, body: one() });
  assert.equal(r.status, 200); assert.ok(!r.text.includes('12345'), 'not in the reply');
  const lg = await ctx.call('POST', '/api/v1/auth/login', { body: { email: 'nara@lge.com', password: '12345' } });
  assert.equal(lg.status, 200); const sid = sidOf(lg); assert.ok(sid, 'session cookie');
  assert.equal(lg.json.user.mustChange, false);
  const me = await ctx.call('GET', '/api/v1/auth/me', { sid });
  assert.equal(me.json.user.email, 'nara@lge.com'); assert.equal(me.json.user.mustChange, false);
  assert.equal((await ctx.call('GET', '/api/v1/products', { sid })).status, 200, 'hub opens — not sent to the change-password screen');
  assert.equal((await ctx.call('POST', '/api/v1/auth/login', { body: { email: 'nara@lge.com', password: '1234' } })).status, 401, 'wrong password still refused');
});

test('Manage → Set password with 3 characters works; a blank or spaces-only password is refused everywhere the admin sets one', async (t) => {
  const ctx = await app(t);
  const id = (await ctx.call('POST', '/api/v1/accounts', { sid: ctx.admin, body: one({ password: 'first pass' }) })).json.account.id;
  let r = await ctx.call('POST', `/api/v1/accounts/${id}/set-password`, { sid: ctx.admin, body: { password: 'abc' } });
  assert.deepEqual([r.status, r.json], [200, { ok: true, sent: false }]);
  assert.equal((await ctx.call('POST', '/api/v1/auth/login', { body: { email: 'nara@lge.com', password: 'abc' } })).status, 200);
  for (const pw of ['', '   ', undefined]) {
    r = await ctx.call('POST', `/api/v1/accounts/${id}/set-password`, { sid: ctx.admin, body: { password: pw } });
    assert.deepEqual([r.status, r.json.code], [400, 'password_required'], JSON.stringify(pw));
    r = await ctx.call('POST', '/api/v1/accounts', { sid: ctx.admin, body: one({ email: 'x' + Math.random().toString(36).slice(2, 8) + '@lge.com', password: pw }) });
    assert.deepEqual([r.status, r.json.code], [400, 'password_required'], JSON.stringify(pw));
  }
  assert.equal((await ctx.call('POST', '/api/v1/auth/login', { body: { email: 'nara@lge.com', password: 'abc' } })).status, 200, 'refused: nothing changed');
  // 화면 검사도 같다 (표 · 계정 하나 · Manage)
  for (const pw of ['12345', 'a', 'nara@lge.com']) assert.equal(paste.adminPwProblem(pw), null, pw);
  for (const pw of ['', '  ', null]) assert.equal(paste.adminPwProblem(pw), 'password_required');
});

test('people setting their own password keep the 10-character rule: change at first login, password change, sign-up, reset link', async (t) => {
  const ctx = await app(t);
  await ctx.call('POST', '/api/v1/accounts', { sid: ctx.admin, body: one({ mustChange: true }) });
  const lg = await ctx.call('POST', '/api/v1/auth/login', { body: { email: 'nara@lge.com', password: '12345' } });
  assert.equal(lg.status, 200); assert.equal(lg.json.user.mustChange, true, 'change-password screen at first login');
  const sid = sidOf(lg);
  // 현재 비밀번호 5자는 받아 주고, 새 비밀번호는 10자 규칙
  let r = await ctx.call('POST', '/api/v1/auth/password', { sid, body: { current: '12345', next: '54321' } });
  assert.deepEqual([r.status, r.json.code], [400, 'password_short']);
  r = await ctx.call('POST', '/api/v1/auth/password', { sid, body: { current: 'wrong', next: 'long enough 10' } });
  assert.equal(r.status >= 400, true, 'wrong current refused');
  r = await ctx.call('POST', '/api/v1/auth/password', { sid, body: { current: '12345', next: 'long enough 10' } });
  assert.equal(r.status, 200);
  const me = await ctx.call('GET', '/api/v1/auth/me', { sid: sidOf(r) });
  assert.equal(me.json.user.mustChange, false);
  // 바꾼 뒤 사용자가 다시 5자로 바꾸려 하면 거절
  r = await ctx.call('POST', '/api/v1/auth/password', { sid: sidOf(r), body: { current: 'long enough 10', next: '12345' } });
  assert.deepEqual([r.status, r.json.code], [400, 'password_short']);
  // 가입 · 재설정 링크도 그대로
  assert.equal((await store.signup({ email: 'new@lge.com', firstName: 'N', lastName: 'W', password: '12345', corporation: 'sg', team: 'T' })).error, 'password_short');
  const link = (await store.forgot('nara@lge.com', '127.0.0.9')).link;
  assert.equal((await store.useToken(link.token, '12345', {})).error, 'password_short');
  assert.ok(!(await store.useToken(link.token, 'reset pass 2026', {})).error);
});

// staging(peer): 운영에서 관리자가 5자로 정한 계정이 staging 로그인 (운영 /api/v1/auth/peer/login 을 거친다) — 진짜 server.js 두 개
const ROOT = path.join(__dirname, '..');
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
async function boot(t, tmp, extra) {
  const port = await freePort();
  const env = { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, PORT: String(port), NODE_ENV: 'test', PYTHON_DOTENV_DISABLED: '1', AUTH_EMAIL_VERIFY: '0', AUTH_DIR: path.join(tmp, 'auth'), AUTH_MODE: 'on', ...extra };
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (b) => { log += b; }); child.stderr.on('data', (b) => { log += b; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) assert.fail('server exited: ' + log.slice(-2000));
    try { if ((await fetch(base + '/api/health')).ok) break; } catch (_) {}
    if (i > 300) assert.fail('server did not start: ' + log.slice(-2000));
    await new Promise((r) => setTimeout(r, 100));
  }
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) { const d = new Promise((r) => child.once('exit', r)); child.kill('SIGKILL'); await d; } });
  return { base, log: () => log };
}
const post = (base, p, body, h) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(h || {}) }, body: JSON.stringify(body || {}), redirect: 'manual' });
const cookie = (r) => (r.headers.get('set-cookie') || '').split(';')[0];

test('staging (peer): a production account the admin set to 12345 signs in on staging', { timeout: 120000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-pwany-peer-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const P = path.join(tmp, 'prod'), S = path.join(tmp, 'stg'); fs.mkdirSync(P); fs.mkdirSync(S);
  const ADMIN = { email: 'peer.admin@example.test', password: 'peer admin pass 1' };
  execFileSync(process.execPath, ['-e', `
    const s = require(${JSON.stringify(path.join(ROOT, 'auth/store.js'))});
    (async () => { const r = await s.signup({ email: ${JSON.stringify(ADMIN.email)}, password: ${JSON.stringify(ADMIN.password)}, firstName: 'Peer', lastName: 'Admin', team: 'QA', corporation: 'hsad', lang: 'en' });
      if (r.error) throw new Error(r.error); Object.assign(s.byEmail(${JSON.stringify(ADMIN.email)}), { role: 'admin', status: 'active' }); s.saveAccounts(); })().catch((e) => { console.error(e); process.exit(1); });`],
  { cwd: P, env: { PATH: process.env.PATH, HOME: P, TMPDIR: P, AUTH_DIR: path.join(P, 'auth') } });
  const SECRET = crypto.randomBytes(24).toString('hex');
  const prod = await boot(t, P, { ADMIN_CONSOLE: 'on', AUTH_PEER_SECRET: SECRET, AUTH_ADMIN_EMAILS: ADMIN.email });
  const stg = await boot(t, S, { ACCOUNTS: 'on', AUTH_PEER_URL: prod.base + '/', AUTH_PEER_SECRET: SECRET, AUTH_ADMIN_EMAILS: ADMIN.email });
  const ad = cookie(await post(prod.base, '/api/v1/auth/login', ADMIN));
  const made = await post(prod.base, '/api/v1/accounts', one({ email: 'short.pw@example.test' }), { cookie: ad });
  assert.equal(made.status, 200, await made.clone().text());
  // 운영 확인 엔드포인트 (서명) 를 그대로
  const body = { email: 'short.pw@example.test', password: '12345', ip: '203.0.113.9' }, ts = String(Date.now());
  const pl = await post(prod.base, '/api/v1/auth/peer/login', body, { 'x-clia-peer': `t=${ts},s=${crypto.createHmac('sha256', SECRET).update(ts + '.' + JSON.stringify(body)).digest('hex')}` });
  assert.equal(pl.status, 200); assert.equal((await pl.json()).account.email, 'short.pw@example.test');
  // staging 로그인 → 운영이 확인 → staging 세션
  const li = await post(stg.base, '/api/v1/auth/login', { email: 'short.pw@example.test', password: '12345' });
  assert.equal(li.status, 200);
  const me = await (await fetch(stg.base + '/api/v1/auth/me', { headers: { cookie: cookie(li) } })).json();
  assert.equal(me.user.email, 'short.pw@example.test'); assert.equal(me.user.mustChange, false);
  assert.ok(!prod.log().includes('12345') && !stg.log().includes('12345'), 'not in either server log');
});

test('sign-in form: no length limit on the password you type to sign in (current-password), only new passwords have minlength', () => {
  const html = fs.readFileSync(path.join(ROOT, 'auth', 'index.html'), 'utf8');
  for (const m of html.matchAll(/field\('(pw|cur)',[^)]*'current-password'([^)]*)\)/g)) assert.ok(!/minlength|pattern/.test(m[2]), m[0]);
  assert.ok(/'new-password',` minlength="\$\{PWMIN\}"`/.test(html), 'new passwords keep the 10-character hint');
  const admin = fs.readFileSync(path.join(ROOT, 'admin', 'accounts', 'index.html'), 'utf8');
  assert.ok(!/CliaAccPaste\.pwProblem/.test(admin), 'admin screens use the blank-only check');
  assert.ok(!/minlength/.test(admin));
});
