// 계정 관리 화면의 프로필 동그라미 (2026-12-09, admin/accounts/index.html)
//   목록 이름 왼쪽 · 검토(승인 대기) · 관리 창 머리: 허브에서 고른 사진(store.view 의 avatar 주소) · 없으면 이름 첫 글자 (허브 계정 창과 같은 .clia-acc-av)
//   사진 파일을 못 읽으면(staging 처럼 파일이 없는 곳) 글자로 바뀐다.
//   합성 계정 · 임시 폴더만. 버킷 · 메일 · 운영 데이터에 닿지 않는다. Playwright · 크로미움이 없으면 화면 테스트만 건너뛴다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');

process.env.ACCOUNTS = 'on';
process.env.AUTH_MODE = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-acc-av-'));
process.on('exit', () => fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }));
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|RESEND_API_KEY$|AUTH_PEER_URL$)/.test(k)) delete process.env[k];
const ROOT = path.join(__dirname, '..');
const store = require('../auth/store');
const guard = require('../auth/guard');
const cstore = require('../crawl-store');

let pw = null;
try { pw = require('playwright'); } catch (_) {}
async function launch() {
  try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); }
}
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const PHOTO = fs.readFileSync(path.join(ROOT, 'shared/assets/characters/joy-smile.webp'));

// 합성 사람: 관리자(사진) · 활성(사진 없음) · 활성(사진 기록은 있는데 파일이 없음) · 승인 대기(사진 없음)
async function people(t) {
  store._reset();
  fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.mkdirSync(process.env.AUTH_DIR, { recursive: true });
  t.mock.method(cstore, 'putBuffer', async () => {}); t.mock.method(cstore, 'getBuffer', async () => null); t.mock.method(cstore, 'removeKeys', async () => {});
  await store.load();
  const env = process.env.AUTH_ADMIN_EMAILS; process.env.AUTH_ADMIN_EMAILS = 'ava.admin@lge.example';
  t.after(() => { if (env === undefined) delete process.env.AUTH_ADMIN_EMAILS; else process.env.AUTH_ADMIN_EMAILS = env; });
  const mk = (email, firstName, lastName, corporation) => store.signup({ email, firstName, lastName, password: 'correct horse 1', corporation, team: 'OBS' }).then((r) => r.account);
  const ava = await mk('ava.admin@lge.example', 'Ava', 'Admin', 'hsad');
  const ben = await mk('ben.nophoto@lge.example', 'Ben', 'Novak', 'uk');
  const gus = await mk('gus.gone@lge.example', 'Gus', 'Gone', 'de');
  const pat = await mk('pat.pending@lge.example', 'Pat', 'Wells', 'de');
  for (const a of [ben, gus]) assert.ok((await store.change(ava.id, a.id, 'approve', { role: 'operator', corps: [a.corporation] })).account);
  assert.ok((await store.setAvatar(store.byId(ava.id), PHOTO)).user || store.byId(ava.id).avatar, 'admin photo saved');
  await store.setAvatar(store.byId(gus.id), PHOTO);
  for (const f of fs.readdirSync(path.join(process.env.AUTH_DIR, 'avatars'))) if (f.startsWith(gus.id)) fs.rmSync(path.join(process.env.AUTH_DIR, 'avatars', f));   // 기록만 남기고 파일은 없앤다
  return { ava, ben, gus, pat, sid: store.newSession(ava.id) };
}
async function app(t) {
  const a = express();
  a.use(express.json());
  a.use(guard.middleware);
  a.use(require('../auth/routes').router);
  a.use(require('../admin-routes').router);
  a.use(express.static(ROOT));
  const server = a.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  return 'http://127.0.0.1:' + server.address().port;
}

test('accounts page: avatar circle uses the hub look (.clia-acc-av) and initials helper; CSS only adds a size and a row', () => {
  const page = read('admin/accounts/index.html'), css = read('shared/clia-ui.css'), acc = read('shared/clia-account.js');
  assert.match(acc, /window\.CliaAccount = \{[^}]*\binitials\b[^}]*\}/, 'hub initials are shared, not copied');
  assert.match(page, /CliaAccount\.initials\(a\)/);
  assert.match(page, /class="clia-acc-av clia-acc-av-sm"/);
  assert.match(page, /<td><div class="clia-who">\$\{avHtml\(a\)\}/, 'list: circle left of the name');
  assert.match(page, /<div class="clia-who">\$\{avHtml\(a\)\}<h3 id="dT">/, 'review / manage window head');
  const added = css.split('\n').filter((l) => /clia-acc-av-sm|\.clia-who/.test(l));
  assert.equal(added.length, 2);
  for (const l of added) assert.doesNotMatch(l, /#[0-9a-f]{3,8}\b|rgb|hsl/i, 'no new colours');
});

test('accounts page: every account history event the server writes has an English and a Korean label (no internal names like avatar_set)', () => {
  const page = read('admin/accounts/index.html');
  const types = new Set();
  for (const f of ['auth/store.js', 'auth/routes.js']) for (const m of read(f).matchAll(/logEvent\('([a-z_]+)'/g)) types.add(m[1]);
  types.delete('mail');   // 메일 기록은 따로 (mail_ok · mail_no + 제목)
  assert.ok(types.has('avatar_set') && types.size > 10, 'found the server event names');
  const evBlocks = [...page.matchAll(/\n\s*ev:\{([^}]*)\}/g)].map((m) => m[1]);
  assert.equal(evBlocks.length, 2, 'en + ko');
  for (const [i, b] of evBlocks.entries()) for (const ty of types) assert.match(b, new RegExp(`(^|,)${ty}:'`), `${['en', 'ko'][i]} label for ${ty}`);
  assert.match(page, /T\.ev\[e\.type\]\|\|T\.ev\.other/, 'unknown names fall back to a plain label, not the internal name');
});
test('accounts list API: avatar address for people with a photo, null without; admins can open another person\'s photo', async (t) => {
  const { ava, ben, gus, pat, sid } = await people(t);
  const base = await app(t);
  const r = await fetch(base + '/api/v1/accounts', { headers: { Cookie: `${guard.COOKIE}=${sid}`, Accept: 'application/json' } });
  assert.equal(r.status, 200);
  const by = Object.fromEntries((await r.json()).accounts.map((a) => [a.email, a]));
  assert.match(by[ava.email].avatar, new RegExp(`^/api/v1/auth/avatar/${ava.id}\\?v=\\d+$`));
  assert.match(by[gus.email].avatar, /^\/api\/v1\/auth\/avatar\//);
  assert.equal(by[ben.email].avatar, null);
  assert.equal(by[pat.email].avatar, null);
  const img = await fetch(base + by[ava.email].avatar, { headers: { Cookie: `${guard.COOKIE}=${sid}` } });
  assert.deepEqual([img.status, img.headers.get('content-type')], [200, 'image/webp']);
  assert.equal((await fetch(base + by[gus.email].avatar, { headers: { Cookie: `${guard.COOKIE}=${sid}` } })).status, 404, 'file gone → 404 (page falls back to initials)');
});

test('accounts page in a browser: photo or initials in the list, the review window and the manage window', { skip: !pw && 'playwright not installed' }, async (t) => {
  const { ava, ben, gus, pat, sid } = await people(t);
  const base = await app(t);
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('no chromium: ' + e.message); return; }
  t.after(() => browser.close());
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addCookies([{ name: guard.COOKIE, value: sid, url: base }]);
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(base + '/admin/accounts/?lang=en');
  await page.waitForSelector('#rows tr[data-id]');
  const cell = (id) => page.locator(`#rows tr[data-id="${id}"] td:first-child`);
  // 사진 있는 사람: 사진이 실제로 그려진다 · 이름 왼쪽
  await page.waitForFunction((id) => { const i = document.querySelector(`#rows tr[data-id="${id}"] .clia-acc-av img`); return i && i.complete && i.naturalWidth > 0; }, ava.id);
  const box = await cell(ava.id).locator('.clia-acc-av').boundingBox(), name = await cell(ava.id).locator('b').boundingBox();
  assert.ok(box.x + box.width <= name.x, 'circle sits left of the name');
  assert.ok(Math.round(box.width) === Math.round(box.height) && box.width >= 32 && box.width <= 34, 'small circle (32px + 1px border)');
  // 사진 없는 사람: 이름 첫 글자 (허브와 같은 규칙 — 이름 + 성)
  assert.equal(await cell(ben.id).locator('.clia-acc-av').textContent(), 'BN');
  assert.equal(await cell(ben.id).locator('.clia-acc-av img').count(), 0);
  assert.equal(await cell(pat.id).locator('.clia-acc-av').textContent(), 'PW');
  // 사진 파일이 없으면 글자로
  await page.waitForFunction((id) => document.querySelector(`#rows tr[data-id="${id}"] .clia-acc-av`).textContent === 'GG', gus.id);
  // 모양은 허브 계정 창과 같은 값 (동그라미 · 연회색 바탕 · 연회색 테두리)
  const look = await cell(ben.id).locator('.clia-acc-av').evaluate((el) => { const s = getComputedStyle(el); return [s.borderRadius, s.backgroundColor, s.borderTopColor]; });
  const ref = await page.evaluate(() => { const r = getComputedStyle(document.documentElement); return [r.getPropertyValue('--clia-gray-100').trim(), r.getPropertyValue('--clia-gray-200').trim()]; });
  assert.equal(look[0], '50%');
  const rgb = (v) => page.evaluate((c) => { const d = document.createElement('i'); d.style.color = c; document.body.appendChild(d); const o = getComputedStyle(d).color; d.remove(); return o; }, v);
  assert.equal(look[1], await rgb(ref[0])); assert.equal(look[2], await rgb(ref[1]));
  if (process.env.AVATAR_SHOT) await page.screenshot({ path: path.join(process.env.AVATAR_SHOT, 'accounts-list.png') });
  // 검토 창 (승인 대기): 머리에 같은 동그라미 + 이름
  await page.locator(`#rows button[data-m="${pat.id}"]`).click();
  await page.waitForSelector('#dlg:not([hidden]) #dT');
  assert.equal(await page.locator('#dB .clia-who .clia-acc-av').textContent(), 'PW');
  assert.equal(await page.locator('#dB .clia-who #dT').textContent(), 'Pat Wells');
  if (process.env.AVATAR_SHOT) await page.screenshot({ path: path.join(process.env.AVATAR_SHOT, 'accounts-review.png') });
  await page.locator('#bX').click();
  // 관리 창: 사진
  await page.locator(`#rows button[data-m="${ava.id}"]`).click();
  await page.waitForFunction(() => { const i = document.querySelector('#dB .clia-who .clia-acc-av img'); return i && i.complete && i.naturalWidth > 0; });
  // 기록 칸: 사진을 바꾼 기록은 사람 말로 (내부 이름 avatar_set 이 보이지 않게)
  await page.waitForFunction(() => /Changed profile picture/.test(document.getElementById('dH').textContent));
  assert.doesNotMatch(await page.locator('#dH').textContent(), /avatar_|[a-z]+_[a-z]+/);
  if (process.env.AVATAR_SHOT) await page.screenshot({ path: path.join(process.env.AVATAR_SHOT, 'accounts-manage.png') });
  await page.locator('#bX').click();
  // 관리 창: 사진 파일이 없으면 글자
  await page.locator(`#rows button[data-m="${gus.id}"]`).click();
  await page.waitForFunction(() => { const s = document.querySelector('#dB .clia-who .clia-acc-av'); return s && s.textContent === 'GG'; });
  assert.deepEqual(errs, []);
});

test('admin page in a browser: big title and tab say "Admin" (Korean 「관리자」); the inner menu item stays "Accounts" (2026-12-10)', { skip: !pw && 'playwright not installed' }, async (t) => {
  const { sid } = await people(t);
  const base = await app(t);
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('no chromium: ' + e.message); return; }
  t.after(() => browser.close());
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addCookies([{ name: guard.COOKIE, value: sid, url: base }]);
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  for (const [lang, title, item] of [['en', 'Admin', 'Accounts'], ['ko', '관리자', '계정 관리']]) {
    await page.goto(base + '/admin/accounts/?lang=' + lang);
    await page.waitForSelector('#rows tr[data-id]');
    assert.equal(await page.locator('#h').textContent(), title, lang);
    assert.equal(await page.title(), 'CLIA · ' + title, lang);
    assert.equal((await page.locator('.clia-rail-item[aria-current="page"] span').textContent()).trim(), item, lang);
    assert.equal(new URL(page.url()).pathname, '/admin/accounts/');
    if (process.env.ADMIN_SHOT) await page.screenshot({ path: path.join(process.env.ADMIN_SHOT, `admin-title-${lang}.png`) });
  }
  assert.deepEqual(errs, []);
});

test('group names in a browser (2026-12-10): Group list HSAD HQ · LGE Subsidiary · LGE HQ · Marketing / Ad agency (no BU); approval window guesses from the corporation (HSAD TH and Others companies → Marketing / Ad agency)', { skip: !pw && 'playwright not installed' }, async (t) => {
  const { ava, ben, pat, sid } = await people(t);
  const mk = (email, firstName, lastName, corporation, company) => store.signup({ email, firstName, lastName, password: 'correct horse 1', corporation, company, team: 'OBS' }).then((r) => r.account);
  const som = await mk('som.th@hsad.example', 'Som', 'Chai', 'hsadth');
  const kim = await mk('kim.studio@studio.example', 'Kim', 'Lee', 'other', 'Bangkok Studio');
  const hqp = await mk('hana.hq@lge.example', 'Hana', 'Cho', 'hq');
  assert.ok((await store.change(ava.id, ben.id, 'update', { role: 'editor', corps: ['uk'], org: 'corp' })).account);
  const base = await app(t);
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('no chromium: ' + e.message); return; }
  t.after(() => browser.close());
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: process.env.GROUP_SHOT ? 2 : 1 });
  await ctx.addCookies([{ name: guard.COOKIE, value: sid, url: base }]);
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  const groups = async () => page.locator('#fO option').evaluateAll((xs) => xs.map((x) => [x.value, x.textContent]));
  for (const [lang, names] of [['en', ['HSAD HQ', 'LGE Subsidiary', 'LGE HQ', 'Marketing / Ad agency']], ['ko', ['HSAD HQ', 'LGE 법인', 'LGE HQ', '마케팅 · 광고 대행사']]]) {
    await page.goto(base + '/admin/accounts/?lang=' + lang);
    await page.waitForSelector('#rows tr[data-id]');
    // 목록: 저장된 그룹(corp)이 새 이름으로
    assert.match(await page.locator(`#rows tr[data-id="${ben.id}"]`).textContent(), new RegExp(names[1]), lang);
    // 승인 창: 소속에서 짐작한 그룹이 골라져 있다
    for (const [a, want] of [[som, 'publisher'], [kim, 'publisher'], [hqp, 'hq'], [pat, 'corp']]) {
      await page.locator(`#rows button[data-m="${a.id}"]`).click();
      await page.waitForSelector('#dlg:not([hidden]) #fO');
      assert.deepEqual(await groups(), [['', '—'], ...['hsad', 'corp', 'hq', 'publisher'].map((k, i) => [k, names[i]])], lang);
      assert.equal(await page.locator('#fO').inputValue(), want, `${lang} ${a.email}`);
      if (a === som) assert.deepEqual(await page.locator('#fC input:checked').evaluateAll((xs) => xs.map((x) => x.value)), ['th'], 'HSAD TH still sees Thailand by default');
      // 회사 이름 칸 (2026-12-11): Marketing / Ad agency 일 때만. HSAD TH · Others 는 정해진 이름(고칠 수 없음)
      const co = { som: 'HSAD TH', kim: 'Bangkok Studio' }[a === som ? 'som' : a === kim ? 'kim' : ''];
      assert.equal(await page.locator('#fCoW').isVisible(), !!co, `${lang} ${a.email} company field`);
      if (co) { assert.equal(await page.locator('#fCo').inputValue(), co); assert.equal(await page.locator('#fCo').evaluate((x) => x.readOnly), true); }
      await page.locator('#bX').click();
    }
    // LGE HQ 소속을 Marketing / Ad agency 로: 칸이 나오고 비우면 승인 안 됨
    await page.locator(`#rows button[data-m="${hqp.id}"]`).click();
    await page.waitForSelector('#dlg:not([hidden]) #fO');
    await page.locator('#fR').selectOption('editor');
    await page.locator('#fO').selectOption('publisher');
    assert.equal(await page.locator('#fCoW').isVisible(), true);
    assert.equal(await page.locator('#fCo').evaluate((x) => x.readOnly), false);
    await page.locator('#bOk').click();
    assert.equal(await page.locator('#dE').textContent(), lang === 'en' ? 'Enter your company name.' : '회사 이름을 적어 주세요.');
    assert.equal(store.byId(hqp.id).status, 'pending');
    if (process.env.GROUP_SHOT) { await page.locator('#fCo').fill('Siam Agency'); await page.locator('#dE').evaluate((x) => { x.textContent = ''; }); await page.screenshot({ path: path.join(process.env.GROUP_SHOT, `group-company-${lang}.png`) }); await page.locator('#fCo').fill(''); }
    await page.locator('#fO').selectOption('corp');
    assert.equal(await page.locator('#fCoW').isVisible(), false);
    await page.locator('#bX').click();
    // 관리 창: 같은 목록 (캡처)
    await page.locator(`#rows button[data-m="${ben.id}"]`).click();
    await page.waitForSelector('#dlg:not([hidden]) #fO');
    assert.deepEqual((await groups()).map((x) => x[1]).slice(1), names, lang);
    if (process.env.GROUP_SHOT) {
      const box = await page.locator('#fO').boundingBox();
      await page.screenshot({ path: path.join(process.env.GROUP_SHOT, `group-manage-${lang}.png`) });
      await page.evaluate(() => { const s = document.getElementById('fO'); s.size = s.options.length; Object.assign(s.style, { height: 'auto', backgroundImage: 'none', position: 'relative', zIndex: 5, padding: '6px' }); });   // 펼친 목록은 캡처에 안 찍혀서 칸을 펼쳐 둔다 (캡처 때만)
      await page.screenshot({ path: path.join(process.env.GROUP_SHOT, `group-list-${lang}.png`), clip: { x: box.x - 260, y: box.y - 110, width: 560, height: 300 } });
    }
    await page.locator('#bX').click();
  }
  assert.deepEqual(errs, []);
});

test('manage window in a browser: Corporation picker (same list as sign-up) for an admin with no corporation; saving changes only the corporation, not group or corporation access; history says "Corporation changed" (2026-12-10)', { skip: !pw && 'playwright not installed' }, async (t) => {
  const { ava, ben, sid } = await people(t);
  // 운영의 시스템이 만든 관리자처럼: 관리자 · 소속 없음 · 그룹 없음
  assert.ok((await store.change(ava.id, ben.id, 'update', { role: 'admin', corps: [] })).account);
  Object.assign(store.byId(ben.id), { requestedCorp: '' }); delete store.byId(ben.id).corporation; store.saveAccounts();
  const base = await app(t);
  let browser;
  try { browser = await launch(); } catch (e) { t.skip('no chromium: ' + e.message); return; }
  t.after(() => browser.close());
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addCookies([{ name: guard.COOKIE, value: sid, url: base }]);
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(base + '/admin/accounts/?lang=en');
  await page.waitForSelector(`#rows tr[data-id="${ben.id}"]`);
  assert.match(await page.locator(`#rows tr[data-id="${ben.id}"]`).textContent(), /—/, 'empty corporation shows "—"');
  await page.locator(`#rows button[data-m="${ben.id}"]`).click();
  await page.waitForSelector('#dlg:not([hidden]) #iO');
  assert.deepEqual(await page.locator('#iO option').allTextContents(), ['Select a corporation', 'LGEUK', 'LGEDE', 'LGETH', 'LGESG', 'LGESJ', 'LGE HQ', 'HSAD', 'HSAD TH', 'Others']);
  assert.equal(await page.locator('#iO').inputValue(), '', 'nothing filled in for an empty corporation');
  assert.equal(await page.locator('#iO').evaluate((el) => el.closest('.clia-field-row') !== null && el.closest('.clia-field-row').previousElementSibling.querySelector('#fR') !== null), true, 'right under the Role · Group row, same field look');
  if (process.env.CORP_SHOT) await page.screenshot({ path: path.join(process.env.CORP_SHOT, 'manage-before.png') });
  const group = await page.locator('#fO').inputValue(), checks = await page.locator('#fC input').evaluateAll((xs) => xs.map((x) => x.checked));
  await page.selectOption('#iO', 'hsad');
  assert.equal(await page.locator('#fO').inputValue(), group, 'group not changed by the corporation');
  assert.deepEqual(await page.locator('#fC input').evaluateAll((xs) => xs.map((x) => x.checked)), checks, 'corporation access not changed');
  await page.locator('#bSave').click();
  await page.waitForSelector('#dlg[hidden]', { state: 'attached' });
  await page.waitForFunction((id) => /HSAD/.test(document.querySelector(`#rows tr[data-id="${id}"]`).textContent), ben.id);
  assert.deepEqual([store.byId(ben.id).corporation, store.byId(ben.id).org || '', store.byId(ben.id).role], ['hsad', '', 'admin']);
  await page.locator(`#rows button[data-m="${ben.id}"]`).click();
  await page.waitForSelector('#dlg:not([hidden]) #iO');
  assert.equal(await page.locator('#iO').inputValue(), 'hsad');
  await page.waitForFunction(() => /Corporation changed · HSAD/.test(document.getElementById('dH').textContent));
  if (process.env.CORP_SHOT) await page.screenshot({ path: path.join(process.env.CORP_SHOT, 'manage-after.png') });
  // 외부 대행사: Others → 이름
  await page.selectOption('#iO', 'other');
  assert.equal(await page.locator('#iC').isVisible(), true);
  await page.fill('#iC', 'Bangkok Studio'); await page.locator('#bSave').click();
  await page.waitForFunction((id) => /Bangkok Studio/.test(document.querySelector(`#rows tr[data-id="${id}"]`).textContent), ben.id);
  assert.deepEqual([store.byId(ben.id).corporation, store.byId(ben.id).company], ['other', 'Bangkok Studio']);
  assert.deepEqual(errs, []);
});
