// 지난 업로드 (2026-12-09 장혁): 그 나라 · 채널의 모든 벌크 작업 — 저장된 작업 기록(버킷 bulk/jobs/*.json)을 읽어 최신순으로. 브라우저 · 계정과 무관
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const store = require('../crawl-store');
const jobs = require('../bulk-jobs');

// 합성 작업 (나라 xa · xb — 실제 나라와 겹치지 않게)
const T0 = Date.UTC(2026, 11, 1);
const item = (row, check = null, status = 'ok') => ({ row, status, check });
const JOBS = [
  { id: 'a1'.repeat(8), country: 'xa', channel: 'shopee', outName: 'week48-clia-shopee.xlsx', at: T0 + 1000, status: 'ready', downloadedAt: T0 + 5000, items: [item(2, 'ok'), item(3, 'ok')], by: 'Mina Lee' },
  { id: 'a2'.repeat(8), country: 'xa', channel: 'shopee', outName: 'week49-clia-shopee.xlsx', at: T0 + 3000, status: 'ready', check: { skipRows: 0 }, items: [item(2, 'ok'), item(3, 'changes'), item(4)], notify: { email: 'sora@example.com' } },
  { id: 'a3'.repeat(8), country: 'xa', channel: 'shopee', outName: 'week50-clia-shopee.xlsx', at: T0 + 4000, status: 'running', items: [item(2), item(3, null, 'queued'), item(4, null, 'queued')] },
  { id: 'a4'.repeat(8), country: 'xa', channel: 'shopee', outName: 'done-clia-shopee.xlsx', at: T0 + 2000, status: 'ready', check: { skipRows: 0 }, items: [item(2, 'ok'), item(3, 'removed')] },
  { id: 'a5'.repeat(8), country: 'xa', channel: 'lazada', outName: 'lzd-clia-lazada.xlsx', at: T0 + 9000, status: 'cancelled', items: [item(2)] },
  { id: 'b1'.repeat(8), country: 'xb', channel: 'shopee', outName: 'other-clia-shopee.xlsx', at: T0 + 9500, status: 'ready', items: [item(2)] },
];

function mockBucket(t) {
  const reads = [];
  t.mock.method(store, 'enabled', () => true);
  t.mock.method(store, 'listRemote', async (prefix) => new Map(prefix === 'bulk/jobs/' ? [...JOBS.map((j) => [`bulk/jobs/${j.id}.json`, { size: JSON.stringify(j).length, etag: crypto.createHash('md5').update(JSON.stringify(j)).digest('hex') }]), ['bulk/jobs/active.json', { size: 2 }]] : []));
  t.mock.method(store, 'getBuffer', async (k) => { reads.push(k); const j = JOBS.find((x) => k === `bulk/jobs/${x.id}.json`); return j ? Buffer.from(JSON.stringify(j)) : null; });
  t.after(() => jobs._summaries.clear());
  return reads;
}

test('past uploads: every saved job of one country and channel, newest first, with uploader, rows and status', async (t) => {
  mockBucket(t);
  const list = await jobs.listJobs({ country: 'xa', channel: 'shopee' });
  assert.deepEqual(list.map((x) => x.file), ['week50.xlsx', 'week49.xlsx', 'done.xlsx', 'week48.xlsx']);
  assert.deepEqual(list.map((x) => [x.state, x.n, x.N]), [['prep', 1, 3], ['review', 1, 3], ['ready', 2, 2], ['got', 0, 2]]);
  assert.deepEqual(list.map((x) => x.by), ['', 'sora@example.com', '', 'Mina Lee']);
  assert.deepEqual(list.map((x) => x.rows), [3, 3, 2, 2]);
  assert.deepEqual((await jobs.listJobs({ country: 'xa', channel: 'lazada' })).map((x) => [x.file, x.state]), [['lzd.xlsx', 'stop']]);
  assert.deepEqual((await jobs.listJobs({ country: 'xb', channel: 'shopee' })).map((x) => x.file), ['other.xlsx']);
});

test('past uploads: a second listing reads nothing again; a changed record is read again', async (t) => {
  const reads = mockBucket(t);
  await jobs.listJobs({ country: 'xa', channel: 'shopee' });
  const n = reads.length;
  await jobs.listJobs({ country: 'xa', channel: 'shopee' });
  assert.equal(reads.length, n, 'summaries cached');
  JOBS[1].items[2].check = 'removed'; JOBS[1].items[1].check = 'ok';   // 길이는 같지만 내용이 바뀐다 (ETag) → 다시 읽는다
  // 버킷 목록은 기억해 둔 것으로 바로 답하고 새 목록은 뒤에서 (listRemoteSoon, 2026-12-24) — 다른 서버가 바꾼 기록은 그다음에 열 때 보인다
  await jobs.listJobs({ country: 'xa', channel: 'shopee' }); await new Promise((r) => setImmediate(r));
  const list = await jobs.listJobs({ country: 'xa', channel: 'shopee' });
  assert.equal(list.find((x) => x.file === 'week49.xlsx').state, 'ready');
});
