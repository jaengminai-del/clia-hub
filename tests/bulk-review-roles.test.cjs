// 역할별 리뷰 화면 (2026-12-10 장혁님 — 12/11 HSAD TH(제작) · LGE TH(승인) 첫 사용 전):
//   못 하는 버튼은 안 보이고, 위 줄에 「내 할 일」 숫자 하나 — 에디터 = 고칠 수정 요청 (누르면 그것만 · 칸에 요청 내용 · 칸에서 바로 Fix),
//   매니저 = 승인 대기. 공유 링크: 다른 법인 · 담당 법인 없음 = 권한 없음 카드, 승인 대기 = 카드 + Log out, 임시 비밀번호 = 비밀번호 바꾸기로.
//   합성 작업 서버 (tests/fixtures/bulk-review-server.cjs, FIXTURE_AUTH=1) + 크로미움. 운영 데이터 · 버킷 · 실제 메일 없음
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

test('roles on the review screens: hidden buttons, my to-do number, change notes and Fix on the card, denied / pending cards', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_AUTH: '1' });
  const base = `http://127.0.0.1:${info.port}`, api = `/api/v1/share/${info.token}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const ctx = async (who) => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    if (who) { const s = await (await fetch(`${base}/__test/session?who=${who}`)).json(); await c.addCookies([{ name: s.cookie, value: s.value, url: base }]); }
    const pg = await c.newPage(); pg.on('pageerror', (e) => errors.push(e.message)); return pg;
  };
  const open = async (who, url) => { const pg = await ctx(who); await pg.goto(url); await pg.waitForSelector('#rv .rv-it', { state: 'attached' }); await pg.waitForFunction(() => document.querySelector('#rvGo').children.length > 0 || document.body.classList.contains('no-decide')); return pg; };
  const share = `${base}/bulk/s/${info.token}?lang=en`, jobUrl = `${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`;
  const shown = (pg, sel) => pg.locator(sel).evaluateAll((els) => els.filter((x) => x.offsetParent !== null).length);

  // 매니저가 하나 더 수정 요청 (사유 + PDP 위 표시 둘) — 에디터의 할 일이 둘
  const rev0 = await open('reviewer', share);
  assert.equal(await rev0.evaluate(async (a) => (await fetch(a + '/check', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rows: [7], action: 'changes', comment: 'Wrong capacity in the title', annotations: [{ n: 1, x: .1, y: .2, w: .3, h: .1, slice: 1, comment: 'Says 10 kg' }, { n: 2, x: .5, y: .6, w: .2, h: .1, slice: 2, comment: 'Old logo' }] }) })).status, api), 200);
  await rev0.context().close();

  // ── 에디터(HSAD TH) · 작업 화면 ──
  const ed = await open('maker', jobUrl);
  await ed.waitForSelector('#rvTodo');
  assert.deepEqual(await ed.locator('#rvTodo').evaluate((b) => [b.firstChild.textContent, b.querySelector('b').textContent, b.disabled]), ['Changes requested', '2', false]);
  assert.equal(await shown(ed, '.rv-ck'), 0, 'no select boxes — the editor decides nothing');
  assert.equal(await shown(ed, '#rvSel'), 0);
  assert.equal(await ed.locator('#rvDone').count(), 0);
  await ed.click('#rvTodo');
  await ed.waitForFunction(() => /f=todo/.test(location.search));
  // 칸: 모델명 · 제품군 · 마켓플레이스 칸(상태 + 이미지 수, 2026-12-24) · 썸네일 위 숫자(PDP 위 표시 수)뿐 — 글 · 버튼 없음 (2026-12-10 장혁)
  const cards = await ed.locator('.rv-it:not([hidden])').evaluateAll((ts) => ts.map((x) => [x.querySelector('.gd-mo').textContent, x.querySelector('.gd-mt').innerText.replace(/\s+/g, ' ').trim(), x.querySelector('.rv-nb').hidden ? '' : x.querySelector('.rv-nb').textContent, x.querySelectorAll('button').length]));
  assert.deepEqual(cards.map((c) => c[0]).sort(), ['FV1450S2B', 'WD-V12BK'], 'only what the editor has to fix');
  const byModel = Object.fromEntries(cards.map((c) => [c[0], c]));
  assert.deepEqual(byModel['WD-V12BK'].slice(1), ['WD-V12BK Washer & Dryer Shopee Changes requested', '2', 0]);
  assert.deepEqual(byModel.FV1450S2B.slice(1), ['FV1450S2B Washer & Dryer Shopee Changes requested', '', 0]);
  assert.equal(await ed.locator('.rv-cm, .rv-fx').count(), 0, 'no comment or Fix under cards');
  assert.equal(await ed.locator('#rvTodo').getAttribute('aria-pressed'), 'true');
  // 하나씩 보기: 옆 칸에 요청 내용 (번호 = PDP 위 핀) 한 번씩 · 요청한 사람은 작은 한 줄 · [Fix] 는 위 버튼 줄
  await ed.locator('.rv-it:not([hidden])', { hasText: 'WD-V12BK' }).locator('.gd-pdp').click();
  await ed.waitForSelector('.dk-bar [data-a="fix"]', { state: 'attached' });
  await ed.waitForFunction(() => { const l = document.getElementById('dkLog'); return l && !l.hidden && /Says 10 kg/.test(l.innerText); });
  const log = await ed.locator('#dkLog').innerText();
  assert.match(log.replace(/\s+/g, ' '), /Changes requested Wrong capacity in the title 1 Says 10 kg 2 Old logo Somchai Jaidee · LGE TH · /);
  assert.equal((log.match(/Says 10 kg/g) || []).length, 1, 'each comment once');
  assert.doesNotMatch(log, /Image \d of/);
  assert.deepEqual(await ed.locator('.dk-bar .dk-act[data-a]').evaluateAll((bs) => bs.filter((b) => b.offsetParent !== null).map((b) => b.dataset.a)), ['fix'], 'editor: only Fix, no approve / remove');
  await ed.click('.dk-bar [data-a="fix"]');
  await ed.waitForFunction(() => /[?&]fix=/.test(document.getElementById('edFrame').src));
  const src = await ed.evaluate(() => document.getElementById('edFrame').src);
  assert.match(src, new RegExp(`/shopee-lazada-pdp/index\\.html\\?fix=${info.job}&row=7&channel=shopee&lang=en&from=bulk`));
  // 체크리스트 ✓ 는 그 BU 를 확인했을 때만 (HS 는 아직)
  assert.equal(await ed.locator('#dkCkl .dk-ckro.dk-ckoff').count(), 1, 'no ticks before that BU checklist is confirmed');
  await ed.context().close();

  // ── 매니저(승인자) · 공유 링크 ──
  const mg = await open('reviewer', share);
  await mg.waitForSelector('#rvTodo');
  const pend = await mg.evaluate(() => [...document.querySelectorAll('#rvF [data-f="pending"] b')].map((b) => +b.textContent)[0]);
  assert.deepEqual(await mg.locator('#rvTodo').evaluate((b) => [b.firstChild.textContent, +b.querySelector('b').textContent]), ['Pending', pend], 'manager: to-do = waiting for approval');
  assert.equal(await mg.locator('#ckDl').count(), 0, 'manager: no download');
  assert.ok(await shown(mg, '.rv-ck') > 0, 'manager: select boxes');
  await mg.locator('.rv-it.rv-pending:not([hidden])').first().locator('.rv-ck input').check();
  assert.deepEqual(await mg.locator('#rvSelBar [data-b]').evaluateAll((bs) => bs.filter((b) => b.offsetParent !== null).map((b) => b.dataset.b)), ['ok', 'changes', 'remove']);
  await mg.locator('.rv-it.rv-approved:not([hidden])').first().locator('.rv-ck input').check();   // 정한 것을 고르면 Undo 도 (2026-12-10)
  assert.deepEqual(await mg.locator('#rvSelBar [data-b]').evaluateAll((bs) => bs.filter((b) => b.offsetParent !== null).map((b) => b.dataset.b)), ['ok', 'changes', 'remove', 'undo']);
  await mg.context().close();

  // ── 뷰어 · 공유 링크: 보기만 ──
  const vw = await open('viewer', share);
  assert.equal(await shown(vw, '.rv-ck'), 0);
  assert.equal(await vw.locator('#rvGo > *').count(), 0, 'viewer: nothing to do, no download');
  await vw.locator('.rv-it').first().locator('.gd-pdp').click();
  await vw.waitForSelector('.dk-bar', { state: 'attached' });
  assert.deepEqual(await vw.locator('.dk-bar .dk-act[data-a]').evaluateAll((bs) => bs.filter((b) => b.offsetParent !== null).map((b) => b.dataset.a)), []);
  await vw.context().close();

  // ── 다른 법인(uk) 매니저 · 담당 법인 없는 계정: 권한 없음 카드 + Log out ──
  for (const [who, why] of [['uk', 'This belongs to a corporation your account does not cover.'], ['nocorp', 'Your account has no corporation yet. Ask an admin to assign one.']]) {
    const pg = await ctx(who); await pg.goto(share); await pg.waitForSelector('#rvSign');
    assert.equal(await pg.locator('#rvSign b').textContent(), 'No access to this page', who);
    assert.equal(await pg.locator('#rvSign .rv-hm').textContent(), why, who);
    assert.equal(await pg.locator('.body').isVisible(), false);
    assert.equal(await pg.locator('#rvOut').textContent(), 'Log out');
    if (who === 'uk') {   // Log out → 같은 링크의 로그인 카드
      await pg.click('#rvOut');
      await pg.waitForSelector('#rvSign a[href^="/auth/?view=login"]');
      assert.match(pg.url(), new RegExp(`/bulk/s/${info.token}`));
    }
    await pg.context().close();
  }
  // 승인 대기: 카드 + Log out (막다른 화면이 아니게)
  const pd = await ctx('pending'); await pd.goto(share); await pd.waitForSelector('#rvSign');
  assert.equal(await pd.locator('#rvSign b').textContent(), 'Your account is waiting for approval');
  assert.equal(await pd.locator('#rvOut').textContent(), 'Log out');
  await pd.context().close();
  // 임시 비밀번호로 처음 들어온 계정: 비밀번호 바꾸기 → 같은 링크로 (승인 대기 카드가 아니다)
  const tp = await ctx('temp'); await tp.goto(share);
  await tp.waitForURL(/\/auth\/\?view=password/);
  assert.equal(new URL(tp.url()).searchParams.get('next'), `/bulk/s/${info.token}?lang=en`);
  await tp.context().close();

  // ── 매니저가 /bulk/ 올리기 화면을 주소로 열면: 권한 없음 (작업 화면은 볼 수 있다) ──
  const up = await ctx('reviewer'); await up.goto(`${base}/bulk/?check=1&lang=en&corp=th&channel=shopee`);
  await up.waitForURL(/\/auth\/\?denied=forbidden/);
  await up.goto(jobUrl); await up.waitForSelector('#rv .rv-it', { state: 'attached' });
  assert.match(up.url(), /job=/);
  // check=1 없이 연 Check 작업 → 같은 주소의 새 흐름
  await up.goto(`${base}/bulk/?lang=en&job=${info.job}&step=review`);
  await up.waitForFunction(() => /[?&]check=1/.test(location.search));
  await up.waitForSelector('#rv .rv-it', { state: 'attached' });
  await up.context().close();
  assert.deepEqual(errors, []);
});
