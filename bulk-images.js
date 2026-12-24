/**
 * bulk-images.js — Shopee 에 넣을 이미지 고르기 (2026-12-24, 벌크 검토 「Choose images」)
 *
 * 왜: Shopee 는 앞 12장만 들어가서 뒤가 잘린다. 잘린 부분이 더 중요하면 위의 이미지를 빼고 그 자리에 넣을 수 있게.
 *
 *   GET  /api/v1/bulk/jobs/:job/images?row=   → { hash, all, max, out: [번호], links: [n…] }   links 의 n = n 번과 n+1 번 이미지에 같은 섹션이 걸쳐 있다
 *   POST /api/v1/bulk/jobs/:job/images { row, hash, out: [번호] } → { ok, images, out }           그 제품의 엑셀 칸을 다시 쓴다 (다시 그리지 않는다)
 *   /api/v1/share/:token/images               공유 링크에서 같은 것
 *
 * 행의 outImgs: { hash, list: [{ n, sha }] } — 뺀 이미지. 다시 그려 묶음(hash)이 바뀌면 그림이 똑같은 것(sha)만 계속 뺀다:
 *   내용이 달라진 이미지를 번호만 보고 빼면 엉뚱한 것이 빠진다. 달라졌으면 다시 들어가고, 넘치면 화면에 「Not in Excel」 이 다시 보인다.
 * 권한: build (PDP 에 추가와 같다). 승인한 제품은 승인을 되돌린 뒤에.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./crawl-store');

const DIR = path.join(__dirname, 'media-cache', 'slices');
const HASH = /^[0-9a-f]{20}$/, FILE = /^[\w-]+\.(jpg|png)$/;
async function read(hash, file) {
  if (!HASH.test(hash || '')) return null;
  try { return fs.readFileSync(path.join(DIR, hash, file)); } catch (_) {}
  return store.getBuffer(`media-slices/${hash}/${file}`).catch(() => null);
}
/** 그려 둔 묶음 → slice-html 응답과 같은 모양 (urls 만 base 를 받아 만든다). 없으면 null */
async function saved(hash, base) {
  const b = await read(hash, 'manifest.json'); let m = null; try { m = b && JSON.parse(b.toString('utf8')); } catch (_) {}
  if (!m || !(m.images || []).length) return null;
  return { hash, count: m.images.length, urls: m.images.map((x) => `${base}/media/slices/${hash}/${x.file}`), images_loaded: m.images_loaded, broken: m.broken || null, sections: m.sections || null, specTables: m.spec_tables || null };
}
const nameOf = (u) => { const f = String(u).split(/[?#]/)[0].split('/').pop(); return FILE.test(f) ? f : ''; };
const shaOf = async (hash, url) => { const f = nameOf(url), b = f && await read(hash, f); return b ? crypto.createHash('sha1').update(b).digest('hex') : ''; };
/** 번호 → 저장할 기록 */
async function record(sl, ns) {
  const list = await Promise.all(ns.map(async (n) => ({ n, sha: await shaOf(sl.hash, sl.urls[n - 1]) })));
  return list.length ? { hash: sl.hash, list } : null;
}
/** 저장한 기록이 지금 묶음의 몇 번인지. 같은 묶음이면 그대로, 다시 그린 묶음이면 그림이 같은 것만 */
async function carry(sl, rec) {
  if (!rec || !(rec.list || []).length || !(sl.urls || []).length) return null;
  if (rec.hash === sl.hash) return rec;
  const shas = await Promise.all(sl.urls.map((u) => shaOf(sl.hash, u))), list = [];
  for (const x of rec.list) { const k = x.sha ? shas.findIndex((s, i) => s === x.sha && !list.some((y) => y.n === i + 1)) : -1; if (k >= 0) list.push({ n: k + 1, sha: x.sha }); }
  return list.length && list.length < sl.urls.length ? { hash: sl.hash, list } : null;
}
/** 뺀 이미지를 맨 뒤로 보낸 묶음: urls 는 남긴 것만, 자리(slice)는 남긴 것 1…k · 뺀 것 k+1… — 검사(aiChecks)가 「앞에서 used 장」 으로 그대로 센다 */
function apply(sl, rec) {
  const ns = rec ? rec.list.map((x) => x.n) : [];
  if (!ns.length) return sl;
  const all = sl.urls.map((_, i) => i + 1), order = [...all.filter((n) => !ns.includes(n)), ...ns], to = new Map(order.map((n, i) => [n, i + 1]));
  const mv = (r) => (r && to.has(r.slice) ? { ...r, slice: to.get(r.slice) } : r), mvs = (a) => (Array.isArray(a) ? a.map(mv).sort((p, q) => p.slice - q.slice) : a);
  return { ...sl, outImgs: rec, urls: all.filter((n) => !ns.includes(n)).map((n) => sl.urls[n - 1]),
    broken: Array.isArray(sl.broken) ? sl.broken.map((b) => ({ ...mv(b), ...(Array.isArray(b.regions) ? { regions: mvs(b.regions) } : {}) })) : sl.broken,
    sections: sl.sections && Object.fromEntries(Object.entries(sl.sections).map(([k, a]) => [k, mvs(a)])),
    specTables: Array.isArray(sl.specTables) ? sl.specTables.map((t) => ({ ...t, regions: mvs(t.regions) })) : sl.specTables };
}
/** 같은 섹션이 두 장에 걸친 곳 — n 이면 n 번과 n+1 번. 그중 하나만 빼면 글이나 표가 반만 남는다 */
function links(sl) {
  const out = new Set();
  for (const a of [...Object.values(sl.sections || {}), ...(sl.specTables || []).map((t) => t.regions || [])]) { const s = new Set((a || []).map((r) => r.slice)); for (const n of s) if (s.has(n + 1)) out.add(n); }
  return [...out].sort((a, b) => a - b);
}
/** 엑셀 칸의 글에서 이미지 주소 줄만 바꾼다 — 위 · 아래 글은 글자 하나도 그대로. limit 를 넘으면 뒤 이미지부터 뺀다 */
const isUrl = (l) => /^https?:\/\/\S+$/.test(String(l).trim());
function compose(text, urls, limit, max) {
  const L = String(text || '').split('\n'), a = L.findIndex(isUrl); if (a < 0) return null;
  let b = L.length - 1; while (!isUrl(L[b])) b--;
  const use = urls.slice(0, max), make = () => [...L.slice(0, a), ...use, ...L.slice(b + 1)].join('\n');
  while (use.length > 1 && make().length > limit) use.pop();
  return { text: make(), used: use.length, words: [...L.slice(0, a), ...L.slice(b + 1)].join('\n').replace(/\n+$/, '') };
}
module.exports = { saved, record, carry, apply, links, compose };

// ── 주소 ── 작업 화면 · 공유 링크가 같은 일을 한다 (bulk-missing.js 와 같은 규칙. 작업 화면의 권한은 auth/roles.js)
const router = module.exports.router = express.Router();
const jobs = require('./bulk-jobs'), S = require('./bulk-share');
const jobGate = async (req, res, next) => {
  const j = await jobs.getJob(req.params.job);
  if (!j || !j.check) return res.status(404).json({ error: 'job not found' });
  req.mj = j; next();
};
const shareGate = (cap) => (req, res, next) => { const j = req.share.j, no = cap && S.capDenial(req, j, cap); if (no) return res.status(no.status).json(no); req.mj = j; next(); };
const send = (res, p) => p.catch((e) => { console.warn('[bulk-images]', e.message); return { status: 503, error: 'could not do this now', code: 'sys' }; })
  .then((r) => { res.set('Cache-Control', 'no-store'); return r.error ? res.status(r.status || 400).json({ error: r.error, code: r.code }) : res.json(r); });
const at = (j, row) => { const x = jobs.at(j, row); return x && x.j ? x : null; };
const NOROW = { status: 404, error: 'row not found' };
const look = (req, res) => send(res, (async () => { const x = at(req.mj, parseInt(req.query.row, 10)); return x ? jobs.imagesView(x.j, x.row) : NOROW; })());
const change = (req, res) => {
  const b = req.body || {}, w = require('./auth/guard').actorOf(req), by = String(w.by || b.by || '').trim().slice(0, 120);
  if (req.share && !by) return res.status(400).json({ error: 'name required', code: 'name_required' });
  return send(res, (async () => {
    const x = at(req.mj, parseInt(b.row, 10)); if (!x) return NOROW;
    if (!Array.isArray(b.out) || b.out.length > 200 || !b.out.every((n) => Number.isInteger(n) && n >= 1) || !HASH.test(b.hash || '')) return { status: 400, error: 'hash and out required' };
    return jobs.imagesSave(x.j, x.row, { hash: b.hash, out: [...new Set(b.out)].sort((p, q) => p - q) }, { by, org: w.org, actor: w.actor, ...(req.share ? { via: 'share', share: req.share.rec.id } : {}) });
  })());
};
router.get('/api/v1/bulk/jobs/:job/images', jobGate, look);
router.post('/api/v1/bulk/jobs/:job/images', jobGate, change);
router.get('/api/v1/share/:token/images', S.gate, shareGate(null), look);
router.post('/api/v1/share/:token/images', S.gate, shareGate('build'), change);
