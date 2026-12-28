#!/usr/bin/env node
// 스모크 체크 (npm run smoke) — CI 가 돌린다. 운영 시크릿 · 운영 DB(버킷) · 실제 크롤 없이:
//   1) 서버 쪽 JS 문법 확인 (node --check)
//   2) 서버를 빈 설정으로 임시 포트에 띄워 /api/health 가 200 { ok: true } 인지 보고 끈다
// 시크릿 · 버킷 변수는 넘기지 않는다 (있어도 지운다). 임시 폴더에서 띄워 저장소의 .env 도 읽지 않는다 (server.js 1줄: dotenv override · 파이썬은 PYTHON_DOTENV_DISABLED).
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SECRET = /KEY|SECRET|TOKEN|PASSWORD|^BUCKET$|^ENDPOINT$|^REGION$|^DATA_DIR$|^SMTP_|^MAIL_|^AUTH_|^ACCOUNTS$|^RAILWAY_|^ARCHIVE_|^CLIA_|^LG_|^S3_|^R2_|^AWS_/;

function check() {
  const files = [];
  for (const dir of ['.', 'auth', 'scripts']) for (const f of fs.readdirSync(path.join(ROOT, dir))) if (f.endsWith('.js')) files.push(path.join(dir, f));
  for (const f of files) {
    const r = spawnSync(process.execPath, ['--check', f], { cwd: ROOT, encoding: 'utf8' });
    if (r.status !== 0) { console.error(`[smoke] syntax error: ${f}\n${r.stderr}`); process.exit(1); }
  }
  console.log(`[smoke] syntax ok: ${files.length} files`);
}

const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.once('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

async function boot() {
  const port = await freePort();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-smoke-'));
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!SECRET.test(k)) env[k] = v;
  Object.assign(env, { PORT: String(port), NODE_ENV: 'test', LG_INFO_SITES: 'off', CLIA_STATUS_CHECK: '0', REVIEW_PREWARM: '0', PYTHON_DOTENV_DISABLED: '1', COMPETITORS_DIR: path.join(tmp, 'competitors') });
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  let exited = null; child.once('exit', (code, sig) => { exited = `exit ${code ?? sig}`; });
  const stop = () => new Promise((r) => { if (exited) return r(); child.once('exit', r); child.kill('SIGKILL'); });
  try {
    const until = Date.now() + 60000; let last = '';
    for (;;) {
      if (exited) throw new Error(`server stopped (${exited})`);
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(3000) });
        const j = await r.json().catch(() => null);
        if (r.status === 200 && j && j.ok === true) { console.log(`[smoke] /api/health 200 ${JSON.stringify(j)}`); break; }
        last = `status ${r.status}`;
      } catch (e) { last = e.message; }
      if (Date.now() > until) throw new Error(`no healthy answer in 60s (${last})`);
      await new Promise((r) => setTimeout(r, 300));
    }
  } catch (e) {
    console.error(`[smoke] failed: ${e.message}\n--- server log ---\n${log.slice(-4000)}`);
    await stop(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1);
  }
  await stop(); fs.rmSync(tmp, { recursive: true, force: true });
  console.log('[smoke] ok');
}

check();
boot();
