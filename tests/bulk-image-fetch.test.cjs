// 서버가 lg.com 이미지를 못 받은 것은 제작자에게 'Missing lg.com image'로 보이지 않는다 (2026-12-07):
//   그리기 전 사본 받기를 기다리고, 그린 뒤 빈칸을 나누고(lg.com 404 · 410 / 서버 실패), 서버 실패는 간격을 두고 뒤에서 다시 받아 다시 그린다.
//   끝까지 못 받으면 시스템 상태 한 줄(받기 막음)과 서버 로그 · 작업 기록만 남는다
process.env.LG_VIA = 'plain'; process.env.BULK_CHECK_VIA = 'node'; process.env.LG_FIRECRAWL_FALLBACK = '0';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const JSZip = require('jszip');
const ic = require('../image-cache');
const jobs = require('../bulk-jobs');
const crawler = require('../crawler-routes');
const store = require('../crawl-store');

const A = 'https://www.lg.com/content/dam/a.jpg', B = 'https://www.lg.com/content/dam/b.jpg', C = 'https://www.lg.com/content/dam/c.jpg';
const blocked = () => Object.assign(new Error('lg.com 403'), { status: 403 });
const gone = () => Object.assign(new Error('lg.com 404'), { status: 404, gone: true });
const zeroGaps = (t) => { const old = [...jobs.FETCH_GAP]; jobs.FETCH_GAP.fill(0); t.after(() => old.forEach((v, i) => { jobs.FETCH_GAP[i] = v; })); };

test('prefetch is awaited before the slice is drawn (not only started)', async (t) => {
  let release;
  t.mock.method(ic, 'get', () => new Promise((r) => { release = r; }));
  const pre = jobs._prefetchImages(`<img src="${A}">`);
  let done = false;
  pre.done.then(() => { done = true; });
  await new Promise((r) => setImmediate(r));
  assert.equal(done, false);
  release({});
  await pre.done;
  assert.equal(done, true);
});

test('blank images after drawing are sorted: fetched now, lg.com 404/410, server failure, not lg.com', async (t) => {
  t.mock.method(ic, 'get', async (u) => { if (u === A) return {}; if (u === B) throw gone(); throw blocked(); });
  const sl = { broken: [{ src: A, slice: 1 }, { src: B, slice: 1 }, { src: C, slice: 2 }, { src: 'https://example.test/x.jpg', slice: 2 }] };
  await jobs._sortBroken(sl);
  assert.equal(sl.broken[0].sys, 'got');
  assert.equal(sl.broken[1].lgGone, 1);
  assert.equal(sl.broken[1].sys, undefined);
  assert.equal(sl.broken[2].sys, 'fail');
  assert.match(sl.broken[2].err, /403/);
  assert.equal(sl.broken[3].sys, undefined);
  assert.equal(sl.broken[3].lgGone, undefined);
});

test('server fetch failures leave the image row and become a system fetch row; 404 is not a problem', () => {
  const c = { urls: ['s1', 's2'], images_loaded: '1/5', broken: [
    { src: A, slice: 1, sys: 'fail' }, { src: A, slice: 2, sys: 'fail' }, { src: C, slice: 1, sys: 'got' },
    { src: B, slice: 1, lgGone: 1 }, { src: 'https://example.test/x.jpg', slice: 2 }] };
  const ai = jobs.aiChecks({ channel: 'lazada' }, { slug: 'x', bundle: [] }, c);
  const img = ai.find((x) => x.k === 'img'), fetch = ai.find((x) => x.k === 'fetch');
  assert.equal(img.bad, 1);                                // 크롤 QA 나 lg.com 밖의 진짜 빈칸만
  assert.deepEqual(img.at.map((b) => b.src), ['https://example.test/x.jpg']);
  assert.deepEqual(fetch, { k: 'fetch', ok: false, sys: true, n: 3, src: [A, C] });

  const only = jobs.aiChecks({ channel: 'lazada' }, { slug: 'x', bundle: [] }, { urls: ['s1'], images_loaded: '0/2',
    broken: [{ src: A, slice: 1, sys: 'fail' }, { src: B, slice: 1, lgGone: 1 }] });
  assert.equal(only.find((x) => x.k === 'img').ok, true);  // 제작자에게 'Missing lg.com image' 아님
  assert.equal(jobs.exportBlocked({ status: 'ok', unified: true, hash: 'h', contentDigest: 'd', ai: only.filter((x) => x.k !== 'spec') }), false);   // 다시 받는 동안은 busy(retrying)로 막힌다 — 행 자체는 막지 않는다
});

test('a fetch row asks for a background re-fetch (no crawl, no redraw count) up to the gap list', () => {
  const ai = [{ k: 'img', ok: true, n: 0, bad: 0, lg: 0 }, { k: 'fetch', ok: false, sys: true, n: 2, src: [A] }];
  assert.deepEqual(jobs._fixPlan({ status: 'ok' }, ai), { crawl: false, draw: false, fetch: true });
  assert.equal(jobs._retryable({ status: 'ok' }, ai), true);
  assert.equal(jobs._retryable({ status: 'ok', fetches: jobs.FETCH_GAP.length }, ai), false);
  assert.equal(jobs._fixPlan({ status: 'ok' }, [{ k: 'fetch', ok: false, gaveUp: true, blocked: true }]), null);
  assert.deepEqual(jobs.FETCH_GAP.map((x) => x / 1000), [30, 120, 300, 300, 300, 300]);
});

const hash = (text) => createHash('sha256').update(text).digest('hex');
async function fixture(t) {
  const id = randomBytes(8).toString('hex');
  const root = path.join(jobs.DIR, id);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-imgfetch-'));
  const oldDir = crawler.OUT_DIR;
  crawler.OUT_DIR = dir;
  t.after(() => {
    crawler.OUT_DIR = oldDir;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.join(jobs.DIR, 'jobs', id + '.json'), { force: true });
  });
  t.mock.method(store, 'putBuffer', async () => {});
  t.mock.method(require('../slice-preview'), 'ensure', async () => {});
  const url = 'https://www.lg.com/sg/fixture/alpha', slug = crawler.slugify(url);
  fs.mkdirSync(path.join(dir, slug));
  fs.writeFileSync(path.join(dir, slug, 'mirror.json'), '{"sections": []}');
  fs.writeFileSync(path.join(dir, slug, 'qa_report.json'), JSON.stringify({ coverage: { source_ownership: 2, source_specs: [] } }));
  const sheet = 'xl/worksheets/sheet1.xml', zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Test" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file(sheet, '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Product Name</t></is></c><c r="B1" t="inlineStr"><is><t>Description</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Alpha</t></is></c></row></sheetData></worksheet>');
  await jobs.saveUpload(id, await zip.generateAsync({ type: 'nodebuffer' }), {});
  const text = 'alpha PDP 0';
  const j = { id, upload: id, status: 'ready', channel: 'lazada', sheet, descCol: 1, check: {}, outName: 'fixture.xlsx',
    notify: { lang: 'en' }, base: 'https://example.test',
    items: [{ row: 2, slug, url, status: 'ok', unified: true, hash: hash(text).slice(0, 20), contentDigest: hash(text), retrying: 1,
      ai: [{ k: 'img', ok: true, n: 0, bad: 0, lg: 0 }, { k: 'fetch', ok: false, sys: true, n: 1, src: [A] },
        { k: 'spec', ok: true, blocked: false, crawl: false, issues: [] }] }] };
  fs.writeFileSync(path.join(root, 'texts-' + id + '.json'), JSON.stringify({ 2: text }));
  await jobs._writeResult(j, new Map([[2, text]]));
  return { j, it: j.items[0] };
}
// 생성 · 슬라이스 서버: 사본에 이미지가 있으면 채워서, 없으면 빈칸(broken)으로 그린다
function fakeServer(t, cached) {
  const draws = [];
  t.mock.method(global, 'fetch', async (u, req) => {
    const p = new URL(u).pathname, body = JSON.parse(req.body);
    if (p === '/api/ebay-generate') return Response.json({ html: `<img src="${A}">` });
    if (p === '/api/v1/slice-html') {
      if (body.cacheOnly) return new Response('miss', { status: 404 });
      draws.push(body.rev);
      const ok = cached.has(A);
      return Response.json({ html: '<img src="https://example.test/s1.jpg">', urls: ['https://example.test/s1.jpg'], count: 1,
        hash: 'h' + draws.length, images_loaded: ok ? '1/1' : '0/1', broken: ok ? [] : [{ src: A, slice: 1 }], specTables: [] });
    }
    throw new Error('unexpected ' + p);
  });
  return draws;
}

test('blocked, then fetched: the screen shows "preparing" meanwhile, then the PDP is redrawn and the fetch row is gone', async (t) => {
  zeroGaps(t);
  const { j, it } = await fixture(t);
  const cached = new Set(); let calls = 0;
  t.mock.method(ic, 'get', async (u) => { calls += 1; if (calls < 2) throw blocked(); cached.add(u); return {}; });
  const draws = fakeServer(t, cached);
  const redo = [];
  t.mock.method(store, 'putBuffer', async (key, buf) => { if (key.startsWith('bulk/jobs/')) redo.push(JSON.parse(buf).items[0].redo); });
  await jobs._retryLater(j, it, []);
  assert.ok(redo.includes('fetch'));                                   // 기다리는 동안 화면은 '준비 중'(자동으로 다시 받는 중)
  assert.equal(draws.length, 1);                                       // 받아진 뒤 한 번만 다시 그림
  assert.equal(it.ai.find((x) => x.k === 'fetch'), undefined);
  assert.equal(it.ai.find((x) => x.k === 'img').ok, true);
  assert.equal(it.fetches, 2);
  assert.deepEqual(it.fetchLog.map((x) => [x.try, x.failed]), [[1, 1], [2, 0]]);
  assert.match(it.fetchLog[0].err, /403/);
  assert.equal(it.retrying, undefined);
  assert.equal(it.redo, undefined);
  assert.equal(jobs.exportBlocked(it), false);
});

test('still blocked after every gap: a blocked system row and a server log line, never a creator image problem', async (t) => {
  zeroGaps(t);
  const { j, it } = await fixture(t);
  t.mock.method(ic, 'get', async () => { throw blocked(); });
  const draws = fakeServer(t, new Set());
  const warn = t.mock.method(console, 'warn', () => {});
  await jobs._retryLater(j, it, []);
  assert.equal(draws.length, 0);                                       // 못 받는 동안은 다시 그리지 않는다
  assert.equal(it.fetches, jobs.FETCH_GAP.length);
  assert.equal(it.fetchLog.length, jobs.FETCH_GAP.length);
  const row = it.ai.find((x) => x.k === 'fetch');
  assert.equal(row.gaveUp, true);
  assert.equal(row.blocked, true);
  assert.equal(it.ai.find((x) => x.k === 'img').ok, true);
  assert.equal(jobs.exportBlocked(it), false);                         // 시스템 보류 (2026-12-07): 빈칸 있는 PDP 는 엑셀에 넣지 않고(행은 그대로) 받기는 막지 않는다
  assert.equal(jobs._sysHeld(it), true);
  assert.ok(warn.mock.calls.some((c) => c.arguments[0] === '[bulk] lg.com image fetch gave up' && c.arguments[1] === j.id));
  assert.equal(warn.mock.calls.filter((c) => c.arguments[0] === '[bulk] lg.com image fetch retry').length, jobs.FETCH_GAP.length);
  assert.equal(it.retrying, undefined);
});

test('screens: a server fetch row is not "AI check needed" until it gives up; 5 languages; no new CSS', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'bulk', 'bulk-check.js'), 'utf8');
  for (const k of ['rcFetch', 'w_fetch', 'bFetch']) assert.equal((src.match(new RegExp(`\\b${k}:`, 'g')) || []).length, 5, k);
  assert.match(src, /const shown = \(x\) => !x\.ok && !\(x\.sys && !x\.gaveUp\)/);
  const review = fs.readFileSync(path.join(__dirname, '..', 'bulk', 'bulk-review.js'), 'utf8');
  assert.match(review, /!x\.sys/);
  // 새 CSS 없음: 다시 받는 중인 칸은 기존 '다시 그리는 중' 칸 모양(gd-rd gd-draw)을 쓴다
  assert.match(src, /rd === 'fetch' \? 'draw'/);
});
