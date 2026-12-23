// 재배포 겹침 (2026-12-19): 새 서버는 이전 서버가 있을 수 있는 동안 lg.com 상한을 10 − LG_RATE 로만 쓴다 → 두 서버를 합쳐도 초당 10 이하
const { test } = require('node:test');
const assert = require('node:assert/strict');

// 버킷이 있는 운영처럼 (이전 서버의 마무리 표시가 살아 있음)
let lease = { at: Date.now() };
require.cache[require.resolve('../crawl-store')] = { id: 'cs', filename: 'cs', loaded: true, exports: {
  enabled: () => true, getBuffer: async () => Buffer.from(JSON.stringify(lease)), putBuffer: async () => {}, pullAll: async () => null, whenPulled: async () => true } };
const drain = require('../drain');
const lr = require('../lg-rate');

test('new server shares the whitelist with the old one until it is gone', () => {
  delete process.env.LG_RATE;
  assert.equal(drain.sharing(), true);
  assert.equal(lr._cfg().rate, 2, 'old 8 + new 2 = 10');
  process.env.LG_RATE = '9';
  assert.equal(lr._cfg().rate, 1, 'old 9 + new 1 = 10');
  process.env.LG_RATE = '5';
  assert.equal(lr._cfg().rate, 5, 'old 5 + new 5 = 10');
  drain._settlePeer();
  assert.equal(drain.sharing(), false);
  process.env.LG_RATE = '8';
  assert.equal(lr._cfg().rate, 8, 'alone: full cap');
  delete process.env.LG_RATE;
});
