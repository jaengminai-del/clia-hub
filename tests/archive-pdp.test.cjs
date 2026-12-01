// Archive 목록: PDP 유형 요약 · 갤러리용 썸네일 · 페이지 나누기 · reindex (archive.js pdpInfo · summary · list · reindex, 2026-12-01)
// 합성 엑셀로: 다섯 유형이 정확히 나뉘고 합계 = 상품 수, 경계 사례(이미지 1장 + 글 몇 줄 · 스펙표만 · 공백 · 제로폭),
// 60개씩 페이지, 유형 필터, 예전 목록(유형 없음) reindex 미리 보기(쓰기 0) → 저장 → 다시(변화 0).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-pdp-'));
process.env.ARCHIVE_DIR = ROOT;
process.on('exit', () => fs.rmSync(ROOT, { recursive: true, force: true }));
const store = require('../crawl-store');
const crawler = require('../crawler-routes');
const archive = require('../archive');
const backfill = require('../scripts/archive-backfill.js');
const xlsx = require('../bulk-xlsx');
const fx = require('./fixtures/market-xlsx.cjs');

const IMG = (i) => `https://cf.shopee.co.th/file/th-11134207-7r98o-img${i}`;
const imgs = (n) => Array.from({ length: n }, (_, i) => IMG(i)).join('\n');
const SPEC = 'รุ่น\nTX2521DT5O\nประเภท\nเครื่องซักผ้า\nความจุ\n21 กก.';

test('PDP type rules: five types and the boundary cases', () => {
  const t = (x) => archive.pdpInfo(x).type;
  assert.equal(t(''), 'none');
  assert.equal(t('   \n\t '), 'none');
  assert.equal(t('​‌﻿  \n'), 'none');                         // 제로폭 · nbsp 만
  assert.equal(t('QNED with Quantum Dot NanoCell colour.'), 'text');
  assert.equal(t('รุ่น\nTX2521DT5O'), 'text');                                       // 한 쌍뿐 → 글
  assert.equal(t('Knock twice to see inside.\nLinearCooling keeps food fresh up to 7 days longer than a normal fridge.'), 'text');
  assert.equal(t(SPEC), 'spec');
  assert.equal(t('Size: 65"\nResolution: 4K UHD\nRefresh: 120Hz'), 'spec');        // 한 줄에 '항목: 값'
  assert.equal(t(SPEC + '\nThis refrigerator keeps your food fresh for longer with LinearCooling technology.'), 'text');   // 마케팅 문단이 있으면 글
  assert.equal(t('Perfect black.\nα9 AI Processor.\n' + IMG(0)), 'image-part');      // 이미지 한 장 + 글 몇 줄
  assert.equal(t(imgs(archive.PDP.IMAGE_FULL - 1)), 'image-part');
  assert.equal(t(imgs(archive.PDP.IMAGE_FULL)), 'image-full');
  assert.equal(t('<article class="lzd-article"><p> </p></article>'), 'none');       // 빈 HTML
  assert.equal(t('<article class="lzd-article"><p>Hi</p><img src="https://th-live-01.slatic.net/p/a.png"/></article>'), 'image-part');
  assert.deepEqual(archive.pdpInfo('Perfect black.\n' + IMG(7)), { type: 'image-part', imgs: 1, thumb: IMG(7), snippet: 'Perfect black.' });
  assert.equal(archive.thumbUrl(IMG(1)), IMG(1) + '@resize_w360_nl');
  assert.equal(archive.thumbUrl('https://th-live-01.slatic.net/p/a1b2.png'), 'https://th-live-01.slatic.net/p/a1b2.png_360x360q75.png_.webp');
  assert.equal(archive.thumbUrl('https://x.example/media/slices/0123456789abcdef0123/s-1.jpg'), 'https://x.example/media/slices-t/0123456789abcdef0123/s-1.jpg');
});

test('summary adds up, pages of 60, type filter, reindex dry/apply/idempotent', async (t) => {
  const B = new Map(), writes = [];
  t.mock.method(store, 'enabled', () => true);
  t.mock.method(store, 'listRemote', async (prefix) => new Map([...B.keys()].filter((k) => k.startsWith(prefix)).map((k) => [k, { size: B.get(k).length }])));
  t.mock.method(store, 'getBuffer', async (k) => B.get(k) || null);
  t.mock.method(store, 'putBuffer', async (k, b) => { writes.push(k); B.set(k, b); return true; });
  t.mock.method(global, 'fetch', async (u) => { throw new Error('no network: ' + u); });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-pdp-out-'));
  const old = crawler.OUT_DIR; crawler.OUT_DIR = out;
  t.after(() => { crawler.OUT_DIR = old; fs.rmSync(out, { recursive: true, force: true }); });
  // 130 상품: 다섯 유형 26개씩
  const kinds = [['none', () => ' ​ '], ['text', (i) => `Great TV ${i} with stunning picture.`], ['spec', () => SPEC],
    ['image-part', (i) => `Line ${i}\n${imgs(3)}`], ['image-full', () => imgs(10)]];
  const rows = Array.from({ length: 130 }, (_, i) => [5000000000 + i * 7, `LG item ${i} สินค้า`, kinds[i % 5][1](i), `MODEL${i}A.ATH`]);
  const buf = await fx.shopeeRows(rows), wb = await xlsx.load(buf), a = require('../bulk-routes').analyze(wb, 'mass_update_basic_info_20261201090000.xlsx');
  const r = await archive.recordAll({ upload: 'dddd000000000001', buf, wb, analysis: a, rows: archive.rowsOf(a), market: 'shopee', country: 'th',
    fileName: 'mass_update_basic_info_20261201090000.xlsx', uploadAt: Date.parse('2026-12-01T02:00:00Z') });
  assert.equal(r.status, 'recorded');
  const sum = await archive.summary({ market: 'shopee', country: 'th' });
  assert.deepEqual(sum.counts, { none: 26, text: 26, spec: 26, 'image-part': 26, 'image-full': 26 });
  assert.equal(Object.values(sum.counts).reduce((x, y) => x + y, 0), sum.total);
  assert.equal(sum.total, 130);
  // 60개씩
  const p1 = await archive.list({ market: 'shopee', country: 'th' });
  assert.deepEqual([p1.total, p1.items.length, p1.next], [130, 60, 60]);
  const p3 = await archive.list({ market: 'shopee', country: 'th', offset: 120 });
  assert.deepEqual([p3.items.length, p3.next], [10, null]);
  const all = new Set([...(await archive.list({ market: 'shopee', country: 'th', limit: 200 })).items.map((x) => x.pid)]);
  assert.equal(all.size, 130);
  // 유형 필터 · 썸네일
  const sp = await archive.list({ market: 'shopee', country: 'th', pdp: 'spec' });
  assert.equal(sp.total, 26);
  assert.ok(sp.items.every((x) => x.pdp === 'spec' && !x.thumb && x.snippet.startsWith('รุ่น')));
  const im = await archive.list({ market: 'shopee', country: 'th', pdp: 'image-full' });
  assert.ok(im.items.every((x) => x.thumb === IMG(0) + '@resize_w360_nl' && x.full === IMG(0) && x.imgs === 10));
  // 예전 목록(유형 없음)처럼 만들기 → reindex
  const ik = 'archive/index/shopee-th.json';
  const stripped = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(ROOT, ik), 'utf8'))).map(([p, e]) => { const { pdp, imgs: n, thumb, snippet, ...rest } = e; return [p, rest]; }));
  fs.writeFileSync(path.join(ROOT, ik), JSON.stringify(stripped)); B.set(ik, Buffer.from(JSON.stringify(stripped)));
  assert.deepEqual([(await archive.summary({ market: 'shopee', country: 'th' })).unknown], [130]);
  const w0 = writes.length, L = [];
  const dry = await backfill.reindexAll({ apply: false }, (x) => L.push(x));
  assert.deepEqual([dry.changed, writes.length], [130, w0]);   // 미리 보기: 쓰기 0
  assert.ok(L.some((x) => /^shopee\/th: 상품 130 · 바뀜 130 · none 26 · text 26 · spec 26 · image-part 26 · image-full 26$/.test(x)));
  assert.ok(L.some((x) => /이미지 장수: 0장 78 · 3장 26 · 10장 26/.test(x)));
  const ap = await backfill.reindexAll({ apply: true }, () => {});
  assert.equal(ap.changed, 130);
  assert.deepEqual((await archive.summary({ market: 'shopee', country: 'th' })).counts, { none: 26, text: 26, spec: 26, 'image-part': 26, 'image-full': 26 });
  const w1 = writes.length;
  const again = await backfill.reindexAll({ apply: true }, () => {});
  assert.deepEqual([again.changed, writes.length], [0, w1]);   // 멱등
});
