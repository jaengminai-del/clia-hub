// 벌크 Check 업로드: 바로 응답 + 진행 조회 + /build 가 업로드 때 매칭을 다시 계산하지 않음 (2026-11-30)
// lg.com 요청은 시험용 가짜 fetch 로 (lg-fetch 기본 경로는 curl_cffi 작업자)
process.env.LG_VIA = 'plain'; process.env.BULK_CHECK_VIA = 'node'; process.env.LG_FIRECRAWL_FALLBACK = '0';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const JSZip = require('jszip');
const express = require('express');
const catalog = require('../bulk-catalog');
const sitemap = require('../bulk-sitemap');
const match = require('../bulk-check-match');
const crawler = require('../crawler-routes');
const jobs = require('../bulk-jobs');
const store = require('../crawl-store');
const countries = require('../bulk-country');
const url = (code) => `https://www.lg.com/sg/washers/${code.toLowerCase()}/`;

async function workbook(codes) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Products" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  const rows = [['et_title_product_id', 'et_title_parent_sku', 'et_title_product_name', 'et_title_product_description'],
    ...codes.map((c, i) => [String(2000 + i), c, 'LG ' + c, 'old'])];
  zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData>' + rows.map((row, i) => `<row r="${i + 1}">` + row.map((v, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"><is><t>${v}</t></is></c>`).join('') + '</row>').join('') + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

test('select reports model-level progress: sitemap, then verify counts up to the total', async () => {
  const idx = { products: {}, byModel: new Map() };
  const sm = new Map(['PQ201', 'PQ202', 'PQ203'].map((c) => [c, [{ url: url(c), lastmod: '' }]]));
  const out = { cols: {}, rows: ['PQ201', 'PQ202', 'PQ203', 'PQ201', 'PQ209'].map((c, i) => ({ row: i + 2, parentSku: c, sku: '', name: '' })) };
  const seen = [];
  const orig = sitemap.index; sitemap.index = async () => ({ idx: sm });
  try {
    const r = await match.select(out, 'sg', idx, async (u) => (u.includes('pq202') ? false : u.includes('pq203') ? null : true), (p) => seen.push(p));
    assert.deepEqual([...r.hits.keys()].sort(), [2, 4, 5]);   // 202 없음 → 빠짐, 203 확인 못 함 → 포함, 209 사이트맵에 없음
    assert.equal(seen[0].phase, 'sitemap');
    const last = seen.at(-1);
    assert.equal(last.phase, 'done');
    assert.equal(last.total, 4);       // 같은 모델(PQ201 두 행)은 한 번
    assert.equal(last.done, 4);
    assert.equal(last.matched, 2);
    assert.equal(last.pages, 3);
    assert.equal(last.unsure, 1);
    const verify = seen.filter((p) => p.phase === 'verify').map((p) => p.done);
    assert.deepEqual(verify, [...verify].sort((a, b) => a - b));
  } finally { sitemap.index = orig; }
});

test('async upload answers at once, progress is polled, and /build reuses the upload match without opening lg.com again', async (t) => {
  const codes = ['PQ101', 'PQ102', 'PQ103', 'PQ104', 'PQ105'];
  const products = {};
  for (const c of ['PQ101', 'PQ102']) { const u = url(c); products[crawler.slugify(u)] = { url: u, slug: crawler.slugify(u), country: 'sg', model: c }; }
  t.mock.method(catalog, 'productIndex', () => ({ products, byModel: new Map(Object.values(products).map((p) => [p.model, [p.slug]])) }));
  t.mock.method(sitemap, 'index', async () => ({ idx: new Map(codes.slice(0, 4).map((c) => [c, [{ url: url(c), lastmod: '' }]])) }));
  t.mock.method(countries, 'check', async () => null);
  t.mock.method(countries, 'remember', async () => {});
  t.mock.method(store, 'putBuffer', async () => {});
  const orig = global.fetch;
  let release, contacted = 0;
  const gate = new Promise((r) => { release = r; });
  t.mock.method(global, 'fetch', async (request, options) => {
    const u = new URL(request);
    if (u.hostname === '127.0.0.1') return orig(request, options);
    contacted++;
    await gate;   // 진행 중 상태를 볼 수 있게 lg.com 응답을 잠깐 붙잡는다
    const sku = u.pathname.split('/').filter(Boolean).at(-1);
    if (sku === 'pq103') return new Response('', { status: 404, headers: { 'content-type': 'text/html' } });
    return new Response(`<html><head><link rel="canonical" href="${u.href}"><script type="application/ld+json">{"@type":"Product"}</script></head>`, { status: 200, headers: { 'content-type': 'text/html' } });
  });
  const app = express(); app.use(express.json()); app.use(require('../bulk-routes').router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/v1/bulk`;
  const made = [];
  t.after(async () => { await new Promise((r) => server.close(r)); for (const id of made) fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }); });
  let j;
  t.mock.method(jobs, 'create', (o) => { j = { ...o, id: o.upload, status: 'queued' }; return j; });
  t.mock.method(jobs, 'jobView', () => j);

  const up = await fetch(base + '/upload?country=sg&name=shopee.xlsx&check=1&async=1', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await workbook(codes) });
  assert.equal(up.status, 202);
  let d = await up.json(); made.push(d.id);
  assert.equal(d.pending, true);
  // lg.com 이 아직 답하지 않음 → 진행 중, 숫자가 보인다
  for (let i = 0; i < 100 && !(d.progress && d.progress.phase === 'verify' && d.progress.done >= 1); i++) { await new Promise((r) => setTimeout(r, 20)); d = await (await fetch(`${base}/upload/${d.id}`)).json(); }
  assert.equal(d.pending, true);
  assert.equal(d.progress.phase, 'verify');
  assert.equal(d.progress.total, 5);
  assert.equal(d.progress.done, 1);   // PQ105: 사이트맵에 없음 → 페이지를 열지 않고 바로 끝
  release();
  while (d.pending) { await new Promise((r) => setTimeout(r, 20)); d = await (await fetch(`${base}/upload/${made[0]}`)).json(); }
  assert.equal(d.id, made[0]);
  assert.deepEqual(d.rows.filter((r) => r.candidates.length || r.lg).map((r) => r.row), [2, 3, 5]);   // 103 은 404 → 그대로
  assert.equal(d.selected, undefined);
  const before = contacted;
  assert.equal(before, 4);
  const build = await fetch(base + '/build', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: d.id, sheet: d.sheet, country: 'sg', channel: 'shopee', descCol: d.cols.desc, check: {}, items: d.rows.map((r) => ({ row: r.row })) }) });
  assert.equal(build.status, 200, JSON.stringify(await build.clone().json()));
  assert.deepEqual(j.items.map((x) => x.row), [2, 3, 5]);
  assert.equal(contacted, before);   // /build 는 lg.com 을 다시 열지 않는다
  assert.equal((await fetch(`${base}/upload/ffffffffffffffff`)).status, 404);
});
