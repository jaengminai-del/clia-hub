// 벌크 화면 최소화 (2026-12-23) — 진짜 server.js(계정 꺼짐) + 크로미움. 벌크 API 응답만 합성.
//   최소화해도 화면이 살아 있고(다시 불러오지 않음) 막대에 진행률이 보이며, 누르면 보던 그대로. 다른 채널을 함께 열 수 있다.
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

test('minimize: the bulk screen stays alive behind a progress bar, reopens as it was, and a second channel can open', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-bulk-min-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: tmp, env: { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, PORT: String(port), NODE_ENV: 'test', PYTHON_DOTENV_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
  await ctx.addInitScript(() => { if (!sessionStorage.getItem('clia_corp')) { sessionStorage.setItem('clia_corp', 'th'); sessionStorage.setItem('clia_user', 'Min Test'); sessionStorage.setItem('clia_ui_en', '1'); } });
  const errors = [];
  const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message));

  // 합성 응답: 매칭 40% → 끝 → 작업 61% → 검토 가능
  const JOB = 'aaaaaaaaaaaaaaaa', UP = 'bbbbbbbbbbbbbbbb';
  let matched = false, pct = 61, status = 'running';
  const prod = { slug: 's1', url: 'https://www.lg.com/th/tv-soundbars/x/oled55/', model: 'OLED55', country: 'th', dv: 'MS', grp: 'TV', title: 'TV' };
  const job = () => ({ id: JOB, v: pct, status, phase: 'crawl', channel: 'shopee', country: 'th', upload: UP, total: 2, done: 1, ok: 1, failed: 0, pct, check: {}, skus: [],
    items: [{ row: 7, slug: 's1', url: prod.url, model: 'OLED55', status: status === 'ready' ? 'ok' : 'queued', ai: [], imgs: [], dv: 'MS', grp: 'TV', check: null }] });
  await ctx.route('**/api/v1/bulk/**', (r) => {
    const u = new URL(r.request().url()), json = (o, s = 200) => r.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(o) });
    if (u.pathname.endsWith('/bulk/upload')) return json({ id: UP, pending: true, progress: { phase: 'verify', pct: 40, total: 10, done: 4, matched: 4 } }, 202);
    if (u.pathname.endsWith('/upload/' + UP)) return json(matched ? { id: UP, fileName: 'TH_Shopee.xlsx', channel: 'shopee', looksLikeMarket: true, sheet: 's', columns: [], cols: { id: 1, parentSku: 2, name: 3, desc: 4 }, products: { s1: prod },
      rows: [{ row: 7, id: '12345', parentSku: 'OLED55', sku: '', name: 'TV', candidates: ['s1'] }] } : { id: UP, pending: true, progress: { phase: 'verify', pct: 40, total: 10, done: 4, matched: 4 } });
    if (u.pathname.endsWith('/bulk/build') || u.pathname.includes('/jobs/' + JOB)) return json(job());
    if (u.pathname.endsWith('/bulk/jobs')) return json({ jobs: [], total: 0 });
    return json({});
  });

  await p.goto(base + '/clia/', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.CliaBulkMin && document.getElementById('loginView').classList.contains('hidden'));
  await p.waitForLoadState('load');
  const frame = async () => { const f = await (await p.waitForSelector('#bulkFrame', { state: 'attached' })).contentFrame(); await f.waitForSelector('#bkMin:not(.hidden)'); return f; };
  const pill = p.locator('#bulkMin .bmin-it:visible');
  const pills = (n) => p.waitForFunction((k) => document.querySelectorAll('#bulkMin .bmin-it').length === k, n, { timeout: 10000 });   // 메시지가 닿기를 기다린다
  const says = (re) => p.waitForFunction((s) => new RegExp(s).test((document.getElementById('bulkMin') || {}).innerText || ''), re.source, { timeout: 15000 });

  await p.evaluate(() => openBulkExcel('shopee'));
  let f = await frame();
  await f.evaluate(() => { window.__alive = 1; });
  await f.setInputFiles('#file', { name: 'TH_Shopee.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
  await f.waitForFunction(() => /40/.test(document.getElementById('ppct').textContent));
  assert.match(await f.getAttribute('#bkMin', 'title'), /keeps running/);
  await f.waitForFunction(() => /keeps running/.test(document.getElementById('close').title));

  // 최소화: 허브를 쓸 수 있고, 막대에 파일 이름 · 진행률
  await f.click('#bkMin');
  await says(/TH_Shopee\.xlsx[\s\S]*Checking the file · 40%/);
  assert.equal(await p.evaluate(() => document.getElementById('bulkOverlay').style.display), 'none');
  assert.equal(await p.evaluate(() => document.elementFromPoint(720, 450).tagName !== 'IFRAME'), true, 'the hub is reachable');
  // 숨겨진 채로 매칭이 끝나고 준비가 이어진다
  matched = true;
  await says(/Preparing · 61%/);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '-min.png' });

  // 로고(Home)는 최소화한 것을 닫지 않는다
  await p.evaluate(() => { if (typeof cliaLogoHome === 'function') cliaLogoHome(); });
  assert.equal(await pill.count(), 1);

  // 다른 채널을 함께: Lazada 를 열어 최소화해도 Shopee 는 그대로
  await p.evaluate(() => openBulkExcel('lazada'));
  await (await frame()).click('#bkMin');
  await pills(2);

  // 버튼: 올리던 화면이 있으면 그것을, 준비 중인 것만 있으면 새 화면을 연다
  assert.deepEqual(await p.evaluate(() => [CliaBulkMin.reopen('shopee')]), [false]);
  // 막대 = 다시 열기: 새로 불러오지 않고 보던 화면
  await pill.first().click();   // 준비 중인 것은 막대로 연다 (버튼은 새 올리기 화면)
  f = await frame();
  assert.equal(await f.evaluate(() => window.__alive), 1, 'same page, not reloaded');
  assert.equal(await pill.count(), 1);
  assert.equal(await p.evaluate(() => document.querySelectorAll('#bulkFrame').length), 1);
  assert.equal(await p.evaluate(() => new URLSearchParams(sessionStorage.getItem('clia-bulk-url')).get('job')), JOB, 'hub refresh reopens it');
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '-open.png' });

  // 최소화한 채 허브를 새로고침: 작업이 있는 것만 막대로 되살아나고, 끝나면 알려 준다
  await f.click('#bkMin'); await pills(2);
  await p.reload(); await p.waitForLoadState('load');
  await says(/Shopee[\s\S]*TH_Shopee\.xlsx/);
  assert.equal(await pill.count(), 1, 'the empty Lazada screen is not restored');
  assert.equal(await p.evaluate(() => document.getElementById('bulkOverlay').style.display), 'none');
  status = 'ready'; pct = 100;
  await says(/Ready to review/);
  await pill.click();
  await (await frame()).click('#close');
  await p.waitForFunction(() => document.getElementById('bulkOverlay').style.display === 'none');
  await pills(0);

  // 로그아웃하면 막대도 치운다
  await p.evaluate(() => openBulkExcel('shopee'));
  await (await frame()).click('#bkMin'); await pills(1);
  await p.evaluate(() => cliaLogout());
  assert.equal(await p.locator('#bulkMin .bmin-it').count(), 0);
  assert.deepEqual(errors, []);
});

test('the minimize button shows only where a hub can hold the screen', () => {
  const js = fs.readFileSync(path.join(ROOT, 'bulk/bulk.js'), 'utf8');
  assert.match(js, /if \(EMBED && qs\.get\('mini'\) === '1' && parent !== window\)/);
  assert.match(fs.readFileSync(path.join(ROOT, 'bulk/index.html'), 'utf8'), /class="x rv-shi hidden" id="bkMin"/);
  global.window = {}; require('../bulk/bulk-i18n.js');
  for (const l of ['en', 'ko', 'th', 'de', 'ar']) assert.ok(global.window.BULK_TX[l].minTip && global.window.BULK_TX[l].closeRun, l);
});
