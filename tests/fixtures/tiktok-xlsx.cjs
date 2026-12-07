/**
 * 합성 TikTok Shop 일괄수정 엑셀 (2026-12-07) — 회사 파일이 아니다. 상품 ID · 이미지 주소 · 이름은 꾸며낸 것.
 *   Seller Center 「Batch edit → All information」 내보내기 모양:
 *   시트 Template · Instruction · HiddenStyle(숨김) · HiddenAttr(숨김) · SpecialProductListingType · TemplateConfig(숨김) · Brand
 *   Template: 1행 내부 키 · 2행 "V4 | All_Information | metric" · 3행 표시 이름 · 4행 Mandatory/Optional · 5행 설명 · 데이터 6행부터
 *   상태 · COD 칸은 드롭다운(데이터 검증, 숨은 시트 목록) · 머리글 서식 · 틀 고정 · 열 너비
 *   인증 라벨(TIS) 칸 = qualification/<숫자>, 값은 <img src="…"> (실제 파일과 같게). opt.noLabelCols: 그 칸이 없는 카테고리 템플릿 (모니터 등)
 */
const JSZip = require('jszip');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

const CDN = 'https://p16-oec-sg.ibyteimg.com/tos-alisg-i-aphluv4xwc-sg';
const IMG = (id, tpl = 'origin-jpeg') => `${CDN}/${id}~tplv-aphluv4xwc-${tpl}.jpeg`;
const tag = (u) => `<img src="${u}">`;

// 1행 키 (세탁기 · 건조기 카테고리 — 38칸). 다른 카테고리는 product_property 칸 수가 달라 38~45칸
const PROPS = [100392, 100107, 101400, 100216, 100198, 101102, 100347, 101589, 100902, 101610];
const LABEL_PROP = 'qualification/9000000000000000101';   // TIS 인증 마크가 보이는 라벨 사진
const QUAL = [LABEL_PROP, 'qualification/9000000000000000102'];   // + 태국어 라벨 사진
const keysOf = (noLabelCols) => ['product_id', 'category', 'product_name', 'product_status', 'sku_id', 'variation_value', 'product_description', 'brand', 'price',
  'pre_order_time', 'seller_sku', 'parcel_weight', 'parcel_length', 'parcel_width', 'parcel_height', 'cod', 'main_image',
  ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `image_${n}`), 'size_chart', 'special_product_listing_type', 'auction_starting_price',
  ...PROPS.map((p) => `product_property/${p}`), ...(noLabelCols ? [] : QUAL)];
const KEYS = keysOf(false);
const NAMES = { product_id: 'Product ID', category: 'Category', product_name: 'Product name', product_status: 'Product status', sku_id: 'SKU ID',
  variation_value: 'Variation value', product_description: 'Product description', brand: 'Brand', price: 'Retail price (Local currency)',
  pre_order_time: 'Pre-order time', seller_sku: 'Seller SKU', parcel_weight: 'Parcel weight (kg)', parcel_length: 'Parcel length (cm)',
  parcel_width: 'Parcel width (cm)', parcel_height: 'Parcel height (cm)', cod: 'Cash on delivery', main_image: 'Main product image',
  size_chart: 'Size chart', special_product_listing_type: 'Special product listing type', auction_starting_price: 'Auction starting price',
  'product_property/100392': 'Warranty type', 'product_property/100107': 'Battery in the product',
  [LABEL_PROP]: 'TIS Certificate mark on the product label', 'qualification/9000000000000000102': 'Photo of product label in Thai with TIS', 'product_property/101400': 'Energy efficiency',
  'product_property/100216': 'Capacity', 'product_property/100198': 'Power', 'product_property/101102': 'Warranty duration',
  'product_property/100347': 'Model', 'product_property/101589': 'Inverter', 'product_property/100902': 'Material', 'product_property/101610': 'Colour' };
const nameOf = (k) => NAMES[k] || k.replace(/^image_(\d)$/, 'Product image $1');
const MAND = new Set(['product_id', 'category', 'product_name', 'product_description', 'price', 'seller_sku', 'main_image', LABEL_PROP]);

const CAT = 'Washing Machines & Dryers (850184)';
// 상품: id · 이름 · 상태 · seller_sku · 기존 설명 · 라벨 이미지 id (없으면 '')
const ROWS = [
  { id: '1731880023456789011', name: 'LG เครื่องซักผ้าฝาหน้า 10.5 กก. AI DD รุ่น FV1450S2B', status: 'Live(1)', sku: 'FV1450S2B.ABWPETH.EATH.TH.C',
    desc: `<p>LG เครื่องซักผ้าฝาหน้า AI Direct Drive™</p><p>ซักสะอาด ถนอมผ้า</p>\n${tag(IMG('a1b2c3d4e5f60001'))}\n${tag(IMG('a1b2c3d4e5f60002'))}\n${tag(IMG('f0e1d2c3b4a50001', 'resize-webp:800:800'))}`,
    label: 'f0e1d2c3b4a50001' },
  { id: '1731880023456789012', name: 'LG ตู้เย็น 2 ประตู 14 คิว Smart Inverter รุ่น GN-B392PLGB', status: 'Live(1)', sku: '',
    desc: `<p>LG ตู้เย็น Smart Inverter Compressor</p>\n${tag(IMG('a1b2c3d4e5f60003'))}`, label: 'f0e1d2c3b4a50002' },
  { id: '1731880023456789013', name: 'LG UltraGear OLED Gaming Monitor 27" (27GR95QE)', status: 'Live(1)', sku: '27GR95QE-B.ATM.EATH.TH.C',
    desc: `<p>LG UltraGear™ OLED 240Hz</p>\n${tag(IMG('a1b2c3d4e5f60004'))}`, label: '' },
  { id: '1731880023456789014', name: 'LG OLED evo 65 นิ้ว 4K Smart TV OLED65C4PSA', status: 'Seller deactivated(4)', sku: 'OLED65C4PSA.ATM',
    desc: `<p>LG OLED evo</p>\n${tag(IMG('a1b2c3d4e5f60005'))}`, label: 'f0e1d2c3b4a50003' },
];

function sheetXml(rows, { cols = '', pane = '', validations = '', merges = '', style = () => 0 } = {}, si) {
  const data = rows.map((cells, i) => {
    const r = i + 1;
    if (!cells) return '';
    const cs = cells.map((v, c) => {
      if (v === null || v === undefined || v === '') return '';
      const ref = colName(c + 1) + r, s = style(r, c + 1), sa = s ? ` s="${s}"` : '';
      return typeof v === 'number' ? `<c r="${ref}"${sa}><v>${v}</v></c>` : `<c r="${ref}"${sa} t="s"><v>${si(v)}</v></c>`;
    }).join('');
    return `<row r="${r}">${cs}</row>`;
  }).join('');
  const w = Math.max(1, ...rows.filter(Boolean).map((x) => x.length));
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1:${colName(w)}${rows.length}"/><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${data}</sheetData>${merges}${validations}</worksheet>`;
}

/**
 * opt.rows: 상품 행 (기본 ROWS) · opt.edits: { 행 번호: 새 설명 }
 */
async function tiktok({ rows = ROWS, edits = {}, noLabelCols = false } = {}) {
  const KEYS = keysOf(noLabelCols);
  const sst = [], idx = new Map();
  const si = (t) => { if (!idx.has(t)) { idx.set(t, sst.length); sst.push(t); } return idx.get(t); };
  const at = (k) => KEYS.indexOf(k);
  const head = [
    KEYS,
    ['V4 | All_Information | metric'],
    KEYS.map(nameOf),
    KEYS.map((k) => (MAND.has(k) ? 'Mandatory' : 'Optional')),
    KEYS.map((k) => (k === 'product_description' ? 'Recommended 500+ characters. Images: <img src="…">' : k === 'product_id' ? 'Do not edit' : k === LABEL_PROP ? 'Upload a clear photo of the TIS label' : '')),
  ];
  const data = rows.map((p, i) => {
    const r = new Array(KEYS.length).fill('');
    r[at('product_id')] = p.id; r[at('category')] = CAT; r[at('product_name')] = p.name; r[at('product_status')] = p.status;
    r[at('sku_id')] = String(BigInt(p.id) + 1000n); r[at('variation_value')] = ''; r[at('product_description')] = edits[i + 6] ?? p.desc;
    r[at('brand')] = 'LG'; r[at('price')] = 25990 + i * 1000; r[at('seller_sku')] = p.sku; r[at('parcel_weight')] = 72;
    r[at('parcel_length')] = 70; r[at('parcel_width')] = 65; r[at('parcel_height')] = 90; r[at('cod')] = 'Y';
    r[at('main_image')] = IMG(`9a8b7c6d5e4f${String(i).padStart(4, '0')}`);
    r[at('image_2')] = IMG(`9a8b7c6d5e4f${String(i).padStart(4, '0')}b`);
    r[at('product_property/100392')] = 'Manufacturer warranty'; r[at('product_property/101400')] = '5 stars';
    r[at('product_property/100347')] = p.sku.split('.')[0];
    if (p.label && !noLabelCols) r[at(LABEL_PROP)] = tag(IMG(p.label));
    return r;
  });
  const descC = at('product_description') + 1, statusC = at('product_status') + 1, codC = at('cod') + 1;
  const z = new JSZip();
  const names = ['Template', 'Instruction', 'HiddenStyle', 'HiddenAttr', 'SpecialProductListingType', 'TemplateConfig', 'Brand'];
  const hidden = new Set(['HiddenStyle', 'HiddenAttr', 'TemplateConfig']);
  const xml = {
    Template: sheetXml([...head, ...data], {
      cols: `<cols><col min="1" max="1" width="22" customWidth="1"/><col min="3" max="3" width="48" customWidth="1"/><col min="${descC}" max="${descC}" width="80" customWidth="1"/></cols>`,
      pane: '<pane xSplit="1" ySplit="5" topLeftCell="B6" activePane="bottomRight" state="frozen"/>',
      merges: `<mergeCells count="1"><mergeCell ref="A2:${colName(KEYS.length)}2"/></mergeCells>`,
      validations: `<dataValidations count="2"><dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${colName(statusC)}6:${colName(statusC)}1000"><formula1>HiddenAttr!$A$1:$A$3</formula1></dataValidation><dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${colName(codC)}6:${colName(codC)}1000"><formula1>"Y,N"</formula1></dataValidation></dataValidations>`,
      style: (r, c) => (r === 1 ? 3 : r === 3 ? 1 : r === 4 ? 4 : r > 5 && c === descC ? 2 : 0),
    }, si),
    Instruction: sheetXml([['How to use this template'], ['1. Do not edit row 1 to row 5.'], ['2. Product description supports <p>, <br>, <img src>.'], ['3. Upload the file in Seller Center → Products → Batch edit.']], {}, si),
    HiddenStyle: sheetXml([['header'], ['mandatory'], ['optional']], {}, si),
    HiddenAttr: sheetXml([['Live(1)'], ['Seller deactivated(4)'], ['Platform deactivated(5)']], {}, si),
    SpecialProductListingType: sheetXml([['Type'], ['Normal'], ['Auction']], {}, si),
    TemplateConfig: sheetXml([['version', 'V4'], ['type', 'All_Information'], ['region', 'TH'], ['category_id', '850184']], {}, si),
    Brand: sheetXml([['Brand ID', 'Brand name'], ['7000000000000001', 'LG']], {}, si),
  };
  const ct = names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
  z.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${ct}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`);
  z.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  z.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}"${hidden.has(n) ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames><definedName name="statusList">HiddenAttr!$A$1:$A$3</definedName></definedNames></workbook>`);
  z.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId90" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId91" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`);
  z.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><sz val="9"/><color rgb="FF999999"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF000000"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFE2C55"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="5"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf fontId="2" applyFont="1"/><xf fontId="1" fillId="3" applyFont="1" applyFill="1"/></cellXfs></styleSheet>`);
  names.forEach((n, i) => z.file(`xl/worksheets/sheet${i + 1}.xml`, xml[n]));
  z.file('xl/sharedStrings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sst.length}" uniqueCount="${sst.length}">${sst.map((t) => `<si><t xml:space="preserve">${esc(t)}</t></si>`).join('')}</sst>`);
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

const FILE_NAME = 'Tiktoksellercenter_batchedit_20261204_all_information_template_3.xlsx';
module.exports = { tiktok, ROWS, KEYS, LABEL_PROP, IMG, FILE_NAME, CAT };
