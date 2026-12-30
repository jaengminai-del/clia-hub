// 계정 원본은 하나 (2026-12-04, auth/peer.js) — 진짜 server.js 를 두 개 띄운다:
//   운영 (ACCOUNTS off + ADMIN_CONSOLE on + AUTH_PEER_SECRET) · staging (ACCOUNTS on + AUTH_PEER_URL + 같은 비밀값)
// 합성 계정만 · 버킷 · 메일 변수 없음 (env 는 아래에 적은 것만, 작업 폴더는 빈 임시 폴더). 비밀값도 테스트에서 만든 임의 값
const test = require('node:test');
const assert = require('node:assert');
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const SECRET = crypto.randomBytes(24).toString('hex');   // 48자 · 테스트마다 새로
const ADMIN = { email: 'peer.admin@example.test', password: 'peer admin pass 1' };
const OP = { email: 'peer.op@example.test', password: 'peer operator 1' };
const LOCAL = { email: 'staging.only@example.test', password: 'staging only 1' };

// 계정 파일 만들기 (서버 없이 auth/store.js 로) — 가입 · 역할만
function seed(dir, cwd, people) {
  execFileSync(process.execPath, ['-e', `
    const s = require(${JSON.stringify(path.join(ROOT, 'auth/store.js'))});
    (async () => {
      for (const p of ${JSON.stringify(people)}) {
        const r = await s.signup({ email: p.email, password: p.password, firstName: 'Peer', lastName: 'Check', team: 'QA', corporation: 'hsad', lang: 'en' });
        if (r.error) throw new Error(r.error);
        if (p.role) { Object.assign(s.byEmail(p.email), { role: p.role, corps: p.corps || [], status: 'active' }); s.saveAccounts(); }
        if (p.session) console.log(s.newSession(s.byEmail(p.email).id));
      }
    })().catch((e) => { console.error(e); process.exit(1); });`], { cwd, env: { PATH: process.env.PATH, HOME: cwd, TMPDIR: cwd, AUTH_DIR: dir }, encoding: 'utf8' });
}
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
  const stop = async () => { if (child.exitCode === null && child.signalCode === null) { const done = new Promise((r) => child.once('exit', r)); child.kill('SIGKILL'); await done; } };
  t.after(stop);
  return { base, stop };
}
const post = (base, p, body, h) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(h || {}) }, body: JSON.stringify(body || {}), redirect: 'manual' });
const get = (base, p, h) => fetch(base + p, { redirect: 'manual', headers: h || {} });
const sid = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const signed = (secret, body) => { const t = String(Date.now()); return { 'x-clia-peer': `t=${t},s=${crypto.createHmac('sha256', secret).update(t + '.' + JSON.stringify(body)).digest('hex')}` }; };
const accounts = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8')).accounts;

test('peer accounts: staging signs in with production accounts; production stays the only source', { timeout: 120000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-peer-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const P = path.join(tmp, 'prod'), S = path.join(tmp, 'stg');
  fs.mkdirSync(P); fs.mkdirSync(S);
  seed(path.join(P, 'auth'), P, [{ ...ADMIN, role: 'admin' }, { ...OP, role: 'operator', corps: ['th'] }]);
  const oldSid = seed(path.join(S, 'auth'), S, [{ ...ADMIN, role: 'admin' }, { ...LOCAL, role: 'viewer', session: true }]) || '';
  const stagingAdminId = accounts(path.join(S, 'auth')).find((a) => a.email === ADMIN.email).id;
  const prodBefore = fs.readFileSync(path.join(P, 'auth', 'accounts.json'), 'utf8');

  const prod = await boot(t, P, { ADMIN_CONSOLE: 'on', AUTH_PEER_SECRET: SECRET, AUTH_ADMIN_EMAILS: ADMIN.email });
  const stg = await boot(t, S, { ACCOUNTS: 'on', AUTH_PEER_URL: prod.base + '/', AUTH_PEER_SECRET: SECRET, AUTH_PEER_REFRESH_MS: '1000', AUTH_ADMIN_EMAILS: ADMIN.email });

  assert.equal((await (await get(prod.base, '/api/health')).json()).peer, 'source');
  assert.equal((await (await get(stg.base, '/api/health')).json()).peer, 'copy');
  // 운영: 서명 없는 · 다른 비밀값 · 오래된 요청은 401
  const body = { email: ADMIN.email, password: ADMIN.password, ip: '203.0.113.9' };
  assert.equal((await post(prod.base, '/api/v1/auth/peer/login', body)).status, 401, 'no signature');
  assert.equal((await post(prod.base, '/api/v1/auth/peer/login', body, signed('x'.repeat(40), body))).status, 401, 'other secret');
  const old = String(Date.now() - 10 * 60 * 1000);
  assert.equal((await post(prod.base, '/api/v1/auth/peer/login', body, { 'x-clia-peer': `t=${old},s=${crypto.createHmac('sha256', SECRET).update(old + '.' + JSON.stringify(body)).digest('hex')}` })).status, 401, 'stale');
  const pl = await post(prod.base, '/api/v1/auth/peer/login', body, signed(SECRET, body));
  assert.equal(pl.status, 200); const pv = (await pl.json()).account;
  assert.equal(pv.email, ADMIN.email); assert.equal(pv.role, 'admin');
  assert.ok(!('pw' in pv) && !('failed' in pv) && !('lockUntil' in pv), 'no password data leaves production');
  assert.ok(!sid(pl), 'no production session from a peer check');
  // staging 쪽 (AUTH_PEER_URL 이 있으면) 은 운영 엔드포인트를 받지 않는다
  assert.equal((await post(stg.base, '/api/v1/auth/peer/login', body, signed(SECRET, body))).status, 404);

  // staging: 가입 없음 · 운영 주소
  const me0 = await (await get(stg.base, '/api/v1/auth/me')).json();
  assert.equal(me0.signup, false); assert.equal(me0.peer, prod.base);
  // 예전 staging 세션 (운영 계정이 아닌 사람) 은 더 이상 통하지 않는다
  assert.equal((await (await get(stg.base, '/api/v1/auth/me', { cookie: 'clia_sid=' + oldSid.trim() })).json()).user, null, 'staging-only session dropped');
  // staging 에만 있는 계정 · 틀린 비밀번호 → bad_login (운영이 모른다)
  assert.equal((await post(stg.base, '/api/v1/auth/login', LOCAL)).status, 401);
  assert.equal((await (await post(stg.base, '/api/v1/auth/login', { email: ADMIN.email, password: 'wrong wrong 1' })).json()).code, 'bad_login');

  // 같은 메일 · 비밀번호로 staging 로그인 → staging 의 같은 계정(id) 에 운영 계정이 이어진다
  let li = await post(stg.base, '/api/v1/auth/login', ADMIN);
  assert.equal(li.status, 200); const adminCookie = sid(li);
  let sa = accounts(path.join(S, 'auth')).find((a) => a.email === ADMIN.email);
  assert.equal(sa.id, stagingAdminId, 'existing staging account kept (same id)');
  assert.equal(sa.peerId, pv.id); assert.equal(sa.pw, null, 'staging keeps no password'); assert.equal(sa.role, 'admin');
  assert.equal((await get(stg.base, '/api/v1/accounts', { cookie: adminCookie })).status, 200, 'admin opens staging admin');
  assert.equal((await get(stg.base, '/admin/accounts/', { cookie: adminCookie })).status, 200);

  // 운영 계정 (operator) 은 역할 그대로 staging 에 — 어드민 화면은 Admin 만
  li = await post(stg.base, '/api/v1/auth/login', OP);
  assert.equal(li.status, 200); const opCookie = sid(li);
  const opMe = (await (await get(stg.base, '/api/v1/auth/me', { cookie: opCookie })).json()).user;
  assert.equal(opMe.role, require('../auth/store.js').peerRole('operator')); assert.deepEqual(opMe.corps, ['th']);   // 역할 표가 다르면 (staging) 비슷한 이름으로
  assert.equal((await get(stg.base, '/api/v1/accounts', { cookie: opCookie })).status, 403, 'non-admin: no admin');
  assert.notEqual((await get(stg.base, '/api/v1/products', { cookie: opCookie })).status, 401, 'non-admin: staging hub');

  // 계정을 바꾸는 것은 운영 어드민에서 (409 peer_managed)
  for (const [p, b] of [['/api/v1/auth/signup', { ...LOCAL, email: 'new@example.test' }], ['/api/v1/auth/forgot', { email: OP.email }], ['/api/v1/auth/password', { current: OP.password, next: 'another pass 12' }],
    ['/api/v1/accounts', { mode: 'open', emails: ['z@example.test'], role: 'viewer' }], [`/api/v1/accounts/${sa.id}/suspend`, {}]]) {
    const r = await post(stg.base, p, b, { cookie: adminCookie });
    assert.equal(r.status, 409, p); const j = await r.json(); assert.equal(j.code, 'peer_managed', p); assert.equal(j.manage, prod.base + '/admin/accounts/');
  }

  // 운영 어드민에서 operator 를 중지 → staging 세션도 (다시 읽을 때) 막힌다 · 새 로그인도 안 된다
  li = await post(prod.base, '/api/v1/auth/login', ADMIN);
  assert.equal(li.status, 200, 'same email + password on production admin'); const prodAdmin = sid(li);
  const opProdId = accounts(path.join(P, 'auth')).find((a) => a.email === OP.email).id;
  assert.equal((await post(prod.base, `/api/v1/accounts/${opProdId}/suspend`, {}, { cookie: prodAdmin })).status, 200);
  await new Promise((r) => setTimeout(r, 1200));
  assert.ok([401, 403].includes((await get(stg.base, '/api/v1/products', { cookie: opCookie })).status), 'suspended on production → blocked on staging');
  assert.equal((await (await post(stg.base, '/api/v1/auth/login', OP)).json()).code, 'suspended');

  // 운영 계정 파일: staging 은 계정 · 비밀번호를 만들거나 바꾸지 않는다 (바뀐 것은 로그인 기록 · 위에서 운영 어드민이 한 중지뿐)
  const strip = (j) => JSON.parse(j).accounts.map(({ id, email, pw }) => ({ id, email, pw }));
  assert.deepEqual(strip(fs.readFileSync(path.join(P, 'auth', 'accounts.json'), 'utf8')), strip(prodBefore));

  // 운영이 내려가면: 새 로그인만 503 · 이미 들어온 세션은 계속
  await prod.stop();
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal((await get(stg.base, '/api/v1/accounts', { cookie: adminCookie })).status, 200, 'existing session continues');
  const down = await post(stg.base, '/api/v1/auth/login', ADMIN);
  assert.equal(down.status, 503); assert.equal((await down.json()).code, 'peer_unavailable');
});

test('peer accounts: role names map between role tables; short secrets stay off', () => {
  const store = require('../auth/store.js'), peer = require('../auth/peer.js');
  assert.equal(store.peerRole('admin'), 'admin');
  const R = require('../auth/roles.js').ROLES, mine = R.operator ? ['operator', 'approver'] : ['editor', 'manager'];   // main 표 · staging 표 어느 쪽이든
  for (const [r, want] of [['operator', mine[0]], ['editor', mine[0]], ['approver', mine[1]], ['manager', mine[1]], ['channel', R.channel ? 'channel' : 'viewer']]) assert.equal(store.peerRole(r), want, r);
  assert.equal(store.peerRole(null), null);
  const keep = { ...process.env };
  try {
    process.env.AUTH_PEER_SECRET = 'short'; process.env.AUTH_PEER_URL = 'https://example.test';
    assert.equal(peer.client(), false); assert.equal(peer.server(), false);
    process.env.AUTH_PEER_SECRET = 'y'.repeat(32);
    assert.equal(peer.client(), true); assert.equal(peer.server(), false);
    delete process.env.AUTH_PEER_URL;
    assert.equal(peer.client(), false); assert.equal(peer.server(), true);
  } finally { for (const k of ['AUTH_PEER_SECRET', 'AUTH_PEER_URL']) if (k in keep) process.env[k] = keep[k]; else delete process.env[k]; }
});

test('peer accounts screens: no sign-up on staging sign-in; passwords and invites go to production', () => {
  const auth = fs.readFileSync(path.join(ROOT, 'auth/index.html'), 'utf8'), hub = fs.readFileSync(path.join(ROOT, 'clia/clia-auth.js'), 'utf8'), acc = fs.readFileSync(path.join(ROOT, 'admin/accounts/index.html'), 'utf8');
  assert.equal((auth.match(/peer_unavailable:/g) || []).length, 5, 'peer errors in 5 languages');
  assert.match(auth, /if\(ME\.peer&&\(v==='password'\|\|v==='forgot'\)\)/);
  assert.match(hub, /ME\.signup === false \? '' :/);
  assert.match(acc, /if\(ME\.peer\)\{\$\('inv'\)\.style\.display='none';/);
  assert.equal((acc.match(/peer_managed:/g) || []).length, 2, 'admin message in en/ko');
});
