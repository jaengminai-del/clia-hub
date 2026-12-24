// 통합 벌크 업로드 화면 (2026-12-23, bulk-uni.js · bulk-check.js · bulk-review.js): 합성 작업 서버(tests/fixtures/bulk-group-server.cjs) + 크로미움. 운영 데이터 · 버킷 없음
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
let pw = null;
try { pw = require('playwright'); } catch (_) {}
const opt = { skip: !pw && 'playwright not installed', timeout: 90000 };

async function setup(t, env = {}) {
  const info = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-group-server.cjs')], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...env } });
    t.after(() => child.kill('SIGTERM'));
    let buf = ''; child.stdout.on('data', (d) => { buf += d; const l = buf.split('\n').find((x) => x.startsWith('{"port"')); if (l) resolve(JSON.parse(l)); });
    child.on('exit', (c) => reject(new Error('fixture server exited ' + c)));
  });
  const browser = await pw.chromium.launch().catch(() => pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }));
  t.after(() => browser.close());
  const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })).newPage(), errors = [];
  pg.setDefaultTimeout(10000); pg.on('pageerror', (e) => errors.push(e.message));
  const base = `http://127.0.0.1:${info.port}`;
  const state = async () => Object.fromEntries((await (await fetch(`${base}/api/v1/bulk/jobs/${info.group}`)).json()).items.map((x) => [`${x.model}/${x.channel}`, x.check || '']));
  const until = async (k, v) => { for (let i = 0; i < 60; i++) { if ((await state())[k] === v) return; await new Promise((r) => setTimeout(r, 100)); } assert.equal((await state())[k], v, k); };
  // 승인 체크리스트가 뜨면 모두 체크하고 확인 (없으면 지나간다)
  const checklist = async () => { for (let i = 0; i < 4; i++) { await pg.waitForTimeout(350); const m = pg.locator('.rv-modal').first(); if (!(await m.count())) return; for (const c of await m.locator('input[type=checkbox]').all()) await c.check(); await m.locator('.primary, .pri').first().click(); } };
  const list = async () => { await pg.goto(`${base}/bulk/?check=1&lang=en&corp=th&channel=all&job=${info.group}&step=review`); await pg.waitForSelector('#rv .rv-it'); };
  const tile = (m) => pg.locator('.rv-it', { hasText: m });
  const open = async (m) => { await tile(m).locator('.gd-pdp').click(); await pg.waitForSelector('#uAp:not([hidden])'); await pg.waitForFunction((x) => document.getElementById('dkCap').textContent.includes(x), m); await pg.waitForFunction(() => !document.querySelector('.dk-bar [data-a="ok"]').disabled); };
  return { info, browser, pg, errors, base, state, until, checklist, list, tile, open, ok: pg.locator('.dk-bar [data-a="ok"]') };
}
// 올리기 · 준비는 가짜로 (엑셀 매칭 · 크롤 없음): 파일 이름으로 마켓플레이스를 정하고, 준비는 이미 있는 합성 작업을 돌려준다
const FILES = { shopee: ['oled65c4psa', '75qned86tsa', 'none'], lazada: ['oled65c4psa', '27gr95qe'], tiktok: ['oled65c4psa'] };
async function mock(pg, jobs, builds) {
  const ups = {}; let n = 0;
  const doc = (id) => { const { ch, name } = ups[id], p = FILES[ch]; return { id, fileName: name, channel: ch, looksLikeMarket: true, sheet: 'xl/worksheets/sheet1.xml', cols: { desc: 1 },
    products: Object.fromEntries(p.filter((s) => s !== 'none').map((s) => [s, { slug: s, model: s.toUpperCase(), country: 'th', url: `https://www.lg.com/th/${s}/` }])),
    rows: p.map((s, i) => ({ row: i + 2, name: s, sku: s.toUpperCase(), candidates: s === 'none' ? [] : [s] })) }; };
  await pg.route('**/api/v1/bulk/upload**', (r) => {
    const u = new URL(r.request().url()), m = /upload\/([0-9a-f]{16})/.exec(u.pathname);
    if (m) return r.fulfill(ups[m[1]] ? { json: doc(m[1]) } : { status: 404, json: { error: 'gone' } });
    const name = u.searchParams.get('name'), id = String(++n).padStart(16, 'a'); ups[id] = { name, ch: Object.keys(FILES).find((c) => name.startsWith(c)) };
    return r.fulfill({ json: doc(id) });
  });
  await pg.route('**/api/v1/bulk/estimate**', (r) => r.fulfill({ json: { long: false, sec: 60 } }));
  await pg.route('**/api/v1/bulk/build', (r) => { const b = r.request().postDataJSON(); builds.push([b.channel, b.items.length]); return r.fulfill({ json: { id: jobs[b.channel], channel: b.channel, items: [], check: {}, status: 'running' } }); });
}
const file = (name) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
const pick = async (pg, ch, ...names) => { const [c] = await Promise.all([pg.waitForEvent('filechooser'), pg.click(`[data-pick="${ch}"]`)]); await c.setFiles(names.map(file)); };

test('attach: several files at once land in their own marketplace, totals count a shared product once, a refresh keeps them, one group is made', opt, async (t) => {
  const { info, pg, errors, base } = await setup(t, { FIXTURE_NOGROUP: '1' }), builds = [];
  await mock(pg, info.jobs, builds);
  await pg.goto(`${base}/bulk/?check=1&lang=en&corp=th&channel=all`); await pg.waitForSelector('.u-slots');
  assert.equal(await pg.locator('[data-pick]').count(), 3);
  assert.equal(await pg.locator('.u-sum').count(), 0, 'no totals before the files are read');
  await pick(pg, 'shopee', 'lazada-a.xlsx', 'shopee-a.xlsx');   // 순서가 바뀐 채로
  await pg.waitForSelector('.u-sum');
  assert.match(await pg.locator('[data-slot="shopee"]').innerText(), /shopee-a\.xlsx[\s\S]*3 rows · 2 products matched/);
  assert.match(await pg.locator('[data-slot="lazada"]').innerText(), /lazada-a\.xlsx/);
  assert.deepEqual(await pg.locator('.u-sum b').allTextContents(), ['3', '4', '1']);
  assert.match(await pg.locator('.u-uns').innerText(), /Shopee\s+1 not matched/);
  await pick(pg, 'tiktok', 'shopee-b.xlsx');
  await pg.waitForSelector('[data-slot="tiktok"] .u-err');
  assert.match(await pg.locator('[data-slot="tiktok"] .u-err').innerText(), /This is a Shopee file — This upload is for TikTok Shop\./);
  await pg.click('[data-off="tiktok"]');
  await pg.reload(); await pg.waitForSelector('#uGo');
  assert.deepEqual(await pg.locator('.u-sum b').allTextContents(), ['3', '4', '1']);
  // 시작하지 못하면 파일이 그대로인 이 화면으로 돌아와 이유를 보인다
  await pg.route('**/api/v1/bulk/groups', (r) => r.fulfill({ status: 500, json: { error: 'storage is busy' } }), { times: 1 });
  await pg.click('#uGo'); await pg.click('#cfYes'); await pg.waitForSelector('.u-sum .u-err');
  assert.match(await pg.locator('.u-sum .u-err').innerText(), /storage is busy/);
  await pg.click('#uGo'); await pg.click('#cfYes'); await pg.waitForFunction(() => /job=c11a/.test(location.search));
  assert.deepEqual(builds.slice(-2), [['shopee', 2], ['lazada', 2]]);
  const g = await (await fetch(`${base}/api/v1/bulk/jobs/${new URL(pg.url()).searchParams.get('job')}`)).json();
  assert.deepEqual(g.channels, ['shopee', 'lazada']);
  assert.deepEqual(errors, []);
});

test('review: bulk approve leaves out products that differ or are cut; tabs, "Applies to", one decision per marketplace, one file per marketplace', opt, async (t) => {
  const { pg, errors, state, until, checklist, list, tile, open, ok } = await setup(t);
  await list();
  assert.equal(await pg.locator('.rv-it').count(), 7, 'a shared product is one tile');
  assert.match(await tile('75QNED86TSA').innerText(), /Differs by marketplace/);
  assert.match(await tile('FV1412S2B').innerText(), /Over Shopee’s image guide\s*\d+ images/);
  await pg.click('#rvSel'); await pg.click('#rvSelBar [data-b="ok"]'); await checklist();
  await until('OLED65C4PSA/lazada', 'ok');
  let s = await state();
  assert.deepEqual([s['OLED65C4PSA/shopee'], s['S90TY/shopee'], s['27GR95QE/lazada']], ['ok', 'ok', 'ok']);
  assert.deepEqual([s['75QNED86TSA/shopee'], s['75QNED86TSA/lazada'], s['FV1412S2B/shopee'], s['FV1412S2B/lazada']], ['', '', '', '']);
  assert.deepEqual([s['GN-B392PLGB/shopee'], s['GN-B392PLGB/lazada']], ['', 'ok'], 'an issue holds back only its own marketplace');
  // 다른 제품: 안 본 마켓플레이스 먼저 → 하나만 승인 → 남은 곳
  await open('75QNED86TSA');
  assert.equal(await ok.innerText(), 'See Lazada first');
  await ok.click();
  assert.match(await pg.locator('#uTabs .on').innerText(), /Lazada\s*5 images/);
  assert.equal(await ok.innerText(), 'Approve');
  await pg.uncheck('[data-tick="shopee"]');
  assert.equal(await ok.innerText(), 'Approve · Lazada');
  await pg.waitForFunction(() => !document.querySelector('.dk-bar [data-a="ok"]').disabled); await ok.click(); await checklist();
  await until('75QNED86TSA/lazada', 'ok');
  assert.equal((await state())['75QNED86TSA/shopee'], '');
  await pg.waitForFunction(() => /Shopee/.test(document.querySelector('#uTabs .on').textContent));
  assert.equal(await ok.innerText(), 'Approve · Shopee');
  await pg.waitForFunction(() => !document.querySelector('.dk-bar [data-a="ok"]').disabled); await ok.click(); await checklist();
  await until('75QNED86TSA/shopee', 'ok');
  // 잘린 제품: 열어 본 뒤 한 번에
  await list(); await open('FV1412S2B');
  assert.match(await pg.locator('#uTabs .on').innerText(), /Shopee/, 'opens on the marketplace where it is cut');
  await ok.click(); await checklist(); await until('FV1412S2B/lazada', 'ok'); await until('FV1412S2B/shopee', 'ok');
  // 막힌 곳만 뺀다
  await list(); await tile('GN-B392PLGB').locator('.gd-pdp').click(); await pg.waitForSelector('#uAp:not([hidden])');
  await pg.waitForFunction(() => !document.querySelector('.dk-bar [data-a="remove"]').disabled); await pg.click('.dk-bar [data-a="remove"]');
  await until('GN-B392PLGB/shopee', 'removed'); assert.equal((await state())['GN-B392PLGB/lazada'], 'ok');
  // 받기: 마켓플레이스마다 파일 하나
  await pg.waitForFunction(() => !/GN-B392PLGB/.test(document.getElementById('dkCap').textContent));   // 다음 제품으로 넘어간 뒤
  await pg.waitForTimeout(500); await pg.goto(pg.url().replace(/&view=.*$/, '').replace('step=review', 'step=download')); await pg.waitForSelector('[data-dlch]');
  assert.equal(await pg.locator('[data-dlch]').count(), 2);
  for (const ch of ['shopee', 'lazada']) {
    const [d] = await Promise.all([pg.waitForEvent('download'), pg.click(`[data-dlch="${ch}"]`).then(checklist)]);
    assert.match(d.suggestedFilename(), new RegExp(ch));
  }
  assert.deepEqual(errors, []);
});

test('add a marketplace later, look at one marketplace only, request changes there, shared link on a phone', opt, async (t) => {
  const { info, browser, pg, errors, base, state, list, open, tile } = await setup(t), builds = [];
  await mock(pg, info.jobs, builds);
  await list();
  // 마켓플레이스 거르기 (2026-12-24): 둘 다 · Shopee만 · Lazada만 — 이름 = 그것만, 체크 = 여러 개. 카드 · 칸의 크기는 모두 같다
  const seen = () => pg.locator('.rv-it:visible').count(), all = await seen(), n = {};
  for (const mk of ['shopee.lazada', 'shopee', 'lazada']) {
    await pg.click(`[data-mk="${mk}"]`); n[mk] = await seen();
    assert.equal(new URL(pg.url()).searchParams.get('mk'), mk);
    assert.equal(await pg.locator('.rv-it:visible .rv-st.none').count(), mk.includes('.') ? 0 : n[mk], 'the other marketplace says Not in file');
  }
  assert.ok(n['shopee.lazada'] && n.shopee && n.lazada); assert.equal(n['shopee.lazada'] + n.shopee + n.lazada, all);
  await pg.click('[data-mkc="shopee.lazada"]'); assert.equal(await seen(), n.lazada + n['shopee.lazada']);
  await pg.click('[data-mkc="shopee"]'); assert.equal(await seen(), all); assert.doesNotMatch(pg.url(), /mk=/);
  for (const s of ['.rv-it', '.rv-mkb']) assert.equal(await pg.evaluate((q) => new Set([...document.querySelectorAll(q)].map((x) => { const r = x.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}`; })).size, s), 1, `${s}: one size`);
  await pg.click('[data-add="tiktok"]'); await pg.waitForSelector('.u-slots');
  assert.equal(await pg.locator('[data-pick]').count(), 1);
  await pick(pg, 'tiktok', 'tiktok-a.xlsx'); await pg.waitForSelector('#uGo');
  assert.equal(await pg.locator('#uGo').innerText(), 'Prepare TikTok Shop');
  await pg.click('#uGo'); await pg.waitForFunction((g) => location.search.includes('job=' + g), info.group);
  await pg.waitForFunction(() => document.querySelectorAll('.rv-it').length === 7 && /TikTok Shop/.test(document.querySelector('.rv-it .rv-mks').textContent));
  assert.deepEqual(builds, [['tiktok', 1]]);
  // 내용이 다른 제품의 수정 요청은 보고 있는 마켓플레이스에만
  await list(); await open('75QNED86TSA');
  assert.equal(await pg.locator('.dk-bar [data-a="changes"]').innerText(), 'Request changes · Shopee');
  // [Fix]: 빌더에는 고칠 행의 마켓플레이스가 간다 (multi 면 저장할 수 없다)
  const it = (await (await fetch(`${base}/api/v1/bulk/jobs/${info.group}`)).json()).items.find((x) => x.model === '75QNED86TSA' && x.channel === 'lazada');
  const rq = (action) => fetch(`${base}/api/v1/bulk/jobs/${info.group}/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: [it.row], action, by: 'Kim', comment: 'Swap image 2', reviewed: { [it.row]: { hash: it.hash, contentDigest: it.contentDigest } } }) });
  assert.equal((await rq('changes')).status, 200);
  assert.equal((await state())['75QNED86TSA/shopee'], '', 'only the marketplace that was asked for');
  await list(); await tile('75QNED86TSA').locator('.gd-pdp').click(); await pg.waitForSelector('.dk-bar [data-a="fix"]:visible');
  const [pdp] = await Promise.all([pg.waitForResponse((r) => /\/fix\/pdp\?/.test(r.url())), pg.click('.dk-bar [data-a="fix"]')]);
  assert.equal(pdp.status(), 200); assert.equal((await pdp.json()).channel, 'lazada');
  const bf = pg.frames().find((f) => /shopee-lazada-pdp/.test(f.url()));
  assert.match(bf.url(), /channel=lazada/); assert.equal(await bf.evaluate(() => canSave()), true);
  assert.equal((await rq('undo')).status, 200);
  // 공유 링크 (휴대폰 너비): 같은 제품 하나에 마켓플레이스 표시, 더하기 버튼은 없다
  const g = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); g.on('pageerror', (e) => errors.push('share: ' + e.message));
  await g.goto(`${base}/bulk/s/${info.token}?lang=en`); await g.waitForSelector('.rv-it');
  assert.equal(await g.locator('.rv-it').count(), 7); assert.equal(await g.locator('[data-add]').count(), 0);
  assert.ok(await g.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  assert.equal(Object.values(await state()).filter(Boolean).length, 0);
  assert.deepEqual(errors, []);
});

// 버튼 하나 (2026-12-24 장혁님): 마켓플레이스 1 · 2 · 3개 모두 이 화면에서. 빠진 곳이 있으면 한 번 묻고, 다 넣었으면 바로
test('one marketplace: Start asks once, "Add a marketplace" goes back, confirming starts only that one; all three start without asking', opt, async (t) => {
  const { info, pg, errors, base } = await setup(t, { FIXTURE_NOGROUP: '1' }), builds = [];
  const shot = (n) => (process.env.SHOT ? pg.screenshot({ path: `${process.env.SHOT}-${n}.png` }) : null);
  await mock(pg, info.jobs, builds);
  const home = `${base}/bulk/?check=1&lang=en&corp=th&channel=all`;
  await pg.goto(home); await pg.waitForSelector('.u-slots');
  assert.equal(await pg.locator('#chTag').isVisible(), false);
  // 예전에 마켓플레이스 하나로 올린 작업도 지난 업로드에 있고, 그 마켓플레이스로 열린다
  await pg.waitForSelector('#past:not(.hidden) .pu-it');
  while (await pg.locator('#pastMw:not(.hidden) #pastM').count()) await pg.click('#pastM');
  for (const [ch, nm] of [['shopee', 'Shopee'], ['lazada', 'Lazada'], ['tiktok', 'TikTok Shop']]) assert.ok((await pg.locator(`.pu-it[data-id="${info.jobs[ch]}"] .pu-m`).textContent()).startsWith(nm + ' · '), ch);   // 다른 시험의 작업이 같은 폴더에 있을 수 있다
  await pg.click(`.pu-it[data-id="${info.jobs.lazada}"]`); await pg.waitForURL(/channel=lazada/); await pg.locator('#chTag', { hasText: 'Lazada' }).waitFor();
  await pg.goto(home); await pg.waitForSelector('.u-slots');

  await pick(pg, 'shopee', 'shopee-a.xlsx'); await pg.waitForSelector('#uGo');
  assert.equal(await pg.locator('#uGo').innerText(), 'Start');
  await pg.click('#uGo'); await pg.waitForSelector('#cf:not(.hidden)');
  assert.equal(await pg.locator('#cfT').innerText(), 'Start with Shopee only?');
  assert.equal(await pg.locator('#cfB').innerText(), 'Not included: Lazada and TikTok Shop. You can add more later in Review.');
  await shot('ask');
  await pg.click('#cfNo');
  assert.equal(await pg.locator('#cf').isHidden(), true);
  assert.equal(await pg.evaluate(() => document.activeElement.dataset.pick), 'lazada');
  assert.deepEqual(builds, []);
  await pg.click('#uGo'); await pg.click('#cfYes'); await pg.waitForFunction(() => /job=c11a/.test(location.search));
  assert.deepEqual(builds, [['shopee', 2]]);
  const id = new URL(pg.url()).searchParams.get('job');
  assert.deepEqual((await (await fetch(`${base}/api/v1/bulk/jobs/${id}`)).json()).channels, ['shopee']);
  assert.equal(await pg.locator('#chTag').innerText(), 'Shopee');
  await pg.goto(`${home}&job=${id}&step=review`); await pg.waitForSelector('#rv .rv-it'); await shot('one');
  assert.equal(await pg.locator('#chTag').innerText(), 'Shopee');
  assert.deepEqual(await pg.locator('[data-add]').allTextContents(), ['+ Add Lazada', '+ Add TikTok Shop']);
  // 묶음에 든 작업은 묶음으로 한 번만
  const past = (await (await fetch(`${base}/api/v1/bulk/jobs?country=th&channel=all`)).json()).jobs;
  assert.deepEqual([past.find((x) => x.id === id).channels, past.find((x) => x.id === info.jobs.lazada).channels], [['shopee'], ['lazada']]); assert.ok(!past.some((x) => x.id === info.jobs.shopee));

  await pg.route('**/api/v1/bulk/groups', (r) => r.fulfill({ status: 500, json: { error: 'stop here' } }));
  await pg.goto(home); await pg.waitForSelector('.u-slots');
  await pick(pg, 'shopee', 'shopee-a.xlsx', 'lazada-a.xlsx', 'tiktok-a.xlsx'); await pg.waitForSelector('#uGo');
  await pg.click('#uGo'); await pg.waitForSelector('.u-sum .u-err');
  assert.equal(await pg.locator('#cf').isHidden(), true, 'nothing is left out: no question');
  assert.deepEqual(builds.slice(1).map((x) => x[0]), ['shopee', 'lazada', 'tiktok']);
  assert.equal(await pg.locator('#chTag').isVisible(), false);
  assert.deepEqual(errors, []);
});

// 작업을 만들기 전에 닫은 업로드 (2026-12-24): 지난 업로드에서 누르면 같은 화면의 제 칸으로 돌아온다
test('an upload left before Start opens again from Past uploads in its own marketplace', opt, async (t) => {
  const { info, pg, errors, base } = await setup(t, { FIXTURE_NOGROUP: '1' });
  await mock(pg, info.jobs, []);
  const home = `${base}/bulk/?check=1&lang=en&corp=th&channel=all`;
  await pg.goto(home); await pg.waitForSelector('.u-slots'); await pick(pg, 'lazada', 'lazada-a.xlsx'); await pg.waitForSelector('#uGo');
  const id = await pg.evaluate(() => JSON.parse(sessionStorage.getItem('clia-bulk-uni-th'))[0].id);
  await pg.evaluate(() => sessionStorage.clear());   // 브라우저를 닫았다
  await pg.route('**/api/v1/bulk/jobs?*', (r) => r.fulfill({ json: { jobs: [{ id, upload: true, file: 'lazada-a.xlsx', by: '', at: Date.now(), rows: 2, channels: ['lazada'], state: 'checked' }], total: 1 } }));
  await pg.goto(home); await pg.click(`.pu-it[data-id="${id}"]`); await pg.waitForURL(/upload=/); await pg.waitForSelector('#uGo');
  assert.match(await pg.locator('[data-slot="lazada"]').innerText(), /lazada-a\.xlsx/);
  assert.equal(await pg.locator('[data-slot="shopee"] .fn').count(), 0);
  assert.deepEqual(errors, []);
});
