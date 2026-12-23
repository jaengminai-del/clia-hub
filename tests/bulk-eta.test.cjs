// 신규 등록 개수 제한 없음 + 예상 시간 · 남은 시간 · 데이터 불러오는 중 단계 (2026-11-30). 실제 크롤은 돌리지 않는다
// lg.com 요청은 시험용 가짜 fetch 로 (lg-fetch 기본 경로는 curl_cffi 작업자)
process.env.LG_VIA = 'plain'; process.env.BULK_CHECK_VIA = 'node'; process.env.LG_FIRECRAWL_FALLBACK = '0';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const JSZip = require('jszip');
const express = require('express');
const eta = require('../bulk-eta');
const catalog = require('../bulk-catalog');
const sitemap = require('../bulk-sitemap');
const jobs = require('../bulk-jobs');
const store = require('../crawl-store');
const countries = require('../bulk-country');
const url = (code) => `https://www.lg.com/sg/washers/${code.toLowerCase()}/`;

async function workbook(codes) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Products" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  const rows = [['et_title_product_id', 'et_title_parent_sku', 'et_title_product_name', 'et_title_product_description'], ...codes.map((c, i) => [String(3000 + i), c, 'LG ' + c, 'old'])];
  zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData>' + rows.map((row, i) => `<row r="${i + 1}">` + row.map((v, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"><is><t>${v}</t></is></c>`).join('') + '</row>').join('') + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'nodebuffer' });
}
async function server(t) {
  const app = express(); app.use(express.json({ limit: '10mb' })); app.use(require('../bulk-routes').router);
  const srv = app.listen(0, '127.0.0.1'); await once(srv, 'listening');
  t.after(() => new Promise((r) => srv.close(r)));
  return `http://127.0.0.1:${srv.address().port}/api/v1/bulk`;
}

test('estimate: without enough recent crawls it uses the production seed as a range; long jobs need confirmation', () => {
  eta._reset();
  const big = eta.estimate({ crawls: 724, rows: 784, conc: 2 });
  assert.equal(big.basis.crawl.source, 'seed');
  assert.deepEqual([big.low, big.mid, big.high], [Math.round(724 * 22 / 2 + 20), Math.round(724 * 29 / 2 + 20), Math.round(724 * 38 / 2 + 20)]);   // 약 2.2 · 2.9 · 3.8시간
  assert.equal(big.long, true);
  const small = eta.estimate({ crawls: 4, rows: 60, conc: 2 });
  assert.equal(small.long, false);
  assert.equal(small.mid, Math.round(Math.max(4 * 29 / 2, 60 * 4) + 20));   // 내용 만들기(CLIA 행, 기본 행당 4초) 쪽이 더 길면 그쪽
  assert.equal(eta.estimate({ crawls: 0, rows: 0 }).mid, 0);
  // 다른 작업이 먼저 줄 세운 크롤도 기다린다
  assert.equal(eta.estimate({ crawls: 10, rows: 10, ahead: 30, conc: 2 }).mid, Math.round(40 * 29 / 2 + 20));
});

test('estimate: recent production crawls replace the seed once there are 10', () => {
  eta._reset();
  for (let i = 0; i < 9; i++) eta.record('crawl', 60);
  assert.equal(eta.stats('crawl').source, 'seed');
  eta.record('crawl', 60);
  const s = eta.stats('crawl');
  assert.equal(s.source, 'live'); assert.deepEqual(s.p, [60, 60, 60]);
  assert.equal(eta.estimate({ crawls: 100, rows: 100, conc: 2 }).mid, 100 * 60 / 2 + 20);
  eta.record('crawl', -1); eta.record('crawl', 99999); eta.record('nope', 5);   // 이상한 값은 버린다
  assert.equal(eta.stats('crawl').n, 10);
  eta._reset();
});

test('job view reports registrations by unique URL (bundle parts included) and the time left', () => {
  eta._reset();
  const j = { id: '00000000000000aa', upload: '00000000000000bb', status: 'running', channel: 'shopee', country: 'sg', check: null, at: Date.now(), items: [
    { row: 2, url: url('ET1'), register: true, status: 'crawling' },
    { row: 3, url: url('ET1'), register: true, status: 'queued' },                       // 같은 주소 → 한 번
    { row: 4, url: url('ET2'), register: true, crawled: true, status: 'working' },
    { row: 5, bundle: [{ url: url('ET3'), register: true, crawled: true }, { url: url('ET4'), register: true }, { slug: 'own', url: url('ET5') }], status: 'crawling' },
    { row: 6, slug: 'own', url: url('ET5'), status: 'ok' },
  ] };
  const v = jobs.jobView(j);
  assert.deepEqual(v.reg, { total: 4, done: 2 });
  assert.ok(v.eta && v.eta.mid > 0);
  assert.equal(v.eta.mid, eta.estimate({ crawls: 2, rows: 4, conc: jobs.CRAWL_CONC }).mid);
  // 크롤이 5개 이상 끝나면 이 작업에서 잰 속도로
  const k = { ...j, crawlAt: Date.now() - 100 * 1000, items: Array.from({ length: 10 }, (_, i) => ({ row: i + 2, url: url('EZ' + i), register: true, crawled: i < 5, status: i < 5 ? 'ok' : 'queued' })) };
  const w = jobs.jobView(k);
  assert.deepEqual(w.reg, { total: 10, done: 5 });
  assert.equal(w.eta.sure, true);
  assert.ok(Math.abs(w.eta.mid - (5 * 20 + 20)) <= 2, JSON.stringify(w.eta));   // 크롤 하나 20초(100초 ÷ 5) × 남은 5 + 마지막 내용
  assert.equal(jobs.jobView({ ...j, status: 'ready' }).eta, null);
});

test('/build no longer caps new registrations (350 new products start one job), /estimate counts the queue', async (t) => {
  const codes = Array.from({ length: 350 }, (_, i) => 'NR' + String(1000 + i));
  t.mock.method(catalog, 'productIndex', () => ({ products: {}, byModel: new Map() }));
  t.mock.method(sitemap, 'index', async () => ({ idx: new Map(codes.map((c) => [c, [{ url: url(c), lastmod: '' }]])) }));
  t.mock.method(countries, 'check', async () => null);
  t.mock.method(countries, 'remember', async () => {});
  t.mock.method(store, 'putBuffer', async () => {});
  const orig = global.fetch;
  t.mock.method(global, 'fetch', async (request, options) => {
    const u = new URL(request);
    if (u.hostname === '127.0.0.1') return orig(request, options);
    return new Response(`<html><head><link rel="canonical" href="${u.href}"><script type="application/ld+json">{"@type":"Product"}</script></head>`, { status: 200, headers: { 'content-type': 'text/html' } });
  });
  let made = null;
  t.mock.method(jobs, 'create', (o) => (made = { ...o, id: 'x', status: 'running' }));   // 작업은 만들기만 (크롤하지 않음)
  t.mock.method(jobs, 'jobView', (j) => ({ id: j.id, items: j.items.length }));
  t.mock.method(jobs, 'crawlQueue', () => 7);
  const base = await server(t);
  const up = await fetch(base + '/upload?country=sg&name=big.xlsx&check=1', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await workbook(codes) });
  const d = await up.json(); assert.equal(up.status, 200, JSON.stringify(d));
  t.after(() => fs.rmSync(path.join(jobs.DIR, d.id), { recursive: true, force: true }));
  assert.equal(d.rows.filter((r) => r.lg).length, 350);
  const b = await fetch(base + '/build', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: d.id, sheet: d.sheet, country: 'sg', channel: 'shopee', descCol: d.cols.desc, check: {}, items: d.rows.map((r) => ({ row: r.row })) }) });
  assert.equal(b.status, 200, JSON.stringify(await b.clone().json()));
  assert.equal(made.items.length, 350);
  assert.ok(made.items.every((x) => x.register));
  const e = await (await fetch(base + '/estimate?crawls=350&rows=350')).json();
  assert.equal(e.ahead, 7); assert.equal(e.conc, jobs.CRAWL_CONC); assert.equal(e.crawls, 350); assert.equal(e.long, true);
  assert.ok(e.low < e.mid && e.mid < e.high);
  const cfg = await (await fetch(base + '/config')).json();
  assert.equal(cfg.secPerCrawl, Math.round(eta.stats('crawl').p[1]));
});

test('async upload right after a deploy shows "loading product data" first, then matches', async (t) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  let pulled = false;
  t.mock.method(store, 'whenPulled', (ms) => (pulled ? Promise.resolve(true) : Promise.race([gate.then(() => true), new Promise((r) => setTimeout(() => r(false), Math.min(ms, 5000)))])));
  t.mock.method(catalog, 'productIndex', () => ({ products: {}, byModel: new Map() }));
  let invalidated = 0;
  t.mock.method(catalog, 'invalidate', () => { invalidated++; });
  t.mock.method(sitemap, 'index', async () => ({ idx: new Map() }));
  t.mock.method(countries, 'check', async () => null);
  t.mock.method(store, 'putBuffer', async () => {});
  const base = await server(t);
  const up = await fetch(base + '/upload?country=sg&name=w.xlsx&check=1&async=1', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await workbook(['WU101', 'WU102']) });
  assert.equal(up.status, 202);
  let d = await up.json();
  t.after(() => fs.rmSync(path.join(jobs.DIR, d.id), { recursive: true, force: true }));
  assert.equal(d.progress.phase, 'warming');
  d = await (await fetch(`${base}/upload/${d.id}`)).json();
  assert.equal(d.progress.phase, 'warming');
  pulled = true; release();
  const id = d.id;
  while (d.pending) { await new Promise((r) => setTimeout(r, 20)); d = await (await fetch(`${base}/upload/${id}`)).json(); }
  assert.equal(d.rows.length, 2);
  assert.equal(invalidated, 1);   // 받기 전에 만든 제품 목록을 버리고 다시
});

test('matching % runs 0→100 over its own phases by real time; preparation has its own 0→100', () => {
  eta._reset();
  const a = ['warming', 'country'].map((phase) => eta.uploadPct({ phase }).pct);
  assert.deepEqual(a, [0, 0]);
  const sm = eta.uploadPct({ phase: 'sitemap', expect: 1158 }).pct;   // 모델 수 전: 엑셀 행 수로 어림
  assert.ok(Math.abs(sm - 2 / (5 + 1158 * 0.2) * 100) < 1e-9);
  const v = [0, 250, 500, 983].map((done) => eta.uploadPct({ phase: 'verify', total: 983, done }).pct);
  assert.ok(v[0] >= sm, `${sm} → ${v[0]}`);   // 모델 수(983) < 행 수(1158) → 앞으로
  assert.ok(v.every((x, i) => i === 0 || x > v[i - 1]));
  assert.ok(Math.abs(v[3] - 100) < 1e-9);
  assert.equal(eta.uploadPct({ phase: 'done', total: 983, done: 983 }).pct, 100);
  // 준비: 따로 0 에서
  // 준비: 끝난 행 ÷ 전체 행 (시간이 아니라 — 14/94 인데 85% 가 되지 않게), 끝나기 전엔 99 까지
  assert.equal(eta.prepPct(0, 94), 0);
  assert.ok(Math.abs(eta.prepPct(14, 94) - 14.89) < 0.01);
  assert.equal(eta.prepPct(94, 94), 99);
  assert.equal(eta.prepPct(0, 0), 100);
});

test('upload % never goes back and reaches 100; the job % starts at 0 and never goes back; no "loading" phase on a warm server', async (t) => {
  eta._reset();
  t.mock.method(catalog, 'productIndex', () => ({ products: {}, byModel: new Map() }));
  t.mock.method(sitemap, 'index', async () => ({ idx: new Map(['PP101', 'PP102', 'PP103'].map((c) => [c, [{ url: url(c), lastmod: '' }]])) }));
  t.mock.method(countries, 'check', async () => null);
  t.mock.method(countries, 'remember', async () => {});
  t.mock.method(store, 'putBuffer', async () => {});
  t.mock.method(store, 'whenPulled', async () => true);
  const orig = global.fetch;
  t.mock.method(global, 'fetch', async (request, options) => {
    const u = new URL(request);
    if (u.hostname === '127.0.0.1') return orig(request, options);
    await new Promise((r) => setTimeout(r, 30));
    return new Response(`<html><head><link rel="canonical" href="${u.href}"><script type="application/ld+json">{"@type":"Product"}</script></head>`, { status: 200, headers: { 'content-type': 'text/html' } });
  });
  let made = null;
  t.mock.method(jobs, 'create', (o) => (made = { ...o, id: 'p', status: 'running', at: Date.now() }));
  const view = jobs.jobView;
  t.mock.method(jobs, 'jobView', (j) => ({ id: j.id }));
  const base = await server(t);
  const up = await fetch(base + '/upload?country=sg&name=p.xlsx&check=1&async=1', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await workbook(['PP101', 'PP102', 'PP103', 'PP104']) });
  let d = await up.json(); const id = d.id;
  t.after(() => fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }));
  assert.notEqual(d.progress.phase, 'warming');   // 데이터를 이미 받은 서버
  const seen = [d.progress.pct];
  while (d.pending) { await new Promise((r) => setTimeout(r, 5)); d = await (await fetch(`${base}/upload/${id}`)).json(); if (d.pending) { seen.push(d.progress.pct); assert.notEqual(d.progress.phase, 'warming'); } }
  assert.ok(seen.every((x, i) => typeof x === 'number' && (i === 0 || x >= seen[i - 1])), JSON.stringify(seen));
  assert.ok(seen.some((x) => x > 0 && x < 100), JSON.stringify(seen));
  const b = await fetch(base + '/build', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, sheet: d.sheet, country: 'sg', channel: 'shopee', descCol: d.cols.desc, check: {}, items: d.rows.map((r) => ({ row: r.row })) }) });
  assert.equal(b.status, 200);
  const j = { ...made, items: made.items.map((x) => ({ ...x, status: 'queued' })) };
  const p1 = view(j).pct;
  assert.equal(p1, 0);   // 준비는 0 에서
  j.at -= 3600 * 1000;
  assert.equal(view(j).pct, 0);   // 시간이 지나도 끝난 행이 없으면 그대로 (예전엔 시간으로 올라갔다)
  j.items[0].status = 'ok';
  const p2 = view(j).pct;
  assert.ok(Math.abs(p2 - 100 / j.items.length) < 0.1, `${p1} → ${p2}`);
  j.items[0].status = 'working';   // 다시 준비해도 뒤로 가지 않는다
  assert.equal(view(j).pct, p2);
  assert.equal(view({ ...j, status: 'ready' }).pct, 100);
});

test('while running, the time left follows this job\'s real speed once 5 CLIA rows are done', () => {
  eta._reset();
  const jobs = require('../bulk-jobs');
  const items = Array.from({ length: 94 }, (_, i) => ({ row: i + 2, slug: 's' + i, status: i < 14 ? 'ok' : 'working', ...(i >= 90 ? { register: true, crawled: true } : {}) }));
  // 운영 SG 94행처럼: 7분 30초에 CLIA 행 14개 → 행당 약 32초 → 남은 76행(신규 4 포함)에 약 40분 · % 는 끝난 행 기준 약 15%
  const j = { id: 'e'.repeat(16), status: 'running', check: {}, channel: 'shopee', at: Date.now() - 450 * 1000, items };
  const v = jobs.jobView(j);
  assert.ok(Math.abs(v.eta.mid - 80 * 450 / 14) < 30, JSON.stringify(v.eta));
  assert.equal(v.eta.sure, true);
  assert.ok(v.pct > 14 && v.pct < 15.5, String(v.pct));
  // 4행만 끝났으면 아직 기록 · 기본값 (CLIA 행 기본 4초)
  const k = { ...j, id: 'f'.repeat(16), items: items.map((x, i) => ({ ...x, status: i < 4 ? 'ok' : 'working' })) };
  assert.equal(jobs.jobView(k).eta.mid, Math.round(90 * 4));
});

test('product registration time: median of the last 10 crawls, older slower crawls do not count', () => {
  const imp = require('../admin-imports');
  eta._reset();
  for (let i = 0; i < 9; i++) eta.record('crawl', 100);
  assert.equal(eta.recentCrawl(), eta.SEED.crawl[1]);   // 10건이 안 되면 기본값
  for (let i = 0; i < 40; i++) eta.record('crawl', 100);
  for (let i = 0; i < 10; i++) eta.record('crawl', 16);
  assert.equal(eta.recentCrawl(), 16);
  assert.equal(imp.etaSec(312), Math.round(312 * (16 + 4.5) / require('../bulk-jobs').CRAWL_CONC));
  eta._reset();
});
