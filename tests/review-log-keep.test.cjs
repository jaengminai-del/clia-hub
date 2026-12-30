// 활동 기록은 줄어들지 않는다 (review-log.js, 2026-12-30) — 버킷은 메모리로 바꿔 끼운다
const { test, beforeEach, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const store = require('../crawl-store'), log = require('../review-log');
const JOB = 'feedfacefeedface', KEY = `bulk/events/${JOB}.jsonl`, FILE = path.join(__dirname, '..', 'media-cache', 'bulk', 'events', `${JOB}.jsonl`);
const bucket = new Map(); let readFails = false, putFails = 0, lag = 0, hang = 0;
mock.method(console, 'warn', () => {});
mock.method(store, 'getBuffer', async (k, strict) => { if (lag) await new Promise((r) => setTimeout(r, Math.random() * lag)); if (hang) { hang--; return new Promise(() => {}); } if (readFails) { if (strict) throw new Error('bucket is busy'); return null; } return bucket.get(k) || null; });
mock.method(store, 'putBuffer', async (k, b) => { if (lag) await new Promise((r) => setTimeout(r, Math.random() * lag)); if (putFails-- > 0) throw new Error('bucket is busy'); bucket.set(k, Buffer.from(b)); return true; });
log._T.check = 10; log._T.look = 50;
const alive = setInterval(() => {}, 1000);
const newServer = () => { fs.rmSync(FILE, { force: true }); log._reset(); };
beforeEach(() => { newServer(); bucket.clear(); readFails = false; putFails = 0; lag = 0; hang = 0; log._RETRY[0] = 20; });
after(() => { clearInterval(alive); fs.rmSync(FILE, { force: true }); });
const add = async (model) => { await log.append([{ job: JOB, rows: [1], model, action: 'approve', by: 'A' }]); await log._sync(JOB); };
const kept = () => String(bucket.get(KEY) || '').split('\n').filter(Boolean).map((l) => JSON.parse(l).model);
const seen = async () => (await log.forJob(JOB)).map((x) => x.model).reverse();

test('a failed read after a redeploy does not replace the earlier log', async () => {
  await add('M1'); await add('M2'); newServer();
  readFails = true; log._RETRY[0] = 20;
  await add('M3'); assert.deepEqual(await seen(), ['M3']);
  assert.deepEqual(kept(), ['M1', 'M2'], 'the bucket still has the earlier log');
  readFails = false; await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(kept(), ['M1', 'M2', 'M3'], 'sent again by itself'); assert.deepEqual(await seen(), ['M1', 'M2', 'M3']);
});
test('two servers during a redeploy do not overwrite each other', async () => {
  await add('M1');
  const other = JSON.stringify({ v: 1, id: 'other1', at: Date.now(), job: JOB, rows: [2], model: 'M2', action: 'approve', by: 'B' });
  bucket.set(KEY, Buffer.from(bucket.get(KEY) + other + '\n'));
  await add('M3'); assert.deepEqual(kept().sort(), ['M1', 'M2', 'M3']);
});
test('a failed upload is sent again, and every line is kept once', async () => {
  log._RETRY[0] = 20; putFails = 1;
  await add('M1'); await Promise.all([add('M2'), add('M3')]); await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(kept().sort(), ['M1', 'M2', 'M3']);
});
test('the weekly clean-up of old uploads leaves the log', () => {
  fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, '{}\n');
  const old = path.join(path.dirname(FILE), '..', 'old-upload-test'); fs.mkdirSync(old, { recursive: true });
  const t = new Date(Date.now() - 30 * 86400e3); fs.utimesSync(old, t, t); fs.utimesSync(path.dirname(FILE), t, t);
  require('../bulk-jobs')._cleanup();
  assert.ok(fs.existsSync(FILE)); assert.ok(!fs.existsSync(old));
});
test('two servers writing at the same moment: both lines end up in the bucket', async () => {
  // 다른 서버: 우리 PUT 과 겹쳐 자기 줄만 있는 파일로 덮는다
  let once = true; const put = store.putBuffer.mock;
  const real = async (k, b) => { bucket.set(k, Buffer.from(b)); if (once) { once = false; setTimeout(() => bucket.set(k, Buffer.from(JSON.stringify({ id: 'b1', at: Date.now(), job: JOB, model: 'B1', action: 'approve' }) + '\n')), 3); } return true; };
  put.mockImplementation(real);
  await add('A1'); assert.deepEqual(kept().sort(), ['A1', 'B1']);
  put.mockImplementation(async (k, b) => { if (putFails-- > 0) throw new Error('bucket is busy'); bucket.set(k, Buffer.from(b)); return true; });
});
test('a server that is being replaced waits until the log is in the bucket', async () => {
  const drain = require('../drain'); readFails = true;
  await log.append([{ job: JOB, rows: [1], model: 'M1', action: 'approve', by: 'A' }]);
  await new Promise((r) => setTimeout(r, 5)); assert.ok(drain.busy() > 0, 'still to be sent, also between tries');
  readFails = false; await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(kept(), ['M1']); assert.equal(drain.busy(), 0);
});
test('a read that never answers does not hold the screen or later uploads', async () => {
  log._T.io = 60; hang = 2;
  await log.append([{ job: JOB, rows: [1], model: 'M1', action: 'approve', by: 'A' }]);
  const t = Date.now(); assert.deepEqual(await seen(), ['M1']); assert.ok(Date.now() - t < 500);
  await new Promise((r) => setTimeout(r, 200)); assert.deepEqual(kept(), ['M1']); log._T.io = 30000;
});
test('a broken line in the local file does not lose the next one or keep the server busy', async () => {
  fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, '{"id":"half');
  await add('M1'); await add('M2');
  assert.deepEqual(kept().sort(), ['M1', 'M2']); assert.deepEqual((await seen()).sort(), ['M1', 'M2']); assert.equal(require('../drain').busy(), 0);
});
test('an upload that took too long is stopped, so it cannot overwrite newer lines later', async () => {
  log._T.io = 40; let slow = true;
  store.putBuffer.mock.mockImplementation(async (k, b, type, signal) => { if (slow) { slow = false; await new Promise((r) => setTimeout(r, 150)); if (signal.aborted) throw new Error('aborted'); } bucket.set(k, Buffer.from(b)); return true; });
  await log.append([{ job: JOB, rows: [1], model: 'M1', action: 'approve', by: 'A' }]); await new Promise((r) => setTimeout(r, 80));
  await add('M2'); await new Promise((r) => setTimeout(r, 150)); assert.deepEqual(kept(), ['M1', 'M2']); log._T.io = 30000;
});
