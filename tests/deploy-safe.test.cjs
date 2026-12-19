// 재배포해도 캡처 · 파일 첨부가 멈추거나 오류 나지 않게 (2026-12-19 장혁님 「서버 머지와 상관없이 캡쳐 혹은 파일 첨부 멈추거나 오류 나지 않도록 해」)
//   ① drain: 받고 있는 요청 · 버킷 업로드까지 마친 뒤 끝난다
//   ② 크롤: 이전 서버가 마무리 중이면 새 서버가 기다렸다가 그 결과를 주고, 작업 번호는 그대로 이어진다 · since 면 다시 크롤하지 않는다
//   ③ clia-net.js: 배포 중 끊김 · Railway 502 · warming_up 만 다시 보내고, 앱의 답은 그대로
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const http = require('node:http');
const express = require('express');

for (const k of ['BUCKET', 'CLIA_BUCKET', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY', 'CRAWLER_API_TOKEN']) delete process.env[k];
const drain = require('../drain');
const cr = require('../crawler-routes');
const ROOT = path.join(__dirname, '..');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function serve(app) {
  return new Promise((ok) => { const s = http.createServer(app).listen(0, '127.0.0.1', () => ok(s)); });
}
const servers = [];
after(() => { for (const s of servers) s.close(); });

test('drain waits for in-flight uploads and tracked bucket pushes', async () => {
  const app = express();
  app.use(drain.middleware);
  let release;
  app.post('/up', (req, res) => { release = () => res.json({ ok: true }); });
  app.get('/poll', (req, res) => res.json({ ok: true }));
  const s = await serve(app); servers.push(s);
  const base = `http://127.0.0.1:${s.address().port}`;
  const b0 = drain.busy();
  const p = fetch(base + '/up', { method: 'POST', body: 'x' });
  for (let i = 0; i < 50 && !release; i++) await sleep(10);
  assert.equal(drain.busy(), b0 + 1, 'upload in flight counts');
  await fetch(base + '/poll');
  assert.equal(drain.busy(), b0 + 1, 'GET polls do not hold the server');
  release(); await (await p).json();
  assert.equal(drain.busy(), b0);
  let done;
  const t = drain.track(new Promise((r) => { done = r; }));
  assert.equal(drain.busy(), b0 + 1, 'bucket push counts');
  done(); await t; await sleep(0);
  assert.equal(drain.busy(), b0);
});

test('crawl started while the old server drains waits, then hands back its result under the same job id', async () => {
  const url = 'https://www.lg.com/zz/test-deploy-safe/abc123/';
  const out = path.join(cr.OUT_DIR, cr.slugify(cr.cleanUrl(url)));
  fs.rmSync(out, { recursive: true, force: true });
  const orig = { peerDraining: drain.peerDraining, waitPeer: drain.waitPeer };
  let finish;
  drain.peerDraining = async () => true;
  drain.waitPeer = () => new Promise((r) => { finish = r; });
  try {
    const app = express(); app.use(express.json()); app.use(cr);
    const s = await serve(app); servers.push(s);
    const base = `http://127.0.0.1:${s.address().port}`;
    const post = (body) => fetch(base + '/api/v1/crawl', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
    const a = await post({ url });
    assert.equal(a.status, 'queued');
    const b = await post({ url });
    assert.equal(b.job_id, a.job_id, 'a second click joins the waiting crawl');
    const snap1 = await fetch(base + '/api/v1/jobs/' + a.job_id).then((r) => r.json());
    assert.equal(snap1.status, 'processing');
    assert.ok(drain.busy() >= 1, 'a waiting crawl keeps the server from exiting');
    // 이전 서버가 이 제품을 마치고 버킷에 올렸다 → 다시 받기
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'mirror.json'), JSON.stringify({ title: 'from old server' }));
    drain.peerDraining = async () => false;
    finish();
    await sleep(20);
    const snap2 = await fetch(base + '/api/v1/jobs/' + a.job_id).then((r) => r.json());
    assert.equal(snap2.status, 'completed');
    assert.equal(snap2.job_id, a.job_id);
    assert.equal(snap2.result.title, 'from old server');

    // 화면이 잃은 '다시 크롤'을 since 로 다시 보냄: 그 뒤에 끝난 결과가 있으면 다시 크롤하지 않는다
    const c = await post({ url, force_refresh: true, since: Date.now() / 1000 - 60 });
    assert.equal(c.status, 'completed');
    assert.equal(c.cached, true);
  } finally {
    Object.assign(drain, orig);
    fs.rmSync(out, { recursive: true, force: true });
  }
});

// clia-net.js 를 가짜 브라우저에서
function loadNet(responses) {
  const calls = [];
  const win = {
    fetch: async (u, init) => {
      calls.push(u);
      const r = responses.shift();
      if (r instanceof Error) throw r;
      return r;
    },
  };
  const ctx = { window: win, location: { href: 'https://clia.example/clia/', origin: 'https://clia.example' }, URL, URLSearchParams, Blob, FormData, ArrayBuffer,
    console: { info() {}, log() {}, warn() {} }, setTimeout: (f) => setTimeout(f, 0), Promise };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'shared/clia-net.js'), 'utf8'), ctx);
  return { fetch: win.fetch, calls, net: win.CliaNet };
}
const resp = (status, body, type = 'application/json') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } });

test('clia-net resends through a deploy: network drop, Railway 502 page, warming_up', async () => {
  const { fetch: f, calls } = loadNet([new TypeError('Failed to fetch'), resp(502, '<html>Application failed to respond</html>', 'text/html'),
    resp(503, { code: 'warming_up' }), resp(200, { ok: 1 })]);
  const r = await f('/api/v1/bulk/upload', { method: 'POST', body: 'file' });
  assert.equal(r.status, 200);
  assert.equal(calls.length, 4);
});

test('clia-net returns app answers as they are and leaves other sites alone', async () => {
  let n = loadNet([resp(502, { error: 'bucket delete failed' })]);
  assert.equal((await n.fetch('/api/v1/products/x', { method: 'DELETE' })).status, 502, 'app JSON 502 is an answer');
  assert.equal(n.calls.length, 1);
  n = loadNet([resp(404, { detail: 'job not found' })]);
  assert.equal((await n.fetch('/api/v1/jobs/x')).status, 404);
  n = loadNet([new TypeError('Failed to fetch')]);
  await assert.rejects(n.fetch('https://other.example/x'), /Failed/);
  assert.equal(n.calls.length, 1, 'other sites are not retried');
  const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
  n = loadNet([abort]);
  await assert.rejects(n.fetch('/api/x'), /aborted/);
  assert.equal(n.calls.length, 1, 'a cancelled request is not resent');
  assert.equal(n.net.isRestart(502, 'text/html'), true);
  assert.equal(n.net.isRestart(503, 'application/json', 'no_mail'), false);
});

test('every CLIA page that calls the API loads clia-net.js before its own scripts', () => {
  const pages = ['clia/index.html', 'bulk/index.html', 'archive/index.html', 'review/index.html', 'admin/products/index.html', 'admin/competitors/index.html',
    'admin/accounts/index.html', 'shopee-lazada-pdp/index.html', 'ebay-listing/index.html', 'amazon-aplus/index-test3.html'];
  for (const p of pages) {
    const s = fs.readFileSync(path.join(ROOT, p), 'utf8');
    const i = s.indexOf('<script src="/shared/clia-net.js">');
    assert.ok(i > 0, p);
    assert.equal(s.slice(0, i).includes('<script'), false, `${p}: clia-net.js must be the first script`);
  }
});
