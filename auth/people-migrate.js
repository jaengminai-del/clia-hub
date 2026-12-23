/**
 * auth/people-migrate.js — seal the names and emails in records written before AUTH_DATA_KEY (2026-12-23)
 *
 * Runs in the server, in the background, once the bucket is on the disk and the previous server is gone (server.js). Done once per key:
 * the mark is the bucket file system/people-sealed.json. A file is only replaced when opening the new text gives back exactly the old content.
 * The local copy is the newest one (every module writes it first), so it wins over the bucket: read and write of it happen in one go,
 * and when one appears while the bucket copy was on its way, the local one is sent after it.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isDeepStrictEqual } = require('util');
const seal = require('./seal');
const people = require('./people');
const store = require('../crawl-store');

const ROOT = path.join(__dirname, '..');
const MARK = 'system/people-sealed.json';
const media = (key) => path.join(ROOT, 'media-cache', key);
const PRODUCT = /\/(approval\.json|approval-events\.jsonl|edit-(shopee|lazada|tiktok)\.json|review-crop\.json)$/;
// [bucket prefix, which keys, key → local file]
const PLACES = [
  ['bulk/', (k) => /^bulk\/(jobs\/[0-9a-f]{16}\.json|jobs\/made-by\.json|events\/[0-9a-f]{16}\.jsonl|upload-tasks\.json|[0-9a-f]{16}\/task\.json)$/.test(k), media],
  ['admin/imports/', (k) => /\.json$/.test(k), (k) => path.join(process.env.IMPORT_DIR || media('admin/imports'), k.slice(14))],
  ['admin/models/', (k) => /\.json$/.test(k), (k) => path.join(process.env.MODELS_DIR || media('admin/models'), k.slice(13))],
  ['listing-texts/', (k) => /\.json$/.test(k), (k) => path.join(process.env.LISTING_TEXTS_DIR || path.join(ROOT, 'data', 'listing-texts'), k.slice(14))],
  ['archive/', (k) => /^archive\/(uploads|items|index|main|skip)\/.+\.json$/.test(k), (k) => path.join(process.env.ARCHIVE_DIR || path.join(ROOT, 'media-cache'), k)],
  ['crawler-py-out/', (k) => PRODUCT.test(k), (k) => path.join(ROOT, 'crawler-py', 'out', k.slice(15))],
  ['trash/', (k) => PRODUCT.test(k), () => null],
];

/** text → the same record with names · emails sealed. null: nothing to seal, or not safe to replace (broken file) */
function sealText(text, lines) {
  const one = (s) => {
    const v = people.parse(s), out = people.stringify(v);
    if (!isDeepStrictEqual(people.parse(out), v)) throw new Error('not the same after sealing');
    return out;
  };
  try {
    if (!lines) { const n = (t) => t.split(seal.PREFIX).length, out = one(text); return n(out) > n(text) ? out : null; }
    let changed = false;
    const out = text.split('\n').map((l) => { if (!l.trim()) return l; let s; try { s = one(l); } catch (_) { return l; } if (s !== l && s.includes(seal.PREFIX)) { changed = true; return s; } return l; });
    return changed ? out.join('\n') : null;
  } catch (_) { return null; }
}
const readLocal = (abs) => { try { return fs.readFileSync(abs, 'utf8'); } catch (_) { return null; } };
/** local file: read → write without a break in between. → the text to send to the bucket, or null */
function sealLocal(abs, lines) {
  const text = readLocal(abs); if (text === null) return null;
  const out = sealText(text, lines); if (out === null) return null;
  const st = fs.statSync(abs), tmp = abs + '.seal';
  fs.writeFileSync(tmp, out); fs.renameSync(tmp, abs); fs.utimesSync(abs, st.atime, st.mtime);   // same time stamp — file age decides clean-up
  return out;
}
async function sealKey(key, abs) {
  const lines = key.endsWith('.jsonl'), type = lines ? 'application/x-ndjson' : 'application/json';
  if (abs && fs.existsSync(abs)) {
    const had = sealLocal(abs, lines), b = await store.getBuffer(key, true);
    if (had === null && !(b && sealText(b.toString('utf8'), lines) !== null)) return false;
    const now = readLocal(abs); if (now === null) return false;
    await store.putBuffer(key, Buffer.from(now), type);
    return true;
  }
  const b = await store.getBuffer(key, true); if (!b) return false;
  const out = sealText(b.toString('utf8'), lines); if (out === null) return false;
  if (abs && fs.existsSync(abs)) return sealKey(key, abs);
  await store.putBuffer(key, Buffer.from(out), type);
  if (abs && fs.existsSync(abs)) await store.putBuffer(key, Buffer.from(readLocal(abs)), type);
  return true;
}

const keyId = () => crypto.createHmac('sha256', Buffer.from(String(process.env.AUTH_DATA_KEY).trim())).update('clia-people-mark').digest('hex').slice(0, 12);
async function run({ log = console.log } = {}) {
  if (!seal.on() || !store.enabled()) return null;
  const mark = await store.getBuffer(MARK, true);
  try { if (mark && JSON.parse(String(mark)).key === keyId()) return null; } catch (_) {}
  const r = { looked: 0, sealed: 0, failed: 0 };
  for (const [prefix, want, localOf] of PLACES) {
    const keys = [...(await store.listRemote(prefix)).keys()].filter(want);
    let i = 0;
    const work = async () => { while (i < keys.length) { const k = keys[i++]; r.looked++; try { if (await sealKey(k, localOf(k))) r.sealed++; } catch (e) { r.failed++; if (r.failed <= 5) console.warn('[people-seal]', k, e.message); } } };
    await Promise.all(Array.from({ length: 6 }, work));
  }
  if (!r.failed) await store.putBuffer(MARK, Buffer.from(JSON.stringify({ key: keyId(), at: Date.now(), ...r })), 'application/json');
  log(`[people-seal] 예전 기록의 이름 · 메일 암호화: 본 파일 ${r.looked} · 바꾼 파일 ${r.sealed} · 실패 ${r.failed}${r.failed ? ' (다음 시작 때 다시)' : ''}`);
  return r;
}
module.exports = { run, _sealText: sealText };
