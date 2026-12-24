/**
 * bulk-missing.js — LG.com 에는 있는데 PDP 에 빠진 것을 사람이 찾았을 때 (2026-12-24, 벌크 검토 「Mark it」)
 *
 * 왜: 자동 체크에 아무 표시가 없어도 사람이 LG.com 캡처와 견주다 누락을 찾는다. 그때 CLIA 에서 할 수 있는 것이 없었다.
 *
 *   GET  /api/v1/bulk/jobs/:job/missing?row=         → { key, lg: { w, top, comps, pics, far } }  캡처할 때 적어 둔 글 · 그림의 자리 (shared/pdp-missing.js lgView). 기록이 없으면 lg: null — 사람이 글을 적는다
 *   POST /api/v1/bulk/jobs/:job/missing/image { data } → { src }   캡처에서 자른 그림 · 붙여 넣은 그림 (JPG · PNG · WebP, 8MB 까지) → 공개 주소
 *   POST /api/v1/bulk/jobs/:job/missing { row, add: { id(화면이 정한 것 — 저장을 기다리지 않고 이어서 옮기거나 뺄 수 있게), box, text, head, img, after, ann } } → { id, channels, skipped }   PDP 에 넣고 다시 준비
 *   POST /api/v1/bulk/jobs/:job/missing { row, undo: id } · { row, move: id, after } · { row, retry: true }
 *   /api/v1/share/:token/missing…                    공유 링크에서 같은 것 (같은 권한)
 *   GET  /media/added/:file                          넣은 그림 (로컬 media-cache/added, 없으면 버킷 media-added/) — 엑셀의 상세 이미지를 그릴 때도 이 주소
 *
 * 권한: 넣기 · 되돌리기 = build (에디터 · 관리자) · 그림 올리기 = build 또는 review.changes (수정 요청에 그림을 붙이는 매니저). 수정 요청은 예전 주소(check, append) 그대로.
 * 넣은 뒤의 일은 bulk-jobs.js missingAdd. 승인은 하지 않는다 — 사람이 넣은 결과를 보고 한다.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./crawl-store');
const jobs = require('./bulk-jobs');
const M = require('./shared/pdp-missing');

const router = express.Router();
const DIR = path.join(__dirname, 'media-cache', 'added');
const MAX = 8 * 1024 * 1024;
const FILE = /^[0-9a-f]{20}\.(jpg|png|webp)$/;
const TYPE = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const publicBase = (req) => (process.env.PUBLIC_BASE_URL || `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}`).replace(/\/$/, '');

// ── 그림 ── 파일 앞머리로 본다 (이름 · 적어 보낸 종류는 믿지 않는다). SVG 는 받지 않는다
const kindOf = (b) => (b.length > 200 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpg' : b.length > 60 && b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png'
  : b.length > 60 && b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP' ? 'webp' : '');
async function saveImage(data) {
  const m = /^data:image\/[a-z+]{3,8};base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
  const buf = m ? Buffer.from(m[1], 'base64') : Buffer.alloc(0), ext = kindOf(buf);
  if (!ext) return { status: 400, error: 'JPG, PNG or WebP only', code: 'bad_image' };
  if (buf.length > MAX) return { status: 413, error: 'picture too large', code: 'too_large' };
  const file = `${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 20)}.${ext}`, fp = path.join(DIR, file);
  if (!fs.existsSync(fp)) { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(fp + '.part', buf); fs.renameSync(fp + '.part', fp); }
  await store.putBuffer(`media-added/${file}`, buf, TYPE[ext]);   // 버킷에 못 올리면 재배포 뒤 엑셀의 그림이 사라진다 → 실패로 알린다
  return { file };
}
async function haveImage(file) {
  const fp = path.join(DIR, file);
  if (fs.existsSync(fp)) return fp;
  const buf = await store.getBuffer(`media-added/${file}`).catch(() => null);
  if (!buf) return null;
  fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(fp, buf);
  return fp;
}
router.get('/media/added/:file', async (req, res) => {
  if (!FILE.test(req.params.file)) return res.status(400).end();
  const fp = await haveImage(req.params.file);
  if (!fp) return res.status(404).end();
  res.set({ 'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff' });
  res.type(TYPE[req.params.file.split('.').pop()]).sendFile(fp);
});
/** 화면이 보낸 그림 주소 → 쓸 주소. lg.com 의 그림이거나 여기에 올린 것만 */
async function imageUrl(req, u) {
  const s = String(u || '').trim(); if (!s) return '';
  if (M.lgPic(s)) return s;
  const m = /\/media\/added\/([\w.]+)$/.exec(s);
  return m && FILE.test(m[1]) && await haveImage(m[1]) ? `${publicBase(req)}/media/added/${m[1]}` : null;
}

// ── 캡처의 기록 ──
async function lgOf(j, row) {
  const x = jobs.at(j, row), it = x.j && x.j.items.find((y) => y.row === x.row);
  if (!it || it.bundle || !it.slug) return null;
  const R = require('./review'), v = await R.itemViewSaved(it.slug, x.j.channel), shot = v && ((v.data && v.data.shot) || v.lgShot);
  if (!shot || !shot.key) return { key: '', lg: null };
  const b = await R.lgBoxes({ shot }).catch(() => null);
  return { key: shot.key, lg: b ? { w: shot.w || 960, ...M.lgView(b, shot.w || 960, shot.top || 0) } : null };
}

// ── 넣기 · 되돌리기 · 다시 시도 ──
const num = (v) => (Number.isFinite(+v) ? Math.max(0, Math.min(1e6, Math.round(+v))) : 0);
async function act(req, j, who) {
  const b = req.body || {}, row = parseInt(b.row, 10);
  if (!(row >= 1)) return { status: 400, error: 'row required' };
  if (b.retry) return jobs.missingRetry(j, row, who);
  if (b.undo) return /^m[0-9a-f]{12}$/.test(b.undo) ? jobs.missingUndo(j, row, b.undo, who) : { status: 400, error: 'bad id' };
  const place = (f) => (!f || typeof f !== 'object' ? null : f.first ? { first: true } : { p: String(f.p || '').slice(0, 200), t: String(f.t || '').slice(0, 80), n: num(f.n) });
  if (b.move) return /^m[0-9a-f]{12}$/.test(b.move) && place(b.after) ? jobs.missingMove(j, row, b.move, place(b.after), who) : { status: 400, error: 'bad id or place' };
  const a = b.add || {}, g = a.box || {};
  const text = String(a.text || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, 4000).trim(), img = await imageUrl(req, a.img);
  if (img === null) return { status: 400, error: 'unknown picture', code: 'bad_image' };
  if (!text && !img) return { status: 400, error: 'nothing to add', code: 'empty' };
  const r = await lgOf(j, row).catch(() => null);
  return jobs.missingAdd(j, row, { id: /^m[0-9a-f]{12}$/.test(a.id || '') ? a.id : 'm' + crypto.randomBytes(6).toString('hex'), text, img, head: String(a.head || '').slice(0, 300), ann: Number.isInteger(a.ann) ? a.ann : 0,
    box: { x: num(g.x), y: num(g.y), w: num(g.w), h: num(g.h) }, after: place(a.after), view: r && r.lg }, who);
}

// ── 주소 ── 작업 화면 · 공유 링크가 같은 일을 한다. 권한: 작업 화면은 auth/roles.js, 공유 링크는 여기서 (bulk-share.js 와 같은 규칙)
const S = require('./bulk-share');
const jobGate = async (req, res, next) => {
  const j = await jobs.getJob(req.params.job);
  if (!j || !j.check) return res.status(404).json({ error: 'job not found' });
  res.set('Cache-Control', 'no-store'); req.mj = j; next();
};
const shareGate = (cap) => (req, res, next) => {
  const j = req.share.j, no = cap && (Array.isArray(cap) ? cap.map((c) => S.capDenial(req, j, c)).reduce((x, y) => x && y) : S.capDenial(req, j, cap));
  if (no) return res.status(no.status).json(no);
  req.mj = j; next();
};
const send = (res, p) => p.catch((e) => { console.warn('[bulk-missing]', e.message); return { status: 503, error: 'could not do this now', code: 'sys' }; })
  .then((r) => (!r ? res.status(404).json({ error: 'row not found' }) : r.error ? res.status(r.status || 400).json({ error: r.error, code: r.code }) : res.json(r)));
const look = (req, res) => send(res, lgOf(req.mj, parseInt(req.query.row, 10)));
const image = (req, res) => send(res, saveImage((req.body || {}).data).then((r) => (r.error ? r : { src: `${publicBase(req)}/media/added/${r.file}` })));
const change = (req, res) => {
  const w = require('./auth/guard').actorOf(req), by = String(w.by || (req.body || {}).by || '').trim().slice(0, 120);
  if (req.share && !by) return res.status(400).json({ error: 'name required', code: 'name_required' });
  return send(res, act(req, req.mj, { by, org: w.org, actor: w.actor, ...(req.share ? { via: 'share', share: req.share.rec.id } : {}) }));
};
router.get('/api/v1/bulk/jobs/:job/missing', jobGate, look);
router.post('/api/v1/bulk/jobs/:job/missing/image', jobGate, image);
router.post('/api/v1/bulk/jobs/:job/missing', jobGate, change);
router.get('/api/v1/share/:token/missing', S.gate, shareGate(null), look);
router.post('/api/v1/share/:token/missing/image', S.gate, shareGate(['build', 'review.changes']), image);
router.post('/api/v1/share/:token/missing', S.gate, shareGate('build'), change);

module.exports = { router, saveImage, imageUrl, DIR, _kindOf: kindOf };
