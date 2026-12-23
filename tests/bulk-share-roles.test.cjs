// 공유 링크 권한 (2026-12-10 장혁님 — 운영에서 에디터가 공유 링크로 승인할 수 있었다): 공유 링크의 보기 · 동작은 작업 화면과 같은 규칙 (auth/roles.js).
//   보기 = review.read + 담당 법인 · 승인/빼기/되돌리기 = review.approve · 수정 요청 = review.changes · 체크리스트 = review.approve · 자기 작업 승인 금지.
//   합성 작업 서버 (tests/fixtures/bulk-review-server.cjs, FIXTURE_AUTH=1). 운영 데이터 · 버킷 · 실제 메일 없음
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');

function startServer(t, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-review-server.cjs')], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ...env } });
    t.after(() => child.kill('SIGTERM'));
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; const line = buf.split('\n').find((x) => x.startsWith('{"port"')); if (line) resolve(JSON.parse(line)); });
    child.on('exit', (c) => reject(new Error('fixture server exited ' + c)));
  });
}
const ALL = { legal: true, typo: true, usp: true, model: true };

test('share link: view and every action follow the account\'s role, corporation and the self-approval rule', { timeout: 120000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_AUTH: '1' });
  const base = `http://127.0.0.1:${info.port}`, api = `/api/v1/share/${info.token}`, t0 = Date.now();   // t0: 서버가 시작하며 넣은 합성 기록은 빼고 본다
  const cookies = {};
  const cookie = async (who) => { if (!cookies[who]) { const s = await (await fetch(`${base}/__test/session?who=${who}`)).json(); cookies[who] = `${s.cookie}=${s.value}`; } return cookies[who]; };
  const call = async (who, url, body) => {
    const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { ...(who ? { Cookie: await cookie(who) } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.clone().json(); } catch (_) {}
    return { status: r.status, code: j && j.code, body: j };
  };
  // 승인은 화면처럼 「본 PDP」(hash · contentDigest)를 같이 보낸다
  const seen = async (rows) => { const its = (await call('admin', api)).body.items; return Object.fromEntries(rows.map((r) => { const it = its.find((x) => x.row === r) || {}; return [r, { hash: it.hash, contentDigest: it.contentDigest }]; })); };
  const check = async (who, action, rows, more) => call(who, `${api}/check`, { rows, action, override: true, ...(action === 'ok' ? { reviewed: await seen(rows) } : {}), ...(more || {}) });
  const stateOf = async (row) => (await call('admin', api)).body.items.find((x) => x.row === row).check || null;

  // 로그인 없이: 못 본다
  assert.equal((await call(null, api)).code, 'login_required');

  // ── 다른 법인(uk) 매니저 · 담당 법인 없는 계정: 링크가 있어도 못 보고 아무것도 못 한다 ──
  for (const who of ['uk', 'nocorp']) {
    for (const [what, r] of [['view', await call(who, api)], ['events', await call(who, `${api}/events`)], ['approve', await check(who, 'ok', [3])], ['changes', await check(who, 'changes', [3])],
      ['remove', await check(who, 'remove', [3])], ['checklist', await call(who, `${api}/final-check`, { checklist: ALL, bu: 'IT' })], ['file', await call(who, `${api}/file`)]]) {
      assert.deepEqual([r.status, r.code], [403, 'corp_forbidden'], `${who}: ${what}`);
    }
  }
  // 승인 대기 · 임시 비밀번호 계정
  assert.deepEqual([(await call('pending', api)).status, (await call('pending', api)).code], [403, 'pending']);
  assert.equal((await call('temp', api)).code, 'password_change_required');

  // ── 뷰어: 보기만 ──
  const v = await call('viewer', api);
  assert.equal(v.status, 200);
  assert.equal(!!v.body.dl, true, 'viewer: Excel download (staging role)');
  assert.equal(!!v.body.fixJob, false, 'viewer: no Fix');
  for (const a of ['ok', 'changes', 'remove', 'undo']) assert.deepEqual([(await check('viewer', a, [3])).status, (await check('viewer', a, [3])).code], [403, 'forbidden'], `viewer: ${a}`);
  assert.equal((await call('viewer', `${api}/final-check`, { checklist: ALL, bu: 'IT' })).status, 403, 'viewer: checklist');
  assert.equal((await call('viewer', `${api}/file?bu=MS`)).code, 'bu_not_done', 'viewer: allowed by role, locked by the BU rule');
  assert.equal((await call('viewer', `${api}/events`)).status, 200, 'viewer: Activity is readable');

  // ── 에디터(HSAD TH): 스테이징: 수정 요청 · 빼기 · 뺀 것 되돌리기도 된다. 승인 · 승인 되돌리기 · 체크리스트는 안 된다 ──
  const m = await call('maker', api);
  assert.equal(m.status, 200);
  assert.equal(m.body.dl, true, 'editor: Excel download stays (bulk.download + corporation)');
  assert.equal(m.body.fixJob, info.job, 'editor: the job id for Fix (build + corporation)');
  { const r = await check('maker', 'ok', [3]); assert.deepEqual([r.status, r.code], [403, 'forbidden'], 'editor: ok'); }
  assert.equal(await stateOf(3), null, 'nothing was decided');
  assert.equal((await check('maker', 'remove', [3])).status, 200, 'editor: remove');
  assert.equal((await check('maker', 'undo', [3])).status, 200, 'editor: restore what was removed');
  assert.equal(await stateOf(3), null);
  assert.deepEqual([(await call('maker', `${api}/final-check`, { checklist: ALL, bu: 'IT' })).status], [403], 'editor: checklist');
  assert.equal((await call('maker', `${api}/events`)).status, 200, 'editor: Activity');
  const mf = await call('maker', `${api}/file?bu=MS`);
  assert.deepEqual([mf.status, mf.code], [409, 'bu_not_done'], 'editor: the download is allowed by role — locked only by the BU rule');
  // Fix 는 작업 화면의 것 (로그인 + build + 담당 법인): 에디터는 열 수 있고 매니저 · 뷰어는 저장할 수 없다
  assert.equal((await call('maker', `/api/v1/bulk/jobs/${info.job}/fix`)).status, 200, 'editor: Fix list');

  // ── 매니저(승인자): 승인 · 수정 요청 · 빼기 · 되돌리기 · 체크리스트 ──
  const r0 = await call('reviewer', api);
  assert.equal(r0.status, 200);
  assert.equal(!!r0.body.dl, true, 'manager: Excel download (staging role)');
  assert.equal(!!r0.body.fixJob, true, 'manager: Fix (staging role)');
  assert.equal((await check('reviewer', 'ok', [12])).status, 200, 'manager: approve');
  assert.equal(await stateOf(12), 'ok');
  assert.equal((await check('reviewer', 'changes', [4], { comment: 'Wrong energy label' })).status, 200, 'manager: request changes');
  assert.equal(await stateOf(4), 'changes');
  assert.equal((await check('reviewer', 'remove', [6])).status, 200, 'manager: remove');
  assert.equal(await stateOf(6), 'removed');
  assert.equal((await check('reviewer', 'undo', [6])).status, 200, 'manager: restore');
  assert.equal(await stateOf(6), null);
  assert.equal((await call('reviewer', `${api}/file?bu=IT`)).status, 409, 'manager: locked until the checklist');
  // 체크리스트: IT 는 한 제품(12행)뿐 — 승인됐으니 그 BU 를 확인할 수 있다
  const fc = await call('reviewer', `${api}/final-check`, { checklist: ALL, bu: 'IT' });
  assert.equal(fc.status, 200, 'manager: BU checklist');
  assert.equal(fc.body.check.dl.bus.find((x) => x.bu === 'IT').checked, true);
  // 에디터는 그 뒤에 IT 를 받는다 (받기 규칙은 그대로 — 끝난 BU + 체크리스트 확인)
  const it = await fetch(`${base}${api}/file?bu=IT`, { headers: { Cookie: await cookie('maker') } });
  assert.equal(it.status, 200, 'editor: downloads the finished BU');
  assert.match(it.headers.get('content-disposition') || '', /_IT\.xlsx/);
  await it.arrayBuffer();
  // 되돌리기 (2026-12-10 장혁님): 승인한 것도 언제든 Pending 으로 — 승인자만. 그 BU 는 다시 승인돼야 받기가 열린다
  { const r = await check('maker', 'undo', [12]); assert.deepEqual([r.status, r.code], [403, 'forbidden'], 'editor: undo an approval'); }
  assert.equal((await check('reviewer', 'undo', [12])).status, 200, 'manager: undo an approval');
  assert.equal(await stateOf(12), null);
  { const f = await fetch(`${base}${api}/file?bu=IT`, { headers: { Cookie: await cookie('maker') } }); assert.equal(f.status, 409, 'undone BU is locked again'); await f.arrayBuffer(); }
  assert.equal((await check('reviewer', 'ok', [12])).status, 200, 'approve again');
  { const f = await fetch(`${base}${api}/file?bu=IT`, { headers: { Cookie: await cookie('maker') } }); assert.equal(f.status, 200, 'approved again: opens'); await f.arrayBuffer(); }

  // ── 자기가 만든 작업: 스테이징은 매니저도 승인한다 (기록에 self), 관리자도 기록을 남기고 승인 ──
  await fetch(`${base}/__test/creator?who=reviewer`);
  const self = await check('reviewer', 'ok', [10]);
  assert.equal(self.status, 200, 'manager: own job (staging rule, recorded as self)');
  assert.equal(await stateOf(10), 'ok');
  assert.equal((await check('reviewer', 'undo', [10])).status, 200);
  assert.equal((await check('reviewer', 'changes', [10], { comment: 'Check the title' })).status, 200, 'own job: request changes is not an approval');
  assert.equal((await check('reviewer', 'undo', [10])).status, 200);
  assert.equal((await check('admin', 'ok', [10])).status, 200, 'admin approves');
  assert.equal(await stateOf(10), 'ok');

  // ── Activity: 모든 줄에 이름 · 소속 (이메일 · 빈 이름 없음) ──
  const evs = (await call('admin', `${api}/events?limit=200`)).body.events;
  const mine = evs.filter((x) => ['approve', 'request_changes', 'remove', 'restore', 'final_check', 'download'].includes(x.action) && x.at >= t0);
  assert.ok(mine.length >= 7, 'the decisions above are in the Activity');
  for (const x of mine) { assert.ok(x.by && !/@/.test(x.by), `name, not an email: ${JSON.stringify(x.by)}`); assert.ok(x.org, `side for ${x.by} (${x.action})`); }
  assert.ok(mine.some((x) => x.by === 'Somchai Jaidee' && x.org === 'LGE TH'));
  assert.ok(mine.some((x) => x.action === 'download' && x.by === 'Mina Park' && x.org === 'HSAD TH'));
});
