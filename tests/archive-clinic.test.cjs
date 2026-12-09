// PDP Clinic (2026-12-03, archive.js): 진단 경계 · 이미지 재기(앞부분 헤더 → 선명도) · Needs fix / Review / Good · Fix 넘기기 · Downloaded → 다음 업로드
//   합성 그림만 (파이썬 Pillow 로 만들고, 가짜 마켓 CDN 이 Range 대로 준다). 버킷 · 실제 마켓 · LG.com · 운영 데이터에 닿지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawnSync } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-clinic-'));
const IMGS = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-clinic-img-'));
process.env.ARCHIVE_DIR = ROOT;
process.on('exit', () => { fs.rmSync(ROOT, { recursive: true, force: true }); fs.rmSync(IMGS, { recursive: true, force: true }); });
const store = require('../crawl-store');
const crawler = require('../crawler-routes');
const jobs = require('../bulk-jobs');
const archive = require('../archive');
const xlsx = require('../bulk-xlsx');
const fx = require('./fixtures/market-xlsx.cjs');

const sha = (t) => createHash('sha256').update(t).digest('hex');
const URL_OF = (id) => `https://cf.shopee.co.th/file/th-11134207-7r98o-${id}`;
const LONG = 'LG OLED evo brings self-lit pixels that switch off completely for perfect black and infinite contrast. The AI Processor tunes picture and sound to what you watch, and webOS puts streaming, sports and games one click away for the whole family.';

// 합성 설명 이미지: 선명 1000px 여러 장 · 작음 548px · 760px · 흐림(1/3 로 줄였다 다시 키움) · 선명 0 과 똑같은 파일(다른 주소)
const PY = `
import sys, random, shutil
from PIL import Image, ImageDraw
out = sys.argv[1]
def scene(w, h, seed):
    r = random.Random(seed); im = Image.new('RGB', (w, h), 'white'); d = ImageDraw.Draw(im)
    for _ in range(int(w * h / 2400)):
        x, y = r.randint(0, w - 8), r.randint(0, h - 8)
        d.rectangle([x, y, x + r.randint(3, w // 12), y + r.randint(3, h // 30)], fill=(r.randint(0, 80),) * 3)
    return im
for k in range(9): scene(1000, 1250, k).save(f'{out}/sharp{k}.jpg', quality=88)
scene(548, 690, 20).save(f'{out}/small.jpg', quality=88)
scene(760, 950, 21).save(f'{out}/mid.jpg', quality=88)
scene(1000, 1250, 22).resize((333, 416), Image.LANCZOS).resize((1000, 1250), Image.BICUBIC).save(f'{out}/blur.jpg', quality=88)
shutil.copy(f'{out}/sharp0.jpg', f'{out}/rep.jpg')
`;
const made = spawnSync('python3', ['-c', PY, IMGS], { encoding: 'utf8' });
const haveImages = made.status === 0;

const fetchReal = global.fetch;
let served = [];
function isolate(t) {
  t.mock.method(store, 'enabled', () => false);
  t.mock.method(store, 'whenPulled', async () => true);
  t.mock.method(global, 'fetch', async (u, o = {}) => {
    const s = String(u);
    if (/^http:\/\/127\.0\.0\.1/.test(s)) return fetchReal(u, o);
    const m = /^https:\/\/cf\.shopee\.co\.th\/file\/th-11134207-7r98o-(\w+)$/.exec(s);
    if (!m) throw new Error('no network: ' + s);
    const f = path.join(IMGS, m[1] + '.jpg'), rg = /bytes=(\d+)-(\d+)/.exec((o.headers || {}).Range || '');
    served.push(rg ? 'range' : 'full');
    if (!fs.existsSync(f)) return new Response('gone', { status: 404 });
    const buf = fs.readFileSync(f);
    if (rg) { const a = +rg[1], z = Math.min(+rg[2], buf.length - 1); return new Response(buf.subarray(a, z + 1), { status: 206, headers: { 'content-type': 'image/jpeg', 'content-range': `bytes ${a}-${z}/${buf.length}` } }); }
    return new Response(buf, { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': String(buf.length) } });
  });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-clinic-out-'));
  const old = crawler.OUT_DIR, gate = process.env.APPROVAL_GATE; crawler.OUT_DIR = out; process.env.APPROVAL_GATE = '0';
  t.after(() => { crawler.OUT_DIR = old; if (gate === undefined) delete process.env.APPROVAL_GATE; else process.env.APPROVAL_GATE = gate; fs.rmSync(out, { recursive: true, force: true }); });
}

test('image header: PNG IHDR · JPEG SOF · WebP VP8X / VP8L / VP8', () => {
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from([0, 0, 3, 0x6d, 0, 0, 4, 0xb0])]);
  assert.deepEqual(archive.imageHeader(png), { type: 'png', w: 877, h: 1200 });
  const app0 = Buffer.from('ffe000104a46494600010100000100010000', 'hex');
  const sof = Buffer.from([0xff, 0xc2, 0, 17, 8, 0x02, 0xb2, 0x02, 0x24, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);   // 높이 690 · 폭 548 (progressive)
  assert.deepEqual(archive.imageHeader(Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof])), { type: 'jpeg', w: 548, h: 690 });
  const riff = (f, body) => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP' + f), Buffer.alloc(4), body]);
  const x = Buffer.alloc(10); x.writeUIntLE(1000 - 1, 4, 3); x.writeUIntLE(1250 - 1, 7, 3);
  assert.deepEqual(archive.imageHeader(riff('VP8X', x)), { type: 'webp', w: 1000, h: 1250 });
  const l = Buffer.alloc(5); l[0] = 0x2f; l.writeUInt32LE(((1250 - 1) << 14) | (873 - 1), 1);
  assert.deepEqual(archive.imageHeader(riff('VP8L', l)), { type: 'webp', w: 873, h: 1250 });
  const v = Buffer.alloc(10); v.set([0x9d, 0x01, 0x2a], 3); v.writeUInt16LE(798, 6); v.writeUInt16LE(400, 8);
  assert.deepEqual(archive.imageHeader(riff('VP8 ', v)), { type: 'webp', w: 798, h: 400 });
  assert.equal(archive.imageHeader(Buffer.from('not an image')), null);
});

test('diagnosis boundaries (each Fix / Review item)', () => {
  const d = (o) => archive.diagnose({ len: 300, imgs: Array.from({ length: 9 }, () => ({ c: 200, w: 1000, h: 1250, b: Math.random() * 1e9 | 0, s: 0.7 })), ...o });
  const keys = (o) => Object.keys(d(o).dx).sort();
  const lvl = (o) => d(o).level;
  assert.deepEqual([keys({}), lvl({})], [[], 'good']);
  assert.deepEqual([keys({ empty: true }), lvl({ empty: true })], [['nodesc'], 'fix']);
  assert.deepEqual(keys({ imgs: [] }), ['noimg']);
  // 글자 수 (TH = 글 필수): 0 (이미지만) · 1 · 49 · 50 · 199 · 200
  assert.deepEqual([keys({ len: 0 }), lvl({ len: 0 })], [['notext'], 'fix']);
  assert.deepEqual([keys({ len: 300, lead: 0 }), lvl({ len: 300, lead: 0 })], [['notext'], 'fix']);   // 글이 이미지 뒤에만 → 맨 위에 글 없음
  assert.deepEqual([keys({ len: 1 }), keys({ len: 49 }), lvl({ len: 49 })], [['testtext'], ['testtext'], 'fix']);
  assert.deepEqual([keys({ len: 50 }), keys({ len: 199 }), lvl({ len: 199 })], [['short'], ['short'], 'review']);
  assert.deepEqual(keys({ len: 200 }), []);
  // 글 선택 (그 밖의 나라): 글 없음은 문제 아님 · 1–49자만 Review 'Short text'
  const o = (len, lead) => d({ text: 'optional', len, lead });
  assert.deepEqual([Object.keys(o(0).dx), Object.keys(o(300, 0).dx), Object.keys(o(1).dx), o(49).level, Object.keys(o(50).dx), Object.keys(o(199).dx)],
    [[], [], ['short'], 'review', [], []]);
  // 장수: 1 · 3 · 4 · 7 · 8
  const n = (k) => Array.from({ length: k }, (_, i) => ({ c: 200, w: 1000, h: 1250, b: i + 1, s: 0.7 }));
  assert.deepEqual([keys({ imgs: n(1) }), keys({ imgs: n(3) }), lvl({ imgs: n(3) })], [['few'], ['few'], 'fix']);
  assert.deepEqual([keys({ imgs: n(4) }), keys({ imgs: n(7) }), lvl({ imgs: n(7) })], [['mid'], ['mid'], 'review']);
  assert.deepEqual(keys({ imgs: n(8) }), []);
  // 폭: 699 · 700 · 799 · 800
  const w = (x) => { const a = n(8); a[2] = { ...a[2], w: x }; return a; };
  assert.deepEqual([keys({ imgs: w(699) }), lvl({ imgs: w(699) }), keys({ imgs: w(700) }), keys({ imgs: w(799) }), lvl({ imgs: w(799) }), keys({ imgs: w(800) })],
    [['small'], 'fix', ['smallish'], ['smallish'], 'review', []]);
  // 선명도: 0.399 · 0.40 · 0.449 · 0.45 · 모름(null)
  const s = (x) => { const a = n(8); a[5] = { ...a[5], s: x }; return a; };
  assert.deepEqual([keys({ imgs: s(0.399) }), keys({ imgs: s(0.4) }), keys({ imgs: s(0.449) }), keys({ imgs: s(0.45) }), keys({ imgs: s(null) })],
    [['blurry'], ['softish'], ['softish'], [], []]);
  // 안 열림 (404) · 아직 안 잰 이미지(null)는 문제 아님
  const c = (x) => { const a = n(8); a[7] = x; return a; };
  assert.deepEqual([keys({ imgs: c({ c: 404 }) }), lvl({ imgs: c({ c: 404 }) }), keys({ imgs: c(null) })], [['cantopen'], 'fix', []]);
  // 반복: 폭 × 높이 × 용량이 같으면 (두 번째부터). 둘 다 내용 해시가 있으면 해시도 같아야
  const r = (h1, h2) => { const a = n(8); a[1] = { ...a[1], b: 777, hx: h1 }; a[6] = { ...a[6], b: 777, hx: h2 }; return a; };
  const rp = d({ imgs: r(undefined, undefined) });
  assert.deepEqual([Object.keys(rp.dx), rp.problems[0].img, rp.problems[0].v, rp.level], [['repeated'], 6, 1, 'review']);
  assert.deepEqual([keys({ imgs: r('aaa', 'aaa') }), keys({ imgs: r('aaa', 'bbb') })], [['repeated'], []]);
  // 문제 번호 순서: 설명 단위 먼저, 그다음 이미지 순서
  const mix = d({ len: 20, imgs: [{ c: 200, w: 600, h: 800, b: 1 }, { c: 404 }, { c: 200, w: 1000, h: 1250, b: 3, s: 0.3 }] });
  assert.deepEqual(mix.problems.map((x) => [x.k, x.img ?? null]), [['testtext', null], ['few', null], ['small', 0], ['cantopen', 1], ['blurry', 2]]);
});

test('measure images, Needs fix / Review / Good, rail counts, card PDP, hand-off to bulk Check, record-only upload', { skip: !haveImages && ('python3 + Pillow needed: ' + made.stderr), timeout: 120000 }, async (t) => {
  isolate(t);
  t.after(() => require('../slice-preview')._stop());
  const S = (n, o = 0) => Array.from({ length: n }, (_, i) => URL_OF(`sharp${(i + o) % 9}`));
  const rows = [
    ['good', [LONG, ...S(9)]], ['small', [LONG, URL_OF('sharp0'), URL_OF('small'), ...S(6, 1)]], ['blur', [LONG, URL_OF('sharp0'), URL_OF('blur'), ...S(6, 1)]],
    ['mid', [LONG, URL_OF('sharp0'), URL_OF('mid'), ...S(6, 1)]], ['rep', [LONG, URL_OF('sharp0'), URL_OF('rep'), ...S(6, 1)]],
    ['broken', [LONG, ...S(7), URL_OF('gone')]], ['notext', [...S(9), LONG]], ['off', [LONG, ...S(9)], 'Unlisted'],   // notext: 글이 이미지 뒤에만 (TH 는 맨 위에 글 필수)
  ].map(([k, lines, st], i) => [8100000001 + i, `LG ${k} สินค้า`, lines.join('\n'), `M${k.toUpperCase()}1`, st || 'Live']);
  const pid = (k) => String(rows.find((r) => r[3] === `M${k.toUpperCase()}1`)[0]);
  const buf = await fx.shopeeRows(rows), name = 'mass_update_sales_info_20261201100000.xlsx';
  const wb = await xlsx.load(buf), a = require('../bulk-routes').analyze(wb, name);
  served = [];
  assert.equal((await archive.recordAll({ upload: 'cccc000000000001', buf, wb, analysis: a, rows: archive.rowsOf(a), market: 'shopee', country: 'th', fileName: name, uploadAt: Date.parse('2026-12-01T03:00:00Z') })).status, 'recorded');
  await archive.checksSettled();
  // 1단계는 앞부분만(Range), 2단계(선명도)만 통째로 — 열리는 서로 다른 주소마다 한 번씩
  const distinct = new Set(rows.flatMap((r) => r[2].split('\n').filter((l) => l.startsWith('https://')))).size;
  assert.equal(served.filter((x) => x === 'range').length, distinct);
  assert.equal(served.filter((x) => x === 'full').length, distinct - 1);   // 404 는 선명도를 재지 않는다
  const cache = JSON.parse(fs.readFileSync(path.join(ROOT, 'archive/imgcheck/shopee-th.json'), 'utf8'));
  assert.deepEqual([cache[URL_OF('small')].w, cache[URL_OF('small')].h, cache[URL_OF('mid')].w, cache[URL_OF('gone')].c], [548, 690, 760, 404]);
  assert.ok(cache[URL_OF('sharp0')].s > 0.8 && cache[URL_OF('blur')].s < 0.4, JSON.stringify([cache[URL_OF('sharp0')].s, cache[URL_OF('blur')].s]));
  assert.equal(cache[URL_OF('rep')].b, cache[URL_OF('sharp0')].b);

  const s = await archive.summary({ market: 'shopee', country: 'th', status: 'live' });
  assert.deepEqual([s.total, s.groups], [7, { fix: 4, review: 2, good: 1, downloaded: 0 }]);
  assert.equal(Object.values(s.groups).reduce((x, y) => x + y, 0), s.total);   // 묶음 합 = 라이브 전체
  assert.deepEqual([s.rail.fix.small, s.rail.fix.blurry, s.rail.fix.cantopen, s.rail.fix.notext, s.rail.review.small, s.rail.review.repeated], [1, 1, 1, 1, 1, 1]);
  assert.deepEqual([s.railKeys.includes('notext'), s.railKeys.includes('testtext'), s.notInLatest], [true, true, []]);
  assert.equal(s.dataAt, '2026-12-01T10:00:00');
  const fixIds = (await archive.list({ market: 'shopee', country: 'th', status: 'live', group: 'fix', ids: true })).ids;
  assert.deepEqual(fixIds.sort(), [pid('small'), pid('blur'), pid('broken'), pid('notext')].sort());
  assert.deepEqual((await archive.list({ market: 'shopee', country: 'th', status: 'live', group: 'review', p: 'small' })).items.map((x) => x.pid), [pid('mid')]);
  // 카드 PDP: 이미지마다 잰 값 · 그 이미지의 문제 번호
  const v = (await archive.list({ market: 'shopee', country: 'th', status: 'live', group: 'fix', p: 'small', view: true })).items[0].view;
  const im = v.pdp.filter((b) => b.t === 'img');
  assert.deepEqual([v.width, im.length, im[1].w, im[1].p, v.problems[0].k, v.problems[0].v], [873, 8, 548, [0], 'small', 548]);
  assert.equal(v.pdp[0].t, 'text');

  // Fix with CLIA 넘기기: 저장해 둔 가장 최근 업로드 파일 + 고른 상품 (파일에 없는 ID 는 따로)
  const express = require('express');
  const app = express(); app.use(archive.router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => { server.close(r); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const h = await (await fetchReal(`${base}/api/v1/archive/clinic`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ market: 'shopee', country: 'th', pids: [pid('small'), pid('blur'), '999999999'] }) })).json();
  assert.deepEqual([h.inFile, h.missing, h.fileName], [2, ['999999999'], name]);
  assert.equal(h.url, `/bulk/?check=1&clinic=${h.token}&channel=shopee&corp=th`);
  const info = await (await fetchReal(`${base}/api/v1/archive/clinic/${h.token}`)).json();
  assert.deepEqual([info.pids.sort(), info.market, info.country], [[pid('small'), pid('blur')].sort(), 'shopee', 'th']);
  const file = Buffer.from(await (await fetchReal(`${base}/api/v1/archive/clinic/${h.token}/file`)).arrayBuffer());
  assert.ok(file.equals(buf));   // 엑셀을 다시 올리지 않고 저장해 둔 것 그대로
  assert.equal((await fetchReal(`${base}/api/v1/archive/clinic/${'0'.repeat(24)}`)).status, 404);

  // 새 엑셀 올리기 = 기록만 → 바로 다시 진단 (기준일도 바뀜) — 'small' 의 작은 이미지를 선명한 것으로 바꾼 파일
  const rows2 = rows.map((r) => (r[3] === 'MSMALL1' ? [r[0], r[1], r[2].replace(URL_OF('small'), URL_OF('sharp8')), r[3], r[4]] : r));
  const up = await (await fetchReal(`${base}/api/v1/archive/upload?name=mass_update_sales_info_20261210100000.xlsx&country=th&market=shopee`, { method: 'POST', body: await fx.shopeeRows(rows2) })).json();
  assert.equal(up.status, 'recorded');
  await archive.checksSettled();
  const s2 = await archive.summary({ market: 'shopee', country: 'th', status: 'live' });
  assert.deepEqual([s2.groups.fix, s2.dataAt], [3, '2026-12-10T10:00:00']);
  assert.ok(!fs.existsSync(path.join(jobs.DIR, up.upload)));   // 벌크 업로드(작업 재료)는 만들지 않는다
});

test('after CLIA result is downloaded the product is "Downloaded"; the next upload diagnoses it again', { timeout: 60000 }, async (t) => {
  isolate(t);
  process.env.ARCHIVE_IMG_CHECK = '0'; t.after(() => { delete process.env.ARCHIVE_IMG_CHECK; });
  const routes = require('../bulk-routes');
  const R = [[8200000001, 'LG a สินค้า', 'test', 'MA1', 'Live'], [8200000002, 'LG b สินค้า', LONG, 'MB1', 'Live']];
  const up = async (rows, fileName) => {
    const id = randomBytes(8).toString('hex'), buf = await fx.shopeeRows(rows);
    t.after(() => fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }));
    await jobs.saveUpload(id, buf, { fileName, at: Date.now() });
    const wb = await xlsx.load(buf), a = routes.analyze(wb, fileName);
    assert.equal((await archive.recordAll({ upload: id, buf, wb, analysis: a, rows: archive.rowsOf(a), market: 'shopee', country: 'my', fileName, uploadAt: Date.now() })).status, 'recorded');
    return id;
  };
  const u1 = await up(R, 'mass_update_sales_info_20261202100000.xlsx');
  const g = async () => Object.fromEntries((await archive.list({ market: 'shopee', country: 'my', status: 'live', limit: 10 })).items.map((x) => [x.pid, x.group]));
  assert.deepEqual(await g(), { 8200000001: 'fix', 8200000002: 'fix' });   // 테스트 문구 · 이미지 0장
  // CLIA 결과 받기 (첫 상품 행 3)
  const text = 'LG PDP\nhttps://clia.example/media/slices/0123456789abcdef0123/a-1.jpg';
  const id = randomBytes(8).toString('hex');
  t.after(() => fs.rmSync(path.join(jobs.DIR, 'jobs', id + '.json'), { force: true }));
  const j = { id, upload: u1, status: 'ready', channel: 'shopee', country: 'my', sheet: 'xl/worksheets/sheet1.xml', descCol: 3, check: {}, items: [],
    outName: 'shopee-clia.xlsx', notify: null, base: 'https://example.test', skus: [], skuCol: null };
  j.items.push({ row: 3, slug: 'p3', status: 'ok', unified: true, hash: sha(text).slice(0, 20), contentDigest: sha(text), ai: [] });
  fs.writeFileSync(path.join(jobs.DIR, u1, `texts-${id}.json`), JSON.stringify({ 3: text }));
  await jobs._writeResult(j, new Map([[3, text]]));
  assert.equal((await jobs.checkAction(j, [3], 'ok', 'clinic-test', false, { 3: { hash: j.items[0].hash, contentDigest: j.items[0].contentDigest } })).ok, true);
  assert.ok((await jobs.deliver(j)).bytes);
  await archive.settled(j.id);
  assert.deepEqual(await g(), { 8200000001: 'downloaded', 8200000002: 'fix' });   // 받은 상품은 고치기에서 빠진다
  const s = await archive.summary({ market: 'shopee', country: 'my', status: 'live' });
  assert.deepEqual([s.groups.fix, s.groups.downloaded], [1, 1]);
  assert.deepEqual((await archive.list({ market: 'shopee', country: 'my', status: 'live', group: 'fix', ids: true })).ids, ['8200000002']);
  // 다음 엑셀(마켓에 올린 뒤 내려받은 것)이 오면 그 내용으로 다시 진단 — 여기선 아직 고치지 않은 그대로
  await up(R, 'mass_update_sales_info_20271231100000.xlsx');
  assert.deepEqual(await g(), { 8200000001: 'fix', 8200000002: 'fix' });
  // MY = 글 선택: 왼쪽 목록에서 '글 없음' · '테스트 문구' 를 숨긴다 · 'test'(4자) 는 Review 'Short text' (이미지 0장이라 Fix 는 그대로)
  const my = await archive.summary({ market: 'shopee', country: 'my', status: 'live' });
  assert.deepEqual([my.railKeys.includes('notext'), my.railKeys.includes('testtext'), my.railKeys.includes('short'), my.rail.fix.short, my.rail.fix.noimg], [false, false, true, 1, 2]);
  // 가장 최근 파일에 없는 상품: 숫자 · 목록에서 빠진다 (2026-12-04 — 최신 엑셀 한 장 기준). 기록은 그대로
  await up([R[0]], 'mass_update_sales_info_20280101100000.xlsx');
  const last = await archive.summary({ market: 'shopee', country: 'my', status: 'live' });
  assert.deepEqual([last.total, last.notInLatest, Object.keys(await g())], [1, [], ['8200000001']]);
  assert.ok(await archive.compare('shopee', 'my', '8200000002'), 'record kept');
});
