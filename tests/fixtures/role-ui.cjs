// 역할별 버튼 테스트 공용 (2026-12-10): 진짜 server.js(계정 꺼짐 · 임시 폴더) + 크로미움. /api/v1/auth/me 만 역할별로 바꿔 끼워 화면이 무엇을 숨기는지 본다.
//   서버 권한(403)은 tests/auth.test.cjs · archive-clinic-auth.test.cjs 가 본다 — 여기는 화면만.
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { ROLES } = require('../../auth/roles');

const ROOT = path.join(__dirname, '..', '..');
let pw = null;
try { pw = require('playwright'); } catch (_) {}
const launch = async () => { try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); } };
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

// 계정 켜짐일 때 /me 가 주는 모양 (auth/routes.js). role=null → 계정 꺼짐 (서버가 주는 그대로)
const me = (role, mode = 'on') => (!role ? { mode: 'off', user: null, accounts: false }
  : { mode, accounts: true, signup: false, pending: 0, user: { id: 'u-' + role, email: role + '@example.test', name: '[TEST] Somchai LGE TH', firstName: '[TEST] Somchai', lastName: 'LGE TH',
    role, status: 'active', mustChange: false, caps: ROLES[role].caps, all: !!ROLES[role].all, corps: ['th'], needsCorp: false, avatarSet: true } });

async function start(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-role-ui-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const port = await freePort();
  const env = { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, PORT: String(port), NODE_ENV: 'test', PYTHON_DOTENV_DISABLED: '1' };
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (b) => { log += b; }); child.stderr.on('data', (b) => { log += b; });
  t.after(() => child.kill('SIGKILL'));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) assert.fail('server exited: ' + log.slice(-2000));
    try { if ((await fetch(base + '/api/health')).ok) break; } catch (_) {}
    if (i > 300) assert.fail('server did not start: ' + log.slice(-2000));
    await new Promise((r) => setTimeout(r, 100));
  }
  const browser = await launch();
  t.after(() => browser.close());
  // 역할 하나로 연 화면. 바깥(CDN 등)은 막는다 — 진짜 네트워크 없음
  const open = async (role, url, { mode, init, routes } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.route((u) => u.hostname !== '127.0.0.1', (r) => r.abort());
    if (role) await ctx.route('**/api/v1/auth/me', (r) => r.fulfill({ json: me(role, mode) }));
    for (const [pat, fn] of routes || []) await ctx.route(pat, fn);
    if (init) await ctx.addInitScript(init);
    const p = await ctx.newPage();
    await p.goto(base + url, { waitUntil: 'domcontentloaded' });
    return { ctx, p };
  };
  return { base, open };
}
// 보이는가: display:none 이 아닌가 (부모가 닫혀 있어도 그 버튼 자체의 규칙만 본다)
const shown = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none'; }, sel);
module.exports = { pw, start, me, shown, ROLES };
