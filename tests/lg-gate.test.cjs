// 한 화이트리스트 = 한 줄 (2026-12-19 장혁님 「ip는 정해져있고 각자 하면 누적 되니 총 호출 개수를 통합해야해」):
//   다른 CLIA 프로세스(스테이징 · 재배포 중 이전 서버)는 운영 서버의 /api/v1/lg-slot 줄에 선다 — 진짜 server.js 를 운영 줄로 띄워 본다
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const TOKEN = 'gate-test-' + Math.random().toString(36).slice(2);
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let child, base, tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-gate-'));
  const port = await freePort();
  child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: tmp, stdio: ['ignore', 'pipe', 'pipe'],
    // 운영처럼 계정 · 로그인 검사를 켠다 — 다른 프로세스는 로그인 쿠키가 없다 (2026-12-19 운영에서 guard 가 need: accounts 로 막았다)
    env: { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, PORT: String(port), NODE_ENV: 'test', PYTHON_DOTENV_DISABLED: '1', LG_GATE_TOKEN: TOKEN, LG_RATE: '4',
      ACCOUNTS: 'on', AUTH_MODE: 'on', AUTH_EMAIL_VERIFY: '0', AUTH_DIR: path.join(tmp, 'auth') } });
  let log = ''; child.stdout.on('data', (b) => { log += b; }); child.stderr.on('data', (b) => { log += b; });
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) assert.fail('server exited: ' + log.slice(-1500));
    try { if ((await fetch(base + '/api/health')).ok) break; } catch (_) {}
    if (i > 300) assert.fail('server did not start: ' + log.slice(-1500));
    await sleep(100);
  }
});
after(async () => { if (child && child.exitCode === null) { const d = new Promise((r) => child.once('exit', r)); child.kill('SIGKILL'); await d; } });

const lr = require('../lg-rate');
const env = (o) => { for (const [k, v] of Object.entries(o)) { if (v == null) delete process.env[k]; else process.env[k] = v; } };

test('the gate refuses other machines without the token', async () => {
  // 이 시험은 127.0.0.1 로 부르니 x-forwarded-for 로 「밖에서 온 요청」을 만든다
  const r = await fetch(base + '/api/v1/lg-slot', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' }, body: '{}' });
  assert.equal(r.status, 403);
  const w = await fetch(base + '/api/v1/lg-slot', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', 'x-clia-gate-token': 'wrong' }, body: '{}' });
  assert.equal(w.status, 403);
});

test('staging (LG_GATE_URL) takes every lg.com slot from the production line, at its rate', async () => {
  env({ LG_GATE_URL: base, LG_GATE_TOKEN: TOKEN, LG_RATE: '10' });   // 이 프로세스의 상한(10)이 아니라 운영 줄(4)이 센다
  try {
    const t0 = Date.now(), starts = [];
    await Promise.all(Array.from({ length: 9 }, async () => { const rel = await lr.acquire(); starts.push(Date.now() - t0); rel(200); }));
    starts.sort((a, b) => a - b);
    // 운영 줄 4/s (1.1초 창): 9개면 마지막은 2초 넘어서
    assert.ok(starts[8] >= 2000, 'production line paced the starts: ' + starts.join(','));
    assert.ok(lr.stats().gateStarted >= 9);
    await sleep(200);
    const s = await fetch(base + '/api/v1/lg-slot/stats', { headers: { 'x-clia-internal': '' } }).then((r) => r.json()).catch(() => null);
    if (s && s.started != null) {
      assert.ok(s.started >= 9, 'production counted them');
      assert.equal(s.active, 0, 'every slot was given back');
    }
  } finally { env({ LG_GATE_URL: null, LG_GATE_TOKEN: null, LG_RATE: null }); }
});

test('staging does not go to lg.com when the production line is unreachable', async () => {
  env({ LG_GATE_URL: 'http://127.0.0.1:1', LG_GATE_TOKEN: TOKEN });
  try { await assert.rejects(lr.acquire(), (e) => e.gate === true); }
  finally { env({ LG_GATE_URL: null, LG_GATE_TOKEN: null }); }
});

test('without a gate nothing changes: this process counts on its own', async () => {
  assert.equal(lr.gateOf(), null);
  const rel = await lr.acquire(); rel(200);
  assert.equal(lr.gateState(), 'local');
});
