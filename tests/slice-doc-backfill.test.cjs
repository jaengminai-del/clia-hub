// 그려 둔 슬라이스 묶음에 찍은 문서(doc.json)만 채우기 (2026-12-10, slice-doc-backfill.js)
//   같은 해시 · 같은 장 수 · 장마다 같은 높이일 때만 doc.json 하나를 쓴다. 이미지는 만들지 않는다. dry 는 쓰지 않는다. 관리자만.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');
const express = require('express');

process.env.ACCOUNTS = 'on';
process.env.AUTH_MODE = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-slicedoc-auth-'));
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|RESEND_API_KEY$|CLIA_MAIL_FROM$)/.test(k)) delete process.env[k];
const B = require('../slice-doc-backfill');
const { sliceKey } = require('../slice-pick');
const sha20 = (k) => crypto.createHash('sha1').update(k).digest('hex').slice(0, 20);
const GAL = ['main.jpg'];
const hashOf = (html, check) => sha20(sliceKey({ html, medium: 'shopee_lazada', ...(check ? { review: true, reviewGallery: GAL } : {}) }).key);

test('sliceKey keeps the old hash rule (moved out of server.js unchanged)', () => {
  const html = '<p data-video-src="x.mp4">a</p>';
  const old = sha20(`v3|shopee_lazada|<p>a</p>|pdp-authoritative-v4|${JSON.stringify(['a.jpg', 'b.jpg'])}`);
  assert.equal(sha20(sliceKey({ html, review: true, reviewGallery: ['b.jpg', 'a.jpg', 'a.jpg', 3] }).key), old);
  assert.equal(sha20(sliceKey({ html: '<p>a</p>', rev: 'r1' }).key), sha20('v3|shopee_lazada|<p>a</p>|r1'));
  assert.equal(sha20(sliceKey({ html: '<p>a</p>', medium: 'ebay' }).key), sha20('v1|ebay|<p>a</p>'));
});

// 가짜 작업: 행마다 한 가지 경우
function fixture(check = true) {
  const H = (n) => `<div>${n}</div>`;
  const cutsOf = { [H(2)]: [0, 900, 1500], [H(3)]: [0, 700], [H(5)]: [0, 500, 1000], [H(6)]: [0, 400, 1000] };
  const man = (hs) => ({ images: hs.map((h, i) => ({ file: `slice-0${i + 1}.jpg`, css_height: h })) });
  const fixedSrc = hashOf(H(3), check), fixedHash = 'f'.repeat(20);
  const items = [
    { row: 2, model: 'FILL', url: 'u2', slug: 's2', hash: hashOf(H(2), check) },
    { row: 3, model: 'FIXED', url: 'u3', slug: 's3', hash: fixedHash },
    { row: 4, model: 'CHANGED', url: 'u4', slug: 's4', hash: hashOf('<div>old</div>', check) },
    { row: 5, model: 'COUNT', url: 'u5', slug: 's5', hash: hashOf(H(5), check) },
    { row: 6, model: 'LAYOUT', url: 'u6', slug: 's6', hash: hashOf(H(6), check) },
    { row: 7, model: 'HASDOC', url: 'u7', slug: 's7', hash: 'a'.repeat(20) },
    { row: 8, model: 'BUNDLE', bundle: [{ slug: 'x' }, { slug: 'y' }], hash: 'b'.repeat(20) },
    { row: 9, model: 'NOSLICES', url: 'u9', slug: 's9', hash: '' },
    { row: 10, model: 'GONE', url: 'u10', slug: 's10', hash: 'c'.repeat(20) },
  ];
  const manifests = {
    [items[0].hash]: man([900, 600]), [fixedHash]: man([700]), [items[2].hash]: man([1]),
    [items[3].hash]: man([500, 300, 200]), [items[4].hash]: man([400, 610]), ['a'.repeat(20)]: man([1]), ['b'.repeat(20)]: man([1]),
  };
  const writes = [], calls = { render: [] };
  const deps = {
    pdpHtml: async (ch, url, opt) => { assert.equal(opt.check, check); return { g: { html: H(url.slice(1)) } }; },
    reviewGallery: () => GAL, sliceKey,
    readFixed: async (h) => (h === fixedSrc ? fixedHash : null),
    readManifest: async (h) => manifests[h] || null,
    hasDoc: async (h) => h === 'a'.repeat(20),
    renderDoc: async (body) => { calls.render.push(body); assert.equal(body.docOnly, true); return { doc: { v: 1, html: body.html, cuts: cutsOf[body.html] } }; },
    writeDoc: async (h, doc) => { writes.push({ h, doc }); },
  };
  return { j: { id: '0123456789abcdef', channel: 'shopee', check, items }, deps, writes, calls, items };
}

test('dry run reports what would be filled and why the rest is skipped, and writes nothing', async () => {
  const { j, deps, writes, calls } = fixture();
  const r = await B.run(j, deps, { dry: true });
  assert.equal(r.dry, true);
  assert.equal(r.total, 9);
  assert.equal(r.fill, 2);
  assert.equal(r.skip, 7);
  assert.deepEqual(r.reasons, { hash_differs: 1, count_differs: 1, layout_differs: 1, has_doc: 1, bundle: 1, no_slices: 1, no_bundle: 1 });
  assert.deepEqual(r.rows.map((x) => [x.row, x.result, x.reason || x.via]), [
    [2, 'would_fill', 'same'], [3, 'would_fill', 'fixed'], [4, 'skip', 'hash_differs'], [5, 'skip', 'count_differs'],
    [6, 'skip', 'layout_differs'], [7, 'skip', 'has_doc'], [8, 'skip', 'bundle'], [9, 'skip', 'no_slices'], [10, 'skip', 'no_bundle'],
  ]);
  assert.equal(writes.length, 0);
  // 레이아웃은 해시가 맞는 행만 잰다 (Check 는 리뷰 필터 + 갤러리)
  assert.equal(calls.render.length, 4);
  assert.ok(calls.render.every((b) => b.review === true && b.reviewGallery.join() === GAL.join()));
});

test('a real run writes only doc.json, only for bundles whose hash and slices match', async () => {
  const { j, deps, writes, items } = fixture();
  const r = await B.run(j, deps, { dry: false });
  assert.equal(r.fill, 2);
  assert.deepEqual(r.rows.filter((x) => x.result === 'filled').map((x) => x.row), [2, 3]);
  assert.deepEqual(writes.map((w) => w.h).sort(), [items[0].hash, items[1].hash].sort());
  assert.deepEqual(writes.find((w) => w.h === items[0].hash).doc.cuts, [0, 900, 1500]);
  assert.equal(items[0].hash, hashOf('<div>2</div>', true), 'row records are not changed');
});

test('a non-Check job hashes without the review filter', async () => {
  const { j, deps, calls } = fixture(false);
  const r = await B.run(j, deps, { dry: true });
  assert.equal(r.fill, 2);
  assert.ok(calls.render.every((b) => b.review === false));
});

test('sameCuts: slice count and each slice height must match the bundle', () => {
  const man = { images: [{ css_height: 900 }, { css_height: 600.25 }] };
  assert.equal(B.sameCuts({ cuts: [0, 900, 1500.5] }, man), '');
  assert.equal(B.sameCuts({ cuts: [0, 900] }, man), 'count_differs');
  assert.equal(B.sameCuts({ cuts: [0, 899, 1500] }, man), 'layout_differs');
});

test('admin API: admin only, dry by default, runs in the background and reports', async (t) => {
  const store = require('../auth/store');
  const guard = require('../auth/guard');
  const cstore = require('../crawl-store');
  store._reset();
  t.mock.method(cstore, 'putBuffer', async () => {});
  t.mock.method(cstore, 'getBuffer', async () => null);
  await store.load();
  const env = process.env.AUTH_ADMIN_EMAILS;
  process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com';
  t.after(() => { if (env === undefined) delete process.env.AUTH_ADMIN_EMAILS; else process.env.AUTH_ADMIN_EMAILS = env; });
  const boss = (await store.signup({ email: 'boss@lge.com', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ', lang: 'ko' })).account;
  const other = (await store.signup({ email: 'other@lge.com', firstName: 'Ot', lastName: 'Her', password: 'correct horse 1', corporation: 'th', team: 'TH' })).account;
  const { j, deps, writes } = fixture();
  const a = express();
  a.use(express.json()); a.use(guard.middleware); a.use(require('../auth/routes').router);
  a.use(B.router(() => deps, async (id) => (id === j.id ? j : null)));
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, p, body, sid) => {
    const r = await fetch(base + p, { method, headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(sid ? { Cookie: `${guard.COOKIE}=${sid}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const bs = store.newSession(boss.id), os2 = store.newSession(other.id);
  assert.equal((await call('POST', '/api/v1/admin/slice-docs', { job: j.id })).status, 401);
  assert.equal((await call('POST', '/api/v1/admin/slice-docs', { job: j.id }, os2)).status, 403);
  assert.equal((await call('POST', '/api/v1/admin/slice-docs', { job: '../x' }, bs)).status, 400);
  assert.equal((await call('POST', '/api/v1/admin/slice-docs', { job: 'f'.repeat(16) }, bs)).status, 404);
  assert.equal((await call('GET', `/api/v1/admin/slice-docs/${j.id}`, null, os2)).status, 403);
  const st = await call('POST', '/api/v1/admin/slice-docs', { job: j.id }, bs);
  assert.equal(st.status, 202);
  assert.equal(st.json.dry, true);
  let done;
  for (let i = 0; i < 50 && !(done && done.state === 'done'); i++) { await new Promise((r) => setTimeout(r, 20)); done = (await call('GET', `/api/v1/admin/slice-docs/${j.id}`, null, bs)).json; }
  assert.equal(done.state, 'done');
  assert.equal(done.result.fill, 2);
  assert.equal(writes.length, 0, 'dry by default');
  const real = await call('POST', '/api/v1/admin/slice-docs', { job: j.id, dry: false }, bs);
  assert.equal(real.json.dry, false);
  for (let i = 0; i < 50 && writes.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(writes.length, 2);
});
