// 계정 삭제 (2026-12-16 장혁님 — 테스트 계정 [TEST] … 정리). 합성 계정 · 임시 폴더만 (버킷 · 메일 없음)
//   관리자만 · 중지 또는 거절된 계정만 · 본인 · 마지막 관리자 안 됨 · 메일을 그대로 적어야 지움 ·
//   세션 · 링크 토큰 · 프로필 사진 같이 지움 · 기록에 메일 · 이름 남김 · 같은 메일로 다시 가입 가능 · staging(peer)은 409
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');

process.env.ACCOUNTS = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-auth-del-'));
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|AUTH_PEER_URL$|AUTH_PEER_SECRET$|RESEND_API_KEY$)/.test(k)) delete process.env[k];
const store = require('../auth/store');
const guard = require('../auth/guard');
const cstore = require('../crawl-store');

async function app(t) {
  store._reset();
  fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.mkdirSync(process.env.AUTH_DIR, { recursive: true });
  t.mock.method(cstore, 'putBuffer', async () => {}); t.mock.method(cstore, 'getBuffer', async () => null); t.mock.method(cstore, 'removeKeys', async () => {});
  await store.load();
  const old = process.env.AUTH_MODE; process.env.AUTH_MODE = 'on';
  const oldVerify = process.env.AUTH_EMAIL_VERIFY; process.env.AUTH_EMAIL_VERIFY = '0';
  t.after(() => {
    if (old === undefined) delete process.env.AUTH_MODE; else process.env.AUTH_MODE = old;
    if (oldVerify === undefined) delete process.env.AUTH_EMAIL_VERIFY; else process.env.AUTH_EMAIL_VERIFY = oldVerify;
  });
  const a = express();
  a.use(express.json());
  a.use(guard.middleware);
  a.use(require('../auth/routes').router);
  a.use((req, res) => res.json({ ok: true }));
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, p, { body, sid } = {}) => {
    const r = await fetch(base + p, { method, redirect: 'manual', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(sid ? { Cookie: `${guard.COOKIE}=${sid}` } : {}), Accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: r.status, json };
  };
  const boss = (await store.signup({ email: 'boss@example.test', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ' })).account;
  Object.assign(store.byEmail('boss@example.test'), { role: 'admin', status: 'active' }); store.saveAccounts();
  return { call, boss, admin: store.newSession(boss.id) };
}
const make = async (ctx, email, extra = {}) => {
  const r = await ctx.call('POST', '/api/v1/accounts', { sid: ctx.admin, body: { email, firstName: 'Test', lastName: 'PW5', corporation: 'th', role: 'editor', corps: ['th'], mode: 'set', password: 'any pass 1', send: false, lang: 'en', ...extra } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.account;
};
const del = (ctx, id, confirm, sid = ctx.admin) => ctx.call('POST', `/api/v1/accounts/${id}/delete`, { sid, body: { confirm } });

test('delete: only suspended/rejected, exact email, clears sessions/tokens, keeps a history line, same email can come back', async (t) => {
  const ctx = await app(t);
  const u = await make(ctx, 'pw5.test@example.test');
  const userSid = store.newSession(u.id);
  await ctx.call('POST', `/api/v1/accounts/${u.id}/reset-link`, { sid: ctx.admin, body: { send: false } });

  // 활성 계정은 먼저 중지해야
  assert.deepEqual([(await del(ctx, u.id, u.email)).status, (await del(ctx, u.id, u.email)).json.code], [409, 'not_suspended']);
  assert.equal((await ctx.call('POST', `/api/v1/accounts/${u.id}/suspend`, { sid: ctx.admin, body: { notify: false } })).status, 200);
  // 메일이 다르면 안 지움 (대소문자 · 앞뒤 공백은 봐준다)
  let r = await del(ctx, u.id, 'someone@example.test');
  assert.deepEqual([r.status, r.json.code], [400, 'confirm_mismatch']);
  assert.ok(store.byId(u.id), 'still there');
  // 관리자가 아니면 403
  const other = await make(ctx, 'viewer.one@example.test');
  assert.equal((await del(ctx, u.id, u.email, store.newSession(other.id))).status, 403);
  // 지운다
  r = await del(ctx, u.id, '  PW5.Test@Example.test ');
  assert.equal(r.status, 200); assert.equal(r.json.id, u.id);
  assert.equal(store.byId(u.id), null); assert.equal(store.byEmail(u.email), null);
  assert.equal(store.sessionUser(userSid), null, 'their sessions end');
  const saved = JSON.parse(fs.readFileSync(path.join(process.env.AUTH_DIR, 'accounts.json'), 'utf8'));
  assert.ok(!saved.accounts.some((a) => a.id === u.id), 'gone from accounts.json');
  const tokens = JSON.parse(fs.readFileSync(path.join(process.env.AUTH_DIR, 'tokens.json'), 'utf8'));
  assert.ok(!Object.values(tokens).some((x) => x.uid === u.id), 'their links are gone');
  const ev = store.events({ target: u.id }).find((e) => e.type === 'delete');
  assert.ok(ev, 'history line'); assert.equal(ev.actor, ctx.boss.id); assert.equal(ev.email, u.email); assert.equal(ev.status, 'suspended');
  assert.equal((await ctx.call('GET', '/api/v1/accounts', { sid: ctx.admin })).json.accounts.some((a) => a.id === u.id), false);
  // 두 번째는 404
  assert.equal((await del(ctx, u.id, u.email)).status, 404);
  // 같은 메일로 다시 만들 수 있다
  const again = await make(ctx, 'pw5.test@example.test');
  assert.notEqual(again.id, u.id);
});

test('delete: rejected sign-ups can go; self and the last admin cannot', async (t) => {
  const ctx = await app(t);
  const p = (await store.signup({ email: 'pending.one@example.test', firstName: 'Pen', lastName: 'Ding', password: 'correct horse 1', corporation: 'th', team: 'QA' })).account;
  assert.equal((await del(ctx, p.id, p.email)).json.code, 'not_suspended', 'pending is not deletable');
  await ctx.call('POST', `/api/v1/accounts/${p.id}/reject`, { sid: ctx.admin, body: { notify: false } });
  assert.equal((await del(ctx, p.id, p.email)).status, 200);
  // 본인
  assert.deepEqual([(await del(ctx, ctx.boss.id, ctx.boss.email)).status, (await del(ctx, ctx.boss.id, ctx.boss.email)).json.code], [409, 'self']);
  // 마지막 관리자: 다른 관리자가 지우려 해도 (활성 관리자 하나뿐이면) 안 됨 — 중지가 먼저 막히므로 store 로 직접
  const b2 = await make(ctx, 'admin.two@example.test', { role: 'admin', corps: [] });
  assert.equal((await store.removeAccount(b2.id, ctx.boss.id, { confirm: ctx.boss.email })).error, 'not_suspended');
  Object.assign(store.byId(b2.id), { status: 'suspended' });
  assert.equal((await store.removeAccount(b2.id, ctx.boss.id, { confirm: ctx.boss.email })).error, 'last_admin');
});

test('delete is closed on staging (accounts managed in CLIA Admin): 409 peer_managed', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'auth', 'routes.js'), 'utf8');
  const line = /const PEER_MANAGED = \[[^\n]+/.exec(src)[0];
  assert.match(line, /set-password\|delete\)/);
});
