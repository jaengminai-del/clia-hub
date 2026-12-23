/**
 * auth/seal.js — text encrypted at rest (2026-12-21 · AWS KMS 2026-12-23)
 *
 * Account files (store.js) and the names · emails in work records (people.js) are written to the server disk and to the bucket.
 * With data keys loaded (keys.js: AWS KMS, at server start) every write is AES-256-GCM sealed, so a copy of the disk or the
 * bucket alone shows nothing. Without keys nothing changes: plain text in, plain text out.
 * Sealed text: "clia-seal:v2:<key id>:" + base64(iv 12 · tag 16 · ciphertext). New text uses the current key; older keys still open.
 * Sealed text that can't be opened (no keys · unknown key · changed text) throws — never read as empty, so a save can't wipe the accounts.
 */
const crypto = require('crypto');

const PREFIX = 'clia-seal:v2:';
let current = '', keys = new Map();   // key id → 32 bytes. Memory only

/** list: [{ id, key: Buffer(32) }] · cur: the id new text is sealed with. No arguments: forget all keys */
function setKeys(list = [], cur = '') {
  const m = new Map();
  for (const { id, key } of list) {
    if (!/^[a-z0-9]{1,32}$/.test(id) || !Buffer.isBuffer(key) || key.length !== 32) throw new Error('bad data key');
    m.set(id, key);
  }
  if (m.size && !m.has(cur)) throw new Error('no current data key');
  keys = m; current = m.size ? cur : '';
}
const on = () => !!current;
const keyId = () => current;
const isSealed = (s) => String(s).startsWith(PREFIX);
/** sealed with the key in use now */
const isCurrent = (s) => on() && String(s).startsWith(PREFIX + current + ':');

/** text → sealed text (plain when no key is loaded) */
function seal(text, fixed) {
  if (!on()) return String(text);
  const k = keys.get(current);
  const iv = fixed ? crypto.createHmac('sha256', k).update('clia-people-iv\0' + text).digest().subarray(0, 12) : crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return PREFIX + current + ':' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
/** sealed or plain text → text. Throws when sealed and it can't be opened */
function open(text) {
  const s = String(text);
  if (!isSealed(s)) return s;
  if (!keys.size) throw new Error('data is sealed but no data key is loaded (CLIA_KMS_*)');
  const at = s.indexOf(':', PREFIX.length), k = keys.get(s.slice(PREFIX.length, at));
  if (!k) throw new Error('data is sealed with an unknown data key');
  const b = Buffer.from(s.slice(at + 1), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

/** Same text → same sealed text (one short value inside a record, auth/people.js) */
const sealSame = (text) => seal(String(text), true);

module.exports = { PREFIX, setKeys, on, keyId, isSealed, isCurrent, seal, sealSame, open };
