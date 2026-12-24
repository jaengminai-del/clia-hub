// Shopee SG: first draft for listings with no product text, and numbers that differ from lg.com (2026-12-22, sg-draft.js)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const D = require('../sg-draft'), sg = require('../sg-text'), X = require('./fixtures/sg-draft-data.cjs'), rows = require('./fixtures/shopee-sg-rows.cjs');
let pw = null; try { pw = require('playwright'); } catch (_) {}
const F = 'https://www.lg.com/sg/refrigerators/top-freezer/gt-test/';
const fridge = (specs = X.FRIDGE, html = X.FRIDGE_HTML) => D.draft({ url: F, title: '', specs: D.specMap({ sections: specs }), features: D.keyFeatures(html) });

test('fridge draft: only lg.com values, in the SG order; what lg.com does not have is named, not written', () => {
  const d = fridge();
  assert.equal(d.text, ['Product Description:', '● Top Freezer Refrigerator', '● Net Capacity: 461L', '● Freezer: 100L', '● Refrigerator: 361L', '● Dimension (W x H x D): 700 x 1845 x 725 mm', '',
    'Energy Efficiency:', '● 3 ticks (376kWh)', '', 'Key Features:', '● Smart Inverter Compressor™', '● Linear & Even Cooling', '● ThinQ (Wi-Fi)', '● Tempered Glass Shelves', '', 'Design:', '● Colour: Prime Silver', '● Horizontal Pocket Handle'].join('\n'));
  assert.deepEqual(d.need, ['warranty']);
  const noEnergy = X.FRIDGE.filter((s) => s.specs[0].label !== 'ENERGY CONSUMPTION GRADE'), a = fridge(noEnergy), b = fridge(X.FRIDGE, '');
  assert.deepEqual(a.need, ['energy', 'warranty']); assert.ok(!/ticks/.test(a.text));
  assert.deepEqual(b.need, ['features', 'warranty']); assert.ok(!/Key Features/.test(b.text));
  assert.equal(fridge(noEnergy, ''), null, 'too little on lg.com');
  // the two-star drawer is on its own row → the freezer figure alone would be wrong, so it is left out
  const two = X.FRIDGE.concat({ specs: [{ label: 'Storage Volume Freezer (2Star) (L)', value: '15', group: 'CAPACITY' }] });
  assert.ok(!/Freezer: /.test(fridge(two).text));
});

test('no draft: other product types, too few specs, a missing crawl', () => {
  assert.equal(D.kindOf('https://www.lg.com/sg/washing-machines/x/', D.specMap({ sections: X.FRIDGE })), '');
  assert.equal(D.kindOf(F, new Map()), '');
  assert.equal(D.forListing('', F, '/no/such/folder'), null);
});

test('hasCopy: any product text people wrote stops the draft; promotion, notes, images and fixed sections do not', () => {
  for (const k of ['A', 'B', 'C', 'LONG']) assert.equal(D.hasCopy(rows[k]), true, k);
  assert.equal(D.hasCopy('LG AKB1 Remote Control'), true, 'one line is enough');
  assert.equal(D.hasCopy(''), false);
  assert.equal(D.hasCopy(['This is a Pre-Order item.', '', 'Promotion Details:', '● Free gift', '', sg.deliveryText('base'), '', sg.AFTER_CARE, '', sg.returnText(15), '', sg.DISCLAIMER, rows.img(1)].join('\n')), false);
});

test('insert: people\'s promotion first, then the draft, then fixed sections and image URLs; own promotion is kept', () => {
  const d = fridge(), t = D.insert(['Promotion Details:', '● Free Voucher $50', '', sg.AFTER_CARE, '', rows.img(1)].join('\n'), d);
  const at = ['● Free Voucher $50', 'Product Description:', 'LG Singapore After Care', rows.img(1)].map((x) => t.indexOf(x));
  assert.ok(at.every((x, i) => x >= 0 && (!i || x > at[i - 1])), t);
  assert.ok(!t.includes(d.service), 'people wrote the promotion — nothing added to it');
  assert.equal(D.insert('', d), `Promotion Details:\n● ${d.service}\n\n${d.text}`);
  assert.equal(D.hasCopy(t), true, 'a draft is not drafted again');
  const m = D.marksIn(t, d); assert.ok(m.length > 10 && m.every(([a, b]) => d.text.includes(t.slice(a, b))));
});

test('diff: only numbers lg.com states differently', () => {
  const tv = D.specMap({ sections: X.TV });
  assert.deepEqual(D.diff(X.TV_TEXT, tv), [{ k: 'size', text: '1441 x 878 x 230', lg: '1441 x 880 x 230', raw: '● 1441 x 878 x 230', fix: [[9, 3, '880']] }]);
  assert.deepEqual(D.diff('Dimensions without Stand:\n● 1441 x 826 x 45.1 mm\nPackage: 9 x 9 x 9', tv), []);
  const f = D.specMap({ sections: X.FRIDGE }), own = fridge().text;
  assert.deepEqual(D.diff(own, f), [], 'the draft never disagrees with its own source');
  assert.deepEqual(D.diff('● Net Capacity: 461L (Gross 493L)\n● 3 ticks (376kWh)\n● Dimension (W x D x H): 700 x 725 x 1845 mm', f), []);
  assert.deepEqual(D.diff('● Net Capacity: 451L\n● 4 ticks (376kWh)', f).map((x) => x.k), ['capacity', 'ticks']);
  const mon = new Map([['Resolution', '3840 x 2160'], ['Panel Type', 'IPS'], ['Refresh Rate (Max.) [Hz]', '240'], ['Contrast Ratio (Typ.)', '1500000:1'], ['Weight with Stand [kg]', '3.9kg']]);
  assert.deepEqual(D.diff('● Refresh Rate: UHD 240Hz - FHD 480Hz\n● Contrast Ratio: 1,500,000:1\n● 31.5" (3840 x 2160)', mon), []);
  assert.deepEqual(D.diff('Weight (kg):\n● With Stand: 4.2', mon).map((x) => x.lg), ['3.9kg']);
});

test('diff.fix: puts lg.com numbers into the line as written, only when it is certain which number is which', () => {
  const use = (words, d) => D.diff(words, d).map((x) => (x.fix ? [...x.fix].reverse().reduce((v, [i, n, w]) => v.slice(0, i) + w + v.slice(i + n), x.raw) : null));
  const f = new Map([['Product Dimension (WxHxD, mm)', '595 x 1860 x 707'], ['Storage Volume Total (L)', '461']]);
  assert.deepEqual(use('● Dimension (W x H x D): 700 x 1850 x 700 mm', f), ['● Dimension (W x H x D): 595 x 1860 x 707 mm']);
  assert.deepEqual(use('•  Dimension: 600mm (W) x 1850mm (H) x 700mm (D)', f), ['•  Dimension: 595mm (W) x 1860mm (H) x 707mm (D)'], 'units, bullets and spaces stay');
  assert.deepEqual(use('● Dimension (W x D x H): 600 x 700 x 1850 mm', f), [null], 'another order');
  assert.deepEqual(use('● Size: 600 x 700 x 1850 mm', f), [null], 'order not said and another order fits better');
  assert.deepEqual(use('● Size: 600 x 1850/1900 x 700 mm', f), [null], 'two heights');
  assert.deepEqual(use('● Net Capacity: 451L (Gross 493L)', f), ['● Net Capacity: 461L (Gross 493L)']);
  const mon = new Map([['Panel Type', 'IPS'], ['Resolution', '2560 x 1440'], ['Contrast Ratio (Typ.)', '1500:1'], ['Weight without Stand [kg]', '3.0kg']]);
  assert.deepEqual(use('● 27" (1920 x 1080) IPS\n● Contrast Ratio : 1000:1\nWeight (kg):\n● W/O Stand: 3.3', mon), ['● 27" (2560 x 1440) IPS', '● Contrast Ratio : 1500:1', '● W/O Stand: 3.0']);
});

test('fixed sections are found with the same bounds as parse(); add puts a line under the section once', () => {
  const t = ['Promotion Details:', '● Gift', '', sg.deliveryText('base'), '', sg.AFTER_CARE, '', 'My own line', '', sg.DISCLAIMER].join('\n');
  const r = sg.fixedRanges(t).map(([a, b]) => t.slice(a, b));
  assert.deepEqual(r, [sg.deliveryText('base') + '\n\n' + sg.AFTER_CARE, sg.DISCLAIMER]);
  assert.deepEqual(sg.fixedRanges('● only words'), []);
  const one = sg.addToSection(t, 'promotion', '● Gift\n● Voucher');
  assert.equal(sg.getSection(one, 'promotion'), '● Gift\n● Voucher');
  assert.equal(sg.addToSection(one, 'promotion', '● Voucher'), one);
  assert.equal(sg.getSection(sg.addToSection(t, 'note', 'Weekdays'), 'note'), 'Weekdays');
});

test('needIn: a note goes away once a person writes it', () => {
  const t = fridge().text;
  assert.deepEqual(D.needIn(t, ['warranty'], true), ['warranty', 'returns']);
  assert.deepEqual(D.needIn(t, ['warranty'], false), ['warranty', 'returns', 'fixed']);
  assert.deepEqual(D.needIn(t + '\nWarranty Period: 2 Years Warranty\n' + sg.returnText(15) + sg.AFTER_CARE, ['warranty'], false), []);
});

function startServer(t, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-review-server.cjs')], { stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, FIXTURE_TEXT: '1', FIXTURE_AUTH: '1', FIXTURE_SG: '1', FIXTURE_SG_DRAFT: '1', ...env } });
    t.after(() => child.kill('SIGTERM'));
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; const line = buf.split('\n').find((x) => x.startsWith('{"port"')); if (line) resolve(JSON.parse(line)); });
    child.on('exit', (c) => reject(new Error('fixture server exited ' + c)));
  });
}
const cookieOf = async (base) => { const s = await (await fetch(`${base}/__test/session?who=admin`)).json(); return { s, h: `${s.cookie}=${s.value}` }; };

for (const on of ['', '1']) test(`API: empty cell gets the draft, other rows stay as uploaded (sections ${on ? 'on' : 'off'})`, { timeout: 60000 }, async (t) => {
  const info = await startServer(t, { SG_TEXT_SECTIONS: on }), J = `http://127.0.0.1:${info.port}/api/v1/bulk/jobs/${info.job}`;
  const { h } = await cookieOf(`http://127.0.0.1:${info.port}`), get = async (p) => (await fetch(J + p, { headers: { Cookie: h } })).json();
  const d = await get('/sgtext?row=8');
  assert.equal(d.draft, true);
  assert.ok(d.clia.includes('● Net Capacity: 461L') && d.clia.startsWith('Promotion Details:\n● Free Delivery'));
  assert.equal(d.clia.includes(sg.AFTER_CARE) && d.clia.includes('Delivery & Installation Notice:'), !!on);
  const tx = (await get('/texts')).rows;
  assert.deepEqual(tx['8'].nt, { need: on ? ['warranty', 'returns'] : ['warranty', 'returns', 'fixed'], diff: [] });
  assert.ok(tx['8'].m.some(([a, b]) => tx['8'].h.slice(a, b) === '● Net Capacity: 461L'), 'drafted lines are marked');
  assert.deepEqual(tx['2'].nt, { need: [], diff: [{ k: 'size', text: '1441 x 878 x 230', lg: '1441 x 880 x 230' }] });
  assert.equal(tx['3'].nt, undefined);
  if (!on) { const a = await get('/asis?row=2'), r = await get('/sgtext?row=2'); assert.equal(r.clia, a.text); assert.equal(r.draft, undefined); }
  // fixing the number clears the note
  const s = await fetch(`${J}/text`, { method: 'POST', headers: { Cookie: h, 'Content-Type': 'application/json' }, body: JSON.stringify({ row: 2, text: X.TV_TEXT.replace('878', '880') }) });
  assert.equal(s.status, 200); assert.equal((await get('/texts')).rows['2'].nt, undefined);
});

test('Review: notes above the text, count on the list, nothing of it in the file text', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t, { SG_TEXT_SECTIONS: '1' }), base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await pw.chromium.launch(); } catch (_) { try { browser = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); } catch (e) { t.skip('chromium not available: ' + e.message); return; } }
  t.after(() => browser.close());
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await c.route('https://**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }));
  const { s } = await cookieOf(base); await c.addCookies([{ name: s.cookie, value: s.value, url: base }]);
  const pg = await c.newPage(), errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  const shot = (n) => (process.env.REVIEW_SHOT_DIR ? pg.screenshot({ path: path.join(process.env.REVIEW_SHOT_DIR, n) }) : null);
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await pg.waitForFunction(() => [...document.querySelectorAll('.rv-it .rv-mks')].some((x) => /Text \(2\)/.test(x.textContent)));
  // Select all leaves the listings with a text note out and says so (no filter to press)
  const on = () => pg.locator('.rv-it.rv-on').count(), all = await pg.locator('.rv-it:not([hidden]) .gd-mo').allTextContents();
  assert.equal(await pg.locator('[data-tx]').count(), 0);
  await pg.click('#rvSel'); await pg.waitForSelector('#rvToast:not([hidden])');
  assert.match(await pg.locator('#rvToast').textContent(), /1 left out: text to check/);
  assert.equal(await on(), all.length - 1);
  assert.equal(await pg.locator('.rv-it.rv-on', { hasText: 'GN-B392PLGB' }).count(), 0);
  assert.equal(await pg.locator('#rvSel').getAttribute('aria-checked'), 'true');
  await pg.click('#rvSel'); assert.equal(await on(), 0);
  for (const [row, re] of [[8, /Write these yourself.*Warranty period/], [2, /Different on lg\.com[\s\S]*1441 x 878 x 230[\s\S]*1441 x 880 x 230/]]) {
    await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review&view=one&row=${row}`);
    await pg.waitForSelector('.dk-on .ck-nt');
    assert.match(await pg.locator('.dk-on .ck-nt').innerText(), re);
    if (row === 8) { assert.ok(await pg.locator('.dk-on .ck-tl.ck-a').count() > 5); await pg.locator('.dk-on .ck-more').first().click(); }
    await shot(`sg-draft-row${row}.png`);
  }
  const cell = (await (await fetch(`${base}/api/v1/bulk/jobs/${info.job}/texts`, { headers: { Cookie: `${s.cookie}=${s.value}` } })).json()).rows['8'];
  assert.ok(!/Write these|to check|NEEDS/i.test(cell.h + cell.t));
  assert.deepEqual(errors, []);
});

test('Review: Select all waits for the texts, and leaves out listings whose text could not be read', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  const info = await startServer(t, { SG_TEXT_SECTIONS: '1' }), base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await pw.chromium.launch(); } catch (_) { try { browser = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); } catch (e) { t.skip('chromium not available: ' + e.message); return; } }
  t.after(() => browser.close());
  const { s } = await cookieOf(base);
  for (const mode of ['slow', 'fail']) {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 } }); await c.addCookies([{ name: s.cookie, value: s.value, url: base }]);
    const pg = await c.newPage();
    await pg.route('**/texts', async (r) => { if (mode === 'fail') return r.fulfill({ status: 500, body: '{}' }); await new Promise((f) => setTimeout(f, 1500)); return r.continue(); });
    await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
    await pg.waitForSelector('.rv-it .rv-ck input'); await pg.click('#rvSel');
    await pg.waitForSelector('#rvToast:not([hidden])');
    assert.equal(await pg.locator('.rv-it.rv-on', { hasText: 'GN-B392PLGB' }).count(), 0, mode);
    if (mode === 'slow') assert.ok(await pg.locator('.rv-it.rv-on').count() > 5);
    else assert.equal(await pg.locator('.rv-it.rv-on .rv-st', { hasText: 'Pending' }).count(), 0);
    await c.close();
  }
});

test('API: Next keeps what a person has seen (approval stays when the words did not change); a changed line asks again', { timeout: 60000 }, async (t) => {
  const info = await startServer(t, { SG_TEXT_SECTIONS: '1' }), base = `http://127.0.0.1:${info.port}`, J = `${base}/api/v1/bulk/jobs/${info.job}`;
  const { s } = await cookieOf(base), H = { Cookie: `${s.cookie}=${s.value}`, 'Content-Type': 'application/json' };
  const p = async (row) => (await (await fetch(`${J}/sgsections`, { headers: H })).json()).products.find((x) => x.row === row);
  const save = async (b) => { const r = await fetch(`${J}/text`, { method: 'POST', headers: H, body: JSON.stringify(b) }); assert.equal(r.status, 200); return r.json(); };
  const check = async (row) => (await (await fetch(J, { headers: H })).json()).items.find((x) => x.row === row).check;
  const a = await p(2), was = await check(2);
  assert.equal(a.notes.diff.length, 1); assert.ok(a.fixed.length && a.text.includes('1441 x 878 x 230'));
  assert.equal((await save({ row: 2, text: a.text, done: true })).changed, false);
  assert.equal((await p(2)).notes, null); assert.equal(await check(2), was); assert.ok(was);
  assert.equal((await (await fetch(`${J}/texts`, { headers: H })).json()).rows['2'].nt, undefined, 'Final Review does not hold it back either');
  await save({ row: 2, text: a.text.replace('1441 x 878', '1441 x 877') });
  assert.equal((await p(2)).notes.diff.length, 1); assert.ok(!(await check(2)), 'changed words need approval again');
});

test('Write PDP info: one product (red number, Next), many products (tick, apply, undo), one button in one place', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  const info = await startServer(t, { SG_TEXT_SECTIONS: '1' }), base = `http://127.0.0.1:${info.port}`, J = `${base}/api/v1/bulk/jobs/${info.job}`;
  let browser;
  try { browser = await pw.chromium.launch(); } catch (_) { try { browser = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); } catch (e) { t.skip('chromium not available: ' + e.message); return; } }
  t.after(() => browser.close());
  const { s } = await cookieOf(base), H = { Cookie: `${s.cookie}=${s.value}`, 'Content-Type': 'application/json' };
  const products = async () => (await (await fetch(`${J}/sgsections`, { headers: H })).json()).products, text = async (row) => (await products()).find((x) => x.row === row).text;
  // the TV loses its approval → both listings with a note are waiting
  const tv = await text(2); await fetch(`${J}/text`, { method: 'POST', headers: H, body: JSON.stringify({ row: 2, text: tv.replace('α9 AI', 'α9 Gen AI') }) });
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }); await c.addCookies([{ name: s.cookie, value: s.value, url: base }]);
  await c.route('https://**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }));
  const pg = await c.newPage(), errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  const shot = (n) => (process.env.REVIEW_SHOT_DIR ? pg.screenshot({ path: path.join(process.env.REVIEW_SHOT_DIR, n) }) : null), T = (q) => pg.locator(q).first().textContent();
  const idle = () => pg.waitForFunction(() => !document.getElementById('ptB').inert);
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`);
  await pg.click('.pt-sub [data-w="text"]'); await pg.waitForSelector('.pt-i.on');
  assert.match(pg.url(), /step=pdptext/);
  // one: the first listing to check is open · one button · fixed sections folded · the red number changes only that number
  assert.equal(await T('#ptT'), 'OLED65C4PSA'); assert.match(await T('#ptL .pt-g'), /Text to check2/);
  assert.equal(await pg.locator('#ptW .clia-btn').count(), 1);
  assert.equal(await pg.locator('.pt-fx').first().getAttribute('open'), null);
  const at = await pg.locator('#ptGo').boundingBox();
  await shot('pt-one.png');
  await pg.click('button.pt-lg');
  await pg.click('#ptGo'); await pg.waitForFunction(() => document.getElementById('ptT').textContent === 'GN-B392PLGB');
  assert.equal(await text(2), tv.replace('α9 AI', 'α9 Gen AI').replace('1441 x 878 x 230', '1441 x 880 x 230'), 'nothing else moved');
  // typing, then leaving without Next → saved; blank lines stay where they were
  const f = await text(8);
  assert.deepEqual(await pg.locator('.pt-todo').evaluateAll((x) => x.map((y) => y.dataset.k)), ['warranty', 'returns']); await shot('pt-need.png');
  await pg.click('[data-k=warranty] .pt-v'); await pg.keyboard.type('10 years warranty');
  await pg.click('[data-o="2"]').catch(() => {}); await pg.locator('.pt-g button').nth(1).click(); await idle();
  await pg.locator('.pt-i button').last().click(); await idle();
  await pg.waitForFunction(() => document.getElementById('ptT').textContent !== 'GN-B392PLGB');
  assert.equal(await text(8), f.replace('\n\nDelivery & Installation', '\n\nWarranty Period:\n● 10 years warranty\n\nDelivery & Installation'));
  assert.ok((await products()).find((x) => x.row === 8).notes, 'not marked as checked without Next');
  // many
  const before = await products();
  await pg.click('[data-m="1"]'); await pg.fill('#ptQ', 'psa'); await pg.locator('.pt-g input').last().check(); await pg.fill('#ptQ', '');
  await pg.waitForSelector('#ptX'); assert.match(await T('#ptT'), /\d products selected/); assert.equal(await pg.locator('#ptGo').isDisabled(), true);
  await pg.fill('#ptX', '● FREE Soundbar'); assert.match(await T('#ptP'), /FREE Soundbar/);
  assert.deepEqual(await pg.locator('#ptGo').boundingBox(), at, 'same place, same size'); assert.equal(await pg.locator('#ptW .clia-btn').count(), 1);
  await shot('pt-many.png');
  const rows = await pg.locator('.pt-i input:checked').evaluateAll((x) => [...new Set(x.map((y) => +y.dataset.r))]); assert.ok(rows.length >= 2);
  await pg.click('#ptGo'); await pg.waitForSelector('#rvToast:not([hidden]) button');
  assert.match(await T('#rvToast'), new RegExp(`Text changed on ${rows.length} products`));
  let now = await products();
  for (const x of now) { const b = before.find((y) => y.row === x.row).sections.promotion; assert.equal(x.sections.promotion, rows.includes(x.row) ? [b, '● FREE Soundbar'].filter(Boolean).join('\n') : b); }
  await pg.click('#rvToast button'); await pg.waitForFunction(() => /put back/.test(document.getElementById('rvToast').textContent));
  now = await products(); for (const r of rows) assert.equal(now.find((x) => x.row === r).text, before.find((x) => x.row === r).text);
  // a failed save stays here with the reason and the words
  await pg.click('[data-m="0"]'); await pg.locator('.pt-i button').first().click(); await idle();
  await pg.route('**/text', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"try later"}' }));
  await pg.locator('.pt-t').first().focus(); await pg.keyboard.type('X'); await pg.click('.pt-sub [data-w="review"]');
  await pg.waitForSelector('#ptS.pt-bad'); assert.match(await T('#ptS'), /Could not save/); assert.match(pg.url(), /step=pdptext/);
  await pg.unroute('**/text'); await pg.click('.pt-sub [data-w="review"]'); await pg.waitForSelector('.rv-it'); assert.match(pg.url(), /step=review/);
  assert.deepEqual(errors, []);
});

test('size check: the closest lg.com size is shown, and a washer depth with the door is not a difference (2026-12-23)', () => {
  const tv = new Map([['TV Dimensions without Stand (WxHxD, mm)', '623 x 364 x 28.5'], ['TV Dimensions with Stand (WxHxD, mm)', '623 x 1265 x 398']]);
  const line = 'Dimensions (W x H x D): 623 x 1277 x 398 mm', [x] = D.diff(line, tv);
  assert.equal(x.lg, '623 x 1265 x 398');
  assert.deepEqual(x.fix, [[line.indexOf('1277'), 4, '1265']]);
  assert.equal(D.diff('Dimensions with Stand (W x H x D):\n\u25cf 623 x 370 x 30', tv)[0].lg, '623 x 1265 x 398', 'the listing says with stand');
  assert.equal(D.diff('W/O Stand: 623 x 1277 x 398', tv)[0].lg, '623 x 364 x 28.5');
  const washer = new Map([['Product Dimensions (WxHxD mm)', '600 x 850 x 475'], ["Product Depth from back cover to door (D' mm)", '535'], ["Product Depth with door open 90\u02da (D' mm)", '1015']]);
  const size = (d) => `\u25cf Product Dimension: 600mm (W) x 850mm (H) x ${d}mm (D)`;
  assert.deepEqual(D.diff(size(535), washer), []); assert.deepEqual(D.diff(size(475), washer), []);
  assert.equal(D.diff(size(1015), washer).length, 1); assert.equal(D.diff(size(560), washer)[0].lg, '600 x 850 x 535');
});
