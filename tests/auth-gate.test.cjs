// 새로고침 깜빡임 막기 (2026-12-10, shared/clia-gate.js) — 진짜 server.js(계정 켜짐 · AUTH_MODE=on) + 1440 브라우저.
//   매 프레임(requestAnimationFrame) 화면 상태를 적어, 로그인 확인 전에는 로그인 카드도 「0」/빈 목록도 그리지 않는지 본다.
//   /me · 제품 목록 · 계정 목록은 일부러 늦게 준다(운영처럼). 저장소 · 메일 변수 없이 띄운다 (작업 폴더는 빈 임시 폴더).
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
let chromium = null; try { ({ chromium } = require('playwright')); } catch (_) {}
const CHROME = process.env.CLIA_CHROMIUM || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EMAIL = 'gate.check@example.test', PW = 'correct horse 1';

async function boot(tmp, port) {
  const env = { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, PORT: String(port), NODE_ENV: 'test', PYTHON_DOTENV_DISABLED: '1', ACCOUNTS: 'on', AUTH_MODE: 'on', AUTH_EMAIL_VERIFY: '0', AUTH_DIR: path.join(tmp, 'auth') };
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (b) => { log += b; }); child.stderr.on('data', (b) => { log += b; });
  const base = `http://localhost:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) assert.fail('server exited: ' + log.slice(-2000));
    try { if ((await fetch(base + '/api/health')).ok) break; } catch (_) {}
    if (i > 300) assert.fail('server did not start: ' + log.slice(-2000));
    await sleep(100);
  }
  const stop = async () => { if (child.exitCode === null && child.signalCode === null) { const done = new Promise((r) => child.once('exit', r)); child.kill('SIGKILL'); await done; } };
  return { base, stop };
}

// 매 프레임 상태: blank(화면 숨김) · login-card · zero(「0」 숫자) · empty-table(빈 표) · list · skeleton(그 밖 — 뼈대만)
const PROBE = `(() => { const T = []; let last = ''; window.__T = T;
  const vis = (el) => { if (!el) return false; const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const tick = () => { const b = document.body; let s = 'nobody';
    if (b) { const op = +getComputedStyle(b).opacity; const lv = document.getElementById('loginView');
      const login = lv && vis(lv) && !lv.classList.contains('hidden');
      const pl = document.getElementById('pl') || document.getElementById('rows'); const rows = pl ? pl.querySelectorAll('tr').length : 0;
      const cl = document.getElementById('countLabel'); const tabs = document.getElementById('viewTabs') || document.getElementById('tabs');
      const zero = (cl && vis(cl) && /^\\D*0\\D/.test(cl.textContent + ' ')) || (tabs && vis(tabs) && /^0$/.test(((tabs.querySelector('b') || {}).textContent || '')));
      const table = pl && pl.closest('table');
      s = op === 0 ? 'blank' : login ? 'login-card' : zero ? 'zero' : (table && vis(table) && rows) ? 'list' : (table && vis(table)) ? 'empty-table' : 'skeleton'; }
    if (s !== last) { T.push([Math.round(performance.now()), s]); last = s; } requestAnimationFrame(tick); };
  requestAnimationFrame(tick); })();`;
const states = (tr) => tr.map((x) => x[1]);
const PRODUCTS = { products: ['oled55c4', 'gr-b267', 'f2515stgw'].map((m, i) => ({ slug: 'th-' + m, url: 'https://www.lg.com/th/tvs/oled-tvs/' + m + '/', country: 'th', title: 'LG ' + m.toUpperCase(), thumb: '', crawled_at: 1765000000 + i })) };
async function slow(ctx, meMs) {
  await ctx.route('**/api/v1/auth/me', async (r) => { await sleep(meMs); r.continue().catch(() => {}); });
  await ctx.route('**/api/v1/products', async (r) => { await sleep(1000); r.fulfill({ json: PRODUCTS }).catch(() => {}); });
  await ctx.route('**/api/v1/accounts', async (r) => { await sleep(600); r.continue().catch(() => {}); });
}
async function reloadTrace(page, ms) { await page.reload({ waitUntil: 'commit' }); await sleep(ms); return page.evaluate(() => window.__T); }

test('refresh: no login card, "0" or empty list before sign-in is known; signed-out users get the card; /me failure does not leave a blank screen', { timeout: 180000, skip: !chromium && 'playwright not installed' }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-gate-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const port = await freePort();
  // 합성 계정 → 활성 관리자로 (메일 · 승인 없이)
  let s = await boot(tmp, port);
  const su = await fetch(s.base + '/api/v1/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EMAIL, firstName: 'Gate', lastName: 'Check', team: 'QA', corporation: 'hsad', password: PW, password2: PW }) });
  assert.equal(su.status, 200, 'synthetic sign-up');
  await s.stop();
  const af = path.join(tmp, 'auth', 'accounts.json'), A = JSON.parse(fs.readFileSync(af, 'utf8'));
  A.accounts.forEach((a) => { if (a.email === EMAIL) Object.assign(a, { role: 'admin', status: 'active', avatarAsked: true }); });
  fs.writeFileSync(af, JSON.stringify(A));
  s = await boot(tmp, port);
  t.after(s.stop);

  const br = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  t.after(() => br.close());

  // 1) 로그인 상태로 새로고침 (/me 0.8초 늦게): 로그인 카드 · 「0」 · 빈 표가 한 프레임도 없고 목록으로 끝난다
  let ctx = await br.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(PROBE); await slow(ctx, 800);
  assert.equal((await ctx.request.post(s.base + '/api/v1/auth/login', { data: { email: EMAIL, password: PW } })).status(), 200);
  let page = await ctx.newPage();
  await page.goto(s.base + '/clia/'); await page.evaluate(() => sessionStorage.setItem('clia_corp', 'th')); await sleep(2500);
  let tr = await reloadTrace(page, 3500);
  assert.ok(!states(tr).some((x) => ['login-card', 'zero', 'empty-table'].includes(x)), 'signed in, hub: ' + JSON.stringify(tr));
  assert.equal(states(tr).pop(), 'list', 'signed in, hub ends on the product list: ' + JSON.stringify(tr));
  assert.equal(await page.evaluate(() => sessionStorage.getItem('clia_gate')), 'in', 'remembers the signed-in state for the next refresh');
  // 어드민 계정 목록: 빈 표 · 「0」 탭 없이 목록으로
  await page.goto(s.base + '/admin/accounts/'); await sleep(1500);
  tr = await reloadTrace(page, 2500);
  assert.ok(!states(tr).some((x) => ['login-card', 'zero', 'empty-table'].includes(x)), 'admin accounts: ' + JSON.stringify(tr));
  assert.equal(states(tr).pop(), 'list', 'admin accounts ends on the table: ' + JSON.stringify(tr));
  await ctx.close();

  // 2) 로그인 안 한 사람 (/me 0.8초 늦게): /me 가 답하기 전엔 로그인 카드가 없고, 답한 뒤 로그인 카드가 정상으로
  ctx = await br.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(PROBE); await slow(ctx, 800);
  page = await ctx.newPage();
  await page.goto(s.base + '/clia/'); await sleep(2000);
  tr = await reloadTrace(page, 2500);
  const card = tr.find((x) => x[1] === 'login-card');
  assert.ok(card, 'signed out: the login card shows: ' + JSON.stringify(tr));
  assert.ok(card[0] >= 800, 'signed out: no login card before /me answers: ' + JSON.stringify(tr));
  assert.equal(states(tr).pop(), 'login-card');
  assert.ok(await page.locator('#loginId').isVisible(), 'sign-in form is usable');

  // 3) /me 네트워크 오류: 곧바로 로그인 카드 / 응답이 영영 없음: 몇 초 뒤 로그인 카드 (빈 화면으로 남지 않는다)
  await ctx.route('**/api/v1/auth/me', (r) => r.abort());
  tr = await reloadTrace(page, 2000);
  assert.equal(states(tr).pop(), 'login-card', '/me error → login card: ' + JSON.stringify(tr));
  await ctx.unrouteAll(); await ctx.route('**/api/v1/auth/me', () => {});
  tr = await reloadTrace(page, 3000);
  assert.notEqual(states(tr).pop(), 'login-card', '/me hanging: still waiting at 3 s');
  await sleep(5000);
  tr = await page.evaluate(() => window.__T);
  const late = tr.find((x) => x[1] === 'login-card');
  assert.ok(late && late[0] < 8000, '/me hanging → login card after a few seconds: ' + JSON.stringify(tr));
  await ctx.close();
});

test('gate script: one shared file; hub asks for sign-in, other screens only wait for data; share · fix links and sign-in screens untouched', () => {
  const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  const gate = read('shared/clia-gate.js');
  assert.match(gate, /WAIT_MS = \d+/);
  assert.match(read('clia/index.html'), /<script src="\.\.\/shared\/clia-gate\.js" data-auth><\/script>/, 'hub: sign-in gate in <head>');
  assert.ok(read('clia/index.html').indexOf('clia-gate.js') < read('clia/index.html').indexOf('</head>'));
  for (const p of ['admin/accounts/index.html', 'admin/products/index.html', 'archive/index.html', 'review/index.html', 'bulk/index.html']) {
    const h = read(p);
    assert.match(h, /<script src="\/shared\/clia-gate\.js"><\/script>/, p + ': shared gate');
    assert.ok(h.indexOf('clia-gate.js') < h.indexOf('</head>'), p + ': in <head>');
    assert.doesNotMatch(h, /clia-gate\.js" data-auth/, p + ': no login card to hold back');
  }
  assert.doesNotMatch(read('auth/index.html'), /clia-gate/, 'sign-in / sign-up screen unchanged');
  assert.match(read('bulk/bulk.js'), /\(window\.CliaGate \? window\.CliaGate\.me\(\)/, 'share links read /me too: role decides the buttons (2026-12-10)');
});
