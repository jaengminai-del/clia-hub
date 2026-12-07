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
  // 받기는 상태 칩 줄 맨 끝 (2026-12-01) — 위에 따로 있던 버튼 줄은 없다
  assert.equal(await pg.locator('#rvActs').count(), 0);
  assert.equal(await pg.locator('.rv-row1 > #rvGo').textContent(), 'Confirm & download');
  const chipsBox = await pg.locator('#rvF').boundingBox(), goBox = await pg.locator('#rvGo').boundingBox();
  assert.ok(Math.abs((chipsBox.y + chipsBox.height / 2) - (goBox.y + goBox.height / 2)) < 4, 'download sits on the chip row');
  assert.ok(goBox.x + goBox.width > 1440 - 40, 'at the end of the row');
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
  assert.equal(await gp.locator('#rvGo').count(), 0, 'no download on a shared link');
  assert.equal(await gp.locator('#rvGo').count(), 0, 'no download');
  assert.equal(await gp.locator('#close').isVisible(), false);
  assert.deepEqual(await gp.locator('.ck-st').allTextContents(), ['Review']);
  assert.equal(await gp.locator('#rvWho span').textContent(), 'Mina');
  assert.ok(!(await gp.content()).includes(info.job), 'job id not in the shared page');
  // 하나씩 보기: 버튼 줄은 왼쪽부터 [승인](빨강) [수정 요청] [삭제] — 카드 시작 끝에서
  await gp.click('#rvF [data-f="approved"]');
  await gp.locator('.rv-it:visible').first().locator('.gd-pdp').click();
  await gp.waitForSelector('#dk .dk-cc.dk-on');
  assert.deepEqual(await gp.locator('.dk-bar .dk-act:visible').allTextContents(), ['Approve', 'Request changes', 'Remove']);
  assert.ok(await gp.locator('.dk-bar [data-a="ok"]').evaluate((b) => b.classList.contains('pri')));
  // 다시 준비는 서버에서 끝내 준비하지 못한 행(시스템 보류)에만, 공유 링크에는 없음 (2026-12-07)
  assert.equal(await gp.locator('.dk-bar [data-a="retry"]:visible').count(), 0, 'no prepare again on a shared link');
  const cardBox = await gp.locator('#dk .dk-cc.dk-on .dk-ph').boundingBox(), okBox = await gp.locator('.dk-bar [data-a="ok"]').boundingBox();
  assert.ok(Math.abs(okBox.x - cardBox.x) < 2, `bar starts at the card's left edge (${okBox.x} vs ${cardBox.x})`);
  const annRow = new URL(gp.url()).searchParams.get('row');
  // [수정 요청] → 주석 모드: 끌어서 사각형 · 눌러서 핀 · 댓글 → 목록 · [요청 보내기] [취소]
  await gp.click('.dk-bar [data-a="changes"]');
  await gp.waitForSelector('#dk .dk-cc.dk-on .an-layer.an-edit');
  assert.deepEqual(await gp.locator('.dk-bar .dk-act:visible').allTextContents(), ['Send request', 'Cancel']);
  assert.ok(await gp.locator('[data-n="send"]').isDisabled(), 'no request without a note');
  const sc = await gp.locator('#dk .dk-cc.dk-on .dk-sc').boundingBox();
  const focusEd = () => gp.waitForFunction(() => document.activeElement && document.activeElement.closest('.an-ed'));
  await gp.mouse.move(sc.x + 60, sc.y + 140); await gp.mouse.down(); await gp.mouse.move(sc.x + 220, sc.y + 230, { steps: 6 }); await gp.mouse.up();
  await focusEd(); await gp.keyboard.type('Price badge is outdated'); await gp.keyboard.press('Enter');
  await gp.mouse.click(sc.x + 150, sc.y + 330);
  await focusEd(); await gp.keyboard.type('Logo too small'); await gp.keyboard.press('Enter');
  await gp.mouse.click(sc.x + 100, sc.y + 400);
  await focusEd(); await gp.keyboard.type('remove me'); await gp.keyboard.press('Enter');
  assert.deepEqual(await gp.locator('#dkAnL .an-go span').allTextContents(), ['Price badge is outdated', 'Logo too small', 'remove me']);
  await gp.locator('#dkAnL li').nth(2).locator('.an-x').click();
  assert.deepEqual(await gp.locator('#dk .dk-cc.dk-on .an-m').allTextContents(), ['1', '2']);
  // 마커 옮기기 (핀 2)
  const m2 = await gp.locator('#dk .dk-cc.dk-on .an-pin .an-m').boundingBox();
  await gp.mouse.move(m2.x + m2.width / 2, m2.y + m2.height / 2); await gp.mouse.down(); await gp.mouse.move(m2.x + 40, m2.y + 30, { steps: 4 }); await gp.mouse.up();
  await gp.keyboard.press('Enter');
  const m2b = await gp.locator('#dk .dk-cc.dk-on .an-pin .an-m').boundingBox();
  assert.ok(m2b.x > m2.x + 20, 'pin moved');
  await gp.click('[data-n="send"]');
  await gp.waitForFunction(() => document.querySelector('#dkUndo:not([hidden])'));
  assert.ok(apiCalls.length > 3);
  assert.deepEqual(apiCalls.filter((p) => !p.startsWith('/api/v1/share/')), [], 'shared page only calls the share API');
  // 기록: 이름 · 공유 링크 · 주석(번호 · 좌표 · 슬라이스 · 댓글)
  const evs = await (await fetch(`${base}/api/v1/review-events?job=${info.job}`)).json();
  const mine = evs.events.find((x) => x.by === 'Mina');
  assert.equal(mine.action, 'request_changes');
  assert.equal(mine.via, 'share');
  assert.deepEqual(mine.annotations.map((a) => [a.n, a.comment]), [[1, 'Price badge is outdated'], [2, 'Logo too small']]);
  const [r1, p2] = mine.annotations;
  assert.ok(r1.w > 0.1 && r1.h > 0 && r1.slice >= 1 && r1.slice2 >= r1.slice, 'rectangle with slice positions');
  assert.ok(p2.w === 0 && p2.h === 0 && p2.slice >= 1, 'pin');
  // 다시 열면 (공유 링크): 남은 주석이 번호 마커로 · 상태 칩에 개수 · 목록 칸에 배지
  await gp.goto(`${new URL(gp.url()).origin}${new URL(gp.url()).pathname}?step=review&view=one&row=${annRow}`);
  await gp.waitForSelector('#dk .dk-cc.dk-on .an-layer.an-ro .an-m');
  assert.deepEqual(await gp.locator('#dk .dk-cc.dk-on .an-ro .an-m').allTextContents(), ['1', '2']);
  assert.equal(await gp.locator('#dkCap .rv-c-changes').textContent(), 'Changes requested · 2');
  await gp.click('#dkBack');
  await gp.waitForSelector('#rv .rv-it', { state: 'attached' });
  await gp.click('#rvF [data-f="changes"]');
  assert.ok((await gp.locator('.rv-it:visible .rv-nb:visible').allTextContents()).includes('2'));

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
  // 메일 속 링크는 늘 운영 https 주소 (테스트 서버는 http://127.0.0.1 — bulk-mail.js publicUrl 이 경로만 두고 바꾼다)
  assert.ok(sent[0].text.includes('https://clia.lge-d2c.com' + new URL(mailed).pathname + '?lang=en'));
  assert.equal(sent[0].attachments[0].content_id, 'clia-lg-logo');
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
  // 다시 승인하면 주석은 '해결됨' (회색 ✓)
  await ep.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=${annRow}`);
  await ep.waitForSelector('#dk .dk-cc.dk-on .an-ro .an-m');
  await ep.click('.dk-bar [data-a="ok"]');
  await ep.waitForFunction((r) => !new URLSearchParams(location.search).get('row') || new URLSearchParams(location.search).get('row') !== r, annRow);
  await ep.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=${annRow}`);
  await ep.waitForSelector('#dk .dk-cc.dk-on .an-layer.an-done');
  assert.equal(await ep.locator('#dk .dk-cc.dk-on .an-res').count(), 2);
  assert.equal(await ep.locator('#dkCap .rv-c-res').textContent(), 'Resolved · 2');
  // Check 단계 주소로 열어도 끝난 작업이면 Review 레이아웃 (Check 그리드 · [Review] 버튼 없음)
  await ep.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=check`);
  await ep.waitForSelector('#rv .rv-it', { state: 'attached' });
  assert.equal(await ep.locator('#gd, #gdRev').count(), 0);
  assert.match(ep.url(), /step=review/);
  // AI 확인 중인 작업: 진행 표시줄 아래에 같은 Review 레이아웃이 채워지고, 끝나면 그대로 Review
  await ep.goto(`${base}/bulk/?check=1&lang=en&job=${info.live}`);
  await ep.waitForSelector('#rv.rv-live #rvNums');
  assert.match(await ep.locator('#rvNums').textContent(), /AI checking\s*7\s*\/ 14/);
  assert.equal(await ep.locator('.ck-st.ck-o').textContent(), 'Check');
  assert.equal(await ep.locator('.rv-it.rv-wait').count(), 7);
  assert.ok(await ep.locator('#rvGo').isDisabled());
  await fetch(`${base}/__test/finish`);
  await ep.waitForSelector('#rv:not(.rv-live)');
  assert.equal(await ep.locator('.ck-st.ck-o').textContent(), 'Review');
  assert.equal(await ep.locator('.rv-it.rv-wait').count(), 0);
  assert.match(ep.url(), /step=review/);
  assert.deepEqual(errors, []);
});
