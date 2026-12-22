// New request form and review by campaign (2026-12-22): real routes + Chromium, made-up accounts and pictures only.
//   Skipped where Playwright is not installed. SHOTS=<folder> saves screenshots.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { once } = require('node:events');
const express = require('express');

let pw = null;
try { pw = require('playwright'); } catch (_) {}
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|RESEND_|CLIA_MAIL_FROM$|AUTH_ADMIN_EMAILS$)/.test(k)) delete process.env[k];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-rv-'));
process.env.AUTH_DIR = path.join(TMP, 'auth'); process.env.CAMPAIGNS_DIR = path.join(TMP, 'campaigns');
process.env.CAMPAIGNS_AUTOCRAWL = 'off'; process.env.OBS_SHARED_CRAWL = 'off'; process.env.ACCOUNTS = 'on'; process.env.AUTH_MODE = 'on';
const store = require('../auth/store'), guard = require('../auth/guard'), cs = require('../campaigns-store'), cstore = require('../crawl-store');
const ROOT = path.join(__dirname, '..');
const ACC = [
  { id: 'u_mth', email: 'manager.th@example.com', name: 'Mana TH', role: 'manager', corps: ['th'] },
  { id: 'u_eth', email: 'editor.th@hsad.co.kr', name: 'Eddy TH', role: 'editor', corps: ['th'] },
  { id: 'u_vth', email: 'viewer.th@example.com', name: 'Vic TH', role: 'viewer', corps: ['th'] },
];
function png(w, h, c) {
  const crc = (b) => { let r = ~0; for (const x of b) { r ^= x; for (let i = 0; i < 8; i++) r = r & 1 ? 0xedb88320 ^ (r >>> 1) : r >>> 1; } return ~r >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4), e = Buffer.alloc(4), td = Buffer.concat([Buffer.from(t), d]); l.writeUInt32BE(d.length); e.writeUInt32BE(crc(td)); return Buffer.concat([l, td, e]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, c); for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('request form, then review one campaign as a whole: comment on two contents, send together, compare v2, PDP page, approve all', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  fs.mkdirSync(process.env.AUTH_DIR, { recursive: true }); fs.mkdirSync(process.env.CAMPAIGNS_DIR, { recursive: true });
  const now = Date.now();
  fs.writeFileSync(path.join(process.env.AUTH_DIR, 'accounts.json'), JSON.stringify({ accounts: ACC.map((a) => ({ status: 'active', createdAt: now, updatedAt: now, pw: { alg: 'none' }, ...a, ...(a.role === 'editor' ? { duties: ['produce'] } : {}) })) }));
  store._reset(); cs._reset();
  t.mock.method(cstore, 'putBuffer', async () => {}); t.mock.method(cstore, 'getBuffer', async () => null);
  await store.load();
  const sid = Object.fromEntries(ACC.map((a) => [a.id, store.newSession(a.id)]));
  const a = express(); a.use(express.json()); a.use(guard.middleware);
  a.get('/api/v1/products', (q, r) => r.json({ products: [{ url: 'https://www.lg.com/th/tv/tv-a/', title: 'LG OLED TV A', thumb: '/shared/assets/lg-logo.svg' }] }));
  a.use(require('../campaigns-routes').router);
  a.use(require('../auth/routes').router || ((q, r, n) => n()));
  for (const m of ['home', 'contents']) a.use('/' + m, express.static(path.join(ROOT, 'campaign')));
  for (const d of ['shared', 'css']) a.use('/' + d, express.static(path.join(ROOT, d)));
  a.use('/fonts', express.static(path.join(ROOT, 'fonts')));
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const br = await pw.chromium.launch().catch(() => pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }));
  t.after(async () => { await br.close(); await new Promise((r) => server.close(r)); });
  const errors = [];
  const open = async (as, size = { width: 1440, height: 900 }) => { const x = await br.newContext({ viewport: size }); await x.addCookies([{ name: guard.COOKIE, value: sid[as], url: base }]); const p = await x.newPage(); p.on('pageerror', (e) => errors.push(e.message)); return p; };
  const shot = (p, n) => process.env.SHOTS ? p.screenshot({ path: path.join(process.env.SHOTS, n + '.png'), fullPage: false }) : null;
  const call = async (p, as, body, type) => { const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': type || 'application/json', Cookie: `${guard.COOKIE}=${sid[as]}` }, body: type ? body : JSON.stringify(body) }); assert.ok(r.ok, `${p} ${r.status} ${r.ok ? '' : await r.text()}`); return r.json(); };
  const one = () => cs.get('REQ-1');

  // ── the form ──
  const pg = await open('u_mth');
  await pg.goto(base + '/home/#new');
  await pg.fill('#f-name', 'Year-End Sale');  await pg.fill('#f-producer', 'HSAD');
  assert.match(await pg.textContent('#needLine'), /Still needed:.*brief.*products.*due dates/);
  await pg.fill('[data-due=banner]', '2099-12-28');
  assert.deepEqual(await pg.locator('[data-due]').evaluateAll((x) => x.map((i) => i.value)), Array(4).fill('2099-12-28'), 'the first date fills the empty ones');
  await pg.fill('[data-due=gallery]', '2099-12-29');
  assert.equal(await pg.inputValue('[data-due=banner]'), '2099-12-28', 'a second date changes only its own');
  await pg.fill('#addUrls', 'https://www.lg.com/th/tv/tv-a/ https://www.lg.com/uk/tv/tv-b/'); await pg.click('[data-addurls]');
  await pg.waitForSelector('.mk-pimg.has img');
  assert.equal(await pg.textContent('[data-ptitle] >> nth=0'), 'LG OLED TV A', 'name and picture from the hub');
  await pg.fill('#f-brief', 'Up to 40% off');
  assert.match(await pg.textContent('#needLine'), /Not an LG\.com page of \w+: TV-B/); assert.equal(await pg.isDisabled('[data-register]'), true);
  await shot(pg, 'form');
  await pg.click('[data-rm="1"]');
  await pg.fill('#addUrls', 'https://www.lg.com/th/laundry/wm-b/'); await pg.click('[data-addurls]');
  await pg.fill('[data-cell="0"][data-col="Sale price"]', '19,990');
  assert.equal(await pg.textContent('#needLine'), 'Ready to send');
  await pg.click('[data-register]'); await pg.waitForSelector('.hm-table');
  assert.deepEqual(Object.fromEntries(Object.entries(one().contents).map(([k, x]) => [k, x.due.slice(8)])), { shopinshop: '28', gallery: '29', banner: '28', pdp: '28' });
  assert.equal(one().brief, 'Up to 40% off');

  // ── the agency sends banner, gallery and PDP; shop-in-shop is not made yet ──
  const up = (k, slot, body, type = 'image/png') => call(`/api/v1/campaigns/REQ-1/contents/${k}/draft?name=${slot}.${type === 'image/png' ? 'png' : 'html'}&slot=${slot}`, 'u_eth', body, type);
  const make = async (c) => { await up('banner', 'pc', png(1200, 300, c)); await up('banner', 'mo', png(702, 320, c)); };
  await make(200); for (const m of ['tv-a', 'wm-b']) { await up('gallery', m, png(1200, 1200, 220)); await up('pdp', m, `<!DOCTYPE html><html><body style="margin:0;width:800px"><h1>${m}</h1><p>Some text about the product</p></body></html>`, 'text/html'); }
  await call('/api/v1/campaigns/REQ-1/send', 'u_eth', { kinds: ['banner', 'gallery', 'pdp'] });

  // ── the list: one row per campaign ──
  await pg.goto(base + '/contents/'); await pg.waitForSelector('.cr-row');
  assert.equal(await pg.locator('.cr-row').count(), 1); assert.match(await pg.textContent('.cr-g h3'), /Ready for you · 1/);
  assert.equal(await pg.locator('.clia-rail-sub').count(), 0, 'no content types in the menu');
  assert.equal(await pg.textContent('[data-nav=contents] .clia-rail-badge'), '1');
  await shot(pg, 'list');

  // ── the campaign: everything on one page ──
  await pg.click('.cr-row'); await pg.waitForSelector('.cr-s');
  assert.deepEqual(await pg.locator('.cr-s h3').allTextContents(), ['Banner', 'Gallery', 'Shop-in-shop', 'PDP']);
  assert.match(await pg.textContent('.cr-hd'), /3 of 4 ready to review/);
  const comment = async (sel, text) => { await pg.locator(sel).click({ position: { x: 60, y: 40 } }); await pg.fill('#pinText', text); await pg.click('[data-pinsave]'); await pg.waitForSelector('#pinText', { state: 'detached' }); };
  await comment('#cr-gallery [data-shot="1"]', 'Show it larger');
  await comment('#cr-banner [data-shot="0"]', 'Smaller headline');
  assert.deepEqual(await pg.locator('.cr-c b').allTextContents(), ['Banner · PC', 'Gallery · WM-B'], 'comments of all contents together');
  assert.deepEqual(await pg.locator('.cr-s .an-m').allTextContents(), ['1', '2'], 'same numbers on the images');
  assert.match(await pg.textContent('.mk-foot'), /2 comments on Banner, Gallery · not sent yet/);
  await pg.evaluate(() => scrollTo(0, 0)); await shot(pg, 'review');
  await pg.click('[data-csend]'); await pg.click('[data-dok]');
  await pg.waitForFunction(() => /1 of 4 ready/.test(document.querySelector('.cr-hd').textContent));
  assert.deepEqual(['banner', 'gallery', 'pdp', 'shopinshop'].map((k) => one().contents[k].status), ['changes', 'changes', 'in_review', 'not_started']);

  // ── PDP opens on its own page, comment there, back to the campaign ──
  await pg.click('.cr-pdp >> nth=1'); await pg.waitForSelector('#pvFrame'); await pg.waitForFunction(() => document.querySelector('#pvFrame').style.visibility === '');
  assert.match(pg.url(), /#review\/REQ-1\/pdp\/wm-b$/); assert.match(await pg.textContent('.pv-p.on'), /WM-B/, 'the product that was clicked');
  await pg.locator('#pvOv').click({ position: { x: 40, y: 40 } }); await pg.fill('#pinText', 'Fix the title'); await pg.click('[data-pinsave]'); await pg.waitForSelector('#pinText', { state: 'detached' });
  await shot(pg, 'pdp');
  await pg.click('#pvBar a'); await pg.waitForSelector('.cr-s');
  assert.match(await pg.textContent('.cr-cm'), /PDP · WM-B[\s\S]*Fix the title/);

  // ── v2 of the banner: compare, old comments still shown, approve what is ready ──
  await make(120); await call('/api/v1/campaigns/REQ-1/send', 'u_eth', { kinds: ['banner'] });
  await pg.reload(); await pg.waitForSelector('.cr-s'); await pg.click('#cr-banner [data-cmp]');
  assert.equal(await pg.locator('#cr-banner figure').count(), 4); assert.match(await pg.textContent('.cr-cm'), /Asked on v1 · Banner/);
  await shot(pg, 'compare');
  await pg.selectOption('#cr-banner [data-ver]', '1'); assert.equal(await pg.locator('#cr-banner [data-approve]').count(), 0, 'only the latest version can be approved');
  await pg.selectOption('#cr-banner [data-ver]', '2');
  await pg.click('[data-capprove]'); assert.match(await pg.textContent('#dlgBox'), /Banner v2, PDP v1.*Gallery, Shop-in-shop still with the agency/); await pg.click('[data-dok]');
  await pg.waitForFunction(() => /With the agency · 2 of 4 approved/.test(document.querySelector('.cr-hd').textContent));
  assert.equal(await pg.locator('.mk-foot').count(), 0, 'nothing left to decide');

  // ── old links, viewer, narrow screen ──
  await pg.goto(base + '/home/'); await pg.goto(base + '/contents/#b/gallery/REQ-1'); await pg.waitForSelector('.cr-s'); assert.match(pg.url(), /#review\/REQ-1$/);
  const v = await open('u_vth'); await v.goto(base + '/home/#review/REQ-1'); await v.waitForSelector('.cr-s');
  assert.equal(await v.locator('[data-approve],[data-req],[data-shot],.mk-foot,[data-delreq]').count(), 0, 'viewer only looks');
  const ph = await open('u_mth', { width: 390, height: 800 });
  for (const h of ['/home/#new', '/contents/', '/contents/#review/REQ-1']) { await ph.goto('about:blank'); await ph.goto(base + h); await ph.waitForSelector('.nr,.cr-row,.cr-s'); assert.ok(await ph.evaluate(() => document.documentElement.scrollWidth <= innerWidth), h + ' fits a phone'); await shot(ph, 'phone' + h.replace(/\W+/g, '-')); }
  assert.deepEqual(errors, []);
});
