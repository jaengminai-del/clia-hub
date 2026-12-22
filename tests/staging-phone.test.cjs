// Staging UI fixes (2026-12-22): one menu on every screen, a phone layout, PDP Clinic starts with nothing selected, /review/ uses the account's corporation
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const NAV = require('../shared/clia-nav.js');
const keys = (h) => [...h.matchAll(/data-nav="([^":]+)"/g)].map((m) => m[1]);

test('every screen ends the menu with Content Guide, and Log out only when signed in; a page list wins', () => {
  assert.deepEqual(keys(NAV.html({ cur: 'home', user: true })).slice(-2), ['guide', 'logout']);
  assert.deepEqual(keys(NAV.html({ cur: 'home' })).slice(-1), ['guide']);
  assert.deepEqual(keys(NAV.html({ cur: 'contents', user: true, bottom: [{ k: 'guide', l: 'x' }] })).slice(-1), ['guide']);
  assert.match(NAV.html({ cur: 'home' }), /<a href="\/guide\/"[^>]*data-nav="guide"/);
});

test('phones: the menu is a row under the header and the page gets the full width', () => {
  const phone = NAV.CSS.slice(NAV.CSS.indexOf('@media (max-width:760px)'));
  assert.match(phone, /\.clia-rail-in[^{]*\{inset:0;width:auto;flex-direction:row/);
  assert.match(phone, /\.clia-page-body\{margin:112px 0 0/);
  assert.match(read('clia/index.html'), /@media \(max-width:760px\)\{[^\n]*\n\s*\.clia-hub \.wrap\{display:block;margin:112px 0 0;/);
});

test('the STAGING tag sits on the top edge, above titles and buttons', () => {
  assert.match(read('staging.js'), /id="cliaStaging"[^>]*position:fixed;top:0;/);
});

test('/review/ without a corporation: signed-in accounts open or pick their own, others are asked to log in', () => {
  const s = read('review/index.html');
  assert.match(s, /if\(cs\.length===1\)S\.country=cs\[0\];/);
  for (const k of ['noCorp', 'pickCorp']) assert.equal((s.match(new RegExp(k + ":'", 'g')) || []).length, 3, k + ' in ko, en, th');
});

test('producer request detail: no builder names or Open buttons; Home keeps the Start link', () => {
  const s = read('campaign/index.html'), work = s.slice(s.indexOf('function vWork('), s.indexOf('const PAGE_RE'));
  assert.doesNotMatch(work, /Made with|bHref\(|BUILDERS\[|>Open</);
  assert.doesNotMatch(s.slice(s.indexOf('function nextWork('), s.indexOf('const isNew')), /bHref\(/);
  assert.match(s, /act \? bHref\(k, c\.id\) : '#work\/'/);
});
