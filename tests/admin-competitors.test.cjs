// 경쟁사 콘텐츠 API (2026-12-10, admin-competitors.js): 관리자 세션 또는 COMPETITORS_UPLOAD_TOKEN 만.
//   데이터 · 이미지는 버킷 competitors/ + 로컬 사본 (GitHub 에 넣지 않음). 계정 · 버킷은 가짜 (admin-production.test.cjs 와 같은 방식), 이미지 줄이기는 진짜 Pillow 일꾼.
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

const ID = 'lazada-th-samsung-16221637326';
const ITEM = {
  id: ID, captured_at: '2026-12-08T03:00:00Z', source: 'aside', marketplace: 'lazada', country: 'th', site: 'lazada.co.th', brand: 'Samsung', brand_group: 'direct',
  category: 'tv', bu: 'HS', group: 'Wrong', title: 'Samsung 55" Crystal UHD', model: 'UA55DU7000', url: 'https://www.lazada.co.th/products/x.html', seller: 'Samsung Official', official: true,
  price: '฿12,990', price_original: '฿19,990', rating: 4.8, reviews: 1203, sold: '5K sold', campaign: '12.12', gallery_video: true,
  gallery: [{ pos: 1, src: 'https://img/1.jpg', file: `images/${ID}/g01.jpg`, type: 'promo_price', label: '12.12 price', has_text: true, text_lang: 'th' },
    { pos: 2, src: 'https://img/2.jpg', file: `images/${ID}/g02.jpg`, type: 'feature', label: 'Crystal 4K' }],
  description: { format: 'images', text_chars: 120, first_text: 'Crystal', images: [{ pos: 1, src: 'https://img/d1.jpg', file: `images/${ID}/d01.jpg`, type: 'spec', label: 'Spec table' }] },
  screens: { top: `images/${ID}/top.jpg`, desc: null }, notes: null, tags: [],
};

test('who can use it: admins and the upload token; others get 403, no or wrong token 401', async (t) => {
  const { call, admin, user } = await setup(t);
  const P = '/api/v1/admin/competitors/items';
  assert.equal((await call('GET', P)).status, 401, 'no session, no token');
  assert.equal((await call('GET', P, { token: 'wrong-token' })).status, 401, 'wrong token');
  assert.equal((await call('PUT', `${P}/${ID}`, { token: 'wrong-token', body: ITEM })).status, 401);
  assert.equal((await call('GET', P, { sid: user })).status, 403, 'not an admin');
  assert.equal((await call('PUT', `${P}/${ID}`, { sid: user, body: ITEM })).status, 403);
  assert.equal((await call('GET', `${P}/${ID}/images/g01?size=thumb`, { sid: user })).status, 403, 'images are admin-only too');
  assert.equal((await call('GET', '/api/v1/admin/competitors/insights', { sid: user })).status, 403);
  assert.equal((await call('GET', P, { sid: admin })).status, 200);
  assert.equal((await call('GET', P, { token: TOKEN })).status, 200);
  // 토큰은 이 API 에서만 — 다른 어드민 API 는 열지 않는다
  assert.equal((await call('GET', '/api/v1/admin/imports', { token: TOKEN })).status, 401);
  assert.equal((await call('GET', '/api/v1/accounts', { token: TOKEN })).status, 401);
});

test('the upload token is refused when the env value is not set', async (t) => {
  const { call } = await setup(t);
  delete process.env.COMPETITORS_UPLOAD_TOKEN;
  t.after(() => { process.env.COMPETITORS_UPLOAD_TOKEN = TOKEN; });
  assert.equal((await call('GET', '/api/v1/admin/competitors/items', { token: TOKEN })).status, 401);
  assert.equal(comp.tokenOk({ get: () => 'Bearer ' }), false);
});

test('PUT item is idempotent; bu and group come from category; saved to the bucket under competitors/', async (t) => {
  const { call, bucket } = await setup(t);
  const P = `/api/v1/admin/competitors/items/${ID}`;
  const a = await call('PUT', P, { token: TOKEN, body: ITEM });
  assert.equal(a.status, 200);
  assert.deepEqual([a.json.created, a.json.bu, a.json.group], [true, 'MS', 'TV']);
  const k = `competitors/items/${ID}.json`, first = bucket.get(k);
  assert.ok(first, 'in the bucket');
  assert.ok(fs.existsSync(path.join(comp.DIR, 'items', `${ID}.json`)), 'local copy');
  const b = await call('PUT', P, { token: TOKEN, body: ITEM });
  assert.equal(b.status, 200); assert.equal(b.json.created, false);
  assert.deepEqual(bucket.get(k), first, 'same bytes the second time');
  assert.equal([...bucket.keys()].filter((x) => x.startsWith('competitors/items/')).length, 1);
  const list = await call('GET', '/api/v1/admin/competitors/items', { token: TOKEN });
  assert.equal(list.json.count, 1);
  assert.equal(list.json.generated, '2026-12-08T03:00:00Z');
  const v = list.json.items[0];
  assert.deepEqual([v.bu, v.grp, v.mk, v.bg, v.at, v.g.length, v.d.length, v.df.chars], ['MS', 'TV', 'Lazada TH', 'direct', '2026-12-08', 2, 1, 120]);
  assert.equal(v.g[0].th, `/api/v1/admin/competitors/items/${ID}/images/g01?size=thumb`);
  assert.equal(v.g[0].f, `/api/v1/admin/competitors/items/${ID}/images/g01?size=full`);
  assert.equal(v.g[0].t, 'promo_price');
  // 다른 category → 다시 채운다 (보낸 bu · group 은 무시)
  for (const [cat, bu, grp] of [['monitor', 'IT', 'Monitor'], ['aircon', 'ES', 'Aircon'], ['washer', 'HS', 'Washer'], ['audio', 'MS', 'Audio'], ['nonsense', 'HS', 'Other']]) {
    const r = await call('PUT', P, { token: TOKEN, body: { ...ITEM, category: cat, bu: 'MS', group: 'X' } });
    assert.deepEqual([r.json.bu, r.json.group], [bu, grp], cat);
  }
  // 원본 JSON 그대로 읽기
  const one = await call('GET', P, { token: TOKEN });
  assert.equal(one.json.id, ID); assert.equal(one.json.category, 'other');
  // 본문 id 가 주소와 다르면 400
  assert.equal((await call('PUT', P, { token: TOKEN, body: { ...ITEM, id: 'other-id' } })).status, 400);
  assert.equal((await call('PUT', P, { token: TOKEN, body: [1, 2] })).status, 400);
});

test('list rebuilds from the bucket after a redeploy (local copy gone)', async (t) => {
  const { call } = await setup(t);
  await call('PUT', `/api/v1/admin/competitors/items/${ID}`, { token: TOKEN, body: ITEM });
  fs.rmSync(comp.DIR, { recursive: true, force: true }); comp._reset();
  const list = await call('GET', '/api/v1/admin/competitors/items', { token: TOKEN });
  assert.equal(list.json.count, 1);
  assert.equal(list.json.items[0].id, ID);
});

test('list after a redeploy: items come from the bucket several at a time, not one by one (2026-12-22)', async (t) => {
  const { call, bucket } = await setup(t);
  for (let i = 0; i < 40; i++) bucket.set(`competitors/items/${ID}-${i}.json`, Buffer.from(JSON.stringify({ ...ITEM, id: `${ID}-${i}` })));
  let now = 0, most = 0;
  cstore.getBuffer.mock.mockImplementation(async (k) => { if (/\/items\//.test(k)) { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 5)); now--; } return bucket.get(k) || null; });
  const list = await call('GET', '/api/v1/admin/competitors/items', { token: TOKEN });
  assert.equal(list.json.count, 40);
  assert.equal(most, 16);
});

test('image upload: a broken picture is 415 (do not send it again), not 502 (2026-12-22)', async (t) => {
  const { call } = await setup(t);
  t.mock.method(comp, 'resize', async () => { throw new Error('image file is truncated (9 bytes not processed)'); });
  const r = await call('PUT', `/api/v1/admin/competitors/items/${ID}/images/g02`, { token: TOKEN, body: png(20, 20) });
  assert.equal(r.status, 415);
});

test('image upload: width-based, aspect kept, never enlarged — PDP thumb 360 / full 1200, module 960 / 1600, full page 1080 / 1440; JPEG q ≥ 82', async (t) => {
  const { call, bucket, admin } = await setup(t);
  const P = `/api/v1/admin/competitors/items/${ID}/images`;
  assert.ok(comp.KINDS.pdp.thumb >= 360 && comp.KINDS.module.thumb >= 960 && comp.KINDS.screen.thumb >= 1080);
  const r = await call('PUT', `${P}/g01.png`, { token: TOKEN, body: png(2000, 1000), type: 'image/png' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.name, r.json.file, r.json.kind], ['g01', `images/${ID}/g01.jpg`, 'pdp']);
  assert.deepEqual([r.json.full.w, r.json.full.h], [1200, 600]);
  assert.deepEqual([r.json.thumb.w, r.json.thumb.h], [360, 180]);
  assert.ok(bucket.has(`competitors/images/${ID}/g01.jpg`) && bucket.has(`competitors/thumbs/${ID}/g01.jpg`));
  // 세로로 아주 긴 설명 이미지: 가로 기준이라 세로는 비율 그대로 (잘리지 않는다)
  const tall = await call('PUT', `${P}/d01`, { token: TOKEN, body: png(800, 6000), type: 'image/png' });
  assert.deepEqual([tall.json.thumb.w, tall.json.thumb.h, tall.json.full.w, tall.json.full.h], [360, 2700, 800, 6000]);
  // 띠배너 (가로로 긴 것)
  const band = await call('PUT', `${P}/g02`, { token: TOKEN, body: png(1800, 300) });
  assert.deepEqual([band.json.thumb.w, band.json.thumb.h], [360, 60]);
  // 작은 이미지는 키우지 않는다
  const small = await call('PUT', `${P}/g03`, { token: TOKEN, body: png(150, 100) });
  assert.deepEqual([small.json.full.w, small.json.full.h, small.json.thumb.w, small.json.thumb.h], [150, 100, 150, 100], 'not enlarged');
  // 샵인샵 모듈(m..) · 전체 화면(f..) — 이름으로, 또는 ?kind= 로
  const mod = await call('PUT', `${P}/m01`, { token: TOKEN, body: png(2400, 900) });
  assert.deepEqual([mod.json.kind, mod.json.thumb.w, mod.json.thumb.h, mod.json.full.w], ['module', 960, 360, 1600]);
  const scr = await call('PUT', `${P}/f01`, { token: TOKEN, body: png(1600, 8000) });
  assert.deepEqual([scr.json.kind, scr.json.thumb.w, scr.json.thumb.h, scr.json.full.w], ['screen', 1080, 5400, 1440]);
  const scrSmall = await call('PUT', `${P}/f02`, { token: TOKEN, body: png(900, 3000) });
  assert.deepEqual([scrSmall.json.thumb.w, scrSmall.json.full.w], [900, 900], 'full page narrower than 1080: not enlarged');
  const byQ = await call('PUT', `${P}/x01?kind=module`, { token: TOKEN, body: png(1200, 400) });
  assert.deepEqual([byQ.json.kind, byQ.json.thumb.w, byQ.json.full.w], ['module', 960, 1200]);
  // 목록에 썸네일 가로 · 세로가 실린다 (화면이 칸 모양을 미리 안다)
  await call('PUT', `/api/v1/admin/competitors/items/${ID}`, { token: TOKEN, body: ITEM });
  const v = (await call('GET', '/api/v1/admin/competitors/items', { sid: admin })).json.items.find((x) => x.id === ID);
  assert.deepEqual([v.g[0].w, v.g[0].h], [360, 180]);
  assert.match(v.g[0].th, /\/images\/g01\?size=thumb&v=360$/, 'thumb URL changes when the thumb is rebuilt');
  // 같은 이름 다시 올리기 = 덮어쓰기
  assert.equal((await call('PUT', `${P}/g01.jpg`, { token: TOKEN, body: bucket.get(`competitors/images/${ID}/g01.jpg`) })).status, 200);
  // 읽기 (관리자 세션) — 썸네일 · 큰 이미지
  const th = await call('GET', `${P}/g01?size=thumb`, { sid: admin });
  assert.equal(th.status, 200); assert.match(th.type, /image\/jpeg/);
  assert.deepEqual(comp.jpegSize(th.buf), { w: 360, h: 180 });
  const full = await call('GET', `${P}/g01.jpg?size=full`, { sid: admin });
  assert.deepEqual(comp.jpegSize(full.buf), { w: 1200, h: 600 });
  // 로컬이 없어도 버킷에서
  fs.rmSync(path.join(comp.DIR, 'thumbs'), { recursive: true, force: true });
  assert.equal((await call('GET', `${P}/g01?size=thumb`, { sid: admin })).status, 200);
  assert.equal((await call('GET', `${P}/nope?size=thumb`, { sid: admin })).status, 404);
  // 이미지가 아니면 415
  assert.equal((await call('PUT', `${P}/g09`, { token: TOKEN, body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), type: 'image/svg+xml' })).status, 415);
  assert.equal((await call('PUT', `${P}/g09`, { token: TOKEN, body: Buffer.from('GIF89a......'), type: 'image/gif' })).status, 415);
});

test('path tricks are refused: id and name are [a-z0-9-] plus an image extension only', async (t) => {
  const { call } = await setup(t);
  const P = '/api/v1/admin/competitors/items';
  for (const id of ['..%2F..%2Fetc', 'ABC', 'a_b', 'a.b', '%2Fetc%2Fpasswd', '-lead', 'trail-', 'a%00b', 'a%5Cb']) {
    const r = await call('PUT', `${P}/${id}`, { token: TOKEN, body: { title: 'x' } });
    assert.equal(r.status, 400, `id ${id} → ${r.status}`);
    assert.equal((await call('GET', `${P}/${id}/images/g01?size=thumb`, { token: TOKEN })).status, 400, `img id ${id}`);
  }
  for (const name of ['..%2F..%2Fitems%2Fx', 'g01.json', 'g01.jpg.exe', 'G01', 'g_01', '.jpg', 'g01.', 'a%2Fb', 'g01.svg']) {
    const r = await call('PUT', `${P}/${ID}/images/${name}`, { token: TOKEN, body: png(10, 10), type: 'image/png' });
    assert.equal(r.status, 400, `name ${name} → ${r.status}`);
    assert.equal((await call('GET', `${P}/${ID}/images/${name}`, { token: TOKEN })).status, 400, `get name ${name}`);
  }
  // 주소의 /.. 은 fetch 가 먼저 접는다 → 다른 주소(404) — 어쨌든 저장되지 않는다
  assert.equal((await call('PUT', `${P}/..`, { token: TOKEN, body: { title: 'x' } })).status, 404);
  // 파일은 저장 폴더 밖에 만들어지지 않았다
  assert.deepEqual(fs.readdirSync(comp.DIR).filter((f) => !['items', 'images', 'thumbs'].includes(f)), []);
  assert.equal(comp.okId('lazada-th-samsung-16221637326'), true);
  assert.equal(comp.baseName('g01.webp'), 'g01');
  assert.equal(comp.baseName('g01.jpeg'), 'g01');
});

test('DELETE removes the item, its images and thumbnails (local and bucket); again is still 200', async (t) => {
  const { call, bucket } = await setup(t);
  const P = `/api/v1/admin/competitors/items/${ID}`;
  await call('PUT', P, { token: TOKEN, body: ITEM });
  await call('PUT', `${P}/images/g01`, { token: TOKEN, body: png(300, 300) });
  await call('PUT', '/api/v1/admin/competitors/items/other-item-1', { token: TOKEN, body: { ...ITEM, id: 'other-item-1' } });
  const d = await call('DELETE', P, { token: TOKEN });
  assert.equal(d.status, 200); assert.equal(d.json.existed, true);
  assert.deepEqual([...bucket.keys()].filter((k) => k.includes(ID)), []);
  assert.ok(bucket.has('competitors/items/other-item-1.json'), 'other items stay');
  for (const rel of [['items', `${ID}.json`], ['images', ID], ['thumbs', ID]]) assert.equal(fs.existsSync(path.join(comp.DIR, ...rel)), false, rel.join('/'));
  const list = await call('GET', '/api/v1/admin/competitors/items', { token: TOKEN });
  assert.deepEqual(list.json.items.map((x) => x.id), ['other-item-1']);
  const again = await call('DELETE', P, { token: TOKEN });
  assert.equal(again.status, 200); assert.equal(again.json.existed, false);
  assert.equal((await call('GET', P, { token: TOKEN })).status, 404);
});

test('insights: PUT replaces the BU cards, GET returns them; unknown BU or bad shape is 400', async (t) => {
  const { call, bucket, admin } = await setup(t);
  const P = '/api/v1/admin/competitors/insights';
  assert.deepEqual((await call('GET', P, { sid: admin })).json, {});
  const body = { ALL: [{ t: 'Price first', b: '8 of 10 open with a price card', lg: 'Put the deal in slot 1', ev: [ID, '../bad'] }], MS: [], ES: [{ t: 'Energy label', b: 'b', lg: 'l', ev: [] }] };
  const r = await call('PUT', P, { token: TOKEN, body });
  assert.equal(r.status, 200); assert.equal(r.json.cards, 2);
  const g = await call('GET', P, { sid: admin });
  assert.deepEqual(g.json.ALL[0], { t: 'Price first', b: '8 of 10 open with a price card', lg: 'Put the deal in slot 1', ev: [ID] });
  assert.ok(bucket.has('competitors/insights.json'));
  assert.equal((await call('PUT', P, { token: TOKEN, body: { XX: [] } })).status, 400);
  assert.equal((await call('PUT', P, { token: TOKEN, body: { MS: 'x' } })).status, 400);
  assert.equal((await call('PUT', P, { token: TOKEN, body: '{bad', type: 'application/json' })).status, 400);
});

test('insights: weekly issue + card fields (adoption, confidence, verdict, actions, valid_until); values outside the lists are 400', async (t) => {
  const { call, admin } = await setup(t);
  const P = '/api/v1/admin/competitors/insights';
  const card = { t: 'Deal card in slot 1', adoption: { n: 13, m: 13, lg_n: 0, lg_m: 2 }, confidence: 'strong', verdict: 'adopt',
    actions: [{ role: 'marketing', text: 'Book the 12.12 price card', due: '2026-12-15' }, { role: 'content', text: 'Make the card' }], valid_until: '2026-12-31', ev: [ID] };
  const issue = { vol: 3, from: '2026-12-08', to: '2026-12-12', updated: '2026-12-12T09:30:00+09:00', headline: 'Every rival opens with price; we open with a product shot',
    top3: [{ bu: 'MS', idx: 0 }, { bu: 'ALL', idx: 0 }], lead: { t: 'Slot 1 is a price card', bars: [{ label: 'Brand A', value: 13 }, { label: 'LG', value: 0, lg: true }], unit: '', src: 'Lazada TH, 12/8–12/12', use: 'Price card first' },
    teardown: { item: ID, pins: [{ pos: 1, note: 'Price + gift' }, { pos: 3, note: 'Spec' }], lg: ['No price card'] }, method: { cycle: 'Weekly', countries: 'TH, SG', criteria: 'Top sellers', limits: 'Lazada and Shopee only' } };
  let r = await call('PUT', P, { token: TOKEN, body: { ALL: [{ t: 'Old', b: 'b', lg: 'l', ev: [] }], MS: [card], issue } });
  assert.equal(r.status, 200); assert.equal(r.json.cards, 2); assert.equal(r.json.issue, true); assert.deepEqual(r.json.bus, ['ALL', 'MS']);
  const g = (await call('GET', P, { sid: admin })).json;
  const kept = { ...card, b: '', lg: '' };
  assert.deepEqual(g.MS[0], kept);
  assert.deepEqual(g.ALL[0], { t: 'Old', b: 'b', lg: 'l', ev: [] }, 'old cards keep their shape');
  assert.equal(g.issue.vol, '3'); assert.deepEqual(g.issue.top3, issue.top3); assert.deepEqual(g.issue.lead, issue.lead);
  assert.deepEqual(g.issue.teardown, issue.teardown); assert.deepEqual(g.issue.method, issue.method); assert.equal(g.issue.headline, issue.headline);
  const bad = async (c, extra) => call('PUT', P, { token: TOKEN, body: Object.assign({ MS: [{ t: 'x', ...c }] }, extra || {}) });
  for (const [c, err] of [[{ confidence: 'high' }, 'bad_confidence'], [{ verdict: 'buy' }, 'bad_verdict'], [{ actions: [{ role: 'sales', text: 'x' }] }, 'bad_actions'],
    [{ actions: [{ role: 'content', text: '' }] }, 'bad_actions'], [{ actions: 'x' }, 'bad_actions'], [{ adoption: { n: -1, m: 2 } }, 'bad_adoption'], [{ adoption: { n: '3', m: 4 } }, 'bad_adoption']]) {
    r = await bad(c); assert.equal(r.status, 400, JSON.stringify(c)); assert.equal(r.json.error, err);
  }
  r = await bad({}, { issue: { top3: [{ bu: 'MS', idx: 5 }] } }); assert.equal(r.status, 400); assert.equal(r.json.error, 'bad_top3', 'top3 must point at a card in the same PUT');
  r = await bad({}, { issue: { teardown: { item: '../x' } } }); assert.equal(r.status, 400);
  r = await bad({}, { issue: { lead: { bars: [{ label: 'a', value: 'x' }] } } }); assert.equal(r.status, 400);
  r = await bad({}, { issue: 'x' }); assert.equal(r.status, 400);
  assert.deepEqual((await call('GET', P, { sid: admin })).json.MS[0], kept, 'a rejected PUT changes nothing');
  r = await call('PUT', P, { token: TOKEN, body: { ALL: [] } }); assert.equal(r.json.issue, false);
  assert.equal((await call('GET', P, { sid: admin })).json.issue, undefined, 'no issue → the block is hidden');
  const html = fs.readFileSync(path.join(__dirname, '..', 'admin', 'competitors', 'index.html'), 'utf8');
  assert.match(html, /<section class="clia-card cp-iss" id="iss" hidden><\/section>/);
  for (const k of ['wVol', 'wUse', 'wHow', 'wRole', 'wConf', 'wVerd']) assert.equal((html.match(new RegExp(k + ":", 'g')) || []).length, 5, k + ' in 5 languages');
  assert.doesNotMatch(html, /issShare|wShare|wCopied/, 'no share button in the issue header');
  for (const k of ['wAdS', 'wAdL']) assert.equal((html.match(new RegExp(k + ":", 'g')) || []).length, 5, k + ' in 5 languages');
});

const koMainOf = (html) => html.slice(html.indexOf(' ko:{title:'), html.indexOf(' th:{title:'));

test('competitors page: plain Korean labels a first-time marketer reads at once', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'admin', 'competitors', 'index.html'), 'utf8');
  const ko = html.slice(html.indexOf("  ko:{wVol:"), html.indexOf("  th:{wVol:"));
  assert.match(ko, /wConf:\{strong:'여러 브랜드에서 확인',medium:'일부에서 확인',weak:'사례 부족'\}/);
  assert.match(ko, /wVerd:\{adopt:'도입 권장',adapt:'변형 적용',avoid:'도입 비권장',watch:'관찰'\}/);
  assert.match(ko, /wRole:\{marketing:'마케팅 할 일',content:'콘텐츠 제작 할 일'\}/);
  assert.match(ko, /wDue:'\{d\}까지'/);
  assert.match(ko, /wUse:'우리 적용',wHow:'이 자료는 어떻게 만들었나'/);
  assert.match(ko, /wAdS:'경쟁사 \{m\}개 중 \{n\}개',wAdL:'LG \{m\}개 중 \{n\}개'/);
  assert.match(html, /iLg:'LG 적용'/);
  // report tone: no casual endings (~하자, ~해요, ~다, ~세요) in Korean labels
  const koTx = [' ko:{title:', 'ko:{sync:', 'ko:{play:', '  ko:{iChg:'].map((k) => { const i = html.indexOf(k); return html.slice(i, html.indexOf('\n', i + 4)); });
  for (const v of [...koTx, koMainOf(html), ko].join('\n').match(/'[^']*'/g)) assert.doesNotMatch(v.slice(1, -1).trim(), /(하자|말자|[어아해]요|세요|니다|다)\.?$/, 'report tone: ' + v);
  const koMain = koMainOf(html);
  assert.doesNotMatch(koMain, /'[^']*(갤러리|PDP|슬롯|프레임|KV)[^']*'/, 'no gallery/PDP/slot/frame/KV jargon in Korean labels');
  assert.match(koMain, /area:\{g:'상품 사진',d:'상품 설명'/);
  assert.match(koMain, /kv:'대표 이미지'/);
  // country codes stay in the data; the screen shows names in the page language
  assert.match(html, /new Intl\.DisplayNames\(\[L\],\{type:'region'\}\)/);
  assert.match(html, /ccN\(x\.cc\)/);
  assert.match(html, /<small class="cp-ad-s">/, 'a plain line under the big number');
  assert.match(html, /class="cp-sk" loading="lazy"/, 'thumbnails show a skeleton until loaded');
});

test('insights: new card fields are kept; leads only price/feature/lifestyle/benefit, src.url only http(s)', async (t) => {
  const { call, admin } = await setup(t);
  const P = '/api/v1/admin/competitors/insights';
  const card = { t: 'Price-led launches', brand: 'Brand A', cc: 'th', bu: 'MS', position: 'No.2 in TH TV', leads: ['price', 'benefit', 'price'],
    change: 'Every 2 weeks', strategy: 'Opens every gallery with a deal card', lg: 'Lead with the offer', todo: 'Put a price card in slot 1',
    b: 'old line', ev: [ID], src: [{ title: 'Report', url: 'https://example.com/r', date: '2026-12-01' }] };
  const r = await call('PUT', P, { token: TOKEN, body: { ALL: [card, { t: 'Old card', b: 'b', lg: 'l', ev: [] }] } });
  assert.equal(r.status, 200);
  const g = (await call('GET', P, { sid: admin })).json;
  assert.deepEqual(g.ALL[0], { ...card, leads: ['price', 'benefit'] });
  assert.deepEqual(g.ALL[1], { t: 'Old card', b: 'b', lg: 'l', ev: [] }, 'old cards keep their shape');
  const bad = async (c) => (await call('PUT', P, { token: TOKEN, body: { ALL: [{ t: 'x', ...c }] } }));
  let e = await bad({ leads: ['price', 'design'] }); assert.equal(e.status, 400); assert.equal(e.json.error, 'bad_leads');
  e = await bad({ src: [{ title: 'x', url: 'javascript:alert(1)' }] }); assert.equal(e.status, 400); assert.equal(e.json.error, 'bad_src_url');
  e = await bad({ src: [{ title: 'x', url: 'ftp://example.com/a' }] }); assert.equal(e.status, 400);
  e = await bad({ src: 'https://example.com' }); assert.equal(e.status, 400);
  assert.deepEqual((await call('GET', P, { sid: admin })).json.ALL[0], { ...card, leads: ['price', 'benefit'] }, 'a rejected PUT changes nothing');
  const html = fs.readFileSync(path.join(__dirname, '..', 'admin', 'competitors', 'index.html'), 'utf8');
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  // 2026-12-11 레이아웃: 접힌 카드 + 오른쪽 패널, 칩 줄 대신 브랜드 · 나라 드롭다운, "Brand A · Brand B" 는 브랜드별로 나눔
  assert.match(html, /id="drw"[^>]*role="dialog"/);
  assert.match(html, /data-ik="'\+k\+'"/);
  assert.doesNotMatch(html, /data-ib=|data-ic=/, 'no brand / country chip rows');
  assert.match(html, /const brandsOf=x=>String\(x\.brand\|\|''\)\.split\(/);
  const css = fs.readFileSync(path.join(__dirname, '..', 'shared', 'clia-ui.css'), 'utf8');
  assert.match(css, /\.clia-page-body\.cp-page \{ padding-inline: clamp\(32px, 3vw, 48px\); \}/);
  assert.doesNotMatch(css, /\.clia-page-body[^{]*\{[^}]*max-width/, 'admin pages use the full window width');
  assert.match(css, /\.cp-ins \{[^}]*minmax\(min\(360px, 100%\), 1fr\)/);
  for (const k of ['iPos', 'iLead', 'iStr', 'iTodo']) assert.equal((html.match(new RegExp(k + ":'", 'g')) || []).length, 5, k + ' in 5 languages');
});

test('admin screen and rail: competitors page, five languages, data from the API only (no data or images in the repo)', () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const html = read('admin/competitors/index.html');
  assert.match(html, /CliaAdmin\.mount\(\{sec:'competitors',lang:L,langs:LANGS\}\)/);
  // 큰 이미지 모달은 원본(full), 실패하면 썸네일 · 썸네일 칸 모양은 서버가 준 가로 · 세로
  assert.match(html, /src="'\+esc\(x\.f\|\|x\.th\)\+'" data-th=/);
  assert.match(html, /im\.onerror=\(\)=>\{im\.onerror=null;if\(im\.dataset\.th\)im\.src=im\.dataset\.th\}/);
  assert.match(html, /' width="'\+x\.w\+'" height="'\+x\.h\+'"'/);
  assert.match(html, /fetch\(u,\{credentials:'same-origin'/);
  assert.match(html, /getJ\('\/api\/v1\/admin\/competitors\/items'\)/);
  assert.match(html, /<img class="cp-sk" loading="lazy"/);
  const vm = require('node:vm'), win = {};
  vm.runInNewContext(read('admin/admin-shell.js'), { window: win });
  assert.ok(win.CliaAdmin.NAV.some(([id, href]) => id === 'competitors' && href === '/admin/competitors/'));
  assert.equal(win.CliaAdmin.TX.en.competitors, 'Competitor content');
  assert.equal(win.CliaAdmin.TX.ko.competitors, '경쟁사 콘텐츠');
  // 저장소에 경쟁사 데이터 · 이미지가 없다 (competitors/ 폴더 · 사진 파일)
  const roles = require('../auth/roles');
  assert.equal(roles.pageCap('/admin/competitors/'), 'accounts');
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'competitors')));
  assert.deepEqual(fs.readdirSync(path.join(__dirname, '..', 'admin', 'competitors')), ['gallery.css', 'gallery.js', 'index.html']);
});

test('patterns (repeated content): admin or token only; PUT replaces, GET returns; bad shape is 400; responses are no-store', async (t) => {
  const { call, bucket, admin, user } = await setup(t);
  const P = '/api/v1/admin/competitors/patterns';
  assert.equal((await call('GET', P)).status, 401);
  assert.equal((await call('GET', P, { token: 'wrong-token' })).status, 401);
  assert.equal((await call('GET', P, { sid: user })).status, 403);
  assert.equal((await call('PUT', P, { sid: user, body: [] })).status, 403);
  assert.deepEqual((await call('GET', P, { sid: admin })).json, []);
  const body = [{ t: 'promo_price', l: '12.12 price frame', brands: ['Brand A'], mks: ['lazada-th'], pdp: 2, n: 3, scope: 'brand', lg: false, dates: ['2026-12-08'],
    mem: [{ id: ID, w: 'g', k: 0 }, { id: 'other-item-1', w: 'g', k: 0 }, { id: 'other-item-1', w: 'd', k: 1 }] }];
  const r = await call('PUT', P, { token: TOKEN, body });
  assert.equal(r.status, 200); assert.equal(r.json.patterns, 1);
  assert.ok(bucket.has('competitors/patterns.json'));
  const back = await call('GET', P, { sid: admin });
  const want = body.map((p) => ({ level: 'image', area: 'g', ...p }));
  assert.deepEqual(back.json, want);
  // 샵인샵 · 같은 레이아웃: level · area · pos, 스토어 모듈(s) · 전체 화면(f)
  const sp = [{ level: 'layout', area: 's', t: 'promo_price', l: 'Store hero', brands: ['Brand A'], mks: ['lazada-th', 'lazada-sg'], scope: 'brand-multi', mem: [{ id: 'st-th', w: 's', k: 0, pos: 1 }, { id: 'st-sg', w: 'f', k: 0 }] }];
  assert.equal((await call('PUT', P, { token: TOKEN, body: sp })).status, 200);
  const g2 = (await call('GET', P, { sid: admin })).json[0];
  assert.deepEqual([g2.level, g2.area, g2.mem[0].pos, g2.mem[1].w], ['layout', 's', 1, 'f']);
  for (const bad of [[{ ...sp[0], level: 'pixel' }], [{ ...sp[0], area: 'x' }]]) assert.equal((await call('PUT', P, { token: TOKEN, body: bad })).status, 400);
  assert.equal((await call('PUT', P, { token: TOKEN, body })).status, 200);
  for (const bad of [{ x: 1 }, [{ ...body[0], scope: 'public' }], [{ ...body[0], mem: [{ id: '../x', w: 'g', k: 0 }] }], [{ ...body[0], mem: [{ id: ID, w: 'z', k: 0 }] }], [{ ...body[0], mem: [{ id: ID, w: 'g', k: -1 }] }], [{ ...body[0], mem: 'x' }]]) {
    assert.equal((await call('PUT', P, { token: TOKEN, body: bad })).status, 400, JSON.stringify(bad).slice(0, 80));
  }
  assert.deepEqual((await call('GET', P, { sid: admin })).json, want, 'a refused PUT leaves the old patterns');
});

test('shop-in-shop store items: page_type store, modules and full screens, no BU without a category', async (t) => {
  const { call, admin } = await setup(t);
  const SID = 'lazada-th-store-brand-a';
  const store = { page_type: 'store', captured_at: '2026-12-09T03:00:00Z', marketplace: 'lazada', country: 'th', brand: 'Brand A', brand_group: 'direct', url: 'https://example.com/shop/brand-a',
    modules: [{ pos: 1, type: 'promo_price', label: 'Hero 12.12', module_kind: 'hero', link: 'https://example.com/campaign', file: `images/${SID}/m01.jpg` }, { pos: 2, type: 'product_shot', label: 'Grid', file: `images/${SID}/m02.jpg` }, { pos: 3, type: 'x', label: 'bad link', link: 'javascript:alert(1)' }],
    screens: { full: `images/${SID}/f01.jpg` } };
  const r = await call('PUT', `/api/v1/admin/competitors/items/${SID}`, { token: TOKEN, body: store });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.bu, r.json.group], [null, null]);
  await call('PUT', `/api/v1/admin/competitors/items/${SID}/images/m01`, { token: TOKEN, body: png(1200, 500) });
  const v = (await call('GET', '/api/v1/admin/competitors/items', { sid: admin })).json.items.find((x) => x.id === SID);
  assert.deepEqual([v.pt, v.cc, v.bu, v.grp, v.s.length, v.f.length, v.g.length], ['store', 'TH', '', '', 3, 1, 0]);
  assert.deepEqual([v.s[0].mk, v.s[0].u, v.s[0].w, v.s[0].h], ['hero', 'https://example.com/campaign', 960, 400]);
  assert.equal(v.s[2].u, undefined, 'only http(s) links');
  assert.match(v.f[0].th, /\/items\/lazada-th-store-brand-a\/images\/f01\?size=thumb$/);
});

test('thumbs/rebuild: full-page thumbnails are made again from the stored large image (no re-upload); already right size is skipped', async (t) => {
  const { call, admin, user } = await setup(t);
  const SID = 'lazada-sg-store-brand-b';
  await call('PUT', `/api/v1/admin/competitors/items/${SID}`, { token: TOKEN, body: { page_type: 'store', country: 'sg', marketplace: 'lazada', brand: 'Brand B', modules: [{ pos: 1, file: `images/${SID}/m01.jpg` }], screens: { full: [`images/${SID}/f01.jpg`] } } });
  // 예전 규칙(640)으로 올라온 것처럼
  const was = comp.KINDS.screen.thumb; comp.KINDS.screen.thumb = 640;
  try {
    const up = await call('PUT', `/api/v1/admin/competitors/items/${SID}/images/f01`, { token: TOKEN, body: png(1600, 6000) });
    assert.deepEqual([up.json.thumb.w, up.json.full.w], [640, 1440]);
    await call('PUT', `/api/v1/admin/competitors/items/${SID}/images/m01`, { token: TOKEN, body: png(1600, 600) });
  } finally { comp.KINDS.screen.thumb = was; }
  const R = '/api/v1/admin/competitors/thumbs/rebuild';
  assert.equal((await call('POST', R)).status, 401);
  assert.equal((await call('POST', R, { sid: user })).status, 403);
  assert.equal((await call('POST', `${R}?kind=huge`, { sid: admin })).status, 400);
  assert.equal((await call('POST', `${R}?id=../x`, { sid: admin })).status, 400);
  const r = await call('POST', R, { sid: admin });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.kind, r.json.thumb, r.json.checked, r.json.rebuilt, r.json.missing, r.json.failed], ['screen', 1080, 1, 1, 0, 0]);
  const th = await call('GET', `/api/v1/admin/competitors/items/${SID}/images/f01?size=thumb`, { sid: admin });
  assert.deepEqual(comp.jpegSize(th.buf), { w: 1080, h: 4050 });
  const v = (await call('GET', '/api/v1/admin/competitors/items', { sid: admin })).json.items.find((x) => x.id === SID);
  assert.deepEqual([v.f[0].w, v.f[0].h, v.s[0].w], [1080, 4050, 960], 'module thumbs untouched');
  assert.match(v.f[0].th, /&v=1080$/);
  const again = await call('POST', `${R}?id=${SID}`, { token: TOKEN });
  assert.deepEqual([again.json.rebuilt, again.json.skipped], [0, 1]);
  assert.equal((await call('POST', `${R}?id=${SID}&force=1`, { token: TOKEN })).json.rebuilt, 1);
});

test('gallery videos: mp4 stored as is (≤ 50MB), admin-only GET with Range 206, deleted with the item, shown in the list', async (t) => {
  const { call, bucket, admin, user } = await setup(t);
  const V = `/api/v1/admin/competitors/items/${ID}/videos`;
  // 합성 mp4: ftyp 상자 + 아무 바이트
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(12), Buffer.from('mdat'), Buffer.alloc(5000, 7)]);
  assert.equal((await call('PUT', `${V}/g01`, { body: mp4, type: 'video/mp4' })).status, 401);
  assert.equal((await call('PUT', `${V}/g01`, { token: 'wrong-token', body: mp4, type: 'video/mp4' })).status, 401);
  assert.equal((await call('PUT', `${V}/g01`, { sid: user, body: mp4, type: 'video/mp4' })).status, 403);
  const up = await call('PUT', `${V}/g01.mp4`, { token: TOKEN, body: mp4, type: 'video/mp4' });
  assert.equal(up.status, 200, JSON.stringify(up.json));
  assert.deepEqual([up.json.file, up.json.bytes], [`videos/${ID}/g01.mp4`, mp4.length]);
  assert.deepEqual(bucket.get(`competitors/videos/${ID}/g01.mp4`), mp4, 'original bytes, no re-encode');
  // 읽기: 관리자만, Range
  assert.equal((await call('GET', `${V}/g01`)).status, 401);
  assert.equal((await call('GET', `${V}/g01`, { sid: user })).status, 403);
  const all = await call('GET', `${V}/g01`, { sid: admin });
  assert.equal(all.status, 200); assert.match(all.type, /video\/mp4/); assert.equal(all.buf.length, mp4.length);
  assert.match(all.cache, /^private/); assert.doesNotMatch(all.cache, /public/);
  const part = await call('GET', `${V}/g01`, { sid: admin, headers: { Range: 'bytes=0-99' } });
  assert.equal(part.status, 206); assert.equal(part.range, `bytes 0-99/${mp4.length}`); assert.deepEqual(part.buf, mp4.subarray(0, 100));
  const tail = await call('GET', `${V}/g01`, { sid: admin, headers: { Range: 'bytes=4000-' } });
  assert.equal(tail.status, 206); assert.equal(tail.buf.length, mp4.length - 4000);
  assert.equal((await call('GET', `${V}/g01`, { sid: admin, headers: { Range: `bytes=${mp4.length + 10}-` } })).status, 416);
  assert.equal((await call('GET', `${V}/nope`, { sid: admin })).status, 404);
  // mp4 가 아니면 415, 50MB 넘으면 413, 이름 조작 400
  assert.equal((await call('PUT', `${V}/g02`, { token: TOKEN, body: png(20, 20), type: 'video/mp4' })).status, 415);
  assert.equal((await call('PUT', `${V}/g02`, { token: TOKEN, body: Buffer.alloc(comp.VIDEO_MAX + 1), type: 'video/mp4' })).status, 413);
  for (const n of ['G01', 'g01.mov', 'g01.mp4.jpg', 'a_b']) assert.equal((await call('PUT', `${V}/${n}`, { token: TOKEN, body: mp4, type: 'video/mp4' })).status, 400, n);
  // 아이템 JSON 의 video → 목록에 재생 주소 · 길이 · 프레임 · 요약
  const item = { ...ITEM, gallery: [{ pos: 1, type: 'video', label: 'Brand film', file: `images/${ID}/g01.jpg`,
    video: { video_id: 'v-1', file: `videos/${ID}/g01.mp4`, bytes: mp4.length, duration_s: 44.2, w: 1280, h: 720, frames: [`images/${ID}/g01-v1.jpg`, 'g01-v2', { file: `images/${ID}/g01-v3.jpg` }, '../x'], summary: 'Opens on the TV, then price card.' } }] };
  await call('PUT', `/api/v1/admin/competitors/items/${ID}`, { token: TOKEN, body: item });
  await call('PUT', `/api/v1/admin/competitors/items/${ID}/images/g01-v1`, { token: TOKEN, body: png(1280, 720) });
  const g = (await call('GET', '/api/v1/admin/competitors/items', { sid: admin })).json.items.find((x) => x.id === ID).g[0];
  assert.deepEqual([g.v.u, g.v.dur, g.v.w, g.v.h, g.v.fr.length, g.v.sum], [`/api/v1/admin/competitors/items/${ID}/videos/g01`, 44.2, 1280, 720, 3, 'Opens on the TV, then price card.']);
  assert.deepEqual([g.v.fr[0].w, g.v.fr[0].h], [360, 202]);
  // 아이템 삭제 = 영상도
  assert.equal((await call('DELETE', `/api/v1/admin/competitors/items/${ID}`, { token: TOKEN })).status, 200);
  assert.ok(![...bucket.keys()].some((k) => k.startsWith(`competitors/videos/${ID}/`)));
  assert.equal((await call('GET', `${V}/g01`, { sid: admin })).status, 404);
  // 화면: 자동 재생 없음, preload=metadata
  const html = fs.readFileSync(path.join(__dirname, '..', 'admin', 'competitors', 'index.html'), 'utf8');
  assert.match(html, /<video class="cp-lb-vid" controls preload="metadata"/);
  assert.doesNotMatch(html, /autoplay/);
});

test('privacy: JSON is no-store, images are private (never public cache), errors in logs carry no item id or key', async (t) => {
  const { call, admin } = await setup(t);
  const base = await call('PUT', `/api/v1/admin/competitors/items/${ID}`, { token: TOKEN, body: ITEM });
  assert.equal(base.status, 200);
  await call('PUT', `/api/v1/admin/competitors/items/${ID}/images/g01`, { token: TOKEN, body: png(50, 50) });
  for (const p of ['/api/v1/admin/competitors/items', `/api/v1/admin/competitors/items/${ID}`, '/api/v1/admin/competitors/insights', '/api/v1/admin/competitors/patterns']) {
    const x = await call('GET', p, { sid: admin });
    assert.equal(x.status, 200, p); assert.equal(x.cache, 'no-store', p);
  }
  const im = await call('GET', `/api/v1/admin/competitors/items/${ID}/images/g01?size=thumb`, { sid: admin });
  assert.equal(im.status, 200); assert.match(im.cache, /^private\b/); assert.doesNotMatch(im.cache, /public/);
  assert.equal((await call('GET', `/api/v1/admin/competitors/items/${ID}/images/g01?size=thumb`)).cache, 'no-store', 'refusals are no-store too');
  // 화면 JSON 에는 버킷 주소 · presigned URL 이 없다 — 이미지는 서버 주소(관리자 확인)로만
  const li = await call('GET', '/api/v1/admin/competitors/items', { sid: admin });
  assert.doesNotMatch(li.buf.toString(), /X-Amz-|amazonaws|storageapi|https?:\/\/[^"]*\/competitors\//);
  const warn = t.mock.method(console, 'warn', () => {});
  t.mock.method(cstore, 'putBuffer', async (k) => { throw new Error(`Access Denied for key ${k}`); });
  const r = await call('PUT', `/api/v1/admin/competitors/items/${ID}`, { token: TOKEN, body: ITEM });
  assert.equal(r.status, 502);
  const logged = warn.mock.calls.map((c) => c.arguments.join(' ')).join('\n');
  assert.match(logged, /\[competitors\]/);
  assert.doesNotMatch(logged, new RegExp(ID));
  assert.doesNotMatch(logged, /samsung|lazada/i);
});

test('competitors page: text diet — panel shows the essentials, the rest folds under one "More"', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'admin', 'competitors', 'index.html'), 'utf8');
  const fn = html.slice(html.indexOf('function openIns('), html.indexOf('function closeIns('));
  // the old to-do box only when there are no role actions and the text is not blank
  assert.match(fn, /acts=\(x\.actions\|\|\[\]\)\.length,todo=!acts&&String\(x\.todo\|\|''\)\.trim\(\)/);
  // order: top = big number + badges → middle = evidence photos → bottom = to-dos · evidence line · LG · More · sources
  const at = (k) => { const i = fn.indexOf(k); assert.ok(i > 0, k); return i; };
  const order = ["adOf(x)||bdgOf(x)", 'cp-imd-ev', 'cp-acts-big', 'blk(TT.iEv', 'blk(TT.iLg', 'cp-dmore', 'blk(TT.iSrc'];
  for (let i = 1; i < order.length; i++) assert.ok(at(order[i - 1]) < at(order[i]), order[i - 1] + ' before ' + order[i]);
  // position · leads · change · strategy live only inside the closed <details>
  assert.match(fn, /const more=blk\(TT\.iPos,.*blk\(TT\.iLead,.*blk\(TT\.iChg,.*blk\(TT\.iStr,/);
  assert.match(fn, /<details class="cp-dmore"><summary>/);
  assert.doesNotMatch(fn, /<details class="cp-dmore" open/);
  // no "valid until" anywhere
  assert.doesNotMatch(html, /wValid|cp-valid/);
  for (const k of ['iMore']) assert.equal((html.match(new RegExp(k + ":'", 'g')) || []).length, 5, k + ' in 5 languages');
  // feed card: title · meta · big number + badges · at most 2 actions; no body sentences
  const card = html.slice(html.indexOf("$('ins').innerHTML=INS.map("), html.indexOf("$('ins').querySelectorAll('[data-in]')"));
  assert.match(card, /actsOf\(x,2\)/);
  assert.doesNotMatch(card, /x\.todo|x\.lg|x\.b\b|cp-in-do/);
});

test('competitors page: meta drops "ALL" next to a real value', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'admin', 'competitors', 'index.html'), 'utf8');
  const src = html.match(/const metaOf=x=>\{[^\n]*/)[0];
  const lc = (v) => String(v || '').toLowerCase(), esc = (v) => String(v);
  const brandsOf = (x) => String(x.brand || '').split(/\s*[·,/|]\s*/).filter(Boolean), ccN = (c) => ({ th: '태국' })[lc(c)] || c;
  const metaOf = new Function('lc', 'esc', 'brandsOf', 'ccN', src + '; return metaOf;')(lc, esc, brandsOf, ccN);
  const txt = (x) => metaOf(x).replace(/<\/?bdi>/g, '');
  assert.equal(txt({ brand: '경쟁사 공통', bu: 'ALL' }), '경쟁사 공통');
  assert.equal(txt({ brand: 'Brand A', cc: 'th', bu: 'MS' }), 'Brand A · 태국 · MS');
  assert.equal(txt({ bu: 'ALL' }), 'ALL');
  assert.equal(txt({ brand: 'Brand A', cc: 'all', bu: 'ALL' }), 'Brand A');
});

test('competitors page: insight detail opens in a centered modal (Top 3 too), arrows step, hash keeps it open', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'admin', 'competitors', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'shared', 'clia-ui.css'), 'utf8');
  // one backdrop holding the dialog; outside click closes only when the backdrop itself is clicked
  assert.match(html, /<div class="cp-imd-bg" id="drwBg" hidden><div class="cp-imd" id="drw" role="dialog" aria-modal="true" aria-labelledby="drwT"><\/div><\/div>/);
  assert.match(html, /\$\('drwBg'\)\.addEventListener\('click',e=>\{if\(e\.target===\$\('drwBg'\)\)closeIns\(\)\}\)/);
  assert.doesNotMatch(html, /\$\('drwBg'\)\.onclick=closeIns/, 'a click inside the window must not close it');
  assert.doesNotMatch(html + css, /cp-drw|panel=side|cp-exp\b/, 'no side panel, no inline expand, no compare switch');
  // ~960px wide, at most 90% of the screen, height follows content, scroll inside only; full-screen sheet at 390
  assert.match(css, /\.cp-imd \{ width: min\(960px, 90vw\); max-height: min\(90vh/);
  assert.match(css, /\.cp-imd-bd \{[^}]*overflow-y: auto;/);
  assert.match(css, /\.cp-imd \{ width: 100%; height: 100%; max-height: none; border-radius: 0; \}/);
  // feed cards and Top 3 cards both open it, with their own list for previous/next
  assert.match(html, /openIns\(keysOf\('#ins'\),\+e\.dataset\.in,'feed'\)/);
  assert.match(html, /openIns\(tk,\+e\.dataset\.tp,'top'\)/);
  assert.match(html, /e\.key==='ArrowLeft'\|\|e\.key==='ArrowRight'/);
  assert.match(html, /id="imdP"/); assert.match(html, /id="imdN"/);
  for (const k of ['iPrev', 'iNext']) assert.equal((html.match(new RegExp(k + ":'", 'g')) || []).length, 5, k + ' in 5 languages');
  // URL #insight=<bu>-<idx>; focus goes into the window and back to the card
  assert.match(html, /'#insight='\+CUR\.k/);
  assert.match(html, /\/\^#insight=\(\[A-Za-z\]\+-\\d\+\)\$\//);
  assert.match(html, /\$\('drwX'\)\.focus\(\)/);
  assert.match(html, /\[data-k="'\+c\.k\+'"\]'\);if\(e\)e\.focus\(\)/);
  // Esc closes the big image view first, then the window
  assert.match(html, /if\(!\$\('lb'\)\.hidden\)closeLb\(\);else if\(!\$\('drwBg'\)\.hidden\)closeIns\(\)/);
});
