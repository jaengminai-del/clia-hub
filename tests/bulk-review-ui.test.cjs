// 벌크 Review · 공유 링크 화면 (2026-12-01): 합성 작업 서버(tests/fixtures/bulk-review-server.cjs) + 크로미움.
//   Playwright · 크로미움이 없는 환경에서는 건너뛴다. 운영 데이터 · 버킷 없음
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');

let pw = null;
try { pw = require('playwright'); } catch (_) {}

async function launch() {
  try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); }
}
function startServer(t) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-review-server.cjs')], { stdio: ['ignore', 'pipe', 'inherit'] });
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

test('Review: URL state, filters, bulk select, one by one, share link scope', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const watch = (pg) => { pg.on('pageerror', (e) => errors.push(e.message)); return pg; };

  // ── 소유자: 주소로 바로 Review ──
  const owner = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await owner.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  const pg = watch(await owner.newPage());
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  const chip = (f) => pg.locator(`#rvF [data-f="${f}"] b`).textContent();
  assert.equal(await chip('all'), '14');
  assert.equal(await chip('pending'), '11');
  assert.equal(await chip('approved'), '1');
  assert.equal(await chip('changes'), '1');
  assert.equal(await chip('removed'), '1');
  assert.equal(await pg.locator('.ck-st.ck-o').textContent(), 'Review');

  // 필터 → 주소 (새로고침해도 그대로)
  await pg.click('#rvF [data-f="pending"]');
  assert.match(pg.url(), /f=pending/);
  assert.equal(await pg.locator('.rv-it:visible').count(), 11);
  await pg.reload();
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  assert.equal(await pg.locator('#rvF [data-f="pending"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await pg.locator('.rv-it:visible').count(), 11);
  // AI 확인 필요만 → 보이는 것만 전체 선택 → 일괄 수정 요청 (사유)
  await pg.click('#rvF [data-ai="1"]');
  assert.match(pg.url(), /ai=1/);
  assert.equal(await pg.locator('.rv-it:visible').count(), 3);
  await pg.click('#rvSel');
  assert.equal(await pg.locator('#rvN').textContent(), '3 selected');
  await pg.click('[data-b="changes"]');
  await pg.fill('#rvWhy', 'Missing energy copy');
  await pg.click('.rv-modal .clia-btn.primary');
  await pg.waitForSelector('.rv-toast:not([hidden])');
  assert.equal(await pg.locator('.rv-toast span').textContent(), '3 change requests sent');
  assert.equal(await chip('changes'), '4');
  // 필터 풀고 대기 전체 승인
  await pg.click('#rvF [data-ai="1"]');
  assert.equal(await pg.locator('.rv-it:visible').count(), 8);
  await pg.click('#rvSel');
  await pg.click('[data-b="ok"]');
  await pg.waitForFunction(() => document.querySelector('.rv-toast span')?.textContent === '8 approved');
  assert.equal(await chip('approved'), '9');
  assert.equal(await chip('pending'), '0');

  // 하나씩 보기: 주소에 보는 제품 · ← → · 뒤로 / 앞으로
  await pg.click('#rvF [data-f="all"]');
  await pg.locator('.rv-it').nth(2).locator('.gd-pdp').click();
  await pg.waitForSelector('#dk .dk-cc.dk-on');
  assert.match(pg.url(), /view=one&row=4/);
  assert.equal(await pg.locator('#dkI').textContent(), '3');
  await pg.keyboard.press('ArrowRight');
  await pg.waitForFunction(() => /row=5/.test(location.search));
  assert.equal(await pg.locator('#dkCap .rv-chip').first().textContent(), 'Changes requested');
  await pg.waitForSelector('#dkLog:not([hidden]) li');
  assert.match(await pg.locator('#dkLog').textContent(), /Use the 2026 energy label/);
  await pg.goBack();
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  assert.doesNotMatch(pg.url(), /view=one/);
  await pg.goForward();
  await pg.waitForSelector('#dk .dk-cc.dk-on');
  assert.match(pg.url(), /row=5/);
  await pg.reload();
  await pg.waitForSelector('#dk .dk-cc.dk-on');
  assert.equal(await pg.locator('#dkCap b').first().textContent(), 'FV1450S2B');
  await pg.click('#dkBack');
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });

  // 하나씩 보기 글자 버튼은 없다 (칸을 누르면 하나씩 보기)
  assert.equal(await pg.locator('#rvOne').count(), 0);
  assert.deepEqual(await pg.locator('#rvActs .dk-act').allTextContents(), ['Confirm & download']);
  // 공유: 머리 오른쪽 닫기(X) 바로 옆 아이콘 (글자 없이, 이름은 aria-label)
  const icon = pg.locator('.hd #rvShare');
  assert.equal(await icon.getAttribute('aria-label'), 'Share');
  assert.equal((await icon.textContent()).trim(), '');
  assert.equal(await pg.evaluate(() => document.getElementById('rvShare').nextElementSibling.id), 'close');
  // 서버에 켜진 링크(테스트 서버가 만든 것)는 있지만 이 브라우저엔 주소가 없음 → 팝오버: 링크 만들기 + 만료일 · 링크 끄기
  await icon.click();
  await pg.waitForSelector('#rvPop');
  assert.ok(await pg.locator('#rvMake').isVisible());
  assert.match(await pg.locator('.rv-pe span').textContent(), /^Expires /);
  await pg.click('#rvMake');
  await pg.waitForSelector('#rvPop #rvLink');
  assert.equal(await pg.locator('.rv-toast span').textContent(), 'New link copied · the previous link no longer works');
  const link = await pg.evaluate(() => navigator.clipboard.readText());
  assert.match(link, new RegExp(`^${base}/bulk/s/[A-Za-z0-9_-]{43}$`));
  assert.equal(await pg.locator('#rvLink').inputValue(), link);
  assert.ok(!link.includes(info.job));
  // Esc 로 닫고, 다시 누르면 바로 복사 + 알림
  await pg.keyboard.press('Escape');
  assert.equal(await pg.locator('#rvPop').count(), 0);
  await pg.evaluate(() => navigator.clipboard.writeText(''));
  await icon.click();
  await pg.waitForFunction(() => document.querySelector('.rv-toast span')?.textContent === 'Link copied');
  assert.equal(await pg.evaluate(() => navigator.clipboard.readText()), link);
  await pg.keyboard.press('Escape');

  // ── 공유 링크로 (다른 브라우저 — 저장된 것 없음) ──
  const guest = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const gp = watch(await guest.newPage());
  const apiCalls = [];
  gp.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) apiCalls.push(u.pathname); });
  await gp.goto(link);
  await gp.waitForSelector('#rvName');
  await gp.fill('#rvName', 'Mina');
  await gp.click('.rv-modal .clia-btn.primary');
  await gp.waitForSelector('#rv .rv-it', { state: 'attached' });
  assert.equal(await gp.locator('#rvShare').count(), 0, 'no share icon');
  assert.equal(await gp.locator('#rvActs .dk-act').count(), 0, 'no buttons above the list');
  assert.equal(await gp.locator('#rvGo').count(), 0, 'no download');
  assert.equal(await gp.locator('#close').isVisible(), false);
  assert.deepEqual(await gp.locator('.ck-st').allTextContents(), ['Review']);
  assert.equal(await gp.locator('#rvWho span').textContent(), 'Mina');
  assert.ok(!(await gp.content()).includes(info.job), 'job id not in the shared page');
  // 하나씩 보기 → 수정 요청 (위치 포함)
  await gp.click('#rvF [data-f="approved"]');
  await gp.locator('.rv-it:visible').first().locator('.gd-pdp').click();
  await gp.waitForSelector('#dk .dk-cc.dk-on');
  assert.equal(await gp.locator('.dk-bar [data-a="retry"]').count(), 0, 'no prepare again on a shared link');
  await gp.click('.dk-bar [data-a="changes"]');
  await gp.waitForSelector('#rvPos');
  assert.match(await gp.locator('.rv-pos').textContent(), /^Image \d+ of \d+$/);
  await gp.fill('#rvWhy', 'Price badge is outdated');
  await gp.click('.rv-modal .clia-btn.primary');
  await gp.waitForFunction(() => document.querySelector('#dkUndo:not([hidden])'));
  assert.ok(apiCalls.length > 3);
  assert.deepEqual(apiCalls.filter((p) => !p.startsWith('/api/v1/share/')), [], 'shared page only calls the share API');
  // 기록: 이름 · 공유 링크 · 사유 · 위치
  const evs = await (await fetch(`${base}/api/v1/review-events?job=${info.job}`)).json();
  const mine = evs.events.find((x) => x.by === 'Mina');
  assert.equal(mine.action, 'request_changes');
  assert.equal(mine.via, 'share');
  assert.equal(mine.comment, 'Price badge is outdated');
  assert.ok(mine.pos && mine.pos.slice >= 1);

  // 링크 끄기: 팝오버 안 · 확인 한 번 → 팝오버엔 링크 만들기만, 공유 화면은 '꺼짐'
  await pg.click('#rvShare');
  await pg.click('#rvPop #rvOff');
  assert.equal(await pg.locator('#rvDlgT').textContent(), 'Turn off this link?');
  await pg.click('.rv-modal .clia-btn.primary');
  await pg.waitForFunction(() => document.querySelector('.rv-toast span')?.textContent === 'Link turned off');
  assert.equal(await pg.locator('#rvPop #rvOff').count(), 0);
  assert.equal(await pg.locator('#rvPop #rvLink').count(), 0);
  assert.ok(await pg.locator('#rvPop #rvMake').isVisible());
  // 이메일로 보내기 (가짜 Resend): 칩(쉼표 · 엔터) · 형식 검사 · 링크가 없으면 [보내기] → 새 링크 · 한 사람에 한 통
  assert.equal(await pg.locator('#rvSend').textContent(), 'Send');
  await pg.fill('#rvMail', 'mina@lge.com, kim@lge.com');
  await pg.press('#rvMail', 'Enter');
  assert.deepEqual(await pg.locator('#rvTo .rv-to > span').allTextContents(), ['mina@lge.com', 'kim@lge.com']);
  await pg.fill('#rvMail', 'not-an-email');
  await pg.press('#rvMail', 'Enter');
  assert.equal(await pg.locator('#rvMailErr').textContent(), 'Check the email address');
  assert.equal(await pg.locator('#rvTo .rv-to').count(), 2);
  await pg.fill('#rvMail', '');
  await pg.click('#rvSend');
  await pg.fill('#rvName', 'Jang');   // 보낸 사람 이름 — 처음 한 번
  await pg.click('.rv-modal .clia-btn.primary');
  await pg.waitForFunction(() => document.querySelector('.rv-toast span')?.textContent === 'Sent to 2 people');
  await pg.waitForSelector('#rvPop #rvLink');
  assert.equal(await pg.locator('#rvTo .rv-to').count(), 0);
  let sent = await (await fetch(`${base}/__test/mails`)).json();
  assert.deepEqual(sent.map((m) => m.to[0]), ['mina@lge.com', 'kim@lge.com']);
  assert.equal(sent[0].subject, 'PDP review request');
  assert.match(sent[0].text, /Jang asked you to review these PDPs\./);
  assert.match(sent[0].text, /From: Jang/);
  const mailed = await pg.locator('#rvLink').inputValue();
  assert.ok(sent[0].text.includes(mailed + '?lang=en'));
  // 켜진 링크가 있으면 [새 링크로 보내기] 한 가지 → 알림에 '이전 링크는 꺼졌어요'
  assert.equal(await pg.locator('#rvSend').textContent(), 'Send with new link');
  await pg.fill('#rvMail', 'lee@lge.com');
  await pg.click('#rvSend');
  await pg.waitForFunction(() => document.querySelector('.rv-toast span')?.textContent === 'Sent to 1 person · the previous link was turned off');
  assert.notEqual(await pg.locator('#rvLink').inputValue(), mailed);
  sent = await (await fetch(`${base}/__test/mails`)).json();
  assert.equal(sent.length, 3);
  const evs2 = (await (await fetch(`${base}/api/v1/review-events?job=${info.job}`)).json()).events.filter((x) => x.action === 'share_mail');
  assert.deepEqual(evs2.map((x) => x.to), [['lee@lge.com'], ['mina@lge.com', 'kim@lge.com']]);
  await pg.keyboard.press('Escape');
  await gp.reload();
  await gp.waitForSelector('.rv-dcard');
  assert.equal(await gp.locator('.rv-dcard b').textContent(), 'This link was turned off');
  // 없는 토큰
  await gp.goto(`${base}/bulk/s/${'x'.repeat(43)}`);
  await gp.waitForSelector('.rv-dcard');
  assert.equal(await gp.locator('.rv-dcard b').textContent(), 'This link does not exist');
  // 허브 iframe(embed): 같은 주소 규칙 — 허브 쪽 값은 그대로 두고, 바로 하나씩 보기로 열림
  const ep = watch(await owner.newPage());
  await ep.goto(`${base}/bulk/?embed=1&channel=shopee&lang=en&corp=th&check=1&job=${info.job}&step=review&view=one&row=7`);
  await ep.waitForSelector('#dk .dk-cc.dk-on');
  assert.equal(await ep.locator('#dkCap b').first().textContent(), 'WD-V12BK');
  assert.match(ep.url(), /embed=1&channel=shopee&lang=en&corp=th&check=1&job=[0-9a-f]{16}&step=review&view=one&row=7/);
  assert.ok(await ep.locator('.hd #rvShare').isVisible(), 'share icon also in one-by-one review');
  await ep.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=check`);
  await ep.waitForSelector('#gd');
  assert.equal(await ep.locator('.hd #rvShare:visible').count(), 0, 'no share icon on the Check step');
  assert.deepEqual(errors, []);
});
