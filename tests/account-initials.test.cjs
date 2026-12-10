// 계정 동그라미 머리글자 (2026-12-10): 「[TEST] Somchai」 + 「LGE TH」 가 「[L」 로 나오던 것.
//   규칙: [..] (..) {..} 꼬리표를 빼고 이름 · 성의 첫 글자(유니코드 글자). 이름 · 성이 없으면 이름(메일)에서 꼬리표를 뺀 앞 두 글자. 글자가 없으면 지금처럼(숫자 · 「?」).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
let pw = null;
try { pw = require('playwright'); } catch (_) {}
const launch = async () => { try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); } };

test('initials skip tags and non-letters', { skip: !pw && 'playwright not installed', timeout: 60000 }, async (t) => {
  const browser = await launch();
  t.after(() => browser.close());
  const p = await browser.newPage();
  await p.setContent('<!doctype html><title>t</title>');
  await p.addScriptTag({ path: path.join(__dirname, '..', 'shared', 'clia-account.js') });
  const ini = (u) => p.evaluate((x) => window.CliaAccount.initials(x), u);
  assert.equal(await ini({ firstName: '[TEST] Somchai', lastName: 'LGE TH', name: '[TEST] Somchai LGE TH' }), 'SL');
  assert.equal(await ini({ firstName: '[TEST] Malee', lastName: 'HSAD TH', name: '[TEST] Malee HSAD TH' }), 'MH');
  assert.equal(await ini({ firstName: 'Bo', lastName: 'Na' }), 'BN', 'plain names as before');
  assert.equal(await ini({ firstName: '(QA) "Anna"', lastName: '-Lee' }), 'AL');
  assert.equal(await ini({ firstName: '[สมชาย]', lastName: '[TEST]' }), 'สT', 'a part that is only a tag still gives its first letter');
  assert.equal(await ini({ firstName: '정혁', lastName: '서' }), '정서');
  assert.equal(await ini({ firstName: 'سارة', lastName: 'علي' }), 'سع');
  assert.equal(await ini({ name: '[TEST] Somchai LGE TH' }), 'SO', 'no first/last: first two letters after the tag');
  assert.equal(await ini({ name: 'Pat Walker' }), 'PA');
  assert.equal(await ini({ email: 'gg@example.test' }), 'GG');
  assert.equal(await ini({ firstName: '42', lastName: '7', name: '42 7' }), '42', 'no letters: digits as before');
  assert.equal(await ini({ name: '[]' }), '?');
  assert.equal(await ini({}), '?');
});
