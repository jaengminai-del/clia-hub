process.env.REVIEW_PREWARM = '0';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { _reusable: reusable } = require('../review');

const rec = (extra) => ({ v: 99, hash: 'h1', shot: { key: 'k1', bytes: 100 }, align: null, alignErr: '', ...extra });

test('the other channel\'s analysis is reused for the same images and capture', () => {
  assert.equal(reusable(rec({ align: { anchors: [] } }), 'h1', 'k1', 100), true);
  assert.equal(reusable(rec({ alignErr: 'no boxes' }), 'h1', 'k1', 100), true);
  assert.equal(reusable(rec(), 'h2', 'k1', 100), false);
  assert.equal(reusable(rec(), 'h1', 'k2', 100), false);
  assert.equal(reusable(rec(), 'h1', 'k1', 101), false);
  assert.equal(reusable(null, 'h1', 'k1', 100), false);
});

test('a transient align error is measured again, not copied to the other channel', () => {
  const err = 'RuntimeError: Chromium을 실행할 수 없습니다 (playwright install chromium 필요)';
  assert.equal(reusable(rec({ alignErr: err }), 'h1', 'k1', 100), false);
  assert.equal(reusable(rec({ alignErr: 'Error: spawn EAGAIN' }), 'h1', 'k1', 100), false);
});
