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

let runN = 0;   // 테스트마다 다른 모델 — lg.com 페이지 확인 캐시를 같이 쓰지 않게 (매칭이 실제로 lg.com 을 기다리도록)
function setup(t) {
  // 업로드 목록 파일(upload-tasks.json)은 테스트마다 비운 상태로 — 끝나면 원래대로
  const lf = path.join(jobs.DIR, 'upload-tasks.json');
  const prev = fs.existsSync(lf) ? fs.readFileSync(lf) : null;
  fs.rmSync(lf, { force: true });
  t.after(async () => { await jobs.listTasks(); if (prev) fs.writeFileSync(lf, prev); else fs.rmSync(lf, { force: true }); });
  const k = String(++runN).padStart(2, '0');
  const codes = [`RS1${k}1`, `RS1${k}2`, `RS1${k}3`];
  const products = {};
  for (const c of [codes[0]]) { const u = url(c); products[crawler.slugify(u)] = { url: u, slug: crawler.slugify(u), country: 'sg', model: c }; }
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

const upload = async (base, codes) => (await fetch(base + '/upload?country=sg&name=sg-shopee.xlsx&check=1&async=1&archive=0', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await workbook(codes) })).json();
const until = async (fn, n = 300) => { for (let i = 0; i < n; i++) { const v = await fn(); if (v) return v; await nap(20); } return null; };

test('server start resumes unfinished matches by itself (no page polling) and the finished upload shows in Past uploads', async (t) => {
  const { codes, ctl } = setup(t);
  const base = await serve(t);
  const { id } = await upload(base, codes);
  t.after(() => fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }));
  // 진행 중일 때 지난 업로드에 「확인 중」
  let list = await (await fetch(`${base}/jobs?country=sg&channel=shopee`)).json();
  const row = list.jobs.find((x) => x.id === id);
  assert.equal(row.upload, true); assert.equal(row.state, 'checking'); assert.equal(row.file, 'sg-shopee.xlsx');
  await until(() => ctl.contacted >= 1);
  restart();   // 서버가 꺼졌다 켜짐 — 브라우저는 닫힘 (조회 없음)
  assert.equal(await routes.resumeUploads(), 1);
  assert.equal(routes._running(), 1);
  ctl.release();
  const saved = await until(async () => { const x = await jobs.readTask(id); return x && x.status === 200 && x; });
  assert.ok(saved, 'matching finished without any poll');
  assert.equal(saved.resumed, 1);
  assert.deepEqual(saved.body.rows.map((r) => r.row), [2, 3, 4]);
  // 다른 재시작 뒤에도: 지난 업로드에 「확인 끝」 → ?upload= 로 열면 결과 그대로
  restart();
  assert.equal(await routes.resumeUploads(), 0);   // 끝난 것은 다시 하지 않음
  list = await (await fetch(`${base}/jobs?country=sg&channel=shopee`)).json();
  const done = list.jobs.find((x) => x.id === id);
  assert.equal(done.state, 'checked'); assert.equal(done.rows, 3);
  assert.equal((await fetch(`${base}/jobs?country=sg&channel=lazada`).then((r) => r.json())).jobs.some((x) => x.id === id), false);
  const d = await (await fetch(`${base}/upload/${id}`)).json();
  assert.deepEqual(d.rows.map((r) => r.row), [2, 3, 4]);
  // 작업을 만들면 「확인 끝」 줄은 숨김 (작업으로 보인다)
  await jobs.noteTask(id, { job: '0123456789abcdef' });
  list = await (await fetch(`${base}/jobs?country=sg&channel=shopee`)).json();
  assert.equal(list.jobs.some((x) => x.id === id && x.upload), false);
});

test('no double run: polls, server start and a second resume at once start one match; running it twice gives the same result', async (t) => {
  const { codes, ctl } = setup(t);
  const base = await serve(t);
  const { id } = await upload(base, codes);
  t.after(() => fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }));
  await until(() => ctl.contacted >= 1);
  restart();
  const runs = [];
  const orig = jobs.saveTask;
  t.mock.method(jobs, 'saveTask', async (k, x) => { if (k === id && x.status === 0 && x.resumed) runs.push(x.resumed); return orig(k, x); });
  const [a, b] = await Promise.all([routes._restoreTask(id), routes._restoreTask(id), routes.resumeUploads(), fetch(`${base}/upload/${id}`), fetch(`${base}/upload/${id}`)]);
  assert.equal(a, b);   // 같은 진행 객체
  await until(() => runs.length >= 1);
  await nap(50);
  assert.deepEqual(runs, [1]);   // 다시 시작은 한 번
  ctl.release();
  const first = await until(async () => { const x = await jobs.readTask(id); return x && x.status === 200 && x; });
  // 같은 원본을 한 번 더 (멱등): 진행 중(0)으로 되돌리고 다시 → 같은 행 · 같은 매칭, 같은 자리에 덮어씀
  restart();
  await orig(id, { status: 0, at: Date.now(), country: 'sg', channel: first.channel, file: first.file, resumed: 1 });
  await routes.resumeUploads();
  const second = await until(async () => { const x = await jobs.readTask(id); return x && x.status === 200 && x.resumed === 2 && x; });
  assert.ok(second);
  const key = (x) => x.body.rows.map((r) => [r.row, r.lg || '', r.candidates.map((c) => c.slug).join(',')].join('|'));
  assert.deepEqual(key(second), key(first));
  assert.equal(fs.readdirSync(jobs.DIR).filter((f) => f === id).length, 1);
});

test('redeploy: the new server waits for the old one (drain) and uses its finished result instead of matching again', async (t) => {
  const { codes, ctl, bucket } = setup(t);
  const base = await serve(t);
  const { id } = await upload(base, codes);
  t.after(() => fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }));
  await until(() => ctl.contacted >= 1);
  // 이전 서버는 SIGTERM 뒤 매칭을 마칠 때까지 꺼지지 않는다 (drain busy)
  assert.ok(require('../drain').busy() >= 1);
  const done = await (async () => { ctl.release(); return until(async () => { const x = await jobs.readTask(id); return x && x.status === 200 && x; }); })();
  assert.ok(done);
  // 새 서버: 로컬은 비어 있고, 버킷에는 이전 서버가 끝내기 전의 '진행 중' 이 남아 있던 상황 → gate 를 기다린 뒤 버킷을 다시 읽는다
  const fin = bucket.get(`bulk/${id}/task.json`);
  bucket.set(`bulk/${id}/task.json`, Buffer.from(JSON.stringify({ status: 0, at: Date.now(), country: 'sg' })));
  restart(); fs.rmSync(path.join(jobs.DIR, id, 'task.json'), { force: true });
  let open; const gate = new Promise((r) => { open = r; });
  t.mock.method(routes._restoreGate, 'wait', () => gate);
  const before = ctl.contacted;
  const p = await (await fetch(`${base}/upload/${id}`)).json();
  assert.equal(p.pending, true);   // 이전 서버가 마무리 중 — 기다림
  bucket.set(`bulk/${id}/task.json`, fin);   // 이전 서버가 끝내고 버킷에 올림
  open();
  const d = await until(async () => { const x = await (await fetch(`${base}/upload/${id}`)).json(); return !x.pending && x; });
  assert.deepEqual(d.rows.map((r) => r.row), [2, 3, 4]);
  assert.equal(ctl.contacted, before);   // 새 서버는 매칭하지 않음
});

// 화면의 진행 조회(poll)를 떼어 가짜 시계로 돌린다
function pagePoll(responses, { sendOk = true } = {}) {
  const js = fs.readFileSync(path.join(ROOT, 'bulk/bulk.js'), 'utf8');
  const src = js.slice(js.indexOf('  const take = async (r) =>'), js.indexOf('  // 매칭이 끝난 결과로 다음 화면'));
  let now = 0; const notes = []; let sends = 0;
  const el = { textContent: '', hidden: true };
  const env = {
    $: () => el, progress: () => {}, t: (k) => k,
    sleep: async (ms) => { now += ms; notes.push(el.hidden ? '' : el.textContent); },
    Date: { now: () => now },
    fetch: async () => { const r = responses(now); if (r instanceof Error) throw r; return { ok: r.status < 400, status: r.status, json: async () => r.body }; },
  };
  const poll = new Function(...Object.keys(env), src + '\nreturn pollUpload;')(...Object.values(env));
  const send = sendOk ? async () => { sends++; return { id: 'x2', pending: true }; } : null;
  return { run: () => poll({ id: 'x1', pending: true }, send), notes, sends: () => sends, now: () => now };
}
const lost = { status: 404, body: { error: 'lost', code: 'upload_lost' } };
const result = { status: 200, body: { id: 'x1', rows: [1] } };

test('page: 404 / 503 / network for under 2 minutes is waited out with one line, then the result shows (no re-upload)', async () => {
  const p = pagePoll((now) => (now < 30000 ? lost : now < 60000 ? { status: 503, body: { code: 'warming_up' } } : now < 90000 ? new TypeError('network') : result));
  const d = await p.run();
  assert.deepEqual(d, result.body);
  assert.equal(p.sends(), 0);
  assert.ok(p.notes.includes('waitSrv'));
});

test('page: still lost after 2 minutes → re-upload once with one line; lost again for 2 minutes → error', async () => {
  const ok = pagePoll((now) => (now < 200000 ? lost : result));
  assert.deepEqual(await ok.run(), result.body);
  assert.equal(ok.sends(), 1);
  assert.ok(ok.notes.includes('reUp'));
  const bad = pagePoll(() => lost);
  await assert.rejects(bad.run(), (e) => e.code === 'upload_lost');
  assert.equal(bad.sends(), 1);
  assert.ok(bad.now() >= 240000);
  const reopened = pagePoll(() => lost, { sendOk: false });   // ?upload= 로 연 화면 — 파일이 없어 다시 올리지 않음
  await assert.rejects(reopened.run(), (e) => e.code === 'upload_lost');
  // 매칭이 낸 답(400 나라가 다름)은 바로
  const wc = pagePoll(() => ({ status: 400, body: { code: 'wrong_country' } }));
  await assert.rejects(wc.run(), (e) => e.code === 'wrong_country');
  assert.equal(wc.now() < 5000, true);
});

test('page wiring and wording: Past uploads opens ?upload=, plain ko/en lines, old wording is gone', () => {
  const js = fs.readFileSync(path.join(ROOT, 'bulk/bulk.js'), 'utf8');
  assert.match(js, /qs\.get\('upload'\) \|\| ''\)\) reopen\(qs\.get\('upload'\)\)/);
  assert.match(js, /b\.dataset\.up \? 'upload' : 'job'/);
  global.window = {};
  require('../bulk/bulk-i18n.js');
  const TX = global.window.BULK_TX;
  assert.equal(TX.en.reUp, 'The server was updated, so we uploaded your file again');
  assert.equal(TX.ko.reUp, '서버가 업데이트돼서 파일을 다시 올렸어요');
  assert.ok(TX.en.waitSrv && TX.ko.waitSrv && TX.en.ps_checked && TX.ko.ps_checking);
  assert.equal(TX.en.e_upload_lost.length, 2); assert.equal(TX.ko.e_upload_lost.length, 2);
  assert.match(fs.readFileSync(path.join(ROOT, 'bulk/index.html'), 'utf8'), /id="pnote" hidden/);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'bulk-routes.js'), 'utf8'), /upload not found — upload again/);
  assert.match(fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8'), /resumeUploads\(\)/);
});

// 같은 이름의 함수가 한 파일에 둘이면 뒤 것이 앞 것을 조용히 덮어쓴다 (2026-12-23: poll 이 둘이라 Check 업로드가 모두 실패)
test('bulk page scripts never declare the same function twice; attach and reopen use the upload poll', () => {
  for (const f of fs.readdirSync(path.join(ROOT, 'bulk')).filter((x) => x.endsWith('.js'))) {
    const js = fs.readFileSync(path.join(ROOT, 'bulk', f), 'utf8');
    const names = [...js.matchAll(/^ {0,2}(?:async )?function (\w+)/gm)].map((m) => m[1]);
    assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [], f);
  }
  const js = fs.readFileSync(path.join(ROOT, 'bulk/bulk.js'), 'utf8');
  assert.match(js, /const d = await pollUpload\(await req, send\)/);
  assert.match(js, /const d = await pollUpload\(\{ id, pending: true/);
});
