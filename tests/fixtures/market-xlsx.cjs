/**
 * 합성 마켓 엑셀 (Archive 테스트 · 샘플용, 2026-12-01) — 실제 회사 파일이 아니다.
 *   shopee(): Shopee mass update 처럼 — 머리글 여러 줄(et_title_ 키 · 이름 · 필수 · 설명), 데이터는 6행부터,
 *             설명 칸 = 글 + 이미지 주소 여러 줄(https://cf.shopee.co.th/file/<id>), 숨은 시트 · 정의된 이름 · 데이터 검증 · 서식
 *   lazada(): Lazada export 처럼 — 1행 내부 키 · 2행 표시 이름, Main Description = <article class="lzd-article"> HTML
 * 상품 ID · 모델은 꾸며낸 것.
 */
const JSZip = require('jszip');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const colName = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

async function build({ sheetName, rows, styleOf = () => 0, validations = '', cols = '', merges = '' }) {
  const sst = [], idx = new Map();
  const si = (t) => { if (!idx.has(t)) { idx.set(t, sst.length); sst.push(t); } return idx.get(t); };
  let uses = 0;
  const sheetRows = rows.map((cells, i) => {
    const r = i + 1;
    if (!cells) return '';
    const cs = cells.map((v, c) => {
      if (v === null || v === undefined || v === '') return '';
      const ref = colName(c + 1) + r, s = styleOf(r, c + 1);
      if (typeof v === 'number') return `<c r="${ref}"${s ? ` s="${s}"` : ''}><v>${v}</v></c>`;
      uses++;
      return `<c r="${ref}"${s ? ` s="${s}"` : ''} t="s"><v>${si(v)}</v></c>`;
    }).join('');
    return `<row r="${r}" spans="1:${cells.length}"${r <= 5 ? ' ht="30" customHeight="1"' : ''}>${cs}</row>`;
  }).join('');
  const last = colName(Math.max(...rows.filter(Boolean).map((x) => x.length))) + rows.length;
  const z = new JSZip();
  z.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`);
  z.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`);
  z.file('docProps/app.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Excel</Application><TitlesOfParts><vt:vector xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes" size="2" baseType="lpstr"><vt:lpstr>${esc(sheetName)}</vt:lpstr><vt:lpstr>lists</vt:lpstr></vt:vector></TitlesOfParts></Properties>`);
  z.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/><sheet name="lists" sheetId="2" state="hidden" r:id="rId2"/></sheets><definedNames><definedName name="statusList">lists!$A$1:$A$3</definedName><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${esc(sheetName)}'!$A$1:$${last.replace(/\d+$/, '')}$1</definedName></definedNames></workbook>`);
  z.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`);
  z.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEE4D2D"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs></styleSheet>`);
  z.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1:${last}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="5" topLeftCell="A6" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${sheetRows}</sheetData>${merges}${validations}</worksheet>`);
  z.file('xl/worksheets/sheet2.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Active</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Inactive</t></is></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>Deleted</t></is></c></row></sheetData></worksheet>`);
  z.file('xl/sharedStrings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${uses}" uniqueCount="${sst.length}">${sst.map((t) => `<si><t xml:space="preserve">${esc(t)}</t></si>`).join('')}</sst>`);
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

const SHOPEE_IMG = (id) => `https://cf.shopee.co.th/file/th-11134207-7r98o-${id}`;
const LAZ_IMG = (h) => `https://th-live-01.slatic.net/p/${h}.png`;

// 상품: [상품 ID, 이름, 설명(원문), parent SKU]
const SHOPEE_ROWS = [
  [24876543210, 'LG 65" OLED evo C5 4K Smart TV OLED65C5PSA', 'LG OLED evo C5\n\nPerfect black, infinite contrast.\nα9 AI Processor Gen8.\n\n' + ['lz01a1', 'lz01a2', 'lz01a3'].map(SHOPEE_IMG).join('\n'), 'OLED65C5PSA'],
  [24876543211, 'LG 55" QNED 4K Smart TV 55QNED80TSA', 'QNED with Quantum Dot NanoCell colour.\n' + ['lz02b1', 'lz02b2'].map(SHOPEE_IMG).join('\n'), '55QNED80TSA'],
  [24876543212, 'LG InstaView Door-in-Door Refrigerator GC-X257CSES', 'Knock twice to see inside.\nLinearCooling keeps food fresh up to 7 days longer.', 'GC-X257CSES'],
  [24876543213, 'LG Front Load Washer 9kg FV1409S4W', '', 'FV1409S4W'],
  [24876543214, 'LG Dual Inverter Air Conditioner 12,000 BTU IG13ZN', 'Dual Inverter Compressor — cools 40% faster.\n' + ['lz05e1', 'lz05e2', 'lz05e3', 'lz05e4'].map(SHOPEE_IMG).join('\n'), ''],
  [24876543215, 'LG XBOOM Go Speaker XG8T', 'Rugged sound for outdoors.\n' + SHOPEE_IMG('lz06f1'), 'XG8T'],
];
// edits: { 행 번호: 새 설명 } — 셀러센터에서 직접 고친 파일 흉내
// names: 'th' 면 상품명에 태국어 (실제 태국 파일처럼 — 업로드 나라 확인 bulk-country 가 태국 파일로 본다)
async function shopee(edits = {}, { names } = {}) {
  const head = [
    ['et_title_product_id', 'et_title_product_name', 'et_title_product_description', 'et_title_parent_sku', 'et_title_variation_sku'],
    ['Product ID', 'Product Name', 'Product Description', 'Parent SKU', 'Variation SKU'],
    ['Mandatory', 'Mandatory', 'Mandatory', 'Optional', 'Optional'],
    ['Do not edit', 'Product name, 20-120 characters', 'Product description', 'Parent SKU', 'SKU'],
    ['', '', 'You can also add image links, one per line.', '', ''],
  ];
  const rows = [...head, ...SHOPEE_ROWS.map(([id, name, desc, sku], i) => [id, names === 'th' ? `${name} สินค้าของแท้` : name, edits[i + 6] ?? desc, sku, ''])];
  return build({
    sheetName: 'Template', rows,
    styleOf: (r, c) => (r === 2 ? 1 : r > 5 && c === 3 ? 2 : 0),
    cols: '<cols><col min="1" max="1" width="16" customWidth="1"/><col min="2" max="2" width="48" customWidth="1"/><col min="3" max="3" width="80" customWidth="1"/><col min="4" max="5" width="18" customWidth="1"/></cols>',
    merges: '<mergeCells count="1"><mergeCell ref="C5:E5"/></mergeCells>',
    validations: '<dataValidations count="1"><dataValidation type="textLength" operator="lessThanOrEqual" allowBlank="1" showErrorMessage="1" sqref="C6:C1000"><formula1>3000</formula1></dataValidation></dataValidations>',
  });
}

const lzArticle = (title, text, hashes) => `<article class="lzd-article"><p style="margin:0;"><strong>${esc(title)}</strong></p><p style="margin:0;">${esc(text)}</p>${hashes.map((h) => `<div class="lzd-article-image" style="width:100%"><img src="${LAZ_IMG(h)}" style="width:100%"/></div>`).join('')}</article>`;
const LAZADA_ROWS = [
  [4100223301, 'LG 65 inch OLED evo C5 4K TV', lzArticle('LG OLED evo C5', 'Self-lit pixels for perfect black.', ['a1f0c3d9e2b4', 'a1f0c3d9e2b5']), 'OLED65C5PSA.ATM', 'Active'],
  [4100223302, 'LG Front Load Washer 9kg', lzArticle('AI Direct Drive', 'Washes smarter, protects fabrics.', ['b7e1a2c4d6f8']), 'FV1409S4W.ATH', 'Active'],
  [4100223303, 'LG Microwave Oven 25L', lzArticle('Smart Inverter', 'Even heating, faster cooking.', ['c2d4e6f8a0b1', 'c2d4e6f8a0b2', 'c2d4e6f8a0b3']), 'MS2595DIS.ATH', 'Active'],
  [4100223304, 'LG PuriCare Air Purifier', '', 'AS65GDWH0.ATH', 'Inactive'],
];
// edits: { 행 번호: 새 설명 } (데이터는 3행부터)
async function lazada(edits = {}) {
  const head = [
    ['PrimaryCategory', 'ItemId', 'name', 'description', 'SellerSku', 'status'],
    ['Primary Category', 'Product ID', '*Product Name(English)', 'Main Description', 'SellerSku', 'Status'],
  ];
  const rows = [...head, ...LAZADA_ROWS.map(([id, name, desc, sku, st], i) => [10003462, id, name, edits[i + 3] ?? desc, sku, st])];
  return build({
    sheetName: 'Products', rows,
    styleOf: (r) => (r === 2 ? 1 : 0),
    validations: '<dataValidations count="1"><dataValidation type="list" allowBlank="1" sqref="F3:F500"><formula1>statusList</formula1></dataValidation></dataValidations>',
  });
}

// 마켓을 알 수 없는 엑셀 (Shopee · Lazada 머리글 표시가 없음) — Archive 에서 '마켓 모름'으로 보류되어야 한다
async function generic() {
  //   설명 글만 (마켓 이미지 주소도 마켓 표시라 — 2026-12-04 마켓 판정이 설명 이미지 주소도 본다)
  const rows = [['Product ID', 'Product Name', 'Description'], ...SHOPEE_ROWS.slice(0, 3).map(([id, name, desc]) => [id + 900000, name, desc.split('\n').filter((l) => !/^https?:/.test(l)).join('\n')])];
  return build({ sheetName: 'Sheet1', rows });
}

// 성능 테스트용 합성 엑셀 흉내 (상품 ID 가 1씩 연속 · 모델 몇 개 반복) — Archive 목록의 '합성 의심' · 지우기 테스트
//   extra: [[상품 ID, 설명]] 를 앞에 더 넣는다 (실제 상품 ID 가 섞인 경우)
async function synthetic(n, startId, { extra = [], names = 'th' } = {}) {
  const models = ['OLED65C5PSA', '55QNED80TSA', 'FV1409S4W'];
  const head = [['et_title_product_id', 'et_title_product_name', 'et_title_product_description', 'et_title_parent_sku', 'et_title_variation_sku'],
    ['Product ID', 'Product Name', 'Product Description', 'Parent SKU', 'Variation SKU']];
  const th = names === 'th' ? ' สินค้า' : '';
  const rows = [...head,
    ...extra.map(([id, desc], i) => [id, `LG product ${i}${th}`, desc, models[i % 3], '']),
    ...Array.from({ length: n }, (_, i) => [startId + i, `LG test item ${i}${th}`, `Perf description ${i % 5}`, models[i % 3], ''])];
  return build({ sheetName: 'Template', rows });
}

// 행을 직접 주는 Shopee 형식 엑셀: rows = [[상품 ID, 상품명, 설명, parent SKU, (Status)]] — 다섯째 값이 있으면 Status 열도
async function shopeeRows(rows) {
  const st = rows.some((r) => r.length > 4 && r[4] != null);
  const head = [['et_title_product_id', 'et_title_product_name', 'et_title_product_description', 'et_title_parent_sku', 'et_title_variation_sku', ...(st ? ['et_title_product_status'] : [])],
    ['Product ID', 'Product Name', 'Product Description', 'Parent SKU', 'Variation SKU', ...(st ? ['Status'] : [])]];
  return build({ sheetName: 'Template', rows: [...head, ...rows.map(([id, name, desc, sku, status]) => [id, name, desc, sku, '', ...(st ? [status ?? ''] : [])])] });
}
// 상태 목록 엑셀 (설명 칸 없음): Shopee 내보내기(이미지 · media) 형식에 사람이 'Live' 칸을 붙인 것 — rows = [[상품 ID, parent SKU, 상품명, Live 값]]
//   headed: 'Live' 대신 쓸 머리글 (예: 'Status')
async function liveList(rows, { head = 'Live', sheetName = 'Shopee_SKU_ALL' } = {}) {
  const h = [['et_title_product_id', 'et_title_parent_sku', 'et_title_product_name', 'et_title_image_1', 'Shopee Product URL', head],
    ['Product ID', 'Parent SKU', 'Product Name', 'Cover image', 'URL', '']];
  return build({ sheetName, rows: [...h, ...rows.map(([id, sku, name, live]) => [id, sku, name, '', `https://shopee.co.th/product/1/${id}`, live ?? ''])] });
}
// 행을 직접 주는 Lazada 형식 엑셀 (Status 열 있음): rows = [[상품 ID, 상품명, 설명(HTML), SellerSku, Status]]
async function lazadaRows(rows) {
  const head = [['PrimaryCategory', 'ItemId', 'name', 'description', 'SellerSku', 'status'],
    ['Primary Category', 'Product ID', '*Product Name(English)', 'Main Description', 'SellerSku', 'Status']];
  return build({ sheetName: 'Products', rows: [...head, ...rows.map(([id, name, desc, sku, st]) => [10003462, id, name, desc, sku, st])], styleOf: (r) => (r === 2 ? 1 : 0) });
}

// 행을 그대로 주는 엑셀 (머리글 줄 포함 — 팀이 만든 목록 흉내)
const sheet = (rows, sheetName = 'Sheet1') => build({ sheetName, rows });

module.exports = { shopeeRows, lazadaRows, liveList, synthetic, generic, shopee, lazada, sheet, lzArticle, SHOPEE_ROWS, LAZADA_ROWS, SHOPEE_IMG, LAZ_IMG };
