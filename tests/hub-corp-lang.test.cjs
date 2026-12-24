// 허브 머리: 법인 고르기와 화면 언어가 따로 (2026-12-24 QA)
const test = require('node:test');
const assert = require('node:assert/strict');
const { pw, start } = require('./fixtures/role-ui.cjs');
const skip = !pw && 'playwright not installed';
const st = (p) => p.evaluate(() => ({ corp: CORP, en: UI_EN, off: tbCorp.disabled, lang: !tbLang.hidden, pop: !!document.getElementById('corpPop') }));
const shot = (p, n) => process.env.SHOT && p.screenshot({ path: process.env.SHOT + n, clip: { x: 900, y: 0, width: 540, height: 280 } });

test('several corporations: the name opens the list, TH / EN only changes the language', { skip, timeout: 60000 }, async (t) => {
  const { open } = await start(t); const { p } = await open('admin', '/clia/');
  await p.waitForFunction(() => !document.getElementById('tbCorp').disabled);
  assert.deepEqual(await st(p), { corp: 'uk', en: true, off: false, lang: false, pop: false }, 'UK is English already: no language button');
  await p.click('#tbCorp'); await p.click('#corpPop [data-c=th]'); await p.waitForFunction(() => !tbLang.hidden);
  assert.deepEqual(await st(p), { corp: 'th', en: true, off: false, lang: true, pop: false });
  await p.click('#tbLang'); assert.deepEqual(await st(p), { corp: 'th', en: false, off: false, lang: true, pop: false });
  await p.click('#tbCorp'); assert.deepEqual(await st(p), { corp: 'th', en: false, off: false, lang: true, pop: true });
  await p.waitForTimeout(300); await shot(p, 'many.png');
  await p.click('#tbLang'); assert.deepEqual(await st(p), { corp: 'th', en: true, off: false, lang: true, pop: false }, 'the list closes');
});

test('one corporation: the name is plain text', { skip, timeout: 60000 }, async (t) => {
  const { open } = await start(t); const { p } = await open('editor', '/clia/');
  await p.waitForFunction(() => CORP === 'th' && !tbLang.hidden); await p.waitForTimeout(300); await shot(p, 'one.png');
  await p.click('#tbCorpName', { force: true }); assert.deepEqual(await st(p), { corp: 'th', en: true, off: true, lang: true, pop: false });
  await p.click('#tbLang'); assert.equal((await st(p)).en, false);
});
