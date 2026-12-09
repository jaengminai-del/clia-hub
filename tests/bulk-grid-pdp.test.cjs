// 벌크 Check 그리드: 그리기 차례(앞 행부터) · 예전에 그려 둔 PDP 첫 장(prev)을 먼저 — 제품 사진(thumb)은 보내지 않는다
process.env.REVIEW_PREWARM = '0';
process.env.BULK_PDP_LAST = require('node:path').join(require('node:os').tmpdir(), `pdp-last-${process.pid}.json`);   // 저장소 media-cache 에 쓰지 않게   // review.js 의 미리 준비(30초 뒤 시작)가 시험 프로세스를 붙잡지 않게
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jobs = require('../bulk-jobs');
const review = require('../review');
const store = require('../crawl-store');

test('slices are drawn front rows first, whatever order they were queued in', async () => {
  const slot = jobs._limiter(1), order = [];
  const hold = slot(() => new Promise((r) => setTimeout(r, 30)), 0);   // 하나가 그리는 중일 때 줄을 선다
  await Promise.all([hold, ...[40, 3, 25, 0, 3].map((p, i) => slot(async () => { order.push(`${p}:${i}`); }, p))]);
  assert.deepEqual(order, ['0:3', '3:1', '3:4', '25:2', '40:0']);
});

test('rows not drawn yet carry the product\'s earlier PDP (last bulk render, else the review prep), never a product photo', (t) => {
  t.mock.method(store, 'putBuffer', async () => true);
  t.mock.method(store, 'getBuffer', async () => null);
  t.mock.method(review, 'firstSlice', (slug) => (slug === 'from-review' ? '/media/slices/bbbbbbbbbbbbbbbbbbbb/slice-01.jpg' : ''));
  jobs._rememberPdp('from-bulk', 'shopee', ['https://clia.lge-d2c.com/media/slices/aaaaaaaaaaaaaaaaaaaa/slice-01.jpg', 'x']);
  const items = [
    { row: 2, slug: 'from-bulk', status: 'working', thumb: 'https://www.lg.com/x.jpg' },
    { row: 3, slug: 'from-review', status: 'queued' },
    { row: 4, slug: 'never-drawn', status: 'queued' },
    { row: 5, slug: 'from-bulk', status: 'working', early: ['/media/slices-early/abc.jpg'] },
    { row: 6, slug: 'from-bulk', status: 'ok', imgs: ['/media/slices/cccccccccccccccccccc/slice-01.jpg'] },
  ];
  const v = jobs.jobView({ id: 'a'.repeat(16), status: 'running', check: {}, channel: 'shopee', at: Date.now(), items });
  const by = Object.fromEntries(v.items.map((x) => [x.row, x]));
  assert.equal(by[2].prev, '/media/slices/aaaaaaaaaaaaaaaaaaaa/slice-01.jpg');
  assert.equal(by[3].prev, '/media/slices/bbbbbbbbbbbbbbbbbbbb/slice-01.jpg');
  assert.equal(by[4].prev, '');
  assert.equal(by[5].prev, undefined);   // 이번 작업의 맨 위(early)가 이미 있음
  assert.equal(by[6].prev, undefined);   // 이번 작업이 다 그림
  assert.equal(jobs._lastPdp('from-bulk', 'lazada'), '');   // 채널이 다르면 다른 PDP
});

// AI 확인 중 (2026-12-09 장혁): 다 준비된 행은 결과 파일이 아직 없어도 그 PDP 와 AI 결과 그대로 — 빈 칸 · 'AI 확인 필요'로 보이지 않게
test('while the job runs, a finished row shows its PDP and AI result before the result file exists', () => {
  const ok = { row: 2, slug: 'done-row', status: 'ok', unified: true, hash: 'h1', contentDigest: 'c1',
    imgs: ['/media/slices/dddddddddddddddddddd/slice-01.jpg'], ai: [{ k: 'img', ok: true }, { k: 'txt', ok: true }] };
  const v = jobs.jobView({ id: 'b'.repeat(16), status: 'running', check: {}, channel: 'shopee', at: Date.now(), items: [ok, { row: 3, slug: 'later', status: 'queued' }] });
  const it = v.items.find((x) => x.row === 2);
  assert.deepEqual(it.imgs, ok.imgs);
  assert.ok(!it.ai.some((x) => x.k === 'preview'), 'no "AI check needed" placeholder for a finished row');
  assert.equal(it.check, null);
  // 작업이 끝났는데 결과 파일에 없는 행은 예전처럼 막는다
  const done = jobs.jobView({ id: 'c'.repeat(16), status: 'ready', check: {}, channel: 'shopee', at: Date.now(), items: [{ ...ok }] });
  assert.ok(done.items[0].ai.some((x) => x.k === 'preview'));
});
