// Write PDP info, Singapore: draft, save, many products, undo, exports (2026-12-22, sg-listing.js · clia/clia-sgtext.js)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { spawn } = require('node:child_process');
let pw = null; try { pw = require('playwright'); } catch (_) {}
const A = 'https://www.lg.com/sg/refrigerators/top-freezer/gt-aa100py/', slugA = 'www-lg-com-sg-refrigerators-top-freezer-gt-aa100py', slugB = slugA.replace('aa100', 'bb200'), slugC = 'www-lg-com-sg-washing-machines-front-load-fv-cc300w';
function start(t, env = {}) {
  return new Promise((ok, no) => {
    const c = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'sg-listing-server.cjs')], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, SG_TEXT_SECTIONS: '', ...env } });
    t.after(() => c.kill()); let b = '';
    c.stdout.on('data', (d) => { b += d; const l = b.split('\n').find((x) => x.startsWith('{')); if (l && b.includes('\n', b.indexOf(l))) ok(JSON.parse(l)); });
    c.on('exit', () => no(new Error('server stopped')));
  });
}
function client(port) {
  const base = `http://127.0.0.1:${port}`, j = async (u, o) => { const r = await fetch(base + u, o); return { status: r.status, d: await r.json() }; };
  return { base, get: (u) => j(u), list: async () => new Map((await j('/api/v1/sg-text?country=sg')).d.products.map((p) => [p.slug, p])),
    post: (b) => j('/api/v1/sg-text', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ country: 'sg', ...b }) }) };
}

test('list: Singapore only, a draft where there is one, nothing in an export before Save', async (t) => {
  const { port } = await start(t), c = client(port), m = await c.list();
  assert.deepEqual([...m.keys()].sort(), [slugA, slugB, slugC].sort());
  const a = m.get(slugA); assert.equal(a.saved, false); assert.match(a.text, /Net Capacity: 461L/); assert.ok(a.marks.length > 5); assert.deepEqual(a.notes.need, ['warranty', 'returns', 'fixed']);
  assert.equal(m.get(slugC).text, ''); assert.deepEqual(m.get(slugC).notes.need, ['copy', 'warranty', 'returns', 'fixed']);
  assert.deepEqual((await c.get('/api/v1/listing/shopee?url=' + A)).d, { top: '', bottom: '' });
  assert.equal((await c.get('/api/v1/sg-text')).status, 400); assert.equal((await c.post({ country: 'th', slug: slugA, text: 'x' })).status, 400);
  assert.equal((await c.post({ slug: slugA.replace('-sg-', '-th-').replace('aa100', 'dd400'), text: 'x' })).status, 404, 'another country is not reachable');
  assert.equal((await c.post({ slug: slugC, text: ' \n' })).status, 400);
  assert.equal((await c.post({ slug: '../x', text: 'x' })).status, 404);
});

test('save: the exact words go to Shopee, the same words split into cards go to Lazada; what a person saw is not asked again', async (t) => {
  const { port } = await start(t), c = client(port), a = (await c.list()).get(slugA), text = a.text + '\n\nWarranty:\n● 2 years general warranty\n\nNote:\n● Own line <b>&</b>';
  const r = await c.post({ slug: slugA, text }); assert.equal(r.status, 200); assert.equal(r.d.products[0].saved, true); assert.equal(r.d.products[0].notes, null); assert.equal(r.d.products[0].text, text);
  const sh = (await c.get('/api/v1/listing/shopee?url=' + A)).d; assert.equal(sh.top, text); assert.equal(sh.bottom, ''); assert.ok(sh.max > 5000);
  assert.equal((await c.get('/api/v1/listing/text?url=' + A)).d.text, text + '\n');
  const cur = (await c.get('/api/v1/listing?url=' + A)).d; assert.equal(cur.record.versions.length, 1);
  const f = cur.current.fields; assert.match(f.promotion, /^- Free Delivery/); assert.match(f.details, /● Product Description\n- Top Freezer Refrigerator/); assert.match(f.details, /2 years general warranty/); assert.match(f.details, /Own line <b>/);
  await c.post({ slug: slugA, text }); assert.equal((await c.get('/api/v1/listing?url=' + A)).d.record.versions.length, 1, 'the same words are not a new version');
  // a changed number is asked again
  const b = await c.post({ slugs: [slugA], section: 'note', body: '● 4 ticks', add: true }); assert.equal(b.d.changed, 1);
});

test('no word is lost in the Lazada cards', () => {
  const S = require('../sg-listing'), sg = require('../sg-text'), rows = require('./fixtures/shopee-sg-rows.cjs');
  const words = (s) => s.replace(/https?:\S+/g, '').replace(/[●•\-:\s]+/g, ' ').trim().split(' ').sort();
  for (const k of ['A', 'B', 'C', 'LONG']) {
    const x = sg.build(rows[k], {}).text, { fields, titles } = S.toFields(x), out = words(Object.values(fields).join('\n') + '\n' + Object.values(titles).join('\n')), left = [...out];
    const miss = words(x).filter((w) => { const i = left.indexOf(w); if (i < 0) return true; left.splice(i, 1); return false; });
    assert.ok(miss.every((w) => /^(Promotion|Details|Pre|order|Redemption)$/i.test(w)), k + ' ' + miss.join(' '));   // section names are the card title
  }
});

test('many products: add once, the rest of each text stays, undo puts everything back (also "never saved")', async (t) => {
  const { port } = await start(t), c = client(port), before = await c.list(), line = '● FREE $50 voucher';
  await c.post({ slug: slugB, text: before.get(slugB).text + '\n\nNote:\n● B only' });
  const r = (await c.post({ slugs: [slugA, slugB, slugC, 'nope'], section: 'promotion', body: line, add: true })).d;
  assert.equal(r.changed, 3); assert.equal(r.skipped.length, 1);
  const m = await c.list(); assert.match(m.get(slugA).sections.promotion, /Free Delivery[\s\S]*FREE \$50 voucher$/); assert.match(m.get(slugB).text, /B only/); assert.equal(m.get(slugC).sections.promotion, line);
  assert.equal((await c.post({ slugs: [slugA, slugB], section: 'promotion', body: line, add: true })).d.same, 2);
  await c.post({ slug: slugB, text: m.get(slugB).text + ' later' });
  const z = (await c.post({ undo: r.undo })).d; assert.equal(z.changed, 2); assert.equal(z.skipped.length, 1, 'a product changed since is left as it is');
  const e = await c.list(); assert.equal(e.get(slugA).saved, false); assert.equal(e.get(slugA).text, before.get(slugA).text); assert.equal(e.get(slugC).text, ''); assert.match(e.get(slugB).text, /later$/);
});

test('the old five-field text is where writing starts; the index loss or an unreadable record is never "nothing saved"', async (t) => {
  const { port, dir } = await start(t), c = client(port);
  await fetch(`${c.base}/api/v1/listing`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: A, corp: 'sg', fields: { promotion: '● Old promo\n\n● Two', details: 'Old details' } }) });
  const a = (await c.list()).get(slugA); assert.equal(a.saved, false); assert.equal(a.text, 'Promotion Details:\n● Old promo\n● Two\n\nProduct Details:\nOld details');
  assert.match((await c.get('/api/v1/listing/shopee?url=' + A)).d.bottom, /Old details/);
  fs.rmSync(path.join(dir, 'texts', 'products', slugA + '.json'));
  assert.ok((await c.list()).get(slugA).error); assert.equal((await c.post({ slug: slugA, text: 'x' })).status, 500);
});

test('screen: product page → window → one product, many products, undo, close saves', { skip: !pw && 'playwright not installed', timeout: 120000 }, async (t) => {
  let br; try { br = await pw.chromium.launch(); } catch (_) { try { br = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); } catch (e) { t.skip('no browser'); return; } }
  t.after(() => br.close());
  const { port } = await start(t, { SG_TEXT_SECTIONS: '1' }), api = client(port);
  const cx = await br.newContext({ viewport: { width: 1440, height: 900 } }), pg = await cx.newPage(), errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await cx.route('https://**', (r) => r.abort());
  await cx.addInitScript(() => { sessionStorage.setItem('clia_corp', 'sg'); sessionStorage.setItem('clia_user', 'Demo'); });
  const shot = (n) => (process.env.REVIEW_SHOT_DIR ? pg.screenshot({ path: path.join(process.env.REVIEW_SHOT_DIR, n) }) : null);
  await pg.goto(`${api.base}/clia/`); await pg.waitForFunction(() => typeof fltCorpRows === 'function' && fltCorpRows().length >= 3, null, { timeout: 20000 });
  await pg.evaluate(() => { document.getElementById('loginView').classList.add('hidden'); sel(fltCorpRows().find((x) => /AA100/i.test(x.id)).id); });
  // the button is over the product list, above the bulk uploads — not on the product's page
  const look = await pg.evaluate(() => { const r = (x) => document.querySelector(x).getBoundingClientRect(), a = r('#sgtBtn'), b = r('#bulkShopee'), c = r('#bulkLazada'); return [document.querySelector('#sgtBtn').textContent, a.bottom < b.top, a.left === b.left, a.right === c.right, a.height === b.height, document.querySelectorAll('.dt .sgt').length]; });
  assert.deepEqual(look, ['Write PDP info', true, true, true, true, 0]);
  await shot('sgl-page.png');
  await pg.click('#sgtBtn'); await pg.waitForSelector('.pt-in .pt-i.on');
  assert.equal(await pg.textContent('#ptT'), 'GT-AA100PY'); assert.equal(await pg.textContent('#ptGo'), 'Save'); assert.deepEqual(await pg.locator('.pt-f').evaluateAll((x) => x.map((y) => y.dataset.k)), ['warranty', 'returns', 'promotion', 'copy', 'fx-d', 'fx-a', 'fx-x'], 'the whole description is one box'); assert.match(await pg.textContent('[data-k=copy] .pt-hd >> nth=1'), /Key Features/); assert.equal(await pg.locator('.pt-l input[type=checkbox]').count(), 0, 'one product: no ticks'); assert.deepEqual(await pg.locator('.pt-todo').evaluateAll((x) => x.map((y) => y.dataset.k)), ['warranty', 'returns']); assert.match(await pg.textContent('#ptS'), /2 left/); await shot('sgl-one.png');
  const at = async () => { const b = await pg.locator('#ptGo').boundingBox(); return [b.x, b.y, b.width].map(Math.round).join(); }, pos = await at();
  await pg.click('#ptGo'); await pg.waitForFunction(() => document.querySelector('#ptS').textContent === 'Saved'); assert.equal(await pg.isDisabled('#ptGo'), true);
  // many: the added line is bold with "+", not green (green = CLIA's words)
  await pg.click('[data-m="1"]'); assert.match(await pg.textContent('#ptB'), /Select products on the left/); assert.equal(await pg.isDisabled('#ptGo'), true);
  await pg.locator('.pt-g input').first().check(); await pg.fill('#ptX', '● FREE $50 voucher');
  assert.equal(await at(), pos); assert.equal(await pg.textContent('#ptGo'), 'Apply to 2');
  const css = await pg.evaluate(() => { const m = document.querySelector('.pt-pv mark'), s = getComputedStyle(m); return [s.backgroundColor, s.fontWeight, getComputedStyle(m, '::before').content]; });
  assert.equal(css[0], 'rgba(0, 0, 0, 0)'); assert.ok(+css[1] >= 700); assert.equal(css[2], '"+ "'); await shot('sgl-many.png');
  await pg.click('#ptGo'); await pg.waitForSelector('.pt-toast:not([hidden]) button'); assert.match(await pg.textContent('.pt-toast'), /Text changed on 2 products/);
  assert.match((await api.list()).get(slugB).sections.promotion, /voucher/);
  await pg.click('.pt-toast button'); await pg.waitForFunction(() => /put back on 2/.test(document.querySelector('.pt-toast').textContent)); assert.equal((await api.list()).get(slugB).saved, false);
  // a product with no draft: empty, nothing to save yet; closing keeps what was written
  await pg.click('[data-m="0"]'); await pg.fill('#ptQ', 'cc300'); await pg.click('.pt-i button'); await pg.waitForFunction(() => document.querySelector('#ptT').textContent === 'FV-CC300W');
  await pg.click('[data-k=copy] .pt-v'); await pg.keyboard.type('Washer words'); await pg.keyboard.press('Escape'); await pg.waitForSelector('.lx-ov', { state: 'detached' });
  assert.match((await api.list()).get(slugC).text, /^Product Description:\nWasher words/);
  // a failed save keeps the window and the words
  await pg.click('#sgtBtn'); await pg.waitForSelector('.pt-in .pt-i.on'); await cx.route('**/api/v1/sg-text', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"no"}' }));
  await pg.locator('.pt-t').first().click(); await pg.keyboard.type('X'); await pg.click('.pt-x'); await pg.waitForSelector('#ptS.pt-bad'); assert.equal(await pg.locator('.lx-ov').count(), 1);
  await cx.unroute('**/api/v1/sg-text'); await pg.click('.pt-x'); await pg.waitForSelector('.lx-ov', { state: 'detached' });
  // no product chosen: opens on the first one · another country: no button
  await pg.evaluate(() => { selId = null; }); await pg.click('#sgtBtn'); await pg.waitForSelector('.pt-in .pt-i.on'); await pg.click('.pt-x'); await pg.waitForSelector('.lx-ov', { state: 'detached' });
  // the window's code comes with the list; while the texts are on their way the window is already open, and can be closed and opened again
  assert.equal(await pg.evaluate(() => performance.getEntriesByType('resource').filter((x) => /clia-pdptext\.js/.test(x.name)).length), 1, 'code fetched once');
  let go; const held = new Promise((r) => { go = r; }); await cx.route('**/api/v1/sg-text?*', async (r) => { await held; await r.continue().catch(() => {}); });
  await pg.click('#sgtBtn'); await pg.waitForSelector('.pt-wait', { timeout: 2000 }); await pg.click('.pt-x'); await pg.waitForSelector('.lx-ov', { state: 'detached' });
  await pg.click('#sgtBtn'); await pg.waitForSelector('.pt-wait'); go(); await pg.waitForSelector('.pt-in .pt-i.on'); assert.equal(await pg.locator('.lx-ov').count(), 1); await pg.click('.pt-x'); await pg.waitForSelector('.lx-ov', { state: 'detached' });
  await pg.evaluate(() => { CORP = 'th'; applyCorpUI(); }); assert.equal(await pg.isVisible('#sgtBtn'), false);
  assert.deepEqual(errs, []);
});

test('boxes: a text nobody touched stays the same to the letter; a box fills its own place; a chosen period puts in the standard return text', { skip: !pw && 'playwright not installed', timeout: 60000 }, async (t) => {
  let br; try { br = await pw.chromium.launch(); } catch (_) { try { br = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); } catch (e) { t.skip('no browser'); return; } }
  t.after(() => br.close());
  const sg = require('../sg-text'), D = require('../sg-draft'), X = require('./fixtures/sg-draft-data.cjs'), R = require('./fixtures/shopee-sg-rows.cjs');
  const dr = D.draft({ url: 'https://www.lg.com/sg/refrigerators/x/', title: '', specs: D.specMap({ sections: X.FRIDGE }), features: D.keyFeatures(X.FRIDGE_HTML) });
  const mk = (row, text, d) => { const need = d ? D.needIn(text, d.need, true) : []; return { row, model: 'P' + row, grp: 'Fridge', text, sections: { promotion: sg.getSection(text, 'promotion') }, fixed: sg.fixedRanges(text), marks: d ? D.marksIn(text, d) : [], miss: need, notes: need.length ? { need, diff: [] } : null }; };
  const drafted = sg.build(D.insert('', dr), { delivery: true }).text;
  const texts = [R.A, R.B, R.C, R.LONG, sg.build(R.A).text, '\n\nA:\n\n\n●\u00a0x  \nB:\nC: \n\n', 'Promotion Details:\n\nno heading', '', 'Lines\u200b only\n', D.insert('', dr)].map((x) => x.split('\n').filter((l) => !require('../bulk-shopee').isImgLine(l)).join('\n'));
  texts.push('This is a Pre-Order item\n\nPromotion Details:\n● Gift\n\nProduct Details:\n● 461L Top Freezer in Black Glass\n\nKey Features\n● Fast');
  const ps = [mk(1, drafted, dr), ...texts.map((x, i) => mk(i + 2, x)), mk(50, D.insert('', dr), dr)]; ps.push(ps.splice(texts.length, 1)[0]);
  const pg = await br.newPage(); await pg.setContent('<div id="el"></div>');
  await pg.addScriptTag({ path: require('node:path').join(__dirname, '..', 'shared', 'clia-pdptext.js') });
  const run = (one) => pg.evaluate(async ({ ps, ret, one }) => {
    const el = document.getElementById('el'); el.innerHTML = ''; const out = { dirty: [], saved: [] };
    const P = await window.CliaPdpText.panel({ core: { L: 'en', esc: (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;') }, el, one, order: ['Fridge'], max: 5000, start: 1, name: () => 'Fridge', toast() {}, end() {}, load: async () => ({ auto: true, ret, products: ps }), save: async (r, x) => { out.saved.push([r, x]); } });
    window.P = P; window.out = out;
    const kinds = () => [...el.querySelectorAll('.pt-f')].map((x) => x.dataset.k);
    const tick = () => new Promise((r) => setTimeout(r, 0));
    const f = el.querySelector('[data-f="Fridge"]'); if (f.getAttribute('aria-expanded') === 'false') f.click();
    for (const p of ps) { el.querySelector(`[data-o="${p.row}"]`).click(); await tick(); if (el.querySelector('#ptT').textContent !== p.model) throw new Error('not open ' + p.row); if (P.dirty()) out.dirty.push(p.row); }
    const go = async (r) => { el.querySelector(`[data-o="${r}"]`).click(); await tick(); }, put = (k, v) => { const d = el.querySelector(`[data-k="${k}"] .pt-t`); d.textContent = v; d.dispatchEvent(new Event('input')); };
    await go(ps[ps.length - 1].row); out.pre = kinds();
    await go(1); put('warranty', '2 Years Warranty'); const s = el.querySelector('#ptD'); s.value = '15'; s.onchange(); out.left = el.querySelector('#ptS').textContent; out.red = el.querySelectorAll('.pt-todo').length; await P.keep();
    await go(50); put('warranty', '3 years'); put('copy', 'Only this'); await P.keep();
    return out;
  }, { ps, ret: sg.returnTexts(), one });
  for (const one of [true, false]) {
    const o = await run(one); assert.deepEqual(o.dirty, [], 'untouched'); assert.deepEqual(o.pre, ['text', 'promotion', 'copy'], 'a pre-order line is not the description');
    const [[, a], [, b]] = o.saved;
    assert.equal(o.red, 0); assert.ok(!/left/.test(o.left));
    assert.equal(a, sg.build(drafted.replace('\n\nDelivery & Installation', '\n\nWarranty Period:\n● 2 Years Warranty\n\n' + sg.returnText(15) + '\n\nDelivery & Installation'), { delivery: true }).text, 'the same as CLIA would build it');
    assert.deepEqual(D.needIn(a, dr.need, true), []);
    assert.ok(b.endsWith('\n\nWarranty Period:\n● 3 years')); assert.match(b, /\n\nProduct Description:\nOnly this\n\nWarranty Period:/);
  }
});
