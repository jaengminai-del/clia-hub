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
