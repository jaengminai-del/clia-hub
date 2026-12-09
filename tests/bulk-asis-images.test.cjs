// As is description (2026-12-09 장혁): 올린 엑셀의 원래 설명 칸 — 글과 설명 안의 이미지 전부. 갤러리 이미지 칸(main_image · image_N · Cover image ·
//   Item Image N · Images)은 보여 주지 않는다. 채널마다 설명 칸 · 이미지 형식이 다르다 (Shopee 줄마다 주소 · Lazada · TikTok HTML <img>)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const JSZip = require('jszip');
const jobs = require('../bulk-jobs');
const store = require('../crawl-store');
const P = require('../bulk/review-pop');
const pics = (t) => [...(P.isHtml(t) ? P.cleanHtml(t) : P.textHtml(t)).matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]);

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

const CASES = {
  shopee: [
    ['et_title_product_id', 'et_title_product_description', 'et_title_image_1', 'et_title_image_2'],
    ['Product ID', 'Product Description', 'Cover image', 'Item Image 2'],
    ['2001', 'Big TV&#10;4K screen&#10;https://cf.test/file/d1&#10;https://cf.test/file/d2', 'https://cf.test/file/cover', 'https://cf.test/file/g2'],
  ],
  lazada: [
    ['Product ID', 'Main Description', 'MainImage', 'Images'],
    ['', 'Optional', 'Mandatory', 'Optional'],
    ['3001', '&lt;p&gt;Big TV&lt;/p&gt;&lt;img src="https://lz.test/p/d1.png" style="width:814px"/&gt;&lt;p&gt;&lt;img src="https://lz.test/p/d2.png"&gt;&lt;/p&gt;', 'https://lz.test/p/main.png', 'https://lz.test/p/g1.png'],
  ],
  tiktok: [
    ['product_id', 'product_description', 'main_image', 'image_2'],
    ['Product ID', 'Description', 'Main image', 'Image 2'],
    ['Mandatory', 'Mandatory', 'Mandatory', 'Optional'],
    ['1729001', '&lt;p&gt;Big TV&lt;/p&gt;&lt;img src="https://tt.test/obj/d1.jpg"&gt;&lt;img src=//tt.test/obj/d2.jpg&gt;', 'https://tt.test/obj/main.jpg', 'https://tt.test/obj/g2.jpg'],
  ],
};
for (const [ch, rows] of Object.entries(CASES)) {
  test(`As is (${ch}): the description text and its own images, never the gallery image columns`, async (t) => {
    const j = await job(t, rows), row = rows.length;
    j.items = [{ row }];
    const r = await jobs.asisOf(j, row);
    assert.deepEqual(Object.keys(r).sort(), ['row', 'text'], 'no gallery images');
    assert.match(r.text, /Big TV/);
    const p = pics(r.text);
    assert.equal(p.length, 2, `${ch}: both description images show`);
    assert.ok(p.every((u) => /\/(d1|d2)\b/.test(u) && /^https:\/\//.test(u)), p.join(' '));
  });
}
