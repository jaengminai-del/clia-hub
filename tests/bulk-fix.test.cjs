// Fix = Build (2026-12-08): 수정 요청한 제품을 빌더에서 고치고 저장 → 다시 크롤 없이 다시 준비 → Fixed (수정 요청 상태는 그대로)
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

const sheet = 'xl/worksheets/sheet1.xml';
const sha = (text) => createHash('sha256').update(text).digest('hex');
const wait = async (cond, ms = 5000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };
const MODELS = ['FXA-1001Q', 'FXB-1002Q', 'FXC-1003Q', 'FXD-1004Q'];

async function fixture(t) {
  const id = randomBytes(8).toString('hex');
  const root = path.join(jobs.DIR, id);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-fix-'));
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
  let slices = 0, sliceFail = false;
  global.fetch = async (target, init) => {
    const u = String(target);
    if (u.startsWith(base)) return oldFetch(target, init);
    const route = new URL(u).pathname;
    if (route === '/api/v1/slice-html') {
      if (sliceFail) return Response.json({ error: 'slice server busy (ENOMEM)' }, { status: 503 });
      slices++;
      const list = [`https://example.test/slices/fixed-${slices}/1.jpg`, `https://example.test/slices/fixed-${slices}/2.jpg`];
      return Response.json({ html: list.join('\n'), hash: 'fixed' + slices, count: 2, urls: list, images_loaded: '0/0', sections: {}, specTables: [] });
    }
    if (route === '/api/ebay-generate') ctl.gen.push(JSON.parse(init.body));
    if (route === '/api/ebay-generate') return Response.json({ html: ctl.html || '<div class="lg-container"><section>generated</section></div>' });
    if (route === '/api/pcg-vision') return Response.json({ sections: [] });
    throw new Error('unexpected fetch ' + route);
  };
  const call = async (method, p, body) => {
    const r = await oldFetch(base + p, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: r.status, json, text, headers: r.headers };
  };
  const ctl = { gen: [], set sliceFail(v) { sliceFail = v; }, get slices() { return slices; } };
  return { j, call, dir, base, ctl };
}
const reviewedOf = (items) => Object.fromEntries(items.map(({ row, hash, contentDigest }) => [row, { hash, contentDigest }]));
const ANN = [{ x: 0.1, y: 0.2, w: 0, h: 0, slice: 1, sy: 0.4, comment: 'Use the beige photo' }, { x: 0.1, y: 0.5, w: 0.6, h: 0.1, slice: 2, sy: 0.1, slice2: 2, sy2: 0.3, comment: 'Remove the warranty line' }];

test('fix view: states come from the review decision; pending products are not in the Fix list', async (t) => {
  const { j, call } = await fixture(t);
  const [a, b, c] = j.items;
  assert.equal((await jobs.checkAction(j, [a.row], 'changes', 'Mina', false, null, { annotations: ANN })).ok, true);
  assert.equal((await jobs.checkAction(j, [b.row], 'ok', 'Sora', true, reviewedOf([b]))).ok, true);
  assert.equal((await jobs.checkAction(j, [c.row], 'remove', 'Sora')).ok, true);
  const r = await call('GET', `/api/v1/bulk/jobs/${j.id}/fix`);
  assert.equal(r.status, 200);
  const st = Object.fromEntries(r.json.units.map((u) => [u.model, u.state]));
  assert.deepEqual(st, { [MODELS[0]]: 'changes', [MODELS[1]]: 'approved', [MODELS[2]]: 'removed' });   // MODELS[3] 은 대기 — Fix 목록에 없음
  const ua = r.json.units.find((u) => u.model === MODELS[0]);
  assert.equal(ua.change.annotations.length, 2);
  assert.equal(ua.change.by, 'Mina');
  assert.equal(r.json.units.find((u) => u.model === MODELS[1]).checkedBy, 'Sora');
});

test('save a fix: edit saved, prepared again without a crawl, row Fixed and still change-requested; approving resolves it', async (t) => {
  const { j, call, ctl } = await fixture(t);
  const a = j.items[0];
  await jobs.checkAction(j, [a.row], 'changes', 'Mina', false, null, { annotations: ANN });
  const crawl = t.mock.method(crawler, 'crawl', async () => { throw new Error('must not crawl'); });
  const r = await call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: a.row, html: '<div class="lg-container"><section>Fixed copy</section></div>' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.units.find((u) => u.row === a.row).state, 'fixing');
  await wait(() => !a.fixing);
  assert.equal(crawl.mock.callCount(), 0);
  assert.equal(ctl.slices, 1);
  assert.equal(a.check, 'changes');                 // 수정 요청 상태는 그대로 — Review 에서 다시 본다
  assert.ok(a.change.fixedAt > 0);
  assert.equal(a.change.annotations.length, 2);
  assert.deepEqual(a.imgs, ['https://example.test/slices/fixed-1/1.jpg', 'https://example.test/slices/fixed-1/2.jpg']);
  assert.equal(a.fixErr, undefined);
  const saved = fs.readFileSync(path.join(crawler.OUT_DIR, a.slug, 'edit-shopee.html'), 'utf8');
  assert.match(saved, /Fixed copy/);
  const v = await call('GET', `/api/v1/bulk/jobs/${j.id}/fix`);
  assert.equal(v.json.units.find((u) => u.row === a.row).state, 'fixed');
  // Review 보기: 고친 PDP 그대로 (새 이미지) · 수정 요청 + fixedAt
  const rv = jobs.jobView(j).items.find((x) => x.row === a.row);
  assert.equal(rv.check, 'changes'); assert.ok(rv.change.fixedAt);
  // 승인하면 주석은 '해결됨' · Fix 목록에서는 Approved 로
  assert.equal((await jobs.checkAction(j, [a.row], 'ok', 'Sora', true, reviewedOf([a]))).ok, true);
  assert.ok(a.change.resolvedAt > 0);
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${j.id}/fix`)).json.units.find((u) => u.row === a.row).state, 'approved');
  // 다시 수정 요청하면 Changes requested 로 돌아간다 (fixedAt 없는 새 요청)
  await jobs.checkAction(j, [a.row], 'changes', 'Sora', false, null, { comment: 'Again' });
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${j.id}/fix`)).json.units.find((u) => u.row === a.row).state, 'changes');
  const evs = await reviewLog.forJob(j.id, { row: a.row, limit: 10 });
  assert.ok(evs.some((e) => e.action === 'fixed'));
  assert.equal(evs.filter((e) => e.action === 'edit' && e.comment === 'PDP').length, 1, 'what was saved is logged');
});

test('approved, removed and pending rows refuse a fix save; a failed prepare is Retry, not Fixed', async (t) => {
  const { j, call, ctl } = await fixture(t);
  const [a, b, c, d] = j.items;
  await jobs.checkAction(j, [a.row], 'changes', 'Mina');
  await jobs.checkAction(j, [b.row], 'ok', 'Sora', true, reviewedOf([b]));
  await jobs.checkAction(j, [c.row], 'remove', 'Sora');
  const html = '<div class="lg-container"><section>x</section></div>';
  let r = await call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: b.row, html });
  assert.equal(r.status, 409); assert.equal(r.json.code, 'approved');
  assert.equal(fs.existsSync(path.join(crawler.OUT_DIR, b.slug, 'edit-shopee.html')), false);   // 승인 행은 편집본도 쓰지 않는다
  r = await call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: c.row, html });
  assert.equal(r.status, 409); assert.equal(r.json.code, 'not_requested');
  r = await call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: d.row, html });
  assert.equal(r.status, 409); assert.equal(r.json.code, 'not_requested');
  // 다시 준비가 서버 쪽 이유로 실패: Fixed 가 아니라 '다시 시도' (시스템) — 제작 실패로 보이지 않게
  ctl.sliceFail = true;
  r = await call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: a.row, html });
  assert.equal(r.status, 200);
  await wait(() => !a.fixing);
  assert.equal(a.change.fixedAt, undefined);
  assert.ok(a.fixErr && a.fixErr.sys);
  assert.equal(a.status, 'ok');
  let u = (await call('GET', `/api/v1/bulk/jobs/${j.id}/fix`)).json.units.find((x) => x.row === a.row);
  assert.equal(u.state, 'retry');
  assert.ok((await reviewLog.forJob(j.id, { row: a.row })).some((e) => e.action === 'edit' && e.comment === 'PDP'), 'logged even when preparing it again failed');
  assert.equal(JSON.stringify(u).includes('ENOMEM'), false);   // 원문 오류는 화면으로 보내지 않는다
  // 다시 시도 (편집본은 이미 저장됨 — html 없이)
  ctl.sliceFail = false;
  r = await call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: a.row });
  assert.equal(r.status, 200);
  await wait(() => !a.fixing);
  assert.ok(a.change.fixedAt > 0);
  assert.equal(a.fixErr, undefined);
  u = (await call('GET', `/api/v1/bulk/jobs/${j.id}/fix`)).json.units.find((x) => x.row === a.row);
  assert.equal(u.state, 'fixed');
});

test('fix PDP: the builder gets the saved edit or the generated page for a change-requested row only', async (t) => {
  const { j, call } = await fixture(t);
  const a = j.items[0], d = j.items[3];
  await jobs.checkAction(j, [a.row], 'changes', 'Mina');
  let r = await call('GET', `/api/v1/bulk/jobs/${j.id}/fix/pdp?row=${a.row}`);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.url, a.url);
  assert.match(r.json.html, /generated/);
  assert.equal(r.json.edit, null);
  fs.writeFileSync(path.join(crawler.OUT_DIR, a.slug, 'edit-shopee.html'), '<div>saved edit</div>');
  r = await call('GET', `/api/v1/bulk/jobs/${j.id}/fix/pdp?row=${a.row}`);
  assert.match(r.json.edit.html, /saved edit/);
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${j.id}/fix/pdp?row=${d.row}`)).status, 409);   // 대기 중인 제품은 Fix 로 열지 않는다
});

test('fix link: one per job, name once, only the Fix build — no approving, no Excel, no other job; review link keeps working', async (t) => {
  const { j, call } = await fixture(t);
  const a = j.items[0], b = j.items[1];
  await jobs.checkAction(j, [a.row], 'changes', 'Mina');
  await jobs.checkAction(j, [b.row], 'changes', 'Mina');
  const rv = await call('POST', `/api/v1/bulk/jobs/${j.id}/share`, { by: 'owner' });
  const rvTok = rv.json.url.split('/').pop();
  const f1 = await call('POST', `/api/v1/bulk/jobs/${j.id}/share`, { by: 'owner', role: 'fix' });
  assert.equal(f1.status, 200);
  assert.match(f1.json.url, /^\/bulk\/f\/[A-Za-z0-9_-]{43}$/);
  const f2 = await call('POST', `/api/v1/bulk/jobs/${j.id}/share`, { by: 'owner', role: 'fix' });
  const tok1 = f1.json.url.split('/').pop(), tok = f2.json.url.split('/').pop();
  assert.equal((await call('GET', `/api/v1/fix/${tok1}`)).json.code, 'share_revoked');   // 작업당 수정용 링크 하나
  assert.equal((await call('GET', `/api/v1/share/${rvTok}`)).status, 200);              // 검토 링크는 그대로
  const own = (await call('GET', `/api/v1/bulk/jobs/${j.id}`)).json;
  assert.equal(own.share.id, j.shares.find((s) => !s.role).id);
  assert.equal(own.fixShare.id, j.shares.filter((s) => s.role === 'fix').pop().id);
  // 수정용 링크: Fix 보기 · PDP · 저장 (이름 필요)
  const page = await call('GET', '/bulk/f/' + tok);
  assert.equal(page.status, 200);
  assert.match(page.text, /<base href="\/shopee-lazada-pdp\/">/);
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  const v = await call('GET', `/api/v1/fix/${tok}`);
  assert.equal(v.status, 200);
  assert.ok(!v.text.includes(j.id), 'job id must not leak through the fix link');
  assert.equal(v.json.units.length, 2);
  assert.equal((await call('GET', `/api/v1/fix/${tok}/pdp?row=${a.row}`)).status, 200);
  let r = await call('POST', `/api/v1/fix/${tok}/save`, { row: a.row, html: '<div>fix</div>' });
  assert.equal(r.status, 400); assert.equal(r.json.code, 'name_required');
  r = await call('POST', `/api/v1/fix/${tok}/save`, { row: a.row, html: '<div>fix</div>', by: 'Jae' });
  assert.equal(r.status, 200);
  await wait(() => !a.fixing);
  for (const x of ['edit', 'fixed']) { const e = (await reviewLog.forJob(j.id, { row: a.row })).find((v) => v.action === x); assert.equal(e.by, 'Jae'); assert.equal(e.share, j.shares.find((q) => q.role === 'fix' && !q.revokedAt).id, 'which link was used'); }
  await wait(() => !a.fixing);
  assert.equal(a.change.fixedBy, 'Jae');
  // 수정용 링크로는 승인 · 결정 · 엑셀이 안 된다
  assert.equal((await call('GET', `/api/v1/share/${tok}`)).status, 404);
  assert.equal((await call('POST', `/api/v1/share/${tok}/check`, { rows: [a.row], action: 'ok', by: 'Jae' })).status, 404);
  // 검토 링크로는 Fix 저장이 안 된다
  assert.equal((await call('POST', `/api/v1/fix/${rvTok}/save`, { row: b.row, html: '<div>x</div>', by: 'Jae' })).status, 404);
  // 꺼짐
  assert.equal((await call('DELETE', `/api/v1/bulk/jobs/${j.id}/share?role=fix`)).json.off, 1);
  assert.equal((await call('GET', `/api/v1/fix/${tok}`)).json.code, 'share_revoked');
  assert.equal((await call('GET', `/api/v1/share/${rvTok}`)).status, 200);
});

test('"download approved only" is locked until every row is approved (2026-12-09): approved + change-requested + pending → 409 for the full file and ?approved=1; the job view has no file and says why', async (t) => {
  const { j, call } = await fixture(t);
  const [a, b] = j.items;
  await jobs.checkAction(j, [a.row], 'ok', 'Sora', true, reviewedOf([a]));
  await jobs.checkAction(j, [b.row], 'changes', 'Mina');
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${j.id}/file`)).status, 409);
  const r = await call('GET', `/api/v1/bulk/jobs/${j.id}/file?approved=1`);
  assert.equal(r.status, 409, 'approved rows are not handed out early');
  const v = jobs.jobView(j);
  assert.equal(v.file, null); assert.ok(v.dlLock, 'lock reason for the button');
  await jobs.checkAction(j, [a.row], 'changes', 'Mina');
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${j.id}/file?approved=1`)).status, 409);
});

// 설명 글 (2026-12-28, 태국): Review 에서 글 줄에 남긴 요청을 Fix 에서 고친다 — 요약을 다시 부르지 않고 고친 글이 엑셀 칸에
const DESC = 'LG FXA 1001\n\nIntro line\n\nจุดเด่นสินค้า\n• Ice in many shapes\n• Quiet & cool\n\nข้อมูลสินค้า\n• รุ่น: FXA-1001Q';
async function thRow(t, channel) {
  const f = await fixture(t), a = f.j.items[0], D = require('../bulk-desc');
  f.j.channel = channel; f.j.country = 'th';
  a.url = a.url.replace('/sg/', '/th/'); a.slug = crawler.slugify(a.url);
  fs.mkdirSync(path.join(f.dir, a.slug)); fs.writeFileSync(path.join(f.dir, a.slug, 'mirror.json'), '{"sections": []}');
  const imgs = 'https://example.test/slices/old/1.jpg';
  const cell = channel === 'shopee' ? `${DESC}\n\n${imgs}` : `${D.toHtml(DESC)}\n<div><img src="${imgs}"></div>`;
  const tf = path.join(jobs.DIR, f.j.id, 'texts-' + f.j.id + '.json');
  fs.writeFileSync(tf, JSON.stringify({ ...JSON.parse(fs.readFileSync(tf, 'utf8')), [a.row]: cell }));
  a.contentDigest = sha(cell);
  await jobs.checkAction(f.j, [a.row], 'changes', 'Mina', false, null, { annotations: [{ text: { i: 3, q: '• Ice in many shapes' }, comment: 'delete text' }] });
  return { ...f, a };
}
for (const channel of ['shopee', 'lazada']) test(`Thailand ${channel}: the description text opens in Fix, and a saved change goes into the Excel cell and stays when prepared again`, async (t) => {
  const { j, a, call, dir } = await thRow(t, channel);
  const p = await call('GET', `/api/v1/bulk/jobs/${j.id}/fix/pdp?row=${a.row}`);
  assert.equal(p.json.desc, DESC);
  const next = DESC.replace('• Ice in many shapes\n', '').replace('Intro line', 'Intro <fixed>');
  const save = (body) => call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: a.row, ...body });
  assert.equal((await save({ desc: ' \n' })).json.code, 'desc_empty');
  assert.equal((await save({ desc: next + '\nhttps://example.test/x.jpg' })).status, 200);
  await wait(() => !a.fixing);
  assert.ok(a.change.fixedAt > 0, JSON.stringify(a.fixErr));
  const cell = (await jobs.loadTexts(j)).get(a.row);
  assert.ok(!cell.includes('Ice in many shapes'));
  assert.ok(cell.includes(channel === 'shopee' ? 'Intro <fixed>' : '<p style='));
  if (channel === 'lazada') assert.ok(cell.includes('Intro &lt;fixed&gt;</p>') && cell.includes('Quiet &amp; cool</li>'));
  assert.match(cell, /slices\/fixed-1\/1\.jpg/);
  assert.ok(!cell.includes('x.jpg'));
  assert.equal(sha(cell), a.contentDigest);
  assert.equal(fs.existsSync(path.join(dir, a.slug, `edit-${channel}.html`)), false);   // 글만 고쳤으면 PDP 편집본은 없다
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${j.id}/fix/pdp?row=${a.row}`)).json.desc, next);
  // 나중에 PDP 만 고쳐도 고친 글이 남는다
  assert.equal((await save({ html: '<div class="lg-container"><section>PDP</section></div>' })).status, 200);
  await wait(() => !a.fixing);
  assert.ok(!(await jobs.loadTexts(j)).get(a.row).includes('Ice in many shapes'));
});
// 바뀐 것이 없는 저장 (#408): PDP 도 설명 글도 그대로면 다시 준비하지 않고 상태도 그대로
test('a Fix save with nothing changed does not prepare again and does not become Fixed', async (t) => {
  const { j, a, call, ctl } = await thRow(t, 'shopee');
  const save = (body) => call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: a.row, by: 'Jae', ...body });
  const stateIn = (r) => r.json.units.find((u) => u.row === a.row).state;
  const fixedLines = async () => (await reviewLog.forJob(j.id, { row: a.row, limit: 20 })).filter((e) => e.action === 'fixed').length;
  for (const body of [{}, { html: '' }, { html: null, desc: null }, { desc: DESC }, { desc: DESC + ' \n\n' }]) {
    const r = await save(body), what = JSON.stringify(body);
    assert.equal(r.status, 200, r.text);
    assert.equal(stateIn(r), 'changes', what);
    await wait(() => !a.fixing);
    assert.equal(a.change.fixedAt, undefined, what);
    assert.equal(a.descEdit, undefined, what);
    assert.equal(ctl.slices, 0, what);
  }
  assert.equal(await fixedLines(), 0);
  // 실제로 고친 저장은 Fixed. 그 뒤 바뀐 것 없이 또 저장해도 고친 사람 · 시각 · 내용은 그대로
  assert.equal(stateIn(await save({ desc: DESC.replace('Intro line', 'New intro') })), 'fixing');
  await wait(() => !a.fixing);
  assert.ok(a.change.fixedAt > 0);
  const was = { change: JSON.stringify(a.change), digest: a.contentDigest, slices: ctl.slices };
  assert.equal(stateIn(await save({ by: 'Other' })), 'fixed');
  await wait(() => !a.fixing);
  assert.deepEqual({ change: JSON.stringify(a.change), digest: a.contentDigest, slices: ctl.slices }, was);
  // PDP 만 고친 저장도 Fixed
  await jobs.checkAction(j, [a.row], 'changes', 'Mina', false, null, { comment: 'Again' });
  assert.equal(stateIn(await save({ html: '<div class="lg-container"><section>PDP</section></div>' })), 'fixing');
  await wait(() => !a.fixing);
  assert.ok(a.change.fixedAt > 0);
});
test('Retry with the same description text still prepares again', async (t) => {
  const { j, a, call, ctl } = await thRow(t, 'shopee');
  const next = DESC.replace('Intro line', 'New intro');
  const save = (body) => call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: a.row, ...body });
  ctl.sliceFail = true;
  await save({ html: '<div class="lg-container"><section>x</section></div>', desc: next });
  await wait(() => !a.fixing);
  assert.ok(a.fixErr); assert.equal(a.change.fixedAt, undefined);
  ctl.sliceFail = false;
  await save({ desc: next });
  await wait(() => !a.fixing);
  assert.ok(a.change.fixedAt > 0); assert.equal(a.fixErr, undefined);
  assert.match((await jobs.loadTexts(j)).get(a.row), /New intro/);
});
test('other countries have no description text in Fix', async (t) => {
  const { j, call } = await fixture(t);
  const a = j.items[0];
  await jobs.checkAction(j, [a.row], 'changes', 'Mina');
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${j.id}/fix/pdp?row=${a.row}`)).json.desc, null);
  assert.equal((await call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: a.row, desc: 'x' })).json.code, 'no_desc');
});
test('deleting bullet lines leaves no gap in the list and keeps the heading', () => {
  const D = require('../bulk-desc');
  assert.equal(D.toText(D.toHtml(DESC)), DESC);
  const cut = DESC.replace('• Ice in many shapes', '');
  assert.equal(D.tidy(cut), DESC.replace('• Ice in many shapes\n', ''));
  assert.match(D.toHtml(cut), /<h3[^>]*>จุดเด่นสินค้า<\/h3><ul/);
});

// 준비한 뒤에 기능 섹션이 숨겨진 제품 (2026-12-29): Review 에 보인 기능 섹션이 Fix 와 다시 준비에도 그대로 있어야 한다
const FEAT = [1, 2, 3].map((n) => ({ component_id: 'AEM:F' + n, order: n, heading: 'Feature ' + n, media: [{ pc_url: `https://media.example.test/f ${n}(a).jpg` }] }));
const SPEC = { component_id: 'PD0008', order: 9, heading: 'All specs' };
const drawn = (list) => `<h2>Twice</h2><h2>Twice</h2>${list.map((f) => `<img src="/api/img-cache?url=${encodeURIComponent(f.media[0].pc_url)}">`).join('')}`;
async function hiddenRow(t, html) {
  const f = await thRow(t, 'shopee'), fp = path.join(f.dir, f.a.slug, 'mirror.json');
  fs.writeFileSync(fp, JSON.stringify({ sections: [SPEC], _lg_hidden: { sections: FEAT } }));
  store.getBuffer.mock.mockImplementation(async (key) => (html && key === `media-slices/${f.a.hash}/doc.json` ? Buffer.from(JSON.stringify({ html })) : null));
  return { ...f, fp, open: () => f.call('GET', `/api/v1/bulk/jobs/${f.j.id}/fix/pdp?row=${f.a.row}`),
    save: (b) => f.call('POST', `/api/v1/bulk/jobs/${f.j.id}/fix/save`, { row: f.a.row, ...b }) };
}
test('features hidden after the row was prepared stay in Fix and when it is prepared again', async (t) => {
  const { a, ctl, fp, open, save } = await hiddenRow(t, drawn(FEAT)), disk = fs.readFileSync(fp, 'utf8');
  ctl.html = '<h2>Changed on lg.com</h2>';
  assert.equal((await open()).json.renew, false, 'other text is not a clean-up');
  store.getBuffer.mock.mockImplementation(async () => Buffer.from(JSON.stringify({ html: '<p>Costs $100</p><p>Twice</p>' })));
  ctl.html = '<h2>Twice</h2>';
  assert.equal((await open()).json.renew, false, 'a real price is not a stray sign');
  store.getBuffer.mock.mockImplementation(async () => Buffer.from(JSON.stringify({ html: drawn(FEAT) })));
  const r = await open();
  assert.deepEqual(r.json.mirror.sections.map((x) => x.heading), ['Feature 1', 'Feature 2', 'Feature 3', 'All specs']);
  assert.equal(r.json.renew, true, 'the PDP in Review has lines the cleaned-up PDP no longer has');
  assert.equal(ctl.gen.at(-1).withHidden, true);
  for (const body of [{ desc: DESC.replace('• Quiet & cool\n', '') }, {}]) {   // 설명 글만 고쳐 저장 · 고친 것 없이 저장(자동 정리 받기)
    const n = ctl.gen.length, s = await save(body);
    assert.equal(s.status, 200, s.text);
    await wait(() => !a.fixing);
    assert.equal(a.fixErr, undefined);
    assert.ok(ctl.gen.length > n, 'drawn again');
    assert.ok(ctl.gen.slice(n).every((x) => x.withHidden === true));
    a.hash = sha(DESC).slice(0, 20); store.getBuffer.mock.mockImplementation(async () => Buffer.from(JSON.stringify({ html: drawn(FEAT) })));
  }
  assert.equal(fs.readFileSync(fp, 'utf8'), disk, 'the stored crawl is not changed');
  // 정리할 것이 없으면 (Review 와 같은 PDP) 빈 저장은 Fixed 가 아니다 (#408)
  store.getBuffer.mock.mockImplementation(async () => Buffer.from(JSON.stringify({ html: ctl.html })));
  a.check = 'changes'; delete a.change.fixedAt; const at = a.preparedAt, s = await save({});
  assert.equal(s.status, 200, s.text); assert.ok(!a.fixing); assert.equal(a.check, 'changes'); assert.equal(a.change.fixedAt, undefined); assert.equal(a.preparedAt, at);
});
test('a row drawn with specs only stays specs only', async (t) => {
  const { ctl, open } = await hiddenRow(t, '<img src="https://media.example.test/spec.jpg">');
  assert.deepEqual((await open()).json.mirror.sections.map((x) => x.heading), ['All specs']);
  assert.equal(ctl.gen.at(-1).withHidden, undefined);
});
test('hidden features and no record of what was drawn: Fix opens and saves with them', async (t) => {
  const { a, ctl, open, save } = await hiddenRow(t, '');
  const r = await open();
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.mirror.sections.map((x) => x.heading), ['Feature 1', 'Feature 2', 'Feature 3', 'All specs']);
  assert.equal((await save({ desc: DESC.replace('• Quiet & cool\n', '') })).status, 200);
  await wait(() => !a.fixing);
  assert.equal(a.fixErr, undefined); assert.equal(ctl.gen.at(-1).withHidden, true);
});
test('the record of what was drawn cannot be read right now: nothing is overwritten', async (t) => {
  const { a, ctl, save } = await hiddenRow(t, ''), hash = a.hash;
  store.getBuffer.mock.mockImplementation(async (key) => { if (/doc\.json$/.test(key)) throw new Error('bucket is busy'); return null; });
  assert.equal((await save({ desc: DESC.replace('• Quiet & cool\n', '') })).status, 200);
  await wait(() => !a.fixing);
  assert.ok(a.fixErr); assert.equal(a.hash, hash); assert.equal(ctl.gen.length, 0);
});
test('a fresh crawl that has not hidden the features yet is still drawn with them', async (t) => {
  const { a, ctl, fp, save } = await hiddenRow(t, drawn(FEAT));
  fs.writeFileSync(fp, JSON.stringify({ sections: [...FEAT, SPEC] }));
  await save({ desc: DESC.replace('• Quiet & cool\n', '') });
  await wait(() => !a.fixing);
  assert.equal(ctl.gen.at(-1).withHidden, true);   // 그리는 순간 캡처가 숨겨도 빠지지 않게
});

const py = (args) => require('node:child_process').execFileSync('python3', args, { cwd: path.join(__dirname, '../crawler-py'), stdio: 'pipe', encoding: 'utf8' });
const T = (order, text, over) => ({ component_id: 'AEM:x', order, layout_type: 'text_block', text, media: [], specs: [], columns: 1, column_count: 1, ...over });
function build(t, mirror, ...x) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-hid-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.writeFileSync(path.join(d, 'mirror.json'), JSON.stringify({ product_title: 'LG', ...mirror }));
  py(['ebay_builder.py', d, '--fragment', '--medium', 'shopee_lazada', '-o', 'o.html', ...x]);
  return fs.readFileSync(path.join(d, 'o.html'), 'utf8').replace(/<style[\s\S]*?<\/style>/, '');
}
test('the PDP builder puts the hidden features back only when asked', (t) => {
  const m = { sections: [T(9, '## Visible')], _lg_hidden: { sections: [T('1 - disclaimer', '*note'), T(1, '## Kept feature'), T('disclaimer-2', '*more')] } };
  assert.deepEqual(require('../lg-visibility').unhide(m).sections.map((s) => s.order), ['1 - disclaimer', 1, 'disclaimer-2', 9]);
  assert.doesNotMatch(build(t, m), /Kept feature/);
  assert.match(build(t, m, '--with-hidden'), /Kept feature[\s\S]*Visible/);
});
test('the PDP builder drops repeated headings and stray signs, and keeps everything else', (t) => {
  const h = build(t, { sections: [
    T(1, '## Smart wash'), T(2, '## Smart wash\nFirst body', { component_dom_index: 2 }), T(3, '## Other\nSecond body\n$10a'), T(4, '## Smart wash\nThird body'),
    T(5, '2 year warranty มูลค่า $XXX'), T(6, 'Costs $100 less'), T(7, '## ซื้อโดยตรง\n$ FB1209S5M'),
    T(9, '## Specs', { component_id: 'PD0008', specs: [{ label: '$ Type', value: '$ Inverter' }, { label: 'Deposit', value: '$ 100' }] })] });
  const n = (x) => h.split(x).length - 1;
  assert.equal(n('Smart wash'), 2, 'the immediate repeat is gone, the later section keeps its heading');
  for (const x of ['First body', 'Second body', 'Third body', '2 year warranty', 'Costs $100 less', '>Type<', '>Inverter<', '>$ 100<']) assert.equal(n(x), 1, x);
  for (const x of ['$10a', 'FB1209S5M', '$XXX', '$ Type', '$ Inverter']) assert.equal(n(x), 0, x);
});
test('a medium that skips text-only sections keeps the heading of the cards', (t) => {
  const card = (n) => T(2, `## Card ${n}`, { component_dom_index: 5, layout_type: 'grid_2_column', columns: 2, column_count: 2, item_group: true, group_heading: 'Smart wash', media: [{ pc_url: `https://media.example.test/${n}.jpg` }] });
  const m = { sections: [T(1, '## Smart wash\nIntro body', { component_dom_index: 1 }), card('a'), card('b')] };
  assert.match(build(t, m, '--medium', 'ebay'), /Smart wash/);
  assert.equal(build(t, m).split('Smart wash').length - 1, 1);
});
test('the Thai summary leaves out how-to-buy lines, but never becomes too short', () => {
  const run = (d) => JSON.parse(py(['-c', 'import json,sys;from content_gen.pdp_summary import drop_promo;print(json.dumps(drop_promo(json.loads(sys.argv[1]))))', JSON.stringify(d)]));
  const good = ['AI DD: ' + 'ถนอมผ้า '.repeat(90), 'พื้นที่พักผ่อน เงียบ', 'บริการ LG ThinQ'], promo = ['01 วางแผนง่ายลดภาระทางการเงิน — ผ่อนรายเดือนด้วย LG Subscribe', 'Good Product: ครบเครื่อง', 'LG Birthday: มหกรรมลดครั้งยิ่งใหญ่ · 02 ขยายประกัน'];
  const d = { product_name: 'LG', intro: 'i', highlights: [good[0], promo[0], good[1], promo[1], promo[2], good[2]], product_info: [{ label: 'รุ่น', value: 'X' }] };
  assert.deepEqual(run(d).highlights, good);
  const keep = ['มหกรรมลดเสียงรบกวน', 'ฟังก์ชัน: Subscribe ช่อง', 'จ่ายรายเดือนน้อยลงด้วย Inverter', 'ประหยัดค่าไฟที่จ่ายรายเดือน: Smart Inverter', 'AI DD ถนอมผ้า 18% พร้อมบริการผ่อนรายเดือน', 'รางวัล Good Product Design', 'Good Care for fabrics: ถนอมผ้า', 'แอป YouTube Subscribe ช่อง'];
  assert.deepEqual(run({ ...d, highlights: [...good, ...keep] }).highlights, [...good, ...keep]);
  const short = { ...d, highlights: ['AI DD', promo[0]] };
  assert.deepEqual(run(short), short);
});

// ── Fix 저장 되돌리기 (fix-snapshots.js, 2026-12-30) ── 버킷은 메모리로
function memoryBucket(t) {
  const b = new Map(), ctl = { b, failPut: null, snaps: () => [...b.keys()].filter((k) => k.startsWith('bulk/fix-snapshots/')) };
  store.putBuffer.mock.mockImplementation(async (k, v) => { if (ctl.failPut && ctl.failPut.test(k)) throw new Error('bucket is busy'); if (ctl.onPut) await ctl.onPut(k); assert.ok(!(k.startsWith('bulk/fix-snapshots/') && b.has(k)), 'a snapshot is never overwritten'); b.set(k, Buffer.from(v)); });
  store.getBuffer.mock.mockImplementation(async (k) => b.get(k) || null);
  store.pushPaths.mock.mockImplementation(async (ps) => { for (const p of ps) if (fs.existsSync(p)) b.set(p, fs.readFileSync(p)); return ps.length; });
  t.mock.method(store, 'removePaths', async (ps) => { for (const p of ps) b.delete(p); return ps.length; });
  return ctl;
}
const stateOfRow = (a, texts, f) => JSON.parse(JSON.stringify({ hash: a.hash, digest: a.contentDigest, imgs: a.imgs, ai: a.ai, flags: a.flags || null, desc: a.descEdit || null, fixedAt: (a.change || {}).fixedAt || 0, notes: a.change.annotations, cell: texts.get(a.row), html: fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null, meta: fs.existsSync(f.replace(/html$/, 'json')) ? fs.readFileSync(f.replace(/html$/, 'json'), 'utf8') : null }));
for (const channel of ['shopee', 'lazada']) test(`Undo a Fix save, Thailand ${channel}: PDP, description text and Excel cell go back step by step, also after a redeploy, without a crawl or drawing`, async (t) => {
  const { j, a, call, dir, ctl } = await thRow(t, channel), mem = memoryBucket(t), f = path.join(dir, a.slug, `edit-${channel}.html`);
  const save = async (body) => { const r = await call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: a.row, by: 'Jae', ...body }); await wait(() => !a.fixing); return r; };
  const unit = async () => (await call('GET', `/api/v1/bulk/jobs/${j.id}/fix`)).json.units.find((u) => u.row === a.row), now = async () => stateOfRow(a, await jobs.loadTexts(j), f);
  assert.equal((await unit()).undo, undefined);
  const s0 = await now(); assert.equal(s0.html, null); assert.equal(s0.desc, null);
  assert.equal((await save({})).status, 200); assert.equal(mem.snaps().length, 0, 'nothing changed: no snapshot');
  assert.equal((await save({ desc: 'First words' })).status, 200); const s1 = await now(), u1 = (await unit()).undo;
  assert.equal((await save({ html: '<div class="lg-container"><section>PDP 2</section></div>', desc: 'Second words' })).status, 200); const u2 = (await unit()).undo;
  assert.ok(u1.id && u2.id && u1.id !== u2.id); assert.equal(mem.snaps().length, 2);
  // 재배포: 새 서버에는 로컬 파일이 없다 — 편집본은 제품 폴더 받기로, 나머지는 버킷에서
  Object.assign(j, JSON.parse(mem.b.get(`bulk/jobs/${j.id}.json`).toString())); const a2 = j.items.find((x) => x.row === a.row); for (const k of Object.keys(a)) delete a[k]; Object.assign(a, a2); j.items[j.items.indexOf(a2)] = a;
  fs.rmSync(path.join(jobs.DIR, j.upload, `texts-${j.id}.json`)); fs.rmSync(path.join(jobs.DIR, 'fix-snapshots', j.id), { recursive: true, force: true }); fs.rmSync(f); fs.rmSync(f.replace(/html$/, 'json'));
  t.mock.method(store, 'ensureProduct', async (slug) => { for (const p of [f, f.replace(/html$/, 'json')]) if (slug === a.slug && !fs.existsSync(p) && mem.b.has(p)) fs.writeFileSync(p, mem.b.get(p)); return true; });
  const drawn = [ctl.gen.length, ctl.slices], undo = (id, by = 'Somchai') => call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: a.row, undo: id, by });
  assert.equal((await undo(u1.id)).json.code, 'changed', 'only the last save first');
  let r = await undo(u2.id); assert.equal(r.status, 200, r.text); assert.deepEqual(await now(), s1); assert.equal(fs.existsSync(f), false, 'there was no edited PDP before'); assert.ok(!mem.b.has(f));
  assert.equal(r.json.units.find((u) => u.row === a.row).state, 'fixed');
  assert.equal((await undo(u2.id)).json.code, 'changed', 'twice');
  r = await undo((await unit()).undo.id); assert.equal(r.status, 200, r.text); assert.deepEqual(await now(), s0); assert.equal((await unit()).state, 'changes'); assert.equal((await unit()).undo, undefined);
  assert.equal((await undo(u1.id)).json.code, 'none');
  assert.deepEqual([ctl.gen.length, ctl.slices], drawn, 'nothing was made or drawn again');
  // 기록: 저장과 되돌리기가 스냅샷에 이어진다
  const evs = await reviewLog.forJob(j.id, { row: a.row, limit: 50 }), un = evs.filter((e) => e.action === 'restore'), ed = evs.filter((e) => e.action === 'edit');
  assert.deepEqual(ed.map((e) => [e.comment, e.snap]), [['PDP · Description text', u2.id], ['Description text', u1.id]]);
  assert.deepEqual(un.map((e) => [e.by, e.comment, e.undo]), [['Somchai', 'Fix: Description text', u1.id], ['Somchai', 'Fix: PDP · Description text', u2.id]]);
  for (const e of [...ed, ...un]) assert.ok(mem.b.has(`bulk/fix-snapshots/${j.id}/${e.snap}.json`), 'every version is kept');
  // 엑셀도 처음 것
  assert.ok(await jobs._writeResult(j, await jobs.loadTexts(j)) !== null);
});
test('Undo a Fix save: never over later work, and nothing changes when a version cannot be kept or read', async (t) => {
  const { j, a, call, dir } = await thRow(t, 'shopee'), mem = memoryBucket(t), f = path.join(dir, a.slug, 'edit-shopee.html'), E = require('../edits');
  const post = async (body) => { const r = await call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: a.row, by: 'Jae', ...body }); await wait(() => !a.fixing); return r; };
  const now = async () => stateOfRow(a, await jobs.loadTexts(j), f), P = (x) => `<div class="lg-container"><section>${x}</section></div>`;
  // 보관 실패 → 저장하지 않는다
  let s = await now(); mem.failPut = /fix-snapshots/;
  for (const body of [{ html: P('A') }, { desc: 'New words' }]) { const r = await post(body); assert.deepEqual([r.status, r.json.code], [503, 'snapshot']); assert.deepEqual(await now(), s); }
  mem.failPut = null;
  // 잘못된 HTML 은 보관도 하지 않는다
  assert.equal((await post({ html: '<script>x</script>' })).status, 400); assert.equal(mem.snaps().length, 0);
  // 보관하는 사이 빌더에서 저장 → 덮지 않는다
  mem.onPut = async (k) => { if (/fix-snapshots/.test(k)) { mem.onPut = null; await E.putEdit(path.dirname(f), 'shopee', P('builder'), { by: 'Mina' }); } };
  let r = await post({ html: P('A') }); assert.deepEqual([r.status, r.json.code], [409, 'changed']); assert.match(fs.readFileSync(f, 'utf8'), /builder/);
  assert.equal((await post({ html: P('A') })).status, 200); const id = a.fixUndo.id;
  // 되돌리기 직전 것을 남기지 못하거나 스냅샷을 읽지 못하면 그대로
  s = await now(); mem.failPut = /fix-snapshots/; assert.equal((await post({ undo: id })).json.code, 'snapshot'); assert.deepEqual(await now(), s); mem.failPut = null;
  const get = store.getBuffer.mock; get.mockImplementation(async (k, strict) => { if (strict) throw new Error('bucket is busy'); return mem.b.get(k) || null; });
  assert.equal((await post({ undo: id })).json.code, 'snapshot'); assert.deepEqual(await now(), s); get.mockImplementation(async (k) => mem.b.get(k) || null);
  // 엑셀 칸을 못 쓰면 편집본도 그대로
  const w = fs.writeFileSync; t.mock.method(fs, 'writeFileSync', (p, ...x) => { if (/texts-/.test(String(p))) throw new Error('disk is full'); return w(p, ...x); });
  assert.equal((await post({ undo: id })).status, 500); fs.writeFileSync.mock.restore(); assert.deepEqual(await now(), s);
  // 되돌리는 사이 · 그 뒤 빌더에서 저장, 이미지 · 글이 바뀜 → 막는다
  mem.onPut = async (k) => { if (/fix-snapshots/.test(k)) { mem.onPut = null; await E.putEdit(path.dirname(f), 'shopee', P('later'), { by: 'Mina' }); } };
  assert.equal((await post({ undo: id })).json.code, 'changed'); assert.match(fs.readFileSync(f, 'utf8'), /later/);
  assert.equal((await post({ undo: id })).json.code, 'changed'); assert.match(fs.readFileSync(f, 'utf8'), /later/);
  assert.equal((await post({ html: P('B') })).status, 200); const id2 = a.fixUndo.id, dg = a.contentDigest;
  a.contentDigest = 'other'; assert.equal((await post({ undo: id2 })).json.code, 'changed'); a.contentDigest = dg;
  // 승인한 것은 승인을 먼저 되돌린다
  assert.equal((await jobs.checkAction(j, [a.row], 'ok', 'Sora', true, reviewedOf([a]))).ok, true); assert.equal((await post({ undo: id2 })).json.code, 'approved');
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${j.id}/fix`)).json.units.find((u) => u.row === a.row).undo, undefined);
  // 새 수정 요청은 남고, 내용만 저장 전으로 (빌더에서 저장한 것이 그 전 내용)
  await jobs.checkAction(j, [a.row], 'changes', 'Sora', false, null, { comment: 'Second request' });
  r = await post({ undo: id2 }); assert.equal(r.status, 200, r.text); assert.match(fs.readFileSync(f, 'utf8'), /later/); assert.equal(a.change.comment, 'Second request'); assert.equal(a.change.fixedAt, undefined);
});
test('Undo a Fix save when preparing it again failed, and through the Fix link: same checks as Save, with the name and link in the log', async (t) => {
  const { j, a, call, dir, ctl } = await thRow(t, 'shopee'); memoryBucket(t); const f = path.join(dir, a.slug, 'edit-shopee.html');
  const tok = (await call('POST', `/api/v1/bulk/jobs/${j.id}/share`, { role: 'fix' })).json.url.split('/').pop(), post = (body) => call('POST', `/api/v1/fix/${tok}/save`, { row: a.row, ...body });
  const s = stateOfRow(a, await jobs.loadTexts(j), f); ctl.sliceFail = true;
  assert.equal((await post({ html: '<div>fix</div>', by: 'Jae' })).status, 200); await wait(() => !a.fixing); assert.ok(a.fixErr); const id = a.fixUndo.id;
  assert.equal((await post({ by: 'Jae' })).status, 200); await wait(() => !a.fixing); assert.equal(a.fixUndo.id, id, 'trying again keeps the same Undo');
  assert.equal((await post({ undo: id })).json.code, 'name_required');
  const rv = (await call('POST', `/api/v1/bulk/jobs/${j.id}/share`, {})).json.url.split('/').pop(); assert.equal((await call('POST', `/api/v1/fix/${rv}/save`, { row: a.row, undo: id, by: 'Jae' })).status, 404, 'a review link cannot');
  const r = await post({ undo: id, by: 'Jae' }); assert.equal(r.status, 200, r.text); assert.equal(r.json.role, 'fix'); assert.deepEqual(stateOfRow(a, await jobs.loadTexts(j), f), s); assert.equal(a.fixErr, undefined);
  const e = (await reviewLog.forJob(j.id, { row: a.row })).find((x) => x.action === 'restore'); assert.deepEqual([e.by, e.share, e.undo], ['Jae', j.shares.find((x) => x.role === 'fix').id, id]);
  await call('DELETE', `/api/v1/bulk/jobs/${j.id}/share?role=fix`); assert.equal((await post({ undo: id, by: 'Jae' })).status, 410);
});

test('a Fix save from a page opened before someone else saved is refused; the page\'s own next save is not', async (t) => {
  const { j, a, call } = await thRow(t, 'shopee'); const mem = memoryBucket(t), P = (x) => `<div class="lg-container"><section>${x}</section></div>`;
  const open = async () => (await call('GET', `/api/v1/bulk/jobs/${j.id}/fix/pdp?row=${a.row}`)).json.seen;
  const save = async (body) => { const r = await call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: a.row, by: 'Jae', ...body }); await wait(() => !a.fixing); return r; };
  const jae = await open(), mina = await open(); assert.ok(jae);
  const r = await save({ html: P('Jae'), seen: jae }); assert.equal(r.status, 200, r.text); const n = mem.snaps().length;
  for (const body of [{ html: P('Mina') }, { desc: 'Mina words' }]) { const q = await save({ ...body, by: 'Mina', seen: mina }); assert.deepEqual([q.status, q.json.code], [409, 'changed']); }
  assert.equal(mem.snaps().length, n); assert.equal(a.descEdit, undefined);
  assert.equal((await save({ desc: 'Jae words', seen: r.json.seen })).status, 200);
  assert.equal((await save({ html: P('Mina'), by: 'Mina', seen: await open() })).status, 200);
});
test('Fix save and Undo: someone saving during the upload, a stale page with nothing to save, a restart half way, a bucket that refuses', async (t) => {
  const { j, a, call, dir } = await thRow(t, 'shopee'), mem = memoryBucket(t), E = require('../edits'), pd = path.join(dir, a.slug), f = path.join(pd, 'edit-shopee.html'), P = (x) => `<div class="lg-container"><section>${x}</section></div>`;
  const post = async (body) => { const r = await call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: a.row, by: 'Jae', ...body }); await wait(() => !a.fixing); return r; };
  // 내 것을 버킷에 올리는 사이 다른 사람이 저장 → 그것은 내 저장이 아니다. 올리기 전에 되돌릴 곳이 이미 저장돼 있다
  const push = store.pushPaths.mock; let n = 0, onDisk;
  const plain = async (ps) => { for (const p of ps) if (fs.existsSync(p)) mem.b.set(p, fs.readFileSync(p)); return ps.length; };
  push.mockImplementation(async (ps) => { if (ps.includes(f) && !n++) { onDisk = JSON.parse(mem.b.get(`bulk/jobs/${j.id}.json`)).items.find((x) => x.row === a.row).fixUndo; await E.putEdit(pd, 'shopee', P('MINA'), { by: 'Mina' }); } return plain(ps); });
  let r = await post({ html: P('JAE') }); assert.equal(r.status, 200, r.text); assert.equal(onDisk.id, a.fixUndo.id); push.mockImplementation(plain);
  assert.equal((await post({ undo: a.fixUndo.id })).json.code, 'changed'); assert.equal((await post({ desc: 'words', seen: r.json.seen })).json.code, 'changed'); assert.match(fs.readFileSync(f, 'utf8'), /MINA/);
  // 바뀐 것 없는 저장이 낡은 화면을 새것으로 만들어 주지 않는다
  const q = await post({ seen: r.json.seen }); assert.equal(q.status, 200); assert.equal((await post({ html: P('STALE'), seen: q.json.seen })).json.code, 'changed');
  // 되돌리는 도중 멈춤: 편집본만 돌아간 상태에서 이어서
  assert.equal((await post({ html: P('NEXT'), desc: 'Next words' })).status, 200); const id = a.fixUndo.id, snap = JSON.parse(mem.b.get(`bulk/fix-snapshots/${j.id}/${id}.json`));
  await E.putRaw(pd, 'shopee', snap.edit); r = await post({ undo: id }); assert.equal(r.status, 200, r.text); assert.match(fs.readFileSync(f, 'utf8'), /MINA/); assert.equal(a.descEdit, undefined);
  // 버킷이 되돌린 PDP 를 받지 않으면 성공이라고 하지 않고, 화면의 것도 그대로
  assert.equal((await post({ html: P('LAST') })).status, 200); t.mock.method(store, 'enabled', () => true); push.mockImplementation(async () => 0);
  assert.equal((await post({ undo: a.fixUndo.id })).status, 500); assert.match(fs.readFileSync(f, 'utf8'), /LAST/); assert.ok(a.fixUndo);
  assert.equal(JSON.stringify(jobs.jobView(j)).includes('fixUndo'), false, 'not in the review view');
});
test('Fix save: a restart before the PDP was written does not become Fixed by Retry; a disk error leaves everything as it was', async (t) => {
  const { j, a, call, dir } = await thRow(t, 'shopee'); memoryBucket(t); const f = path.join(dir, a.slug, 'edit-shopee.html'), P = (x) => `<div class="lg-container"><section>${x}</section></div>`;
  const post = async (body) => { const r = await call('POST', `/api/v1/bulk/jobs/${j.id}/fix/save`, { row: a.row, by: 'Jae', ...body }); await wait(() => !a.fixing); return r; };
  assert.equal((await post({ html: P('ONE') })).status, 200); const one = fs.readFileSync(f, 'utf8'), keep = JSON.stringify(a.fixUndo), w = fs.writeFileSync;
  for (const bad of [/edit-shopee\.json$/, new RegExp(`${j.id}\\.json$`)]) {
    let once = true; const m = t.mock.method(fs, 'writeFileSync', (p, ...x) => { if (once && bad.test(String(p)) && !/texts-|snapshots/.test(String(p))) { once = false; throw new Error('disk is full'); } return w(p, ...x); });
    assert.equal((await post({ html: P('TWO'), desc: 'Two words' })).status, 500, String(bad)); m.mock.restore();
    assert.equal(fs.readFileSync(f, 'utf8'), one); assert.equal(JSON.stringify(a.fixUndo), keep); assert.equal(a.descEdit, undefined); assert.equal(a.fixing, undefined);
  }
  assert.equal((await post({ html: P('TWO') })).status, 200);
  await require('../edits').putRaw(path.dirname(f), 'shopee', { html: one, meta: { at: +a.fixUndo.from.split(':')[0] } }); delete a.change.fixedAt; a.fixErr = { sys: true, code: 'restart' };
  assert.equal((await post({})).json.code, 'not_saved'); assert.equal((await post({ undo: a.fixUndo.id })).status, 200); assert.equal(fs.readFileSync(f, 'utf8'), one);
});
