// 제작 기록 읽기 API (1b, 2026-12-08 · admin-production.js): Admin 만, 읽기만. 오류 원문(errors[])은 여기서만 보인다.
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
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = async (p, sid) => { const r = await fetch(base + p, { headers: { Accept: 'application/json', ...(sid ? { Cookie: `${guard.COOKIE}=${sid}` } : {}) } }); return { status: r.status, json: await r.json().catch(() => null) }; };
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
