// Account files sealed at rest (2026-12-21, auth/seal.js): with AUTH_DATA_KEY the disk and the bucket copy show no email or name;
//   plain files from before the key are rewritten sealed on load; a sealed file without the key (or a wrong key) refuses to load
//   instead of reading as empty (no wipe). Bucket is faked — nothing leaves the test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

process.env.ACCOUNTS = 'on';
process.env.AUTH_MODE = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-seal-auth-'));
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|AUTH_ADMIN_EMAILS$)/.test(k)) delete process.env[k];
const seal = require('../auth/seal');
const store = require('../auth/store');
const cstore = require('../crawl-store');
const KEY = crypto.randomBytes(32).toString('base64');
const files = ['accounts.json', 'sessions.json', 'tokens.json', 'joinlinks.json', 'events.jsonl'];
const read = (n) => { try { return fs.readFileSync(path.join(process.env.AUTH_DIR, n), 'utf8'); } catch (_) { return ''; } };

function fresh(t, key) {
  store._reset();
  if (key === undefined) delete process.env.AUTH_DATA_KEY; else process.env.AUTH_DATA_KEY = key;
  const bucket = {};
  t.mock.method(cstore, 'putBuffer', async (k, buf) => { bucket[k] = Buffer.from(buf).toString('utf8'); });
  t.mock.method(cstore, 'getBuffer', async () => null);
  t.mock.method(cstore, 'pushPaths', async (ps) => ps.length);
  t.after(() => { delete process.env.AUTH_DATA_KEY; });
  return bucket;
}
const wipe = () => { fs.rmSync(process.env.AUTH_DIR, { recursive: true, force: true }); fs.mkdirSync(process.env.AUTH_DIR, { recursive: true }); };

test('seal round-trips, plain passes through, wrong or missing key throws', (t) => {
  t.after(() => { delete process.env.AUTH_DATA_KEY; });
  process.env.AUTH_DATA_KEY = KEY;
  const s = seal.seal('{"email":"a@lge.com"}');
  assert.ok(s.startsWith(seal.PREFIX)); assert.ok(!s.includes('lge.com'));
  assert.notEqual(seal.seal('x'), seal.seal('x'), 'fresh IV each time');
  assert.equal(seal.open(s), '{"email":"a@lge.com"}');
  assert.equal(seal.open('{"plain":1}'), '{"plain":1}');
  process.env.AUTH_DATA_KEY = crypto.randomBytes(32).toString('hex');
  assert.throws(() => seal.open(s));
  delete process.env.AUTH_DATA_KEY;
  assert.throws(() => seal.open(s), /AUTH_DATA_KEY is not set/);
  assert.equal(seal.seal('x'), 'x', 'no key → plain, as before');
  process.env.AUTH_DATA_KEY = 'short';
  assert.throws(() => seal.seal('x'), /32 bytes/);
});

test('with a key: no email or name on disk or in the bucket; login still works', async (t) => {
  wipe(); const bucket = fresh(t, KEY);
  await store.load();
  await store.signup({ email: 'secret.person@lge.com', firstName: 'Secret', lastName: 'Person', password: 'correct horse 1', corporation: 'th', team: 'TH' });
  for (const n of files) { const s = read(n); assert.ok(!/secret\.person|Secret/.test(s), n + ' on disk'); }
  for (const [k, v] of Object.entries(bucket)) assert.ok(!/secret\.person|Secret/.test(v), k + ' in bucket');
  assert.ok(read('accounts.json').startsWith(seal.PREFIX));
  assert.ok(read('events.jsonl').split('\n').filter(Boolean).every(seal.isSealed));
  // reload from disk with the same key
  store._reset(); await store.load();
  assert.equal(store.byEmail('secret.person@lge.com').email, 'secret.person@lge.com');
  assert.ok(store.events({}).some((e) => e.type === 'signup'), 'events read back');
});

test('plain files from before the key are rewritten sealed on load', async (t) => {
  wipe(); fresh(t, undefined);
  await store.load();
  await store.signup({ email: 'old.user@lge.com', firstName: 'Old', lastName: 'User', password: 'correct horse 1', corporation: 'sg', team: 'SG' });
  assert.match(read('accounts.json'), /old\.user@lge\.com/, 'plain before the key');
  const bucket = fresh(t, KEY);
  await store.load();
  for (const n of files) if (read(n)) assert.ok(!/old\.user|"Old"/.test(read(n)), n + ' sealed');
  assert.ok(bucket['auth/accounts.json'] && bucket['auth/accounts.json'].startsWith(seal.PREFIX), 'bucket copy replaced');
  assert.ok(bucket['auth/events.jsonl'] && !/old\.user/.test(bucket['auth/events.jsonl']));
  assert.equal(store.byEmail('old.user@lge.com').email, 'old.user@lge.com');
});

test('sealed files and no key (or a wrong key): load refuses, files untouched', async (t) => {
  wipe(); fresh(t, KEY);
  await store.load();
  await store.signup({ email: 'keep.me@lge.com', firstName: 'Keep', lastName: 'Me', password: 'correct horse 1', corporation: 'th', team: 'TH' });
  const before = read('accounts.json');
  fresh(t, undefined);
  await assert.rejects(store.load(), /AUTH_DATA_KEY is not set/);
  assert.equal(read('accounts.json'), before, 'not wiped');
  fresh(t, crypto.randomBytes(32).toString('base64'));
  await assert.rejects(store.load());
  assert.equal(read('accounts.json'), before, 'not wiped');
});
