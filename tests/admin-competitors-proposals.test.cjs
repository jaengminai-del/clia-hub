// LG 갤러리 제안 (2026-12-24, admin-competitors.js proposals · admin/competitors/gallery.js): 저장 · 읽기 · 이미지 · 묶음 내려받기. 예시 값은 모두 지어낸 것.
//   계정 · 버킷은 가짜 (admin-competitors.test.cjs 와 같은 방식).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { once } = require('node:events');
const express = require('express');

process.env.ACCOUNTS = 'on';
process.env.AUTH_MODE = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-comp-auth-'));
process.env.COMPETITORS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-comp-data-'));
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|RESEND_API_KEY$|CLIA_MAIL_FROM$)/.test(k)) delete process.env[k];
const TOKEN = 'test-only-' + require('node:crypto').randomBytes(8).toString('hex');   // 시험 안에서만 만든 값 (실제 토큰 아님)
process.env.COMPETITORS_UPLOAD_TOKEN = TOKEN;
const store = require('../auth/store');
const guard = require('../auth/guard');
const cstore = require('../crawl-store');
const comp = require('../admin-competitors');
after(() => { require('../slice-preview')._stop(); fs.rmSync(process.env.COMPETITORS_DIR, { recursive: true, force: true }); });

/** 단색 PNG (w × h) — 합성 이미지 */
function png(w, h) {
  const crc = (b) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const v of b) x = t[(x ^ v) & 0xff] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x7a)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

async function setup(t) {
  store._reset(); comp._reset();
  fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.mkdirSync(process.env.AUTH_DIR, { recursive: true });
  fs.rmSync(comp.DIR, { recursive: true, force: true }); fs.mkdirSync(comp.DIR, { recursive: true });
  const bucket = new Map();
  t.mock.method(cstore, 'enabled', () => true);
  t.mock.method(cstore, 'putBuffer', async (k, b) => { bucket.set(k, Buffer.from(b)); return true; });
  t.mock.method(cstore, 'getBuffer', async (k) => bucket.get(k) || null);
  t.mock.method(cstore, 'listRemote', async (pre) => new Map([...bucket.keys()].filter((k) => k.startsWith(pre)).map((k) => [k, { size: bucket.get(k).length, etag: 'x-1' }])));
  t.mock.method(cstore, 'removeKeys', async (keys) => { keys.forEach((k) => bucket.delete(k)); return keys.length; });
  t.mock.method(cstore, 'pushPaths', async (ps) => ps.length);
  await store.load();
  const env = process.env.AUTH_ADMIN_EMAILS;
  process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com';
  t.after(() => { if (env === undefined) delete process.env.AUTH_ADMIN_EMAILS; else process.env.AUTH_ADMIN_EMAILS = env; });
  const boss = (await store.signup({ email: 'boss@lge.com', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ', lang: 'ko' })).account;
  const other = (await store.signup({ email: 'other@lge.com', firstName: 'Ot', lastName: 'Her', password: 'correct horse 1', corporation: 'th', team: 'TH' })).account;
  const a = express();
  a.use(guard.middleware); a.use(require('../auth/routes').router); a.use(require('../admin-routes').router);
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, p, { sid, token, body, type, headers: extra } = {}) => {
    const headers = { Accept: 'application/json', ...(extra || {}) };
    if (sid) headers.Cookie = `${guard.COOKIE}=${sid}`;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = type || 'application/json';
    const r = await fetch(base + p, { method, headers, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body) });
    const buf = Buffer.from(await r.arrayBuffer());
    let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch (_) {}
    return { status: r.status, json, buf, type: r.headers.get('content-type') || '', cache: r.headers.get('cache-control') || '', range: r.headers.get('content-range') || '' };
  };
  return { call, bucket, admin: store.newSession(boss.id), user: store.newSession(other.id) };
}

const P = '/api/v1/admin/competitors/proposals', IMG = '/api/v1/admin/competitors/items/lg-gallery-aa/images/';
const card = (n) => ({ id: 'lg-gallery-aa', name: `c0${n}`, t: `Card ${n}`, role: 'Intro', effect: 'Effect', alt: `Alt ${n}` });
const DOC = () => ({
  updated: '2026-01-01T00:00:00Z', roles: { Intro: 'Shows the product' }, groups: { one: { t: 'Group', s: '2 photos', heads: ['First', 'Second'] } }, compare: { Widget: 'Same everywhere' },
  items: [{ k: 'aa', g: 'one', area: 'Area', country: 'Country', product: 'Widget', type: 'Widget', summary: 'Summary', base: 10, questions: [{ t: 'Size', n: 4, by: [2] }, { t: 'Price', n: 3, by: [] }],
    now: { text: 'Now', images: [] }, refs: [{ id: 'shop-aa-brand-1', name: 'g01', label: 'Label', brand: 'Brand', n: 1 }], cards: [card(1), card(2)], checks: ['Check'], sources: [{ t: 'Fact', s: 'Source', url: 'https://example.com/a' }] }],
});

test('proposals: admins and the upload token only; empty before the first upload', async (t) => {
  const { call, admin, user } = await setup(t);
  assert.equal((await call('GET', P)).status, 401);
  assert.equal((await call('GET', P, { sid: user })).status, 403);
  assert.equal((await call('PUT', P, { sid: user, body: DOC() })).status, 403);
  assert.equal((await call('GET', P + '/aa/zip', { sid: user })).status, 403);
  assert.deepEqual((await call('GET', P, { sid: admin })).json, { items: [] });
});

test('PUT proposals replaces the whole list, keeps known fields only and saves to the bucket', async (t) => {
  const { call, bucket, admin } = await setup(t);
  const d = DOC(); d.items[0].secret = 'x'; d.items[0].questions[0].by = [2, 9, 'a'];
  const r = await call('PUT', P, { token: TOKEN, body: d });
  assert.equal(r.status, 200); assert.deepEqual([r.json.items, r.json.cards], [1, 2]);
  assert.ok(bucket.get('competitors/proposals.json'));
  const g = (await call('GET', P, { sid: admin })).json;
  assert.equal(g.items[0].secret, undefined);
  assert.deepEqual(g.items[0].questions[0].by, [2], 'only photo numbers that exist');
  assert.equal(g.items[0].cards[1].alt, 'Alt 2');
  assert.deepEqual(g.groups.one.heads, ['First', 'Second']);
  await call('PUT', P, { token: TOKEN, body: { ...DOC(), items: [] } });
  assert.equal((await call('GET', P, { sid: admin })).json.items.length, 0);
});

test('PUT proposals refuses bad input and keeps what was saved', async (t) => {
  const { call, admin } = await setup(t);
  await call('PUT', P, { token: TOKEN, body: DOC() });
  const cases = [['bad_json', (d) => { d.items = {}; }], ['bad_key', (d) => { d.items[0].k = '../x'; }], ['bad_key', (d) => { d.items.push(d.items[0]); }], ['bad_group', (d) => { d.items[0].g = 'constructor'; }],
    ['no_cards', (d) => { d.items[0].cards = []; }], ['bad_image_ref', (d) => { d.items[0].cards[0].name = '../../x'; }], ['bad_src_url', (d) => { d.items[0].sources[0].url = 'javascript:alert(1)'; }]];
  for (const [code, f] of cases) {
    const d = DOC(); f(d);
    const r = await call('PUT', P, { token: TOKEN, body: d });
    assert.equal(r.status, 400, code); assert.equal(r.json.code, code);
  }
  assert.equal((await call('GET', P, { sid: admin })).json.items.length, 1);
});

test('proposal photos keep their size, stay out of the product list, and download as one zip', async (t) => {
  const { call, admin } = await setup(t);
  await call('PUT', P, { token: TOKEN, body: DOC() });
  const one = await call('PUT', IMG + 'c01?kind=proposal', { token: TOKEN, body: png(2010, 1334), type: 'image/png' });
  assert.equal(one.status, 200);
  const full = await call('GET', IMG + 'c01?size=full', { sid: admin });
  assert.deepEqual([comp.jpegSize(full.buf).w, comp.jpegSize(full.buf).h], [2010, 1334]);
  assert.equal((await call('GET', P + '/aa/zip', { sid: admin })).status, 502, 'one photo missing: no partial zip');
  await call('PUT', IMG + 'c02?kind=proposal', { token: TOKEN, body: png(2010, 1334), type: 'image/png' });
  const z = await call('GET', P + '/aa/zip', { sid: admin });
  assert.equal(z.status, 200); assert.match(z.type, /zip/);
  const zip = await require('jszip').loadAsync(z.buf);
  assert.deepEqual(Object.keys(zip.files).sort(), ['alt-text.txt', 'c01.jpg', 'c02.jpg']);
  assert.equal(await zip.file('alt-text.txt').async('string'), 'c01.jpg\tAlt 1\nc02.jpg\tAlt 2\n');
  assert.equal((await call('GET', P + '/zz/zip', { sid: admin })).status, 404);
  assert.equal((await call('GET', '/api/v1/admin/competitors/items', { sid: admin })).json.count, 0);
});

test('screen: every language has the same words, and no proposal content is in the code', () => {
  const js = fs.readFileSync(path.join(__dirname, '../admin/competitors/gallery.js'), 'utf8');
  const TXG = new Function('return ' + /const TXG = (\{[\s\S]*?\n  \});/.exec(js)[1])();
  assert.deepEqual(Object.keys(TXG), ['en', 'ko', 'th', 'de', 'ar']);
  for (const [l, o] of Object.entries(TXG)) {
    assert.deepEqual(Object.keys(o), Object.keys(TXG.en), l);
    for (const k of Object.keys(o)) assert.deepEqual((o[k].match(/\{\w+\}/g) || []).sort(), (TXG.en[k].match(/\{\w+\}/g) || []).sort(), `${l}.${k}`);
  }
  const html = fs.readFileSync(path.join(__dirname, '../admin/competitors/index.html'), 'utf8');
  for (const f of ['gallery.js', 'gallery.css']) assert.ok(html.includes('/admin/competitors/' + f), f);
});
