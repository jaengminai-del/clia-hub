/*
 * img-thumb.js — 허브 상품 상세 Feature Content 탭의 작은 썸네일 (2026-11-30)
 *
 * 탭이 lg.com 원본(1600×720 · 1920×720 …)을 그대로 받아 200px 칸에 줄여 보여 주던 것 → 칸 크기 2배쯤의 WebP 를 만들어 준다.
 *   GET /api/v1/img-thumb?url=<https://www.lg.com/...>&w=<160|240|320|400|480>
 *     원본은 image-cache.js 의 사본(로컬 → 버킷 → lg.com)으로 받고, w×w 상자 안에 맞춰 줄인다 (preview_worker.py, Pillow).
 *     만든 것은 로컬 media-cache/img-thumb/ + 버킷 media-img-thumb/ 에 두어 재배포 뒤에도 다시 만들지 않는다.
 *     1.5초 안에 준비되지 않거나 못 만들면 lg.com 원본으로 보낸다(예전과 같은 길, 만들기는 뒤에서 계속). 없어진 이미지는 404.
 *   ensureMirror(mirrorPath)  크롤이 끝난 제품의 Feature 이미지를 미리 만들어 둔다 (처음 여는 사람도 바로 받게)
 * 크게 보기(openLB)는 원본 그대로 — 여기는 목록 칸만.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./crawl-store');
const imgCache = require('./image-cache');
const preview = require('./slice-preview');

const WIDTHS = [160, 240, 320, 400, 480];
const DEFAULT_W = 320;   // 허브 Feature 칸(clia/index.html FEAT_THUMB_W)과 같은 값 — 6열 칸 ~138px 의 2배쯤
const api = { DIR: path.join(__dirname, 'media-cache', 'img-thumb'), resize: preview.run, WAIT: 1500 };

const pickW = (v) => (WIDTHS.includes(+v) ? +v : DEFAULT_W);
const keyOf = (u, w) => `${crypto.createHash('sha1').update(u.href).digest('hex')}-${w}.webp`;

const making = new Map();   // 같은 썸네일을 동시에 두 번 만들지 않게
// 썸네일 파일 경로 (만들어 두고). 원본이 없어졌으면 gone 오류
function make(value, wIn) {
  const u = imgCache.lgUrl(value);
  if (!u) return Promise.reject(Object.assign(new Error('lg.com https image URL only'), { status: 400 }));
  const w = pickW(wIn), name = keyOf(u, w), dst = path.join(api.DIR, name);
  if (fs.existsSync(dst)) return Promise.resolve(dst);
  if (making.has(name)) return making.get(name);
  const job = (async () => {
    fs.mkdirSync(api.DIR, { recursive: true });
    const kept = await store.getBuffer(`media-img-thumb/${name}`).catch(() => null);   // 재배포 뒤: 버킷에 있으면 그대로
    if (kept && kept.length) { fs.writeFileSync(`${dst}.part`, kept); fs.renameSync(`${dst}.part`, dst); return dst; }
    const { buf } = await imgCache.get(u.href);
    const src = `${dst}.src`;
    fs.writeFileSync(src, buf);
    try { await api.resize({ src, dst, w, h: w, fmt: 'webp' }); } finally { fs.rmSync(src, { force: true }); }
    store.putBuffer(`media-img-thumb/${name}`, fs.readFileSync(dst), 'image/webp').catch((e) => console.warn('[img-thumb] 버킷 업로드 실패', name, e.message));
    return dst;
  })().finally(() => making.delete(name));
  making.set(name, job);
  return job;
}

// 허브(crwlFromMirror)가 Feature 카드로 쓰는 이미지: 글이 있는 섹션마다 첫 사진 (아이콘 · 동영상 · 면책 섹션 빼고)
function featureImages(mirror) {
  const isImg = (x) => x && x.pc_url && x.type !== 'video' && x.role !== 'icon';
  const out = [];
  for (const s of (mirror && mirror.sections) || []) {
    if (/disclaimer/i.test(String(s.order))) continue;
    const img = (s.media || []).find(isImg);
    if (img && s.text && imgCache.lgUrl(img.pc_url)) out.push(img.pc_url);
  }
  return [...new Set(out)];
}

/** 크롤이 끝난 제품의 Feature 썸네일을 미리 — 한 장씩 (lg.com 받기는 image-cache 의 동시 제한을 따른다). 실패해도 예외 없음 */
async function ensureMirror(mirrorPath, w = DEFAULT_W) {
  let m = null;
  try { m = JSON.parse(fs.readFileSync(mirrorPath, 'utf8')); } catch (_) { return 0; }
  let n = 0;
  for (const url of featureImages(m)) { if (await make(url, w).then(() => true, () => false)) n++; }
  return n;
}

// 썸네일이 WAIT 안에 준비되지 않으면(처음 보는 이미지 · lg.com 이 서버를 막는 중) 기다리게 하지 않고 lg.com 원본으로 보낸다 — 예전과 같은 길.
//   만들기는 뒤에서 계속하므로 다음 방문부터 썸네일 (로컬 시험: lg.com 이 서버를 막자 사본 받기 재시도로 한 장 16~32초)
const router = express.Router();
router.get('/api/v1/img-thumb', async (req, res) => {
  const orig = imgCache.lgUrl(req.query.url);
  const toOrig = () => res.set('Cache-Control', 'no-store').redirect(302, orig.href);
  try {
    const job = make(req.query.url, req.query.w);
    const abs = await Promise.race([job, new Promise((r) => setTimeout(r, api.WAIT, null))]);
    if (!abs) { job.catch(() => {}); return toOrig(); }
    res.set({ 'Cache-Control': 'public, max-age=2592000', 'Access-Control-Allow-Origin': '*' });
    res.type('image/webp').sendFile(abs);
  } catch (e) {
    if (e.status === 400) return res.status(400).type('text/plain').send(e.message);
    if (e.gone) return res.status(404).type('text/plain').send(e.message);
    console.warn(`[img-thumb] 못 만듦 ${String(req.query.url).slice(0, 160)} — ${e.message}`);
    toOrig();
  }
});

module.exports = Object.assign(api, { router, make, ensureMirror, featureImages, WIDTHS, DEFAULT_W });
