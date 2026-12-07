// TikTok Shop 채널 + 벌크 업로드 (2026-12-07) — 합성 엑셀만 (tests/fixtures/tiktok-xlsx.cjs). 회사 파일 · 버킷 · 마켓 · 메일에 닿지 않는다
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('jszip');

for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|RESEND_API_KEY$)/.test(k)) delete process.env[k];
const xlsx = require('../bulk-xlsx');
const routes = require('../bulk-routes');
const tk = require('../bulk-tiktok');
const jobs = require('../bulk-jobs');
const crawler = require('../crawler-routes');
const edits = require('../edits');
const fx = require('./fixtures/tiktok-xlsx.cjs');
const mk = require('./fixtures/market-xlsx.cjs');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('market detection: TikTok batch-edit file → tiktok (by file name, row-1 keys, CDN images); Shopee · Lazada unchanged', async () => {
  const wb = await xlsx.load(await fx.tiktok());
  const a = routes.analyze(wb, fx.FILE_NAME);
  assert.equal(a.channel, 'tiktok');
  assert.ok(a.channelWhy.why.includes('tiktok: file name'));
  assert.ok(a.channelWhy.why.some((w) => /^tiktok: column .*main_image/.test(w)));
  assert.ok(a.channelWhy.why.some((w) => /^tiktok: images 4\/4 rows/.test(w)));
  // 이름이 바뀐 파일이어도 머리글 · 이미지로
  assert.equal(routes.analyze(wb, 'export (1).xlsx').channel, 'tiktok');
  // 기존 마켓은 그대로
  assert.equal(routes.analyze(await xlsx.load(await mk.shopee()), 'mass_update_basic_info.xlsx').channel, 'shopee');
  assert.equal(routes.analyze(await xlsx.load(await mk.lazada()), 'pc_th_product_export.xlsx').channel, 'lazada');
  assert.equal(routes.analyze(await xlsx.load(await mk.shopee()), 'file.xlsx').channel, 'shopee');
  assert.equal(routes.analyze(await xlsx.load(await mk.lazada()), 'file.xlsx').channel, 'lazada');
  assert.equal(routes.analyze(await xlsx.load(await mk.generic()), 'file.xlsx').channel, '');
  assert.equal(routes.marketSignals('Tiktoksellercenter_batchedit_x.xlsx', []).market, 'tiktok');
});

test('columns are found by the row-1 key: description · product ID · name · seller SKU (not the numeric SKU ID) · status; data from row 6', async () => {
  const wb = await xlsx.load(await fx.tiktok());
  const a = routes.analyze(wb, fx.FILE_NAME);
  const col = (k) => fx.KEYS.indexOf(k) + 1;
  assert.equal(a.sheet, wb.sheets.find((s) => s.name === 'Template').path);
  assert.deepEqual({ desc: a.cols.desc, id: a.cols.id, name: a.cols.name, sku: a.cols.sku, status: a.cols.status },
    { desc: col('product_description'), id: col('product_id'), name: col('product_name'), sku: col('seller_sku'), status: col('product_status') });
  assert.equal(a.headEnd, 5);
  assert.deepEqual(a.rows.map((r) => [r.row, r.id, r.status]), fx.ROWS.map((p, i) => [i + 6, p.id, p.status]));
  // 'Live(1)' 은 라이브, 'Seller deactivated(4)' 는 아님 (Check 가 건너뛴다)
  const { live } = require('../bulk-check-match');
  assert.deepEqual(a.rows.map((r) => live(r, a.cols)), [true, true, true, false]);
  assert.ok(read('bulk/bulk-check.js').includes("/^(live|active)(\\s*\\(\\d+\\))?$/i.test("));   // 화면도 같은 규칙
  assert.equal(tk.layout(wb.sheets[0], null).desc, col('product_description'));
  assert.equal(tk.layout(wb.sheets[1], null), null);   // Instruction 시트 · 다른 마켓 파일은 TikTok 틀이 아니다
});

test('TIS labels: label column images are counted; the same image in the old description is kept (CDN size suffix ignored)', async () => {
  const a = routes.analyze(await xlsx.load(await fx.tiktok()), fx.FILE_NAME);
  const lab = a.rows.map((r) => [r.tiktok.labels, r.tiktok.keep.length]);
  assert.deepEqual(lab, [[1, 1], [1, 0], [0, 0], [1, 0]]);
  // 기존 설명의 라벨 주소는 원문 그대로 (~tplv-…resize 가 붙은 것)
  assert.match(a.rows[0].tiktok.keep[0], /f0e1d2c3b4a50001~tplv-aphluv4xwc-resize-webp:800:800\.jpeg$/);
  // 갤러리(main_image · image_n)의 이미지는 라벨이 아니다
  assert.equal(tk.imgKey('https://X.ibyteimg.com/a/b~tplv-1.jpeg?x=1'), '//x.ibyteimg.com/a/b');
  // 라벨 칸은 qualification/<id> 만 — product_property 는 글(보증 · 인증 번호)이라 라벨이 아니다
  assert.deepEqual(a.rows.map((r) => r.tiktok.need), [true, true, true, true]);
});

test('category template without a label column (e.g. monitors): no label check, no flag', async () => {
  const wb = await xlsx.load(await fx.tiktok({ noLabelCols: true }));
  const a = routes.analyze(wb, fx.FILE_NAME);
  assert.equal(a.channel, 'tiktok');
  assert.deepEqual(a.rows.map((r) => [r.tiktok.labels, r.tiktok.need]), fx.ROWS.map(() => [0, false]));
  const c = { images: 3, allImages: 3, keep: 0, cut: false, urls: ['a', 'b', 'c'], text: '<p>x</p>' };
  const j = { channel: 'tiktok' };
  assert.equal(jobs._flagsFor(j, { slug: 'x', labels: 0, labelNeed: false }, c).some((f) => f.code === 'label'), false);
  assert.equal(jobs.aiChecks(j, { slug: 'x', labels: 0, labelNeed: false }, c).some((x) => x.k === 'label'), false);
});

test('sheet choice: the Template sheet wins over a longer Instruction sheet', async () => {
  const wb = await xlsx.load(await fx.tiktok());
  const ins = wb.sheets.find((s) => s.name === 'Instruction');
  for (let r = 1; r <= 400; r++) ins.rows.set(r, new Map([[1, `Instruction line ${r} product_description seller_sku price`], [2, 'Live']]));
  const a = routes.analyze(wb, fx.FILE_NAME);
  assert.equal(a.sheet, wb.sheets.find((s) => s.name === 'Template').path);
  assert.equal(a.rows.length, fx.ROWS.length);
});

test('description: <p> summary → PDP <img src> → kept label at the bottom; only p · br · img tags', () => {
  const d = tk.description({ summary: 'บรรทัด 1\nบรรทัด 2 <b>&</b>\n\nย่อหน้า 2', urls: ['https://clia.example/s/1.jpg', 'https://clia.example/s/2.jpg?a=1&b=2'], keep: ['https://p16.ibyteimg.com/label~tplv-x.jpeg'] });
  assert.equal(d.text, '<p>บรรทัด 1<br>บรรทัด 2 &lt;b&gt;&amp;&lt;/b&gt;</p>\n<p>ย่อหน้า 2</p>\n<img src="https://clia.example/s/1.jpg">\n<img src="https://clia.example/s/2.jpg?a=1&amp;b=2">\n<img src="https://p16.ibyteimg.com/label~tplv-x.jpeg">');
  assert.deepEqual([...new Set([...d.text.matchAll(/<\/?([a-z]+)/g)].map((m) => m[1]))].sort(), ['br', 'img', 'p']);
  assert.deepEqual([d.used, d.all, d.keep, d.cut, d.tooLong], [2, 2, 1, false, 0]);
  // 요약이 없으면 이미지만
  assert.equal(tk.description({ urls: ['u1'] }).text, '<img src="u1">');
});

test('limits: at most 30 images in the description (labels kept), at most 10,000 characters — trailing PDP images go first', () => {
  assert.equal(tk.MAX_IMAGES, 30); assert.equal(tk.DESC_MAX, 10000);
  const urls = Array.from({ length: 40 }, (_, i) => `https://clia.example/slices/${i + 1}.jpg`);
  const d = tk.description({ urls, keep: ['L1', 'L2'] });
  assert.deepEqual([d.used, d.all, d.keep, d.cut], [28, 40, 2, true]);
  assert.equal((d.text.match(/<img /g) || []).length, 30);
  assert.ok(d.text.endsWith('<img src="L1">\n<img src="L2">'));
  const long = Array.from({ length: 25 }, (_, i) => `https://clia.example/${'x'.repeat(500)}/${i}.jpg`);
  const e = tk.description({ summary: 'ก'.repeat(200), urls: long, keep: ['https://p16.ibyteimg.com/label.jpeg'] });
  assert.ok(e.text.length <= 10000 && e.cut && e.used < 25);
  assert.ok(e.text.endsWith('<img src="https://p16.ibyteimg.com/label.jpeg">'));
});

test('contentFor(tiktok): Lazada content (listing card) as <p> + <img src>, the row label at the bottom; Check flags', async () => {
  const oldFetch = global.fetch, oldEdit = edits.getEdit, oldDir = crawler.OUT_DIR;
  const listing = require('../listing-routes'), oldCurrent = listing.currentFor;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-tiktok-'));
  const calls = [];
  try {
    crawler.OUT_DIR = dir;
    edits.getEdit = () => null;
    listing.currentFor = async () => null;
    global.fetch = async (target, init) => {
      const route = new URL(target).pathname, body = JSON.parse(init.body);
      calls.push({ route, body });
      if (route === '/api/ebay-generate') return Response.json({ html: '<div>PDP</div>' });
      if (route === '/api/v1/pdp-summary') return Response.json({ text: 'สรุป LG FV1450S2B', html: '<div>สรุป</div>' });
      if (route === '/api/v1/slice-html') { const urls = Array.from({ length: 33 }, (_, i) => `https://clia.example/media/slices/abc/slice_${i + 1}.jpg`); return Response.json({ html: urls.join('\n'), hash: 'h1', count: urls.length, urls }); }
      throw new Error(route);
    };
    const keep = [fx.IMG('f0e1d2c3b4a50001', 'resize-webp:800:800')];
    const c = await jobs._contentFor('tiktok', 'https://www.lg.com/th/washers/fv1450s2b/', { keep });
    assert.equal(calls.find((x) => x.route === '/api/ebay-generate').body.listing, true);   // Lazada 와 같은 내용
    assert.ok(c.text.startsWith('<p>สรุป LG FV1450S2B</p>\n<img src="https://clia.example/media/slices/abc/slice_1.jpg">'));
    assert.ok(c.text.endsWith(`<img src="${keep[0]}">`));
    assert.deepEqual([c.images, c.allImages, c.keep, c.cut, c.urls.length], [29, 33, 1, true, 29]);
    assert.doesNotMatch(c.text, /<div|style=/);
    // Check 표시: 30장 넘어 뒤를 뺌(안내) · 라벨 없음(확인 필요)
    const j = { channel: 'tiktok' };
    const codes = (it) => jobs._flagsFor(j, it, c).map((f) => `${f.code}:${f.sev}`);
    assert.deepEqual(codes({ slug: 'x', labels: 1 }).filter((x) => /over30|label/.test(x)), ['over30:info']);
    assert.deepEqual(codes({ slug: 'x', labels: 0 }).filter((x) => /over30|label/.test(x)), ['over30:info', 'label:warn']);
    const ai = (it) => Object.fromEntries(jobs.aiChecks(j, it, c).map((x) => [x.k, x]));
    assert.deepEqual([ai({ slug: 'x', labels: 1 }).label.ok, ai({ slug: 'x', labels: 0 }).label.ok], [true, false]);
    assert.equal(ai({ slug: 'x', labels: 1 }).n30.cut, true);
    // Shopee · Lazada 에는 라벨 확인이 없다
    assert.equal(jobs.aiChecks({ channel: 'lazada' }, { slug: 'x' }, c).some((x) => x.k === 'label'), false);
  } finally {
    global.fetch = oldFetch; edits.getEdit = oldEdit; crawler.OUT_DIR = oldDir; listing.currentFor = oldCurrent;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Excel download: only product_description cells change — gallery, price, labels, hidden sheets, dropdowns and formats stay', async (t) => {
  const buf = await fx.tiktok();
  const id = 'aa' + Date.now().toString(16).padStart(14, '0');
  await jobs.saveUpload(id, buf, {});
  const wb0 = await xlsx.load(buf), sheet = wb0.sheets[0].path, descCol = fx.KEYS.indexOf('product_description') + 1;
  const texts = new Map([[6, '<p>ใหม่</p>\n<img src="https://clia.example/s/1.jpg">\n<img src="' + fx.IMG('f0e1d2c3b4a50001', 'resize-webp:800:800') + '">'], [8, '<p>ใหม่ 2</p>\n<img src="https://clia.example/s/2.jpg">']]);
  const j = { id: 'tk' + id, upload: id, channel: 'tiktok', sheet, descCol, check: null, skus: [], items: [6, 8].map((row) => ({ row, status: 'ok', slug: 's' + row })) };
  assert.equal(await jobs._writeResult(j, texts), 2);
  t.after(() => fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }));
  const out = fs.readFileSync(path.join(jobs.DIR, id, `result-${j.id}.xlsx`));
  const wb1 = await xlsx.load(out);
  assert.deepEqual(wb1.sheets.map((s) => [s.name, s.hidden]), wb0.sheets.map((s) => [s.name, s.hidden]));
  const a = wb0.sheets[0].rows, b = wb1.sheets[0].rows;
  for (const [r, cells] of a) for (const [c, v] of cells) {
    if (c === descCol && texts.has(r)) continue;
    assert.equal(b.get(r).get(c), v, `cell ${r}:${c} unchanged`);
  }
  assert.equal(b.get(6).get(descCol), texts.get(6));
  assert.equal(b.get(7).get(descCol), a.get(7).get(descCol));   // 고르지 않은 행은 원래 설명
  assert.equal(b.get(6).get(fx.KEYS.indexOf(fx.LABEL_PROP) + 1), a.get(6).get(fx.KEYS.indexOf(fx.LABEL_PROP) + 1));   // 라벨 칸 그대로 (비우지 않음)
  for (const s of wb0.sheets.slice(1)) assert.deepEqual([...wb1.sheets.find((x) => x.name === s.name).rows], [...s.rows]);
  const z0 = await JSZip.loadAsync(buf), z1 = await JSZip.loadAsync(out);
  const x1 = await z1.file('xl/worksheets/sheet1.xml').async('string'), x0 = await z0.file('xl/worksheets/sheet1.xml').async('string');
  for (const part of ['<dataValidations', '<mergeCells', '<pane ', '<cols>']) assert.equal(x1.slice(x1.indexOf(part)).split('</')[0], x0.slice(x0.indexOf(part)).split('</')[0], part);
  assert.equal(await z1.file('xl/styles.xml').async('string'), await z0.file('xl/styles.xml').async('string'));
  assert.equal(await z1.file('xl/workbook.xml').async('string'), await z0.file('xl/workbook.xml').async('string'));
  for (let i = 2; i <= 7; i++) assert.equal(await z1.file(`xl/worksheets/sheet${i}.xml`).async('string'), await z0.file(`xl/worksheets/sheet${i}.xml`).async('string'));
  // 서식(s) 그대로: 설명 칸 s="2"
  assert.match(x1, new RegExp(`<c r="${xlsx.colName(descCol)}6" s="2"`));
});

test('build route: channel tiktok accepted; the row label count and kept label go onto the job items', () => {
  const src = read('bulk-routes.js');
  assert.match(src, /if \(!MARKETS\.includes\(b\.channel\)\)/);
  assert.match(src, /channel must be shopee, lazada or tiktok/);
  assert.match(src, /it\.labels = t \? t\.labels : 0; it\.labelNeed = !!\(t && t\.need\); it\.keep = t \? t\.keep : \[\]/);
  // Archive(PDP Clinic) 은 아직 Shopee · Lazada 만 — TikTok 파일은 기록하지 않는다
  assert.match(src, /a\.channel !== 'tiktok'\) archive\.recordAll/);
  assert.match(src, /b\.channel !== 'tiktok'\) require\('\.\/archive'\)\.ensureUpload/);
});

test('edits · approvals keep the tiktok channel', () => {
  assert.match(read('edits.js'), /'tiktok'/);
  const ap = read('approvals.js');
  assert.match(ap, /for \(const ch of \['shopee', 'lazada', 'tiktok'\]\)/);
  assert.match(ap, /cleanHashes = \(h\) => Object\.fromEntries\(\['shopee', 'lazada', 'tiktok'\]/);
  assert.match(read('bulk-mail.js'), /j\.channel === 'tiktok' \? 'TikTok Shop'/);
});

test('hub · builder · bulk screens: TikTok Shop for TH only, same ch-btn / pill pieces, 0 new CSS rules, 5 languages', () => {
  const hub = read('clia/index.html');
  assert.match(hub, /const CORP_MARKETS=\{th:\['shopee','lazada','tiktok'\],sg:\['shopee','lazada'\],/);
  assert.match(hub, /tiktok:\['TikTok Shop','#000000'\]/);
  assert.match(hub, /<button class="ch-btn ch-main" style="--ch-color:#000000" id="bulkTiktok" onclick="openBulkExcel\('tiktok'\)">/);
  assert.match(hub, /tiktok:\{path:'\.\.\/shopee-lazada-pdp\/index\.html',title:'TikTok Shop PDP Builder'\}/);
  for (const s of ["'bulk.tiktok':'TikTok Shop bulk upload'", "'bulk.tiktok':'TikTok-Shop-Bulk-Upload'", "'bulk.tiktok':'อัปโหลด TikTok Shop แบบกลุ่ม'", "'bulk.tiktok':'رفع جماعي إلى TikTok Shop'"]) assert.ok(hub.includes(s), s);
  const b = read('shopee-lazada-pdp/index.html');
  assert.match(b, /const canSave = \(\) => \/\^\(shopee\|lazada\|tiktok\)\$\/\.test\(CHANNEL\);/);
  assert.match(b, /const shopeeLimit = \(\) => !\/\^\(lazada\|tiktok\)\$\/\.test\(CHANNEL\);/);
  assert.match(read('bulk/index.html'), /<button class="pill" data-ch="tiktok">TikTok Shop<\/button>/);
  const i18n = read('bulk/bulk-i18n.js');
  assert.equal((i18n.match(/f_over30: /g) || []).length, 5);
  assert.equal((i18n.match(/f_label: /g) || []).length, 5);
  const ck = read('bulk/bulk-check.js');
  assert.equal((ck.match(/tkFirst: /g) || []).length, 5);
  assert.equal((ck.match(/w_label: /g) || []).length, 5);
  assert.ok(ck.includes("tkFirst: 'TikTok: 1개 먼저 올려 확인'"));
  // 새 CSS 규칙 없음: TikTok 때문에 늘어난 <style> · .css 규칙이 없다
  for (const f of ['clia/index.html', 'bulk/index.html', 'shopee-lazada-pdp/index.html']) assert.doesNotMatch(read(f), /\.tiktok\s*[{,]|#bulkTiktok\s*[{,]|\[data-ch="tiktok"\]\s*[{,]/);
});

// #178 시스템 원인 규칙 (2026-12-07)이 tiktok 채널에도 같게 (#176 을 #178 뒤 main 과 합친 뒤 확인, 12-08)
test('tiktok channel follows the system-not-content rules: server holds stay out of failed · check counts, do not block the Excel; a missing label still asks a person', () => {
  const j = { id: '00000000000000e1', upload: '00000000000000e2', status: 'ready', channel: 'tiktok', country: 'th', check: { live: 3 }, at: Date.now(), finishedAt: Date.now(), items: [
    { row: 6, slug: 'a', url: 'https://www.lg.com/th/a/', status: 'failed', sys: 'busy', error: 'spawn python3 EAGAIN', flags: [{ code: 'sys', sev: 'sys' }] },
    { row: 7, slug: 'b', url: 'https://www.lg.com/th/b/', status: 'failed', error: 'too long for one Excel cell (40000 chars)', flags: [{ code: 'content', sev: 'error' }] },
    { row: 8, slug: 'c', url: 'https://www.lg.com/th/c/', status: 'failed', empty: true, error: 'no content on lg.com', flags: [{ code: 'empty', sev: 'info' }] },
  ] };
  const v = jobs.jobView(j);
  assert.equal(v.sys, 1);
  assert.equal(v.failed, 2);
  const a = v.items.find((x) => x.row === 6);
  assert.equal(a.sys, 'busy');
  assert.equal(a.error, undefined);                                                // 원문 오류는 화면에 보내지 않는다
  assert.equal(jobs.exportBlocked(j.items[0]), false);                            // 서버가 못 한 행은 받기를 막지 않는다
  assert.equal(jobs.exportBlocked(j.items[1]), true);                             // 내용 문제는 막는다
  assert.equal(jobs.exportBlocked({ ...j.items[0], retrying: 1 }), true);         // 자동 재시도 중이면 '준비 중'
  // 요약 실패는 시스템 (TikTok 은 요약을 <p> 로 넣는다)
  const c = { urls: ['u1'], loaded: '1/1', broken: [], summaryErr: 'timeout', sections: {}, specTables: [], images: 1, allImages: 1 };
  const it = { slug: 'clia-test-none', url: 'https://www.lg.com/th/x/', labels: 0 };
  const ai = jobs.aiChecks(j, it, c);
  assert.equal(ai.find((x) => x.k === 'sum').sys, true);
  assert.equal(ai.find((x) => x.k === 'label').warn, true);                       // 라벨은 내용 — 사람이 확인
  const codes = jobs._flagsFor(j, it, c).map((f) => `${f.code}:${f.sev}`);
  assert.ok(codes.includes('summary:sys') && codes.includes('label:warn'), codes.join(','));
  // lg.com 이미지를 끝내 못 받음 = 시스템 보류. 라벨이 비어 있으면 사람이 봐야 하므로 보류가 아니다
  const held = { status: 'ok', unified: true, hash: 'h', contentDigest: 'd', ai: [{ k: 'n30', ok: true }, { k: 'fetch', ok: false, sys: true, gaveUp: true, blocked: true }] };
  assert.equal(jobs._sysHeld(held), true);
  assert.equal(jobs._sysHeld({ ...held, ai: [...held.ai, { k: 'label', ok: false, warn: true }] }), false);
  // 끊긴 행은 다시 그리기만 (크롤 없이) — 다시 준비
  assert.deepEqual(jobs._fixPlan({ status: 'failed', sys: 'interrupted', crawled: true }, []), { crawl: false, draw: true });
});
