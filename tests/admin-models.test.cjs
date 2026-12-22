// 어드민 LG 제품 목록 (2026-12-22, admin-models.js) — 지어낸 제품만 · 크롤 · 버킷은 가짜
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');
const JSZip = require('jszip');

process.env.ACCOUNTS = 'on';
process.env.AUTH_MODE = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-mod-auth-'));
process.env.IMPORT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-mod-imp-'));
process.env.MODELS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-mod-'));
process.env.IMPORT_GAP_MS = '0';
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|RESEND_API_KEY$|CLIA_MAIL_FROM$)/.test(k)) delete process.env[k];
const store = require('../auth/store');
const guard = require('../auth/guard');
const cstore = require('../crawl-store');
const imp = require('../admin-imports');
const cat = require('../bulk-catalog');
const M = require('../admin-models');

const HEAD = ['Country Code', 'sku', 'modelId', 'salesModelCode', 'modelStatus', 'url', 'specAssignmentCode', 'aemPublishFlag', 'pimcategory2', 'pimSpecFlag', 'aemPublishDate'];
const row = (id, o = {}) => ({ 'Country Code': 'TH', sku: `${id}.ATH`, modelId: `MD${id}`, salesModelCode: id, modelStatus: 'Active', url: `/th/tvs/oled/${id.toLowerCase()}/`, specAssignmentCode: 'Assigned', aemPublishFlag: 'Y', pimcategory2: 'TV', pimSpecFlag: 'Y', aemPublishDate: '2026-11-10 08:00:00', ...o });
/** LG 파일처럼 태그에 이름공간(x:)이 붙은 엑셀 */
async function book(rows, head = HEAD) {
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const all = [head, ...rows.map((r) => head.map((h) => r[h]))], z = new JSZip();
  z.file('xl/workbook.xml', '<x:workbook/>');
  z.file('xl/worksheets/sheet1.xml', `<x:worksheet><x:sheetData>${all.map((r, i) => `<x:row r="${i + 1}">${r.map((v, c) => `<x:c r="${String.fromCharCode(65 + c)}${i + 1}" t="inlineStr"><x:is><x:t>${esc(v)}</x:t></x:is></x:c>`).join('')}</x:row>`).join('')}</x:sheetData></x:worksheet>`);
  return z.generateAsync({ type: 'nodebuffer' });
}
async function setup(t, products = {}) {
  store._reset(); M._reset(); imp._jobs.clear();
  for (const k of ['AUTH_DIR', 'MODELS_DIR', 'IMPORT_DIR']) { fs.rmSync(process.env[k], { recursive: true, force: true }); fs.mkdirSync(process.env[k], { recursive: true }); }
  const bucket = new Map();
  t.mock.method(cstore, 'putBuffer', async (k, b) => { bucket.set(k, Buffer.from(b)); return true; });
  t.mock.method(cstore, 'getBuffer', async (k) => bucket.get(k) || null);
  t.mock.method(cat, 'productIndex', () => ({ products }));
  await store.load();
  const env = process.env.AUTH_ADMIN_EMAILS; process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com';
  t.after(() => { if (env === undefined) delete process.env.AUTH_ADMIN_EMAILS; else process.env.AUTH_ADMIN_EMAILS = env; });
  const boss = (await store.signup({ email: 'boss@lge.com', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ', lang: 'ko' })).account;
  const a = express();
  a.use(guard.middleware); a.use(require('../auth/routes').router); a.use(require('../admin-routes').router);
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const sid = store.newSession(boss.id), base = `http://127.0.0.1:${server.address().port}/api/v1/admin/models`;
  const call = async (p, { body, raw, anon } = {}) => {
    const r = await fetch(base + p, { method: body || raw ? 'POST' : 'GET', headers: { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', Accept: 'application/json', ...(anon ? {} : { Cookie: `${guard.COOKIE}=${sid}` }) }, body: raw || (body && JSON.stringify(body)) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const crawled = [], d = imp._deps, keep = { ...d };
  t.after(() => Object.assign(d, keep));
  const ctl = { crawl: async () => ({}) };
  Object.assign(d, { crawl: (url, o) => { crawled.push([url, !!o.force]); return ctl.crawl(url); }, lane: (fn) => fn(), mailReady: () => false, inClia: () => false });
  const upload = async (rows, date) => {
    const p = await call(`/preview?file=mm.xlsx&date=${date}`, { raw: await book(rows) });
    if (p.status !== 200) return p;
    return { preview: p.json, ...(await call('/apply', { body: { token: p.json.token } })) };
  };
  const stages = async (site = 'TH') => Object.fromEntries((await call(`/rows?site=${site}`)).json.rows.map((r) => [r.id.replace('MD', ''), r.stage + (r.reasons[0] ? ':' + r.reasons[0] : '')]));
  return { call, upload, stages, crawled, bucket, ctl };
}
const clia = (id, at) => ({ slug: id, url: `https://www.lg.com/th/other-category/${id.toLowerCase()}/`, crawled_at: Date.parse(at) / 1000 });
const until = async (fn, ms = 5000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 20)); } };

test('stages: new, update, no change, and each hold reason in the documented order', async (t) => {
  const { upload, stages, call } = await setup(t, { b: clia('OLED2', '2026-11-01'), c: clia('OLED3', '2026-11-12') });
  const r = await upload([row('OLED1'), row('OLED2'), row('OLED3'),
    row('H1', { sku: '#N/A', modelStatus: 'Discontinued' }), row('H2', { sku: 'SAME' }), row('H3', { sku: 'same' }), row('H4', { modelStatus: 'Discontinued', specAssignmentCode: '' }),
    row('H5', { specAssignmentCode: 'Unassigned' }), row('H6', { aemPublishFlag: 'N' }), row('H7', { pimSpecFlag: 'N' }), row('IT1', { pimSpecFlag: 'N', pimcategory2: 'IT' }),
    row('H8', { aemPublishDate: '' }), row('H9', { aemPublishDate: '2026-11-24 00:00:00' }), row('OK9', { aemPublishDate: '2026-11-23 23:59:59' })], '2026-11-23');
  assert.equal(r.status, 200);
  assert.deepEqual(await stages(), { OLED1: 'NEW', OLED2: 'UPDATE', OLED3: 'SAME', H1: 'HOLD:SKU_MISSING', H2: 'HOLD:SKU_AMBIGUOUS', H3: 'HOLD:SKU_AMBIGUOUS', H4: 'HOLD:NOT_ACTIVE', H5: 'HOLD:SPEC_NOT_ASSIGNED',
    H6: 'HOLD:AEM_NOT_PUBLISHED', H7: 'HOLD:PIM_SPEC_NOT_READY', IT1: 'NEW', H8: 'HOLD:AQ_INVALID', H9: 'HOLD:AQ_INVALID', OK9: 'NEW' });
  const d = (await call('/rows?site=TH&stage=HOLD&reason=NOT_ACTIVE')).json;
  assert.deepEqual([d.found, d.counts.HOLD, d.why.SKU_AMBIGUOUS], [1, 9, 2]);
  assert.deepEqual(d.rows[0].reasons, ['NOT_ACTIVE', 'SPEC_NOT_ASSIGNED']);
  assert.equal((await call('/rows?site=TH&q=oled1')).json.found, 1);
});

test('registering crawls only what is ready: update at the address CLIA already has, holds never', async (t) => {
  const { upload, stages, call, crawled, ctl } = await setup(t, { b: clia('OLED2', '2026-11-01') });
  await upload([row('OLED1'), row('OLED2'), row('H1', { modelStatus: 'x' }), row('BAD', { url: '/' }), row('MY1', { 'Country Code': 'MY', url: '/my/tvs/oled/my1/' })], '2026-11-23');
  let go; ctl.crawl = () => new Promise((r, no) => { go = { r, no }; });
  const j = await call('/register', { body: { site: 'TH', ids: ['MDOLED1', 'MDOLED2', 'MDH1', 'MDBAD'] } });
  assert.equal(j.json.rows, 2);
  await until(() => go);
  const s = await stages();
  assert.deepEqual([s.OLED1, s.OLED2, s.H1, s.BAD], ['RUN', 'RUN', 'HOLD:NOT_ACTIVE', 'NEW']);
  assert.equal((await call('/register', { body: { site: 'TH', stage: 'NEW' } })).json.code, 'nothing_to_run');   // 두 번 눌러도 한 번
  const first = go; go = null; first.no(Object.assign(new Error('x'), { code: 'not_product' })); await until(() => go); go.r({});
  await until(() => imp._jobs.get(j.json.id).status === 'done');
  assert.deepEqual(crawled.sort(), [['https://www.lg.com/th/other-category/oled2/', true], ['https://www.lg.com/th/tvs/oled/oled1/', false]]);
  assert.equal((await call('/rows?site=TH')).json.rows.filter((r) => r.work && r.work.state === 'failed').length, 1);
  assert.equal((await call('/register', { body: { site: 'MY', stage: 'NEW' } })).json.code, 'not_clia_corp');
});

test('uploads: old and conflicting files are refused, missing products stay, the raw file is kept', async (t) => {
  const { upload, stages, call, bucket } = await setup(t);
  const one = [row('OLED1'), row('OLED2')];
  await upload(one, '2026-11-23');
  assert.equal([...bucket.keys()].filter((k) => /files\/[0-9a-f]{64}\.xlsx$/.test(k)).length, 1);
  assert.equal((await upload(one, '2026-11-24')).preview.sites[0].block, 'same');
  assert.equal((await upload([row('OLED1')], '2026-11-20')).preview.sites[0].block, 'stale');
  const rev = await upload([row('OLED1')], '2026-11-23');
  assert.deepEqual([rev.preview.sites[0].block, rev.status, rev.json.code], ['revision', 409, 'nothing_to_apply']);
  assert.equal((await upload([row('OLED1', { modelStatus: 'x' })], '2026-11-30')).status, 200);
  assert.deepEqual(await stages(), { OLED1: 'HOLD:NOT_ACTIVE', OLED2: 'NEW' });
  assert.equal((await call('/rows?site=TH&q=oled2')).json.rows[0].gone, true);
  assert.equal((await call('')).json.uploads.length, 2);
  // 서버가 새로 떠도 (로컬 비어 있음) 버킷에서 그대로
  M._reset(); fs.rmSync(process.env.MODELS_DIR, { recursive: true, force: true });
  assert.deepEqual(await stages(), { OLED1: 'HOLD:NOT_ACTIVE', OLED2: 'NEW' });
});

test('a bucket read failure is an error, not an empty list that would overwrite the real one', async (t) => {
  const { call } = await setup(t);
  M._reset();
  t.mock.method(cstore, 'enabled', () => true);
  t.mock.method(cstore, 'getBuffer', async () => null);
  t.mock.method(cstore, 'listRemote', async () => new Map([['admin/models/index.json', {}]]));
  assert.equal((await call('')).status, 500);
});

test('the same SKU under another Model ID is held until a person confirms; a publish date going back is held', async (t) => {
  const { upload, stages, call } = await setup(t, { a: clia('OLED1', '2026-11-12') });
  await upload([row('OLED1'), row('OLED2')], '2026-11-23');
  await upload([row('OLED1', { aemPublishDate: '2026-11-01 00:00:00' }), row('OLED2', { sku: 'MOVED' }), row('NEW2', { sku: 'OLED2.ATH' })], '2026-11-30');
  assert.deepEqual(await stages(), { OLED1: 'HOLD:AQ_REGRESSION', OLED2: 'NEW', NEW2: 'HOLD:SOURCE_REPLACEMENT_REVIEW' });
  assert.equal((await call('/confirm', { body: { site: 'TH', id: 'MDNEW2' } })).status, 200);
  assert.equal((await stages()).NEW2, 'NEW');
});

test('files that are not a Model Management list are refused with the reason; admins only', async (t) => {
  const { call } = await setup(t);
  const pre = async (raw, date = '2026-11-23') => (await call('/preview?file=a.xlsx&date=' + date, { raw })).json;
  assert.equal((await pre(Buffer.from('nope'))).code, 'not_xlsx');
  const m = await pre(await book([row('A')], HEAD.filter((h) => h !== 'aemPublishDate')));
  assert.deepEqual([m.code, m.missing], ['no_sheet', ['aempublishdate']]);
  assert.equal((await pre(await book([row('A'), row('A')]))).code, 'dup_key');
  assert.equal((await pre(await book([row('A', { modelId: '' })]))).code, 'bad_key');
  assert.equal((await pre(await book([row('A')]), '2026-13-40')).code, 'bad_date');
  assert.equal((await call('', { anon: true })).status, 401);
});

test('publish time and addresses', () => {
  assert.equal(M.timeOf('2026-11-10 08:00:00'), Date.UTC(2026, 10, 10, 8));
  assert.equal(M.timeOf('2026-11-10T08:00:00+07:00'), Date.UTC(2026, 10, 10, 1));
  assert.equal(M.timeOf('46336.5'), Date.UTC(2026, 10, 10, 12));
  for (const x of ['', '-', '0', '2026-02-31', 'soon']) assert.equal(M.timeOf(x), 0, x);
  assert.equal(M.urlOf('/th/tvs/oled/a1/'), 'https://www.lg.com/th/tvs/oled/a1/');
  for (const x of ['', '/', '//evil.com/th/a/b', 'http://www.lg.com/th/a/b', 'https://evil.com/th/a/b', 'javascript:alert(1)', '/th/a b/c']) assert.equal(M.urlOf(x), '', x);
});
