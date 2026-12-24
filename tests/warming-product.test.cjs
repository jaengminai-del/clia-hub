// 배포 뒤 버킷 → 디스크 동기화가 도는 동안의 제품 하나 (2026-12-24 운영: 벌크 비교가 404 → "Couldn't load this now").
//   버킷은 가짜 (S3 클라이언트 send 를 바꾼다) — 네트워크 없음
process.env.CLIA_TEST_BUCKET = '1';
process.env.REVIEW_PREWARM = '0';
Object.assign(process.env, { BUCKET: 'fake', ACCESS_KEY_ID: 'x', SECRET_ACCESS_KEY: 'x', ENDPOINT: 'http://127.0.0.1:9', REGION: 'auto' });
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { Readable } = require('stream');
const { S3Client } = require('@aws-sdk/client-s3');

const SLUG = 'www-lg-com-th-test-ovens-warming-zz9', P = `crawler-py-out/${SLUG}/`;
const files = new Map([
  [`${P}mirror.json`, JSON.stringify({ product_title: 'Warm ZZ9', sections: [] })],
  [`${P}source.json`, JSON.stringify({ url: 'https://www.lg.com/th/test/ovens/warming-zz9/', crawled_at: 1 })],
  [`${P}images/a.jpg`, 'img'],
]);
let gate, open, order = [], broken = false;
const hold = () => { gate = new Promise((r) => { open = r; }); };
S3Client.prototype.send = async function (c) {
  const i = c.input;
  if (c.constructor.name === 'ListObjectsV2Command') {
    if (i.Prefix === 'crawler-py-out/' || i.Prefix === 'crawler-out/') { await gate; return { Contents: [] }; }   // 큰 동기화: 오래 걸린다
    if (broken) throw new Error('bucket down');
    return { Contents: [...files].filter(([k]) => k.startsWith(i.Prefix)).map(([Key, v]) => ({ Key, Size: v.length, ETag: '""' })) };
  }
  if (c.constructor.name === 'GetObjectCommand' && files.has(i.Key)) { order.push(i.Key.slice(P.length)); return { Body: Readable.from([Buffer.from(files.get(i.Key))]) }; }
  throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
};
const store = require('../crawl-store'), cr = require('../crawler-routes'), review = require('../review');
const dir = path.join(cr.OUT_DIR, SLUG), clean = () => fs.rmSync(dir, { recursive: true, force: true });
clean(); after(clean);

async function serve(t) {
  const app = require('express')(); app.use(review.router);
  const s = app.listen(0, '127.0.0.1'); await new Promise((r) => s.once('listening', r)); t.after(() => s.close());
  return (slug) => fetch(`http://127.0.0.1:${s.address().port}/api/v1/review/item/${slug}?channel=shopee`);
}

test('while the big copy runs, one product is fetched first and the item answers 200', async (t) => {
  hold(); const get = await serve(t), all = store.pullAll();
  const r = await Promise.all([get(SLUG), get(SLUG)]);
  assert.deepEqual(r.map((x) => x.status), [200, 200]);
  assert.equal((await r[0].json()).product.title, 'Warm ZZ9');
  assert.equal(order.length, 3, 'asked twice, downloaded once');
  assert.equal(order[2], 'mirror.json', 'mirror.json last: other code reads it as "product is complete"');
  assert.equal((await get('www-lg-com-th-not-there')).status, 404, 'a product that is not in the bucket is still 404');
  open(); await all;
});

test('bucket trouble during the copy: 503 warming_up, not "not found"; after the copy 404 again', async (t) => {
  hold(); const get = await serve(t), all = store.pullAll(); broken = true;
  const r = await get('www-lg-com-th-other');
  assert.equal(r.status, 503); assert.equal((await r.json()).code, 'warming_up');
  open(); await all; broken = false;
  assert.equal((await get('www-lg-com-th-other')).status, 404);
});

test('too slow: false after the limit, and no waiting when no copy runs', async () => {
  hold(); const all = store.pullAll();
  const keys = store.productKeys; store.productKeys = () => new Promise(() => {});
  const at = Date.now();
  assert.equal(await store.ensureProduct('slow-one', 60), false); assert.ok(Date.now() - at < 1000);
  store.productKeys = keys; open(); await all;
  assert.equal(await store.ensureProduct('slow-one', 60), true);
});
