// Staging UX fixes (2026-12-21): sent files stay visible, requests with one name can be told apart, whole Home row opens, empty PDP list says why
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const camp = read('campaign/index.html'), hub = read('clia/index.html');
const cut = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return s.slice(i, j); };

test('in review and approved content shows the sent files, not empty slots', () => {
  const make = (canProduce) => new Function('ME', cut(camp, 'const latest = ct', '\nconst ', ).split('\n')[0] + '\n' + camp.match(/const filesOf = .*/)[0] + '\nreturn filesOf;')({ canProduce });
  const sent = [{ slot: 'pc' }, { slot: 'mo' }], ct = (status, draft = [], versions = [{ files: sent }]) => ({ status, draft, versions });
  assert.equal(make(true)(ct('approved')), sent); assert.equal(make(true)(ct('in_review')), sent);
  assert.deepEqual(make(true)(ct('changes')), [], 'agency still sees what is left to make');
  assert.equal(make(false)(ct('changes')), sent, 'a viewer sees the last version');
  const d = [{ slot: 'pc' }]; assert.equal(make(true)(ct('changes', d)), d);
  assert.deepEqual(make(false)(ct('not_started', [], [])), []);
});

test('requests with the same name show corporation and dates, then the id', () => {
  const f = (LIST) => new Function('LIST', 'corpCode', 'md', cut(camp, 'const reqSub =', 'const corpCode =') + 'return reqOpt;')(LIST, (x) => 'LGE' + x.toUpperCase(), (s) => s.slice(5));
  const a = { id: 'REQ-1', name: 'P', corp: 'th', start: '2026-12-26', end: '2027-01-02' }, b = { ...a, id: 'REQ-2', start: '2026-12-27' };
  assert.equal(f([a, b])(a), 'P · LGETH · 12-26 – 01-02'); assert.notEqual(f([a, b])(a), f([a, b])(b));
  const c = { ...a, id: 'REQ-3' }; assert.match(f([a, c])(c), /· REQ-3$/, 'same dates too: the id');
  assert.equal(f([{ id: 'x', name: 'Q', corp: 'uk' }])({ id: 'x', name: 'Q', corp: 'uk' }).startsWith('Q · LGEUK'), true);
  assert.doesNotMatch(camp, /<option[^\n]{0,80}\$\{esc\(x\.name\)\}<\/option>/, 'every request picker uses the full label');
});

test('Home: the row opens the request; links, buttons and text selection keep working', () => {
  assert.match(camp, /data-row="\$\{r\.open\}"/);
  assert.match(camp, /closest\('tr\[data-row\]'\); if \(!tr \|\| e\.target\.closest\('a,button'\) \|\| String\(getSelection\(\)\)\) return;/);
});

test('PDP: an empty list says why, in every language, and counts each corporation by its own live list', () => {
  for (const l of ['en', 'de', 'th', 'ar']) {
    const row = hub.split('\n').find((x) => x.startsWith(`Object.assign(I18N.${l},{'le.load'`)); assert.ok(row, l);
    for (const k of ['none', 'noneSub', 'other', 'miss', 'missSub', 'clear', 'fail', 'retry']) assert.ok(row.includes(`'le.${k}':`), l + ' ' + k);
  }
  const run = (o) => new Function('o', 't', 'curSearch', 'listState', 'window', 'CliaAuth', 'P', 'productCorp', 'liveShown', 'CORP', 'corpLabel', 'fltViewRows', cut(hub, 'function listEmpty(){', '\nfunction renderList(){') + '\nreturn listEmpty();')(
    o, (k, v) => k + (v ? v.c : ''), o.q || '', o.state || 'ok', { CliaAuth: 1 }, { allowed: () => ['uk', 'th', 'de'] }, [{ c: 'th', live: 1 }, { c: 'th', live: 0 }], (p) => p.c, (p, c) => c === 'th' && !!p.live, 'uk', (c) => 'F ' + c, () => o.rows || []);
  const none = run({}); assert.match(none, /le\.noneuk/); assert.match(none, /goCorp\('th'\)">F th · 1</); assert.doesNotMatch(none, /goCorp\('(uk|de)'\)/);
  assert.match(run({ state: 'load' }), /le\.load/); assert.match(run({ state: 'fail' }), /le\.fail.*le\.retry/);
  assert.match(run({ rows: [1], q: 'zz' }), /le\.miss.*le\.clear/);
});
