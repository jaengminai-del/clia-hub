// 태국 벌크 업로드 한 바퀴 — Upload › Crawl › Review › Fix › Download 를 진짜 server.js 로 (화면 없이 API 만).
//   조각마다의 규칙은 다른 테스트가 본다. 여기서는 이어 붙였을 때 깨지는 것을 본다: 역할마다 할 수 있는 일, 결정마다 Activity 한 줄,
//   승인 전 받기 잠금, 엑셀에서 승인된 설명 칸만 바뀜, 재배포(서버 다시 시작) 뒤에도 그대로, 화면을 여는 것만으로 크롤 · AI 가 돌지 않음.
//   격리: tests/fixtures/qa-lab.cjs (LG.com · 크롤 · 그리기 · AI 는 합성, 바깥 연결은 막고 적는다). 화면으로 보는 것은 npm run verify:flow.
const test = require('node:test');
const assert = require('node:assert/strict');
const xlsx = require('../bulk-xlsx');
const fx = require('./fixtures/market-xlsx.cjs');
const { startLab } = require('./fixtures/qa-lab.cjs');

const DESC = 3;   // 합성 Shopee 파일의 설명 칸 (C)
const [OLED, QNED, FRIDGE, WASHER] = [6, 7, 8, 9];   // 엑셀 행. FRIDGE 는 CLIA 에 없어 크롤, WASHER 는 LG.com 404
const LIST = { legal: true, typo: true, usp: true, model: true };
const cells = async (buf) => {
  const wb = await xlsx.load(buf), out = new Map();
  for (const s of wb.sheets) for (const [r, cs] of s.rows) for (const [c, v] of cs) out.set(`${s.name}!${r}:${c}`, v);
  return out;
};
/** 값이 달라진 칸 이름 */
const changed = (a, b) => [...new Set([...a.keys(), ...b.keys()])].filter((k) => (a.get(k) || '') !== (b.get(k) || '')).sort();

test('Thailand bulk upload: upload, crawl, review, fix and download as one flow', { timeout: 180000 }, async (t) => {
  const lab = await startLab();
  t.after(() => lab.stop());
  const source = await fx.shopee({}, { names: 'th' });
  let up, id, job, sheet;
  const J = (p = '') => `/api/v1/bulk/jobs/${id}${p}`;
  const load = async (who = 'editor') => { const r = await lab.call(who, 'GET', J()); assert.equal(r.status, 200); return (job = r.body); };
  const settle = async () => {
    for (const until = Date.now() + 60000; ;) {
      await load();
      if (job.status === 'failed') assert.fail(job.error);
      if (job.status === 'ready' && job.items.every((x) => x.status === 'ok' || x.check === 'removed') && !(await lab.call('editor', 'GET', J('/fix'))).body.units.some((u) => u.state === 'fixing')) return job;
      assert.ok(Date.now() < until, 'job did not settle: ' + JSON.stringify(job.items.map((x) => [x.row, x.status, x.error])));
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const row = (n) => job.items.find((x) => x.row === n);
  const seen = (rows) => Object.fromEntries(rows.map((n) => [n, { hash: row(n).hash, contentDigest: row(n).contentDigest }]));
  const check = async (who, action, rows, more = {}) => {
    await load();
    return lab.call(who, 'POST', J('/check'), { action, rows, ...(action === 'ok' ? { reviewed: seen(rows) } : {}), ...more });
  };
  const events = async () => (await lab.call('editor', 'GET', `/api/v1/review-events?job=${id}&limit=500`)).body.events;
  const lastEvent = async () => (await events())[0];
  const file = (who, q = '') => lab.call(who, 'GET', J('/file') + q);
  const costly = () => lab.calls().filter((x) => ['crawl', 'summary', 'slices'].includes(x.kind)).length;

  await t.test('upload: only people who make content can upload; the file is matched to Thailand', async () => {
    const url = '/api/v1/bulk/upload?country=th&check=1&name=mass_update_basic_info_th.xlsx';
    for (const [who, status] of [[null, 401], ['viewer', 403], ['manager', 403], ['uk', 403]]) assert.equal((await lab.call(who, 'POST', url, source)).status, status, String(who));
    const r = await lab.call('editor', 'POST', url, source);
    assert.equal(r.status, 200); up = r.body; sheet = up.sheet;
    assert.equal(up.cols.desc, DESC);
    assert.deepEqual(up.rows.map((x) => x.row), [6, 7, 8, 9, 10, 11], 'every product row in the file is listed');
  });

  await t.test('crawl: a product CLIA does not have is crawled once; a product LG.com no longer has is left out', async () => {
    const body = { id: up.id, channel: 'shopee', sheet, descCol: DESC, country: 'th', lang: 'en', check: {}, items: up.rows.map((x) => ({ row: x.row })) };
    for (const [who, status] of [['viewer', 403], ['manager', 403], ['uk', 403]]) assert.equal((await lab.call(who, 'POST', '/api/v1/bulk/build', body)).status, status, who);
    const r = await lab.call('editor', 'POST', '/api/v1/bulk/build', body);
    assert.equal(r.status, 200, JSON.stringify(r.body)); id = r.body.id;
    await settle();
    assert.deepEqual(job.items.map((x) => x.row), [OLED, QNED, FRIDGE]);
    assert.ok(!job.items.some((x) => x.row === WASHER));
    const crawls = lab.calls('crawl');
    assert.equal(crawls.length, 1, 'only the unknown product is crawled, and only once');
    assert.match(JSON.stringify(crawls[0]), /gc-x257cses/i);
    assert.deepEqual((await events()).map((e) => e.action), ['upload']);
    assert.equal((await lab.call('uk', 'GET', J())).status, 403, 'another country cannot open the job');
  });

  await t.test('review: opening the screens starts no crawl, drawing or AI call', async () => {
    const before = costly();
    for (const who of ['viewer', 'manager', 'editor']) {
      for (const p of ['/bulk/', '/review/', '/archive/', J(), J('/fix'), `/api/v1/review-events?job=${id}`, '/api/v1/products?country=th', '/api/v1/bulk/jobs?country=th&channel=shopee']) {
        assert.equal((await lab.call(who, 'GET', p)).status, 200, `${who} ${p}`);
      }
    }
    assert.equal(costly(), before);
  });

  await t.test('download is locked until products are approved, and always closed to viewers', async () => {
    for (const q of ['', '?confirm=1', '?approved=1']) {
      const r = await file('editor', q);
      assert.equal(r.status, 409, q); assert.ok(r.body.code, q);
    }
    for (const who of ['viewer', 'uk']) assert.equal((await file(who)).status, 403, who);
    assert.equal((await file(null)).status, 401);
    assert.ok(!(await events()).some((e) => e.action === 'download'), 'a refused download is not logged as one');
  });

  await t.test('review: who can decide, and every decision and undo is one line in Activity', async () => {
    for (const [who, status, code] of [[null, 401, 'login_required'], ['viewer', 403, 'forbidden'], ['editor', 403, 'forbidden'], ['uk', 403, 'corp_forbidden']]) {
      const r = await check(who, 'ok', [OLED]);
      assert.deepEqual([r.status, r.body.code], [status, code], String(who));
    }
    const n = (await events()).length;
    assert.equal((await check('approver', 'ok', [OLED], { reviewed: { [OLED]: { hash: 'old', contentDigest: 'old' } } })).body.code, 'review_changed', 'approving a version nobody saw is refused');
    assert.equal((await events()).length, n);

    const steps = [
      ['approver', 'ok', OLED, 'approve', 'ok'], ['manager', 'undo', OLED, 'restore', null], ['manager', 'ok', OLED, 'approve', 'ok'],
      ['manager', 'remove', FRIDGE, 'remove', 'removed'], ['manager', 'undo', FRIDGE, 'restore', null],
      ['manager', 'changes', QNED, 'request_changes', 'changes'],
    ];
    for (const [i, [who, action, r, logged, state]] of steps.entries()) {
      const res = await check(who, action, [r], action === 'changes' ? { comment: 'Wrong panel name' } : {});
      assert.equal(res.status, 200, `${who} ${action}: ${JSON.stringify(res.body)}`);
      await load();
      assert.equal(row(r).check || null, state, `${action} ${r}`);
      const all = await events(), e = all[0];
      assert.equal(all.length, n + i + 1, `${action}: exactly one line`);
      assert.deepEqual([e.action, e.rows, e.by], [logged, [r], who === 'approver' ? 'Anan Approver' : 'Somchai Manager']);
    }
    assert.equal((await lastEvent()).comment, 'Wrong panel name');
    const again = await check('manager', 'undo', [FRIDGE]);
    assert.deepEqual([again.status, again.body.code], [409, 'not_decided'], 'nothing left to undo');
  });

  await t.test('download of approved products only: the other rows keep the uploaded text', async () => {
    assert.equal((await file('editor')).status, 409, 'the full file stays locked');
    const r = await file('editor', '?confirm=1');
    assert.equal(r.status, 200);
    assert.deepEqual(changed(await cells(source), await cells(r.buf)).map((k) => k.split('!')[1]), [`${OLED}:${DESC}`]);
    const e = await lastEvent();
    assert.deepEqual([e.action, e.by, e.n, e.left], ['download', 'Mina Editor', 1, 2]);
  });

  await t.test('fix: the editor saves a change, it is prepared again and waits for a new approval', async () => {
    assert.equal((await lab.call('viewer', 'GET', J(`/fix/pdp?row=${QNED}`))).status, 200, 'a viewer may look (auth/roles.js bulk.view), not save');
    const pdp = await lab.call('editor', 'GET', J(`/fix/pdp?row=${QNED}`));
    assert.equal(pdp.status, 200);
    const html = pdp.body.html.replace('Feature one', 'QA corrected feature');
    assert.notEqual(html, pdp.body.html);
    for (const who of ['viewer', 'uk']) assert.equal((await lab.call(who, 'POST', J('/fix/save'), { row: QNED, html })).status, 403, who);
    assert.equal((await lab.call('editor', 'POST', J('/fix/save'), { row: OLED, html })).body.code, 'approved', 'an approved product cannot be edited');
    const old = row(QNED).contentDigest;
    assert.equal((await lab.call('editor', 'POST', J('/fix/save'), { row: QNED, html })).status, 200);
    await settle();
    const unit = (await lab.call('editor', 'GET', J('/fix'))).body.units.find((u) => u.row === QNED);
    assert.deepEqual([unit.state, unit.change.fixedBy], ['fixed', 'Mina Editor']);
    assert.notEqual(row(QNED).contentDigest, old, 'the edited page is what goes into the file');
    assert.deepEqual([(await lastEvent()).action, (await lastEvent()).by], ['fixed', 'Mina Editor']);
    assert.equal((await file('editor')).status, 409, 'fixed is not approved');
    assert.equal(lab.calls('crawl').length, 1, 'fixing does not crawl LG.com again');
  });

  await t.test('a restart keeps the job, the decisions, the fix and the activity log', async () => {
    await load();
    const pick = (j) => j.items.map((x) => [x.row, x.status, x.check || null, x.checkedBy || '', x.contentDigest]);
    const items = pick(job), log = await events(), before = costly();
    await lab.restart('SIGKILL');
    await load();
    assert.equal(job.status, 'ready');
    assert.deepEqual(pick(job), items);
    assert.deepEqual(await events(), log);
    assert.equal(costly(), before, 'nothing is made twice');
  });

  await t.test('final download: approved descriptions change, nothing else does, and it survives a restart', async () => {
    assert.equal((await check('manager', 'ok', [QNED])).status, 200);
    assert.equal((await check('manager', 'remove', [FRIDGE])).status, 200);
    await load();
    const count = (s) => job.items.filter((x) => (x.check || 'pending') === s).length;
    assert.deepEqual([count('ok'), count('removed'), count('changes'), count('pending')], [2, 1, 0, 0]);
    assert.equal((await lab.call('viewer', 'POST', J('/final-check'), { checklist: LIST })).status, 403);
    assert.equal((await lab.call('manager', 'POST', J('/final-check'), { checklist: { ...LIST, legal: false } })).body.code, 'checklist_incomplete');
    assert.equal((await lab.call('manager', 'POST', J('/final-check'), { checklist: LIST })).status, 200);
    const r = await file('editor');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const now = await cells(r.buf), was = await cells(source);
    assert.deepEqual(changed(was, now).map((k) => k.split('!')[1]), [OLED, QNED].map((n) => `${n}:${DESC}`), 'IDs, names, SKUs, the removed row, the 404 row and other sheets are untouched');
    for (const n of [OLED, QNED]) assert.match(now.get(`Template!${n}:${DESC}`), /slice-\d+\.jpg/, 'the approved cell has the PDP images');
    await lab.restart('SIGKILL');
    const again = await file('editor');
    assert.equal(again.status, 200);
    assert.deepEqual(await cells(again.buf), now, 'the same file after a restart');
    assert.equal((await events()).filter((e) => e.action === 'download').length, 3);
  });

  await t.test('nothing left the machine except the archive copy of marketplace images, which is blocked here', () => {
    const outside = [...new Set(lab.calls('outside').map((x) => x.host))];
    assert.deepEqual(outside.filter((h) => h !== 'cf.shopee.co.th'), []);
  });
});
