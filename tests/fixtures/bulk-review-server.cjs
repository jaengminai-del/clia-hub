// 벌크 Review · 공유 링크 화면 테스트용 서버 (2026-12-01) — 합성 작업만, 버킷 · 운영 데이터 없음.
//   node tests/fixtures/bulk-review-server.cjs → 한 줄 JSON { port, job, token } 을 찍고 기다린다
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const JSZip = require('jszip');

// 버킷에 쓰지 않게 — crawl-store.js config() 가 읽는 이름 모두 (컨테이너에 BUCKET · ENDPOINT · ACCESS_KEY_ID 등이 있을 수 있다)
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$)/.test(k)) delete process.env[k];
process.env.APPROVAL_GATE = '0';
process.env.REVIEW_PREWARM = '0'; process.env.REVIEW_UPGRADE_CONC = '0';   // 검토·승인 비교 화면(review.js)은 읽기만 — 미리 준비 · 캡처 없음
delete process.env.PUBLIC_BASE_URL;   // 메일 링크는 이 테스트 서버 주소로
// 메일: 가짜 SMTP (실제 발송 없음 — CLIA 메일은 SMTP 만, mail-send.js) — 보낸 것은 GET /__test/mails 로 본다 (예전 모양: to · subject · text · attachments[].content_id)
Object.assign(process.env, { SMTP_HOST: 'smtp.example.test', SMTP_USER: 'clia@example.test', SMTP_PASS: 'test-placeholder' });
const SENT = [];
require('../../mail-send')._setTransport(() => ({ sendMail: async (m) => {
  SENT.push({ from: `${m.from.name} <${m.from.address}>`, to: m.to, subject: m.subject, html: m.html, text: m.text,
    attachments: (m.attachments || []).map((a) => ({ filename: a.filename, ...(a.contentType ? { content_type: a.contentType } : {}), ...(a.cid ? { content_id: a.cid } : {}) })) });
  return { messageId: '<fake@example.test>' };
} }));
// FIXTURE_AUTH=1 (2026-12-10, 로그인 = 리뷰어): 계정 기능을 켠다 (AUTH_MODE=soft — 막지는 않고 누가 했는지만 읽는다).
//   합성 계정: 만든 사람 Mina Park (HSAD TH, 에디터) · 리뷰어 Somchai Jaidee (LGE TH, 매니저) · 승인 대기 Niran Wong
//     + 역할별 화면 · 공유 링크 권한 테스트 (2026-12-10): viewer Ploy Siri (LGE TH, 뷰어) · uk Oliver Reed (LGE UK, 매니저 — 다른 법인) · admin Hana Kim (HSAD, 관리자)
//     · nocorp Kiet Tran (매니저, 담당 법인 없음) · temp Dao Lin (에디터, 임시 비밀번호 — 바꾸기 전).
//   GET /__test/session?who=<위 이름> → 세션 쿠키 값 · GET /__test/creator?who=<이름> → 작업을 만든 사람을 그 계정으로 (자기 작업 승인 금지 테스트)
if (process.env.FIXTURE_AUTH === '1') {
  process.env.ACCOUNTS = 'on'; process.env.AUTH_MODE = 'soft'; process.env.AUTH_EMAIL_VERIFY = '0';
  process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-auth-fx-'));
}
const ROOT = path.join(__dirname, '..', '..');
const crawler = require('../../crawler-routes');
const jobs = require('../../bulk-jobs');
const share = require('../../bulk-share');

const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-review-ui-'));
// 진짜 슬라이스 (2026-12-02, 하나씩 보기 화질): FIXTURE_SLICES_DIR=<폴더/<hash 20자>/slice_NN.jpg> 이거나 FIXTURE_SLICES=1 이면 Pillow 로 만든 1000px JPEG.
//   앞 몇 제품이 /media/slices/… 를 쓰고 작은 · 큰 사본은 slice-preview.js 가 이 폴더에서 만든다 (만든 사본도 임시 폴더에)
const slicePreview = require('../../slice-preview');
let SLICES = process.env.FIXTURE_SLICES_DIR || '';
if (SLICES && process.env.FIXTURE_FIX_DOC === '1') { const to = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-slices-')); fs.cpSync(SLICES, to, { recursive: true }); SLICES = to; }   // 새 묶음을 쓰므로 사본에서
if (!SLICES && process.env.FIXTURE_SLICES === '1') {
  SLICES = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-slices-'));
  require('child_process').execFileSync('python3', ['-c', `
import os, sys
from PIL import Image, ImageDraw
root = sys.argv[1]
for p in range(5):
    d = os.path.join(root, ("%020x" % (0xabc0 + p)))
    os.makedirs(d, exist_ok=True)
    for i in range(4):
        im = Image.new("RGB", (1000, 1300), (246, 244, 240))
        g = ImageDraw.Draw(im)
        g.rectangle([60, 120, 940, 620], fill=(60 + 40 * i, 90, 120))
        for r in range(12):
            y = 700 + r * 46
            g.line([60, y, 940, y], fill=(200, 196, 188), width=2)
            g.text((80, y + 12), "Spec %d-%d  Energy class A+++  1,234 kWh" % (i, r), fill=(30, 30, 30))
        im.save(os.path.join(d, "slice_%02d.jpg" % (i + 1)), "JPEG", quality=88)
`, SLICES]);
}
if (SLICES) {
  slicePreview.paths.src = SLICES;
  for (const K of Object.values(slicePreview.KINDS)) K.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-slices-out-'));
}
const sliceSets = SLICES ? fs.readdirSync(SLICES).filter((h) => /^[0-9a-f]{20}$/.test(h)).sort()
  .map((h) => fs.readdirSync(path.join(SLICES, h)).filter((f) => /^[\w-]+\.jpg$/.test(f)).sort().map((f) => `/media/slices/${h}/${f}`)) : [];
crawler.OUT_DIR = OUT;
// productSummary 는 crawler-routes 안의 OUT_DIR 를 읽는다 → 임시 폴더를 읽게 (검토·승인 비교 화면 · LG.com 주소)
crawler.productSummary = (slug) => {
  try {
    const src = JSON.parse(fs.readFileSync(path.join(OUT, slug, 'source.json'), 'utf8')), m = JSON.parse(fs.readFileSync(path.join(OUT, slug, 'mirror.json'), 'utf8'));
    return { slug, url: src.url, country: 'th', title: m.product_title || slug, thumb: '', crawled_at: src.crawled_at, sections: 0, gallery: 0 };
  } catch (_) { return null; }
};
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const sheet = 'xl/worksheets/sheet1.xml';
// 제품군은 lg.com 주소로 (bulk-check.js familyOf)
// FIXTURE_ROWS=many (2026-12-08, Review BU · 제품군 화면 캡처용): 가짜 모델명 133개 (HS 92 · MS 25 · ES 16) — 실제 상품 ID 없음
const MANY = [['TVX', 'tvs/oled-tvs', 15], ['MON', 'monitors/gaming', 4], ['AUD', 'speakers/soundbars', 6], ['WSH', 'washers/front-load', 34], ['DRY', 'dryers/heat-pump', 10],
  ['FRG', 'refrigerators/side-by-side', 28], ['DSH', 'dishwashers/built-in', 8], ['CKG', 'microwaves/solo', 6], ['VAC', 'vacuum-cleaners/cordless', 6], ['ACX', 'air-conditioners/inverter', 12], ['PUR', 'air-purifiers/puricare', 4]]
  .flatMap(([p, cat, n]) => Array.from({ length: n }, (_, i) => [`${p}-${String(2101 + i * 7).padStart(4, '0')}Q`, cat]));
const ROWS_N = /^\d{2,4}$/.test(process.env.FIXTURE_ROWS || '') ? +process.env.FIXTURE_ROWS : 0;   // 숫자면 그 행 수 (속도 측정 — 운영 173행 작업 크기)
const PRODUCTS = ROWS_N ? Array.from({ length: ROWS_N }, (_, i) => [MANY[i % MANY.length][0].replace(/Q$/, String.fromCharCode(65 + Math.floor(i / MANY.length))), MANY[i % MANY.length][1]]) : process.env.FIXTURE_ROWS === 'many' ? MANY : [
  ['OLED65C4PSA', 'tvs/oled-tvs'], ['OLED55B4PSA', 'tvs/oled-tvs'], ['75QNED86TSA', 'tvs/qned'], ['FV1450S2B', 'washers/front-load'],
  ['FV1411H3BA', 'washers/front-load'], ['WD-V12BK', 'washer-dryers'], ['GN-B392PLGB', 'refrigerators/top-freezer'], ['GC-X257CSES', 'refrigerators/side-by-side'],
  ['S90TY', 'speakers/soundbars'], ['XG8T', 'speakers/xboom'], ['27GR95QE', 'monitors/gaming'], ['AS10GDBY0', 'air-conditioners/inverter'],
  ['MS2336GIB', 'microwaves/solo'], ['A9K-ULTRA', 'vacuum-cleaners/cordless'],
];

// 올린 엑셀의 설명 칸 (As is description 이 읽는 것). FIXTURE_SG=1 (2026-12-15): 실제 SG 행 모양 그대로 — 원래 글 + cf.shopee.sg 이미지 주소
const SG_ROWS = process.env.FIXTURE_SG === '1' ? require('./shopee-sg-rows.cjs') : null;
// FIXTURE_SG_DRAFT=1 (2026-12-22): row 8 (fridge) has an empty description cell and lg.com specs; row 2 (TV) states another size than lg.com
const SG_DRAFT = process.env.FIXTURE_SG_DRAFT === '1' ? require('./sg-draft-data.cjs') : null;
const asisCell = (m, i) => (SG_DRAFT && i === 6 ? '' : SG_DRAFT && i === 0 ? SG_DRAFT.TV_TEXT : SG_ROWS ? [SG_ROWS.A, SG_ROWS.B, SG_ROWS.C][i % 3].replace(/OLED65C4PSA|OLED55B4PSA|75QNED86TSA/g, m) : m + ' input');
const xmlEsc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '&#10;');

async function main() {
  const id = crypto.randomBytes(8).toString('hex');
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Test" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file(sheet, '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Product Name</t></is></c></row>' +
    PRODUCTS.map(([m], i) => `<row r="${i + 2}"><c r="A${i + 2}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(asisCell(m, i))}</t></is></c></row>`).join('') + '</sheetData></worksheet>');
  await jobs.saveUpload(id, await zip.generateAsync({ type: 'nodebuffer' }), {});
  const texts = new Map();
  const j = { id, upload: id, status: 'ready', channel: ['tiktok', 'lazada'].includes(process.env.FIXTURE_CHANNEL) ? process.env.FIXTURE_CHANNEL : 'shopee', country: process.env.FIXTURE_SG === '1' ? 'sg' : 'th', sheet, descCol: 1, check: { skipModels: 2, skipRows: 3 }, items: [], outName: 'shopee-mass-update.xlsx', fileName: 'shopee-mass-update.xlsx', notify: { lang: 'en' }, at: 1765000000000, base: 'http://127.0.0.1' };
  PRODUCTS.forEach(([model, cat], i) => {
    const slug = process.env.FIXTURE_FIX === '1' || process.env.FIXTURE_AUTH === '1' ? crawler.slugify(`https://www.lg.com/th/${cat}/${model.toLowerCase()}/`) : 'www-lg-com-th-' + model.toLowerCase();   // 운영과 같은 폴더 이름 (Fix 빌더 · 편집본이 주소로 찾는다)
    fs.mkdirSync(path.join(OUT, slug), { recursive: true });
    fs.writeFileSync(path.join(OUT, slug, 'mirror.json'), JSON.stringify({ sections: SG_DRAFT && SG_DRAFT.SPECS[i] || [], product_title: `LG ${model}` }));
    if (SG_DRAFT && i === 6) fs.writeFileSync(path.join(OUT, slug, 'pc.html'), SG_DRAFT.FRIDGE_HTML);
    // FIXTURE_TEXT=1 (2026-12-14): 엑셀 칸처럼 — 위 글(제목 · 소개 · จุดเด่นสินค้า · ข้อมูลสินค้า) + 이미지 주소 한 줄씩 + 아래 글 (Lazada · TikTok 은 HTML)
    const ch0 = ['tiktok', 'lazada'].includes(process.env.FIXTURE_CHANNEL) ? process.env.FIXTURE_CHANNEL : 'shopee';
    const urls = Array.from({ length: 3 }, (_, k) => `https://clia.example.test/media/slices/${'a'.repeat(19)}${i % 10}/slice_${String(k + 1).padStart(2, '0')}.jpg`);
    const head = [`LG ${model} ทีวี 4K UHD Smart TV ขนาด 55 นิ้ว`, `สัมผัสภาพคมชัดระดับ 4K ด้วยโปรเซสเซอร์ α7 AI รุ่นที่ 6 พร้อมเสียงรอบทิศทาง`, '', 'จุดเด่นสินค้า', '- ภาพคมชัด 4K UHD', '- webOS พร้อม ThinQ AI', '- ประหยัดพลังงาน', '', 'ข้อมูลสินค้า', `รุ่น: ${model}`];
    // FIXTURE_SG=1 (2026-12-15): Shopee SG — 원래 글(tests/fixtures/shopee-sg-rows.cjs 모양) 그대로 + CLIA 이미지 주소
    const SG = process.env.FIXTURE_SG === '1' && require('./shopee-sg-rows.cjs');
    const text = SG_DRAFT && (i === 0 || i === 6) ? require('../../bulk-shopee').compose(i ? SG_DRAFT.draftOf(path.join(OUT, slug), `https://www.lg.com/th/${cat}/${model.toLowerCase()}/`) : SG_DRAFT.TV_TEXT, urls).text
      : SG ? require('../../bulk-shopee').compose([SG.A, SG.B, SG.C][i % 3].replace(/OLED65C4PSA|OLED55B4PSA|75QNED86TSA/g, model), urls).text
      : process.env.FIXTURE_TEXT !== '1' ? model + ' PDP'
      : ch0 === 'shopee' ? [...head, ...urls, 'การรับประกัน 1 ปี'].join('\n')
        : `<p>${head[0]}</p>\n<p>${head[1]}</p>\n<h3>${head[3]}</h3>\n<ul><li>${head[4].slice(2)}</li><li>${head[5].slice(2)}</li><li>${head[6].slice(2)}</li></ul>\n` + urls.map((u) => `<img src="${u}">`).join('\n');
    const row = i + 2;
    const lgUrl = `https://www.lg.com/th/${cat}/${model.toLowerCase()}/`;
    fs.writeFileSync(path.join(OUT, slug, 'source.json'), JSON.stringify({ url: lgUrl, crawled_at: 1764600000 }));
    // FIXTURE_TAX=1 (2026-12-24): LG.com 분류가 있는 크롤 — 세탁기 셋: 드럼 · 트윈텁 · 분류 없는 예전 크롤(다른 메뉴), TV: OLED · 세부 없음
    if (process.env.FIXTURE_TAX === '1') { const nth = j.items.filter((x) => x.url.includes(`/${cat}/`)).length, c = /^washers/.test(cat) ? [['HS', 'Appliance', 'Washer & Dryer', 'Front Loading Washing Machine'], ['HS', 'Appliance', 'Washer & Dryer', 'Twin Tub']][nth] : /^tvs/.test(cat) ? [['MS', 'TV/Audio/Video', 'TV', 'OLED evo'], ['MS', 'TV/Audio/Video', 'TV']][nth] : null;
      if (c) fs.writeFileSync(path.join(OUT, slug, 'product.json'), JSON.stringify({ url: lgUrl, category: c })); }
    // LG.com 과 비교 (2026-12-02): 앞 두 제품만 비교 준비가 된 것처럼 (합성 lg.com 캡처 · USP 이름 · 카피 차이). 나머지는 캡처 없음 → LG.com 페이지로
    if (i < 2) {
      const n0 = 6 + (i % 4), sl = Array.from({ length: n0 }, (_, k) => ({ src: `/fixture/pdp.svg?m=${encodeURIComponent(model)}&i=${k + 1}&n=${n0}&h=${(i * 37) % 360}`, w: 860, h: 1100 }));
      const usps = ['α Wireless 4K Picture', 'Brightness Booster', 'Dolby Vision & Atmos', 'webOS 24 with ThinQ AI', 'Slim Design'];
      const rec = { v: 6, slug, url: lgUrl, hash: sha(text).slice(0, 20), prepared_at: 1764600100, sig: { crawled_at: 1764600000, edit_at: 0, sum_at: 0 }, source: 'crawl',
        slices: sl, shopeeN: Math.min(12, n0), shopeeChars: 900, sumText: '', sum: '', usps, sliceUsps: sl.map((_, k) => (k > 0 && k <= usps.length ? [{ t: usps[k - 1] }] : [])), secs: [], kind: [], lead: [],
        align: { mode: 'component', anchors: sl.slice(1).map((_, k) => ({ label: usps[k] || `Section ${k + 2}`, L: 300 + (k + 1) * 1100, R: (k + 1) * 1100, score: 0.9,
          ...(k === 1 ? { copy: { nMissing: 1, nExtra: 1, missing: ['Up to 30% brighter'], extra: ['Up to 3x brighter'] } } : {}) })) },
        shot: { key: `${'f'.repeat(19)}${i}`, w: 960, h: 300 + n0 * 1100 + 400, top: 300, bottom: 300 + n0 * 1100, bytes: 0, auto: { top: true, bottom: true } }, shotErr: '', images_loaded: '' };
      fs.writeFileSync(path.join(OUT, slug, 'review-shopee.json'), JSON.stringify(rec));
    }
    texts.set(row, text);
    const n = 6 + (i % 4);
    const imgs = (sliceSets[i] && sliceSets[i].slice(0, Number(process.env.FIXTURE_IMG_CAP) || undefined)) || Array.from({ length: n }, (_, k) => `/fixture/pdp.svg?m=${encodeURIComponent(model)}&i=${k + 1}&n=${n}&h=${(i * 37) % 360}`);
    const it = { row, slug, model, url: `https://www.lg.com/th/${cat}/${model.toLowerCase()}/`, status: 'ok', unified: true, hash: sha(text).slice(0, 20), contentDigest: sha(text), imgs, ai: [] };
    // AI 가 걸린 것 몇 개 (막지는 않는 것: 빠진 문구 — 사람이 승인할 수 있다)
    if (i === 1 || i === 6 || i === 10) it.ai = [{ k: 'txt', ok: false, n: 2, issues: [{ lines: ['Energy saving up to 30%', 'Wi-Fi ThinQ app'], regions: [{ slice: 2, y: 0.42, h: 0.18 }] }] }];
    j.items.push(it);
  });
  fs.writeFileSync(path.join(jobs.DIR, id, 'texts-' + id + '.json'), JSON.stringify(Object.fromEntries(texts)));
  await jobs._writeResult(j, texts);
  // FIXTURE_SYS=1 (2026-12-08): 서버에서 준비하지 못한 제품 하나 (건조기 — 이 제품군에는 이것뿐) · 자동 재시도도 끝남
  if (process.env.FIXTURE_SYS === '1') j.items.push({ row: j.items.length + 2, slug: 'www-lg-com-th-dry-sys1', model: 'DRY-SYS1', url: 'https://www.lg.com/th/dryers/heat-pump/dry-sys1/', status: 'failed', sys: 'busy', error: 'spawn EAGAIN', ai: [], imgs: [] });
  // FIXTURE_EMPTY=1 (2026-12-10, 운영 T2310NBTB 와 같은 모양): lg.com 에 내용이 없는 제품 하나 (세탁기 — HS). 실패가 아니라 엑셀 행 그대로 · 사람이 정할 것 없음
  if (process.env.FIXTURE_EMPTY === '1') j.items.push({ row: j.items.length + 2, slug: 'www-lg-com-th-wtl-empty1', model: 'WTL-EMPTY1', url: 'https://www.lg.com/th/washers/top-load/wtl-empty1/', status: 'failed', empty: true, error: 'No content on lg.com', flags: [{ code: 'empty', sev: 'info', msg: 'No content on lg.com' }], ai: [], imgs: [] });
  // AI 확인 중인 작업 (Review 레이아웃 + 진행 표시줄) — 반은 끝, 반은 기다림. GET /__test/finish 로 끝낸다
  const liveId = crypto.randomBytes(8).toString('hex');
  const live = { ...j, id: liveId, upload: id, status: 'running', check: { skipModels: 0, skipRows: 0 }, shares: [],
    items: j.items.map((it, i) => (i % 2 ? { row: it.row, slug: it.slug, model: it.model, url: it.url, status: 'queued', ai: [], imgs: [] } : { ...it, check: null })) };
  // 등록 중에 연 작업 (2026-12-09): 처음엔 제품이 없다가 /__test/arrive 로 들어온다 (반은 끝, 반은 기다림)
  const live2Id = crypto.randomBytes(8).toString('hex');
  const live2 = { ...live, id: live2Id, items: [] };
  const ACC = {};
  if (process.env.FIXTURE_AUTH === '1') {
    const store = require('../../auth/store');
    const mk = async (k, email, firstName, lastName, corporation, role, corps) => {
      const r = await store.signup({ email, firstName, lastName, password: 'Fixture-pass-2026!', corporation, team: 'D2C Contents', lang: 'en' });
      if (process.env.FIXTURE_SG === '1') corps = corps.map((c) => (c === 'th' ? 'sg' : c));   // SG 작업: 태국 담당자 → 싱가포르 담당자
      Object.assign(r.account, { status: 'active', role, corps });
      ACC[k] = r.account;
    };
    await mk('maker', 'mina.fixture@example.test', 'Mina', 'Park', 'hsad', 'editor', ['th']);
    await mk('reviewer', 'somchai.fixture@example.test', 'Somchai', 'Jaidee', 'th', 'manager', ['th']);
    await mk('viewer', 'ploy.fixture@example.test', 'Ploy', 'Siri', 'th', 'viewer', ['th']);
    await mk('uk', 'oliver.fixture@example.test', 'Oliver', 'Reed', 'uk', 'manager', ['uk']);
    await mk('admin', 'hana.fixture@example.test', 'Hana', 'Kim', 'hsad', 'admin', []);
    await mk('nocorp', 'kiet.fixture@example.test', 'Kiet', 'Tran', 'th', 'manager', []);
    await mk('temp', 'dao.fixture@example.test', 'Dao', 'Lin', 'hsad', 'editor', ['th']); ACC.temp.mustChange = true;
    ACC.pending = (await store.signup({ email: 'new.fixture@example.test', firstName: 'Niran', lastName: 'Wong', password: 'Fixture-pass-2026!', corporation: 'th', team: 'OBS', lang: 'en' })).account;   // 승인 대기
    store.saveAccounts();
    j.createdBy = { id: ACC.maker.id, name: ACC.maker.name, org: require('../../auth/roles').orgLabel(ACC.maker), at: 1765300000000 };
    // 고친 제품 하나 (편집본을 저장한 사람 — 운영은 edits.js 기록에서 온다)
    Object.assign(j.items[3], { edited: true, editedBy: { by: ACC.maker.name, org: j.createdBy.org, at: 1765310000000 } });
    // 업로드 기록 (운영은 /api/v1/bulk/build 가 남긴다 — 같은 함수)
    await require('../../bulk-routes')._logBuild({ user: { kind: 'user', id: ACC.maker.id, name: ACC.maker.name, account: ACC.maker } }, j, { channel: j.channel }, '', 'Shopee_TH_week50.xlsx');
  }
  jobs.getJob = async (x) => (x === id ? j : x === liveId ? live : x === live2Id ? live2 : null);   // 라우트는 모듈 객체로 부른다
  jobs.persistNow = async () => {};
  // 지난 업로드 목록 (운영은 버킷의 작업 기록) — 이 서버의 작업 + 합성 지난 작업 둘 (다른 채널 하나)
  const past = [{ id: 'e1'.repeat(8), country: 'th', channel: 'shopee', outName: 'Shopee_TH_week48-clia-shopee.xlsx', at: 1764500000000, status: 'ready', downloadedAt: 1764510000000, by: 'Mina Lee', items: [{ row: 2, status: 'ok', check: 'ok' }] },
    { id: 'e2'.repeat(8), country: 'th', channel: 'lazada', outName: 'Lazada_TH-clia-lazada.xlsx', at: 1764900000000, status: 'ready', items: [{ row: 2, status: 'ok' }] }];
  jobs.listJobs = async ({ country, channel }) => [j, ...past].map(jobs._summarize).filter((x) => x.country === country && x.channel === channel).sort((a, b) => b.at - a.at);
  // FIXTURE_LEGACY=1 (2026-12-10, 운영 공유 링크의 옛 기록 모양): 소속 없이 이메일만 적힌 기록 — 계정이 있는 메일(Mina) 이 1분 넘게 8개를 연달아 빼고,
  //   계정에 없는 메일이 하나 승인. 시각은 하루 전 (파일에 직접 — 지금의 append 는 시각을 지금으로 적는다)
  if (process.env.FIXTURE_LEGACY === '1') {
    const fs2 = require('fs'), dir = path.join(__dirname, '..', '..', 'media-cache', 'bulk', 'events');
    fs2.mkdirSync(dir, { recursive: true });
    const t0 = Date.now() - 86400000, old = (i, it, action, by) => JSON.stringify({ v: 1, id: crypto.randomBytes(8).toString('hex'), at: t0 + i * 10000, job: j.id, rows: [it.row], slug: it.slug, slugs: [], model: it.model, channel: j.channel, action, by, actor: null, via: 'direct', share: null, comment: '', pos: null });
    const lines = j.items.slice(4, 12).map((it, i) => old(i, it, 'remove', 'mina.fixture@example.test'));
    lines.push(old(9, j.items[12], 'approve', 'carpe.fixture@example.test'));
    fs2.writeFileSync(path.join(dir, `${j.id}.jsonl`), lines.join('\n') + '\n');
  }
  // 처음 상태: 하나 승인 · 하나 수정 요청 · 하나 삭제 (이력이 보이게)
  const rv = (its) => Object.fromEntries(its.map((x) => [x.row, { hash: x.hash, contentDigest: x.contentDigest }]));
  await jobs.checkAction(j, [2], 'ok', 'Owner', true, rv(j.items), { via: 'direct' });
  await jobs.checkAction(j, [5], 'changes', 'Owner', false, null, { via: 'direct', comment: 'Use the 2026 energy label', pos: { slice: 3, of: 7 } });
  await jobs.checkAction(j, [15], 'remove', 'Owner', false, null, { via: 'direct' });
  if (process.env.FIXTURE_ROWS === 'many') {   // 진행이 보이게: 제품군마다 승인 · 수정 요청 몇 개 (ES 는 아직 아무도)
    const rowsOf = (p, from, n) => j.items.filter((x) => x.model.startsWith(p + '-')).slice(from, from + n).map((x) => x.row);
    const ok = [['TVX', 1, 7], ['MON', 0, 4], ['WSH', 0, 19], ['DRY', 0, 4], ['FRG', 0, 9], ['DSH', 0, 7], ['CKG', 0, 2]].flatMap(([p, f, n]) => rowsOf(p, f, n));
    await jobs.checkAction(j, ok, 'ok', 'Owner', true, rv(j.items), { via: 'direct' });
    await jobs.checkAction(j, [...rowsOf('TVX', 8, 1), ...rowsOf('WSH', 19, 2), ...rowsOf('FRG', 9, 2), ...rowsOf('DSH', 7, 1)], 'changes', 'Owner', false, null, { via: 'direct', comment: 'Check the energy label' });
    if (process.env.FIXTURE_FIX === '1') {   // Fix = Build 화면 (2026-12-08): PDP 위 주석이 있는 수정 요청 몇 개 (합성 문구)
      const A = (list) => list.map(([slice, x, sy, comment, w, h]) => ({ x, y: 0, w: w || 0, h: h || 0, slice, sy, ...(w ? { slice2: slice, sy2: sy + 0.12 } : {}), comment }));
      const ann = [['WSH', 3, 'Mina', [[1, 0.45, 0.35, 'Hero image is the old colour. Use the beige one.'], [2, 0.08, 0.2, 'Remove the 2-year warranty line.', 0.6, 0.05]]],
        ['MON', 4, 'Sora', [[1, 0.7, 0.18, 'Headline should say “Sharp detail”, not “Sharp details”.']]],
        ['FRG', 1, 'Jae', [[1, 0.5, 0.4, 'Hero image is cropped.'], [2, 0.1, 0.15, 'Shelf copy is too long.', 0.7, 0.06], [3, 0.6, 0.3, 'Use the slim-fit photo.'], [4, 0.3, 0.2, 'Add the colour to the spec table.']]]];
      for (const [p, k, who, list] of ann) await jobs.checkAction(j, rowsOf(p, k, 1), 'changes', who, false, null, { via: 'direct', annotations: A(list) });
    }
  }

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  if (process.env.FIXTURE_AUTH === '1') {
    app.use(require('../../auth/guard').middleware);
    app.use(require('../../auth/routes').router);
    app.get('/__test/session', (req, res) => { const a = ACC[req.query.who]; if (!a) return res.status(404).end(); res.json({ cookie: require('../../auth/guard').COOKIE, value: require('../../auth/store').newSession(a.id) }); });
    app.get('/__test/creator', (req, res) => { const a = ACC[req.query.who]; if (!a) return res.status(404).end(); j.createdBy = { id: a.id, name: a.name, org: require('../../auth/roles').orgLabel(a), at: 1765300000000 }; jobs._touch(j); res.json({ ok: true }); });
  }
  app.get('/__test/fixed', (req, res) => { const it = j.items.find((x) => x.row === +req.query.row); if (!it || !it.change) return res.status(404).end(); it.change.fixedAt = Date.now(); jobs._touch(j); res.json({ ok: true }); });   // Fix 에서 고쳐 다시 준비된 것처럼 (2026-12-10)
  app.get('/__test/arrive', (req, res) => { live2.items = live.items.map((it) => ({ ...it })); jobs._touch(live2); res.json({ ok: true }); });
  app.get('/__test/finish', (req, res) => {
    live.items = live.items.map((it, i) => (it.status === 'ok' ? it : { ...j.items[i], check: null }));
    live.status = 'ready'; jobs._touch(live); res.json({ ok: true });
  });
  app.get('/fixture/pdp.svg', (req, res) => {
    const m = String(req.query.m || 'MODEL').replace(/[^A-Z0-9.-]/gi, ''), i = +req.query.i || 1, n = +req.query.n || 6, h = +req.query.h || 0;
    res.type('image/svg+xml').send(`<svg xmlns="http://www.w3.org/2000/svg" width="860" height="1100"><rect width="860" height="1100" fill="hsl(${h},18%,${i === 1 ? 20 : 96}%)"/>
      <text x="60" y="140" font-family="Arial" font-size="64" font-weight="700" fill="${i === 1 ? '#fff' : '#262626'}">${m}</text>
      <text x="60" y="210" font-family="Arial" font-size="34" fill="${i === 1 ? '#ddd' : '#555'}">Image ${i} / ${n}</text>
      <rect x="60" y="300" width="740" height="520" rx="24" fill="hsl(${h},45%,${i === 1 ? 45 : 82}%)"/>
      <rect x="60" y="880" width="480" height="28" rx="6" fill="${i === 1 ? '#888' : '#c8c3bb'}"/><rect x="60" y="930" width="360" height="28" rx="6" fill="${i === 1 ? '#666' : '#ddd8cf'}"/></svg>`);
  });
  app.get('/__test/mails', (req, res) => res.json(SENT));
  // 합성 lg.com 전체 화면 캡처 (운영은 media-cache/fullshot) — 위 프로모션 띠 + 섹션마다 한 칸
  const shotSvg = (n, y = 0, h = 0) => {
    const it = j.items[n], n0 = 6 + (n % 4), H = 300 + n0 * 1100 + 400, vh = h || H;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="${vh}" viewBox="0 ${y} 960 ${vh}"><rect width="960" height="${H}" fill="#fff"/><rect width="960" height="300" fill="#a50034"/>
      <text x="48" y="170" font-family="Arial" font-size="56" font-weight="700" fill="#fff">LG.com · ${it.model}</text>
      ${Array.from({ length: n0 }, (_, s) => `<rect x="48" y="${330 + s * 1100}" width="864" height="1040" rx="16" fill="hsl(${(n * 37) % 360},18%,${s === 0 ? 22 : 95}%)"/><text x="96" y="${460 + s * 1100}" font-family="Arial" font-size="56" font-weight="700" fill="${s === 0 ? '#fff' : '#262626'}">${it.model}</text><text x="96" y="${530 + s * 1100}" font-family="Arial" font-size="32" fill="#555">LG.com section ${s + 1}</text>`).join('')}</svg>`;
  };
  app.get('/media/fullshot/:f', (req, res) => {
    const k = /^f{19}(\d)\.jpg$/.exec(req.params.f); if (!k) return res.status(404).end();
    res.type('image/svg+xml').send(shotSvg(+k[1]));
  });
  // 위에서부터 높이 1000 씩 자른 조각 (운영은 slice-preview.js — 여기선 같은 그림의 SVG 조각)
  app.get('/media/fullshot-t/:key/:v/:f', (req, res) => {
    const k = /^f{19}(\d)$/.exec(req.params.key), m = /^(\d+)\.webp$/.exec(req.params.f); if (!k || !m) return res.status(404).end();
    const n0 = 6 + (+k[1] % 4), H = 300 + n0 * 1100 + 400, y = +m[1] * 1000; if (y >= H) return res.status(404).end();
    res.type('image/svg+xml').send(shotSvg(+k[1], y, Math.min(1000, H - y)));
  });
  app.get('/media/slices/:h/doc.json', (req, res) => {   // 슬라이스를 찍은 문서 (운영은 server.js) — 없는 묶음은 404 → 화면은 슬라이스
    const { h } = req.params, abs = SLICES && /^[0-9a-f]{20}$/.test(h) && path.join(SLICES, h, 'doc.json');
    if (!abs || !fs.existsSync(abs)) return res.status(404).json({ miss: true });
    res.type('application/json').sendFile(abs);
  });
  app.get('/media/slices/:h/:f', (req, res) => {   // 원본 (운영은 server.js)
    const { h, f } = req.params;
    if (!SLICES || !/^[0-9a-f]{20}$/.test(h) || !/^[\w-]+\.jpg$/.test(f)) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=31536000, immutable').sendFile(path.join(SLICES, h, f));
  });
  // 슬라이스 묶음에 찍은 문서(doc.json)가 있는 제품: 빌더(Fix)도 같은 내용을 다른 틀로 (경로가 달라도 블록을 모양으로 찾는지)
  const docOf = (m) => { const i = PRODUCTS.findIndex(([x]) => x.toLowerCase() === m), h = i >= 0 && sliceSets[i] && /\/media\/slices\/([0-9a-f]{20})\//.exec(sliceSets[i][0]);
    try { return h ? JSON.parse(fs.readFileSync(path.join(SLICES, h[1], 'doc.json'), 'utf8')).html : null; } catch (_) { return null; } };
  if (process.env.FIXTURE_FIX === '1' || sliceSets.length) {   // Fix 저장 뒤 다시 준비 (서버 자기 호출): 합성 PDP 생성 · 슬라이스 — 크롤 · lg.com 없음
    let n = 0;
    app.post('/api/ebay-generate', (req, res) => {
      const m = String(req.body.url || '').split('/').filter(Boolean).pop() || 'model', d = docOf(m);
      if (d) return res.json({ success: true, html: `<div class="fx-wrap-test"><section class="lg-gallery"><img src="/fixture/pdp.svg?m=${encodeURIComponent(m)}&i=1&n=3"></section>${d}</div>` });
      res.json({ success: true, html: `<div class="lg-container"><section><h2>${m.toUpperCase()}</h2><p>Synthetic product copy.</p><img src="/fixture/pdp.svg?m=${encodeURIComponent(m)}&i=1&n=3"></section></div>` });
    });
    app.post('/api/v1/slice-html', async (req, res) => {
      if (+process.env.FIXTURE_FIX_DELAY) await new Promise((r) => setTimeout(r, +process.env.FIXTURE_FIX_DELAY));   // 운영처럼 다시 준비에 시간이 걸린다 (로딩 표시 테스트)
      n++; const h = crypto.createHash('sha1').update(String(req.body.html || '') + n).digest('hex').slice(0, 20);
      const src = process.env.FIXTURE_FIX_DOC === '1' && SLICES && sliceSets.length ? path.join(SLICES, /\/media\/slices\/([0-9a-f]{20})\//.exec(sliceSets[0][0])[1]) : '';
      if (src) {   // 운영처럼 새 묶음에도 찍은 문서를 남긴다 — 넣은 섹션을 다시 옮길 때 그 문서에서 찾는다 (2026-12-24)
        const to = path.join(SLICES, h), doc = JSON.parse(fs.readFileSync(path.join(src, 'doc.json'), 'utf8')); fs.cpSync(src, to, { recursive: true });
        fs.writeFileSync(path.join(to, 'doc.json'), JSON.stringify({ ...doc, html: String(req.body.html || '') }));
        const us = fs.readdirSync(to).filter((f) => /\.jpg$/.test(f)).sort().map((f) => `/media/slices/${h}/${f}`);
        return res.json({ html: us.join('\n'), hash: h, count: us.length, urls: us, images_loaded: '0/0', specTables: [], sections: Object.fromEntries([...String(req.body.html || '').matchAll(/data-pdp-section="(clia:[^"]+)"/g)].map((m) => [m[1], [{ slice: 2, x: 0, y: 0.1, w: 1, h: 0.35 }]])) });
      }
      const urls = [1, 2, 3, 4].map((i) => `/fixture/pdp.svg?m=FIXED-${n}&i=${i}&n=4&h=${(n * 53) % 360}`);
      res.json({ html: urls.join('\n'), hash: h, count: urls.length, urls, images_loaded: '0/0', specTables: [],
        sections: Object.fromEntries([...String(req.body.html || '').matchAll(/data-pdp-section="(clia:[^"]+)"/g)].map((m, k) => [m[1], [{ slice: 2, x: 0, y: 0.1 + 0.4 * k, w: 1, h: 0.35 }]])) });
    });
  }
  app.use(slicePreview.router);
  app.use(require('../../bulk-routes').router);
  // LG.com 캡처에서 찾은 누락 (2026-12-24): lg.com 그림은 미리 받지 않고, 올린 그림은 이 컨테이너 파일로만
  require('../../image-cache').settle = async () => {}; require('../../crawl-store').putBuffer = async () => false;   // 버킷 없음 (Fix 되돌리기 스냅샷은 로컬에)
  app.use(require('../../bulk-missing').router);
  app.use(share.router);
  app.use(require('../../review-log').router);
  app.use(require('../../approvals').router);
  if (process.env.FIXTURE_AUTH === '1') app.use(require('../../edits').router);   // 제품 수정 (빌더 저장) → Activity
  app.use(require('../../review').router);   // 비교 화면 /api/v1/review/item (읽기만)
  app.use(express.static(ROOT));
  const server = app.listen(+process.env.PORT || 0, '127.0.0.1', async () => {
    if (process.env.FIXTURE_FIX === '1' || sliceSets.length) process.env.BULK_API_BASE = `http://127.0.0.1:${server.address().port}`;
    // 테스트가 쓸 공유 링크 하나 (소유자 [공유하기] 와 같은 API)
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/bulk/jobs/${id}/share`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then((x) => x.json());
    process.stdout.write(JSON.stringify({ port: server.address().port, job: id, live: liveId, live2: live2Id, token: r.url.split('/').pop() }) + '\n');
  });
  const bye = () => { try { slicePreview._stop(); } catch (_) {} try { fs.rmSync(OUT, { recursive: true, force: true }); fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }); } catch (_) {} process.exit(0); };
  process.on('SIGTERM', bye); process.on('SIGINT', bye);
}
main().catch((e) => { console.error(e); process.exit(1); });
