// 되돌린 승인은 버킷에서도 없어진다 (approvals.js, 2026-12-30) — 버킷은 메모리로 바꿔 끼운다
const { test, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const store = require('../crawl-store'), approvals = require('../approvals'), { OUT_DIR } = require('../crawler-routes');
const S = 'zz-approval-undo-test', dir = path.join(OUT_DIR, S), fp = path.join(dir, 'approval.json'), bucket = new Map();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pushMs = 0;
mock.method(store, 'pushPaths', async (ps) => { for (const p of ps) { const b = fs.readFileSync(p, 'utf8'); await wait(pushMs); bucket.set(p, b); } return ps.length; });
mock.method(store, 'removePaths', async (ps) => { for (const p of ps) bucket.delete(p); return ps.length; });
fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'mirror.json'), '{}');
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const h = (c) => c.repeat(20);

test('undoing an approval also removes the stored copy, even right after approving', async () => {
  pushMs = 40;
  approvals.write(S, { state: 'approved', by: 'A', hashes: { shopee: h('a') } });
  approvals.revoke(S, 'shopee', h('a'));
  await wait(120);
  assert.ok(!fs.existsSync(fp)); assert.ok(!bucket.has(fp), 'a new server does not get the old approval back');
});
test('the other marketplace stays approved, and approving again is stored', async () => {
  pushMs = 0;
  approvals.write(S, { state: 'approved', by: 'A', hashes: { shopee: h('a'), lazada: h('b') } });
  approvals.revoke(S, 'shopee', h('a')); await wait(20);
  assert.deepEqual(JSON.parse(bucket.get(fp)).hashes, { lazada: h('b') });
  approvals.write(S, { state: 'pending' }); approvals.write(S, { state: 'approved', by: 'B', hashes: { shopee: h('c') } }); await wait(20);
  assert.equal(JSON.parse(bucket.get(fp)).by, 'B');
});
