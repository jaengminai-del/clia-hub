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
