/**
 * auth/people.js — names and emails in work records, sealed at rest (2026-12-23)
 *
 * Bulk jobs, review events, approvals, edits, imports, listing texts and the archive keep who did what. With AUTH_DATA_KEY set
 * (auth/seal.js), only those values are sealed when a record is written, and opened when it is read. The rest stays readable JSON.
 *   stringify(value, space) — in place of JSON.stringify when writing a record · parse(text) — in place of JSON.parse when reading one
 * Sealed: every "by" · "…By" value (a name, or the name · email of { id, name }), vdName, the maker in made-by.json, and any value that is an email address.
 *   Not sealed: people named inside a free comment, file names, corporation labels, account ids.
 * Same text, same sealed text (the nonce comes from the text), so a file that did not change stays the same bytes.
 * A value that can't be opened (no key · another key) stays as it is stored — never dropped, and never sealed twice. Without the key nothing changes.
 */
const seal = require('./seal');

const EMAIL = /^[^\s@]{1,200}@[^\s@]+\.[^\s@]+$/;
const BY = /^(by|[a-z]+By|vdName)$/;
// "by" also says how something was decided (archive · bulk matching). Those words are not people
const CODES = new Set(['', 'match', 'sku', 'name', 'history', 'none', 'system', 'status-column', 'status-list', 'live-list', 'upload', 'user']);

function replacer(key, v) {
  if (typeof v === 'string') {
    if (seal.isSealed(v)) return v;
    return (BY.test(key) && !CODES.has(v)) || (v.includes('@') && EMAIL.test(v)) ? seal.sealSame(v) : v;
  }
  if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.name === 'string' && v.name && !seal.isSealed(v.name)
    && (BY.test(key) || (v.id && v.job && v.at))) return { ...v, name: seal.sealSame(v.name) };
  return v;
}
const stringify = (value, space) => JSON.stringify(value, seal.on() ? replacer : undefined, space);

function openAll(v) {
  if (typeof v === 'string') {
    if (!seal.isSealed(v)) return v;
    try { return seal.open(v); } catch (_) { return v; }
  }
  if (v && typeof v === 'object') for (const k of Object.keys(v)) { const c = v[k]; if (c && (typeof c === 'object' || typeof c === 'string')) { const o = openAll(c); if (o !== c) v[k] = o; } }
  return v;
}
/** text · Buffer → value. Throws on broken JSON, as JSON.parse does */
function parse(text) {
  const s = String(text), v = JSON.parse(s);
  return s.includes(seal.PREFIX) ? openAll(v) : v;
}

module.exports = { stringify, parse };
