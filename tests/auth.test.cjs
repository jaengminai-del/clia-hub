// 계정 · 역할 · 법인 (2026-12-02, auth/) — 합성 계정 · 임시 폴더만. 실제 메일 없음 (가짜 Resend)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');

process.env.ACCOUNTS = 'on';   // 계정 기능 스위치 (2026-12-03, 기본 off) — 이 파일은 켜진 상태를 본다. 꺼진 상태는 tests/accounts-switch.test.cjs
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-auth-'));
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$)/.test(k)) delete process.env[k];
const store = require('../auth/store');
const roles = require('../auth/roles');
const guard = require('../auth/guard');
const crawler = require('../crawler-routes');
const jobs = require('../bulk-jobs');
const cstore = require('../crawl-store');

// 권한 표 (회의 결정 그대로 — 코드의 표와 따로 적는다)
const CAP_ROLES = {   // 2026-12-09 장혁님 결정: 역할 4개 — 관리자 전부 · 에디터 제작 · 받기 · 매니저 요청 · 승인 · 수정 요청 · 뷰어 보기만. 모든 법인은 관리자만
  read: ['admin', 'manager', 'editor', 'viewer'], crawl: ['admin', 'editor'], build: ['admin', 'editor'],
  'bulk.run': ['admin', 'editor'], 'bulk.view': ['admin', 'manager', 'editor', 'viewer'], 'bulk.download': ['admin', 'editor'],
  'review.read': ['admin', 'manager', 'editor', 'viewer'], 'review.approve': ['admin', 'manager'], 'review.changes': ['admin', 'manager'],
  'review.prepare': ['admin', 'editor'], 'archive.read': ['admin', 'manager', 'editor', 'viewer'], accounts: ['admin'],
  'publish.mark': ['admin', 'editor'], 'request.create': ['admin', 'manager'],   // 뒤 둘은 자리만 (BU 검토 자리 review.bu 는 2026-12-10 없앰 — Group 에 BU 없음)
  user: ['admin', 'manager', 'editor', 'viewer'], public: ['admin', 'manager', 'editor', 'viewer', null], 'admin-only': ['admin'],
};
const ROLE_NAMES = ['admin', 'manager', 'editor', 'viewer'];
// 모든 주소 × 필요한 권한 (서버 코드의 라우트 전부 + 화면 · 파일)
const J = 'aaaaaaaaaaaaaaaa', S = 'www-lg-com-th-oled65c4psa';
const EXPECT = [
  ['GET', '/', 'public'], ['GET', '/api/health', 'public'], ['GET', '/healthz', 'public'], ['GET', '/favicon.ico', 'public'],
  ['GET', '/media/slices/h/s.jpg', 'public'], ['GET', '/media/fullshot/x.jpg', 'public'], ['GET', '/media/exports/h/f.html', 'public'], ['GET', '/media/bundles/i/f', 'public'],
  ['GET', '/media/slices-m/h/f', 'public'], ['GET', '/media/slices-p/h/f', 'public'], ['GET', '/media/slices-t/h/f', 'public'], ['GET', '/media/slices-early/i', 'public'], ['GET', '/media/frames/v/f', 'public'],
  ['GET', '/bulk/s/tok', 'public'], ['GET', '/api/v1/share/tok', 'public'], ['POST', '/api/v1/share/tok/check', 'public'], ['GET', '/api/v1/share/tok/events', 'public'], ['GET', '/api/v1/share/tok/lg', 'public'], ['GET', '/api/v1/share/tok/compare/x', 'public'],
  // /api/v1/auth/* 는 로그인 없이 (실제 처리는 아래 가입 · 로그인 테스트)
  ['GET', '/clia/', 'public'], ['GET', '/clia/index.html', 'public'], ['GET', '/review/', 'public'], ['GET', '/auth/', 'public'], ['GET', '/shared/clia-ui.css', 'public'], ['GET', '/bulk/bulk-check.js', 'public'], ['GET', '/css/fonts.css', 'public'],
  ['GET', '/bulk/', 'bulk.view'], ['GET', '/archive/', 'archive.read'], ['GET', '/admin/accounts/', 'accounts'], ['GET', '/accounts/', 'public'], ['GET', '/admin/products/', 'accounts'], ['GET', '/api/v1/admin/imports', 'accounts'], ['POST', '/api/v1/admin/imports/preview', 'accounts'], ['GET', '/guide/', 'user'],
  ['GET', '/shopee-lazada-pdp/', 'read'], ['GET', '/ebay-listing/index.html', 'read'], ['GET', '/amazon-aplus/', 'read'],
  ['GET', '/server.js', 'admin-only'], ['GET', '/media-cache/bulk/jobs/x.json', 'admin-only'], ['GET', '/docs/x.md', 'admin-only'], ['GET', '/package.json', 'admin-only'],
  ['GET', '/api/v1/accounts', 'accounts'], ['POST', '/api/v1/accounts', 'accounts'], ['POST', '/api/v1/accounts/u_1/approve', 'accounts'],
  ['GET', '/api/v1/bulk/config', 'user'], ['GET', '/api/v1/bulk/classify', 'bulk.run'], ['GET', '/api/v1/bulk/estimate', 'bulk.run'], ['GET', '/api/v1/bulk/match-sku', 'bulk.run'],
  ['POST', '/api/v1/bulk/upload', 'bulk.run'], ['GET', '/api/v1/bulk/upload/u1', 'bulk.run'], ['POST', '/api/v1/bulk/analyze', 'bulk.run'], ['POST', '/api/v1/bulk/build', 'bulk.run'],
  ['GET', `/api/v1/bulk/jobs/${J}`, 'bulk.view'], ['GET', `/api/v1/bulk/jobs/${J}/cell`, 'bulk.view'], ['GET', `/api/v1/bulk/jobs/${J}/lg`, 'bulk.view'], ['GET', `/api/v1/bulk/jobs/${J}/file`, 'bulk.download'],
  ['POST', `/api/v1/bulk/jobs/${J}/cancel`, 'bulk.run'], ['POST', `/api/v1/bulk/jobs/${J}/notify`, 'bulk.run'],
  ['POST', `/api/v1/bulk/jobs/${J}/check`, 'review.approve', { action: 'ok' }], ['POST', `/api/v1/bulk/jobs/${J}/check`, 'review.changes', { action: 'changes' }],
  ['POST', `/api/v1/bulk/jobs/${J}/check`, 'review.approve', { action: 'remove' }], ['POST', `/api/v1/bulk/jobs/${J}/check`, 'review.approve', { action: 'undo' }], ['POST', `/api/v1/bulk/jobs/${J}/check`, 'bulk.run', { action: 'retry' }],
  ['POST', `/api/v1/bulk/jobs/${J}/share`, 'bulk.run'], ['DELETE', `/api/v1/bulk/jobs/${J}/share`, 'bulk.run'], ['POST', `/api/v1/bulk/jobs/${J}/share/mail`, 'bulk.run'],
  ['GET', '/api/v1/review/list?country=th', 'review.read'], ['GET', `/api/v1/review/item/${S}`, 'review.read'], ['GET', `/api/v1/review/item/${S}/align-debug`, 'review.read'],
  ['POST', `/api/v1/review/item/${S}/prepare`, 'review.prepare'], ['POST', `/api/v1/review/item/${S}/crop`, 'review.prepare'],
  ['GET', `/api/v1/review-events?job=${J}`, 'review.read'], ['GET', `/api/v1/approvals?slugs=${S}`, 'review.read'], ['POST', '/api/v1/approvals', 'review.approve', { slugs: [S] }], ['POST', `/api/v1/approvals/${S}`, 'review.approve'],
  ['GET', '/api/v1/archive/list?country=th', 'archive.read'], ['GET', '/api/v1/archive/summary?country=th', 'archive.read'], ['GET', `/api/v1/archive/batch/${J}/original`, 'archive.read'],
  ['GET', '/api/v1/archive/item?country=th', 'archive.read'], ['GET', '/api/v1/archive/item/original?country=th', 'archive.read'], ['GET', '/api/v1/archive/img/k', 'archive.read'],
  ['GET', '/api/v1/products', 'read'], ['GET', '/api/v1/products-trash', 'read'], ['GET', `/api/v1/products/${S}`, 'read'], ['DELETE', `/api/v1/products/${S}`, 'crawl'],
  ['POST', '/api/v1/products-trash/restore', 'crawl'], ['POST', `/api/v1/products/${S}/geo`, 'build'], ['POST', '/api/v1/crawl', 'crawl', { url: 'https://www.lg.com/th/tvs/x/' }],
  ['GET', '/api/v1/jobs/j1', 'read'], ['GET', '/api/v1/jobs/j1/stream', 'read'], ['GET', '/api/v1/jobs/j1/ebay-html', 'read'],
  ...['/api/v1/content-html', '/api/v1/ebay-html', '/api/v1/listing', '/api/v1/listing-template', '/api/v1/listing-templates', '/api/v1/listing/index', '/api/v1/listing/draft', '/api/v1/listing/shopee', '/api/v1/listing/text',
    '/api/v1/amazon-features', '/api/v1/product-videos', '/api/v1/video', '/api/v1/video-frames', '/api/v1/img-cache', '/api/v1/img-thumb', '/api/v1/image-crop', '/api/v1/edits', '/api/v1/edits/list',
    '/api/v1/bundle/b1', '/api/v1/fullshot', '/api/pcg-vision/progress', '/api/proxy-image', '/api/v1/lg-fetch'].map((p) => ['GET', p, 'read']),
  ...['/api/v1/amazon-features', '/api/v1/amazon-images', '/api/v1/amazon-modules', '/api/v1/amazon-stack', '/api/v1/listing', '/api/v1/listing/delete', '/api/v1/listing/pin', '/api/v1/listing-template',
    '/api/v1/edits/keep', '/api/v1/video-frame', '/api/v1/bundle', '/api/v1/export-file', '/api/v1/fullshot', '/api/v1/pdp-summary', '/api/v1/slice-html',
    '/api/analyze', '/api/ebay-analyze', '/api/ebay-clone', '/api/ebay-generate', '/api/pcg', '/api/pcg-vision'].map((p) => ['POST', p, 'build']),
  ['PUT', '/api/v1/edits', 'build'], ['DELETE', '/api/v1/edits', 'build'],
  ['GET', '/api/v1/not-in-the-table', 'admin-only'], ['POST', '/api/v1/not-in-the-table', 'admin-only'],
];

async function app(t, mode = 'on') {
  const old = process.env.AUTH_MODE; process.env.AUTH_MODE = mode;
  t.after(() => { if (old === undefined) delete process.env.AUTH_MODE; else process.env.AUTH_MODE = old; });
  const a = express();
  a.use(express.json());
  a.use(guard.middleware);
  a.use(require('../auth/routes').router);
  a.use(require('../admin-routes').router);   // 어드민 (예전 /accounts/ 주소 → /admin/accounts/)
  a.use((req, res) => res.json({ ok: true, authCorps: req.authCorps === undefined ? 'unset' : req.authCorps }));
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, p, { body, sid, headers = {} } = {}) => {
    const r = await fetch(base + p, { method, redirect: 'manual', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(sid ? { Cookie: `${guard.COOKIE}=${sid}` } : {}), Accept: p.startsWith('/api') ? 'application/json' : 'text/html', ...headers }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: r.status, json, text, headers: r.headers };
  };
  return { call, base };
}
async function fresh(t) {
  store._reset();
  fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.mkdirSync(process.env.AUTH_DIR, { recursive: true });
  t.mock.method(cstore, 'putBuffer', async () => {}); t.mock.method(cstore, 'getBuffer', async () => null);
  await store.load();
}
// 역할마다 계정 하나 (th 담당) + 세션
async function people(t) {
  const env = process.env.AUTH_ADMIN_EMAILS; process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com';
  t.after(() => { if (env === undefined) delete process.env.AUTH_ADMIN_EMAILS; else process.env.AUTH_ADMIN_EMAILS = env; });
  const boss = (await store.signup({ email: 'boss@lge.com', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ' })).account;
  const sid = { admin: store.newSession(boss.id) };
  for (const r of [...ROLE_NAMES.filter((x) => x !== 'admin'), 'manager2']) {   // manager2 = 다른 매니저 (본인 승인 금지 — 다른 매니저가 승인)
    const a = (await store.signup({ email: `${r}@lge.com`, firstName: r, lastName: 'Test', password: 'correct horse 1', corporation: 'th', team: 'TH OBS' })).account;
    assert.equal(a.status, 'pending');
    assert.ok((await store.change(boss.id, a.id, 'approve', { role: r.replace(/\d$/, ''), corps: ['th'] })).account);
    sid[r] = store.newSession(a.id);
  }
  const p = (await store.signup({ email: 'pending@lge.com', firstName: 'Wait', lastName: 'Test', password: 'correct horse 1', corporation: 'th', team: 'TH OBS' })).account;
  sid.pending = store.newSession(p.id);
  return { sid, boss };
}
function mockData(t) {
  t.mock.method(jobs, 'getJob', async (id) => (id === J ? { id: J, country: 'th', items: [] } : id === 'bbbbbbbbbbbbbbbb' ? { id, country: 'sg', items: [] } : null));
  t.mock.method(crawler, 'productSummary', (slug) => (/-th-/.test(slug) ? { slug, country: 'th', url: 'https://www.lg.com/th/x/' } : /-sg-/.test(slug) ? { slug, country: 'sg', url: 'https://www.lg.com/sg/x/' } : null));
}

test('access · role × address table: every route and page, every role, anonymous and pending (AUTH_MODE=on)', async (t) => {
  await fresh(t); mockData(t);
  const { sid } = await people(t);
  const { call } = await app(t, 'on');
  let n = 0;
  for (const [m, p, cap, body] of EXPECT) {
    assert.ok(CAP_ROLES[cap], cap);
    for (const who of [...ROLE_NAMES, null]) {
      const r = await call(m, p, { body: body || (m !== 'GET' && m !== 'DELETE' ? {} : undefined), sid: who ? sid[who] : undefined });
      const ok = CAP_ROLES[cap].includes(who);
      const passed = ![401, 403, 302].includes(r.status);   // 막히지 않음 (계정 API 처럼 진짜 처리가 붙은 주소는 그 답 — 400 · 404 도 '통과')
      assert.equal(passed, ok, `${who || 'anonymous'} ${m} ${p} (${cap}) → ${r.status} ${r.text.slice(0, 80)}`);
      if (!ok) {
        if (p.startsWith('/api')) assert.equal(r.status, who ? 403 : 401, `${who} ${m} ${p}`);
        else if (m === 'GET') assert.equal(r.status, 302, `${who} ${p}`);
      }
      n++;
    }
    if (cap !== 'public') {   // 승인 대기 계정은 아무것도 못 한다
      const r = await call(m, p, { body: body || (m !== 'GET' && m !== 'DELETE' ? {} : undefined), sid: sid.pending });
      assert.ok(r.status === 403 || r.status === 302, `pending ${m} ${p} → ${r.status}`);
    }
  }
  assert.ok(n > 500, 'all routes × roles ran: ' + n);
  // 화면: 로그인 전 → 허브 로그인 (가려던 곳), 권한 없음 → 권한 없음 화면
  let r = await call('GET', '/bulk/?job=x');
  assert.equal(r.headers.get('location'), '/clia/?next=' + encodeURIComponent('/bulk/?job=x'));
  r = await call('GET', '/admin/accounts/', { sid: sid.editor });
  assert.equal(r.headers.get('location'), '/auth/?denied=forbidden&from=%2Fadmin%2Faccounts%2F');
});

test('every route registered in the server code is in the table (no route left open by accident)', () => {
  const root = path.join(__dirname, '..');
  const files = fs.readdirSync(root).filter((f) => f.endsWith('.js'));
  const found = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    for (const m of src.matchAll(/(?:app|router)\.(get|post|put|delete|patch)\(\s*['`]([^'`]+)['`]/g)) found.push([m[1].toUpperCase(), m[2], f]);
  }
  assert.ok(found.length > 90, 'routes found: ' + found.length);
  const missing = [];
  for (const [m, p, f] of found) {
    const sample = p.replace(/:(\w+)/g, (_, k) => (k === 'job' ? J : k === 'slug' ? S : 'x'));
    const hit = roles.match(m, sample);
    if (!hit && !(m === 'GET' && roles.pageCap(sample) !== 'admin-only')) missing.push(`${m} ${p} (${f})`);
    if (hit) assert.ok(typeof hit.cap === 'function' || CAP_ROLES[hit.cap], `${m} ${p} → unknown cap ${hit.cap}`);
  }
  assert.deepEqual(missing, []);
  // 표의 역할 권한 = 회의 결정 (위 CAP_ROLES)
  for (const cap of roles.CAPS) assert.deepEqual(ROLE_NAMES.filter((r) => roles.can(r, cap)), CAP_ROLES[cap], cap);
  assert.deepEqual(ROLE_NAMES.filter((r) => roles.allCorps(r)), ['admin']);
  // 역할 이름: 꼬리말 없이 (예전 'Viewer (LGE HQ)' · 'Member · Manager' → 'Viewer' · 'Manager'), 다섯 언어
  assert.deepEqual(['admin', 'editor', 'manager', 'viewer'].map((r) => roles.roleText(r, 'en')), ['Admin', 'Editor', 'Manager', 'Viewer']);
  assert.equal(roles.roleText('manager', 'ko'), '매니저');
  for (const L of ['en', 'ko', 'th', 'de', 'ar']) {
    for (const r of ROLE_NAMES) assert.ok(roles.ROLE_LABEL[L][r] && !/[()·]/.test(roles.ROLE_LABEL[L][r]), L + ' ' + r);
    for (const o of roles.ORG_TYPES) assert.ok(roles.ORG_LABEL[L][o], L + ' org ' + o);
  }
  assert.deepEqual(roles.ORG_TYPES, ['hsad', 'hsadth', 'corp', 'hq', 'publisher', 'agency']);
  // 소속은 권한을 바꾸지 않는다 — 예외 없음 (2026-12-10: Group BU · BU 검토 자리 review.bu · ORG_CAPS 없앰)
  for (const r of ROLE_NAMES) for (const o of [...roles.ORG_TYPES, 'bu', '']) for (const cap of roles.CAPS) assert.equal(roles.can(r, cap, o), roles.can(r, cap), `${r}/${o} ${cap}`);
  assert.ok(!roles.CAPS.includes('review.bu') && !('ORG_CAPS' in roles), 'no BU review placeholder');
  assert.equal(roles.orgOf('bu'), '', 'bu is not a group (no fallback)');
  for (const r of ROLE_NAMES) assert.deepEqual(roles.capsOf(r, 'bu'), roles.capsOf(r), r);
  // 예전 이름 → 지금 역할
  assert.deepEqual(['operator', 'approver', 'channel', 'viewer', 'admin'].map((r) => roles.roleOf(r)), ['editor', 'manager', 'editor', 'viewer', 'admin']);
});

test('corporation scope: jobs, products, review list, crawl URL, approvals; lists are filtered; only admins see everything', async (t) => {
  await fresh(t); mockData(t);
  const { sid } = await people(t);
  const { call } = await app(t, 'on');
  const SG = 'bbbbbbbbbbbbbbbb';
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${J}`, { sid: sid.editor })).status, 200);
  let r = await call('GET', `/api/v1/bulk/jobs/${SG}`, { sid: sid.editor });
  assert.equal(r.status, 403); assert.equal(r.json.code, 'corp_forbidden'); assert.deepEqual(r.json.corps, ['sg']);
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${SG}/file`, { sid: sid.editor })).status, 403);
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${SG}`, { sid: sid.viewer })).status, 403, 'viewer: only its corporations (2026-12-03)');
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${J}`, { sid: sid.viewer })).status, 200);
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${SG}/file`, { sid: sid.viewer })).status, 403);
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${SG}`, { sid: sid.admin })).status, 200);
  assert.equal((await call('POST', `/api/v1/bulk/jobs/${SG}/check`, { sid: sid.editor, body: { action: 'ok' } })).status, 403);
  assert.equal((await call('POST', `/api/v1/bulk/jobs/${SG}/check`, { sid: sid.manager, body: { action: 'ok' } })).status, 403, 'managers approve only in their own corporations');
  assert.equal((await call('POST', `/api/v1/bulk/jobs/${J}/check`, { sid: sid.manager, body: { action: 'ok' } })).status, 200, 'manager approves in its own corporation');
  assert.equal((await call('POST', `/api/v1/bulk/jobs/${J}/check`, { sid: sid.editor, body: { action: 'ok' } })).status, 403, 'editors cannot approve');
  assert.equal((await call('POST', `/api/v1/bulk/jobs/${J}/check`, { sid: sid.viewer, body: { action: 'ok' } })).status, 403, 'viewer cannot approve');
  assert.equal((await call('GET', '/api/v1/review/list?country=sg', { sid: sid.editor })).status, 403);
  r = await call('GET', '/api/v1/review/list', { sid: sid.editor });
  assert.equal(r.status, 403); assert.equal(r.json.code, 'corp_required');
  assert.equal((await call('GET', '/api/v1/review/list', { sid: sid.viewer })).json.code, 'corp_required');
  assert.equal((await call('GET', '/api/v1/review/list?country=th', { sid: sid.viewer })).status, 200);
  assert.equal((await call('GET', '/api/v1/review/list', { sid: sid.admin })).status, 200, 'only admins see every corporation');
  assert.equal((await call('GET', '/api/v1/review/item/www-lg-com-sg-x', { sid: sid.editor })).status, 403);
  assert.equal((await call('POST', '/api/v1/crawl', { sid: sid.editor, body: { url: 'https://www.lg.com/sg/tvs/x/' } })).status, 403);
  assert.equal((await call('POST', '/api/v1/crawl', { sid: sid.editor, body: { url: 'https://www.lg.com/th/tvs/x/' } })).status, 200);
  assert.equal((await call('POST', '/api/v1/approvals', { sid: sid.manager, body: { slugs: ['www-lg-com-th-a', 'www-lg-com-sg-b'], state: 'approved' } })).status, 403);
  assert.equal((await call('POST', '/api/v1/approvals', { sid: sid.manager, body: { slugs: ['www-lg-com-th-a'], state: 'approved' } })).status, 200, 'list approval in its own corporation');
  assert.equal((await call('GET', '/api/v1/archive/list?country=sg', { sid: sid.editor })).status, 403);
  assert.equal((await call('GET', `/api/v1/review-events?job=${SG}`, { sid: sid.editor })).status, 403);
  // 목록: 담당 법인만 (라우트가 req.authCorps 로 거른다)
  assert.deepEqual((await call('GET', '/api/v1/products', { sid: sid.editor })).json.authCorps, ['th']);
  assert.deepEqual((await call('GET', '/api/v1/products', { sid: sid.viewer })).json.authCorps, ['th']);
  assert.equal((await call('GET', '/api/v1/products', { sid: sid.admin })).json.authCorps, null);
});

test('AUTH_MODE: off changes nothing, soft only records what would be blocked, on blocks; services and the server itself', async (t) => {
  await fresh(t); mockData(t);
  const { sid } = await people(t);
  const off = await app(t, 'off');
  assert.equal((await off.call('POST', '/api/v1/crawl', { body: { url: 'https://www.lg.com/sg/x/' } })).status, 200, 'off: anonymous like today');
  assert.equal((await off.call('GET', '/server.js')).json.ok, true, 'off: the guard lets it through — static files then return 404 for it (tests/static-exposure.test.cjs runs the real server)');
  // 계정 관리 화면은 off 에서도 활성 관리자만: 로그인 전 → 허브 로그인 (가려던 곳) · 관리자가 아니면 → 권한 없음 · 승인 대기 → 막힘
  // 예전 주소 (2026-12-03): 새 주소로 보내기만 — 새 주소가 다시 검사한다
  for (const [pg, to] of [['/accounts/', '/admin/accounts/'], ['/accounts', '/admin/accounts/'], ['/accounts/?st=pending&lang=ko', '/admin/accounts/?st=pending&lang=ko'], ['/accounts/mails.html?lang=ko', '/admin/accounts/mails.html?lang=ko']]) {
    for (const who of [null, 'editor', 'admin']) {
      const a = await off.call('GET', pg, who && sid[who] ? { sid: sid[who] } : {});
      assert.equal(a.headers.get('location'), to, `old address ${pg} (${who || 'anonymous'})`);
    }
  }
  assert.equal((await off.call('GET', '/admin/?lang=th', { sid: sid.admin })).headers.get('location'), '/admin/accounts/?lang=th', '/admin/ → accounts (admin)');
  assert.equal((await off.call('GET', '/admin/')).headers.get('location'), '/clia/?next=%2Fadmin%2F', '/admin/: sign in first');
  for (const pg of ['/admin/accounts/', '/admin/accounts', '/admin/accounts/mails.html?lang=ko']) {
    const a = await off.call('GET', pg);
    assert.equal(a.status, 302, `off anonymous ${pg}`);
    assert.equal(a.headers.get('location'), '/clia/?next=' + encodeURIComponent(pg));
  }
  for (const who of ['editor', 'viewer'].filter((x) => sid[x])) {
    const a = await off.call('GET', '/admin/accounts/', { sid: sid[who] });
    assert.equal(a.headers.get('location'), '/auth/?denied=forbidden&from=%2Fadmin%2Faccounts%2F', `off ${who}`);
  }
  assert.equal((await off.call('GET', '/admin/accounts/', { sid: sid.pending })).status, 302, 'off pending');
  assert.equal((await off.call('GET', '/admin/accounts/', { sid: sid.admin })).status, 200, 'off admin');
  assert.equal((await off.call('GET', '/admin/accounts/', { headers: { Accept: 'application/json' } })).status, 401, 'not html → JSON 401');
  assert.equal((await off.call('GET', '/auth/')).status, 200, 'sign-in pages stay open');
  process.env.AUTH_MODE = 'soft'; guard._blocked.clear();
  const warn = t.mock.method(console, 'warn', () => {});
  let r = await off.call('GET', '/api/v1/accounts');
  assert.equal(r.status, 401, 'account APIs always check the admin, in every mode');
  r = await off.call('POST', '/api/v1/crawl', { body: { url: 'https://www.lg.com/sg/x/' }, sid: sid.viewer });
  assert.equal(r.status, 200, 'soft: not blocked');
  assert.equal((await off.call('GET', '/admin/accounts/', { sid: sid.viewer })).status, 302, 'soft: the accounts page is still blocked');
  assert.equal(guard._blocked.get('POST /api/v1/crawl forbidden'), 1);
  assert.ok(warn.mock.calls.some((c) => /would-block 403 forbidden POST \/api\/v1\/crawl/.test(c.arguments[0])));
  process.env.AUTH_MODE = 'on';
  assert.equal((await off.call('POST', '/api/v1/crawl', { body: { url: 'https://www.lg.com/th/x/' } })).status, 401);
  // 서버 자기 호출 (시작할 때 만든 값) = system · API 토큰 = editor (설정으로 바꿀 수 있다 · 승인은 admin 토큰만) · 틀린 값은 그냥 익명
  assert.equal((await off.call('GET', '/api/v1/accounts/x/events', { headers: guard.internalHeaders() })).status, 401, 'account APIs need a person');
  assert.equal((await off.call('POST', '/api/v1/crawl', { body: { url: 'https://www.lg.com/sg/x/' }, headers: guard.internalHeaders() })).status, 200);
  assert.equal((await off.call('POST', '/api/v1/crawl', { body: { url: 'https://www.lg.com/sg/x/' }, headers: { 'x-clia-internal': 'nope' } })).status, 401);
  const env = { a: process.env.CLIA_API_TOKEN, e: process.env.EXPORT_TOKEN, r: process.env.AUTH_API_TOKEN_ROLE };
  t.after(() => { for (const [k, v] of [['CLIA_API_TOKEN', env.a], ['EXPORT_TOKEN', env.e], ['AUTH_API_TOKEN_ROLE', env.r]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  process.env.CLIA_API_TOKEN = 'test-api-token-placeholder'; process.env.EXPORT_TOKEN = 'test-export-token-placeholder'; delete process.env.AUTH_API_TOKEN_ROLE;
  const bearer = { authorization: 'Bearer test-api-token-placeholder' };
  assert.equal((await off.call('POST', '/api/v1/crawl', { body: { url: 'https://www.lg.com/sg/x/' }, headers: bearer })).status, 200);
  assert.equal((await off.call('POST', `/api/v1/bulk/jobs/${J}/check`, { body: { action: 'ok' }, headers: bearer })).status, 403, 'an API token does not approve (approvals are by a person) unless AUTH_API_TOKEN_ROLE=admin');
  for (const r of ['manager', 'approver']) {   // 매니저 토큰도 승인 못 한다 (예전 이름 approver → manager)
    process.env.AUTH_API_TOKEN_ROLE = r;
    assert.equal((await off.call('POST', `/api/v1/bulk/jobs/${J}/check`, { body: { action: 'ok' }, headers: bearer })).status, 403, r + ' token does not approve');
  }
  process.env.AUTH_API_TOKEN_ROLE = 'admin';
  assert.equal((await off.call('POST', `/api/v1/bulk/jobs/${J}/check`, { body: { action: 'ok' }, headers: bearer })).status, 200, 'admin token approves');
  delete process.env.AUTH_API_TOKEN_ROLE;
  assert.equal((await off.call('GET', '/api/v1/products', { headers: { 'x-export-token': 'test-export-token-placeholder' } })).status, 200, 'th-batch (EXPORT_TOKEN)');
  process.env.AUTH_API_TOKEN_ROLE = 'viewer';
  assert.equal((await off.call('POST', '/api/v1/crawl', { body: { url: 'https://www.lg.com/th/x/' }, headers: bearer })).status, 403);
  // 다른 사이트에서 온 쓰기 요청은 쿠키를 보지 않는다
  assert.equal((await off.call('POST', '/api/v1/crawl', { body: { url: 'https://www.lg.com/th/x/' }, sid: sid.editor, headers: { Origin: 'https://evil.example' } })).status, 401);
});

test('sign-up, login, pending, lockout, sessions, password change, reset links (one-time, expiry), admin changes and last admin; fake Resend', async (t) => {
  await fresh(t);
  const sent = [];
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  global.fetch = async (u, o) => { if (String(u) === 'https://api.resend.com/emails') { sent.push(JSON.parse(o.body)); return new Response('{"id":"fake"}'); } return realFetch(u, o); };
  const envs = ['RESEND_API_KEY', 'CLIA_MAIL_FROM', 'AUTH_ADMIN_EMAILS', 'AUTH_SIGNUP_CODE'], old = Object.fromEntries(envs.map((k) => [k, process.env[k]]));
  t.after(() => { for (const k of envs) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
  process.env.RESEND_API_KEY = 'test-placeholder'; process.env.CLIA_MAIL_FROM = 'clia@example.test'; process.env.AUTH_ADMIN_EMAILS = 'Boss@LGE.com'; process.env.AUTH_SIGNUP_CODE = '1';   // 가입 코드를 켠 때 (2026-12-11 부터 기본 꺼짐)
  const { call } = await app(t, 'on');
  const sidOf = (r) => (/clia_sid=([^;]+)/.exec(r.headers.get('set-cookie') || '') || [])[1];
  // 가입: 메일 인증 코드 (가짜 Resend) · 확인 비밀번호 · 길이 · 팀 · 역할 · 중복 · 첫 관리자
  const codeOf = () => /: (\d{6})/.exec(sent.at(-1).text)[1];
  const SU = { firstName: 'Mina', lastName: 'Lee', team: 'TH OBS', corporation: 'th' };
  assert.equal((await call('POST', '/api/v1/auth/signup', { body: { ...SU, email: 'mina@lge.com', password: 'long enough 1', password2: 'long enough 1' } })).json.code, 'code_required');
  let r = await call('POST', '/api/v1/auth/signup/code', { body: { email: 'Mina@LGE.com', lang: 'ko' } });
  assert.equal(r.status, 200); assert.equal(sent.length, 1); assert.deepEqual(sent[0].to, ['mina@lge.com']); assert.equal(sent[0].subject, 'CLIA 메일 인증 코드');
  assert.equal((await call('POST', '/api/v1/auth/signup/code', { body: { email: 'mina@lge.com' } })).json.code, 'code_wait', 'one code a minute');
  const code = codeOf();
  assert.ok(!fs.readFileSync(path.join(process.env.AUTH_DIR, 'tokens.json'), 'utf8').includes(code), 'only the hash is stored');
  assert.equal((await call('POST', '/api/v1/auth/signup', { body: { ...SU, email: 'mina@lge.com', code, password: 'short', password2: 'short' } })).json.code, 'password_short');
  assert.equal((await call('POST', '/api/v1/auth/signup', { body: { ...SU, email: 'mina@lge.com', code, password: 'long enough 1', password2: 'long enough 2' } })).json.code, 'password_mismatch');
  assert.equal((await call('POST', '/api/v1/auth/signup', { body: { ...SU, team: ' ', email: 'mina@lge.com', code, password: 'long enough 1', password2: 'long enough 1' } })).json.code, 'team_required');
  assert.equal((await call('POST', '/api/v1/auth/signup', { body: { ...SU, lastName: '', email: 'mina@lge.com', code, password: 'long enough 1', password2: 'long enough 1' } })).json.code, 'last_name_required');
  assert.equal((await call('POST', '/api/v1/auth/signup', { body: { ...SU, corporation: 'other', email: 'mina@lge.com', code, password: 'long enough 1', password2: 'long enough 1' } })).json.code, 'company_required');
  assert.equal((await call('POST', '/api/v1/auth/signup', { body: { ...SU, corporation: 'nowhere', email: 'mina@lge.com', code, password: 'long enough 1', password2: 'long enough 1' } })).json.code, 'corp_required');
  for (let i = 0; i < 4; i++) assert.equal((await call('POST', '/api/v1/auth/signup', { body: { ...SU, email: 'mina@lge.com', code: code === '000000' ? '111111' : '000000', password: 'long enough 1', password2: 'long enough 1' } })).json.code, 'code_invalid');
  r = await call('POST', '/api/v1/auth/signup', { body: { ...SU, email: 'Mina@LGE.com', code, password: 'long enough 1', password2: 'long enough 1' } });
  assert.equal(r.status, 200); assert.equal(r.json.user.status, 'pending'); assert.equal(r.json.user.role, null);
  const cookie = r.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Lax/); assert.doesNotMatch(cookie, /Secure/, 'plain http test server');
  const minaSid = sidOf(r);
  assert.deepEqual([r.json.user.name, r.json.user.firstName, r.json.user.lastName, r.json.user.team, r.json.user.corporation, r.json.user.role], ['Mina Lee', 'Mina', 'Lee', 'TH OBS', 'th', null], 'no role at sign-up — the admin sets it');
  assert.equal((await call('POST', '/api/v1/auth/signup', { body: { ...SU, email: 'mina@lge.com', code, password: 'long enough 1', password2: 'long enough 1' } })).json.code, 'code_required', 'a code works once');
  assert.equal((await call('POST', '/api/v1/auth/signup/code', { body: { email: 'mina@lge.com' } })).status, 409, 'registered email');
  // 틀린 코드 5번 → 새 코드 · 10분 뒤 만료
  await call('POST', '/api/v1/auth/signup/code', { body: { email: 'try@lge.com' } });
  for (let i = 0; i < 5; i++) await call('POST', '/api/v1/auth/signup', { body: { ...SU, email: 'try@lge.com', code: 'xxxxxx', password: 'long enough 1', password2: 'long enough 1' } });
  assert.equal((await call('POST', '/api/v1/auth/signup', { body: { ...SU, email: 'try@lge.com', code: codeOf(), password: 'long enough 1', password2: 'long enough 1' } })).json.code, 'code_tries');
  await call('POST', '/api/v1/auth/signup/code', { body: { email: 'late@lge.com' } });
  { const realNow = Date.now; Date.now = () => realNow() + 11 * 60 * 1000;
    try { assert.equal((await call('POST', '/api/v1/auth/signup', { body: { ...SU, email: 'late@lge.com', code: codeOf(), password: 'long enough 1', password2: 'long enough 1' } })).json.code, 'code_expired'); } finally { Date.now = realNow; } }
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: minaSid })).json.user.status, 'pending');
  assert.equal((await call('GET', '/api/v1/products', { sid: minaSid })).json.code, 'pending', 'pending: nothing works');
  await call('POST', '/api/v1/auth/signup/code', { body: { email: 'boss@lge.com' } });
  r = await call('POST', '/api/v1/auth/signup', { body: { ...SU, firstName: 'Boss', corporation: 'other', company: 'Studio One', team: 'Production', email: 'boss@lge.com', code: codeOf(), password: 'boss password 1', password2: 'boss password 1' } });
  assert.equal(r.json.user.status, 'active'); assert.equal(r.json.user.role, 'admin');
  const bossSid = sidOf(r), boss = store.byEmail('boss@lge.com'), mina = store.byEmail('mina@lge.com');
  // 저장된 것: 평문 비밀번호 · 세션 토큰 없음 (해시만)
  const disk = fs.readFileSync(path.join(process.env.AUTH_DIR, 'accounts.json'), 'utf8') + fs.readFileSync(path.join(process.env.AUTH_DIR, 'sessions.json'), 'utf8') + fs.readFileSync(path.join(process.env.AUTH_DIR, 'tokens.json'), 'utf8');
  assert.ok(!disk.includes('long enough 1') && !disk.includes('boss password 1') && !disk.includes(minaSid) && !disk.includes(bossSid));
  assert.equal(mina.pw.alg, 'scrypt'); assert.ok(mina.pw.salt !== boss.pw.salt);
  // 관리자: 목록 · 승인 대기 수 · 승인(역할 · 법인)
  r = await call('GET', '/api/v1/accounts?status=pending', { sid: bossSid });
  assert.equal(r.json.pending, 1); assert.deepEqual(r.json.accounts.map((a) => a.email), ['mina@lge.com']);
  assert.equal(JSON.stringify(r.json).includes('"pw"'), false, 'no password data in the admin view');
  assert.equal((await call('GET', '/api/v1/accounts', { sid: minaSid })).status, 403);
  assert.equal((await call('POST', `/api/v1/accounts/${mina.id}/approve`, { sid: bossSid, body: { role: 'editor', corps: [] } })).json.code, 'corp_required');
  assert.equal((await call('POST', `/api/v1/accounts/${mina.id}/approve`, { sid: bossSid, body: { role: 'superuser', corps: ['th'] } })).json.code, 'bad_role', 'unknown role names are refused (old names map: operator → editor …)');
  r = await call('POST', `/api/v1/accounts/${mina.id}/approve`, { sid: bossSid, body: { role: 'editor', corps: ['th', 'sg', 'xx'] } });
  assert.deepEqual([r.json.account.role, r.json.account.corps, r.json.account.status, r.json.pending], ['editor', ['th', 'sg'], 'active', 0]);
  assert.equal((await call('GET', '/api/v1/review/list?country=sg', { sid: minaSid })).status, 200, 'same session works after approval');
  // 로그인: 틀린 비밀번호와 없는 메일은 같은 답 · 5번 틀리면 15분 잠금 (맞는 비밀번호도)
  assert.equal((await call('POST', '/api/v1/auth/login', { body: { email: 'nobody@lge.com', password: 'whatever 123' } })).json.code, 'bad_login');
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/v1/auth/login', { body: { email: 'mina@lge.com', password: 'wrong password' } })).json.code, 'bad_login');
  r = await call('POST', '/api/v1/auth/login', { body: { email: 'mina@lge.com', password: 'long enough 1' } });
  assert.equal(r.status, 429); assert.equal(r.json.code, 'locked');
  store.byEmail('mina@lge.com').lockUntil = Date.now() - 1;
  r = await call('POST', '/api/v1/auth/login', { body: { email: 'MINA@lge.com', password: 'long enough 1' } });
  assert.equal(r.status, 200); assert.ok(store.byEmail('mina@lge.com').lastLoginAt > 0);
  const mina2 = sidOf(r);
  // 본인 비밀번호 변경: 지금 비밀번호 + 본인 메일로 받은 코드 (2026-12-02) → 다른 세션은 끝
  assert.equal((await call('POST', '/api/v1/auth/password', { sid: mina2, body: { current: 'nope nope nope', next: 'new password 22' } })).json.code, 'bad_password');
  assert.equal((await call('POST', '/api/v1/auth/password', { sid: mina2, body: { current: 'long enough 1', next: 'new password 22' } })).json.code, 'code_required', 'a code from the email is needed');
  assert.equal((await call('POST', '/api/v1/auth/password/code', { body: { lang: 'en' } })).status, 401, 'only when signed in');
  r = await call('POST', '/api/v1/auth/password/code', { sid: mina2, body: { lang: 'en' } });
  assert.equal(r.status, 200); assert.deepEqual(sent.at(-1).to, ['mina@lge.com'], 'to the signed-in person, never to an address in the request');
  assert.equal(sent.at(-1).subject, 'Your CLIA code to change your password');
  const pwCode = codeOf();
  assert.equal((await call('POST', '/api/v1/auth/password/code', { sid: mina2, body: {} })).json.code, 'code_wait');
  assert.equal((await call('POST', '/api/v1/auth/password', { sid: mina2, body: { current: 'long enough 1', next: 'new password 22', code: pwCode === '000000' ? '111111' : '000000' } })).json.code, 'code_invalid');
  assert.equal((await call('POST', '/api/v1/auth/signup', { body: { ...SU, email: 'mina2@lge.com', code: pwCode, password: 'long enough 1', password2: 'long enough 1' } })).json.code, 'code_required', 'a password code is not a sign-up code');
  r = await call('POST', '/api/v1/auth/password', { sid: mina2, body: { current: 'long enough 1', next: 'new password 22', code: pwCode } });
  assert.equal(r.status, 200);
  assert.equal(sent.at(-1).subject, 'Your CLIA password was changed');
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: minaSid })).json.user, null, 'older session ended');
  // 메일 재설정: 가짜 Resend 로 한 통 · 링크는 # 뒤 · 한 번만 · 없는 메일도 같은 답
  const before = sent.length;
  r = await call('POST', '/api/v1/auth/forgot', { body: { email: 'mina@lge.com', lang: 'ko' } });
  assert.equal(r.status, 200); assert.equal(sent.length, before + 1);
  assert.deepEqual(sent.at(-1).to, ['mina@lge.com']); assert.equal(sent.at(-1).subject, 'CLIA 비밀번호 재설정');
  const tok = /\/auth\/#reset=([A-Za-z0-9_-]{43})/.exec(sent.at(-1).text)[1];
  assert.equal((await call('POST', '/api/v1/auth/forgot', { body: { email: 'ghost@lge.com' } })).status, 200); assert.equal(sent.length, before + 1);
  assert.equal((await call('GET', '/api/v1/auth/reset?token=' + tok)).json.email, 'mina@lge.com');
  assert.equal((await call('POST', '/api/v1/auth/reset', { body: { token: tok, password: 'reset password 3', password2: 'reset password 3' } })).status, 200);
  r = await call('POST', '/api/v1/auth/reset', { body: { token: tok, password: 'again password 4', password2: 'again password 4' } });
  assert.equal(r.status, 410); assert.equal(r.json.code, 'link_invalid', 'a link works once');
  assert.equal((await call('POST', '/api/v1/auth/login', { body: { email: 'mina@lge.com', password: 'reset password 3' } })).status, 200);
  for (let i = 0; i < 3; i++) await call('POST', '/api/v1/auth/forgot', { body: { email: 'mina@lge.com' } });
  assert.equal((await call('POST', '/api/v1/auth/forgot', { body: { email: 'mina@lge.com' } })).status, 429, 'three per hour');
  // 관리자가 만든 링크 · 만료
  r = await call('POST', `/api/v1/accounts/${mina.id}/reset-link`, { sid: bossSid, body: {} });
  const adminTok = /#reset=([A-Za-z0-9_-]{43})$/.exec(r.json.url)[1];
  const realNow = Date.now; t.after(() => { Date.now = realNow; });
  Date.now = () => realNow() + 73 * 3600 * 1000;
  assert.equal((await call('POST', '/api/v1/auth/reset', { body: { token: adminTok, password: 'late password 5', password2: 'late password 5' } })).status, 410, 'expired after 72 hours');
  Date.now = realNow;
  // 초대: 활성 · 비밀번호 없음 → 링크로 정한다 (메일은 가짜 Resend)
  r = await call('POST', '/api/v1/accounts', { sid: bossSid, body: { email: 'op@lge.com', name: 'Op', role: 'editor', corps: ['th'], send: true, lang: 'en' } });
  assert.equal(r.json.sent, true); assert.equal(sent.at(-1).subject, 'Your CLIA account is ready');
  const invTok = /#invite=([A-Za-z0-9_-]{43})$/.exec(r.json.url)[1];
  assert.equal((await call('POST', '/api/v1/auth/login', { body: { email: 'op@lge.com', password: 'anything at all' } })).status, 401);
  assert.equal((await call('POST', '/api/v1/auth/reset', { body: { token: invTok, password: 'operator pass 6', password2: 'operator pass 6' } })).status, 200);
  // 중지 · 다시 활성 · 마지막 관리자 · 자기 중지
  const op = store.byEmail('op@lge.com');
  const opSid = sidOf(await call('POST', '/api/v1/auth/login', { body: { email: 'op@lge.com', password: 'operator pass 6' } }));
  assert.equal((await call('POST', `/api/v1/accounts/${op.id}/suspend`, { sid: bossSid })).status, 200);
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: opSid })).json.user, null, 'suspend ends sessions');
  assert.equal((await call('POST', '/api/v1/auth/login', { body: { email: 'op@lge.com', password: 'operator pass 6' } })).json.code, 'suspended');
  assert.equal((await call('POST', `/api/v1/accounts/${op.id}/activate`, { sid: bossSid })).status, 200);
  assert.equal((await call('POST', `/api/v1/accounts/${boss.id}/update`, { sid: bossSid, body: { role: 'viewer', corps: ['th'] } })).json.code, 'last_admin');
  assert.equal((await call('POST', `/api/v1/accounts/${boss.id}/suspend`, { sid: bossSid })).json.code, 'last_admin');
  await call('POST', `/api/v1/accounts/${op.id}/update`, { sid: bossSid, body: { role: 'admin' } });
  assert.equal((await call('POST', `/api/v1/accounts/${boss.id}/suspend`, { sid: bossSid })).json.code, 'self');
  // 계정 기록: 가입 · 승인 · 잠금 · 재설정 · 초대 · 중지 · 다시 활성 · 역할 변경 — 누가 했는지
  const types = store.events({ limit: 100 }).map((e) => e.type);
  for (const k of ['signup', 'approve', 'locked', 'reset_mail', 'password_reset', 'password_change', 'reset_link', 'invite', 'password_set', 'suspend', 'activate', 'update']) assert.ok(types.includes(k), k);
  const ap = store.events({ target: mina.id }).find((e) => e.type === 'approve');
  assert.equal(ap.actor, boss.id); assert.deepEqual(ap.after, { role: 'editor', corps: ['th', 'sg'], org: '', status: 'active' });
  // 로그아웃
  assert.equal((await call('POST', '/api/v1/auth/logout', { sid: bossSid })).status, 200);
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: bossSid })).json.user, null);
});

test('decisions by a logged-in person: review-log actor = account id, by = account name', async (t) => {
  await fresh(t); mockData(t);
  const { sid } = await people(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-auth-out-')), oldOut = crawler.OUT_DIR;
  crawler.OUT_DIR = dir; t.after(() => { crawler.OUT_DIR = oldOut; fs.rmSync(dir, { recursive: true, force: true }); });
  t.mock.method(cstore, 'pushPaths', async () => 0);
  fs.mkdirSync(path.join(dir, S)); fs.writeFileSync(path.join(dir, S, 'mirror.json'), '{"sections":[]}');
  const old = process.env.AUTH_MODE; process.env.AUTH_MODE = 'on'; t.after(() => { if (old === undefined) delete process.env.AUTH_MODE; else process.env.AUTH_MODE = old; });
  const a = express(); a.use(express.json()); a.use(guard.middleware); a.use(require('../approvals').router); a.use(require('../review-log').router);
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => new Promise((r) => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const approve = (s0) => fetch(`${base}/api/v1/approvals/${S}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `${guard.COOKIE}=${s0}` }, body: JSON.stringify({ state: 'approved', by: 'Typed Name' }) });
  assert.equal((await approve(sid.viewer)).status, 403, 'viewers cannot approve');
  assert.equal((await approve(sid.editor)).status, 403, 'editors cannot approve');
  // 매니저가 승인 (담당 법인 th 의 제품) — 승인자 기록은 그 계정
  assert.equal((await approve(sid.manager)).status, 200, 'managers approve in their own corporation');
  assert.equal(require('../approvals').status(S).by, 'manager Test', 'approval by = account name, not the typed name');
  const r = await approve(sid.admin);
  assert.equal(r.status, 200);
  assert.equal(require('../approvals').status(S).by, 'Boss Kim');
  await new Promise((res) => setTimeout(res, 30));
  const evs = require('../review-log').forSlug(S);
  const byActor = (id) => evs.find((e) => e.actor === id);
  assert.equal(byActor(store.byEmail('manager@lge.com').id).by, 'manager Test');
  assert.equal(byActor(store.byEmail('boss@lge.com').id).by, 'Boss Kim');
});

test('seeded admin, temporary password with forced change, account emails for each event, previews, team/company lists merge typos', async (t) => {
  const sent = [];
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  global.fetch = async (u, o) => { if (String(u) === 'https://api.resend.com/emails') { sent.push(JSON.parse(o.body)); return new Response('{"id":"fake"}'); } return realFetch(u, o); };
  const envs = ['RESEND_API_KEY', 'CLIA_MAIL_FROM', 'AUTH_ADMIN_EMAILS', 'AUTH_EMAIL_VERIFY'], old = Object.fromEntries(envs.map((k) => [k, process.env[k]]));
  t.after(() => { for (const k of envs) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
  process.env.RESEND_API_KEY = 'test-placeholder'; process.env.CLIA_MAIL_FROM = 'clia@example.test'; process.env.AUTH_ADMIN_EMAILS = 'root@lge.com'; process.env.AUTH_EMAIL_VERIFY = '0';
  await fresh(t);   // load() 가 AUTH_ADMIN_EMAILS 로 관리자를 만든다
  const root = store.byEmail('root@lge.com');
  assert.deepEqual([root.role, root.status, root.pw, root.profileOpen, root.name], ['admin', 'active', null, true, ''], 'seeded admin, no password until set by email link; name · team · corporation filled in then');
  assert.ok(store.events().some((e) => e.type === 'seed_admin'));
  // 첫 관리자에게 바로 초대 메일 (2026-12-02): 이름 · 팀 · 소속 · 비밀번호는 본인이 — 한 번만 (이미 있는 계정엔 다시 안 감)
  for (let i = 0; i < 20 && !sent.some((m) => m.to[0] === 'root@lge.com'); i++) await new Promise((r) => setTimeout(r, 10));
  const seedMail = sent.find((m) => m.to[0] === 'root@lge.com');
  assert.equal(seedMail.subject, "You're invited to CLIA"); assert.match(seedMail.text, /You are invited to CLIA as Admin/); assert.match(seedMail.text, /\/auth\/#invite=[A-Za-z0-9_-]{43}/);
  for (let i = 0; i < 20 && !store.events().some((e) => e.type === 'mail'); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(store.events().some((e) => e.type === 'mail' && e.kind === 'join' && e.ok && e.target === root.id), 'the invite email is in the account history');
  store._reset(); await store.load();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sent.filter((m) => m.to[0] === 'root@lge.com').length, 1, 'not sent again when the server restarts');
  const { call } = await app(t, 'on');
  const sidOf = (r) => (/clia_sid=([^;]+)/.exec(r.headers.get('set-cookie') || '') || [])[1];
  // 관리자: 「비밀번호를 잊었어요」 메일 링크로 비밀번호를 정한다
  await call('POST', '/api/v1/auth/forgot', { body: { email: 'root@lge.com' } });
  const rootTok = /#reset=([A-Za-z0-9_-]{43})/.exec(sent.at(-1).text)[1];
  assert.equal((await call('GET', '/api/v1/auth/reset?token=' + rootTok)).json.profile, true, 'the page also asks for name, team, corporation');
  let r = await call('POST', '/api/v1/auth/reset', { body: { token: rootTok, password: 'root password 1', password2: 'root password 1' } });
  assert.equal(r.json.code, 'first_name_required');
  const nSent = sent.length;
  r = await call('POST', '/api/v1/auth/reset', { body: { token: rootTok, password: 'root password 1', password2: 'root password 1', firstName: 'Root', lastName: 'Admin', team: 'HQ', corporation: 'hsad' } });
  const adminSid = sidOf(r);
  assert.deepEqual([r.json.accepted, r.json.user.name, r.json.user.team, r.json.user.corporation, r.json.user.role, r.json.user.invited], [true, 'Root Admin', 'HQ', '', 'admin', false]);
  assert.equal(sent.length, nSent, 'no "password changed" email when the account is first set up');
  // 가입: 팀 · 회사 목록 — 띄어쓰기 · 대소문자 · 기호 · 작은 오타는 하나로, HSAD 를 적으면 HSAD 로
  const su = async (email, team, corporation, company) => (await call('POST', '/api/v1/auth/signup', { body: { email, firstName: 'A', lastName: 'B', team, corporation, company, password: 'long enough 1', password2: 'long enough 1', lang: 'ko' } })).json.user;
  let u = await su('a1@lge.com', 'TH OBS', 'other', 'Bangkok Studio');
  assert.deepEqual([u.team, u.corporation, u.company], ['TH OBS', 'other', 'Bangkok Studio']);
  u = await su('a2@lge.com', '  th   obs ', 'other', 'bangkok-studio'); assert.deepEqual([u.team, u.company], ['TH OBS', 'Bangkok Studio']);
  u = await su('a3@lge.com', 'TH-OBS', 'other', 'Bangkok Studoi'); assert.deepEqual([u.team, u.company], ['TH OBS', 'Bangkok Studio'], 'typo merged');
  u = await su('a4@lge.com', 'D2C', 'other', 'H.S.A.D'); assert.deepEqual([u.team, u.corporation, u.company], ['D2C', 'hsad', ''], 'typed HSAD becomes the HSAD choice');
  u = await su('a5@lge.com', 'D2', 'other', 'Seoul Motion'); assert.equal(u.team, 'D2', 'short names need an exact match');
  r = await call('GET', '/api/v1/auth/lists');
  assert.deepEqual(r.json, { teams: ['D2C Contents', 'OBS', 'AX Contents', 'HQ'], companies: [] }, 'preset teams first (D2C Contents · OBS · AX Contents), then active accounts\' teams A–Z — sign-ups waiting for approval are not shown (2026-12-10)');
  u = await su('a6@lge.com', 'ax-contents', 'other', 'LGEDE'); assert.deepEqual([u.team, u.corporation], ['AX Contents', 'de'], 'typed preset team and a typed corporation code');
  u = await su('a7@lge.com', 'obs', 'other', 'lgesj'); assert.deepEqual([u.team, u.corporation], ['OBS', 'sa']);
  assert.deepEqual(roles.CORP_CODE, { uk: 'LGEUK', de: 'LGEDE', th: 'LGETH', sg: 'LGESG', sa: 'LGESJ' });
  // 메일: 가입 접수(그 사람 · 그 사람 언어) + 새 가입(관리자들)
  const to = (addr) => sent.filter((m) => m.to[0] === addr).map((m) => m.subject);
  assert.deepEqual(to('a1@lge.com'), ['CLIA 가입 신청을 받았어요']);
  assert.ok(to('root@lge.com').includes('New CLIA sign-up: A B'));
  // 승인 · 거절 · 중지 · 다시 활성 메일
  const id = (e) => store.byEmail(e).id;
  await call('POST', `/api/v1/accounts/${id('a1@lge.com')}/approve`, { sid: adminSid, body: { role: 'manager', corps: ['th'] } });
  await call('POST', `/api/v1/accounts/${id('a2@lge.com')}/reject`, { sid: adminSid });
  await call('POST', `/api/v1/accounts/${id('a1@lge.com')}/suspend`, { sid: adminSid });
  await call('POST', `/api/v1/accounts/${id('a1@lge.com')}/activate`, { sid: adminSid });
  assert.deepEqual(to('a1@lge.com').slice(1), ['CLIA 계정이 승인됐어요', 'CLIA 계정이 중지됐어요', 'CLIA 계정을 다시 쓸 수 있어요']);
  assert.match(sent.find((m) => m.subject === 'CLIA 계정이 승인됐어요').text, /역할: 매니저\n/, 'the approval email shows the role');
  assert.deepEqual(to('a2@lge.com').slice(1), ['CLIA 가입이 승인되지 않았어요']);
  // 관리자가 임시 비밀번호로 계정을 만든다: 화면에 한 번만 · 메일엔 비밀번호 없음 · 첫 로그인 땐 비밀번호를 바꾸기 전 아무것도 못 한다
  r = await call('POST', '/api/v1/accounts', { sid: adminSid, body: { email: 'new@lge.com', firstName: 'New', lastName: 'Person', team: 'th obs', corporation: 'th', role: 'editor', corps: ['th'], mode: 'temp', send: true, lang: 'en' } });
  const temp = r.json.temp;
  assert.match(temp, /^[A-HJ-NP-Za-km-z2-9]{4}-[A-HJ-NP-Za-km-z2-9]{4}-[A-HJ-NP-Za-km-z2-9]{4}$/);
  assert.equal(r.json.account.team, 'TH OBS'); assert.equal(r.json.account.mustChange, true);
  const created = sent.at(-1);
  assert.equal(created.subject, 'A CLIA account was created for you'); assert.ok(!created.html.includes(temp) && !created.text.includes(temp), 'no password in the email');
  assert.ok(!fs.readFileSync(path.join(process.env.AUTH_DIR, 'accounts.json'), 'utf8').includes(temp));
  r = await call('POST', '/api/v1/auth/login', { body: { email: 'new@lge.com', password: temp } });
  assert.equal(r.json.user.mustChange, true);
  const newSid = sidOf(r);
  assert.deepEqual((await call('GET', '/api/v1/auth/me', { sid: newSid })).json.user.caps, []);
  r = await call('GET', '/api/v1/products', { sid: newSid });
  assert.deepEqual([r.status, r.json.code], [403, 'password_change_required']);
  assert.equal((await call('GET', '/bulk/', { sid: newSid })).headers.get('location'), '/auth/?denied=password_change_required&from=%2Fbulk%2F');
  assert.equal((await call('POST', '/api/v1/auth/password', { sid: newSid, body: { current: temp, next: temp } })).json.code, 'password_same', 'must differ from the temporary one');
  r = await call('POST', '/api/v1/auth/password', { sid: newSid, body: { current: temp, next: 'my own password 9' } });
  assert.equal(r.status, 200);
  const newSid2 = sidOf(r);
  assert.equal((await call('GET', '/api/v1/products', { sid: newSid2 })).status, 200, 'works after the change');
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: newSid2 })).json.user.mustChange, false);
  // 기존 계정에 임시 비밀번호 → 세션 끝 · 다시 바꾸기
  r = await call('POST', `/api/v1/accounts/${id('new@lge.com')}/temp-password`, { sid: adminSid, body: { send: true } });
  assert.equal(sent.at(-1).subject, 'Your CLIA password was reset by an admin');
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: newSid2 })).json.user, null);
  assert.equal((await call('POST', '/api/v1/auth/login', { body: { email: 'new@lge.com', password: r.json.temp } })).json.user.mustChange, true);
  // 미리 보기: 관리자만 · 모든 종류 · 다섯 언어
  r = await call('GET', '/api/v1/accounts/mail-preview', { sid: adminSid });
  assert.equal(r.json.kinds.length, 15);
  for (const kind of r.json.kinds) for (const lang of ['en', 'ko', 'th', 'de', 'ar']) {
    const p = await call('GET', `/api/v1/accounts/mail-preview?kind=${kind}&lang=${lang}`, { sid: adminSid });
    assert.equal(p.status, 200, kind + lang); assert.match(p.text, /<meta name="clia-subject" content="[^"]+">/); assert.ok(!p.text.includes('cid:'), 'logo as a file in previews');
  }
  assert.equal((await call('GET', '/api/v1/accounts/mail-preview?kind=approved', { sid: newSid2 })).status, 401);
});

test('admin invites by email: they fill in name, team, corporation and password and start with the role; resend; My account data', async (t) => {
  const sent = [];
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  global.fetch = async (u, o) => { if (String(u) === 'https://api.resend.com/emails') { sent.push(JSON.parse(o.body)); return new Response('{"id":"fake"}'); } return realFetch(u, o); };
  const envs = ['RESEND_API_KEY', 'CLIA_MAIL_FROM', 'AUTH_ADMIN_EMAILS', 'AUTH_EMAIL_VERIFY'], old = Object.fromEntries(envs.map((k) => [k, process.env[k]]));
  t.after(() => { for (const k of envs) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
  process.env.RESEND_API_KEY = 'test-placeholder'; process.env.CLIA_MAIL_FROM = 'clia@example.test'; delete process.env.AUTH_EMAIL_VERIFY;
  await fresh(t);
  const { call, base } = await app(t, 'on');
  const { sid } = await people(t);
  const sidOf = (r) => (/clia_sid=([^;]+)/.exec(r.headers.get('set-cookie') || '') || [])[1];
  // 관리자만 · 역할 필수 · 메일 여러 개 (쉼표 · 줄바꿈 · 대소문자) · 이미 있는 메일은 그 줄만 실패
  assert.equal((await call('POST', '/api/v1/accounts', { sid: sid.editor, body: { mode: 'open', emails: 'x@lge.com', role: 'admin' } })).status, 403);
  assert.equal((await call('POST', '/api/v1/accounts', { sid: sid.admin, body: { mode: 'open', emails: 'x@lge.com', role: 'editor', corps: [] } })).json.code, 'corp_required');
  assert.equal((await call('POST', '/api/v1/accounts', { sid: sid.admin, body: { mode: 'open', emails: Array.from({ length: 51 }, (_, i) => `p${i}@lge.com`), role: 'admin' } })).json.code, 'too_many');
  let r = await call('POST', '/api/v1/accounts', { sid: sid.admin, body: { mode: 'open', emails: 'New.Admin@LGE.com, second@hsad.co.kr\neditor@lge.com, not-an-email', role: 'admin', send: true, lang: 'en' } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.results.map((x) => [x.email, x.ok, x.error || x.sent]), [['new.admin@lge.com', true, true], ['second@hsad.co.kr', true, true], ['editor@lge.com', false, 'email_taken'], ['not-an-email', false, 'bad_email']]);
  const inv = r.json.results[0];
  assert.deepEqual([inv.account.role, inv.account.status, inv.account.invited, inv.account.name, inv.account.hasPassword], ['admin', 'active', true, '', false]);
  // 초대 메일: 받는 사람에게 한 통씩 · 역할 · 초대한 사람 · 링크 (# 뒤) — 비밀번호 없음
  const mail = sent.find((m) => m.to[0] === 'new.admin@lge.com');
  assert.equal(mail.subject, "You're invited to CLIA");
  assert.match(mail.text, /Boss Kim invited you to CLIA as Admin/); assert.match(mail.text, /Role: Admin/);
  const tok = /\/auth\/#invite=([A-Za-z0-9_-]{43})/.exec(mail.text)[1];
  assert.equal(sent.filter((m) => /invited/.test(m.subject)).length, 2);
  // 받기 전: 로그인 안 됨 · 임시 비밀번호 대신 초대를 다시
  assert.equal((await call('POST', '/api/v1/auth/login', { body: { email: 'new.admin@lge.com', password: 'anything at all' } })).status, 401);
  assert.equal((await call('POST', `/api/v1/accounts/${inv.account.id}/temp-password`, { sid: sid.admin, body: {} })).json.code, 'invite_open');
  // 링크 확인: 이름 · 팀 · 소속 칸이 필요 · 역할 · 초대한 사람
  r = await call('GET', '/api/v1/auth/reset?token=' + tok);
  assert.deepEqual(r.json, { kind: 'invite', email: 'new.admin@lge.com', name: '', profile: true, role: 'admin', corps: [], by: 'Boss Kim' });
  const P = { firstName: 'Nara', lastName: 'Park', team: 'd2c  content', corporation: 'hsad', password: 'nara password 1', password2: 'nara password 1' };
  assert.equal((await call('POST', '/api/v1/auth/reset', { body: { token: tok, ...P, team: '' } })).json.code, 'team_required');
  assert.equal((await call('POST', '/api/v1/auth/reset', { body: { token: tok, ...P, password2: 'different pass 1' } })).json.code, 'password_mismatch');
  const before = sent.length;
  r = await call('POST', '/api/v1/auth/reset', { body: { token: tok, ...P } });
  assert.equal(r.status, 200); assert.equal(r.json.accepted, true);
  assert.deepEqual([r.json.user.name, r.json.user.team, r.json.user.corporation, r.json.user.role, r.json.user.status, r.json.user.invited], ['Nara Park', 'D2C Contents', '', 'admin', 'active', false]);
  assert.equal(sent.length, before, 'no password-changed email on first setup');
  const nara = sidOf(r);
  // 바로 관리자: 계정 목록 · 내 계정(/me)
  assert.equal((await call('GET', '/api/v1/accounts', { sid: nara })).status, 200);
  r = await call('GET', '/api/v1/auth/me', { sid: nara });
  assert.deepEqual([r.json.user.email, r.json.user.name, r.json.user.role, r.json.user.all, r.json.verify], ['new.admin@lge.com', 'Nara Park', 'admin', true, true]);
  assert.ok(r.json.user.caps.includes('accounts'));
  assert.equal((await call('POST', '/api/v1/auth/reset', { body: { token: tok, ...P } })).status, 410, 'the invite works once');
  const ev = store.events({ target: inv.account.id }).map((e) => e.type);
  assert.ok(ev.includes('invite') && ev.includes('invite_accept') && ev.includes('password_set'), ev.join());
  // 초대 다시 보내기 (관리자 · 아직 안 받은 사람) — 같은 초대 메일, 예전 링크는 끝
  const second = r.json && store.byEmail('second@hsad.co.kr');
  const oldTok = /\/auth\/#invite=([A-Za-z0-9_-]{43})/.exec(sent.find((m) => m.to[0] === 'second@hsad.co.kr').text)[1];
  // 2026-12-03: 어드민 화면은 영어 · 한국어만 — 메일은 받는 사람 언어(초대할 때 정한 언어). 화면 언어(lang: 'ko')를 보내도 영어 초대
  r = await call('POST', `/api/v1/accounts/${second.id}/reset-link`, { sid: sid.admin, body: { send: true, lang: 'ko' } });
  assert.deepEqual([r.json.kind, r.json.sent], ['invite', true]);
  assert.equal(sent.at(-1).subject, "You're invited to CLIA"); assert.match(sent.at(-1).text, /Boss Kim invited you to CLIA as Admin/);
  // 태국어로 초대한 사람: 처음 메일도 · 다시 보내기도 태국어 (화면 언어와 상관없이)
  const th = await call('POST', '/api/v1/accounts', { sid: sid.admin, body: { mode: 'open', emails: 'somchai@lge.com', role: 'manager', corps: ['th'], send: true, lang: 'th' } });
  const thFirst = sent.at(-1);
  assert.equal(thFirst.to[0], 'somchai@lge.com'); assert.match(thFirst.subject, /[\u0E00-\u0E7F]/, 'Thai invite');
  await call('POST', `/api/v1/accounts/${th.json.results[0].account.id}/reset-link`, { sid: sid.admin, body: { send: true, lang: 'en' } });
  assert.equal(sent.at(-1).subject, thFirst.subject, 'resend in the person\'s language');
  assert.equal((await call('GET', '/api/v1/auth/reset?token=' + oldTok)).status, 410, 'older invite link ended');
  // 관리자 초대 받기: 소속(법인)은 묻지도 저장하지도 않는다 (다른 값을 보내도 빈 값)
  const newTok = /#invite=([A-Za-z0-9_-]{43})$/.exec(r.json.url)[1];
  const acc = await call('POST', '/api/v1/auth/reset', { body: { token: newTok, firstName: 'Sec', lastName: 'Ond', team: 'OBS', corporation: 'uk', password: 'second pass 12', password2: 'second pass 12' } });
  assert.deepEqual([acc.json.user.role, acc.json.user.corporation, acc.json.user.team], ['admin', '', 'OBS'], 'admins: no corporation saved (they cover all)');
  const acc2 = await call('POST', '/api/v1/auth/reset', { body: { token: 'x'.repeat(43), firstName: 'A', lastName: 'B', team: 'OBS', password: 'second pass 12', password2: 'second pass 12' } });
  assert.equal(acc2.status, 410);
  // 법인 역할 초대: 담당 법인은 관리자가 정한 그대로
  r = await call('POST', '/api/v1/accounts', { sid: sid.admin, body: { mode: 'open', emails: ['th.app@lge.com'], role: 'manager', corps: ['th'], send: false } });
  assert.deepEqual([r.json.results[0].sent, r.json.results[0].account.corps], [false, ['th']]);
  const thTok = /#invite=([A-Za-z0-9_-]{43})$/.exec(r.json.results[0].url)[1];
  r = await call('POST', '/api/v1/auth/reset', { body: { token: thTok, firstName: 'Som', lastName: 'Chai', team: 'TH OBS', corporation: 'th', password: 'somchai pass 1', password2: 'somchai pass 1' } });
  assert.deepEqual([r.json.user.role, r.json.user.corps, r.json.user.team], ['manager', ['th'], 'TH OBS']);
  // 임시 비밀번호로 처음 들어온 때는 메일 코드 없이 바꾼다 (관리자가 준 비밀번호)
  // 뷰어도 담당 법인을 하나 이상 (2026-12-03) — 모든 법인은 관리자만
  r = await call('POST', '/api/v1/accounts', { sid: sid.admin, body: { email: 'temp@lge.com', firstName: 'T', lastName: 'P', team: 'HQ', corporation: 'hsad', role: 'viewer', mode: 'temp' } });
  assert.equal(r.json.code, 'corp_required', 'viewers need a corporation');
  r = await call('POST', '/api/v1/accounts', { sid: sid.admin, body: { mode: 'open', emails: ['v.open@lge.com'], role: 'viewer', send: false } });
  assert.equal(r.json.code || r.json.results[0].error, 'corp_required', 'open invites too');
  r = await call('POST', '/api/v1/accounts', { sid: sid.admin, body: { email: 'temp@lge.com', firstName: 'T', lastName: 'P', team: 'HQ', corporation: 'hsad', role: 'viewer', corps: ['th'], mode: 'temp' } });
  const tsid = sidOf(await call('POST', '/api/v1/auth/login', { body: { email: 'temp@lge.com', password: r.json.temp } }));
  assert.equal((await call('POST', '/api/v1/auth/password', { sid: tsid, body: { current: r.json.temp, next: 'viewer pass 12' } })).status, 200);
  // 프로필 사진: 본인만 바꾸고 지운다 · 로그인한 사람만 본다 · JPEG · PNG · WebP 만 (첫 바이트로 확인) · 300KB
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(64, 1)]);
  const up = (buf, type, s0) => fetch(base + '/api/v1/auth/avatar', { method: 'POST', headers: { 'Content-Type': type, ...(s0 ? { Cookie: `${guard.COOKIE}=${s0}` } : {}) }, body: buf }).then(async (x) => ({ status: x.status, json: await x.json().catch(() => null) }));
  assert.equal((await up(webp, 'image/webp')).status, 401);
  assert.equal((await up(Buffer.from('<svg onload=alert(1)>'), 'image/png', nara)).json.code, 'bad_image', 'content must really be an image');
  assert.equal((await up(Buffer.alloc(301 * 1024, 1), 'image/jpeg', nara)).status, 413);
  r = await up(webp, 'image/webp', nara);
  assert.equal(r.status, 200); assert.match(r.json.user.avatar, /^\/api\/v1\/auth\/avatar\/u_[0-9a-f]+\?v=\d+$/);
  const avUrl = r.json.user.avatar;
  assert.equal((await call('GET', avUrl)).status, 401, 'only for signed-in people');
  const got = await fetch(base + avUrl, { headers: { Cookie: `${guard.COOKIE}=${sid.viewer}` } });
  assert.deepEqual([got.status, got.headers.get('content-type'), got.headers.get('x-content-type-options')], [200, 'image/webp', 'nosniff']);
  assert.ok(Buffer.from(await got.arrayBuffer()).equals(webp));
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: nara })).json.user.avatar, avUrl);
  // 캐릭터로 만든 사진은 고른 것(캐릭터 · 표정 · 배경)을 같이 저장 — 다음에 열면 그것부터 (2026-12-03). 올린 사진은 없음 · 이상한 값은 버린다
  assert.equal(r.json.user.avatarPick, null, 'uploaded photo: no character');
  const upPick = (pick) => fetch(base + '/api/v1/auth/avatar?pick=' + encodeURIComponent(pick), { method: 'POST', headers: { 'Content-Type': 'image/webp', Cookie: `${guard.COOKIE}=${nara}` }, body: webp }).then((x) => x.json());
  assert.equal((await upPick('hope.cool.9')).user.avatarPick, 'hope.cool.9');
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: nara })).json.user.avatarPick, 'hope.cool.9');
  assert.equal((await upPick('<x>.cool.1')).user.avatarPick, null);
  r = { json: await upPick('joy.smile.0') }; assert.equal(r.json.user.avatarPick, 'joy.smile.0');
  const avUrl2 = r.json.user.avatar;
  r = await call('DELETE', '/api/v1/auth/avatar', { sid: nara });
  assert.equal(r.json.user.avatar, null); assert.equal(r.json.user.avatarPick, null); assert.equal((await call('GET', avUrl2, { sid: sid.viewer })).status, 404);
  assert.ok(!fs.existsSync(path.join(process.env.AUTH_DIR, 'avatars', store.byEmail('new.admin@lge.com').id + '.webp')), 'file removed');
  // 처음 로그인: 사진이 없으면 한 번 묻는다 — 고르면(위) 또는 [나중에 할게요] 면 다시 묻지 않는다
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: nara })).json.user.askAvatar, false, 'chose a photo before (then removed it)');
  r = await call('GET', '/api/v1/auth/me', { sid: sid.viewer });
  assert.equal(r.json.user.askAvatar, true);
  assert.equal((await call('POST', '/api/v1/auth/avatar/skip', {})).status, 401);
  r = await call('POST', '/api/v1/auth/avatar/skip', { sid: sid.viewer });
  assert.equal(r.json.user.askAvatar, false);
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: sid.viewer })).json.user.askAvatar, false);
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: sid.pending })).json.user.askAvatar, false, 'not while waiting for approval');
  // 미리 보기: 초대 · 비밀번호 코드 메일
  for (const kind of ['join', 'code_password']) assert.equal((await call('GET', `/api/v1/accounts/mail-preview?kind=${kind}&lang=ar`, { sid: sid.admin })).status, 200);
});

test('AI profile pictures (OpenAI, mocked): off without a key, style + a few words only, daily limit, blocked prompts; nothing about the person is sent', async (t) => {
  const calls = [];
  let reply = null;
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  global.fetch = async (u, o) => {
    if (String(u) === 'https://api.openai.com/v1/images/generations') { calls.push({ headers: o.headers, body: JSON.parse(o.body) }); return reply(); }
    return realFetch(u, o);
  };
  const envs = ['OPENAI_API_KEY', 'AVATAR_AI_DAILY', 'OPENAI_IMAGE_MODEL'], old = Object.fromEntries(envs.map((k) => [k, process.env[k]]));
  t.after(() => { for (const k of envs) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
  for (const k of envs) delete process.env[k];
  await fresh(t);
  const { call } = await app(t, 'on');
  const { sid } = await people(t);
  // 키가 없으면 꺼짐 (버튼도 안 보인다)
  assert.deepEqual((await call('GET', '/api/v1/auth/me', { sid: sid.editor })).json.user && (await call('GET', '/api/v1/auth/me', { sid: sid.editor })).json.aiAvatar.on, false);
  assert.equal((await call('POST', '/api/v1/auth/avatar/ai', { sid: sid.editor, body: { style: '3d' } })).json.code, 'ai_off');
  process.env.OPENAI_API_KEY = 'test-placeholder'; process.env.AVATAR_AI_DAILY = '2';
  const img = Buffer.from('RIFF0000WEBPVP8 fake').toString('base64');
  reply = () => new Response(JSON.stringify({ data: [{ b64_json: img }, { b64_json: img }] }), { status: 200 });
  assert.equal((await call('POST', '/api/v1/auth/avatar/ai', { body: { style: '3d' } })).status, 401);
  assert.equal((await call('POST', '/api/v1/auth/avatar/ai', { sid: sid.pending, body: { style: '3d' } })).status, 401);
  assert.equal((await call('POST', '/api/v1/auth/avatar/ai', { sid: sid.editor, body: { style: 'photo of my boss' } })).json.code, 'bad_style');
  let r = await call('GET', '/api/v1/auth/me', { sid: sid.editor });
  assert.deepEqual(r.json.aiAvatar, { on: true, left: 2, styles: ['3d', 'watercolor', 'pixel', 'line', 'clay'] });
  r = await call('POST', '/api/v1/auth/avatar/ai', { sid: sid.editor, body: { style: 'pixel', words: 'cat, coffee <script>"; hiking!!' } });
  assert.equal(r.status, 200); assert.equal(r.json.images.length, 2); assert.match(r.json.images[0], /^data:image\/webp;base64,/); assert.equal(r.json.left, 1);
  assert.ok(!JSON.stringify(r.json).includes('test-placeholder'), 'the key never goes to the browser');
  const c = calls.at(-1);
  assert.equal(c.headers.Authorization, 'Bearer test-placeholder');
  assert.deepEqual([c.body.model, c.body.n, c.body.size], ['gpt-image-1', 2, '1024x1024']);
  assert.match(c.body.prompt, /retro pixel art/); assert.match(c.body.prompt, /inspired by: cat, coffee script hiking/); assert.match(c.body.prompt, /Not a real or famous person, no text/);
  const who = store.byEmail('editor@lge.com');
  assert.ok(!c.body.prompt.includes(who.email) && !c.body.prompt.includes(who.name), 'no name or email in the prompt');
  assert.ok(store.events({ target: who.id }).some((e) => e.type === 'avatar_ai' && e.style === 'pixel'));
  // 거절된 말 → ai_blocked (횟수는 쓴다) · 하루 한도
  reply = () => new Response(JSON.stringify({ error: { code: 'moderation_blocked', type: 'image_generation_user_error' } }), { status: 400 });
  assert.equal((await call('POST', '/api/v1/auth/avatar/ai', { sid: sid.editor, body: { style: 'line', words: 'x' } })).json.code, 'ai_blocked');
  r = await call('POST', '/api/v1/auth/avatar/ai', { sid: sid.editor, body: { style: 'line' } });
  assert.deepEqual([r.status, r.json.code], [429, 'ai_limit']);
  assert.equal(calls.length, 2, 'no call to OpenAI once the limit is reached');
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: sid.editor })).json.aiAvatar.left, 0);
  // 다른 사람은 따로 센다 · 모델은 설정으로
  process.env.OPENAI_IMAGE_MODEL = 'gpt-image-test';
  reply = () => new Response(JSON.stringify({ data: [{ b64_json: img }] }), { status: 200 });
  assert.equal((await call('POST', '/api/v1/auth/avatar/ai', { sid: sid.viewer, body: { style: 'clay' } })).status, 200);
  assert.equal(calls.at(-1).body.model, 'gpt-image-test');
  // 0 이면 끔
  process.env.AVATAR_AI_DAILY = '0';
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: sid.editor })).json.aiAvatar.on, false);
});

test('LG family characters for My account: 8 characters × 6 expressions (WebP, small), public like other shared assets, same list as the picker', () => {
  const dir = path.join(__dirname, '..', 'shared', 'assets', 'characters');
  const src = fs.readFileSync(path.join(__dirname, '..', 'shared', 'clia-account.js'), 'utf8');
  const list = JSON.parse(/const CHARS = (\[[^\]]+\])/.exec(src)[1].replace(/'/g, '"'));
  assert.deepEqual(list, ['joy', 'ryder', 'grace', 'albert', 'monica', 'matt', 'riley', 'hope']);
  const expr = JSON.parse(/const EXPR = (\[[^\]]+\])/.exec(src)[1].replace(/'/g, '"'));
  assert.deepEqual(expr, ['smile', 'laugh', 'wow', 'determined', 'thinking', 'cool']);
  const files = list.flatMap((k) => expr.map((e) => `${k}-${e}.webp`));
  assert.deepEqual(fs.readdirSync(dir).sort(), files.sort(), 'every character in every expression');
  for (const k of files) {
    const b = fs.readFileSync(path.join(dir, k));
    assert.equal(b.slice(0, 4).toString('latin1'), 'RIFF'); assert.equal(b.slice(8, 12).toString('latin1'), 'WEBP');
    assert.ok(b.length < 60 * 1024, k + ' is small');
  }
  assert.equal(roles.pageCap('/shared/assets/characters/joy-smile.webp'), 'public');
  // 배경색은 LG 코어 팔레트에서 (흰색 없음)
  const colors = JSON.parse(/const COLORS = (\[[^\]]+\])/.exec(src)[1].replace(/'/g, '"'));
  assert.ok(colors.includes('#FD312E') && !colors.map((c) => c.toUpperCase()).includes('#FFFFFF'));
});

test('account mails: each address is logged (masked) with the Resend id or the failure; the account history shows sent / not sent', async (t) => {
  await fresh(t);
  const realFetch = global.fetch; t.after(() => { global.fetch = realFetch; });
  global.fetch = async (u, o) => {
    if (String(u) !== 'https://api.resend.com/emails') return realFetch(u, o);
    const to = JSON.parse(o.body).to[0];
    return /^broken/.test(to) ? new Response('{"message":"bad"}', { status: 422 }) : new Response(JSON.stringify({ id: 'msg-' + to.split('@')[0] }));
  };
  const envs = ['RESEND_API_KEY', 'CLIA_MAIL_FROM', 'AUTH_ADMIN_EMAILS', 'AUTH_EMAIL_VERIFY'], old = Object.fromEntries(envs.map((k) => [k, process.env[k]]));
  t.after(() => { for (const k of envs) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
  process.env.RESEND_API_KEY = 'test-placeholder'; process.env.CLIA_MAIL_FROM = 'clia@example.test'; process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com'; process.env.AUTH_EMAIL_VERIFY = '0';
  const boss = (await store.signup({ email: 'boss@lge.com', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ' })).account;
  const two = (await store.signup({ email: 'broken.admin@lge.com', firstName: 'Second', lastName: 'Admin', password: 'correct horse 1', corporation: 'hsad', team: 'HQ' })).account;
  assert.ok((await store.change(boss.id, two.id, 'approve', { role: 'admin', corps: [] })).account);
  const logs = [], warns = [];
  t.mock.method(console, 'log', (...a) => logs.push(a.join(' '))); t.mock.method(console, 'warn', (...a) => warns.push(a.join(' ')));
  const { call } = await app(t, 'off');
  // 새 가입 → 본인에게 접수 메일 + 관리자 둘에게 알림 (한 명 실패해도 다른 한 명에게는 간다)
  const r = await call('POST', '/api/v1/auth/signup', { body: { email: 'newbie@lge.com', firstName: 'New', lastName: 'Bie', team: 'TH OBS', corporation: 'th', password: 'long enough 1', password2: 'long enough 1' } });
  assert.equal(r.json.user.status, 'pending');
  const all = logs.concat(warns).join('\n');
  assert.match(all, /\[auth\] mail sent signup_received to=new\*\*\*@lge\.com id=msg-newbie/);
  assert.match(all, /\[auth\] mail sent signup_admin to=bos\*\*\*@lge\.com id=msg-boss/);
  assert.match(all, /\[auth\] mail failed signup_admin to=bro\*\*\*@lge\.com http_422/);
  assert.ok(!/newbie@lge\.com|boss@lge\.com|broken\.admin@lge\.com/.test(all), 'full addresses are not in the logs');
  // 계정 기록 (관리자 화면)
  const sid = store.newSession(boss.id), nb = store.byEmail('newbie@lge.com');
  const ev = (await call('GET', `/api/v1/accounts/${nb.id}/events`, { sid })).json.events.filter((e) => e.type === 'mail');
  const adminEv = ev.find((e) => e.kind === 'signup_admin'), selfEv = ev.find((e) => e.kind === 'signup_received');
  assert.deepEqual([adminEv.ok, adminEv.sent, adminEv.of], [true, 1, 2]); assert.match(adminEv.subject, /New CLIA sign-up: New Bie/);
  assert.equal(selfEv.ok, true);
  // 받는 사람 쪽 실패도 기록: 초대 링크 메일 (Send invite again) → Email not sent
  const inv = (await call('POST', '/api/v1/accounts', { sid, body: { mode: 'open', emails: 'broken.invitee@lge.com', role: 'viewer', corps: ['th'], send: true } })).json.results[0];
  assert.deepEqual([inv.ok, inv.sent], [true, false]);
  const ie = (await call('GET', `/api/v1/accounts/${store.byEmail('broken.invitee@lge.com').id}/events`, { sid })).json.events.find((e) => e.type === 'mail');
  assert.deepEqual([ie.kind, ie.ok, ie.error], ['join', false, 'http_422']);
});

test('viewers from before 2026-12-03 (all corporations, no list): they see nothing and the accounts page shows "Needs corporation" until an admin picks one', async (t) => {
  await fresh(t); mockData(t);
  const { call } = await app(t, 'on');
  const { sid } = await people(t);
  const v = store.byEmail('viewer@lge.com');
  v.corps = [];   // 예전 뷰어 (모든 법인이라 비워 둠)
  assert.equal(store.view(v).needsCorp, true);
  assert.equal(store.view(store.byEmail('editor@lge.com')).needsCorp, false);
  assert.equal(store.view(store.byEmail('boss@lge.com')).needsCorp, false, 'admins cover every corporation');
  const row = (await call('GET', '/api/v1/accounts', { sid: sid.admin })).json.accounts.find((a) => a.id === v.id);
  assert.equal(row.needsCorp, true);
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${J}`, { sid: sid.viewer })).status, 403, 'no corporation → nothing');
  assert.deepEqual((await call('GET', '/api/v1/products', { sid: sid.viewer })).json.authCorps, []);
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: sid.viewer })).json.user.needsCorp, true, 'the denied screen says to ask an admin');
  // 법인 없이 바꾸기는 막고, 고르면 풀린다
  assert.equal((await call('POST', `/api/v1/accounts/${v.id}/update`, { sid: sid.admin, body: { role: 'viewer' } })).json.code, 'corp_required');
  assert.equal((await call('POST', `/api/v1/accounts/${v.id}/update`, { sid: sid.admin, body: { role: 'viewer', corps: ['th'] } })).status, 200);
  assert.equal(store.view(store.byEmail('viewer@lge.com')).needsCorp, false);
});

test('self-approval: a Manager cannot approve a bulk job or product they made (2026-12-09) — another Manager can; Editors cannot approve or ask for changes; admins recorded admin_override + self; old jobs are not marked', async (t) => {
  await fresh(t);
  const { sid, boss } = await people(t);
  const ed = store.byEmail('manager@lge.com'), pr = store.byEmail('editor@lge.com'), m2 = store.byEmail('manager2@lge.com');
  const MINE = 'cccccccccccccccc', OLD = 'dddddddddddddddd', BOSS = 'eeeeeeeeeeeeeeee', PROD = 'ffffffffffffffff';
  const JOBS = { [MINE]: { id: MINE, country: 'th', items: [], createdBy: { id: ed.id, name: ed.name, at: 1 } }, [OLD]: { id: OLD, country: 'th', items: [] },
    [BOSS]: { id: BOSS, country: 'th', items: [], createdBy: { id: boss.id, name: boss.name, at: 1 } }, [PROD]: { id: PROD, country: 'th', items: [], createdBy: { id: pr.id, name: pr.name, at: 1 } } };
  t.mock.method(jobs, 'getJob', async (id) => JOBS[id] || null);
  t.mock.method(jobs, 'jobView', (j) => ({ id: j.id, createdBy: j.createdBy || null }));
  const calls = [];
  t.mock.method(jobs, 'checkAction', async (j, rows, action, by, override, reviewed, meta) => { calls.push({ job: j.id, action, by, via: meta.via, self: meta.self, actor: meta.actor }); return {}; });
  t.mock.method(crawler, 'productSummary', (slug) => (/-th-/.test(slug) ? { slug, country: 'th', url: 'https://www.lg.com/th/x/' } : null));
  const { call, base } = await app(t, 'on');
  const real = express(); real.use(express.json()); real.use(guard.middleware); real.use(require('../bulk-routes').router); real.use(require('../approvals').router);
  const server = real.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => new Promise((r) => server.close(r)));
  const rb = 'http://127.0.0.1:' + server.address().port;
  const post = async (p, s0, body) => { const r = await fetch(rb + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `${guard.COOKIE}=${s0}` }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => ({})) }; };
  const check = (job, s0, action = 'ok') => post(`/api/v1/bulk/jobs/${job}/check`, s0, { rows: [1], action });
  // 매니저는 자기가 만든 작업을 승인하지 못한다 (2026-12-09 장혁님 결정 — 03 의 「본인 승인 허용」을 뒤집음). 수정 요청은 된다
  let r = await check(MINE, sid.manager);
  assert.deepEqual([r.status, r.json.code], [403, 'self_approval'], 'a Manager cannot approve their own job');
  assert.equal((await check(MINE, sid.manager, 'changes')).status, 200);
  // 다른 매니저 · 다른 사람이 만든 작업 · 예전 작업(createdBy 없음): self 아님
  assert.equal((await check(MINE, sid.manager2)).status, 200, 'another Manager approves it');
  assert.equal((await check(PROD, sid.manager)).status, 200);
  assert.equal((await check(OLD, sid.manager)).status, 200, 'old jobs without a maker are not marked');
  assert.deepEqual(calls.filter((c) => c.action === 'ok').map((c) => [c.job, c.via, c.self, c.actor]),
    [[MINE, 'direct', false, m2.id], [PROD, 'direct', false, ed.id], [OLD, 'direct', false, ed.id]]);
  // 에디터는 승인 · 수정 요청이 안 된다 (자기 것이든 남의 것이든 — 그건 매니저 일)
  r = await check(PROD, sid.editor);
  assert.deepEqual([r.status, r.json.code], [403, 'forbidden']);
  assert.equal((await check(MINE, sid.editor)).status, 403);
  assert.equal((await check(MINE, sid.editor, 'changes')).status, 403, 'editors cannot ask for changes (Manager)');
  assert.equal((await check(MINE, sid.viewer, 'changes')).status, 403, 'viewers cannot');
  // 관리자: 자기가 만든 작업도 대리 승인 — 기록 via admin_override · 다른 사람 작업은 평소대로
  calls.length = 0;
  assert.equal((await check(BOSS, sid.admin)).status, 200);
  assert.equal((await check(MINE, sid.admin)).status, 200);
  assert.deepEqual(calls.map((c) => [c.job, c.via, c.self, c.actor]), [[BOSS, 'admin_override', true, boss.id], [MINE, 'direct', false, boss.id]]);
  // 제품 단위 승인(Review 화면): 벌크로 그 제품을 만든 사람 기록 → 같은 규칙
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-self-')), oldOut = crawler.OUT_DIR;
  crawler.OUT_DIR = dir; t.after(() => { crawler.OUT_DIR = oldOut; fs.rmSync(dir, { recursive: true, force: true }); });
  t.mock.method(cstore, 'pushPaths', async () => 0);
  const S2 = 'www-lg-com-th-old55', S3 = 'www-lg-com-th-boss77';
  for (const s of [S, S2, S3]) { fs.mkdirSync(path.join(dir, s)); fs.writeFileSync(path.join(dir, s, 'mirror.json'), '{"sections":[]}'); }
  const madeFile = path.join(jobs.DIR, 'jobs', 'made-by.json'), hadMade = fs.existsSync(madeFile) ? fs.readFileSync(madeFile) : null;   // 테스트가 쓴 기록은 되돌린다
  jobs._resetMadeBy(); if (!hadMade) fs.rmSync(madeFile, { force: true });
  t.after(() => { jobs._resetMadeBy(); if (hadMade) fs.writeFileSync(madeFile, hadMade); else fs.rmSync(madeFile, { force: true }); });
  await jobs._noteMadeBy({ id: MINE, items: [{ slug: S }], createdBy: { id: ed.id, name: ed.name, at: 1 } });
  await jobs._noteMadeBy({ id: BOSS, items: [{ bundle: [{ slug: S3 }, { slug: 'www-lg-com-th-x' }] }], createdBy: { id: boss.id, name: boss.name, at: 2 } });
  assert.deepEqual(await jobs.madeByOf(S), { id: ed.id, name: ed.name, job: MINE, at: 1 });
  assert.equal(await jobs.madeByOf(S2), null, 'never made in a bulk job → no maker');
  const A = require('../approvals'), RL = require('../review-log');
  r = await post(`/api/v1/approvals/${S}`, sid.manager, { state: 'changes_requested', comment: 'x' });
  assert.equal(r.status, 200, 'the maker can ask for changes');
  r = await post(`/api/v1/approvals/${S}`, sid.manager, { state: 'approved' });
  assert.deepEqual([r.status, r.json.code], [403, 'self_approval'], 'a Manager cannot approve their own product');
  assert.notEqual(A.status(S).status, 'approved');
  assert.equal((await post(`/api/v1/approvals/${S}`, sid.editor, { state: 'approved' })).status, 403, 'editors cannot approve products');
  r = await post('/api/v1/approvals', sid.manager, { slugs: [S2, S], state: 'approved' });
  assert.deepEqual([r.status, r.json.slugs], [403, [S]], 'a list approval with their own product is refused and names it');
  assert.equal((await post('/api/v1/approvals', sid.manager, { slugs: [S2], state: 'approved' })).status, 200);
  assert.equal(A.status(S2).self, undefined);
  r = await post(`/api/v1/approvals/${S}`, sid.manager2, { state: 'approved' });
  assert.equal(r.status, 200); assert.equal(A.status(S).self, undefined, 'another Manager → not self');
  await new Promise((res) => setTimeout(res, 30));
  const apv = RL.forSlug(S).filter((e) => e.action === 'approve');
  assert.deepEqual(apv.map((e) => [e.actor, !!e.self]), [[m2.id, false]], 'only the other Manager approved it');
  r = await post(`/api/v1/approvals/${S3}`, sid.admin, { state: 'approved' });
  assert.equal(r.status, 200);
  assert.deepEqual([A.status(S3).via, A.status(S3).self], ['admin_override', true]);
  await new Promise((res) => setTimeout(res, 30));
  const ae = RL.forSlug(S3).find((e) => e.action === 'approve');
  assert.deepEqual([ae.via, ae.self], ['admin_override', true]);
  void call; void base;
});

test('old accounts move on load (once): operator → Editor, approver → Manager, channel → Editor + group Publishing, viewer → Viewer, admin → Admin; old duties; unclear → Viewer + "Needs role check"', async (t) => {
  await fresh(t);
  const acc = (id, role, extra = {}) => ({ id, email: `${id}@lge.com`, name: id, role, corps: ['th'], status: 'active', pw: null, createdAt: 1, updatedAt: 1, failed: 0, lockUntil: 0, ...extra });
  fs.writeFileSync(path.join(process.env.AUTH_DIR, 'accounts.json'), JSON.stringify({ accounts: [
    acc('u_admin', 'admin', { corps: [] }), acc('u_op', 'operator'), acc('u_ap', 'approver'), acc('u_ch', 'channel'), acc('u_vw', 'viewer'),
    acc('u_d_ap', 'editor', { duties: ['produce', 'approve'] }), acc('u_d_pr', 'editor', { duties: ['produce'] }), acc('u_d_rq', 'editor', { duties: ['request'] }),
    acc('u_ed', 'editor'), acc('u_odd', 'superuser'), acc('u_pend', null, { status: 'pending' }),
  ] }));
  store._reset(); await store.load();
  const v = (id) => store.view(store.byId(id));
  const ids = ['u_admin', 'u_op', 'u_ap', 'u_ch', 'u_vw', 'u_d_ap', 'u_d_pr', 'u_d_rq', 'u_ed', 'u_odd', 'u_pend'];
  assert.deepEqual(ids.map((id) => [id, v(id).role, v(id).org, v(id).needsRole]), [
    ['u_admin', 'admin', '', false], ['u_op', 'editor', '', false], ['u_ap', 'manager', '', false], ['u_ch', 'editor', 'publisher', false], ['u_vw', 'viewer', '', false],
    ['u_d_ap', 'manager', '', false], ['u_d_pr', 'editor', '', false], ['u_d_rq', 'viewer', '', true],
    ['u_ed', 'viewer', '', true], ['u_odd', 'viewer', '', true], ['u_pend', null, '', false]]);
  assert.ok(ids.every((id) => !('access' in v(id))), 'no separate access level any more');
  assert.deepEqual([store.events({ target: 'u_ch' })[0].from, store.events({ target: 'u_ch' })[0].org], ['channel', 'publisher']);
  assert.ok(ids.every((id) => !('duties' in store.byId(id))), 'duties are gone');
  assert.deepEqual(store.byId('u_ch').corps, ['th'], 'corporations stay');
  const ev = store.events({ target: 'u_d_ap' }).find((e) => e.type === 'role_migrated');
  assert.deepEqual([ev.from, ev.to, ev.duties], ['editor', 'manager', ['produce', 'approve']]);
  assert.equal(store.events({ target: 'u_ed' }).find((e) => e.type === 'role_migrated').check, true);
  // 한 번만: 다시 읽어도 그대로 · 그 뒤에 만든 에디터는 에디터 그대로
  const r0 = await store.change('u_admin', 'u_d_pr', 'update', { role: 'editor' });
  assert.ok(r0.account);
  store._reset(); await store.load();
  assert.equal(store.events({ target: 'u_op' }).filter((e) => e.type === 'role_migrated').length, 1);
  assert.equal(v('u_d_pr').role, 'editor', 'a new-style Editor stays an Editor');
  // 관리자가 역할을 골라 저장하면 「역할 확인 필요」가 풀린다
  const r = await store.change('u_admin', 'u_ed', 'update', { role: 'manager' });
  assert.equal(r.account.role, 'manager');
  assert.equal(v('u_ed').needsRole, false);
  assert.equal(v('u_odd').needsRole, true, 'saving corporations alone keeps the flag until a role is chosen');
});

test('production today (5 admins + 1 pending sign-up, old roles file): nothing changes but the version; v3 files keep new-style Editors; an old name that arrives later still moves', async (t) => {
  await fresh(t);
  const acc = (id, role, extra = {}) => ({ id, email: `${id}@lge.com`, name: id, role, corps: [], status: 'active', pw: null, createdAt: 1, updatedAt: 1, failed: 0, lockUntil: 0, ...extra });
  const prod = [1, 2, 3, 4, 5].map((n) => acc('u_a' + n, 'admin', n === 5 ? { profileOpen: true } : {})).concat(acc('u_test', null, { status: 'pending', requestedCorp: 'th' }));
  fs.writeFileSync(path.join(process.env.AUTH_DIR, 'accounts.json'), JSON.stringify({ accounts: prod }));
  store._reset(); await store.load();
  assert.deepEqual(prod.map((a) => [a.id, store.byId(a.id).role, store.byId(a.id).status]), prod.map((a) => [a.id, a.role, a.status]));
  assert.equal(store.events({}).filter((e) => e.type === 'role_migrated').length, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.AUTH_DIR, 'accounts.json'), 'utf8')).rolesV, 4);
  // 승인: 새 역할 · 소속 저장 (예전 이름으로 보내도 받는다)
  let r = await store.change('u_a1', 'u_test', 'approve', { role: 'manager', corps: ['th'], org: 'corp' });
  assert.deepEqual([r.account.role, r.account.org, r.account.corps], ['manager', 'corp', ['th']]);
  r = await store.change('u_a1', 'u_test', 'update', { role: 'channel', corps: ['th'] });
  assert.deepEqual([r.account.role, r.account.org], ['editor', 'publisher']);
  assert.equal((await store.change('u_a1', 'u_test', 'update', { role: 'editor', org: 'nobody' })).error, 'bad_org');
  // v3 (역할 3개 시절) 파일: editor 는 지금 뜻 그대로, 운영 사본으로 늦게 온 예전 이름은 옮긴다
  fs.writeFileSync(path.join(process.env.AUTH_DIR, 'accounts.json'), JSON.stringify({ rolesV: 3, accounts: [acc('u_admin', 'admin'), acc('u_ed3', 'editor', { corps: ['th'] }), acc('u_late', 'approver', { corps: ['th'] })] }));
  store._reset(); await store.load();
  assert.deepEqual([store.byId('u_ed3').role, !!store.byId('u_ed3').roleCheck, store.byId('u_late').role], ['editor', false, 'manager']);
});

test('admins manage each other: demote to Editor and back, suspend and reactivate; last active admin and self-suspend are refused; history keeps actor and before/after; the person gets an email', async (t) => {
  const sent = [], realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  global.fetch = async (u, o) => { if (String(u) === 'https://api.resend.com/emails') { sent.push(JSON.parse(o.body)); return new Response('{"id":"fake"}'); } return realFetch(u, o); };
  const envs = ['RESEND_API_KEY', 'CLIA_MAIL_FROM'], old = Object.fromEntries(envs.map((k) => [k, process.env[k]]));
  t.after(() => { for (const k of envs) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
  process.env.RESEND_API_KEY = 'test-placeholder'; process.env.CLIA_MAIL_FROM = 'clia@example.test';
  await fresh(t);
  const { sid, boss } = await people(t);
  const b2 = (await store.signup({ email: 'admin2@lge.com', firstName: 'Ann', lastName: 'Admin', password: 'correct horse 1', corporation: 'hsad', team: 'HQ' })).account;
  await store.change(boss.id, b2.id, 'approve', { role: 'admin' });
  const sidB = store.newSession(b2.id);
  const { call } = await app(t, 'on');
  const mailsTo = async (addr) => { for (let i = 0; i < 30; i++) { if (sent.some((m) => m.to[0] === addr)) break; await new Promise((r) => setTimeout(r, 10)); } return sent.filter((m) => m.to[0] === addr).map((m) => m.subject); };
  // 다른 관리자 행도 같은 목록 · 같은 수정 (관리자 A → 관리자 B 를 Editor 로)
  assert.ok((await call('GET', '/api/v1/accounts', { sid: sid.admin })).json.accounts.some((a) => a.id === b2.id && a.role === 'admin'));
  let r = await call('POST', `/api/v1/accounts/${b2.id}/update`, { sid: sid.admin, body: { role: 'editor', corps: ['th'] } });
  assert.equal(r.status, 200); assert.deepEqual([r.json.account.role, r.json.account.corps], ['editor', ['th']]);
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: sidB })).json.user, null, 'a change of access ends their sessions');
  assert.deepEqual(await mailsTo('admin2@lge.com'), ['Your CLIA access changed']);
  assert.match(sent.at(-1).text, /Role: Editor\n/);
  let ev = store.events({ target: b2.id }).find((e) => e.type === 'update');
  assert.deepEqual([ev.actor, ev.before.role, ev.after.role, ev.after.corps], [boss.id, 'admin', 'editor', ['th']]);
  // 다시 관리자로 (승격)
  r = await call('POST', `/api/v1/accounts/${b2.id}/update`, { sid: sid.admin, body: { role: 'admin' } });
  assert.deepEqual([r.status, r.json.account.role, r.json.account.corps], [200, 'admin', []]);
  // 이름 · 팀만 저장하면 메일 없음
  sent.length = 0;
  assert.equal((await call('POST', `/api/v1/accounts/${b2.id}/update`, { sid: sid.admin, body: { role: 'admin', team: 'HQ' } })).status, 200);
  await new Promise((res) => setTimeout(res, 50));
  assert.deepEqual(sent.map((m) => m.subject), [], 'no email when nothing about access changed');
  // 다른 관리자 중지 · 다시 활성 (B 가 A 를)
  const sidB2 = store.newSession(b2.id);
  assert.equal((await call('POST', `/api/v1/accounts/${boss.id}/suspend`, { sid: sidB2 })).status, 200, 'an admin suspends another admin');
  assert.deepEqual(await mailsTo('boss@lge.com'), ['Your CLIA account is suspended']);
  assert.equal(store.events({ target: boss.id }).find((e) => e.type === 'suspend').actor, b2.id);
  // B 는 이제 마지막 활성 관리자: 자기 강등 409 · 자기 중지 409
  assert.equal((await call('POST', `/api/v1/accounts/${b2.id}/update`, { sid: sidB2, body: { role: 'manager', corps: ['th'] } })).json.code, 'last_admin');
  r = await call('POST', `/api/v1/accounts/${b2.id}/suspend`, { sid: sidB2 });
  assert.deepEqual([r.status, r.json.code], [409, 'last_admin']);
  assert.equal((await call('POST', `/api/v1/accounts/${boss.id}/activate`, { sid: sidB2 })).status, 200);
  // 관리자가 둘이면: 자기 중지는 여전히 409 (self) · 자기 강등은 된다 (다른 관리자가 있으니)
  r = await call('POST', `/api/v1/accounts/${b2.id}/suspend`, { sid: sidB2 });
  assert.deepEqual([r.status, r.json.code], [409, 'self']);
  r = await call('POST', `/api/v1/accounts/${b2.id}/update`, { sid: sidB2, body: { role: 'manager', corps: ['th'] } });
  assert.deepEqual([r.status, r.json.account.role], [200, 'manager'], 'self-demotion is allowed while another admin is active');
  // 이제 boss 가 마지막 관리자: 강등 409
  const sidA = store.newSession(boss.id);
  assert.equal((await call('POST', `/api/v1/accounts/${boss.id}/update`, { sid: sidA, body: { role: 'editor', corps: ['th'] } })).json.code, 'last_admin');
});

test('child processes the server starts (slice drawing, crawl) get the internal key for the server\'s own API', () => {
  // 2026-12-07 staging AUTH_MODE=on: 그리기의 이미지 사본 요청이 머리 없이 401 → lg.com 이미지 전부 빈칸
  const guard = require('../auth/guard');
  const key = guard.internalHeaders()['x-clia-internal'];
  assert.ok(key && key.length >= 32);
  assert.equal(process.env.CLIA_INTERNAL, key);
  assert.equal(guard.identify({ get: (h) => (h === 'x-clia-internal' ? process.env.CLIA_INTERNAL : ''), headers: {} }).kind, 'system');
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'crawler-routes.js'), 'utf8');
  assert.match(src, /\/api\/v1\/fullshot`, \{ method: 'POST', headers: \{ 'Content-Type': 'application\/json', \.\.\.require\('\.\/auth\/guard'\)\.internalHeaders\(\) \}/);
});

test('sign-up lists show only active accounts\' teams and companies (rejected · pending · suspended never, old saved lists dropped); LGE HQ corporation in sign-up, admin screens and mails (2026-12-10)', async (t) => {
  const sent = [];
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  global.fetch = async (u, o) => { if (String(u) === 'https://api.resend.com/emails') { sent.push(JSON.parse(o.body)); return new Response('{"id":"fake"}'); } return realFetch(u, o); };
  const envs = ['RESEND_API_KEY', 'CLIA_MAIL_FROM', 'AUTH_ADMIN_EMAILS', 'AUTH_EMAIL_VERIFY'], old = Object.fromEntries(envs.map((k) => [k, process.env[k]]));
  t.after(() => { for (const k of envs) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
  process.env.RESEND_API_KEY = 'test-placeholder'; process.env.CLIA_MAIL_FROM = 'clia@example.test'; delete process.env.AUTH_ADMIN_EMAILS; process.env.AUTH_EMAIL_VERIFY = '0';
  // 운영처럼: 예전 코드가 저장해 둔 목록에 거절된 테스트 가입의 값이 이미 들어 있다
  store._reset();
  fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.mkdirSync(process.env.AUTH_DIR, { recursive: true });
  fs.writeFileSync(path.join(process.env.AUTH_DIR, 'accounts.json'), JSON.stringify({ rolesV: 4, accounts: [
    { id: 'u_old', email: 'old-test@lge.com', name: 'TEST 테스트 메일', team: 'TEST 테스트 메일 - 무시해 주세요', corporation: 'other', company: 'TEST 테스트 메일', status: 'rejected', role: null, corps: [] },
  ], lists: { teams: ['D2C Contents', 'OBS', 'AX Contents', 'TEST 테스트 메일 - 무시해 주세요'], companies: ['TEST 테스트 메일'] } }));
  t.mock.method(cstore, 'putBuffer', async () => {}); t.mock.method(cstore, 'getBuffer', async () => null);
  await store.load();
  process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com';   // 불러온 뒤에 — 가입하면 바로 관리자 (이름 · 팀 HQ 와 함께)
  const boss = (await store.signup({ email: 'boss@lge.com', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ' })).account;
  const adminSid = store.newSession(boss.id);
  const { call } = await app(t, 'on');
  const lists = async () => (await call('GET', '/api/v1/auth/lists')).json;
  assert.deepEqual(await lists(), { teams: ['D2C Contents', 'OBS', 'AX Contents', 'HQ'], companies: [] }, 'a value saved by the old code from a rejected sign-up is not shown');
  const su = async (email, team, corporation, company) => (await call('POST', '/api/v1/auth/signup', { body: { email, firstName: 'A', lastName: 'B', team, corporation, company, password: 'long enough 1', password2: 'long enough 1', lang: 'en' } })).json.user;
  const id = (e) => store.byEmail(e).id;
  await su('rej@lge.com', 'TEST 테스트 메일 - 무시해 주세요', 'other', 'TEST 테스트 메일');
  await su('wait@lge.com', 'Waiting Team', 'other', 'Waiting Studio');
  await su('gone@lge.com', 'Gone Team', 'other', 'Gone Studio');
  await su('live@lge.com', 'Live Team', 'other', 'Live Studio');
  assert.deepEqual(await lists(), { teams: ['D2C Contents', 'OBS', 'AX Contents', 'HQ'], companies: [] }, 'what someone typed at sign-up is not shown to others before approval');
  await call('POST', `/api/v1/accounts/${id('rej@lge.com')}/reject`, { sid: adminSid });
  for (const e of ['gone@lge.com', 'live@lge.com']) await call('POST', `/api/v1/accounts/${id(e)}/approve`, { sid: adminSid, body: { role: 'editor', corps: ['th'] } });
  await call('POST', `/api/v1/accounts/${id('gone@lge.com')}/suspend`, { sid: adminSid });
  const L = await lists();
  assert.deepEqual(L, { teams: ['D2C Contents', 'OBS', 'AX Contents', 'HQ', 'Live Team'], companies: ['Live Studio'] }, 'only active accounts (+ the three preset teams)');
  assert.ok(!JSON.stringify(L).includes('TEST'));
  // 오타 · 띄어쓰기 합치기는 승인된 이름으로
  let u = await su('typo@lge.com', ' live-team ', 'other', 'Live Studoi'); assert.deepEqual([u.team, u.company], ['Live Team', 'Live Studio']);
  u = await su('rej2@lge.com', 'TEST 테스트 메일 - 무시해 주세요', 'other', 'TEST 테스트 메일'); assert.equal(u.team, 'TEST 테스트 메일 - 무시해 주세요', 'a rejected value is not a known name — kept as typed for that person only');
  // LGE HQ: 가입 목록 · 저장값 · 메일 · 승인 (담당 법인은 승인하면서 관리자가 — 미리 고른 법인 없음)
  assert.ok(roles.ORGS.includes('hq')); assert.equal(roles.ORG_NAME.hq, 'LGE HQ'); assert.equal(roles.ORG_NAME.th, 'LGETH'); assert.equal(roles.ORG_NAME.hsad, 'HSAD');
  assert.ok(!roles.CORPS.includes('hq'), 'HQ is where someone works, not a corporation scope');
  u = await su('judy@lge.com', 'D2C Contents team', 'hq');
  assert.deepEqual([u.corporation, u.company, u.team, u.status], ['hq', '', 'D2C Contents team', 'pending']);
  assert.equal(store.byEmail('judy@lge.com').requestedCorp, '', 'no corporation pre-ticked for HQ');
  for (let i = 0; i < 50 && !sent.some((m) => m.to[0] === 'judy@lge.com'); i++) await new Promise((r) => setTimeout(r, 10));
  assert.match(sent.find((m) => m.to[0] === 'judy@lge.com').text, /Corporation: LGE HQ\n/, 'sign-up received mail');
  assert.match(sent.find((m) => m.subject === 'New CLIA sign-up: A B' && m.text.includes('judy@lge.com')).text, /Corporation: LGE HQ\n/, 'admin alert mail');
  assert.equal((await su('typed-hq@lge.com', 'X', 'other', 'LG Electronics HQ')).corporation, 'hq', 'typed HQ becomes the LGE HQ choice');
  const r = await call('POST', `/api/v1/accounts/${id('judy@lge.com')}/approve`, { sid: adminSid, body: { role: 'viewer', corps: ['uk', 'de', 'th', 'sg', 'sa'], org: 'hq' } });
  assert.deepEqual([r.json.account.role, r.json.account.corporation, r.json.account.org], ['viewer', 'hq', 'hq']);
  for (let i = 0; i < 50 && !sent.some((m) => m.subject === 'Your CLIA account is approved' && m.to[0] === 'judy@lge.com'); i++) await new Promise((r2) => setTimeout(r2, 10));
  const ok = sent.find((m) => m.to[0] === 'judy@lge.com' && /approved/i.test(m.subject));
  assert.match(ok.text, /Corporation: LGE HQ\n/, 'the approval email shows where they work');
  assert.match(ok.text, /Role: Viewer\n/);
  // 화면: 가입 목록 · 계정 관리 · 내 계정이 같은 이름
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(src('auth/index.html'), /<option value="hq"[^>]*>LGE HQ<\/option>|value="hq"\$\{[^}]*\}>LGE HQ</);
  assert.match(src('admin/accounts/index.html'), /hq:'LGE HQ'/);
  assert.match(src('admin/accounts/index.html'), /const GUESS=\{[^}]*hq:'hq'/, 'the approval window guesses group LGE HQ');
  assert.match(src('shared/clia-account.js'), /hq: 'LGE HQ'/);
});

test('HSAD TH (HSAD Thailand, 2026-12-10): sign-up choice after HSAD, group HSAD TH (2026-12-11, was Production company), Thailand pre-ticked for the admin (changeable), same name in admin screens, My account and mails; typed "HSAD Thailand" becomes it', async (t) => {
  const sent = [];
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  global.fetch = async (u, o) => { if (String(u) === 'https://api.resend.com/emails') { sent.push(JSON.parse(o.body)); return new Response('{"id":"fake"}'); } return realFetch(u, o); };
  const envs = ['RESEND_API_KEY', 'CLIA_MAIL_FROM', 'AUTH_ADMIN_EMAILS', 'AUTH_EMAIL_VERIFY'], old = Object.fromEntries(envs.map((k) => [k, process.env[k]]));
  t.after(() => { for (const k of envs) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
  process.env.RESEND_API_KEY = 'test-placeholder'; process.env.CLIA_MAIL_FROM = 'clia@example.test'; delete process.env.AUTH_ADMIN_EMAILS; process.env.AUTH_EMAIL_VERIFY = '0';
  await fresh(t);
  process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com';
  const boss = (await store.signup({ email: 'boss@lge.com', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ' })).account;
  const adminSid = store.newSession(boss.id);
  const { call } = await app(t, 'on');
  assert.deepEqual(roles.ORGS, ['uk', 'de', 'th', 'sg', 'sa', 'hq', 'hsad', 'hsadth', 'other'], 'order: LG corporations · LGE HQ · HSAD · HSAD TH · Others');
  assert.equal(roles.ORG_NAME.hsadth, 'HSAD TH');
  assert.ok(!roles.CORPS.includes('hsadth'));
  const su = async (email, corporation, company) => (await call('POST', '/api/v1/auth/signup', { body: { email, firstName: 'Somchai', lastName: 'K', team: 'Shopee TH', corporation, company, password: 'long enough 1', password2: 'long enough 1', lang: 'en' } })).json.user;
  let u = await su('somchai@hsad.example', 'hsadth');
  assert.deepEqual([u.corporation, u.company, u.status], ['hsadth', '', 'pending']);
  assert.equal(store.byEmail('somchai@hsad.example').requestedCorp, 'th', 'Thailand is pre-ticked in the approval window');
  for (const typed of ['HSAD Thailand', 'HSAD TH', 'hsad-th']) assert.equal((await su(`t${sent.length}-${typed.replace(/\W/g, '')}@hsad.example`, 'other', typed)).corporation, 'hsadth', typed);
  assert.equal((await su('plain@hsad.example', 'other', 'HSAD')).corporation, 'hsad', 'plain HSAD stays HSAD');
  for (let i = 0; i < 50 && !sent.some((m) => m.to[0] === 'somchai@hsad.example'); i++) await new Promise((r) => setTimeout(r, 10));
  assert.match(sent.find((m) => m.to[0] === 'somchai@hsad.example').text, /Corporation: HSAD TH\n/, 'sign-up received mail');
  assert.match(sent.find((m) => m.to[0] === 'boss@lge.com' && m.text.includes('somchai@hsad.example')).text, /Corporation: HSAD TH\n/, 'admin alert mail');
  // 관리자는 승인 때 법인을 바꿀 수 있다 (태국 + 싱가포르)
  const r = await call('POST', `/api/v1/accounts/${store.byEmail('somchai@hsad.example').id}/approve`, { sid: adminSid, body: { role: 'editor', corps: ['th', 'sg'], org: 'publisher' } });
  assert.deepEqual([r.json.account.corporation, r.json.account.org, r.json.account.corps], ['hsadth', 'publisher', ['th', 'sg']]);
  for (let i = 0; i < 50 && !sent.some((m) => m.to[0] === 'somchai@hsad.example' && /approved/i.test(m.subject)); i++) await new Promise((r2) => setTimeout(r2, 10));
  const ok = sent.find((m) => m.to[0] === 'somchai@hsad.example' && /approved/i.test(m.subject));
  assert.match(ok.text, /Corporation: HSAD TH\n/); assert.match(ok.text, /Corporation access: Thailand, Singapore\n/);
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(src('auth/index.html'), /<option value="hsad"[^`]*HSAD<\/option><option value="hsadth"[^`]*>HSAD TH<\/option>/, 'sign-up: HSAD TH right after HSAD');
  assert.match(src('admin/accounts/index.html'), /hsadth:'HSAD TH'/);
  assert.match(src('admin/accounts/index.html'), /o\('hq','LGE HQ'\)\}\$\{o\('hsad','HSAD'\)\}\$\{o\('hsadth','HSAD TH'\)\}/, 'invite · manage windows: LGE HQ · HSAD · HSAD TH');
  assert.match(src('admin/accounts/index.html'), /hsadth:'hsadth'/, 'the approval window guesses group HSAD TH (2026-12-11 — was Production company)');
  assert.match(src('shared/clia-account.js'), /hsadth: 'HSAD TH'/);
});

test('admins set an account\'s corporation in Manage (2026-12-10): seeded admins start empty ("—", not filled in); update takes corporation · company, checks it, records "corp_change", sends no email, leaves group and corporation access alone', async (t) => {
  const sent = [];
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  global.fetch = async (u, o) => { if (String(u) === 'https://api.resend.com/emails') { sent.push(JSON.parse(o.body)); return new Response('{"id":"fake"}'); } return realFetch(u, o); };
  const envs = ['RESEND_API_KEY', 'CLIA_MAIL_FROM', 'AUTH_ADMIN_EMAILS', 'AUTH_EMAIL_VERIFY'], old = Object.fromEntries(envs.map((k) => [k, process.env[k]]));
  t.after(() => { for (const k of envs) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
  process.env.RESEND_API_KEY = 'test-placeholder'; process.env.CLIA_MAIL_FROM = 'clia@example.test'; process.env.AUTH_EMAIL_VERIFY = '0';
  process.env.AUTH_ADMIN_EMAILS = 'ann.admin@hsad.example,bo.admin@hsad.example,cy.admin@lge.example';   // 운영처럼: 시스템이 만든 관리자 (소속 없음)
  await fresh(t);
  const [ann, bo, cy] = ['ann.admin@hsad.example', 'bo.admin@hsad.example', 'cy.admin@lge.example'].map((e) => store.byEmail(e));
  assert.deepEqual([ann.corporation, bo.corporation, cy.corporation].map((x) => x || ''), ['', '', ''], 'seeded admins have no corporation');
  for (let i = 0; i < 30 && sent.length < 3; i++) await new Promise((r) => setTimeout(r, 10));
  sent.length = 0;   // 첫 관리자 초대 메일은 이 테스트와 무관
  const sid = store.newSession(ann.id);
  const { call } = await app(t, 'on');
  let r = await call('GET', '/api/v1/accounts', { sid });
  const view = (e) => r.json.accounts.find((a) => a.email === e);
  assert.equal(view('bo.admin@hsad.example').corporation, '', 'list shows "—" (empty) — nothing filled in automatically');
  assert.equal(roles.orgLabel(bo), '');
  // 소속만 바꾼다: HSAD · LGE HQ
  const upd = (who, body) => call('POST', `/api/v1/accounts/${who.id}/update`, { sid, body });
  r = await upd(bo, { role: 'admin', corps: [], org: '', corporation: 'hsad' });
  assert.equal(r.status, 200); assert.deepEqual([r.json.account.corporation, r.json.account.role, r.json.account.org], ['hsad', 'admin', '']);
  assert.equal(roles.orgLabel(store.byEmail('bo.admin@hsad.example')), 'HSAD', 'bulk Activity can show the corporation now');
  r = await upd(cy, { role: 'admin', corps: [], corporation: 'hq' });
  assert.equal(r.json.account.corporation, 'hq'); assert.equal(roles.orgLabel(store.byEmail('cy.admin@lge.example')), 'LGE HQ');
  const ev = store.events().filter((e) => e.target === cy.id && e.type === 'corp_change');
  assert.equal(ev.length, 1); assert.deepEqual([ev[0].actor, ev[0].before.corporation, ev[0].after.corporation], [ann.id, '', 'hq'], 'history: who, before, after');
  assert.ok(!store.events().some((e) => e.target === cy.id && e.type === 'update'), 'only the corporation changed — one history line, not an access change');
  // 다른 사람 (에디터 · 태국 · 그룹 법인): 소속을 HSAD TH 로 바꿔도 그룹 · 볼 수 있는 법인은 그대로
  const ed = (await store.signup({ email: 'ed@lge.example', firstName: 'Ed', lastName: 'Kim', password: 'correct horse 1', corporation: 'th', team: 'OBS' })).account;
  await store.change(ann.id, ed.id, 'approve', { role: 'editor', corps: ['th', 'sg'], org: 'corp' });
  const edSid = store.newSession(ed.id);
  r = await upd(ed, { role: 'editor', corps: ['th', 'sg'], org: 'corp', corporation: 'hsadth' });
  assert.deepEqual([r.json.account.corporation, r.json.account.org, r.json.account.corps], ['hsadth', 'corp', ['th', 'sg']]);
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: edSid })).json.user.email, 'ed@lge.example', 'still signed in — access did not change');
  // 외부 제작사: 이름을 적는다 (가입처럼 — 적은 이름이 HSAD 면 HSAD)
  r = await upd(ed, { role: 'editor', corps: ['th', 'sg'], corporation: 'other', company: 'Bangkok Studio' });
  assert.deepEqual([r.json.account.corporation, r.json.account.company], ['other', 'Bangkok Studio']);
  r = await upd(ed, { role: 'editor', corps: ['th', 'sg'], corporation: 'other', company: 'H.S.A.D' });
  assert.deepEqual([r.json.account.corporation, r.json.account.company], ['hsad', ''], 'typed HSAD becomes HSAD and the company name goes');
  // 검사
  r = await upd(ed, { role: 'editor', corps: ['th'], corporation: 'mars' }); assert.deepEqual([r.status, r.json.code], [400, 'corp_required']);
  r = await upd(ed, { role: 'editor', corps: ['th'], corporation: 'other', company: ' ' }); assert.deepEqual([r.status, r.json.code], [400, 'company_required']);
  assert.deepEqual([store.byEmail('ed@lge.example').corporation, store.byEmail('ed@lge.example').corps], ['hsad', ['th', 'sg']], 'a refused change changes nothing');
  // 소속을 안 보내면 그대로
  r = await upd(ed, { role: 'editor', corps: ['th', 'sg'] }); assert.equal(r.json.account.corporation, 'hsad');
  await new Promise((r2) => setTimeout(r2, 50));
  assert.deepEqual(sent.filter((m) => m.subject !== "You're invited to CLIA").map((m) => m.subject), [], 'changing only the corporation sends no email (the seeded admins\' first invites arrive on their own)');
  assert.equal(store.byEmail('ann.admin@hsad.example').corporation || '', '', 'the other seeded admin stays empty');
});

// Group 보기 이름 (2026-12-10 장혁님): 저장값(hsad · corp · bu · hq · publisher) · 권한은 그대로, 이름만.
//   HSAD TH 는 제작사(Production company) — 다른 나라 제작사도 같은 그룹(아직 가입 전). Group 이 비면 소속에서 짐작해 미리 고른다.
test('group names: HSAD HQ · LGE Subsidiary · LGE HQ · Production company (BU removed); the guessed group follows the corporation (2026-12-10)', () => {
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.deepEqual(roles.ORG_TYPES, ['hsad', 'hsadth', 'corp', 'hq', 'publisher', 'agency'], 'stored values (BU removed 2026-12-10 · HSAD TH and Agency 2026-12-11)');
  assert.deepEqual(roles.ORG_LABEL.en, { hsad: 'HSAD HQ', hsadth: 'HSAD TH', corp: 'LGE Subsidiary', hq: 'LGE HQ', publisher: 'Production company', agency: 'Agency' });
  assert.deepEqual(roles.ORG_LABEL.ko, { hsad: 'HSAD HQ', hsadth: 'HSAD TH', corp: 'LGE 법인', hq: 'LGE HQ', publisher: '제작사', agency: '대행사' });
  assert.deepEqual(['th', 'de', 'ar'].map((L) => [roles.ORG_LABEL[L].hsadth, roles.ORG_LABEL[L].agency]), [['HSAD TH', 'เอเจนซี่'], ['HSAD TH', 'Agentur'], ['HSAD TH', 'وكالة']]);
  for (const L of ['th', 'de', 'ar']) {
    assert.deepEqual(Object.keys(roles.ORG_LABEL[L]), roles.ORG_TYPES, L + ': no BU');
    assert.deepEqual([roles.ORG_LABEL[L].hsad, roles.ORG_LABEL[L].hq], ['HSAD HQ', 'LGE HQ'], L);
    assert.match(roles.ORG_LABEL[L].corp, /LGE/, L);
  }
  // 제작사 = 가입 화면 Others 의 「Production company」 와 같은 말 (한국어만 장혁님 말 「제작사」)
  const signup = src('auth/index.html');
  for (const L of ['en', 'th', 'de', 'ar']) assert.ok(signup.includes(`other:'${roles.ORG_LABEL[L].publisher}'`), L);
  const html = src('admin/accounts/index.html');
  assert.match(html, /const ORG=\{en:\{hsad:'HSAD HQ',hsadth:'HSAD TH',corp:'LGE Subsidiary',hq:'LGE HQ',publisher:'Production company',agency:'Agency'\},ko:\{hsad:'HSAD HQ',hsadth:'HSAD TH',corp:'LGE 법인',hq:'LGE HQ',publisher:'제작사',agency:'대행사'\}\};/);
  // 짐작: HSAD → HSAD HQ · HSAD TH → 제작사 · LGExx → LGE 법인 · LGE HQ → LGE HQ · Others 회사 → 제작사 · 이미 고른 그룹은 그대로
  const lines = html.split('\n').filter((l) => /^const (GUESS|orgGuess)=/.test(l)).map((l) => l.replace(/^const /, '').replace(/;\s*\/\/.*$/, ';'));
  const ctx = { CORPS: { uk: 1, de: 1, th: 1, sg: 1, sa: 1 } };
  require('node:vm').runInNewContext(lines.join('\n'), ctx);
  const g = (a) => ctx.orgGuess(a);
  assert.deepEqual(['hsad', 'hsadth', 'uk', 'de', 'th', 'sg', 'sa', 'hq'].map((c) => g({ corporation: c })), ['hsad', 'hsadth', 'corp', 'corp', 'corp', 'corp', 'corp', 'hq']);
  assert.equal(g({ corporation: 'other', company: 'Bangkok Studio' }), 'publisher');
  assert.equal(g({ corporation: 'other', company: '' }), '');
  assert.equal(g({ corporation: '' }), '');
  assert.equal(g({ corporation: 'hsadth', org: 'hq' }), 'hq', 'a saved group wins');
  assert.match(html, /const ORG_TYPES=\['hsad','hsadth','corp','hq','publisher','agency'\];/, 'admin Group list: 6 (no BU · HSAD TH · Agency)');
});

test('join links (2026-12-10): admin makes a shared link (corporation + role + expiry, no admin), people sign up with the email code and start active with that role and corporation; expired · turned off · taken email; list and joins count', async (t) => {
  const sent = [];
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  global.fetch = async (u, o) => { if (String(u) === 'https://api.resend.com/emails') { sent.push(JSON.parse(o.body)); return new Response('{"id":"fake"}'); } return realFetch(u, o); };
  const envs = ['RESEND_API_KEY', 'CLIA_MAIL_FROM', 'AUTH_EMAIL_VERIFY', 'AUTH_SIGNUP_CODE'], old = Object.fromEntries(envs.map((k) => [k, process.env[k]]));
  t.after(() => { for (const k of envs) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
  process.env.RESEND_API_KEY = 'test-placeholder'; process.env.CLIA_MAIL_FROM = 'clia@example.test'; delete process.env.AUTH_EMAIL_VERIFY; process.env.AUTH_SIGNUP_CODE = '1';   // 가입 코드를 켠 때
  await fresh(t);
  const { call } = await app(t, 'on');
  const { sid, boss } = await people(t);
  const sidOf = (r) => (/clia_sid=([^;]+)/.exec(r.headers.get('set-cookie') || '') || [])[1];
  const codeOf = (to) => /: (\d{6})/.exec(sent.filter((m) => m.to[0] === to).at(-1).text)[1];
  // 관리자만 · admin 역할 금지 · 소속은 LGE 법인 · HSAD TH 만 · 만료 1~30일 (기본 14)
  assert.equal((await call('POST', '/api/v1/accounts/join-links', { sid: sid.manager, body: { corporation: 'th', role: 'manager' } })).status, 403);
  assert.equal((await call('POST', '/api/v1/accounts/join-links', { body: { corporation: 'th', role: 'manager' } })).status, 401);
  assert.equal((await call('POST', '/api/v1/accounts/join-links', { sid: sid.admin, body: { corporation: 'th', role: 'admin' } })).json.code, 'bad_role');
  for (const corporation of ['hq', 'hsad', 'other', '']) assert.equal((await call('POST', '/api/v1/accounts/join-links', { sid: sid.admin, body: { corporation, role: 'editor' } })).json.code, 'corp_required', corporation);
  for (const days of [0, 31, 2.5, 'x']) assert.equal((await call('POST', '/api/v1/accounts/join-links', { sid: sid.admin, body: { corporation: 'th', role: 'editor', days } })).json.code, 'bad_days', String(days));
  let r = await call('POST', '/api/v1/accounts/join-links', { sid: sid.admin, body: { corporation: 'th', role: 'manager' } });
  assert.equal(r.status, 200);
  const mgr = r.json.link;
  assert.deepEqual([mgr.role, mgr.corporation, mgr.orgName, mgr.by, mgr.joins, mgr.state], ['manager', 'th', 'LGETH', 'Boss Kim', 0, 'on']);
  assert.ok(Math.abs(mgr.exp - (Date.now() + 14 * 864e5)) < 60e3, 'two weeks by default');
  const tokOf = (l) => /\/auth\/#join=([A-Za-z0-9_-]{32})$/.exec(l.url)[1];
  const mt = tokOf(mgr);
  const ed = (await call('POST', '/api/v1/accounts/join-links', { sid: sid.admin, body: { corporation: 'hsadth', role: 'editor', days: 30 } })).json.link;
  const et = tokOf(ed);
  // 링크 화면: 역할 · 소속 (로그인 없이)
  r = await call('GET', '/api/v1/auth/join?token=' + mt);
  assert.equal(r.status, 200); assert.deepEqual([r.json.role, r.json.corporation, r.json.orgName], ['manager', 'th', 'LGETH']);
  assert.equal((await call('GET', '/api/v1/auth/join?token=not-a-real-token-at-all-xxxxxxxx')).status, 410);
  // 가입: 메일 6자리 코드는 그대로 · 적은 소속(uk)은 무시 · 바로 활성 (승인 대기 · 관리자 알림 없음)
  const P = { firstName: 'Somchai', lastName: 'Jaidee', team: 'TH OBS', corporation: 'uk', password: 'somchai pass 1', password2: 'somchai pass 1' };
  assert.equal((await call('POST', '/api/v1/auth/signup', { body: { ...P, email: 'somchai@lge.com', join: mt } })).json.code, 'code_required');
  assert.equal((await call('POST', '/api/v1/auth/signup/code', { body: { email: 'somchai@lge.com' } })).status, 200);
  const before = sent.length;
  r = await call('POST', '/api/v1/auth/signup', { body: { ...P, email: 'somchai@lge.com', code: codeOf('somchai@lge.com'), join: mt } });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.user.status, r.json.user.role, r.json.user.corps, r.json.user.corporation, r.json.user.org, r.json.user.needsCorp], ['active', 'manager', ['th'], 'th', 'corp', false]);
  assert.equal(sent.length, before, 'no pending / admin emails for a join link sign-up');
  const so = sidOf(r);
  r = await call('GET', '/api/v1/auth/me', { sid: so });
  assert.deepEqual([r.json.user.role, r.json.user.orgLabel, r.json.user.caps.includes('review.approve')], ['manager', 'LGE TH', true]);
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${J}`, { sid: so })).status !== 403, true, 'can open a TH job right away');
  const acc = store.byEmail('somchai@lge.com');
  assert.deepEqual([acc.approvedBy, acc.joinLink], [boss.id, mgr.id]);
  assert.ok(store.events({ target: acc.id }).some((e) => e.type === 'signup' && e.via === 'join' && e.link === mgr.id && e.role === 'manager'));
  // HSAD TH 에디터 링크 → 소속 HSAD TH · 담당 법인 th · 제작사
  assert.equal((await call('POST', '/api/v1/auth/signup/code', { body: { email: 'mina@hsad.co.th' } })).status, 200);
  r = await call('POST', '/api/v1/auth/signup', { body: { ...P, firstName: 'Mina', email: 'mina@hsad.co.th', code: codeOf('mina@hsad.co.th'), join: et } });
  assert.deepEqual([r.json.user.status, r.json.user.role, r.json.user.corps, r.json.user.corporation, r.json.user.org], ['active', 'editor', ['th'], 'hsadth', 'hsadth']);
  r = await call('GET', '/api/v1/auth/me', { sid: sidOf(r) });
  assert.equal(r.json.user.orgLabel, 'HSAD TH');
  // 이미 가입된 메일: 코드부터 409 (화면은 로그인 안내)
  assert.equal((await call('POST', '/api/v1/auth/signup/code', { body: { email: 'somchai@lge.com' } })).status, 409);
  // 목록: 가입 수 · 만든 사람
  r = await call('GET', '/api/v1/accounts/join-links', { sid: sid.admin });
  assert.deepEqual(r.json.links.map((l) => [l.role, l.orgName, l.joins, l.state]), [['editor', 'HSAD TH', 1, 'on'], ['manager', 'LGETH', 1, 'on']]);
  assert.equal(r.json.maxDays, 30);
  assert.equal((await call('GET', '/api/v1/accounts/join-links', { sid: sid.editor })).status, 403);
  // 끄기 → 링크 화면 410 · 가입 410 (코드는 쓰지 않는다)
  assert.equal((await call('POST', `/api/v1/accounts/join-links/${mgr.id}/off`, { sid: sid.manager })).status, 403);
  r = await call('POST', `/api/v1/accounts/join-links/${mgr.id}/off`, { sid: sid.admin });
  assert.deepEqual([r.json.link.state, r.json.link.offBy], ['off', 'Boss Kim']);
  assert.equal((await call('GET', '/api/v1/auth/join?token=' + mt)).status, 410);
  assert.equal((await call('POST', '/api/v1/auth/signup/code', { body: { email: 'late@lge.com' } })).status, 200);
  const lateCode = codeOf('late@lge.com');
  r = await call('POST', '/api/v1/auth/signup', { body: { ...P, email: 'late@lge.com', code: lateCode, join: mt } });
  assert.deepEqual([r.status, r.json.code], [410, 'link_invalid']);
  assert.equal(store.byEmail('late@lge.com'), null);
  // 만료 → 410 (목록에는 expired)
  const ex = (await call('POST', '/api/v1/accounts/join-links', { sid: sid.admin, body: { corporation: 'sg', role: 'viewer', days: 1 } })).json.link;
  const real = Date.now; t.after(() => { Date.now = real; });
  Date.now = () => real() + 864e5 + 1000;
  assert.equal((await call('GET', '/api/v1/auth/join?token=' + tokOf(ex))).status, 410);
  r = await call('POST', '/api/v1/auth/signup', { body: { ...P, email: 'late@lge.com', code: lateCode, join: tokOf(ex) } });
  assert.equal(r.status, 410);
  assert.equal((await call('GET', '/api/v1/accounts/join-links', { sid: sid.admin })).json.links.find((l) => l.id === ex.id).state, 'expired');
  Date.now = real;
  // 일반 가입은 그대로 (승인 대기)
  r = await call('POST', '/api/v1/auth/signup', { body: { ...P, email: 'late@lge.com', code: lateCode } });
  assert.deepEqual([r.status, r.json.user.status, r.json.user.role], [200, 'pending', null]);
});

test('sign-up without the email code (2026-12-11, default): join link → active with the link role and corporation, normal sign-up → still pending; no code mail; taken email, turned-off link, attempt limit; history says "no email code"; password change still asks for a code; AUTH_SIGNUP_CODE=1 brings the code back', async (t) => {
  const sent = [];
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  global.fetch = async (u, o) => { if (String(u) === 'https://api.resend.com/emails') { sent.push(JSON.parse(o.body)); return new Response('{"id":"fake"}'); } return realFetch(u, o); };
  const envs = ['RESEND_API_KEY', 'CLIA_MAIL_FROM', 'AUTH_EMAIL_VERIFY', 'AUTH_SIGNUP_CODE'], old = Object.fromEntries(envs.map((k) => [k, process.env[k]]));
  t.after(() => { for (const k of envs) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
  process.env.RESEND_API_KEY = 'test-placeholder'; process.env.CLIA_MAIL_FROM = 'clia@example.test'; delete process.env.AUTH_EMAIL_VERIFY; delete process.env.AUTH_SIGNUP_CODE;
  await fresh(t);
  const { call } = await app(t, 'on');
  const { sid } = await people(t);
  const sidOf = (r) => (/clia_sid=([^;]+)/.exec(r.headers.get('set-cookie') || '') || [])[1];
  const me = (await call('GET', '/api/v1/auth/me')).json;
  assert.equal(me.signupCode, false, 'sign-up code is off by default'); assert.equal(me.verify, true, 'password codes stay on');
  const link = (await call('POST', '/api/v1/accounts/join-links', { sid: sid.admin, body: { corporation: 'th', role: 'manager' } })).json.link;
  const token = link.url.split('#join=')[1];
  const PW = { password: 'long enough 1', password2: 'long enough 1' };
  sent.length = 0;
  assert.equal((await call('POST', '/api/v1/auth/signup/code', { body: { email: 'somchai@lge.com' } })).json.off, true, 'the code route sends nothing');
  // 초대 링크: 코드 없이 바로 활성 · 역할 · 법인은 링크 값
  let r = await call('POST', '/api/v1/auth/signup', { body: { firstName: 'Somchai', lastName: 'J', team: 'TH D2C', corporation: 'uk', email: 'somchai@lge.com', ...PW, join: token } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.user.status, 'active'); assert.equal(r.json.user.role, 'manager'); assert.deepEqual(r.json.user.corps, ['th']); assert.equal(r.json.user.corporation, 'th');
  assert.equal(sent.length, 0, 'no email at all');
  const joined = r.json.user;
  assert.equal((await call('GET', '/api/v1/auth/me', { sid: sidOf(r) })).json.user.status, 'active');
  let ev = (await call('GET', `/api/v1/accounts/${joined.id}/events`, { sid: sid.admin })).json.events.find((e) => e.type === 'signup');
  assert.equal(ev.via, 'join'); assert.equal(ev.noCode, true, 'history: joined by link, no email code');
  // 이미 가입한 메일 · 끈 링크
  r = await call('POST', '/api/v1/auth/signup', { body: { firstName: 'S', lastName: 'J', team: 'TH D2C', email: 'Somchai@LGE.com', ...PW, join: token } });
  assert.equal(r.status, 409); assert.equal(r.json.code, 'email_taken');
  await call('POST', `/api/v1/accounts/join-links/${link.id}/off`, { sid: sid.admin });
  r = await call('POST', '/api/v1/auth/signup', { body: { firstName: 'N', lastName: 'K', team: 'TH D2C', email: 'nida@lge.com', ...PW, join: token } });
  assert.equal(r.status, 410); assert.equal(r.json.code, 'link_invalid');
  // 일반 가입: 코드 없이 · 승인 대기 그대로 (관리자 알림은 지금처럼)
  r = await call('POST', '/api/v1/auth/signup', { body: { firstName: 'Mina', lastName: 'Lee', team: 'TH OBS', corporation: 'hsadth', email: 'mina@lge.com', ...PW } });
  assert.equal(r.status, 200); assert.equal(r.json.user.status, 'pending'); assert.equal(r.json.user.role, null);
  assert.ok(!sent.some((m) => /code/i.test(m.subject)), 'no code mail');
  ev = (await call('GET', `/api/v1/accounts/${r.json.user.id}/events`, { sid: sid.admin })).json.events.find((e) => e.type === 'signup');
  assert.equal(ev.noCode, true); assert.ok(!ev.via);
  assert.equal((await call('GET', '/api/v1/products', { sid: sidOf(r) })).json.code, 'pending', 'pending still blocks everything');
  // 비밀번호 바꾸기는 코드 그대로
  const li = await call('POST', '/api/v1/auth/login', { body: { email: 'somchai@lge.com', password: 'long enough 1' } });
  assert.equal((await call('POST', '/api/v1/auth/password', { sid: sidOf(li), body: { current: 'long enough 1', next: 'new password 22' } })).json.code, 'code_required');
  // 시도 제한: 주소당 한 시간 20번 (코드 보내기와 같은 수)
  let last;
  for (let i = 0; i < 21; i++) last = await call('POST', '/api/v1/auth/signup', { body: { firstName: 'X', lastName: 'Y', team: 'T', corporation: 'th', email: `x${i}@lge.com`, ...PW } });
  assert.equal(last.status, 429); assert.equal(last.json.code, 'rate_limited');
  // AUTH_SIGNUP_CODE=1 이면 코드가 다시 필요
  process.env.AUTH_SIGNUP_CODE = '1';
  assert.equal((await call('GET', '/api/v1/auth/me')).json.signupCode, true);
  r = await call('POST', '/api/v1/auth/signup', { body: { firstName: 'Z', lastName: 'Z', team: 'T', corporation: 'th', email: 'zz@lge.com', ...PW } });
  assert.equal(r.json.code, 'code_required');
});

test('sign-up and join pages: the code button and field show only when the server turns the sign-up code on; the email field stays', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'auth', 'index.html'), 'utf8');
  assert.match(html, /const emailHtml=\(\)=>ME\.signupCode\?/);
  assert.equal((html.match(/emailHtml\(\)/g) || []).length, 2, 'used by sign-up and join');
  assert.equal((html.match(/if\(ME\.signupCode\)wireCode\('sc','\/api\/v1\/auth\/signup\/code'/g) || []).length, 2);
});

test('HSAD TH group (2026-12-11): HSAD TH accounts in group Production company move to group HSAD TH on load (once, recorded); an admin\'s own choice of Production company stays; invites accepted later move too; join links and admin changes keep working; access does not change', async (t) => {
  await fresh(t);
  const dir = process.env.AUTH_DIR;
  const acc = (id, extra) => ({ id, email: id + '@x.example', name: id, role: 'editor', corps: ['th'], status: 'active', corporation: 'hsadth', team: 'OBS', createdAt: 1, updatedAt: 1, failed: 0, lockUntil: 0, ...extra });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify({ rolesV: 4, accounts: [
    acc('u_auto', { org: 'publisher' }), acc('u_pick', { org: 'publisher' }), acc('u_kept', { org: 'publisher', orgKept: true }), acc('u_hsad', { org: 'hsad' }),
    acc('u_uk', { org: 'publisher', corporation: 'other', company: 'Bangkok Studio' }), acc('u_none', {}),
    { ...acc('u_inv', { org: 'publisher', corporation: '', name: '', team: '' }), pw: null, profileOpen: true },
  ] }));
  // 예전 기록: 관리자가 u_pick 을 다른 그룹에서 제작사로 직접 바꿨다
  fs.writeFileSync(path.join(dir, 'events.jsonl'), JSON.stringify({ at: 1, type: 'update', actor: 'u_boss', target: 'u_pick', before: { org: 'hsad' }, after: { org: 'publisher' } }) + '\n');
  store._reset(); await store.load();
  const org = (id) => store.byEmail(id + '@x.example').org;
  assert.deepEqual(['u_auto', 'u_pick', 'u_kept', 'u_hsad', 'u_uk', 'u_none', 'u_inv'].map(org), ['hsadth', 'publisher', 'publisher', 'hsad', 'publisher', undefined, 'publisher']);
  const ev = store.events({ target: store.byEmail('u_auto@x.example').id }).filter((e) => e.type === 'group_migrated');
  assert.equal(ev.length, 1); assert.deepEqual([ev[0].actor, ev[0].from, ev[0].to], ['system', 'publisher', 'hsadth']);
  assert.deepEqual(store.byEmail('u_auto@x.example').corps, ['th'], 'access unchanged');
  store._reset(); await store.load();
  assert.equal(store.events({}).filter((e) => e.type === 'group_migrated').length, 1, 'only once');
  // 초대를 나중에 받아 소속이 HSAD TH 가 되면 그 자리에서
  const inv = store.byEmail('u_inv@x.example');
  const link = await store.adminResetLink('u_boss', inv.id);
  const r = await store.useToken(link.link.token, 'invite password 1', { firstName: 'Nida', lastName: 'K', team: 'OBS', corporation: 'hsadth' });
  assert.ok(!r.error, JSON.stringify(r));
  assert.equal(store.byEmail('u_inv@x.example').org, 'hsadth');
  // 관리자가 지금 직접 제작사로 고르면 남는다 · 다른 값으로 바꾸면 표시가 풀린다
  const auto = store.byEmail('u_auto@x.example');
  await store.change('u_boss', auto.id, 'update', { role: 'editor', corps: ['th'], org: 'publisher' });
  assert.equal(store.byEmail('u_auto@x.example').orgKept, true);
  store._reset(); await store.load();
  assert.equal(store.byEmail('u_auto@x.example').org, 'publisher', 'admin choice kept');
  await store.change('u_boss', store.byEmail('u_auto@x.example').id, 'update', { role: 'editor', corps: ['th'], org: 'agency' });
  assert.deepEqual([store.byEmail('u_auto@x.example').org, store.byEmail('u_auto@x.example').orgKept], ['agency', undefined]);
  for (const r2 of Object.keys(roles.ROLES)) assert.equal(roles.can(r2, 'review.approve', 'agency'), roles.can(r2, 'review.approve'), 'group never changes access');
});
