// Shopee 에 넣을 이미지 고르기 (2026-12-24, bulk-images.js · bulk/bulk-images.js) — 합성 작업(Shopee TH 13장 + Lazada 묶음, Shopee SG). lg.com · 버킷 요청 없음
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|SMTP_)/.test(k)) delete process.env[k];
Object.assign(process.env, { APPROVAL_GATE: '0', REVIEW_PREWARM: '0', REVIEW_UPGRADE_CONC: '0' });
const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { once } = require('events');
const express = require('express'), JSZip = require('jszip');
const crawler = require('../crawler-routes'), OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-images-')); crawler.OUT_DIR = OUT;
const jobs = require('../bulk-jobs'), share = require('../bulk-share'), I = require('../bulk-images');
let pw = null; try { pw = require('playwright'); } catch (_) {}
const SL = path.join(__dirname, '..', 'media-cache', 'slices'), sha = (t) => crypto.createHash('sha256').update(t).digest('hex'), HOST = 'https://clia.lge-d2c.com';
const H = crypto.randomBytes(10).toString('hex'), H2 = crypto.randomBytes(10).toString('hex'), H3 = crypto.randomBytes(10).toString('hex'), dirs = [], ids = [], sheet = 'xl/worksheets/sheet1.xml';
const f = (n) => `slice-${String(n).padStart(2, '0')}.jpg`, urls = (h, n) => Array.from({ length: n }, (_, k) => `${HOST}/media/slices/${h}/${f(k + 1)}`);
// 섹션: s3 은 3·4 번에 걸침, 스펙 표는 12·13 번. 13 번에 못 받은 그림
function slices(h, n, body = (k) => 'image ' + k) {
  const d = path.join(SL, h); dirs.push(d); fs.mkdirSync(d, { recursive: true });
  for (let k = 1; k <= n; k++) fs.writeFileSync(path.join(d, f(k)), body(k));
  const r = (slice) => ({ slice, x: 0, y: 0, w: 1, h: 1 });
  fs.writeFileSync(path.join(d, 'manifest.json'), JSON.stringify({ images_loaded: '9/10', images: Array.from({ length: n }, (_, k) => ({ file: f(k + 1), width: 1000, height: 1200 })),
    broken: [{ src: 'https://example.test/x.jpg', slice: 13, x: 0, y: 0, w: 1, h: 0.2 }], sections: { s3: [r(3), r(4)], s10: [r(10)] }, spec_tables: [{ sourceKeys: ['sp'], part: 0, rows: [], regions: [r(12), r(13)] }] }));
}
async function seed(ch, cc, text) {
  const id = crypto.randomBytes(8).toString('hex'), zip = new JSZip(); ids.push(id);
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Test" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file(sheet, '<worksheet><sheetData><row r="2"><c r="A2" t="inlineStr"><is><t>old words</t></is></c></row></sheetData></worksheet>');
  await jobs.saveUpload(id, await zip.generateAsync({ type: 'nodebuffer' }), {});
  const url = `https://www.lg.com/${cc}/washers/fv1412s2b/`, slug = crawler.slugify(url), all = urls(H, 13), used = ch === 'shopee' ? all.slice(0, 12) : all;
  const tx = ch === 'shopee' ? text.replace('IMAGES', used.join('\n')) : `<p>Words</p>\n${used.map((u) => `<img src="${u}">`).join('')}`;
  const j = { id, upload: id, status: 'ready', channel: ch, country: cc, sheet, descCol: 1, check: { skipModels: 0 }, outName: 'x.xlsx', at: Date.now(), base: HOST,
    items: [{ row: 2, slug, model: 'FV1412S2B', url, status: 'ok', unified: true, hash: H, contentDigest: sha(tx), imgs: used, images: used.length, allImages: 13, summaryErr: '',
      ai: ch === 'shopee' ? [{ k: 'img', ok: true, n: 0, issues: [] }, { k: 'sum', ok: true }, { k: 'n12', ok: false, cut: true, used: 12, all: 13 }] : [] }] };
  fs.mkdirSync(path.join(OUT, slug), { recursive: true }); fs.writeFileSync(path.join(OUT, slug, 'mirror.json'), '{"sections": []}');
  fs.writeFileSync(path.join(jobs.DIR, id, `texts-${id}.json`), JSON.stringify({ 2: tx })); await jobs._writeResult(j, new Map([[2, tx]]));
  fs.mkdirSync(path.join(jobs.DIR, 'jobs'), { recursive: true }); fs.writeFileSync(path.join(jobs.DIR, 'jobs', `${id}.json`), JSON.stringify(j));
  return id;
}
require('../slice-preview').ensure = async () => {};   // 합성 그림이라 작은 사본은 만들지 않는다
let srv, base, th, lz, sg;
const J = (id) => `${base}/api/v1/bulk/jobs/${id}`, post = async (u, b) => { const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { s: r.status, ...(await r.json()) }; };
const item = async (id) => (await jobs.getJob(id)).items[0];
const cell = (id) => JSON.parse(fs.readFileSync(path.join(jobs.DIR, id, `texts-${id}.json`), 'utf8'))['2'];
const nums = (t) => [...t.matchAll(/slice-(\d+)/g)].map((m) => +m[1]);
before(async () => {
  slices(H, 13);
  th = await seed('shopee', 'th', 'Summary  words\n\nIMAGES\n\nDetails below'); lz = await seed('lazada', 'th'); sg = await seed('shopee', 'sg', 'People words\n\nIMAGES\nReturn policy');
  const app = express(); app.use(express.json()); app.use(require('../bulk-routes').router); app.use(I.router); app.use(require('../bulk-missing').router); app.use(share.router); app.use(require('../review-log').router); app.use(require('../review').router);
  // 서버가 자기에게 부르는 것: PDP 만들기 · 그리기 (합성). 다시 그리면 위에 한 장이 늘어난다
  app.post('/api/ebay-generate', (q, s) => s.json({ success: true, html: '<div class="lg-container"><section><h2>One</h2><p>Words</p></section></div>' }));
  app.post('/api/v1/slice-html', (q, s) => s.json({ hash: H3, count: 14, urls: urls(H3, 14), html: '', images_loaded: '0/0', specTables: [], sections: Object.fromEntries([...String(q.body.html).matchAll(/data-pdp-section="(clia:[^"]+)"/g)].map((m) => [m[1], [{ slice: 14, x: 0, y: 0.2, w: 1, h: 0.1 }]])) }));
  app.post('/api/pcg-vision', (q, s) => s.json({ sections: [] }));
  app.use(express.static(path.join(__dirname, '..')));
  srv = app.listen(0, '127.0.0.1'); await once(srv, 'listening'); base = `http://127.0.0.1:${srv.address().port}`; process.env.BULK_API_BASE = base;
});
after(() => {
  srv.close(); srv.closeAllConnections();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(OUT, { recursive: true, force: true });
  for (const id of ids) { fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }); fs.rmSync(path.join(jobs.DIR, 'jobs', `${id}.json`), { force: true }); }
  const g = path.join(jobs.DIR, 'groups'); for (const x of fs.existsSync(g) ? fs.readdirSync(g) : []) if (ids.some((id) => fs.readFileSync(path.join(g, x), 'utf8').includes(id))) fs.rmSync(path.join(g, x), { force: true });
});

test('take an image out: the cut image goes into the Excel, words stay the same, the checks follow the images', async () => {
  const v = await (await fetch(J(th) + '/images?row=2')).json();
  assert.deepEqual(v, { hash: H, all: 13, max: 12, out: [], links: [3, 12] });
  const r = await post(J(th) + '/images', { row: 2, hash: H, out: [10] }); assert.equal(r.s, 200, JSON.stringify(r)); assert.equal(r.images, 12);
  const t = cell(th), it = await item(th);
  assert.deepEqual(nums(t), [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13]);
  assert.ok(t.startsWith('Summary  words\n\nhttps://') && t.endsWith('.jpg\n\nDetails below'));
  assert.deepEqual(it.imgs, urls(H, 13).filter((_, k) => k !== 9)); assert.equal(it.images, 12); assert.equal(it.contentDigest, sha(t));
  const n12 = it.ai.find((a) => a.k === 'n12'); assert.deepEqual([n12.ok, n12.used, n12.all, n12.out], [true, 12, 12, [10]]);
  const img = it.ai.find((a) => a.k === 'img'); assert.equal(img.ok, false, 'the broken picture in image 13 is checked now'); assert.equal(img.at[0].slice ?? img.at[0].regions[0].slice, 12, 'at its place in the Excel');
  assert.ok(it.ai.some((a) => a.k === 'sum' && a.ok)); assert.ok(!it.flags.some((x) => x.code === 'over12'));
  // 두 장을 빼면 11장 · 다시 넣으면 처음 그대로
  assert.equal((await post(J(th) + '/images', { row: 2, hash: H, out: [3, 10] })).images, 11);
  assert.equal((await post(J(th) + '/images', { row: 2, hash: H, out: [] })).s, 200);
  assert.deepEqual(nums(cell(th)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]); assert.equal((await item(th)).outImgs, undefined);
  assert.equal((await item(th)).ai.find((a) => a.k === 'n12').ok, false);
});

test('refused: old images, everything out, approved, Lazada; a change request keeps its marks on the same image', async () => {
  const p = (b, id = th) => post(J(id) + '/images', { row: 2, hash: H, out: [2], ...b });
  assert.equal((await p({ hash: H2 })).code, 'changed'); assert.equal((await p({ out: Array.from({ length: 13 }, (_, k) => k + 1) })).code, 'empty');
  assert.equal((await p({ out: [14] })).s, 400); assert.equal((await p({ out: ['2'] })).s, 400); assert.equal((await p({}, lz)).s, 404); assert.equal((await p({ row: 9 })).s, 404);
  const it = await item(th); it.check = 'ok'; assert.equal((await p({})).code, 'approved');
  const a = (n, slice) => ({ n, x: 0.1, y: 0.1, w: 0.2, h: 0.1, slice, sy: 0.5, slice2: slice, sy2: 0.6, comment: 'c' + n });
  it.check = 'changes'; it.change = { comment: '', annotations: [a(1, 5), a(2, 2)] };
  assert.equal((await p({})).s, 200);
  const x = await item(th); assert.equal(x.check, 'changes'); assert.deepEqual(x.change.annotations.map((y) => [y.slice, y.comment]), [[4, 'c1'], [null, 'c2']]);
  x.check = null; delete x.change; await p({ out: [] });
});

test('drawn again: only an image that looks the same stays out', async () => {
  const sl = (h, n) => ({ hash: h, urls: urls(h, n) }), rec = await I.record(sl(H, 13), [3, 10]);
  assert.equal(await I.carry(sl(H, 13), rec), rec);
  slices(H2, 14, (k) => (k === 1 ? 'new' : k === 11 ? 'changed' : 'image ' + (k - 1)));   // 맨 위에 한 장이 늘고, 옛 10번은 내용이 달라졌다
  assert.deepEqual((await I.carry(sl(H2, 14), rec)).list.map((x) => x.n), [4]);
});

test('Singapore: the words stay; saving words in Review keeps the images', async () => {
  assert.equal((await post(J(sg) + '/images', { row: 2, hash: H, out: [1] })).s, 200);
  assert.deepEqual(nums(cell(sg)), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]); assert.ok(cell(sg).startsWith('People words\n\nhttps://') && cell(sg).endsWith('.jpg\nReturn policy'));
  const r = await jobs.textSave(await jobs.getJob(sg), 2, 'New words', 'x', 'y'); assert.ok(r.ok, JSON.stringify(r));
  assert.ok(cell(sg).startsWith('New words')); assert.equal(nums(cell(sg)).length, 12, 'CLIA image lines are kept');
});

test('together with Add to PDP: drawn again with one more image, the same image stays out and the added part is found', async () => {
  const id = await seed('shopee', 'th', 'Words\n\nIMAGES'), old = require('../image-cache').settle; require('../image-cache').settle = async () => {};
  slices(H3, 14, (k) => (k === 1 ? 'new' : 'image ' + (k - 1)));
  assert.equal((await post(J(id) + '/images', { row: 2, hash: H, out: [10] })).s, 200);
  const r = await post(J(id) + '/missing', { row: 2, add: { box: { x: 0, y: 900, w: 960, h: 300 }, text: 'Big headline', head: 'Big headline', img: '', after: { first: true } } }); assert.equal(r.s, 200, JSON.stringify(r));
  let it; for (let k = 0; k < 100; k++) { it = await item(id); if (it.hash === H3 && !it.fixing) break; await new Promise((ok) => setTimeout(ok, 50)); }
  require('../image-cache').settle = old;
  assert.equal(it.hash, H3, JSON.stringify(it.missErr)); assert.deepEqual(it.outImgs.list.map((x) => x.n), [11]); assert.deepEqual(it.ai.find((a) => a.k === 'n12').out, [11]);
  assert.deepEqual(nums(cell(id)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13]); assert.equal(it.added[0].regions[0].slice, 13, 'image 14 is the 13th of the kept images');
  assert.equal(it.ai.find((a) => a.k === 'n12').ok, false, 'image 14 does not fit now, so the note shows again');
});

test('window: one size whatever is chosen, the next image moves in, saved for Shopee only', { skip: !pw && 'playwright not installed', timeout: 90000 }, async (t) => {
  const mf = path.join(SL, H, 'manifest.json'), m = JSON.parse(fs.readFileSync(mf, 'utf8')); m.broken = []; m.images_loaded = '10/10'; fs.writeFileSync(mf, JSON.stringify(m));
  const g = await post(base + '/api/v1/bulk/groups', { country: 'th', jobs: { shopee: th, lazada: lz } });
  const b = await pw.chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {}); t.after(() => b.close());
  const pg = await (await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: +process.env.SHOT_DPR || 1, reducedMotion: 'reduce' })).newPage(), errors = []; pg.on('pageerror', (e) => errors.push(e.message)); pg.setDefaultTimeout(12000);
  await pg.route('**/media/slices*/**', (r) => { const n = /slice-(\d+)/.exec(r.request().url())[1], p = process.env.SHOT_IMG && path.join(process.env.SHOT_IMG, n + '.jpg'); return p ? r.fulfill({ path: p }) : r.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1500"><rect width="1000" height="1500" fill="#cde"/><text x="400" y="800" font-size="300">${+n}</text></svg>` }); });
  const shot = async (n) => { if (process.env.SHOT_DIR) { await pg.waitForTimeout(400); await pg.screenshot({ path: path.join(process.env.SHOT_DIR, n + '.png') }); } };
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${g.id}&step=review&view=one`);
  await pg.waitForSelector('#dkCmp:not([hidden]) .dk-pickb'); await shot('1-card'); await pg.click('.dk-pickb');
  await pg.waitForFunction(() => document.querySelectorAll('#biWin .bi-c').length === 13 && [...document.querySelectorAll('#biWin img')].every((x) => x.complete));
  const size = () => pg.evaluate(() => { const r = document.querySelector('.bi-box').getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round) + ''; });
  const label = (n) => pg.textContent(`.bi-c[data-n="${n}"] .bi-t span`), s0 = await size(); await shot('2-open');
  const checked = () => pg.evaluate(() => [...document.querySelectorAll('.bi-c')].filter((b) => b.classList.contains('on') && b.getAttribute('aria-pressed') === 'true' && getComputedStyle(b.querySelector('img')).opacity === '1').map((b) => +b.dataset.n));
  assert.deepEqual(await checked(), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'the first 12 are checked');
  assert.equal(await label(13), 'Not in Excel'); assert.ok(await pg.isDisabled('#biWin [data-b="ok"]')); assert.ok(await pg.isDisabled('.bi-c[data-n="13"]'));
  await pg.click('.bi-c[data-n="3"]'); assert.deepEqual(await checked(), [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], '3 is unchecked, 13 is bright and checked'); assert.equal(await label(3), 'Taken out'); assert.equal(await label(13), 'Now in Excel'); assert.equal(await pg.textContent('.bi-c[data-n="3"] .bi-w'), 'This part continues in image\u00a04'); assert.equal(await size(), s0); await shot('4-warn');
  await pg.click('.bi-c[data-n="3"]'); assert.equal(await label(3), ''); assert.ok(await pg.isDisabled('#biWin [data-b="ok"]'));
  await pg.click('.bi-c[data-n="10"]'); assert.equal(await size(), s0); await shot('3-taken'); assert.equal(await pg.textContent('.bi-n'), '12 of 12 images in Excel');
  await pg.keyboard.press('ArrowRight'); assert.equal(await pg.locator('#biWin').count(), 1);
  await pg.click('#biWin [data-b="ok"]'); await pg.waitForSelector('#biWin', { state: 'detached' }); await pg.waitForSelector('#rvToast:not([hidden])');
  await pg.waitForSelector('.dk-cmp-box.dk-info'); assert.match(await pg.textContent('#dkCmp'), /Images chosen for Shopee.*Taken out: image 10/); await shot('5-saved');
  assert.deepEqual(nums(cell(th)).slice(8), [9, 11, 12, 13]); assert.equal(nums(cell(lz)).length, 13);
  assert.equal(await pg.locator('.dk-on .ck-cut').count(), 0);
  await pg.click('.dk-pickb'); await pg.waitForSelector('#biWin'); assert.equal(await label(10), 'Taken out'); await pg.keyboard.press('Escape'); await pg.waitForSelector('#biWin', { state: 'detached' });
  // 저장 알림의 Undo: 저장 전에 골랐던 그대로 (2026-12-30)
  await pg.click('.dk-pickb'); await pg.waitForFunction(() => document.querySelector('.bi-n')?.textContent); await pg.click('.bi-c[data-n="2"]'); await pg.waitForSelector('#biWin [data-b="ok"]:not(:disabled)');
  await pg.click('#biWin [data-b="ok"]'); await pg.waitForSelector('#rvToast:not([hidden]) button'); await shot('6-undo'); assert.ok(!nums(cell(th)).includes(2));
  await pg.click('#rvToast button'); await pg.waitForFunction(() => /^Undone/.test(document.querySelector('#rvToast span').textContent));
  assert.deepEqual(nums(cell(th)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13]);
  assert.deepEqual(errors, []);
});
