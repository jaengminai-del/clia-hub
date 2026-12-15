// 역할에 없는 버튼은 안 보인다 — PDP Clinic · Review 페이지 (2026-12-10).
//   PDP Clinic: bulk.run 이 없는 계정(manager · viewer)은 보기만 — Fix · 카드 체크 · 판정 줄 · 제외 · 엑셀 올리기 · 기준 바꾸기 없음, 끌어다 놓아도 올라가지 않는다.
//     「Manage Excel」 은 열린다 (숫자 · 업로드 기록 · 받기는 archive.read). 403 은 「forbidden」 이 아니라 사람 말.
//   Review: 승인 권한이 없으면 고르기 · 전체 선택 · 의견 칸 없음, 준비 권한이 없으면 준비를 시작하지 않는다. manager 는 승인에 쓰는 것을 다 가진다.
//   진짜 server.js(계정 꺼짐) + /api/v1/auth/me 만 바꿔 끼운다 (tests/fixtures/role-ui.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const { pw, start, shown } = require('./fixtures/role-ui.cjs');

const WRITE = ['#fix', '.cd .ck', '#xup', '#ups button[data-pin]', '#xlMain', '#skUp', '#skips button[data-inc]', '#vw .vbar', '#vwL select[data-x]', '#vwL .xr button[data-inc]'];

test('PDP Clinic: view-only without bulk.run', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  const { open } = await start(t);
  const clinic = async (role) => {
    const calls = [];
    const routes = [
      [/\/api\/v1\/archive\/list\?.*ids=1/, (r) => r.fulfill({ json: { ids: ['111'] } })],
      [/\/api\/v1\/archive\/clinic$/, (r) => { calls.push('clinic'); r.fulfill({ status: 403, json: { error: 'forbidden', code: 'forbidden' } }); }],
      [/\/api\/v1\/archive\/upload/, (r) => { calls.push('upload'); r.fulfill({ status: 403, json: { error: 'forbidden', code: 'forbidden' } }); }],
    ];
    const { ctx, p } = await open(role, '/archive/?lang=en&country=th&market=shopee', { routes });
    await p.waitForFunction(() => /\d/.test(document.getElementById('fix').textContent), null, { timeout: 30000 });
    await p.waitForTimeout(300);
    // 목록 · 한 장 보기 · Excel 관리에 실제로 그려지는 모양을 넣어 그 버튼의 규칙을 본다
    await p.evaluate(() => {
      document.getElementById('lst').insertAdjacentHTML('beforeend', '<div class="cd" data-pid="zz"><input class="ck" type="checkbox"></div>');
      document.getElementById('ups').insertAdjacentHTML('beforeend', '<button type="button" class="pin" data-pin="x">Use as main</button><a id="dlT" href="#">Download</a>');
      document.getElementById('histH').insertAdjacentHTML('beforeend', '<span class="xm" id="xlMain"><button type="button" data-pin="">Use latest</button></span>');
      document.getElementById('skips').insertAdjacentHTML('beforeend', '<button type="button" class="pin" data-inc="1">Include</button>');
      document.getElementById('vwL').insertAdjacentHTML('beforeend', '<select data-x></select><span class="xr"><button type="button" data-inc>Include</button></span><button type="button" data-h="1" id="histT">History</button>');
    });
    const vis = {}; for (const s of WRITE) vis[s] = await shown(p, s);
    return { ctx, p, calls, vis, ro: await p.evaluate(() => document.body.classList.contains('no-run')) };
  };
  const drop = (p) => p.evaluate(() => {
    const dt = new DataTransfer(); dt.items.add(new File(['x'], 'a.xlsx'));
    window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }));
    const over = !document.getElementById('dropV').hidden;
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    return over;
  });

  for (const role of ['manager', 'viewer']) {
    const { ctx, p, calls, vis, ro } = await clinic(role);
    assert.equal(ro, true, role);
    for (const s of WRITE) assert.equal(vis[s], false, `${role}: ${s} hidden`);
    // 읽기는 그대로: Manage Excel 이 열리고 숫자 · 기록 · 받기 · History 는 보인다
    assert.equal(await p.locator('#xlBtn').isVisible(), true, role + ': Manage Excel opens read-only');
    await p.locator('#xlBtn').click();
    assert.equal(await p.locator('#xl').isVisible(), true);
    assert.equal(await p.locator('#xlSt').isVisible(), true, role + ': stats');
    await p.waitForTimeout(300);
    await p.evaluate(() => document.getElementById('ups').insertAdjacentHTML('beforeend', '<a id="dlT2" href="#">Download</a><button type="button" class="pin" id="pinT2" data-pin="x">Use as main</button>'));
    assert.equal(await p.locator('#dlT2').isVisible(), true, role + ': download link');
    assert.equal(await p.locator('#pinT2').isVisible(), false, role + ': no Use as main');
    assert.equal(await p.locator('#up').isVisible(), false, role + ': no upload button');
    assert.equal(await p.locator('#skBtn').isVisible(), false, role + ': no exclude-by-Excel');
    await p.locator('#xlX').click();
    assert.equal(await shown(p, '#histT'), true, role + ': History stays');
    assert.equal(await drop(p), false, role + ': no drop overlay');
    await p.waitForTimeout(300);
    assert.deepEqual(calls, [], role + ': a dropped file is not uploaded, Fix is not called');
    await ctx.close();
  }
  for (const role of ['editor', 'admin', null]) {
    const name = role || 'accounts off';
    const { ctx, p, calls, vis, ro } = await clinic(role);
    assert.equal(ro, false, name);
    for (const s of WRITE) assert.equal(vis[s], true, `${name}: ${s} shown`);
    assert.equal(await drop(p), true, name + ': drop overlay as before');
    await p.waitForFunction(() => document.getElementById('dropV').hidden);
    if (role === 'editor') {
      // 그래도 403 이 오면 (예: 다른 법인) 「forbidden」 이 아니라 사람 말
      await p.waitForTimeout(500);
      const said = new Promise((ok) => p.once('dialog', async (d) => { const m = d.message(); await d.dismiss(); ok(m); }));
      await p.locator('#fix').click();
      assert.equal(await said, 'No access to this page');
      assert.ok(calls.includes('clinic'));
    }
    await ctx.close();
  }
  // 다섯 언어
  for (const [lang, text] of [['th', 'ไม่มีสิทธิ์เข้าหน้านี้'], ['ko', '이 화면을 볼 권한이 없어요'], ['de', 'Kein Zugriff auf diese Seite'], ['ar', 'لا يمكنك الوصول إلى هذه الصفحة']]) {
    const routes = [[/\/api\/v1\/archive\/list\?.*ids=1/, (r) => r.fulfill({ json: { ids: ['111'] } })], [/\/api\/v1\/archive\/clinic$/, (r) => r.fulfill({ status: 403, json: { error: 'forbidden', code: 'forbidden' } })]];
    const { ctx, p } = await open('editor', `/archive/?lang=${lang}&country=th&market=shopee`, { routes });
    await p.waitForFunction(() => !document.getElementById('fix').disabled, null, { timeout: 30000 });
    const said = new Promise((ok) => p.once('dialog', async (d) => { const m = d.message(); await d.dismiss(); ok(m); }));
    await p.locator('#fix').click();
    assert.equal(await said, text, lang);
    await ctx.close();
  }
});

test('Review page: select · comment only with review.approve, no prepare call without review.prepare', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const { open } = await start(t);
  const DECIDE = ['#rows input[type=checkbox]', '.cck', '.selall', '#selbar', '#cmt', '.it .x', '#bOk', '#bRej'];
  const PREP = ['#banner button', '#cropBtn', '#prepBox button'];
  const page = async (role) => {
    const { ctx, p } = await open(role, '/review/?lang=en&corp=th');
    await p.waitForFunction(() => typeof renderList === 'function' && typeof NOPREP !== 'undefined', null, { timeout: 30000 });
    await p.waitForTimeout(400);
    await p.evaluate(() => {
      document.getElementById('rows').insertAdjacentHTML('beforeend', '<tr><td><input type="checkbox"></td></tr>');
      document.getElementById('cards').insertAdjacentHTML('beforeend', '<div class="cimg"><label class="cck"><input type="checkbox"></label></div>');
      document.getElementById('ckl').insertAdjacentHTML('beforeend', '<div class="it"><span class="x"><button>!</button></span></div>');
      document.getElementById('prepBox').insertAdjacentHTML('beforeend', '<button class="btn pri">Retry</button>');
      document.getElementById('selbar').classList.add('on');
    });
    const vis = {}; for (const s of [...DECIDE, ...PREP, '.who']) vis[s] = await shown(p, s);
    const noprep = await p.evaluate(() => NOPREP);
    await ctx.close();
    return { vis, noprep };
  };
  const all = (vis, list, want, who) => { for (const s of list) assert.equal(vis[s], want, `${who}: ${s} ${want ? 'shown' : 'hidden'}`); };
  { const { vis, noprep } = await page('manager'); all(vis, DECIDE, true, 'manager'); all(vis, PREP, false, 'manager'); assert.equal(vis['.who'], true); assert.equal(noprep, true); }
  { const { vis, noprep } = await page('editor'); all(vis, DECIDE, false, 'editor'); all(vis, PREP, true, 'editor'); assert.equal(vis['.who'], true, 'editor: name is used by crop'); assert.equal(noprep, false); }
  { const { vis, noprep } = await page('viewer'); all(vis, DECIDE, false, 'viewer'); all(vis, PREP, false, 'viewer'); assert.equal(vis['.who'], false); assert.equal(noprep, true); }
  for (const role of ['admin', null]) { const { vis, noprep } = await page(role); all(vis, [...DECIDE, ...PREP, '.who'], true, role || 'accounts off'); assert.equal(noprep, false); }

  // 준비 권한이 없는 계정이 준비 안 된 제품을 열어도 /prepare 를 부르지 않고 「Not prepared」
  for (const [role, want] of [['manager', 0], ['editor', 3]]) {   // 채널마다 한 번 — Shopee · Lazada · TikTok (2026-12-15)
    let n = 0;
    const routes = [
      [/\/api\/v1\/review\/item\/[^/]+\/prepare$/, (r) => { n++; r.fulfill({ status: role === 'manager' ? 403 : 200, json: role === 'manager' ? { error: 'forbidden', code: 'forbidden' } : { ok: true } }); }],
      [/\/api\/v1\/review\/item\/[^/?]+\?/, (r) => r.fulfill({ json: { state: 'none', product: { model: 'X1', title: 'X', url: 'https://www.lg.com/th/x/x1/' }, approval: null, gate: false } })],
    ];
    const { ctx, p } = await open(role, '/review/?lang=en&corp=th', { routes });
    await p.waitForFunction(() => typeof openCmp === 'function' && typeof NOPREP !== 'undefined', null, { timeout: 30000 });
    const opened = await p.evaluate(async () => { try { C = { p: { slug: 'x1', prep: { shopee: {}, lazada: {} } }, ch: 'shopee', st: {}, err: {}, d: {}, seen: new Set(), flags: new Set() }; await fetchItems(true); return document.getElementById('prepBox').innerText; } catch (e) { return 'ERR ' + e.message; } });
    assert.equal(n, want, `${role}: prepare calls`);
    if (role === 'manager') { assert.doesNotMatch(opened, /403|forbidden|Preparing/i); }
    await ctx.close();
  }
});
