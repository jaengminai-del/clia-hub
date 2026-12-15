// 관리자가 비밀번호를 직접 정한다 · 여러 계정을 표로 한 번에 (2026-12-15 장혁님) — 합성 계정 · 임시 폴더 · 가짜 Resend 만
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');

process.env.ACCOUNTS = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-auth-set-'));
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|AUTH_PEER_URL$|AUTH_PEER_SECRET$)/.test(k)) delete process.env[k];
const store = require('../auth/store');
const guard = require('../auth/guard');
const cstore = require('../crawl-store');
const paste = require('../shared/clia-acc-paste');

const PW = 'Blue river 2026!';   // 관리자가 정한 비밀번호 (합성)
const PW2 = 'Green hill 2027?';

async function fresh(t) {
  store._reset();
  fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.mkdirSync(process.env.AUTH_DIR, { recursive: true });
  t.mock.method(cstore, 'putBuffer', async () => {}); t.mock.method(cstore, 'getBuffer', async () => null);
  await store.load();
}
async function app(t) {
  const old = process.env.AUTH_MODE; process.env.AUTH_MODE = 'on';
  const envs = ['RESEND_API_KEY', 'CLIA_MAIL_FROM', 'AUTH_ADMIN_EMAILS'], prev = Object.fromEntries(envs.map((k) => [k, process.env[k]]));
  process.env.RESEND_API_KEY = 'test-placeholder'; process.env.CLIA_MAIL_FROM = 'clia@example.test'; process.env.AUTH_ADMIN_EMAILS = 'boss@lge.com';
  const sent = [], realFetch = global.fetch;
  global.fetch = async (u, o) => { if (String(u) === 'https://api.resend.com/emails') { sent.push(JSON.parse(o.body)); return new Response('{"id":"fake"}'); } return realFetch(u, o); };
  // 서버 로그도 모은다 — 비밀번호가 찍히면 안 된다
  const logs = [];
  for (const m of ['log', 'warn', 'error', 'info']) t.mock.method(console, m, (...a) => { logs.push(a.map(String).join(' ')); });
  t.after(() => {
    global.fetch = realFetch;
    if (old === undefined) delete process.env.AUTH_MODE; else process.env.AUTH_MODE = old;
    for (const k of envs) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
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
    const r = await realFetch(base + p, { method, redirect: 'manual', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(sid ? { Cookie: `${guard.COOKIE}=${sid}` } : {}), Accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: r.status, json, text, headers: r.headers };
  };
  const boss = (await store.signup({ email: 'boss@lge.com', firstName: 'Boss', lastName: 'Kim', password: 'correct horse 1', corporation: 'hsad', team: 'HQ' })).account;
  const ed = (await store.signup({ email: 'ed@lge.com', firstName: 'Ed', lastName: 'Test', password: 'correct horse 1', corporation: 'th', team: 'TH OBS' })).account;
  await store.change(boss.id, ed.id, 'approve', { role: 'editor', corps: ['th'] });
  return { call, sent, logs, admin: store.newSession(boss.id), editor: store.newSession(ed.id) };
}
const sidOf = (r) => (r.headers.get('set-cookie') || '').match(new RegExp(guard.COOKIE + '=([^;]+)'))[1];
const disk = () => fs.readdirSync(process.env.AUTH_DIR).filter((f) => /\.(json|jsonl)$/.test(f)).map((f) => fs.readFileSync(path.join(process.env.AUTH_DIR, f), 'utf8')).join('\n');
const one = (o) => ({ email: 'nara@lge.com', firstName: 'Nara', lastName: 'Park', team: 'TH OBS', corporation: 'th', role: 'editor', corps: ['th'], mode: 'set', password: PW, send: true, lang: 'en', ...o });
// 비밀번호가 어디에도 없다: 응답 · 메일 · 기록 · 저장 파일 · 서버 로그
function noPlain(ctx, pw, ...replies) {
  for (const r of replies) assert.ok(!r.text.includes(pw), 'not in the API reply');
  for (const m of ctx.sent) assert.ok(!JSON.stringify(m).includes(pw), 'not in any email: ' + m.subject);
  assert.ok(!disk().includes(pw), 'not in accounts · sessions · tokens · events');
  assert.ok(!ctx.logs.some((l) => l.includes(pw)), 'not in the server log');
}

test('Set it myself: the account signs in with the password the admin typed; full access without a forced change; mail says only "account created"; no plain password anywhere', async (t) => {
  await fresh(t);
  const ctx = await app(t);
  const r = await ctx.call('POST', '/api/v1/accounts', { sid: ctx.admin, body: one() });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.account.mustChange, false); assert.equal(r.json.account.hasPassword, true); assert.equal(r.json.account.status, 'active');
  assert.deepEqual(Object.keys(r.json).sort(), ['account', 'sent']);
  assert.equal(r.json.sent, true);
  const m = ctx.sent.at(-1);
  assert.equal(m.subject, 'A CLIA account was created for you'); assert.deepEqual(m.to, ['nara@lge.com']);
  assert.match(m.text, /will tell you your password/); assert.doesNotMatch(m.text, /temporary/i);
  const ev = store.events({ target: r.json.account.id }).find((e) => e.type === 'create_set');
  assert.ok(ev); assert.ok(!('mustChange' in ev));
  const lg = await ctx.call('POST', '/api/v1/auth/login', { body: { email: 'nara@lge.com', password: PW } });
  assert.equal(lg.status, 200); assert.equal(lg.json.user.mustChange, false);
  assert.equal((await ctx.call('GET', '/api/v1/products', { sid: sidOf(lg) })).status, 200, 'works right away');
  noPlain(ctx, PW, r, lg);
});

test('Set it myself + "Ask to change at first login": mustChange; nothing works until they pick their own', async (t) => {
  await fresh(t);
  const ctx = await app(t);
  const r = await ctx.call('POST', '/api/v1/accounts', { sid: ctx.admin, body: one({ mustChange: true }) });
  assert.equal(r.json.account.mustChange, true);
  assert.equal(ctx.sent.at(-1).subject, 'A CLIA account was created for you');
  assert.equal(store.events({ target: r.json.account.id }).find((e) => e.type === 'create_set').mustChange, true);
  const lg = await ctx.call('POST', '/api/v1/auth/login', { body: { email: 'nara@lge.com', password: PW } });
  assert.equal(lg.json.user.mustChange, true);
  const sid = sidOf(lg);
  assert.deepEqual([(await ctx.call('GET', '/api/v1/products', { sid })).status, (await ctx.call('GET', '/api/v1/products', { sid })).json.code], [403, 'password_change_required']);
  const ch = await ctx.call('POST', '/api/v1/auth/password', { sid, body: { current: PW, next: PW2 } });
  assert.equal(ch.status, 200);
  assert.equal((await ctx.call('GET', '/api/v1/products', { sid: sidOf(ch) })).status, 200);
  noPlain(ctx, PW, r, lg); noPlain(ctx, PW2, ch);
});

test('admin-set password: only a blank one is refused (length rules are for people setting their own); required fields refused, nothing created; only admins; staging sends it to CLIA Admin', async (t) => {
  await fresh(t);
  const ctx = await app(t);
  const n = (await store.list()).length;
  for (const [body, code] of [
    [{ password: '' }, 'password_required'], [{ password: '   ' }, 'password_required'], [{ password: undefined }, 'password_required'],
    [{ lastName: '' }, 'last_name_required'], [{ firstName: '' }, 'first_name_required'], [{ corporation: '' }, 'corp_required'], [{ corps: [] }, 'corp_required'], [{ role: '' }, 'bad_role'], [{ email: 'nope' }, 'bad_email'],
  ]) {
    const r = await ctx.call('POST', '/api/v1/accounts', { sid: ctx.admin, body: one(body) });
    assert.deepEqual([r.status, r.json.code], [400, code], JSON.stringify(body));
  }
  assert.equal((await store.list()).length, n, 'nothing created');
  assert.equal(store.byEmail('nara@lge.com'), null);
  // 관리자만
  assert.equal((await ctx.call('POST', '/api/v1/accounts', { sid: ctx.editor, body: one() })).status, 403);
  assert.equal((await ctx.call('POST', '/api/v1/accounts', { body: one() })).status, 401);
  const ed = store.byEmail('ed@lge.com');
  assert.equal((await ctx.call('POST', `/api/v1/accounts/${ed.id}/set-password`, { sid: ctx.editor, body: { password: PW } })).status, 403);
  // staging (운영 계정을 쓰는 사본): temp-password 와 같이 409 peer_managed
  process.env.AUTH_PEER_URL = 'https://main.example.test'; process.env.AUTH_PEER_SECRET = 'test-placeholder-secret-for-peer-mode-0123456789';
  const st = express(); st.use(require('../auth/routes').router);   // 계정 API 앞의 staging 막기만 본다 (로그인 확인은 운영이 한다)
  const srv = st.listen(0, '127.0.0.1'); await once(srv, 'listening');
  try {
    for (const p of ['/api/v1/accounts', `/api/v1/accounts/${ed.id}/set-password`, `/api/v1/accounts/${ed.id}/temp-password`]) {
      const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p.endsWith('accounts') ? one() : { password: PW }) });
      assert.deepEqual([r.status, (await r.json()).code], [409, 'peer_managed'], p);
    }
  } finally { delete process.env.AUTH_PEER_URL; delete process.env.AUTH_PEER_SECRET; await new Promise((r) => srv.close(r)); }
  noPlain(ctx, PW);
});

test('Manage → Set password: new password works, old one and their sessions end, history has only the kind (set_password), reply has no password', async (t) => {
  await fresh(t);
  const ctx = await app(t);
  const ed = store.byEmail('ed@lge.com');
  assert.equal((await ctx.call('GET', '/api/v1/auth/me', { sid: ctx.editor })).json.user.email, 'ed@lge.com');
  let r = await ctx.call('POST', `/api/v1/accounts/${ed.id}/set-password`, { sid: ctx.admin, body: { password: '  ' } });
  assert.deepEqual([r.status, r.json.code], [400, 'password_required']);
  assert.equal((await ctx.call('GET', '/api/v1/auth/me', { sid: ctx.editor })).json.user.email, 'ed@lge.com', 'refused: nothing changed');
  r = await ctx.call('POST', `/api/v1/accounts/${ed.id}/set-password`, { sid: ctx.admin, body: { password: PW, send: true } });
  assert.equal(r.status, 200); assert.deepEqual(r.json, { ok: true, sent: true });
  assert.equal((await ctx.call('GET', '/api/v1/auth/me', { sid: ctx.editor })).json.user, null, 'their sign-ins ended');
  assert.equal((await ctx.call('POST', '/api/v1/auth/login', { body: { email: 'ed@lge.com', password: 'correct horse 1' } })).status, 401);
  const lg = await ctx.call('POST', '/api/v1/auth/login', { body: { email: 'ed@lge.com', password: PW } });
  assert.equal(lg.status, 200); assert.equal(lg.json.user.mustChange, false);
  assert.equal(ctx.sent.at(-1).subject, 'Your CLIA password was changed');
  const ev = store.events({ target: ed.id }).find((e) => e.type === 'set_password');
  assert.deepEqual(Object.keys(ev).sort(), ['actor', 'at', 'target', 'type']); assert.equal(ev.type, 'set_password');
  // 첫 로그인 때 바꾸기
  r = await ctx.call('POST', `/api/v1/accounts/${ed.id}/set-password`, { sid: ctx.admin, body: { password: PW2, mustChange: true, send: true } });
  assert.equal(ctx.sent.at(-1).subject, 'Your CLIA password was reset by an admin');
  assert.equal((await ctx.call('POST', '/api/v1/auth/login', { body: { email: 'ed@lge.com', password: PW2 } })).json.user.mustChange, true);
  assert.equal((await ctx.call('POST', '/api/v1/accounts/u_nope/set-password', { sid: ctx.admin, body: { password: PW } })).status, 404);
  noPlain(ctx, PW, lg); noPlain(ctx, PW2, r);
});

test('pasted emails → rows: the 10 examples (blank lines = groups 5 / 5), names from the email, spaces · commas · semicolons · "Name <email>", duplicates, 100-row cap', () => {
  const text = 'mike.kim@lge.com\nchangha.lee@lge.com\nsaerom.im@lge.com\njungwhan.kuh@lge.com\nkirae.lee@lge.com\n\n\ncorrinne.kang@lge.com\nxavier1.chang@lge.com\nkahseng.kuek@lge.com\nyuning.teo@lge.com\nnansee.yong@lge.com ';
  const p = paste.parse(text);
  assert.equal(p.groups.length, 2); assert.deepEqual(p.groups.map((g) => g.length), [5, 5]);
  assert.deepEqual(p.groups.flat().map((r) => [r.email, r.first, r.last, r.ok]), [
    ['mike.kim@lge.com', 'Mike', 'Kim', true], ['changha.lee@lge.com', 'Changha', 'Lee', true], ['saerom.im@lge.com', 'Saerom', 'Im', true],
    ['jungwhan.kuh@lge.com', 'Jungwhan', 'Kuh', true], ['kirae.lee@lge.com', 'Kirae', 'Lee', true], ['corrinne.kang@lge.com', 'Corrinne', 'Kang', true],
    ['xavier1.chang@lge.com', 'Xavier', 'Chang', true], ['kahseng.kuek@lge.com', 'Kahseng', 'Kuek', true], ['yuning.teo@lge.com', 'Yuning', 'Teo', true], ['nansee.yong@lge.com', 'Nansee', 'Yong', true]]);
  // 앞뒤 공백 · 쉼표 · 세미콜론 · 「이름 <메일>」 · 대문자 · _ - 구분 · 토큰 하나면 Last 빈칸 · CRLF
  const q = paste.parse('  Ann_Lee@LGE.com ;  bo-ram.jung2@lge.com,\r\n"Somchai Kittisak" <somchai.k@lge.co.th>\r\nmike@lge.com\r\nnot-an-email\r\nmike@lge.com');
  assert.deepEqual(q.groups[0].map((r) => [r.email, r.first, r.last, r.ok]), [['ann_lee@lge.com', 'Ann', 'Lee', true], ['bo-ram.jung2@lge.com', 'Bo', 'Jung', true],
    ['somchai.k@lge.co.th', 'Somchai', 'Kittisak', true], ['mike@lge.com', 'Mike', '', true], ['not-an-email', 'Not', 'Email', false]]);
  assert.deepEqual(q.dup, ['mike@lge.com']);
  assert.deepEqual(paste.parse('a.b@lge.com', { skip: ['A.B@lge.com'] }).dup, ['a.b@lge.com'], 'rows already in the table are skipped');
  const many = paste.parse(Array.from({ length: 105 }, (_, i) => `p${i}.x${i}@lge.com`).join('\n'));
  assert.equal(many.groups.flat().length, 100); assert.equal(many.over, 5);
  assert.equal(paste.parse('\n\n  \n').groups.length, 0);
  // 비밀번호 규칙은 서버와 같다
  for (const [pw, em] of [['short', 'a@b.cc'], ['x'.repeat(201), 'a@b.cc'], [' A@B.cc ', 'a@b.cc'], ['long enough 1', 'a@b.cc'], ['', 'a@b.cc']]) assert.equal(paste.pwProblem(pw, em), store.pwProblem(pw, em), pw);
  for (const pw of ['', '  ', '12345', 'x', 'a@b.cc', 'x'.repeat(300)]) assert.equal(paste.adminPwProblem(pw), store.adminPwProblem(pw), pw);
});

test('table rows, one request each (mode set): ready rows are created, a taken email and a blank-password row fail with their reason and can be fixed and sent again', async (t) => {
  await fresh(t);
  const ctx = await app(t);
  await ctx.call('POST', '/api/v1/accounts', { sid: ctx.admin, body: one({ email: 'saerom.im@lge.com', firstName: 'Saerom', lastName: 'Im' }) });   // 이미 있는 계정
  const rows = paste.parse('mike.kim@lge.com\nchangha.lee@lge.com\nsaerom.im@lge.com\n\nxavier1.chang@lge.com\nkirae').groups.flat();
  const reqOf = (r, o) => ({ mode: 'set', email: r.email, firstName: r.first, lastName: r.last, team: '', corporation: 'sg', role: 'viewer', corps: ['sg'], org: 'corp', password: 'Group pass 1234', mustChange: false, send: false, lang: 'en', ...o });
  const res = [];
  for (const [i, r] of rows.entries()) res.push(await ctx.call('POST', '/api/v1/accounts', { sid: ctx.admin, body: reqOf(r, i === 3 ? { password: ' ' } : {}) }));
  assert.deepEqual(res.map((r) => r.json.code || 'ok'), ['ok', 'ok', 'email_taken', 'password_required', 'bad_email']);
  assert.deepEqual(res.map((r) => r.status), [200, 200, 409, 400, 400]);
  assert.equal(res[0].json.account.team, '', 'team is optional'); assert.equal(res[0].json.account.org, 'corp'); assert.deepEqual(res[0].json.account.corps, ['sg']);
  assert.equal(res[0].json.account.corporation, 'sg'); assert.equal(res[0].json.account.name, 'Mike Kim');
  // 고쳐서 다시: 비밀번호 규칙 줄
  const again = await ctx.call('POST', '/api/v1/accounts', { sid: ctx.admin, body: reqOf(rows[3], { password: 'Fixed password 9' }) });
  assert.equal(again.status, 200); assert.equal(again.json.account.name, 'Xavier Chang');
  assert.equal((await ctx.call('POST', '/api/v1/auth/login', { body: { email: 'xavier1.chang@lge.com', password: 'Fixed password 9' } })).status, 200);
  assert.equal((await ctx.call('POST', '/api/v1/auth/login', { body: { email: 'changha.lee@lge.com', password: 'Group pass 1234' } })).status, 200);
  assert.equal(ctx.sent.length, 1, 'send:false → no mail for the table rows (only the first single create sent one)');
  noPlain(ctx, 'Group pass 1234', ...res); noPlain(ctx, 'Fixed password 9', again);
});

test('admin page: Set it myself option, password field with an eye (no generate button), change-at-first-login off by default, Manage button, Create many accounts table; the draft in localStorage never keeps passwords', () => {
  const html = fs.readFileSync(path.join(__dirname, '../admin/accounts/index.html'), 'utf8');
  assert.match(html, /<option value="set">\$\{esc\(T\.howSet\)\}<\/option>/);
  assert.match(html, /howSet:'Set it myself'/); assert.match(html, /typeMany:'Create many accounts'/);
  assert.match(html, /<input type="checkbox" id="iMC">/, 'unchecked by default');
  assert.doesNotMatch(html, /generate/i, 'no Generate button');
  assert.match(html, /id="bSetPw"/); assert.match(html, /set-password/);
  assert.match(html, /<script src="\/shared\/clia-acc-paste\.js"><\/script>/);
  // 임시 보관: 비밀번호 · 상태를 떼고 저장
  assert.match(html, /const strip=\(\{pw,st,err,\.\.\.x\}\)=>x;/);
  assert.match(html, /groups:MANY\.groups\.filter\(g=>gs\.has\(g\.id\)\)\.map\(strip\),rows:keep\.map\(strip\)/);
  for (const m of html.matchAll(/localStorage\.setItem\(([^)]*)\)/g)) assert.doesNotMatch(m[1], /\bpw\b|password/i);
  // 2단계 (2026-12-15): 1 메일(Next 만) · 2 표(Back · Create all ready · 메일 알림) — 버튼은 위, 단계 표시는 라벨만
  const s1 = html.indexOf('id="mS1"'), s2 = html.indexOf('id="mS2"');
  assert.ok(s1 > 0 && s1 < s2);
  const one1 = html.slice(s1, s2), two = html.slice(s2, html.indexOf('`;', s2));
  assert.match(one1, /id="mNext" disabled/); assert.match(one1, /id="mTx"/); assert.doesNotMatch(one1, /id="mT"|id="mAll"/);
  assert.match(two, /id="mBack"/); assert.match(two, /id="mAll"/); assert.match(two, /id="mMail"/); assert.doesNotMatch(two, /id="mTx"/);
  assert.ok(two.indexOf('id="mAll"') < two.indexOf('id="mT"'), 'buttons above the table');
  assert.match(html, /<ol class="ba-steps" id="mSteps"><li data-s="1"><b>1<\/b>\$\{esc\(T\.mStep1\)\}<\/li><li data-s="2"><b>2<\/b>\$\{esc\(T\.mStep2\)\}<\/li><\/ol>/);
  assert.match(html, /mStep1:'Emails',mStep2:'Accounts'/);
  assert.match(html, /<div id="mS2" hidden>/, 'starts on step 1 (no table)');
  // 볼 수 있는 법인 = 드롭다운 하나 (2026-12-15): 국기 줄 없음 · 요약 All / 「TH, SG」 / — · 목록은 body 에 (표 밖) · All 은 전체 켜기/끄기 · 바깥 클릭 · Esc 로 닫힘
  assert.doesNotMatch(html, /class="flags"/, 'no flag row in the table');
  assert.match(html, /<td>\$\{flags\(r\.corps,r\.role,dn,'data-f="corps"'\)\}<\/td>/); assert.match(html, /<td>\$\{flags\(g\.corps,g\.role,!open,'data-h="corps"'\)\}<\/td>/);
  assert.match(html, /aria-haspopup="listbox"/); assert.match(html, /document\.body\.appendChild\(p\)/);
  assert.match(html, /t\.corps=e\.target\.checked\?Object\.keys\(CORPS\):\[\]/);
  assert.match(html, /e\.key==='Escape'&&DD/); assert.match(html, /addEventListener\('mousedown'/);
  const ctx = { CORPS: { uk: 1, de: 1, th: 1, sg: 1, sa: 1 }, ALL_CORPS_ROLES: ['admin'], T: { mAllCorps: 'All' } };
  const ddSum = new Function(...Object.keys(ctx), 'return ' + html.match(/const ddSum=([^;]+);/)[1])(...Object.values(ctx));
  assert.deepEqual([ddSum([], 'editor'), ddSum(['sg', 'th'], 'editor'), ddSum(['uk', 'de', 'th', 'sg', 'sa'], 'viewer'), ddSum([], 'admin')], ['—', 'TH, SG', 'All', 'All']);
});
