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
  for (const f of Object.values(z.files)) f.date = new Date('2026-01-01T00:00:00Z');   // 같은 내용이면 언제 만들어도 같은 파일
  return z.generateAsync({ type: 'nodebuffer' });
}
async function setup(t, products = {}) {
  store._reset(); M._reset(); imp._jobs.clear();
  for (const k of ['AUTH_DIR', 'MODELS_DIR', 'IMPORT_DIR']) { fs.rmSync(process.env[k], { recursive: true, force: true }); fs.mkdirSync(process.env[k], { recursive: true }); }
  const bucket = new Map();
  t.mock.method(cstore, 'putBuffer', async (k, b) => { bucket.set(k, Buffer.from(b)); return true; });
  t.mock.method(cstore, 'getBuffer', async (k) => bucket.get(k) || null);
  t.mock.method(cat, 'productIndex', () => ({ products, byModel: new Map() }));
  await store.load();
  const env = process.env.AUTH_ADMIN_EMAILS; process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com';
  t.after(() => { if (env === undefined) delete process.env.AUTH_ADMIN_EMAILS; else process.env.AUTH_ADMIN_EMAILS = env; });
  const boss = (await store.signup({ email: 'boss@lge.com', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ', lang: 'ko' })).account;
  const a = express();
  a.use(guard.middleware); a.use(require('../auth/routes').router); a.use(require('../admin-routes').router);
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const sid = store.newSession(boss.id), base = `http://127.0.0.1:${server.address().port}/api/v1/admin/models`;
  const call = async (p, { body, raw, anon, head } = {}) => {
    const r = await fetch(base + p, { method: body || raw ? 'POST' : 'GET', headers: { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', Accept: 'application/json', ...(anon ? {} : { Cookie: `${guard.COOKIE}=${sid}` }), ...head }, body: raw || (body && JSON.stringify(body)) });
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
  assert.deepEqual([d.found, d.counts.HOLD, d.facets.reason.SKU_AMBIGUOUS], [1, 9, 2]);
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

// ── 마켓 벌크 엑셀 (admin-markets.js) — 지어낸 상품 ──
const SHOPEE = ['et_title_product_id', 'et_title_parent_sku', 'et_title_product_name', 'et_title_product_description'];
const TIKTOK = ['product_id', 'product_name', 'product_status', 'product_description', 'main_image', 'SKU ID', 'Seller SKU'];
const LAZADA = ['SellerSku', 'Product ID', 'catId', 'Product Name', 'status', 'description'];
const mbook = (head, rows) => book(rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]]))), head).then(async (b) => {   // 마켓 파일은 이름공간 없는 보통 엑셀
  const z = await JSZip.loadAsync(b); const x = (await z.file('xl/worksheets/sheet1.xml').async('string')).replace(/(<\/?)x:/g, '$1');
  z.file('xl/worksheets/sheet1.xml', x);
  z.file('xl/workbook.xml', '<workbook xmlns:r="r"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>');
  z.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>');
  for (const f of Object.values(z.files)) f.date = new Date('2026-01-01T00:00:00Z');   // 같은 내용이면 언제 만들어도 같은 파일
  return z.generateAsync({ type: 'nodebuffer' });
});
const mk = (call) => {
  const pre = async (name, head, rows, date = '2026-12-01', site = 'TH') => (await call(`/market/preview?file=${name}&site=${site}&date=${date}`, { raw: await mbook(head, rows) }));
  return { pre, put: async (...a) => { const p = await pre(...a); const r = await call('/market/apply', { body: { tokens: [p.json.token] } }); return { ...p.json, applied: r.status }; },
    got: async (q = '') => Object.fromEntries((await call('/market/rows?site=TH' + q)).json.rows.map((r) => [r.pid + (r.vid ? '/' + r.vid : ''), r.status + ':' + r.why])) };
};

test('marketplace files: the marketplace is read from the file and each product is linked by SKU', async (t) => {
  const { upload, call } = await setup(t);
  await upload([row('OLED1', { salesModelCode: 'OLED1' }), row('OLED2'), row('D1', { sku: 'DD' }), row('D2', { sku: 'DD' })], '2026-11-23');
  const { put, got } = mk(call);
  const a = await put('shopee_mass_update.xlsx', SHOPEE, [['10001', 'OLED1.ATH', 'TV one', ''], ['10002', '', 'no sku', ''], ['10003', 'OLED2.OTHER', 'other suffix', ''], ['10004', 'DD', 'two fit', ''], ['10005', 'ZZZ9.ATH', 'unknown', '']]);
  assert.deepEqual([a.channel, a.applied, a.rows, a.counts], ['shopee', 200, 5, { total: 5, MATCHED: 1, REVIEW: 3, UNMATCHED: 1 }]);
  assert.equal((await put('tiktok.xlsx', TIKTOK, [['20001', 'TV', 'Live(1)', '', '', '901', 'OLED1.ATH'], ['20001', 'TV', 'Live(1)', '', '', '902', 'OLED2.ATH']])).channel, 'tiktok');
  assert.equal((await put('lazada.xlsx', LAZADA, [['OLED2.ATH', '30001', '7', 'TV', 'inactive', '']])).channel, 'lazada');
  assert.deepEqual(await got(), { 10001: 'MATCHED:SAME_SKU', 10002: 'REVIEW:MISSING_SKU', 10003: 'REVIEW:OTHER_SKU', 10004: 'REVIEW:SEVERAL', 10005: 'UNMATCHED:NOT_FOUND',
    '20001/901': 'MATCHED:SAME_SKU', '20001/902': 'MATCHED:SAME_SKU', 30001: 'MATCHED:SAME_SKU' });
  const on = Object.fromEntries((await call('/rows?site=TH')).json.rows.map((r) => [r.id, r.mk.filter((l) => l.status === 'MATCHED').map((l) => l.channel)]));
  assert.deepEqual([on.MDOLED1, on.MDOLED2, on.MDD1], [['shopee', 'tiktok'], ['lazada', 'tiktok'], []]);
  assert.deepEqual((await call('')).json.uploads.map((u) => u.kind), ['lazada', 'tiktok', 'shopee', 'pim']);
});

test('a confirmed link holds until the SKU changes, and only a listed candidate can be confirmed', async (t) => {
  const { upload, call } = await setup(t);
  await upload([row('OLED1'), row('OLED2')], '2026-11-23');
  const { put, got } = mk(call), link = (it) => call('/market/link', { body: { site: 'TH', items: [it] } });
  await put('shopee_a.xlsx', SHOPEE, [['10001', 'OLED1.OLD', 'TV', ''], ['10002', 'OLED2.ATH', 'TV', '']]);
  assert.equal((await link({ channel: 'shopee', key: '10001|', id: 'MDOLED2' })).status, 409);
  assert.equal((await link({ channel: 'shopee', key: '10001|', id: 'MDOLED1' })).status, 200);
  assert.equal((await got())[10001], 'MATCHED:CONFIRMED');
  await put('shopee_b.xlsx', SHOPEE, [['10001', 'OLED1.OLD', 'TV renamed', '']], '2026-12-05');   // 일부만 든 새 파일: 확인은 남고 다른 상품도 남는다
  assert.deepEqual(await got(), { 10001: 'MATCHED:CONFIRMED', 10002: 'MATCHED:SAME_SKU' });
  await put('shopee_c.xlsx', SHOPEE, [['10001', 'OLED1.NEWER', 'TV', '']], '2026-12-06');
  assert.equal((await got())[10001], 'REVIEW:OTHER_SKU');
  await link({ channel: 'shopee', key: '10001|', id: 'MDOLED1' }); await link({ channel: 'shopee', key: '10001|' });
  assert.equal((await got())[10001], 'REVIEW:OTHER_SKU');
});

test('marketplace uploads: old, repeated, foreign and wrong files', async (t) => {
  const { upload, call } = await setup(t);
  const { pre, put } = mk(call), one = [['10001', 'OLED1.ATH', 'TV', '']];
  assert.equal((await pre('shopee.xlsx', SHOPEE, one)).json.code, 'no_list');
  await upload([row('OLED1'), row('MY1', { 'Country Code': 'MY' })], '2026-11-23');
  assert.equal((await put('shopee.xlsx', SHOPEE, one)).applied, 200);
  assert.equal((await pre('shopee.xlsx', SHOPEE, [['10009', 'x', 'y', '']], '2026-11-30')).json.block, 'stale');
  assert.equal((await pre('shopee_my.xlsx', SHOPEE, [['10009', 'MY1.ATH', 'y', '']])).json.other, 'MY');
  assert.equal((await pre('list.xlsx', ['Name', 'Price'], [['a', '1']])).json.code, 'not_market');
  const raw = await mbook(SHOPEE, [['10002', 'OLED1.ATH', 'TV', '']]);
  const up = () => call('/market/preview?file=shopee2.xlsx&site=TH&date=2026-12-02', { raw });
  const [a, b] = [await up(), await up()];   // 같은 파일을 두 번 골라도 한 번만
  assert.equal((await call('/market/apply', { body: { tokens: [a.json.token, b.json.token] } })).json.files, 1);
  assert.equal((await up()).json.block, 'same');
  assert.equal((await call('/market/apply', { body: { tokens: ['nope'] } })).status, 410);
});

test('upload token: files and lists only, also next to the general API token', async (t) => {
  const { call } = await setup(t), T = 'models-token-for-test';
  const env = { MODELS_UPLOAD_TOKEN_SHA256: require('node:crypto').createHash('sha256').update(T).digest('hex'), CLIA_API_TOKEN: 'general' };
  t.after(() => { for (const k of Object.keys(env)) delete process.env[k]; });
  const as = (p, o = {}, tok = T) => call(p, { ...o, anon: true, head: { 'x-models-token': tok, Authorization: 'Bearer general' } });
  assert.equal((await as("")).status, 401);
  Object.assign(process.env, env);
  assert.equal((await as('', {}, 'wrong')).status, 403);
  const p = await as('/preview?file=mm.xlsx&date=2026-11-23', { raw: await book([row('OLED1')]) });
  assert.equal((await as('/apply', { body: { token: p.json.token } })).status, 200);
  const m = await as('/market/preview?file=shopee.xlsx&site=TH&date=2026-12-01', { raw: await mbook(SHOPEE, [['10001', 'OLED1.ATH', 'TV', '']]) });
  assert.equal((await as('/market/apply', { body: { tokens: [m.json.token] } })).status, 200);
  assert.deepEqual([(await as('/market/rows?site=TH')).json.counts.MATCHED, (await as('')).json.uploads[0].by], [1, 'Upload token']);
  for (const x of ['/register', '/confirm', '/market/link']) assert.equal((await as(x, { body: { site: 'TH', ids: ['MDOLED1'], id: 'MDOLED1', items: [] } })).status, 403, x);
});

test('filters: several values, several filters together, counts per value, and register all that is filtered', async (t) => {
  const { upload, call, crawled } = await setup(t, { b: clia('OLED2', '2026-11-01'), c: clia('OLED3', '2026-11-12') });
  await upload([row('OLED1'), row('OLED2'), row('OLED3'), row('W1', { pimcategory2: 'Appliance' }), row('N1', { pimcategory2: '' }), row('H1', { modelStatus: 'x' })], '2026-11-23');
  await mk(call).put('shopee.xlsx', SHOPEE, [['10001', 'OLED1.ATH', 'TV', ''], ['10002', 'OLED1.OTHER', 'TV', '']]);
  const get = async (q) => { const d = (await call('/rows?site=TH' + q)).json; return [d.rows.map((r) => r.model).sort().join(), d.facets]; };
  assert.equal((await get('&stage=NEW&stage=UPDATE'))[0], 'N1,OLED1,OLED2,W1');
  const [ids, n] = await get('&stage=NEW&cat=TV&cat=-');
  assert.equal(ids, 'N1,OLED1');
  assert.deepEqual([n.stage, n.cat, n.on, n.link], [{ NEW: 2, UPDATE: 1, SAME: 1, HOLD: 1 }, { TV: 1, Appliance: 1, '-': 1 }, { shopee: 1, '-': 1 }, { REVIEW: 1, WAIT: 1 }]);   // 다른 필터만 적용한 수
  assert.equal((await get('&on=shopee'))[0], 'OLED1');
  assert.equal((await get('&reason=NOT_ACTIVE&stage=NEW'))[0], '');
  const m = (await call('/market/rows?site=TH&status=REVIEW&channel=shopee&channel=lazada')).json;
  assert.deepEqual([m.found, m.facets], [1, { status: { MATCHED: 1, REVIEW: 1 }, channel: { shopee: 1 } }]);
  for (const stage of [undefined, [], ['NEW', 'HOLD']]) assert.equal((await call('/register', { body: { site: 'TH', stage } })).json.code, 'nothing_to_run');
  const j = (await call('/register', { body: { site: 'TH', stage: ['NEW', 'UPDATE'], cat: ['TV'], on: ['-'] } })).json;
  assert.equal(j.rows, 1);
  await until(() => imp._jobs.get(j.id).status === 'done');
  assert.deepEqual(crawled.map((x) => x[0]), ['https://www.lg.com/th/other-category/oled2/']);
});

const LG = require('../admin-lg');
/** LG.com 은 가짜: pages[주소 끝] = 정보 | 404 | 403 | 'moved' */
function fakeLg(t, pages, mod = {}) {
  const keep = { ...LG._deps }, asked = [];
  t.after(() => Object.assign(LG._deps, keep));
  Object.assign(LG._deps, { sitemap: async () => new Map(Object.entries(mod).map(([k, v]) => ['th/' + k, Date.parse(v)])),
    parser: () => ({ parse: async (html) => (html[0] === '<' ? {} : JSON.parse(html)), close() {} }),
    page: async (url) => { const k = url.split('/').filter(Boolean).pop(), p = pages[k]; asked.push(k); return typeof p === 'number' ? { statusCode: p } : p === 'moved' ? { statusCode: 200, url: 'https://www.lg.com/th/tvs/', html: '{}' } : { statusCode: 200, url, html: p && p.canonical ? p.canonical : JSON.stringify(p || {}) }; } });
  return asked;
}
test('link: PIM, LG.com and marketplaces of one product by SKU, and listings without an LG product are in the list too', async (t) => {
  const { upload, call } = await setup(t, { b: clia('OLED2', '2026-11-20') });
  await upload([row('OLED1'), row('OLED2'), row('OLED3'), row('W1'), row('W2'), row('W3'), row('W4'), row('N1', { url: '' }), row('E1')], '2026-11-23');
  await mk(call).put('shopee.xlsx', SHOPEE, [['10001', 'OLED1.ATH', 'a', ''], ['10002', 'OLED2.ATH', 'b', ''], ['10003', 'W1.OTHER', 'c', ''], ['10004', '', 'blank', ''], ['10005', 'ZZZ9.ATH', 'unknown', '']]);
  const link = async () => Object.fromEntries((await call('/rows?site=TH')).json.rows.map((r) => [r.model || r.sku, r.link]));
  assert.deepEqual(await link(), { OLED1: 'WAIT', OLED2: 'WAIT', OLED3: 'WAIT', W1: 'REVIEW', W2: 'WAIT', W3: 'WAIT', W4: 'WAIT', N1: 'PIM_ONLY', E1: 'WAIT', 10004: 'REVIEW', 'ZZZ9.ATH': 'REVIEW' });
  const asked = fakeLg(t, { oled1: 404, oled2: { sku: 'oled2.ath', st: 'ACTIVE' }, oled3: { sku: 'OLED3.ATH' }, w1: { sku: 'W1.ATH' }, w2: 'moved', w3: { sku: 'W3.NEW' }, w4: 403, e1: { canonical: '<link rel="canonical" href="https://www.lg.com/th/e1/">' } });
  assert.deepEqual(await LG.run('TH'), { done: 7, total: 8, blocked: false });
  assert.equal(asked.length, 8);
  assert.deepEqual(await link(), { OLED1: 'NO_LG', OLED2: 'ALL', OLED3: 'NO_MARKET', W1: 'REVIEW', W2: 'PIM_ONLY', W3: 'REVIEW', W4: 'WAIT', N1: 'PIM_ONLY', E1: 'REVIEW', 10004: 'REVIEW', 'ZZZ9.ATH': 'REVIEW' });
  const d = (await call('/rows?site=TH')).json;
  assert.deepEqual([d.found, d.counts.total, d.facets.stage.LOST, d.lg], [11, 9, 2, null]);
  assert.deepEqual(d.rows.slice(-2).map((r) => [r.stage, r.run, r.mk[0].why]).sort(), [['LOST', false, 'MISSING_SKU'], ['LOST', false, 'NOT_FOUND']]);
  assert.deepEqual((await call('/rows?site=TH&link=ALL&on=shopee')).json.rows.map((r) => [r.model, r.lg.is, r.lg.st]), [['OLED2', 'OK', 'ACTIVE']]);
  assert.deepEqual((await call('/rows?site=TH&q=10003')).json.rows.map((r) => r.model), ['W1']);   // 마켓 상품 ID 로도 찾는다
});

test('list columns: readiness values as in PIM; Shopee status from the file name when the file has no status', async (t) => {
  const { upload, call } = await setup(t);
  await upload([row('A1', { specAssignmentCode: 'NO SPEC', pimSpecFlag: 'N' })], '2026-11-23');
  const r = (await call('/rows?site=TH')).json.rows[0];
  assert.deepEqual([r.site, r.id, r.st, r.spec, r.aem, r.pim], ['TH', 'MDA1', 'Active', 'NO SPEC', 'Y', 'N']);
  const { liveOf } = require('../admin-markets');
  assert.deepEqual([{ st: 'active' }, { st: 'Live(1)' }, { st: 'inactive', file: 'x_Active_.xlsx' }, { st: '', file: 'TH_Shopee_20261203_Active_NATIVE.xlsx' }, { st: '', file: 'TH_Shopee_Inactive.xlsx' }, { st: '' }].map(liveOf), [true, true, false, true, null, null]);
});

test('one row per model: the main SKU first, other SKUs under it, counts by model', async (t) => {
  const { upload, call } = await setup(t, { a: clia('OLED1', '2026-11-20') });
  const sku = (id, model, o) => row(id, { salesModelCode: model, ...o });
  await upload([sku('GIFT', 'OLED1', { modelStatus: 'x', aemPublishDate: '2026-11-22' }), sku('OLED1', 'oled1'), sku('N1', 'M2', { modelStatus: 'x' }), sku('N2', 'M2'), sku('N3', 'M2'), row('ONE')], '2026-11-23');
  const get = async (q = '') => { const d = (await call('/rows?site=TH' + q)).json; return [d.found, d.skus, d.runnable, Object.fromEntries(d.rows.map((r) => [r.id, r.more.map((x) => x.id)])), d.facets.stage]; };
  const [found, skus, runnable, rows, stage] = await get();
  assert.deepEqual([found, skus, runnable], [3, 6, 3]);
  assert.deepEqual(rows.MDOLED1, ['MDGIFT']);
  assert.deepEqual([...Object.entries(rows).find(([k]) => /N[123]$/.test(k))].flat().sort(), ['MDN1', 'MDN2', 'MDN3']);
  assert.ok(!rows.MDN1, 'a held SKU is not the main one');
  assert.deepEqual(stage, { SAME: 1, HOLD: 2, NEW: 2 });
  assert.deepEqual((await get('&stage=HOLD'))[3], { MDGIFT: [], MDN1: [] });   // 거른 SKU 만
});

test('sort by a column: the whole list, not one page; blanks last; unknown columns ignored', async (t) => {
  const { upload, call } = await setup(t, { old: clia('OLD', '2026-10-01'), same: clia('SAME', '2026-11-22') });
  await upload([row('HOLD', { modelStatus: 'Hidden' }), row('OLD'), row('SAME'), row('NODATE', { aemPublishDate: '' }), row('NEW', { aemPublishDate: '2026-11-01' }), ...Array.from({ length: 60 }, (_, i) => row('Z' + String(i).padStart(2, '0')))], '2026-11-23');
  const get = async (q) => (await call('/rows?site=TH' + q)).json.rows;
  const stages = async (q) => [...new Set((await get(q)).map((r) => r.stage))];
  assert.deepEqual(await stages('&sort=res'), ['UPDATE', 'NEW']);
  assert.deepEqual(await stages('&sort=res&page=2'), ['NEW', 'SAME', 'HOLD']);
  assert.deepEqual(await stages('&sort=res&dir=desc'), ['HOLD', 'SAME', 'NEW']);
  assert.equal((await get('&sort=st&dir=desc'))[0].id, 'MDHOLD');
  for (const dir of ['', '&dir=desc']) assert.equal((await get('&sort=aq&page=2' + dir)).at(-1).id, 'MDNODATE');
  assert.equal((await get('&sort=aq'))[0].id, 'MDNEW');
  const ids = async (q) => (await get(q)).map((r) => r.id);
  assert.deepEqual(await ids('&sort=constructor'), await ids(''));
});

test('LG.com info: a page that could not be parsed is not checked yet, and old bad records are read again', async (t) => {
  const { upload, call } = await setup(t);
  await upload([row('A1'), row('A2')], '2026-11-23');
  (await LG.getState('TH')).rows['th/a1'] = { at: Date.now(), url: 'https://www.lg.com/th/tvs/oled/a1/', empty: true };
  const link = async () => (await call('/rows?site=TH')).json.rows.map((r) => r.link);
  assert.deepEqual(await link(), ['WAIT', 'WAIT']);
  fakeLg(t, { a1: { error: 'FeatureNotFound' }, a2: { error: 'FeatureNotFound' } });
  assert.deepEqual(await LG.run('TH'), { done: 0, total: 2, blocked: false });
  assert.deepEqual(await link(), ['WAIT', 'WAIT']);
  fakeLg(t, { a1: { sku: 'A1.ATH' }, a2: { sku: 'A2.ATH' } });
  await LG.run('TH');
  assert.deepEqual(await link(), ['NO_MARKET', 'NO_MARKET']);
});

test('LG.com info: only new and changed pages are asked again, and it stops when LG.com blocks', async (t) => {
  const { upload, bucket } = await setup(t);
  const ids = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9'], ok = Object.fromEntries(ids.map((i) => [i.toLowerCase(), { sku: i + '.ATH' }]));
  await upload(ids.map((i) => row(i)), '2026-11-23');
  const blocked = Object.fromEntries(Object.keys(ok).map((k) => [k, 403]));
  let asked = fakeLg(t, blocked);
  assert.equal((await LG.run('TH')).blocked, true);
  assert.ok(asked.length < ids.length, 'stops early: ' + asked.length);
  asked = fakeLg(t, ok);
  assert.deepEqual(await LG.run('TH'), { done: 9, total: 9, blocked: false });
  assert.equal(JSON.parse(bucket.get('admin/models/lg-TH.json')).rows['th/a1'].sku, 'A1.ATH');
  LG._reset(); asked = fakeLg(t, { ...ok, a2: 403 }, { a1: '2020-01-01', a2: '2099-01-01', a3: '2099-01-01' });   // 다시 켜져도 저장된 것에서
  assert.deepEqual(await LG.run('TH'), { done: 1, total: 2, blocked: false });
  assert.deepEqual(asked.sort(), ['a2', 'a3']);
  assert.equal((await LG.getState('TH')).rows['th/a2'].sku, 'A2.ATH');   // 확인 못 했으면 예전 정보를 둔다
});
