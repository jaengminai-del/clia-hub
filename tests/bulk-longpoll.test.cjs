// 진행 중 작업의 긴 조회: 바뀌면 바로(0.12초 모아서) 답하고, 그대로면 기다렸다 끝까지 없으면 false
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jobs = require('../bulk-jobs');

test('a waiting request returns soon after the job changes', async () => {
  const j = { id: 'a'.repeat(16) };
  const v = jobs.version(j.id);
  const t0 = Date.now();
  const p = jobs.whenChanged(j.id, v, 5000);
  setTimeout(() => jobs._touch(j), 50);
  assert.equal(await p, true);
  const ms = Date.now() - t0;
  assert.ok(ms >= 150 && ms < 600, `took ${ms} ms`);   // 바뀐 뒤 0.12초 모아서
  assert.equal(jobs.version(j.id), v + 1);
});

test('a stale version answers at once; an unchanged job times out', async () => {
  const j = { id: 'b'.repeat(16) };
  jobs._touch(j);
  assert.equal(await jobs.whenChanged(j.id, 0, 5000), true);   // 화면이 가진 숫자가 이미 지난 것
  const t0 = Date.now();
  assert.equal(await jobs.whenChanged(j.id, jobs.version(j.id), 200), false);
  assert.ok(Date.now() - t0 >= 190);
});

test('several changes in a burst wake every waiter once', async () => {
  const j = { id: 'c'.repeat(16) };
  const v = jobs.version(j.id);
  const ps = [jobs.whenChanged(j.id, v, 5000), jobs.whenChanged(j.id, v, 5000)];
  jobs._touch(j); jobs._touch(j); jobs._touch(j);
  assert.deepEqual(await Promise.all(ps), [true, true]);
  assert.equal(jobs.version(j.id), v + 3);
});

test('a running Check job serves the text of a finished row (cell?row=), and 404 for a row still working', async (t) => {
  const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), express = require('express'), { once } = require('node:events');
  const j = { id: 'd'.repeat(16), upload: 'u'.repeat(16), status: 'running', check: {}, channel: 'shopee', at: Date.now(), items: [{ row: 8, status: 'ok' }, { row: 9, status: 'working' }] };
  t.mock.method(jobs, 'getJob', async () => j);
  t.mock.method(jobs, 'loadTexts', async () => new Map([[8, 'PDP text for row 8']]));
  const app = express(); app.use(require('../bulk-routes').router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api/v1/bulk/jobs/${j.id}/cell?row=`;
  const a = await fetch(base + 8);
  assert.equal(a.status, 200); assert.deepEqual(await a.json(), { row: 8, text: 'PDP text for row 8', running: true });
  const b = await fetch(base + 9);
  assert.equal(b.status, 404); assert.equal((await b.json()).code, 'row_not_ready');
});
