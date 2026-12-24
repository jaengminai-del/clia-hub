// 승인도 하는 에디터 (2026-12-24, auth/roles.js APPROVER_CAPS) — 합성 계정 · 임시 폴더
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), { once } = require('events'), express = require('express');
process.env.ACCOUNTS = 'on'; process.env.AUTH_MODE = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-apv-'));
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|AUTH_PEER_|SMTP_|RESEND_)/.test(k)) delete process.env[k];
const store = require('../auth/store'), guard = require('../auth/guard'), roles = require('../auth/roles'), cstore = require('../crawl-store'), jobs = require('../bulk-jobs');
let pw = null; try { pw = require('playwright'); } catch (_) {}
const M = 'aaaaaaaaaaaaaaaa', B = 'bbbbbbbbbbbbbbbb', G = 'cccccccccccccccc';

test('an Editor who can approve: approves, removes, asks for changes and downloads in their corporation only; not their own work', async (t) => {
  t.mock.method(cstore, 'putBuffer', async () => {}); t.mock.method(cstore, 'getBuffer', async () => null);
  store._reset(); await store.load(); process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com'; t.after(() => fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }));
  const up = async (n, corporation) => (await store.signup({ email: n + '@lge.com', firstName: n + 'na', lastName: 'Test', password: 'correct horse 1', corporation, team: 'TH OBS' })).account;
  const boss = await up('boss', 'hsad'), ed = await up('ed', 'th'), vw = await up('vw', 'th');
  await store.change(boss.id, ed.id, 'approve', { role: 'editor', corps: ['th'] }); await store.change(boss.id, vw.id, 'approve', { role: 'viewer', corps: ['th'], approver: true });
  assert.ok(!store.byEmail('vw@lge.com').approver, 'only Editors');
  const J = { [M]: { id: M, country: 'th', items: [], createdBy: { id: ed.id, name: 'ed', at: 1 } }, [B]: { id: B, country: 'th', items: [], createdBy: { id: boss.id, name: 'boss', at: 1 } }, [G]: { id: G, country: 'sg', items: [] } };
  t.mock.method(jobs, 'getJob', async (id) => J[id] || null); t.mock.method(jobs, 'jobView', (j) => ({ id: j.id })); t.mock.method(jobs, 'checkAction', async () => ({}));
  const app = express(); app.use(express.json()); app.use(guard.middleware); app.use(require('../auth/routes').router); app.use(require('../bulk-routes').router); app.use(express.static(path.join(__dirname, '..')));
  const srv = app.listen(0, '127.0.0.1'); await once(srv, 'listening'); t.after(() => { srv.close(); srv.closeAllConnections(); });
  const base = 'http://127.0.0.1:' + srv.address().port, bs = store.newSession(boss.id); let sid = store.newSession(ed.id);
  const call = async (p, body, s = sid) => { const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { Cookie: `${guard.COOKIE}=${s}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); return { s: r.status, ...(await r.json().catch(() => ({}))) }; };
  const check = async (id, action) => { const r = await call(`/api/v1/bulk/jobs/${id}/check`, { rows: [1], action }); return r.s === 200 ? 200 : r.code; };
  assert.equal(await check(B, 'ok'), 'forbidden');
  const set = (b) => call(`/api/v1/accounts/${ed.id}/update`, { role: 'editor', corps: ['th'], notify: false, ...b }, bs);
  assert.equal((await set({ approver: true })).account.approver, true);
  assert.notEqual((await call('/api/v1/auth/me')).user?.id, ed.id, 'signed out when access changes'); sid = store.newSession(ed.id);
  for (const a of ['ok', 'remove', 'undo', 'changes']) assert.equal(await check(B, a), 200, a);
  assert.equal(await check(M, 'ok'), 'self_approval'); assert.notEqual(await check(G, 'ok'), 200, 'other corporation');
  const caps = (await call('/api/v1/auth/me')).user.caps; for (const c of ['review.approve', 'review.changes', 'bulk.download', 'build']) assert.ok(caps.includes(c), c); assert.ok(!caps.includes('accounts'));
  assert.equal((await call('/api/v1/accounts')).s, 403);
  assert.equal(roles.roleTextOf(store.byEmail('ed@lge.com'), 'en'), 'Editor · can approve');
  assert.equal((await set({})).account.approver, true, 'not sent → stays');

  // 관리 창: 켜고 끈다 · Editor 일 때만 보인다
  if (pw) {
    const b = await pw.chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {}); t.after(() => b.close());
    const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); await c.addCookies([{ name: guard.COOKIE, value: bs, url: base }]);
    const p = await c.newPage(); p.setDefaultTimeout(10000); await p.goto(base + '/admin/accounts/?lang=en');
    const row = p.locator(`tr[data-id="${ed.id}"]`); await row.waitFor(); assert.match(await row.textContent(), /Editor\s*Can approve/);
    const skip = p.locator('#cliaFirst'); if (await skip.count()) await skip.evaluate((x) => x.remove());
    await row.locator('[data-m]').click(); assert.ok(await p.isChecked('#fA')); await p.waitForTimeout(300); if (process.env.SHOT_DIR) await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'apv.png') });
    await p.selectOption('#fR', 'viewer'); assert.ok(await p.isHidden('#fAB')); await p.selectOption('#fR', 'editor'); assert.ok(await p.isVisible('#fAB'));
    await p.click('label:has(#fA)'); await p.click('#bSave'); await p.waitForFunction(() => document.querySelector('#dlg').hidden);
    assert.doesNotMatch(await row.textContent(), /Can approve/);
  } else await set({ approver: false });
  sid = store.newSession(ed.id); assert.equal(await check(B, 'ok'), 'forbidden', 'off again');
  // 역할이 바뀌면 꺼진다
  await set({ approver: true }); await set({ role: 'viewer' }); assert.equal((await set({ role: 'editor' })).account.approver, false);
});
