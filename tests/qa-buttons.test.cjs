// 버튼 글이 잘리거나 팝업 밖으로 나가지 않는다 — 벌크 Review 의 화면 · 팝업을 다섯 언어로 (진짜 브라우저).
//   반복된 실수: 영어로만 보고 독일어 · 태국어에서 버튼이 잘렸다 (#383 · #392 · #411). 글 길이가 아니라 그려진 자리를 잰다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./fixtures/market-xlsx.cjs');
const { startLab } = require('./fixtures/qa-lab.cjs');
const { launch, openAs, makeJob, cutButtons } = require('./fixtures/qa-lab/screen.cjs');
let pw = null;
try { pw = require('playwright'); } catch (_) {}

test('bulk review buttons are not cut off in any of the five languages', { skip: !pw && 'playwright is not installed', timeout: 240000 }, async (t) => {
  const lab = await startLab();
  t.after(() => lab.stop());
  const job = await makeJob(lab, await fx.shopee({}, { names: 'th' }));
  const browser = await launch();
  t.after(() => browser.close());
  const J = `/api/v1/bulk/jobs/${job}`, url = (lang, more = '') => `${lab.base}/bulk/?lang=${lang}&corp=th&channel=shopee&check=1&job=${job}&step=review${more}`;
  const decide = async (action, row, more = {}) => {
    const it = (await lab.call('manager', 'GET', J)).body.items.find((x) => x.row === row);
    const r = await lab.call('manager', 'POST', J + '/check', { action, rows: [row], reviewed: { [row]: { hash: it.hash, contentDigest: it.contentDigest } }, ...more });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  };
  const LANGS = ['en', 'ko', 'th', 'de', 'ar'], WIDTHS = [1440, 1024];
  const look = async (page, where) => { await page.waitForTimeout(300); assert.deepEqual(await cutButtons(page), [], where); };
  const each = async (who, name, fn) => {
    for (const width of WIDTHS) await Promise.all(LANGS.map(async (lang) => {
      const page = await openAs(browser, lab, who, { width });
      try { await fn(page, lang, `${name} · ${lang} · ${width}px`); assert.deepEqual(page.wrong, [], lang); } finally { await page.context().close(); }
    }));
  };

  await t.test('product list and one product, as the approver', () => each('manager', 'review', async (p, lang, at) => {
    await p.goto(url(lang)); await p.waitForSelector('#rvSel'); await look(p, at + ' · list');
    await p.goto(url(lang, '&view=one&row=6')); await p.waitForSelector('#dk [data-a="ok"]'); await look(p, at + ' · product');
    await p.click('#dk [data-a="changes"]'); await look(p, at + ' · change request');
  }));

  await decide('ok', 6); await decide('changes', 7, { comment: 'typo' });
  await t.test('download menu and the "still to approve" window, as an editor who can approve (three buttons)', () => each('approver', 'download', async (p, lang, at) => {
    await p.goto(url(lang)); await p.click('#ckDl'); await p.waitForSelector('#rvDlP'); await look(p, at + ' · menu');
    await p.locator('#rvDlP .opt:not([disabled])').first().click(); await p.waitForSelector('.rv-modal .xpb button'); assert.equal(await p.locator('.rv-modal .xpb button').count(), 3, at); await look(p, at + ' · window');
  }));
});
