// 왼쪽 위 「LG | CLIA Content Hub」 로고 = Home (2026-12-09 장혁님) — 진짜 server.js(계정 꺼짐) + 크로미움.
//   허브: 띄운 화면(빌더 · Review 등)을 닫고 제품 목록 첫 상태로, 새로고침 없음 · 법인/언어 유지
//   /admin/ · /review/: /clia/#home 링크(허브가 벌크 화면을 다시 열지 않는다) · 허브 위에 띄운 /review/ 는 허브에 알림
//   예외(로고가 링크가 아님): 로그인(/auth/ · 허브 로그인 카드) · 공유 링크 · Fix 링크 · 공유 링크로 연 비교 화면(#share=)
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
let pw = null;
try { pw = require('playwright'); } catch (_) {}
const launch = async () => { try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); } };
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

test('markup: every CLIA header logo is a Home link; login and share screens are not', () => {
  const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const hub = read('clia/index.html');
  assert.match(hub, /<a class="tb-home" href="\/clia\/#home" aria-label="Home" onclick="return cliaLogoHome\(event\)"><div class="tb-logo">/);
  assert.equal((hub.match(/<a class="ebb-logo" href="\/clia\/#home" aria-label="Home" onclick="return cliaLogoHome\(event\)">/g) || []).length, 2, 'both builder overlay headers');
  assert.match(hub, /<div class="clia-login-hd"><img[^>]*><span class="tb-div"><\/span><b>CLIA Content Hub<\/b><\/div>/, 'hub login card header unchanged');
  assert.match(read('admin/admin-shell.js'), /<a class="tb-home" href="\/clia\/#home" aria-label="Home"><div class="tb-logo">/);
  assert.match(read('review/index.html'), /<a class="home" id="homeLink" href="\/clia\/#home" aria-label="Home">/);
  assert.doesNotMatch(read('auth/index.html'), /href="\/clia\/#home"/, 'sign-in / sign-up screens unchanged');
  for (const f of fs.readdirSync(path.join(ROOT, 'bulk'))) if (/\.(js|html)$/.test(f)) assert.doesNotMatch(read('bulk/' + f), /clia\/#home|cliaLogoHome/, `bulk/${f}`);
});

test('logo goes Home: hub (no reload, overlays closed), embedded and standalone /review/, admin; corp and language kept', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-logo-home-'));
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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => { if (!sessionStorage.getItem('clia_corp')) { sessionStorage.setItem('clia_corp', 'th'); sessionStorage.setItem('clia_user', 'Logo Test'); sessionStorage.setItem('clia_ui_en', '1'); } });
  const p = await ctx.newPage();
  const hubReady = () => p.waitForFunction(() => typeof cliaLogoHome === 'function' && document.getElementById('loginView').classList.contains('hidden') && document.getElementById('tbCorpName').textContent, null, { timeout: 30000 });
  await p.goto(base + '/clia/', { waitUntil: 'domcontentloaded' });
  await hubReady();

  // 모양 그대로: 로고 · 칸막이 · 제목 사이 간격은 머리줄 간격 그대로, 손가락 커서, 링크 이름 Home
  const geo = await p.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect(), a = document.querySelector('.topbar a.tb-home');
    return { gap: parseFloat(getComputedStyle(document.querySelector('.topbar')).columnGap), g1: r('.topbar .tb-div').left - r('.topbar .tb-logo').right, g2: r('.topbar .tb-title').left - r('.topbar .tb-div').right,
      cursor: getComputedStyle(a).cursor, deco: getComputedStyle(document.querySelector('.topbar .tb-title')).textDecorationLine, label: a.getAttribute('aria-label'), color: getComputedStyle(document.querySelector('.topbar .tb-title')).color };
  });
  assert.equal(geo.g1, geo.gap); assert.equal(geo.g2, geo.gap);
  assert.equal(geo.cursor, 'pointer'); assert.equal(geo.deco, 'none'); assert.equal(geo.label, 'Home');
  assert.notEqual(geo.color, 'rgb(0, 0, 238)', 'title is not link blue');
  assert.equal(geo.gap, 14);

  // 허브 Home: 선택 해제 · 띄운 빌더 창 닫기 · 새로고침 없음 · 주소 그대로
  await p.evaluate(() => { window.__noReload = 1; selId = 'X'; document.getElementById('rp').innerHTML = '<div id="detail">detail</div>'; document.getElementById('chbOverlay').classList.add('show'); });
  await p.click('#chbOverlay .ebb-logo');
  let s = await p.evaluate(() => ({ r: window.__noReload, sel: selId, chb: document.getElementById('chbOverlay').classList.contains('show'), detail: !!document.getElementById('detail'), url: location.pathname + location.hash }));
  assert.deepEqual(s, { r: 1, sel: null, chb: false, detail: false, url: '/clia/' }, 'builder overlay logo → Home');
  await p.evaluate(() => { selId = 'Y'; document.getElementById('rp').innerHTML = '<div id="detail">detail</div>'; });
  await p.focus('.topbar a.tb-home'); await p.keyboard.press('Enter');   // 키보드
  s = await p.evaluate(() => ({ r: window.__noReload, sel: selId, detail: !!document.getElementById('detail'), url: location.pathname + location.hash }));
  assert.deepEqual(s, { r: 1, sel: null, detail: false, url: '/clia/' }, 'hub logo by keyboard → Home, no reload');

  // 허브 위에 띄운 /review/ 의 로고 → 허브가 그 화면을 닫고 Home (새로고침 없음)
  await p.evaluate(() => { document.getElementById('bulkFrame').src = '/review/?embed=1&lang=en&country=th'; document.getElementById('bulkOverlay').style.display = 'block'; });
  const fr = await (await p.waitForSelector('#bulkFrame')).contentFrame();
  await fr.waitForSelector('#homeLink');
  await fr.click('#homeLink');
  await p.waitForFunction(() => document.getElementById('bulkOverlay').style.display === 'none');
  assert.equal(await p.evaluate(() => window.__noReload), 1);

  // 따로 연 /review/ → /clia/#home: 법인 · 언어 그대로, 남아 있던 벌크 화면 주소는 다시 열지 않음, 주소의 #home 은 지운다
  await p.evaluate(() => sessionStorage.setItem('clia-bulk-url', '?embed=1&channel=shopee'));
  await p.goto(base + '/review/?lang=en&country=th', { waitUntil: 'domcontentloaded' });
  assert.equal(await p.getAttribute('#homeLink', 'href'), '/clia/#home');
  await Promise.all([p.waitForURL(/\/clia\//), p.click('#homeLink')]);
  await hubReady();
  s = await p.evaluate(() => ({ corp: CORP, en: sessionStorage.getItem('clia_ui_en'), bulk: document.getElementById('bulkOverlay').style.display, saved: sessionStorage.getItem('clia-bulk-url'), url: location.pathname + location.hash }));
  assert.deepEqual(s, { corp: 'th', en: '1', bulk: 'none', saved: null, url: '/clia/' });

  // 공유 링크로 연 비교 화면: 로고는 링크가 아니다
  await p.goto(base + '/review/?compare=x&ch=shopee&lang=en#share=' + 'a'.repeat(43), { waitUntil: 'domcontentloaded' });
  assert.equal(await p.locator('.top a').count(), 0, 'shared compare view: no Home link');
  assert.equal(await p.locator('.top img[alt="LG"]').count(), 1, 'logo still shown');

  // 어드민 틀: 로고 링크 (어드민 화면은 관리자 로그인이 필요해 틀만 그린다)
  await p.goto(base + '/clia/', { waitUntil: 'domcontentloaded' });
  await p.evaluate((src) => { document.body.innerHTML = '<div id="admShell"></div>'; const sc = document.createElement('script'); sc.textContent = src; document.body.appendChild(sc); CliaAdmin.mount({ sec: 'accounts', lang: 'en' }); }, fs.readFileSync(path.join(ROOT, 'admin/admin-shell.js'), 'utf8'));
  assert.equal(await p.getAttribute('.topbar a.tb-home', 'href'), '/clia/#home');
  assert.equal(await p.getAttribute('.topbar a.tb-home', 'aria-label'), 'Home');

  // 예외: 로그인 · 가입 화면 · 공유 링크 · Fix 링크 — 로고가 링크가 아님(예전 그대로)
  for (const u of ['/auth/', '/auth/?mode=signup', '/bulk/s/' + 'a'.repeat(43), '/bulk/f/' + 'a'.repeat(43)]) {
    const q = await ctx.newPage();
    await q.goto(base + u, { waitUntil: 'domcontentloaded' });
    if (u.startsWith('/auth/') && !new URL(q.url()).pathname.startsWith('/auth/')) { await q.close(); continue; }   // 계정 꺼짐이면 /auth/ 는 허브 로그인 카드로 간다 — 아래에서 본다(모양은 markup 테스트)
    assert.equal(await q.locator('a[href*="/clia/"] img, a.tb-home, a.ebb-logo, #homeLink').count(), 0, u);
    await q.close();
  }
  // 허브 로그인 카드가 떠 있으면 로고를 눌러도 아무것도 안 함
  const lp = await (await browser.newContext()).newPage();
  await lp.goto(base + '/clia/', { waitUntil: 'domcontentloaded' });
  await lp.waitForFunction(() => typeof cliaLogoHome === 'function');
  assert.equal(await lp.locator('.clia-login-hd a').count(), 0, 'login card logo is not a link');
  assert.equal(await lp.evaluate(() => cliaLogoHome(null)), false);
  assert.equal(await lp.evaluate(() => document.getElementById('loginView').classList.contains('hidden')), false);
});
