// 스펙 '비교 못 함'은 서버 문제 (2026-12-07, 장혁 결정): 예전 방식 크롤이라 lg.com 원본 스펙 기준(source_specs)이 없으면
//   사람에게 묻지 않고 한 번 다시 크롤해 기준을 만든 뒤 다시 비교한다 (그동안 '준비 중'). 그래도 없으면 시스템 상태 한 줄 —
//   'AI 확인 필요'에 넣지 않고 승인 · 받기를 막지 않는다. 어느 제품인지는 서버 로그 · 작업 기록에만.
//   + 서버가 끝내 못 만든 행의 [다시 준비] · 받기 막기('N 준비 중') · 'N not prepared on the server' 줄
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

const legacyQa = JSON.stringify({ coverage: {} });                                   // 기준 없음 (source_specs · PD0008 둘 다 없음)
const modernQa = JSON.stringify({ coverage: { source_ownership: 2, source_specs: [] } });
const C = { urls: ['https://example.test/s1.jpg'], images_loaded: '1/1', broken: [], summaryErr: '', sections: {}, specTables: [] };
const hash = (text) => createHash('sha256').update(text).digest('hex');

function outDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-speccmp-'));
  const old = crawler.OUT_DIR; crawler.OUT_DIR = dir;
  t.after(() => { crawler.OUT_DIR = old; fs.rmSync(dir, { recursive: true, force: true }); });
  return dir;
}
function product(dir, slug, qa) {
  fs.mkdirSync(path.join(dir, slug), { recursive: true });
  fs.writeFileSync(path.join(dir, slug, 'mirror.json'), '{"sections": []}');
  fs.writeFileSync(path.join(dir, slug, 'qa_report.json'), qa);
}

test('no lg.com spec baseline: a system item that blocks nothing, re-crawled once', (t) => {
  const dir = outDir(t);
  product(dir, 'leg', legacyQa);
  const it = { slug: 'leg', url: 'https://www.lg.com/sg/leg/' };
  const ai = jobs.aiChecks({ channel: 'lazada' }, it, C), spec = ai.find((x) => x.k === 'spec');
  assert.equal(spec.ok, false);
  assert.equal(spec.sys, true);
  assert.equal(spec.unknown, true);
  assert.equal(spec.blocked, false);                                              // 승인 · 받기를 막지 않는다
  const row = { ...it, status: 'ok', unified: true, hash: 'h', contentDigest: 'd', ai };
  assert.equal(jobs.exportBlocked(row), false);
  assert.equal(jobs._sysHeld(row), false);                                        // 시스템 보류도 아니다 — 승인할 수 있는 행
  assert.deepEqual(jobs._fixPlan(row, ai), { crawl: true, draw: false });         // 사람에게 묻지 않고 다시 크롤
  assert.equal(jobs._crawlsFor(row, ai), 1);                                      // 한 번만 (기준이 없으면 lg.com 에 스펙이 없는 것)
  assert.equal(jobs._retryable({ ...row, crawls: 0 }, ai), true);
  assert.equal(jobs._retryable({ ...row, crawls: 1 }, ai), false);
  // 글이 빠진 것도 같이 있으면 예전처럼 3번까지
  assert.equal(jobs._crawlsFor(row, [...ai, { k: 'txt', ok: false, n: 6 }]), 3);
});

test('a real missing spec table is still a content problem; only the unknown part becomes a system item', (t) => {
  const dir = outDir(t);
  product(dir, 'a', JSON.stringify({ coverage: { missing_texts: [{ component_id: 'PD0008', text: 'Screen width' }] } }));
  product(dir, 'b', legacyQa);
  const spec = (it) => jobs.aiChecks({ channel: 'lazada' }, it, C).find((x) => x.k === 'spec');
  const one = spec({ slug: 'a', url: 'https://www.lg.com/sg/a/' });
  assert.equal(one.sys, undefined);
  assert.equal(one.blocked, true);
  // 묶음: 한 구성품은 빠진 스펙(내용), 다른 구성품은 기준 없음 → 내용 문제만 남고 '확인 못 함'은 묻지 않는다
  const mixed = spec({ bundle: [{ slug: 'a', model: 'A' }, { slug: 'b', model: 'B' }] });
  assert.equal(mixed.blocked, true);
  assert.equal(mixed.sys, undefined);
  assert.deepEqual(mixed.issues.map((x) => x.model), ['A']);
  assert.deepEqual(mixed.crawlParts, [1, 2]);                                   // 둘 다 예전 크롤 — 다시 크롤
});

test('old job records: a "Couldn’t verify lg.com specs" row is shown and treated as a system row', () => {
  const ai = [{ k: 'img', ok: true }, { k: 'spec', ok: false, unknown: true, blocked: true, crawl: true, issues: [{ model: 'X', unknown: true, regions: [] }] }];
  const it = { row: 2, slug: 'x', url: 'https://www.lg.com/sg/x/', status: 'ok', unified: true, hash: 'h', contentDigest: 'd', ai };
  assert.equal(jobs.exportBlocked(it), false);
  const v = jobs.jobView({ id: '00000000000000e1', upload: '00000000000000e2', status: 'ready', channel: 'lazada', check: {}, at: Date.now(), items: [it], resultRows: { 2: { hash: 'h', contentDigest: 'd' } } });
  const s = v.items[0].ai.find((x) => x.k === 'spec');
  assert.equal(s.sys, true);
  assert.equal(s.blocked, false);
  assert.equal(s.gaveUp, true);
});

async function fixture(t, crawlWrites) {
  const dir = outDir(t);
  const id = randomBytes(8).toString('hex'), root = path.join(jobs.DIR, id);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(path.join(jobs.DIR, 'jobs', id + '.json'), { force: true }); });
  t.mock.method(store, 'putBuffer', async () => {});
  t.mock.method(require('../slice-preview'), 'ensure', async () => {});
  t.mock.method(require('../edits'), 'getEdit', () => null);
  const url = 'https://www.lg.com/sg/fixture/legacy', slug = crawler.slugify(url);
  product(dir, slug, legacyQa);
  const crawls = [];
  t.mock.method(crawler, 'crawl', async (u, o) => { crawls.push([u, o.force]); if (crawlWrites) fs.writeFileSync(path.join(dir, slug, 'qa_report.json'), crawlWrites); });
  t.mock.method(global, 'fetch', async (u) => {
    const p = new URL(u).pathname;
    if (p === '/api/ebay-generate') return Response.json({ html: '<p>x</p>' });
    if (p === '/api/v1/slice-html') return Response.json({ html: '<img src="https://example.test/s1.jpg">', urls: ['https://example.test/s1.jpg'], count: 1, hash: 'h2', images_loaded: '1/1', broken: [], specTables: [] });
    throw new Error('unexpected ' + p);
  });
  const sheet = 'xl/worksheets/sheet1.xml', zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Test" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file(sheet, '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Product Name</t></is></c><c r="B1" t="inlineStr"><is><t>Description</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Legacy</t></is></c></row></sheetData></worksheet>');
  await jobs.saveUpload(id, await zip.generateAsync({ type: 'nodebuffer' }), {});
  const text = 'legacy PDP 0';
  const it0 = { row: 2, slug, url, status: 'ok', unified: true, hash: hash(text).slice(0, 20), contentDigest: hash(text), retrying: 1 };
  it0.ai = jobs.aiChecks({ channel: 'lazada' }, it0, C);
  const j = { id, upload: id, status: 'ready', channel: 'lazada', sheet, descCol: 1, check: {}, outName: 'fixture.xlsx', notify: { lang: 'en' }, base: 'https://example.test', items: [it0] };
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'texts-' + id + '.json'), JSON.stringify({ 2: text }));
  await jobs._writeResult(j, new Map([[2, text]]));
  return { j, it: j.items[0], crawls };
}

test('re-crawl gives no baseline either: one crawl, then a status line; the product is logged for admins', async (t) => {
  const { j, it, crawls } = await fixture(t, null);
  const warn = t.mock.method(console, 'warn', () => {});
  await jobs._retryLater(j, it, []);
  assert.deepEqual(crawls, [[it.url, true]]);                                     // 다시 크롤은 한 번
  const spec = it.ai.find((x) => x.k === 'spec');
  assert.equal(spec.sys, true);
  assert.equal(spec.gaveUp, true);                                                // 화면: '비교 못 함' 한 줄
  assert.equal(spec.blocked, false);
  assert.ok(it.cmpGaveUp > 0);                                                    // 작업 기록 (어드민)
  assert.ok(warn.mock.calls.some((c) => c.arguments[0] === '[bulk] spec compare gave up' && c.arguments[1] === j.id && c.arguments[2] === it.slug));
  assert.equal(it.retrying, undefined);
  assert.equal(jobs.exportBlocked(it), false);
});

test('re-crawl makes the baseline: compared again, nothing left to show', async (t) => {
  const { j, it, crawls } = await fixture(t, modernQa);
  const warn = t.mock.method(console, 'warn', () => {});
  await jobs._retryLater(j, it, []);
  assert.equal(crawls.length, 1);
  assert.equal(it.ai.find((x) => x.k === 'spec').ok, true);
  assert.equal(it.cmpGaveUp, undefined);
  assert.ok(!warn.mock.calls.some((c) => c.arguments[0] === '[bulk] spec compare gave up'));
});

test('screens: compare line, Retry on server holds, "N preparing" blocks download, "N not prepared" on Review and Download', () => {
  const rd = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const ck = rd('bulk/bulk-check.js'), rv = rd('bulk/bulk-review.js');
  for (const key of ['w_cmp', 'bCmp', 'prepN', 'retryB']) assert.equal((ck.match(new RegExp(`\\b${key}:`, 'g')) || []).length, 5, key);
  assert.match(ck, /spec: \(\) => \(x\.sys \? C\.T\.w_cmp/);
  assert.match(ck, /if \(check\.gaveUp\) out\.push\(\{ kind: 'cmp' \}\)/);
  // 한 장 보기: [다시 준비]는 시스템 보류에만 (공유 링크 아님), 승인 · 수정 요청은 그대로 막힘
  assert.match(ck, /data-a="retry" type="button" hidden/);
  assert.match(ck, /const sysH = !C\.share && sysHold\(u\)/);
  assert.match(ck, /retry: !chk && \(sysH \|\| isOld\(u\)\), remove: !chk && s !== 'rm', changes: !chk && s !== 'rm' && s !== 'busy' && !empty\(u\)/);
  // 받기: 준비 중이면 기다림 · 받기 단계 위 줄과 Review 위 줄에 'N not prepared on the server'
  assert.match(ck, /while \(prepping\(\)\) \{ alertLine\(core, T\.prepN\(prepping\(\)\)\)/);
  assert.match(ck, /const doneLine = [^\n]*\n[^\n]*sysHold[^\n]*\n[^\n]*sy \? T\.sysN\(sy\) : ''/);   // 받기 위 줄
  assert.match(ck, /const MAXR = 9, sysRows = rows\.filter\(\(r\) => sysHold\(r\.u\)\)/);
  assert.match(rv, /<b class="rv-n" id="rvSys"><\/b>/);
  assert.match(rv, /const done = ready && !left && !chg\.length && !fixedN && !prepN && okN > 0/);   // Fix = Build: 준비 중이면 [Review complete] 없음
  // 공유 링크로는 다시 준비를 보낼 수 없다
  assert.match(rd('bulk-share.js'), /const SHARE_ACTIONS = new Set\(\['ok', 'changes', 'remove', 'undo'\]\)/);
});

test('Retry on a server hold: no re-crawl unless the crawl itself failed', async (t) => {
  const dir = outDir(t);
  const url = 'https://www.lg.com/sg/fixture/held', slug = crawler.slugify(url);
  product(dir, slug, modernQa);
  const crawls = [];
  t.mock.method(crawler, 'crawl', async (u) => { crawls.push(u); });
  t.mock.method(store, 'putBuffer', async () => {});
  // 생성이 또 서버 쪽 이유로 실패해도 된다 — 여기서는 크롤 여부만 본다
  t.mock.method(global, 'fetch', async () => new Response(JSON.stringify({ error: 'page build failed', code: 'build_failed', sys: true }), { status: 503 }));
  t.mock.method(console, 'warn', () => {});
  const j = { id: randomBytes(8).toString('hex'), upload: 'x', channel: 'lazada', check: {}, items: [] };
  t.after(() => fs.rmSync(path.join(jobs.DIR, 'jobs', j.id + '.json'), { force: true }));
  const busy = { row: 2, slug, url, status: 'failed', sys: 'busy' };
  j.items.push(busy);
  await jobs._redo(j, busy, []);
  assert.deepEqual(crawls, []);
  const noCrawl = { row: 3, slug, url, status: 'failed', sys: 'crawl' };
  j.items.push(noCrawl);
  await jobs._redo(j, noCrawl, []);
  assert.deepEqual(crawls, [url]);
});

// 승인된 제품은 스펙 비교만을 위한 자동 다시 크롤에서 뺀다 (2026-12-08 장혁 결정 B) — 다시 크롤하면 crawled_at 이 늘어 승인이 풀리므로.
//   #179 ② 납품 지문 비교가 들어오면 이 규칙과 테스트를 지운다
const approve = (dir, slug) => fs.writeFileSync(path.join(dir, slug, 'approval.json'), JSON.stringify({ state: 'approved', by: 'tester', at: 1, via: 'bulk', crawled_at: 0, hashes: {} }));

test('approved product: no re-crawl for the spec baseline, one status line, approval kept, logged once', (t) => {
  const dir = outDir(t);
  product(dir, 'ok1', legacyQa); approve(dir, 'ok1');
  const it = { row: 2, slug: 'ok1', url: 'https://www.lg.com/sg/ok1/', status: 'ok', unified: true, hash: 'h', contentDigest: 'd' };
  const ai = jobs.aiChecks({ channel: 'lazada' }, it, C), spec = ai.find((x) => x.k === 'spec');
  assert.equal(spec.sys, true);
  assert.equal(spec.blocked, false);                                              // 승인 · 받기를 막지 않는다
  assert.equal(jobs._crawlsFor(it, ai), 0);
  assert.equal(jobs._retryable(it, ai), false);                                   // 자동 재시도 줄에 넣지 않음 ('준비 중' 없이 바로 한 줄)
  assert.equal(jobs._crawlsFor(it, [...ai, { k: 'txt', ok: false, n: 6 }]), 3);  // 다른 이유(빠진 문구가 많음)의 다시 크롤은 그대로
  assert.equal(jobs._crawlsFor(it, [...ai, { k: 'txt', ok: false, n: 2 }]), 0);  // 몇 줄만 빠진 승인 제품은 자동으로 다시 크롤하지 않는다 (2026-12-23)
  const warn = t.mock.method(console, 'warn', () => {});
  jobs._noteCmpSkip({ id: 'j1' }, it, ai); jobs._noteCmpSkip({ id: 'j1' }, it, ai);
  assert.equal(warn.mock.calls.filter((c) => c.arguments[0] === '[bulk] spec compare skipped (approved)').length, 1);
  assert.equal(it.cmpSkip, 'approved');
  assert.ok(it.cmpGaveUp > 0);
  const v = jobs.jobView({ id: '00000000000000f1', upload: '00000000000000f2', status: 'ready', channel: 'lazada', check: {}, at: Date.now(), items: [{ ...it, ai }], resultRows: { 2: { hash: 'h', contentDigest: 'd' } } });
  assert.equal(v.items[0].ai.find((x) => x.k === 'spec').gaveUp, true);           // 화면: 'Couldn’t compare specs'
  assert.equal(require('../approvals').status('ok1').status, 'approved');
});

test('approved product already in the retry queue: no crawl, approval stays approved, "skipped" not "gave up"', async (t) => {
  const { j, it, crawls } = await fixture(t, modernQa);
  approve(crawler.OUT_DIR, it.slug);
  const warn = t.mock.method(console, 'warn', () => {});
  await jobs._retryLater(j, it, []);
  assert.deepEqual(crawls, []);
  assert.equal(require('../approvals').status(it.slug).status, 'approved');
  assert.equal(it.ai.find((x) => x.k === 'spec').gaveUp, true);
  assert.ok(warn.mock.calls.some((c) => c.arguments[0] === '[bulk] spec compare skipped (approved)'));
  assert.ok(!warn.mock.calls.some((c) => c.arguments[0] === '[bulk] spec compare gave up'));
  assert.equal(it.retrying, undefined);
});

test('bundle: only the parts that are not approved are re-crawled for the baseline', (t) => {
  const dir = outDir(t);
  product(dir, 'p1', legacyQa); product(dir, 'p2', legacyQa); approve(dir, 'p1');
  const it = { row: 3, bundle: [{ url: 'https://www.lg.com/sg/p1/', slug: 'p1' }, { url: 'https://www.lg.com/sg/p2/', slug: 'p2' }] };
  const ai = [{ k: 'spec', ok: false, unknown: true, sys: true, crawl: true, crawlParts: [1, 2], issues: [{ unknown: true }] }];
  assert.equal(jobs._crawlsFor(it, ai), 1);
  approve(dir, 'p2');
  assert.equal(jobs._crawlsFor(it, ai), 0);
  const src = fs.readFileSync(path.join(__dirname, '..', 'bulk-jobs.js'), 'utf8');
  assert.match(src, /#179 ② 납품 지문 비교가 들어오면 제거/);                     // 지울 자리 표시
});
