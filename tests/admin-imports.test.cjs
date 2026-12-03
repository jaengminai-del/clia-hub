// 어드민 제품 등록하기 (2026-12-03, admin-imports.js) — 크롤 · 메일 · 버킷은 가짜 (실제 LG.com · 메일 · 버킷 없음)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');

process.env.ACCOUNTS = 'on';
process.env.AUTH_MODE = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-imp-auth-'));
process.env.IMPORT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-imp-'));
process.env.IMPORT_GAP_MS = '0';
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|RESEND_API_KEY$|CLIA_MAIL_FROM$)/.test(k)) delete process.env[k];
const store = require('../auth/store');
const guard = require('../auth/guard');
const cstore = require('../crawl-store');
const imp = require('../admin-imports');
const xlsx = require('../bulk-xlsx');

const TH = (m) => `https://www.lg.com/th/tvs-soundbars/oled-evo/${m.toLowerCase()}/`;
async function setup(t) {
  store._reset();
  fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.mkdirSync(process.env.AUTH_DIR, { recursive: true });
  const bucket = new Map();
  t.mock.method(cstore, 'putBuffer', async (k, b) => { bucket.set(k, Buffer.from(b)); });
  t.mock.method(cstore, 'getBuffer', async (k) => bucket.get(k) || null);
  await store.load();
  const env = process.env.AUTH_ADMIN_EMAILS; process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com';
  t.after(() => { if (env === undefined) delete process.env.AUTH_ADMIN_EMAILS; else process.env.AUTH_ADMIN_EMAILS = env; });
  const boss = (await store.signup({ email: 'boss@lge.com', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ', lang: 'ko' })).account;
  const other = (await store.signup({ email: 'other@lge.com', firstName: 'Ot', lastName: 'Her', password: 'correct horse 1', corporation: 'th', team: 'TH' })).account;
  const a = express();
  a.use(guard.middleware); a.use(require('../auth/routes').router); a.use(require('../admin-routes').router);
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, p, { body, raw, sid = store.newSession(boss.id) } = {}) => {
    const r = await fetch(base + p, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(raw ? { 'Content-Type': 'application/octet-stream' } : {}), Cookie: `${guard.COOKIE}=${sid}`, Accept: 'application/json' }, body: raw || (body ? JSON.stringify(body) : undefined) });
    const buf = Buffer.from(await r.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch (_) {}
    return { status: r.status, json, buf, headers: r.headers };
  };
  // 가짜: 크롤 · 줄 · 메일
  const crawled = [], mails = [];
  let crawlFn = async () => ({});
  const d = imp._deps, keep = { ...d };
  t.after(() => Object.assign(d, keep));
  Object.assign(d, { crawl: (url, o) => { crawled.push([url, !!o.force]); return crawlFn(url, o); }, lane: (fn) => fn(), mail: async (p) => { mails.push(p); return { id: 'x' }; }, mailReady: () => true, inClia: (u) => /oled65c4/.test(u) });
  return { call, crawled, mails, setCrawl: (f) => { crawlFn = f; }, boss, other, bucket };
}
const until = async (fn, ms = 5000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 20)); } };
const sheet = (rows) => imp.writeXlsx('Products', [['Model', 'LG.com URL', 'Note'], ...rows]);

test('URL rules: the corporation comes from the LG.com country path, the same rule as the product list', () => {
  for (const [u, c] of [[TH('OLED55C4'), 'th'], ['https://www.lg.com/uk/tvs/oled/oled55/', 'uk'], ['https://www.lg.com/de/tv/oled/oled55/', 'de'], ['https://www.lg.com/sg/tvs/oled/oled55/', 'sg'],
    ['https://www.lg.com/sa_en/tvs/oled/oled55/', 'sa'], ['https://www.lg.com/sa/tvs/oled/oled55/', 'sa'], ['https://www.lg.com/sa_ar/tvs/oled/oled55/', 'sa']]) {
    assert.equal(imp.urlProblem(u), '', u); assert.equal(imp.corpOf(u), c, u);
  }
  assert.equal(imp.urlProblem('https://www.lg.com/us/tvs/oled/oled55/'), 'not_clia_corp');
  assert.equal(imp.urlProblem('https://www.lg.com/global/tvs/oled55/'), 'no_country');
  assert.equal(imp.urlProblem('https://www.lg.com/'), 'no_country');
  assert.equal(imp.urlProblem('http://www.lg.com/th/tvs/x/'), 'not_lg');
  assert.equal(imp.urlProblem('https://lg.com/th/tvs/x/'), 'not_lg');
  assert.equal(imp.urlProblem('https://www.samsung.com/th/tvs/x/'), 'not_lg');
  assert.equal(imp.urlProblem('https://www.lg.com/th/tvs/'), 'not_product');
  assert.equal(imp.urlProblem('not a url'), 'bad_url');
});

test('Excel: the Model column is optional; a sheet of bare URLs works too', async () => {
  let { rows } = await imp.readRows(await imp.writeXlsx('S', [['LG.com URL'], [TH('OLED55C4')]]));
  assert.deepEqual(rows, [{ row: 2, model: '', url: TH('OLED55C4'), note: '' }]);
  ({ rows } = await imp.readRows(await imp.writeXlsx('S', [[TH('OLED55C4')], [TH('OLED65C4')]])));
  assert.deepEqual(rows.map((r) => [r.model, r.url]), [['', TH('OLED55C4')], ['', TH('OLED65C4')]]);
  const c = imp.check([{ row: 2, model: '', url: TH('OLED55C4') }]);
  assert.equal(c[0].model, 'OLED55C4', 'no model: taken from the URL, as CLIA names products');
  assert.equal(c[0].warn, undefined, 'no model, no warning');
});

test('template and result files are real .xlsx that the Excel reader opens', async () => {
  const buf = await sheet([['OLED55C4', TH('OLED55C4'), 'hi']]);
  const wb = await xlsx.load(buf);
  assert.equal(wb.sheets[0].name, 'Products');
  const { rows } = await imp.readRows(buf);
  assert.deepEqual(rows, [{ row: 2, model: 'OLED55C4', url: TH('OLED55C4'), note: 'hi' }]);
});

test('preview: counts each kind of row; start: crawls new rows one by one, skips ones already in CLIA, emails the admin', async (t) => {
  const s = await setup(t);
  assert.equal((await s.call('GET', '/api/v1/admin/imports', { sid: store.newSession(s.other.id) })).status, 403, 'admins only');
  const SG = 'https://www.lg.com/sg/tvs/oled/oled55/';
  const file = await sheet([
    ['OLED55C4', TH('OLED55C4')], ['OLED65C4', TH('OLED65C4')], ['OLED55C4 again', TH('OLED55C4') + '?utm_source=x'],
    ['', SG], ['X1', ''], ['QNED80', TH('OLED77G4')], ['OLED48C4', 'www.lg.com/th/x'], ['US-TV', 'https://www.lg.com/us/tvs/oled55/'],
  ]);
  assert.equal((await s.call('POST', '/api/v1/admin/imports/preview', { raw: Buffer.from('nope') })).json.code, 'not_xlsx');
  let r = await s.call('POST', '/api/v1/admin/imports/preview?file=mixed.xlsx', { raw: file });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.counts, { total: 8, new: 3, exists: 1, dup: 1, bad: 3, warn: 1 });
  assert.deepEqual(r.json.rows.map((x) => x.status), ['new', 'exists', 'dup', 'new', 'bad', 'new', 'bad', 'bad']);
  assert.deepEqual(r.json.rows.map((x) => x.reason || ''), ['', '', 'dup', '', 'no_url', '', 'bad_url', 'not_clia_corp']);
  assert.deepEqual(r.json.rows.map((x) => x.corp), ['th', 'th', 'th', 'sg', '', 'th', '', '']);
  assert.deepEqual(r.json.corps, [{ corp: 'th', rows: 3 }, { corp: 'sg', rows: 1 }], 'rows per corporation (new + already in CLIA)');
  assert.equal(r.json.rows[3].model, 'OLED55', 'empty model: from the URL');
  assert.equal(r.json.rows[5].warn, 'model_mismatch');
  assert.ok(r.json.eta.skip > 0 && r.json.eta.recrawl > r.json.eta.skip);
  const token = r.json.token;
  assert.equal((await s.call('POST', '/api/v1/admin/imports', { body: { token }, sid: store.newSession(s.other.id) })).status, 403);
  r = await s.call('POST', '/api/v1/admin/imports', { body: { token, existing: 'skip' } });
  assert.equal(r.status, 200);
  const id = r.json.id;
  assert.equal((await s.call('POST', '/api/v1/admin/imports', { body: { token } })).json.code, 'preview_expired', 'a preview starts once');
  const done = await until(async () => { const v = (await s.call('GET', '/api/v1/admin/imports/' + id)).json; return v.status === 'done' && v; });
  assert.deepEqual(s.crawled, [[TH('OLED55C4'), false], [SG, false], [TH('OLED77G4'), false]], 'only new rows, in order, no force');
  assert.deepEqual(done.rows.map((x) => x.state), ['added', 'skipped', 'invalid', 'added', 'invalid', 'added', 'invalid', 'invalid']);
  assert.deepEqual(done.rows.map((x) => x.corp), ['th', 'th', 'th', 'sg', '', 'th', '', '']);
  assert.deepEqual(done.corps, ['th', 'sg']);
  assert.equal(done.counts.added, 3);
  // 메일: 시작한 관리자에게 한 통, 그 사람 말(ko)로
  assert.equal(s.mails.length, 1);
  assert.deepEqual(s.mails[0].to, ['boss@lge.com']);
  assert.equal(s.mails[0].subject, '제품 등록하기 끝 · LGETH · LGESG');
  assert.equal(done.mailed.to, 'boss@lge.com');
  // 목록 · 결과 엑셀
  const list = (await s.call('GET', '/api/v1/admin/imports')).json;
  assert.equal(list.imports[0].id, id); assert.equal(list.imports[0].rows, undefined, 'list is short');
  assert.deepEqual(list.imports[0].corps, ['th', 'sg']);
  r = await s.call('GET', `/api/v1/admin/imports/${id}/result.xlsx`);
  assert.match(r.headers.get('content-type'), /spreadsheetml/);
  assert.match(r.headers.get('content-disposition'), /clia-register-products-th-sg-/);
  const res = (await xlsx.load(r.buf)).sheets[0].rows;
  assert.deepEqual([1, 2, 3, 4, 5].map((c) => res.get(1).get(c)), ['Row', 'Corporation', 'Model', 'LG.com URL', 'Result']);
  assert.deepEqual([2, 3, 4, 5, 6, 9].map((n) => res.get(n).get(2) || ''), ['LGETH', 'LGETH', 'LGETH', 'LGESG', '', '']);
  assert.deepEqual([2, 3, 4, 5].map((n) => res.get(n).get(5)), ['Added', 'Skipped (already in CLIA)', 'Not run', 'Added']);
  assert.equal(res.get(4).get(6), 'Same URL as an earlier row');
  assert.equal(res.get(9).get(6), 'Country not in CLIA');
  assert.match(res.get(2).get(8), /\/review\/\?url=.*&country=th$/);
  assert.match(res.get(5).get(8), /\/review\/\?url=.*&country=sg$/, 'each row links to its own corporation');
  // 기록은 버킷에도 (서버가 다시 떠도)
  assert.ok(s.bucket.has(`admin/imports/${id}.json`) && s.bucket.has('admin/imports/index.json'));
});

test('re-crawl existing, failures, retry failed only, stop and resume', async (t) => {
  const s = await setup(t);
  let fail = new Set([TH('OLED77G4')]);
  s.setCrawl(async (url) => { if (fail.has(url)) throw Object.assign(new Error("This isn't an LG.com product page."), { code: 'not_product' }); return {}; });
  let r = await s.call('POST', '/api/v1/admin/imports/preview', { raw: await sheet([['OLED65C4', TH('OLED65C4')], ['OLED77G4', TH('OLED77G4')]]) });
  r = await s.call('POST', '/api/v1/admin/imports', { body: { token: r.json.token, existing: 'recrawl', notify: false } });
  const id = r.json.id;
  let v = await until(async () => { const x = (await s.call('GET', '/api/v1/admin/imports/' + id)).json; return x.status === 'done' && x; });
  assert.deepEqual(v.rows.map((x) => [x.state, x.code]), [['recrawled', ''], ['failed', 'not_product']]);
  assert.deepEqual(s.crawled[0], [TH('OLED65C4'), true], 'existing ones crawled again with force');
  assert.equal(s.mails.length, 0, 'no email when not asked');
  fail = new Set();
  r = await s.call('POST', `/api/v1/admin/imports/${id}/retry`);
  assert.equal(r.status, 200);
  v = await until(async () => { const x = (await s.call('GET', '/api/v1/admin/imports/' + id)).json; return x.status === 'done' && x; });
  assert.deepEqual(v.rows.map((x) => x.state), ['recrawled', 'added']);
  assert.equal(s.crawled.length, 3, 'only the failed row ran again');
  assert.equal((await s.call('POST', `/api/v1/admin/imports/${id}/retry`)).json.code, 'nothing_failed');
  // 멈추기 → 이어하기
  let release; const gate = new Promise((ok) => { release = ok; });
  s.setCrawl(async () => { await gate; return {}; });
  r = await s.call('POST', '/api/v1/admin/imports/preview', { raw: await sheet([['A1', TH('A1')], ['A2', TH('A2')], ['A3', TH('A3')]]) });
  const id2 = (await s.call('POST', '/api/v1/admin/imports', { body: { token: r.json.token } })).json.id;
  await until(async () => (await s.call('GET', '/api/v1/admin/imports/' + id2)).json.counts.running === 1);
  assert.equal((await s.call('POST', `/api/v1/admin/imports/${id2}/stop`)).json.status, 'stopped');
  release();
  v = await until(async () => { const x = (await s.call('GET', '/api/v1/admin/imports/' + id2)).json; return !imp._running.has(id2) && x; });
  assert.equal(v.status, 'stopped');
  assert.deepEqual(v.rows.map((x) => x.state), ['added', 'queued', 'queued'], 'the row in flight finishes, the rest wait');
  assert.equal((await s.call('POST', `/api/v1/admin/imports/${id2}/resume`)).json.status, 'running');
  v = await until(async () => { const x = (await s.call('GET', '/api/v1/admin/imports/' + id2)).json; return x.status === 'done' && x; });
  assert.deepEqual(v.rows.map((x) => x.state), ['added', 'added', 'added']);
});

test('LG.com blocking: pauses itself after 5 blocked rows in a row and puts them back in the queue', async (t) => {
  const s = await setup(t);
  s.setCrawl(async () => { throw Object.assign(new Error("LG.com isn't responding."), { code: 'unreachable' }); });
  const rows = Array.from({ length: 7 }, (_, i) => [`M${i}`, TH(`m${i}`)]);
  let r = await s.call('POST', '/api/v1/admin/imports/preview', { raw: await sheet(rows) });
  const id = (await s.call('POST', '/api/v1/admin/imports', { body: { token: r.json.token } })).json.id;
  const v = await until(async () => { const x = (await s.call('GET', '/api/v1/admin/imports/' + id)).json; return x.status === 'paused' && !imp._running.has(id) && x; });
  assert.equal(v.pause, 'blocked');
  assert.equal(s.crawled.length, imp.BLOCK_STREAK, 'stops right after the 5th');
  assert.ok(v.resumeAt > Date.now() + 25 * 60 * 1000, 'tries again by itself in about 30 minutes');
  assert.deepEqual(v.rows.map((x) => x.state), Array(7).fill('queued'));
  assert.equal(s.mails.length, 0, 'no "finished" email while paused');
  // 관리자가 먼저 이어 하기 — 이번엔 된다
  s.setCrawl(async () => ({}));
  await s.call('POST', `/api/v1/admin/imports/${id}/resume`);
  const d = await until(async () => { const x = (await s.call('GET', '/api/v1/admin/imports/' + id)).json; return x.status === 'done' && x; });
  assert.equal(d.counts.added, 7);
});

test('server restart: a running import goes on from where it stopped', async (t) => {
  const s = await setup(t);
  let r = await s.call('POST', '/api/v1/admin/imports/preview', { raw: await sheet([['B1', TH('B1')], ['B2', TH('B2')]]) });
  // 가짜로 「돌던 중 서버가 꺼진」 기록을 만든다: 첫 행 끝 · 둘째 행 running
  let release; const gate = new Promise((ok) => { release = ok; });
  s.setCrawl(async () => { await gate; return {}; });
  const id = (await s.call('POST', '/api/v1/admin/imports', { body: { token: r.json.token } })).json.id;
  await until(async () => (await s.call('GET', '/api/v1/admin/imports/' + id)).json.counts.running === 1);
  const saved = JSON.parse(fs.readFileSync(path.join(process.env.IMPORT_DIR, id + '.json'), 'utf8'));
  imp._jobs.delete(id); imp._running.delete(id);   // 새 서버: 메모리에 없음
  saved.rows[0].state = 'added';
  fs.writeFileSync(path.join(process.env.IMPORT_DIR, id + '.json'), JSON.stringify(saved));
  s.bucket.set(`admin/imports/${id}.json`, Buffer.from(JSON.stringify(saved)));
  s.setCrawl(async () => ({}));
  const before = s.crawled.length;
  assert.equal(await imp.resumeAll(), 1);
  const v = await until(async () => { const x = (await s.call('GET', '/api/v1/admin/imports/' + id)).json; return x.status === 'done' && x; });
  assert.deepEqual(v.rows.map((x) => x.state), ['added', 'added']);
  assert.deepEqual(s.crawled.slice(before).map((x) => x[0]), [TH('B2')], 'only the unfinished row');
  release();
});

test('too many rows and empty files are refused before anything runs', async (t) => {
  const s = await setup(t);
  const many = Array.from({ length: imp.MAX_ROWS + 1 }, (_, i) => [`M${i}`, TH(`m${i}`)]);
  const r = await s.call('POST', '/api/v1/admin/imports/preview', { raw: await sheet(many) });
  assert.deepEqual([r.json.code, r.json.max, r.json.rows], ['too_many', imp.MAX_ROWS, imp.MAX_ROWS + 1]);
  assert.equal((await s.call('POST', '/api/v1/admin/imports/preview', { raw: await sheet([]) })).json.code, 'empty');
  assert.equal(s.crawled.length, 0);
});
