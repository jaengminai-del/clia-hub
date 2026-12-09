// As is description (2026-12-09): 설명 칸 + 같은 행의 이미지 칸 주소 (TikTok main_image · image_N / Shopee 표지 · 상품 이미지 / Lazada Images)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const JSZip = require('jszip');
const jobs = require('../bulk-jobs');
const store = require('../crawl-store');

const sheet = 'xl/worksheets/sheet1.xml';
const cell = (ref, v) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
async function job(t, rows) {
  const id = randomBytes(8).toString('hex');
  t.mock.method(store, 'putBuffer', async () => {});
  t.mock.method(store, 'getBuffer', async () => null);
  t.after(() => fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }));
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="T" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file(sheet, '<worksheet><sheetData>' + rows.map((cs, i) => `<row r="${i + 1}">${cs.map((v, c) => (v === '' ? '' : cell(String.fromCharCode(65 + c) + (i + 1), v))).join('')}</row>`).join('') + '</sheetData></worksheet>');
  await jobs.saveUpload(id, await zip.generateAsync({ type: 'nodebuffer' }), {});
  return { id, upload: id, sheet, descCol: 2, items: [] };
}

test('As is: TikTok image columns come with the description, in column order, only http(s)', async (t) => {
  const j = await job(t, [
    ['product_id', 'product_description', 'main_image', 'image_2', 'image_3', 'size_chart', 'video'],
    ['Product ID', 'Description', 'Main image', 'Image 2', 'Image 3', 'Size chart', 'Video'],
    ['Mandatory', 'Mandatory', 'Mandatory', 'Optional', 'Optional', 'Optional', 'Optional'],   // TikTok 4행 — 'Optional' 은 옵션 칸이 아니다
    ['1729001', '<p>Big TV</p>', 'https://img.test/a.jpg', 'javascript:alert(1)', 'https://img.test/c.jpg', 'https://img.test/chart.jpg', 'https://v.test/v.mp4'],
    ['1729002', 'Plain', '', '', '', '', ''],
    ['1729003', 'TV', 'https://img.test/tv-audio-video/size-chart-option-sku.jpg', '', '', '', ''],   // 데이터 행의 주소 속 낱말은 머리글이 아니다
  ]);
  j.items = [{ row: 4 }, { row: 5 }];
  assert.deepEqual(await jobs.asisOf(j, 4), { row: 4, text: '<p>Big TV</p>', images: ['https://img.test/a.jpg', 'https://img.test/c.jpg'] });
  assert.deepEqual(await jobs.asisOf(j, 5), { row: 5, text: 'Plain' });
  j.items.push({ row: 6 });
  jobs._asisCache.clear();
  assert.deepEqual(await jobs.asisOf(j, 6), { row: 6, text: 'TV', images: ['https://img.test/tv-audio-video/size-chart-option-sku.jpg'] });
});

test('As is: Shopee cover + item image columns (internal key or English name); repeats dropped', async (t) => {
  const j = await job(t, [
    ['et_title_product_id', 'et_title_product_description', 'et_title_image_1', 'et_title_image_2', 'et_title_variation_image'],
    ['Product ID', 'Product Description', 'Cover image', 'Item Image 2', 'Variation image'],
    ['2001', 'Hello\nhttps://cf.test/x', 'https://cf.test/1', 'https://cf.test/1', 'https://cf.test/var'],
  ]);
  j.items = [{ row: 3 }];
  assert.deepEqual(await jobs.asisOf(j, 3), { row: 3, text: 'Hello\nhttps://cf.test/x', images: ['https://cf.test/1'] });
});
