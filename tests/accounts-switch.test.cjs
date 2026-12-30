// 계정 기능 스위치 ACCOUNTS (2026-12-03, 운영 잠시 원복) — 진짜 server.js 를 세 번 띄운다:
//   켜짐(합성 가입 · 로그인) → 꺼짐(기본: 예전 시연 로그인 · 권한 검사 없음 · 계정 화면/API 닫힘 · 계정 파일 그대로) → 다시 켜짐(같은 계정으로 로그인)
// 저장소 · 메일 변수 없이 띄운다 (env 는 아래에 적은 것만, 작업 폴더는 빈 임시 폴더) — 버킷도 실제 메일도 없다.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

async function boot(t, tmp, extra) {
  const port = await freePort();
  const env = { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, PORT: String(port), NODE_ENV: 'test', PYTHON_DOTENV_DISABLED: '1', AUTH_EMAIL_VERIFY: '0',
    AUTH_DIR: path.join(tmp, 'auth'), AUTH_MODE: 'on', AUTH_ADMIN_EMAILS: 'boot.admin@example.test', AUTH_ADMIN_INVITE: '1', ...extra };
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (b) => { log += b; }); child.stderr.on('data', (b) => { log += b; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) assert.fail('server exited: ' + log.slice(-2000));
    try { if ((await fetch(base + '/api/health')).ok) break; } catch (_) {}
    if (i > 300) assert.fail('server did not start: ' + log.slice(-2000));
    await new Promise((r) => setTimeout(r, 100));
  }
  const stop = async () => { if (child.exitCode === null && child.signalCode === null) { const done = new Promise((r) => child.once('exit', r)); child.kill('SIGKILL'); await done; } };
  t.after(stop);
  return { base, stop, log: () => log };
}
const post = (base, p, body) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), redirect: 'manual' });
const get = (base, p, h) => fetch(base + p, { redirect: 'manual', headers: h || {} });
const snap = (dir) => (fs.existsSync(dir) ? Object.fromEntries(fs.readdirSync(dir).sort().map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')])) : {});

const USER = { email: 'switch.check@example.test', firstName: 'Switch', lastName: 'Check', team: 'QA', corporation: 'hsad', password: 'correct horse 1', password2: 'correct horse 1' };

test('ACCOUNTS: off (default) brings back the demo sign-in and closes accounts; on is unchanged; accounts survive off', { timeout: 120000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-switch-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const authDir = path.join(tmp, 'auth');

  // 1) 켜짐: 지금 main 과 같다 — AUTH_MODE=on 이라 로그인 없이는 401, 합성 가입 · 로그인
  let s = await boot(t, tmp, { ACCOUNTS: 'on' });
  assert.equal((await (await get(s.base, '/api/health')).json()).accounts, 'on');
  let me = await (await get(s.base, '/api/v1/auth/me')).json();
  assert.equal(me.mode, 'on'); assert.equal(me.accounts, true);
  assert.equal((await get(s.base, '/api/v1/products')).status, 401, 'on: permission checks run');
  assert.equal((await get(s.base, '/auth/')).status, 200);
  assert.equal((await post(s.base, '/api/v1/auth/signup', USER)).status, 200, 'synthetic sign-up');
  let li = await post(s.base, '/api/v1/auth/login', { email: USER.email, password: USER.password });
  assert.equal(li.status, 200, 'on: sign in with the account');
  const cookie = (li.headers.get('set-cookie') || '').split(';')[0];
  assert.match(cookie, /^clia_sid=./);
  await s.stop();
  const saved = snap(authDir);
  assert.ok(saved['accounts.json'] && saved['accounts.json'].includes(USER.email), 'account file written while on');
  assert.match(saved['accounts.json'], /boot\.admin@example\.test/, 'seeded admin while on');

  // 2) 꺼짐 (ACCOUNTS · ADMIN_CONSOLE 를 적지 않음 = 기본). AUTH_MODE=on 이어도 권한 검사 없음 · 어드민도 닫힘
  s = await boot(t, tmp, {});
  assert.equal((await (await get(s.base, '/api/health')).json()).accounts, 'off');
  me = await (await get(s.base, '/api/v1/auth/me', { cookie })).json();
  assert.deepEqual(me, { mode: 'off', user: null, accounts: false }, 'me: off, no user even with a session cookie');
  for (const p of ['/api/v1/products', '/api/v1/bulk/config', '/api/v1/review/list?country=th', '/api/v1/archive/list?country=th']) {
    assert.notEqual((await get(s.base, p)).status, 401, p + ': no sign-in needed');
    assert.notEqual((await get(s.base, p)).status, 403, p + ': not blocked');
  }
  for (const p of ['/bulk/', '/review/', '/archive/', '/guide/', '/clia/', '/shopee-lazada-pdp/']) assert.equal((await get(s.base, p)).status, 200, p);
  for (const p of ['/auth/', '/auth/index.html', '/auth/?lang=ko&view=signup', '/accounts/', '/accounts/mails.html', '/accounts', '/admin', '/admin/', '/admin/accounts/', '/admin/accounts/mails.html?lang=ko', '/admin/products/', '/admin/products/?id=imp_x']) {   // 어드민도 (2026-12-03) — 로그인 없는 운영에서 열리면 누구나 쓰게 된다
    const r = await get(s.base, p);
    assert.equal(r.status, 302, p); assert.equal(r.headers.get('location'), '/clia/', p + ' → hub');
  }
  for (const [m, p, b] of [['POST', '/api/v1/auth/login', { email: USER.email, password: USER.password }], ['POST', '/api/v1/auth/signup', { ...USER, email: 'new.one@example.test' }],
    ['POST', '/api/v1/auth/forgot', { email: USER.email }], ['POST', '/api/v1/auth/signup/code', { email: 'x@example.test' }], ['GET', '/api/v1/auth/lists'],
    ['POST', '/api/v1/auth/logout'], ['GET', '/api/v1/accounts'], ['POST', '/api/v1/accounts', { mode: 'open', emails: ['y@example.test'], role: 'viewer' }],
    ['POST', '/api/v1/accounts/u_1/update', { role: 'admin' }], ['GET', '/api/v1/admin/imports'], ['POST', '/api/v1/accounts/u_1/reset-link', { send: true }]]) {
    const r = m === 'GET' ? await get(s.base, p, { cookie }) : await fetch(s.base + p, { method: m, headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(b || {}) });
    assert.equal(r.status, 404, `${m} ${p}`); assert.equal((await r.json()).code, 'accounts_off', `${m} ${p}`);
  }
  // 정적 파일 차단(#156)은 그대로
  for (const p of ['/server.js', '/auth/store.js', '/auth/roles.js', '/auth/guard.js', '/auth/../server.js', '/accounts/x.js', '/admin/admin-shell.js', '/admin/admin.css', '/media-cache/auth/accounts.json', '/package.json', '/tests/auth.test.cjs']) assert.equal((await get(s.base, p)).status, 404, p);
  await s.stop();
  assert.deepEqual(snap(authDir), saved, 'off: account files neither read into new state nor written (no seeding, no sessions, no logs)');
  assert.doesNotMatch(s.log(), /\[auth\] mail/, 'off: no account mail attempted');

  // 3) 다시 켜짐: 기존 계정 · 세션이 그대로
  s = await boot(t, tmp, { ACCOUNTS: 'on' });
  me = await (await get(s.base, '/api/v1/auth/me', { cookie })).json();
  assert.equal(me.user && me.user.email, USER.email, 'the earlier session is back');
  li = await post(s.base, '/api/v1/auth/login', { email: USER.email, password: USER.password });
  assert.equal(li.status, 200, 'the same account signs in again');
  assert.equal((await get(s.base, '/auth/')).status, 200);
  await s.stop();

  // 4) 운영 구조 (2026-12-04): ACCOUNTS off + ADMIN_CONSOLE on — 허브는 시연 그대로, 어드민 · /auth/ 만 진짜 로그인 (같은 계정 파일)
  const crypto = require('node:crypto'), now = Date.now();
  const accs = JSON.parse(fs.readFileSync(path.join(authDir, 'accounts.json'), 'utf8')).accounts;
  const boss = accs.find((a) => a.email === 'boot.admin@example.test');
  assert.equal(boss.role, 'admin');
  const raw = crypto.randomBytes(32).toString('base64url'), sess = JSON.parse(fs.readFileSync(path.join(authDir, 'sessions.json'), 'utf8'));
  sess[crypto.createHash('sha256').update(raw).digest('hex')] = { uid: boss.id, at: now, exp: now + 3600e3 };   // 초대받은 관리자가 로그인한 것처럼 (합성)
  boss.status = 'active'; fs.writeFileSync(path.join(authDir, 'accounts.json'), JSON.stringify({ accounts: accs }));
  fs.writeFileSync(path.join(authDir, 'sessions.json'), JSON.stringify(sess));
  const adm = { cookie: 'clia_sid=' + raw };
  s = await boot(t, tmp, { ADMIN_CONSOLE: 'on' });
  assert.deepEqual(await (await get(s.base, '/api/health')).json().then((h) => [h.accounts, h.admin]), ['off', 'on']);
  // 허브: 시연 그대로 — 관리자 쿠키가 있어도 me 는 accounts:false (clia-auth.js 는 시연), 권한 검사 없음
  me = await (await get(s.base, '/api/v1/auth/me', adm)).json();
  assert.deepEqual([me.mode, me.accounts, me.console, me.signup, me.user && me.user.email], ['off', false, true, false, 'boot.admin@example.test']);
  me = await (await get(s.base, '/api/v1/auth/me')).json();
  assert.deepEqual([me.accounts, me.user], [false, null]);
  for (const p of ['/api/v1/products', '/api/v1/bulk/config', '/api/v1/review/list?country=th']) assert.ok(![401, 403].includes((await get(s.base, p)).status), p + ': hub not blocked');
  for (const p of ['/clia/', '/bulk/', '/review/']) assert.equal((await get(s.base, p)).status, 200, p);
  // 어드민: 로그인 전이면 허브가 아니라 계정 로그인으로 · API 는 401
  for (const p of ['/admin/accounts/', '/admin/products/', '/admin/accounts/mails.html']) {
    const r = await get(s.base, p, { accept: 'text/html' });
    assert.equal(r.status, 302, p); assert.equal(r.headers.get('location'), '/auth/?view=login&next=' + encodeURIComponent(p), p);
  }
  assert.equal((await get(s.base, '/auth/')).status, 200, 'sign-in · reset · invite page');
  for (const p of ['/api/v1/accounts', '/api/v1/admin/imports']) assert.equal((await get(s.base, p)).status, 401, p);
  // 관리자만
  for (const p of ['/admin/accounts/', '/admin/products/', '/admin/admin-shell.js']) assert.equal((await get(s.base, p, adm)).status, 200, p);
  for (const p of ['/api/v1/accounts', '/api/v1/admin/imports']) assert.equal((await get(s.base, p, adm)).status, 200, p);
  li = await post(s.base, '/api/v1/auth/login', { email: USER.email, password: USER.password });
  assert.equal(li.status, 200, 'login works (same lock and session rules)');
  const uc = { cookie: (li.headers.get('set-cookie') || '').split(';')[0], accept: 'text/html' };
  assert.equal((await get(s.base, '/api/v1/accounts', uc)).status, 403, 'not an admin');
  assert.match((await get(s.base, '/admin/accounts/', uc)).headers.get('location') || '', /^\/auth\/\?denied=/);
  // 가입 없음 (초대제) · 정적 파일 차단 그대로
  for (const [p, b] of [['/api/v1/auth/signup', { ...USER, email: 'new.two@example.test' }], ['/api/v1/auth/signup/code', { email: 'x@example.test' }]]) {
    const r = await post(s.base, p, b); assert.equal(r.status, 404, p); assert.equal((await r.json()).code, 'accounts_off', p);
  }
  for (const p of ['/server.js', '/auth/store.js', '/auth/guard.js', '/auth/../server.js', '/media-cache/auth/accounts.json', '/package.json']) assert.equal((await get(s.base, p)).status, 404, p);
});

test('hub page: the demo sign-in text is back; clia-auth.js leaves the hub alone when accounts are off', () => {
  const html = fs.readFileSync(path.join(ROOT, 'clia', 'index.html'), 'utf8');
  assert.match(html, /<div class="clia-login-hint">Demo mode · any email and password will sign you in\.<\/div>/);
  assert.match(html, /'Please enter any email and password \(demo mode\)\.'/);
  const js = fs.readFileSync(path.join(ROOT, 'clia', 'clia-auth.js'), 'utf8');
  assert.match(js, /const off = \(\) => ME\.accounts === false/);
  assert.match(js, /window\.cliaLogin = function \(\) \{ return off\(\) \? demoLogin\(\)/, 'off: no call to /api/v1/auth/login');
  assert.match(js, /function menus\(\) \{\n    if \(off\(\)\) return;/, 'off: no Accounts menu, no account circle, no first sign-in picker');
});

test('ADMIN_CONSOLE screens: /auth/ has no sign-up and leads to Admin; admin pages sign in on /auth/; hub line on Accounts', () => {
  const html = fs.readFileSync(path.join(ROOT, 'auth', 'index.html'), 'utf8');
  assert.equal((html.match(/toAdmin:'/g) || []).length, 5, '5 languages');
  assert.match(html, /const hub=\(\)=>ME\.console\?'\/admin\/':'\/clia\/'/);
  assert.match(html, /linkRow\((ME\.signup===false\?'':|su\?)/);   // 가입이 닫혀 있으면 링크 없음 (staging 은 const su=ME.signup!==false)
  assert.match(html, /if\(v==='signup'(&&ME\.signup!==false\)return signup\(\);|\)return ME\.signup===false\?login\('signup_closed'\):signup\(\);)/);
  for (const f of ['accounts', 'products']) {
    const a = fs.readFileSync(path.join(ROOT, 'admin', f, 'index.html'), 'utf8');
    assert.match(a, /location\.href='\/auth\/\?view=login&next='/, f); assert.doesNotMatch(a, /\/clia\/\?next=/, f);
  }
  const acc = fs.readFileSync(path.join(ROOT, 'admin', 'accounts', 'index.html'), 'utf8');
  assert.match(acc, /<span class="clia-st clia-st-pend" id="hubOff" hidden><\/span>/, 'one line, hub status pill');
  assert.match(fs.readFileSync(path.join(ROOT, 'shared', 'clia-account.js'), 'utf8'), /location\.href = me\.console \? '\/auth\/' : '\/clia\/'/);
});
