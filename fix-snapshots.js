/**
 * fix-snapshots.js — Fix 저장 되돌리기 (2026-12-30)
 *
 * Fix 저장이 PDP 편집본 · 설명 글을 덮기 전에, 그때의 상태를 통째로 새 파일 하나에 남긴다. 고치거나 덮지 않는다 (id 는 매번 새로).
 *   { v: 1, id, at, job, channel, slug, url, by, org, actor, via, share, what: 'save' | 'undo'(되돌리기 직전 상태),
 *     edit: { html, meta } | null(편집본이 없던 제품), rows: [{ row, text(엑셀 칸 글 | null), item: { FIELDS 의 값 — 없던 칸은 없는 채로 }, change }] }
 * 저장: 버킷 bulk/fix-snapshots/<job>/<id>.json (비공개 — 이것을 내주는 API 는 없다). 버킷이 없는 서버(로컬)는 media-cache/bulk/fix-snapshots/ 만.
 * 활동 기록(review-log.js)의 snap 이 이 id 다. 되돌리기는 bulk-jobs.js fixUndo.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./crawl-store');

const ROOT = path.join(__dirname, 'media-cache', 'bulk', 'fix-snapshots');
const ok = (x) => /^[0-9a-f]{16}$/.test(String(x || ''));
const file = (job, id) => path.join(ROOT, job, `${id}.json`);
const key = (job, id) => `bulk/fix-snapshots/${job}/${id}.json`;
const T = { io: 30000 };
const within = (p) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('timeout')), T.io); })]).finally(() => clearTimeout(t)); };
const newId = () => crypto.randomBytes(8).toString('hex');

// 저장 · 다시 준비가 바꾸는 행의 칸 (bulk-jobs.js fixSave · commitRender). 승인 · 수정 요청 자체는 여기 없다
const FIELDS = ['status', 'error', 'images', 'allImages', 'chars', 'summaryErr', 'audit', 'imgs', 'unified', 'hash', 'contentDigest', 'ai', 'outImgs', 'added', 'flags', 'missErr', 'missing', 'fixErr', 'descEdit', 'fixUndo'];
const copy = (v) => JSON.parse(JSON.stringify(v));
const pick = (it) => copy(Object.fromEntries(FIELDS.filter((k) => it[k] !== undefined).map((k) => [k, it[k]])));
function put(it, saved) { for (const k of FIELDS) { if (saved[k] === undefined) delete it[k]; else it[k] = copy(saved[k]); } }

/** 남기기 → id. 남기지 못하면 오류 — 부르는 쪽은 아무것도 바꾸지 않는다 */
async function save(rec) {
  const id = newId(), buf = Buffer.from(JSON.stringify({ v: 1, id, at: Date.now(), ...rec }));
  if (!ok(rec.job)) throw new Error('bad job');
  if ((await within(store.putBuffer(key(rec.job, id), buf, 'application/json'))) === false) {   // false = 버킷이 없음
    fs.mkdirSync(path.dirname(file(rec.job, id)), { recursive: true });
    fs.writeFileSync(file(rec.job, id), buf, { flag: 'wx' });
  }
  return id;
}
/** 읽기 → 스냅샷 | null(없음). 버킷을 읽지 못하면 오류 */
async function load(job, id) {
  if (!ok(job) || !ok(id)) return null;
  const buf = fs.existsSync(file(job, id)) ? fs.readFileSync(file(job, id)) : await within(store.getBuffer(key(job, id), true));
  return buf ? JSON.parse(buf.toString('utf8')) : null;
}
module.exports = { save, load, pick, put, newId, FIELDS, ROOT, _T: T };
