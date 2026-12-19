const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// crawler-routes 를 가짜로 (실제 크롤을 띄우지 않는다)
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'precrawl-'));
const fake = { OUT_DIR: OUT, people: 0, calls: [], slugify: (u) => u.replace(/[^a-z0-9]+/gi, '-').toLowerCase(),
  peopleCrawling: () => fake.people,
  startCrawl: (url, o) => {   // 실제 크롤처럼 source.json 의 크롤 시각을 새로 쓴다 (launchPipeline)
    fake.calls.push({ url, ...o });
    fs.writeFileSync(path.join(OUT, fake.slugify(url), 'source.json'), JSON.stringify({ url, crawled_at: Date.now() / 1000 }));
    return { jobId: 'j' + fake.calls.length };
  },
  jobOf: () => ({ exited: true }) };
require.cache[require.resolve('../crawler-routes')] = { id: 'cr', filename: 'cr', loaded: true, exports: fake };
const pre = require('../precrawl');

const DAY = 24 * 3600e3;
function product(url, ageMs) {
  const d = path.join(OUT, fake.slugify(url));
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'mirror.json'), '{}');
  fs.writeFileSync(path.join(d, 'source.json'), JSON.stringify({ url, crawled_at: (Date.now() - ageMs) / 1000 }));
}

beforeEach(() => {
  pre._reset(); fake.calls.length = 0; fake.people = 0;
  fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT);
  for (const k of Object.keys(process.env)) if (k.startsWith('CLIA_PRECRAWL')) delete process.env[k];
});

test('pick alternates new sitemap products and the oldest stale product, and skips recent failures', () => {
  const have = new Map([['a', { url: 'A', at: 0 }], ['b', { url: 'B', at: 5 }], ['c', { url: 'C', at: 10 * DAY }]]);
  const base = { have, fresh: ['A', 'N1', 'N2'], now: 10 * DAY, refreshMs: DAY, slugify: (u) => u.toLowerCase(), failed: new Map() };
  assert.deepEqual(pre.pick({ ...base, turnNo: 0 }), { url: 'N1', force: false, kind: 'fresh' });
  assert.deepEqual(pre.pick({ ...base, turnNo: 1 }), { url: 'A', force: true, kind: 'refresh' });   // 가장 오래된 것
  const failed = new Map([['n1', 10 * DAY - 1000], ['a', 10 * DAY - 1000]]);
  assert.equal(pre.pick({ ...base, failed, turnNo: 0 }).url, 'N2');
  assert.equal(pre.pick({ ...base, failed, turnNo: 1 }).url, 'B');
  assert.equal(pre.pick({ ...base, fresh: ['A'], have: new Map([['a', { url: 'A', at: 10 * DAY }]]), turnNo: 0 }), null);   // 할 일 없음
});

test('off by default: no crawl', async () => {
  product('https://www.lg.com/th/x/old1', 3 * DAY);
  await pre.tick();
  assert.equal(fake.calls.length, 0);
  assert.equal(pre.start(), false);
});

test('on: refreshes a stale product in the low lane, one at a time; waits while people crawl; keeps the hourly cap', async () => {
  process.env.CLIA_PRECRAWL = '1';
  process.env.CLIA_PRECRAWL_PER_HOUR = '2';
  product('https://www.lg.com/th/x/old1', 3 * DAY);
  product('https://www.lg.com/th/x/old2', 2 * DAY);
  product('https://www.lg.com/th/x/new', 1000);
  fake.people = 1;
  await pre.tick();
  assert.equal(fake.calls.length, 0, 'a person is crawling → wait');
  assert.equal(pre.stats().skippedBusy, 1);
  fake.people = 0;
  await pre.tick();
  await pre.tick();
  await pre.tick();   // 시간당 2개 — 세 번째는 하지 않는다
  assert.deepEqual(fake.calls.map((c) => [c.url.split('/').pop(), c.force, c.low, c.prio]), [['old1', true, true, 2], ['old2', true, true, 2]]);
  assert.equal(pre.stats().ok, 2);
});
