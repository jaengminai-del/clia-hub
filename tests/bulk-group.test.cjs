// 통합 벌크 업로드 (2026-12-23, bulk-group.js) — 마켓플레이스 엑셀 여러 개를 한 묶음으로. 합성 작업만 (운영 데이터 없음)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const JSZip = require('jszip');
const express = require('express');
process.env.REVIEW_PREWARM = '0'; process.env.REVIEW_UPGRADE_CONC = '0';
const jobs = require('../bulk-jobs');
const group = require('../bulk-group');
const crawler = require('../crawler-routes');
const store = require('../crawl-store');
const share = require('../bulk-share');
const xlsx = require('../bulk-xlsx');
const reviewLog = require('../review-log');
const mailer = require('../mail-send');

const sheet = 'xl/worksheets/sheet1.xml';
const sha = (t) => createHash('sha256').update(t).digest('hex');
const L = 1000000;
const CL = Object.fromEntries(require('../bulk/review-checklist').ITEMS.map((k) => [k, true]));
const text = (ch, words, model) => (ch === 'shopee' ? `${words}\nhttps://x.test/${model}/1.jpg\nhttps://x.test/${model}/2.jpg` : `<p>${words.replace(/\n/g, '</p><p>')}</p>\n<img src="https://x.test/${model}/1.jpg"><img src="https://x.test/${model}/2.jpg">`);

// rows: [model, { img, words, ...it }] — 같은 model 은 어느 마켓플레이스에서나 같은 제품
async function seed(t, ch, rows, extra = {}) {
  const id = randomBytes(8).toString('hex');
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Test" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file(sheet, '<worksheet><sheetData>' + rows.map(([m], i) => `<row r="${i + 2}"><c r="A${i + 2}" t="inlineStr"><is><t>${m} old</t></is></c></row>`).join('') + '</sheetData></worksheet>');
  await jobs.saveUpload(id, await zip.generateAsync({ type: 'nodebuffer' }), {});
  const j = { id, upload: id, status: 'ready', channel: ch, country: 'th', sheet, descCol: 1, check: { skipModels: 1 }, items: [], outName: `${ch}-file-clia-${ch}.xlsx`, at: Date.now(), base: 'https://example.test', ...extra };
  const texts = new Map();
  rows.forEach(([m, o = {}], i) => {
    const { img = m, words = `${m} words\nsecond line`, ...it } = o, row = i + 2, tx = text(ch, words, m);
    texts.set(row, tx);
    j.items.push({ row, slug: `www-lg-com-th-${m}`, model: m.toUpperCase(), url: `https://www.lg.com/th/tvs/oled/${m}/`, status: 'ok', unified: true, hash: sha(img).slice(0, 20), contentDigest: sha(tx), ai: [], imgs: ['/a.jpg'], images: 2, allImages: 2, ...it });
  });
  fs.writeFileSync(path.join(jobs.DIR, id, `texts-${id}.json`), JSON.stringify(Object.fromEntries(texts)));
  await jobs._writeResult(j, texts);
  fs.mkdirSync(path.join(jobs.DIR, 'jobs'), { recursive: true });
  fs.writeFileSync(path.join(jobs.DIR, 'jobs', `${id}.json`), JSON.stringify(j));
  t.after(() => {
    fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true });
    fs.rmSync(path.join(jobs.DIR, 'jobs', `${id}.json`), { force: true });
    fs.rmSync(path.join(jobs.DIR, 'events', `${id}.jsonl`), { force: true });
  });
  return id;
}
async function setup(t, parts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-group-')), old = crawler.OUT_DIR;
  crawler.OUT_DIR = dir;
  process.env.APPROVAL_GATE = '0';
  t.after(() => { crawler.OUT_DIR = old; fs.rmSync(dir, { recursive: true, force: true }); jobs.forgetStale(); });
  t.mock.method(store, 'putBuffer', async () => {}); t.mock.method(store, 'getBuffer', async () => null); t.mock.method(store, 'pushPaths', async () => 0);
  const ids = {};
  for (const [ch, rows, extra] of parts) {
    for (const [m] of rows) { const d = path.join(dir, `www-lg-com-th-${m}`); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'mirror.json'), '{"sections": []}'); }
    ids[ch] = await seed(t, ch, rows, extra);
  }
  const app = express(); app.use(express.json());
  app.use(require('../bulk-routes').router); app.use(share.router); app.use(reviewLog.router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (p, body, method) => { const r = await fetch(base + p, body || method ? { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) } : {}); return { s: r.status, b: await r.json().catch(() => null) }; };
  const made = await api('/api/v1/bulk/groups', { country: 'th', jobs: ids });
  if (made.b && made.b.id) t.after(() => { fs.rmSync(path.join(jobs.DIR, 'groups', `${made.b.id}.json`), { force: true }); fs.rmSync(path.join(jobs.DIR, 'events', `${made.b.id}.jsonl`), { force: true }); });
  return { ids, base, api, made, gid: made.b && made.b.id, job: `/api/v1/bulk/jobs/${made.b && made.b.id}` };
}
const seenOf = (v, rows) => Object.fromEntries(v.items.filter((x) => rows.includes(x.row)).map((x) => [x.row, { hash: x.hash, contentDigest: x.contentDigest }]));
const ok = (v, rows, more = {}) => ({ rows, action: 'ok', by: 'Kim', override: true, reviewed: seenOf(v, rows), ...more });
const checks = (v) => Object.fromEntries(v.items.map((x) => [x.row, x.check || null]));
const cut = { images: 12, allImages: 20, ai: [{ k: 'n12', ok: true, all: 20, used: 12 }] };
const blocked = { ai: [{ k: 'preview', ok: false, blocked: true }] };   // 스펙 차이는 더 이상 막지 않는다 (2026-12-29) — 그림이 준비되지 않은 것

test('one group: shared products are one, content that differs and cut images are marked', async (t) => {
  const { made } = await setup(t, [
    ['shopee', [['same'], ['cutone', cut], ['imgdiff', { img: 'A' }], ['txtdiff', { words: 'one' }], ['onlys']]],
    ['lazada', [['imgdiff', { img: 'B' }], ['same'], ['cutone'], ['txtdiff', { words: 'two' }], ['onlyl']]]]);
  assert.equal(made.s, 200);
  const v = made.b, by = (ch, m) => v.items.find((x) => x.channel === ch && x.model === m.toUpperCase());
  assert.equal(v.group, true); assert.deepEqual(v.channels, ['shopee', 'lazada']);
  assert.equal(v.total, 10); assert.equal(v.products, 6); assert.equal(v.status, 'ready');
  assert.equal(by('lazada', 'same').row, L + 3); assert.equal(by('lazada', 'same').srcRow, 3);
  assert.ok(!by('shopee', 'same').diff, 'plain text and HTML with the same words are the same content');
  for (const m of ['imgdiff', 'txtdiff']) for (const c of ['shopee', 'lazada']) assert.equal(by(c, m).diff, true, m);
  assert.equal(by('shopee', 'cutone').cut, true); assert.ok(!by('lazada', 'cutone').cut); assert.ok(!by('shopee', 'cutone').diff);
  assert.equal(v.check.dl.bus.find((x) => x.bu === 'MS').n, 6);
  assert.equal(v.parts.lazada.products, 5); assert.equal(v.parts.lazada.fileName, 'lazada-file.xlsx');
});

test('one approval covers both files; each file is downloaded on its own with its own text', async (t) => {
  const { made, api, job, base, ids } = await setup(t, [['shopee', [['same']]], ['lazada', [['same'], ['more']]]]);
  let r = await api(`${job}/check`, ok(made.b, [2, L + 2]));
  assert.equal(r.s, 200); assert.deepEqual(checks(r.b), { 2: 'ok', [L + 2]: 'ok', [L + 3]: null });
  assert.equal(r.b.parts.shopee.ready, true); assert.equal(r.b.parts.lazada.ready, false);
  assert.equal((await api(`${job}/file`)).s, 400, 'a group has no single file');
  assert.equal((await api(`${job}/file?channel=lazada`)).s, 409, 'still locked: one product left');
  const f = await fetch(`${base}${job}/file?channel=shopee`); assert.equal(f.status, 200);
  const cell = (await xlsx.load(Buffer.from(await f.arrayBuffer()))).sheets[0].rows.get(2).get(1);
  assert.match(cell, /^same words\nsecond line\nhttps/);
  assert.equal((await api(`${job}/cell?row=${L + 2}`)).s, 409);
  r = await api(`${job}/check`, ok(r.b, [L + 3])); assert.equal(r.b.parts.lazada.ready, true);
  const c = await api(`${job}/cell?row=${L + 2}`); assert.equal(c.b.row, L + 2); assert.match(c.b.text, /^<p>same words<\/p>/);
  assert.equal((await jobs.getJob(ids.lazada)).items[0].checkedBy, 'Kim');
  // 그 작업 하나만 열어도 같은 상태
  assert.equal((await api(`/api/v1/bulk/jobs/${ids.shopee}`)).b.items[0].check, 'ok');
});

test('approving many at once skips cut products and products that differ until they are opened', async (t) => {
  const { made, api, job } = await setup(t, [
    ['shopee', [['same'], ['cutone', cut], ['imgdiff', { img: 'A' }]]], ['lazada', [['same'], ['cutone'], ['imgdiff', { img: 'B' }]]]]);
  const all = [2, 3, 4, L + 2, L + 3, L + 4];
  let r = await api(`${job}/check`, ok(made.b, all));
  assert.equal(r.s, 200); assert.deepEqual(r.b.skipped.sort(), [3, 4, L + 3, L + 4].sort());
  assert.deepEqual(checks(r.b), { 2: 'ok', 3: null, 4: null, [L + 2]: 'ok', [L + 3]: null, [L + 4]: null });
  r = await api(`${job}/check`, ok(r.b, [3, 4, L + 3, L + 4], { opened: [4] }));   // 한쪽만 열어 봄
  assert.equal(r.s, 409); assert.equal(r.b.code, 'open_first');
  const v = (await api(job)).b;
  r = await api(`${job}/check`, ok(v, [3, 4, L + 3, L + 4], { opened: [4, L + 4] }));
  assert.equal(r.s, 200); assert.deepEqual(checks(r.b), { 2: 'ok', 3: null, 4: 'ok', [L + 2]: 'ok', [L + 3]: null, [L + 4]: 'ok' });
  r = await api(`${job}/check`, ok(r.b, [3, L + 3]));   // 하나씩은 그대로 된다
  assert.equal(r.s, 200); assert.equal(r.b.check.dl.left, 0);
});

test('a product blocked in one marketplace does not hold the other', async (t) => {
  const { made, api, job } = await setup(t, [['shopee', [['spec', blocked]]], ['lazada', [['spec']]]]);
  const r = await api(`${job}/check`, ok(made.b, [2, L + 2]));
  assert.equal(r.s, 200); assert.deepEqual(checks(r.b), { 2: null, [L + 2]: 'ok' });
  assert.equal(r.b.partial.length, 1); assert.equal(r.b.partial[0].channel, 'shopee');
  assert.equal(r.b.parts.lazada.ready, true); assert.equal(r.b.parts.shopee.ready, false);
});

test('request changes, fix list and undo work per marketplace', async (t) => {
  const { made, api, job } = await setup(t, [['shopee', [['same'], ['imgdiff', { img: 'A' }]]], ['lazada', [['same'], ['imgdiff', { img: 'B' }]]]]);
  let r = await api(`${job}/check`, { rows: [2, L + 2, L + 3], action: 'changes', by: 'Kim', comment: 'fix it' });
  assert.equal(r.s, 200);
  const f = (await api(`${job}/fix`)).b.units;
  assert.equal(f.length, 2);
  assert.deepEqual(f[0].rows, [2, L + 2], 'same content: fixed once for both'); assert.deepEqual(f[0].channels, ['shopee', 'lazada']);
  assert.equal(f[1].row, L + 3); assert.match(f[1].model, /Lazada$/);
  r = await api(`${job}/check`, { rows: [3, L + 3], action: 'undo', by: 'Kim' });   // 정하지 않은 행이 섞여도
  assert.equal(r.s, 200); assert.equal(checks(r.b)[L + 3], null); assert.equal(checks(r.b)[L + 2], 'changes');
  assert.equal(made.b.items.length, 4);
});

test('a product whose description was fixed on one marketplace is fixed on its own (the other text is not overwritten)', async (t) => {
  const { api, job, ids } = await setup(t, [['shopee', [['same']]], ['lazada', [['same', { descEdit: { text: 'Lazada words', by: 'Mina', at: 1 } }]]]]);
  await api(`${job}/check`, { rows: [2, L + 2], action: 'changes', by: 'Kim', comment: 'fix it' });
  assert.deepEqual((await api(`${job}/fix`)).b.units.map((u) => u.rows), [[2], [L + 2]]);
  assert.equal((await api(`${job}/fix/save`, { row: 2, desc: 'Shopee words' })).s, 200);
  const it = (await jobs.getJob(ids.lazada)).items[0];
  assert.equal(it.descEdit.text, 'Lazada words'); assert.equal(it.fixing, undefined);
  assert.equal((await jobs.getJob(ids.shopee)).items[0].descEdit.text, 'Shopee words');
  for (let i = 0; i < 200 && (await jobs.getJob(ids.shopee)).items[0].fixing; i++) await new Promise((r) => setTimeout(r, 25));
});

test('a Fix save with nothing changed leaves both marketplaces change-requested (#408)', async (t) => {
  const { api, job, ids } = await setup(t, [['shopee', [['same']]], ['lazada', [['same']]]]);
  await api(`${job}/check`, { rows: [2, L + 2], action: 'changes', by: 'Kim', comment: 'fix it' });
  assert.deepEqual((await api(`${job}/fix`)).b.units.map((u) => u.rows), [[2, L + 2]], 'one product for both');
  const desc = 'same words\nsecond line';   // Shopee 칸의 글. Lazada 칸에서 읽은 글과는 빈 줄이 다르다
  for (const body of [{ row: 2 }, { row: 2, desc: desc + ' ' }]) {
    assert.equal((await api(`${job}/fix/save`, body)).s, 200);
    for (const ch of ['shopee', 'lazada']) {
      const it = (await jobs.getJob(ids[ch])).items[0];
      assert.equal(it.fixing, undefined, ch); assert.equal(it.descEdit, undefined, ch); assert.equal(it.change.fixedAt, undefined, ch);
    }
  }
});

test('a real text fix also makes the other marketplace Fixed when its text was already right (#408)', async (t) => {
  const { api, job, ids } = await setup(t, [['shopee', [['same', { words: 'wrong words\nsecond line' }]]], ['lazada', [['same', { words: 'right words\nsecond line' }]]]]);
  const real = global.fetch; t.after(() => { global.fetch = real; });
  global.fetch = async (u, o) => (new URL(String(u)).pathname === '/api/v1/slice-html' ? Response.json({ html: 'https://x.test/n/1.jpg', hash: 'n1', count: 1, urls: ['https://x.test/n/1.jpg'], images_loaded: '0/0', sections: {}, specTables: [] })
    : /^\/api\/(ebay-generate|pcg-vision)$/.test(new URL(String(u)).pathname) ? Response.json({ html: '<div class="lg-container"><section>g</section></div>', sections: [] }) : real(u, o));
  await api(`${job}/check`, { rows: [2, L + 2], action: 'changes', by: 'Kim', comment: 'fix it' });
  assert.deepEqual((await api(`${job}/fix`)).b.units.map((u) => u.rows), [[2, L + 2]], 'one line for both');
  assert.equal((await api(`${job}/fix/save`, { row: 2, desc: 'right words\n\nsecond line' })).s, 200);
  for (const ch of ['shopee', 'lazada']) {
    const it = async () => (await jobs.getJob(ids[ch])).items[0];
    for (let i = 0; i < 200 && (await it()).fixing; i++) await new Promise((r) => setTimeout(r, 25));
    assert.ok((await it()).change.fixedAt > 0, `${ch}: ${JSON.stringify((await it()).fixErr)}`);
  }
});

// 정리된 PDP 를 확인만 하고 Save (#411): 한 줄로 본 것이라 첫 마켓플레이스의 판단이 다른 쪽에도 그대로 간다
for (const [what, listing] of [['cannot be compared', () => Response.json({ error: 'busy' }, { status: 503 })], ['has the same line in its listing copy', () => Response.json({ html: '<p>Twice</p><h2>Twice</h2>' })]]) {
  test(`saving a PDP CLIA cleaned up makes both marketplaces Fixed when the other one ${what} (#408)`, async (t) => {
    const { api, job, ids } = await setup(t, [['shopee', [['same']]], ['lazada', [['same']]]]);
    const d = path.join(crawler.OUT_DIR, crawler.slugify('https://www.lg.com/th/tvs/oled/same/')); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'mirror.json'), '{"sections": []}');
    store.getBuffer.mock.mockImplementation(async (k) => (/doc\.json$/.test(k) ? Buffer.from(JSON.stringify({ html: '<h2>Twice</h2><h2>Twice</h2>' })) : null));
    const real = global.fetch; t.after(() => { global.fetch = real; });
    let drawn = 0;
    global.fetch = async (u, o) => {
      const p = new URL(String(u)).pathname;
      if (p === '/api/v1/slice-html') { drawn++; return Response.json({ html: 'https://x.test/n/1.jpg', hash: 'n1', count: 1, urls: ['https://x.test/n/1.jpg'], images_loaded: '0/0', sections: {}, specTables: [] }); }
      if (p === '/api/pcg-vision') return Response.json({ sections: [] });
      if (p === '/api/ebay-generate') return JSON.parse(o.body).listing && !drawn ? listing() : Response.json({ html: '<h2>Twice</h2>' });
      return real(u, o);
    };
    await api(`${job}/check`, { rows: [2, L + 2], action: 'changes', by: 'Kim', comment: 'fix it' });
    assert.deepEqual((await api(`${job}/fix`)).b.units.map((u) => u.rows), [[2, L + 2]], 'one line for both');
    assert.equal((await api(`${job}/fix/save`, { row: 2 })).s, 200);
    for (const ch of ['shopee', 'lazada']) {
      const it = async () => (await jobs.getJob(ids[ch])).items[0];
      for (let i = 0; i < 200 && (await it()).fixing; i++) await new Promise((r) => setTimeout(r, 25));
      assert.ok((await it()).change.fixedAt > 0, `${ch}: ${JSON.stringify((await it()).fixErr)}`);
    }
  });
}

test('nothing changed on the marketplace that was opened: the other one is not made Fixed by its own clean-up (#408)', async (t) => {
  const { api, job, ids } = await setup(t, [['shopee', [['same']]], ['lazada', [['same']]]]);
  const d = path.join(crawler.OUT_DIR, crawler.slugify('https://www.lg.com/th/tvs/oled/same/')); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'mirror.json'), '{"sections": []}');
  fs.writeFileSync(path.join(d, 'edit-shopee.html'), '<h2>Edited</h2>');   // 편집본이 있으면 자동 정리는 없다 — Lazada 에만 정리할 제목이 남는다
  store.getBuffer.mock.mockImplementation(async (k) => (/doc\.json$/.test(k) ? Buffer.from(JSON.stringify({ html: '<h2>Twice</h2><h2>Twice</h2>' })) : null));
  const real = global.fetch; t.after(() => { global.fetch = real; });
  let made = 0;
  global.fetch = async (u, o) => (new URL(String(u)).pathname === '/api/ebay-generate' ? (made++, Response.json({ html: '<h2>Twice</h2>' })) : real(u, o));
  await api(`${job}/check`, { rows: [2, L + 2], action: 'changes', by: 'Kim', comment: 'fix it' });
  assert.equal((await api(`${job}/fix/save`, { row: 2, desc: 'same words\nsecond line ' })).s, 200);
  for (const ch of ['shopee', 'lazada']) {
    const it = (await jobs.getJob(ids[ch])).items[0];
    assert.equal(it.fixing, undefined, ch); assert.equal(it.change.fixedAt, undefined, ch);
  }
  assert.equal(made, 1, 'the PDP is made once to compare, not once per marketplace');
});

test('activity joins one decision made for two files; one product filters to its own file', async (t) => {
  const { made, api, job, gid } = await setup(t, [['shopee', [['same']]], ['lazada', [['same']]]]);
  await api(`${job}/check`, ok(made.b, [2, L + 2]));
  await new Promise((r) => setTimeout(r, 80));
  const ev = (await api(`/api/v1/review-events?job=${gid}`)).b.events.filter((x) => x.action === 'approve');
  assert.equal(ev.length, 1); assert.deepEqual(ev[0].channels.sort(), ['lazada', 'shopee']); assert.deepEqual(ev[0].rows.sort(), [2, L + 2].sort());
  const one = (await api(`/api/v1/review-events?job=${gid}&row=${L + 2}`)).b.events;
  assert.ok(one.length && one.every((x) => x.channel === 'lazada'));
});

test('the share link opens the whole group without job ids', async (t) => {
  const { made, api, job, ids, gid } = await setup(t, [['shopee', [['same']]], ['lazada', [['same']]]]);
  const s = await api(`${job}/share`, { by: 'Kim' }); assert.equal(s.s, 200);
  const p = '/api/v1/share/' + s.b.url.split('/').pop();
  const v = (await api(p)).b; assert.equal(v.items.length, 2); assert.equal(v.group, true);
  const raw = JSON.stringify(v); for (const id of [ids.shopee, ids.lazada, gid]) assert.ok(!raw.includes(id));
  const r = await api(`${p}/check`, ok(v, [2, L + 2])); assert.equal(r.s, 200); assert.equal(checks(r.b)[L + 2], 'ok');
  assert.equal(Object.keys((await api(`${p}/texts`)).b.rows).length, 2);
  assert.match((await api(`${p}/asis?row=${L + 2}`)).b.text, /same old/);
  await api(`${job}/share`, null, 'DELETE'); assert.equal((await api(p)).s, 410);
  assert.ok(made.b.id);
});

test('BU checklist covers every file whose BU is finished', async (t) => {
  const { made, api, job, ids } = await setup(t, [['shopee', [['same']]], ['lazada', [['same'], ['more']]]]);
  let r = await api(`${job}/check`, ok(made.b, [2, L + 2]));
  r = await api(`${job}/final-check`, { checklist: CL, bu: 'MS', by: 'Kim' }); assert.equal(r.s, 200);
  assert.ok((await jobs.getJob(ids.shopee)).buChecks.MS); assert.ok(!(await jobs.getJob(ids.lazada)).buChecks);
  assert.equal(r.b.check.dl.bus[0].checked, false, 'not all marketplaces yet');
  const v = (await api(job)).b; await api(`${job}/check`, ok(v, [L + 3]));
  r = await api(`${job}/final-check`, { checklist: CL, bu: 'MS', by: 'Kim' });
  assert.equal(r.b.check.dl.bus[0].checked, true); assert.ok(r.b.check.buChecks.MS);
});

test('wrong files are refused; a third marketplace can be added later', async (t) => {
  const { api, job, ids, gid } = await setup(t, [['shopee', [['same']]], ['lazada', [['same']]]]);
  assert.equal((await api('/api/v1/bulk/groups', { country: 'th', jobs: { shopee: ids.shopee } })).b.code, 'in_group');
  const tk = await seed(t, 'tiktok', [['same'], ['tk']]);
  assert.equal((await api('/api/v1/bulk/groups', { country: 'sg', jobs: { tiktok: tk } })).b.code, 'wrong_part');
  assert.equal((await api(`${job}/parts`, { channel: 'lazada', job: tk })).b.code, 'has_part');
  const r = await api(`${job}/parts`, { channel: 'tiktok', job: tk });
  assert.equal(r.s, 200); assert.deepEqual(r.b.channels, ['shopee', 'lazada', 'tiktok']); assert.equal(r.b.products, 2);
  const list = (await api('/api/v1/bulk/jobs?country=th&channel=all')).b.jobs.find((x) => x.id === gid);
  assert.deepEqual(list.channels, ['shopee', 'lazada', 'tiktok']); assert.equal(list.state, 'review');
  // 서버가 다시 켜져도 (메모리를 비우고 파일에서)
  jobs.forgetStale();
  assert.equal((await api(job)).b.products, 2);
});

test('waiting for a change wakes when any file changes; one mail when all are done', async (t) => {
  const { api, job, ids, gid } = await setup(t, [['shopee', [['same']]], ['lazada', [['same']], { status: 'running' }]]);
  const sent = []; t.mock.method(mailer, 'ready', () => true); t.mock.method(mailer, 'sendMail', async (m) => { sent.push(m); return { id: '1' }; });
  const g = await jobs.getJob(gid), lz = await jobs.getJob(ids.lazada);
  assert.equal((await api(job)).b.status, 'running');
  await jobs.setNotify(g, 'a@example.test', 'en'); assert.equal(sent.length, 0);
  const v = (await api(job)).b.v, t0 = Date.now();
  const w = api(`${job}?wait=1&v=${v}`); setTimeout(() => { lz.status = 'ready'; jobs._touch(lz); }, 150);
  const r = await w; assert.ok(Date.now() - t0 < 5000); assert.equal(r.b.status, 'ready'); assert.notEqual(r.b.v, v);
  await group.childDone(lz); await group.childDone(lz);
  assert.equal(sent.length, 1); assert.ok(sent[0].html.includes(gid));
});
