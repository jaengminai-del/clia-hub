// Shopee 싱가포르 (2026-12-15 장혁님): 엑셀의 원래 설명 글은 글자 하나 안 바꾸고, 이미지 주소만 CLIA 것으로 · 글은 자르지 않는다.
//   TH(요약 + 이미지)는 그대로. Review 카드 위 글은 보기만 (수정 요청 단위 없음) · 길면 접기. 합성 데이터만 — 운영 데이터 · 메일 없음
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const JSZip = require('jszip');
const SH = require('../bulk-shopee');
const SG = require('./fixtures/shopee-sg-rows.cjs');

const NEW = Array.from({ length: 14 }, (_, k) => `https://clia.example.test/media/slices/abc/slice_${String(k + 1).padStart(2, '0')}.jpg`);
const noShopee = (s) => s.split('\n').filter((l) => !SH.isImgLine(l)).join('\n');
const noNew = (s) => s.split('\n').filter((l) => !NEW.includes(l)).join('\n');
const bodyOf = (s) => s.slice(0, s.indexOf('\n\nhttps://'));

test('row with image addresses: text kept to the character, CLIA addresses where the old ones were', () => {
  const d = SH.compose(SG.A, NEW.slice(0, 5));
  assert.equal(d.text, bodyOf(SG.A) + '\n\n' + NEW.slice(0, 5).join('\n'));
  assert.equal(noNew(d.text), noShopee(SG.A), 'every other character (●, ®, U+200B, U+FEFF, NBSP, blank lines) unchanged');
  for (const ch of ['​', '﻿', ' ', '●', '®']) assert.ok(d.text.includes(ch), ch);
  assert.ok(!/cf\.shopee\.sg/.test(d.text), 'old Shopee images gone');
  assert.deepEqual({ used: d.used, cut: d.cut, tooLong: d.tooLong }, { used: 5, cut: false, tooLong: 0 });
});

test('row with text after the images: that text stays after the new images', () => {
  const d = SH.compose(SG.B, NEW.slice(0, 4));
  assert.equal(d.text, bodyOf(SG.B) + '\n\n' + NEW.slice(0, 4).join('\n') + '\n*Terms & conditions apply. Gift colour may vary.');
  assert.equal(noNew(d.text), noShopee(SG.B));
});

test('row without images: one blank line, then the images; empty cell gives images only', () => {
  const d = SH.compose(SG.C, NEW.slice(0, 3));
  assert.equal(d.text, SG.C + '\n\n' + NEW.slice(0, 3).join('\n'));
  assert.equal(SH.compose(SG.C + '\n', NEW.slice(0, 1)).text, SG.C + '\n\n' + NEW[0], 'a trailing newline is kept, not doubled');
  assert.equal(SH.compose('', NEW.slice(0, 2)).text, NEW.slice(0, 2).join('\n'));
});

test('long text is never cut: 5,000 characters + 12 images, more than 5,000 only warns, images go only past the cell limit', () => {
  const d = SH.compose(SG.LONG, NEW);
  assert.equal(d.chars, 5000);
  assert.ok(d.text.startsWith(bodyOf(SG.LONG)) && bodyOf(SG.LONG).length === 5000, 'all 5,000 characters kept');
  assert.deepEqual({ used: d.used, cut: d.cut, tooLong: d.tooLong }, { used: 12, cut: true, tooLong: 0 }, 'first 12 images (Shopee), nothing else dropped');
  assert.ok(d.text.length > 5600, 'whole cell is longer than 5,000 — like the live rows');
  const over = SH.compose(bodyOf(SG.LONG) + 'xyz\n\n' + SG.img(1), NEW.slice(0, 3));
  assert.equal(over.tooLong, 5003); assert.equal(over.used, 3);
  assert.ok(over.text.startsWith(bodyOf(SG.LONG) + 'xyz\n\n'));
  const cell = SH.compose(SG.C, NEW.slice(0, 6), { cellMax: SG.C.length + 2 + NEW[0].length * 2 + 1 });
  assert.equal(cell.used, 2); assert.equal(cell.cut, true); assert.ok(cell.text.startsWith(SG.C + '\n\n'), 'text intact, back images dropped');
});

test('Shopee image host rule matches bulk-routes upload detection', () => {
  for (const u of ['https://cf.shopee.sg/file/abc', 'https://down-sg.img.susercontent.com/file/abc', ' https://cf.shopee.co.th/file/x\r']) assert.ok(SH.isImgLine(u), u);
  for (const u of ['https://www.lg.com/sg/x.jpg', 'See https://cf.shopee.sg/file/abc', NEW[0]]) assert.ok(!SH.isImgLine(u), u);
});

// 행의 원래 글 = 올린 source.xlsx 그 행 설명 칸 (As is description 과 같은 것). TH 작업은 원래 글을 쓰지 않는다 (예전 결과 그대로)
const jobs = require('../bulk-jobs');
const store = require('../crawl-store');
const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
async function upload(t, cells) {
  const id = randomBytes(8).toString('hex'), sheet = 'xl/worksheets/sheet1.xml';
  t.mock.method(store, 'putBuffer', async () => {}); t.mock.method(store, 'getBuffer', async () => null);
  t.after(() => fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }));
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="T" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file(sheet, '<worksheet><sheetData>' + cells.map((v, i) => `<row r="${i + 2}"><c r="B${i + 2}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c></row>`).join('') + '</sheetData></worksheet>');
  await jobs.saveUpload(id, await zip.generateAsync({ type: 'nodebuffer' }), {});
  return { id: 'j' + id.slice(1), upload: id, sheet, descCol: 2, channel: 'shopee', items: cells.map((_, i) => ({ row: i + 2, slug: 's' + i, url: 'https://www.lg.com/sg/tvs/x' + i + '/' })) };
}

test('SG rows read their own original cell; TH and other channels do not', async (t) => {
  const j = await upload(t, [SG.A, SG.B, SG.C, '']);
  const sg = { ...j, country: 'sg' };
  assert.equal(await jobs._baseOf(sg, sg.items[0]), SG.A);
  assert.equal(await jobs._baseOf(sg, sg.items[1]), SG.B);
  assert.equal(await jobs._baseOf(sg, sg.items[2]), SG.C);
  assert.equal(await jobs._baseOf(sg, sg.items[3]), '', 'empty cell → images only, as before');
  assert.equal(await jobs._baseOf({ ...j, id: j.id + 'x', country: 'th' }, j.items[0]), undefined, 'TH unchanged');
  assert.equal(await jobs._baseOf({ ...j, id: j.id + 'y', country: 'sg', channel: 'lazada' }, j.items[0]), undefined, 'only Shopee');
  await assert.rejects(jobs._baseOf({ ...j, id: j.id + 'z', country: 'sg', upload: 'f'.repeat(16) }, j.items[0]), /original description unavailable/, 'no source file → not made (text is never wiped)');
  const c = jobs._shopeeKeep(SG.A, { urls: NEW.slice(0, 13), count: 13, hash: 'h1' }, {}, true);
  assert.equal(c.text, bodyOf(SG.A) + '\n\n' + NEW.slice(0, 12).join('\n'));
  assert.deepEqual({ images: c.images, allImages: c.allImages, urls: c.urls.length, cut: c.cut, keepText: c.keepText, tooLong: c.tooLong }, { images: 12, allImages: 13, urls: 12, cut: true, keepText: true, tooLong: 0 });
  const ai = jobs.aiChecks({ ...sg, check: {} }, { ...sg.items[0], status: 'ok' }, c).find((x) => x.k === 'n12');
  assert.deepEqual({ ok: ai.ok, cut: ai.cut, used: ai.used, all: ai.all }, { ok: false, cut: true, used: 12, all: 13 }, 'Review asks a person to look at the 12-image cut (2026-12-23)');
  assert.ok(!ai.blocked, 'nothing blocks');
});

// Review: 텍스트 API 의 ro · 카드 글은 수정 요청 단위(.ck-tp)가 없고 길면 접힘 — 「더 보기」로 펼침
let pw = null;
try { pw = require('playwright'); } catch (_) {}
function startServer(t, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-review-server.cjs')], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, FIXTURE_TEXT: '1', FIXTURE_AUTH: '1', ...env } });
    t.after(() => child.kill('SIGTERM'));
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; const line = buf.split('\n').find((x) => x.startsWith('{"port"')); if (line) resolve(JSON.parse(line)); });
    child.on('exit', (c) => reject(new Error('fixture server exited ' + c)));
  });
}
const cookieOf = async (base, who) => { const s = await (await fetch(`${base}/__test/session?who=${who}`)).json(); return { s, h: `${s.cookie}=${s.value}` }; };

test('texts API: SG rows are view-only (ro), TH rows are not', { timeout: 60000 }, async (t) => {
  for (const [env, ro] of [[{ FIXTURE_SG: '1' }, true], [{}, undefined]]) {
    const info = await startServer(t, env);
    const base = `http://127.0.0.1:${info.port}`, rv = await cookieOf(base, 'reviewer');
    const d = await (await fetch(`${base}/api/v1/bulk/jobs/${info.job}/texts`, { headers: { Cookie: rv.h } })).json();
    assert.equal(d.rows[2].ro, ro);
    if (ro) { assert.equal(d.rows[2].h, bodyOf(SG.A).trim()); assert.equal(d.rows[3].t, '*Terms & conditions apply. Gift colour may vary.'); }
  }
});

test('SG card: original text above the images, folded with More, not a change-request target', { skip: !pw && 'playwright not installed', timeout: 180000 }, async (t) => {
  const info = await startServer(t, { FIXTURE_SG: '1' });
  const base = `http://127.0.0.1:${info.port}`;
  let browser;
  try { browser = await pw.chromium.launch(); } catch (_) { browser = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); }
  t.after(() => browser.close());
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const { s } = await cookieOf(base, 'reviewer'); await c.addCookies([{ name: s.cookie, value: s.value, url: base }]);
  const pg = await c.newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/bulk/s/${info.token}?lang=en`);
  await pg.waitForSelector('#rv .rv-it .gd-mv > .ck-txt', { state: 'attached' });
  await pg.locator('.rv-it', { hasText: 'OLED55B4PSA' }).locator('.gd-pdp').click();
  const box = pg.locator('#dk .dk-cc.dk-on .cm-body > .ck-txt.ck-ro').first();
  await box.waitFor();
  const st = await box.evaluate((b) => ({ fold: b.classList.contains('ck-clip'), tp: b.querySelectorAll('.ck-tp').length, h: b.clientHeight, full: b.scrollHeight, text: [...b.children].map((x) => x.textContent).join('\n') }));
  assert.equal(st.fold, true); assert.equal(st.tp, 0, 'no line can be picked for a change request');
  assert.ok(st.h < st.full / 2, 'folded: first lines only');
  assert.ok(st.text.includes('15-Day Return Policy') && st.text.includes('α9 AI Processor Gen7®'));
  const more = pg.locator('#dk .dk-cc.dk-on .cm-body > .ck-more').first();
  assert.equal(await more.textContent(), 'More');
  await more.click();
  assert.equal(await more.textContent(), 'Less');
  const open = await box.evaluate((b) => b.clientHeight >= b.scrollHeight - 1);
  assert.ok(open, 'More shows the whole text ' + JSON.stringify(await box.evaluate((b) => [b.className, b.clientHeight, b.scrollHeight, getComputedStyle(b).maxHeight])));
  // 수정 요청 모드에서도 글 줄은 고를 수 없다 — 이미지만
  await pg.click('.dk-bar [data-a="changes"]');
  await pg.waitForSelector('#dk .dk-cc.dk-on .an-layer.an-edit');
  await box.locator('.ck-tl').nth(2).click();
  await pg.waitForTimeout(300);
  assert.equal(await pg.locator('#dk .dk-cc.dk-on .an-txa').count(), 0, 'no text mark');
  assert.deepEqual(errors, []);
});

// 카드 틀 문구 (2026-12-15 장혁님 운영 확인): 작업 나라 기준 — SG = 영어, TH = 태국어 그대로, 나라 없음(옛 작업) = 태국어
test('market frame text follows the job country', () => {
  const M = require('../bulk/bulk-market.js');
  const sg = M.page('shopee', { body: 'x', country: 'sg' }), th = M.page('shopee', { body: 'x', country: 'th' }), old = M.page('shopee', { body: 'x' });
  assert.ok(sg.includes('Search in Shopee Mall') && sg.includes('>Product Description</h2>') && sg.includes('lang="en"'));
  assert.ok(!/[฀-๿]/.test(sg), 'no Thai in the SG frame');
  for (const h of [th, old]) assert.ok(h.includes('ค้นหาใน Shopee Mall') && h.includes('>รายละเอียดสินค้า</h2>') && h.includes('lang="th"'));
  assert.ok(M.page('lazada', { country: 'SG' }).includes('Search in Lazada'));
  assert.ok(M.page('tiktok', { country: 'th' }).includes('ค้นหาใน TikTok Shop'));
});

test('cards: SG frame in English, TH frame in Thai (share link, one-by-one)', { skip: !pw && 'playwright not installed', timeout: 240000 }, async (t) => {
  let browser;
  try { browser = await pw.chromium.launch(); } catch (_) { browser = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); }
  t.after(() => browser.close());
  for (const [env, search, head] of [[{ FIXTURE_SG: '1' }, 'Search in Shopee Mall', 'Product Description'], [{}, 'ค้นหาใน Shopee Mall', 'รายละเอียดสินค้า']]) {
    const info = await startServer(t, env);
    const base = `http://127.0.0.1:${info.port}`;
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const { s } = await cookieOf(base, 'reviewer'); await c.addCookies([{ name: s.cookie, value: s.value, url: base }]);
    const pg = await c.newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
    await pg.goto(`${base}/bulk/s/${info.token}?lang=en`);
    await pg.waitForSelector('#rv .rv-it .gd-pdp');
    await pg.locator('.rv-it .gd-pdp').first().click();
    await pg.waitForSelector('#dk .dk-cc .cm');
    // 하나씩 보기의 모든 카드 (그리드 칸은 틀 없이 글 · 이미지만)
    const cards = await pg.$$eval('#dk .cm', (xs) => xs.map((x) => [x.querySelector('.cm-search span').textContent, x.querySelector('.cm-bh').textContent]));
    assert.ok(cards.length > 0);
    for (const g of cards) assert.deepEqual(g, [search, head]);
    assert.deepEqual(errors, []);
    await c.close();
  }
});
