// 제작 기록 1b (2026-12-08, docs/one-producer-design.md 4.1): 벌크 · /review/ · lg.com 캡처가 지금 결과를 기록에 같이 남긴다.
//   스위치(PRODUCTION_RECORD=1)를 켜도 꺼도 작업 기록 · 결과 엑셀은 바이트까지 같고, 화면 · 엑셀 · 메일은 기록을 읽지 않는다.
//   + 'crawl has no page sections' 를 기록에서만 내용 / 시스템으로 나눈다 (운영 12-08 시작 로그 5개 제품을 읽기로만 확인한 기준)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const JSZip = require('jszip');
const jobs = require('../bulk-jobs');
const crawler = require('../crawler-routes');
const store = require('../crawl-store');
const rec = require('../production/record');
const hooks = require('../production/hooks');

const ROOT = path.join(__dirname, '..');
const hash = (text) => createHash('sha256').update(text).digest('hex');
const C = { urls: ['https://example.test/s1.jpg'], images_loaded: '1/1', broken: [], summaryErr: '', sections: {}, specTables: [] };

function switchTo(t, on) {
  const old = process.env.PRODUCTION_RECORD;
  if (on) process.env.PRODUCTION_RECORD = '1'; else delete process.env.PRODUCTION_RECORD;
  t.after(() => { if (old === undefined) delete process.env.PRODUCTION_RECORD; else process.env.PRODUCTION_RECORD = old; });
}
function outDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-prodhooks-'));
  const old = crawler.OUT_DIR; crawler.OUT_DIR = dir;
  t.after(() => { crawler.OUT_DIR = old; fs.rmSync(dir, { recursive: true, force: true }); });
  return dir;
}
const settle = () => new Promise((r) => setTimeout(r, 30));   // note() 는 차례대로 비동기로 쓴다

// spec-compare-system.test.cjs 와 같은 가짜 작업: 행 하나가 자동 재시도로 다시 그려진다 (lg.com · 버킷 · 메일 없음)
async function fixture(t, { on, id = randomBytes(8).toString('hex') } = {}) {
  switchTo(t, on);
  const dir = outDir(t);
  const root = path.join(jobs.DIR, id);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(path.join(jobs.DIR, 'jobs', id + '.json'), { force: true }); });
  t.mock.method(store, 'putBuffer', async () => {});
  t.mock.method(store, 'pushPaths', async (ps) => ps.length);
  t.mock.method(require('../slice-preview'), 'ensure', async () => {});
  t.mock.method(require('../edits'), 'getEdit', () => null);
  const url = 'https://www.lg.com/sg/fixture/record', slug = crawler.slugify(url);
  fs.mkdirSync(path.join(dir, slug), { recursive: true });
  fs.writeFileSync(path.join(dir, slug, 'mirror.json'), '{"sections": []}');
  fs.writeFileSync(path.join(dir, slug, 'qa_report.json'), JSON.stringify({ coverage: {} }));   // 스펙 기준 없음 → 자동으로 한 번 다시 크롤
  t.mock.method(crawler, 'crawl', async () => { fs.writeFileSync(path.join(dir, slug, 'qa_report.json'), JSON.stringify({ coverage: { source_ownership: 2, source_specs: [] } })); });
  t.mock.method(global, 'fetch', async (u) => {
    const p = new URL(u).pathname;
    if (p === '/api/ebay-generate') return Response.json({ html: '<p>x</p>' });
    if (p === '/api/v1/slice-html') return Response.json({ html: '<img src="https://example.test/s1.jpg">', urls: ['https://example.test/s1.jpg'], count: 1, hash: 'h2h2h2h2h2h2h2h2h2h2', images_loaded: '1/1', broken: [], specTables: [] });
    throw new Error('unexpected ' + p);
  });
  const sheet = 'xl/worksheets/sheet1.xml', zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Test" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file(sheet, '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Product Name</t></is></c><c r="B1" t="inlineStr"><is><t>Description</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Record</t></is></c></row></sheetData></worksheet>');
  await jobs.saveUpload(id, await zip.generateAsync({ type: 'nodebuffer' }), {});
  const text = 'record PDP 0';
  const it0 = { row: 2, slug, url, status: 'ok', unified: true, hash: hash(text).slice(0, 20), contentDigest: hash(text), retrying: 1 };
  it0.ai = jobs.aiChecks({ channel: 'lazada' }, it0, C);
  const j = { id, upload: id, status: 'ready', channel: 'lazada', sheet, descCol: 1, check: {}, outName: 'fixture.xlsx', notify: { lang: 'en' }, base: 'https://example.test', items: [it0] };
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'texts-' + id + '.json'), JSON.stringify({ 2: text }));
  await jobs._writeResult(j, new Map([[2, text]]));
  t.mock.method(console, 'warn', () => {});
  await jobs._retryLater(j, j.items[0], []);
  await settle();
  return { j, it: j.items[0], slug, dir, result: fs.readFileSync(path.join(jobs.DIR, id, `result-${id}.xlsx`)) };
}

test('bulk: after a run and an auto retry the record matches the row — delivery = slice hash + cell digest', async (t) => {
  const { j, it, slug } = await fixture(t, { on: true });
  assert.equal(it.status, 'ok');
  const r = rec.read(slug, 'lazada');
  assert.ok(r, 'record written');
  assert.deepEqual(r.deliver, { slices: it.hash, cell: it.contentDigest });
  assert.deepEqual(r.slices, { hash: it.hash, n: 1, broken: [] });
  assert.equal(r.cell.digest, it.contentDigest);
  assert.equal(r.steps.cell.state, 'ok');
  assert.equal(r.steps.slices.key, it.hash);
  assert.equal(r.src, `bulk:${j.id}`);
  assert.equal(r.logRef, `bulk:${j.id}:row:2`);
  assert.equal(r.gen, 1);
  assert.equal(rec.read(slug, 'shopee'), null);                                  // 이 작업의 채널만
  // 같은 크롤로 한 번 더 그려도 세대는 그대로, 지문은 새 결과
  await jobs._commitRender(j, [it], { text: 'record PDP 1', images: 1, allImages: 1, urls: C.urls, unified: true, hash: '1111111111aaaaaaaaaa' }, it.ai);
  await settle();
  const r2 = rec.read(slug, 'lazada');
  assert.equal(r2.gen, 1);
  assert.deepEqual(r2.deliver, { slices: '1111111111aaaaaaaaaa', cell: hash('record PDP 1') });
});

// 결과 엑셀은 zip — 안의 파일 시각(2초 단위)만 실행 시각을 따른다. 안의 파일 내용을 바이트로 비교
const xlsxFiles = async (buf) => { const z = await JSZip.loadAsync(buf); const out = {}; for (const n of Object.keys(z.files).sort()) out[n] = (await z.files[n].async('nodebuffer')).toString('base64'); return out; };

test('switch on or off: the job record, jobView and every file inside the result Excel are byte for byte the same; off writes no record', async (t) => {
  const id = randomBytes(8).toString('hex');
  const strip = (j) => JSON.stringify(j.items.map(({ ai, ...x }) => ({ ...x, ai: (ai || []).map(({ at, ...y }) => y) })));
  let off, on;
  await t.test('off run', async (t2) => { const f = await fixture(t2, { on: false, id }); off = { items: strip(f.j), result: f.result, view: JSON.stringify(jobs.jobView({ ...f.j, at: 0 }).items) }; assert.equal(fs.readdirSync(path.join(f.dir, f.slug)).some((n) => n.startsWith('production-')), false); });
  await t.test('on run', async (t2) => { const f = await fixture(t2, { on: true, id }); on = { items: strip(f.j), result: f.result, view: JSON.stringify(jobs.jobView({ ...f.j, at: 0 }).items) }; assert.ok(rec.read(f.slug, 'lazada')); });
  assert.equal(on.items, off.items);                                             // 작업 기록 (화면 · 메일이 읽는 것)
  assert.equal(on.view, off.view);                                               // jobView (Check · Review · 공유 화면)
  assert.deepEqual(await xlsxFiles(on.result), await xlsxFiles(off.result));    // 결과 엑셀 (안의 파일마다 바이트)
});

// staging 12-08 Shopee TH: 갤러리만 있는 제품(lg.com 캡처에서 기능 섹션 0/10 → 숨김, 스펙 0)은 행을 시작할 때 'no content on lg.com'.
//   같은 파일 바로 앞 실행에서 ok 였던 것은 그 사이 다시 크롤(16:02Z)이 숨김을 되돌렸고, 그 행이 캡처 확인(16:03Z, 다시 숨김)보다 먼저 만들어져서.
//   스위치와 관계없다: 실제 작업(create → run)을 켜고/끄고 돌려 같은 결과
async function runJob(t, on) {
  switchTo(t, on);
  const dir = outDir(t), upload = randomBytes(8).toString('hex');
  t.after(() => fs.rmSync(path.join(jobs.DIR, upload), { recursive: true, force: true }));
  t.mock.method(store, 'putBuffer', async () => {});
  t.mock.method(store, 'pushPaths', async (ps) => ps.length);
  t.mock.method(require('../slice-preview'), 'ensure', async () => {});
  t.mock.method(require('../edits'), 'getEdit', () => null);
  t.mock.method(crawler, 'crawl', async () => { throw new Error('no crawl in this test'); });
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'log', () => {});
  t.mock.method(global, 'fetch', async (u) => {
    const p = new URL(u).pathname;
    if (p === '/api/ebay-generate') return Response.json({ html: '<p>x</p>' });
    if (p === '/api/v1/slice-html') return Response.json({ html: '<img src="https://example.test/s1.jpg">', urls: ['https://example.test/s1.jpg'], count: 1, hash: 'h3h3h3h3h3h3h3h3h3h3', images_loaded: '1/1', broken: [], specTables: [] });
    throw new Error('unexpected ' + p);
  });
  const mk = (url, mirror) => { const slug = crawler.slugify(url); fs.mkdirSync(path.join(dir, slug), { recursive: true });
    fs.writeFileSync(path.join(dir, slug, 'mirror.json'), JSON.stringify(mirror));
    fs.writeFileSync(path.join(dir, slug, 'qa_report.json'), JSON.stringify({ coverage: { source_ownership: 2, source_specs: [] } })); return slug; };
  const okUrl = 'https://www.lg.com/th/fixture/normal/', emptyUrl = 'https://www.lg.com/th/fixture/gallery-only/';
  const okSlug = mk(okUrl, { sections: [{ component_id: 'CM0001', order: 1 }], _aem_stats: { components: 1 } });
  const emptySlug = mk(emptyUrl, { sections: [], _aem_stats: { components: 4 }, _gallery: Array.from({ length: 15 }, (_, i) => ({ url: `g${i}.jpg` })), _no_feature_area: null,
    _lg_hidden: { at: 1, reason: 'x', visible: '0/10', sections: [{ component_id: 'AEM:heroimage' }] } });
  const sheet = 'xl/worksheets/sheet1.xml', zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Test" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file(sheet, '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Product Name</t></is></c><c r="B1" t="inlineStr"><is><t>Description</t></is></c></row>'
    + '<row r="2"><c r="A2" t="inlineStr"><is><t>Normal</t></is></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>Gallery only</t></is></c><c r="B3" t="inlineStr"><is><t>old text</t></is></c></row></sheetData></worksheet>');
  await jobs.saveUpload(upload, await zip.generateAsync({ type: 'nodebuffer' }), {});
  const j = jobs.create({ upload, channel: 'shopee', country: 'th', sheet, descCol: 1, outName: 'fixture.xlsx', base: 'https://example.test', check: {},
    items: [{ row: 2, url: okUrl, slug: okSlug, model: 'NORMAL', status: 'queued' }, { row: 3, url: emptyUrl, slug: emptySlug, model: 'GALLERY', status: 'queued' }] });
  t.after(() => fs.rmSync(path.join(jobs.DIR, 'jobs', j.id + '.json'), { force: true }));
  // 자동으로 다시 하기(뒤에서 돈다)까지 끝난 뒤의 기록을 비교한다 — 도는 중에 읽으면 컴퓨터가 바쁠 때 결과가 달라진다
  for (let i = 0; i < 1200 && (j.status === 'running' || j.items.some((x) => x.retrying)); i++) await new Promise((r) => setTimeout(r, 25));
  await settle();
  return { j, dir, emptySlug, result: fs.readFileSync(path.join(jobs.DIR, upload, `result-${j.id}.xlsx`)) };
}

test('gallery-only product (lg.com shows no feature sections): "no content on lg.com" with the switch on or off — same rows, same jobView, same Excel', async (t) => {
  const strip = (j) => JSON.stringify(j.items.map(({ ai, ...x }) => ({ ...x, ai: (ai || []).map(({ at, ...y }) => y) })));
  let off, on;
  await t.test('off', async (t2) => { const f = await runJob(t2, false); off = { j: f.j, items: strip(f.j), view: JSON.stringify(jobs.jobView({ ...f.j, at: 0 }).items), result: f.result };
    assert.equal(fs.readdirSync(path.join(f.dir, f.emptySlug)).some((n) => n.startsWith('production-')), false); });
  await t.test('on', async (t2) => { const f = await runJob(t2, true); on = { j: f.j, items: strip(f.j), view: JSON.stringify(jobs.jobView({ ...f.j, at: 0 }).items), result: f.result };
    const r = rec.read(f.emptySlug, 'shopee');
    assert.equal(r.steps.html.state, 'fail');
    assert.deepEqual(r.problems.map((x) => [x.code, x.tag]), [['empty', 'content']]);
    assert.equal(r.deliver, null); });
  for (const x of [off, on]) {
    assert.equal(x.j.status, 'ready');
    const [ok, empty] = x.j.items;
    assert.equal(ok.status, 'ok');
    assert.deepEqual([empty.status, empty.empty, empty.error, empty.flags.map((f) => f.code)], ['failed', true, 'no content on lg.com', ['empty']]);
  }
  assert.equal(on.items, off.items);
  assert.equal(on.view, off.view);
  assert.deepEqual(await xlsxFiles(on.result), await xlsxFiles(off.result));
});

test('bulk failure: problem code + tag, raw error only in errors[]; "crawl has no page sections" split by evidence', async (t) => {
  switchTo(t, true);
  const dir = outDir(t);
  t.mock.method(store, 'pushPaths', async (ps) => ps.length);
  const mk = (slug, mirror) => { fs.mkdirSync(path.join(dir, slug), { recursive: true }); fs.writeFileSync(path.join(dir, slug, 'mirror.json'), JSON.stringify(mirror)); };
  // 운영 12-08: lg.com 화면도 갤러리 · 스펙 · 리뷰만 (캡처에서 기능 섹션 0개) → 내용
  mk('hidden-all', { sections: [], _aem_stats: { components: 5 }, _gallery: [1, 2], _lg_hidden: { visible: '0/10', reason: 'x', sections: [] } });
  // 11-25 전 형식 크롤 → 다시 크롤해야 안다 → 시스템
  mk('old-format', { sections: [], _component_summary: { CM0001: 2 } });
  // 새 형식인데 섹션이 없고 근거도 없음 → 시스템 (원칙)
  mk('unknown', { sections: [], _aem_stats: { components: 0 } });
  const j = { id: '00000000000000c1', channel: 'shopee', check: {} };
  const err = 'crawl has no page sections';
  for (const slug of ['hidden-all', 'old-format', 'unknown']) await hooks.bulk(j, { row: 2, slug, status: 'failed', sys: 'no_crawl', error: err, flags: [] });
  await hooks.bulk(j, { row: 3, slug: 'old-format', status: 'failed', empty: true, error: 'no content on lg.com', flags: [] });
  const p = (slug) => rec.read(slug, 'shopee').problems;
  assert.deepEqual(p('hidden-all'), [{ code: 'lg_no_features', tag: 'content', step: 'html', why: 'lg.com capture: 0/10 feature sections visible' }]);
  assert.equal(p('unknown')[0].tag, 'system');
  assert.equal(p('unknown')[0].code, 'no_sections');
  assert.deepEqual(p('old-format').map((x) => [x.code, x.tag]), [['empty', 'content']]);   // 같은 단계를 다시 보면 그 단계 문제는 바뀐다
  const r = rec.read('old-format', 'shopee');
  assert.deepEqual(r.errors.map((e) => [e.step, e.code, e.msg]), [['html', 'old_crawl', err], ['html', 'empty', 'no content on lg.com']]);   // 원문은 쌓인다
  assert.equal(r.deliver, null);
  assert.equal(r.steps.html.state, 'fail');
  // 다른 오류 원문은 fail-kind 그대로
  mk('busy', { sections: [{ component_id: 'AEM:x' }] });
  await hooks.bulk(j, { row: 4, slug: 'busy', status: 'failed', sys: 'busy', error: 'spawn python3 EAGAIN', flags: [] });
  assert.deepEqual(rec.read('busy', 'shopee').problems, [{ code: 'busy', tag: 'system', step: 'html' }]);
});

test('/review/ prepare and lg.com capture: slices, summary, shot and compare land in the same record', async (t) => {
  switchTo(t, true);
  const dir = outDir(t);
  t.mock.method(store, 'pushPaths', async (ps) => ps.length);
  t.mock.method(crawler, 'productSummary', (s) => ({ slug: s, crawled_at: 1765170000 }));
  const url = 'https://www.lg.com/th/example/rv0000/', slug = crawler.slugify(url);
  fs.mkdirSync(path.join(dir, slug), { recursive: true }); fs.writeFileSync(path.join(dir, slug, 'mirror.json'), '{}');
  // 캡처는 채널을 모른다 — 기록이 없으면 만들지 않는다
  assert.deepEqual(await hooks.shot(url, { key: 'k0', w: 960, h: 4000 }), [null, null, null]);
  await hooks.review(slug, 'shopee', { prepared_at: 1765180000000, hash: 'abcabcabcabcabcabcab', slices: [{}, {}, {}], usps: [1, 2], sumText: 'สรุป', summaryErr: '', missing: [], source: 'crawl',
    shot: { key: 'k1', top: 700, bottom: 3000, w: 960, h: 4000 }, align: { anchors: [1, 2], matched: 3, images: 4 } });
  let r = rec.read(slug, 'shopee');
  assert.deepEqual(r.slices, { hash: 'abcabcabcabcabcabcab', n: 3, broken: [] });
  assert.equal(r.steps.summary.state, 'ok');
  assert.equal(r.steps.compare.state, 'ok');
  assert.deepEqual(r.lg.shot, { key: 'k1', w: 960, h: 4000, top: 700, bottom: 3000, at: 1765180000 });
  assert.deepEqual(r.lg.compare, { usps: 2, align: { anchors: 2, matched: 3, images: 4 }, missing: [] });
  assert.equal(r.inputs.crawled_at, 1765170000);
  // 다시 찍은 캡처 → 있는 기록에만, compare 는 그대로
  await hooks.shot(url, { key: 'k2', w: 960, h: 4100, via: 'direct' });
  r = rec.read(slug, 'shopee');
  assert.equal(r.lg.shot.key, 'k2');
  assert.equal(r.lg.compare.usps, 2);
  assert.equal(rec.read(slug, 'lazada'), null);
  // 없어진 lg.com 페이지 → 내용 (제품 페이지 아님) · 막힘은 시스템
  await hooks.shot(url, { key: 'k2', error: 'HTTP 404', gone: true });
  assert.deepEqual(rec.read(slug, 'shopee').problems, [{ code: 'not_product', tag: 'content', step: 'shot', why: 'lg.com page gone' }]);
  await hooks.shot(url, { key: 'k2', error: 'access denied' });
  assert.deepEqual(rec.read(slug, 'shopee').problems, [{ code: 'shot', tag: 'system', step: 'shot' }]);
  // 준비 실패: 원문은 errors 에만
  await hooks.reviewFail(slug, 'shopee', new Error('page build failed'));
  r = rec.read(slug, 'shopee');
  assert.deepEqual(r.problems.find((x) => x.step === 'html'), { code: 'build', tag: 'system', step: 'html' });
  assert.equal(r.errors.at(-1).msg, 'page build failed');
  // /review/ 는 서버 응답의 code 없이 문구만 받는다 — 문구로 나눈다 (staging 12-08 갤러리만 제품: 'other' 로 남던 것)
  fs.writeFileSync(path.join(dir, slug, 'mirror.json'), JSON.stringify({ sections: [], _aem_stats: { components: 4 }, _gallery: [1, 2], _lg_hidden: { visible: '0/10', sections: [] } }));
  await hooks.reviewFail(slug, 'lazada', new Error('crawl has no page sections'));
  assert.deepEqual(rec.read(slug, 'lazada').problems, [{ code: 'lg_no_features', tag: 'content', step: 'html', why: 'lg.com capture: 0/10 feature sections visible' }]);
});

test('hooks are wired where results are written, and switched off they do nothing', async (t) => {
  switchTo(t, false);
  const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const bj = src('bulk-jobs.js'), rv = src('review.js'), sv = src('server.js');
  assert.match(bj, /\}\)\)\)\)\.then\(\(v\) => \{ noteRow\(j, items, c\.text\); return v; \}\);/);            // commitRender (재시도 · 다시 준비 · 이미지 다시 받기)
  assert.match(bj, /persist\(j\);\n {4}noteRow\(j, it, texts\.get\(it\.row\)\);\n {2}\}\)\);/);                  // 첫 준비 (성공 · 실패)
  assert.equal((bj.match(/noteRow\(/g) || []).length, 9);                                                         // 부르는 곳 9 (Shopee 이미지 고르기 · 누락 추가 실패 · 첫 준비 · 묶음 · lg.com 내용 없음 · 그리기 · 재시도 실패 · 다시 준비 실패 · Fix 다시 준비 실패)
  assert.match(rv, /fs\.writeFileSync\(fp, JSON\.stringify\(rec\)\);\n[^\n]*\n {2}require\('\.\/production\/hooks'\)\.review\(slug, ch, rec\);/);
  assert.match(rv, /'\[review\] 준비 실패', slug, ch, e\.message\);\n {6}require\('\.\/production\/hooks'\)\.reviewFail\(slug, ch, e\);/);
  assert.equal((sv.match(/require\('\.\/production\/hooks'\)\.shot\(url, /g) || []).length, 2);
  const dir = outDir(t);
  fs.mkdirSync(path.join(dir, 'p'), { recursive: true }); fs.writeFileSync(path.join(dir, 'p', 'mirror.json'), '{}');
  assert.equal(await hooks.bulk({ id: 'x', channel: 'shopee' }, { slug: 'p', status: 'ok', hash: 'h', contentDigest: 'd' }), null);
  assert.equal(await hooks.review('p', 'shopee', { hash: 'h' }), null);
  assert.deepEqual(await hooks.shot('https://www.lg.com/th/p/', { key: 'k' }), []);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'p')), ['mirror.json']);
});

test('nothing on producer · approver screens or in the Excel · mail path reads the record', () => {
  const hits = [];
  const walk = (d) => {
    for (const n of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', '.git', 'production', 'crawler-py', 'media-cache', 'tests'].includes(n.name) || n.name.startsWith('.')) continue;
      const p = path.join(d, n.name);
      if (n.isDirectory()) walk(p);
      else if (/\.(c?js|html)$/.test(n.name) && /production\/(record|kinds)|production-(shopee|lazada|tiktok)|production-\$\{/.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(ROOT, p));
    }
  };
  walk(ROOT);
  assert.deepEqual(hits, ['admin-production.js']);                                // 읽는 곳은 어드민 API 하나 (Admin 만)
  for (const f of ['bulk-jobs.js', 'review.js', 'server.js']) {
    const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(!/production\/hooks'\)\.(?!bulk|review|reviewFail|shot)\w+/.test(s), f);   // 쓰기 훅만 부른다
  }
});
