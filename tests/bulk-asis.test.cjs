// as-is 보관 한 바퀴 (bulk-asis.js, 2026-12-01): 합성 Shopee · Lazada 엑셀 → 업로드 → 설명 칸 바꾸기 → 받기(기록) → 원복용 엑셀.
// 원복용 엑셀의 칸 값이 올린 파일과 모두 같은지(바꾼 칸 포함), 서식 · 숨은 시트 · 이름 · 검증 파일이 그대로인지 본다.
// 이미지 CDN 은 fetch 를 흉내 낸다 (실제 마켓 · 버킷 · 운영 데이터에 닿지 않는다).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const JSZip = require('jszip');

const ASIS = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-asis-'));
process.env.ASIS_DIR = ASIS;
process.on('exit', () => fs.rmSync(ASIS, { recursive: true, force: true }));
const jobs = require('../bulk-jobs');
const asis = require('../bulk-asis');
const crawler = require('../crawler-routes');
const store = require('../crawl-store');
const xlsx = require('../bulk-xlsx');
const fx = require('./fixtures/asis-xlsx.cjs');

const sha = (t) => createHash('sha256').update(t).digest('hex');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5b00000000049454e44ae426082', 'hex');

function fakeCdn(t) {
  const calls = [];
  const real = global.fetch;
  t.mock.method(global, 'fetch', async (url, opt) => {
    const u = new URL(String(url));
    if (u.hostname === '127.0.0.1') return real(url, opt);
    calls.push(u.href);
    if (/lz05e4/.test(u.href)) return new Response('gone', { status: 404 });
    if (/cf\.shopee\.co\.th|slatic\.net/.test(u.hostname)) return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
    throw new Error('unexpected fetch ' + u.href);
  });
  return calls;
}

async function job(t, buf, { channel, descCol, rows, texts, skus, skuCol }) {
  const id = randomBytes(8).toString('hex');
  t.after(() => {
    fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true });
    fs.rmSync(path.join(jobs.DIR, 'jobs', id + '.json'), { force: true });
  });
  await jobs.saveUpload(id, buf, { fileName: `${channel}-synthetic.xlsx`, at: Date.parse('2026-12-01T03:00:00Z') });
  const sheet = 'xl/worksheets/sheet1.xml';
  const j = { id, upload: id, status: 'ready', channel, country: 'th', sheet, descCol, check: {}, items: [],
    outName: `${channel}-synthetic (CLIA).xlsx`, notify: null, base: 'https://example.test', skus: skus || [], skuCol: skuCol || null };
  const map = new Map();
  for (const [i, row] of rows.entries()) {
    const text = texts[i];
    map.set(row, text);
    j.items.push({ row, slug: `p${row}`, status: 'ok', unified: true, hash: sha(text).slice(0, 20), contentDigest: sha(text), ai: [] });
  }
  fs.mkdirSync(path.join(jobs.DIR, id), { recursive: true });
  fs.writeFileSync(path.join(jobs.DIR, id, `texts-${id}.json`), JSON.stringify(Object.fromEntries(map)));
  await jobs._writeResult(j, map);
  const seen = Object.fromEntries(j.items.map((it) => [it.row, { hash: it.hash, contentDigest: it.contentDigest }]));
  assert.equal((await jobs.checkAction(j, rows, 'ok', 'asis-test', false, seen)).ok, true);
  return j;
}

function setup(t) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-asis-out-'));
  const old = crawler.OUT_DIR, gate = process.env.APPROVAL_GATE;
  crawler.OUT_DIR = out; process.env.APPROVAL_GATE = '0';
  for (let r = 1; r < 40; r++) { fs.mkdirSync(path.join(out, `p${r}`)); fs.writeFileSync(path.join(out, `p${r}`, 'mirror.json'), '{"sections":[]}'); }
  t.after(() => { crawler.OUT_DIR = old; if (gate === undefined) delete process.env.APPROVAL_GATE; else process.env.APPROVAL_GATE = gate; fs.rmSync(out, { recursive: true, force: true }); });
  t.mock.method(store, 'putBuffer', async () => true);
  t.mock.method(store, 'getBuffer', async () => null);   // 버킷에 닿지 않게 (로컬 사본만)
  return fakeCdn(t);
}

async function download(j) {
  const r = await jobs.deliver(j);
  assert.ok(r.bytes, r.error);
  await asis.settled(j.id);
  return { bytes: r.bytes, man: await asis._getJson(`asis/jobs/${j.id}.json`) };
}

// 모든 시트의 모든 칸 값 (행 → 열 → 글)
async function values(buf) {
  const wb = await xlsx.load(buf);
  return Object.fromEntries(wb.sheets.map((s) => [s.name, Object.fromEntries([...s.rows].map(([r, c]) => [r, Object.fromEntries(c)]).filter(([, c]) => Object.keys(c).length))]));
}
// 칸 값 말고 파일 구조: 시트 XML 의 칸 위치 · 서식(s), 그 밖의 파트는 그대로인지
async function structure(buf) {
  const z = await JSZip.loadAsync(buf);
  const out = {};
  for (const name of Object.keys(z.files).filter((n) => !z.files[n].dir).sort()) {
    if (name === 'xl/sharedStrings.xml') continue;
    let x = await z.file(name).async('string');
    if (/worksheets\/sheet1\.xml$/.test(name)) x = x.replace(/<dimension[^>]*\/>/, '').replace(/<c\b([^>]*?)(?:\/>|>[\s\S]*?<\/c>)/g, (m, a) => `<c${a.replace(/\s+t="[^"]*"/, '')}/>`);
    out[name] = x;
  }
  return out;
}
const cellsChanged = (a, b) => {
  const out = [];
  for (const sh of new Set([...Object.keys(a), ...Object.keys(b)])) {
    for (const r of new Set([...Object.keys(a[sh] || {}), ...Object.keys(b[sh] || {})])) {
      for (const c of new Set([...Object.keys(a[sh]?.[r] || {}), ...Object.keys(b[sh]?.[r] || {})])) {
        if ((a[sh]?.[r]?.[c] || '') !== (b[sh]?.[r]?.[c] || '')) out.push(`${sh}!${xlsx.colName(+c)}${r}`);
      }
    }
  }
  return out.sort();
};

test('Shopee: download records as-is per changed row, original Excel equals the upload cell for cell', async (t) => {
  const calls = setup(t);
  const src = await fx.shopee();
  const after = (n) => `LG PDP v${n}\n` + [1, 2, 3].map((k) => `https://clia.example/media/slices/0123456789abcdef0123/s-${n}-${k}.jpg`).join('\n');
  const rows = [6, 7, 8, 9, 10];
  const j = await job(t, src, { channel: 'shopee', descCol: 3, rows, texts: rows.map(() => after(1)), skus: [{ row: 10, sku: 'IG13ZN' }], skuCol: 4 });
  const { bytes: result, man } = await download(j);

  // 바뀐 칸 = 고른 행의 설명 칸 + SKU 를 채운 칸 (11행은 그대로)
  assert.deepEqual(cellsChanged(await values(src), await values(result)), ['Template!C10', 'Template!C6', 'Template!C7', 'Template!C8', 'Template!C9', 'Template!D10']);
  assert.deepEqual(Object.keys(man.rows).map(Number).sort((a, b) => a - b), rows);
  assert.deepEqual(man.rows[10].cells.sort(), ['C', 'D']);
  assert.equal(man.rows[6].key, 'id-24876543210');
  assert.equal(man.fileName, 'shopee-synthetic.xlsx');
  const item = await asis._getJson(`asis/items/shopee-th/id-24876543210.json`);
  assert.equal(item.versions.length, 1);
  assert.equal(item.versions[0].v, 1);
  assert.equal(fs.readFileSync(path.join(ASIS, 'asis/text', item.versions[0].before + '.txt'), 'utf8'), fx.SHOPEE_ROWS[0][2]);

  // 이미지: 변경 전 설명 안 주소만 (9개) — 하나는 404 로 실패 기록, 받기는 이미 끝남
  const urls = [6, 7, 10].flatMap((r) => asis.imageUrls(fx.SHOPEE_ROWS[r - 6][2]));
  assert.equal(urls.length, 9);
  assert.deepEqual(calls.sort(), [...urls].sort());
  const metas = await Promise.all(urls.map((u) => asis._getJson(`asis/img/${createHash('sha256').update(u).digest('hex').slice(0, 40)}.json`)));
  assert.equal(metas.filter((m) => m.ok).length, 8);
  assert.match(metas.find((m) => !m.ok).err, /HTTP 404/);

  // 다시 받기: 새 버전 · 새 이미지 요청 없음 (같은 내용 · 이미 복사한 것 재사용, 실패한 것만 다시)
  await download(j);
  assert.equal((await asis._getJson(`asis/items/shopee-th/id-24876543210.json`)).versions.length, 1);
  assert.equal(calls.length, 10);

  // 원복용 엑셀 (이 작업 직전으로): 올린 파일과 칸 값이 모두 같다 · 서식 · 숨은 시트 · 이름 · 검증 그대로
  const back = await asis.revertJob(j, 'job');
  assert.equal(back.n, 5);
  assert.deepEqual(cellsChanged(await values(src), await values(back.bytes)), []);
  assert.deepEqual(await structure(back.bytes), await structure(src));

  // 두 번째 작업: 한 달 뒤 마켓에서 받은 파일(= 첫 결과) → 6행만 다시 바꿈 → v2
  const j2 = await job(t, result, { channel: 'shopee', descCol: 3, rows: [6], texts: [after(2)] });
  const { bytes: result2 } = await download(j2);
  const item2 = await asis._getJson(`asis/items/shopee-th/id-24876543210.json`);
  assert.deepEqual(item2.versions.map((x) => x.v), [1, 2]);
  const first = await values((await asis.revertJob(j2, 'first')).bytes);
  const prev = await values((await asis.revertJob(j2, 'job')).bytes);
  assert.equal(first.Template[6][3], fx.SHOPEE_ROWS[0][2]);   // 맨 처음 원본
  assert.equal(prev.Template[6][3], after(1));                // 이 작업 직전 (첫 CLIA 결과)
  assert.deepEqual(cellsChanged(await values(result), prev), []);

  // 지금 마켓 파일만 올려도: 기록이 있는 상품의 설명 칸이 처음 원본으로 (SKU 등 다른 칸 · 기록 없는 행은 그대로)
  const fromFile = await asis.revertFile(result2, { market: 'shopee', country: 'th', to: 'first' });
  assert.equal(fromFile.n, 5);
  assert.equal(fromFile.missing, 1);
  assert.deepEqual(cellsChanged(await values(src), await values(fromFile.bytes)), ['Template!D10']);
});

test('Lazada: HTML description, blocks keep order, original Excel equals the upload', async (t) => {
  const calls = setup(t);
  const src = await fx.lazada();
  const after = '<article class="lzd-article"><p>LG PDP</p><img src="https://clia.example/media/slices/0123456789abcdef0123/s-1.jpg"/></article>';
  const j = await job(t, src, { channel: 'lazada', descCol: 4, rows: [3, 4, 6], texts: [after, after, after] });
  const { man } = await download(j);
  assert.deepEqual(Object.keys(man.rows).map(Number), [3, 4, 6]);
  assert.equal(man.rows[3].key, 'id-4100223301');
  assert.equal(calls.length, 3);
  assert.deepEqual(asis.blocks(fx.LAZADA_ROWS[0][2]), [
    { t: 'text', v: 'LG OLED evo C5\nSelf-lit pixels for perfect black.' },
    { t: 'img', src: fx.LAZ_IMG('a1f0c3d9e2b4') }, { t: 'img', src: fx.LAZ_IMG('a1f0c3d9e2b5') }]);
  const v = await asis.view('lazada-th', 'id-4100223301', 1);
  assert.match(v.before[1].src, /^\/api\/v1\/asis\/img\/[0-9a-f]{40}$/);
  assert.equal(v.before[1].copy, true);
  const back = await asis.revertJob(j, 'job');
  assert.deepEqual(cellsChanged(await values(src), await values(back.bytes)), []);
  assert.deepEqual(await structure(back.bytes), await structure(src));
});

test('image copy only fetches marketplace CDN hosts', async (t) => {
  const calls = setup(t);
  for (const h of ['169.254.169.254', 'localhost', 'example.com', 'shopee.co.th.evil.test']) assert.equal(asis.hostOk(h), false, h);
  for (const h of ['cf.shopee.co.th', 'down-th.img.susercontent.com', 'th-live-01.slatic.net', 'img.lazcdn.com']) assert.equal(asis.hostOk(h), true, h);
  const m = await asis.copyImage('http://169.254.169.254/latest/meta-data');
  assert.equal(m.ok, false);
  assert.match(m.err, /host not allowed/);
  assert.equal(calls.length, 0);
});
