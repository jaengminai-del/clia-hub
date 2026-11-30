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
