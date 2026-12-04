// 요청 티켓 P1 (2026-12-03, requests-routes.js · requests-store.js · requests/index.html) — 합성 계정 · 임시 폴더만. 버킷 · 메일 변수 없음, LG.com 매칭은 가짜.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');
const JSZip = require('jszip');

for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|RESEND_|CLIA_MAIL_FROM$|AUTH_ADMIN_EMAILS$|REQUESTS_KEY$)/.test(k)) delete process.env[k];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-req-'));
process.env.AUTH_DIR = path.join(TMP, 'auth');
process.env.REQUESTS_DIR = path.join(TMP, 'requests');
process.env.REQUESTS_SITEMAP_WAIT_MS = '2000';
process.env.IMPORT_DIR = path.join(TMP, 'imports');   // 자동 크롤 기록 (admin-imports.js) — 임시 폴더
process.env.IMPORT_GAP_MS = '0';
process.env.REQUESTS_AUTOCRAWL = 'off';                // 자동 크롤 시험 말고는 끈다 (진짜 크롤러를 띄우지 않게)
const roles = require('../auth/roles');
const store = require('../auth/store');
const guard = require('../auth/guard');
const rs = require('../requests-store');
const cstore = require('../crawl-store');
const catalog = require('../bulk-catalog');
const sitemap = require('../bulk-sitemap');
const ROOT = path.join(__dirname, '..');

// 역할 이름: main (approver · operator) · staging (manager · editor) 어느 쪽 표에서도
const MGR = roles.ROLES.manager ? 'manager' : 'approver', ED = roles.ROLES.editor ? 'editor' : 'operator';
const ACC = [
  { id: 'u_admin', email: 'admin@hsad.co.kr', name: 'Ada Admin', role: 'admin', corps: [] },
  { id: 'u_mth', email: 'manager.th@lge.com', name: 'Mana TH', role: MGR, corps: ['th'] },
  { id: 'u_mth2', email: 'manager2.th@lge.com', name: 'Mina TH', role: MGR, corps: ['th'] },
  { id: 'u_eth', email: 'editor.th@hsad.co.kr', name: 'Eddy TH', role: ED, corps: ['th'] },
  { id: 'u_esg', email: 'editor.sg@hsad.co.kr', name: 'Esme SG', role: ED, corps: ['sg'] },
  { id: 'u_vth', email: 'viewer.th@lge.com', name: 'Vic TH', role: 'viewer', corps: ['th'] },
  { id: 'u_muk', email: 'manager.uk@lge.com', name: 'Mo UK', role: MGR, corps: ['uk'] },
  { id: 'u_pend', email: 'pending@lge.com', name: 'Pen Ding', role: null, corps: [], status: 'pending' },
];

async function setup(t, { accounts = 'on' } = {}) {
  const keep = {}; for (const k of ['ACCOUNTS', 'AUTH_MODE']) keep[k] = process.env[k];
  t.after(() => { for (const k of Object.keys(keep)) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; } });
  process.env.ACCOUNTS = accounts; process.env.AUTH_MODE = 'on';
  for (const d of [process.env.AUTH_DIR, process.env.REQUESTS_DIR]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  const now = Date.now();
  // 새 파일이면 staging 의 역할 옮기기(auth/store.js migrateRoles)가 담당(duties) 없는 에디터를 뷰어로 바꾼다 — 에디터에 「제작」 담당을 적어 둔다 (main 은 무시)
  fs.writeFileSync(path.join(process.env.AUTH_DIR, 'accounts.json'), JSON.stringify({ accounts: ACC.map((a) => ({ status: 'active', createdAt: now, updatedAt: now, pw: { alg: 'none' }, ...a, ...(a.role === 'editor' ? { duties: ['produce'] } : {}) })) }));
  store._reset(); rs._reset();
  const puts = [];
  t.mock.method(cstore, 'putBuffer', async (k) => { puts.push(k); }); t.mock.method(cstore, 'getBuffer', async () => null);
  // LG.com 매칭: CLIA 에 있는 태국 제품 하나 · 사이트맵에만 있는 모델 하나 (가짜)
  const P = { slug: 'oled65g5psa-th', url: 'https://www.lg.com/th/tvs/oled65g5psa/', country: 'th', model: 'OLED65G5PSA', title: 'LG OLED evo 65' };
  t.mock.method(catalog, 'productIndex', () => ({ products: { [P.slug]: P }, byModel: new Map([['OLED65G5PSA', [P.slug]]]) }));
  const sm = { site: [] };
  t.mock.method(sitemap, 'index', async (site) => { sm.site.push(site); return { idx: new Map() }; });
  t.mock.method(sitemap, 'lookup', async (site, keys) => (keys.includes('WT1410NHWW') ? { url: `https://www.lg.com/${site}/washing-machines/wt1410nhww/`, alts: 0, fuzzy: false } : null));
  await store.load();
  const sids = Object.fromEntries(ACC.filter((a) => a.status !== 'pending').map((a) => [a.id, store.newSession(a.id)]));
  const a = express(); a.use(express.json()); a.use(guard.middleware); a.use(require('../requests-routes').router);
  a.get('/requests/', (q, r) => r.send('page'));
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, p, { body, as, raw } = {}) => {
    const r = await fetch(base + p, { method, redirect: 'manual', headers: { ...(raw ? { 'Content-Type': 'application/octet-stream' } : body ? { 'Content-Type': 'application/json' } : {}), ...(as ? { Cookie: `${guard.COOKIE}=${sids[as]}` } : {}) }, body: raw || (body ? JSON.stringify(body) : undefined) });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: r.status, json, text, location: r.headers.get('location'), headers: r.headers };
  };
  return { call, puts, sm, base };
}
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const NEW = { issuetype: 'new_listing', summary: 'TH Shopee — 2026 OLED new listings', description: 'Use the 2026 promo banner.\nKeep the warranty line.', channel: 'shopee', corporation: 'th',
  models: ['OLED65G5PSA', 'WT1410NHWW', 'ZZ9999NOPE'], approver: 'u_mth2', assignee: 'u_eth', duedate: day(7), priority: 'high', labels: 'q1 promo, oled' };

async function xlsx(rows) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Sheet1" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData>' + rows.map((row, i) => `<row r="${i + 1}">` + row.map((v, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"><is><t>${v}</t></is></c>`).join('') + '</row>').join('') + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

test('ACCOUNTS off (production): /requests/ goes to the hub, the API is closed, nothing is read or written', async (t) => {
  const { call, puts } = await setup(t, { accounts: '' });
  let r = await call('GET', '/requests/');
  assert.deepEqual([r.status, r.location], [302, '/clia/']);
  r = await call('GET', '/requests/index.html');
  assert.deepEqual([r.status, r.location], [302, '/clia/']);
  for (const [m, p] of [['GET', '/api/v1/requests'], ['POST', '/api/v1/requests'], ['GET', '/api/v1/requests/meta'], ['GET', '/api/v1/requests/CLIA-1']]) {
    r = await call(m, p, { body: m === 'POST' ? NEW : undefined });
    assert.deepEqual([r.status, r.json && r.json.code], [404, 'accounts_off'], `${m} ${p}`);
  }
  assert.equal(fs.readdirSync(process.env.REQUESTS_DIR).length, 0, 'no ticket file');
  assert.deepEqual(puts.filter((k) => k.startsWith('requests/')), [], 'nothing sent to the bucket (only the test\'s own sign-in sessions)');
});

test('signed out → 401; pending account → 403; the page needs a signed-in account', async (t) => {
  const { call } = await setup(t);
  assert.equal((await call('GET', '/api/v1/requests')).status, 401);
  const r = await call('GET', '/requests/');
  assert.equal(r.status, 302); assert.match(r.location, /^\/clia\/\?next=/);
  assert.equal((await call('GET', '/requests/', { as: 'u_vth' })).status, 200);
});

test('manager creates a request: Jira fields, CLIA-1 key, To Do, reporter = signed-in person, LG.com match saved', async (t) => {
  const { call, puts, sm } = await setup(t);
  // 만들기 화면에 필요한 것
  let r = await call('GET', '/api/v1/requests/meta', { as: 'u_mth' });
  assert.deepEqual([r.json.project, r.json.corps, r.json.canCreate, r.json.me.accountId], ['CLIA', ['th'], true, 'u_mth']);
  r = await call('GET', '/api/v1/requests/people?corp=th', { as: 'u_mth' });
  assert.deepEqual(r.json.assignees.map((p) => p.accountId).sort(), ['u_admin', 'u_eth', 'u_mth', 'u_mth2'], 'editors · managers · admins of TH (not SG, not viewers)');
  assert.deepEqual(r.json.approvers.map((p) => p.accountId).sort(), ['u_admin', 'u_mth', 'u_mth2'], 'managers · admins only');
  assert.deepEqual(Object.keys(r.json.approvers[0]).sort(), ['accountId', 'displayName', 'emailAddress', 'role'], 'name and email only');
  assert.equal((await call('GET', '/api/v1/requests/people?corp=sg', { as: 'u_mth' })).status, 403, 'not their corporation');

  // 매칭 미리보기: CLIA → LG.com 사이트맵 → 못 찾음
  r = await call('POST', '/api/v1/requests/match', { as: 'u_mth', body: { corp: 'th', models: ['OLED65G5PSA.ATM', 'WT1410NHWW', 'ZZ9999NOPE', 'wt1410nhww'] } });
  assert.deepEqual([r.json.found, r.json.total, r.json.pending], [2, 3, false], 'duplicates folded');
  assert.deepEqual(r.json.results.map((x) => x.where), ['clia', 'lg', null]);
  assert.equal(r.json.results[1].url, 'https://www.lg.com/th/washing-machines/wt1410nhww/');
  assert.deepEqual(sm.site, ['th'], 'site from the TH product URL');

  // 만들기
  r = await call('POST', '/api/v1/requests', { as: 'u_mth', body: NEW });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.key, 'CLIA-1');
  const t1 = rs.get('CLIA-1');
  assert.deepEqual(Object.keys(t1.fields).sort(), ['approver', 'assignee', 'channel', 'corporation', 'description', 'duedate', 'issuetype', 'labels', 'models', 'priority', 'reporter', 'status', 'summary'], 'Jira field names');
  assert.deepEqual(t1.fields.reporter, { accountId: 'u_mth', displayName: 'Mana TH', emailAddress: 'manager.th@lge.com' });
  assert.deepEqual([t1.fields.status, t1.fields.issuetype, t1.fields.priority, t1.fields.channel], ['todo', 'new_listing', 'high', 'shopee']);
  assert.deepEqual(t1.fields.labels, ['q1-promo', 'oled'], 'Jira labels have no spaces');
  assert.deepEqual([t1.fields.assignee.accountId, t1.fields.approver.accountId], ['u_eth', 'u_mth2']);
  assert.deepEqual(t1.modelMatch.map((m) => m.where), ['clia', 'lg', null]);
  assert.equal(t1.job, null, 'bulk job is linked in P3');
  assert.deepEqual(t1.changelog[0].items, [{ field: 'status', from: null, to: 'todo' }]);
  assert.equal(rs.JIRA.status[t1.fields.status], 'To Do');
  assert.ok(puts.includes('requests/tickets.json'), 'saved to the (fake) bucket too');
  // 다음 번호
  r = await call('POST', '/api/v1/requests', { as: 'u_admin', body: { ...NEW, summary: 'Second', issuetype: 'update', assignee: null, approver: 'u_mth', channel: 'lazada', priority: '' } });
  assert.equal(r.json.key, 'CLIA-2');
  assert.deepEqual([rs.get('CLIA-2').fields.assignee, rs.get('CLIA-2').fields.priority], [null, 'medium'], 'unassigned is allowed · priority defaults to Medium');
  // 재시작 뒤에도 (파일에서 다시 읽는다) 번호를 다시 쓰지 않는다
  rs._reset(); await rs.load();
  r = await call('POST', '/api/v1/requests', { as: 'u_mth', body: { ...NEW, summary: 'Third' } });
  assert.equal(r.json.key, 'CLIA-3');
});

test('create: only managers and admins, only their corporations, required fields checked', async (t) => {
  const { call } = await setup(t);
  for (const as of ['u_eth', 'u_vth']) {
    assert.deepEqual([(await call('POST', '/api/v1/requests', { as, body: NEW })).json.code], ['forbidden'], as);
    assert.equal((await call('GET', '/api/v1/requests/meta', { as })).json.canCreate, false);
  }
  const bad = async (patch, code, as = 'u_mth') => { const r = await call('POST', '/api/v1/requests', { as, body: { ...NEW, ...patch } }); assert.equal(r.json && r.json.code, code, JSON.stringify(patch)); };
  await bad({ corporation: 'sg' }, 'corp_forbidden');
  await bad({}, 'corp_forbidden', 'u_muk');   // UK 매니저 — Shopee · Lazada 법인이 아니다
  await bad({ summary: '  ' }, 'summary_required');
  await bad({ summary: 'x'.repeat(256) }, 'summary_long');
  await bad({ models: [] }, 'models_required');
  await bad({ approver: null }, 'approver_required');
  await bad({ approver: 'u_eth' }, 'bad_approver');
  await bad({ approver: 'u_muk' }, 'bad_approver');
  await bad({ assignee: 'u_esg' }, 'bad_assignee');
  await bad({ assignee: 'u_vth' }, 'bad_assignee');
  await bad({ issuetype: 'bug' }, 'bad_type');
  await bad({ channel: 'amazon' }, 'bad_channel');
  await bad({ duedate: '2026-02-30x' }, 'bad_due');
  await bad({ duedate: day(-2) }, 'due_past');
  await bad({ labels: Array.from({ length: 11 }, (_, i) => 'l' + i) }, 'too_many_labels');
  await bad({ priority: 'urgent' }, 'bad_priority');
  assert.equal(rs.all().length, 0, 'nothing made');
});

test('list: corporation scope, filters (reported / assigned / to approve / all) and counts', async (t) => {
  const { call } = await setup(t);
  await call('POST', '/api/v1/requests', { as: 'u_mth', body: NEW });                                                     // CLIA-1 TH: reporter mth · assignee eth · approver mth2
  await call('POST', '/api/v1/requests', { as: 'u_admin', body: { ...NEW, summary: 'SG one', corporation: 'sg', assignee: 'u_esg', approver: 'u_admin' } });   // CLIA-2 SG
  await call('POST', '/api/v1/requests', { as: 'u_mth2', body: { ...NEW, summary: 'TH two', assignee: null, approver: 'u_mth' } });   // CLIA-3 TH
  const keys = async (as, f = 'all') => { const r = await call('GET', '/api/v1/requests?filter=' + f, { as }); return [r.json.issues.map((i) => i.key), r.json.counts]; };
  let [k, c] = await keys('u_mth');
  assert.deepEqual(k, ['CLIA-3', 'CLIA-1'], 'TH only, newest first');
  assert.deepEqual(c, { all: 2, reported: 1, assigned: 0, approve: 1 });
  assert.deepEqual((await keys('u_mth', 'approve'))[0], ['CLIA-3']);
  assert.deepEqual((await keys('u_eth', 'assigned'))[0], ['CLIA-1']);
  assert.deepEqual((await keys('u_esg'))[0], ['CLIA-2']);
  assert.deepEqual((await keys('u_admin'))[0], ['CLIA-3', 'CLIA-2', 'CLIA-1'], 'admin sees every corporation');
  assert.deepEqual((await keys('u_vth'))[0], roles.allCorps('viewer') ? ['CLIA-3', 'CLIA-2', 'CLIA-1'] : ['CLIA-3', 'CLIA-1'], 'viewers can see (main: viewer = all corporations · staging: their own)');
  assert.deepEqual((await keys('u_muk'))[0], [], 'UK sees nothing');
  const row = (await call('GET', '/api/v1/requests', { as: 'u_vth' })).json.issues.find((i) => i.key === 'CLIA-1');
  assert.deepEqual([row.key, row.summary, row.issuetype, row.status, row.assignee.displayName, row.approver.displayName, row.duedate, row.models, row.found], ['CLIA-1', NEW.summary, 'new_listing', 'todo', 'Eddy TH', 'Mina TH', NEW.duedate, 3, 2]);
  // 하나 보기 — 다른 법인은 없는 것처럼
  assert.equal((await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_vth' })).json.issue.description, NEW.description);
  assert.equal((await call('GET', '/api/v1/requests/clia-1', { as: 'u_vth' })).status, 200, 'key in any case');
  assert.equal((await call('GET', '/api/v1/requests/CLIA-2', { as: 'u_eth' })).status, 404);
  assert.equal((await call('GET', '/api/v1/requests/CLIA-99', { as: 'u_admin' })).status, 404);
});

test('Excel: model list from a SKU / Model column (marketplace or plain list) → attached to the ticket', async (t) => {
  const { call, puts } = await setup(t);
  const shopee = await xlsx([['et_title_product_id', 'et_title_parent_sku', 'et_title_product_name'], ['Product ID', 'Parent SKU', 'Product Name'], ['1', 'OLED65G5PSA.ATM', 'TV'], ['2', 'WT1410NHWW', 'Washer'], ['3', 'OLED65G5PSA.ATM', 'dup']]);
  let r = await call('POST', '/api/v1/requests/models/parse?name=' + encodeURIComponent('Shopee mass update.xlsx'), { as: 'u_mth', raw: shopee });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.models, ['OLED65G5PSA.ATM', 'WT1410NHWW']);
  const up = r.json.upload;
  const plain = await xlsx([['No', 'Model', 'Note'], ['1', 'GR-B257JDS', 'fridge'], ['2', 'S95TR', 'soundbar']]);
  assert.deepEqual((await call('POST', '/api/v1/requests/models/parse?name=list.xlsx', { as: 'u_mth', raw: plain })).json.models, ['GR-B257JDS', 'S95TR']);
  assert.equal((await call('POST', '/api/v1/requests/models/parse', { as: 'u_mth', raw: Buffer.from('a,b\n1,2') })).json.code, 'not_xlsx');
  assert.equal((await call('POST', '/api/v1/requests/models/parse', { as: 'u_eth', raw: plain })).status, 403);
  // 다른 사람이 올린 파일 id 는 붙지 않는다
  r = await call('POST', '/api/v1/requests', { as: 'u_mth2', body: { ...NEW, uploads: [up] } });
  assert.deepEqual(rs.get(r.json.key).attachments, []);
  r = await call('POST', '/api/v1/requests', { as: 'u_mth', body: { ...NEW, uploads: [up] } });
  const att = rs.get(r.json.key).attachments;
  assert.deepEqual(att.map((a) => [a.filename, a.size]), [['Shopee mass update.xlsx', shopee.length]]);
  assert.ok(puts.includes(`requests/files/${r.json.key}/${up}`));
  const d = await call('GET', `/api/v1/requests/${r.json.key}/attachments/${up}`, { as: 'u_vth' });
  assert.equal(d.status, 200);
  assert.match(d.headers.get('content-disposition'), /Shopee%20mass%20update\.xlsx/);
  assert.equal((await call('GET', `/api/v1/requests/${r.json.key}/attachments/${up}`, { as: 'u_esg' })).status, 404, 'other corporation');
});

test('LG.com sitemap slow → preview says pending instead of waiting forever', async (t) => {
  const { call } = await setup(t);
  t.mock.method(sitemap, 'index', () => new Promise(() => {}));
  const t0 = Date.now();
  const r = await call('POST', '/api/v1/requests/match', { as: 'u_mth', body: { corp: 'th', models: ['OLED65G5PSA', 'WT1410NHWW'] } });
  assert.deepEqual([r.json.found, r.json.pending], [1, true]);
  assert.ok(Date.now() - t0 < 6000);
});

test('screens: 5 languages, Jira field names, menu only for signed-in accounts, wiring', () => {
  const html = fs.readFileSync(path.join(ROOT, 'requests', 'index.html'), 'utf8');
  const tx = html.slice(html.indexOf('const TX={'), html.indexOf('const CORPS='));
  for (const l of ['en', 'ko', 'th', 'de', 'ar']) assert.match(tx, new RegExp(`\\n ${l}:\\{title:`), l);
  for (const k of ['summary_required', 'models_required', 'approver_required', 'corp_forbidden', 'due_past', 'not_xlsx']) assert.equal((tx.match(new RegExp(k + ":'", 'g')) || []).length, 5, k);
  assert.match(tx, /tabs:\{all:'All',reported:'Reported by me',assigned:'Assigned to me',approve:'To approve'\}/);
  assert.match(tx, /status:\{todo:'To Do',in_progress:'In Progress',in_review:'In Review',changes_requested:'Changes Requested',done:'Done'\}/);
  assert.match(html, /dir=L==='ar'\?'rtl':'ltr'/);
  assert.doesNotMatch(html.replace(/<style>[\s\S]*?<\/style>/, ''), /#[0-9a-f]{6}\b/i, 'no raw colors outside tokens');
  assert.doesNotMatch(html.match(/<style>[\s\S]*?<\/style>/)[0], /#(?!fff\b)[0-9a-f]{3,6}\b/i, 'page styles use clia-ui tokens (white as in clia-ui.css)');
  const hub = fs.readFileSync(path.join(ROOT, 'clia', 'clia-auth.js'), 'utf8');
  const i = hub.indexOf('if (!active()) return;'), j = hub.indexOf("id=\"railRequests\"");
  assert.ok(i > 0 && j > i, 'Requests menu only after the signed-in check (and after the ACCOUNTS off return)');
  assert.ok(hub.indexOf('if (off()) return;') < i);
  assert.ok(roles.APP_DIRS.includes('requests') && roles.PAGES.requests === 'user');
  assert.equal(roles.match('POST', '/api/v1/requests').cap, 'user');
  assert.match(fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8'), /app\.use\(require\('\.\/requests-routes'\)\.router\)/);
});

// ── P2 · P3 진행 (2026-12-03, requests-flow.js): 가짜 벌크 작업 · 메일은 보내지 않고 모으기만 ──
const flow = require('../requests-flow');
const bulkJobs = require('../bulk-jobs');
function fakeJob(t, id = 'aaaaaaaaaaaaaaaa') {
  const j = { id, status: 'ready', items: [
    { row: 2, slug: 'oled65g5psa-th', status: 'ok', check: null },
    { row: 3, slug: 'oled65g5psa-th', status: 'ok', check: null },   // 같은 제품 두 행 = 제품 하나
    { row: 4, slug: 'wt1410nhww-th', status: 'ok', check: null },
  ] };
  t.mock.method(bulkJobs, 'getJob', async (x) => (x === j.id ? j : null));
  t.mock.method(bulkJobs, 'jobView', (x) => ({ id: x.id, status: x.status, pct: 100, total: x.items.length, items: x.items, fileName: 'th-shopee-clia-shopee.xlsx',
    file: x.status === 'ready' && !x.items.some((it) => it.check === null) ? `/api/v1/bulk/jobs/${x.id}/file` : null, at: 1 }));
  return j;
}
const mails = (t) => { const out = []; flow.setMailer(async (p) => { out.push(p); }); t.after(() => flow.setMailer(null)); return out; };
const user = (id) => { const a = ACC.find((x) => x.id === id); return { kind: 'user', id: a.id, name: a.name, email: a.email, role: a.role, corps: a.corps, all: a.role === 'admin', status: 'active' }; };

test('workflow: To Do → In Progress (start / bulk build) → In Review → Changes Requested → In Review → Approved → Done, with mails', async (t) => {
  const { call } = await setup(t);
  const sent = mails(t);
  let r = await call('POST', '/api/v1/requests', { as: 'u_mth', body: NEW });
  assert.equal(r.json.key, 'CLIA-1');
  assert.deepEqual(sent.map((m) => [m.to[0], m.subject]), [['editor.th@hsad.co.kr', 'Assigned to you · CLIA-1']], 'assignee gets a mail when the request is created');

  // 볼 수 있는 것 · 할 수 있는 것
  r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_eth' });
  assert.deepEqual([r.json.issue.production, r.json.issue.can.start, r.json.issue.can.submit, r.json.issue.can.review], [null, true, false, false]);
  r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_vth' });
  assert.deepEqual(Object.entries(r.json.issue.can).filter(([, v]) => v), [], 'viewer: read only');
  assert.equal((await call('POST', '/api/v1/requests/CLIA-1/start', { as: 'u_vth' })).status, 409);
  assert.equal((await call('POST', '/api/v1/requests/CLIA-1/start', { as: 'u_esg' })).status, 404, 'other corporation does not see it');

  // 제작 시작 → 벌크 주소 (티켓 · 채널 · 법인)
  r = await call('POST', '/api/v1/requests/CLIA-1/start', { as: 'u_eth' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.url, '/bulk/?check=1&channel=shopee&corp=th&ticket=CLIA-1');
  assert.equal(r.json.issue.status, 'in_progress');

  // 벌크 준비 시작이 티켓에 붙는다 (bulk-routes.js 가 부르는 것과 같이)
  const t1 = rs.get('CLIA-1');
  assert.deepEqual(await flow.forBuild({ user: user('u_eth') }, 'CLIA-1', { channel: 'lazada', country: 'th' }), { status: 400, error: 'channel differs from the ticket', code: 'ticket_channel' });
  assert.equal((await flow.forBuild({ user: user('u_eth') }, 'CLIA-1', { channel: 'shopee', country: 'sg' })).code, 'ticket_corp');
  assert.equal((await flow.forBuild({ user: user('u_esg') }, 'CLIA-1', { channel: 'shopee', country: 'th' })).code, 'ticket_not_found');
  assert.equal((await flow.forBuild({ user: user('u_vth') }, 'CLIA-1', { channel: 'shopee', country: 'th' })).code, 'ticket_forbidden');
  assert.equal((await flow.forBuild({ user: user('u_eth') }, 'CLIA-1', { channel: 'shopee', country: 'th' })).ticket, t1);
  const j = fakeJob(t);
  flow.link(t1, j, user('u_eth'));
  assert.equal(t1.job, j.id);
  r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_eth' });
  assert.deepEqual(r.json.issue.production && [r.json.issue.production.products, r.json.issue.production.prepared, r.json.issue.production.pending], [2, 2, 2], 'counted by product');
  assert.equal(r.json.issue.can.submit, true);
  assert.equal((await call('POST', '/api/v1/requests/CLIA-1/submit', { as: 'u_mth2' })).status, 409, 'approver is not the producer');

  // 승인 요청 → 승인자에게 메일
  sent.length = 0;
  r = await call('POST', '/api/v1/requests/CLIA-1/submit', { as: 'u_eth' });
  assert.equal(r.json.issue.status, 'in_review');
  assert.deepEqual(sent.map((m) => [m.to[0], m.subject]), [['manager2.th@lge.com', 'Approval requested · CLIA-1']]);
  r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_mth2' });
  assert.equal(r.json.issue.can.review, true, 'approver opens Review');

  // Review 에서 한 제품 수정 요청 → Changes Requested (담당자에게 메일) · 승인 요청은 고칠 때까지 막힌다
  sent.length = 0;
  j.items[2].check = 'changes';
  await flow.onJob(j, 'u_mth2');
  assert.equal(t1.fields.status, 'changes_requested');
  assert.deepEqual(sent.map((m) => [m.to[0], m.subject]), [['editor.th@hsad.co.kr', 'Changes requested · CLIA-1']]);
  r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_eth' });
  assert.deepEqual([r.json.issue.production.changes, r.json.issue.can.submit, r.json.issue.can.start], [1, false, true]);

  // 고침 (다시 준비 → 수정 요청이 풀린다) → 다시 승인 요청 → 모두 승인 → Approved (보고자 · 담당자에게 메일) · 엑셀 받기
  j.items[2].check = null;
  r = await call('POST', '/api/v1/requests/CLIA-1/submit', { as: 'u_eth' });
  assert.equal(r.json.issue.status, 'in_review');
  sent.length = 0;
  for (const it of j.items) it.check = 'ok';
  await flow.onJob(j, 'u_mth2');
  assert.equal(t1.fields.status, 'approved');
  assert.deepEqual(sent.map((m) => m.to[0]).sort(), ['editor.th@hsad.co.kr', 'manager.th@lge.com']);
  r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_mth' });
  assert.deepEqual([r.json.issue.production.file, r.json.issue.can.download, r.json.issue.can.done], ['/api/v1/bulk/jobs/aaaaaaaaaaaaaaaa/file', roles.can(MGR, 'bulk.download'), true], 'download follows the role table (main approver has no download)');
  assert.equal((await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_eth' })).json.issue.can.download, true);

  // 승인 뒤 되돌리기가 생기면 다시 In Review (열 때 맞춘다)
  j.items[0].check = null; j.items[1].check = null;
  r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_mth' });
  assert.equal(r.json.issue.status, 'in_review');
  j.items[0].check = 'ok'; j.items[1].check = 'ok';
  r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_mth' });
  assert.equal(r.json.issue.status, 'approved');

  // 마켓에 올림 → Done
  sent.length = 0;
  r = await call('POST', '/api/v1/requests/CLIA-1/done', { as: 'u_eth' });
  assert.equal(r.json.issue.status, 'done');
  assert.deepEqual(sent.map((m) => m.to[0]).sort(), ['manager.th@lge.com', 'manager2.th@lge.com'], 'reporter and approver (not the person who clicked)');
  assert.equal((await call('POST', '/api/v1/requests/CLIA-1/done', { as: 'u_eth' })).status, 409);
  assert.deepEqual(t1.changelog.flatMap((x) => x.items.filter((i) => i.field === 'status').map((i) => i.to)),
    ['todo', 'in_progress', 'in_review', 'changes_requested', 'in_review', 'approved', 'in_review', 'approved', 'done']);
  assert.ok(t1.changelog.some((x) => x.items.some((i) => i.field === 'job' && i.to === j.id)));
});

test('comments and assignee: who may write, who may assign, approver cannot be the assignee', async (t) => {
  const { call } = await setup(t);
  mails(t);
  await call('POST', '/api/v1/requests', { as: 'u_mth', body: { ...NEW, assignee: null } });
  assert.equal((await call('POST', '/api/v1/requests/CLIA-1/comments', { as: 'u_vth', body: { body: 'hi' } })).status, 409, 'viewer cannot comment');
  assert.equal((await call('POST', '/api/v1/requests/CLIA-1/comments', { as: 'u_eth', body: { body: '  ' } })).json.code, 'comment_required');
  let r = await call('POST', '/api/v1/requests/CLIA-1/comments', { as: 'u_eth', body: { body: 'Which banner?\nThe Q1 one?' } });
  assert.deepEqual(r.json.issue.comments.map((c) => [c.author.accountId, c.body]), [['u_eth', 'Which banner?\nThe Q1 one?']]);
  // 담당: 에디터는 비어 있을 때 자기만, 매니저는 누구나 (승인자는 안 된다)
  assert.equal((await call('POST', '/api/v1/requests/CLIA-1/assign', { as: 'u_eth', body: { assignee: 'u_mth' } })).status, 409);
  r = await call('POST', '/api/v1/requests/CLIA-1/assign', { as: 'u_eth', body: { assignee: 'u_eth' } });
  assert.equal(r.json.issue.assignee.accountId, 'u_eth');
  assert.equal(r.json.issue.can.assignSelf, false);
  assert.equal((await call('POST', '/api/v1/requests/CLIA-1/assign', { as: 'u_mth', body: { assignee: 'u_mth2' } })).json.code, 'same_person');
  assert.equal((await call('POST', '/api/v1/requests/CLIA-1/assign', { as: 'u_mth', body: { assignee: 'u_esg' } })).json.code, 'bad_assignee', 'SG editor cannot work on TH');
  r = await call('POST', '/api/v1/requests/CLIA-1/assign', { as: 'u_mth', body: { assignee: null } });
  assert.equal(r.json.issue.assignee, null);
  assert.equal((await call('POST', '/api/v1/requests', { as: 'u_mth', body: { ...NEW, assignee: 'u_mth2' } })).json.code, 'same_person', 'create: assignee ≠ approver');
  // 담당이 없는 티켓을 에디터가 시작하면 담당이 된다
  r = await call('POST', '/api/v1/requests/CLIA-1/start', { as: 'u_eth' });
  assert.deepEqual([r.json.issue.status, r.json.issue.assignee.accountId], ['in_progress', 'u_eth']);
  // 다른 에디터가 맡은 티켓은 못 만진다
  assert.equal(flow.can(rs.get('CLIA-1'), { ...user('u_eth'), id: 'u_other' }, null).start, false);
});

test('ACCOUNTS off: bulk Check buttons do not touch tickets · no mail without mail settings', async (t) => {
  const { call } = await setup(t);
  await call('POST', '/api/v1/requests', { as: 'u_mth', body: NEW });
  const t1 = rs.get('CLIA-1'); t1.fields.status = 'in_review';
  const j = fakeJob(t); t1.job = j.id; j.items.forEach((it) => { it.check = 'changes'; });
  process.env.ACCOUNTS = '';
  await flow.onJob(j, 'u_mth2');
  assert.equal(t1.fields.status, 'in_review');
  process.env.ACCOUNTS = 'on';
  const posts = t.mock.method(bulkJobs, 'postMail', async () => ({}));
  await flow.onJob(j, 'u_mth2');
  assert.equal(t1.fields.status, 'changes_requested');
  assert.equal(posts.mock.callCount(), 0, 'mail is not set up → nothing sent');
  assert.equal((await flow.forBuild({ user: user('u_eth') }, '', {})).ticket, undefined, 'no ticket → bulk works as before');
});

test('request mails: 5 languages, link to the ticket, no raw HTML from the summary', () => {
  const m = require('../bulk-mail');
  for (const l of ['en', 'ko', 'th', 'de', 'ar']) for (const k of m.REQ_KINDS) {
    const x = m.buildRequestMail(k, { key: 'CLIA-7', summary: '<b>x</b>', channel: 'Shopee', corporation: 'th', duedate: '2026-12-10', by: 'Eddy', base: 'https://clia.example' }, l);
    assert.ok(x.subject.includes('CLIA-7'), `${l} ${k}`);
    assert.ok(x.html.includes('/requests/?key=CLIA-7&amp;lang=' + l) || x.html.includes('/requests/?key=CLIA-7&lang=' + l), `${l} ${k} link`);
    assert.ok(!x.html.includes('<b>x</b>'), 'escaped');
  }
});

test('screens: ticket detail and bulk ticket bar use hub pieces only', () => {
  const html = fs.readFileSync(path.join(ROOT, 'requests', 'index.html'), 'utf8');
  const dx = html.slice(html.indexOf('const DX={'), html.indexOf('for(const k in DX)'));
  for (const l of ['en', 'ko', 'th', 'de', 'ar']) assert.match(dx, new RegExp(`\\n ${l}:\\{approved:`), l);
  for (const k of ['start:', 'submit:', 'review:', 'download:', 'done:', 'not_allowed:', 'same_person:']) assert.equal((dx.match(new RegExp('[{,]' + k, 'g')) || []).length >= 5, true, k);
  assert.doesNotMatch(html.match(/<style>[\s\S]*?<\/style>/)[0], /\.rq-(detail|bar|tl|timeline)\b/, 'no new detail styles');
  const bar = fs.readFileSync(path.join(ROOT, 'bulk', 'bulk-ticket.js'), 'utf8');
  assert.doesNotMatch(bar, /style=|#[0-9a-f]{3,6}\b|className|classList\.add\('(?!hidden)/i, 'bulk ticket: existing .ch / .pill only');
  const bi = fs.readFileSync(path.join(ROOT, 'bulk', 'index.html'), 'utf8');
  assert.ok(bi.indexOf('bulk-ticket.js') > 0 && bi.indexOf('bulk-ticket.js') < bi.indexOf('src="bulk.js"'));
  assert.match(bi, /<div class="hd">.*id="tkTag".*id="tkView".*id="tkSubmit".*id="close"/, 'ticket in the bulk header row (shown in Check / Review too)');
  const bj = fs.readFileSync(path.join(ROOT, 'bulk', 'bulk.js'), 'utf8');
  assert.match(bj, /\.\.\.\(TICKET \? \{ ticket: TICKET \} : \{\}\)/);
  assert.match(fs.readFileSync(path.join(ROOT, 'bulk', 'bulk-check.js'), 'utf8'), /\.\.\.\(core\.ticket \? \{ ticket: core\.ticket \} : \{\}\)/);
});

// 요청하면 LG.com 제품 자동 크롤 (2026-12-03) — 크롤은 가짜 (진짜 LG.com · 크롤러 없음)
test('auto crawl: models found only on LG.com are crawled into CLIA right after the request is created', async (t) => {
  const { call, sm } = await setup(t);
  process.env.REQUESTS_AUTOCRAWL = 'on'; t.after(() => { process.env.REQUESTS_AUTOCRAWL = 'off'; });
  const imp = require('../admin-imports'), d = imp._deps, keep = { ...d };
  t.after(() => Object.assign(d, keep));
  const crawled = [], gates = [];
  let fail = null;
  d.lane = (fn) => fn(); d.inClia = () => false; d.mail = async () => { throw new Error('no mail'); };
  d.crawl = (url, o) => { crawled.push([url, o.base]); return new Promise((ok, no) => gates.push(() => (fail ? no(Object.assign(new Error('blocked'), { code: fail })) : ok({})))); };
  const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); } throw new Error('timed out'); };
  const jobOf = (key) => [...imp._jobs.values()].find((j) => j.source && j.source.ticket === key);

  // 만들기 → 응답 뒤 바로 크롤 시작 (CLIA 에 있는 모델 · 못 찾은 모델은 크롤하지 않는다)
  let r = await call('POST', '/api/v1/requests', { as: 'u_mth', body: NEW });
  assert.equal(r.status, 200);
  await until(() => gates.length);
  assert.deepEqual(crawled.map((x) => x[0]), ['https://www.lg.com/th/washing-machines/wt1410nhww/']);
  assert.match(crawled[0][1], /^http:\/\/127\.0\.0\.1:\d+$/, 'crawl gets the server address');
  const j = jobOf('CLIA-1');
  assert.deepEqual([j.file, j.notify, j.by && j.by.id, j.existing], ['CLIA-1', false, 'u_mth', 'skip'], 'shows up in Register products under the ticket key · no admin mail');
  r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_eth' });
  const mm = (i) => Object.fromEntries(i.modelMatch.map((m) => [m.model, [m.where, m.crawl || '']]));
  assert.deepEqual(mm(r.json.issue), { OLED65G5PSA: ['clia', ''], WT1410NHWW: ['lg', 'running'], ZZ9999NOPE: [null, ''] });
  assert.deepEqual([r.json.issue.crawl.total, r.json.issue.crawl.done, r.json.issue.crawl.left], [1, 0, 1]);
  assert.deepEqual(r.json.issue.changelog.at(-1).items, [{ field: 'crawl', from: null, to: '1' }]);
  assert.equal(r.json.issue.changelog.at(-1).author, null, 'written by CLIA');

  // 크롤 끝 → In CLIA · 기록
  gates.shift()();
  await until(() => j.status === 'done' && rs.get('CLIA-1').changelog.some((x) => x.items[0].field === 'crawled'));
  r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_eth' });
  assert.deepEqual(mm(r.json.issue).WT1410NHWW, ['clia', '']);
  assert.equal(r.json.issue.modelMatch.find((m) => m.model === 'WT1410NHWW').slug, j.rows[0].slug);
  assert.deepEqual([r.json.issue.crawl.done, r.json.issue.crawl.left, r.json.issue.crawl.failed], [1, 0, 0]);
  assert.deepEqual(r.json.issue.changelog.at(-1).items, [{ field: 'crawled', from: null, to: '1/1', failed: 0 }]);
  assert.equal(r.json.issue.status, 'todo', 'crawling does not move the ticket');

  // LG.com 이 막아 실패 → Crawl failed
  fail = 'busy';
  await call('POST', '/api/v1/requests', { as: 'u_mth', body: { ...NEW, summary: 'Second' } });
  await until(() => gates.length);
  gates.shift()();
  await until(() => jobOf('CLIA-2') && jobOf('CLIA-2').status === 'done');
  r = await until(async () => { const x = await call('GET', '/api/v1/requests/CLIA-2', { as: 'u_eth' }); return x.json.issue.changelog.at(-1).items[0].field === 'crawled' && x; });
  assert.deepEqual(mm(r.json.issue).WT1410NHWW, ['lg', 'failed']);
  assert.deepEqual(r.json.issue.changelog.at(-1).items, [{ field: 'crawled', from: null, to: '0/1', failed: 1 }]);

  // 이미 CLIA 에 있으면 크롤 없이 바로 In CLIA
  d.inClia = () => true; fail = null; crawled.length = 0;
  await call('POST', '/api/v1/requests', { as: 'u_mth', body: { ...NEW, summary: 'Third' } });
  await until(() => jobOf('CLIA-3') && rs.get('CLIA-3').changelog.some((x) => x.items[0].field === 'crawled'));
  assert.equal(crawled.length, 0);
  r = await call('GET', '/api/v1/requests/CLIA-3', { as: 'u_eth' });
  assert.deepEqual(mm(r.json.issue).WT1410NHWW, ['clia', '']);

  // 끄면 (REQUESTS_AUTOCRAWL=off) 아무것도 안 한다
  process.env.REQUESTS_AUTOCRAWL = 'off';
  await call('POST', '/api/v1/requests', { as: 'u_mth', body: { ...NEW, summary: 'Fourth' } });
  await new Promise((res) => setTimeout(res, 100));
  assert.equal(jobOf('CLIA-4'), undefined);
  assert.equal(rs.get('CLIA-4').crawl, undefined);
  assert.ok(sm.site.length);
});

test('auto crawl: LG.com sitemap slow when the request is created → found later in the background, then crawled', async (t) => {
  const { call } = await setup(t);
  process.env.REQUESTS_AUTOCRAWL = 'on'; process.env.REQUESTS_SITEMAP_WAIT_MS = '1000';
  t.after(() => { process.env.REQUESTS_AUTOCRAWL = 'off'; process.env.REQUESTS_SITEMAP_WAIT_MS = '2000'; });
  const imp = require('../admin-imports'), d = imp._deps, keep = { ...d };
  t.after(() => Object.assign(d, keep));
  const crawled = [];
  d.lane = (fn) => fn(); d.inClia = () => false; d.crawl = async (url) => { crawled.push(url); return {}; };
  sitemap.index.mock.mockImplementation(() => new Promise((ok) => setTimeout(() => ok({ idx: new Map() }), 1500)));
  const r = await call('POST', '/api/v1/requests', { as: 'u_mth', body: NEW });
  assert.equal(r.status, 200);
  assert.equal(rs.get('CLIA-1').modelMatch.find((m) => m.model === 'WT1410NHWW').where, null, 'not found yet when created');
  const end = Date.now() + 5000;
  while (Date.now() < end && !crawled.length) await new Promise((res) => setTimeout(res, 50));
  assert.deepEqual(crawled, ['https://www.lg.com/th/washing-machines/wt1410nhww/']);
});

test('screens: ticket shows crawl progress per model in 5 languages, hub pills only', () => {
  const html = fs.readFileSync(path.join(ROOT, 'requests', 'index.html'), 'utf8');
  for (const k of ['crawling', 'crawlFail', 'crawlProg', 'crawlLog', 'crawledLog']) assert.equal((html.match(new RegExp(`\\b${k}:`, 'g')) || []).length, 5, k);
  assert.match(html, /m\.crawl==='running'\?`<span class="clia-st clia-st-pend">/);
  assert.match(html, /id="mmV"/);
  // 벌크가 주소를 다시 쓸 때 (Review 단계 · 필터) ticket= 을 남긴다 — 새로 고쳐도 티켓 줄이 그대로
  assert.match(fs.readFileSync(path.join(ROOT, 'bulk', 'bulk-review.js'), 'utf8'), /const KEEP = \[[^\]]*'ticket'/);
});

// ── 시작: 벌크 업로드 · 하나씩 제작 (2026-12-04) ──
test('start: bulk upload or one by one — one by one opens CLIA with the ticket, progress comes from product approvals (no Excel)', async (t) => {
  const { call } = await setup(t);
  mails(t);
  const ap = require('../approvals');
  const A = {}, edited = new Set(), S = 'oled65g5psa-th';
  t.mock.method(ap, 'status', (s) => A[s] || { status: 'pending' });
  t.mock.method(ap, 'changedAfter', (s) => (edited.has(s) ? 'edited' : null));
  await call('POST', '/api/v1/requests', { as: 'u_mth', body: NEW });
  let r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_eth' });
  assert.deepEqual([r.json.issue.mode, r.json.issue.production], [null, null], 'not chosen yet');
  assert.equal((await call('POST', '/api/v1/requests/CLIA-1/start', { as: 'u_eth', body: { mode: 'excel' } })).status, 400);

  r = await call('POST', '/api/v1/requests/CLIA-1/start', { as: 'u_eth', body: { mode: 'single' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.url, '/clia/?corp=th&ticket=CLIA-1', 'CLIA product list, this corporation, this ticket');
  assert.deepEqual([r.json.issue.status, r.json.issue.mode, r.json.issue.assignee.displayName], ['in_progress', 'single', 'Eddy TH']);
  const modeLog = (i) => i.changelog.flatMap((x) => x.items || []).filter((it) => it.field === 'mode').map((it) => it.to);
  assert.deepEqual(modeLog(r.json.issue), ['single']);
  let p = r.json.issue.production;
  // 제품 2개(CLIA 1 · LG.com 1 — 자동 크롤 꺼짐), 못 찾은 모델은 세지 않는다 · 엑셀 없음
  assert.deepEqual([p.mode, p.status, p.products, p.prepared, p.approved, p.changes, p.pending, p.file], ['single', 'ready', 2, 1, 0, 0, 1, null]);
  assert.deepEqual(p.items, [{ slug: S, state: 'pending' }]);
  assert.deepEqual([r.json.issue.can.submit, r.json.issue.can.download], [true, false]);
  r = await call('POST', '/api/v1/requests/CLIA-1/start', { as: 'u_eth' });
  assert.equal(r.json.url, '/clia/?corp=th&ticket=CLIA-1', 'open again → the mode chosen before');
  assert.deepEqual(modeLog(r.json.issue), ['single'], 'no new log line');

  // 승인 요청 → 승인자: Review (벌크 작업 없이)
  r = await call('POST', '/api/v1/requests/CLIA-1/submit', { as: 'u_eth' });
  assert.equal(r.json.issue.status, 'in_review');
  r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_mth2' });
  assert.equal(r.json.issue.can.review, true);

  // 승인자가 제품에 수정 요청 (approvals.js POST 뒤) → Changes Requested · 다시 요청은 막힌다
  A[S] = { status: 'changes_requested', at: 10 };
  await flow.onApprovals([S], 'u_mth2');
  assert.equal(rs.get('CLIA-1').fields.status, 'changes_requested');
  r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_eth' });
  assert.deepEqual([r.json.issue.production.items[0].state, r.json.issue.production.changes, r.json.issue.can.submit], ['changes', 1, false]);
  // 빌더에서 고쳐 저장하면 고친 것으로 → 다시 승인 요청
  edited.add(S);
  r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_eth' });
  assert.deepEqual([r.json.issue.production.items[0].state, r.json.issue.can.submit], ['pending', true]);
  r = await call('POST', '/api/v1/requests/CLIA-1/submit', { as: 'u_eth' });
  assert.equal(r.json.issue.status, 'in_review');

  // 다른 제품의 승인은 이 티켓을 건드리지 않는다 · 이 제품 승인 → Approved → 엑셀 없이 완료
  await flow.onApprovals(['other-th'], 'u_mth2');
  assert.equal(rs.get('CLIA-1').fields.status, 'in_review');
  A[S] = { status: 'approved', at: 20 };
  await flow.onApprovals([S], 'u_mth2');
  assert.equal(rs.get('CLIA-1').fields.status, 'approved');
  r = await call('GET', '/api/v1/requests/CLIA-1', { as: 'u_mth' });
  assert.deepEqual([r.json.issue.can.done, r.json.issue.can.download], [true, false]);
  r = await call('POST', '/api/v1/requests/CLIA-1/done', { as: 'u_mth' });
  assert.equal(r.json.issue.status, 'done');
});

test('start: no mode sent → bulk upload as before; a ticket already linked to a bulk job reads as bulk', async (t) => {
  const { call } = await setup(t);
  mails(t);
  await call('POST', '/api/v1/requests', { as: 'u_mth', body: NEW });
  let r = await call('POST', '/api/v1/requests/CLIA-1/start', { as: 'u_eth' });
  assert.deepEqual([r.json.url, r.json.issue.mode], ['/bulk/?check=1&channel=shopee&corp=th&ticket=CLIA-1', 'bulk']);
  r = await call('POST', '/api/v1/requests', { as: 'u_mth', body: NEW });
  const t2 = rs.get(r.json.key), j = fakeJob(t);
  flow.link(t2, j, user('u_eth'));
  r = await call('GET', '/api/v1/requests/' + t2.key, { as: 'u_eth' });
  assert.deepEqual([r.json.issue.mode, r.json.issue.production.mode], ['bulk', undefined]);
});

test('screens: start asks bulk upload or one by one (5 languages); CLIA opens the ticket products with hub pieces; Review filters by ticket', () => {
  const html = fs.readFileSync(path.join(ROOT, 'requests', 'index.html'), 'utf8');
  for (const k of ['modes', 'modeQ', 'modeLog']) assert.equal((html.match(new RegExp(`\\b${k}:`, 'g')) || []).length, 5, k);
  assert.match(html, /if\(I\.mode\)return go\(\);/, 'chosen once → straight to that screen');
  assert.match(html, /id="bS">\$\{esc\(D\.modes\.single\)\}<\/button><button class="clia-btn primary" type="button" id="bB">/);
  assert.match(html, /I\.mode==='single'\?withLang\(`\/review\/\?country=\$\{I\.corporation\}&ticket=/);
  const clia = fs.readFileSync(path.join(ROOT, 'clia', 'index.html'), 'utf8');
  for (const L of ['en', 'de', 'th', 'ar']) assert.match(clia, new RegExp(`Object\\.assign\\(I18N\\.${L},\\{'tk\\.view':`), L);
  assert.match(clia, /<div class="bulk-row" id="tkRow" style="display:none"><button class="clia-btn" type="button" id="tkView"><\/button><button class="clia-btn primary" type="button" id="tkSubmit"><\/button><\/div>/);
  assert.match(clia, /if\(curView==='ticket'\)return tkRows\(\);/);
  assert.doesNotMatch(clia, /\.tk[A-Z][a-zA-Z]*\s*\{|#tk[A-Z][a-zA-Z]*\s*\{/, 'no new CSS for the ticket row');
  assert.match(fs.readFileSync(path.join(ROOT, 'clia', 'clia-auth.js'), 'utf8'), /SL_CORPS\.includes\(CORP\) && !TK_KEY\)/);
  assert.match(fs.readFileSync(path.join(ROOT, 'review', 'index.html'), 'utf8'), /filter\(p=>!ts\|\|ts\.has\(p\.slug\)\)/);
  assert.match(fs.readFileSync(path.join(ROOT, 'approvals.js'), 'utf8'), /require\('\.\/requests-flow'\)\.onApprovals\(/);
});
