// 벌크 Check 업로드 중 서버 재시작 (2026-12-17): 받자마자 원본 · meta · 진행 상태(task.json)를 남기고,
// 재시작(uploadTasks 비우기) 뒤 조회하면 결과를 그대로 주거나 저장한 원본으로 다시 시작한다. 실제 네트워크 없음 (가짜 fetch · 버킷 없음)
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
const crawler = require('../crawler-routes');
const jobs = require('../bulk-jobs');
const store = require('../crawl-store');
const countries = require('../bulk-country');
const routes = require('../bulk-routes');
const ROOT = path.join(__dirname, '..');
const url = (code) => `https://www.lg.com/sg/washers/${code.toLowerCase()}/`;

async function workbook(codes) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Products" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  const rows = [['et_title_product_id', 'et_title_parent_sku', 'et_title_product_name', 'et_title_product_description'],
    ...codes.map((c, i) => [String(3000 + i), c, 'LG ' + c, 'old'])];
  zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData>' + rows.map((row, i) => `<row r="${i + 1}">` + row.map((v, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"><is><t>${v}</t></is></c>`).join('') + '</row>').join('') + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

function setup(t) {
  const codes = ['RS101', 'RS102', 'RS103'];
  const products = {};
  for (const c of ['RS101']) { const u = url(c); products[crawler.slugify(u)] = { url: u, slug: crawler.slugify(u), country: 'sg', model: c }; }
  t.mock.method(catalog, 'productIndex', () => ({ products, byModel: new Map(Object.values(products).map((p) => [p.model, [p.slug]])) }));
  t.mock.method(sitemap, 'index', async () => ({ idx: new Map(codes.map((c) => [c, [{ url: url(c), lastmod: '' }]])) }));
  t.mock.method(countries, 'check', async () => null);
  t.mock.method(countries, 'remember', async () => {});
  const bucket = new Map();   // 가짜 버킷 — 로컬 파일을 지워도(새 서버) 버킷에서 다시 받는지
  t.mock.method(store, 'putBuffer', async (k, b) => { bucket.set(k, Buffer.from(b)); });
  t.mock.method(store, 'getBuffer', async (k) => bucket.get(k) || null);
  const orig = global.fetch;
  const ctl = { contacted: 0, gate: null, release: null };
  ctl.hold = () => { ctl.gate = new Promise((r) => { ctl.release = r; }); };
  ctl.hold();
  t.mock.method(global, 'fetch', async (request, options) => {
    const u = new URL(request);
    if (u.hostname === '127.0.0.1') return orig(request, options);
    ctl.contacted++;
    await ctl.gate;
    return new Response(`<html><head><link rel="canonical" href="${u.href}"><script type="application/ld+json">{"@type":"Product"}</script></head>`, { status: 200, headers: { 'content-type': 'text/html' } });
  });
  return { codes, ctl, bucket };
}
async function serve(t) {
  const app = express(); app.use(express.json()); app.use(routes.router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  return `http://127.0.0.1:${server.address().port}/api/v1/bulk`;
}
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const restart = () => routes._uploadTasks.clear();   // 가짜 재시작: 메모리의 진행 상태가 사라진다

test('the file and progress are saved on arrival; after a restart mid-match the poll restarts matching from the saved file', async (t) => {
  const { codes, ctl } = setup(t);
  const base = await serve(t);
  const up = await fetch(base + '/upload?country=sg&name=sg-shopee.xlsx&check=1&async=1&archive=0', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await workbook(codes) });
  assert.equal(up.status, 202);
  const { id } = await up.json();
  const dir = path.join(jobs.DIR, id);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // 매칭이 끝나기 전에 이미 원본 · meta · 진행 상태가 디스크에
  assert.ok(fs.existsSync(path.join(dir, 'source.xlsx')));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')).check, { country: 'sg' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'task.json'), 'utf8')).status, 0);
  for (let i = 0; i < 100 && ctl.contacted < 1; i++) await nap(20);
  // 서버 재시작 + 로컬 디스크도 새것 (task.json · 원본은 버킷에서)
  restart();
  fs.rmSync(dir, { recursive: true, force: true });
  let d = await (await fetch(`${base}/upload/${id}`)).json();
  assert.equal(d.pending, true);
  assert.equal(d.resumed, 1);
  assert.ok(fs.existsSync(path.join(dir, 'source.xlsx')));   // 버킷에서 다시 받음
  ctl.release();
  for (let i = 0; i < 200 && d.pending; i++) { await nap(20); d = await (await fetch(`${base}/upload/${id}`)).json(); }
  assert.equal(d.id, id);
  assert.deepEqual(d.rows.map((r) => r.row), [2, 3, 4]);
  assert.ok(d.rows.every((r) => r.candidates.length || r.lg));
  await nap(50);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'task.json'), 'utf8'));
  assert.equal(saved.status, 200);
});

test('a finished upload survives a restart: the saved result is returned without matching again', async (t) => {
  const { codes, ctl } = setup(t);
  ctl.release();
  const base = await serve(t);
  const up = await fetch(base + '/upload?country=sg&name=sg-shopee.xlsx&check=1&async=1&archive=0', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await workbook(codes) });
  let d = await up.json();
  const id = d.id;
  t.after(() => fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }));
  for (let i = 0; i < 200 && d.pending; i++) { await nap(20); d = await (await fetch(`${base}/upload/${id}`)).json(); }
  await nap(50);
  const before = ctl.contacted;
  restart();
  const again = await (await fetch(`${base}/upload/${id}`)).json();
  assert.equal(again.pending, undefined);
  assert.deepEqual(again.rows.map((r) => r.row), d.rows.map((r) => r.row));
  assert.equal(ctl.contacted, before);   // lg.com 을 다시 열지 않음
});

test('nothing saved, or restarted twice already: 404 upload_lost with a plain message (the page then uploads once more)', async (t) => {
  setup(t);
  const base = await serve(t);
  const r = await fetch(`${base}/upload/ffffffffffffffff`);
  assert.equal(r.status, 404);
  const j = await r.json();
  assert.equal(j.code, 'upload_lost');
  assert.doesNotMatch(j.error, /upload not found/);
  const id = 'eeeeeeeeeeeeeeee', dir = path.join(jobs.DIR, id);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  await jobs.saveUpload(id, await workbook(['RS101']), { fileName: 'x.xlsx', at: Date.now(), check: { country: 'sg' } });
  await jobs.saveTask(id, { status: 0, at: Date.now(), country: 'sg', resumed: 2 });
  assert.equal((await fetch(`${base}/upload/${id}`)).status, 404);
});

test('page: on upload_lost it re-uploads the same file once with one line, a second loss shows the error; old wording is gone', () => {
  const js = fs.readFileSync(path.join(ROOT, 'bulk/bulk.js'), 'utf8');
  assert.match(js, /e\.code === 'upload_lost' && !reUp/);
  assert.match(js, /reUp = 1; \$\('pnote'\)\.textContent = t\('reUp'\)/);
  assert.match(js, /d = await send\(\); continue;/);
  global.window = {};
  require('../bulk/bulk-i18n.js');
  const TX = global.window.BULK_TX;
  assert.equal(TX.en.reUp, 'The server was updated, so we uploaded your file again');
  assert.equal(TX.ko.reUp, '서버가 업데이트돼서 파일을 다시 올렸어요');
  assert.equal(TX.en.e_upload_lost.length, 2); assert.equal(TX.ko.e_upload_lost.length, 2);
  assert.match(fs.readFileSync(path.join(ROOT, 'bulk/index.html'), 'utf8'), /id="pnote" hidden/);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'bulk-routes.js'), 'utf8'), /upload not found — upload again/);
});
