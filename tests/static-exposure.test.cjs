// 정적 파일 노출 (2026-12-03) — 진짜 server.js 를 띄워서, 앱 폴더(화면)만 열리고
// 서버 코드 · 계정 파일 · tests · package.json 은 로그인과 상관없이 404 인지 본다.
// 저장소 · 메일 변수 없이 띄운다: env 는 PATH · HOME · PORT · TMPDIR 만, 작업 폴더는 빈 임시 폴더(.env 를 읽지 않게).
// 화면이 작업 폴더가 아니라 앱 폴더에서 나오는지도 이걸로 본다 (예전 express.static('.') 로 돌아가면 화면 200 이 깨진다).
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

test('static files: only app folders are served; server code, account files, tests and package.json are 404', { timeout: 90000 }, async (t) => {
  // 예전 기본 위치(앱 폴더 안)에 계정 파일을 하나 심는다 — 그래도 열리면 안 된다
  const planted = path.join(ROOT, 'media-cache', 'auth', 'accounts.json');
  if (!fs.existsSync(planted)) {
    const madeDir = !fs.existsSync(path.dirname(planted));
    fs.mkdirSync(path.dirname(planted), { recursive: true });
    fs.writeFileSync(planted, JSON.stringify({ accounts: [{ email: 'planted@example.test' }] }));
    t.after(() => { fs.rmSync(planted, { force: true }); if (madeDir) fs.rmSync(path.dirname(planted), { recursive: true, force: true }); });
  }
  const before = fs.readdirSync(path.dirname(planted)).sort();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-static-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const port = await freePort();
  const env = { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, PORT: String(port), NODE_ENV: 'test', PYTHON_DOTENV_DISABLED: '1', AUTH_EMAIL_VERIFY: '0', ACCOUNTS: 'on' };   // 계정 켜짐 — 꺼짐(기본)은 tests/accounts-switch.test.cjs
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (b) => { log += b; }); child.stderr.on('data', (b) => { log += b; });
  t.after(() => { child.kill('SIGKILL'); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) assert.fail('server exited: ' + log.slice(-2000));
    try { if ((await fetch(base + '/api/health')).ok) break; } catch (_) {}
    if (i > 300) assert.fail('server did not start: ' + log.slice(-2000));
    await new Promise((r) => setTimeout(r, 100));
  }
  const status = async (p) => (await fetch(base + p, { redirect: 'manual' })).status;

  for (const p of ['/server.js', '/package.json', '/package-lock.json', '/auth/store.js', '/auth/guard.js', '/auth/routes.js', '/auth/roles.js',
    '/media-cache/auth/accounts.json', '/media-cache/auth/tokens.json', '/tests/auth.test.cjs', '/bulk-mail.js', '/Dockerfile', '/docs/', '/.env.example',
    '/auth/../server.js', '/auth/%2e%2e/server.js', '/clia/../server.js']) {
    assert.equal(await status(p), 404, p);
  }
  for (const p of ['/clia/', '/auth/', '/auth/index.html', '/shared/clia-ui.css', '/shared/clia-account.js', '/css/fonts.css', '/bulk/', '/bulk/bulk-market.js',
    '/review/', '/archive/', '/guide/', '/shopee-lazada-pdp/', '/amazon-aplus/i18n.js', '/ebay-listing/']) {
    assert.equal(await status(p), 200, p);
  }
  assert.equal(await status('/'), 302, 'the root still goes to the hub');
  assert.equal(await status('/clia'), 301, 'a folder without the slash is redirected');
  // 계정 파일은 앱 폴더 밖 기본 위치(TMPDIR/clia-auth)에 둔다 — 합성 가입 하나로 계정 파일을 쓰게 하고, 앱 폴더의 media-cache/auth 에는 새 파일이 없는지 본다
  const su = await fetch(base + '/api/v1/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'static.check@example.test', firstName: 'Static', lastName: 'Check', team: 'QA', corporation: 'hsad', password: 'correct horse 1', password2: 'correct horse 1' }) });
  assert.equal(su.status, 200, 'synthetic sign-up');
  assert.equal(await status('/media-cache/auth/accounts.json'), 404, 'still closed after the store wrote');
  assert.deepEqual(fs.readdirSync(path.dirname(planted)).sort(), before, 'nothing new written to media-cache/auth');
  assert.ok(fs.existsSync(path.join(tmp, 'clia-auth')), 'account store lives under TMPDIR/clia-auth');
  assert.ok(fs.existsSync(path.join(tmp, 'clia-auth', 'accounts.json')), 'accounts.json written there');
});
