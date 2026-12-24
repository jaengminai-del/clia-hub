// 시스템 문제를 제작 문제로 보이게 하지 않기 (2026-12-07, 장혁 원칙):
//   준비 실패 나누기(fail-kind) · 서버 전체 동시 실행 상한(proc-slot) · 작업별로 번갈아 도는 재시도 줄 ·
//   시스템 실패 행은 실패 수 · '확인 필요'에 넣지 않음 · 요약 실패는 시스템 · /api/ebay-generate 가 원인대로 답함
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { failKind } = require('../fail-kind');
const ps = require('../proc-slot');
const bj = require('../bulk-jobs');

test('failures sort into content problems and system problems', () => {
  // 내용 문제로 확인된 것만 content
  assert.deepEqual(failKind(Object.assign(new Error('no content on lg.com'), { empty: true })), { sys: false, code: 'empty' });
  assert.deepEqual(failKind(new Error('No PDP detail to review')), { sys: false, code: 'empty' });
  assert.deepEqual(failKind(Object.assign(new Error("This isn't an LG.com product page."), { code: 'not_product' })), { sys: false, code: 'not_product' });
  assert.deepEqual(failKind(new Error('too long for one Excel cell (40000 chars)')), { sys: false, code: 'too_long' });
  // staging 12-07 TikTok TH 133행의 실패 문구는 모두 시스템
  const sys = {
    'no crawl cache for this URL and no features for the fallback template': 'no_crawl',
    'spawn python3 EAGAIN': 'busy',
    'Something went wrong. Try again.': 'crawl',
    'fetch failed': 'net',
    'Chromium을 실행할 수 없습니다': 'busy',
    "can't start new thread": 'busy',
    'page build failed': 'build',
    'Preparation interrupted': 'interrupted',
    'The operation was aborted due to timeout': 'timeout',
    'HTTP 502 /api/v1/slice-html': 'net',
    'some brand new error': 'other',
  };
  for (const [msg, code] of Object.entries(sys)) assert.deepEqual(failKind(new Error(msg)), { sys: true, code }, msg);
  assert.equal(failKind(Object.assign(new Error('The server is busy. Try again in a few minutes.'), { code: 'busy' })).sys, true);
});

test('server-wide limit: heavy work waits for a place instead of failing to start', async () => {
  ps._reset();
  let now = 0, peak = 0;
  const work = (ms) => async () => { now += 3; peak = Math.max(peak, now); await new Promise((r) => setTimeout(r, ms)); now -= 3; };
  await Promise.all(Array.from({ length: 20 }, () => ps.run('slice', work(15))));
  assert.ok(peak <= ps.BUDGET, `peak ${peak} > budget ${ps.BUDGET}`);
  assert.equal(ps.stats().used, 0);
  assert.equal(ps.stats().queued, 0);
});

test('a resource error halves the limit for a while and marks the server busy', async () => {
  ps._reset();
  await assert.rejects(ps.run('build', async () => { throw new Error('spawn python3 EAGAIN'); }));
  assert.equal(ps.stats().cap, Math.floor(ps.BUDGET / 2));
  assert.equal(ps.quietFor(30 * 1000), false);
  // 다른 실패(내용)는 상한을 줄이지 않는다
  ps._reset();
  await assert.rejects(ps.run('build', async () => { throw new Error('too long for one Excel cell'); }));
  assert.equal(ps.stats().cap, ps.BUDGET);
  assert.equal(ps.quietFor(30 * 1000), true);
  ps._reset();
});

test('people first: queued work with a lower priority number starts first', async () => {
  ps._reset();
  const order = [];
  const hold = Array.from({ length: Math.ceil(ps.BUDGET / 3) }, () => { let r; const p = new Promise((x) => { r = x; }); ps.run('slice', () => p); return r; });
  const a = ps.run('build', async () => order.push('background'), 2);
  const b = ps.run('build', async () => order.push('bulk'), 1);
  const c = ps.run('build', async () => order.push('person'), 0);
  hold.forEach((r) => r());
  await Promise.all([a, b, c]);
  assert.deepEqual(order, ['person', 'bulk', 'background']);
  ps._reset();
});

test('retries take turns between jobs: a big job does not hold the whole line', async () => {
  const slot = bj._fairLimiter(1), order = [];
  const runs = [];
  for (let i = 0; i < 4; i++) runs.push(slot(async () => { order.push('big' + i); await new Promise((r) => setTimeout(r, 2)); }, 'big'));
  runs.push(slot(async () => { order.push('small0'); }, 'small'));
  runs.push(slot(async () => { order.push('small1'); }, 'small'));
  await Promise.all(runs);
  // 큰 작업이 먼저 넣은 4개를 다 끝내기 전에 작은 작업 차례가 온다 (번갈아)
  assert.deepEqual(order, ['big0', 'big1', 'small0', 'big2', 'small1', 'big3']);
});

test('a system failure is not a failed row, not in the check count, and its raw error stays out of the screen', () => {
  const j = { id: '00000000000000c1', upload: '00000000000000c2', status: 'ready', channel: 'lazada', country: 'th', check: { live: 3 }, at: Date.now(), finishedAt: Date.now(), items: [
    { row: 2, slug: 'a', url: 'https://www.lg.com/th/a/', status: 'failed', error: 'no crawl cache for this URL and no features for the fallback template', flags: [{ code: 'content', sev: 'error' }] },   // 예전 기록
    { row: 3, slug: 'b', url: 'https://www.lg.com/th/b/', status: 'failed', sys: 'busy', error: 'spawn python3 EAGAIN', flags: [{ code: 'sys', sev: 'sys' }] },
    { row: 4, slug: 'c', url: 'https://www.lg.com/th/c/', status: 'failed', error: 'too long for one Excel cell (40000 chars)', flags: [{ code: 'content', sev: 'error' }] },
    { row: 5, slug: 'd', url: 'https://www.lg.com/th/d/', status: 'failed', empty: true, error: 'no content on lg.com', flags: [{ code: 'empty', sev: 'info' }] },
  ] };
  const v = bj.jobView(j);
  assert.equal(v.failed, 2);          // 엑셀 칸 한도(내용 문제) + lg.com 에 내용 없음(안내 — 예전과 같이 셈)
  assert.equal(v.sys, 2);
  assert.equal(v.review, 1);
  const a = v.items.find((x) => x.row === 2);
  assert.equal(a.sys, 'no_crawl');
  assert.equal(a.error, undefined);   // 원문 오류는 화면에 보내지 않는다
  assert.deepEqual(a.flags, [{ code: 'sys', sev: 'sys' }]);
  assert.equal(v.items.find((x) => x.row === 4).sys, undefined);
  assert.equal(bj._sysOf({ status: 'ok', error: 'fetch failed' }), '');
});

test('a failed row is not re-crawled again and again; a row cut off by a restart is drawn again (no crawl)', () => {
  assert.equal(bj._fixPlan({ status: 'failed', sys: 'busy' }, []), null);
  assert.equal(bj._fixPlan({ status: 'failed', error: 'too long for one Excel cell' }, []), null);
  assert.deepEqual(bj._fixPlan({ status: 'failed', sys: 'interrupted', crawled: true }, []), { crawl: false, draw: true });
  assert.deepEqual(bj._fixPlan({ status: 'failed', sys: 'interrupted', register: true }, []), { crawl: true, draw: false });
});

test('a Thai summary that could not be made is a system status, not a check item', () => {
  const j = { channel: 'lazada' };
  const it = { slug: 'clia-test-none', url: 'https://www.lg.com/th/x/' };
  const ai = bj.aiChecks(j, it, { urls: ['u1'], loaded: '1/1', broken: [], summaryErr: 'timeout', sections: {}, specTables: [] });
  const sum = ai.find((x) => x.k === 'sum');
  assert.equal(sum.ok, false);
  assert.equal(sum.sys, true);
  // 이 서버가 만든 그림(동영상 장면)의 빈칸도 시스템
  const ai2 = bj.aiChecks(j, it, { urls: ['u1'], loaded: '0/1', broken: [{ src: '/media/frames/x.jpg', slice: 1 }], summaryErr: '', sections: {}, specTables: [] });
  assert.equal(ai2.find((x) => x.k === 'img').bad, 0);
  assert.equal(ai2.find((x) => x.k === 'fetch').sys, true);
});

test('page generation answers with the real cause, not "no crawl cache"', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const route = src.slice(src.indexOf("app.post('/api/ebay-generate'"), src.indexOf('// ── Helper: ensure HTTPS ──'));
  assert.match(route, /status\(503\)\.json\(\{ error: 'page build failed', code: 'build_failed', sys: true \}\)/);
  assert.match(route, /status\(404\)\.json\(\{ error: noCrawl, code: 'no_crawl', sys: true \}\)/);
  assert.doesNotMatch(route, /no features for the fallback template/);
  assert.match(route, /proc-slot'\)\.run\('build'/);
  assert.match(route, /crawlingNow/);
});

// 받기 (엑셀): 서버에서 끝내 준비하지 못한 행은 사람이 정할 것이 없다 — 엑셀 행은 그대로, 받기는 막지 않는다 (화면 sysHold 와 같은 규칙)
test('a row the server could not prepare does not block the Excel; a content problem still does', () => {
  assert.equal(bj.exportBlocked({ status: 'failed', sys: 'busy', error: 'spawn python3 EAGAIN' }), false);
  assert.equal(bj.exportBlocked({ status: 'failed', error: 'no crawl cache for this URL' }), false);   // 예전 기록도 지금 규칙으로
  assert.equal(bj.exportBlocked({ status: 'failed', error: 'too long for one Excel cell (40000 chars)' }), true);
  // lg.com 이미지를 끝내 못 받음 (서버 · 외부) — 시스템 보류
  const fetchGaveUp = { status: 'ok', unified: true, hash: 'h', contentDigest: 'd', ai: [{ k: 'img', ok: true }, { k: 'fetch', ok: false, sys: true, gaveUp: true, blocked: true }] };
  assert.equal(bj._sysHeld(fetchGaveUp), true);
  assert.equal(bj.exportBlocked(fetchGaveUp), false);
  // 같은 행에 내용 문제가 같이 있으면 사람이 봐야 한다
  const mixed = { ...fetchGaveUp, ai: [...fetchGaveUp.ai, { k: 'spec', ok: false, blocked: true }] };
  assert.equal(bj._sysHeld(mixed), false);
  assert.equal(bj.exportBlocked(mixed), true);
  // 자동 재시도 중이면 아직 '준비 중' — 받기는 기다린다
  assert.equal(bj.exportBlocked({ status: 'failed', sys: 'busy', retrying: 1 }), true);
  // 사람이 누른 다시 준비가 서버 쪽 이유로 실패: 막는 시스템 항목
  const redo = { status: 'ok', unified: false, ai: [{ k: 'redo', ok: false, sys: true, gaveUp: true, blocked: true, code: 'busy' }] };
  assert.equal(bj.exportBlocked(redo), false);
});

test('a job that failed only for server reasons shows a system line, not the raw error', () => {
  const base = { id: '00000000000000d1', upload: '00000000000000d2', channel: 'lazada', at: Date.now() };
  const v = bj.jobView({ ...base, status: 'failed', error: 'no row could be filled', items: [
    { row: 2, url: 'https://www.lg.com/th/a/', status: 'failed', sys: 'busy', error: 'spawn python3 EAGAIN' },
    { row: 3, url: 'https://www.lg.com/th/b/', status: 'failed', empty: true, error: 'no content on lg.com' }] });
  assert.equal(v.errorSys, true);
  assert.equal(v.error, undefined);
  const u = bj.jobView({ ...base, status: 'failed', error: 'sheet not found', items: [] });
  assert.equal(u.errorSys, false);
  assert.equal(u.error, 'sheet not found');   // 사람이 고칠 입력 문제는 그대로
});

test('Bulk Check screen: a server hold is not a review item and its card is not a content verdict', () => {
  const vm = require('node:vm');
  const w = {}; const ctx = { window: w, addEventListener() {}, document: { getElementById() { return null; } }, location: {}, console };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'bulk', 'bulk-check.js'), 'utf8'), ctx);
  const k = w.BulkCheck.kit;
  const sysFail = [{ row: 2, status: 'failed', sys: 'busy' }];
  assert.equal(k.sysHold(sysFail), true);
  assert.equal(k.empty(sysFail), true);   // 승인 · 수정 요청 · AI 확인 필요 수에서 빠진다
  assert.equal(k.aiRows(sysFail)[0].sys, true);
  assert.equal(k.sysHold([{ row: 2, status: 'failed', error: 'too long for one Excel cell' }]), false);
  assert.equal(k.sysHold([{ row: 2, status: 'failed', sys: 'busy', retrying: 1 }]), false);   // 다시 하는 중 = 준비 중
  const gaveUp = [{ row: 3, status: 'ok', ai: [{ k: 'fetch', ok: false, sys: true, gaveUp: true, blocked: true }] }];
  assert.equal(k.sysHold(gaveUp), true);
  // 요약을 서버에서 못 만듦: 막지 않는 시스템 항목 — 통과
  assert.equal(k.passed([{ row: 4, status: 'ok', ai: [{ k: 'img', ok: true }, { k: 'sum', ok: false, sys: true }] }]), true);
  const src = fs.readFileSync(path.join(__dirname, '..', 'bulk', 'bulk-check.js'), 'utf8');
  for (const key of ['sysL', 'sysN', 'w_sumSys']) assert.equal((src.match(new RegExp(`\\b${key}:`, 'g')) || []).length, 5, key);
});

test('other screens: Review list, non-check bulk, mail and /review/ keep server reasons out of review counts and raw text', () => {
  const rd = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(rd('bulk/bulk-review.js'), /st === 'none' \? k\.noneL\(a\)/);
  const bulk = rd('bulk/bulk.js');
  assert.match(bulk, /f\.sev !== 'info' && f\.sev !== 'sys'/);
  const i18n = rd('bulk/bulk-i18n.js');
  for (const key of ['st_sys', 'f_sys', 'f_sumSys']) assert.equal((i18n.match(new RegExp(`\\b${key}:`, 'g')) || []).length, 5, key);
  const mail = require('../bulk-mail');
  const html = JSON.stringify(mail.build ? mail.build({ id: 'x', status: 'ready', items: [
    { row: 2, status: 'failed', sys: 'busy', flags: [{ code: 'sys', sev: 'sys' }] },
    { row: 3, status: 'ok', flags: [{ code: 'summary', sev: 'sys' }] }] }, { lang: 'en' }) : '');
  if (mail.build) assert.doesNotMatch(html, /need review/);
  const rv = rd('review/index.html');
  assert.doesNotMatch(rv, /t\('noSumErr',d\.summaryErr\)|t\('noShot',\(d&&d\.shotErr\)/);
  assert.match(rv, /CONTENT_ERR\.test\(err\)\?err:t\('prepSys'\)/);
});
