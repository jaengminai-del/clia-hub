// 제작 기록 읽기 API · 화면 (1b · 1c, 2026-12-08 · admin-production.js · admin/production/): Admin 만, 읽기만. 오류 원문(errors[])은 여기서만 보인다.
//   계정 · 버킷 · 메일은 가짜 (admin-imports.test.cjs 와 같은 방식)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');

process.env.ACCOUNTS = 'on';
process.env.AUTH_MODE = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-prodapi-auth-'));
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|RESEND_API_KEY$|CLIA_MAIL_FROM$)/.test(k)) delete process.env[k];
const store = require('../auth/store');
const guard = require('../auth/guard');
const cstore = require('../crawl-store');
const crawler = require('../crawler-routes');
const rec = require('../production/record');

async function setup(t) {
  store._reset();
  fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.mkdirSync(process.env.AUTH_DIR, { recursive: true });
  t.mock.method(cstore, 'putBuffer', async () => {});
  t.mock.method(cstore, 'getBuffer', async () => null);
  t.mock.method(cstore, 'pushPaths', async (ps) => ps.length);
  await store.load();
  const env = process.env.AUTH_ADMIN_EMAILS, sw = process.env.PRODUCTION_RECORD;
  process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com'; process.env.PRODUCTION_RECORD = '1';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-prodapi-')), oldOut = crawler.OUT_DIR;
  crawler.OUT_DIR = dir;
  t.after(() => {
    if (env === undefined) delete process.env.AUTH_ADMIN_EMAILS; else process.env.AUTH_ADMIN_EMAILS = env;
    if (sw === undefined) delete process.env.PRODUCTION_RECORD; else process.env.PRODUCTION_RECORD = sw;
    crawler.OUT_DIR = oldOut; fs.rmSync(dir, { recursive: true, force: true });
  });
  const boss = (await store.signup({ email: 'boss@lge.com', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ', lang: 'ko' })).account;
  const other = (await store.signup({ email: 'other@lge.com', firstName: 'Ot', lastName: 'Her', password: 'correct horse 1', corporation: 'th', team: 'TH' })).account;
  const a = express();
  a.use(guard.middleware); a.use(require('../auth/routes').router); a.use(require('../admin-routes').router);
  a.use('/admin', express.static(path.join(__dirname, '..', 'admin')));   // 화면 파일 (server.js 처럼 앱 폴더만)
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = async (p, sid, accept = 'application/json') => { const r = await fetch(base + p, { redirect: 'manual', headers: { Accept: accept, ...(sid ? { Cookie: `${guard.COOKIE}=${sid}` } : {}) } }); return { status: r.status, json: await r.json().catch(() => null) }; };
  return { get, dir, boss, other };
}

test('Admin reads every channel record of a product, raw errors included; others are refused', async (t) => {
  const { get, dir, boss, other } = await setup(t);
  fs.mkdirSync(path.join(dir, 'example-washer'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'example-washer', 'mirror.json'), '{}');
  await rec.note('example-washer', 'shopee', { steps: { html: { state: 'fail', at: 1, tries: 3 } }, problems: [{ code: 'busy', sys: true, step: 'html' }],
    errors: [{ step: 'html', code: 'busy', msg: 'spawn python3 EAGAIN', at: 1 }] }, { src: 'bulk:00000000000000a1' });
  const r = await get('/api/v1/admin/production/example-washer', store.newSession(boss.id));
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json.records), ['shopee', 'lazada', 'tiktok']);
  assert.equal(r.json.records.lazada, null);
  assert.equal(r.json.records.shopee.steps.html.tries, 3);
  assert.deepEqual(r.json.records.shopee.problems, [{ code: 'busy', tag: 'system', step: 'html' }]);
  assert.equal(r.json.records.shopee.errors[0].msg, 'spawn python3 EAGAIN');
  assert.equal((await get('/api/v1/admin/production/example-washer', store.newSession(other.id))).status, 403);
  assert.equal((await get('/api/v1/admin/production/example-washer')).status, 401);
  assert.equal((await get('/api/v1/admin/production/_trash', store.newSession(boss.id))).status, 400);
  assert.equal((await get('/api/v1/admin/production/..%2F..%2Fetc', store.newSession(boss.id))).status, 400);
  const b = await get('/api/v1/admin/production/' + rec.bundleSlug('0123456789abcdef'), store.newSession(boss.id));
  assert.equal(b.status, 200);
  assert.equal(b.json.records.shopee, null);
});

// 1c: 찾기 · 최근 기록 · 화면
const ROOT = path.join(__dirname, '..');
function product(dir, slug, url, mirror = {}) {
  fs.mkdirSync(path.join(dir, slug), { recursive: true });
  fs.writeFileSync(path.join(dir, slug, 'mirror.json'), JSON.stringify({ product_title: 'Example ' + slug, ...mirror }));
  fs.writeFileSync(path.join(dir, slug, 'source.json'), JSON.stringify({ url, crawled_at: 1765170000 }));
}

test('search: by model, slug or title — one summary line per channel, no raw errors; empty search lists the latest records', async (t) => {
  const { get, dir, boss, other } = await setup(t);
  product(dir, 'www-lg-com-th-washer-ex1234', 'https://www.lg.com/th/washer/ex1234/');
  product(dir, 'www-lg-com-th-tv-tv5678', 'https://www.lg.com/th/tv/tv5678/');
  // 제품 목록은 crawler.productSummary 로 (이 테스트의 임시 폴더를 읽게)
  t.mock.method(crawler, 'productSummary', (slug) => { try { const s = JSON.parse(fs.readFileSync(path.join(dir, slug, 'source.json'), 'utf8')), m = JSON.parse(fs.readFileSync(path.join(dir, slug, 'mirror.json'), 'utf8'));
    return { slug, url: s.url, country: new URL(s.url).pathname.split('/')[1], title: m.product_title || slug, thumb: '', crawled_at: s.crawled_at }; } catch (_) { return null; } });
  require('../bulk-catalog').invalidate(); t.after(() => require('../bulk-catalog').invalidate());
  await rec.note('www-lg-com-th-washer-ex1234', 'tiktok', { steps: { crawl: { state: 'ok', at: 1 }, html: { state: 'fail', at: 2, tries: 2 } },
    problems: [{ code: 'busy', sys: true, step: 'html' }, { code: 'label', step: 'checks' }], errors: [{ step: 'html', code: 'busy', msg: 'spawn python3 EAGAIN', at: 2 }] });
  const sid = store.newSession(boss.id);
  const s = await get('/api/v1/admin/production?q=ex1234', sid);
  assert.equal(s.status, 200);
  assert.equal(s.json.items.length, 1);
  const x = s.json.items[0];
  assert.deepEqual([x.slug, x.model, x.country], ['www-lg-com-th-washer-ex1234', 'EX1234', 'th']);
  assert.deepEqual(x.ch.tiktok, { at: x.ch.tiktok.at, state: 'fail', content: 1, system: 1, errors: 1 });
  assert.equal(x.ch.shopee, null);
  assert.ok(!JSON.stringify(s.json).includes('EAGAIN'));                                     // 목록에는 원문 없음
  assert.equal((await get('/api/v1/admin/production?q=Example%20www-lg-com-th-tv', sid)).json.items[0].slug, 'www-lg-com-th-tv-tv5678');   // 제목으로
  assert.deepEqual((await get('/api/v1/admin/production?q=zzzz', sid)).json.items, []);
  const recent = await get('/api/v1/admin/production', sid);                                   // 기록이 있는 제품만
  assert.deepEqual(recent.json.items.map((i) => i.slug), ['www-lg-com-th-washer-ex1234']);
  const one = await get('/api/v1/admin/production/www-lg-com-th-washer-ex1234', sid);
  assert.deepEqual(one.json.product, { url: 'https://www.lg.com/th/washer/ex1234/', title: 'Example www-lg-com-th-washer-ex1234', model: 'EX1234', country: 'th' });
  assert.equal(one.json.records.tiktok.errors[0].msg, 'spawn python3 EAGAIN');               // 원문은 하나 보기(Admin)에서만
  assert.equal((await get('/api/v1/admin/production?q=ex1234', store.newSession(other.id))).status, 403);
  assert.equal((await get('/api/v1/admin/production?q=ex1234')).status, 401);
});

test('screen: /admin/production/ for admins only; menu line; hub pieces only (no <style>, no inline style, no new class)', async (t) => {
  const { get, boss, other } = await setup(t);
  assert.equal((await get('/admin/production/', store.newSession(boss.id), 'text/html')).status, 200);
  assert.notEqual((await get('/admin/production/', store.newSession(other.id), 'text/html')).status, 200);
  assert.notEqual((await get('/admin/production/', null, 'text/html')).status, 200);
  const shell = fs.readFileSync(path.join(ROOT, 'admin/admin-shell.js'), 'utf8');
  assert.match(shell, /\['production', '\/admin\/production\/'\]/);
  const html = fs.readFileSync(path.join(ROOT, 'admin/production/index.html'), 'utf8');
  assert.ok(!/<style/i.test(html) && !/\sstyle=/i.test(html));
  const css = ['shared/clia-ui.css', 'admin/admin.css'].map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  const used = new Set([...html.matchAll(/class="([^"$]*)"/g)].flatMap((m) => m[1].split(/\s+/)).filter(Boolean));
  for (const m of html.matchAll(/class="([^"]*)\$\{[^}]*'([\w-]+)'[^}]*\}/g)) used.add(m[2]);
  for (const v of html.match(/clia-st-\w+/g) || []) used.add(v);
  const missing = [...used].filter((c) => !new RegExp(`\\.${c.replace(/-/g, '\\-')}(?![\\w-])`).test(css));
  assert.deepEqual(missing, []);
  // 기록을 읽는 곳은 여전히 어드민 API 하나 (화면은 그 API 만 부른다)
  assert.ok(!/production\/record|production-(shopee|lazada|tiktok)\.json/.test(html));
  assert.match(html, /\/api\/v1\/admin\/production/);
});

test('raw errors stay out of producer · approver screens: jobView of the same product never carries the record', async (t) => {
  const { dir } = await setup(t);
  product(dir, 'www-lg-com-th-washer-ex9999', 'https://www.lg.com/th/washer/ex9999/');
  await rec.note('www-lg-com-th-washer-ex9999', 'shopee', { steps: { html: { state: 'fail', at: 1 } }, problems: [{ code: 'busy', sys: true, step: 'html' }], errors: [{ step: 'html', code: 'busy', msg: 'RAW-ONLY-FOR-ADMIN spawn EAGAIN', at: 1 }] });
  const v = require('../bulk-jobs').jobView({ id: '00000000000000f1', upload: '00000000000000f2', status: 'ready', channel: 'shopee', at: Date.now(), items: [
    { row: 2, slug: 'www-lg-com-th-washer-ex9999', url: 'https://www.lg.com/th/washer/ex9999/', status: 'failed', sys: 'busy', error: 'spawn python3 EAGAIN' }] });
  const out = JSON.stringify(v);
  assert.ok(!out.includes('RAW-ONLY-FOR-ADMIN') && !out.includes('EAGAIN'), out.slice(0, 300));
  for (const f of ['bulk-jobs.js', 'bulk-routes.js', 'review.js', 'bulk-share.js', 'bulk-mail.js'].filter((f) => fs.existsSync(path.join(ROOT, f)))) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(!/production\/record|admin\/production|production-(shopee|lazada|tiktok)\.json/.test(src), f);
  }
});
