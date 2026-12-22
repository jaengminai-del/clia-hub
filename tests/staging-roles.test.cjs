// Each role sees only what it can use (2026-12-21) — the server already refuses the rest; these keep the screens in step with it
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const NAV = require('../shared/clia-nav.js'), roles = require('../auth/roles');
const camp = read('campaign/index.html'), clinic = read('archive/index.html'), hub = read('clia/index.html'), auth = read('clia/clia-auth.js'), bulk = read('bulk/index.html');

test('Home number: agency = to make or fix, manager = own requests in review, admin = all in review, viewer = 0', () => {
  const c = (mine, ...st) => ({ mine, contents: Object.fromEntries(st.map((s, i) => [i, { status: s }])) });
  const campaigns = [c(true, 'in_review', 'not_started'), c(false, 'in_review', 'changes', 'in_progress', 'approved')];
  const n = (me) => NAV.todo({ me, campaigns });
  assert.equal(n({ view: 'producer', kind: 'editor' }), 3);
  assert.equal(n({ view: 'requester', kind: 'manager', canRequest: true }), 1);
  assert.equal(n({ view: 'requester', kind: 'admin', canRequest: true, both: true }), 2);
  assert.equal(n({ view: 'requester', kind: 'viewer' }), 0);
  assert.equal(NAV.todo(null), 0);
  for (const s of [auth, clinic, read('admin/admin-shell.js')]) assert.match(s, /loadTodo\(\)/, 'every screen uses the same count');
});

test('no corporation yet: PDP Clinic is not in the menu', () => {
  const me = (corps, all) => NAV.fromMe({ mode: 'on', user: { corps, all, caps: ['archive.read'] } });
  assert.equal(me([]).show.clinic, false); assert.equal(me(['th']).show.clinic, true); assert.equal(me([], true).show.clinic, true);
});

test('a link to a request this account cannot open never shows another request', () => {
  for (const f of ['vReview(id, kind)', 'vWork(id)']) assert.ok(camp.includes(`function ${f} {\n  if (id && !camp(id)) return noReq(id);`), f);
  const b = camp.slice(camp.indexOf('function vBuilder('), camp.indexOf('function vBuilder(') + 400);
  assert.match(b, /if \(id && !camp\(id\)\) return noReq\(id\);/); assert.match(b, /if \(!ME\.canProduce\) slot = null;/);
});

test('view only: controls the server refuses are hidden', () => {
  const v = roles.capsOf('viewer'); for (const c of ['crawl', 'build', 'bulk.run']) assert.ok(!v.includes(c), c);
  assert.match(auth, /toggle\('no-crawl', !can\('crawl'\)\)/); assert.match(auth, /toggle\('no-build', !can\('build'\)\)/);
  assert.match(hub, /body\.no-crawl #pl \.del-btn\{display:none!important;\}/); assert.match(hub, /body\.no-build :is\(#lxPin/);
  assert.match(clinic, /body\.no-run #fix,/); for (const f of ['uploadFile(f)', 'skipOne(why)', 'decide(v)']) assert.ok(clinic.includes(`async function ${f} {\n    if (!RUN) return;`), f);
  assert.match(bulk, /body\.no-run #drop\{display:none!important\}/);
  assert.equal(read('bulk/bulk-i18n.js').match(/viewOnly: '/g).length, 5, 'five languages');
});

test('PDP Clinic lists only the corporations of the account', () => {
  assert.match(clinic, /u\.all \? CORPS : CORPS\.filter\(\(c\) => \(u\.corps \|\| \[\]\)\.includes\(c\)\)/);
  assert.match(clinic, /if \(!mine\.includes\(S\.country\)\) \{ S\.country = mine\[0\]; S\.batch = null; \}/);
});
