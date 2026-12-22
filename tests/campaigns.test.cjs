// 캠페인 (2026-12-16, campaigns-routes.js · campaigns-store.js · campaign/index.html) — 합성 계정 · 임시 폴더 · 가짜 그림만. 버킷 · 메일 변수 없음.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { once } = require('node:events');
const express = require('express');

for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|RESEND_|CLIA_MAIL_FROM$|AUTH_ADMIN_EMAILS$)/.test(k)) delete process.env[k];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-cmp-'));
process.env.AUTH_DIR = path.join(TMP, 'auth');
process.env.CAMPAIGNS_DIR = path.join(TMP, 'campaigns');
process.env.CAMPAIGNS_AUTOCRAWL = 'off'; process.env.OBS_SHARED_CRAWL = 'off';   // 진짜 크롤을 띄우지 않는다 (공용 크롤 붙이기는 obs-crawl.test.cjs)
const store = require('../auth/store');
const guard = require('../auth/guard');
const cs = require('../campaigns-store');
const cstore = require('../crawl-store');
const ROOT = path.join(__dirname, '..');

const ACC = [
  { id: 'u_admin', email: 'admin@hsad.co.kr', name: 'Ada Admin', role: 'admin', corps: [] },
  { id: 'u_mth', email: 'manager.th@example.com', name: 'Mana TH', role: 'manager', corps: ['th'] },
  { id: 'u_mth2', email: 'manager2.th@example.com', name: 'Mina TH', role: 'manager', corps: ['th'] },
  { id: 'u_eth', email: 'editor.th@hsad.co.kr', name: 'Eddy TH', role: 'editor', corps: ['th'] },
  { id: 'u_esg', email: 'editor.sg@hsad.co.kr', name: 'Esme SG', role: 'editor', corps: ['sg'] },
  { id: 'u_vth', email: 'viewer.th@example.com', name: 'Vic TH', role: 'viewer', corps: ['th'] },
];

async function setup(t, { accounts = 'on', extra = [], patch = {} } = {}) {
  const keep = {}; for (const k of ['ACCOUNTS', 'AUTH_MODE']) keep[k] = process.env[k];
  t.after(() => { for (const k of Object.keys(keep)) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; } });
  process.env.ACCOUNTS = accounts; process.env.AUTH_MODE = 'on';
  for (const d of [process.env.AUTH_DIR, process.env.CAMPAIGNS_DIR]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  const now = Date.now();
  fs.writeFileSync(path.join(process.env.AUTH_DIR, 'accounts.json'), JSON.stringify({ accounts: [...ACC, ...extra].map((a) => ({ status: 'active', createdAt: now, updatedAt: now, pw: { alg: 'none' }, ...a, ...(patch[a.id] || {}), ...(a.role === 'editor' ? { duties: ['produce'] } : {}) })) }));
  store._reset(); cs._reset();
  const puts = [];
  t.mock.method(cstore, 'putBuffer', async (k) => { puts.push(k); }); t.mock.method(cstore, 'getBuffer', async () => null);
  await store.load();
  const sids = Object.fromEntries([...ACC, ...extra].map((a) => [a.id, store.newSession(a.id)]));
  const a = express(); a.use(express.json()); a.use(guard.middleware); a.use(require('../campaigns-routes').router); a.use(require('../obs-proxy').router);
  a.use('/campaign', express.static(path.join(ROOT, 'campaign')));
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, p, { body, as, raw } = {}) => {
    const r = await fetch(base + p, { method, redirect: 'manual', headers: { ...(raw ? { 'Content-Type': 'image/png' } : body ? { 'Content-Type': 'application/json' } : {}), ...(as ? { Cookie: `${guard.COOKIE}=${sids[as]}` } : {}) }, body: raw || (body ? JSON.stringify(body) : undefined) });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: r.status, json, text, location: r.headers.get('location'), type: r.headers.get('content-type') };
  };
  call.base = base; call.cookie = (as) => `${guard.COOKIE}=${sids[as]}`;
  return { call, puts };
}

// 가짜 PNG (단색) — 크기만 맞으면 된다
function png(w, h) {
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 200); for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const NEW = { name: 'Year-End Mega Sale (sample)', corp: 'th', market: 'Shopee + Lazada', start: '2026-12-26', end: '2027-01-05', reviewBy: '2026-12-22', producer: 'HSAD TH',
  products: [{ model: 'tv-oled65-a', url: 'https://www.lg.com/th/example/tv-oled65-a' }, { model: 'WM-FL12-C', url: 'https://www.lg.com/th/example/wm-fl12-c' }, { model: 'TV-OLED65-A' }],
  kinds: ['banner', 'pdp', 'nope'] };

test('ACCOUNTS off: /campaign/ goes to the hub, the API is closed, nothing written', async (t) => {
  const { call, puts } = await setup(t, { accounts: '' });
  let r = await call('GET', '/campaign/');
  assert.deepEqual([r.status, r.location], [302, '/clia/']);
  for (const [m, p] of [['GET', '/api/v1/campaigns'], ['POST', '/api/v1/campaigns'], ['GET', '/api/v1/campaigns/REQ-1']]) {
    r = await call(m, p, { body: m === 'POST' ? NEW : undefined });
    assert.deepEqual([r.status, r.json && r.json.code], [404, 'accounts_off'], `${m} ${p}`);
  }
  assert.equal(fs.readdirSync(process.env.CAMPAIGNS_DIR).length, 0);
  assert.deepEqual(puts.filter((k) => k.startsWith('campaigns/')), []);
});

test('signed out → 401; the page needs a signed-in account', async (t) => {
  const { call } = await setup(t);
  assert.equal((await call('GET', '/api/v1/campaigns')).status, 401);
  const r = await call('GET', '/campaign/');
  assert.equal(r.status, 302); assert.match(r.location, /^\/clia\/\?next=/);
  assert.equal((await call('GET', '/campaign/', { as: 'u_vth' })).status, 200);
});

test('roles: manager = requester view, editor = producer view, admin = both; only managers register', async (t) => {
  const { call } = await setup(t);
  const me = async (as) => (await call('GET', '/api/v1/campaigns', { as })).json.me;
  assert.deepEqual(await me('u_mth'), { name: 'Mana TH', kind: 'manager', corps: ['th'], canRequest: true, canProduce: false, view: 'requester', both: false });
  assert.deepEqual((await me('u_eth')).view, 'producer');
  assert.equal((await me('u_eth')).canRequest, false);
  assert.deepEqual([(await me('u_admin')).both, (await me('u_admin')).canProduce, (await me('u_admin')).corps.length], [true, true, 5]);
  for (const as of ['u_eth', 'u_vth']) assert.equal((await call('POST', '/api/v1/campaigns', { as, body: NEW })).json.code, 'requester_only', as);
  assert.equal((await call('POST', '/api/v1/campaigns', { as: 'u_mth', body: { ...NEW, corp: 'sg' } })).json.code, 'corp_forbidden');
  assert.equal((await call('POST', '/api/v1/campaigns', { as: 'u_mth', body: { ...NEW, end: '2026-12-01' } })).json.code, 'period_invalid');
  assert.equal((await call('POST', '/api/v1/campaigns', { as: 'u_mth', body: { ...NEW, products: [] } })).json.code, 'products_required');
  assert.equal((await call('POST', '/api/v1/campaigns', { as: 'u_mth', body: { ...NEW, kinds: [] } })).json.code, 'contents_required');
  assert.equal((await call('POST', '/api/v1/campaigns', { as: 'u_mth', body: { ...NEW, products: [{ model: 'X1', url: 'https://evil.example/x' }] } })).json.code, 'products_required');
});

test('full loop: register → produce → send → comment + request changes → fix → approve one → approve campaign; undo', async (t) => {
  const { call, puts } = await setup(t);
  let r = await call('POST', '/api/v1/campaigns', { as: 'u_mth', body: NEW });
  assert.equal(r.status, 201);
  let c = r.json.campaign;
  assert.equal(c.id, 'REQ-1');
  assert.deepEqual(Object.keys(c.contents), ['banner', 'pdp'], 'unknown kinds dropped, order kept');
  assert.deepEqual(c.products.map((p) => p.model), ['TV-OLED65-A', 'WM-FL12-C'], 'models upper-cased, duplicates dropped');
  assert.deepEqual([c.requester.displayName, c.contents.banner.status, c.log[0].act], ['Mana TH', 'not_started', 'registered']);
  assert.ok(puts.includes('campaigns/campaigns.json'));

  // 다른 법인 · 남의 법인 제작자는 못 본다
  assert.equal((await call('GET', '/api/v1/campaigns', { as: 'u_esg' })).json.campaigns.length, 0);
  assert.equal((await call('GET', '/api/v1/campaigns/REQ-1', { as: 'u_esg' })).status, 404);

  // 제작자: 매니저는 못 올린다 · 그림만 · 칸 · 같은 칸은 바꾼다
  assert.equal((await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/draft?name=pc.png&slot=pc', { as: 'u_mth', raw: png(1200, 300) })).json.code, 'producer_only');
  assert.equal((await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/draft?name=a.txt', { as: 'u_eth', raw: Buffer.from('hello world, not an image at all') })).json.code, 'image_only');
  r = await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/draft?name=pc-old.png&slot=pc', { as: 'u_eth', raw: png(1000, 300) });
  assert.equal(r.status, 201);
  r = await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/draft?name=ID-banner-PC.png&slot=pc', { as: 'u_eth', raw: png(1200, 300) });
  r = await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/draft?name=ID-banner-MO.png&slot=mo', { as: 'u_eth', raw: png(702, 320) });
  c = r.json.campaign;
  assert.deepEqual(c.contents.banner.draft.map((f) => [f.slot, f.w, f.h]), [['pc', 1200, 300], ['mo', 702, 320]]);
  assert.equal(c.contents.banner.status, 'in_progress');
  const img = await call('GET', c.contents.banner.draft[0].url, { as: 'u_mth' });
  assert.deepEqual([img.status, img.type], [200, 'image/png']);
  assert.equal((await call('GET', c.contents.banner.draft[0].url, { as: 'u_esg' })).status, 404, 'other corporation cannot read the file');

  // 검수 요청
  assert.equal((await call('POST', '/api/v1/campaigns/REQ-1/send', { as: 'u_eth', body: { kinds: ['pdp'] } })).json.code, 'nothing_to_send');
  r = await call('POST', '/api/v1/campaigns/REQ-1/send', { as: 'u_eth', body: { kinds: ['banner'] } });
  assert.deepEqual(r.json.sent, ['banner v1']);
  c = r.json.campaign;
  assert.deepEqual([c.contents.banner.status, c.contents.banner.versions.length, c.contents.banner.draft.length], ['in_review', 1, 0]);
  assert.equal((await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/draft?slot=pc', { as: 'u_eth', raw: png(1200, 300) })).json.code, 'content_locked');

  // 요청자: 캠페인 승인은 PDP 가 아직이라 막힌다
  r = await call('POST', '/api/v1/campaigns/REQ-1/review', { as: 'u_mth', body: { state: 'approved' } });
  assert.deepEqual([r.status, r.json.code, r.json.kinds], [409, 'contents_not_ready', ['pdp']]);
  // 코멘트 없이 수정 요청은 안 된다 · 코멘트 → 수정 요청
  assert.equal((await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/review', { as: 'u_mth', body: { state: 'changes' } })).json.code, 'comment_required');
  assert.equal((await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/comments', { as: 'u_eth', body: { x: 1, y: 1, text: 'x' } })).json.code, 'requester_only');
  r = await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/comments', { as: 'u_mth', body: { x: 30, y: 140, f: 1, text: 'MO: make the logo bigger' } });
  const cm = r.json.campaign.contents.banner.versions[0].comments[0];
  assert.deepEqual([cm.x, cm.y, cm.f, cm.mine, cm.sent, 'byId' in cm], [30, 100, 1, true, false, false]);
  assert.equal((await call('DELETE', `/api/v1/campaigns/REQ-1/contents/banner/comments/${cm.id}`, { as: 'u_mth2' })).status, 404, 'only the author deletes');
  // markup: a box stays inside the image, a broken shape becomes a pin; own unsent comments can be deleted
  const drawn = [];
  for (const shape of [{ t: 'box', w: 90, h: 20 }, { t: 'pen', p: [[1, 2], [3.14, 400]] }, { t: 'svg', p: '<b>' }]) {
    const x = (await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/comments', { as: 'u_mth', body: { x: 40, y: 10, f: 0, text: 'draw', shape } })).json; drawn.push(x.campaign.contents.banner.versions[0].comments.at(-1)); }
  assert.deepEqual(drawn.map((m) => m.shape), [{ t: 'box', w: 60, h: 20 }, { t: 'pen', p: [[1, 2], [3.1, 100]] }, undefined]);
  for (const m of drawn) assert.equal((await call('DELETE', `/api/v1/campaigns/REQ-1/contents/banner/comments/${m.id}`, { as: 'u_mth' })).status, 200);
  const fixUrl = `/api/v1/campaigns/REQ-1/contents/banner/comments/${cm.id}/fixed`;
  assert.equal((await call('POST', fixUrl, { as: 'u_eth', body: { fixed: true } })).json.code, 'not_in_changes');
  r = await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/review', { as: 'u_mth', body: { state: 'changes' } });
  c = r.json.campaign;
  assert.deepEqual([c.contents.banner.status, c.contents.banner.versions[0].review.state, c.contents.banner.versions[0].comments[0].sent, c.canUndo], ['changes', 'changes', true, true]);
  // 되돌리기 (나만) → 다시 수정 요청
  assert.equal((await call('POST', '/api/v1/campaigns/REQ-1/undo', { as: 'u_mth2' })).json.code, 'nothing_to_undo');
  r = await call('POST', '/api/v1/campaigns/REQ-1/undo', { as: 'u_mth' });
  assert.deepEqual([r.json.campaign.contents.banner.status, r.json.campaign.contents.banner.versions[0].review], ['in_review', null]);
  await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/review', { as: 'u_mth', body: { state: 'changes', note: 'See pin 1' } });
  // the producer ticks comments off while fixing; the requester cannot
  assert.equal((await call('POST', fixUrl, { as: 'u_mth', body: { fixed: true } })).json.code, 'producer_only');
  assert.equal((await call('POST', fixUrl, { as: 'u_eth', body: { fixed: true } })).json.campaign.contents.banner.versions[0].comments[0].fixed, true);
  assert.equal('fixed' in (await call('POST', fixUrl, { as: 'u_eth', body: { fixed: false } })).json.campaign.contents.banner.versions[0].comments[0], false);

  // 제작자: 고쳐서 v2 · PDP 도 v1
  await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/draft?name=pc.png&slot=pc', { as: 'u_eth', raw: png(1200, 300) });
  await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/draft?name=mo.png&slot=mo', { as: 'u_eth', raw: png(702, 320) });
  for (const m of ['tv-oled65-a', 'wm-fl12-c']) await call('POST', `/api/v1/campaigns/REQ-1/contents/pdp/draft?name=pdp-${m}.png&slot=${m}`, { as: 'u_eth', raw: png(860, 1100) });
  r = await call('POST', '/api/v1/campaigns/REQ-1/send', { as: 'u_eth', body: { kinds: ['banner', 'pdp'] } });
  assert.deepEqual(r.json.sent, ['banner v2', 'pdp v1']);
  assert.equal((await call('POST', '/api/v1/campaigns/REQ-1/undo', { as: 'u_mth' })).json.code, 'nothing_to_undo', 'cannot undo once a new version arrived');

  // 배너 하나 승인 → 캠페인 승인 (남은 PDP)
  r = await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/review', { as: 'u_mth', body: { state: 'approved' } });
  assert.equal(r.json.campaign.contents.banner.status, 'approved');
  r = await call('POST', '/api/v1/campaigns/REQ-1/review', { as: 'u_mth', body: { state: 'approved' } });
  c = r.json.campaign;
  assert.deepEqual(Object.values(c.contents).map((x) => x.status), ['approved', 'approved']);
  assert.deepEqual(c.log.map((l) => l.act), ['registered', 'sent', 'requested changes', 'undid', 'requested changes', 'sent', 'approved', 'approved']);
  assert.equal((await call('POST', '/api/v1/campaigns/REQ-1/review', { as: 'u_mth', body: { state: 'approved' } })).json.code, 'nothing_in_review');

  // 재시작 뒤에도 남는다 (파일에서 다시 읽기)
  cs._reset();
  r = await call('GET', '/api/v1/campaigns/REQ-1', { as: 'u_vth' });
  assert.deepEqual([r.status, r.json.campaign.contents.pdp.versions[0].files.length, r.json.me.canRequest], [200, 2, false]);
});

test('campaign request changes needs picked contents + a note', async (t) => {
  const { call } = await setup(t);
  await call('POST', '/api/v1/campaigns', { as: 'u_mth', body: { ...NEW, kinds: ['gallery', 'banner'] } });
  for (const k of ['gallery', 'banner']) { await call('POST', `/api/v1/campaigns/REQ-1/contents/${k}/draft?slot=a`, { as: 'u_eth', raw: png(10, 10) }); }
  await call('POST', '/api/v1/campaigns/REQ-1/send', { as: 'u_eth', body: { kinds: ['gallery', 'banner'] } });
  assert.equal((await call('POST', '/api/v1/campaigns/REQ-1/review', { as: 'u_mth', body: { state: 'changes', kinds: ['banner'] } })).json.code, 'note_required');
  assert.equal((await call('POST', '/api/v1/campaigns/REQ-1/review', { as: 'u_mth', body: { state: 'changes', note: 'x', kinds: [] } })).json.code, 'kinds_required');
  // Review by campaign (2026-12-22): comments on every picked content are enough without a note
  await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/comments', { as: 'u_mth', body: { x: 1, y: 1, text: 'Smaller' } });
  assert.equal((await call('POST', '/api/v1/campaigns/REQ-1/review', { as: 'u_mth', body: { state: 'changes', kinds: ['banner', 'gallery'] } })).json.code, 'note_required', 'gallery has no comment');
  const part = (await call('POST', '/api/v1/campaigns/REQ-1/review', { as: 'u_mth', body: { state: 'changes', kinds: ['banner'] } })).json.campaign;
  assert.deepEqual([part.contents.banner.status, part.contents.gallery.status, part.contents.banner.versions[0].comments[0].sent], ['changes', 'in_review', true]);
  assert.equal((await call('POST', '/api/v1/campaigns/REQ-1/review', { as: 'u_mth', body: { state: 'approved', kinds: ['banner'] } })).json.code, 'kinds_required', 'not in review');
  assert.deepEqual(Object.values((await call('POST', '/api/v1/campaigns/REQ-1/review', { as: 'u_mth', body: { state: 'approved', kinds: ['gallery'] } })).json.campaign.contents).map((x) => x.status).sort(), ['approved', 'changes'], 'picked contents only');
  for (let i = 0; i < 2; i++) await call('POST', '/api/v1/campaigns/REQ-1/undo', { as: 'u_mth' });
  const r = await call('POST', '/api/v1/campaigns/REQ-1/review', { as: 'u_mth', body: { state: 'changes', note: 'Use the new key visual', kinds: ['banner', 'gallery'] } });
  const c = r.json.campaign;
  assert.deepEqual([c.contents.gallery.status, c.contents.banner.status], ['changes', 'changes']);
  assert.equal(c.contents.banner.versions[0].comments.at(-1).text, 'Use the new key visual');
});

test('brief + due per content + notifications both ways (inbox + mail stub, no real mail)', async (t) => {
  const { call } = await setup(t);
  const routes = require('../campaigns-routes');
  const mails = []; routes.setMailer(async (p) => { mails.push(p); }); t.after(() => routes.setMailer(null));
  const body = { ...NEW, kinds: ['banner', 'pdp'], brief: 'Year-end sale.\nHeadline: Up to 40% off.\x07', refs: ['https://example.com/guide', 'http://no.example.com', 'https://example.com/guide'], dues: { pdp: '2026-12-20' } };
  assert.equal((await call('POST', '/api/v1/campaigns', { as: 'u_mth', body: { ...body, dues: { pdp: '20/12' } } })).json.code, 'due_invalid');
  let r = await call('POST', '/api/v1/campaigns', { as: 'u_mth', body });
  assert.equal(r.status, 201);
  let c = r.json.campaign;
  assert.equal(c.brief, 'Year-end sale.\nHeadline: Up to 40% off.', 'line breaks kept, control chars dropped');
  assert.deepEqual(c.refs, ['https://example.com/guide'], 'https only, no duplicates');
  assert.deepEqual([c.contents.banner.due, c.contents.pdp.due, c.reviewBy], ['2026-12-22', '2026-12-20', '2026-12-20'], 'due = Contents due unless set per content; reviewBy = first due');

  // 등록 → 그 법인 에디터에게 (다른 법인 · 요청자 본인은 아님)
  const inbox = async (as) => (await call('GET', '/api/v1/campaigns', { as })).json.inbox;
  let ib = await inbox('u_eth');
  assert.deepEqual([ib.unread, ib.items[0].ev, ib.items[0].cmp, ib.items[0].by], [1, 'registered', 'REQ-1', 'Mana TH']);
  assert.equal((await inbox('u_esg')).unread, 0);
  assert.equal((await inbox('u_mth')).unread, 0);
  assert.deepEqual(mails.map((m) => m.to[0]), ['editor.th@hsad.co.kr']);
  assert.match(mails[0].subject, /New request · REQ-1/);
  assert.match(mails[0].text, /\/home\/#work\/REQ-1/);

  // 검수 요청 → 요청자에게
  await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/draft?name=pc.png&slot=pc', { as: 'u_eth', raw: png(1200, 300) });
  await call('POST', '/api/v1/campaigns/REQ-1/send', { as: 'u_eth', body: { kinds: ['banner'] } });
  ib = await inbox('u_mth');
  assert.deepEqual([ib.unread, ib.items[0].ev, ib.items[0].kinds], [1, 'sent', ['banner']]);
  assert.match(mails[1].text, /\/home\/#review\/REQ-1/);
  c = (await call('GET', '/api/v1/campaigns/REQ-1', { as: 'u_mth' })).json.campaign;
  assert.equal(c.contents.banner.versions[0].byId, undefined, 'account ids stay on the server');

  // 수정 요청 → 보낸 제작자에게
  await call('POST', '/api/v1/campaigns/REQ-1/contents/banner/review', { as: 'u_mth', body: { state: 'changes', note: 'Bigger price' } });
  ib = await inbox('u_eth');
  assert.deepEqual([ib.unread, ib.items[0].ev], [2, 'changes']);

  // 읽음
  r = await call('POST', '/api/v1/campaigns/inbox/read', { as: 'u_eth', body: { ids: [ib.items[0].id] } });
  assert.equal(r.json.inbox.unread, 1);
  r = await call('POST', '/api/v1/campaigns/inbox/read', { as: 'u_eth', body: {} });
  assert.equal(r.json.inbox.unread, 0);

  // 브리프 · 마감 고치기 — 요청자만 · 제작자에게 알림
  assert.equal((await call('PATCH', '/api/v1/campaigns/REQ-1', { as: 'u_eth', body: { brief: 'x' } })).json.code, 'requester_only');
  assert.equal((await call('PATCH', '/api/v1/campaigns/REQ-1', { as: 'u_mth', body: { dues: { pdp: 'soon' } } })).json.code, 'due_invalid');
  r = await call('PATCH', '/api/v1/campaigns/REQ-1', { as: 'u_mth', body: { brief: 'New brief', dues: { pdp: '2026-12-19', gallery: '2026-12-01' } } });
  assert.deepEqual(r.json.changed, ['brief', 'pdp due 2026-12-19'], 'kinds not in the campaign are ignored');
  assert.deepEqual([r.json.campaign.brief, r.json.campaign.reviewBy, r.json.campaign.log.at(-1).act], ['New brief', '2026-12-19', 'updated']);
  ib = await inbox('u_eth');
  assert.deepEqual([ib.unread, ib.items[0].ev, ib.items[0].kinds], [1, 'updated', ['pdp']]);
  r = await call('PATCH', '/api/v1/campaigns/REQ-1', { as: 'u_mth', body: { brief: 'New brief' } });
  assert.deepEqual(r.json.changed, []);
  assert.equal((await inbox('u_eth')).unread, 1, 'no change → no notification');
  assert.equal(mails.length, 4);
  assert.ok(mails.every((m) => /REQ-1/.test(m.subject) && m.html && m.text));
});

test('request (12/17): send to the agency picked by company, custom product columns, period optional', async (t) => {
  const { call } = await setup(t, { patch: { u_eth: { corporation: 'hsad' } },
    extra: [{ id: 'u_eth2', email: 'maker.th@example.com', name: 'Mo Maker', role: 'editor', corps: ['th'], corporation: 'other', company: 'Sample Studio' }] });
  const routes = require('../campaigns-routes');
  const mails = []; routes.setMailer(async (p) => { mails.push(p); }); t.after(() => routes.setMailer(null));
  let r = await call('GET', '/api/v1/campaigns', { as: 'u_mth' });
  assert.deepEqual(r.json.agencies.th, [{ name: 'HSAD', n: 1 }, { name: 'Sample Studio', n: 1 }], 'Send to = companies from sign-up, HSAD first');
  assert.deepEqual((await call('GET', '/api/v1/campaigns', { as: 'u_eth' })).json.agencies, {}, 'only requesters get the list');
  const body = { name: '5 PDPs for new OLED (sample)', corp: 'th', producer: 'Sample Studio', reviewBy: '2026-12-24', kinds: ['pdp'], brief: 'PDP only',
    cols: ['Sale price', 'sale price', 'Model', 'Benefit'],
    products: [{ model: 'oled65-x', url: 'https://www.lg.com/th/example/oled65-x', x: { 'Sale price': '49,990', Benefit: 'Free wall mount', Other: 'dropped' } }] };
  r = await call('POST', '/api/v1/campaigns', { as: 'u_mth', body });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const c = r.json.campaign;
  assert.deepEqual([c.id, c.start, c.end, c.producer], ['REQ-1', '', '', 'Sample Studio'], 'no campaign period needed');
  assert.equal(c.mine, true, 'my request');
  assert.equal((await call('GET', '/api/v1/campaigns', { as: 'u_mth2' })).json.campaigns[0].mine, false, 'same corp, other manager: not mine');
  assert.deepEqual(c.cols, ['Sale price', 'Benefit'], 'no duplicates, no built-in names');
  assert.deepEqual(c.products[0].x, { 'Sale price': '49,990', Benefit: 'Free wall mount' }, 'only known columns kept');
  assert.equal((await call('GET', '/api/v1/campaigns', { as: 'u_eth2' })).json.inbox.unread, 1, 'the picked agency gets it');
  assert.equal((await call('GET', '/api/v1/campaigns', { as: 'u_eth' })).json.inbox.unread, 0, 'other agency does not');
  assert.deepEqual(mails.map((m) => m.to[0]), ['maker.th@example.com']);
  assert.equal((await call('POST', '/api/v1/campaigns', { as: 'u_mth', body: { ...body, reviewBy: '' } })).json.code, 'due_required');
  assert.equal((await call('POST', '/api/v1/campaigns', { as: 'u_mth', body: { ...body, start: '2026-12-30', end: '2026-12-20' } })).json.code, 'period_invalid');
});

test('page: one file, CLIA css, no external script, OBS inside CLIA through /obs/ (no new tab, no OBS repo change)', () => {
  const html = fs.readFileSync(path.join(ROOT, 'campaign', 'index.html'), 'utf8');
  assert.match(html, /\/shared\/clia-ui\.css/);
  assert.doesNotMatch(html, /<script[^>]+src="https?:/, 'no CDN scripts');
  assert.match(html, /<iframe src=/, 'OBS shows inside CLIA');
  assert.doesNotMatch(html, /window\.open\(/, 'no new tab for OBS');
  assert.match(html, /\/obs\/__clia_boot\.html/);
  assert.doesNotMatch(html, /retail-obs-content-builder/, 'OBS address lives on the server (OBS_UPSTREAM)');
  // 2026-12-16 장혁님 개선 요청: 이름이 보이는 메뉴 · 지금 할 일 한 줄 · 여는 중 표시 · ⋯ 메뉴 · 수정 요청 뒤 이어 가기 · 제품 URL 채우기
  assert.match(html, /<nav class="clia-rail labeled">/);
  assert.match(html, /id="obsLoad"/);
  assert.match(html, /data-more aria-haspopup="menu"/);
  assert.match(html, /lg-retail-obs-drafts/);
  assert.match(html, /data-fillurls/);
  assert.match(html, /data-bell aria-haspopup="menu"/, 'notification bell');
  assert.match(html, /type="date" data-due="\$\{k\}"/, 'a due date on every content (2026-12-22)');
  assert.match(html, /data-addurls/, 'add many products inline');
  assert.match(html, /data-addcol>\+ Add column</, 'users add product columns');
  assert.match(html, />Send to \$\{esc\(d\.producer/, 'send button names the agency');
  assert.match(html, /<title>CLIA · Requests<\/title>/);
  assert.match(html, /function vHome\(\) \{/, 'one list, on Home (2026-12-17 Requests merged into Home)');
  assert.doesNotMatch(html, /All requests|'My requests'/, 'no duplicate list pages');
  assert.match(html, /data-scopesel aria-label="Show"><option value="mine"/, 'Mine / Everyone');
  assert.match(html, /View only/, 'viewers only look');
  // 2026-12-18: Home = G 안 — 상태 칸 5개 (거르기) + 콘텐츠 한 줄씩 표
  assert.match(html, /data-stf="\$\{s\}"/, 'status boxes filter the table');
  assert.match(html, /<script src="\/shared\/status\.js"><\/script>/, 'status names from the shared file');
  assert.doesNotMatch(html, /data-goreq|See all/, 'Home = the list itself — no links to another list (2026-12-17)');
  assert.match(html, /homeList\(\)\.reduce\(\(a, c\) => a \+ Object\.values\(c\.contents\)\.filter\(x => x\.status === 'in_review'\)\.length, 0\)/, 'Home badge = contents that wait for the requester (= Needs you)');
  assert.match(html, /data-editbrief/);
  assert.match(html, /style="display:flex;align-items:center;gap:14px;/, 'LG logo and title do not touch');
  const auth = fs.readFileSync(path.join(ROOT, 'clia', 'clia-auth.js'), 'utf8');
  assert.match(auth, /if \(ck && !N\.asked\)/, 'Home count in the hub menu — only requester / producer / admin (not viewer)');
});

test('OBS relay /obs/: signed-in only, fixed upstream, no CLIA cookies out, no OBS cookies in, top bar hidden', async (t) => {
  const { call } = await setup(t);
  require('../obs-proxy')._cache.clear();
  const seen = [];
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  global.fetch = async (url, o = {}) => {
    if (!String(url).startsWith('https://obs.example.test')) return realFetch(url, o);
    seen.push({ url: String(url), headers: o.headers || {}, method: o.method, body: o.body ? Buffer.from(o.body).toString() : '' });
    const html = String(url).endsWith('/') || /\/\?/.test(String(url));
    return new Response(html ? '<html><head><title>OBS</title></head><body><header class="h-16 border-b"></header></body></html>' : 'console.log(1)',
      { status: 200, headers: { 'content-type': html ? 'text/html' : 'text/javascript', 'set-cookie': 'obs=1', 'x-frame-options': 'DENY' } });
  };
  const keep = process.env.OBS_UPSTREAM; process.env.OBS_UPSTREAM = 'https://obs.example.test';
  t.after(() => { if (keep === undefined) delete process.env.OBS_UPSTREAM; else process.env.OBS_UPSTREAM = keep; });

  // 로그인 안 하면 막힘
  let r = await call('GET', '/obs/');
  assert.equal(r.status, 302);
  assert.equal(seen.length, 0);
  // 화면: 위쪽 바 숨김 style 이 들어간다 · OBS 쿠키 · 프레임 막기 머리는 안 넘어온다
  const raw = await fetch(call.base + '/obs/?from=clia', { headers: { Cookie: call.cookie('u_eth') } });
  const txt = await raw.text();
  assert.equal(raw.status, 200);
  assert.match(txt, /<style id="clia-embed">header\.h-16\.border-b\{position:fixed/);
  assert.match(txt, /div\.shrink-0\.w-16\[class~="group\/rail"\]\{display:none!important\}/, 'OBS left menu hidden inside CLIA');
  assert.equal(raw.headers.get('set-cookie'), null);
  assert.equal(raw.headers.get('x-frame-options'), null);
  assert.equal(seen[0].url, 'https://obs.example.test/?from=clia');
  assert.ok(!Object.keys(seen[0].headers).some((h) => /cookie|authorization/i.test(h)), 'CLIA cookie never sent to OBS');
  // 파일 · API: 경로만 붙인다
  await fetch(call.base + '/obs/assets/index.js', { headers: { Cookie: call.cookie('u_eth') } });
  assert.equal(seen[1].url, 'https://obs.example.test/assets/index.js');
  // 빌드 파일은 한 번만 받아 둔다 (다음부터 바로) · 브라우저도 오래 갖고 있게
  r = await fetch(call.base + '/obs/assets/index.js', { headers: { Cookie: call.cookie('u_eth') } });
  assert.equal(r.status, 200); assert.equal(await r.text(), 'console.log(1)');
  assert.match(r.headers.get('cache-control'), /immutable/);
  assert.equal(seen.length, 2, 'cached asset is not relayed again');
  await fetch(call.base + '/obs/api/crawl-page', { method: 'POST', headers: { Cookie: call.cookie('u_eth'), 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'https://www.lg.com/th/example/x' }) });
  assert.deepEqual([seen[2].method, seen[2].url, JSON.parse(seen[2].body).url], ['POST', 'https://obs.example.test/api/crawl-page', 'https://www.lg.com/th/example/x']);
  // 다른 호스트로는 못 간다
  r = await fetch(call.base + '/obs//evil.example/x', { headers: { Cookie: call.cookie('u_eth') } });
  assert.equal(r.status, 400);
  // 서비스 워커 · 시작 페이지는 CLIA 것
  r = await fetch(call.base + '/obs/__clia_sw.js', { headers: { Cookie: call.cookie('u_eth') } });
  assert.equal(r.headers.get('service-worker-allowed'), '/obs/');
  assert.match(await r.text(), /'\/obs' \+ u\.pathname/);
  assert.equal(seen.length, 3, 'sw / boot are not relayed');
});

test('OBS embed (12/18 option C): work saved per request · content · SKU on the server, CLIA crawl as product data', async (t) => {
  const { call, puts } = await setup(t);
  let r = await call('POST', '/api/v1/campaigns', { as: 'u_mth', body: { ...NEW, kinds: ['gallery', 'banner'] } });
  assert.equal(r.status, 201);
  const W = (slot) => `/api/v1/campaigns/REQ-1/contents/gallery/obs-work?slot=${slot}`;
  const work = { builder: 'thumbnail-bulk', title: 'REQ-1 · Gallery · TV-OLED65-A', lang: 'en', schemaVersion: 1, payload: { slotId: 'default', phase: 'list', items: [{ id: 'a' }] } };
  // 제작자만 · 모양이 맞아야
  assert.equal((await call('PUT', W('tv-oled65-a'), { as: 'u_mth', body: work })).json.code, 'producer_only');
  assert.equal((await call('GET', W('tv-oled65-a'), { as: 'u_esg' })).status, 404, 'other corporation');
  assert.equal((await call('PUT', W('tv-oled65-a'), { as: 'u_eth', body: { builder: 'x' } })).json.code, 'work_invalid');
  assert.equal((await call('GET', W('tv-oled65-a'), { as: 'u_eth' })).json.work, null, 'nothing saved yet');
  // 저장 → 같은 SKU 는 덮어쓰기 · 다른 SKU 는 따로
  r = await call('PUT', W('tv-oled65-a'), { as: 'u_eth', body: work });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.campaign.contents.gallery.status, Object.keys(r.json.campaign.contents.gallery.works)], ['in_progress', ['tv-oled65-a']]);
  assert.ok(puts.includes('campaigns/files/REQ-1/work-gallery-tv-oled65-a.json'), 'kept in the bucket too');
  await call('PUT', W('tv-oled65-a'), { as: 'u_eth', body: { ...work, payload: { phase: 'generate' } } });
  await call('PUT', W('wm-fl12-c'), { as: 'u_eth', body: work });
  r = await call('GET', W('tv-oled65-a'), { as: 'u_eth' });
  assert.deepEqual([r.json.work.builder, r.json.work.payload.phase], ['thumbnail-bulk', 'generate']);
  assert.equal((await call('GET', W('wm-fl12-c'), { as: 'u_eth' })).json.work.payload.phase, 'list');
  assert.equal((await call('GET', W('../../campaigns'), { as: 'u_eth' })).json.work, null, 'slot cannot leave the folder');
  // 검수 중이면 못 고친다
  await call('POST', '/api/v1/campaigns/REQ-1/contents/gallery/draft?name=a.png&slot=tv-oled65-a', { as: 'u_eth', raw: png(1200, 1200) });
  await call('POST', '/api/v1/campaigns/REQ-1/send', { as: 'u_eth', body: { kinds: ['gallery'] } });
  assert.equal((await call('PUT', W('tv-oled65-a'), { as: 'u_eth', body: work })).json.code, 'content_locked');
  // 제품 데이터: 크롤 결과가 없으면 비어 있다 (OBS 가 /obs/api/crawl-page 로 부른다)
  r = await call('GET', '/api/v1/campaigns/REQ-1/obs-products?models=TV-OLED65-A', { as: 'u_eth' });
  assert.deepEqual(r.json, { products: {} });
  assert.equal((await call('GET', '/api/v1/campaigns/REQ-1/obs-products', { as: 'u_mth' })).json.code, 'producer_only');
});

test('OBS embed page: gallery, banner and shop-in-shop open with ?embed=clia and talks by message (same origin, this iframe only); others keep page scripting', () => {
  const html = fs.readFileSync(path.join(ROOT, 'campaign', 'index.html'), 'utf8');
  assert.match(html, /const EMBED_KINDS = \['gallery', 'banner', 'shopinshop'\];/);
  assert.match(html, /shopinshop: \['sis-store-modules'\]/, 'shop-in-shop resumes its one page');
  // 샵인샵 = 요청 하나에 페이지 하나 (12/18): 섹션 칸 5개 대신 page-01 … · 다시 만들면 페이지 전체를 바꾼다
  assert.doesNotMatch(html, /const SECTIONS =/);
  assert.match(html, /const PAGE_RE = \/\^page-\\d\{2,3\}\$\/;/);
  assert.match(html, /if \(kind === 'shopinshop'\) \{ await clearPage\(cid\); cur = null; \}/);
  assert.match(html, /banner: \['id-banner-default', 'id-banner-promotion'\]/, 'banner resumes either version');
  assert.match(html, /'\/obs\/\?embed=clia' : '\/obs\/\?from=clia'/);
  assert.match(html, /e\.source !== w \|\| e\.origin !== location\.origin/, 'only the open builder, only same origin');
  assert.match(html, /postMessage\(\{ source: 'clia', v: 1, \.\.\.m \}, location\.origin\)/, 'target origin is fixed');
  assert.match(html, /falling back to page scripting/, 'OBS without embed still works');
  assert.match(html, /if \(UI\.obsEmbed\) return false;/, 'no Save for Later clicking in embed');
});

test('PDP: one HTML per product → send needs all → comment on a text → only that product is made again, the others are carried', async (t) => {
  const { call } = await setup(t);
  await call('POST', '/api/v1/campaigns', { as: 'u_mth', body: NEW });
  const B = '/api/v1/campaigns/REQ-1', html = (s) => Buffer.from(`<meta charset="utf-8">\n<div style="max-width:800px"><h2>${s}</h2><script>alert(1)</script></div>`);
  const up = (slot, buf, kind = 'pdp') => call('POST', `${B}/contents/${kind}/draft?name=${slot}.html&slot=${slot}`, { as: 'u_eth', raw: buf });
  assert.equal((await up('pc', html('x'), 'banner')).json.code, 'image_only', 'HTML only for PDP');
  assert.equal((await up('other-model', html('x'))).json.code, 'html_only', 'not a product of this request');
  assert.equal((await up('wm-fl12-c', Buffer.from('just words'))).json.code, 'html_only');
  assert.equal((await up('wm-fl12-c', Buffer.from('<div>\0</div>'))).json.code, 'html_only', 'binary');
  let r = await up('WM-FL12-C', html('Washer'));
  assert.equal(r.status, 201);
  let p = r.json.campaign.contents.pdp;
  assert.deepEqual([p.items.map((x) => [x.model, x.state]), p.ready], [[['TV-OLED65-A', 'todo'], ['WM-FL12-C', 'added']], false]);
  assert.equal((await call('POST', B + '/send', { as: 'u_eth', body: { kinds: ['pdp'] } })).json.code, 'pdp_incomplete');
  p = (await up('tv-oled65-a', html('TV'))).json.campaign.contents.pdp;
  assert.equal(p.ready, true);
  // the file: never runs scripts on its own address
  const f = await fetch(call.base + p.draft[0].url, { headers: { Cookie: call.cookie('u_mth') } });
  assert.match(f.headers.get('content-type'), /^text\/html/);
  assert.match(f.headers.get('content-security-policy'), /^sandbox; default-src 'none'/); assert.doesNotMatch(f.headers.get('content-security-policy'), /allow-scripts|script-src/);
  assert.equal(f.headers.get('x-content-type-options'), 'nosniff');
  r = await call('POST', B + '/send', { as: 'u_eth', body: { kinds: ['pdp'] } });
  assert.deepEqual(r.json.campaign.contents.pdp.versions[0].files.map((x) => x.slot), ['tv-oled65-a', 'wm-fl12-c'], 'order of the request');
  // comment on what was selected; bad targets are dropped, the comment stays
  const say = (b) => call('POST', B + '/contents/pdp/comments', { as: 'u_mth', body: { f: 1, x: 12.345, y: 3.456, text: 'Write it in capitals', ...b } });
  assert.equal((await say({ el: { kind: 'text', path: [0, 0], label: 'Washer', html: '<b>' } })).status, 201);
  r = await say({ el: { kind: 'text', path: ['0', -1], label: 'x' } });
  p = r.json.campaign.contents.pdp;
  assert.deepEqual(p.versions[0].comments.map((m) => [m.x, m.y, m.el || null]), [[12.35, 3.46, { path: [0, 0], kind: 'text', label: 'Washer' }], [12.35, 3.46, null]]);
  r = await call('POST', B + '/contents/pdp/review', { as: 'u_mth', body: { state: 'changes' } });
  p = r.json.campaign.contents.pdp;
  assert.deepEqual([p.items.map((x) => [x.state, x.n]), p.ready], [[['same', 0], ['fix', 2]], false]);
  await up('tv-oled65-a', html('TV again'));
  assert.equal((await call('POST', B + '/send', { as: 'u_eth', body: { kinds: ['pdp'] } })).json.code, 'pdp_incomplete', 'the commented product is not fixed');
  await call('DELETE', `${B}/contents/pdp/draft/${(await call('GET', B, { as: 'u_eth' })).json.campaign.contents.pdp.draft[0].id}`, { as: 'u_eth' });
  p = (await up('wm-fl12-c', html('WASHER'))).json.campaign.contents.pdp;
  assert.deepEqual([p.items.map((x) => x.state), p.ready], [['same', 'added'], true]);
  p = (await call('POST', B + '/send', { as: 'u_eth', body: { kinds: ['pdp'] } })).json.campaign.contents.pdp;
  assert.deepEqual(p.versions[1].files.map((x) => x.slot), ['tv-oled65-a', 'wm-fl12-c']);
  assert.equal(p.versions[1].files[0].id, p.versions[0].files[0].id, 'the TV is the same file'); assert.notEqual(p.versions[1].files[1].id, p.versions[0].files[1].id);
});

test('Real requests only (2026-12-22): product pages must be of the request corporation, no sample button, the sender or an admin can delete', async (t) => {
  const { call } = await setup(t);
  let r = await call('POST', '/api/v1/campaigns', { as: 'u_mth', body: { ...NEW, products: [{ model: 'A1', url: 'https://www.lg.com/uk/tvs/a1' }, { model: 'B1', url: 'https://www.lg.com/th/tvs/b1' }] } });
  assert.deepEqual([r.status, r.json.code, r.json.models], [400, 'product_corp_mismatch', ['A1']]);
  r = await call('POST', '/api/v1/campaigns', { as: 'u_admin', body: { ...NEW, corp: 'sa', products: [{ model: 'C1', url: 'https://www.lg.com/sa_en/tvs/c1' }] } });
  assert.equal(r.status, 201);
  r = await call('POST', '/api/v1/campaigns', { as: 'u_mth', body: NEW });
  const id = r.json.campaign.id, p = '/api/v1/campaigns/' + id;
  assert.equal(r.json.campaign.canDelete, true);
  for (const as of ['u_mth2', 'u_eth', 'u_vth']) assert.equal((await call('DELETE', p, { as })).status, 403, as);
  assert.equal((await call('DELETE', p, { as: 'u_mth' })).status, 200);
  assert.equal((await call('GET', p, { as: 'u_mth' })).status, 404);
  const seen = (await call('GET', '/api/v1/campaigns', { as: 'u_eth' })).json;
  assert.ok(!seen.campaigns.some((c) => c.id === id));
  assert.equal(seen.inbox.items[0].ev, 'deleted');
  cs._reset();   // still gone after a restart
  assert.equal((await call('GET', p, { as: 'u_admin' })).status, 404);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'campaign/index.html'), 'utf8'), /Fill sample|\(sample\)|lg\.com\/[^\s'"`]*\/example\//);
});
