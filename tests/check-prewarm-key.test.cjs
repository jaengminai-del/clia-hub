// Check 미리 그리기(prewarmCheck)가 벌크 Check(contentFor check)와 같은 슬라이스 열쇠에 닿는지 (2026-12-15)
//   같은 열쇠 = 같은 묶음이어야 Check 가 cacheOnly 로 바로 받는다. 열쇠가 다르면 미리 그려도 소용이 없다 (예전 review.js 미리 준비가 그랬다)
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const Module = require('node:module');

// 이 시험에 필요 없는 npm 모듈이 설치되어 있지 않아도 불러오기만 되게
const realLoad = Module._load;
Module._load = function (req, parent, isMain) {
  try { return realLoad.apply(this, arguments); }
  catch (e) {
    if (e.code !== 'MODULE_NOT_FOUND' || req.startsWith('.') || req.startsWith('/')) throw e;
    const p = new Proxy(function () {}, { get: (t, k) => (k === '__esModule' ? false : k === Symbol.toPrimitive ? () => '' : p), apply: () => p, construct: () => p });
    return p;
  }
};

test('prewarmCheck 와 Check 가 같은 slice-html 열쇠를 쓴다', async () => {
  const seen = [];
  const html = '<div class="pdp"><p>hello</p></div>';
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => {
      const body = b ? JSON.parse(b) : {};
      seen.push({ path: req.url, body });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/ebay-generate') return res.end(JSON.stringify({ html }));
      if (req.url === '/api/v1/slice-html') {
        if (body.cacheOnly) { res.statusCode = 404; return res.end(JSON.stringify({ miss: true })); }
        return res.end(JSON.stringify({ hash: 'h1', html: '<img>', count: 1, urls: ['u'], broken: [] }));
      }
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  process.env.BULK_API_BASE = `http://127.0.0.1:${srv.address().port}`;
  try {
    // 크롤 데이터 위치만 빈 임시 폴더로 (편집본 · 미러 없음)
    const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-prewarm-'));
    const crPath = require.resolve('../crawler-routes');
    require.cache[crPath] = { id: crPath, filename: crPath, loaded: true,
      exports: { OUT_DIR: out, slugify: (u) => String(u).replace(/^https?:\/\//, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() } };
    const bulk = require('../bulk-jobs');
    const url = 'https://www.lg.com/sg/tvs/oled-tvs/oled65c5psa/';   // SG — 요약(AI) 없이
    const pre = await bulk.prewarmCheck('shopee', url);
    assert.strictEqual(pre.hash, 'h1');
    const preGen = seen.filter((s) => s.path === '/api/ebay-generate');
    assert.strictEqual(preGen.length, 1);
    assert.strictEqual(preGen[0].body.reviewMap, true, 'Check 와 같은 HTML (reviewMap)');
    assert.strictEqual(preGen[0].body.bg, 2, '가장 낮은 차례');
    const preSlice = seen.filter((s) => s.path === '/api/v1/slice-html');
    assert.strictEqual(preSlice.length, 1);
    assert.strictEqual(preSlice[0].body.bg, 2);
    assert.ok(!preSlice[0].body.cacheOnly, '미리 그리기는 실제로 그린다');

    seen.length = 0;
    await bulk._contentFor('shopee', url, { check: true }).catch(() => {});
    const chkSlice = seen.filter((s) => s.path === '/api/v1/slice-html');
    assert.ok(chkSlice.length >= 1, 'Check 가 slice-html 을 불렀다');
    const { sliceKey } = require('../slice-pick');
    const k = (b) => sliceKey({ html: b.html, medium: b.medium, rev: b.rev, review: b.review, reviewGallery: b.reviewGallery }).key;
    for (const c of chkSlice) assert.strictEqual(k(c.body), k(preSlice[0].body), 'Check 의 열쇠 = 미리 그린 열쇠');
  } finally { srv.close(); }
});
