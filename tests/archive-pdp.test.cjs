// Archive 목록: PDP 유형 요약 · 갤러리용 썸네일 · 페이지 나누기 · reindex (archive.js pdpInfo · summary · list · reindex, 2026-12-01)
// 유형 7개 = 비어 있음 · 글만 · 스펙만 · 이미지 1–3 · 4–7 · 8–11 · 12장(12 초과도 여기). 합성 엑셀로: 경계(0/1/3/4/7/8/11/12/13장),
// 합계 = 상품 수, 60개씩 페이지, 유형 필터, 예전 키(image-part · image-full)는 장수로 새 키 · reindex 미리 보기(쓰기 0) → 저장 → 다시(변화 0).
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

test('PDP type rules: seven types, image-count boundaries, old keys', () => {
  const t = (x) => archive.pdpInfo(x).type;
  assert.deepEqual(archive.PDP.TYPES, ['none', 'text', 'spec', 'img-1-3', 'img-4-7', 'img-8-11', 'img-12']);
  assert.equal(t(''), 'none');
  assert.equal(t('   \n\t '), 'none');
  assert.equal(t('\u200b\u200c\ufeff\u00a0 \n'), 'none');                         // 제로폭 · nbsp 만
  assert.equal(t('QNED with Quantum Dot NanoCell colour.'), 'text');
  assert.equal(t('รุ่น\nTX2521DT5O'), 'text');                                       // 한 쌍뿐 → 글
  assert.equal(t('Knock twice to see inside.\nLinearCooling keeps food fresh up to 7 days longer than a normal fridge.'), 'text');
  assert.equal(t(SPEC), 'spec');
  assert.equal(t('Size: 65"\nResolution: 4K UHD\nRefresh: 120Hz'), 'spec');        // 한 줄에 '항목: 값'
  assert.equal(t(SPEC + '\nThis refrigerator keeps your food fresh for longer with LinearCooling technology.'), 'text');   // 마케팅 문단이 있으면 글
  // 장수 경계 (12 초과는 12장으로)
  const want = { 0: 'none', 1: 'img-1-3', 3: 'img-1-3', 4: 'img-4-7', 7: 'img-4-7', 8: 'img-8-11', 11: 'img-8-11', 12: 'img-12', 13: 'img-12', 20: 'img-12' };
  for (const [n, k] of Object.entries(want)) assert.equal(t(imgs(+n)), k, `${n} images`);
  for (const [n, k] of Object.entries(want)) if (+n) assert.equal(archive.imageType(+n), k);
  assert.equal(t('Perfect black.\nα9 AI Processor.\n' + IMG(0)), 'img-1-3');        // 이미지 한 장 + 글 몇 줄
  assert.equal(t('<article class="lzd-article"><p> </p></article>'), 'none');       // 빈 HTML
  assert.equal(t('<article class="lzd-article"><p>Hi</p><img src="https://th-live-01.slatic.net/p/a.png"/></article>'), 'img-1-3');
  assert.deepEqual(archive.pdpInfo('Perfect black.\n' + IMG(7)), { type: 'img-1-3', imgs: 1, thumb: IMG(7), snippet: 'Perfect black.', tx: true, sp: false, combo: 'text-img' });
  // 예전 인덱스 키 → 저장된 장수로 새 키 (없거나 모르면 null = '?')
  assert.equal(archive.pdpKey({ pdp: 'image-part', imgs: 5 }), 'img-4-7');
  assert.equal(archive.pdpKey({ pdp: 'image-full', imgs: 9 }), 'img-8-11');
  assert.equal(archive.pdpKey({ pdp: 'image-full', imgs: 14 }), 'img-12');
  assert.equal(archive.pdpKey({ pdp: 'spec', imgs: 0 }), 'spec');
  assert.equal(archive.pdpKey({ pdp: 'image-part' }), null);
  assert.equal(archive.pdpKey({}), null);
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
  // 140 상품: 일곱 유형 20개씩 — 이미지 유형은 경계 장수 둘을 반씩 (1·3 / 4·7 / 8·11 / 12·13)
  const N = { 'img-1-3': [1, 3], 'img-4-7': [4, 7], 'img-8-11': [8, 11], 'img-12': [12, 13] };
  const kinds = [['none', () => ' \u200b '], ['text', (i) => `Great TV ${i} with stunning picture.`], ['spec', () => SPEC],
    ...Object.entries(N).map(([k, [lo, hi]]) => [k, (i) => `Line ${i}\n${imgs(Math.floor(i / 7) % 2 ? hi : lo)}`])];
  const kindOf = (i) => kinds[i % 7][0];
  const rows = Array.from({ length: 140 }, (_, i) => [5000000000 + i * 7, `LG item ${i} สินค้า`, kinds[i % 7][1](i), `MODEL${i}A.ATH`]);
  const buf = await fx.shopeeRows(rows), wb = await xlsx.load(buf), a = require('../bulk-routes').analyze(wb, 'mass_update_basic_info_20261201090000.xlsx');
  const r = await archive.recordAll({ upload: 'dddd000000000001', buf, wb, analysis: a, rows: archive.rowsOf(a), market: 'shopee', country: 'th',
    fileName: 'mass_update_basic_info_20261201090000.xlsx', uploadAt: Date.parse('2026-12-01T02:00:00Z') });
  assert.equal(r.status, 'recorded');
  // 요약: 조합(겹치지 않음, 합 = 전체) — 이미지 상품은 글 한 줄도 있어 글+이미지 · 이미지 장수 구간은 이미지 있는 것 안에서 20개씩
  const combos = { 'text-spec-img': 0, 'text-img': 80, 'spec-img': 0, img: 0, 'text-spec': 0, text: 20, spec: 20, none: 20 };
  const buckets = { 'img-1-3': 20, 'img-4-7': 20, 'img-8-11': 20, 'img-12': 20 };
  const bucketsOf = async () => Object.fromEntries(await Promise.all(Object.keys(buckets).map(async (k) => [k, (await archive.list({ market: 'shopee', country: 'th', pdp: k })).total])));
  const sum = await archive.summary({ market: 'shopee', country: 'th' });
  assert.deepEqual([sum.combos, await bucketsOf(), sum.total], [combos, buckets, 140]);
  assert.deepEqual(Object.keys(sum.combos), archive.COMBOS);   // 화면이 이 순서로 숫자 칸을 그린다
  assert.equal(Object.values(sum.combos).reduce((x, y) => x + y, 0), sum.total);
  // 60개씩
  const p1 = await archive.list({ market: 'shopee', country: 'th' });
  assert.deepEqual([p1.total, p1.items.length, p1.next], [140, 60, 60]);
  const p3 = await archive.list({ market: 'shopee', country: 'th', offset: 120 });
  assert.deepEqual([p3.items.length, p3.next], [20, null]);
  const all = new Set([...(await archive.list({ market: 'shopee', country: 'th', limit: 200 })).items.map((x) => x.pid)]);
  assert.equal(all.size, 140);
  // 유형 필터 · 썸네일 — 각 유형 20개, 합계 = 전체
  let filtered = 0;
  for (const k of archive.PDP.TYPES) {
    const l = await archive.list({ market: 'shopee', country: 'th', pdp: k, limit: 200 });
    assert.equal(l.total, 20, k);
    assert.ok(l.items.every((x) => x.pdp === k), k);
    if (N[k]) assert.deepEqual([...new Set(l.items.map((x) => x.imgs))].sort((x, y) => x - y), N[k]);
    filtered += l.total;
  }
  assert.equal(filtered, 140);
  const sp = await archive.list({ market: 'shopee', country: 'th', pdp: 'spec' });
  assert.ok(sp.items.every((x) => !x.thumb && x.snippet.startsWith('รุ่น')));
  const im = await archive.list({ market: 'shopee', country: 'th', pdp: 'img-12' });
  assert.ok(im.items.every((x) => x.thumb === IMG(0) + '@resize_w360_nl' && x.full === IMG(0)));
  assert.equal((await archive.list({ market: 'shopee', country: 'th', pdp: 'image-full' })).total, 140);   // 예전 키는 필터가 아니다

  // 예전 목록처럼 만들기: 이미지 상품은 예전 키(8장 이상 image-full · 아래 image-part), 비어 있음 20개는 유형 없음
  const ik = 'archive/index/shopee-th.json';
  const cur = JSON.parse(fs.readFileSync(path.join(ROOT, ik), 'utf8'));
  const oldIdx = Object.fromEntries(Object.entries(cur).map(([p, e]) => {
    if (e.imgs) return [p, { ...e, pdp: e.imgs >= 8 ? 'image-full' : 'image-part' }];
    if (e.pdp === 'none') { const { pdp, imgs: n, thumb, snippet, ...rest } = e; return [p, rest]; }
    return [p, e];
  }));
  fs.writeFileSync(path.join(ROOT, ik), JSON.stringify(oldIdx)); B.set(ik, Buffer.from(JSON.stringify(oldIdx)));
  // reindex 전에도 예전 이미지 키는 장수로 새 구간에
  const before = await archive.summary({ market: 'shopee', country: 'th' });
  assert.deepEqual(await bucketsOf(), buckets);   // 예전 키(image-part · image-full)도 장수로 새 구간에
  const l47 = await archive.list({ market: 'shopee', country: 'th', pdp: 'img-4-7', limit: 200 });
  assert.ok(l47.total === 20 && l47.items.every((x) => x.pdp === 'img-4-7'));
  const w0 = writes.length, L = [];
  const dry = await backfill.reindexAll({ apply: false }, (x) => L.push(x));
  assert.deepEqual([dry.changed, writes.length], [100, w0]);   // 미리 보기: 쓰기 0 (이미지 80 + 유형 없음 20)
  assert.ok(L.some((x) => x === 'shopee/th: 상품 140 · 바뀜 100 · text-spec-img 0 · text-img 80 · spec-img 0 · img 0 · text-spec 0 · text 20 · spec 20 · none 20'), L.join('\n'));
  assert.ok(L.includes('  요소(겹침): text 100 · spec 20 · img 80'), L.join('\n'));
  assert.ok(L.some((x) => /이미지 장수: 0장 60 · 1장 10 · 3장 10 · 4장 10 · 7장 10 · 8장 10 · 11장 10 · 12장 10 · 13\+장 10/.test(x)), L.join('\n'));
  const ap = await backfill.reindexAll({ apply: true }, () => {});
  assert.equal(ap.changed, 100);
  const saved = JSON.parse(B.get(ik).toString('utf8'));
  assert.deepEqual(Object.values(saved).map((e) => e.pdp).filter((k) => !archive.PDP.TYPES.includes(k)), []);   // 예전 키 없음
  assert.ok(Object.entries(saved).every(([p, e]) => e.pdp === kindOf((+p - 5000000000) / 7)));
  const after = await archive.summary({ market: 'shopee', country: 'th' });
  assert.deepEqual([after.combos, await bucketsOf()], [combos, buckets]);
  const w1 = writes.length;
  const again = await backfill.reindexAll({ apply: true }, () => {});
  assert.deepEqual([again.changed, writes.length], [0, w1]);   // 멱등
});
