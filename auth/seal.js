/**
 * auth/seal.js — account files encrypted at rest (2026-12-21)
 *
 * accounts · sessions · tokens · join links · account events hold people's emails and names. They are written to the
 * server disk and to the bucket (auth/…). With AUTH_DATA_KEY set, every write is AES-256-GCM sealed, so a copy of the
 * disk or the bucket alone shows nothing. The key lives only in the server's environment.
 *
 * AUTH_DATA_KEY: 32 bytes as base64 (44 chars) or hex (64 chars). Generate: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 *   Lose the key = lose every account. Keep a copy somewhere safe (password manager), not in the repo.
 * Sealed text: "clia-seal:v1:" + base64(iv 12 · tag 16 · ciphertext). Plain text (written before the key) still reads,
 *   and is rewritten sealed on load (store.js load).
 * A sealed file read without the key (or with a wrong key) throws — never read as empty, so a save can't wipe the accounts.
 */
const crypto = require('crypto');

const PREFIX = 'clia-seal:v1:';

function key() {
  const raw = String(process.env.AUTH_DATA_KEY || '').trim();
  if (!raw) return null;
  const k = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (k.length !== 32) throw new Error('AUTH_DATA_KEY must be 32 bytes (base64 or hex)');
  return k;
}
const on = () => !!key();
const isSealed = (s) => String(s).startsWith(PREFIX);

/** text → sealed text (plain when no key is set) */
function seal(text, fixed) {
  const k = key();
  if (!k) return String(text);
  const iv = fixed ? crypto.createHmac('sha256', k).update('clia-people-iv\0' + text).digest().subarray(0, 12) : crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
/** sealed or plain text → text. Throws when sealed and the key is missing or wrong */
function open(text) {
  const s = String(text);
  if (!isSealed(s)) return s;
  const k = key();
  if (!k) throw new Error('auth data is sealed but AUTH_DATA_KEY is not set');
  const b = Buffer.from(s.slice(PREFIX.length), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

/** Same text → same sealed text (one short value inside a record, auth/people.js) */
const sealSame = (text) => seal(String(text), true);

module.exports = { PREFIX, on, isSealed, seal, sealSame, open };
