// Shopee SG Review 「Edit text」 (2026-12-21): CLIA text for Reset, save one listing's words (image URLs kept), green CLIA parts.
//   Fixture server with SG rows (tests/fixtures/shopee-sg-rows.cjs) — synthetic data only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const sg = require('../sg-text');
let pw = null; try { pw = require('playwright'); } catch (_) {}

function startServer(t, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-review-server.cjs')], { stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, FIXTURE_TEXT: '1', FIXTURE_AUTH: '1', FIXTURE_SG: '1', ...env } });
    t.after(() => child.kill('SIGTERM'));
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; const line = buf.split('\n').find((x) => x.startsWith('{"port"')); if (line) resolve(JSON.parse(line)); });
    child.on('exit', (c) => reject(new Error('fixture server exited ' + c)));
  });
}
const cookieOf = async (base, who) => { const s = await (await fetch(`${base}/__test/session?who=${who}`)).json(); return { s, h: `${s.cookie}=${s.value}` }; };
const IMG = /^https?:\/\/\S+$/;

test('API: CLIA text, save one listing (image URLs kept, approval cleared, kept on the next read), limits and roles', { timeout: 60000 }, async (t) => {
  const info = await startServer(t, { SG_TEXT_SECTIONS: '1' });
  const base = `http://127.0.0.1:${info.port}`, J = `${base}/api/v1/bulk/jobs/${info.job}`;
  const ad = await cookieOf(base, 'admin');
  const get = (p, c = ad) => fetch(J + p, { headers: { Cookie: c.h } });
  const post = (p, b, c = ad) => fetch(J + p, { method: 'POST', headers: { Cookie: c.h, 'Content-Type': 'application/json' }, body: JSON.stringify(b) });

  // CLIA text = the uploaded cell with the fixed sections rewritten
  const r = await (await get('/sgtext?row=2')).json();
  assert.equal(r.on, true);
  assert.ok(r.clia.includes(sg.AFTER_CARE) && r.clia.endsWith(sg.DISCLAIMER));
  assert.ok(r.clia.includes('12.12 PROMOTION: FREE LG Air Purifier'), 'people\'s promotion stays');
  assert.ok(!r.clia.split('\n').some((l) => IMG.test(l.trim())), 'no image URL lines in the words');
  assert.deepEqual(r.marks.map(([a, b]) => r.clia.slice(a, b)).slice(-1), [sg.DISCLAIMER]);

  const before = (await (await get('/texts')).json()).rows['2'];
  const job0 = await (await get('')).json(), it0 = job0.items.find((x) => x.row === 2);
  const urls0 = before.h === undefined ? null : before;
  assert.ok(urls0);

  // save: words change, a typed image URL line is dropped, the row's image URLs stay
  const words = r.clia.replace('12.12 PROMOTION', '1.1 PROMOTION') + '\nhttps://cf.shopee.sg/file/typed-by-hand';
  const s = await post('/text', { row: 2, text: words });
  assert.equal(s.status, 200, await s.clone().text());
  const sv = await s.json();
  assert.equal(sv.ok, true); assert.equal(sv.edited, true); assert.equal(sv.tooLong, 0);
  const after = (await (await get('/texts')).json()).rows['2'];
  assert.ok(after.h.includes('1.1 PROMOTION') && !after.h.includes('typed-by-hand'));
  assert.equal(after.ed.by.length > 0, true, 'who edited is kept');
  assert.ok(Array.isArray(after.m) && after.m.length >= 2, 'CLIA parts still marked green after the edit');
  const job1 = await (await get('')).json(), it1 = job1.items.find((x) => x.row === 2);
  assert.notEqual(it1.contentDigest, it0.contentDigest);
  assert.ok(!it1.check, 'approval must be given again');
  const cell = await (await get('/cell?row=2')).json().catch(() => null);
  if (cell && cell.text) {
    const L = cell.text.split('\n'), imgs = L.filter((l) => IMG.test(l.trim()));
    assert.ok(imgs.length > 0 && imgs.every((l) => !/typed-by-hand/.test(l)), 'image URLs are the row\'s own');
  }

  // saving the CLIA text again is not an edit
  const back = await (await post('/text', { row: 2, text: r.clia })).json();
  assert.equal(back.edited, false);
  assert.equal((await (await get('/texts')).json()).rows['2'].ed, undefined);

  // over 5,000 characters: saved, flagged long (never cut)
  const long = await (await post('/text', { row: 3, text: 'x'.repeat(5200) })).json();
  assert.equal(long.tooLong, 5200);
  const it3 = (await (await get('')).json()).items.find((x) => x.row === 3);
  assert.ok((it3.flags || []).some((f) => f.code === 'long' && f.n === 5200));

  // refused: empty text · unknown row
  assert.equal((await post('/text', { row: 2, text: '  \n ' })).status, 400);
  assert.equal((await post('/text', { row: 999, text: 'x' })).status, 404);
  // rights (the fixture runs AUTH_MODE=soft, so check the table): saving needs 'build' like Fix, reading 'bulk.view'
  const roles = require('../auth/roles');
  assert.equal(roles.match('POST', '/api/v1/bulk/jobs/x/text').cap, 'build');
  assert.equal(roles.match('GET', '/api/v1/bulk/jobs/x/sgtext').cap, 'bulk.view');
  assert.equal(roles.match('POST', '/api/v1/bulk/jobs/x/share/mail').cap, 'bulk.run', 'the next rule on the same line still holds');
  assert.ok(!roles.ROLES.viewer.caps.includes('build') && !roles.ROLES.manager.caps.includes('build'));
});

test('switch off: CLIA text is the uploaded words as they are, no green marks', { timeout: 60000 }, async (t) => {
  const info = await startServer(t, { SG_TEXT_SECTIONS: '' });
  const base = `http://127.0.0.1:${info.port}`, J = `${base}/api/v1/bulk/jobs/${info.job}`, ad = await cookieOf(base, 'admin');
  const r = await (await fetch(`${J}/sgtext?row=2`, { headers: { Cookie: ad.h } })).json();
  assert.equal(r.on, false); assert.deepEqual(r.marks, []);
  const asis = await (await fetch(`${J}/asis?row=2`, { headers: { Cookie: ad.h } })).json();
  assert.equal(r.clia, require('../bulk-shopee').split(asis.text).text.replace(/\n+$/, ''));
  const tx = (await (await fetch(`${J}/texts`, { headers: { Cookie: ad.h } })).json()).rows['2'];
  assert.equal(tx.m, undefined);
});

test('Review one by one: Edit text works in place — Reset, Cancel, Save; arrows don\'t leave the card while editing', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  const info = await startServer(t, { SG_TEXT_SECTIONS: '1' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await pw.chromium.launch(); } catch (_) { try { browser = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); } catch (e) { t.skip('chromium not available: ' + e.message); return; } }
  t.after(() => browser.close());
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await c.route('https://cf.shopee.sg/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }));
  await c.route('https://www.lg.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>lg.com</p>' }));
  const { s } = await cookieOf(base, 'admin'); await c.addCookies([{ name: s.cookie, value: s.value, url: base }]);
  const pg = await c.newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=2`);
  await pg.waitForSelector('#dkEdB:not([hidden])');
  assert.equal(await pg.locator('#dkEdB').textContent(), 'Edit text');

  // open → editor in the card, original text hidden, counter shown
  await pg.click('#dkEdB');
  await pg.waitForSelector('.dk-on .ck-ed');
  assert.equal(await pg.locator('.dk-on .ck-txt:not([hidden])').count(), 0);
  assert.match(await pg.locator('.dk-on .ck-edc').textContent(), /^[\d,]+ \/ 5,000$/);
  // arrows type in the editor, they don't move to the next product
  await pg.locator('.dk-on .ck-ed').click(); await pg.keyboard.press('ArrowRight');
  assert.equal(new URL(pg.url()).searchParams.get('row'), '2');
  // Reset → CLIA text with green parts
  await pg.click('.dk-on .ck-edr');
  await pg.waitForFunction(() => document.querySelector('.dk-on .ck-ed .ck-a'));
  assert.ok((await pg.locator('.dk-on .ck-ed').innerText()).includes('LG Singapore After Care Service Information:'));
  // Cancel → back as it was
  await pg.click('.dk-on .ck-edx');
  assert.equal(await pg.locator('.dk-on .ck-ed').count(), 0);
  assert.ok(await pg.locator('.dk-on .ck-txt').first().isVisible());

  // Edit and Save → the card shows the new words, green CLIA lines
  await pg.click('#dkEdB'); await pg.waitForSelector('.dk-on .ck-ed');
  await pg.click('.dk-on .ck-edr'); await pg.waitForFunction(() => document.querySelector('.dk-on .ck-ed .ck-a'));
  await pg.locator('.dk-on .ck-ed').evaluate((n) => { n.firstChild.textContent = 'EDITED BY TEST\n' + n.firstChild.textContent; n.dispatchEvent(new Event('input')); });
  assert.ok(await pg.locator('.dk-on .ck-edn').isVisible(), 'unsaved shows');
  await pg.click('.dk-on .ck-eds');
  await pg.waitForFunction(() => !document.querySelector('.dk-on .ck-ed') && /EDITED BY TEST/.test(document.querySelector('.dk-on .ck-txt')?.textContent || ''), null, { timeout: 15000 });
  assert.ok(await pg.locator('.dk-on .ck-tl.ck-a').count() > 0, 'CLIA lines are green');
  if (process.env.REVIEW_SHOT_DIR) await pg.screenshot({ path: path.join(process.env.REVIEW_SHOT_DIR, 'bulk-sg-edit-text.png') });
  assert.deepEqual(errors, []);
});

test('API: Edit SG text sets one section on many products (own words kept, approval cleared, unknown rows skipped)', { timeout: 60000 }, async (t) => {
  const info = await startServer(t, { SG_TEXT_SECTIONS: '1' });
  const base = `http://127.0.0.1:${info.port}`, J = `${base}/api/v1/bulk/jobs/${info.job}`, ad = await cookieOf(base, 'admin');
  const post = (p, b) => fetch(J + p, { method: 'POST', headers: { Cookie: ad.h, 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const rowsOf = async () => (await (await fetch(`${J}/texts`, { headers: { Cookie: ad.h } })).json()).rows;
  // row 2 has its own saved words first — the section edit must keep them
  const c2 = await (await fetch(`${J}/sgtext?row=2`, { headers: { Cookie: ad.h } })).json();
  await post('/text', { row: 2, text: 'MY OWN LINE\n' + c2.clia });
  const r = await (await post('/sgsection', { rows: [2, 3, 999], section: 'promotion', text: '● Free Grocery Voucher worth $100.' })).json();
  assert.equal(r.ok, true); assert.equal(r.changed, 2);
  assert.deepEqual(r.skipped.map((x) => x.row), [999]);
  const rows = await rowsOf();
  for (const row of ['2', '3']) assert.ok(rows[row].h.includes('Promotion Details:\n● Free Grocery Voucher worth $100.'), row);
  assert.ok(rows['2'].h.includes('MY OWN LINE'), 'earlier edit kept');
  assert.ok(rows['2'].h.includes(require('../sg-text').AFTER_CARE), 'CLIA sections kept');
  const it = (await (await fetch(J, { headers: { Cookie: ad.h } })).json()).items.find((x) => x.row === 3);
  assert.ok(!it.check, 'approval must be given again');
  // same text again → nothing changes · empty text removes the section · bad section refused
  assert.equal((await (await post('/sgsection', { rows: [2, 3], section: 'promotion', text: '● Free Grocery Voucher worth $100.' })).json()).changed, 0);
  await post('/sgsection', { rows: [3], section: 'promotion', text: '' });
  assert.ok(!(await rowsOf())['3'].h.includes('Promotion Details:'));
  assert.equal((await post('/sgsection', { rows: [2], section: 'delivery', text: 'x' })).status, 400);
  assert.equal(require('../auth/roles').match('POST', '/api/v1/bulk/jobs/x/sgsection').cap, 'build');
});

test('Review list: select cards → Edit SG text → pick a section, type, apply', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  const info = await startServer(t, { SG_TEXT_SECTIONS: '1' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await pw.chromium.launch(); } catch (_) { try { browser = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); } catch (e) { t.skip('chromium not available: ' + e.message); return; } }
  t.after(() => browser.close());
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await c.route('https://**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }));
  const { s, h } = await cookieOf(base, 'admin'); await c.addCookies([{ name: s.cookie, value: s.value, url: base }]);
  const pg = await c.newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await pg.waitForSelector('.rv-it .rv-ck input');
  const boxes = pg.locator('.rv-it:not(.rv-wait) .rv-ck input');
  await boxes.nth(0).check(); await boxes.nth(1).check();
  await pg.waitForSelector('#rvSgB:visible');
  await pg.click('#rvSgB');
  await pg.waitForSelector('#rvSgP');
  assert.match(await pg.locator('.rv-sgt').textContent(), /2 products/);
  await pg.click('#rvSgP [data-k="note"]');
  assert.equal(await pg.locator('#rvSgP [data-k="note"]').getAttribute('aria-checked'), 'true');
  await pg.fill('.rv-sgx', 'Installation Mon–Fri only');
  await pg.click('.rv-sga');
  await pg.waitForSelector('#rvSgP', { state: 'detached' });
  await pg.waitForSelector('#rvToast:not([hidden])');
  assert.match(await pg.locator('#rvToast').textContent(), /Text changed on 2 products/);
  const rows = (await (await fetch(`${base}/api/v1/bulk/jobs/${info.job}/texts`, { headers: { Cookie: h } })).json()).rows;
  assert.equal(Object.values(rows).filter((x) => x.h.includes('Note:\nInstallation Mon–Fri only')).length, 2);
  if (process.env.REVIEW_SHOT_DIR) await pg.screenshot({ path: path.join(process.env.REVIEW_SHOT_DIR, 'bulk-sg-section.png') });
  assert.deepEqual(errors, []);
});

test('API: sgsections lists every ready product with its people\'s sections (view role)', { timeout: 60000 }, async (t) => {
  const info = await startServer(t, { SG_TEXT_SECTIONS: '1' });
  const base = `http://127.0.0.1:${info.port}`, J = `${base}/api/v1/bulk/jobs/${info.job}`, ad = await cookieOf(base, 'admin');
  await fetch(`${J}/sgsection`, { method: 'POST', headers: { Cookie: ad.h, 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: [2], section: 'note', text: 'Mon–Fri only' }) });
  const r = await (await fetch(`${J}/sgsections`, { headers: { Cookie: ad.h } })).json();
  assert.equal(r.ok, true); assert.equal(r.auto, true);
  const p2 = r.products.find((p) => p.row === 2);
  assert.equal(p2.sections.note, 'Mon–Fri only');
  assert.deepEqual(Object.keys(p2.sections), ['preorder', 'promotion', 'redemption', 'note']);
  assert.ok(!r.products.some((p) => p.model === 'A9K-ULTRA'), 'removed product left out');
  assert.equal(require('../auth/roles').match('GET', '/api/v1/bulk/jobs/x/sgsections').cap, 'bulk.view');
});

test('Add PDP Text: same product list as Final Review, tick cards, write once, apply — then Final Review is one click', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  const info = await startServer(t, { SG_TEXT_SECTIONS: '1' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await pw.chromium.launch(); } catch (_) { try { browser = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); } catch (e) { t.skip('chromium not available: ' + e.message); return; } }
  t.after(() => browser.close());
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await c.route('https://**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }));
  const { s, h } = await cookieOf(base, 'admin'); await c.addCookies([{ name: s.cookie, value: s.value, url: base }]);
  const pg = await c.newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await pg.click('.pt-sub [data-w="text"]');
  await pg.waitForSelector('#ptX');
  assert.match(pg.url(), /step=pdptext/);
  await pg.waitForSelector('.rv-it .rv-ck input');
  assert.equal(await pg.locator('#rvSelBar').isVisible(), false);
  for (const m of ['OLED65C4PSA', 'OLED55B4PSA', '75QNED86TSA']) await pg.locator(`.rv-ck input[aria-label="${m}"]`).check();
  assert.equal(await pg.locator('#rvSelBar').isVisible(), false, 'review buttons stay hidden here');
  assert.match(await pg.locator('#ptAp').textContent(), /Apply to 3/);
  assert.match(await pg.locator('#ptNow').textContent(), /OLED65C4PSA/);
  await pg.fill('#ptX', '🎁 FREE LG Air Purifier (worth $299) with every purchase!');
  await pg.click('#ptAp');
  await pg.waitForSelector('#rvToast:not([hidden])');
  assert.match(await pg.locator('#rvToast').textContent(), /Text changed on 3 products/);
  await pg.waitForSelector('.pt-used button');
  assert.match(await pg.locator('#ptSide [data-k="promotion"]').textContent(), /3 set/);
  const rows = (await (await fetch(`${base}/api/v1/bulk/jobs/${info.job}/texts`, { headers: { Cookie: h } })).json()).rows;
  assert.equal(Object.values(rows).filter((x) => x.h.includes('Promotion Details:\n🎁 FREE LG Air Purifier')).length, 3);
  await pg.click('#ptNext');
  await pg.waitForSelector('.rv-it');
  assert.match(pg.url(), /step=review/);
  assert.equal(await pg.locator('.pt-sub [data-w="review"]').getAttribute('aria-selected'), 'true');
  assert.deepEqual(errors, []);
});
