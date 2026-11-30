const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { execFileSync } = require('node:child_process');
const express = require('express');
const store = require('../crawl-store');
const cache = require('../image-cache');
const preview = require('../slice-preview');
const thumb = require('../img-thumb');

const lg = (name) => `https://www.lg.com/content/dam/channel/wcms/th/images/${name}.jpg`;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7)]);

async function serve(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'img-thumb-'));
  const old = { DIR: thumb.DIR, resize: thumb.resize, WAIT: thumb.WAIT };
  const app = express(); app.use(thumb.router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/v1/img-thumb`;
  t.after(async () => { Object.assign(thumb, old); await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); });
  thumb.DIR = dir;
  return { dir, ask: (u, w = 320) => fetch(`${base}?w=${w}&url=${encodeURIComponent(u)}`, { redirect: 'manual' }) };
}

test('feature images are the first photo of each section with text, like the hub cards', () => {
  const m = { sections: [
    { text: '# A', media: [{ pc_url: lg('icon'), role: 'icon' }, { pc_url: lg('a1') }, { pc_url: lg('a2') }] },
    { text: '# Video', media: [{ pc_url: lg('v'), type: 'video' }] },
    { text: '', media: [{ pc_url: lg('no-text') }] },
    { text: '# Note', order: 'disclaimer', media: [{ pc_url: lg('disc') }] },
    { text: '# Off site', media: [{ pc_url: 'https://example.test/x.jpg' }] },
    { text: '# Same', media: [{ pc_url: lg('a1') }] },
  ] };
  assert.deepEqual(thumb.featureImages(m), [lg('a1')]);
  assert.deepEqual(thumb.featureImages(null), []);
});

test('a thumbnail is made once, kept in the bucket and served for a month; the width is one of the fixed sizes', async (t) => {
  const { dir, ask } = await serve(t);
  const put = [];
  t.mock.method(store, 'getBuffer', async () => null);
  t.mock.method(store, 'putBuffer', async (key, buf, type) => { put.push({ key, type }); return true; });
  let got = 0, made = [];
  t.mock.method(cache, 'get', async () => { got++; await new Promise((r) => setTimeout(r, 20)); return { buf: JPEG, type: 'image/jpeg' }; });
  thumb.resize = async (job) => { made.push(job); fs.writeFileSync(job.dst, 'RIFF....WEBP'); };
  const rs = await Promise.all([1, 2, 3].map(() => ask(lg('one'))));
  for (const r of rs) {
    assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/webp');
    assert.match(r.headers.get('cache-control'), /max-age=2592000/);
  }
  assert.equal(got, 1); assert.equal(made.length, 1);
  assert.deepEqual({ w: made[0].w, h: made[0].h, fmt: made[0].fmt }, { w: 320, h: 320, fmt: 'webp' });
  assert.equal(put.length, 1); assert.match(put[0].key, /^media-img-thumb\/[0-9a-f]{40}-320\.webp$/); assert.equal(put[0].type, 'image/webp');
  assert.equal((await ask(lg('one'))).status, 200); assert.equal(made.length, 1);   // 다시: 로컬
  await ask(lg('one'), 9999);   // 정해진 폭이 아니면 기본 폭 (아무 크기나 만들지 않게)
  assert.equal(made.length, 1);
  await ask(lg('one'), 400);
  assert.equal(made.length, 2); assert.equal(made[1].w, 400);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.webp')).length, 2);
  assert.equal(fs.readdirSync(dir).filter((f) => !f.endsWith('.webp')).length, 0);   // 받은 원본(.src)은 지운다
});

test('the hub asks for the width the server prebuilds after a crawl', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'clia', 'index.html'), 'utf8');
  const m = /const FEAT_THUMB_W=(\d+)/.exec(html);
  assert.ok(m); assert.equal(+m[1], thumb.DEFAULT_W); assert.ok(thumb.WIDTHS.includes(thumb.DEFAULT_W));
});

test('a thumbnail kept in the bucket is used after a redeploy without fetching the original', async (t) => {
  const { ask } = await serve(t);
  t.mock.method(store, 'getBuffer', async (key) => (/^media-img-thumb\//.test(key) ? Buffer.from('RIFF....WEBP') : null));
  t.mock.method(store, 'putBuffer', async () => true);
  const get = t.mock.method(cache, 'get', async () => ({ buf: JPEG }));
  thumb.resize = async () => { throw new Error('should not resize'); };
  assert.equal((await ask(lg('kept'))).status, 200);
  assert.equal(get.mock.callCount(), 0);
});

test('not ready in time or failed: the browser is sent to the lg.com original, and the thumbnail is there next time', async (t) => {
  const { ask } = await serve(t);
  t.mock.method(store, 'getBuffer', async () => null);
  t.mock.method(store, 'putBuffer', async () => true);
  thumb.WAIT = 50;
  let release;
  const slow = new Promise((r) => { release = r; });
  t.mock.method(cache, 'get', async (u) => {
    if (u.includes('gone')) throw Object.assign(new Error('lg.com 404'), { status: 404, gone: true });
    if (u.includes('blocked')) throw Object.assign(new Error('lg.com 403 (not an image)'), { status: 403 });
    if (u.includes('slow')) await slow;
    return { buf: JPEG };
  });
  thumb.resize = async (job) => { fs.writeFileSync(job.dst, 'RIFF....WEBP'); };
  const r = await ask(lg('slow'));
  assert.equal(r.status, 302); assert.equal(r.headers.get('location'), lg('slow')); assert.equal(r.headers.get('cache-control'), 'no-store');
  release(); await new Promise((r2) => setTimeout(r2, 30));
  assert.equal((await ask(lg('slow'))).status, 200);   // 뒤에서 계속 만들었다
  const b = await ask(lg('blocked'));
  assert.equal(b.status, 302); assert.equal(b.headers.get('location'), lg('blocked'));
  assert.equal((await ask(lg('gone'))).status, 404);
  assert.equal((await ask('https://example.test/a.jpg')).status, 400);
});

test('the Pillow worker fits a box, writes WebP and keeps transparency', { skip: !hasPillow() }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'img-thumb-py-'));
  t.after(() => { preview._stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const f = (n) => path.join(dir, n);
  execFileSync('python3', ['-c', `
from PIL import Image
Image.new("RGB", (1600, 720), (200, 30, 30)).save(${JSON.stringify(f('wide.jpg'))})
Image.new("RGB", (464, 618), (30, 200, 30)).save(${JSON.stringify(f('tall.jpg'))})
Image.new("RGBA", (800, 800), (0, 0, 0, 0)).save(${JSON.stringify(f('clear.png'))})
`]);
  for (const n of ['wide.jpg', 'tall.jpg', 'clear.png']) await preview.run({ src: f(n), dst: f(n + '.webp'), w: 400, h: 400, fmt: 'webp' });
  const out = execFileSync('python3', ['-c', `
from PIL import Image
for n in ["wide.jpg", "tall.jpg", "clear.png"]:
    im = Image.open(${JSON.stringify(dir)} + "/" + n + ".webp")
    print(im.format, im.size[0], im.size[1], im.mode)
`]).toString().trim().split('\n');
  assert.deepEqual(out, ['WEBP 400 180 RGB', 'WEBP 300 400 RGB', 'WEBP 400 400 RGBA']);
});

function hasPillow() {
  try { execFileSync('python3', ['-c', 'import PIL']); return true; } catch (_) { return false; }
}
