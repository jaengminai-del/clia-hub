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
  // Fix 는 Review 다음 단계 (2026-12-09)
  assert.deepEqual(await pg.locator('.ck-st').allTextContents(), ['Attach', 'Prepare', 'Check', 'Review', 'Fix', 'Download']);
  // 일괄 버튼은 필터 줄이 아니라, 고른 것이 있을 때만 뜨는 아래 선택 막대 (2026-12-09 — 필터처럼 보였다)
  assert.equal(await pg.locator('.rv-bar [data-b]').count(), 0, 'bulk actions are not in the filter rows');
  assert.equal(await pg.locator('#rvSelBar').isVisible(), false, 'hidden until something is selected');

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
  assert.equal(await pg.locator('#rvSelBar').isVisible(), true);
  { const ab = await pg.locator('#rvSelBar').boundingBox(), fb = await pg.locator('.rv-bar').boundingBox();
    assert.ok(ab.y > fb.y + fb.height + 200, 'selection bar sits at the bottom, away from the filters'); }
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
  // 일괄 승인: 바로 (체크리스트는 Review complete 에서 한 번 — 2026-12-08)
  await pg.click('[data-b="ok"]');
  await pg.waitForFunction(() => document.querySelector('.rv-toast span')?.textContent === '8 approved');
  assert.equal(await pg.locator('.rv-it.rv-approved .rv-st').first().textContent(), 'Approved');
  assert.equal(await pg.locator('#rvF [data-ck]').count(), 0, 'no "No check record" chip');
  assert.equal(await chip('approved'), '9');
  assert.equal(await chip('pending'), '0');
  // BU 가 다 끝나면 그 BU 체크리스트 (2026-12-10) — 닫으면 이 화면에서는 다시 묻지 않는다 (받기 전에 다시)
  const buT = [];
  for (;;) {
    const m = await pg.waitForSelector('.rv-modal input[data-ck]', { timeout: 1500 }).catch(() => null);
    if (!m) break;
    buT.push(await pg.locator('#rvDlgT').textContent());
    await pg.click('.rv-modal .clia-btn:not(.primary)');
    await pg.waitForSelector('.rv-modal', { state: 'detached' });
  }
  assert.ok(buT.length >= 1 && buT.every((x) => /^(MS|IT|HS|ES) · \d+ products?$/.test(x)), buT.join(' | '));

  // 하나씩 보기: 주소에 보는 제품 · ← → · 뒤로 / 앞으로
  await pg.click('#rvF [data-f="all"]');
  await pg.locator('.rv-it').nth(2).locator('.gd-pdp').click();
  await pg.waitForSelector('#dk .dk-cc.dk-on');
  assert.match(pg.url(), /view=one&row=4/);
  assert.equal(await pg.locator('#dkI').textContent(), '3');
  await pg.keyboard.press('ArrowRight');
  await pg.waitForFunction(() => /row=5/.test(location.search));
  assert.equal(await pg.locator('#dkCap .rv-chip').first().textContent(), 'Changes requested');
  await pg.waitForSelector('#dkLog:not([hidden]) .rv-cmt');   // 수정 요청 제품: 옆 칸 = 요청 내용 (2026-12-10)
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
  // Fix = Build (2026-12-08): 'Confirm & download' 없음 (AI 통과 자동 승인 없음) — 수정 요청이 있으면 [Fix N]
  // 「승인된 것만 받기」 링크는 없다 (2026-12-09 — 승인이 다 끝나야 받기)
  assert.equal(await pg.locator('.rv-row1 > #rvGo #rvFix').textContent(), 'Next');
  assert.equal(await pg.locator('#rvGo #rvDla').count(), 0);
  assert.doesNotMatch(await pg.locator('#rvGo').textContent(), /Confirm/);
  const chipsBox = await pg.locator('#rvF').boundingBox(), goBox = await pg.locator('#rvGo').boundingBox();
  assert.ok(Math.abs((chipsBox.y + chipsBox.height / 2) - (goBox.y + goBox.height / 2)) < 4, 'download sits on the chip row');
  assert.ok(goBox.x + goBox.width > 1440 - 40, 'at the end of the row');
  // 공유: 머리 오른쪽 닫기(X) 바로 옆 아이콘 (글자 없이, 이름은 aria-label)
  const icon = pg.locator('.hd #rvShare');
  assert.equal(await icon.getAttribute('aria-label'), 'Share');
  assert.equal((await icon.textContent()).trim(), '');
  assert.equal(await pg.evaluate(() => { let n = document.getElementById('rvShare').nextElementSibling; while (n && !n.offsetParent) n = n.nextElementSibling; return n.id; }), 'close', 'share sits before close (the minimize button between them is hidden outside the hub)');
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
  assert.equal(await gp.locator('#rvGo > *').count(), 0, 'no download on a shared link — nothing in the top-right slot');   // 자리(#rvGo)는 늘 있다 (2026-12-10 — 계정이 있으면 내 할 일 숫자)
  assert.equal(await gp.locator('#ckDl').count(), 0, 'no download');
  assert.equal(await gp.locator('#close').isVisible(), false);
  assert.deepEqual(await gp.locator('.ck-st').allTextContents(), ['Review']);
  assert.equal(await gp.locator('#rvWho span').textContent(), 'Mina');
  assert.ok(!(await gp.content()).includes(info.job), 'job id not in the shared page');
  // 하나씩 보기: 버튼 줄은 왼쪽부터 [승인](빨강) [수정 요청] [삭제] — 카드 시작 끝에서. 정한 제품이면 [되돌리기]도 (2026-12-10)
  await gp.click('#rvF [data-f="approved"]');
  await gp.locator('.rv-it:visible').first().locator('.gd-pdp').click();
  await gp.waitForSelector('#dk .dk-cc.dk-on');
  assert.deepEqual(await gp.locator('.dk-bar .dk-act:visible').allTextContents(), ['Approve', 'Request changes', 'Remove', 'Undo']);
  assert.ok(await gp.locator('.dk-bar [data-a="ok"]').evaluate((b) => b.classList.contains('pri')));
  // 다시 준비는 서버에서 끝내 준비하지 못한 행(시스템 보류)에만, 공유 링크에는 없음 (2026-12-07)
  assert.equal(await gp.locator('.dk-bar [data-a="retry"]:visible').count(), 0, 'no prepare again on a shared link');
  // 버튼 줄은 카드 가운데에 (2026-12-08: 카드 왼쪽에서 시작해 오른쪽으로 치우쳤다)
  const cardBox = await gp.locator('#dk .dk-cc.dk-on').boundingBox(), okBox = await gp.locator('.dk-bar [data-a="ok"]').boundingBox(), rmBox = await gp.locator('.dk-bar .dk-act:visible').last().boundingBox();   // 끝 = 정한 제품이면 [되돌리기]
  const barMid = (okBox.x + rmBox.x + rmBox.width) / 2, cardMid = cardBox.x + cardBox.width / 2;
  assert.ok(Math.abs(barMid - cardMid) < 2, `buttons are centred on the card (${barMid} vs ${cardMid})`);
  const annRow = new URL(gp.url()).searchParams.get('row');
  // [수정 요청] → 주석 모드: 끌어서 사각형 · 눌러서 핀 · 댓글 → 목록 · [요청 보내기] [취소]
  await gp.click('.dk-bar [data-a="changes"]');
  await gp.waitForSelector('#dk .dk-cc.dk-on .an-layer.an-edit');
  assert.deepEqual(await gp.locator('.dk-bar .dk-act:visible').allTextContents(), ['Send request', 'Cancel']);
  assert.ok(await gp.locator('[data-n="send"]').isDisabled(), 'no request without a note');
  const sc = await gp.locator('#dk .dk-cc.dk-on .dk-sc').boundingBox();
  // 설명 글(2026-12-14)이 그림 위에 있다 — 그림 위에 그리게 그 높이만큼 내린다
  sc.y += await gp.evaluate(() => { const t = document.querySelector('#dk .dk-cc.dk-on .cm-body > .ck-txt'); return t ? t.getBoundingClientRect().height : 0; });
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
  // 로그인 확인(/api/v1/auth/me, 읽기만)은 된다 — 로그인한 사람이면 계정으로 기록 (2026-12-10)
  assert.deepEqual(apiCalls.filter((p) => !p.startsWith('/api/v1/share/') && p !== '/api/v1/auth/me'), [], 'shared page only calls the share API');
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
  // [승인]은 바로 (체크리스트는 Review complete 에서 한 번 — 2026-12-08)
  await ep.waitForSelector('#dkTools:not([hidden])');
  assert.equal(await ep.locator('#dk input[data-ck]').count(), 0);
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
  // 등록 중에 열어 제품이 나중에 들어와도 (2026-12-09 장혁): 들어오는 대로 칸이 생기고 끝난 것부터 채워진다 — 끝날 때까지 비어 있지 않게
  const lp = watch(await owner.newPage());
  await lp.goto(`${base}/bulk/?check=1&lang=en&job=${info.live2}`);
  await lp.waitForSelector('#rv.rv-live #rvNums');
  assert.equal(await lp.locator('.rv-it').count(), 0);
  await fetch(`${base}/__test/arrive`);
  await lp.waitForFunction(() => document.querySelectorAll('#rvGrid .rv-it:not([hidden])').length === 14, null, { timeout: 8000 });
  assert.equal(await lp.locator('.rv-it.rv-wait').count(), 7);
  assert.deepEqual(await lp.$$eval('#rvGrid .rv-it', (ts) => ts.map((t) => t.classList.contains('rv-wait'))), [...Array(7).fill(false), ...Array(7).fill(true)], 'finished products stack on top, waiting ones below');
  assert.ok(await lp.locator('#rvNone').isHidden());
  assert.equal(await lp.locator('#rvF [data-f="all"] b').textContent(), '14');
  await lp.close();
  await fetch(`${base}/__test/finish`);
  await ep.waitForSelector('#rv:not(.rv-live)');
  assert.equal(await ep.locator('.ck-st.ck-o').textContent(), 'Review');
  assert.equal(await ep.locator('.rv-it.rv-wait').count(), 0);
  assert.match(ep.url(), /step=review/);
  assert.deepEqual(errors, []);
});

// 하나씩 보기 옆 팝업 (2026-12-08 장혁): [LG.com과 비교] · [As is description] — 같은 자리에 하나만 · 큰 제목 · 스크롤 · LG.com 은 카드와 1:1 로 같이 스크롤.
//   체크리스트는 상세에서 없애고 Review complete 에서 한 번 (네 항목 모두 → 받기)
async function popFlow(pg, base, url, { owner = true } = {}) {
  await pg.goto(url(3));
  await pg.waitForSelector('#dkTools:not([hidden])');
  assert.equal(await pg.locator('#dk input[data-ck]').count(), 0, 'no checkboxes on the detail page');
  // 체크리스트는 보여 주기만: 제목 · 네 항목 · ✓ 아이콘 (누를 것 없음)
  assert.equal(await pg.locator('#dkCkl:not([hidden]) .dk-ckh b').textContent(), 'Approval checklist');
  assert.deepEqual(await pg.locator('#dkCkl li').evaluateAll((xs) => xs.map((x) => x.dataset.ck)), ['legal', 'typo', 'usp', 'model']);
  assert.equal(await pg.locator('#dkCkl li svg.dk-cki-ic').count(), 4);
  assert.equal(await pg.locator('#dkCkl input, #dkCkl button').count(), 0);
  assert.deepEqual(await pg.locator('#dkTools .clia-btn').allTextContents(), ['Compare with LG.com', 'As is description']);
  // LG.com: 준비된 캡처 (PDP 범위로 자름) · 큰 제목 · 모델 · lg.com 링크
  await pg.click('#dkLgB');
  await pg.waitForSelector('#dkPop[data-kind="lg"] .dk-pop-crop img');
  assert.equal(await pg.locator('#dkPopT').textContent(), 'LG.com');
  assert.equal(await pg.locator('#dkPop .dk-pop-sub').textContent(), 'OLED55B4PSA');
  assert.equal(await pg.locator('#dkPop .dk-pop-open').getAttribute('href'), 'https://www.lg.com/th/tvs/oled-tvs/oled55b4psa/');
  assert.equal(await pg.locator('#dkLgB').getAttribute('aria-pressed'), 'true');
  assert.ok(parseFloat(await pg.locator('#dkPopT').evaluate((x) => getComputedStyle(x).fontSize)) >= 20, 'big title');
  assert.ok(await pg.locator('#dkPopB').evaluate((b) => b.scrollHeight > b.clientHeight + 200), 'the popup scrolls');
  // 1:1: 카드를 4번째 섹션 위로 내리면 팝업도 lg.com 의 같은 섹션 위로 (짝 = 세트 위, 화면 위에서 40px)
  await pg.waitForFunction(() => [...document.querySelectorAll('#dk .dk-cc.dk-on .dk-si img'), document.querySelector('#dkPop img')].every((x) => x && x.complete && x.naturalHeight));
  const near = async (fn) => { await pg.waitForFunction(`(${fn})() === 0`, null, { timeout: 5000 }).catch(() => {}); return pg.evaluate(fn); };   // 0 이 될 때까지 (아니면 차이를 돌려준다)
  const sync1 = await pg.evaluate(() => {
    const sc = document.querySelector('#dk .dk-cc.dk-on .dk-sc'), sis = sc.querySelectorAll('.dk-si'), y = sis[3].getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
    sc.scrollTop = y - 40; return true;
  });
  assert.ok(sync1);
  const d1 = await near(() => {
    const b = document.getElementById('dkPopB'), crop = b.querySelector('.dk-pop-crop'), top = crop.getBoundingClientRect().top - b.getBoundingClientRect().top + b.scrollTop;
    const want = top + (300 + 3 * 1100 - 300) * (crop.getBoundingClientRect().width / 960) - 40;   // 픽스처: 섹션 k 의 lg.com 위 L = 300 + k·1100 (캡처 위 300 은 잘림)
    return Math.abs(b.scrollTop - want) < 3 ? 0 : Math.round(b.scrollTop - want);
  });
  assert.equal(d1, 0, 'popup follows the card to the same section');
  // 거꾸로: 팝업을 6번째 섹션 위로 → 카드도
  await pg.evaluate(() => { const b = document.getElementById('dkPopB'), crop = b.querySelector('.dk-pop-crop'), top = crop.getBoundingClientRect().top - b.getBoundingClientRect().top + b.scrollTop; b.scrollTop = top + 5 * 1100 * (crop.getBoundingClientRect().width / 960) - 40; });
  const d2 = await near(() => {
    const sc = document.querySelector('#dk .dk-cc.dk-on .dk-sc'), sis = sc.querySelectorAll('.dk-si'), want = sis[5].getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 40;
    return Math.abs(sc.scrollTop - want) < 3 ? 0 : Math.round(sc.scrollTop - want);
  });
  assert.equal(d2, 0, 'card follows the popup');
  // As is description: 같은 자리로 바뀐다 (둘이 같이 뜨지 않음) · 엑셀 행 · 원래 설명
  await pg.click('#dkAsB');
  await pg.waitForSelector('#dkPop[data-kind="asis"] .dk-pop-txt');
  assert.equal(await pg.locator('#dkPop').count(), 1);
  assert.equal(await pg.locator('#dkPopT').textContent(), 'As is description');
  assert.equal(await pg.locator('#dkPop .dk-pop-sub').textContent(), 'Excel · row 3');
  assert.equal(await pg.locator('#dkPop .dk-pop-txt').textContent(), 'OLED55B4PSA input');
  assert.deepEqual(await pg.locator('#dkTools .clia-btn').evaluateAll((xs) => xs.map((x) => x.getAttribute('aria-pressed'))), ['false', 'true']);
  // 팝업이 떠 있어도 글은 줄바꿈된다 — 체크리스트 글이 카드 밖으로 나가지 않는다 (2026-12-08: body 클래스가 링크 클래스와 이름이 같아 nowrap 이 번졌다)
  assert.equal(await pg.evaluate(() => getComputedStyle(document.body).whiteSpace), 'normal');
  if (await pg.locator('#dkCkl:not([hidden])').count()) {
    const over = await pg.locator('#dkCkl').evaluate((c) => { const r = c.getBoundingClientRect().right; return [...c.querySelectorAll('li span')].filter((x) => x.getBoundingClientRect().right > r + 1).length; });
    assert.equal(over, 0, 'checklist text stays inside its card');
  }
  // 같은 버튼을 다시 누르면 닫힌다 · Esc 도
  await pg.click('#dkAsB');
  assert.ok(await pg.locator('#dkPop').isHidden());
  assert.ok(!(await pg.evaluate(() => document.body.classList.contains('dk-popped'))));
  await pg.click('#dkAsB'); await pg.waitForSelector('#dkPop[data-kind="asis"]:not([hidden])');
  await pg.keyboard.press('Escape');
  assert.ok(await pg.locator('#dkPop').isHidden());
  assert.match(pg.url(), /view=one&row=3/, 'Esc closes the popup first, not the review');
  // 다음 제품으로 넘어가면 열린 팝업이 그 제품으로
  await pg.click('#dkLgB'); await pg.waitForSelector('#dkPop[data-kind="lg"] .dk-pop-crop img');
  await pg.keyboard.press('ArrowRight');
  await pg.waitForFunction(() => new URLSearchParams(location.search).get('row') !== '3');
  await pg.waitForSelector('#dkPop[data-kind="lg"] .dk-pop-none');   // 캡처 없는 제품: 링크만
  assert.equal(await pg.locator('#dkPop .dk-pop-none p').textContent(), owner ? 'Capturing LG.com…' : 'No LG.com capture yet');   // 만들 권한이 있으면 바로 채우기 시작한다 (2026-12-24 — tests/review-pop-capture.test.cjs)
  assert.match(await pg.locator('#dkPop .dk-pop-none a').getAttribute('href'), /^https:\/\/www\.lg\.com\/th\//);
  // HTML 설명은 허용한 태그만 (스크립트 · 이벤트 없음)
  await pg.route('**/asis?row=*', (r) => r.fulfill({ json: { row: 4, text: '<p onclick="window.__x=1">Big <b>screen</b></p><img src="x" onerror="window.__x=2"><script>window.__x=3</script>' } }));
  await pg.click('#dkAsB');
  await pg.waitForSelector('#dkPop .dk-pop-html b');
  assert.equal(await pg.locator('#dkPop .dk-pop-html').innerHTML(), '<p>Big <b>screen</b></p>');
  assert.equal(await pg.evaluate(() => window.__x), undefined);
  await pg.unroute('**/asis?row=*');
  // 글로 된 설명 속 이미지 주소는 그림으로 (Shopee) · 안 열리는 주소는 링크로
  await pg.keyboard.press('Escape');
  await pg.keyboard.press('ArrowRight');   // 팝업은 행마다 한 번만 읽는다 — 다음 제품으로
  await pg.waitForFunction(() => new URLSearchParams(location.search).get('row') !== '4');
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await pg.route('https://img.test/**', (r) => (r.request().url().endsWith('ok.png') ? r.fulfill({ contentType: 'image/png', body: PNG }) : r.fulfill({ status: 404, body: '' })));
  await pg.route('**/asis?row=*', (r) => r.fulfill({ json: { row: 4, text: 'Big screen\nhttps://img.test/ok.png\nhttps://img.test/gone.png' } }));
  await pg.click('#dkAsB');
  await pg.waitForSelector('#dkPop .dk-pop-txt img[src="https://img.test/ok.png"]');
  await pg.waitForSelector('#dkPop .dk-pop-txt a.dk-pop-url[href="https://img.test/gone.png"]');
  assert.ok(await pg.locator('#dkPop .dk-pop-txt img').evaluate((im) => im.complete && im.naturalWidth > 0));
  assert.match(await pg.locator('#dkPop .dk-pop-txt').textContent(), /^Big screen\n/);
  await pg.unroute('**/asis?row=*');
  // HTML 설명 (Lazada · TikTok): 설명 안의 <img> 가 그림으로 — //호스트 주소도. 갤러리 이미지는 보여 주지 않는다 (2026-12-09 장혁)
  await pg.keyboard.press('Escape');
  const before = await pg.evaluate(() => new URLSearchParams(location.search).get('row'));
  await pg.keyboard.press('ArrowRight');   // 팝업은 행마다 한 번만 읽는다 — 다음 제품으로
  await pg.waitForFunction((b) => new URLSearchParams(location.search).get('row') !== b, before);
  await pg.route('**/asis?row=*', (r) => r.fulfill({ json: { row: 9, text: '<p>Spec</p><img src="https://img.test/ok.png"><img src=//img.test/gone.png>', images: ['https://img.test/gallery.png'] } }));
  await pg.click('#dkAsB');
  await pg.waitForSelector('#dkPop .dk-pop-html img[src="https://img.test/ok.png"]');
  await pg.waitForSelector('#dkPop .dk-pop-html a.dk-pop-url[href="https://img.test/gone.png"]');
  assert.equal(await pg.locator('#dkPop img[src="https://img.test/gallery.png"]').count(), 0, 'no gallery image');
  assert.match(await pg.locator('#dkPop .dk-pop-html').textContent(), /^Spec/);
  await pg.unroute('**/asis?row=*'); await pg.unroute('https://img.test/**');
  await pg.keyboard.press('Escape');
  void base; void owner;
}

async function finalFlow(pg, base, job, url) {
  // Review complete → 체크리스트 (네 항목 모두) → 받기. 덜 되면 남은 항목만 · 서버에 작업 기록
  await pg.evaluate(async (job) => {
    const j = await (await fetch(`/api/v1/bulk/jobs/${job}`)).json();
    const its = j.items.filter((x) => x.status === 'ok' && x.check !== 'ok' && x.check !== 'removed');
    const reviewed = Object.fromEntries(its.map((x) => [x.row, { hash: x.hash, contentDigest: x.contentDigest }]));
    const r = await fetch(`/api/v1/bulk/jobs/${job}/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: its.map((x) => x.row), action: 'ok', by: 'Owner', override: true, reviewed }) });
    if (!r.ok) throw new Error('approve ' + r.status);
  }, job);
  await pg.goto(url);
  await pg.waitForSelector('#rvDone');
  await pg.click('#rvDone');
  // BU 별 체크리스트 (2026-12-10): 아직 확인하지 않은 BU 마다 하나씩 (MS → IT → HS → ES) — 내용은 같고 제목에 BU · 제품 수
  await pg.waitForSelector('.rv-modal input[data-ck]');
  assert.equal(await pg.locator('#rvDlgT').textContent(), 'MS · 5 products');
  assert.deepEqual(await pg.locator('.rv-modal input[data-ck]').evaluateAll((xs) => xs.map((x) => x.dataset.ck)), ['legal', 'typo', 'usp', 'model']);
  await pg.check('.rv-modal input[data-ck="legal"]');
  await pg.click('.rv-modal .clia-btn.primary');
  assert.equal(await pg.locator('#rvCkw').textContent(), 'Check first: Typos · Key features · Model');
  for (const id of ['typo', 'usp', 'model']) await pg.check(`.rv-modal input[data-ck="${id}"]`);
  await pg.click('.rv-modal .clia-btn.primary');
  const titles = ['MS · 5 products'];
  for (const want of ['IT · 1 product', 'HS · 7 products', 'ES · 1 product']) {
    await pg.waitForFunction((w) => (document.getElementById('rvDlgT') || {}).textContent === w, want);
    for (const id of ['legal', 'typo', 'usp', 'model']) await pg.check(`.rv-modal input[data-ck="${id}"]`);
    await pg.click('.rv-modal .clia-btn.primary');
    titles.push(want);
  }
  await pg.waitForSelector('.rv-modal', { state: 'detached' });
  await pg.waitForFunction(() => /step=download/.test(location.search), null, { timeout: 15000 });
  const bc = await pg.evaluate(async (job) => (await (await fetch(`/api/v1/bulk/jobs/${job}`)).json()).check.buChecks, job);
  assert.deepEqual(Object.keys(bc).sort(), ['ES', 'HS', 'IT', 'MS'], 'each BU is recorded on the job');
  assert.equal(bc.HS.n, 7);
  void base;
}

test('undo (2026-12-10): selection bar Undo puts approved · changes requested · removed back to Pending; one by one shows Undo in the button row', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  const chip = (f) => pg.locator(`#rvF [data-f="${f}"] b`).textContent();
  const chips = async () => [await chip('pending'), await chip('approved'), await chip('changes'), await chip('removed')];
  const noBuCheck = async () => { for (;;) { const m = await pg.waitForSelector('.rv-modal input[data-ck]', { timeout: 1200 }).catch(() => null); if (!m) return; await pg.click('.rv-modal .clia-btn:not(.primary)'); await pg.waitForSelector('.rv-modal', { state: 'detached' }); } };
  assert.deepEqual(await chips(), ['11', '1', '1', '1']);
  // 하나씩 보기: 승인한 제품 → 버튼 줄에 Undo (빼기 옆) → Pending · History 「Undone」
  await pg.locator('.rv-it.rv-approved .gd-pdp').first().click();
  await pg.waitForSelector('#dk .dk-cc.dk-on');
  await pg.waitForFunction(() => document.querySelector('#dkCap .rv-chip')?.textContent === 'Approved');
  const one = (a) => pg.locator(`#dk .dk-act[data-a="${a}"]`);
  assert.equal(await one('undo').isVisible(), true, 'approved: Undo');
  assert.equal(await one('undo').textContent(), 'Undo');
  assert.equal(await pg.evaluate(() => document.querySelector('#dk .dk-act[data-a="remove"]').nextElementSibling.dataset.a), 'undo', 'next to Remove');
  await one('undo').click();
  await pg.waitForFunction(() => document.querySelector('#dkCap .rv-chip')?.textContent === 'Pending');
  await pg.waitForFunction(() => document.querySelector('#dk .dk-act[data-a="undo"]').hidden);
  await pg.waitForSelector('#dkLog:not([hidden]) .rv-a-restore');
  assert.equal(await pg.locator('#dkLog .rv-a-restore').first().textContent(), 'Undone');
  await pg.click('#dkBack');
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  assert.deepEqual(await chips(), ['12', '0', '1', '1']);
  // 그리드: 대기 하나 승인
  await pg.locator('.rv-it.rv-pending:not(.rv-ai) input').first().check();
  assert.equal(await pg.locator('#rvSelBar [data-b="undo"]').isVisible(), false, 'nothing decided: no Undo');
  await pg.click('#rvSelBar [data-b="ok"]');
  await pg.waitForFunction(() => document.querySelector('.rv-toast span')?.textContent === '1 approved');
  await noBuCheck();
  assert.deepEqual(await chips(), ['11', '1', '1', '1']);
  // 승인 · 수정 요청 · 삭제 + 대기 하나 → Undo (고른 것 중 정한 것만)
  for (const st of ['approved', 'changes', 'removed', 'pending']) await pg.locator(`.rv-it.rv-${st} input`).first().check();
  const ub = pg.locator('#rvSelBar [data-b="undo"]');
  assert.equal(await ub.isVisible(), true);
  assert.equal(await ub.textContent(), 'Undo');
  assert.equal(await ub.isEnabled(), true);
  assert.equal(await pg.evaluate(() => { const [a, b] = ['remove', 'undo'].map((x) => document.querySelector(`#rvSelBar [data-b="${x}"]`)); return getComputedStyle(a).height === getComputedStyle(b).height && a.className === b.className; }), true, 'same look as the other buttons');
  await ub.click();
  await pg.waitForFunction(() => document.querySelector('.rv-toast span')?.textContent === '3 undone · 1 skipped');
  assert.deepEqual(await chips(), ['14', '0', '0', '0'], 'counts recompute at once');
  assert.equal(await pg.locator('#rvSelBar').isVisible(), false);
  assert.deepEqual(errors, []);
});

test('one by one: LG.com and As is description popups, checklist once at Review complete (owner)', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route('https://www.lg.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>lg.com</p>' }));
  const pg = await ctx.newPage(); pg.on('pageerror', (e) => errors.push(e.message));
  await popFlow(pg, base, (row) => `${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=${row}`);
  // 목록: '체크 기록 없음' 칩 · 표시가 없다
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  assert.equal(await pg.locator('#rvF [data-ck]').count(), 0);
  assert.ok(!(await pg.locator('.rv-it .rv-mks').allTextContents()).some((x) => /check record/i.test(x)));
  await finalFlow(pg, base, info.job, `${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  assert.deepEqual(errors, []);
});

test('shared link: same popups (As is via the share API), approve without a checklist; ko text', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const sc = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await sc.addInitScript(() => { try { localStorage.setItem('clia-review-name', 'Mina'); } catch (_) {} });
  await sc.route('https://www.lg.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>lg.com</p>' }));
  const gp = await sc.newPage(); gp.on('pageerror', (e) => errors.push(e.message));
  const asis = []; gp.on('request', (r) => { if (/\/asis\?row=/.test(r.url())) asis.push(new URL(r.url()).pathname); });
  await popFlow(gp, base, (row) => `${base}/bulk/s/${info.token}?lang=en&view=one&row=${row}`, { owner: false });
  assert.ok(asis.length && asis.every((p) => p === `/api/v1/share/${info.token}/asis`), 'As is uses the shared-link API');
  // 한국어 버튼 · 승인은 체크 없이
  await gp.goto(`${base}/bulk/s/${info.token}?lang=ko&view=one&row=7`);
  await gp.waitForSelector('#dkTools:not([hidden])');
  assert.deepEqual(await gp.locator('#dkTools .clia-btn').allTextContents(), ['LG.com과 비교', 'As is description']);
  await gp.click('.dk-bar [data-a="ok"]');
  await gp.waitForFunction(() => new URLSearchParams(location.search).get('row') !== '7');
  const st = await gp.evaluate(async (tok) => (await (await fetch(`/api/v1/share/${tok}`)).json()).items.find((x) => x.row === 7).check, info.token);
  assert.equal(st, 'ok');
  assert.deepEqual(errors, []);
});

// TikTok 채널: 같은 팝업 · LG.com 은 Shopee 준비본 (ACCOUNTS off)
test('tiktok job: LG.com popup uses the Shopee preparation, As is works', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_CHANNEL: 'tiktok', ACCOUNTS: '' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pg = await ctx.newPage(); pg.on('pageerror', (e) => errors.push(e.message));
  const items = []; pg.on('request', (r) => { if (/\/api\/v1\/review\/item\//.test(r.url())) items.push(r.url()); });
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=3`);
  await pg.waitForSelector('#dkTools:not([hidden])');
  await pg.click('#dkLgB');
  await pg.waitForSelector('#dkPop[data-kind="lg"] .dk-pop-crop img');
  assert.ok(items.length && items.every((u) => /channel=shopee/.test(u)));
  await pg.click('#dkAsB');
  await pg.waitForSelector('#dkPop[data-kind="asis"] .dk-pop-txt');
  assert.equal(await pg.locator('#dkPop .dk-pop-txt').textContent(), 'OLED55B4PSA input');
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
  const ready = () => pg.waitForSelector('#rvNav .rv-d1', { state: 'attached' });
  const vis = () => pg.locator('.rv-it:visible').count();
  const head = async () => (await pg.locator('#rvNav .rv-navhd .rv-big').textContent()).trim();
  const q = () => new URL(pg.url()).searchParams;
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await ready();
  // 고정 순서: MS → IT → HS → ES (2026-12-09 BU 넷), 안에서 허브 목록 순서 · 남은 수 · 다 끝난 줄은 ✓
  //   남은 수 = 승인도 삭제도 안 된 제품 (수정 요청 포함 — 받기 메뉴와 같은 수, 2026-12-10): Washer 셋 중 하나가 수정 요청 → 3 left
  //   LG.com 제품 계층 (2026-12-24 장혁): IT 는 MS 아래. 분류를 모르는 크롤은 예전 제품군의 LG.com 이름으로
  const tree = await pg.locator('#rvNav .rv-tx').evaluateAll((rs) => rs.map((r) => `${r.className.match(/rv-d(\d)/)[1]} ${r.querySelector('.rv-nm').textContent} ${r.querySelector('.rv-nl').textContent}${r.classList.contains('rv-done') ? ' done' : ''}`));
  assert.deepEqual(tree, ['1 MS 5 left', '2 TV/Audio/Video 4 left', '3 TV 2 left', '3 Audio 2 left', '2 IT 1 left', '3 Monitor 1 left',
    '1 HS 6 left', '2 Appliance 6 left', '3 Refrigerator 2 left', '3 Washer & Dryer 3 left', '3 Vacuum Cleaner ✓ done', '3 Cooking Appliance 1 left', '1 ES 1 left', '2 Residential Air Conditioner 1 left']);
  assert.equal(await head(), '2 / 14');   // 검토 = 승인 1 + 삭제 1 (수정 요청은 아직 남은 것)
  assert.equal(await pg.locator('#rvNav .rv-all .rv-nl').count(), 0, 'All row has no number or bar');
  assert.equal(await pg.locator('#rvNav .rv-all .rv-pb').count(), 0);
  // 같은 칸: 숫자 오른쪽 끝 · 막대 시작이 모든 줄에서 같은 x
  const cols = await pg.locator('#rvNav .rv-tx').evaluateAll((rs) => rs.map((r) => [Math.round(r.querySelector('.rv-nl').getBoundingClientRect().right), Math.round(r.querySelector('.rv-pb').getBoundingClientRect().left), Math.round(r.querySelector('.rv-pb').getBoundingClientRect().width)]));
  assert.equal(new Set(cols.map((c) => c.join())).size, 1, JSON.stringify(cols));
  assert.equal(await pg.locator('#rvTtl').textContent(), 'All12 left of 14');

  // 체크 = 더하기: TV + Monitor → 주소 · 제목 · 합계 · 칩 · 본부 반쯤 체크 (Monitor 는 IT 의 전부 → 그 위쪽 줄 하나로)
  await pg.check('#rvNav input[data-g="ms.tv-audio-video.tv"]');
  await pg.check('#rvNav input[data-g="ms.it.monitor"]');
  assert.equal(q().get('grp'), 'ms.tv-audio-video.tv,ms.it'); assert.equal(q().get('bu'), null);
  assert.equal(await vis(), 4);
  assert.equal(await head(), '1 / 4');
  assert.equal(await pg.locator('#rvTtl b').textContent(), 'TV · IT');
  assert.equal(await pg.locator('#rvTtl span').textContent(), '3 left of 4');
  assert.equal(await pg.locator('#rvF [data-f="all"] b').textContent(), '4');
  assert.equal(await pg.locator('#rvNav input[data-g="ms"]').evaluate((c) => c.indeterminate), true);
  // 하나씩 보기 ‹ › 는 고른 것 안에서만
  await pg.locator('.rv-it:visible').first().locator('.gd-pdp').click();
  await pg.waitForSelector('#dk .dk-cc.dk-on');
  assert.equal(await pg.locator('#dkNn').textContent(), ' / 4');
  for (let i = 0; i < 5; i++) await pg.keyboard.press('ArrowRight');
  await pg.waitForFunction(() => /row=12/.test(location.search));   // Monitor (마지막) 에서 멈춘다
  assert.equal(await pg.locator('#dkI').textContent(), '4');
  assert.equal(q().get('grp'), 'ms.tv-audio-video.tv,ms.it', 'the selection stays in the address while viewing one by one');
  await pg.goBack();
  await ready();
  assert.equal(await vis(), 4);
  // 본부 전부 → ?bu=ms (새로고침해도 그대로)
  await pg.check('#rvNav input[data-g="ms.tv-audio-video.audio"]');
  assert.equal(q().get('bu'), 'ms'); assert.equal(q().get('grp'), null);
  assert.equal(await pg.locator('#rvNav input[data-g="ms"]').isChecked(), true);
  await pg.reload(); await ready();
  assert.equal(await vis(), 6);
  assert.equal(await head(), '1 / 6');
  // 이름 = 그것만
  await pg.click('#rvNav [data-pick="hs.appliance.washer-dryer"]');
  assert.equal(q().get('grp'), 'hs.appliance.washer-dryer'); assert.equal(q().get('bu'), null);
  assert.equal(await vis(), 3);
  // BU 체크 = 아래 전부 (Washer 에 더해 HS 전부 → bu=hs) · 접기
  await pg.check('#rvNav input[data-g="hs"]');
  assert.equal(q().get('bu'), 'hs');
  assert.equal(await vis(), 7);
  await pg.click('#rvNav [data-fold="hs"]');
  assert.equal(await pg.locator('#rvNav [data-g^="hs."]').count(), 0);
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
  await gp.waitForSelector('#rvNav .rv-d1', { state: 'attached' });
  assert.equal(await gp.locator('.rv-it:visible').count(), 4);
  assert.equal(await gp.locator('#rvTtl span').textContent(), '4개 중 3개 남음');
  await gp.click('#rvNav [data-pick="es"]');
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
  await mp.check('#rvNav input[data-g="ms.tv-audio-video.tv"]');
  await mp.check('#rvNav input[data-g="ms.it.monitor"]');
  assert.equal(new URL(mp.url()).searchParams.get('grp'), 'ms.tv-audio-video.tv,ms.it');
  assert.equal(await mp.locator('#rvNav .rv-dd > summary').textContent(), 'TV · IT');
  assert.equal(await mp.locator('.rv-it:visible').count(), 4);
  await mp.click('#rvNav [data-pick="hs.appliance.refrigerator"]');
  assert.equal(await mp.locator('#rvNav .rv-dd').evaluate((d) => d.open), false, 'picking one closes the box');
  assert.equal(await mp.locator('.rv-it:visible').count(), 2);
  assert.deepEqual(errors, []);
}
// LG.com 분류 (2026-12-24 장혁): 본부 > 제품군 > 세부 — 분류가 있는 제품은 LG.com 이름, 없는 제품은 예전 제품군 그대로
test('Review list follows the LG.com product hierarchy', { skip: !pw && 'playwright not installed', timeout: 60000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_TAX: '1' }), base = `http://127.0.0.1:${info.port}`, url = `${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`;
  let browser; try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage(), errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  const ready = () => pg.waitForSelector('#rvNav .rv-d1'), q = (k) => new URL(pg.url()).searchParams.get(k), vis = () => pg.locator('.rv-it:visible').count();
  const rows = (d) => pg.locator(`#rvNav .rv-d${d}`).evaluateAll((r) => r.map((x) => `${x.querySelector('.rv-nm').textContent} ${x.querySelector('.rv-nl').textContent}`)), W = 'hs.appliance.washer-dryer';
  await pg.goto(url); await ready();
  assert.deepEqual((await rows(1)).map((x) => x.split(' ')[0]), ['MS', 'HS', 'ES'], 'IT sits under MS, as on LG.com');
  assert.deepEqual(await rows(2), ['TV/Audio/Video 4 left', 'IT 1 left', 'Appliance 6 left', 'Residential Air Conditioner 1 left']);
  assert.deepEqual(await rows(4), [], 'types stay folded until asked for');
  // 카드의 분류 = 가장 자세한 이름
  assert.equal(await pg.locator('.rv-it', { hasText: 'FV1411H3BA' }).locator('.rv-grp').textContent(), 'Twin Tub');
  // 제품군 이름 = 그 전부. 세부는 펼치기 버튼을 눌렀을 때만 (2026-12-24 장혁). 분류를 모르는 예전 크롤은 '세부 없음'
  await pg.click(`#rvNav [data-pick="${W}"]`);
  assert.equal(q('grp'), W); assert.equal(await vis(), 3); assert.deepEqual(await rows(4), [], 'choosing a group does not open it');
  await pg.click(`#rvNav [data-fold="${W}"]`);
  assert.deepEqual(await rows(4), ['Front Loading Washing Machine 1 left', 'Twin Tub 1 left', 'Type not set 1 left']);
  // 모든 줄의 숫자 · 막대가 같은 세로선
  const cols = await pg.locator('#rvNav .rv-tx').evaluateAll((r) => r.map((x) => { const n = x.querySelector('.rv-nl').getBoundingClientRect(), b = x.querySelector('.rv-pb').getBoundingClientRect(); return [Math.round(n.right), Math.round(b.left), Math.round(b.right)].join(); }));
  assert.equal(new Set(cols).size, 1, cols.join(' | '));
  // 세부 하나 → 주소 · 새로고침 뒤에도 · 하나 더하기 · 위쪽 줄은 반쯤 체크
  await pg.click(`#rvNav [data-pick="${W}.twin-tub"]`);
  assert.equal(q('grp'), W + '.twin-tub'); assert.equal(await vis(), 1); assert.equal(await pg.locator('#rvTtl b').textContent(), 'Twin Tub');
  await pg.reload(); await ready();
  assert.equal(await vis(), 1); assert.deepEqual(await rows(4), [], 'folded again after a reload'); assert.equal(await pg.locator('#rvTtl b').textContent(), 'Twin Tub');
  await pg.click(`#rvNav [data-fold="${W}"]`); assert.equal(await pg.locator(`#rvNav input[data-g="${W}.twin-tub"]`).isChecked(), true);
  for (const id of [W, 'hs.appliance', 'hs']) assert.equal(await pg.locator(`#rvNav input[data-g="${id}"]`).evaluate((c) => c.indeterminate), true, id);
  await pg.check(`#rvNav input[data-g="${W}.-"]`); assert.equal(await vis(), 2);
  assert.equal(await pg.locator('#rvTtl b').textContent(), 'Twin Tub · Washer & Dryer (Type not set)');
  await pg.check(`#rvNav input[data-g="${W}.front-loading-washing-machine"]`); assert.equal(q('grp'), W, 'every type = the group');
  assert.equal((await rows(4)).length, 3, 'the types stay open while choosing');
  await pg.click(`#rvNav [data-fold="${W}"]`); assert.equal((await rows(4)).length, 0);
  await pg.check('#rvNav input[data-g="hs"]'); assert.equal(q('bu'), 'hs'); assert.equal(q('grp'), null);
  // 엑셀 받기는 예전 그대로 MS · IT · HS · ES (장혁: 엑셀은 더 자세히 나누지 않는다)
  await pg.click('#ckDl'); await pg.waitForSelector('#rvDlP'); assert.deepEqual(await pg.locator('#rvDlP .opt[data-bu]').evaluateAll((o) => o.map((x) => x.dataset.bu).filter(Boolean)), ['MS', 'IT', 'HS', 'ES']); await pg.keyboard.press('Escape');
  // 분류 패널 접기 (2026-12-24 장혁): 제품이 더 많이 보이고, 고른 것 · 새로고침 뒤에도 그대로, 다시 열 수 있다. 좁은 화면에는 버튼이 없다
  const perRow = () => pg.locator('.rv-it:visible').evaluateAll((x) => { const y = x[0].getBoundingClientRect().top; return x.filter((i) => Math.abs(i.getBoundingClientRect().top - y) < 2).length; }), navT = pg.locator('#rvNavT'), n0 = await perRow();
  const navX = pg.locator('#rvNav [data-navx]');
  assert.equal(await navT.isVisible(), false, 'open: the button is in the panel'); await pg.locator('#rvNav').evaluate((n) => { n.scrollTop = 9999; });
  assert.ok(await navX.evaluate((b) => b.getBoundingClientRect().top >= document.getElementById('rvNav').getBoundingClientRect().top), 'stays on top while the panel scrolls'); await navX.click();
  assert.equal(await pg.evaluate(() => document.activeElement.id), 'rvNavT', 'keyboard focus goes to the button that opens it again');
  assert.equal(await pg.locator('#rvNav').isVisible(), false); assert.ok(await perRow() > n0, 'more products in one row');
  assert.equal(await navT.innerText(), 'Product groups'); assert.equal(await pg.locator('#rvTtl b').textContent(), 'HS');
  await pg.reload(); await navT.waitFor(); assert.equal(await pg.locator('#rvNav').isVisible(), false); assert.equal(q('bu'), 'hs');
  await pg.setViewportSize({ width: 390, height: 800 }); assert.equal(await navT.isVisible(), false); assert.equal(await navX.isVisible(), false); assert.equal(await pg.locator('#rvNav').isVisible(), true, 'a narrow screen keeps its own box');
  await pg.setViewportSize({ width: 1440, height: 900 }); await navT.click(); assert.equal(await pg.locator('#rvNav').isVisible(), true); await ready();
  // 예전 주소는 그대로 열린다
  for (const [old, n] of [['&grp=washer', 3], ['&bu=it', 1], ['&grp=tv,monitor', 4]]) { await pg.goto(url + old); await ready(); assert.equal(await vis(), n, old); }
  assert.deepEqual(errors, []);
});
test('Review BU and product group list: order, totals, multi-select, address, share link, one by one, narrow screen', { skip: !pw && 'playwright not installed', timeout: 120000 }, (t) => groupsFlow(t));
test('Review BU and product group list on a tiktok job', { skip: !pw && 'playwright not installed', timeout: 120000 }, (t) => groupsFlow(t, 'tiktok'));
test('Review BU and product group list on a lazada job', { skip: !pw && 'playwright not installed', timeout: 120000 }, (t) => groupsFlow(t, 'lazada'));

// 서버에서 준비하지 못한 제품: 사람이 정할 것이 없다 — 전체 받기가 건너뛰는 행이라 숫자(All · 검토 · 남은 수)에 세지 않는다 (2026-12-10 장혁, 운영 T2310NBTB.
//   12-08 의 「남은 것으로 센다」 를 뒤집음 — 그렇게 세면 그 BU 는 영원히 안 열린다). 그것만 있는 제품군은 ✓ 도 숫자도 없고, 윗줄에 「N not prepared on the server」
test('Review BU list leaves products not prepared on the server out of the counts — never done, never left', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_SYS: '1', FIXTURE_CHANNEL: 'tiktok' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage(); pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await pg.waitForSelector('#rvNav .rv-d1', { state: 'attached' });
  const all = await pg.locator('#rvF [data-f="all"] b').textContent();
  assert.equal(all, '14');
  assert.equal(await pg.locator('.rv-it').count(), 15, 'the product still has its tile');
  assert.equal(await pg.locator('#rvSys').textContent(), '1 not prepared on the server');
  const chips = await pg.locator('#rvF [data-f]').evaluateAll((bs) => Object.fromEntries(bs.map((b) => [b.dataset.f, Number((b.querySelector('b') || {}).textContent)])));
  assert.equal(chips.pending + chips.approved + chips.changes + chips.removed, Number(all), 'the tabs add up to All');
  assert.equal(await pg.locator('#rvNav .rv-navhd .rv-big').textContent(), `2 / ${all}`, 'the top total matches the All chip');
  const buN = await pg.locator('#rvNav .rv-d1 .rv-nl').allTextContents();
  assert.deepEqual(buN, ['5 left', '6 left', '1 left']);   // MS(IT 포함) · HS · ES — LG.com 계층 (2026-12-24)
  assert.equal(buN.reduce((a, x) => a + parseInt(x, 10), 0) + 2, Number(all), 'BU totals add up to the All chip');
  assert.equal(await pg.locator('#rvGo .rv-n').textContent(), '12 left', 'the top-right number is the same sum');
  await pg.click('#rvNav [data-fold="hs.appliance.washer-dryer"]');
  const dry = pg.locator('#rvNav .rv-tx', { has: pg.locator('[data-g="hs.appliance.washer-dryer.dryer"]') });
  assert.equal(await dry.locator('.rv-nl').textContent(), '');
  assert.equal(await dry.evaluate((r) => r.classList.contains('rv-done')), false, 'a group with only a not-prepared product is not done');
  await pg.click('#rvNav [data-pick="hs.appliance.washer-dryer.dryer"]');
  assert.equal(await pg.locator('#rvTtl span').count(), 0, 'nothing to count in that group');
  assert.equal(await pg.locator('#rvNav .rv-navhd .rv-big').textContent(), '0 / 0');
  assert.equal(await pg.locator('.rv-it:visible').count(), 1);
  assert.deepEqual(errors, []);
});

// lg.com 에 내용이 없는 제품 (2026-12-10, 운영 f3c6… T2310NBTB): 칸은 보이지만 어느 숫자에도 없다 — 탭 합 = All, 왼쪽 남은 수 = 윗줄 = 받기 메뉴.
//   그 BU 의 나머지를 다 승인하면 그 BU 가 열리고 (예전: 영원히 「1 left」), 체크리스트 · 받기도 막히지 않는다. 전체 받기도 같은 기준
test('Review counts leave out a product with no content on lg.com: tabs add up to All, left is the same everywhere, its BU opens', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_EMPTY: '1' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })).newPage(); pg.on('pageerror', (e) => errors.push(e.message));
  const open = async () => { await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`); await pg.waitForSelector('#rvNav .rv-d1', { state: 'attached' }); };
  const chips = () => pg.locator('#rvF [data-f]').evaluateAll((bs) => Object.fromEntries(bs.map((b) => [b.dataset.f, Number(b.querySelector('b').textContent)])));
  const menu = async () => { await pg.click('#ckDl'); await pg.waitForSelector('#rvDlP'); const m = await pg.locator('#rvDlP .opt').evaluateAll((os) => os.map((o) => [o.firstChild.textContent, (o.querySelector('.n') || {}).textContent || '', o.disabled])); await pg.keyboard.press('Escape'); return m; };
  const approve = (pick) => pg.evaluate(async ([job, src]) => {
    const j = await (await fetch(`/api/v1/bulk/jobs/${job}`)).json();
    const its = j.items.filter((x) => x.status === 'ok' && x.check !== 'ok' && x.check !== 'removed' && new Function('x', 'return ' + src)(x));
    const reviewed = Object.fromEntries(its.map((x) => [x.row, { hash: x.hash, contentDigest: x.contentDigest }]));
    return (await fetch(`/api/v1/bulk/jobs/${job}/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: its.map((x) => x.row), action: 'ok', by: 'Owner', override: true, reviewed }) })).status;
  }, [info.job, pick]);
  await open();
  // 칸 15 (내용 없는 제품도 보인다) · 숫자는 14: 대기 11 + 승인 1 + 수정 요청 1 + 삭제 1
  assert.equal(await pg.locator('.rv-it').count(), 15);
  assert.deepEqual(await chips(), { all: 14, pending: 11, approved: 1, changes: 1, removed: 1 });
  assert.equal(await pg.locator('#rvSys').textContent(), '1 with no content on lg.com');
  assert.match(await pg.locator('.rv-it', { hasText: 'WTL-EMPTY1' }).innerText(), /No content on lg\.com/);
  // 남은 수: 왼쪽 (전체 · BU) = 윗줄 = 받기 메뉴 — 12 = 대기 11 + 수정 요청 1. HS = 냉장고 2 + 세탁기 3 + 조리 1 (내용 없는 세탁기는 없다)
  assert.equal(await pg.locator('#rvNav .rv-navhd').innerText().then((x) => x.replace(/\s+/g, ' ').trim()), 'Reviewed 2 / 14 12 left');
  assert.equal(await pg.locator('#rvTtl').textContent(), 'All12 left of 14');
  assert.deepEqual(await pg.locator('#rvNav .rv-d1 .rv-nl').allTextContents(), ['5 left', '6 left', '1 left']);
  assert.equal(await pg.locator('#rvGo .rv-n').textContent(), '12 left');
  assert.deepEqual(await menu(), [['All', '1/13 · 12 left', false], ['MS', '1/5 · 4 left', false], ['IT', '0/1 · 1 left', false], ['HS', '0/6 · 6 left', false], ['ES', '0/1 · 1 left', false]]);

  // HS 의 나머지를 모두 승인 → HS 는 다 끝났다 (내용 없는 제품이 「1 left」 로 붙잡지 않는다)
  assert.equal(await approve(`/refrigerators|washer|microwaves/.test(x.url)`), 200);
  await open();
  assert.deepEqual(await chips(), { all: 14, pending: 6, approved: 7, changes: 0, removed: 1 });
  assert.deepEqual(await pg.locator('#rvNav .rv-d1').evaluateAll((rs) => rs.map((r) => [r.querySelector('.rv-nm').textContent, r.querySelector('.rv-nl').textContent, r.classList.contains('rv-done')])),
    [['MS', '5 left', false], ['HS', '✓', true], ['ES', '1 left', false]]);
  assert.equal(await pg.locator('#rvGo .rv-n').textContent(), '6 left');
  assert.deepEqual(await menu(), [['All', '7/13 · 6 left', false], ['MS', '1/5 · 4 left', false], ['IT', '0/1 · 1 left', false], ['HS', '6/6', false], ['ES', '0/1 · 1 left', false]]);
  // 받기: HS 체크리스트 (그 BU 에서 사람이 정한 제품 7개 — 승인 6 + 삭제 1, 내용 없는 제품은 없다) → 확인 → 파일
  await pg.click('#ckDl'); await pg.waitForSelector('#rvDlP');
  await pg.click('#rvDlP .opt[data-bu="HS"]');
  await pg.waitForSelector('.rv-modal input[data-ck]');
  assert.equal(await pg.locator('#rvDlgT').textContent(), 'HS · 7 products');
  for (const id of ['legal', 'typo', 'usp', 'model']) await pg.check(`.rv-modal input[data-ck="${id}"]`);
  const [hs] = await Promise.all([pg.waitForEvent('download'), pg.click('.rv-modal .clia-btn.primary')]);
  assert.equal(hs.suggestedFilename(), 'shopee-mass-update_HS.xlsx');
  // 승인 권한이 있으면 받기 창에서 바로 승인하고 받는다 (2026-12-29): 남은 제품 → [Approve 1 and download all] → 그 BU 체크리스트 → 파일
  await pg.click('#ckDl'); await pg.waitForSelector('#rvDlP');
  await pg.click('#rvDlP .opt[data-bu="ES"]');
  await pg.waitForSelector('.rv-modal .rv-dlm');
  assert.deepEqual(await pg.locator('.rv-modal .xpb button').allTextContents(), ['Cancel', 'Approve 1 and download all']);
  await pg.click('.rv-modal .clia-btn.primary');
  await pg.waitForFunction(() => (document.getElementById('rvDlgT') || {}).textContent === 'ES · 1 product');
  for (const id of ['legal', 'typo', 'usp', 'model']) await pg.check(`.rv-modal input[data-ck="${id}"]`);
  const [es] = await Promise.all([pg.waitForEvent('download'), pg.click('.rv-modal .clia-btn.primary')]);
  assert.equal(es.suggestedFilename(), 'shopee-mass-update_ES.xlsx');

  // 나머지도 모두 승인 → 전체 받기: 남은 BU 체크리스트 둘 (HS · ES 는 이미 확인) → Download 단계. 내용 없는 제품이 전체 받기를 막지 않는다
  assert.equal(await approve('true'), 200);
  await open();
  await pg.waitForSelector('#rvDone');
  assert.deepEqual(await chips(), { all: 14, pending: 0, approved: 13, changes: 0, removed: 1 });
  assert.equal(await pg.locator('#rvNav .rv-navhd .rv-big').textContent(), '14 / 14');
  assert.deepEqual(await menu(), [['All', '13/13', false], ['MS', '5/5', false], ['IT', '1/1', false], ['HS', '6/6', false], ['ES', '1/1', false]]);
  await pg.click('#rvDone');
  for (const want of ['MS · 5 products', 'IT · 1 product']) {
    await pg.waitForFunction((w) => (document.getElementById('rvDlgT') || {}).textContent === w, want);
    for (const id of ['legal', 'typo', 'usp', 'model']) await pg.check(`.rv-modal input[data-ck="${id}"]`);
    await pg.click('.rv-modal .clia-btn.primary');
  }
  await pg.waitForURL(/step=download/);
  assert.equal((await pg.evaluate(async (job) => (await fetch(`/api/v1/bulk/jobs/${job}/file`)).status, info.job)), 200);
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
  assert.equal(await pg.locator('#rvGo .rv-n').textContent(), '12 left');   // 안 본 것 11 + 수정 요청 1 — 받기 메뉴 All 의 남은 수와 같다
  // 승인이 다 끝나기 전: 작업에 받기 주소가 없고(잠김 이유만) 서버도 409 — 「승인된 것만 받기」(?approved=1)도
  assert.deepEqual(await pg.evaluate(async (job) => { const j = await (await fetch(`/api/v1/bulk/jobs/${job}`)).json(); return [j.file, !!j.dlLock]; }, info.job), [null, true]);
  assert.equal((await pg.evaluate(async (job) => (await fetch(`/api/v1/bulk/jobs/${job}/file`)).status, info.job)), 409);
  assert.equal((await pg.evaluate(async (job) => (await fetch(`/api/v1/bulk/jobs/${job}/file?approved=1`)).status, info.job)), 409);
  await pg.evaluate(async (job) => {   // 남은 것 전부 승인
    const j = await (await fetch(`/api/v1/bulk/jobs/${job}`)).json();
    const its = j.items.filter((x) => x.status === 'ok' && x.check !== 'ok' && x.check !== 'removed');
    const reviewed = Object.fromEntries(its.map((x) => [x.row, { hash: x.hash, contentDigest: x.contentDigest }]));
    const r = await fetch(`/api/v1/bulk/jobs/${job}/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: its.map((x) => x.row), action: 'ok', by: 'Owner', override: true, reviewed }) });
    if (!r.ok) throw new Error('approve ' + r.status);
  }, info.job);
  await pg.reload();
  await pg.waitForSelector('#rvDone');
  assert.deepEqual(await pg.locator('#rvGo > *').allTextContents(), ['Download Excel', 'Review complete']);   // 받기 메뉴는 늘 이 줄에 (BU 별 받기, 2026-12-10)
  await pg.click('#rvDone');   // 받기 전 체크리스트 (한 번) — 취소하면 Review 목록 그대로
  await pg.waitForSelector('.rv-modal input[data-ck]');
  assert.equal(await pg.locator('.rv-sum').count(), 0, 'no approval summary any more');
  await pg.click('.rv-modal .clia-btn:not(.primary)');
  assert.equal(await pg.locator('.rv-modal').count(), 0);
  assert.match(pg.url(), /step=review/, 'cancel keeps the Review list');
  await pg.click('#rvDone');
  for (const want of ['MS · 5 products', 'IT · 1 product', 'HS · 7 products', 'ES · 1 product']) {   // BU 마다 하나씩
    await pg.waitForFunction((w) => (document.getElementById('rvDlgT') || {}).textContent === w, want);
    for (const id of ['legal', 'typo', 'usp', 'model']) await pg.check(`.rv-modal input[data-ck="${id}"]`);
    await pg.click('.rv-modal .clia-btn.primary');
  }
  await pg.waitForURL(/step=download/);
  assert.equal(await pg.locator('.ck-st.ck-o').textContent(), 'Download');
  // 받기 (BU 별 받기, 2026-12-10): BU 가 있는 작업은 버튼이 메뉴를 연다 — 다 끝났으니 All 과 BU 가 모두 열려 있다. All = 예전과 같은 파일
  assert.deepEqual(await pg.locator('#ckDl').evaluate((el) => [el.tagName, el.getAttribute('aria-haspopup'), el.classList.contains('pri')]), ['BUTTON', 'menu', true]);
  await pg.click('#ckDl');
  await pg.waitForSelector('#rvDlP');
  assert.deepEqual(await pg.locator('#rvDlP .opt').evaluateAll((os) => os.map((o) => [o.firstChild.textContent, o.querySelector('.n').textContent, o.disabled])),
    [['All', '13/13', false], ['MS', '5/5', false], ['IT', '1/1', false], ['HS', '6/6', false], ['ES', '1/1', false]], 'unlocked once everything is approved — approved / total without the removed product, nothing left');
  const [all] = await Promise.all([pg.waitForEvent('download'), pg.click('#rvDlP .opt[data-bu=""]')]);
  assert.equal(all.suggestedFilename(), 'shopee-mass-update.xlsx');
  assert.equal(new URL(all.url()).pathname + new URL(all.url()).search, `/api/v1/bulk/jobs/${info.job}/file`);
  await pg.click('#ckDl');
  await pg.waitForSelector('#rvDlP');
  const [hs] = await Promise.all([pg.waitForEvent('download'), pg.click('#rvDlP .opt[data-bu="HS"]')]);
  assert.equal(hs.suggestedFilename(), 'shopee-mass-update_HS.xlsx');
  assert.equal(await pg.locator('.ck-st.ck-o').textContent(), 'Download', 'downloading keeps the Download step');
  assert.deepEqual(errors, []);
});

// 빌더 Fix 화면 (2026-12-09): LG 로고가 찌그러지지 않고, 단계 줄에서 Fix 가 지금 단계
test('fix builder: LG logo keeps its shape and the step bar shows Fix', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage(); pg.on('pageerror', (e) => errors.push(e.message));
  await pg.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.fulfill({ status: 404, body: '' }));
  await pg.goto(`${base}/shopee-lazada-pdp/index.html?fix=${info.job}&row=5&channel=shopee&lang=en&from=bulk`);
  await pg.waitForSelector('.fx-brand img');
  await pg.waitForFunction(() => document.querySelector('.fx-brand img').naturalWidth > 0);
  const r = await pg.evaluate(() => { const i = document.querySelector('.fx-brand img'), b = i.getBoundingClientRect(); return { nat: i.naturalWidth / i.naturalHeight, shown: b.width / b.height, h: b.height }; });
  assert.ok(Math.abs(r.nat - r.shown) < 0.1, `logo ratio ${r.shown.toFixed(2)} vs ${r.nat.toFixed(2)}`);
  assert.ok(r.h >= 16 && r.h <= 32, 'logo height ' + r.h);
  assert.deepEqual(await pg.locator('.fx-steps .ck-st').allTextContents(), ['Attach', 'Prepare', 'Check', 'Review', 'Fix', 'Download']);
  assert.equal(await pg.locator('.fx-steps .ck-st.ck-o').textContent(), 'Fix');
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

// 준비 시작 (2026-12-09 장혁 「진행 사항이 보인다기보다 갑자기 확 보여지네」): 작업을 만드는 동안(/build)에도 그리드로 바로 — 칸이 먼저 서고,
//   위 줄에 지금 단계 (시작 중 → AI 요약 작성 중 · n) · 끝난 것은 끝나는 대로
test('starting a check goes straight to the grid and shows the current stage', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const pg = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  const JOB = '00000000000a5b6c';
  const it = (n, status, extra = {}) => ({ row: n + 1, slug: `s-${n}`, url: `https://www.lg.com/th/x/s-${n}/`, model: `MODEL-${n}`, status, ...extra });
  const job = { id: JOB, v: 1, status: 'running', phase: 'content', channel: 'shopee', country: 'th', check: { skipModels: 0, skipRows: 0 },
    items: [it(1, 'ok', { imgs: [], ai: [{ k: 'txt', ok: true }] }), it(2, 'working'), it(3, 'working')] };
  let release; const built = new Promise((r) => { release = r; });
  await pg.route('**/api/v1/bulk/estimate**', (r) => r.fulfill({ json: { long: false, sec: 60 } }));
  await pg.route('**/api/v1/bulk/build', async (r) => { await built; r.fulfill({ json: job }); });
  await pg.route(`**/api/v1/bulk/jobs/${JOB}**`, async (r) => { await new Promise((x) => setTimeout(x, 400)); r.fulfill({ json: job }); });
  await pg.goto(`${base}/bulk/?check=1&lang=en&corp=th`);
  await pg.waitForFunction(() => window.BulkCheck && document.querySelector('.hd'));
  await pg.evaluate(() => {
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const api = async (p, body) => { const r = await fetch(p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}); return r.json(); };
    const ok = [1, 2, 3].map((n) => ({ kind: 'clia', row: n + 1, id: String(n), p: { slug: `s-${n}`, model: `MODEL-${n}` } }));
    window.BulkCheck.begin({ S: { ok, reg: [], skip: [], channel: 'shopee' }, d: { id: 'u1', fileName: 'demo.xlsx', rows: ok, cols: { desc: 3 }, sheet: 's1', channel: 'shopee' },
      L: 'en', home: () => 'th', api, esc, remember() {} });
  });
  // 작업을 만드는 동안: 그리드 · 칸 셋 · '시작 중'
  await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  assert.equal(await pg.locator('#rv .rv-it').count(), 3);
  assert.match(await pg.locator('#rvNums').textContent(), /Starting/);
  // 작업이 생기면: 끝난 것 1 · 나머지는 'AI 요약 작성 중 · 2'
  release();
  await pg.waitForFunction(() => /AI checking\s*1\s*\/ 3/.test(document.getElementById('rvNums')?.textContent || ''));
  assert.match(await pg.locator('#rvNote').textContent(), /Writing AI summaries · 2/);
  assert.equal(await pg.locator('#rv .rv-it:visible').count(), 3, 'tiles are kept, not duplicated');
  assert.deepEqual(errors, []);
});

// Compare with LG.com (2026-12-09 장혁 「PDP 가 안 보임」): 캡처 그림이 오는 동안은 불러오는 중 표시, 못 받으면 빈 흰 칸이 아니라 짧은 상태 문구 + 다시 시도
test('LG.com popup: loading state while the capture loads, short status if it cannot load', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  let mode = 'hold', release; const held = new Promise((r) => { release = r; });
  await pg.route(/\/media\/fullshot(-t)?\//, async (r) => { if (mode === 'hold') { await held; return r.fulfill({ status: 503, body: '' }); } return r.continue(); });
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=3`);
  await pg.waitForSelector('#dkTools:not([hidden])');
  await pg.click('#dkLgB');
  await pg.waitForSelector('#dkPop .dk-pop-crop img', { state: 'attached' });
  assert.equal(await pg.locator('#dkPop .dk-pop-crop').getAttribute('aria-busy'), 'true', 'loading while the capture comes');
  release();
  await pg.waitForSelector('#dkPop .dk-pop-none');
  assert.equal(await pg.locator('#dkPop .dk-pop-none p').textContent(), 'Couldn’t load this now');
  assert.equal(await pg.locator('#dkPop .dk-pop-crop').count(), 0, 'no empty white box');
  mode = 'ok';
  await pg.click('#dkPop .dk-pop-none button');
  await pg.waitForFunction(() => { const im = document.querySelector('#dkPop .dk-pop-crop img'); return im && im.complete && im.naturalWidth > 0; });
  assert.equal(await pg.locator('#dkPop .dk-pop-crop').getAttribute('aria-busy'), null);
  assert.deepEqual(errors, []);
});

// Fix 를 누르면 (2026-12-09 장혁 「뭔가 잠깐 떴다 사라지고 빌드 페이지가 뜸」): 빌더의 첫 화면(제목 · 주소 칸 · Go)이 Fix 스크립트가 숨기기 전까지 보였다 →
//   Fix 주소면 처음부터 숨긴다 (스크립트가 늦게 와도)
test('fix builder: the builder home screen never shows while Fix mode loads', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await pg.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.fulfill({ status: 404, body: '' }));
  let release; const held = new Promise((r) => { release = r; });
  await pg.route('**/shopee-lazada-pdp/fix-mode.js', async (r) => { await held; r.continue(); });
  for (const url of [`${base}/shopee-lazada-pdp/index.html?fix=${info.job}&row=5&channel=shopee&lang=en&from=bulk`, `${base}/bulk/f/abc?row=1&lang=en`]) {
    await pg.goto(url, { waitUntil: 'commit' });
    await pg.waitForSelector('#introView', { state: 'attached' });
    await pg.waitForTimeout(300);
    const shown = await pg.evaluate(() => ['introView', 'mainHeader'].filter((id) => { const x = document.getElementById(id); return x && x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden'; }));
    assert.deepEqual(shown, [], `${url}: builder home or header showed before Fix mode`);
  }
  release();
  // 보통 빌더 (Fix 아님) 는 그대로 첫 화면
  await pg.goto(`${base}/shopee-lazada-pdp/index.html`);
  await pg.waitForSelector('#introView', { state: 'visible' });
});

// Compare with LG.com 이 느림 (2026-12-09 장혁 「10초 동안 회색」): 캡처 한 장(960×7791)을 통째로 받던 것 → 위에서부터 자른 조각을 쌓아 맨 위 조각만 와도 첫 화면.
//   조각이 안 오면 예전처럼 한 장으로
test('LG.com popup: the capture comes in pieces from the top, the whole image only as a fallback', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  const whole = [], pieces = [];
  let release; const held = new Promise((r) => { release = r; });
  await pg.route(/\/media\/fullshot\//, async (r) => { whole.push(r.request().url()); await held; r.abort().catch(() => {}); });   // 한 장은 안 온다
  await pg.route(/\/media\/fullshot-t\//, async (r) => { const u = r.request().url(); pieces.push(+/\/(\d+)\.webp/.exec(u)[1]); if (/\/0\.webp/.test(u)) return r.continue(); await held; r.abort().catch(() => {}); });   // 맨 위 조각만 온다
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=3`);
  await pg.waitForSelector('#dkTools:not([hidden])');
  await pg.click('#dkLgB');
  await pg.waitForFunction(() => { const c = document.querySelector('#dkPop .dk-pop-crop'); return c && !c.hasAttribute('aria-busy'); }, null, { timeout: 15000 });
  const g = await pg.evaluate(() => {
    const c = document.querySelector('#dkPop .dk-pop-crop'), ims = [...c.querySelectorAll('.dk-pop-tiles img')], cr = c.getBoundingClientRect(), r0 = ims[0].getBoundingClientRect();
    return { n: ims.length, first: ims[0].naturalWidth, offset: Math.round((cr.top - r0.top) / cr.width * 960), heights: ims.map((x) => +x.getAttribute('height')) };
  });
  // 합성 캡처 (row 3): 높이 300 + 7×1100 + 400 = 8400, PDP 범위 300 ~ 8000 → 조각 0 ~ 7, 위 300px 는 가려진다
  assert.equal(g.n, 8); assert.ok(g.first > 0, 'top piece shown'); assert.equal(g.offset, 300);
  assert.deepEqual(g.heights, Array(8).fill(1000));
  assert.equal(pieces[0], 0, 'top piece asked first');
  assert.deepEqual(whole, [], 'the whole capture is not downloaded');
  // 조각이 안 오면 한 장으로
  release();
  await pg.unrouteAll({ behavior: 'ignoreErrors' });
  await pg.route(/\/media\/fullshot-t\//, (r) => r.fulfill({ status: 404, body: '' }));
  await pg.keyboard.press('Escape');
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=3`);
  await pg.waitForSelector('#dkTools:not([hidden])');
  await pg.click('#dkLgB');
  await pg.waitForFunction(() => { const im = document.querySelector('#dkPop .dk-pop-crop > img'); return im && im.complete && im.naturalWidth > 0; }, null, { timeout: 15000 });
  assert.equal(await pg.locator('#dkPop .dk-pop-tiles').count(), 0);
  assert.deepEqual(errors, []);
});

// Fix 빌더 (2026-12-09 장혁 운영 확인): Approved 제품은 편집이 꺼져 있는데 오른쪽 「Drag to reorder · click a thumbnail to enlarge」 안내가 보였다 → 목업대로 숨김
test('fix builder: an approved product hides the drag-to-reorder hint; a product to fix keeps it', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage(); pg.on('pageerror', (e) => errors.push(e.message));
  await pg.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.fulfill({ status: 404, body: '' }));
  // 빌더가 여는 PDP (운영은 lg.com 크롤 → 생성) — 합성 섹션 둘
  const html = '<div class="lg-container"><section><h2>Synthetic hero</h2><p>Synthetic copy.</p><img src="/fixture/pdp.svg?m=FX&i=1&n=2"></section><section><h2>Synthetic feature</h2><p>More copy.</p><img src="/fixture/pdp.svg?m=FX&i=2&n=2"></section></div>';
  await pg.route(/\/fix\/pdp\?/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ html, mirror: {} }) }));
  const hint = () => pg.evaluate(() => [...document.querySelectorAll('.clia-card-hint')].filter((x) => x.getClientRects().length).map((x) => x.textContent));
  await pg.goto(`${base}/shopee-lazada-pdp/index.html?fix=${info.job}&row=5&channel=shopee&lang=en&from=bulk`);
  await pg.waitForSelector('.clia-card-hint', { state: 'visible', timeout: 30000 });
  assert.deepEqual(await hint(), ['↕ Drag to reorder · click a thumbnail to enlarge'], 'changes requested: editable, hint shown');
  await pg.goto(`${base}/shopee-lazada-pdp/index.html?fix=${info.job}&row=2&channel=shopee&lang=en&from=bulk`);
  await pg.waitForFunction(() => /Approved/.test((document.getElementById('fxReq') || {}).textContent || ''), null, { timeout: 30000 });
  await pg.waitForSelector('.clia-card-hint', { state: 'attached', timeout: 30000 });
  assert.deepEqual(await hint(), [], 'approved: no hint');
  assert.deepEqual(errors, []);
});

// Fix 를 열기만 하면 Save 는 꺼져 있다 (2026-12-10 운영 7df3c23ac47a7c81 row 11): 편집 모드는 이미지마다 확대 · 이동 틀을 다는데,
//   늦게 받는 lg.com 이미지는 받은 순간 transform(scale(1) translate(0,0))을 써서 '바꾼 것'으로 잡혀 Save 가 켜지고 Back 에 확인창이 떴다.
//   이미지 받기 · 자동 맞춤은 수정이 아니다 — 사람이 글자를 고치거나 이미지를 확대하면 그때 켜진다
test('fix builder: opening only keeps Save off even when images load late; a real edit turns it on', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [], dialogs = []; let leave = 0;
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  pg.on('pageerror', (e) => errors.push(e.message));
  pg.on('dialog', (d) => { if (d.type() === 'beforeunload') { leave++; d.accept(); return; } dialogs.push(d.message()); d.dismiss(); });
  // lg.com 이미지는 늦게 (운영: 슬라이스 수가 8 → 12 로 늘며 받아진다). 그 밖의 바깥 주소는 404
  const svg = (k) => `<svg xmlns="http://www.w3.org/2000/svg" width="860" height="${400 + k * 40}"><rect width="100%" height="100%" fill="hsl(${k * 50},40%,60%)"/></svg>`;
  await pg.route(/^https:\/\/www\.lg\.com\/th\/images\/slow-(\d)\.svg/, async (r) => {
    const k = +/slow-(\d)/.exec(r.request().url())[1];
    await new Promise((res) => setTimeout(res, 1500 + k * 400));
    r.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg(k) });
  });
  await pg.route(/^https?:\/\/(?!127\.0\.0\.1|www\.lg\.com\/th\/images\/slow-)/, (r) => r.fulfill({ status: 404, body: '' }));
  const sec = (k) => `<section><h2>Synthetic feature ${k}</h2><p>Synthetic copy ${k}.</p><img src="https://www.lg.com/th/images/slow-${k}.svg"></section>`;
  const html = `<div class="lg-container">${[1, 2, 3, 4].map(sec).join('')}</div>`;
  await pg.route(/\/fix\/pdp\?/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ html, mirror: {} }) }));
  const url = `${base}/shopee-lazada-pdp/index.html?fix=${info.job}&row=5&channel=shopee&lang=en&from=bulk`;
  const allLoaded = () => pg.waitForFunction(() => { const im = [...document.querySelectorAll('#previewFrame img')]; return im.length >= 4 && im.every((i) => i.complete && i.naturalWidth > 0); }, null, { timeout: 30000 });
  const state = () => pg.evaluate(() => ({ dirty: isDirty(), saveOff: document.getElementById('bbSave').disabled }));
  await pg.goto(url);
  await allLoaded();
  await pg.waitForTimeout(1200);   // 받은 뒤의 자동 맞춤 · 슬라이스 계산까지
  assert.deepEqual(await state(), { dirty: false, saveOff: true }, 'opened only: Save stays off after late images load');
  assert.equal(await pg.evaluate(() => getComputedStyle(document.getElementById('bbSave')).opacity), '0.45', 'Save looks grey');
  await pg.click('#bulkBackBar .bb-back');   // 확인창은 Back 을 누른 그 자리에서 뜬다 (돌아가는 곳은 띄운 화면이 정한다)
  await pg.waitForTimeout(400);
  assert.deepEqual(dialogs, [], 'Back without edits: no unsaved-edits question');
  // 실제 편집 1: 글자
  await pg.goto(url);
  await allLoaded(); await pg.waitForTimeout(1200);
  assert.equal((await state()).dirty, false);
  await pg.click('#previewFrame h2');
  await pg.keyboard.press('End'); await pg.keyboard.type(' edited');
  await pg.waitForFunction(() => isDirty() && !document.getElementById('bbSave').disabled, null, { timeout: 5000 });
  assert.equal(leave, 0, 'nothing edited so far: leaving never asks');
  // 실제 편집 2: 이미지 확대 (휠) — 받은 뒤의 자동 맞춤과 달리 수정이다
  await pg.goto(url);
  assert.equal(leave, 1, 'unsaved edit: refreshing or leaving the page asks first (2026-12-28)');
  await allLoaded(); await pg.waitForTimeout(1200);
  assert.equal((await state()).dirty, false);
  await pg.locator('#previewFrame img').nth(1).scrollIntoViewIfNeeded();
  const box = await pg.locator('#previewFrame img').nth(1).boundingBox();
  await pg.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await pg.mouse.wheel(0, -200);
  await pg.waitForFunction(() => isDirty() && !document.getElementById('bbSave').disabled, null, { timeout: 5000 })
    .catch(async (e) => { throw new Error(e.message + ' ' + JSON.stringify(await pg.evaluate(() => ({ dirty: isDirty(), edit: editMode, tf: [...document.querySelectorAll('#previewFrame img')].map((i) => i.style.transform) })))); });
  assert.deepEqual(errors, []);
});

// 지난 업로드 (2026-12-09 장혁, B 확정): 첨부 영역 아래 전체 폭 목록 — 그 나라 · 채널의 모든 벌크 작업 (서버 목록). 다른 브라우저(빈 localStorage)에서도 같은 목록 ·
//   최근 10개 + More · 누르면 그 작업 · 0개면 목록 영역 없음 · 공유 링크엔 없다
test('past uploads: list under the attach area, same in any browser, More, opens a job, hidden when empty and on share links', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t);
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const page = async () => { const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage(); pg.on('pageerror', (e) => errors.push(e.message)); return pg; };
  const rowsOf = (pg) => pg.locator('#pastL .pu-it').evaluateAll((xs) => xs.map((x) => [x.querySelector('.pu-f').textContent, x.querySelector('.pu-s').textContent, x.querySelector('.pu-m').textContent]));
  const look = async () => {
    const pg = await page();
    await pg.goto(`${base}/bulk/?lang=en&corp=th&channel=shopee&check=1`);
    await pg.waitForSelector('#past:not(.hidden) .pu-it');
    return { pg, head: `${await pg.locator('#pastT').textContent()} ${await pg.locator('#pastN').textContent()}`, rows: await rowsOf(pg) };
  };
  const a = await look();
  assert.equal(a.head, 'Past uploads 2');
  assert.deepEqual(a.rows.map((r) => r[0]), ['shopee-mass-update.xlsx', 'Shopee_TH_week48.xlsx'], 'newest first, no Lazada job');
  assert.match(a.rows[0][1], /^Review \d+ \/ \d+$/);
  assert.equal(a.rows[1][1], 'Downloaded');
  assert.match(a.rows[1][2], /^Mina Lee · .+ · 1 row$/);
  assert.equal(await a.pg.locator('#pastMw').isHidden(), true, 'no More for 2 rows');
  const g = await a.pg.evaluate(() => { const d = document.getElementById('drop').getBoundingClientRect(), p = document.getElementById('past').getBoundingClientRect(); return { below: p.top >= d.bottom, full: Math.abs(p.width - d.width) < 2 }; });
  assert.deepEqual(g, { below: true, full: true }, 'full width, under the attach area');
  const b = await look();   // 새 브라우저 (localStorage 비어 있음)
  assert.deepEqual(b.rows, a.rows, 'same list in another browser');
  await b.pg.click('#pastL .pu-it >> nth=0');
  await b.pg.waitForFunction((id) => new URLSearchParams(location.search).get('job') === id, info.job, { timeout: 15000 });
  // 12개: 처음 10개 + More → 12개
  const many = await page();
  const jobs12 = Array.from({ length: 12 }, (_, i) => ({ id: (i + 10).toString(16).padStart(2, '0').repeat(8), file: `Synthetic_${i + 1}.xlsx`, by: '', at: 1765000000000 - i * 3600e3, rows: 3, state: 'got', n: 0, N: 3 }));
  await many.route(/\/api\/v1\/bulk\/jobs\?/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jobs: jobs12, total: 12 }) }));
  await many.goto(`${base}/bulk/?lang=en&corp=th&channel=shopee&check=1`);
  await many.waitForSelector('#past:not(.hidden) .pu-it');
  assert.equal((await rowsOf(many)).length, 10);
  assert.equal(await many.locator('#pastM').textContent(), 'More');
  await many.click('#pastM');
  assert.equal((await rowsOf(many)).length, 12);
  assert.equal(await many.locator('#pastMw').isHidden(), true);
  // 0개: 목록 영역 없음 (첨부만)
  const none = await page();
  await none.route(/\/api\/v1\/bulk\/jobs\?/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jobs: [], total: 0 }) }));
  const asked = none.waitForResponse(/\/api\/v1\/bulk\/jobs\?/);
  await none.goto(`${base}/bulk/?lang=en&corp=th&channel=shopee&check=1`);
  await asked; await none.waitForTimeout(300);
  assert.equal(await none.locator('#past').isHidden(), true);
  assert.equal(await none.locator('#s1.has-past').count(), 0);
  // 공유 링크: 그 작업만
  const s = await page();
  await s.goto(`${base}/bulk/s/${info.token}?lang=en`);
  await s.waitForSelector('#rvGrid, .rv-it, #dkTools', { timeout: 20000 }).catch(() => {});
  assert.equal(await s.locator('#past').isVisible(), false);
  assert.deepEqual(errors, []);
});

// 운영 전체 흐름 테스트 (2026-12-10, 작업 0ac18fe69c317c7b): ① /bulk/ 를 check=1 없이 열어도 새 흐름 ② 공유 링크 Fix 는 틀 안에서, Back 이 틀을 닫는다 ·
//   탭 전체로 연 빌더의 Back 은 리뷰 화면(같은 제품 · 하나씩 보기)으로 ③ 저장 직후 Save 꺼짐 ④ 하나씩 보기도 고친 제품은 「Fixed」
test('full flow 12-10: /bulk/ without check=1 opens Check; share-link Fix opens in a frame and Back closes it; full-tab builder Back returns to the same row; Save off after saving; one by one says Fixed', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_FIX: '1' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [], dialogs = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.fulfill({ status: 404, body: '' }));
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => errors.push(e.message));
  pg.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  // ① 옛 주소 → check=1
  await pg.goto(`${base}/bulk/?country=th&channel=shopee&job=${info.job}&step=review`);
  await pg.waitForURL(/check=1/, { timeout: 15000 });
  assert.ok(new URL(pg.url()).searchParams.get('job') === info.job, 'same job');
  // ④ 고친 제품: 그리드와 하나씩 보기 모두 Fixed (숫자 없이)
  await (await fetch(`${base}/__test/fixed?row=5`)).json();
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=5`);
  const chip = pg.locator('.dk-stt .rv-chip').first();
  await chip.waitFor({ timeout: 20000 });
  await pg.waitForFunction(() => /Fixed/.test((document.querySelector('.dk-stt .rv-chip') || {}).textContent || ''), null, { timeout: 10000 });
  assert.equal((await chip.textContent()).trim(), 'Fixed', 'one by one: Fixed, no "Changes requested · 1"');
  // ② 공유 링크: Fix 는 이 화면 위 틀 → 빌더의 Back to review 가 틀을 닫는다
  await pg.goto(`${base}/bulk/s/${info.token}?lang=en`);
  await pg.waitForFunction(() => !!window.BulkEditor, null, { timeout: 15000 });
  if (await pg.locator('#rvName').waitFor({ timeout: 8000 }).then(() => true, () => false)) { await pg.fill('#rvName', 'Mina Park'); await pg.locator('.rv-modal .xpb button').first().click(); await pg.locator('.rv-modal').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {}); }   // 계정 없는 합성 서버: 이름 한 번
  await pg.waitForTimeout(1500);
  await pg.evaluate((job) => window.BulkEditor.open(`/shopee-lazada-pdp/index.html?fix=${job}&row=5&channel=shopee&lang=en&from=bulk`), info.job);
  const fr = pg.frameLocator('#edFrame');
  await fr.locator('#bulkBackBar .bb-back').waitFor({ timeout: 30000 });
  assert.equal(await pg.locator('#edov').isVisible(), true, 'builder opens in the frame, the share page stays');
  await fr.locator('#bulkBackBar .bb-back').click();
  await pg.waitForFunction(() => document.getElementById('edov').classList.contains('hidden'), null, { timeout: 10000 });
  assert.ok(pg.url().includes(`/bulk/s/${info.token}`), 'still on the share link');
  // 탭 전체로 연 빌더: Back → 연 리뷰 화면 (sessionStorage) 의 같은 제품 · 하나씩 보기. 토큰은 빌더 주소에 실리지 않는다
  await pg.evaluate((tok) => sessionStorage.setItem('clia-fix-back', `/bulk/s/${tok}?lang=en`), info.token);
  const fixUrl = `${base}/shopee-lazada-pdp/index.html?fix=${info.job}&row=5&channel=shopee&lang=en&from=bulk`;
  await pg.goto(fixUrl);
  await pg.locator('#bulkBackBar .bb-back').waitFor({ timeout: 30000 });
  await pg.waitForTimeout(800);
  await pg.click('#bulkBackBar .bb-back');
  await pg.waitForURL(/\/bulk\/s\//, { timeout: 10000 });
  const back = new URL(pg.url());
  assert.deepEqual([back.pathname, back.searchParams.get('view'), back.searchParams.get('row')], [`/bulk/s/${info.token}`, 'one', '5']);
  // 기억한 주소가 없으면 그 작업의 리뷰 화면
  await pg.evaluate(() => sessionStorage.removeItem('clia-fix-back'));
  await pg.goto(fixUrl);
  await pg.locator('#bulkBackBar .bb-back').waitFor({ timeout: 30000 });
  await pg.waitForTimeout(800);
  await pg.click('#bulkBackBar .bb-back');
  await pg.waitForURL(/\/bulk\/\?/, { timeout: 10000 });
  const b2 = new URL(pg.url());
  assert.deepEqual([b2.searchParams.get('job'), b2.searchParams.get('step'), b2.searchParams.get('view'), b2.searchParams.get('row')], [info.job, 'review', 'one', '5']);
  assert.deepEqual(dialogs, [], 'no unsaved-edits question without edits');
  // ③ 저장 직후 Save 꺼짐 (저장은 가로챈다 — 다시 준비는 이 테스트 밖)
  await pg.route(/\/fix\/save$/, async (r) => {
    const v = await (await fetch(`${base}/api/v1/bulk/jobs/${info.job}/fix`)).json();
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
  });
  await pg.goto(fixUrl);
  await pg.locator('#previewFrame h2, #previewFrame p').first().waitFor({ timeout: 30000 });
  await pg.waitForTimeout(1200);
  await pg.locator('#previewFrame h2, #previewFrame p').first().click();
  await pg.keyboard.press('End'); await pg.keyboard.type(' edited');
  await pg.waitForFunction(() => isDirty() && !document.getElementById('bbSave').disabled, null, { timeout: 5000 });
  await pg.click('#bbSave');
  await pg.waitForFunction(() => !isDirty() && document.getElementById('bbSave').disabled && !/Saving/.test(document.getElementById('bbSave').textContent), null, { timeout: 15000 })
    .catch(async (e) => { throw new Error(e.message + ' ' + JSON.stringify(await pg.evaluate(() => ({ dirty: isDirty(), off: document.getElementById('bbSave').disabled, txt: document.getElementById('bbSave').textContent })))); });
  assert.deepEqual(errors, []);
});

// 바뀐 것이 없는 저장 (#408): 빈칸만 더한 설명 글 → 서버가 그대로 두고, 화면도 Fixed 라고 하지 않고 그 제품에 머문다
test('Fix: saving a description that did not really change does not say Fixed and stays on the product', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_FIX: '1' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.fulfill({ status: 404, body: '' }));
  const pg = await ctx.newPage(), errors = [];
  pg.on('pageerror', (e) => errors.push(e.message));
  pg.on('dialog', (d) => d.accept());
  await pg.goto(`${base}/shopee-lazada-pdp/index.html?fix=${info.job}&row=5&channel=shopee&lang=en&from=bulk`);
  await pg.locator('#fxDescT').waitFor({ timeout: 30000 });
  await pg.waitForTimeout(1200);
  await pg.evaluate(() => { window._done = []; const f = window.showDone; window.showDone = (...a) => { window._done.push(a[0]); return f(...a); }; });
  await pg.locator('#fxDescT').focus();
  await pg.keyboard.press('Control+End'); await pg.keyboard.type(' ');
  await pg.waitForFunction(() => !document.getElementById('bbSave').disabled, null, { timeout: 5000 });
  const [res] = await Promise.all([pg.waitForResponse(/\/fix\/save$/), pg.click('#bbSave')]);
  assert.equal((await res.json()).units.find((u) => u.row === 5).state, 'changes');
  await pg.waitForFunction(() => { const b = document.getElementById('bbSave'); return b.disabled && !/Saving/.test(b.textContent); }, null, { timeout: 15000 });
  await pg.waitForTimeout(300);
  assert.deepEqual(await pg.evaluate(() => window._done), [], 'no "Fixed" message');
  assert.equal(new URL(pg.url()).searchParams.get('row'), '5');
  assert.equal(await pg.locator('#fxDescT').evaluate((x) => x.readOnly), false, 'can go on editing');
  if (process.env.SHOT_408) await pg.screenshot({ path: process.env.SHOT_408 });
  assert.deepEqual(errors, []);
});

// Fix 저장 되돌리기 (2026-12-30): 저장한 제품에 「Undo save」 → 저장 전 글로, Fixed 에서 수정 요청으로. 그 뒤 다른 사람이 고쳤으면 막고 알린다
test('Fix: Undo save brings back the text before the save; a later change by someone else blocks it', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_FIX: '1' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: process.env.SHOT_UNDO ? 2 : 1 });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.fulfill({ status: 404, body: '' }));
  const pg = await ctx.newPage(), errors = [], asked = [];
  pg.on('pageerror', (e) => errors.push(e.message)); pg.on('dialog', (d) => { asked.push(d.message()); d.accept(); });
  const url = `${base}/shopee-lazada-pdp/index.html?fix=${info.job}&row=5&channel=shopee&lang=en&from=bulk`, unit = async () => (await (await fetch(`${base}/api/v1/bulk/jobs/${info.job}/fix`)).json()).units.find((u) => u.row === 5);
  const opened = async () => { await pg.goto(url); await pg.locator('#fxDescT').waitFor({ timeout: 30000 }); await pg.waitForTimeout(1000); };
  const add = async (x) => { await pg.locator('#fxDescT').focus(); await pg.keyboard.press('Control+End'); await pg.keyboard.type(x); await Promise.all([pg.waitForResponse(/\/fix\/save$/), pg.click('#bbSave')]); for (let i = 0; i < 100 && (await unit()).state === 'fixing'; i++) await pg.waitForTimeout(100); };
  await opened(); assert.equal(await pg.locator('#fxUndo').isVisible(), false, 'nothing saved yet');
  const was = await pg.inputValue('#fxDescT');
  await add(' extra words'); assert.equal((await unit()).state, 'fixed');
  await opened(); assert.equal(await pg.inputValue('#fxDescT'), was + ' extra words'); await pg.locator('#fxUndo').waitFor({ state: 'visible' });
  if (process.env.SHOT_UNDO) await pg.screenshot({ path: `${process.env.SHOT_UNDO}-1.png` });
  asked.length = 0; await pg.click('#fxUndo');
  await pg.waitForFunction((x) => document.getElementById('fxDescT').value === x, was, { timeout: 15000 });
  await pg.waitForFunction(() => document.getElementById('fxUndo').hidden, null, { timeout: 5000 });
  if (process.env.SHOT_UNDO) await pg.screenshot({ path: `${process.env.SHOT_UNDO}-2.png` });
  assert.deepEqual(asked, ['Undo the last save? The PDP and description text go back to how they were before it.'], 'one question');
  assert.equal((await unit()).state, 'changes'); assert.equal(await pg.locator('#bbSave').isDisabled(), true, 'nothing to save after Undo');
  // 다른 사람이 그 뒤 저장 → 막고, 그 사람 것은 그대로
  await add(' mine'); await opened();
  await fetch(`${base}/api/v1/bulk/jobs/${info.job}/fix/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ row: 5, desc: 'Someone else', by: 'Mina' }) });
  for (let i = 0; i < 100 && (await unit()).state === 'fixing'; i++) await pg.waitForTimeout(100);
  await pg.click('#fxUndo'); await pg.getByText('Someone else changed this product after that save, so it was not undone.').waitFor({ timeout: 10000 });
  if (process.env.SHOT_UNDO) await pg.screenshot({ path: `${process.env.SHOT_UNDO}-3.png` });
  await opened(); assert.equal(await pg.inputValue('#fxDescT'), 'Someone else');
  assert.deepEqual(errors, []);
});

// 운영 확인 (2026-12-10, 34ea345): ① /bulk/ 직접 진입 = 로그인한 계정의 법인 나라로 (허브와 같은 주소) · 모르면 허브로 · 서버는 나라 없는 Check 업로드를 400
//   ② Fix 저장 뒤 다시 준비 중이면 그 카드에 「다시 준비 중」 덮개(하나씩 보기) · 그리드 칸 표시, 끝나면 새로고침 없이 새 그림으로
test('direct /bulk/ takes the country from the account (or goes to the hub); a product prepared again after Fix shows the loading cover and swaps to the new images by itself', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_FIX: '1', FIXTURE_AUTH: '1', FIXTURE_FIX_DELAY: '6000' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('chromium not available: ' + e.message); return; }
  t.after(() => browser.close());
  const errors = [];
  const as = async (who) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.fulfill({ status: 404, body: '' }));
    if (who) { const s = await (await fetch(`${base}/__test/session?who=${who}`)).json(); await ctx.addCookies([{ name: s.cookie, value: s.value, url: base }]); }
    const pg = await ctx.newPage(); pg.on('pageerror', (e) => errors.push(e.message)); return pg;
  };
  // ① 에디터 (HSAD, 담당 법인 th): 허브와 같은 주소로 — corp=th · check=1
  const ed = await as('maker');
  await ed.goto(`${base}/bulk/`);
  await ed.waitForURL(/corp=th/, { timeout: 15000 });
  const u = new URL(ed.url());
  assert.deepEqual([u.searchParams.get('check'), u.searchParams.get('corp'), u.searchParams.get('lang')], ['1', 'th', 'en']);
  await ed.goto(`${base}/bulk/?check=1&lang=th`);   // 운영에서 본 주소 (나라 없음)
  await ed.waitForURL(/corp=th/, { timeout: 15000 });
  assert.equal(new URL(ed.url()).searchParams.get('lang'), 'th', 'keeps the language');
  // 담당 법인이 없는 계정 · 로그인 안 함 → 허브 (조용히 0개 매칭하지 않는다)
  const admin = await as('admin');
  await admin.goto(`${base}/bulk/?check=1`);
  await admin.waitForURL(/\/clia\//, { timeout: 15000 });
  // 작업 주소는 나라 없이도 그대로 (메일 · 공유에서 여는 작업 화면)
  await ed.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await ed.waitForTimeout(1500);
  assert.ok(new URL(ed.url()).searchParams.get('job') === info.job && !new URL(ed.url()).searchParams.get('corp'), 'job address untouched');
  // 서버: 나라 없는 Check 업로드는 400 country_required
  const r = await ed.evaluate(async () => { const x = await fetch('/api/v1/bulk/upload?name=a.xlsx&check=1&async=1', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array([1, 2]) }); return [x.status, (await x.json().catch(() => ({}))).code || '']; });
  assert.equal(r[0], 400);
  // ② 수정 요청 row 5 → Fix 저장 (다시 준비 6초) → 하나씩 보기 · 그리드
  const save = () => ed.evaluate(async (job) => (await fetch(`/api/v1/bulk/jobs/${job}/fix/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ row: 5, html: '<div class="lg-container"><section><h2>Fixed</h2></section></div>', by: 'Mina Park' }) })).status, info.job);
  await ed.goto(`${base}/bulk/s/${info.token}?lang=en&view=one&row=5`);
  const on = ed.locator('.dk-card.dk-on');
  await on.locator('.dk-si img').first().waitFor({ timeout: 20000 });
  const first = await on.locator('.dk-si img').first().getAttribute('src');
  await ed.waitForFunction(() => !!window.BulkEditor, null, { timeout: 15000 });
  await ed.evaluate((job) => window.BulkEditor.open(`/shopee-lazada-pdp/index.html?fix=${job}&row=5&channel=shopee&lang=en&from=bulk`), info.job);
  await ed.frameLocator('#edFrame').locator('#bulkBackBar .bb-back').waitFor({ timeout: 30000 });
  assert.equal(await save(), 200);
  await ed.frameLocator('#edFrame').locator('#bulkBackBar .bb-back').click();
  await ed.waitForFunction(() => { const c = document.querySelector('.dk-card.dk-on'); return c && c.classList.contains('dk-rd') && c.querySelector('.dk-ov'); }, null, { timeout: 8000 });
  assert.match(await on.locator('.dk-ov').textContent(), /Preparing again/, 'loading cover while it is prepared again');
  await ed.waitForFunction((src) => { const c = document.querySelector('.dk-card.dk-on'), im = c && c.querySelector('.dk-si img'); return im && im.getAttribute('src') !== src && /FIXED-/.test(im.getAttribute('src')) && !c.classList.contains('dk-rd'); }, first, { timeout: 25000 });
  assert.equal((await ed.locator('.dk-stt .rv-chip').first().textContent()).trim(), 'Fixed', 'new images, no reload');
  // 그리드 (승인자 화면): 다시 준비 중 칸 = gd-busy + 「다시 준비 중」, 끝나면 새 그림
  const rv = await as('reviewer');
  await rv.goto(`${base}/bulk/s/${info.token}?lang=en`);
  const tile = rv.locator('.gd-it').filter({ hasText: 'FV1450S2B' }).first();
  await tile.waitFor({ timeout: 20000 });
  assert.equal(await save(), 200);
  await rv.waitForFunction(() => [...document.querySelectorAll('.gd-it')].some((t) => /FV1450S2B/.test(t.textContent) && t.classList.contains('gd-busy')), null, { timeout: 10000 });
  assert.match(await tile.textContent(), /Preparing again/);
  await rv.waitForFunction(() => [...document.querySelectorAll('.gd-it')].some((t) => /FV1450S2B/.test(t.textContent) && !t.classList.contains('gd-busy') && /FIXED-2/.test([...t.querySelectorAll('img')].map((i) => i.getAttribute('src') || '').join(' '))), null, { timeout: 25000 })
    .catch(async (e) => { throw new Error(e.message + ' ' + await tile.evaluate((t) => t.className + ' | ' + [...t.querySelectorAll('img')].map((i) => i.getAttribute('src')).join(' '))); });
  assert.deepEqual(errors, []);
});
