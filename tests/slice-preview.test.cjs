// slice-preview: 그리드 칸용 320 WebP · 일꾼 차례 (화면이 기다리는 것이 미리 만들기보다 먼저)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { execFileSync } = require('node:child_process');
const express = require('express');
const store = require('../crawl-store');
const preview = require('../slice-preview');

function setup(t, n) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slice-preview-'));
  const old = { src: preview.paths.src, p: preview.KINDS.p.dir, t: preview.KINDS.t.dir, m: preview.KINDS.m.dir };
  preview.paths.src = path.join(dir, 'src'); preview.KINDS.p.dir = path.join(dir, 'p'); preview.KINDS.t.dir = path.join(dir, 't'); preview.KINDS.m.dir = path.join(dir, 'm');
  t.mock.method(store, 'getBuffer', async () => null);
  t.mock.method(store, 'putBuffer', async () => {});
  t.after(() => { Object.assign(preview.paths, { src: old.src }); preview.KINDS.p.dir = old.p; preview.KINDS.t.dir = old.t; preview.KINDS.m.dir = old.m; preview._stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  // 1000px 폭 슬라이스 원본 (크게 — 일꾼이 잠깐씩 바쁘게)
  const hash = 'ab'.repeat(10);
  fs.mkdirSync(path.join(preview.paths.src, hash), { recursive: true });
  const names = Array.from({ length: n }, (_, i) => `slice-${String(i + 1).padStart(2, '0')}.jpg`);
  execFileSync('python3', ['-c', `import sys
from PIL import Image
for f in sys.argv[1:]:
    Image.effect_noise((1000, 1400), 60).convert('RGB').save(f, 'JPEG', quality=92)`, ...names.map((f) => path.join(preview.paths.src, hash, f))]);
  return { dir, hash, names };
}

test('grid tiles get a 320px WebP; cards keep the 400px JPEG', async (t) => {
  const { hash, names } = setup(t, 1);
  const app = express(); app.use(preview.router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const tr = await fetch(`${base}/media/slices-t/${hash}/${names[0]}`);
  assert.equal(tr.status, 200);
  assert.equal(tr.headers.get('content-type'), 'image/webp');
  assert.match(tr.headers.get('cache-control'), /immutable/);
  const pr = await fetch(`${base}/media/slices-p/${hash}/${names[0]}`);
  assert.equal(pr.headers.get('content-type'), 'image/jpeg');
  const size = (b) => execFileSync('python3', ['-c', 'import sys,io\nfrom PIL import Image\nim=Image.open(io.BytesIO(sys.stdin.buffer.read()));print(im.format, im.width)'], { input: b }).toString().trim();
  assert.equal(size(Buffer.from(await tr.arrayBuffer())), 'WEBP 320');
  assert.equal(size(Buffer.from(await pr.arrayBuffer())), 'JPEG 400');
  assert.equal((await fetch(`${base}/media/slices-t/nothex/${names[0]}`)).status, 400);
});

test('a preview the screen asks for jumps ahead of background preparation', async (t) => {
  const { hash, names } = setup(t, 12);
  const order = [];
  // 미리 만들기 10장(차례 2) 다음에 화면이 한 장(차례 0)을 청한다 — 그 한 장은 일꾼이 지금 하는 것 다음에 바로
  const bg = names.slice(0, 10).map((f) => preview.make(hash, f, 'p', 2).then(() => order.push('bg:' + f)));
  const fg = preview.make(hash, names[11], 'p', 0).then(() => order.push('screen'));
  await Promise.all([...bg, fg]);
  assert.ok(order.indexOf('screen') <= 3, order.join(' '));
});

test('asking again with a higher priority moves a queued preview forward', async (t) => {
  const { hash, names } = setup(t, 12);
  const order = [];
  const bg = names.slice(0, 11).map((f) => preview.make(hash, f, 't', 2).then(() => order.push(f)));
  await new Promise((r) => setImmediate(r));
  const last = names[10];
  await preview.make(hash, last, 't', 0);   // 같은 그림 — 새로 만들지 않고 줄에서 앞으로
  await Promise.all(bg);
  assert.ok(order.indexOf(last) <= 3, order.join(' '));
  assert.equal(fs.readdirSync(path.join(preview.KINDS.t.dir, hash)).filter((f) => f.endsWith('.webp')).length, 11);
});

test('ensure makes every row\'s grid tiles before the remaining card previews', async (t) => {
  const { hash, names } = setup(t, 12);
  const url = (f) => `https://clia.lge-d2c.com/media/slices/${hash}/${f}`;
  await preview.ensure(names.map(url));
  assert.equal(fs.readdirSync(path.join(preview.KINDS.t.dir, hash)).length, 3);
  // 하나씩 보기 카드는 2026-12-02부터 1000 WebP (2배 화면에서 400 JPEG 은 뭉개짐) — 400 JPEG 은 요청 때만
  assert.equal(fs.readdirSync(path.join(preview.KINDS.m.dir, hash)).length, 12);
  assert.ok(!fs.existsSync(path.join(preview.KINDS.p.dir, hash)));
});

test('the card copy is a 1000px WebP (no upscaling of narrower originals)', async (t) => {
  const { hash, names } = setup(t, 1);
  const out = await preview.make(hash, names[0], 'm');
  assert.match(out, /\.webp$/);
  const head = fs.readFileSync(out).subarray(0, 16).toString('latin1');
  assert.ok(head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP');
  const { execFileSync } = require('node:child_process');
  const size = execFileSync('python3', ['-c', 'import sys; from PIL import Image; print(*Image.open(sys.argv[1]).size)', out]).toString().trim().split(' ').map(Number);
  const src = execFileSync('python3', ['-c', 'import sys; from PIL import Image; print(*Image.open(sys.argv[1]).size)', path.join(preview.paths.src, hash, names[0])]).toString().trim().split(' ').map(Number);
  assert.equal(size[0], Math.min(1000, src[0]));
});

// Compare with LG.com (2026-12-09 장혁 「10초 동안 회색」): 긴 lg.com 캡처를 위에서부터 높이 1000 씩 자른 WebP — 위 조각만 받아도 첫 화면이 보이게
test('a long lg.com capture is served as 1000px-tall WebP pieces from the top', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fullshot-t-'));
  const old = { f: preview.paths.fullshot, t: preview.paths.fullshotT };
  preview.paths.fullshot = path.join(dir, 'fullshot'); preview.paths.fullshotT = path.join(dir, 'fullshot-t');
  t.mock.method(store, 'getBuffer', async () => null);
  t.after(() => { Object.assign(preview.paths, { fullshot: old.f, fullshotT: old.t }); preview._stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const key = 'cd'.repeat(10);
  fs.mkdirSync(preview.paths.fullshot, { recursive: true });
  const src = path.join(preview.paths.fullshot, `${key}.jpg`);
  execFileSync('python3', ['-c', `import sys
from PIL import Image
Image.effect_noise((960, 2500), 60).convert('RGB').save(sys.argv[1], 'JPEG', quality=90)`, src]);
  const v = fs.statSync(src).size;
  const app = express(); app.use(preview.router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const size = (b) => execFileSync('python3', ['-c', 'import sys,io\nfrom PIL import Image\nim=Image.open(io.BytesIO(sys.stdin.buffer.read()));print(im.format, im.width, im.height)'], { input: b }).toString().trim();
  const got = [];
  for (const i of [0, 1, 2]) {
    const r = await fetch(`${base}/media/fullshot-t/${key}/${v}/${i}.webp`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/webp');
    assert.match(r.headers.get('cache-control'), /immutable/);
    got.push(size(Buffer.from(await r.arrayBuffer())));
  }
  assert.deepEqual(got, ['WEBP 960 1000', 'WEBP 960 1000', 'WEBP 960 500']);
  assert.equal((await fetch(`${base}/media/fullshot-t/${key}/${v}/3.webp`)).status, 404, 'past the bottom');
  assert.equal((await fetch(`${base}/media/fullshot-t/${'ee'.repeat(10)}/1/0.webp`)).status, 404, 'no capture');
  assert.equal((await fetch(`${base}/media/fullshot-t/nothex/${v}/0.webp`)).status, 400);
});
