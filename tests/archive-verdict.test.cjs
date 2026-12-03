// PDP Clinic 사람 판정 (2026-12-03, archive.js setVerdict · POST /api/v1/archive/verdict)
//   저장(누가 · 언제 · 어느 쪽) · 진단보다 우선 · Good 이면 Needs fix / Review 에서 빠짐 · Needs fix 면 Fix with CLIA 대상 ·
//   다음 업로드에서 설명이 바뀌면 지우고 다시 진단 (그대로면 남음) · 되돌리기. 합성 엑셀만 (이미지 재기 끔).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-verdict-'));
process.env.ARCHIVE_DIR = ROOT;
process.env.ARCHIVE_IMG_CHECK = '0';
process.env.ARCHIVE_IMG_SHARP = '0';
process.on('exit', () => fs.rmSync(ROOT, { recursive: true, force: true }));
const store = require('../crawl-store');
const crawler = require('../crawler-routes');
const archive = require('../archive');
const fx = require('./fixtures/market-xlsx.cjs');

const fetchReal = global.fetch;
const LONG = 'LG OLED evo brings self-lit pixels that switch off completely for perfect black and infinite contrast. The AI Processor tunes picture and sound to what you watch, and webOS puts streaming one click away.';
const IMGS = (n, o) => Array.from({ length: n }, (_, i) => fx.SHOPEE_IMG(`vd${o}x${i}`)).join('\n');
const A = 7810000001, B = 7810000002, C = 7810000003;
const rows = (cText = `${LONG}\n${IMGS(9, 'c')}`) => [
  [A, 'LG A สินค้า', LONG, 'MA1', 'Live'],                 // 이미지 0장 → Needs fix
  [B, 'LG B สินค้า', `${LONG}\n${IMGS(5, 'b')}`, 'MB1', 'Live'],   // 5장 → Review
  [C, 'LG C สินค้า', cText, 'MC1', 'Live']];                 // 9장 · 긴 글 → Good

test('verdict: saved with who and when, wins over diagnosis, Fix with CLIA target, reset when the description changes, undo', async (t) => {
  t.mock.method(store, 'enabled', () => false);
  t.mock.method(store, 'whenPulled', async () => true);
  t.mock.method(global, 'fetch', async (u, o) => { if (/^http:\/\/127\.0\.0\.1/.test(String(u))) return fetchReal(u, o); throw new Error('no network: ' + u); });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-verdict-out-')); const old = crawler.OUT_DIR; crawler.OUT_DIR = out;
  t.after(() => { crawler.OUT_DIR = old; fs.rmSync(out, { recursive: true, force: true }); });
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { if (req.get('x-test-user')) req.user = { kind: 'user', id: req.get('x-test-user'), name: 'Kim ' + req.get('x-test-user') }; next(); });
  app.use(archive.router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => { server.close(r); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const up = async (name, buf) => (await fetchReal(`${base}/api/v1/archive/upload?name=${name}&country=th&market=shopee`, { method: 'POST', body: buf })).json();
  const vd = async (pid, v, user = 'u1') => { const r = await fetchReal(`${base}/api/v1/archive/verdict`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-user': user }, body: JSON.stringify({ market: 'shopee', country: 'th', pid: String(pid), v }) }); return { http: r.status, ...(await r.json()) }; };
  const groups = async () => (await (await fetchReal(`${base}/api/v1/archive/summary?market=shopee&country=th`)).json()).groups;
  const list = async (g, user = 'u1') => (await (await fetchReal(`${base}/api/v1/archive/list?market=shopee&country=th&group=${g}`, { headers: { 'x-test-user': user } })).json()).items;
  const fixIds = async () => (await (await fetchReal(`${base}/api/v1/archive/list?market=shopee&country=th&group=fix&ids=1`)).json()).ids.sort();
  const item = (pid) => archive.getJson(`archive/items/shopee/th/${pid}.json`);

  assert.equal((await up('mass_update_sales_info_20261201100000.xlsx', await fx.shopeeRows(rows()))).status, 'recorded');
  assert.deepEqual(await groups(), { fix: 1, review: 1, good: 1, downloaded: 0 });

  // A → Good: Needs fix 에서 빠지고 Good 에 (진단보다 우선) · 누가 · 언제
  const t0 = Date.now();
  const a = await vd(A, 'good');
  assert.deepEqual([a.http, a.verdict, a.group, a.vdBy, a.vdName], [200, 'good', 'good', 'u1', 'Kim u1']);
  assert.ok(a.vdAt >= t0);
  assert.deepEqual(await groups(), { fix: 0, review: 1, good: 2, downloaded: 0 });
  const g = (await list('good')).find((x) => x.pid === String(A));
  assert.deepEqual([g.vd, g.vdMine, g.lvl, g.pn], ['good', true, 'fix', 1]);   // 진단 자체는 그대로 (문제 1개) — 묶음만 사람 판정
  assert.equal((await list('good', 'u2')).find((x) => x.pid === String(A)).vdMine, false);   // 다른 사람이 정함
  // C(진단 Good) → Needs fix: Fix with CLIA 대상에 들어간다
  assert.equal((await vd(C, 'fix')).group, 'fix');
  assert.deepEqual(await fixIds(), [String(C)]);
  // B(Review) → Good
  assert.equal((await vd(B, 'good', 'u2')).group, 'good');
  assert.deepEqual(await groups(), { fix: 1, review: 0, good: 2, downloaded: 0 });
  // 되돌리기: B 는 다시 진단대로 Review
  const u = await vd(B, null, 'u2');
  assert.deepEqual([u.verdict, u.group], [null, 'review']);
  assert.deepEqual((await item(B)).verdicts.map((x) => [x.v, x.by.id, x.why || '']), [['good', 'u2', ''], [null, 'u2', 'undo']]);
  // 잘못된 값 · 없는 상품
  assert.equal((await vd(A, 'maybe')).http, 400);
  assert.equal((await vd(7899999999, 'good')).http, 404);

  // 다음 업로드: C 설명이 바뀜 → C 판정 지움 (다시 진단 = Good) · A 는 설명 그대로 → 판정 남음
  const r2 = await up('mass_update_sales_info_20261202100000.xlsx', await fx.shopeeRows(rows(`${LONG} New copy.\n${IMGS(9, 'c2')}`)));
  assert.deepEqual([r2.status, r2.changed, r2.same], ['recorded', 1, 2]);
  assert.deepEqual(await groups(), { fix: 0, review: 1, good: 2, downloaded: 0 });
  assert.equal((await item(C)).verdict, undefined);
  assert.deepEqual((await item(C)).verdicts.map((x) => [x.v, x.why || '']), [['fix', ''], [null, 'text changed']]);
  assert.equal((await item(A)).verdict.v, 'good');
  assert.deepEqual(await fixIds(), []);
  // A 를 되돌리면 다시 Needs fix (진단대로)
  assert.equal((await vd(A, null)).group, 'fix');
  assert.deepEqual(await fixIds(), [String(A)]);
  // 계정 기능이 꺼져 있음 (req.user 없음): 누가 정했는지 모름 → vdBy 없음 · vdMine false (화면은 'Set manually')
  const anon = await fetchReal(`${base}/api/v1/archive/verdict`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ market: 'shopee', country: 'th', pid: String(A), v: 'good' }) });
  assert.deepEqual([anon.status, (await anon.json()).vdBy ?? null], [200, null]);
  const ga = (await (await fetchReal(`${base}/api/v1/archive/list?market=shopee&country=th&group=good`)).json()).items.find((x) => x.pid === String(A));
  assert.deepEqual([ga.vd, ga.vdBy, ga.vdMine], ['good', undefined, false]);
  assert.equal((await list('good', 'u1')).find((x) => x.pid === String(A)).vdMine, false);   // 로그인한 사람에게도 '나'가 아님
});
