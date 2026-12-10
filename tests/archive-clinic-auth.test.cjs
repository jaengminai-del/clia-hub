// PDP Clinic 주소 권한 (2026-12-03, #162 · 판정 1줄 추가): auth/roles.js 의 5줄 + :token 두 경로의 법인 확인 (archive.js corpOk)
//   Editor(operator) 는 자기 법인 묶음 OK · 다른 법인 403, Viewer 는 4개 다 403, 로그인 없음 401, ACCOUNTS off 면 지금처럼 열림.
//   합성 계정 · 임시 폴더만 (실제 메일 · 버킷 없음).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');

process.env.ACCOUNTS = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-clinic-auth-'));
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-clinic-auth-ar-'));
process.env.ARCHIVE_DIR = ROOT;
process.on('exit', () => { fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.rmSync(ROOT, { recursive: true, force: true }); });
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$)/.test(k)) delete process.env[k];
const store = require('../auth/store');
const guard = require('../auth/guard');
const cstore = require('../crawl-store');
const archive = require('../archive');

// 묶음 두 개: th · sg (같은 파일)
const FILE = Buffer.from('PK\x03\x04 synthetic xlsx bytes');
const SHA = require('node:crypto').createHash('sha256').update(FILE).digest('hex');
const TH = 'a'.repeat(24), SG = 'b'.repeat(24);
fs.mkdirSync(path.join(ROOT, 'archive/files'), { recursive: true }); fs.mkdirSync(path.join(ROOT, 'archive/clinic'), { recursive: true });
fs.writeFileSync(path.join(ROOT, `archive/files/${SHA}.xlsx`), FILE);
for (const [t, cc] of [[TH, 'th'], [SG, 'sg']]) fs.writeFileSync(path.join(ROOT, `archive/clinic/${t}.json`), JSON.stringify({ token: t, market: 'shopee', country: cc, pids: ['1234567'], missing: [], file: SHA, fileName: `x-${cc}.xlsx`, at: 1 }));

async function app(t, mode) {
  const old = process.env.AUTH_MODE; process.env.AUTH_MODE = mode;
  t.after(() => { if (old === undefined) delete process.env.AUTH_MODE; else process.env.AUTH_MODE = old; });
  const a = express();
  a.use(express.json());
  a.use(guard.middleware);
  a.use(archive.router);
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => { server.close(r); server.closeAllConnections(); }));
  const base = 'http://127.0.0.1:' + server.address().port;
  return async (method, p, { body, sid, raw } = {}) => {
    const r = await fetch(base + p, { method, redirect: 'manual', body: raw || (body ? JSON.stringify(body) : undefined),
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(sid ? { Cookie: `${guard.COOKIE}=${sid}` } : {}), Accept: 'application/json' } });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: r.status, json, text };
  };
}
async function people(t) {
  store._reset();
  fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.mkdirSync(process.env.AUTH_DIR, { recursive: true });
  t.mock.method(cstore, 'putBuffer', async () => {}); t.mock.method(cstore, 'getBuffer', async () => null); t.mock.method(cstore, 'enabled', () => false);
  await store.load();
  const env = process.env.AUTH_ADMIN_EMAILS; process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com';
  t.after(() => { if (env === undefined) delete process.env.AUTH_ADMIN_EMAILS; else process.env.AUTH_ADMIN_EMAILS = env; });
  const boss = (await store.signup({ email: 'boss@lge.com', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ' })).account;
  const sid = { admin: store.newSession(boss.id) };
  for (const r of ['operator', 'viewer']) {
    const a = (await store.signup({ email: `${r}@lge.com`, firstName: r, lastName: 'Test', password: 'correct horse 1', corporation: 'th', team: 'TH OBS' })).account;
    // 역할 이름: main 은 operator, staging(#155 · #157 직무 모델)은 editor — 둘 다에서 돌게
    const role = r === 'operator' && !require('../auth/roles').ROLES.operator ? 'editor' : r;
    assert.ok((await store.change(boss.id, a.id, 'approve', { role, corps: ['th'] })).account);
    sid[r] = store.newSession(a.id);
  }
  return sid;
}
const passed = (r) => ![401, 403].includes(r.status);

test('Clinic routes: Editor own corporation only, Viewer 403, anonymous 401 (AUTH_MODE=on)', async (t) => {
  const sid = await people(t);
  const call = await app(t, 'on');
  const four = (cc, tok) => [
    ['POST', `/api/v1/archive/upload?name=x.xlsx&country=${cc}&market=shopee`, { raw: Buffer.from('x') }],
    ['POST', '/api/v1/archive/clinic', { body: { market: 'shopee', country: cc, pids: ['1234567'] } }],
    ['GET', `/api/v1/archive/clinic/${tok}`, {}],
    ['GET', `/api/v1/archive/clinic/${tok}/file`, {}],
    ['POST', '/api/v1/archive/verdict', { body: { market: 'shopee', country: cc, pid: '1234567', v: 'good' } }],   // 사람 판정 (2026-12-03)
  ];
  // Editor (operator, TH 담당): TH 는 통과, SG 는 403
  for (const [m, p, o] of four('th', TH)) assert.ok(passed(await call(m, p, { ...o, sid: sid.operator })), `operator ${m} ${p}`);
  const own = await call('GET', `/api/v1/archive/clinic/${TH}`, { sid: sid.operator });
  assert.deepEqual([own.status, own.json.country], [200, 'th']);
  assert.equal((await call('GET', `/api/v1/archive/clinic/${TH}/file`, { sid: sid.operator })).status, 200);
  for (const [m, p, o] of four('sg', SG)) {
    const r = await call(m, p, { ...o, sid: sid.operator });
    assert.equal(r.status, 403, `operator ${m} ${p}`);
    assert.equal(r.json.code, 'corp_forbidden', `operator ${m} ${p}`);
  }
  assert.equal((await call('POST', '/api/v1/archive/upload?name=x.xlsx', { raw: Buffer.from('x'), sid: sid.operator })).json.code, 'corp_required');   // 나라 없이는 안 된다
  // Viewer: 4개 다 403 (bulk.run 없음) · 로그인 없음: 401
  for (const [m, p, o] of four('th', TH)) {
    assert.equal((await call(m, p, { ...o, sid: sid.viewer })).status, 403, `viewer ${m} ${p}`);
    assert.equal((await call(m, p, o)).status, 401, `anonymous ${m} ${p}`);
  }
  // 관리자: 모든 법인
  assert.equal((await call('GET', `/api/v1/archive/clinic/${SG}`, { sid: sid.admin })).status, 200);
  assert.equal((await call('GET', `/api/v1/archive/clinic/${SG}/file`, { sid: sid.admin })).status, 200);
});

test('upload history records who uploaded (accounts on)', async (t) => {
  const sid = await people(t);
  const call = await app(t, 'on');
  const fx = require('./fixtures/market-xlsx.cjs');
  const LONG = 'LG OLED evo brings self-lit pixels that switch off completely for perfect black and infinite contrast. The AI Processor tunes picture and sound to what you watch.';
  const buf = await fx.shopeeRows([0, 1].map((i) => [7930000001 + i, `LG สินค้า ${i}`, LONG, `MODEL${i}A`, 'Live']));
  const up = await call('POST', '/api/v1/archive/upload?name=mass_update_sales_info_20261203090000.xlsx&country=th&market=shopee', { raw: buf, sid: sid.operator });
  assert.deepEqual([up.status, up.json.status], [200, 'recorded']);
  await archive.checksSettled();
  const s = (await call('GET', '/api/v1/archive/summary?market=shopee&country=th', { sid: sid.viewer })).json;   // 보는 사람도 기록을 본다 (archive.read)
  assert.deepEqual([s.uploadsN, s.uploads[0].fileName, s.uploads[0].by, s.uploads[0].products], [1, 'mass_update_sales_info_20261203090000.xlsx', 'operator Test', 2]);
  // 그때 올린 엑셀 다시 받기 (roles.js 한 줄, archive.read · ?country= 필수): 자기 법인 OK · 다른 법인 403 · 나라 없음 corp_required · 로그인 없음 401
  const q = (cc) => `/api/v1/archive/upload/file?market=shopee&country=${cc}&upload=${s.uploads[0].upload}`;
  for (const who of ['operator', 'viewer', 'admin']) {
    const r = await call('GET', q('th'), { sid: sid[who] });
    assert.deepEqual([r.status, r.text.length > 0], [200, true], who);
  }
  const sg = await call('GET', q('sg'), { sid: sid.operator });   // TH 담당 Editor (Viewer 는 모든 법인)
  assert.deepEqual([sg.status, sg.json.code], [403, 'corp_forbidden']);
  // 모든 법인 계정도 기록과 다른 나라 주소로는 못 받음 (404). staging 의 Viewer 는 담당 법인만이라 다른 법인은 403 — 역할 표에서 정한다
  for (const who of ['viewer', 'admin']) assert.equal((await call('GET', q('sg'), { sid: sid[who] })).status, who === 'admin' || require('../auth/roles').allCorps(who) ? 404 : 403, who);
  assert.equal((await call('GET', `/api/v1/archive/upload/file?market=shopee&upload=${s.uploads[0].upload}`, { sid: sid.operator })).json.code, 'corp_required');
  assert.equal((await call('GET', q('th'))).status, 401);
});

test('Clinic routes stay open as now when AUTH_MODE is soft or ACCOUNTS is off', async (t) => {
  const sid = await people(t);
  const soft = await app(t, 'soft');
  assert.equal((await soft('GET', `/api/v1/archive/clinic/${SG}`, { sid: sid.operator })).status, 200);   // soft: 기록만
  const old = process.env.ACCOUNTS; process.env.ACCOUNTS = 'off';
  t.after(() => { process.env.ACCOUNTS = old; });
  const off = await app(t, 'on');
  for (const tok of [TH, SG]) {
    assert.equal((await off('GET', `/api/v1/archive/clinic/${tok}`)).status, 200);
    assert.equal((await off('GET', `/api/v1/archive/clinic/${tok}/file`)).status, 200);
  }
  assert.ok(passed(await off('POST', '/api/v1/archive/clinic', { body: { market: 'shopee', country: 'sg', pids: ['1234567'] } })));
});
