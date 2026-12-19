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

test('a "page gone" mark older than 7 days no longer makes a prepared capture stale (same rule as the server)', (t) => {
  t.after(clean);
  put({ url: 'https://www.lg.com/th/a/b/x1', final: 'https://www.lg.com/th', gone: true, at: Date.now() - 8 * 24 * 3600 * 1000 });
  assert.equal(shotChanged(rec), false);
  put({ url: 'https://www.lg.com/th/a/b/x1', final: 'https://www.lg.com/th', gone: true, at: Date.now() - 3600 * 1000 });
  assert.equal(shotChanged(rec), true);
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
