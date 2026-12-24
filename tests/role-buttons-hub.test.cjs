// 역할에 없는 버튼은 안 보인다 — 허브 · 빌더 (2026-12-10 장혁님: "쓸 수 없는 버튼은 어디에도 보이면 안 된다").
//   manager · viewer: 제품 지우기 · 최근 삭제 탭(되돌리기) · 크롤 칸 · 빌더 타일 없음, GEO 만들기를 부르지 않음. editor · admin · 계정 꺼짐: 지금 그대로.
//   진짜 server.js(계정 꺼짐) + /api/v1/auth/me 만 역할별로 바꿔 끼운다 (tests/fixtures/role-ui.cjs). 실제 크롤 · 메일 없음.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pw, start } = require('./fixtures/role-ui.cjs');
const ROOT = path.join(__dirname, '..');

const PROD = { slug: 'oled65c5psa', url: 'https://www.lg.com/th/tvs/oled-tvs/oled65c5psa/', model: 'OLED65C5PSA', title: 'LG OLED evo C5', country: 'th', crawled_at: 1765000000 };
const GONE = { slug: 'gone1', stamp: 's1', model: 'GONE1', label: 'GONE1', title: 'Gone', url: 'https://www.lg.com/th/x/gone1/', country: 'th', deleted_at: 1765000000 };

test('hub: delete · trash · crawl · builder tiles follow the role', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  const { open } = await start(t);
  const hub = async (role) => {
    const calls = [];
    const routes = [
      [/\/api\/v1\/products$/, (r) => r.fulfill({ json: { products: [PROD] } })],
      [/\/api\/v1\/products-trash$/, (r) => r.fulfill({ json: { items: [GONE] } })],
      [/\/api\/v1\/products\/[^/]+\/geo$/, (r) => { calls.push('geo'); r.fulfill({ status: 403, json: { error: 'forbidden', code: 'forbidden' } }); }],
      [/\/api\/v1\/crawl$/, (r) => { calls.push('crawl'); r.fulfill({ status: 403, json: { error: 'forbidden', code: 'forbidden' } }); }],
      [/\/api\/v1\/products-trash\/restore$/, (r) => { calls.push('restore'); r.fulfill({ status: 403, json: { error: 'forbidden', code: 'forbidden' } }); }],
    ];
    const init = () => { sessionStorage.setItem('clia_corp', 'th'); sessionStorage.setItem('clia_user', 'Role Test'); };   // 계정 꺼짐 = 시연 로그인 · 관리자(모든 법인)도 태국으로
    const { ctx, p } = await open(role, '/clia/', { routes, init });
    await p.waitForFunction(() => document.getElementById('loginView').classList.contains('hidden') && document.querySelector('#pl tr .lt-act') && document.querySelector('#viewTabs [data-tab]'), null, { timeout: 30000 });
    await p.waitForFunction(() => typeof TRASH !== 'undefined' && TRASH.length === 1);
    const tabs = () => p.evaluate(() => [...document.querySelectorAll('#viewTabs [data-tab]')].map((b) => b.dataset.tab));
    const out = { cls: await p.evaluate(() => document.body.className), del: await p.locator('.lt-act .del-btn').first().isVisible(), crawlRow: await p.locator('.crawl-url-row').isVisible(), tabs: await tabs() };
    // 최근 삭제 탭 (되돌리기)
    await p.evaluate(() => { curView = 'trash'; renderList(); });
    out.trashView = await p.evaluate(() => curView);
    out.restore = await p.locator('tr.lt-trash .del-btn').count() ? await p.locator('tr.lt-trash .del-btn').first().isVisible() : false;
    await p.evaluate(() => { curView = 'all'; renderList(); });
    // 제품 상세: 빌더 타일 · GEO 만들기
    await p.evaluate(() => { const x = fltCorpRows()[0]; x._lazy = false; x.crawled = true; sel(x.id); });
    await p.waitForSelector('#rp .dp-meta');
    await p.waitForTimeout(400);
    out.tiles = await p.locator('.ch-main-row .ch-btn.ch-main').count() ? await p.locator('.ch-main-row .ch-btn.ch-main').first().isVisible() : false;
    out.geoErr = await p.locator('.geo-gen').count() ? await p.locator('.geo-gen').first().isVisible() : false;
    out.geoBtn = await p.locator('.geo-gen button').count();
    await p.evaluate(() => openChannel('shopee', fltCorpRows()[0].id));
    out.builderOpen = await p.evaluate(() => document.getElementById('chbOverlay').classList.contains('show'));
    await p.evaluate(() => { const o = document.getElementById('chbOverlay'); if (o) o.classList.remove('show'); });
    // 크롤 전 제품 화면의 크롤 버튼
    await p.evaluate(() => showPending(fltCorpRows()[0]));
    out.pendBtn = await p.locator('.crawl-box .crawl-btn').isVisible();
    out.calls = calls.slice();
    return { ctx, p, out, calls };
  };

  for (const role of ['manager', 'viewer']) {
    const { ctx, p, out, calls } = await hub(role);
    assert.match(out.cls, /\bno-crawl\b/, role); assert.match(out.cls, /\bno-build\b/, role);
    assert.equal(out.del, false, role + ': no Delete crawled data');
    assert.equal(out.crawlRow, false, role + ': no URL crawl row');
    assert.deepEqual(out.tabs.includes('trash'), false, role + ': no Recently deleted tab');
    assert.equal(out.trashView, 'all', role + ': cannot land on the trash tab');
    assert.equal(out.restore, false, role + ': no restore');
    assert.equal(out.tiles, false, role + ': no builder tiles');
    assert.equal(out.geoErr, false, role + ': no GEO generate error / spinner');
    assert.equal(out.builderOpen, false, role + ': openChannel does nothing');
    assert.equal(out.pendBtn, false, role + ': no crawl button');
    assert.deepEqual(out.calls, [], role + ': no geo · crawl call fired');
    // 코드로 불러도 서버를 부르지 않는다
    await p.evaluate(() => restoreDeleted('gone1', 's1'));
    await p.evaluate(() => { document.getElementById('newCrawlUrl').value = 'https://www.lg.com/th/x/'; return crawlNewUrl(); });
    assert.deepEqual(calls, [], role + ': guarded functions fire nothing');
    await ctx.close();
  }

  for (const role of ['editor', 'admin', null]) {
    const name = role || 'accounts off';
    const { ctx, p, out, calls } = await hub(role);
    assert.doesNotMatch(out.cls, /\bno-(crawl|build)\b/, name);
    assert.equal(out.del, true, name + ': Delete crawled data');
    assert.equal(out.crawlRow, true, name + ': URL crawl row');
    assert.equal(out.tabs.includes('trash'), true, name + ': Recently deleted tab');
    assert.equal(out.trashView, 'trash', name);
    assert.equal(out.restore, true, name + ': restore');
    assert.equal(out.tiles, true, name + ': builder tiles');
    assert.equal(out.builderOpen, true, name + ': builder opens');
    assert.equal(out.pendBtn, true, name + ': crawl button');
    assert.equal(out.calls.includes('geo'), false, name + ': choosing a product does not call GEO (2026-12-24)');
    assert.equal(out.geoBtn, 1, name + ': GEO is made with the button');
    if (role === 'editor') {
      // 그래도 403 이 오면 (예: 다른 법인) 사람 말로 — 「HTTP 403」 · 「Crawl failed」 가 아니다
      await p.evaluate(() => crawlerRun('https://www.lg.com/th/x/').catch((e) => showCrawlError(e, '')));
      const card = await p.locator('.cerr-card').innerText();
      assert.match(card, /No access to this page/); assert.doesNotMatch(card, /403|forbidden|Crawl failed|not an LG/i);
      await p.evaluate(() => document.querySelectorAll('.cerr-ov').forEach((x) => x.remove()));
      await p.evaluate(() => restoreDeleted('gone1', 's1'));
      const toast = await p.evaluate(() => document.body.innerText);
      assert.match(toast, /No access to this page/); assert.doesNotMatch(toast, /HTTP 403/);
      assert.ok(calls.includes('restore'));
    }
    await ctx.close();
  }
});

test('builder opened directly: no build → the "no access" screen, Fix mode and other roles untouched', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const { open } = await start(t);
  const went = async (role, url, mode) => {
    const seen = [];
    const { ctx, p } = await open(role, url, { mode, routes: [[/\/auth\/\?denied=/, (r) => { seen.push(r.request().url()); r.fulfill({ contentType: 'text/html', body: '<title>denied</title>' }); }]] });
    await p.waitForFunction(() => typeof analyzePDP === 'function' || /\/auth\//.test(location.pathname), null, { timeout: 30000 });
    await p.waitForTimeout(700);
    const res = { denied: seen[0] || '', noRun: await p.evaluate(() => document.documentElement.classList.contains('no-run')).catch(() => false) };
    await ctx.close();
    return res;
  };
  const B = '/shopee-lazada-pdp/index.html?channel=shopee&lang=en';
  for (const role of ['manager', 'viewer']) {
    const r = await went(role, B);
    assert.match(r.denied, /\/auth\/\?denied=forbidden&from=%2Fshopee-lazada-pdp%2Findex\.html/, role + ' goes to the no-access view');
    assert.equal((await went(role, B + '&fix=0123456789abcdef')).denied, '', role + ': Fix mode is not redirected');
    const soft = await went(role, B, 'soft');
    assert.equal(soft.denied, '', role + ': only when the server really blocks (AUTH_MODE=on)');
    assert.equal(soft.noRun, true, role + ': Bulk Excel button hidden (no bulk.run)');
  }
  for (const role of ['editor', 'admin', null]) {
    const r = await went(role, B);
    assert.equal(r.denied, '', (role || 'accounts off') + ' stays in the builder');
    assert.equal(r.noRun, false, (role || 'accounts off') + ': Bulk Excel button as before');
  }
  // 다른 빌더 두 곳도 같은 문지기 · 빌더의 Bulk Excel 은 허브와 같은 새 흐름(check=1)
  const guard = /indexOf\('build'\)<0\)\{?location\.replace\('\/auth\/\?denied=forbidden&from='/;
  for (const f of ['shopee-lazada-pdp/index.html', 'amazon-aplus/index-test3.html', 'ebay-listing/index.html']) assert.match(fs.readFileSync(path.join(ROOT, f), 'utf8'), guard, f);
  const sl = fs.readFileSync(path.join(ROOT, 'shopee-lazada-pdp/index.html'), 'utf8');
  assert.match(sl, /corp: bulkCorp\(\), check: '1' \}\)/);
  assert.match(sl, /\.no-run #btnBulk\{display:none!important\}/);
});
