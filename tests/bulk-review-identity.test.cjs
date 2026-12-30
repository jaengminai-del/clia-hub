// 벌크 리뷰 · 공유 링크 — 로그인한 사람 = 리뷰어, 「누가 만들고 누가 리뷰했나」 (2026-12-10).
//   합성 작업 서버(tests/fixtures/bulk-review-server.cjs, FIXTURE_AUTH=1 — 합성 계정 둘) + 크로미움. 운영 데이터 · 버킷 · 실제 메일 없음
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');

let pw = null;
try { pw = require('playwright'); } catch (_) {}
async function launch() {
  try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); }
}
function startServer(t, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-review-server.cjs')], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ...env } });
    t.after(() => child.kill('SIGTERM'));
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      const line = buf.split('\n').find((x) => x.startsWith('{"port"'));
      if (line) resolve(JSON.parse(line));
    });
    child.on('exit', (c) => reject(new Error('fixture server exited ' + c)));
  });
}

test('orgLabel: one line for the account\'s side', () => {
  const { orgLabel } = require('../auth/roles');
  assert.equal(orgLabel({ corporation: 'th', corps: ['th'] }), 'LGE TH');
  assert.equal(orgLabel({ corporation: 'sg' }), 'LGE SG');
  assert.equal(orgLabel({ corporation: 'hsad', corps: ['th'] }), 'HSAD TH');
  assert.equal(orgLabel({ corporation: 'hsad', corps: ['th', 'sg'] }), 'HSAD');
  assert.equal(orgLabel({ corporation: 'hq' }), 'LGE HQ');
  assert.equal(orgLabel({ corporation: 'hsadth', corps: ['th'] }), 'HSAD TH');
  assert.equal(orgLabel({ corporation: 'other', company: 'Studio X' }), 'Studio X');
  assert.equal(orgLabel(null), '');
});

test('bulk review: signed-in reviewer is recorded with name and side; who did what lives in the Activity popover', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_AUTH: '1' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const watch = (pg) => { pg.on('pageerror', (e) => errors.push(e.message)); return pg; };
  const share = `${base}/bulk/s/${info.token}?lang=en`;
  const session = async (who) => (await fetch(`${base}/__test/session?who=${who}`)).json();

  // ── 로그인 안 한 사람: 공유 링크 → 로그인 · 가입만 (이름만 적고 들어가는 방식은 없음, 2026-12-10 장혁님) — 같은 링크로 돌아오게 ──
  const anon = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pa = watch(await anon.newPage());
  await pa.goto(share);
  await pa.waitForSelector('#rvSign');
  assert.equal(await pa.locator('.body').isVisible(), false, 'the review is not shown before signing in');
  const hrefs = await pa.locator('#rvSign a').evaluateAll((a) => a.map((x) => x.getAttribute('href')));
  const next = encodeURIComponent(`/bulk/s/${info.token}?lang=en`);
  assert.deepEqual(hrefs, [`/auth/?view=login&lang=en&next=${next}`, `/auth/?view=signup&lang=en&next=${next}`]);
  assert.equal(await pa.locator('#rvSign button').count(), 0, 'no "name only" way in');
  // 서버도: 로그인 없이는 공유 API 를 못 쓴다
  for (const [m, u, body] of [['GET', `/api/v1/share/${info.token}`], ['GET', `/api/v1/share/${info.token}/events`], ['POST', `/api/v1/share/${info.token}/check`, { rows: [3], action: 'ok', by: 'Anyone' }]]) {
    const r = await fetch(base + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    assert.equal(r.status, 401, `${m} ${u}`);
    assert.equal((await r.json()).code, 'login_required');
  }
  // 승인 대기 계정: 볼 수 없다 (화면 · API)
  const sp = await session('pending');
  const pend = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await pend.addCookies([{ name: sp.cookie, value: sp.value, url: base }]);
  const pp = watch(await pend.newPage());
  await pp.goto(share);
  await pp.waitForSelector('#rvSign');
  assert.equal(await pp.locator('#rvSign b').textContent(), 'Your account is waiting for approval');
  assert.equal(await pp.locator('#rvSign a').count(), 0);
  assert.equal((await pp.evaluate(async (tk) => (await fetch(`/api/v1/share/${tk}`)).status, info.token)), 403);

  // 로그인 화면 → 같은 공유 링크로 돌아온다
  const anon2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pl = watch(await anon2.newPage());
  await pl.goto(share);
  await pl.waitForSelector('#rvSign');
  await pl.click('#rvSign a.primary');
  await pl.waitForSelector('#em');
  await pl.fill('#em', 'somchai.fixture@example.test');
  await pl.fill('#pw', 'Fixture-pass-2026!');
  await Promise.all([pl.waitForURL(`**/bulk/s/${info.token}?lang=en`), pl.click('button[type="submit"]')]);
  await pl.waitForSelector('#rv .rv-it', { state: 'attached' });
  await pl.waitForFunction(() => /Somchai Jaidee · LGE TH/.test((document.getElementById('rvWho') || {}).textContent || ''));

  // ── 로그인한 리뷰어: 이름 칸 없음 · 계정 이름 · 소속, 작업 · 제품마다 누가 ──
  const s = await session('reviewer');
  const rv = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await rv.addCookies([{ name: s.cookie, value: s.value, url: base }]);
  const pg = watch(await rv.newPage());
  await pg.goto(share);
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  await pg.waitForFunction(() => /Somchai/.test((document.getElementById('rvWho') || {}).textContent || ''));
  assert.equal((await pg.locator('#rvWho').textContent()).trim(), 'Somchai Jaidee · LGE TH');
  assert.equal(await pg.locator('#rvWho').isDisabled(), true, 'the account name is not editable');
  // 본문에는 누가 한 줄이 없다 — 기록은 머리 오른쪽 Activity 버튼 하나 (2026-12-10 장혁님)
  assert.equal(await pg.locator('#rvMade, #rvLast, .gd-who, .dk-who').count(), 0);
  await pg.waitForSelector('#rvActB');
  assert.equal(await pg.locator('#rvActB').getAttribute('aria-label'), 'Activity');
  const MODEL = { 2: 'OLED65C4PSA', 3: 'OLED55B4PSA', 4: '75QNED86TSA', 5: 'FV1450S2B', 6: 'FV1411H3BA' };   // 합성 작업의 줄 → 모델 (fixture PRODUCTS)
  const card = (row) => pg.locator('.rv-it').filter({ has: pg.locator('.gd-mo', { hasText: new RegExp(`^${MODEL[row]}$`) }) });

  // 승인 · 수정 요청 · 빼기 — 이름 입력 없이 계정으로 기록 (서버가 적은 이름보다 계정을 쓴다)
  const act = (body) => pg.evaluate(async ([tk, b]) => (await fetch(`/api/v1/share/${tk}/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json(), [info.token, body]);
  const items = await pg.evaluate(async (tk) => (await (await fetch(`/api/v1/share/${tk}`)).json()).items, info.token);
  const rv3 = items.find((x) => x.row === 3), rv4 = items.find((x) => x.row === 4);
  let r = await act({ rows: [3], action: 'ok', by: 'Someone else', reviewed: { 3: { hash: rv3.hash, contentDigest: rv3.contentDigest } } });
  let it = r.items.find((x) => x.row === 3);
  assert.equal(it.check, 'ok');
  assert.equal(it.checkedBy, 'Somchai Jaidee');
  assert.equal(it.checkedOrg, 'LGE TH');
  r = await act({ rows: [4], action: 'changes', comment: 'Use the 2026 label' });
  it = r.items.find((x) => x.row === 4);
  assert.deepEqual([it.change.by, it.change.org], ['Somchai Jaidee', 'LGE TH']);
  r = await act({ rows: [6], action: 'remove' });
  it = r.items.find((x) => x.row === 6);
  assert.equal(it.check, 'removed');
  assert.deepEqual([it.removedBy, it.removedOrg], ['Somchai Jaidee', 'LGE TH']);
  assert.deepEqual(Object.keys(r.createdBy).sort(), ['at', 'name', 'org'], 'the share view does not expose the uploader\'s account id');
  assert.ok(rv4);
  // 공유 화면의 Activity 팝오버: 새것부터 · 이름 · 소속 · 제품. Esc · 바깥 클릭으로 닫힘
  await pg.click('#rvActB');
  await pg.waitForSelector('#rvActL > li');
  assert.equal(await pg.locator('#rvActB').getAttribute('aria-expanded'), 'true');
  const rowsS = await pg.locator('#rvActL > li').allInnerTexts();
  assert.match(rowsS[0], /^Removed\s+FV1411H3BA\s+Somchai Jaidee · LGE TH · /);
  assert.ok(rowsS.some((x) => /^Approved\s+OLED55B4PSA\s+Somchai Jaidee · LGE TH · /.test(x)), rowsS.join(' | '));
  assert.ok(rowsS.some((x) => /^Uploaded\s+Mina Park · HSAD TH · /.test(x)), rowsS.join(' | '));
  await pg.keyboard.press('Escape');
  await pg.waitForSelector('#rvActP', { state: 'detached' });
  await pg.click('#rvActB');
  await pg.waitForSelector('#rvActP');
  await pg.mouse.click(700, 600);
  await pg.waitForSelector('#rvActP', { state: 'detached' });
  // 이력 (작은 줄) 에 소속
  const ev = await pg.evaluate(async (tk) => (await (await fetch(`/api/v1/share/${tk}/events?row=3`)).json()).events, info.token);
  assert.ok(ev.some((x) => x.by === 'Somchai Jaidee' && x.org === 'LGE TH'), JSON.stringify(ev.slice(0, 3)));

  // ── 소유자 화면 (/bulk/ 작업 Review) — 로그인한 만든 사람이 수정 요청하면 그 계정으로 (본인 승인은 기존 규칙대로 막힌다) ──
  const m = await session('maker');
  const mk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await mk.addCookies([{ name: m.cookie, value: m.value, url: base }]);
  const po = watch(await mk.newPage());
  await po.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await po.waitForSelector('#rv .rv-it', { state: 'attached' });
  await po.waitForSelector('#rvActB');
  const own = await po.evaluate(async (job) => {
    return (await fetch(`/api/v1/bulk/jobs/${job}/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows: [7], action: 'changes', comment: 'Swap the hero image' }) })).json();
  }, info.job);
  const o7 = own.items.find((x) => x.row === 7);
  assert.deepEqual([o7.check, o7.change.by, o7.change.org], ['changes', 'Mina Park', 'HSAD TH']);

  // ── Activity: 제품 수정 (작업 안에서 연 빌더가 저장 — 빌더 주소의 &job=) · 받기 · 공유 링크 만들기 ──
  const url5 = `https://www.lg.com/th/washers/front-load/fv1450s2b/`;
  const put = await po.evaluate(async ([u, job]) => (await fetch(`/api/v1/edits?url=${encodeURIComponent(u)}&channel=shopee`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    referrer: `/shopee-lazada-pdp/index.html?url=${encodeURIComponent(u)}&channel=shopee&from=bulk&job=${job}`, body: JSON.stringify({ html: '<div class="lg-container"><p>Edited copy</p></div>' }) })).status, [url5, info.job]);
  assert.equal(put, 200);
  // 받기는 지금처럼 승인이 다 끝난 뒤에만 — 리뷰어가 남은 것을 모두 승인
  const left = (await pg.evaluate(async (tk) => (await (await fetch(`/api/v1/share/${tk}`)).json()).items, info.token)).filter((x) => x.check !== 'ok' && x.check !== 'removed');
  const fin = await act({ rows: left.map((x) => x.row), action: 'ok', reviewed: Object.fromEntries(left.map((x) => [x.row, { hash: x.hash, contentDigest: x.contentDigest }])) });
  assert.ok(fin.items, JSON.stringify(fin).slice(0, 200));
  const dl = await po.evaluate(async (job) => (await fetch(`/api/v1/bulk/jobs/${job}/file`)).status, info.job);
  assert.equal(dl, 200);
  const jv = await po.evaluate(async (job) => (await fetch(`/api/v1/bulk/jobs/${job}`)).json(), info.job);
  assert.deepEqual([jv.downloadedBy.name, jv.downloadedBy.org], ['Mina Park', 'HSAD TH']);
  const sh = await po.evaluate(async (job) => (await fetch(`/api/v1/bulk/jobs/${job}/share`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json(), info.job);
  assert.match(sh.url, /^\/bulk\/s\//);
  const all = await po.evaluate(async (job) => (await (await fetch(`/api/v1/review-events?job=${job}&limit=200`)).json()).events, info.job);
  const has = (action, by, org) => all.some((x) => x.action === action && x.by === by && x.org === org);
  assert.ok(has('upload', 'Mina Park', 'HSAD TH'), 'upload');
  assert.ok(has('approve', 'Somchai Jaidee', 'LGE TH'), 'approve');
  assert.ok(has('request_changes', 'Somchai Jaidee', 'LGE TH'), 'changes');
  assert.ok(has('remove', 'Somchai Jaidee', 'LGE TH'), 'remove');
  assert.ok(has('edit', 'Mina Park', 'HSAD TH'), 'edit');
  assert.ok(has('download', 'Mina Park', 'HSAD TH'), 'download');
  assert.ok(has('share', 'Mina Park', 'HSAD TH'), 'share');
  assert.ok(all.every((x, i) => !i || all[i - 1].at >= x.at), 'newest first');
  // 화면: Activity 팝오버 — 한꺼번에 승인한 것은 한 줄 (서버는 제품마다)
  const nFin = left.length;
  assert.ok(nFin > 1, 'bulk approve covers several products');
  assert.equal(all.filter((x) => x.action === 'approve' && x.by === 'Somchai Jaidee').length, nFin + 1, 'the server keeps one record per product');
  // 무엇을 고쳤는지도 목록에 보인다 (2026-12-30) — 화면이 받은 기록에 끼워 넣어 본다
  await po.route('**/api/v1/review-events?job=*', async (route) => {
    const res = await route.fetch(), d = await res.json(), at = Date.now() - 864e5 * 9, x = (model, comment, by = 'Mina Park') => ({ id: model + comment, at, action: 'edit', by, org: 'HSAD TH', model, comment });
    d.events.push(x('AAA1', 'Added from LG.com: <b>Quiet</b>'), x('BBB1', 'Shopee images: 3 taken out', 'Somchai Jaidee'), x('BBB2', '', 'Somchai Jaidee'));
    await route.fulfill({ response: res, json: d });
  });
  await po.reload();
  await po.waitForSelector('#rv .rv-it', { state: 'attached' });
  await po.click('#rvActB');
  await po.waitForSelector('#rvActL > li');
  const rowsA = await po.locator('#rvActL > li').allInnerTexts();
  assert.ok(rowsA.some((x) => /^Edited\s+AAA1\s+Added from LG\.com: <b>Quiet<\/b>\s+Mina Park/.test(x)), rowsA.join(' | '));
  const twoB = po.locator('#rvActL > li').last(); await twoB.locator('.rv-ag').click();
  assert.match(await twoB.innerText(), /BBB1\s+Shopee images: 3 taken out\s+BBB2/);
  assert.match(rowsA[0], /^Shared a link\s+Mina Park · HSAD TH · /);
  assert.ok(rowsA.some((x) => /^Downloaded\s+Mina Park · HSAD TH · /.test(x)), rowsA.join(' | '));
  assert.ok(rowsA.some((x) => /^Uploaded\s+Mina Park · HSAD TH · /.test(x)), rowsA.join(' | '));
  assert.ok(rowsA.some((x) => /^Edited\s+FV1450S2B\s+Mina Park · HSAD TH · /.test(x)), rowsA.join(' | '));
  const grp = po.locator('#rvActL > li').filter({ has: po.locator('.rv-ag') }).filter({ hasText: `Approved` });
  assert.equal(await grp.count(), 1, rowsA.join(' | '));
  assert.match(await grp.innerText(), new RegExp(`^.?\\s*Approved\\s+${nFin} products\\s+Somchai Jaidee · LGE TH · `));
  const list = grp.locator('.rv-agl');
  assert.equal(await list.isVisible(), false, 'collapsed by default');
  await grp.locator('.rv-ag').click();
  assert.equal(await list.isVisible(), true);
  assert.equal(await grp.locator('.rv-ag').getAttribute('aria-expanded'), 'true');
  assert.equal(await list.locator('li').count(), nFin);
  await grp.locator('.rv-ag').click();
  assert.equal(await list.isVisible(), false, 'collapses again');
  assert.equal(await po.locator('#rvActP').count(), 1, 'toggling a group keeps the popover open');

  assert.deepEqual(errors, []);
});

test('bulk review: old jobs without a record show "—" in Activity; accounts off keeps the name box', { skip: !pw && 'playwright not installed', timeout: 90000 }, async (t) => {
  const info = await startServer(t, {});
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/bulk/s/${info.token}?lang=en`);
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  assert.equal(await pg.locator('#rvSign').count(), 0, 'no sign-in card while accounts are off');
  assert.equal(await pg.locator('#rvMade, .gd-who').count(), 0);
  if (await pg.locator('#rvName').count()) { await pg.fill('#rvName', 'Guest'); await pg.click('.rv-modal .clia-btn.primary'); }   // 계정이 꺼진 서버: 예전처럼 이름
  await pg.click('#rvActB');
  await pg.waitForSelector('#rvActL > li');
  const old = await pg.locator('#rvActL > li').allInnerTexts();
  assert.match(old[0], /^Shared a link\s+— · /, 'a record without a name shows "—"');
  assert.equal(await pg.locator('#rvWho').isDisabled().catch(() => false), false, 'the typed name stays editable');
  assert.deepEqual(errors, []);
});

test('bulk review: checklist per BU — pops when a BU is done, once per BU, recorded in Activity', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_AUTH: '1' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const s = await (await fetch(`${base}/__test/session?who=reviewer`)).json();
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await c.addCookies([{ name: s.cookie, value: s.value, url: base }]);
  const pg = await c.newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  const share = `${base}/bulk/s/${info.token}?lang=en`;
  const api = `/api/v1/share/${info.token}`;
  const HS = ['FV1450S2B', 'FV1411H3BA', 'WD-V12BK', 'GN-B392PLGB', 'GC-X257CSES', 'MS2336GIB', 'A9K-ULTRA'];
  await pg.goto(share);
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  const decide = (models, action) => pg.evaluate(async ([a, ms, act]) => {
    const its = (await (await fetch(a)).json()).items.filter((x) => ms.includes(x.model));
    const r = await fetch(a + '/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: its.map((x) => x.row), action: act, override: true,
      reviewed: Object.fromEntries(its.map((x) => [x.row, { hash: x.hash, contentDigest: x.contentDigest }])) }) });
    return r.status;
  }, [api, models, action]);
  // 서버: 그 BU 가 덜 끝났으면 기록하지 않는다
  const all4 = { legal: true, typo: true, usp: true, model: true };
  const early = await pg.evaluate(async ([a, b]) => (await fetch(a + '/final-check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ checklist: b, bu: 'HS' }) })).json(), [api, all4]);
  assert.equal(early.code, 'bu_not_done');
  // HS 하나만 남기고 정한다 (승인 · 빼기)
  assert.equal(await decide(HS.slice(0, 5), 'ok'), 200);
  assert.equal(await decide(['A9K-ULTRA'], 'remove'), 200);
  await pg.reload();
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  assert.equal(await pg.locator('.rv-modal').count(), 0, 'nothing pops while HS still has a product left');
  // 마지막 HS 제품을 화면에서 승인 → HS 체크리스트
  const card = (m) => pg.locator('.rv-it').filter({ has: pg.locator('.gd-mo', { hasText: new RegExp(`^${m}$`) }) });
  await card('MS2336GIB').locator('.gd-mo').click();
  await pg.getByRole('button', { name: 'Approve', exact: true }).first().click();
  await pg.waitForSelector('.rv-modal input[data-ck]');
  assert.equal(await pg.locator('#rvDlgT').textContent(), 'HS · 7 products');
  assert.deepEqual(await pg.locator('.rv-modal input[data-ck]').evaluateAll((xs) => xs.map((x) => x.dataset.ck)), ['legal', 'typo', 'usp', 'model']);
  for (const id of ['legal', 'typo', 'usp', 'model']) await pg.check(`.rv-modal input[data-ck="${id}"]`);
  await pg.click('.rv-modal .clia-btn.primary');
  await pg.waitForSelector('.rv-modal', { state: 'detached' });
  const view = await pg.evaluate(async (a) => (await (await fetch(a)).json()).check.buChecks, api);
  assert.deepEqual([view.HS.by, view.HS.org, view.HS.n], ['Somchai Jaidee', 'LGE TH', 7]);
  // 확인한 BU 는 다시 안 뜬다
  await pg.goto(share);
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  await pg.waitForTimeout(800);
  assert.equal(await pg.locator('.rv-modal').count(), 0);
  // 다른 BU (IT · 1 제품) 가 끝나면 그 BU 체크리스트가 또
  await card('27GR95QE').locator('.gd-mo').click();
  await pg.getByRole('button', { name: 'Approve', exact: true }).first().click();
  await pg.waitForFunction(() => (document.getElementById('rvDlgT') || {}).textContent === 'IT · 1 product');
  for (const id of ['legal', 'typo', 'usp', 'model']) await pg.check(`.rv-modal input[data-ck="${id}"]`);
  await pg.click('.rv-modal .clia-btn.primary');
  await pg.waitForSelector('.rv-modal', { state: 'detached' });
  // 확인한 BU 의 제품이 다시 바뀌어도(수정 요청 → 다시 승인) 다시 띄우지 않는다 — BU 마다 딱 한 번 (장혁님 12-10)
  assert.equal(await decide(['FV1450S2B'], 'changes'), 200);
  await pg.goto(share);
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  await card('FV1450S2B').locator('.gd-mo').click();
  await pg.getByRole('button', { name: 'Approve', exact: true }).first().click();
  await pg.waitForFunction((a) => fetch(a).then((r) => r.json()).then((j) => j.items.find((x) => x.model === 'FV1450S2B').check === 'ok'), api);
  await pg.waitForTimeout(800);
  assert.equal(await pg.locator('.rv-modal').count(), 0, 'HS does not ask again');
  assert.equal((await pg.evaluate(async (a) => (await (await fetch(a)).json()).check.buChecks, api)).HS.n, 7, 'the HS record stays');
  // 서버 기록 · Activity
  const evs = await pg.evaluate(async (a) => (await (await fetch(a + '/events?limit=200')).json()).events, api);
  const fc = evs.filter((x) => x.action === 'final_check');
  assert.deepEqual(fc.map((x) => [x.bu, x.n, x.by, x.org]), [['IT', 1, 'Somchai Jaidee', 'LGE TH'], ['HS', 7, 'Somchai Jaidee', 'LGE TH']]);
  await pg.click('#rvActB');
  await pg.waitForSelector('#rvActL > li');
  const rows = await pg.locator('#rvActL > li').allInnerTexts();
  assert.ok(rows.some((x) => /^Checked: IT · 1 product\s+Somchai Jaidee · LGE TH · /.test(x)), rows.join(' | '));
  assert.equal(rows.filter((x) => /^Checked: HS/.test(x)).length, 1, 'HS is checked once');
  assert.ok(rows.some((x) => /^Checked: HS · 7 products\s+Somchai Jaidee · LGE TH · /.test(x)), rows.join(' | '));
  assert.deepEqual(errors, []);
});

// BU 별 받기 (2026-12-10): 받기 버튼 하나 → All · 이 작업에 있는 BU. 끝난 BU 만 누를 수 있고, 안 끝난 것은 흐리게.
//   줄마다 숫자만: 승인된 수 / 뺀 것을 뺀 전체, 남은 것이 있으면 · 남은 수 (승인도 빼기도 안 된 제품 — 수정 요청 포함). 끝난 BU 는 「5/5」 만.
//   작업 화면(에디터)과 공유 링크 화면(엑셀을 받을 수 있는 계정)이 같은 메뉴 · 받으면 Activity 에 한 줄. 서버 쪽 규칙은 bulk-bu-download.test.cjs
test('bulk review: Download menu per BU — a finished BU downloads alone, the rest show what is left; same on the share link', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_AUTH: '1' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const open = async (who, url) => {
    const s = await (await fetch(`${base}/__test/session?who=${who}`)).json();
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    await c.addCookies([{ name: s.cookie, value: s.value, url: base }]);
    const pg = await c.newPage(); pg.on('pageerror', (e) => errors.push(e.message));
    await pg.goto(url);
    await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
    return pg;
  };
  const share = `${base}/bulk/s/${info.token}?lang=en`, api = `/api/v1/share/${info.token}`;
  const menu = async (pg) => { await pg.click('#ckDl'); await pg.waitForSelector('#rvDlP'); return pg.locator('#rvDlP .opt').evaluateAll((os) => os.map((o) => [o.firstChild.textContent, (o.querySelector('.n') || {}).textContent || '', o.disabled])); };
  const got = (pg) => pg.evaluate(async (a) => (await (await fetch(a + '/events?limit=200')).json()).events.filter((x) => x.action === 'download').map((x) => [x.bu, x.n, x.via, x.by]), api);   // 서버가 내준 받기 (최근 것부터)
  const pick = async (pg, bu) => (await Promise.all([pg.waitForEvent('download'), pg.click(`#rvDlP .opt[data-bu="${bu}"]`)]))[0].suggestedFilename();

  // 리뷰어(매니저): MS 5 · IT 1 을 모두, HS 는 둘만 승인하고 MS 체크리스트만 확인 — 매니저는 엑셀을 받을 수 없어 공유 링크 화면에 받기 버튼이 없다
  const rev = await open('reviewer', share);
  assert.equal(await rev.evaluate(async ([a, ms]) => {
    const its = (await (await fetch(a)).json()).items.filter((x) => ms.includes(x.model));
    return (await fetch(a + '/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: its.map((x) => x.row), action: 'ok', override: true,
      reviewed: Object.fromEntries(its.map((x) => [x.row, { hash: x.hash, contentDigest: x.contentDigest }])) }) })).status;
  }, [api, ['OLED55B4PSA', '75QNED86TSA', 'S90TY', 'XG8T', '27GR95QE', 'WD-V12BK', 'GC-X257CSES']]), 200);
  assert.equal(await rev.evaluate(async (a) => (await fetch(a + '/final-check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ checklist: { legal: true, typo: true, usp: true, model: true }, bu: 'MS' }) })).status, api), 200);
  await rev.reload();
  await rev.waitForSelector('#rv .rv-it', { state: 'attached' });
  assert.equal(await rev.locator('#ckDl').count(), 0, 'no Download button for an account that may not download');
  assert.equal(await rev.evaluate(async (a) => (await fetch(a + '/file?bu=MS')).status, api), 403);

  // ── 작업 화면 (에디터): 받기 버튼은 Review 윗줄에 — 내 할 일(고칠 수정 요청 1) · 받기 · Next. 남은 수(5 left)는 왼쪽 목록 · 받기 메뉴에 (2026-12-10) ──
  const own = await open('maker', `${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await own.waitForSelector('#rvTodo');
  assert.deepEqual(await own.locator('#rvGo > *').allTextContents(), ['Changes requested1', 'Download Excel', 'Next']);
  assert.match(await own.locator('#rvNav .rv-navhd').innerText(), /5 left/);
  // [이름, 숫자, 못 누름] — 승인된 것이 없는 ES 만 못 누른다 (에디터는 승인할 수 없다, 2026-12-29). HS: 7개 중 1개 뺌 → 6, 승인 2, 남은 4 (안 본 3 + 수정 요청 1). All: 14 - 뺀 1 = 13, 승인 8, 남은 5 — 윗줄의 「5 left」 와 같은 수 (2026-12-10)
  //   IT 는 다 승인됐지만 체크리스트 확인 전 — 체크리스트는 승인자가 남긴다 (서버 final-check = review.approve). 받는 사람(에디터)에게는 체크리스트 이름이 설명
  const LOCKED = [['All', '8/13 · 5 left', false], ['MS', '5/5', false], ['IT', '1/1', false], ['HS', '2/6 · 4 left', false], ['ES', '0/1 · 1 left', true]];
  assert.deepEqual(await menu(own), LOCKED);
  assert.equal(await own.locator('#rvDlP .opt[data-bu="IT"]').getAttribute('title'), 'Approval checklist');
  assert.deepEqual(await own.evaluate(() => { const b = document.getElementById('ckDl').getBoundingClientRect(), p = document.getElementById('rvDlP').getBoundingClientRect();
    return [b.top < 200, p.top >= b.bottom, Math.round(p.right) === Math.round(b.right), p.bottom <= innerHeight, document.getElementById('ckDl').getAttribute('aria-expanded')]; }), [true, true, true, true, 'true'], 'the menu opens under the button at the top of the screen');
  // 무엇이 남았는지 (2026-12-29): 메뉴 맨 위 · 줄마다 이유 + 제품 보기, 목록 위에도 늘 보인다
  assert.match(await own.locator('#rvDlP .rv-dlt').innerText(), /only approved products are filled in/);
  assert.deepEqual(await own.locator('#rvDlP .rv-dlw').allInnerTexts().then((a) => a.map((x) => x.replace(/\s+/g, ' ').trim())), ['Waiting for the approver to confirm the checklist', '1 change request to fix · 3 to approve Show products', '1 to approve Show products']);
  assert.match(await own.locator('#rvDlN').innerText(), /^5 products are not approved yet\. You can still download/);
  assert.deepEqual(await own.locator('#rvDlN button').allTextContents(), ['HS4', 'ES1']);
  assert.equal(await rev.locator('#rvDlN').isHidden(), true, 'no download notice for an account that may not download');
  await own.click('#rvDlP [data-see="HS"]');
  assert.equal(await own.locator('#rvDlP').count(), 0);
  assert.equal(await own.locator('#rv .rv-it:visible').count(), 4, 'exactly the HS products still open');
  assert.match(own.url(), /f=left.*bu=hs/);
  await own.click('#rvF [data-f="left"]');   // 칩을 누르면 이 거르기를 끈다
  await own.click('#rvNav [data-pick=""]');
  assert.ok(await own.locator('#rv .rv-it:visible').count() > 5);
  await menu(own);
  await own.locator('#rvDlP .opt[data-bu="ES"]').click({ force: true });   // 승인된 것이 없는 BU 는 눌러도 아무 일 없음
  assert.equal(await own.locator('#rvDlP').count(), 1);
  // 승인이 남은 BU: 남은 제품을 보여 준다 → 취소하면 아무것도 받지 않는다 → 승인된 것만 받기. 에디터에게는 승인 버튼이 없다
  await own.click('#rvDlP .opt[data-bu="HS"]');
  await own.waitForSelector('.rv-modal');
  assert.equal(await own.locator('#rvDlgT').textContent(), '4 products are not approved yet');
  assert.match(await own.locator('.rv-modal').innerText(), /2 approved products are filled in/);
  assert.equal(await own.locator('.rv-modal .rv-dlm li').count(), 4, 'names the products');
  assert.deepEqual(await own.locator('.rv-modal .xpb button').allTextContents(), ['Cancel', 'Download 2 approved only']);
  await own.click('.rv-modal .clia-btn:not(.primary)');
  assert.deepEqual(await got(rev), [], 'cancel asks the server for nothing');
  await menu(own);
  await own.click('#rvDlP .opt[data-bu="HS"]');
  const [part] = await Promise.all([own.waitForEvent('download'), own.click('.rv-modal .clia-btn.primary')]);
  assert.equal(part.suggestedFilename(), 'shopee-mass-update_HS.xlsx');
  await menu(own);
  assert.equal(await pick(own, 'MS'), 'shopee-mass-update_MS.xlsx');
  assert.equal(await own.locator('#rvDlP').count(), 0, 'the menu closes after a pick');
  assert.match(own.url(), /step=review/, 'a BU download keeps the Review list');
  // 체크리스트를 아직 확인하지 않은 BU (IT): 에디터에게는 저장할 수 없는 체크리스트 대신 안내만.
  //   승인자(매니저)가 그 화면을 열면 남은 BU 체크리스트를 바로 묻는다 → 확인하면 에디터 메뉴에서 켜진다
  await menu(own);
  await own.click('#rvDlP .opt[data-bu="IT"]');
  assert.equal(await own.locator('#rvDlgT').textContent(), 'The approval checklist is not confirmed yet');
  assert.equal(await own.locator('.rv-modal input').count(), 0, 'no checklist the editor could not save');
  await own.click('.rv-modal .clia-btn:not(.primary)');
  assert.deepEqual(await got(rev), [['MS', 5, 'direct', 'Mina Park'], ['HS', 2, 'direct', 'Mina Park']], 'nothing more downloaded');
  await rev.reload();
  await rev.waitForSelector('.rv-modal input[data-ck]');
  assert.equal(await rev.locator('#rvDlgT').textContent(), 'IT · 1 product', 'the approver is asked the open BU checklist when the list opens');
  for (const id of ['legal', 'typo', 'usp', 'model']) await rev.check(`.rv-modal input[data-ck="${id}"]`);
  await rev.click('.rv-modal .clia-btn.primary');
  await rev.waitForSelector('.rv-modal', { state: 'detached' });
  await menu(own);
  assert.equal(await own.locator('#rvDlP .opt[data-bu="IT"]').getAttribute('title'), null, 'no notice once the approver confirmed it');
  const [it] = await Promise.all([own.waitForEvent('download'), own.click('#rvDlP .opt[data-bu="IT"]')]);
  assert.equal(it.suggestedFilename(), 'shopee-mass-update_IT.xlsx');
  // 메뉴는 Esc 로 닫히고 버튼으로 돌아간다
  await menu(own);
  await own.keyboard.press('Escape');
  assert.equal(await own.locator('#rvDlP').count(), 0);
  assert.equal(await own.evaluate(() => document.activeElement.id), 'ckDl');
  // Activity: 받은 BU 마다 한 줄 (누가 · 언제)
  await own.click('#rvActB');
  await own.waitForSelector('#rvActL > li');
  const rows = await own.locator('#rvActL > li').allInnerTexts();
  assert.match(rows[0], /^Downloaded IT · 1 product\s+Mina Park · HSAD TH · /);
  assert.ok(rows.some((x) => /^Downloaded MS · 5 products\s+Mina Park · HSAD TH · /.test(x)), rows.join(' | '));

  // ── 공유 링크 화면 (엑셀을 받을 수 있는 계정): 같은 메뉴 · 같은 잠김 ──
  const sm = await open('maker', share);
  await sm.waitForSelector('#rvTodo');
  assert.deepEqual(await sm.locator('#rvGo > *').allTextContents(), ['Changes requested1', 'Download Excel', 'Next']);   // 공유 링크도 내 할 일 · Fix (2026-12-10)
  assert.ok(rows.some((x) => /^Downloaded HS · 2 products · 4 left · The approval checklist is not confirmed yet/.test(x)), rows.join(' | '));
  assert.deepEqual(await menu(sm), LOCKED);
  assert.equal(await pick(sm, 'MS'), 'shopee-mass-update_MS.xlsx');
  assert.equal(await sm.evaluate(async (a) => (await fetch(a + '/file?bu=HS')).status, api), 409, 'the server refuses an unfinished BU');
  assert.equal(await sm.evaluate(async (a) => (await fetch(a + '/file')).status, api), 409, 'and the whole file while anything is left');
  assert.deepEqual(await got(rev), [['MS', 5, 'share', 'Mina Park'], ['IT', 1, 'direct', 'Mina Park'], ['MS', 5, 'direct', 'Mina Park'], ['HS', 2, 'direct', 'Mina Park']]);
  assert.deepEqual(errors, []);
});

test('Activity: old email-only records show the account name · side; an unbroken run is one line whatever the gap', { skip: !pw && 'playwright not installed', timeout: 90000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_AUTH: '1', FIXTURE_LEGACY: '1' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const s = await (await fetch(`${base}/__test/session?who=reviewer`)).json();
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await c.addCookies([{ name: s.cookie, value: s.value, url: base }]);
  const pg = await c.newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/bulk/s/${info.token}?lang=en`);
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  // 서버: 이메일이 계정에 있으면 이름 · 소속, 없으면 이메일 그대로 (기록 파일은 그대로)
  const evs = await pg.evaluate(async (tk) => (await (await fetch(`/api/v1/share/${tk}/events?limit=500`)).json()).events, info.token);
  const old = evs.filter((x) => x.action === 'remove' && x.by === 'Mina Park');
  assert.equal(old.length, 8);
  assert.ok(old.every((x) => x.org === 'HSAD TH'));
  assert.ok(evs.some((x) => x.action === 'approve' && x.by === 'carpe.fixture@example.test' && !x.org), 'an email with no account stays');
  assert.ok(!evs.some((x) => x.by === 'mina.fixture@example.test'));
  // 화면: 8개를 70초에 걸쳐 연달아 뺀 것이 한 줄 · 처음–끝 시각
  await pg.click('#rvActB');
  await pg.waitForSelector('#rvActL > li');
  const rows = await pg.locator('#rvActL > li').allInnerTexts();
  const run = rows.filter((x) => /Removed\s+8 products/.test(x));
  assert.equal(run.length, 1, rows.join(' | '));
  // 시각은 그 일을 끝낸 시각 하나 (묶음의 마지막 기록) — 범위 아님
  const lastAt = Math.max(...old.map((x) => x.at));
  const fmtT = await pg.evaluate((t) => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(t)), lastAt);
  assert.match(run[0], new RegExp(`^.?\\s*Removed\\s+8 products\\s+Mina Park · HSAD TH · ${fmtT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  assert.ok(!/–/.test(run[0]), 'no time range');
  assert.ok(rows.some((x) => /^Approved\s+\S+\s+carpe\.fixture@example\.test · /.test(x)), rows.join(' | '));
  const grp = pg.locator('#rvActL > li').filter({ hasText: 'Removed' }).filter({ has: pg.locator('.rv-ag') }).first();
  await grp.locator('.rv-ag').click();
  assert.equal(await grp.locator('.rv-agl li').count(), 8);
  assert.ok((await grp.locator('.rv-agl li').allInnerTexts()).every((x) => /^[A-Z0-9-]+$/.test(x)), 'the list shows models only, no times');
  assert.deepEqual(errors, []);
});
