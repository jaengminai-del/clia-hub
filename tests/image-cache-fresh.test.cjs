// 캡처가 다시 쓰는 그림: 이 서버가 하루 안에 lg.com 에서 직접 받은 것만 (2026-12-22)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const store = require('../crawl-store'), cache = require('../image-cache');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7)]);
const lg = (n) => `https://www.lg.com/content/dam/${n}.jpg`;

test('fresh: only pictures that this server took from lg.com within a day; never a request to lg.com', async (t) => {
  const old = { DIR: cache.DIR, fetchRemote: cache.fetchRemote }; let calls = 0;
  t.after(() => { Object.assign(cache, old); cache._gotAt.clear(); });
  t.mock.method(store, 'putBuffer', async () => true);
  t.mock.method(store, 'getBuffer', async (k) => (k === `media-img/${require('node:crypto').createHash('sha1').update(lg('bucket')).digest('hex')}` ? JPEG : null));
  Object.assign(cache, { DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'fresh-')), fetchRemote: async () => { calls++; return JPEG; } });
  assert.equal(cache.fresh(lg('a')), null);
  await cache.get(lg('a')); await cache.get(lg('bucket'));
  assert.equal(calls, 1);
  assert.deepEqual(cache.fresh(lg('a')), { buf: JPEG, type: 'image/jpeg' });
  assert.equal(cache.fresh(lg('bucket')), null, 'a stored copy of unknown age is not used');
  for (const k of cache._gotAt.keys()) cache._gotAt.set(k, Date.now() - 25 * 3600 * 1000);
  assert.equal(cache.fresh(lg('a')), null);
  assert.equal(cache.fresh('https://evil.test/a.jpg'), null);
  assert.equal(calls, 1);
});
