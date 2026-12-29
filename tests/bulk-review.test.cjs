const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const jobs = require('../bulk-jobs');
const crawler = require('../crawler-routes');
const edits = require('../edits');

test('dropped child and legacy spec evidence never borrow a rendered parent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bulk-review-'));
  const oldDir = crawler.OUT_DIR;
  crawler.OUT_DIR = dir;
  try {
    const product = path.join(dir, 'test');
    fs.mkdirSync(product);
    fs.writeFileSync(path.join(product, 'mirror.json'), JSON.stringify({ sections: [] }));
    const qa = path.join(product, 'qa_report.json');
    const parent = [{ slice: 1, y: 0.2, h: 0.3 }];
    const c = { urls: ['export'], sections: { ST0001: parent, 'ST0001:0:parent': parent }, specTables: [] };
    const item = { slug: 'test', status: 'ok' };
    const check = () => Object.fromEntries(jobs.aiChecks({ channel: 'lazada' }, item, c).map(x => [x.k, x]));
    fs.writeFileSync(qa, JSON.stringify({ coverage: { source_ownership: 2, source_specs: [], missing_images: [
      { component_id: 'ST0001', source_key: 'ST0001:1:child', section: 'ST0001', image: 'https://example.test/child.jpg' }
    ] } }));
    assert.deepEqual(check().img.issues[0].regions, []);
    fs.writeFileSync(qa, JSON.stringify({ coverage: { missing_texts: [{ component_id: 'PD0008', text: 'Screen width' }] } }));
    const { spec, txt } = check();
    assert.equal(spec.ok, false);
    assert.deepEqual(spec.issues, [{ lines: ['Screen width'], regions: [] }]);
    assert.equal(txt.ok, true);
    assert.deepEqual(jobs._fixPlan(item, [spec]), { crawl: true, draw: false });
    fs.writeFileSync(qa, JSON.stringify({ coverage: {} }));
    assert.equal(check().spec.unknown, true);
    assert.equal(check().spec.ok, false);
  } finally {
    crawler.OUT_DIR = oldDir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a product crawled before source specs is judged by its crawled spec rows, not the old missing-text list', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bulk-legacy-spec-'));
  const oldDir = crawler.OUT_DIR;
  crawler.OUT_DIR = dir;
  try {
    const product = path.join(dir, 'legacy');
    fs.mkdirSync(product);
    const specs = [{ label: 'สี', value: 'สีเบจ', group: 'สเปคทั่วไป' }, { label: 'CADR (CMM)', value: '3.22', group: 'สเปคทั่วไป' }];
    // 그 전 방식의 검사 기록: source_specs 가 없고, 스펙 영역의 표 제목 글자가 '빠진 글'로 들어 있다 (운영 태국 AS25GCBY0 등)
    fs.writeFileSync(path.join(product, 'qa_report.json'), JSON.stringify({ coverage: { missing_texts: [
      { component_id: 'PD0008', text: 'สรุป' }, { component_id: 'PD0008', text: 'ข้อมูลจำเพาะพื้นฐาน' }] } }));
    const item = { slug: 'legacy', status: 'ok' };
    const check = (mirror, specTables) => {
      fs.writeFileSync(path.join(product, 'mirror.json'), JSON.stringify(mirror));
      return Object.fromEntries(jobs.aiChecks({ channel: 'shopee' }, item, { urls: ['1', '2'], sections: {}, specTables }).map(x => [x.k, x]));
    };
    const mirror = { sections: [{ component_id: 'PD0008', specs }] };
    const drawn = [{ sourceKeys: [], rows: [['สี', 'สีเบจ'], ['CADR (CMM)', '3.22']], regions: [{ slice: 2, y: 0.1, h: 0.5 }] }];
    // 스펙 행이 전부 그려져 있으면 통과 — 제목 글자는 빠진 스펙도, 빠진 글도 아니고, 다시 크롤하지 않는다
    let r = check(mirror, drawn);
    assert.equal(r.spec.ok, true);
    assert.equal(r.spec.crawl, false);
    assert.equal(r.txt.n, 0);
    // 스펙 표가 PDP 에 없으면 여전히 막는다 (빠진 행을 보여 줌)
    r = check(mirror, []);
    assert.equal(r.spec.ok, false);
    assert.equal(r.spec.blocked, true);
    assert.deepEqual(r.spec.issues[0].rows, specs.map(({ label, value }) => ({ label, value })));
    // 행이 하나라도 다르면 그 표로 인정하지 않는다
    r = check(mirror, [{ ...drawn[0], rows: [['สี', 'สีเบจ']] }]);
    assert.equal(r.spec.ok, false);
    // 크롤 결과에도 스펙이 없으면 예전처럼: 기록의 글자를 보여 주고 다시 크롤
    r = check({ sections: [] }, []);
    assert.equal(r.spec.ok, false);
    assert.equal(r.spec.crawl, true);
    assert.deepEqual(r.spec.issues[0].lines, ['สรุป', 'ข้อมูลจำเพาะพื้นฐาน']);
  } finally {
    crawler.OUT_DIR = oldDir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 2026-12-29 태국 냉장고 2개 (GC-B322PLBM · GC-B48FPGAM): lg.com 자료에 '$ ' 가 잘못 붙어 있어 사람이 지웠더니 승인이 막혔다
test('spec check: a stray "$ " removed by a person and a renamed label with a full table below do not block; real differences do', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-spec-dollar-')), oldDir = crawler.OUT_DIR;
  crawler.OUT_DIR = dir;
  try {
    const product = path.join(dir, 'fridge'); fs.mkdirSync(product);
    const rows = [{ label: '$ Type', value: '$ Top freezer' }, { label: '$ Finish (door)', value: '$ Silver' }];
    fs.writeFileSync(path.join(product, 'mirror.json'), JSON.stringify({ sections: [{ component_id: 'PD0008', specs: rows }] }));
    fs.writeFileSync(path.join(product, 'qa_report.json'), JSON.stringify({ coverage: { source_ownership: 2, source_specs: [{ component_id: 'PD0008', source_key: 'PD0008:0', rows }] } }));
    const key = 'PD0008:0', at = [{ slice: 1, y: 0.1, h: 0.5 }];
    const spec = (specTables) => jobs.aiChecks({ channel: 'shopee' }, { slug: 'fridge', status: 'ok' }, { urls: ['1', '2'], sections: {}, specTables }).find((x) => x.k === 'spec');
    const clean = [['Type', 'Top freezer'], ['Finish (door)', 'Silver']], renamed = [['Type', 'Top freezer'], ['Material (door)', 'Silver']];
    assert.equal(spec([{ sourceKeys: [key], rows: clean, regions: at }]).ok, true);
    assert.equal(spec([{ sourceKeys: [key], rows: rows.map((r) => [r.label, r.value]), regions: at }]).ok, true);
    assert.equal(spec([{ sourceKeys: [key], rows: renamed, regions: at }, { sourceKeys: ['other'], rows: clean, regions: at }]).ok, true);
    // 어디에도 그대로 없으면 여전히 막는다: 이름만 바꾼 표 하나 · 값이 다른 표 · 그려지지 않은 표
    assert.equal(spec([{ sourceKeys: [key], rows: renamed, regions: at }]).blocked, true);
    assert.equal(spec([{ sourceKeys: [key], rows: [['Type', 'Top freezer'], ['Finish (door)', 'Black']], regions: at }]).blocked, true);
    assert.equal(spec([{ sourceKeys: [key], rows: renamed, regions: at }, { sourceKeys: ['other'], rows: clean, regions: [] }]).blocked, true);
    // 다른 표가 맞아도, 이 표의 값이 틀리거나 행이 빠졌으면 막는다
    const full = { sourceKeys: ['other'], rows: clean, regions: at };
    assert.equal(spec([{ sourceKeys: [key], rows: [['Type', 'Top freezer'], ['Finish (door)', 'Black']], regions: at }, full]).blocked, true);
    assert.equal(spec([{ sourceKeys: [key], rows: [['Type', 'Top freezer']], regions: at }, full]).blocked, true);
    // 이름을 서로 바꾸거나 비운 것은 '이름만 고친 것'이 아니다
    assert.equal(spec([{ sourceKeys: [key], rows: [['Finish (door)', 'Top freezer'], ['Type', 'Silver']], regions: at }, full]).blocked, true);
    assert.equal(spec([{ sourceKeys: [key], rows: [['Type', 'Top freezer'], ['', 'Silver']], regions: at }, full]).blocked, true);
    // 금액처럼 붙어 있는 $ 는 그대로 비교
    assert.equal(spec([{ sourceKeys: [key], rows: [['Type', '$Top freezer'], ['Finish (door)', 'Silver']], regions: at }]).blocked, true);
    fs.writeFileSync(path.join(product, 'qa_report.json'), JSON.stringify({ coverage: { source_ownership: 2, source_specs: [{ component_id: 'PD0008', source_key: key, rows: [{ label: 'Deposit', value: '$ 100' }] }] } }));
    assert.equal(spec([{ sourceKeys: [key], rows: [['Deposit', '100']], regions: at }]).blocked, true);
    assert.equal(spec([{ sourceKeys: [key], rows: [['Deposit', '$ 100']], regions: at }]).ok, true);
  } finally { crawler.OUT_DIR = oldDir; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Excel membership, locations and approval use one retained PDP, also for saved edits', async t => {
  const oldFetch = global.fetch, oldEdit = edits.getEdit, oldDir = crawler.OUT_DIR;
  const listing = require('../listing-routes'), oldCurrent = listing.currentFor;
  const xlsx = require('../bulk-xlsx'), JSZip = require('jszip');
  const approvals = require('../approvals'), originalWrite = approvals.write, originalGetJob = jobs.getJob;
  const app = require('express')();
  app.use(require('../bulk-routes').router);
  let activeJob, stampedHash;
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  jobs.getJob = async () => activeJob;
  approvals.write = (_slug, doc) => { stampedHash = doc.hashes.shopee; };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bulk-membership-'));
  const url = 'https://www.lg.com/sg/test/';
  const slug = crawler.slugify(url), product = path.join(dir, slug);
  const source_key = 'PD0008:1:abcdef0123456789';
  const rows = [{ label: 'Screen width', value: '42 cm' }];
  const raw = '<div class="lg-container"><section class="lg-gallery">gallery</section><section>PDP detail</section></div>';
  const saved = raw.replace('PDP detail', 'Saved PDP detail');
  const calls = [];
  let edit, lengths, removedGallery, remainingDetailSlice, sections, specTables;

  try {
    crawler.OUT_DIR = dir;
    fs.mkdirSync(product);
    fs.writeFileSync(path.join(product, 'mirror.json'), JSON.stringify({ sections: [{ specs: rows }] }));
    fs.writeFileSync(path.join(product, 'qa_report.json'), JSON.stringify({ coverage: {
      source_ownership: 2, source_specs: [{ source_key, component_id: 'PD0008', rows }],
    } }));
    edits.getEdit = () => edit && { html: saved };
    listing.currentFor = async () => null;
    global.fetch = async (target, init) => {
      const route = new URL(target).pathname, body = JSON.parse(init.body);
      calls.push({ route, body });
      if (route === '/api/ebay-generate') return Response.json({ html: raw });
      if (route !== '/api/v1/slice-html') throw new Error(route);
      const first = body.review && removedGallery ? 2 : 1;
      const urls = Array.from({ length: remainingDetailSlice + 2 - first }, (_, i) =>
        `https://example.test/slices/${body.review ? 'pdp' : 'classic'}/${'x'.repeat(lengths)}/${i + first}.jpg`);
      return Response.json({ html: urls.join('\n'), hash: body.review ? 'authoritative' : 'classic',
        count: urls.length, urls, images_loaded: '0/0', sections, specTables });
    };
    const initial = new JSZip();
    initial.file('xl/workbook.xml', '<workbook><sheets><sheet name="Test" r:id="rId1"/></sheets></workbook>');
    initial.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
    initial.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="2"><c r="A2" t="inlineStr"><is><t>Original</t></is></c></row></sheetData></worksheet>');
    const bytes = await initial.generateAsync({ type: 'nodebuffer' });
    const cases = [
      { title: 'original spec 13 becomes actual Excel spec 12 with gallery removed', spec: 12, long: 0, filtered: true, ok: true },
      // Shopee 한도(앞 12장 · 3,000자)로 스펙 표가 엑셀 밖으로 밀려도 PDP 에 그려져 있으면 빠짐이 아니다 — 앞 12장만 넣고 포함 가능 (2026-11-28 결정)
      { title: 'spec 13 drawn in the PDP, outside the first 12 Shopee keeps', spec: 13, long: 0, filtered: false, ok: true },
      { title: 'table split across retained and omitted slices', spec: 13, partial: true, long: 0, filtered: false, ok: true },
      { title: '3000-character cutoff leaves the drawn spec 12 out of the cell', spec: 12, long: 270, filtered: true, ok: true },
    ];
    for (edit of [false, true]) {
      for (const scenario of cases) {
        await t.test(`${edit ? 'saved' : 'generated'}: ${scenario.title}`, async () => {
          calls.length = 0;
          lengths = scenario.long;
          removedGallery = scenario.filtered;
          remainingDetailSlice = scenario.spec;
          const region = [{ slice: scenario.spec, y: 0.1, h: 0.5 }];
          if (scenario.partial) region.unshift({ slice: 12, y: 0.8, h: 0.2 });
          sections = edit ? {} : { [source_key]: region };
          specTables = [{ sourceKeys: edit ? [] : [source_key], rows: [['Screen width', '42 cm']], regions: region }];
          const c = await jobs._contentFor('shopee', url, { check: true });
          assert.equal(c.unified, true);
          assert.equal(c.hash, 'authoritative');
          assert.deepEqual(c.text.split('\n'), c.urls);
          assert.equal(c.urls.length, scenario.long ? 9 : 12);
          assert.equal(calls.filter(x => x.route.endsWith('/slice-html')).length, 1);
          assert.equal(calls.at(-1).body.review, true);
          assert.equal(calls.at(-1).body.html, edit ? saved : raw);
          const item = { slug, row: 2, status: 'ok', unified: true, imgs: c.urls, hash: c.hash,
            contentDigest: createHash('sha256').update(c.text).digest('hex') };
          item.ai = jobs.aiChecks({ channel: 'shopee' }, item, c);
          const spec = item.ai.find(a => a.k === 'spec');
          assert.equal(spec.ok, scenario.ok);
          assert.equal(item.ai.every(a => a.ok || a.k === 'n12'), scenario.ok);   // 12장 넘는 것은 확인 필요일 뿐 막지 않는다 (2026-12-23)
          assert.equal(jobs.exportBlocked(item), !scenario.ok);
          if (!scenario.ok) assert.deepEqual(spec.issues[0].regions, scenario.partial && !edit ? [region[0]] : []);
          const id = require('node:crypto').randomBytes(8).toString('hex');
          const folder = path.join(jobs.DIR, id);
          try {
            await jobs.saveUpload(id, bytes, {});
            const j = { id, upload: id, status: 'ready', channel: 'shopee', sheet: 'xl/worksheets/sheet1.xml',
              descCol: 1, check: {}, items: [item] };
            await jobs._writeResult(j, new Map([[2, c.text]]));
            const wb = await xlsx.load(fs.readFileSync(path.join(folder, `result-${id}.xlsx`)));
            assert.equal(wb.sheets[0].rows.get(2).get(1), scenario.ok ? c.text : 'Original');
            const view = jobs.jobView(j);
            assert.equal(view.file, null);
            assert.deepEqual(view.items[0].imgs, c.urls);
            activeJob = j;
            stampedHash = undefined;
            if (scenario.ok) {
              assert.equal((await jobs.checkAction(j, [2], 'ok', '', false, { 2: item })).ok, true);
              assert.equal(stampedHash, c.hash);
              assert.ok(jobs.jobView(j).file);
            } else {
              assert.equal((await jobs.checkAction(j, [2], 'ok', '', true)).status, 409);
              assert.notEqual(item.check, 'ok');
              assert.equal(stampedHash, undefined);
              const endpoint = `http://127.0.0.1:${server.address().port}/api/v1/bulk/jobs/${id}/file`;
              const response = await oldFetch(endpoint);
              assert.equal(response.status, 409);
              assert.equal((await response.json()).code, 'pdp_export_blocked');
            }
          } finally {
            fs.rmSync(folder, { recursive: true, force: true });
            fs.rmSync(path.join(jobs.DIR, 'jobs', id + '.json'), { force: true });
          }
        });
      }
    }
    const prior = {
      urls: Array.from({ length: 12 }, (_, i) => `export-${i + 1}`),
      allImages: 13, review: { urls: Array.from({ length: 12 }, (_, i) => `preview-${i + 1}`),
        specSections: { [source_key]: [{ slice: 12 }] } },
    };
    const stale = { slug, row: 2, status: 'ok', check: 'ok', imgs: prior.urls };
    stale.ai = jobs.aiChecks({ channel: 'shopee' }, stale, prior);
    assert.equal(stale.ai.find(a => a.k === 'spec').ok, false);
    const oldJob = { id: 'test', status: 'ready', check: {}, items: [stale] };
    assert.equal(jobs.jobView(oldJob).check.confirmed, 0);
    assert.equal(jobs.jobView(oldJob).file, null);
    assert.equal((await jobs.checkAction(oldJob, [2], 'ok', '', true)).status, 409);

    edit = false;
    lengths = 0;
    removedGallery = true;
    remainingDetailSlice = 12;
    calls.length = 0;
    const classic = await jobs._contentFor('lazada', url);
    assert.equal(classic.hash, 'classic');
    assert.equal(classic.text.includes('/classic/'), true);
    assert.equal(calls[0].body.listing, true);
    assert.equal(calls[0].body.reviewMap, undefined);
    assert.equal(calls[1].body.review, undefined);
  } finally {
    await new Promise(resolve => server.close(resolve));
    approvals.write = originalWrite;
    jobs.getJob = originalGetJob;
    global.fetch = oldFetch;
    edits.getEdit = oldEdit;
    crawler.OUT_DIR = oldDir;
    listing.currentFor = oldCurrent;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Review 목록의 BU · 제품군 (2026-12-08): 서버가 lg.com 주소로 — 허브 목록 · Check 시작 화면과 같은 classifyUrl. 화면에 따로 분류표를 두지 않는다
test('Review groups come from classifyUrl on the lg.com address (bundle = first part)', () => {
  const { classifyUrl } = require('../bulk-catalog');
  const cases = [['https://www.lg.com/th/tvs/oled-tvs/x1/', 'MS', 'TV'], ['https://www.lg.com/th/speakers/soundbars/x2/', 'MS', 'Audio'], ['https://www.lg.com/th/monitors/gaming/x3/', 'IT', 'Monitor'],
    ['https://www.lg.com/th/washer-dryers/x4/', 'HS', 'Washer'], ['https://www.lg.com/th/dryers/heat-pump/x5/', 'HS', 'Dryer'], ['https://www.lg.com/th/refrigerators/side-by-side/x6/', 'HS', 'Fridge'],
    ['https://www.lg.com/th/microwaves/solo/x7/', 'HS', 'Cooking'], ['https://www.lg.com/th/air-conditioners/inverter/x8/', 'ES', 'AC'], ['https://www.lg.com/th/air-purifiers/puricare/x9/', 'ES', 'Purifier']];
  for (const [url, dv, grp] of cases) {
    const g = jobs._groupOf({ url }); assert.deepEqual([g.dv, g.grp], [dv, grp], url); assert.equal(g.path[0], dv === 'IT' ? 'MS' : dv, 'the LG.com hierarchy: IT is under MS');
    const c = classifyUrl(url); assert.deepEqual([c.dv, c.grp], [dv, grp], 'same rule as the hub list');
  }
  assert.deepEqual(jobs._groupOf({ bundle: [{ url: cases[4][0] }, { url: cases[0][0] }] }), { dv: 'HS', grp: 'Dryer', path: ['HS', 'Appliance', 'Washer & Dryer', 'Dryer'] });
  assert.deepEqual(jobs._groupOf({ slug: 'no-url' }), { dv: '', grp: 'Other' });
  // jobView: Check 작업의 행에만
  const j = { id: 'g1', status: 'running', channel: 'tiktok', check: {}, items: [{ row: 2, url: cases[0][0], status: 'queued' }, { row: 3, bundle: [{ url: cases[7][0] }], status: 'queued' }] };
  const v = jobs.jobView(j);
  assert.deepEqual(v.items.map((x) => [x.dv, x.grp]), [['MS', 'TV'], ['ES', 'AC']]);
  assert.equal(jobs.jobView({ ...j, check: null }).items[0].dv, undefined);
  const src = fs.readFileSync(path.join(__dirname, '..', 'bulk', 'bulk-check.js'), 'utf8');
  assert.doesNotMatch(src, /FAM_RULES/, 'the Review screen keeps no separate family table');
});
