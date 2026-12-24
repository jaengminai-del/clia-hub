// 검토하다 찾은 누락 (2026-12-24, bulk-missing.js · bulk-jobs.js missingAdd · shared/pdp-missing.js): 넣기 · 되돌리기 · 다시 시도 · 수정 요청
// 합성 작업 · 합성 모델만 (운영 데이터 없음)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const JSZip = require('jszip');
const express = require('express');
const jobs = require('../bulk-jobs');
const crawler = require('../crawler-routes');
const store = require('../crawl-store');
const xlsx = require('../bulk-xlsx');
const share = require('../bulk-share');
const reviewLog = require('../review-log');
const missing = require('../bulk-missing');
const M = require('../shared/pdp-missing');
const edits = require('../edits');

const sheet = 'xl/worksheets/sheet1.xml';
const sha = (text) => createHash('sha256').update(text).digest('hex');
const wait = async (cond, ms = 5000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };
const MODELS = ['FXA-1001Q', 'FXB-1002Q', 'FXC-1003Q', 'FXD-1004Q'];

const PDP = '<style>.a{}</style><div class="lg-container">\n<section class="lg-listing"><p>Promo</p></section>\n<section class="lg-section"><img alt="" src="https://www.lg.com/x/one-d.jpg"/><h2>One</h2></section>\n<section class="lg-section"><h2>Two</h2><p>Second</p></section>\n</div>';
const ADD = { box: { x: 0, y: 900, w: 960, h: 300 }, text: 'Small line\nBig <headline>\nBody', head: 'Big <headline>', img: 'https://www.lg.com/x/missing-d.jpg', after: { p: 'one-d.jpg', t: 'One', n: 1 } };
const PNG = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(200)]).toString('base64');
async function fixture(t) {
  const id = randomBytes(8).toString('hex');
  const root = path.join(jobs.DIR, id);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-miss-'));
  const oldDir = crawler.OUT_DIR, oldGate = process.env.APPROVAL_GATE, oldFetch = global.fetch;
  crawler.OUT_DIR = dir;
  process.env.APPROVAL_GATE = '0';
  t.after(() => {
    crawler.OUT_DIR = oldDir; global.fetch = oldFetch;
    if (oldGate === undefined) delete process.env.APPROVAL_GATE; else process.env.APPROVAL_GATE = oldGate;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.join(jobs.DIR, 'jobs', id + '.json'), { force: true });
    fs.rmSync(path.join(jobs.DIR, 'events', id + '.jsonl'), { force: true });
  });
  t.mock.method(store, 'putBuffer', async () => {});
  t.mock.method(store, 'getBuffer', async () => null);
  t.mock.method(store, 'pushPaths', async () => 0);
  t.mock.method(store, 'removePaths', async () => 0);
  t.mock.method(require('../image-cache'), 'settle', async () => {});   // lg.com 그림을 미리 받지 않는다
  const urls = MODELS.map((m) => `https://www.lg.com/sg/fixture/${m.toLowerCase()}`);
  for (const u of urls) {
    const d = path.join(dir, crawler.slugify(u));
    fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, 'mirror.json'), '{"sections": []}');
  }
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Test" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file(sheet, '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Product Name</t></is></c></row>' +
    MODELS.map((s, i) => `<row r="${i + 2}"><c r="A${i + 2}" t="inlineStr"><is><t>${s} input</t></is></c></row>`).join('') + '</sheetData></worksheet>');
  await jobs.saveUpload(id, await zip.generateAsync({ type: 'nodebuffer' }), {});
  const j = { id, upload: id, status: 'ready', channel: 'shopee', sheet, descCol: 1, check: {}, items: [], outName: 'fixture.xlsx', base: 'https://example.test' };
  const texts = new Map();
  MODELS.forEach((m, i) => {
    const row = i + 2, text = m + ' PDP';
    texts.set(row, text);
    j.items.push({ row, slug: crawler.slugify(urls[i]), url: urls[i], model: m, status: 'ok', unified: true, hash: sha(text).slice(0, 20), contentDigest: sha(text), ai: [], imgs: [] });
  });
  fs.writeFileSync(path.join(root, 'texts-' + id + '.json'), JSON.stringify(Object.fromEntries(texts)));
  await jobs._writeResult(j, texts);
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(require('../bulk-routes').router);
  app.use(missing.router);
  app.use(share.router);
  app.use(reviewLog.router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  t.mock.method(jobs, 'getJob', async (x) => (x === j.id ? j : null));
  t.mock.method(jobs, 'persistNow', async () => {});
  share._resetIndex();
  const base = 'http://127.0.0.1:' + server.address().port;
  // 서버가 자기 API(슬라이스 그리기)를 부르는 것만 가짜로 — 시험이 부르는 것은 진짜 서버로
  let slices = 0, sliceFail = false, hold = null; const drawn = [];
  global.fetch = async (target, init) => {
    const u = String(target);
    if (u.startsWith(base)) return oldFetch(target, init);
    const route = new URL(u).pathname;
    if (route === '/api/v1/slice-html') {
      if (sliceFail) return Response.json({ error: 'slice server busy (ENOMEM)' }, { status: 503 });
      slices++;
      const list = [`https://example.test/slices/fixed-${slices}/1.jpg`, `https://example.test/slices/fixed-${slices}/2.jpg`];
      const body = JSON.parse(init.body); drawn.push(body.html); if (hold) await hold;
      const sections = Object.fromEntries([...body.html.matchAll(/data-pdp-section="(clia:[^"]+)"/g)].map((m, k) => [m[1], [{ slice: 1, x: 0, y: 0.1 * (k + 1), w: 1, h: 0.1 }]]));
      return Response.json({ html: list.join('\n'), hash: 'fixed' + slices, count: 2, urls: list, images_loaded: '0/0', sections, specTables: [] });
    }
    if (route === '/api/ebay-generate') return Response.json({ html: PDP });
    if (route === '/api/pcg-vision') return Response.json({ sections: [] });
    throw new Error('unexpected fetch ' + route);
  };
  const call = async (method, p, body) => {
    const r = await oldFetch(base + p, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: r.status, json, text, headers: r.headers };
  };
  const ctl = { set sliceFail(v) { sliceFail = v; }, get slices() { return slices; }, drawn, set hold(p) { hold = p; } };
  return { j, call, dir, base, ctl };
}
const reviewedOf = (items) => Object.fromEntries(items.map(({ row, hash, contentDigest }) => [row, { hash, contentDigest }]));

const mis = (j) => `/api/v1/bulk/jobs/${j.id}/missing`;
const editOf = (it, ch = 'shopee') => edits.getEdit(it.slug, ch);

test('module: the section goes after its anchor in LG.com order, text is escaped, and taking it out restores the page exactly', () => {
  const x = { id: 'm1', y: 900, ...ADD }, h = M.insert(PDP, x);
  assert.deepEqual(M.blocks(h).map((b) => b.lines[0]), ['Promo', 'One', 'Small line', 'Two']);
  assert.match(h, /<p class="eyebrow"[^>]*>Small line<\/p>\s*<h2[^>]*>Big &lt;headline&gt;<\/h2>\s*<p style[^>]*>Body<\/p>/);
  assert.equal(M.remove(h, 'm1'), PDP);
  // 같은 자리에 둘: LG.com 의 위아래 순서대로, 어느 것을 먼저 넣어도
  const y = { ...x, id: 'm2', y: 500, text: 'Earlier' }, both = M.insert(h, y);
  assert.deepEqual(M.blocks(both).map((b) => b.add), ['', '', 'm2', 'm1', '']);
  assert.equal(M.remove(M.remove(both, 'm1'), 'm2'), PDP);
  const first = M.insert(PDP, { ...x, after: { first: true } });
  assert.deepEqual(M.blocks(first).map((b) => b.add), ['', 'm1', '', '']);   // 리스팅 문구(검토에 안 보임) 다음
  assert.equal(M.remove(first, 'm1'), PDP);
  assert.equal(M.has(h, x), true); assert.equal(M.has(PDP, x), false);
});

test('module: what is inside the marked area — words once, no buttons or hidden words; a click finds the section', () => {
  const S = 0.5, box = (x, y, w, h) => ({ x: x / S, y: y / S, w: w / S, h: h / S, vis: true });
  const v = M.lgView({ scale: S, items: [{ srcs: 'https://www.lg.com/x/a-mobile.jpg https://www.lg.com/x/a-desktop.jpg', ...box(0, 100, 960, 400) }],
    comps: [{ ...box(0, 100, 960, 600), head: 'Quiet', text: 'Pause\nQuiet\nQuiet\nAlt words\nLess noise', hidden: ['Alt words'], imgs: ['/x/a-desktop.jpg'] }, { ...box(0, 700, 960, 300), head: 'Next one', text: 'Next one', hidden: [], imgs: [] }] }, 960, 0);
  const p = M.pick(v, { x: 10, y: 90, w: 940, h: 600 });
  assert.equal(p.text, 'Quiet\nLess noise'); assert.equal(p.head, 'Quiet'); assert.equal(p.pic.src, 'https://www.lg.com/x/a-desktop.jpg');
  assert.deepEqual(M.sectionAt(v, 500, 800, 960), { x: 0, y: 700, w: 960, h: 300 });
  assert.equal(M.sectionAt(v, 500, 2000, 960), null);
  assert.equal(M.pick(v, { x: 100, y: 150, w: 200, h: 100 }).pic.src, '', 'a small part of a picture is cut out, not the whole picture');
});

test('module: looks like the other sections - small line above the title, the mobile picture and its trimming', () => {
  const pic = (f) => `https://www.lg.com/th/${f}`, trim = (f) => `<div style="position: relative; width: 100%; padding-top: 62%; overflow: hidden;"><img alt="" src="${pic(f)}" style="position: absolute; width: 112%"/></div>`;
  const sec = (f, a, b) => `<section class="lg-section">\n${trim(f)}\n<div style="text-align: center"><p class="eyebrow">${a}</p>\n<h2>${b}</h2>\n<p>Body</p></div>\n</section>`;
  const page = `<div class="lg-container">\n${sec('mobile/dial-m.jpg', 'Dial', 'Easy dial')}\n${sec('mobile/led-m.jpg', 'LED', 'Bright')}\n</div>`;
  const S = 0.5, box = (x, y, w, h) => ({ x: x / S, y: y / S, w: w / S, h: h / S, vis: true });
  // 글이 그림 위에 얹힌 섹션 (상자 높이가 그림과 거의 같다) → 모바일 그림. 글이 그림 위아래에 따로 있으면 PC 그림 그대로
  const v = M.lgView({ scale: S, items: [{ srcs: pic('desktop/dial-d.jpg'), ...box(80, 120, 800, 230) }, { srcs: pic('mobile/dial-m.jpg'), ...box(80, 120, 800, 230), vis: false }, { srcs: pic('desktop/led-d.jpg'), ...box(80, 600, 800, 300) }, { srcs: pic('mobile/led-m.jpg'), ...box(80, 600, 800, 300), vis: false }],
    comps: [{ ...box(0, 100, 953, 254), head: 'Dial', text: 'Dial\nEasy dial\nBody', imgs: [] }, { ...box(0, 480, 953, 430), head: 'LED', text: 'LED\nBright\nBody', imgs: [] }] }, 960, 0);
  const p = M.pick(v, { x: 0, y: 100, w: 953, h: 254 }); assert.equal(p.pic.src, pic('mobile/dial-m.jpg'));
  assert.equal(M.pick(v, { x: 0, y: 480, w: 953, h: 430 }).pic.src, pic('desktop/led-d.jpg'));
  const h = M.insert(page, { id: 'm1', y: 100, img: pic('desktop/dial-d.jpg'), text: p.text, head: p.head, after: { first: true } }), b = M.blocks(h)[0];
  assert.ok(b.html.includes(trim('mobile/dial-m.jpg')), 'the same picture, trimmed the same way');
  assert.match(b.html, /<p class="eyebrow"[^>]*>Dial<\/p>\s*<h2[^>]*>Easy dial<\/h2>\s*<p style[^>]*>Body<\/p>/);
  // 옮기기: 다른 섹션 뒤로 갔다가 빼면 처음 그대로. 없는 자리면 옮기지 않는다
  const own = M.blocks(page), g = M.move(h, 'm1', M.sigOf(own[1])); assert.deepEqual(M.blocks(g).map((k) => k.add), ['', '', 'm1']);
  assert.equal(M.remove(g, 'm1'), page); assert.equal(M.move(h, 'm1', { p: 'none.jpg', t: 'none', n: 0 }), null); assert.equal(M.move(h, 'm2', { first: true }), null);
});

test('move: the added section goes to the new place and is drawn again; undo still returns to the crawled page', async (t) => {
  const { j, call, ctl } = await fixture(t), a = j.items[0];
  const r = await call('POST', mis(j), { row: a.row, by: 'Mina', add: ADD }); await wait(() => !a.fixing);
  const was = M.blocks(editOf(a).html).map((b) => b.add), n = ctl.slices;
  assert.equal((await call('POST', mis(j), { row: a.row, by: 'Mina', move: r.json.id })).status, 400);
  assert.equal((await call('POST', mis(j), { row: a.row, by: 'Mina', move: r.json.id, after: { p: '', t: 'not there', n: 9 } })).json.code, 'no_place');
  const m = await call('POST', mis(j), { row: a.row, by: 'Mina', move: r.json.id, after: { first: true } }); assert.equal(m.status, 200, m.text);
  await wait(() => !a.fixing);
  assert.equal(ctl.slices, n + 1); assert.notDeepEqual(M.blocks(editOf(a).html).map((b) => b.add), was); assert.equal(M.blocks(editOf(a).html)[1].add, r.json.id); assert.ok(a.added[0].regions);
  await call('POST', mis(j), { row: a.row, by: 'Mina', undo: r.json.id }); await wait(() => !a.fixing); assert.equal(editOf(a), null);
  await jobs.checkAction(j, [a.row], 'ok', 'Sora', true, reviewedOf([a]));
  assert.equal((await call('POST', mis(j), { row: a.row, move: r.json.id, after: { first: true } })).json.code, 'approved');
});

test('add: saved, prepared again without a crawl, back to pending with its place; undo returns to the crawled page', async (t) => {
  const { j, call, ctl } = await fixture(t), a = j.items[0];
  t.mock.method(crawler, 'crawl', async () => { throw new Error('must not crawl'); });
  const r = await call('POST', mis(j), { row: a.row, by: 'Mina', add: ADD });
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.id, /^m[0-9a-f]{12}$/);
  assert.ok(jobs.jobView(j).items.find((x) => x.row === a.row).fixing > 0);
  await wait(() => !a.fixing);
  assert.equal(ctl.slices, 1);
  assert.equal(a.check, null);
  assert.equal(a.missing, undefined); assert.equal(a.missErr, undefined);
  assert.equal(a.added.length, 1); assert.equal(a.added[0].by, 'Mina'); assert.deepEqual(a.added[0].box, ADD.box);
  assert.deepEqual(a.added[0].regions, [{ slice: 1, x: 0, y: 0.1, w: 1, h: 0.1 }]);
  assert.deepEqual(a.imgs.length, 2);
  assert.deepEqual(M.blocks(editOf(a).html).map((b) => b.add), ['', '', r.json.id, '']);
  const u = await call('POST', mis(j), { row: a.row, by: 'Mina', undo: r.json.id });
  assert.equal(u.status, 200, u.text);
  await wait(() => !a.fixing);
  assert.equal(editOf(a), null, 'no edit left: the next crawl comes through again');
  assert.equal(a.added, undefined);
  assert.equal((await call('POST', mis(j), { row: a.row, undo: r.json.id })).status, 404);
});

test('a second add or an undo while preparing is drawn too; a builder edit is kept', async (t) => {
  const { j, call, ctl } = await fixture(t), a = j.items[0], dir = edits.productDir(a.url);
  await edits.putEdit(dir, 'shopee', PDP.replace('Second', 'Edited by hand'), { by: 'Ed' });
  let go; ctl.hold = new Promise((r) => { go = r; });
  const one = await call('POST', mis(j), { row: a.row, add: ADD });
  const two = await call('POST', mis(j), { row: a.row, add: { ...ADD, box: { ...ADD.box, y: 1500 }, text: 'Other', head: '', img: '' } });
  assert.equal(two.status, 200, two.text);
  assert.equal((await call('POST', mis(j), { row: a.row, undo: one.json.id })).status, 200);
  ctl.hold = null; go();
  await wait(() => !a.fixing);
  assert.deepEqual(a.added.map((x) => x.id), [two.json.id]);
  assert.ok(a.added[0].regions);
  assert.match(ctl.drawn.at(-1), /Edited by hand/); assert.match(ctl.drawn.at(-1), /Other/); assert.doesNotMatch(ctl.drawn.at(-1), /Small line/);
  await call('POST', mis(j), { row: a.row, undo: two.json.id });
  await wait(() => !a.fixing);
  assert.match(editOf(a).html, /Edited by hand/);
});

test('a failed prepare: kept, said, cannot be approved until it is in the PDP; try again works', async (t) => {
  const { j, call, ctl } = await fixture(t), a = j.items[0];
  ctl.sliceFail = true;
  assert.equal((await call('POST', mis(j), { row: a.row, add: ADD })).status, 200);
  await wait(() => !a.fixing);
  assert.ok(a.missErr); assert.equal(a.added[0].regions, undefined);
  const no = await jobs.checkAction(j, [a.row], 'ok', 'Sora', true, reviewedOf([a]));
  assert.equal(no.code, 'add_left');
  ctl.sliceFail = false;
  assert.equal((await call('POST', mis(j), { row: a.row, retry: true })).status, 200);
  await wait(() => !a.fixing);
  assert.equal(a.missErr, undefined); assert.ok(a.added[0].regions);
  assert.equal((await jobs.checkAction(j, [a.row], 'ok', 'Sora', true, reviewedOf([a]))).ok, true);
  const late = await call('POST', mis(j), { row: a.row, add: ADD });
  assert.equal(late.status, 409); assert.equal(late.json.code, 'approved');
});

test('interrupted by a restart: the row asks to try again instead of looking finished', async (t) => {
  const { j } = await fixture(t), a = j.items[0];
  Object.assign(a, { fixing: Date.now(), missing: true, added: [{ id: 'm000000000000', box: ADD.box, text: 'x' }] });
  const v = jobs.jobView(j).items.find((x) => x.row === a.row);
  assert.equal(v.fixing, undefined); assert.equal(v.missErr.code, 'restart');
  assert.equal((await jobs.checkAction(j, [a.row], 'ok', 'Sora', true, reviewedOf([a]))).code, 'add_left');
});

test('request changes: added to the requests already there; filling it marks Fixed only when nothing else is asked', async (t) => {
  const { j, call } = await fixture(t), [a, b] = j.items;
  const pin = { x: 0.1, y: 0.2, w: 0, h: 0, slice: 1, sy: 0.4, comment: 'Use the beige photo' }, lost = { x: 0.5, y: 0.3, w: 0, h: 0, slice: 1, sy: 0.5, comment: 'Missing', lg: { key: 'a'.repeat(20), ...ADD.box, text: ADD.text, head: ADD.head, img: ADD.img, after: ADD.after } };
  await jobs.checkAction(j, [a.row], 'changes', 'Mina', false, null, { annotations: [pin] });
  const r = await call('POST', `/api/v1/bulk/jobs/${j.id}/check`, { rows: [a.row], action: 'changes', by: 'Mina', annotations: [lost], append: true });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(a.change.annotations.map((x) => [x.n, x.comment, !!x.lg]), [[1, 'Use the beige photo', false], [2, 'Missing', true]]);
  assert.deepEqual(a.change.annotations[1].lg.after, ADD.after);
  assert.equal((await call('POST', mis(j), { row: a.row, add: { ...ADD, ann: 2 } })).status, 200);
  await wait(() => !a.fixing);
  assert.equal(a.check, 'changes'); assert.equal(a.change.fixedAt, undefined, 'the pin is still open'); assert.ok(a.change.annotations[1].lg.done);
  await jobs.checkAction(j, [b.row], 'changes', 'Mina', false, null, { annotations: [lost], append: true });
  const q = await call('POST', mis(j), { row: b.row, by: 'Ed', add: { ...ADD, ann: 1 } });
  await wait(() => !b.fixing);
  assert.equal(b.check, 'changes'); assert.ok(b.change.fixedAt > 0); assert.equal(b.change.fixedBy, 'Ed');
  await call('POST', mis(j), { row: b.row, undo: q.json.id });
  await wait(() => !b.fixing);
  assert.equal(b.change.fixedAt, undefined); assert.equal(b.change.annotations[0].lg.done, undefined);
});

test('pictures: by content only, served publicly, and no other address can be put in', async (t) => {
  const { j, call, base } = await fixture(t), a = j.items[0];
  const up = await call('POST', mis(j) + '/image', { data: PNG });
  assert.equal(up.status, 200, up.text);
  const file = up.json.src.split('/').pop(); t.after(() => fs.rmSync(path.join(missing.DIR, file), { force: true }));
  assert.equal((await call('GET', '/media/added/' + file)).headers.get('content-type'), 'image/png');
  assert.equal((await call('GET', '/media/added/' + '0'.repeat(20) + '.png')).status, 404);
  assert.equal((await call('POST', mis(j) + '/image', { data: 'data:image/png;base64,' + Buffer.from('<svg onload=alert(1)>'.repeat(20)).toString('base64') })).status, 400);
  for (const img of ['https://evil.test/a.jpg', 'https://www.lg.com.evil.test/a.jpg', 'https://www.lg.com/a.jpg" onerror="x', base + '/media/added/' + '0'.repeat(20) + '.png']) {
    const r = await call('POST', mis(j), { row: a.row, add: { ...ADD, img } });
    assert.equal(r.status, 400, img); assert.equal(r.json.code, 'bad_image');
  }
  assert.equal((await call('POST', mis(j), { row: a.row, add: { ...ADD, text: ' ', img: '' } })).json.code, 'empty');
  assert.equal((await call('POST', mis(j), { row: a.row, add: { ...ADD, text: '', img: up.json.src } })).status, 200);
  await wait(() => !a.fixing);
  assert.ok(editOf(a).html.includes(`src="${up.json.src}"`), editOf(a).html.slice(0, 1500));
  assert.equal((await call('GET', mis(j) + '?row=' + a.row)).json.lg, null);
  assert.equal((await call('GET', mis(j) + '?row=99')).status, 404);
});

test('roles: adding needs build, a picture needs build or request changes, viewers only look', () => {
  const R = require('../auth/roles'), need = (m, p, role) => { const x = R.ROUTES.find(([a, b]) => a === m && b === p); const c = typeof x[1 + 1] === 'function' ? x[2]({ user: { role }, body: {} }) : x[2]; return R.can(role, c); };
  const P = '/api/v1/bulk/jobs/:job/missing';
  // 역할이 가진 권한은 서버마다 다르다 (스테이징 매니저는 제작도 한다) — 보기 · 넣기 · 그림 올리기가 그 권한을 따르는지 본다
  for (const r of ['admin', 'editor', 'manager', 'viewer']) assert.deepEqual([need('GET', P, r), need('POST', P, r), need('POST', P + '/image', r)], [R.can(r, 'bulk.view'), R.can(r, 'build'), R.can(r, 'build') || R.can(r, 'review.changes')], r);
  assert.deepEqual(['editor', 'viewer'].map((r) => need('POST', P, r)), [true, false]);
});
