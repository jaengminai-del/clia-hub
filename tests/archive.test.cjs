// Archive 한 바퀴 (archive.js, 2026-12-01): 합성 Shopee · Lazada 엑셀로
//   업로드 1 → 셀러센터에서 설명을 고친 파일 업로드 2 (새 버전) → 같은 파일 다시 업로드 (새 버전 없음, '그때도 같음'만)
//   → CLIA 결과 받기 ('clia' 버전) → 원복용 엑셀 (배치 · 상품). 바꾼 칸 말고는 모두 같은지 본다.
// 이미지 CDN 은 fetch 를 흉내 내고 버킷은 끈다 (실제 마켓 · 버킷 · 운영 데이터에 닿지 않는다).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const JSZip = require('jszip');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-'));
process.env.ARCHIVE_DIR = ROOT;
process.env.ARCHIVE_IMG_SHARP = '0';   // PDP Clinic 선명도(2단계 — 이미지를 통째로 받아 Pillow 일꾼)는 archive-clinic.test.cjs 에서. 여기선 기록 · 원복만
process.on('exit', () => fs.rmSync(ROOT, { recursive: true, force: true }));
const jobs = require('../bulk-jobs');
const archive = require('../archive');
const routes = require('../bulk-routes');
const crawler = require('../crawler-routes');
const store = require('../crawl-store');
const xlsx = require('../bulk-xlsx');
const fx = require('./fixtures/market-xlsx.cjs');

const sha = (t) => createHash('sha256').update(t).digest('hex');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5b00000000049454e44ae426082', 'hex');
const item = (m, cc, pid) => archive._getJson(`archive/items/${m}/${cc}/${pid}.json`);

function setup(t) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-archive-out-'));
  const old = crawler.OUT_DIR, gate = process.env.APPROVAL_GATE;
  crawler.OUT_DIR = out; process.env.APPROVAL_GATE = '0';
  for (let r = 1; r < 40; r++) { fs.mkdirSync(path.join(out, `p${r}`)); fs.writeFileSync(path.join(out, `p${r}`, 'mirror.json'), '{"sections":[]}'); }
  t.after(() => { crawler.OUT_DIR = old; if (gate === undefined) delete process.env.APPROVAL_GATE; else process.env.APPROVAL_GATE = gate; fs.rmSync(out, { recursive: true, force: true }); });
  t.mock.method(store, 'putBuffer', async () => true);
  t.mock.method(store, 'getBuffer', async () => null);
  const calls = [];
  t.mock.method(global, 'fetch', async (url, o) => {
    const u = new URL(String(url));
    if (o && (o.method === 'HEAD' || (o.headers && o.headers.Range))) return new Response(/lz05e4/.test(u.href) ? 'gone' : PNG, { status: /lz05e4/.test(u.href) ? 404 : 206 });   // 이미지 재기(진단 · 앞부분만)는 사본 받기가 아니다
    calls.push(u.href);
    if (/lz05e4/.test(u.href)) return new Response('gone', { status: 404 });
    if (/cf\.shopee\.co\.th|slatic\.net/.test(u.hostname)) return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
    throw new Error('unexpected fetch ' + u.href);
  });
  return calls;
}

// 업로드 = 업로드 경로와 같은 순서: 파일 저장 → 분석(열 찾기) → 매칭(여기선 모든 상품 행을 CLIA 제품과 매칭된 것으로) → Archive
async function upload(t, buf, fileName, { country = 'th', at, only } = {}) {
  const id = randomBytes(8).toString('hex');
  t.after(() => fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }));
  await jobs.saveUpload(id, buf, { fileName, at });
  const wb = await xlsx.load(buf);
  const out = routes.analyze(wb, fileName);
  out.products = {};
  for (const r of out.rows) {
    if (only && !only.includes(r.row)) continue;
    r.candidates = [`p${r.row}`];
    out.products[`p${r.row}`] = { model: String(r.parentSku || r.sku || '').split('.')[0] || `M${r.row}` };
  }
  const man = await archive.recordUpload({ upload: id, buf, wb, ...archive.fromAnalysis(out), country, fileName, uploadAt: at });
  return { id, man };
}

async function cliaJob(t, up, { channel, descCol, rows, texts }) {
  const id = randomBytes(8).toString('hex');
  t.after(() => fs.rmSync(path.join(jobs.DIR, 'jobs', id + '.json'), { force: true }));
  const j = { id, upload: up, status: 'ready', channel, country: 'th', sheet: 'xl/worksheets/sheet1.xml', descCol, check: {}, items: [],
    outName: `${channel}-clia.xlsx`, notify: null, base: 'https://example.test', skus: [], skuCol: null };
  const map = new Map(rows.map((r, i) => [r, texts[i]]));
  for (const [row, text] of map) j.items.push({ row, slug: `p${row}`, status: 'ok', unified: true, hash: sha(text).slice(0, 20), contentDigest: sha(text), ai: [] });
  fs.writeFileSync(path.join(jobs.DIR, up, `texts-${id}.json`), JSON.stringify(Object.fromEntries(map)));
  await jobs._writeResult(j, map);
  const seen = Object.fromEntries(j.items.map((it) => [it.row, { hash: it.hash, contentDigest: it.contentDigest }]));
  assert.equal((await jobs.checkAction(j, rows, 'ok', 'archive-test', false, seen)).ok, true);
  const d = await jobs.deliver(j);
  assert.ok(d.bytes, d.error);
  await archive.settled(j.id);
  return { j, result: d.bytes };
}

async function values(buf) {
  const wb = await xlsx.load(buf);
  const o = {};
  for (const s of wb.sheets) for (const [r, c] of s.rows) for (const [k, v] of c) if (v !== '') o[`${s.name}!${xlsx.colName(k)}${r}`] = v;
  return o;
}
const diff = async (a, b) => { const [x, y] = await Promise.all([values(a), values(b)]); return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => x[k] !== y[k]).sort(); };
async function structure(buf) {   // 칸 값 말고: 칸 위치 · 서식, 그 밖의 파트
  const z = await JSZip.loadAsync(buf);
  const out = {};
  for (const name of Object.keys(z.files).filter((n) => !z.files[n].dir && n !== 'xl/sharedStrings.xml').sort()) {
    let x = await z.file(name).async('string');
    if (/worksheets\/sheet1\.xml$/.test(name)) x = x.replace(/<dimension[^>]*\/>/, '').replace(/<c\b([^>]*?)(?:\/>|>[\s\S]*?<\/c>)/g, (m, a) => `<c${a.replace(/\s+t="[^"]*"/, '')}/>`);
    out[name] = x;
  }
  return out;
}

test('export time from Shopee and Lazada file names', () => {
  const dec1 = Date.parse('2026-12-01T03:00:00Z');
  assert.equal(archive.exportAt('mass_update_basic_info_th_20261109121726.xlsx', dec1), '2026-11-09T12:17:26');
  assert.equal(archive.exportAt('pc_th_product_export_1109-12-00-55.xlsx', dec1), '2026-11-09T12:00:55');
  assert.equal(archive.exportAt('export_1230-23-59-01.xlsx', Date.parse('2027-01-02T00:00:00Z')), '2026-12-30T23:59:01');   // 해 넘김
  assert.equal(archive.exportAt('export_1340-12-00-55.xlsx', dec1), null);   // 13월 없음
  assert.equal(archive.exportAt('my products.xlsx', dec1), null);
});

test('Shopee: upload records every matched row; outside edit = new version; same file again = no new version; CLIA result = clia version', async (t) => {
  const calls = setup(t);
  const S = fx.SHOPEE_ROWS, pid = (row) => String(S[row - 6][0]);
  const f1 = await fx.shopee();
  const u1 = await upload(t, f1, 'mass_update_basic_info_th_20261103091000.xlsx', { at: Date.parse('2026-11-03T02:20:00Z') });
  assert.equal(Object.keys(u1.man.items).length, 6);   // CLIA 가 바꾸지 않을 상품도 모두
  assert.equal(u1.man.exportAt, '2026-11-03T09:10:00');
  const a = await item('shopee', 'th', pid(6));
  assert.deepEqual([a.sku, a.model, a.versions.length, a.versions[0].kind], ['OLED65C5PSA', 'OLED65C5PSA', 1, 'upload']);

  // 셀러센터에서 7행(QNED) 설명을 직접 고친 뒤 받은 파일
  const edited = 'QNED edited in Seller Center\n' + fx.SHOPEE_IMG('lz02x9');
  const f2 = await fx.shopee({ 7: edited });
  const u2 = await upload(t, f2, 'mass_update_basic_info_th_20261109121726.xlsx', { at: Date.parse('2026-11-09T05:30:00Z') });
  const q = await item('shopee', 'th', pid(7));
  assert.deepEqual(q.versions.map((x) => [x.v, x.kind, x.seen.length]), [[1, 'upload', 1], [2, 'upload', 1]]);
  assert.equal(q.versions[1].seen[0].exportAt, '2026-11-09T12:17:26');
  assert.deepEqual((await item('shopee', 'th', pid(6))).versions.map((x) => x.seen.length), [2]);   // 그대로: 새 버전 없이 '그때도 같음'

  // 같은 파일을 다시 업로드: 새 버전 없음
  const u3 = await upload(t, f2, 'mass_update_basic_info_th_20261109121726.xlsx', { at: Date.parse('2026-11-09T06:00:00Z') });
  assert.deepEqual((await item('shopee', 'th', pid(7))).versions.map((x) => x.seen.length), [1, 2]);
  assert.deepEqual((await item('shopee', 'th', pid(6))).versions.map((x) => x.seen.length), [3]);
  assert.equal(calls.length, 0);   // 업로드만으로는 이미지를 복사하지 않는다

  // CLIA 결과 받기 (6~10행)
  const after = (k) => `LG PDP ${k}\n` + [1, 2].map((n) => `https://clia.example/media/slices/0123456789abcdef0123/${k}-${n}.jpg`).join('\n');
  const rows = [6, 7, 8, 9, 10];
  const { j, result } = await cliaJob(t, u3.id, { channel: 'shopee', descCol: 3, rows, texts: rows.map((r) => after(r)) });
  assert.deepEqual((await item('shopee', 'th', pid(6))).versions.map((x) => x.kind), ['upload', 'clia']);
  assert.deepEqual((await item('shopee', 'th', pid(7))).versions.map((x) => x.kind), ['upload', 'upload', 'clia']);
  assert.deepEqual((await item('shopee', 'th', pid(11))).versions.map((x) => x.kind), ['upload']);   // CLIA 가 안 바꾼 상품
  // 이미지 사본: CLIA 가 바꾼 행의 변경 전 이미지만 (6행 3 · 7행 1 · 10행 4, 그중 하나는 404 → 실패 기록만)
  const want = [6, 7, 10].flatMap((r) => archive.imageUrls(r === 7 ? edited : S[r - 6][2]));
  assert.deepEqual([...calls].sort(), [...want].sort());
  assert.equal(want.length, 8);

  // 다시 받기: 새 버전 없음
  await jobs.deliver(j); await archive.settled(j.id);
  assert.equal((await item('shopee', 'th', pid(6))).versions.length, 2);

  // 원복용 엑셀 — 배치: 결과에서 바뀐 칸을 모두 되돌리면 올린 파일(f2)과 칸 값 · 구조가 같다
  const batch = await archive.originalForBatch(j.id);
  assert.deepEqual(await diff(f2, batch.bytes), []);
  assert.deepEqual(await structure(batch.bytes), await structure(f2));
  assert.equal(batch.name, 'mass_update_basic_info_th_20261109121726 (original).xlsx');

  // 원복용 엑셀 — 상품(7행 v3 → v2): CLIA 결과 파일에서 그 칸만 셀러센터에서 고친 글로
  const one = await archive.originalForItem('shopee', 'th', pid(7), 3);
  assert.deepEqual(await diff(result, one.bytes), ['Template!C7']);
  assert.equal((await values(one.bytes))['Template!C7'], edited);
  assert.deepEqual(await structure(one.bytes), await structure(result));   // 결과 파일 그대로, 그 칸 값만
  // v2 → v1: 그 버전이 마지막으로 들어 있던 파일(업로드 3)에서 7행만 처음 원본으로
  const first = await archive.originalForItem('shopee', 'th', pid(7), 2);
  assert.deepEqual(await diff(f2, first.bytes), ['Template!C7']);
  assert.equal((await values(first.bytes))['Template!C7'], S[1][2]);
  assert.equal((await archive.originalForItem('shopee', 'th', pid(7), 1)).status, 404);   // v1 앞은 없다

  // 목록 · 화면
  const all = await archive.list({ market: 'shopee', country: 'th' });
  assert.equal(all.total, 6);
  assert.deepEqual((await archive.list({ market: 'shopee', country: 'th', q: 'qned' })).items.map((x) => x.pid), [pid(7)]);
  assert.deepEqual((await archive.list({ market: 'shopee', country: 'th', q: pid(9) })).items.map((x) => x.n), [2]);
  assert.deepEqual((await archive.list({ market: 'shopee', country: 'th', batch: j.id })).items.map((x) => x.pid).sort(), rows.map(pid).sort());
  const c = await archive.compare('shopee', 'th', pid(6));
  assert.deepEqual([c.v, c.before.kind, c.after.kind, c.versions.map((x) => x.v).join()], [2, 'upload', 'clia', '2,1']);
  assert.match(c.before.blocks.find((b) => b.t === 'img').src, /^\/api\/v1\/archive\/img\/[0-9a-f]{40}$/);
  assert.equal(c.before.when, '2026-11-03T09:10:00');   // export 시각 먼저
  assert.equal(c.before.until, '2026-11-09T12:17:26');  // 그 뒤 업로드에서도 같았음
  void u2;
});

test('Lazada and country isolation', async (t) => {
  setup(t);
  const f = await fx.lazada();
  const u = await upload(t, f, 'pc_th_product_export_1109-12-00-55.xlsx', { at: Date.parse('2026-11-09T06:00:00Z') });
  assert.equal(u.man.exportAt, '2026-11-09T12:00:55');
  assert.equal(Object.keys(u.man.items).length, 4);
  const html = '<article class="lzd-article"><p>LG PDP</p><img src="https://clia.example/media/slices/0123456789abcdef0123/s-1.jpg"/></article>';
  const { j } = await cliaJob(t, u.id, { channel: 'lazada', descCol: 4, rows: [3, 4], texts: [html, html] });
  assert.deepEqual(await diff(f, (await archive.originalForBatch(j.id)).bytes), []);
  assert.deepEqual(archive.blocks(fx.LAZADA_ROWS[0][2]), [
    { t: 'text', v: 'LG OLED evo C5\nSelf-lit pixels for perfect black.' },
    { t: 'img', src: fx.LAZ_IMG('a1f0c3d9e2b4') }, { t: 'img', src: fx.LAZ_IMG('a1f0c3d9e2b5') }]);
  // 싱가포르 업로드 (같은 상품 ID): 태국 목록에 섞이지 않는다
  await upload(t, f, 'pc_sg_product_export_1110-09-00-00.xlsx', { country: 'sg', at: Date.parse('2026-11-10T02:00:00Z') });
  assert.deepEqual((await archive.list({ market: 'lazada', country: 'th', status: 'all' })).items.map((x) => x.n).sort(), [1, 1, 2, 2]);   // Status 칸 있음 → 기본은 라이브만, 여기선 전체
  assert.deepEqual((await archive.list({ market: 'lazada', country: 'sg', status: 'all' })).items.map((x) => x.n), [1, 1, 1, 1]);
  assert.equal((await archive.list({ market: 'lazada', country: 'sg', batch: j.id })).total, 0);   // 다른 나라 배치는 안 보인다
});

test('line endings, trailing spaces and HTML quoting are not new versions; a real text change is', async (t) => {
  setup(t);
  const S = fx.SHOPEE_ROWS;
  const f1 = await fx.shopee();
  await upload(t, f1, 'mass_update_basic_info_th_20261109121726.xlsx', { country: 'my', at: Date.parse('2026-11-09T05:00:00Z') });
  // 11/11 파일: 모든 설명이 \r\n · 줄 끝 공백 · 이미지 주소 사이 빈 줄만 다르고, 9행(빈 칸)만 진짜 글이 생김
  const crlf = (x) => x.split('\n').map((l) => (/^https?:/.test(l) ? l + ' \r\n' : l + '  ')).join('\r\n') + '\r\n\r\n';
  const edits = Object.fromEntries(S.map((r, i) => [i + 6, crlf(r[2])]));
  edits[9] = 'Front load washer — real new text';
  const f2 = await fx.shopee(edits);
  const u2 = await upload(t, f2, 'mass_update_basic_info_th_20261111093000.xlsx', { country: 'my', at: Date.parse('2026-11-11T03:00:00Z') });
  const vers = await Promise.all(S.map((r) => item('shopee', 'my', String(r[0]))));
  assert.deepEqual(vers.map((x) => x.versions.length), [1, 1, 1, 2, 1, 1]);
  assert.deepEqual(vers[0].versions[0].seen.map((o) => o.exportAt), ['2026-11-09T12:17:26', '2026-11-11T09:30:00']);
  // 원문은 그대로: 11/11 업로드의 원문은 \r\n 그대로 보관, 원복용 엑셀도 원문을 쓴다
  const raw = fs.readFileSync(path.join(ROOT, 'archive/text', vers[0].versions[0].seen[1].text + '.txt'), 'utf8');
  assert.equal(raw, edits[6]);
  const back = await archive.originalForItem('shopee', 'my', String(S[3][0]), 2);
  assert.deepEqual(await diff(f2, back.bytes), ['Template!C9']);
  assert.equal((await values(back.bytes))['Template!C9'], undefined);   // 9행은 원래 빈 칸
  // 9행이 다시 처음 내용(빈 칸)으로 돌아온 파일: 새 버전(v3) 없이 v1 에 '그때도 같았음' — 같은 페이지가 갈라지지 않게
  await upload(t, f1, 'mass_update_basic_info_th_20261115100000.xlsx', { country: 'my', at: Date.parse('2026-11-15T03:00:00Z') });
  const back9 = await item('shopee', 'my', String(S[3][0]));
  assert.deepEqual(back9.versions.map((x) => [x.v, x.seen.length]), [[1, 2], [2, 1]]);
  const listed = await archive.list({ market: 'shopee', country: 'my', q: String(S[3][0]) });
  assert.deepEqual([listed.items[0].n, listed.items[0].last], [2, '2026-11-15T10:00:00']);   // 버전 수 = 다른 내용 수 · 마지막 = 가장 최근 기록
  const cv = await archive.compare('shopee', 'my', String(S[0][0]));
  assert.deepEqual([cv.versions.length, cv.after.uploads, cv.after.when, cv.after.until], [1, 3, '2026-11-09T12:17:26', '2026-11-15T10:00:00']);
  void u2;

  // Lazada: 속성 따옴표 · 태그 사이 줄바꿈 · '/>' · 태그 대소문자만 다르면 같은 버전, 글이 바뀌면 새 버전
  const L = fx.LAZADA_ROWS;
  const lz1 = await fx.lazada();
  await upload(t, lz1, 'pc_my_product_export_1109-12-00-55.xlsx', { country: 'my', at: Date.parse('2026-11-09T06:00:00Z') });
  const quote = (h) => h.replace(/"/g, "'").replace(/></g, '>\r\n  <').replace(/\/>/g, '>').replace(/<div/g, '<DIV').replace(/<\/div>/g, '</DIV>');
  const lz2 = await fx.lazada({ 3: quote(L[0][2]), 4: quote(L[1][2]), 5: L[2][2].replace('Even heating', 'Even heating, now 25% faster') });
  await upload(t, lz2, 'pc_my_product_export_1111-09-00-00.xlsx', { country: 'my', at: Date.parse('2026-11-11T06:00:00Z') });
  const lv = await Promise.all(L.map((r) => item('lazada', 'my', String(r[0]))));
  assert.deepEqual(lv.map((x) => x.versions.length), [1, 1, 2, 1]);
  // 이미지 주소 줄: 순서 · 개수가 같으면 같은 키, 다르면 다른 키
  const u = ['https://cf.shopee.co.th/file/a', 'https://cf.shopee.co.th/file/b'];
  const k = (x) => archive.normText(x);
  assert.equal(k(`Text\n${u.join('\n')}`), k(`Text  \r\n${u.join('\r\n\r\n')}\r\n`));
  assert.notEqual(k(`Text\n${u.join('\n')}`), k(`Text\n${[...u].reverse().join('\n')}`));
  assert.notEqual(k(`Text\n${u.join('\n')}`), k(`Text\n${u[0]}`));
});

test('image copy only fetches marketplace CDN hosts', async (t) => {
  const calls = setup(t);
  for (const h of ['169.254.169.254', 'localhost', 'example.com', 'shopee.co.th.evil.test']) assert.equal(archive.hostOk(h), false, h);
  for (const h of ['cf.shopee.co.th', 'down-th.img.susercontent.com', 'th-live-01.slatic.net', 'img.lazcdn.com']) assert.equal(archive.hostOk(h), true, h);
  const m = await archive.copyImage('http://169.254.169.254/latest/meta-data');
  assert.equal(m.ok, false);
  assert.match(m.err, /host not allowed/);
  assert.equal(calls.length, 0);
});
