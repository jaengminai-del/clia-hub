// 지난 업로드 숨기기 (2026-12-11 장혁님 — 테스트 작업 정리): 관리자만 줄마다 Hide · 「Hidden N」 토글 → Show.
//   목록 · 개수에서만 빠지고 작업 · 리뷰 링크 · 기록은 그대로. 숨김 · 되돌리기는 Activity 에 한 줄. 다른 역할은 서버 403 · 버튼 없음.
//   합성 작업 서버 (tests/fixtures/bulk-review-server.cjs, FIXTURE_AUTH=1). 운영 데이터 · 버킷 · 실제 메일 없음
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');

let pw = null;
try { pw = require('playwright'); } catch (_) {}
async function launch() {
  try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); }
}
function startServer(t, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-review-server.cjs')], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ...env } });
    t.after(() => child.kill('SIGTERM'));
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; const line = buf.split('\n').find((x) => x.startsWith('{"port"')); if (line) resolve(JSON.parse(line)); });
    child.on('exit', (c) => reject(new Error('fixture server exited ' + c)));
  });
}

test('past uploads: admin hides and shows a job; list and count skip hidden; job, link and history stay; other roles 403 and no buttons; Activity lines', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_AUTH: '1' });
  const base = `http://127.0.0.1:${info.port}`;
  const cookie = {};
  for (const w of ['admin', 'maker', 'reviewer', 'viewer']) { const s = await (await fetch(`${base}/__test/session?who=${w}`)).json(); cookie[w] = `${s.cookie}=${s.value}`; }
  const call = async (who, p, body) => { const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { cookie: cookie[who], ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, d: await r.json().catch(() => ({})) }; };
  const list = (who, hid) => call(who, `/api/v1/bulk/jobs?country=th&channel=shopee${hid ? '&hidden=1' : ''}`);

  let r = await list('admin');
  assert.equal(r.d.total, 2); assert.equal(r.d.hidden, 0);
  assert.ok(r.d.jobs.some((x) => x.id === info.job));
  // 다른 역할: 숨기기 · 숨긴 목록 403, 목록에 숨김 수 없음
  for (const w of ['maker', 'reviewer', 'viewer']) {
    assert.equal((await call(w, `/api/v1/bulk/jobs/${info.job}/hide`, { hidden: true })).status, 403, w);
    assert.equal((await list(w, true)).status, 403, w);
    assert.equal((await list(w)).d.hidden, undefined, w);
  }
  // 관리자 숨김 → 목록 · 개수에서 빠짐, 숨긴 목록에만
  assert.deepEqual((await call('admin', `/api/v1/bulk/jobs/${info.job}/hide`, { hidden: true })).d, { ok: true, hidden: true });
  r = await list('admin');
  assert.equal(r.d.total, 1); assert.equal(r.d.hidden, 1); assert.ok(!r.d.jobs.some((x) => x.id === info.job));
  assert.deepEqual((await list('admin', true)).d.jobs.map((x) => x.id), [info.job]);
  assert.equal((await list('maker')).d.total, 1, 'hidden for everyone');
  // 작업 · 리뷰 · 공유 링크는 그대로
  assert.equal((await call('maker', `/api/v1/bulk/jobs/${info.job}`)).status, 200);
  assert.equal((await call('reviewer', `/api/v1/share/${info.token}`)).status, 200);
  // 같은 요청 두 번은 기록 한 줄
  await call('admin', `/api/v1/bulk/jobs/${info.job}/hide`, { hidden: true });

  // 화면: 관리자 — 줄마다 Hide, 「Hidden 1」 토글 → Show
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const open = async (who) => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: process.env.HIDE_SHOT ? 2 : 1 });
    const [k, v] = cookie[who].split('='); await c.addCookies([{ name: k, value: v, url: base }]);
    const pg = await c.newPage(); pg.on('pageerror', (e) => errors.push(e.message));
    await pg.goto(`${base}/bulk/?lang=en&corp=th&channel=shopee&check=1`); await pg.waitForSelector('#past:not(.hidden) .pu-it'); return pg;
  };
  const ad = await open('admin');
  assert.equal(await ad.locator('#pastN').textContent(), '1');
  assert.equal(await ad.locator('#pastH').textContent(), 'Hidden 1');
  assert.deepEqual(await ad.locator('#pastL [data-hide]').allTextContents(), ['Hide']);
  await ad.click('#pastH');
  await ad.waitForFunction(() => document.getElementById('pastH').getAttribute('aria-pressed') === 'true' && document.querySelector('#pastL [data-hide]').textContent === 'Show');
  assert.equal(await ad.locator('#pastL .pu-it').getAttribute('data-id'), info.job);
  if (process.env.HIDE_SHOT) {
    await ad.click('#pastH'); await ad.waitForFunction(() => document.getElementById('pastH').getAttribute('aria-pressed') === 'false');
    await ad.locator('#past').scrollIntoViewIfNeeded(); await ad.screenshot({ path: path.join(process.env.HIDE_SHOT, 'past-admin.png') });
    await ad.click('#pastH'); await ad.waitForFunction(() => document.getElementById('pastH').getAttribute('aria-pressed') === 'true');
    await ad.screenshot({ path: path.join(process.env.HIDE_SHOT, 'past-hidden.png') });
  }
  await ad.click('#pastL [data-hide]');   // Show — 마지막 하나라 목록으로 돌아간다
  await ad.waitForFunction(() => document.getElementById('pastN').textContent === '2' && document.getElementById('pastH').classList.contains('hidden'));
  assert.equal((await list('admin')).d.hidden, 0);
  // 다른 역할 화면: 버튼 · 토글 없음
  const ed = await open('maker');
  assert.equal(await ed.locator('#pastL [data-hide]').count(), 0);
  assert.equal(await ed.locator('#pastH').isHidden(), true);
  // Activity: 숨김 한 줄 · 다시 보이기 한 줄, 관리자 이름
  const ev = (await call('admin', `/api/v1/review-events?job=${info.job}`)).d.events.filter((e) => e.action === 'hide' || e.action === 'unhide');
  assert.deepEqual(ev.map((e) => [e.action, e.by]), [['unhide', 'Hana Kim'], ['hide', 'Hana Kim']]);
  assert.deepEqual(errors, []);
});
