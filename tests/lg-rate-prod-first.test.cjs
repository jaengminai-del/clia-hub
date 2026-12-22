// 운영과 스테이징은 lg.com 줄을 같이 쓰지만 운영이 먼저 (2026-12-22)
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const lr = require('../lg-rate');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
beforeEach(() => lr._reset());

test('production requests go first, even when staging asked earlier', async () => {
  const order = [], ps = [];
  const go = (name, o) => ps.push(lr.acquireHere(o).then((rel) => { order.push(name); rel(200); }));
  const first = await lr.acquireHere({});   // 다음 시작까지의 틈 동안 줄이 쌓인다
  for (let i = 0; i < 2; i++) go('staging', { other: true, high: true });
  go('low', { low: true }); go('normal', {}); go('high', { high: true });
  first(200);
  await Promise.all(ps);
  assert.deepEqual(order.slice(3), ['staging', 'staging']);
});

test('staging holds at most two slots, so a stalled staging leaves room for production', async () => {
  let n = 0; const rels = [];
  for (let i = 0; i < 5; i++) lr.acquireHere({ other: true }).then((r) => { n++; rels.push(r); });
  await sleep(700);
  assert.equal(n, 2);
  const mine = await Promise.all([1, 2, 3, 4].map(() => lr.acquireHere({})));   // 운영은 바로
  assert.equal(lr.stats().otherActive, 2);
  mine.forEach((r) => r(200)); rels.splice(0).forEach((r) => r(200));
  await sleep(1500);
  assert.equal(n, 4, 'staging goes on when slots come back');
  rels.splice(0).forEach((r) => r(200)); await sleep(500); rels.splice(0).forEach((r) => r(200));
  assert.equal(lr.stats().active, 0);
});

test('the server puts other machines last, but not the old production server during a deploy', () => {
  const s = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(s, /other: remote && !\(req\.body && req\.body\.drain\)/);
  const l = fs.readFileSync(path.join(__dirname, '..', 'lg-rate.js'), 'utf8');
  assert.match(l, /g\.strict \? \{\} : \{ drain: true \}/);
});
