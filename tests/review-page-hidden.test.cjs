// Review 페이지 잠시 숨김 (2026-12-09 장혁님) — 입구만 숨기고 /review/ 주소 · 벌크 Review 단계 · 공유 링크는 그대로.
// 스위치는 shared/clia-flags.js 의 reviewPage 하나. 진짜 server.js(계정 꺼짐) + 크로미움으로 허브 사이드바 · 빌더 배지를 본다.
// 벌크 Review 단계 · 공유 링크 동작은 tests/bulk-review-ui.test.cjs 가 본다.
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

test('flag file: Review entry is off, and nothing else is switched', () => {
  global.window = {};
  delete require.cache[require.resolve('../shared/clia-flags.js')];
  require('../shared/clia-flags.js');
  assert.equal(global.window.CLIA_FLAGS.reviewPage, false);
  global.window = { CLIA_FLAGS: { reviewPage: true } };   // 미리 정한 값(테스트 · 되돌리기 확인)은 덮지 않는다
  delete require.cache[require.resolve('../shared/clia-flags.js')];
  require('../shared/clia-flags.js');
  assert.equal(global.window.CLIA_FLAGS.reviewPage, true);
  delete global.window;
});

test('every Review entry reads the flag; bulk screens do not', () => {
  const hub = fs.readFileSync(path.join(ROOT, 'clia/index.html'), 'utf8');
  const auth = fs.readFileSync(path.join(ROOT, 'clia/clia-auth.js'), 'utf8');
  const builder = fs.readFileSync(path.join(ROOT, 'shopee-lazada-pdp/index.html'), 'utf8');
  assert.match(hub, /<script src="\.\.\/shared\/clia-flags\.js"><\/script>/);
  assert.match(builder, /<script src="\.\.\/shared\/clia-flags\.js"><\/script>/);
  assert.match(hub, /function openReview\(\)\{\n\s*if\(!REVIEW_PAGE_ON\(\)/, 'openReview is a no-op while off');
  assert.match(hub, /railReview'\);r\.style\.display=REVIEW_PAGE_ON\(\)&&/);
  for (const m of auth.matchAll(/review\.read'\)[^;]*/g)) assert.match(m[0], /REVIEW_PAGE_ON\(\)/, m[0]);
  assert.match(builder, /st === 'pending' && url && reviewPageOn\(\) \? reviewUrl\(url\)/);
  for (const f of fs.readdirSync(path.join(ROOT, 'bulk'))) {
    if (/\.(js|html)$/.test(f)) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'bulk', f), 'utf8'), /CLIA_FLAGS|clia-flags/, `bulk/${f}`);
  }
});

test('hub sidebar and builder badge: Review hidden while off, back with the flag on; /review/ URL still works', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-review-hidden-'));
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
  assert.equal((await fetch(base + '/review/')).status, 200, '/review/ itself is not removed');

  const browser = await launch();
  t.after(() => browser.close());
  const hub = async (flags) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript((f) => { sessionStorage.setItem('clia_corp', 'th'); sessionStorage.setItem('clia_user', 'Review Hidden Test'); if (f) window.CLIA_FLAGS = f; }, flags);
    const p = await ctx.newPage();
    await p.goto(base + '/clia/', { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => typeof applyCorpUI === 'function' && document.getElementById('railArchive').style.display !== 'none', null, { timeout: 30000 });
    return { ctx, p };
  };

  { // 꺼짐(기본): 사이드바 Review 없음 · openReview() 아무것도 안 함 · Archive(PDP Clinic) · 벌크 버튼은 그대로
    const { ctx, p } = await hub(null);
    assert.equal(await p.evaluate(() => REVIEW_PAGE_ON()), false);
    assert.equal(await p.locator('#railReview').isVisible(), false, 'sidebar Review hidden');
    assert.equal(await p.locator('#railArchive').isVisible(), true, 'PDP Clinic still there');
    assert.notEqual(await p.evaluate(() => document.getElementById('bulkRow').style.display), 'none', 'bulk upload still there');
    await p.evaluate(() => openReview());
    assert.equal(await p.evaluate(() => document.getElementById('bulkFrame').getAttribute('src')), null, 'openReview() does nothing');
    await ctx.close();
  }
  { // 켜짐: 예전처럼 보인다 (되돌리기 = 플래그 true)
    const { ctx, p } = await hub({ reviewPage: true });
    assert.equal(await p.locator('#railReview').isVisible(), true, 'sidebar Review back');
    await p.evaluate(() => openReview());
    assert.match(await p.evaluate(() => document.getElementById('bulkFrame').getAttribute('src')), /\/review\/\?/);
    await ctx.close();
  }

  const badge = async (flags) => {
    const ctx = await browser.newContext();
    if (flags) await ctx.addInitScript((f) => { window.CLIA_FLAGS = f; }, flags);
    const p = await ctx.newPage();
    await p.goto(base + '/shopee-lazada-pdp/', { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => typeof approvalView === 'function');
    const v = await p.evaluate(() => { document.getElementById('pdpUrl').value = 'https://www.lg.com/th/tvs/test-model/'; approvalState = { gate: false, status: 'pending', by: '', comment: '' }; return approvalView(); });
    await ctx.close();
    return v;
  };
  const off = await badge(null);
  assert.equal(off.status, 'pending');
  assert.ok(off.label, 'status label still shown');
  assert.equal(off.link, '', 'builder badge does not open Review');
  assert.equal(off.tip, '', 'no "Open this product in Review" tip');
  const on = await badge({ reviewPage: true });
  assert.match(on.link, /\/review\/\?url=/, 'badge link back with the flag on');
});
