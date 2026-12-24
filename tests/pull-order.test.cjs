// 재배포 직후의 동기화 차례 (2026-12-24): 작은 제품 기록 먼저 → 벌크 작업이 바로 열린다 · 필요한 제품은 앞당긴다 · 새로 쓴 파일은 덮지 않는다
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), { Readable } = require('node:stream'), { once } = require('node:events');
process.env.CLIA_TEST_BUCKET = '1';
Object.assign(process.env, { CLIA_BUCKET: 'test-only', ACCESS_KEY_ID: 'x', SECRET_ACCESS_KEY: 'x', ENDPOINT: 'http://127.0.0.1:9' });
const { S3Client } = require('@aws-sdk/client-s3');
const store = require('../crawl-store'), OUT = path.join(__dirname, '..', 'crawler-py', 'out');
let cur = null; S3Client.prototype.send = async (c) => cur(c);   // crawl-store 는 클라이언트를 한 번만 만든다
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

// 버킷 흉내: 큰 파일(pc.html · png)은 open() 하기 전에는 오지 않는다
function bucket(t, slugs, hold = /\.(html|png)$/, more = {}) {
  const files = new Map(), got = [], gates = new Map();
  for (const s of slugs) for (const [n, body] of [['pc.html', '<p>x</p>'], ['a.png', 'png'], ['source.json', JSON.stringify({ url: `https://www.lg.com/th/x/${s}`, crawled_at: 1 })], ['mirror.json', '{"sections":[]}'], ['approval.json', '{}'], ...Object.entries(more)]) files.set(`crawler-py-out/${s}/${n}`, body);
  cur = async (c) => {
    const i = c.input;
    if (c.constructor.name === 'ListObjectsV2Command') return { Contents: [...files].filter(([k]) => k.startsWith(i.Prefix)).map(([Key, b]) => ({ Key, Size: b.length, ETag: '"x"' })) };
    if (c.constructor.name !== 'GetObjectCommand') return {};
    got.push(i.Key);
    if (hold.test(i.Key)) await new Promise((r) => gates.set(i.Key, r));
    return { Body: Readable.from([files.get(i.Key)]) };
  };
  t.after(() => { for (const s of slugs) fs.rmSync(path.join(OUT, s), { recursive: true, force: true }); });
  return { got, gates, open: (re = /./) => { for (const [k, r] of gates) if (re.test(k)) { gates.delete(k); r(); } } };
}
const finish = async (b, run) => { let done = false; run.finally(() => { done = true; }); while (!done) { b.open(); await tick(5); } return run; };

test('small product records come first; a needed product jumps the queue; nothing is downloaded twice', async (t) => {
  const slugs = Array.from({ length: 12 }, (_, i) => `zz-pull-order-${i}`), b = bucket(t, slugs);
  const run = store.pullAll({ log() {} });
  assert.equal(await store.whenListed(3000), true);
  assert.ok(slugs.every((s) => ['source', 'mirror', 'approval'].every((n) => fs.existsSync(path.join(OUT, s, n + '.json')))));
  assert.equal(await store.whenPulled(0), false);   // 큰 파일은 아직
  const last = slugs[11];
  assert.equal(store.productPending(last), true);
  assert.equal(await store.ensureProduct(last, 30), false);   // 기다린 시간이 지나면 false
  const p = store.ensureProduct(last, 3000);
  await tick(); b.open(new RegExp(`/${last}/`));
  assert.equal(await p, true);
  assert.ok(fs.existsSync(path.join(OUT, last, 'pc.html')) && fs.existsSync(path.join(OUT, last, 'a.png')));
  assert.equal(store.productPending(last), false);
  assert.equal(await store.whenPulled(0), false);
  const s = await finish(b, run);
  assert.deepEqual([s.downloaded, s.failed, new Set(b.got).size, b.got.length], [60, 0, 60, 60]);
  assert.equal(await store.ensureProduct(last), true); assert.equal(await store.whenListed(0), true); assert.equal(store.productPending(last), false);
});

test('a file this server wrote during the copy is not replaced by the older copy in the bucket', async (t) => {
  const s = 'zz-pull-order-new', b = bucket(t, [s]);
  const run = store.pullAll({ log() {} });
  await store.whenListed(3000); await tick();
  fs.writeFileSync(path.join(OUT, s, 'pc.html'), 'new crawl');
  await finish(b, run);
  assert.equal(fs.readFileSync(path.join(OUT, s, 'pc.html'), 'utf8'), 'new crawl');
  assert.deepEqual(fs.readdirSync(path.join(OUT, s)).filter((x) => x.includes('.part-')), []);
});

test('a finished job opens while the large files are still being copied', async (t) => {
  const jobs = require('../bulk-jobs'), b = bucket(t, ['zz-pull-order-job']);
  t.mock.method(jobs, 'getJob', async () => ({ id: 'a', status: 'ready', items: [] }));
  t.mock.method(jobs, 'jobView', () => ({ id: 'a', items: [], mirror: fs.existsSync(path.join(OUT, 'zz-pull-order-job', 'mirror.json')) }));
  const app = require('express')(); app.use(require('../bulk-routes').router);
  const srv = app.listen(0, '127.0.0.1'); await once(srv, 'listening'); t.after(() => srv.close());
  const run = store.pullAll({ log() {} }), t0 = Date.now();
  const j = await (await fetch(`http://127.0.0.1:${srv.address().port}/api/v1/bulk/jobs/a`)).json();
  assert.equal(j.mirror, true);   // 제품 기록은 받은 뒤에 센다
  assert.ok(Date.now() - t0 < 3000); assert.equal(await store.whenPulled(0), false);
  await finish(b, run);
});

test('a Singapore draft is never made without its features while the page file is still on its way', async (t) => {
  const D = require('../sg-draft'), s = 'www-lg-com-sg-refrigerators-zz-pull', url = 'https://www.lg.com/sg/refrigerators/zz-pull/', dir = path.join(OUT, s);
  const b = bucket(t, [s], /\.(html|png)$/, { 'mirror.json': JSON.stringify({ product_title: 'Fridge', sections: [{ specs: [{ label: 'Storage Volume Total (L)', value: '300' }, { label: 'ENERGY CONSUMPTION GRADE', value: '3 ticks' }, { label: 'Finish (Door)', value: 'Silver' }] }] }),
    'pc.html': '<ul id="keyFeatureList"><li>Linear Cooling</li></ul>', 'lg_gone.json': '{}' });
  const run = store.pullAll({ log() {} });
  await store.whenListed(3000);
  assert.ok(fs.existsSync(path.join(dir, 'lg_gone.json')));   // lg.com 에서 내려간 표시도 먼저
  assert.equal(D.kindOf(url, D.facts(dir).specs), 'fridge');
  assert.deepEqual(D.facts(dir).features(), []);              // 아직 pc.html 이 없다
  assert.equal(await D.pagesReady([{ slug: s, url }], 30), false);
  // 작업의 글 주소는 그동안 503 warming_up — 특징이 빠진 초안을 보여 주지 않는다
  const jobs = require('../bulk-jobs');
  t.mock.method(jobs, 'getJob', async () => ({ id: 'a', status: 'ready', channel: 'shopee', country: 'sg', items: [{ row: 2, status: 'ok', slug: s, url }] }));
  t.mock.method(jobs, 'reviewTexts', async () => ({ 2: D.facts(dir).features() }));
  const app = require('express')(); app.use(require('../bulk-routes').router);
  const srv = app.listen(0, '127.0.0.1'); await once(srv, 'listening'); t.after(() => srv.close());
  const asked = fetch(`http://127.0.0.1:${srv.address().port}/api/v1/bulk/jobs/a/texts`), ready = D.pagesReady([{ slug: s, url }], 3000);
  await tick(100); b.open(/pc\.html$/);                         // 그림은 아직, pc.html 만 온다
  assert.equal(await ready, true); assert.deepEqual((await (await asked).json()).rows, { 2: ['Linear Cooling'] });
  assert.equal(await store.whenPulled(0), false);
  assert.deepEqual(D.facts(dir).features(), ['Linear Cooling']);   // 빈 목록을 기억하지 않는다
  assert.match(D.forListing('', url, dir).text, /Linear Cooling/);
  await finish(b, run);
});
