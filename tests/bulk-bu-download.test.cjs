// BU 별 받기 (2026-12-10, bulk-jobs.js deliverBu · bulk-routes.js sendFile · bulk-share.js /file): 합성 Shopee 엑셀로
//   한 BU 가 끝나면(승인 · 빼기 + 그 BU 체크리스트) 그 BU 만 받는다 — 안 끝난 BU · 전체는 409.
//   파일은 올린 엑셀 그대로(시트 · 행 · 열 · 서식)에, 받는 시점에 끝난 BU 의 승인된 행을 모두 채운 것 (나중 파일이 앞 파일을 포함 — 장혁님 12-10).
//   한 번 승인돼 나간 내용은 그 뒤 어떤 파일(다른 BU · 전체 · 다시 받기)에서도 올린 원래 내용으로 돌아가지 않는다 (장혁님 12-10 추가).
//   Activity 한 줄, 공유 링크, Archive 배치 기록.
// 버킷 · 메일 · 이미지 CDN 은 끈다 (실제 마켓 · 버킷 · 운영 데이터에 닿지 않는다).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const JSZip = require('jszip');
const express = require('express');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-bu-archive-'));
process.env.ARCHIVE_DIR = ROOT;
process.env.ARCHIVE_IMG_SHARP = '0';
process.on('exit', () => fs.rmSync(ROOT, { recursive: true, force: true }));
const jobs = require('../bulk-jobs');
const archive = require('../archive');
const routes = require('../bulk-routes');
const share = require('../bulk-share');
const reviewLog = require('../review-log');
const crawler = require('../crawler-routes');
const store = require('../crawl-store');
const xlsx = require('../bulk-xlsx');
const fx = require('./fixtures/market-xlsx.cjs');

const SHEET = 'xl/worksheets/sheet1.xml', DESC = 3;   // 합성 Shopee 엑셀: 상품은 6~11행, 설명은 C 열
const get = global.fetch;   // 이 테스트 서버를 부를 때 (아래에서 global.fetch 는 마켓 CDN 흉내로 바꾼다)
const sha = (t) => createHash('sha256').update(t).digest('hex');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5b00000000049454e44ae426082', 'hex');
// 행 → lg.com 주소 (BU 는 주소로 — bulk-catalog.js classifyUrl): MS 6 · 7 / HS 8 · 9 / ES 10 / 11행은 주소 없음 (BU 모름)
const URLS = { 6: 'tvs/oled-tvs/oled65c5psa', 7: 'tvs/qned/55qned80tsa', 8: 'refrigerators/side-by-side/gc-x257cses', 9: 'washers/front-load/fv1409s4w', 10: 'air-conditioners/inverter/ig13zn', 11: '' };
const ROWS = [6, 7, 8, 9, 10, 11];
const pdp = (row) => `LG PDP ${row}\nhttps://clia.example/media/slices/0123456789abcdef0123/${row}-1.jpg`;
const ALL_CHECKED = { legal: true, typo: true, usp: true, model: true };
const seen = (j) => Object.fromEntries(j.items.map((it) => [it.row, { hash: it.hash, contentDigest: it.contentDigest }]));
const USERS = {   // auth/guard.js identify 가 만드는 모양 (계정 기능이 켜진 서버)
  editor: { kind: 'user', id: 'acc-editor', name: 'Mina Park', role: 'editor', status: 'active', corps: ['th'], all: false, account: { corporation: 'hsad', corps: ['th'] } },
  manager: { kind: 'user', id: 'acc-manager', name: 'Somchai Jaidee', role: 'manager', status: 'active', corps: ['th'], all: false, account: { corporation: 'th', corps: ['th'] } },
  sg: { kind: 'user', id: 'acc-sg', name: 'Wei Tan', role: 'editor', status: 'active', corps: ['sg'], all: false, account: { corporation: 'sg', corps: ['sg'] } },
};

async function fixture(t, { country = 'th' } = {}) {   // country: Archive 기록은 나라마다 따로 — 테스트끼리 섞이지 않게
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-bu-out-'));
  const old = crawler.OUT_DIR, env = { APPROVAL_GATE: process.env.APPROVAL_GATE, ACCOUNTS: process.env.ACCOUNTS };
  crawler.OUT_DIR = out; process.env.APPROVAL_GATE = '0'; delete process.env.ACCOUNTS;
  for (const r of ROWS) { fs.mkdirSync(path.join(out, `p${r}`)); fs.writeFileSync(path.join(out, `p${r}`, 'mirror.json'), '{"sections":[]}'); }
  t.mock.method(store, 'putBuffer', async () => true);
  t.mock.method(store, 'getBuffer', async () => null);
  t.mock.method(store, 'pushPaths', async () => 0);
  t.mock.method(global, 'fetch', async (url) => {   // Archive 의 변경 전 이미지 사본 (마켓 CDN 흉내)
    if (/cf\.shopee\.co\.th/.test(String(url))) return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
    throw new Error('unexpected fetch ' + url);
  });
  const id = randomBytes(8).toString('hex'), src = await fx.shopee();
  await jobs.saveUpload(id, src, { fileName: 'mass_update_basic_info_th_20261109121726.xlsx' });
  await archive.recordUpload({ upload: id, buf: src, wb: await xlsx.load(src), ...archive.fromAnalysis(routes.analyze(await xlsx.load(src), 'mass_update_basic_info_th_20261109121726.xlsx')), country, fileName: 'mass_update_basic_info_th_20261109121726.xlsx' });
  const j = { id, upload: id, status: 'ready', channel: 'shopee', country, sheet: SHEET, descCol: DESC, check: {}, items: [],
    outName: 'mass_update_basic_info_th_20261109121726-clia-shopee.xlsx', notify: null, base: 'https://example.test', skus: [], skuCol: null };
  const texts = new Map(ROWS.map((r) => [r, pdp(r)]));
  for (const r of ROWS) j.items.push({ row: r, slug: `p${r}`, model: `M${r}`, url: URLS[r] ? `https://www.lg.com/th/${URLS[r]}/` : '', status: 'ok', unified: true, hash: sha(pdp(r)).slice(0, 20), contentDigest: sha(pdp(r)), ai: [] });
  fs.writeFileSync(path.join(jobs.DIR, id, `texts-${id}.json`), JSON.stringify(Object.fromEntries(texts)));
  await jobs._writeResult(j, texts);
  t.mock.method(jobs, 'getJob', async (x) => (x === id ? j : null));
  t.after(() => {
    crawler.OUT_DIR = old;
    for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    share._resetIndex();
    for (const p of [out, path.join(jobs.DIR, id)]) fs.rmSync(p, { recursive: true, force: true });
    for (const p of [path.join(jobs.DIR, 'jobs', id + '.json'), path.join(jobs.DIR, 'events', id + '.jsonl'), path.join(jobs.DIR, 'shares.json')]) fs.rmSync(p, { force: true });
  });
  return { j, src };
}
// 작업 화면 API + 공유 링크 API. x-test-user 머리로 로그인한 사람을 흉내 낸다 (운영은 auth/guard.js middleware)
async function serve(t) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { const u = USERS[req.get('x-test-user')]; if (u) req.user = u; next(); });
  app.use(routes.router); app.use(share.router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}
// 수정(Fix) 뒤 다시 준비된 것 흉내: 수정 요청 중인 행의 내용이 바뀐다 (승인은 이미 풀려 있다 — 다시 승인하면 commitRows 가 결과 엑셀에 다시 넣는다)
async function rewrite(j, row, text) {
  const texts = await jobs.loadTexts(j);
  texts.set(row, text);
  Object.assign(j.items.find((x) => x.row === row), { hash: sha(text).slice(0, 20), contentDigest: sha(text) });
  fs.writeFileSync(path.join(jobs.DIR, j.id, `texts-${j.id}.json`), JSON.stringify(Object.fromEntries(texts)));
}
const approve = async (j, rows) => assert.equal((await jobs.checkAction(j, rows, 'ok', 'Somchai', false, seen(j))).ok, true);
const checklist = async (j, bu) => assert.deepEqual(await jobs.finalCheck(j, ALL_CHECKED, 'Somchai', { bu }), { ok: true });
async function cells(buf) {
  const wb = await xlsx.load(buf), o = {};
  for (const s of wb.sheets) for (const [r, c] of s.rows) for (const [k, v] of c) if (v !== '') o[`${s.name}!${xlsx.colName(k)}${r}`] = v;
  return o;
}
const diff = async (a, b) => { const [x, y] = await Promise.all([cells(a), cells(b)]); return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => x[k] !== y[k]).sort(); };
async function structure(buf) {   // 칸 값 말고: 시트 · 행 · 칸 위치 · 서식 · 그 밖의 파트 (archive.test.cjs 와 같은 비교)
  const z = await JSZip.loadAsync(buf), out = {};
  for (const name of Object.keys(z.files).filter((n) => !z.files[n].dir && n !== 'xl/sharedStrings.xml').sort()) {
    let x = await z.file(name).async('string');
    if (/worksheets\/sheet1\.xml$/.test(name)) x = x.replace(/<dimension[^>]*\/>/, '').replace(/<c\b([^>]*?)(?:\/>|>[\s\S]*?<\/c>)/g, (m, a) => `<c${a.replace(/\s+t="[^"]*"/, '')}/>`);
    out[name] = x;
  }
  return out;
}
async function shape(buf) {   // 시트마다 [이름, 숨김, 행 수, 가장 넓은 열]
  return (await xlsx.load(buf)).sheets.map((s) => [s.name, !!s.hidden, s.rows.size, Math.max(0, ...[...s.rows.values()].flatMap((c) => [...c.keys()]))]);
}
const nameOf = (res) => decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(res.headers.get('content-disposition'))[1]);

test('one finished BU downloads on its own; unfinished BUs and All stay locked', async (t) => {
  const { j, src } = await fixture(t), base = await serve(t), api = `${base}/api/v1/bulk/jobs/${j.id}`;
  const code = async (q) => { const r = await get(`${api}/file${q}`); return [r.status, r.status === 200 ? '' : (await r.json()).code || '']; };
  // 처음: 아무것도 못 받는다
  assert.deepEqual(await code(''), [409, 'pdp_export_blocked']);
  assert.deepEqual(await code('?bu=MS'), [409, 'bu_not_done']);
  // MS 두 제품 승인 → 제품은 끝났지만 그 BU 체크리스트 전: 409
  await approve(j, [6, 7]);
  assert.deepEqual(await code('?bu=MS'), [409, 'bu_not_checked']);
  // 메뉴 숫자: ok = 승인된 제품 · left = 승인도 빼기도 안 된 제품 (맨 위는 작업 전체 — BU 모르는 11행 포함)
  assert.deepEqual(jobs.jobView(j).check.dl, { ok: 2, left: 4, bus: [{ bu: 'MS', n: 2, ok: 2, left: 0, checked: false }, { bu: 'HS', n: 2, ok: 0, left: 2, checked: false }, { bu: 'ES', n: 1, ok: 0, left: 1, checked: false }] });
  await checklist(j, 'MS');
  // MS 만 열린다 — 다른 BU · 전체는 그대로 409, 이 작업에 없는 BU(IT) · BU 모름(Other) · 엉뚱한 값은 400
  const res = await get(`${api}/file?bu=MS`, { headers: { 'x-test-user': 'editor' } });
  assert.equal(res.status, 200);
  assert.equal(nameOf(res), 'mass_update_basic_info_th_20261109121726-clia-shopee_MS.xlsx');
  const ms = Buffer.from(await res.arrayBuffer());
  const hs = await get(`${api}/file?bu=HS`);
  assert.deepEqual([hs.status, await hs.json()].map((x) => (x.code ? [x.code, x.left] : x)), [409, ['bu_not_done', 2]]);
  assert.deepEqual(await code('?bu=ES'), [409, 'bu_not_done']);
  assert.deepEqual(await code(''), [409, 'pdp_export_blocked']);
  assert.deepEqual(await code('?approved=1'), [409, 'pdp_export_blocked']);
  for (const bad of ['IT', 'Other', 'XX', '../x']) assert.deepEqual(await code('?bu=' + encodeURIComponent(bad)), [400, 'unknown_bu'], bad);
  assert.equal((await get(`${api}/file?bu=ms`)).status, 200, 'the BU name is not case sensitive');
  // 파일: 그 BU 의 승인된 행의 설명 칸만 바뀌었다 — 시트 · 행 · 열 · 서식은 올린 파일 그대로
  assert.deepEqual(await diff(src, ms), ['Template!C6', 'Template!C7']);
  assert.deepEqual([(await cells(ms))['Template!C6'], (await cells(ms))['Template!C7']], [pdp(6), pdp(7)]);
  assert.deepEqual(await structure(ms), await structure(src));
  assert.deepEqual(await shape(ms), await shape(src));
  // 작업 보기: 전체 받기 주소는 아직 없고, 메뉴에 그릴 BU 상태만
  const v = jobs.jobView(j);
  assert.deepEqual([v.file, !!v.dlLock, v.check.dl.bus.map((x) => [x.bu, x.left, x.checked])], [null, true, [['MS', 0, true], ['HS', 2, false], ['ES', 1, false]]]);
  // Activity: 받은 사람 · BU · 제품 수 한 줄 (엑셀에는 아무 기록도 없다 — 위 비교). 전체를 받은 것은 아니다 (지난 업로드의 「Downloaded」 아님)
  await new Promise((r) => setTimeout(r, 30));
  const evs = (await reviewLog.forJob(j.id)).filter((x) => x.action === 'download');
  assert.deepEqual(evs.map((x) => [x.bu, x.n, x.by, x.org || '', x.via]), [['MS', 2, '', '', 'direct'], ['MS', 2, 'Mina Park', 'HSAD TH', 'direct']]);
  assert.deepEqual([j.downloadedBy.bu, j.downloadedAt], ['MS', undefined]);
  assert.equal(jobs._summarize(j).state === 'got', false);
});

test('with products still to approve, a confirmed download fills only what is approved and says so in Activity', async (t) => {
  const { j, src } = await fixture(t), base = await serve(t), api = `${base}/api/v1/bulk/jobs/${j.id}`;
  const file = async (q) => { const r = await get(`${api}/file${q}`); return r.status === 200 ? Buffer.from(await r.arrayBuffer()) : [r.status, (await r.json()).code]; };
  assert.deepEqual(await file('?confirm=1'), [409, 'none_approved']);
  await approve(j, [6, 8]);
  assert.deepEqual(await file('?bu=HS'), [409, 'bu_not_done'], 'not without the confirmation');
  assert.deepEqual(await file('?bu=ES&confirm=1'), [409, 'none_approved']);
  assert.deepEqual(await file('?bu=IT&confirm=1'), [400, 'unknown_bu']);
  assert.deepEqual(await diff(src, await file('?bu=HS&confirm=1')), ['Template!C8'], 'only the approved rows of that BU');
  const all = await file('?confirm=1');
  assert.deepEqual(await diff(src, all), ['Template!C6', 'Template!C8']);
  assert.deepEqual(await structure(all), await structure(src));
  // 나간 뒤 다시 수정 요청된 행은 마지막으로 나간 내용 그대로
  assert.equal((await jobs.checkAction(j, [8], 'changes', 'Somchai', false, seen(j), { comment: 'x' })).ok, true);
  await rewrite(j, 8, 'NOT APPROVED');
  assert.equal((await cells(await file('?confirm=1')))['Template!C8'], pdp(8));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual((await reviewLog.forJob(j.id)).filter((x) => x.action === 'download').map((x) => [x.bu || '', x.n, x.left]).sort(), [['', 1, 5], ['', 2, 4], ['HS', 1, 1]].sort());
  assert.equal(j.downloadedAt, undefined, 'a partial file is not the finished download');
  // 다 승인됐지만 체크리스트 전: 확인하고 받은 것이 기록에 남고, 다 끝낸 받기로 치지 않는다
  await approve(j, ROWS);
  assert.ok(Buffer.isBuffer(await file('?confirm=1')));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual((await reviewLog.forJob(j.id)).filter((x) => x.action === 'download').sort((a, b) => b.at - a.at)[0].unchecked, ['MS', 'HS', 'ES']);
  assert.equal(j.downloadedAt, undefined);
});

test('BU file keeps the full workbook: removed rows and other BUs stay as uploaded, and matches the full file row for row', async (t) => {
  const { j, src } = await fixture(t), base = await serve(t), api = `${base}/api/v1/bulk/jobs/${j.id}`;
  const file = async (q) => { const r = await get(`${api}/file${q}`); assert.equal(r.status, 200, q); return [Buffer.from(await r.arrayBuffer()), nameOf(r)]; };
  // HS: 8행 승인 · 9행 빼기 → 끝 (체크리스트는 그 BU 의 제품이 다 끝나야 남길 수 있다)
  await approve(j, [8]);
  assert.equal((await jobs.finalCheck(j, ALL_CHECKED, 'Somchai', { bu: 'HS' })).code, 'bu_not_done');
  assert.equal((await jobs.checkAction(j, [9], 'remove', 'Somchai')).ok, true);
  await checklist(j, 'HS');
  const [hs, hsName] = await file('?bu=HS');
  assert.match(hsName, /-clia-shopee_HS\.xlsx$/);
  assert.deepEqual(await diff(src, hs), ['Template!C8'], 'the removed row and the other BUs keep the uploaded content');
  assert.deepEqual(await structure(hs), await structure(src));
  // 받은 뒤 그 BU 의 제품에 수정 요청 → 다시 잠긴다 (서버가 매번 본다)
  assert.equal((await jobs.checkAction(j, [8], 'changes', 'Somchai', false, null, { comment: 'wrong energy label' })).ok, true);
  assert.equal((await get(`${api}/file?bu=HS`)).status, 409);
  await approve(j, [8]);
  assert.equal((await get(`${api}/file?bu=HS`)).status, 200);
  // 나머지도 끝내면 전체가 열린다 — BU 를 모르는 11행은 전체에만 들어간다
  await approve(j, [6, 7, 10, 11]);
  assert.equal((await get(`${api}/file?bu=MS`)).status, 409, 'each BU still needs its own checklist');
  await checklist(j, 'MS'); await checklist(j, 'ES');
  const [ms, msName] = await file('?bu=MS'), [es, esName] = await file('?bu=ES'), [hs2] = await file('?bu=HS');
  assert.deepEqual([msName, esName].map((x) => /_(\w+)\.xlsx$/.exec(x)[1]), ['MS', 'ES'], 'the name is the BU that was picked');
  const [all, allName] = await file('');
  assert.equal(allName, j.outName);
  assert.deepEqual(await diff(src, all), ['Template!C10', 'Template!C11', 'Template!C6', 'Template!C7', 'Template!C8']);
  // 세 BU 가 모두 끝났으니 어느 BU 로 받아도 세 BU 가 다 채워져 있다 — 전체 파일과 다른 것은 BU 를 모르는 11행뿐 (올린 내용 그대로)
  const A = await cells(all), S = await cells(src);
  for (const buf of [ms, es, hs2]) {
    assert.deepEqual(await diff(src, buf), ['Template!C10', 'Template!C6', 'Template!C7', 'Template!C8']);
    const c = await cells(buf);
    for (const k of ['C6', 'C7', 'C8', 'C10']) assert.equal(c['Template!' + k], A['Template!' + k]);
    assert.equal(c['Template!C11'], S['Template!C11']);
    assert.equal(c['Template!C9'], S['Template!C9'], 'the removed row keeps the uploaded content');
    assert.deepEqual(await shape(buf), await shape(all)); assert.deepEqual(await structure(buf), await structure(all));   // 행 수 · 열 · 시트 · 서식이 전체 파일과 같다
  }
  assert.ok(j.downloadedAt > 0, 'a full download marks the job as downloaded');
  // 전체로 한 번 나간 뒤에는 BU 를 모르는 11행도 「나간 내용」 — 그 뒤의 BU 파일이 올린 내용으로 되돌리지 않는다 (전체 파일과 같은 내용)
  assert.deepEqual(await diff(all, (await file('?bu=MS'))[0]), []);
});

// 장혁님 12-10 결정: BU 파일에는 받는 시점에 이미 끝난 BU 가 모두 채워진다 — 나중에 받은 파일이 앞 파일의 내용을 늘 포함 (어느 순서로 올려 덮어써도 안전)
test('files taken one BU after another: the later file carries every BU finished by then', async (t) => {
  const { j, src } = await fixture(t), base = await serve(t), api = `${base}/api/v1/bulk/jobs/${j.id}`;
  const file = async (q) => { const r = await get(`${api}/file${q}`); assert.equal(r.status, 200, q); return [Buffer.from(await r.arrayBuffer()), nameOf(r)]; };
  const S = await cells(src), at = (c, row) => c[`Template!C${row}`];
  // ① MS 가 끝남 → MS 로 받기: MS 행만 채워진다 (HS · ES 는 아직)
  await approve(j, [6, 7]); await checklist(j, 'MS');
  const [f1, n1] = await file('?bu=MS'), c1 = await cells(f1);
  assert.match(n1, /_MS\.xlsx$/);
  assert.deepEqual(await diff(src, f1), ['Template!C6', 'Template!C7']);
  // ② HS 가 끝남 → HS 로 받기: 이름은 고른 BU(_HS), 내용은 MS · HS 둘 다. 안 끝난 ES · BU 모르는 11행은 올린 내용
  await approve(j, [8]);
  assert.equal((await jobs.checkAction(j, [9], 'remove', 'Somchai')).ok, true);
  assert.equal((await get(`${api}/file?bu=HS`)).status, 409, 'not before the HS checklist');
  const before = await cells((await file('?bu=MS'))[0]);
  assert.equal(at(before, 8), at(S, 8), 'a BU whose checklist is not confirmed yet is not filled, even when its products are approved');
  await checklist(j, 'HS');
  const [f2, n2] = await file('?bu=HS'), c2 = await cells(f2);
  assert.match(n2, /_HS\.xlsx$/);
  assert.deepEqual(await diff(src, f2), ['Template!C6', 'Template!C7', 'Template!C8']);
  assert.deepEqual([6, 7, 8].map((r) => at(c2, r)), [6, 7, 8].map(pdp));
  assert.deepEqual([at(c2, 9), at(c2, 10), at(c2, 11)], [at(S, 9), at(S, 10), at(S, 11)], 'the removed row, the unfinished BU and the row without a BU keep the uploaded content');
  // 앞 파일(①)이 채운 칸은 뒤 파일(②)에 같은 값으로 들어 있다 → ② 를 ① 위에 올려도, ① 을 ② 위에 다시 올려도 MS 는 CLIA 내용 그대로
  for (const k of await diff(src, f1)) assert.equal(c2[k], c1[k], k);
  // 이제 MS 로 다시 받아도 같은 내용 (이름만 _MS) — 받는 순서와 상관없다
  const [f3, n3] = await file('?bu=MS');
  assert.match(n3, /_MS\.xlsx$/);
  assert.deepEqual(await diff(f2, f3), []);
  for (const buf of [f1, f2, f3]) { assert.deepEqual(await shape(buf), await shape(src)); assert.deepEqual(await structure(buf), await structure(src)); }   // 시트 · 행 · 열 · 서식은 올린 파일 그대로
  // Activity: 받은 BU · 그 BU 의 제품 수 (파일에 같이 채워진 다른 BU 는 세지 않는다)
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual((await reviewLog.forJob(j.id)).filter((x) => x.action === 'download').map((x) => [x.bu, x.n]), [['MS', 2], ['HS', 1], ['MS', 2], ['MS', 2]]);
  // 끝났던 BU 에 수정 요청이 생기면 그 BU 는 다시 「안 끝난 BU」 — 그래도 이미 나간 내용은 그 뒤 파일에 그대로 (아래 테스트)
  assert.equal((await jobs.checkAction(j, [6], 'changes', 'Somchai', false, null, { comment: 'wrong size' })).ok, true);
  assert.deepEqual(await diff(f2, (await file('?bu=HS'))[0]), []);
});

// 장혁님 12-10 추가: 우리가 승인해 나간 것은 절대 덮어쓰지 않는다 — MS 받기 → MS 제품 하나가 수정 요청으로 다시 열림 → HS 받기
test('content that went out is never put back: MS file, an MS product reopened, then the HS file', async (t) => {
  const { j, src } = await fixture(t), base = await serve(t), api = `${base}/api/v1/bulk/jobs/${j.id}`;
  const file = async (q) => { const r = await get(`${api}/file${q}`); assert.equal(r.status, 200, q); return Buffer.from(await r.arrayBuffer()); };
  const code = async (q) => { const r = await get(`${api}/file${q}`); return [r.status, r.status === 200 ? '' : (await r.json()).code || '']; };
  const S = await cells(src), at = (c, row) => c[`Template!C${row}`], rows = async (q, list) => { const c = await cells(await file(q)); return list.map((r) => at(c, r)); };
  const FIXED = pdp(6) + '\nfixed copy';
  // ① MS 받기 (6 · 7행이 승인된 내용으로 나간다)
  await approve(j, [6, 7]); await checklist(j, 'MS');
  assert.deepEqual(await diff(src, await file('?bu=MS')), ['Template!C6', 'Template!C7']);
  // ② MS 제품 하나(6행)에 수정 요청 → MS 는 다시 잠긴다
  assert.equal((await jobs.checkAction(j, [6], 'changes', 'Somchai', false, null, { comment: 'wrong size' })).ok, true);
  assert.deepEqual(await code('?bu=MS'), [409, 'bu_not_done']);
  // ③ HS 받기 → HS 파일의 MS 행은 이전에 승인돼 나간 내용 그대로 (올린 원래 내용이 아니다). 시트 · 행 · 열 · 서식은 올린 파일 그대로
  await approve(j, [8]);
  assert.equal((await jobs.checkAction(j, [9], 'remove', 'Somchai')).ok, true);
  await checklist(j, 'HS');
  const hs = await file('?bu=HS'), c = await cells(hs);
  assert.deepEqual([6, 7, 8].map((r) => at(c, r)), [pdp(6), pdp(7), pdp(8)], 'the reopened MS row keeps what was approved and went out');
  assert.notEqual(at(c, 6), at(S, 6));
  assert.deepEqual(await diff(src, hs), ['Template!C6', 'Template!C7', 'Template!C8']);
  assert.deepEqual([await shape(hs), await structure(hs)], [await shape(src), await structure(src)]);
  // ④ 6행을 고쳤지만(내용이 바뀜) 아직 다시 승인 전: 계속 이전에 나간 내용 — 승인 안 된 새 내용도, 올린 원래 내용도 아니다
  await rewrite(j, 6, FIXED);
  assert.deepEqual(await rows('?bu=HS', [6, 7]), [pdp(6), pdp(7)]);
  // ⑤ 다시 승인 → MS 가 다시 끝남 (체크리스트 기록은 그대로) → 어느 BU 로 받아도 새로 승인된 내용
  await approve(j, [6]);
  assert.deepEqual(await rows('?bu=HS', [6, 7, 8]), [FIXED, pdp(7), pdp(8)]);
  assert.deepEqual(await rows('?bu=MS', [6, 7, 8]), [FIXED, pdp(7), pdp(8)]);
  // ⑥ 다시 열림: 이번에는 새로 나간 내용(FIXED)을 지킨다 — 처음 나간 내용으로도 돌아가지 않는다
  assert.equal((await jobs.checkAction(j, [6], 'changes', 'Somchai', false, null, { comment: 'again' })).ok, true);
  assert.deepEqual(await rows('?bu=HS', [6, 7, 8]), [FIXED, pdp(7), pdp(8)]);
});

test('what each row carries: approved but never out, re-approved while its BU is locked, removed after it went out, the full file', async (t) => {
  const { j, src } = await fixture(t), base = await serve(t), api = `${base}/api/v1/bulk/jobs/${j.id}`;
  const file = async (q) => { const r = await get(`${api}/file${q}`); assert.equal(r.status, 200, q); return Buffer.from(await r.arrayBuffer()); };
  const S = await cells(src), at = (c, row) => c[`Template!C${row}`], rows = async (q, list) => { const c = await cells(await file(q)); return list.map((r) => at(c, r)); };
  const NEW6 = pdp(6) + '\nv2';
  // MS 가 나간다. ES(10행)는 승인됐지만 체크리스트 전 = 아직 안 끝난 BU → 한 번도 나간 적 없는 승인된 행은 올린 내용 그대로
  await approve(j, [6, 7, 10]); await checklist(j, 'MS');
  assert.deepEqual(await rows('?bu=MS', [6, 7, 10]), [pdp(6), pdp(7), at(S, 10)], 'an approved row of an unfinished BU is not filled');
  // MS 두 제품이 다시 열림. 6행은 고쳐서 다시 승인됐지만 7행이 아직 열려 있다 (MS 잠김) → 6행은 새 내용이 아니라 마지막으로 나간 내용
  for (const r of [6, 7]) assert.equal((await jobs.checkAction(j, [r], 'changes', 'Somchai', false, null, { comment: 'x' })).ok, true);
  await rewrite(j, 6, NEW6); await approve(j, [6]);
  await checklist(j, 'ES');
  assert.equal((await get(`${api}/file?bu=MS`)).status, 409);
  assert.deepEqual(await rows('?bu=ES', [6, 7, 10]), [pdp(6), pdp(7), pdp(10)], 'new content waits until its BU is finished again');
  // 7행을 뺀다 → MS 는 다시 끝남 (6행 승인 · 7행 뺌): 6행은 새 내용, 나간 뒤 뺀 7행은 마지막으로 나간 내용 (올린 내용으로 되돌리지 않는다)
  assert.equal((await jobs.checkAction(j, [7], 'remove', 'Somchai')).ok, true);
  assert.deepEqual(await rows('?bu=MS', [6, 7, 10]), [NEW6, pdp(7), pdp(10)]);
  // 한 번도 나간 적 없이 뺀 행(9행)은 지금처럼 올린 내용. 전체 받기 · 「승인된 것만」 도 같은 규칙
  assert.equal((await jobs.checkAction(j, [9], 'remove', 'Somchai')).ok, true);
  await approve(j, [8, 11]); await checklist(j, 'HS');
  const all = await file(''), A = await cells(all);
  assert.deepEqual([6, 7, 8, 9, 10, 11].map((r) => at(A, r)), [NEW6, pdp(7), pdp(8), at(S, 9), pdp(10), pdp(11)]);
  assert.deepEqual(await diff(src, all), ['Template!C10', 'Template!C11', 'Template!C6', 'Template!C7', 'Template!C8']);
  assert.deepEqual([await shape(all), await structure(all)], [await shape(src), await structure(src)]);
  assert.deepEqual(await diff(all, await file('?approved=1')), []);
  assert.deepEqual(await diff(all, await file('')), [], 'taking the full file again gives the same content');
  // 전체로 나간 뒤 한 제품이 다시 열려도 (전체는 잠김), BU 파일은 전체 파일과 같은 내용 — BU 를 모르는 11행 · 다시 열린 10행 포함
  assert.equal((await jobs.checkAction(j, [10], 'changes', 'Somchai', false, null, { comment: 'y' })).ok, true);
  assert.equal((await get(`${api}/file`)).status, 409);
  assert.deepEqual(await diff(all, await file('?bu=HS')), []);
  // 「나간 내용」 기록: 나간 뒤 뺀 7행은 남아 있고, 한 번도 나간 적 없는 9행은 없다
  assert.deepEqual(j.sentRows, [6, 7, 8, 10, 11]);
});

test('the record of what went out: a file is refused rather than put back, and an earlier full download is read from the Archive', async (t) => {
  const { j, src } = await fixture(t, { country: 'my' }), base = await serve(t), api = `${base}/api/v1/bulk/jobs/${j.id}`;
  const code = async (q) => { const r = await get(`${api}/file${q}`); return [r.status, r.status === 200 ? '' : (await r.json()).code || '']; };
  const S = await cells(src), at = (c, row) => c[`Template!C${row}`], sentFile = path.join(jobs.DIR, j.id, `sent-${j.id}.json`);
  await approve(j, [6, 7]); await checklist(j, 'MS');
  // 기록을 남기지 못하면(버킷 오류) 파일을 내주지 않는다 — Activity 에도 받은 것으로 남지 않는다
  store.putBuffer.mock.mockImplementation(async (key) => { if (/\/sent-/.test(key)) throw new Error('bucket down'); return true; });
  assert.deepEqual(await code('?bu=MS'), [503, 'sent_record_failed']);
  store.putBuffer.mock.mockImplementation(async () => true);
  assert.deepEqual(await code('?bu=MS'), [200, '']);
  assert.deepEqual([j.sentRows, Object.keys(JSON.parse(fs.readFileSync(sentFile, 'utf8')))], [[6, 7], ['6', '7']]);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal((await reviewLog.forJob(j.id)).filter((x) => x.action === 'download').length, 1);
  // 나간 행이 있는데 그 내용을 읽지 못하면: 올린 내용으로 조용히 되돌린 파일을 내주지 않고 503
  await approve(j, [8]); assert.equal((await jobs.checkAction(j, [9], 'remove', 'Somchai')).ok, true); await checklist(j, 'HS');
  const keep = fs.readFileSync(sentFile);
  fs.rmSync(sentFile);
  assert.deepEqual(await code('?bu=HS'), [503, 'sent_record_unavailable']);
  fs.writeFileSync(sentFile, keep);
  assert.deepEqual(await code('?bu=HS'), [200, '']);
  // 이 기록이 생기기 전에 전체를 받은 작업 (기록 없음 · downloadedAt 만): 그때 나간 내용은 Archive 배치 기록에서 읽는다
  await approve(j, [10, 11]); await checklist(j, 'ES');
  assert.ok((await jobs.deliver(j)).bytes);   // Archive 에 전체 파일을 적는다 (사람에게 내준 것이 아니라 「나간 내용」 은 적지 않는다)
  await archive.settled(j.id);
  assert.deepEqual(j.sentRows, [6, 7, 8]);
  fs.rmSync(sentFile); delete j.sentRows; j.downloadedAt = Date.now();
  assert.equal((await jobs.checkAction(j, [6], 'changes', 'Somchai', false, null, { comment: 'late' })).ok, true);
  const r = await get(`${api}/file?bu=HS`);
  assert.equal(r.status, 200);
  const c = await cells(Buffer.from(await r.arrayBuffer()));
  assert.deepEqual([6, 7, 8, 10, 11].map((row) => at(c, row)), [6, 7, 8, 10, 11].map(pdp), 'rows of the earlier full download keep that content');
  assert.equal(at(c, 9), at(S, 9));
});

test('share link: Excel only for a signed-in account that may download, with the same BU lock', async (t) => {
  const { j } = await fixture(t), base = await serve(t);
  await approve(j, [6, 7]); await checklist(j, 'MS');
  const made = await (await get(`${base}/api/v1/bulk/jobs/${j.id}/share`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
  const api = `${base}/api/v1/share/${made.url.split('/').pop()}`;
  const as = (who, p) => get(api + p, who ? { headers: { 'x-test-user': who } } : {});
  // 계정 기능이 꺼진 서버 (로그인이 없다): 예전처럼 공유 링크로는 받지 못한다
  assert.equal((await as(null, '/file?bu=MS')).status, 404);
  assert.equal((await as(null, '/file')).status, 404);
  assert.equal((await (await as(null, '')).json()).dl, false);
  // 계정 기능이 켜진 서버: 로그인한 사람만 보고, 엑셀은 역할이 엑셀 받기를 가진 담당 법인 계정만
  process.env.ACCOUNTS = 'on';
  assert.equal((await as(null, '/file?bu=MS')).status, 401);
  assert.deepEqual([(await as('manager', '/file?bu=MS')).status, (await (await as('manager', '')).json()).dl], [403, false]);
  // 다른 법인 계정은 링크가 있어도 못 본다 (2026-12-10 — 그전에는 보기는 됐다)
  assert.deepEqual([(await as('sg', '/file?bu=MS')).status, (await as('sg', '')).status, (await (await as('sg', '')).json()).code], [403, 403, 'corp_forbidden']);
  const view = await (await as('editor', '')).json();
  assert.deepEqual([view.dl, view.file, view.id, view.check.dl.bus.map((x) => [x.bu, x.left, x.checked])], [true, undefined, undefined, [['MS', 0, true], ['HS', 2, false], ['ES', 1, false]]]);
  const ok = await as('editor', '/file?bu=MS');
  assert.deepEqual([ok.status, nameOf(ok), ok.headers.get('cache-control')], [200, 'mass_update_basic_info_th_20261109121726-clia-shopee_MS.xlsx', 'no-store']);
  assert.deepEqual([(await as('editor', '/file?bu=HS')).status, (await as('editor', '/file')).status, (await as('editor', '/file?bu=Other')).status], [409, 409, 400]);
  await new Promise((r) => setTimeout(r, 30));
  const ev = (await reviewLog.forJob(j.id)).find((x) => x.action === 'download');
  assert.deepEqual([ev.bu, ev.n, ev.by, ev.org, ev.via, ev.share, ev.actor], ['MS', 2, 'Mina Park', 'HSAD TH', 'share', made.id, 'acc-editor']);
  // 공유 화면의 Activity 에도 같은 한 줄 (작업 id · 계정 id 는 빼고)
  const shown = (await (await as('editor', '/events?limit=50')).json()).events.find((x) => x.action === 'download');
  assert.deepEqual([shown.bu, shown.n, shown.job, shown.actor], ['MS', 2, undefined, undefined]);
});

test('Archive: BU deliveries add up in the batch record instead of replacing each other', async (t) => {
  const { j, src } = await fixture(t, { country: 'sg' });
  const pid = (row) => String(fx.SHOPEE_ROWS[row - 6][0]);
  const kinds = async (row) => (await archive._getJson(`archive/items/shopee/sg/${pid(row)}.json`)).versions.map((x) => x.kind);
  const batch = async () => { await archive.settled(j.id); const m = await archive._getJson(`archive/jobs/${j.id}.json`); return m && [Object.keys(m.rows).map(Number).sort((a, b) => a - b), [...m.pids].sort()]; };
  await approve(j, [6, 7]); await checklist(j, 'MS');
  assert.ok((await jobs.deliverBu(j, 'MS')).bytes);
  assert.deepEqual(await batch(), [[6, 7], [pid(6), pid(7)]]);
  assert.deepEqual([await kinds(6), await kinds(8)], [['upload', 'clia'], ['upload']], 'only the delivered BU gets a CLIA version');
  // MS 를 내준 뒤 MS 에 수정 요청 (MS 는 다시 안 끝난 BU) → HS 파일에도 MS 는 마지막으로 나간 내용으로 실린다 — 먼저 내준 MS 의 기록은 배치에 남는다
  await jobs.checkAction(j, [6], 'changes', 'Somchai', false, null, { comment: 'wrong size' });
  await approve(j, [8]); await jobs.checkAction(j, [9], 'remove', 'Somchai'); await checklist(j, 'HS');
  assert.ok((await jobs.deliverBu(j, 'HS')).bytes);
  assert.deepEqual(await batch(), [[6, 7, 8], [pid(6), pid(7), pid(8)]], 'the earlier BU stays in the batch record');
  assert.deepEqual([await kinds(8), await kinds(9)], [['upload', 'clia'], ['upload']]);
  await approve(j, [6]);
  // MS · HS 가 다 끝난 뒤의 HS 파일은 MS 도 채운다 — 같은 내용이라 새 버전은 없다
  assert.ok((await jobs.deliverBu(j, 'HS')).bytes);
  assert.deepEqual([await batch(), await kinds(6), await kinds(8)], [[[6, 7, 8], [pid(6), pid(7), pid(8)]], ['upload', 'clia'], ['upload', 'clia']]);
  // 같은 BU 를 다시 받아도 새 버전은 없다
  assert.ok((await jobs.deliverBu(j, 'MS')).bytes);
  assert.deepEqual([await batch(), await kinds(6)], [[[6, 7, 8], [pid(6), pid(7), pid(8)]], ['upload', 'clia']]);
  // 원복용 엑셀: 배치에서 바뀐 칸을 모두 되돌리면 올린 파일과 같다
  assert.deepEqual(await diff(src, (await archive.originalForBatch(j.id)).bytes), []);
  // 전체를 받으면 배치 기록은 전체 파일 기준으로
  await approve(j, [10, 11]);
  assert.ok((await jobs.deliver(j)).bytes);
  assert.deepEqual((await batch())[0], [6, 7, 8, 10, 11]);
});

// 운영 f3c617275f4fa4a7 (TH Shopee, 2026-12-10): T2310NBTB 가 「No content on lg.com」(status failed · empty) — 사람이 정할 것이 없는 행인데
//   BU 계산만 이것을 「남은 제품」으로 세어, HS 를 다 승인해도 HS 가 「1 left」로 안 열렸고 BU 체크리스트도 409 였다 (전체 받기는 이 행을 건너뛴다).
//   → BU 숫자 · BU 잠금 · BU 체크리스트는 전체 받기(deliveryDenial)와 같은 기준: 내용 없음 · 시스템 보류 행은 세지 않는다 (11-28 결정: 엑셀 행 그대로, 받기를 막지 않는다)
test('no content on lg.com / not prepared on the server: not counted — a BU opens, and its checklist saves, by the same rule as All', async (t) => {
  const { j, src } = await fixture(t), base = await serve(t), api = `${base}/api/v1/bulk/jobs/${j.id}`;
  const code = async (q) => { const r = await get(`${api}/file${q}`); return [r.status, r.status === 200 ? '' : (await r.json()).code || '']; };
  // HS 9행: lg.com 에 내용 없음 (bulk-jobs.js 가 남기는 모양) · ES 10행(그 BU 에 하나뿐): 서버에서 끝내 준비하지 못함 (시스템 보류)
  Object.assign(j.items.find((x) => x.row === 9), { status: 'failed', empty: true, error: 'No content on lg.com', flags: [{ code: 'empty', sev: 'info', msg: 'No content on lg.com' }], ai: [] });
  Object.assign(j.items.find((x) => x.row === 10), { status: 'failed', sys: 'busy', error: 'server busy', ai: [] });
  await jobs._writeResult(j, await jobs.loadTexts(j));
  const dl = () => jobs.jobView(j).check.dl;
  // 메뉴 숫자: 두 행은 어디에도 세지 않는다 — HS 는 제품 1개(8행), ES 는 정할 제품이 없어 메뉴에 없다. 맨 위(All) = 6 · 7 · 8 · 11행
  assert.deepEqual(dl(), { ok: 0, left: 4, bus: [{ bu: 'MS', n: 2, ok: 0, left: 2, checked: false }, { bu: 'HS', n: 1, ok: 0, left: 1, checked: false }] });
  // HS 의 남은 제품 하나를 승인하면 HS 가 끝난다 (예전: 내용 없는 9행 때문에 영원히 1 left · 체크리스트 409)
  await approve(j, [8]);
  assert.deepEqual(dl().bus.find((x) => x.bu === 'HS'), { bu: 'HS', n: 1, ok: 1, left: 0, checked: false });
  assert.deepEqual(await code('?bu=HS'), [409, 'bu_not_checked']);
  const ck = await get(`${api}/final-check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ checklist: ALL_CHECKED, bu: 'HS' }) });
  assert.equal(ck.status, 200, 'the HS checklist saves although one HS product has no content on lg.com');
  assert.equal((await ck.json()).check.buChecks.HS.n, 1);
  const res = await get(`${api}/file?bu=HS`);
  assert.equal(res.status, 200);
  const hs = Buffer.from(await res.arrayBuffer());
  assert.deepEqual(await diff(src, hs), ['Template!C8'], 'only the approved HS row is filled — the no-content row stays as uploaded');
  // 정할 제품이 없는 BU(ES)는 BU 받기 · BU 체크리스트의 대상이 아니다
  assert.deepEqual(await code('?bu=ES'), [400, 'unknown_bu']);
  assert.equal((await jobs.finalCheck(j, ALL_CHECKED, 'Somchai', { bu: 'ES' })).code, 'unknown_bu');
  // 전체 받기와 같은 기준: 남은 수(맨 위 left)가 0 이 되는 때 = 전체 받기가 열리는 때
  assert.deepEqual([dl().left, await code('')], [3, [409, 'pdp_export_blocked']]);
  await approve(j, [6, 7, 11]);
  assert.deepEqual([dl().ok, dl().left, jobs.jobView(j).dlLock], [4, 0, null]);
  const all = await get(`${api}/file`);
  assert.equal(all.status, 200);
  assert.deepEqual(await diff(src, Buffer.from(await all.arrayBuffer())), ['Template!C11', 'Template!C6', 'Template!C7', 'Template!C8']);
  // 내용 문제로 실패한 행(fail-kind.js content — 예: 엑셀 한 칸 한도를 넘음)은 그대로 남은 것이다 — 전체 받기도 막는다
  Object.assign(j.items.find((x) => x.row === 9), { empty: false, error: 'The PDP is too long for one Excel cell', flags: [] });
  assert.deepEqual([dl().bus.find((x) => x.bu === 'HS').left, jobs.jobView(j).dlLock], [1, 'pdp_export_blocked']);
  assert.deepEqual(await code('?bu=HS'), [409, 'bu_not_done']);
});

// 판정 기준 (2026-12-10 장혁 확인): 받기를 여는 것은 작업 id · 만든 시각이 아니라 「Check 흐름으로 만든 작업인지」(j.check) 다.
//   허브 모달(embed=1&check=1)로 만든 Check 작업 (운영 0ac18fe69c317c7b · f3c617275f4fa4a7 같은) — 전부 승인 + 체크리스트면 전체 · BU별 200, 저장했다 다시 읽어도 같다.
//   같은 작업이라도 check 가 없으면 (/bulk/ 직접 진입으로 만든 옛 흐름) 409 review_required
test('a Check job (made from the hub with check=1) downloads once everything is approved — full and every BU — even after a reload; a reopened BU is 409 again; the same job without check is 409', async (t) => {
  const { j } = await fixture(t), base = await serve(t), api = `${base}/api/v1/bulk/jobs/${j.id}`;
  j.check = { skipModels: 0, skipRows: 0 };   // 허브 Check 로 만든 작업의 모양
  const code = async (q) => { const r = await get(`${api}/file${q}`); const b = r.status === 200 ? Buffer.from(await r.arrayBuffer()) : await r.json(); return [r.status, r.status === 200 ? '' : b.code || '']; };
  await approve(j, ROWS);
  for (const bu of ['MS', 'HS', 'ES']) await checklist(j, bu);
  assert.deepEqual(await code(''), [200, '']);
  for (const bu of ['MS', 'HS', 'ES']) assert.deepEqual(await code(`?bu=${bu}`), [200, ''], bu);
  assert.ok(jobs.jobView(j).file, 'the job screen gets the file link');
  // 서버를 다시 띄운 것처럼: 저장한 작업을 디스크에서 다시 읽는다 — check 가 남아 있어 그대로 열린다
  await jobs.persistNow(j);
  const again = JSON.parse(fs.readFileSync(path.join(jobs.DIR, 'jobs', j.id + '.json'), 'utf8'));
  assert.deepEqual(again.check && typeof again.check, 'object');
  jobs.getJob.mock.mockImplementation(async (x) => (x === j.id ? again : null));
  assert.deepEqual(await code(''), [200, '']);
  assert.deepEqual(await code('?bu=HS'), [200, '']);
  // HS 하나가 수정 요청으로 다시 열리면 HS · 전체는 409, 끝난 MS 는 그대로 200
  assert.equal((await jobs.checkAction(again, [8], 'changes', 'Somchai', false, null, { comment: 'Use the 2026 energy label' })).ok, true);
  assert.deepEqual(await code('?bu=HS'), [409, 'bu_not_done']);
  assert.deepEqual((await code(''))[0], 409);
  assert.deepEqual(await code('?bu=MS'), [200, '']);
  // check 가 없는 같은 작업 (옛 흐름): 승인이 다 있어도 409
  const plain = { ...again, check: null };
  jobs.getJob.mock.mockImplementation(async (x) => (x === j.id ? plain : null));
  assert.deepEqual(await code(''), [409, 'review_required']);
});
