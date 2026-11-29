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

test('a crawl with nothing to build is skipped by prewarm, one with content is not', () => {
  const { _nothingToBuild: empty } = require('../review');
  // lg.com shows no feature content: sections moved to _lg_hidden, gallery only
  assert.equal(empty({ sections: [], _lg_hidden: { sections: [{}] }, _gallery: ['a.jpg'] }), true);
  // page gone from lg.com (404): empty crawl
  assert.equal(empty({ sections: [] }), true);
  assert.equal(empty({ sections: [{ title: 'no component id' }] }), true);
  // something to build
  assert.equal(empty({ sections: [{ component_id: 'ST0001' }] }), false);
  assert.equal(empty({ sections: [], _no_feature_area: true, _gallery: ['a.jpg'] }), false);
  // never crawled: left to the existing flow
  assert.equal(empty(null), false);
});
