// staging 서버 지원 (2026-12-03, staging.js) — 실제 메일 없음 (fetch 를 가짜로), 저장소 변수 없이 진짜 server.js 를 띄워 화면 표시를 본다.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|RESEND_|CLIA_MAIL_FROM$|MAIL_MX_|BULK_ADMIN_EMAIL$|APP_ENV$|MAIL_ALLOW_DOMAINS$)/.test(k)) delete process.env[k];
const ROOT = path.join(__dirname, '..');
const staging = require('../staging');
const envSet = (t, vars) => {
  const old = {}; for (const k of Object.keys(vars)) { old[k] = process.env[k]; if (vars[k] == null) delete process.env[k]; else process.env[k] = vars[k]; }
  t.after(() => { for (const k of Object.keys(old)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
};

test('mail guard: production leaves mail alone; staging keeps only allowed domains (default hsad.co.kr)', (t) => {
  envSet(t, { APP_ENV: null, MAIL_ALLOW_DOMAINS: null });
  const body = { from: 'x', to: ['someone@lge.com'], cc: ['a@hsad.co.kr'], subject: 's' };
  assert.deepEqual(staging.guardMail(body), { body, held: [] }, 'production: unchanged');
  assert.equal(staging.appEnv(), 'production');

  envSet(t, { APP_ENV: 'Staging' });
  assert.ok(staging.isStaging());
  let g = staging.guardMail({ from: 'x', to: ['someone@lge.com', 'Me <me@hsad.co.kr>', 'dev@mail.hsad.co.kr'], cc: ['boss@lge.com'], bcc: 'x@hsad.co.kr.evil.test', subject: 's' });
  assert.deepEqual(g.body.to, ['Me <me@hsad.co.kr>', 'dev@mail.hsad.co.kr'], 'allowed and subdomain kept, display name kept');
  assert.equal(g.body.cc, undefined); assert.equal(g.body.bcc, undefined, 'look-alike domain dropped');
  assert.deepEqual(g.held, ['som***@lge.com', 'bos***@lge.com', 'x***@hsad.co.kr.evil.test']);
  g = staging.guardMail({ to: ['someone@lge.com'], cc: ['a@hsad.co.kr', 'b@hsad.co.kr'] });
  assert.deepEqual([g.body.to, g.body.cc], [['a@hsad.co.kr'], ['b@hsad.co.kr']], 'cc moves up when every "to" is dropped');
  assert.equal(staging.guardMail({ to: ['someone@lge.com'] }).body, null, 'nothing left → not sent');

  envSet(t, { MAIL_ALLOW_DOMAINS: 'example.test, @qa.example' });
  assert.deepEqual(staging.allowDomains(), ['example.test', 'qa.example']);
  assert.equal(staging.guardMail({ to: ['me@hsad.co.kr'] }).body, null, 'the variable replaces the default');
  assert.deepEqual(staging.guardMail({ to: ['me@qa.example'] }).body.to, ['me@qa.example']);
});

test('every Resend call goes through the guard (account, share, done and admin mail)', async (t) => {
  envSet(t, { APP_ENV: 'staging', MAIL_ALLOW_DOMAINS: null, RESEND_API_KEY: 're_dummy_for_test', CLIA_MAIL_FROM: 'CLIA <noreply@example.test>' });
  const calls = [], realFetch = global.fetch;
  global.fetch = async (url, o) => { if (String(url).includes('api.resend.com')) { calls.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ id: 'fake' }) }; } return realFetch(url, o); };
  t.after(() => { global.fetch = realFetch; });
  const jobs = require('../bulk-jobs');
  assert.deepEqual(await jobs.postMail({ to: ['person@lge.com'], subject: 'held' }), { id: null, held: 1 });
  assert.equal(calls.length, 0, 'nothing reached Resend');
  assert.deepEqual(await jobs.postMail({ to: ['qa@hsad.co.kr'], subject: 'ok' }), { id: 'fake' });
  assert.deepEqual(calls.map((c) => c.to), [['qa@hsad.co.kr']]);
  const src = fs.readFileSync(path.join(ROOT, 'bulk-jobs.js'), 'utf8');
  assert.equal((src.match(/api\.resend\.com/g) || []).length, 1, 'one place calls Resend');
  for (const f of fs.readdirSync(ROOT).filter((x) => x.endsWith('.js')).concat(fs.readdirSync(path.join(ROOT, 'auth')).map((x) => 'auth/' + x))) {
    if (f === 'bulk-jobs.js' || f === 'mail-resend.js' || !f.endsWith('.js')) continue;   // mail-resend.js 는 mail-send.js 만 부른다
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /api\.resend\.com/, f + ' must use bulk-jobs postMail');
    if (f !== 'mail-send.js') assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /mail-resend'\)|mail-send'\)\.sendMail/, f + ' must not go around the guard');
  }
  envSet(t, { APP_ENV: null });
  await jobs.postMail({ to: ['person@lge.com'], subject: 'prod' });
  assert.deepEqual(calls.at(-1).to, ['person@lge.com'], 'production sends as before');
});

test('MAIL_MX_HOST: guard first, then LG via MX from clia@lge.com and others via Resend', async (t) => {
  envSet(t, { APP_ENV: 'staging', MAIL_ALLOW_DOMAINS: 'hsad.co.kr,lge.com', MAIL_MX_HOST: 'on', RESEND_API_KEY: 're_dummy_for_test', CLIA_MAIL_FROM: 'clia@example.test' });
  const calls = [], mx = [], realFetch = global.fetch, mailer = require('../mail-send'), jobs = require('../bulk-jobs');
  global.fetch = async (url, o) => { if (String(url).includes('api.resend.com')) { calls.push(JSON.parse(o.body)); return new Response('{"id":"fake"}'); } return realFetch(url, o); };
  let fail = null;
  mailer._setTransport(() => ({ sendMail: async (m) => { if (fail) throw fail; mx.push(m); return { messageId: '<mx>' }; } }));
  t.after(() => { global.fetch = realFetch; mailer._setTransport(null); });
  const r = await jobs.postMail({ to: ['a@lge.com', 'b@hsad.co.kr', 'c@gmail.com'], subject: 's', html: 'h', text: 't' });
  assert.equal(r.transport, 'mx+resend');
  assert.deepEqual([mx[0].to, mx[0].from.address], [['a@lge.com'], 'clia@lge.com']);
  assert.deepEqual([calls[0].to, calls[0].from], [['b@hsad.co.kr'], 'CLIA Content Hub <clia@example.test>']);
  assert.deepEqual(await jobs.postMail({ to: ['c@gmail.com'], subject: 'held' }), { id: null, held: 1 });
  envSet(t, { MAIL_ALLOW_DOMAINS: 'hsad.co.kr' });
  assert.deepEqual(await jobs.postMail({ to: ['a@lge.com'], subject: 'held' }), { id: null, held: 1 }, 'LG is held too unless allowed');
  assert.deepEqual([mx.length, calls.length], [1, 1], 'held mail reaches neither route');
  envSet(t, { MAIL_ALLOW_DOMAINS: 'lge.com' });
  fail = Object.assign(new Error('x'), { code: 'ETIMEDOUT' });
  await assert.rejects(jobs.postMail({ to: ['a@lge.com'], subject: 'x' }), { code: 'timeout' });
  assert.equal(calls.length, 1, 'LG never falls back to Resend');
});

const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
async function boot(t, extra) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-stg-'));
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: tmp, env: { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, PORT: String(port), NODE_ENV: 'test', ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (b) => { log += b; }); child.stderr.on('data', (b) => { log += b; });
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) assert.fail('server exited: ' + log.slice(-2000));
    try { if ((await fetch(base + '/api/health')).ok) break; } catch (_) {}
    if (i > 300) assert.fail('server did not start: ' + log.slice(-2000));
    await new Promise((r) => setTimeout(r, 100));
  }
  return base;
}

test('APP_ENV=staging: STAGING badge and noindex on every screen, env in /api/health; production unchanged', { timeout: 90000 }, async (t) => {
  let base = await boot(t, { APP_ENV: 'staging' });
  assert.equal((await (await fetch(base + '/api/health')).json()).env, 'staging');
  for (const p of ['/clia/', '/bulk/', '/review/', '/archive/', '/shopee-lazada-pdp/', '/clia/index.html', '/guide/']) {   // /auth/ 는 계정 스위치(ACCOUNTS)에 따라 /clia/ 로 갈 수 있어 뺐다
    const r = await fetch(base + p, { redirect: 'manual' });
    assert.equal(r.status, 200, p);
    const h = await r.text();
    assert.equal((h.match(/id="cliaStaging"/g) || []).length, 1, p + ': one badge');
    assert.match(h, /<head[^>]*><meta name="robots" content="noindex,nofollow">/i, p + ': noindex meta');
    assert.match(h, /var\(--clia-warn-soft[^)]*\)[^"]*var\(--clia-warn,/, p + ': clia-ui tokens');
    assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow', p);
  }
  assert.equal((await fetch(base + '/api/health')).headers.get('x-robots-tag'), 'noindex, nofollow', 'API too');
  assert.match(await (await fetch(base + '/robots.txt')).text(), /Disallow: \//);
  for (const p of ['/server.js', '/auth/store.js', '/clia/../server.js', '/clia/%2e%2e/server.js', '/package.json']) assert.equal((await fetch(base + p)).status, 404, p + ' still closed');
  assert.equal((await fetch(base + '/shared/clia-ui.css')).headers.get('content-type').startsWith('text/css'), true, 'other files are served as before');

  base = await boot(t, {});
  assert.equal((await (await fetch(base + '/api/health')).json()).env, 'production');
  const r = await fetch(base + '/clia/');
  const h = await r.text();
  assert.doesNotMatch(h, /id="cliaStaging"/, 'production: no badge');
  assert.doesNotMatch(h, /<head[^>]*><meta name="robots"/i, 'production: no noindex meta');
  assert.equal(r.headers.get('x-robots-tag'), null);
  assert.equal((await fetch(base + '/robots.txt')).status, 404, 'production: no robots.txt (as before)');
});
