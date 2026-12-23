// Data keys wrapped by AWS KMS (2026-12-23, auth/keys.js). A small stand-in KMS over HTTP answers the real AWS client; the bucket is faked
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http'), crypto = require('node:crypto');
const store = require('../crawl-store'), seal = require('../auth/seal'), keys = require('../auth/keys');

const ARN = 'arn:aws:kms:ap-southeast-1:111122223333:key/00000000-0000-0000-0000-000000000000', MAIN = 'system/data-keys.json', COPY = 'system/data-keys.copy.json';
const wrap = new Map(); let calls = [], down = 0, server, bucket;
before(async () => {
  server = http.createServer((q, s) => {
    let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => {
      const op = String(q.headers['x-amz-target']).split('.')[1], v = JSON.parse(b); calls.push({ op, v, auth: q.headers.authorization });
      const no = (code, type) => { s.writeHead(code, { 'content-type': 'application/x-amz-json-1.1' }); s.end(JSON.stringify({ __type: type, message: type })); };
      if (down > 0) { down--; return no(400, 'AccessDeniedException'); }
      if (v.EncryptionContext?.app !== 'clia' || v.KeyId !== ARN) return no(400, 'InvalidCiphertextException');
      let p; const out = { KeyId: ARN };
      if (op === 'GenerateDataKey') { p = crypto.randomBytes(32); out.CiphertextBlob = crypto.randomBytes(40).toString('base64'); wrap.set(out.CiphertextBlob, p); }
      else { p = wrap.get(v.CiphertextBlob); if (!p) return no(400, 'InvalidCiphertextException'); }
      out.Plaintext = p.toString('base64'); s.writeHead(200, { 'content-type': 'application/x-amz-json-1.1' }); s.end(JSON.stringify(out));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.AWS_ENDPOINT_URL_KMS = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });
beforeEach((t) => {
  Object.assign(process.env, { CLIA_KMS_KEY_ARN: ARN, CLIA_KMS_ACCESS_KEY_ID: 'AKIDTEST', CLIA_KMS_SECRET_ACCESS_KEY: 'x' }); delete process.env.CLIA_DATA_KEY_ROTATE;
  bucket = new Map(); calls = []; down = 0; seal.setKeys();
});
const fake = (t) => {
  t.mock.method(store, 'enabled', () => true); t.mock.method(console, 'log', () => {}); t.mock.method(console, 'error', () => {}); t.mock.method(console, 'warn', () => {});
  t.mock.method(store, 'getBuffer', async (k) => (bucket.has(k) ? Buffer.from(bucket.get(k)) : null)); t.mock.method(store, 'putBuffer', async (k, v) => { bucket.set(k, String(v)); return true; });
};

test('first start makes one key, later starts unwrap the same one; the bucket never holds the key itself', async (t) => {
  fake(t);
  assert.equal((await keys.ready()).made, true);
  const s = seal.seal('hello');
  assert.deepEqual(calls.map((c) => c.op), ['GenerateDataKey']); assert.match(calls[0].auth, /Credential=AKIDTEST\/\d+\/ap-southeast-1\/kms\//);
  assert.equal(bucket.get(MAIN), bucket.get(COPY)); assert.ok(!bucket.get(MAIN).includes([...wrap.values()].pop().toString('base64')));
  seal.setKeys(); calls = [];
  assert.equal((await keys.ready()).made, false); assert.deepEqual(calls.map((c) => c.op), ['Decrypt']); assert.equal(seal.open(s), 'hello');
  bucket.set(MAIN, '{broken'); seal.setKeys(); await keys.ready(); assert.equal(seal.open(s), 'hello', 'the copy is used');
});
test('CLIA_DATA_KEY_ROTATE: one new key per word, old text still opens', async (t) => {
  fake(t); await keys.ready(); const s = seal.seal('old'), id = seal.keyId();
  process.env.CLIA_DATA_KEY_ROTATE = '2027-01'; assert.equal((await keys.ready()).made, true);
  assert.notEqual(seal.keyId(), id); assert.equal(seal.open(s), 'old'); assert.ok(!seal.isCurrent(s));
  assert.deepEqual([(await keys.ready()).made, JSON.parse(bucket.get(MAIN)).keys.length], [false, 2]);
  delete process.env.CLIA_DATA_KEY_ROTATE; assert.equal((await keys.ready()).made, false, 'taking the word away changes nothing');
});
test('AWS says no: keeps trying, nothing is written; the key list lost: refuses to make a new key', async (t) => {
  fake(t); down = 2; await keys.ready({ wait: 5 }); assert.equal(calls.length, 3); assert.ok(seal.on());
  bucket.set('auth/accounts.json', seal.seal('{}')); bucket.delete(MAIN); bucket.delete(COPY); seal.setKeys(); calls = [];
  await assert.rejects(keys.ready(), /do not make a new key/); assert.equal(calls.length, 0); assert.ok(!bucket.has(MAIN));
});
test('settings: none = off, some or a bad ARN = stop', async (t) => {
  fake(t); process.env.CLIA_KMS_KEY_ARN = 'alias/clia'; await assert.rejects(keys.ready(), /not a KMS key ARN/);
  delete process.env.CLIA_KMS_KEY_ARN; await assert.rejects(keys.ready(), /missing CLIA_KMS_KEY_ARN/);
  delete process.env.CLIA_KMS_ACCESS_KEY_ID; delete process.env.CLIA_KMS_SECRET_ACCESS_KEY;
  assert.deepEqual(await keys.ready(), { on: false }); assert.equal(seal.seal('x'), 'x');
});
