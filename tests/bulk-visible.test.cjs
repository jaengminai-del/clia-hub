// 벌크 Check 기준 = lg.com 화면에 보이는 것 누락 0개 (2026-12-23)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-visible-'));
process.env.FULLSHOT_DIR_TEST = path.join(tmp, 'shots');
fs.mkdirSync(process.env.FULLSHOT_DIR_TEST);
const jobs = require('../bulk-jobs'), crawler = require('../crawler-routes'), V = require('../bulk-visible'), kinds = require('../production/kinds');
crawler.OUT_DIR = path.join(tmp, 'out');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const now = () => Date.now() / 1000;
const C = (over) => ({ urls: ['1'], allImages: 1, loaded: '1/1', broken: [], summaryErr: '', sections: {}, specTables: [], ...over });
let n = 0;
function product({ texts = [], images = [], never = null, crawled = now() - 60, shotAt = Date.now(), sections = [], html = '', cc = 'th' } = {}) {
  const url = `https://www.lg.com/${cc}/laundry/washers/vis${++n}/`, slug = crawler.slugify(url), dir = path.join(crawler.OUT_DIR, slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'mirror.json'), JSON.stringify({ product_title: 'LG', sections }));
  fs.writeFileSync(path.join(dir, 'source.json'), JSON.stringify({ url, crawled_at: crawled }));
  fs.writeFileSync(path.join(dir, 'qa_report.json'), JSON.stringify({ coverage: { source_ownership: 2, source_specs: [], missing_texts: texts, missing_images: images } }));
  if (html) fs.writeFileSync(path.join(dir, 'pc.html'), html);
  if (never) {
    const k = path.join(process.env.FULLSHOT_DIR_TEST, V.keyOf(url));
    fs.writeFileSync(`${k}.boxes.json`, JSON.stringify({ items: [], never }));
    fs.writeFileSync(`${k}.json`, JSON.stringify({ url, at: shotAt, via: 'direct' }));
  }
  return { slug, url, model: 'VIS' };
}
const check = (it, c, channel = 'shopee') => Object.fromEntries(jobs.aiChecks({ channel }, it, C(c)).map((x) => [x.k, x]));
const T = (text, over) => ({ component_id: 'ST0003', text, ...over });

test('one missing line fails, card-only lines count too, nothing missing passes', () => {
  assert.equal(check(product()).txt.ok, true);
  assert.equal(check(product({ texts: [T('Turbo wash')] })).txt.ok, false);
  const card = check(product({ texts: [T('Why LG AI TV?', { only_in_cards: true })] })).txt;
  assert.equal(card.n, 1);
  assert.deepEqual(card.issues[0].lines, ['Why LG AI TV?']);
  assert.equal(check(product({ texts: [T('ข้อมูลจำเพาะพื้นฐาน', { component_id: 'PD0008' })] })).txt.ok, true);   // 스펙 표 제목
});

test('only content that no screen shows is left out', () => {
  const texts = [T('Hidden  line™'), T('Shown line')], images = [{ component_id: 'ST0003', image: 'https://www.lg.com/a/hidden.jpg?w=800' }];
  const never = { texts: ['Hidden line'], imgs: ['https://www.lg.com/a/hidden.jpg'] };
  const r = check(product({ texts, images, never }));
  assert.deepEqual(r.txt.issues.flatMap((x) => x.lines), ['Shown line']);
  assert.equal(r.img.ok, true);
  const none = check(product({ texts, images }));                    // 캡처 기록이 없으면 하나도 빼지 않는다
  assert.equal(none.txt.n, 2);
  assert.equal(none.img.ok, false);
  const old = check(product({ texts, never, shotAt: Date.now() - 3600e3 }));   // 크롤보다 먼저 찍은 캡처는 근거가 아니다
  assert.equal(old.txt.n, 2);
});

test('text in the PDP that lg.com never shows is flagged', () => {
  const sections = [{ component_id: 'ST0003', text: '## Old promo\nVisible copy' }];
  assert.deepEqual(check(product({ sections, never: { texts: ['Old promo'], imgs: [] } })).hid.issues[0].lines, ['Old promo']);
  assert.equal(check(product({ sections, never: { texts: [], imgs: [] } })).hid, undefined);
});

test('the Shopee 12-image cut needs a person but does not block approval', () => {
  const it = product(), cut = check(it, { urls: Array(12).fill('u'), allImages: 31 });
  assert.equal(cut.n12.ok, false);
  assert.equal(cut.n12.blocked, undefined);
  const row = { ...it, status: 'ok', unified: true, hash: 'h', contentDigest: 'd', ai: Object.values(cut) };
  assert.equal(jobs.exportBlocked(row), false);
  assert.equal(jobs._retryable(row, row.ai), false);                  // 다시 해도 같다 — 자동 재시도 없음
  assert.equal(check(it).n12.ok, true);
});

test('summary numbers must be on lg.com; list numbers and thousands separators are fine', () => {
  const html = '<p>ซัก 12 กก. 1,400 รอบ</p><script>var x = 99</script>';
  assert.equal(check(product({ html }), { summary: '• 13. ซัก 12 กก. 1400 รอบ' }).sumv, undefined);
  assert.deepEqual(check(product({ html }), { summary: 'ซัก 12 กก.\nประหยัด 99%' }).sumv.issues[0].lines, ['ประหยัด 99%']);
});

test('numbers in the page component data count as lg.com text, dates there do not', () => {
  const html = String.raw`<p>x</p><script>push("{\"text\":\"ขจัด \\u003cb\\u003e99.9%\",\"modified\":\"2026-11-30T00:56:39\"}")</script>`;
  assert.equal(check(product({ html }), { summary: 'ขจัด 99.9%' }).sumv, undefined);
  assert.equal(check(product({ html }), { summary: 'ซัก 39 นาที' }).sumv.n, 1);
});

test('content older than a day is flagged (Thailand only by default)', () => {
  const crawled = now() - 25.5 * 86400;
  assert.equal(check(product({ crawled })).old.n, 25);
  assert.equal(check(product({ crawled, cc: 'sg' })).old, undefined);
  assert.equal(check(product()).old, undefined);
});

test('a few missing lines are re-crawled once, never for approved or just refreshed products', (t) => {
  const it = product({ texts: [T('One')] }), ai = Object.values(check(it));
  assert.equal(jobs._fixPlan(it, ai).crawl, true);
  assert.equal(jobs._crawlsFor(it, ai), 1);
  assert.equal(jobs._fixPlan({ ...it, refresh: true }, ai), null);
  const approvals = require('../approvals'), was = approvals.status;
  approvals.status = () => ({ status: 'approved' }); t.after(() => { approvals.status = was; });
  assert.equal(jobs._fixPlan(it, ai), null);
  const many = Object.values(check(product({ texts: Array.from({ length: 6 }, (_, i) => T(`Line ${i}`)) })));
  assert.equal(jobs._crawlsFor(it, many), 3);
});

test('every new check is registered', () => { for (const k of ['sumv', 'hid', 'old']) assert.ok(kinds.KINDS[k]); });
