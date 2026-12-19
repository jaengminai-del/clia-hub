process.env.REVIEW_PREWARM = '0';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { _shotChanged: shotChanged } = require('../review');

const DIR = path.join(__dirname, '..', 'media-cache', 'fullshot');
const KEY = 'zz-test-prewarm-noshot';
const put = (meta) => { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(path.join(DIR, `${KEY}.jpg`), Buffer.alloc(10)); fs.writeFileSync(path.join(DIR, `${KEY}.json`), JSON.stringify(meta)); };
const clean = () => { for (const x of ['jpg', 'json']) fs.rmSync(path.join(DIR, `${KEY}.${x}`), { force: true }); };
const rec = { shot: { key: KEY, bytes: 10 } };

test('a "page gone" mark never expires on its own; the screen shows when it was checked', (t) => {
  t.after(clean);
  const at = Date.now() - 30 * 24 * 3600 * 1000;
  put({ url: 'https://www.lg.com/th/a/b/x1', final: 'https://www.lg.com/th', gone: true, at });
  assert.equal(shotChanged(rec), true, 'an old prepared capture of a gone page is still "changed" (the server says gone too)');
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /const isGone = \(m\) => !!\(m && m\.gone && !movedOnly\(m\)\);/, 'no time limit on the server either');
  assert.doesNotMatch(server, /GONE_MS/);
  const page = fs.readFileSync(path.join(__dirname, '..', 'review', 'index.html'), 'utf8');
  assert.match(page, /C\.gone=j\.lgGone\|\|null/);
  assert.match(page, /old=!at\|\|Date\.now\(\)-at>14\*864e5/, 'the check-again button only after 2 weeks');
  assert.match(page, /onclick="recapture\(\)">\$\{t\('goneCheck'\)\}/);
  for (const k of ['goneShot', 'goneOld', 'goneCheck']) assert.equal((page.match(new RegExp(k + ':', 'g')) || []).length, 3, k + ' in ko, en, th');
});

test('goneOf gives the last check date, and nothing for a product that only moved category', (t) => {
  const { _goneOf: goneOf } = require('../review');
  const crypto = require('crypto');
  const url = 'https://www.lg.com/th/zz-test/gone-model-x9';
  const key = crypto.createHash('sha1').update(url).digest('hex').slice(0, 20);
  const fp = path.join(DIR, `${key}.json`);
  t.after(() => fs.rmSync(fp, { force: true }));
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(fp, JSON.stringify({ url, final: 'https://www.lg.com/th', gone: true, at: 123 }));
  assert.deepEqual(goneOf(url), { at: 123, final: 'https://www.lg.com/th' });
  fs.writeFileSync(fp, JSON.stringify({ url, final: 'https://www.lg.com/th/other/gone-model-x9', gone: true, at: 123 }));
  assert.equal(goneOf(url), null);
});

test('background prepare skips the lg.com capture and the analysis; the screen fills them when opened', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'review.js'), 'utf8');
  assert.match(src, /const later = bg && !upgrade && !PREWARM_SHOT;/);
  assert.match(src, /if \(!later\) await shoot\(recapture\);/);
  assert.match(src, /later \? \{ shotPath: null, a: \{/);
  assert.match(src, /if \(!PREWARM \|\| !PREWARM_SHOT \|\|/, 'no background re-capture');
  assert.match(src, /if \(PREWARM_SHOT\) verifySweep\(ps\);/, 'no background capture-address checks');
  const page = fs.readFileSync(path.join(__dirname, '..', 'review', 'index.html'), 'utf8');
  assert.match(page, /\(j\.data\.missing\|\|\[\]\)\.length\)\{await api\(`\/api\/v1\/review\/item\/\$\{encodeURIComponent\(slug\)\}\/prepare`,\{channel:ch,force:true\}\)/);
});

test('lg.com feature-section check runs right after a capture, from the image boxes alone', (t) => {
  const { lgVisibilityFromShot } = require('../review');
  const cr = require('../crawler-routes');
  const url = 'https://www.lg.com/th/zz-test/vis-model-x1/';
  const dir = path.join(cr.OUT_DIR, cr.slugify(url.trim()));
  const bx = path.join(DIR, 'zz-test-vis.boxes.json');
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(bx, { force: true }); });
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(DIR, { recursive: true });
  const media = Array.from({ length: 8 }, (_, i) => ({ pc_url: `https://www.lg.com/content/dam/x/feat-${i}.jpg` }));
  const mirror = { sections: [{ component_id: 'AEM:feature', order: 1, media }, { component_id: 'spec', order: 2, media: [] }] };
  fs.writeFileSync(path.join(dir, 'mirror.json'), JSON.stringify(mirror));
  fs.writeFileSync(bx, JSON.stringify({ items: [{ vis: true, srcs: 'https://www.lg.com/content/dam/x/other.jpg' }] }));
  assert.equal(lgVisibilityFromShot('https://www.lg.com/us/zz-test/vis-model-x1/', bx), false, 'only review subsidiaries (th, sg)');
  assert.equal(lgVisibilityFromShot(url, bx), true);
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'mirror.json'), 'utf8'));
  assert.ok(m._lg_hidden);
  assert.deepEqual(m.sections.map((s) => s.component_id), ['spec']);
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /require\('\.\/review'\)\.lgVisibilityFromShot\(url, boxesAbs\)/);
});

test('prewarm skips a crawl the page builder can not use — it can only fail (2026-12-19)', (t) => {
  const { _emptyCrawl: emptyCrawl } = require('../review');
  const slug = 'zz-test-empty-crawl';
  const dir = path.join(__dirname, '..', 'crawler-py', 'out', slug);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(dir, { recursive: true });
  const put = (m) => fs.writeFileSync(path.join(dir, 'mirror.json'), JSON.stringify(m));
  put({ sections: [], _lg_hidden: { sections: [{}] } });
  assert.equal(emptyCrawl(slug), true);
  put({ sections: [{ component_id: 'PD0008' }], _lg_hidden: { sections: [{}] } });
  assert.equal(emptyCrawl(slug), false, 'specs left — still prepared');
  put({ sections: [{ text: 'old crawl without component ids' }] });
  assert.equal(emptyCrawl(slug), true, 'an old-format crawl (no component ids) can not be built either — same rule as server hasCcg');
  put({ sections: [], _no_feature_area: true, _gallery: ['a.jpg'] });
  assert.equal(emptyCrawl(slug), false, 'a page with no feature area is built from its gallery');
  fs.rmSync(path.join(dir, 'mirror.json'));
  assert.equal(emptyCrawl(slug), false, 'no crawl at all is another problem — keep showing it');
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /const hasCcg = \(mir\.sections \|\| \[\]\)\.some\(s => s\.component_id\)\n\s+\|\| \(mir\._no_feature_area && \(mir\._gallery \|\| \[\]\)\.length > 0\);/, 'server rule unchanged');
  const src = fs.readFileSync(path.join(__dirname, '..', 'review.js'), 'utf8');
  assert.match(src, /if \(state !== 'stale' && !refill && emptyCrawl\(p\.slug\)\) continue;/);
});
