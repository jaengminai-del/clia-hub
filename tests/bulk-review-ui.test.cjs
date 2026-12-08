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
function startServer(t, env = null) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-review-server.cjs')], { stdio: ['ignore', 'pipe', 'inherit'], ...(env ? { env: { ...process.env, ...env } } : {}) });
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
  // 일괄 승인 (2026-12-02): 같은 네 항목 확인 창 — 다 체크해야 승인, 아니면 남은 항목
  await pg.click('[data-b="ok"]');
  await pg.waitForSelector('.rv-modal .rv-ckls');
  assert.equal(await pg.locator('.rv-modal .rgt').textContent(), 'Approve 8 products');
  await pg.check('.rv-modal input[data-ck="legal"]');
  await pg.click('.rv-modal .clia-btn.primary');
  assert.equal(await pg.locator('#rvCkw').textContent(), 'Check first: Typos · Key features · Model');
  assert.equal(await pg.locator('.rv-modal li.dk-ckm').count(), 3);
  for (const id of ['typo', 'usp', 'model']) await pg.check(`.rv-modal input[data-ck="${id}"]`);
  await pg.click('.rv-modal .clia-btn.primary');
  await pg.waitForFunction(() => document.querySelector('.rv-toast span')?.textContent === '8 approved');
  assert.match(await pg.locator('.rv-it.rv-approved .gd-st').first().textContent(), /Approved · (Bulk checked|No check record)/);
  assert.equal(await pg.locator('#rvF [data-ck="none"] b').textContent(), '1', 'the fixture approval made before the checklist');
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
  // Fix = Build (2026-12-08): 'Confirm & download' 없음 (AI 통과 자동 승인 없음) — 수정 요청이 있으면 [Fix N], 승인된 것만 받기는 작은 링크
  assert.equal(await pg.locator('.rv-row1 > #rvGo #rvFix').textContent(), 'Fix 4');
  assert.equal(await pg.locator('#rvGo #rvDla').textContent(), 'Download approved (9)');
  assert.doesNotMatch(await pg.locator('#rvGo').textContent(), /Confirm/);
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
  // 체크 전 [승인]: 흐림 · 누르면 남은 항목만 알려 주고 그대로 (2026-12-02)
  await ep.waitForSelector('#dkCkl:not([hidden])');
  assert.ok(await ep.locator('.dk-bar [data-a="ok"]').evaluate((b) => b.classList.contains('dk-need')));
  await ep.click('.dk-bar [data-a="ok"]');
  assert.equal(await ep.locator('#dkCkw').textContent(), 'Check first: Legal · Typos · Key features · Model');
  assert.match(ep.url(), new RegExp('row=' + annRow));
  for (const id of ['legal', 'typo', 'usp', 'model']) await ep.check(`#dkCkl input[data-ck="${id}"]`);
  assert.ok(!(await ep.locator('.dk-bar [data-a="ok"]').evaluate((b) => b.classList.contains('dk-need'))));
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
  assert.equal(await ep.locator('#rvGo #rvDone, #rvGo #rvDla').count(), 0, 'nothing to download while AI checks run');
  await fetch(`${base}/__test/finish`);
  await ep.waitForSelector('#rv:not(.rv-live)');
  assert.equal(await ep.locator('.ck-st.ck-o').textContent(), 'Review');
  assert.equal(await ep.locator('.rv-it.rv-wait').count(), 0);
  assert.match(ep.url(), /step=review/);
  assert.deepEqual(errors, []);
});

test('approval checklist: one by one, kept on reload, history, no-check filter, download summary, compare with LG.com (owner and shared link)', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const watch = (pg) => { pg.on('pageerror', (e) => errors.push(e.message)); return pg; };
  const owner = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pg = watch(await owner.newPage());
  const one = async (row, lang = 'en') => { await pg.goto(`${base}/bulk/?check=1&lang=${lang}&job=${info.job}&step=review&view=one&row=${row}`); await pg.waitForSelector('#dkCkl:not([hidden])'); };

  // 네 항목 · Key features 옆에 이미 준비된 lg.com USP 수 · 카피 차이 수
  await one(3);
  assert.deepEqual(await pg.locator('#dkCkl input[data-ck]').evaluateAll((xs) => xs.map((x) => x.dataset.ck)), ['legal', 'typo', 'usp', 'model']);
  await pg.waitForSelector('#dkCkl .dk-ckf summary');
  assert.equal(await pg.locator('#dkCkl .dk-ckf summary').textContent(), '5 key features on LG.com · Copy differs in 2 places');
  // 체크 중간 상태는 새로고침해도 남는다 (작업 + 행)
  await pg.check('#dkCkl input[data-ck="legal"]'); await pg.check('#dkCkl input[data-ck="usp"]');
  await pg.reload(); await pg.waitForSelector('#dkCkl:not([hidden])');
  assert.deepEqual(await pg.locator('#dkCkl input:checked').evaluateAll((xs) => xs.map((x) => x.dataset.ck)), ['legal', 'usp']);
  await pg.click('.dk-bar [data-a="ok"]');
  assert.equal(await pg.locator('#dkCkw').textContent(), 'Check first: Typos · Model');
  assert.equal(await pg.locator('#dkCap .rv-chip').first().textContent(), 'Pending');
  await pg.check('#dkCkl input[data-ck="typo"]'); await pg.check('#dkCkl input[data-ck="model"]');
  await pg.click('.dk-bar [data-a="ok"]');
  await pg.waitForFunction(() => new URLSearchParams(location.search).get('row') !== '3');
  // 승인한 것: 기록된 체크(누를 것 없음) · 이력에 누가 · 언제 · 어떤 항목
  await one(3);
  assert.equal(await pg.locator('#dkCkl .dk-ckh .clia-st').textContent(), 'Checked 4/4');
  assert.equal(await pg.locator('#dkCkl input:checked:disabled').count(), 4);
  await pg.waitForSelector('#dkLog:not([hidden]) .rv-hc');
  assert.equal(await pg.locator('#dkLog .rv-hc').first().textContent(), 'Checked: Legal · Typos · Key features · Model');
  // 픽스처의 처음 승인 (이 기능 전) = 체크 기록 없음
  await one(2);
  assert.equal(await pg.locator('#dkCkl .dk-ckh .clia-st').textContent(), 'No check record');
  await pg.waitForSelector('#dkLog:not([hidden]) .rv-hc-none');

  // 목록: 승인 · 체크 표시, 체크 기록 없는 승인 필터 (주소에)
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  await pg.click('#rvF [data-ck="none"]');
  assert.match(pg.url(), /[?&]ck=none/);
  assert.deepEqual(await pg.locator('.rv-it:visible .gd-st').allTextContents(), ['Approved · No check record']);
  await pg.reload(); await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  assert.equal(await pg.locator('.rv-it:visible').count(), 1);
  await pg.click('#rvF [data-ck="none"]');
  assert.doesNotMatch(pg.url(), /[?&]ck=/);
  assert.ok((await pg.locator('.rv-it.rv-approved .gd-st').allTextContents()).some((x) => x.startsWith('Approved · Checked 4/4')));

  // LG.com 과 비교 (2026-12-02 피드백): 같은 탭에서 검토·승인 화면의 나란히 보기(읽기만)로 → [Review로 돌아가기] 로 같은 자리 · 체크 · 승인 그대로
  await one(2);
  await pg.waitForSelector('#dkCkl .dk-ckf');
  await pg.click('#dkCkl .dk-cmpb');
  await pg.waitForURL(/\/review\/\?compare=/);
  assert.match(pg.url(), /\/review\/\?compare=www-lg-com-th-oled65c4psa&ch=shopee&lang=en#back=/);
  await pg.waitForSelector('#mvL .lg img');
  assert.equal(await pg.locator('#cModel').textContent(), 'OLED65C4PSA');
  for (const id of ['#bOk', '#bRej', '#cmt', '#cropBtn', '#vList']) assert.ok(!(await pg.locator(id).isVisible()), id + ' hidden in compare-only');
  assert.equal(await pg.locator('#cmpBack').textContent(), '← Back to Review');
  await pg.click('#cmpBack');
  await pg.waitForSelector('#dkCkl:not([hidden])');
  assert.match(pg.url(), /\/bulk\/\?.*step=review&view=one&row=2/);
  // 체크 중간 상태도 그대로 (다른 제품에서 체크해 두고 비교 → 돌아오기)
  await one(4);
  await pg.check('#dkCkl input[data-ck="legal"]'); await pg.check('#dkCkl input[data-ck="typo"]');
  await owner.route('https://www.lg.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>lg.com</p>' }));
  await pg.click('#dkCkl .dk-cmpb');
  await pg.waitForURL(/\/review\/\?compare=/);
  await pg.waitForSelector('#prepBox h3');   // 캡처가 없는 제품: 그 화면이 LG.com 페이지 링크를 보여 준다
  assert.equal(await pg.locator('#prepBox h3').textContent(), 'No LG.com capture yet');
  assert.equal(await pg.locator('#prepBox a').getAttribute('href'), 'https://www.lg.com/th/tvs/qned/75qned86tsa/');
  await pg.click('#cmpBack');
  await pg.waitForSelector('#dkCkl:not([hidden])');
  assert.match(pg.url(), /view=one&row=4/);
  assert.deepEqual(await pg.locator('#dkCkl input:checked').evaluateAll((xs) => xs.map((x) => x.dataset.ck)), ['legal', 'typo']);
  assert.equal(await pg.locator('#dkCap .rv-chip').first().textContent(), 'Pending');

  // 공유 링크: 같은 규칙 (체크 없이는 승인 안 됨) · 비교는 토큰을 주소 # 뒤에, 이 작업 제품만
  const sc = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await sc.addInitScript(() => { try { localStorage.setItem('clia-review-name', 'Mina'); } catch (_) {} });
  const gp = watch(await sc.newPage());
  await gp.goto(`${base}/bulk/s/${info.token}?lang=ko&view=one&row=7`);
  await gp.waitForSelector('#dkCkl:not([hidden])');
  assert.equal(await gp.locator('#dkCkl .dk-ckh b').textContent(), '승인 체크리스트');
  assert.equal(await gp.locator('#dkCkl .dk-cmpb').textContent(), 'LG.com과 비교');
  await gp.click('.dk-bar [data-a="ok"]');
  assert.equal(await gp.locator('#dkCkw').textContent(), '먼저 체크해 주세요: 리걸 · 오타 · Key features · 모델');
  const direct = await gp.evaluate(async (tok) => (await fetch(`/api/v1/share/${tok}/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: [7], action: 'ok', by: 'Mina', reviewed: {} }) })).json(), info.token);
  assert.equal(direct.code, 'checklist_incomplete', 'the server refuses a shared-link approval without the checklist');
  await gp.goto(`${base}/bulk/s/${info.token}?lang=en&view=one&row=3`);
  await gp.waitForSelector('#dkCkl .dk-ckf');
  await gp.click('#dkCkl .dk-cmpb');
  await gp.waitForURL(/\/review\/\?compare=/);
  assert.match(gp.url(), new RegExp(`/review/\\?compare=www-lg-com-th-oled55b4psa&ch=shopee&lang=en#back=[^&]+&share=${info.token}$`));
  await gp.waitForSelector('#mvL .lg img');
  assert.ok(!(await gp.locator('#bOk').isVisible()));
  assert.equal(await gp.locator('#cTitle').getAttribute('rel'), 'noopener noreferrer');
  const outside = await gp.evaluate(async (tok) => (await fetch(`/api/v1/share/${tok}/compare/www-lg-com-th-not-in-job?channel=shopee`)).status, info.token);
  assert.equal(outside, 404);
  await gp.click('#cmpBack');
  await gp.waitForSelector('#dkCkl:not([hidden])');
  assert.match(gp.url(), new RegExp(`/bulk/s/${info.token}\\?lang=en.*view=one&row=3`));
  assert.deepEqual(errors, []);
});

// TikTok 채널 (2026-12-08): 하나씩 보기의 체크리스트 · LG.com 과 비교가 같은 모양으로 — 비교 화면은 Shopee 준비본을 보여 준다 (ACCOUNTS off)
test('approval checklist and Compare with LG.com on a tiktok job', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_CHANNEL: 'tiktok', ACCOUNTS: '' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pg = await ctx.newPage(); pg.on('pageerror', (e) => errors.push(e.message));
  const one = async (row) => { await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=${row}`); await pg.waitForSelector('#dkCkl:not([hidden])'); };
  await one(3);
  assert.deepEqual(await pg.locator('#dkCkl input[data-ck]').evaluateAll((xs) => xs.map((x) => x.dataset.ck)), ['legal', 'typo', 'usp', 'model']);
  await pg.waitForSelector('#dkCkl .dk-ckf summary');
  assert.equal(await pg.locator('#dkCkl .dk-ckf summary').textContent(), '5 key features on LG.com · Copy differs in 2 places');
  // 체크 전 승인은 남은 항목만
  await pg.click('.dk-bar [data-a="ok"]');
  assert.equal(await pg.locator('#dkCkw').textContent(), 'Check first: Legal · Typos · Key features · Model');
  assert.equal(await pg.locator('#dkCap .rv-chip').first().textContent(), 'Pending');
  // LG.com 과 비교 → 같은 탭 비교 화면 (ch=tiktok · Shopee 준비본) → 돌아오기
  await pg.check('#dkCkl input[data-ck="legal"]');
  await pg.click('#dkCkl .dk-cmpb');
  await pg.waitForURL(/\/review\/\?compare=/);
  assert.match(pg.url(), /\/review\/\?compare=www-lg-com-th-oled55b4psa&ch=tiktok&lang=en#back=/);
  await pg.waitForSelector('#mvL .lg img');
  assert.equal(await pg.locator('#cModel').textContent(), 'OLED55B4PSA');
  assert.ok(!(await pg.locator('#bOk').isVisible()));
  await pg.click('#cmpBack');
  await pg.waitForSelector('#dkCkl:not([hidden])');
  assert.match(pg.url(), /view=one&row=3/);
  assert.deepEqual(await pg.locator('#dkCkl input:checked').evaluateAll((xs) => xs.map((x) => x.dataset.ck)), ['legal']);
  // 네 항목 → 승인 · 기록된 체크
  for (const id of ['typo', 'usp', 'model']) await pg.check(`#dkCkl input[data-ck="${id}"]`);
  await pg.click('.dk-bar [data-a="ok"]');
  await pg.waitForFunction(() => new URLSearchParams(location.search).get('row') !== '3');
  await one(3);
  assert.equal(await pg.locator('#dkCkl .dk-ckh .clia-st').textContent(), 'Checked 4/4');
  // 공유 링크: 서버가 체크리스트 없는 승인을 거절
  const direct = await pg.evaluate(async (tok) => (await fetch(`/api/v1/share/${tok}/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: [7], action: 'ok', by: 'Mina', reviewed: {} }) })).json(), info.token);
  assert.equal(direct.code, 'checklist_incomplete');
  assert.deepEqual(errors, []);
});

// BU · 제품군 목록 (2026-12-08): 고정 순서 · 합계 · 체크로 여러 개 · 이름은 그것만 · 주소 ?bu=&grp= · 새로고침 · 공유 링크 · 하나씩 보기 범위 · 좁은 화면
async function groupsFlow(t, channel) {
  const info = await startServer(t, channel ? { FIXTURE_CHANNEL: channel } : null);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pg = await ctx.newPage(); pg.on('pageerror', (e) => errors.push(e.message));
  const ready = () => pg.waitForSelector('#rvNav .rv-bur', { state: 'attached' });
  const vis = () => pg.locator('.rv-it:visible').count();
  const head = async () => (await pg.locator('#rvNav .rv-navhd .rv-big').textContent()).trim();
  const q = () => new URL(pg.url()).searchParams;
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await ready();
  // 고정 순서: MS → HS → ES, 안에서 허브 목록 순서 · 남은 수 · 다 끝난 줄은 ✓
  const tree = await pg.locator('#rvNav .rv-bu').evaluateAll((bs) => bs.map((b) => [b.querySelector('.rv-bur .rv-nm').textContent, [...b.querySelectorAll('.rv-gr')].map((g) => [g.querySelector('.rv-nm').textContent, g.querySelector('.rv-nl').textContent, g.classList.contains('rv-done')])]));
  assert.deepEqual(tree, [
    ['MS', [['TV', '2 left', false], ['Audio', '2 left', false], ['Monitor', '1 left', false]]],
    ['HS', [['Fridge', '2 left', false], ['Washer', '2 left', false], ['Vacuum', '✓', true], ['Cooking', '1 left', false]]],
    ['ES', [['Air conditioner', '1 left', false]]]]);
  assert.equal(await head(), '3 / 14');
  assert.equal(await pg.locator('#rvNav .rv-all .rv-nl').count(), 0, 'All row has no number or bar');
  assert.equal(await pg.locator('#rvNav .rv-all .rv-pb').count(), 0);
  // 같은 칸: 숫자 오른쪽 끝 · 막대 시작이 모든 줄에서 같은 x
  const cols = await pg.locator('#rvNav .rv-bur, #rvNav .rv-gr').evaluateAll((rs) => rs.map((r) => [Math.round(r.querySelector('.rv-nl').getBoundingClientRect().right), Math.round(r.querySelector('.rv-pb').getBoundingClientRect().left), Math.round(r.querySelector('.rv-pb').getBoundingClientRect().width)]));
  assert.equal(new Set(cols.map((c) => c.join())).size, 1, JSON.stringify(cols));
  assert.equal(await pg.locator('#rvTtl').textContent(), 'All11 left of 14');

  // 체크 = 더하기: TV + Monitor → 주소 · 제목 · 합계 · 칩 · BU 반쯤 체크
  await pg.check('#rvNav input[data-g="tv"]');
  await pg.check('#rvNav input[data-g="monitor"]');
  assert.equal(q().get('grp'), 'tv,monitor');
  assert.match(pg.url(), /grp=tv,monitor/);
  assert.equal(await vis(), 4);
  assert.equal(await head(), '1 / 4');
  assert.equal(await pg.locator('#rvTtl b').textContent(), 'TV · Monitor');
  assert.equal(await pg.locator('#rvTtl span').textContent(), '3 left of 4');
  assert.equal(await pg.locator('#rvF [data-f="all"] b').textContent(), '4');
  assert.equal(await pg.locator('#rvNav input[data-bu="MS"]').evaluate((c) => c.indeterminate), true);
  // 하나씩 보기 ‹ › 는 고른 것 안에서만
  await pg.locator('.rv-it:visible').first().locator('.gd-pdp').click();
  await pg.waitForSelector('#dk .dk-cc.dk-on');
  assert.equal(await pg.locator('#dkNn').textContent(), ' / 4');
  for (let i = 0; i < 5; i++) await pg.keyboard.press('ArrowRight');
  await pg.waitForFunction(() => /row=12/.test(location.search));   // Monitor (마지막) 에서 멈춘다
  assert.equal(await pg.locator('#dkI').textContent(), '4');
  assert.equal(q().get('grp'), 'tv,monitor', 'the selection stays in the address while viewing one by one');
  await pg.goBack();
  await ready();
  assert.equal(await vis(), 4);
  // BU 전부 → ?bu=ms (새로고침해도 그대로)
  await pg.check('#rvNav input[data-g="audio"]');
  assert.equal(q().get('bu'), 'ms'); assert.equal(q().get('grp'), null);
  assert.equal(await pg.locator('#rvNav input[data-bu="MS"]').isChecked(), true);
  await pg.reload(); await ready();
  assert.equal(await vis(), 6);
  assert.equal(await head(), '1 / 6');
  // 이름 = 그것만
  await pg.click('#rvNav [data-pick="g:washer"]');
  assert.equal(q().get('grp'), 'washer'); assert.equal(q().get('bu'), null);
  assert.equal(await vis(), 3);
  // BU 체크 = 아래 전부 (Washer 에 더해 HS 전부 → bu=hs) · 접기
  await pg.check('#rvNav input[data-bu="HS"]');
  assert.equal(q().get('bu'), 'hs');
  assert.equal(await vis(), 7);
  await pg.click('#rvNav [data-fold="HS"]');
  assert.equal(await pg.locator('#rvNav .rv-bu.closed .rv-gr:visible').count(), 0);
  // 상태 필터와 같이 · All 로 전체
  await pg.click('#rvF [data-f="pending"]');
  assert.equal(await vis(), 5);
  await pg.click('#rvNav [data-pick=""]');
  assert.equal(q().get('bu'), null); assert.equal(q().get('grp'), null);
  assert.equal(await vis(), 11);
  // 없는 열쇠는 무시 → 전체
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&grp=nope`); await ready();
  assert.equal(await vis(), 14);

  // 공유 링크: 같은 주소 규칙
  const sc = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await sc.addInitScript(() => { try { localStorage.setItem('clia-review-name', 'Mina'); } catch (_) {} });
  const gp = await sc.newPage(); gp.on('pageerror', (e) => errors.push(e.message));
  await gp.goto(`${base}/bulk/s/${info.token}?lang=ko&grp=tv,monitor`);
  await gp.waitForSelector('#rvNav .rv-bur', { state: 'attached' });
  assert.equal(await gp.locator('.rv-it:visible').count(), 4);
  assert.equal(await gp.locator('#rvTtl span').textContent(), '4개 중 3개 남음');
  await gp.click('#rvNav [data-pick="bu:ES"]');
  assert.match(gp.url(), new RegExp(`/bulk/s/${info.token}\\?lang=ko&step=review&bu=es$`));
  assert.equal(await gp.locator('.rv-it:visible').count(), 1);

  // 좁은 화면: 펼침 상자 하나 — 열고 바로 체크 (BU 를 따로 펼치지 않는다)
  const mc = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const mp = await mc.newPage(); mp.on('pageerror', (e) => errors.push(e.message));
  await mp.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await mp.waitForSelector('#rvNav .rv-dd > summary');
  assert.equal(await mp.locator('#rvNav .rv-dd').evaluate((d) => d.open), false);
  assert.equal(await mp.locator('#rvNav .rv-dd > summary').textContent(), 'All');
  await mp.click('#rvNav .rv-dd > summary');
  await mp.check('#rvNav input[data-g="tv"]');
  await mp.check('#rvNav input[data-g="monitor"]');
  assert.match(mp.url(), /grp=tv,monitor/);
  assert.equal(await mp.locator('#rvNav .rv-dd > summary').textContent(), 'TV · Monitor');
  assert.equal(await mp.locator('.rv-it:visible').count(), 4);
  await mp.click('#rvNav [data-pick="g:fridge"]');
  assert.equal(await mp.locator('#rvNav .rv-dd').evaluate((d) => d.open), false, 'picking one closes the box');
  assert.equal(await mp.locator('.rv-it:visible').count(), 2);
  assert.deepEqual(errors, []);
}
test('Review BU and product group list: order, totals, multi-select, address, share link, one by one, narrow screen', { skip: !pw && 'playwright not installed', timeout: 120000 }, (t) => groupsFlow(t));
test('Review BU and product group list on a tiktok job', { skip: !pw && 'playwright not installed', timeout: 120000 }, (t) => groupsFlow(t, 'tiktok'));
test('Review BU and product group list on a lazada job', { skip: !pw && 'playwright not installed', timeout: 120000 }, (t) => groupsFlow(t, 'lazada'));

// 서버에서 준비하지 못한 제품 (2026-12-08 staging 확인): 왼쪽 · 맨 위 숫자에서 빠지면 안 되고, 그것만 있는 제품군은 ✓ 가 아니다
test('Review BU list counts products not prepared on the server as left', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_SYS: '1', FIXTURE_CHANNEL: 'tiktok' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage(); pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await pg.waitForSelector('#rvNav .rv-bur', { state: 'attached' });
  const all = await pg.locator('#rvF [data-f="all"] b').textContent();
  assert.equal(all, '15');
  assert.equal(await pg.locator('#rvNav .rv-navhd .rv-big').textContent(), `3 / ${all}`, 'the top total matches the All chip');
  const buN = await pg.locator('#rvNav .rv-bur .rv-nl').allTextContents();
  assert.deepEqual(buN, ['5 left', '6 left', '1 left']);
  assert.equal(buN.reduce((a, x) => a + parseInt(x, 10), 0) + 3, Number(all), 'BU totals add up to the All chip');
  const dry = pg.locator('#rvNav .rv-gr', { has: pg.locator('[data-g="dryer"]') });
  assert.equal(await dry.locator('.rv-nl').textContent(), '1 left');
  assert.equal(await dry.evaluate((r) => r.classList.contains('rv-done')), false, 'a group with only a not-prepared product is not done');
  await pg.click('#rvNav [data-pick="g:dryer"]');
  assert.equal(await pg.locator('#rvTtl span').textContent(), '1 left of 1');
  assert.equal(await pg.locator('#rvNav .rv-navhd .rv-big').textContent(), '0 / 1');
  assert.equal(await pg.locator('.rv-it:visible').count(), 1);
  assert.deepEqual(errors, []);
});

// 받기 전 요약 (Fix = Build 2026-12-08): 모두 승인 · 삭제로 정해지면 [Review complete] → 승인 N 중 개별 · 일괄 · 체크 기록 없음 + 경고 (막지는 않음)
test('Review complete opens the download summary once everything is approved or removed', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage(); pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  assert.equal(await pg.locator('#rvDone').count(), 0, 'no Review complete while products are left');
  assert.equal(await pg.locator('#rvGo .rv-n').textContent(), '11 left');
  await pg.evaluate(async (job) => {   // 남은 것 전부 승인 (체크 없이 → 체크 기록 없음)
    const j = await (await fetch(`/api/v1/bulk/jobs/${job}`)).json();
    const its = j.items.filter((x) => x.status === 'ok' && x.check !== 'ok' && x.check !== 'removed');
    const reviewed = Object.fromEntries(its.map((x) => [x.row, { hash: x.hash, contentDigest: x.contentDigest }]));
    const r = await fetch(`/api/v1/bulk/jobs/${job}/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: its.map((x) => x.row), action: 'ok', by: 'Owner', override: true, reviewed }) });
    if (!r.ok) throw new Error('approve ' + r.status);
  }, info.job);
  await pg.reload();
  await pg.waitForSelector('#rvDone');
  assert.equal(await pg.locator('#rvGo').textContent(), 'Review complete');
  await pg.click('#rvDone');
  await pg.waitForSelector('.rv-sum');
  const sum = await pg.locator('.rv-sum > div').evaluateAll((xs) => xs.map((x) => [x.querySelector('dt').textContent, x.querySelector('dd').textContent]));
  assert.deepEqual(sum.map((x) => x[0]), ['Approved', 'Checked one by one', 'Bulk checked', 'No check record']);
  assert.equal(+sum[0][1], +sum[1][1] + +sum[2][1] + +sum[3][1]);
  assert.match(await pg.locator('.rv-warn').textContent(), /approvals? ha(s|ve) no check record\.$/, 'nothing is approved without a person');
  await pg.click('.rv-modal .clia-btn:not(.primary)');
  assert.equal(await pg.locator('.rv-modal').count(), 0);
  assert.match(pg.url(), /step=review/, 'cancel keeps the Review list');
  await pg.click('#rvDone');
  await pg.click('.rv-modal .clia-btn.primary');
  await pg.waitForURL(/step=download/);
  assert.deepEqual(errors, []);
});

// 수정용 링크가 틀렸거나 꺼졌으면 (Fix = Build 2026-12-08 staging 확인): 'This link does not exist' 만 — 보통 빌더 · Back to review · Save · Edit 없음
test('a wrong fix link shows only "This link does not exist"', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage(); pg.on('pageerror', (e) => errors.push(e.message));
  await pg.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.fulfill({ status: 404, body: '' }));
  for (const tok of ['A'.repeat(43), 'abc', info.token]) {   // 모양만 맞는 것 · 모양이 틀린 것 · Review 공유 링크 토큰 (역할이 다름)
    await pg.goto(`${base}/bulk/f/${tok}?lang=en`);
    await pg.waitForFunction(() => /This link does not exist/.test((document.getElementById('statusArea') || {}).textContent || ''), null, { timeout: 15000 });
    for (const s of ['#bulkBackBar .bb-back', '#bbSave', '#btnEditMode', '#previewEmpty', '#urlInput']) assert.equal(await pg.locator(s).first().isVisible().catch(() => false), false, `${tok.slice(0, 6)} ${s}`);
  }
  assert.deepEqual(errors, []);
});
