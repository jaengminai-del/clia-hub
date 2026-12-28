#!/usr/bin/env node
// 운영 버킷 · 시크릿 없이 앱을 띄워 핵심 화면을 연다 (npm run verify:app). 설명은 SKILL.md.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
const SCREENS = ['/clia/', '/shopee-lazada-pdp/', '/ebay-listing/', '/amazon-aplus/index-test3.html', '/bulk/?lang=en&corp=th&channel=shopee&check=1', '/review/', '/archive/', '/guide/'];
const args = process.argv.slice(2);
const keep = args.includes('--keep');
const picked = args.filter((a) => a.startsWith('/'));

// 시연 로그인 (계정 꺼짐: 아무 이메일 · 비밀번호). 법인은 탭의 sessionStorage 에 남으므로 화면마다 같은 탭에서 한다.
async function signIn(page, base) {
  await page.goto(base + '/clia/', { waitUntil: 'load', timeout: 30000 });
  await page.fill('#loginId', 'verify@example.test');
  await page.fill('#loginPw', 'x');
  await page.selectOption('#loginCorp', 'th');
  await page.click('.clia-login-btn');
  await page.waitForFunction(() => sessionStorage.getItem('clia_corp') === 'th' && !document.querySelector('.clia-login-btn')?.checkVisibility(), null, { timeout: 10000 });
}

const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.once('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

async function main() {
  let pw;
  try { pw = require('playwright'); } catch (_) { throw new Error('playwright 가 없어 화면을 볼 수 없습니다 (SKILL.md 마지막 줄)'); }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-verify-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  // 넘길 것만 적는다. cwd 가 빈 폴더라 저장소의 .env 도 읽히지 않는다 (server.js 1줄: dotenv override). 파이썬 크롤러는 자기 위치로 .env 를 찾으므로 따로 끈다.
  const env = { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, PORT: String(port), NODE_ENV: 'test', LG_INFO_SITES: 'off', CLIA_STATUS_CHECK: '0', REVIEW_PREWARM: '0', PYTHON_DOTENV_DISABLED: '1' };
  const server = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; for (const s of [server.stdout, server.stderr]) s.on('data', (d) => { log += d; });
  process.on('exit', () => server.kill('SIGKILL'));
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => process.exit(130));
  const until = Date.now() + 60000;
  while (!(await fetch(base + '/api/health').then((r) => r.ok, () => false))) {
    if (server.exitCode !== null || Date.now() > until) throw new Error('서버가 뜨지 않았습니다\n' + log.slice(-3000));
    await new Promise((r) => setTimeout(r, 200));
  }

  let bad = 0;
  const line = (ok, name, note) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${note ? '  ' + note : ''}`); };
  const list = await fetch(base + '/api/v1/products').then(async (r) => ({ status: r.status, body: await r.json() }), (e) => ({ status: 0, body: String(e) }));
  line(list.status === 200 && Array.isArray(list.body.products), 'GET /api/v1/products', `${list.status}, 제품 ${list.body.products?.length ?? '?'}개`);

  const browser = await pw.chromium.launch().catch(() => pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }));
  await Promise.all((picked.length ? picked : SCREENS).map(async (url) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.route((u) => u.hostname !== '127.0.0.1', (r) => r.abort());
    const page = await ctx.newPage();
    const wrong = [];
    page.on('pageerror', (e) => wrong.push('JS 오류: ' + e.message.split('\n')[0]));
    // 바깥 요청은 우리가 막은 것이라 그 오류는 앱의 것이 아니다.
    page.on('console', (m) => {
      const from = m.location().url;
      const outside = /^https?:/.test(from) && new URL(from).hostname !== '127.0.0.1';
      if (m.type() === 'error' && !outside) wrong.push('콘솔 오류: ' + m.text().split('\n')[0].slice(0, 200));
    });
    page.on('response', (r) => { if (r.status() >= 500) wrong.push(`${r.status()} ${new URL(r.url()).pathname}`); });
    const shot = path.join(tmp, (url.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home') + '.png');
    try {
      await signIn(page, base);
      if (url !== '/clia/') {
        const res = await page.goto(base + url, { waitUntil: 'load', timeout: 30000 });
        if (res.status() !== 200) wrong.push(`status ${res.status()}`);
      }
      await page.waitForTimeout(1500);
      const at = new URL(page.url()).pathname;
      if (at !== url.split('?')[0]) wrong.push(`다른 화면으로 넘어감: ${at}`);
      if ((await page.locator('body').innerText()).trim().length < 20) wrong.push('빈 화면');
      await page.screenshot({ path: shot });
    } catch (e) { wrong.push(e.message.split('\n')[0]); }
    line(!wrong.length, url, wrong.length ? [...new Set(wrong)].join(' | ') : shot);
    await ctx.close();
  }));
  await browser.close();
  console.log(bad ? `\n${bad}개 실패` : `\n모두 열림. 스크린샷을 직접 보세요: ${tmp}`);
  if (keep) { console.log(`서버: ${base}/clia/  (Ctrl+C 로 끔)`); await new Promise(() => {}); }
  return bad ? 1 : 0;
}

main().then((c) => process.exit(c), (e) => { console.error(e.message); process.exit(1); });
