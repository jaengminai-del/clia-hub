// 제작 기록 1a (2026-12-08, docs/one-producer-design.md 4.1): 형식 · 읽기 · 쓰기 · 문제 등록부.
//   읽는 곳은 어드민 API 하나 (1b) — 화면 · 엑셀 · 메일 동작 변화 없음 (마지막 테스트 · production-hooks.test.cjs 가 지킨다)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crawler = require('../crawler-routes');
const store = require('../crawl-store');
const rec = require('../production/record');
const kinds = require('../production/kinds');

const ROOT = path.join(__dirname, '..');
function env(t, { on = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-production-'));
  const old = crawler.OUT_DIR, oldSw = process.env.PRODUCTION_RECORD;
  crawler.OUT_DIR = dir;
  if (on) process.env.PRODUCTION_RECORD = '1'; else delete process.env.PRODUCTION_RECORD;
  t.after(() => {
    crawler.OUT_DIR = old;
    if (oldSw === undefined) delete process.env.PRODUCTION_RECORD; else process.env.PRODUCTION_RECORD = oldSw;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const pushed = [];
  t.mock.method(store, 'pushPaths', async (ps) => { pushed.push(...ps); return ps.length; });
  return { dir, pushed };
}
const product = (dir, slug) => { fs.mkdirSync(path.join(dir, slug), { recursive: true }); fs.writeFileSync(path.join(dir, slug, 'mirror.json'), '{}'); };
const S20 = '0123456789abcdef0123', S64 = '0123456789abcdef'.repeat(4);

test('write then read: same record, written via a temp file and pushed to the bucket', async (t) => {
  const { dir, pushed } = env(t);
  product(dir, 'example-washer');
  const r = await rec.note('example-washer', 'shopee', {
    inputs: { crawled_at: 100, mirror: 'aaaa', edit: '', listing: '', rules: { summary: 4, slice: 2 } },
    steps: { slices: { state: 'ok', at: 1, key: S20 }, summary: { state: 'fail', at: 2, tries: 2 } },
    slices: { hash: S20, n: 9, broken: [] }, cell: { digest: S64, chars: 2480, cut: false },
    deliver: { slices: S20, cell: S64 }, problems: [{ code: 'sum', sys: true, step: 'summary' }], logRef: 'bulk:00000000000000a1:row:2',
  }, { src: 'bulk:00000000000000a1' });
  assert.equal(r.v, 1); assert.equal(r.gen, 1); assert.equal(r.src, 'bulk:00000000000000a1');
  assert.deepEqual(rec.read('example-washer', 'shopee'), r);
  assert.deepEqual(r.problems, [{ code: 'sum', tag: 'system', step: 'summary' }]);   // sys 가 붙은 요약 실패 → system
  const fp = rec.fileOf('example-washer', 'shopee');
  assert.equal(fp, path.join(dir, 'example-washer', 'production-shopee.json'));
  assert.deepEqual(fs.readdirSync(path.dirname(fp)).filter((f) => f.endsWith('.tmp')), []);
  await new Promise((r2) => setImmediate(r2));
  assert.deepEqual(pushed, [fp]);
  assert.equal(rec.read('example-washer', 'lazada'), null);   // 채널마다 따로 (결정 7)
});

test('read never throws: missing, broken, other version or channel → null', (t) => {
  const { dir } = env(t);
  product(dir, 'p');
  const fp = path.join(dir, 'p', 'production-lazada.json');
  assert.equal(rec.read('p', 'lazada'), null);
  fs.writeFileSync(fp, '{"v":1,"ch":"lazada"');            // 반쯤 쓴 파일
  assert.equal(rec.read('p', 'lazada'), null);
  fs.writeFileSync(fp, JSON.stringify({ v: 2, ch: 'lazada' }));
  assert.equal(rec.read('p', 'lazada'), null);
  fs.writeFileSync(fp, JSON.stringify({ v: 1, ch: 'shopee' }));
  assert.equal(rec.read('p', 'lazada'), null);
});

test('names: product slug or _bundle-<16 hex> only; channels shopee · lazada · tiktok', (t) => {
  env(t);
  for (const bad of ['', '.', '..', '../x', 'a/b', '_x', '_bundle-xyz', '_bundle-0123']) assert.equal(rec.fileOf(bad, 'shopee'), '', bad);
  assert.equal(rec.fileOf('p', 'amazon'), '');
  for (const ch of ['shopee', 'lazada', 'tiktok']) assert.ok(rec.fileOf('p', ch).endsWith(`production-${ch}.json`));
  const b = rec.bundleSlug('0123456789abcdef');
  assert.equal(b, '_bundle-0123456789abcdef');
  assert.ok(rec.fileOf(b, 'tiktok'));
  assert.equal(rec.bundleSlug('nothex'), '');
});

test('gen goes up only when inputs change; steps merge per step; unknown fields dropped', async (t) => {
  const { dir } = env(t);
  product(dir, 'p');
  await rec.note('p', 'lazada', { inputs: { a: 1, b: { c: 2, d: 3 } }, steps: { html: { state: 'ok', at: 1 } } });
  let r = await rec.note('p', 'lazada', { inputs: { b: { d: 3, c: 2 }, a: 1 }, steps: { slices: { state: 'run', at: 2, junk: 1 }, nope: { state: 'ok' }, cell: { state: 'maybe' } }, junk: 1 });
  assert.equal(r.gen, 1);                                                          // 키 순서만 다름 → 같은 입력
  assert.deepEqual(Object.keys(r.steps).sort(), ['html', 'slices']);
  assert.deepEqual(r.steps.slices, { state: 'run', at: 2 });
  assert.equal(r.junk, undefined);
  r = await rec.note('p', 'lazada', { inputs: { a: 2, b: { c: 2, d: 3 } } });
  assert.equal(r.gen, 2);
  assert.deepEqual(Object.keys(r.steps).sort(), ['html', 'slices']);               // 다른 칸만 보낸 쓰기는 단계를 지우지 않는다
});

test('two writes at once to the same file: both kept (one after the other)', async (t) => {
  const { dir } = env(t);
  product(dir, 'p');
  await Promise.all([
    rec.note('p', 'tiktok', { steps: { html: { state: 'ok', at: 1 } } }),
    rec.note('p', 'tiktok', { steps: { cell: { state: 'ok', at: 2 } } }),
    rec.note('p', 'tiktok', { lg: { shot: { key: 'k', w: 1, h: 2 } } }),
  ]);
  const r = rec.read('p', 'tiktok');
  assert.deepEqual(Object.keys(r.steps).sort(), ['cell', 'html']);
  assert.equal(r.lg.shot.key, 'k');
});

test('switch off, product not crawled, or a failing disk / bucket: nothing thrown, nothing written', async (t) => {
  const { dir } = env(t, { on: false });
  product(dir, 'p');
  assert.equal(await rec.note('p', 'shopee', { steps: { html: { state: 'ok' } } }), null);    // 스위치 꺼짐 (기본)
  assert.equal(fs.existsSync(path.join(dir, 'p', 'production-shopee.json')), false);
  process.env.PRODUCTION_RECORD = '1';
  assert.equal(await rec.note('not-crawled', 'shopee', { steps: { html: { state: 'ok' } } }), null);
  assert.equal(fs.existsSync(path.join(dir, 'not-crawled')), false);
  assert.ok(await rec.note(rec.bundleSlug('0123456789abcdef'), 'shopee', { steps: { html: { state: 'ok' } } }));   // 묶음은 크롤 폴더가 없어도
  const warn = t.mock.method(console, 'warn', () => {});
  const rn = t.mock.method(fs, 'renameSync', () => { throw new Error('disk full'); });
  assert.equal(await rec.note('p', 'shopee', { steps: { html: { state: 'ok' } } }), null);
  assert.ok(warn.mock.calls.some((c) => c.arguments[0] === '[production] 기록 쓰기 실패'));
  rn.mock.restore();
  store.pushPaths.mock.mockImplementation(async () => { throw new Error('bucket down'); });
  assert.ok(await rec.note('p', 'shopee', { steps: { html: { state: 'ok' } } }));
  await new Promise((r) => setImmediate(r));
  assert.ok(warn.mock.calls.some((c) => c.arguments[0] === '[production] 버킷 업로드 실패'));
});

test('delivery fingerprint: slice hash + cell digest, per channel (decision 3)', () => {
  const a = { deliver: { slices: S20, cell: S64 } };
  assert.deepEqual(rec.deliverOf(a), { slices: S20, cell: S64 });
  assert.equal(rec.sameDelivery(a, { deliver: { slices: S20, cell: S64 } }), true);
  assert.equal(rec.sameDelivery(a, { deliver: { slices: S20, cell: 'x' } }), false);   // 셀만 바뀌어도 다름
  assert.equal(rec.sameDelivery(a, { deliver: null }), false);
  assert.equal(rec.sameDelivery(null, null), false);
  assert.equal(rec._merge(null, 'p', 'shopee', { deliver: { slices: S20 } }).deliver, null);   // 반쪽 지문은 지문이 아니다
});

test('problem registry: every failure code and AI check has a tag; unknown or sys → system', () => {
  for (const tag of Object.values(kinds.KINDS)) assert.ok(kinds.TAGS.includes(tag));
  // 준비 실패 code (#178 fail-kind.js 가 있으면 그 목록 전부)
  const fk = path.join(ROOT, 'fail-kind.js');
  const codes = fs.existsSync(fk) ? [...fs.readFileSync(fk, 'utf8').matchAll(/\['(\w+)', \//g)].map((m) => m[1]).concat('other') : [];
  for (const c of codes) assert.ok(kinds.KINDS[c], `fail-kind ${c}`);
  for (const c of ['empty', 'not_product', 'too_long']) assert.equal(kinds.tagOf(c), 'content');
  for (const c of ['busy', 'build', 'no_crawl', 'crawl', 'timeout', 'net', 'interrupted', 'other']) assert.equal(kinds.tagOf(c), 'system');
  // AI 체크 k — bulk-jobs.js aiChecks 가 내는 것 전부
  const src = fs.readFileSync(path.join(ROOT, 'bulk-jobs.js'), 'utf8');
  const body = src.slice(src.indexOf('function aiChecks('), src.indexOf('\n}\n', src.indexOf('function aiChecks(')));
  const ks = [...new Set([...body.matchAll(/\{ k: '(\w+)'/g)].map((m) => m[1]))];
  assert.ok(ks.length >= 5, ks.join(' '));
  for (const k of ks) assert.ok(kinds.KINDS[k], `aiChecks ${k}`);
  assert.equal(kinds.tagOf('something-new'), 'system');
  assert.equal(kinds.tagOf('txt'), 'content');
  assert.equal(kinds.tagOf('txt', true), 'system');
  assert.deepEqual(kinds.fromAi([{ k: 'img', ok: true }, { k: 'n12', ok: false }, { k: 'txt', ok: false, n: 2 }, { k: 'fetch', ok: false, sys: true }]),
    [{ code: 'txt', sys: false, step: 'checks' }, { code: 'fetch', sys: true, step: 'img' }]);
});

test('no behaviour change: outside production/ only the admin read API uses the record (writes go through production/hooks)', () => {
  const hits = [];
  const walk = (d) => {
    for (const n of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', '.git', 'production', 'crawler-py', 'media-cache', 'tests'].includes(n.name) || n.name.startsWith('.')) continue;
      const p = path.join(d, n.name);
      if (n.isDirectory()) walk(p);
      else if (/\.(c?js|html)$/.test(n.name) && !p.endsWith('production-record.test.cjs') && /production\/(record|kinds)|production-(shopee|lazada|tiktok)/.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(ROOT, p));
    }
  };
  walk(ROOT);
  assert.deepEqual(hits, ['admin-production.js']);
});
