// SG PDP 상단 글 — Human written (여러 제품에 한 번에) + AI generated (기존 요약 생성, 영어) (2026-12-17 장혁님 2번)
// 가짜 제품 폴더만 (crawler-py/out/www-lg-com-sg-zz-test-*) — 끝나면 지운다. AI 는 부르지 않는다 (summary.json 을 미리 둔다)
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'crawler-py', 'out');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const U1 = 'https://www.lg.com/sg/tvs/zz-test-oled1', U2 = 'https://www.lg.com/sg/tvs/zz-test-oled2', U3 = 'https://www.lg.com/sg/tvs/zz-test-notcrawled';
const slugOf = (u) => u.replace(/https?:\/\//, '').replace(/[^\w]+/g, '-').replace(/-+$/, '');
function fakeProduct(u, summary) {
  const d = path.join(OUT, slugOf(u));
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'mirror.json'), JSON.stringify({ product_title: 'LG OLED test', sections: [] }));
  fs.writeFileSync(path.join(d, 'source.json'), JSON.stringify({ url: u }));
  if (summary) fs.writeFileSync(path.join(d, 'summary.json'), JSON.stringify(summary));
  return d;
}

test('merge: Human written goes above AI generated; HTML is escaped; no human = unchanged', () => {
  const T = require('../pdp-top');
  assert.ok(T.isSg(U1)); assert.ok(!T.isSg('https://www.lg.com/th/tvs/x'));
  const ai = { text: 'LG OLED\n\nKey features\n• A', html: '<div class="lg-pdp-summary">AI</div>', chars: 25 };
  assert.equal(T.merge(U1, ai, null), ai);
  const m = T.merge(U1, ai, { text: 'Free delivery <b>now</b>\n\nT&C apply', at: 1 });
  assert.equal(m.text, 'Free delivery <b>now</b>\n\nT&C apply\n\nLG OLED\n\nKey features\n• A');
  assert.ok(m.html.indexOf('lg-pdp-human') < m.html.indexOf('lg-pdp-summary'));
  assert.match(m.html, /Free delivery &lt;b&gt;now&lt;\/b&gt;/);
  assert.deepEqual(m.top, { human: true, ai: true, human_at: 1 });
  const h = T.merge(U1, null, { text: 'Only human', at: 2 });
  assert.equal(h.text, 'Only human'); assert.equal(h.top.ai, false);
});

test('API: one text to many SG products; skips not-crawled and non-SG; pdp-summary returns human + AI; remove', { timeout: 90000 }, async (t) => {
  const d1 = fakeProduct(U1, { product_name: 'LG OLED evo', intro: 'Bright picture.', highlights: ['Self-lit pixels'], product_info: [{ label: 'Model', value: 'ZZ-TEST-OLED1' }], conflicts: [], lang: 'en', chars: 80 });
  const d2 = fakeProduct(U2, null);
  t.after(() => { fs.rmSync(d1, { recursive: true, force: true }); fs.rmSync(d2, { recursive: true, force: true }); });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-top-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const port = await freePort();
  const env = { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, PORT: String(port), NODE_ENV: 'test', LISTING_TEXTS_DIR: path.join(tmp, 'listing') };   // 계정 꺼짐 (시연) — 권한은 tests/auth.test.cjs
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (b) => { log += b; }); child.stderr.on('data', (b) => { log += b; });
  t.after(() => { child.kill('SIGKILL'); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) assert.fail('server exited: ' + log.slice(-2000));
    try { if ((await fetch(base + '/api/health')).ok) break; } catch (_) {}
    if (i > 300) assert.fail('server did not start: ' + log.slice(-2000));
    await new Promise((r) => setTimeout(r, 100));
  }
  const post = async (p, b) => { const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return [r.status, await r.json()]; };
  assert.equal((await post('/api/v1/pdp-top/human', { country: 'th', urls: [U1], text: 'x' }))[0], 400);
  assert.equal((await post('/api/v1/pdp-top/human', { country: 'sg', urls: [U1], text: 'x'.repeat(1501) }))[1].code, 'too_long');
  const [s1, j1] = await post('/api/v1/pdp-top/human', { country: 'sg', urls: [U1, U2, U3, 'https://www.lg.com/th/tvs/x', U1], text: '  12.12 sale — free delivery\r\n\r\n\r\nT&C apply ' });
  assert.equal(s1, 200);
  assert.equal(j1.saved, 2);
  assert.deepEqual(j1.skipped.map((x) => x.code).sort(), ['not_crawled', 'not_sg']);
  for (const u of [U1, U2]) {
    const g = await (await fetch(base + '/api/v1/pdp-top?url=' + encodeURIComponent(u))).json();
    assert.equal(g.human.text, '12.12 sale — free delivery\n\nT&C apply');
    assert.equal(g.human.batch, j1.batch);
  }
  // U1: 사람 글 + AI 요약(영어 제목) — 빌더 · 벌크 · 검토가 받는 그 주소
  const [s2, sm] = await post('/api/v1/pdp-summary', { url: U1, cachedOnly: true });
  assert.equal(s2, 200, JSON.stringify(sm));
  assert.ok(sm.text.startsWith('12.12 sale — free delivery\n\nT&C apply\n\nLG OLED evo'), sm.text);
  assert.match(sm.text, /Key features\n• Self-lit pixels/);
  assert.match(sm.text, /Product information\n• Model: ZZ-TEST-OLED1/);
  assert.deepEqual([sm.top.human, sm.top.ai], [true, true]);
  // saved PDP info (sg-listing.js) is the whole text: nothing is put on top of it — and it comes back after Undo
  const sv = await post('/api/v1/sg-text', { country: 'sg', slug: slugOf(U1), text: 'Own words' }); assert.equal(sv[0], 200, JSON.stringify(sv[1]));
  const wh = (await post('/api/v1/pdp-summary', { url: U1, cachedOnly: true }))[1]; assert.deepEqual([wh.whole, wh.text, wh.html], [true, '', '']);
  const shp = await (await fetch(base + '/api/v1/listing/shopee?url=' + encodeURIComponent(U1))).json(); assert.equal(shp.top, 'Own words');
  assert.ok((await post('/api/v1/pdp-summary', { url: U2, cachedOnly: true }))[1].text.startsWith('12.12 sale'), 'other products unchanged');
  // U2: AI 요약이 아직 없음 → 사람 글만
  const [s3, sm2] = await post('/api/v1/pdp-summary', { url: U2, cachedOnly: true });
  assert.equal(s3, 200);
  assert.equal(sm2.text, '12.12 sale — free delivery\n\nT&C apply');
  assert.equal(sm2.top.ai, false);
  // aiOnly 면 사람 글 없이
  const [, ao] = await post('/api/v1/pdp-summary', { url: U1, cachedOnly: true, aiOnly: true });
  assert.ok(!('top' in ao) && ao.text.startsWith('LG OLED evo'));
  // 지우기
  const [, j3] = await post('/api/v1/pdp-top/human', { country: 'sg', urls: [U1, U2], text: '' });
  assert.equal(j3.cleared, 2);
  assert.equal((await post('/api/v1/pdp-summary', { url: U2, cachedOnly: true }))[0], 404);
});

test('AI generated for SG uses the existing summary generator in English (no LLM call)', () => {
  const py = `
import sys; sys.path.insert(0, 'crawler-py')
from content_gen import pdp_summary as P
u = 'https://www.lg.com/sg/tvs/oled83c6psa'
assert P.lang_of(u) == 'en' and P.lang_of('https://www.lg.com/th/tvs/x') == 'th'
p = P.build_prompt(u, 'SRC', '2026-12-17')
assert 'LG.com Singapore' in p and 'OLED83C6PSA' in p and '[MODEL]' not in p and 'ภาษาไทย' not in p
assert 'exactly 2 items' in P.usp_prompt([{'title': 'a', 'desc': ''}, {'title': 'b', 'desc': ''}], 'en')
assert P.SCHEMA['en'] is P.PdpSummaryEn
d = {'product_name': 'N', 'intro': 'I', 'highlights': ['h'], 'product_info': [{'label': 'Model', 'value': 'X'}], 'lang': 'en'}
assert 'Key features' in P.plain_text(d) and 'Product information' in P.to_html(d)
d.pop('lang')
assert 'จุดเด่นสินค้า' in P.plain_text(d)   # 태국 그대로
assert 'ภาษาไทย' in P.build_prompt('https://www.lg.com/th/tvs/x', 'S', 'd')
print('ok')
`;
  assert.equal(execFileSync('python3', ['-c', py], { cwd: ROOT, encoding: 'utf8' }).trim(), 'ok');
});

test('SG gets the top text everywhere the Thai summary went (bulk, review, builder, preview); Excel columns unchanged', () => {
  assert.match(read('bulk-jobs.js'), /lg\\\.com\\\/\(th\|sg\)\\\/\/i\.test\(url\) && typeof opt\.base !== 'string' \? post\('\/api\/v1\/pdp-summary'/);
  assert.match(read('review.js'), /if \(hasTop\(sum\.url\)\) \{/);
  assert.match(read('shopee-lazada-pdp/index.html'), /const summaryFor = \(u\) => \(\/lg\\\.com\\\/\(th\|sg\)\\\//);
  assert.match(read('bulk/bulk.js'), /const th = \/lg\\\.com\\\/\(th\|sg\)\\\//);
  assert.match(read('bulk/index.html'), /id="humanBtn"/);
  const roles = require('../auth/roles');
  assert.ok(roles.ROUTES.some(([m, p, c, s]) => m === 'POST' && p === '/api/v1/pdp-top/human' && c === 'build' && s === 'body'));
  assert.ok(roles.ROUTES.some(([m, p, c]) => m === 'GET' && p === '/api/v1/pdp-top' && c === 'read'));
  // 엑셀: 새 칸 없음 — 설명 칸 하나 (bulk-xlsx 는 건드리지 않음)
  assert.doesNotMatch(read('bulk-xlsx.js'), /pdp-top|Human written/);
});
