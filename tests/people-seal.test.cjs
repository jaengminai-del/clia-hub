// Names and emails in work records sealed at rest (2026-12-23, auth/people.js · people-migrate.js). The bucket is faked
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-people-'));
for (const [k, d] of [['IMPORT_DIR', 'imports'], ['MODELS_DIR', 'models'], ['LISTING_TEXTS_DIR', 'texts'], ['ARCHIVE_DIR', 'arch']]) process.env[k] = path.join(tmp, d);
const people = require('../auth/people'), seal = require('../auth/seal'), migrate = require('../auth/people-migrate'), store = require('../crawl-store');
const key = () => crypto.randomBytes(32);
const withKey = (t, k = key()) => { seal.setKeys([{ id: 'k1', key: k }], 'k1'); t.after(() => seal.setKeys()); return k; };
const rec = () => ({ id: 'j1', by: 'Jane Doe', createdBy: { id: 'a1', name: 'Jane Doe', org: 'LGE TH', at: 5 }, notify: { email: 'jane@lge.com' }, mailed: { to: 'jane@lge.com' }, to: ['kim@lge.com'],
  items: [{ checkedBy: 'Kim Lee', model: 'WT1410', by: 'match', change: { by: 'Kim Lee', fixedBy: '' } }], uploads: { 'slug-1': { id: 'a1', name: 'Jane Doe', job: 'j1', at: 5 } }, name: 'LG WashTower', comment: 'call me @ 5' });

test('names and emails do not show in the text; everything reads back the same', (t) => {
  withKey(t);
  const s = people.stringify(rec());
  for (const x of ['Jane', 'Kim', 'lge.com']) assert.ok(!s.includes(x), x);
  for (const x of ['LG WashTower', 'WT1410', '"match"', 'LGE TH', 'call me @ 5']) assert.ok(s.includes(x), x);
  assert.deepEqual(people.parse(Buffer.from(s)), rec());
  assert.equal(people.stringify(rec()), s, 'same bytes again');
  assert.equal(people.stringify(JSON.parse(s)), s, 'not sealed twice');
});
test('no key: exactly JSON; key lost or changed: the stored value stays, also after a save', (t) => {
  assert.equal(people.stringify(rec(), 1), JSON.stringify(rec(), null, 1));
  const first = withKey(t), s = people.stringify(rec());
  seal.setKeys([{ id: 'k2', key: key() }], 'k2');
  const again = people.stringify(people.parse(s)); assert.equal(again, s);
  seal.setKeys(); assert.equal(people.stringify(people.parse(s)), s);
  seal.setKeys([{ id: 'k1', key: first }], 'k1'); assert.deepEqual(people.parse(again), rec());
  assert.throws(() => people.parse('{broken'));
});
test('old records: sealed once in the bucket and on the disk; broken files and later changes are kept', async (t) => {
  const k1 = withKey(t);
  const b = new Map(), J = 'bulk/jobs/00000000000000aa.json', E = 'bulk/events/00000000000000aa.jsonl', A = 'archive/main/shopee-th.json', L = 'listing-texts/products/p.json', X = 'admin/imports/imp_x.json';
  b.set(J, JSON.stringify(rec())); b.set(E, JSON.stringify({ by: 'Jane Doe' }) + '\n{broken\n' + JSON.stringify({ to: ['kim@lge.com'] }) + '\n');
  b.set(A, JSON.stringify({ by: { id: 'a1', name: 'Jane Doe' } })); b.set(L, JSON.stringify({ versions: [{ by: 'Old Name' }] })); b.set(X, '{broken'); b.set('bulk/00000000000000aa/source.xlsx', 'Jane Doe');
  const abs = path.join(tmp, 'texts', 'products', 'p.json'); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, JSON.stringify({ versions: [{ by: 'New Name' }] }));
  t.mock.method(store, 'enabled', () => true);
  t.mock.method(store, 'listRemote', async (p) => new Map([...b.keys()].filter((k) => k.startsWith(p)).map((k) => [k, {}])));
  t.mock.method(store, 'getBuffer', async (k) => (b.has(k) ? Buffer.from(b.get(k)) : null));
  t.mock.method(store, 'putBuffer', async (k, v) => { b.set(k, String(v)); return true; });
  const r = await migrate.run({ log() {} });
  assert.deepEqual([r.sealed, r.failed], [4, 0]);
  for (const k of [J, E, A, L]) assert.ok(!/Jane|kim@|Name"/.test(b.get(k)), k);
  assert.deepEqual(people.parse(b.get(J)), rec());
  assert.equal(b.get(E).split('\n')[1], '{broken'); assert.equal(b.get(X), '{broken'); assert.equal(b.get('bulk/00000000000000aa/source.xlsx'), 'Jane Doe');
  assert.equal(people.parse(b.get(L)).versions[0].by, 'New Name', 'the disk copy is the newer one');
  assert.equal(fs.readFileSync(abs, 'utf8'), b.get(L)); assert.ok(seal.isSealed(JSON.parse(b.get(L)).versions[0].by));
  assert.equal(await migrate.run({ log() {} }), null, 'only once');
  // a new data key: the same records again, sealed with it alone
  const k2 = key(); seal.setKeys([{ id: 'k1', key: k1 }, { id: 'k2', key: k2 }], 'k2');
  const r2 = await migrate.run({ log() {} }); assert.deepEqual([r2.sealed, r2.failed], [4, 0]);
  seal.setKeys([{ id: 'k2', key: k2 }], 'k2');
  for (const k of [J, E, A, L]) assert.ok(!b.get(k).includes(seal.PREFIX + 'k1'), k);
  assert.deepEqual(people.parse(b.get(J)), rec());
});
