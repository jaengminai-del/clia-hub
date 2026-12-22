// Dead ends found while walking request → make → review → fix → approve (2026-12-22)
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os');
process.env.CAMPAIGNS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cde-'));
for (const k of Object.keys(process.env)) if (/BUCKET|S3_|AWS_/.test(k)) delete process.env[k];
const cs = require('../campaigns-store'), crawl = require('../campaigns-crawl');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const A = { id: 'a', name: 'A' }, B = { id: 'b', name: 'B' };
const ver = (n, at) => ({ n, at, by: 'P', byId: 'p', files: [], review: null, comments: [] });

test('undo only takes back a review of the newest version, never someone else\'s', async () => {
  await cs.load();
  const c = { id: 'REQ-9', log: [], undo: [], contents: { banner: { status: 'in_review', draft: [], versions: [ver(1, 1)] } } }, ct = c.contents.banner;
  cs.review(c, ['banner'], A, 'changes', 'v1');
  assert.ok(cs.undoable(c, 'a') >= 0); assert.equal(cs.undoable(c, 'b'), -1);
  ct.versions.push(ver(2, Date.now() + 1)); ct.status = 'in_review';
  assert.equal(cs.undoable(c, 'a'), -1, 'no undo button once v2 is there');
  cs.addComment(c, 'banner', B, { x: 1, y: 1, f: 0, text: 'v2' }); cs.review(c, ['banner'], B, 'approved', '');
  assert.equal(cs.undo(c, A), false);
  assert.deepEqual([ct.status, ct.versions[1].comments.length], ['approved', 1]);
  assert.equal(cs.undo(c, B), true); assert.equal(ct.status, 'in_review');
  // reviews saved before the version was recorded
  const o = { log: [], undo: [{ byId: 'a', at: 5, snap: [{ kind: 'banner', status: 'in_review', review: null, comments: 0 }] }], contents: { banner: { status: 'changes', versions: [{ ...ver(1, 1), review: {} }] } } };
  assert.equal(cs.undoable(o, 'a'), 0); o.contents.banner.versions.push({ ...ver(2, 9), review: {} }); assert.equal(cs.undoable(o, 'a'), -1);
});

test('a crawl job an admin stopped does not keep Make locked', () => {
  const keep = { ...crawl._deps }, jobs = new Map([['imp_1', { status: 'running' }]]);
  Object.assign(crawl._deps, { cr: () => ({ slugify: (u) => u, cleanUrl: (u) => u, OUT_DIR: '/nonexistent', crawlingNow: () => false }), imports: () => ({ _jobs: jobs }) });
  try {
    const c = { crawl: 'imp_1' }, p = { url: 'x' };
    assert.equal(crawl.state(c, p), 'crawling'); jobs.get('imp_1').status = 'stopped'; assert.equal(crawl.state(c, p), 'failed');
  } finally { Object.assign(crawl._deps, keep); }
});

test('screens: a changed request reloads, sign-in says why, links keep the request', () => {
  const s = read('campaign/index.html');
  assert.match(s, /const isStale = e => e\.status === 409 \|\| e\.status === 404;/);
  assert.match(s, /filter\(x => madeAll\(c, x\)\)/);
  assert.match(read('auth/index.html'), /ME\.user\.needsCorp&&!ME\.console\?''/);
  assert.equal((read('clia/clia-auth.js').match(/peerPw: '/g) || []).length, 5);
  assert.match(read('bulk-mail.js'), /\/home\/#\$\{o\.view === 'review'/);
});
