// 어드민 시스템 현황 (2026-12-23, system-status.js) — LG.com · Gemini · Firecrawl · 버킷 없음
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawnSync, spawn } = require('node:child_process');
const express = require('express');

process.env.ACCOUNTS = 'on';
process.env.AUTH_MODE = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-sys-auth-'));
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|GEMINI_|FIRECRAWL_|LG_GATE|MAIL_|SMTP_)/.test(k)) delete process.env[k];
const sys = require('../system-status');
const store = require('../auth/store');
const guard = require('../auth/guard');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const U = (m, c = 'th') => `https://www.lg.com/${c}/tvs-soundbars/oled-evo/${m}/`;

async function setup(t) {
  store._reset(); sys._reset(); fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.mkdirSync(process.env.AUTH_DIR, { recursive: true }); await store.load();
  const old = process.env.AUTH_ADMIN_EMAILS; process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com';
  t.after(() => { if (old === undefined) delete process.env.AUTH_ADMIN_EMAILS; else process.env.AUTH_ADMIN_EMAILS = old; });
  const mk = async (email, corporation) => (await store.signup({ email, firstName: 'A', lastName: 'B', password: 'correct horse 1', corporation, team: 'T' })).account;
  const boss = await mk('boss@lge.com', 'hsad'), other = await mk('other@lge.com', 'th');
  const a = express(); a.use(guard.middleware); a.use(require('../admin-routes').router);
  const s = a.listen(0, '127.0.0.1'); await once(s, 'listening'); t.after(() => new Promise((r) => { s.closeAllConnections(); s.close(r); }));
  const get = async (who, q = '') => { const r = await fetch(`http://127.0.0.1:${s.address().port}/api/v1/admin/status${q}`, { headers: who ? { Cookie: `${guard.COOKIE}=${store.newSession(who.id)}` } : {} }); return { status: r.status, text: await r.text() }; };
  return { get, boss, other };
}

test('only an active admin can read it, and it asks no outside service', async (t) => {
  const { get, boss, other } = await setup(t);
  assert.equal((await get(null)).status, 401);
  assert.equal((await get(other)).status, 403);
  const real = globalThis.fetch, out = [];
  t.mock.method(globalThis, 'fetch', (u, o) => { if (!String(u).startsWith('http://127.0.0.1')) { out.push(String(u)); throw new Error('no network'); } return real(u, o); });
  const r = await get(boss);
  assert.equal(r.status, 200);
  const j = JSON.parse(r.text);
  assert.deepEqual(j.services.map((s) => s.id), ['lg', 'storage', 'gemini', 'firecrawl', 'mail', 'staging']);
  assert.deepEqual(out, []);
});

test('no key and no address of a person in the answer', async (t) => {
  const { get, boss } = await setup(t);
  process.env.GEMINI_API_KEY = 'secret-gemini'; process.env.FIRECRAWL_API_KEY = 'secret-fc';
  t.after(() => { delete process.env.GEMINI_API_KEY; delete process.env.FIRECRAWL_API_KEY; });
  sys.note('gemini', false, 401); sys.note('mail', false, 'auth_rejected'); sys.note('unknown', true);
  sys.event('failed', { url: U('oled55c4'), code: 'busy', email: 'boss@lge.com', by: 'A B' });
  const { text } = await get(boss);
  assert.doesNotMatch(text, /secret|@/);
  const j = JSON.parse(text);
  assert.deepEqual([j.services[2].state, j.services[2].why], ['fail', '401']);
  assert.equal(j.log[0].model, 'OLED55C4'); assert.equal(j.log[0].site, 'TH');
  assert.equal(j.crawl.failedToday, 1);
});

test('LG.com: one refused request is not "blocked", three in a row are, and the log says when it opened again', async (t) => {
  await setup(t);
  const rate = require('../lg-rate'); rate._sawStatus(200);
  const lg = () => sys._services()[0];
  rate._sawStatus(200, U('a')); assert.equal(lg().state, 'ok');
  rate._sawStatus(403, U('a')); rate._sawStatus(403, U('a')); assert.equal(lg().state, 'ok');
  assert.equal(sys._state().events.length, 0);
  rate._sawStatus(403, U('a')); rate._sawStatus(403, U('a'));
  assert.deepEqual([lg().state, lg().streak], ['blocked', 4]);
  assert.deepEqual((await sys.view({ filter: 'blocked' })).log.map((e) => e.kind), ['block']);
  rate._sawStatus(200, U('a'));
  assert.equal(lg().state, 'ok');
  assert.deepEqual((await sys.view({ filter: 'blocked' })).log.map((e) => e.kind), ['unblock', 'block']);
  assert.deepEqual((await sys.view({ filter: 'failed' })).log, []);
});

test('crawl: what is left, the order and the time left per job', () => {
  const bulk = { kind: 'bulk', id: 'b', name: 'th.xlsx' }, im = { kind: 'import', id: 'i', name: 'uk.xlsx' };
  const input = {
    routes: [{ url: U('m1'), from: bulk, startedAt: 1, step: 'build', percent: 90 }, { url: U('m2'), from: im, startedAt: 2 }, { url: U('m3', 'uk'), from: { kind: 'page' }, queued: true, startedAt: 3 }],
    bulk: { waiting: [{ url: U('m4'), from: bulk }, { url: U('m5'), from: bulk }], jobs: [{ ...bulk, total: 10, done: 6, failed: 1, startedAt: 5 }] },
    imports: { waiting: [{ url: U('m6'), from: im }], jobs: [{ ...im, total: 5, done: 3, failed: 0, startedAt: 4 }] }, sec: 60, conc: 2, gap: 0 };
  const c = sys._crawl(input);
  assert.deepEqual([c.left, c.running, c.waiting, c.more], [6, 2, 4, 0]);
  assert.deepEqual(c.queue.map((q) => [q.model, !!q.now]), [['M1', true], ['M2', true], ['M3', false], ['M4', false], ['M5', false], ['M6', false]]);
  assert.deepEqual(c.jobs.map((j) => [j.kind, j.left, j.etaSec]), [['bulk', 3, 150], ['import', 2, 180], ['page', 1, 90]]);
  assert.equal(c.etaSec, 180);
  assert.ok(sys._crawl({ ...input, blocked: true }).jobs.every((j) => j.etaSec === 0));   // 막혔을 때는 남은 시간을 말하지 않는다
  const none = sys._crawl({ routes: [], bulk: { waiting: [], jobs: [] }, imports: { waiting: [], jobs: [] }, sec: 60, conc: 2 });
  assert.deepEqual([none.left, none.waiting, none.jobs, none.queue], [0, 0, [], []]);
});

test('bulk line: the waiting order is the real one, a cancelled file is left out', async () => {
  const b = require('../bulk-jobs'); let free; const hold = new Promise((r) => { free = r; });
  const j = { id: 'x', outName: 'th-clia-shopee.xlsx', status: 'running' }, gone = { id: 'y', outName: 'no.xlsx', status: 'cancelled' };
  const all = [...Array(b.CRAWL_CONC || 2)].map(() => b.crawlSlot(() => hold));
  all.push(b.crawlSlot(() => 1, undefined, { url: U('a'), j }), b.crawlSlot(() => 1, undefined, { url: U('b'), j: gone }), b.crawlSlot(() => 1, undefined, { url: U('c'), from: { kind: 'import', id: 'i', name: 'f' } }));
  assert.deepEqual(b.crawlView().waiting, [{ url: U('a'), from: { kind: 'bulk', id: 'x', name: 'th.xlsx' } }, { url: U('c'), from: { kind: 'import', id: 'i', name: 'f' } }]);
  free(); await Promise.all(all);
  assert.deepEqual(b.crawlView().waiting, []);
});

test('two servers during a deploy: records are joined, today\'s counts are added up', () => {
  const a = { svc: { lg: { okAt: 5, failAt: 9, why: '403' } }, events: [{ id: 'a-1', at: 1 }, { id: 'a-2', at: 3 }], uses: { day: 'd', by: { a: { done: 4 } } } };
  const b = { svc: { lg: { okAt: 7 }, mail: { okAt: 2 } }, events: [{ id: 'b-1', at: 2 }, { id: 'a-1', at: 1 }], uses: { day: 'd', by: { a: { done: 3 }, b: { done: 1, failed: 2 } } } };
  const m = sys.merge(a, b);
  assert.deepEqual(m.events.map((e) => e.id), ['a-1', 'b-1', 'a-2']);
  assert.deepEqual(m.svc, { lg: { okAt: 7, failAt: 9, why: '403' }, mail: { okAt: 2 } });
  assert.deepEqual(m.uses.by, { a: { done: 4 }, b: { done: 1, failed: 2 } });
  assert.deepEqual(sys.merge(a, { events: [], uses: { day: 'e', by: { z: { done: 1 } } } }).uses, { day: 'e', by: { z: { done: 1 } } });
});

test('reading LG.com or storage well does not cause a save, so saving cannot loop', () => {
  const src = read('system-status.js');
  assert.match(src, /if \(!ok \|\| svc === 'gemini' \|\| svc === 'firecrawl' \|\| svc === 'mail'\) save\(\);/);
});

test('python: the note is sent to this server, and a dead server changes nothing', async () => {
  const got = []; const a = express(); a.use(express.json()); a.post('/n', (q, r) => { got.push([q.body, q.get('x-clia-internal')]); r.json({}); });
  const s = a.listen(0, '127.0.0.1'); await once(s, 'listening');
  const run = (url) => new Promise((ok) => { const p = spawn('python3', ['-c', "import svc_note; svc_note.note('gemini', False, 429); print('fine')"], { cwd: path.join(__dirname, '..', 'crawler-py'), env: { ...process.env, no_proxy: '127.0.0.1', NO_PROXY: '127.0.0.1', CLIA_SVC_NOTE: url, CLIA_INTERNAL: 'tok' } }); let o = ''; p.stdout.on('data', (d) => { o += d; }); p.on('close', (c) => ok([c, o.trim()])); });
  assert.deepEqual(await run(`http://127.0.0.1:${s.address().port}/n`), [0, 'fine']);
  assert.deepEqual(got, [[{ svc: 'gemini', ok: false, why: '429' }, 'tok']]);
  s.closeAllConnections(); await new Promise((r) => s.close(r));
  assert.deepEqual(await run('http://127.0.0.1:9/n'), [0, 'fine']);
});

test('sent emails: subject, masked address and result only, one line per person', async (t) => {
  await setup(t);
  const ms = require('../mail-send'), old = { h: process.env.SMTP_HOST, u: process.env.SMTP_USER, p: process.env.SMTP_PASS };
  Object.assign(process.env, { SMTP_HOST: 'smtp.test', SMTP_USER: 'clia@lge.com', SMTP_PASS: 'pw' });
  t.after(() => { ms._setTransport(null); for (const [k, v] of [['SMTP_HOST', old.h], ['SMTP_USER', old.u], ['SMTP_PASS', old.p]]) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  ms._setTransport(() => ({ sendMail: async () => ({ messageId: 'm1' }) }));
  const m = require('../bulk-mail').buildAccountMail('signup_admin', { name: 'Jane Doe', email: 'jane.doe@lge.com', lang: 'en', base: 'https://x' });
  assert.match(m.subject, /Jane Doe/);
  await ms.sendMail({ to: ['person@lge.com'], subject: m.subject, label: m.label, html: '<p>code 123456</p>', text: 'code 123456' });
  ms._setTransport(() => ({ sendMail: async () => { throw Object.assign(new Error('x'), { responseCode: 550, response: '550 5.1.1 User unknown' }); } }));
  await assert.rejects(ms.sendMail({ to: ['gone@lge.com'], cc: ['two@lge.com'], subject: 'For gone@lge.com', text: 'b' }));
  sys.mail({ subject: 'Part' }, [{ address: 'aaaa@lge.com', ok: true }, { address: 'bbbb@x.com', ok: false, code: 'external_recipient' }]);
  const v = await sys.view(), text = JSON.stringify(v.mails);
  assert.deepEqual(v.mails.map((x) => [x.subject, x.to, x.ok, x.code || '']), [['Part', 'bbb***@x.com', false, 'external_recipient'], ['Part', 'aaa***@lge.com', true, ''],
    ['For gon***@lge.com', 'two***@lge.com', false, 'recipient_unknown'], ['For gon***@lge.com', 'gon***@lge.com', false, 'recipient_unknown'], ['New CLIA sign-up', 'per***@lge.com', true, '']]);
  assert.doesNotMatch(text, /Jane|Doe|123456|person@|gone@/);
  assert.ok(v.mails.every((x) => x.auto && !x.toName));
  // 받는 사람 · 시킨 사람: 계정 이름으로 보이고, 저장되는 것은 계정 id 와 가린 주소뿐
  const boss = store.byEmail('boss@lge.com');
  sys.mail({ to: ['other@lge.com'], subject: 'Hi', by: boss.id });
  const last = (await sys.view()).mails[0];
  assert.deepEqual([last.auto, last.byName, last.toName, last.to], [false, boss.name, store.byEmail('other@lge.com').name, 'oth***@lge.com']);
  assert.ok(boss.name && !JSON.stringify(sys._state().mails).includes(boss.name));
  assert.ok(!('by' in last) && !('toId' in last));
  // 계정을 아직 읽지 않았어도 (서버가 막 켜짐 · 계정 기능 꺼짐) 목록에서 빠지지 않는다
  store._reset();
  sys.mail({ to: ['early@lge.com'], subject: 'Early', by: 'x' });
  assert.deepEqual([(await sys.view()).mails[0].to, (await sys.view()).mails[0].byName], ['ear***@lge.com', '']);
});

test('page: English and Korean, view only, asks only while it is visible', () => {
  const html = read('admin/system/index.html');
  assert.deepEqual([...html.matchAll(/^ (\w\w):\{/gm)].map((m) => m[1]), ['en', 'ko']);
  assert.match(html, /CliaAdmin\.mount\(\{sec:'system',lang:L,sub:Object\.entries\(T\.view\),onSub:/);
  assert.match(html, /if\(!document\.hidden\)timer=setTimeout\(tick,5000\)/);
  assert.doesNotMatch(html, /<button|method:/);
});
