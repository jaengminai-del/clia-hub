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
  assert.deepEqual(D.diff(X.TV_TEXT, tv), [{ k: 'size', text: '1441 x 878 x 230', lg: '1441 x 880 x 230' }]);
  assert.deepEqual(D.diff('Dimensions without Stand:\n● 1441 x 826 x 45.1 mm\nPackage: 9 x 9 x 9', tv), []);
  const f = D.specMap({ sections: X.FRIDGE }), own = fridge().text;
  assert.deepEqual(D.diff(own, f), [], 'the draft never disagrees with its own source');
  assert.deepEqual(D.diff('● Net Capacity: 461L (Gross 493L)\n● 3 ticks (376kWh)\n● Dimension (W x D x H): 700 x 725 x 1845 mm', f), []);
  assert.deepEqual(D.diff('● Net Capacity: 451L\n● 4 ticks (376kWh)', f).map((x) => x.k), ['capacity', 'ticks']);
  const mon = new Map([['Resolution', '3840 x 2160'], ['Panel Type', 'IPS'], ['Refresh Rate (Max.) [Hz]', '240'], ['Contrast Ratio (Typ.)', '1500000:1'], ['Weight with Stand [kg]', '3.9kg']]);
  assert.deepEqual(D.diff('● Refresh Rate: UHD 240Hz - FHD 480Hz\n● Contrast Ratio: 1,500,000:1\n● 31.5" (3840 x 2160)', mon), []);
  assert.deepEqual(D.diff('Weight (kg):\n● With Stand: 4.2', mon).map((x) => x.lg), ['3.9kg']);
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
  await pg.waitForFunction(() => [...document.querySelectorAll('.rv-it .gd-st')].some((x) => /Text \(2\)/.test(x.textContent)));
  // filter: only the listings with a text note · Select all leaves them out · with the filter on it takes them
  const chip = pg.locator('[data-tx]'), on = () => pg.locator('.rv-it.rv-on').count(), vis = () => pg.locator('.rv-it:not([hidden]) .gd-mo').allTextContents();
  assert.match(await chip.textContent(), /^Text to check1$/);
  const all = await vis();
  await pg.click('#rvSel'); await pg.waitForSelector('#rvToast:not([hidden])');
  assert.match(await pg.locator('#rvToast').textContent(), /1 left out: text to check/);
  assert.equal(await on(), all.length - 1);
  assert.equal(await pg.locator('.rv-it.rv-on', { hasText: 'GN-B392PLGB' }).count(), 0);
  assert.equal(await pg.locator('#rvSel').getAttribute('aria-checked'), 'true');
  await shot('sg-draft-list.png');
  await pg.click('#rvSel'); assert.equal(await on(), 0);
  await chip.click();
  assert.deepEqual(await vis(), ['GN-B392PLGB']); assert.equal(new URL(pg.url()).searchParams.get('tx'), '1');
  await pg.click('#rvSel'); assert.equal(await on(), 1);
  await shot('sg-draft-filter.png');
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
    else assert.equal(await pg.locator('.rv-it.rv-on .gd-st', { hasText: 'Pending' }).count(), 0);
    await c.close();
  }
});
