/**
 * edits.js — 빌더 편집본 저장 (2026-11-23)
 *
 * 빌더(Shopee/Lazada)에서 고친 설명 HTML 을 제품(크롤 폴더) + 채널별로 저장한다.
 *   crawler-py/out/<slug>/edit-<channel>.html   편집본 (빌더 결과 HTML 그대로, 스크립트·이벤트 속성은 뺌)
 *   crawler-py/out/<slug>/edit-<channel>.json   { at: 저장 시각, crawledAt: 그때 크롤 시각, sig: 그때 LG.com 내용 지문 }
 * 버킷에도 올린다 (재배포 뒤에도 남게). 벌크 엑셀은 편집본이 있으면 그 HTML 로 채운다 (bulk-jobs.contentFor).
 *
 *   GET    /api/v1/edits?url=&channel=          → { html, at, crawledAt } | null (편집본 없음)
 *   PUT    /api/v1/edits  { url, channel, html } → { at }
 *   DELETE /api/v1/edits?url=&channel=          → { ok }   (원본으로)
 *   GET    /api/v1/edits/list?channel=          → { edits: { <slug>: { at, changed } } }
 *   POST   /api/v1/edits/keep { url, channel }  → 편집본 그대로 쓰기 (바뀐 LG.com 내용을 확인함)
 *
 * LG.com 바뀜 (2026-11-23): 편집본은 다시 크롤해도 덮어쓰지 않고 계속 쓰인다 — 그래서 새 크롤 내용이 묻힐 수 있다.
 * 저장할 때 크롤 데이터의 '내용 지문'(제목 · 글 · 스펙 · 이미지 파일)을 함께 두고, 지금 지문과 다르면 changed.
 * 크롤 시각만 바뀌고 내용이 같으면 표시하지 않는다. 사용자가 '새 내용으로 다시 편집'(DELETE) 또는
 * '편집본 그대로 쓰기'(keep — 지문을 지금 것으로)를 고를 때까지 changed 로 남는다.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const store = require('./crawl-store');

const router = express.Router();
const CHANNELS = new Set(['shopee', 'lazada', 'tiktok']);   // tiktok (2026-12-07): 빌더는 Lazada 와 같은 내용
const MAX_HTML = 4 * 1024 * 1024;
const cr = () => require('./crawler-routes');
const readJson = (fp) => { try { return JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (_) { return null; } };

// 크롤 데이터의 LG.com 내용 지문 — 제목 · 섹션 글 · 스펙 · 이미지 파일 이름 (주소의 크기·쿼리 차이, 사람이 고른 동영상 장면은 빼고)
const imgKey = (u) => String(u || '').split('?')[0].replace(/\/jcr:content\/.*$/, '').split('/').pop().toLowerCase().replace(/[._-]\d{2,4}x\d{2,4}/g, '');
const normTx = (t) => String(t || '').replace(/\s+/g, ' ').trim();
function contentSig(dir) {
  const m = readJson(path.join(dir, 'mirror.json'));
  if (!m) return '';
  const media = (x) => imgKey(x.poster_original || x.pc_url || x.unified_url || x.mobile_url);
  const body = {
    t: normTx(m.product_title),
    s: (m.sections || []).map((s) => [s.component_id || '', normTx(s.text), normTx(s.group_heading),
      (s.specs || []).map((x) => [normTx(x.label), normTx(x.value)]), (s.media || []).map(media)]),
    g: (m._gallery || []).map(media),
  };
  return require('crypto').createHash('sha1').update(JSON.stringify(body)).digest('hex').slice(0, 16);
}
const changedOf = (dir, meta) => !!(meta && meta.sig && meta.sig !== contentSig(dir));

// LG.com 제품 주소 → 크롤 폴더 (크롤한 제품만)
function productDir(url) {
  if (!/^https:\/\/www\.lg\.com\/[a-z]{2}(?:_[a-z]{2})?\/\S+$/i.test(String(url || ''))) return null;
  const dir = path.join(cr().OUT_DIR, cr().slugify(url));
  return fs.existsSync(path.join(dir, 'mirror.json')) ? dir : null;
}
const files = (dir, ch) => ({ html: path.join(dir, `edit-${ch}.html`), meta: path.join(dir, `edit-${ch}.json`) });

// 빌더 미리보기에 다시 넣는 HTML 이라 실행되는 것은 뺀다 (스크립트 · iframe · on* 속성 · javascript: 주소)
function clean(html) {
  return String(html)
    .replace(/<(script|iframe|object|embed)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(script|iframe|object|embed)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+contenteditable(\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1=$2#$2');
}

/** 벌크 · 빌더 공용: 그 제품·채널의 편집본 (없으면 null) */
function getEdit(slugOrDir, channel) {
  if (!CHANNELS.has(channel)) return null;
  const dir = path.isAbsolute(slugOrDir) ? slugOrDir : path.join(cr().OUT_DIR, path.basename(String(slugOrDir || '')));
  const f = files(dir, channel);
  if (!fs.existsSync(f.html)) return null;
  const meta = readJson(f.meta) || {};
  const src = readJson(path.join(dir, 'source.json')) || {};
  return { html: fs.readFileSync(f.html, 'utf8'), ...meta, changed: changedOf(dir, meta), crawledAtNow: src.crawled_at ? Math.round(src.crawled_at * 1000) : 0 };
}

/** 채널의 편집본이 있는 제품 목록 { slug: { at, changed } } */
function listEdits(channel) {
  const out = {};
  if (!CHANNELS.has(channel)) return out;
  let names = [];
  try { names = fs.readdirSync(cr().OUT_DIR); } catch (_) { return out; }
  for (const slug of names) {
    const dir = path.join(cr().OUT_DIR, slug), f = files(dir, channel);
    if (!fs.existsSync(f.html)) continue;
    const meta = readJson(f.meta) || {};
    out[slug] = { at: meta.at || 0, changed: changedOf(dir, meta) };
  }
  return out;
}

function args(req) {
  const q = { ...req.query, ...(req.body || {}) };
  const channel = String(q.channel || '');
  if (!CHANNELS.has(channel)) return { error: 'channel must be shopee, lazada or tiktok', status: 400 };
  const dir = productDir(q.url);
  if (!dir) return { error: 'product not crawled (LG.com product URL required)', status: 404 };
  return { channel, dir, f: files(dir, channel) };
}

router.get('/api/v1/edits/list', (req, res) => res.json({ edits: listEdits(String(req.query.channel || '')) }));

router.get('/api/v1/edits', (req, res) => {
  const a = args(req);
  if (a.error) return res.status(a.status).json({ error: a.error });
  const e = getEdit(a.dir, a.channel);
  res.json(e || null);   // 편집본이 없는 것은 오류가 아니다 — 빌더를 열 때마다 콘솔에 404 가 남았다 (2026-12-24)
});

/** 편집본 지우기 — 다시 크롤 데이터로 만든 PDP 로 */
async function removeEdit(dir, channel) {
  const f = files(dir, channel);
  for (const fp of [f.html, f.meta]) fs.rmSync(fp, { force: true });
  await store.removePaths([f.html, f.meta]).catch(() => {});
  console.log(`[edits] removed ${path.basename(dir)} ${channel}`);
}
// 되돌리기 (fix-snapshots.js, 2026-12-30): 저장된 그대로 읽고 그대로 다시 쓴다 (고친 사람 · 시각 · LG.com 지문까지)
const rawEdit = (dir, ch) => { const f = files(dir, ch); return fs.existsSync(f.html) ? { html: fs.readFileSync(f.html, 'utf8'), meta: readJson(f.meta) } : null; };
/** 그 편집본인지 알아보는 표 — 그 뒤 누가 다시 저장하거나 지웠으면 달라진다 */
const editMark = (e) => (e ? `${(e.meta && e.meta.at) || 0}:${require('crypto').createHash('sha256').update(e.html).digest('hex').slice(0, 20)}` : '');
async function putRaw(dir, ch, e) {   // 버킷까지 바뀌지 않으면 오류 — 재배포 뒤 되돌리기 전 것이 살아나지 않게
  const f = files(dir, ch), sure = (n, want) => { if (store.enabled() && n < want) throw new Error('bucket did not take the restored PDP'); };
  if (!e) { for (const fp of [f.html, f.meta]) fs.rmSync(fp, { force: true }); return sure(await store.removePaths([f.html, f.meta]), 1); }
  fs.writeFileSync(f.html, e.html);
  if (e.meta) fs.writeFileSync(f.meta, JSON.stringify(e.meta)); else fs.rmSync(f.meta, { force: true });
  sure(await store.pushPaths([f.html, f.meta]), e.meta ? 2 : 1);
}
/** 저장할 수 없는 HTML 이면 { error, status } */
const badHtml = (raw) => { const html = clean(raw || ''); return !html.trim() ? { error: 'html required', status: 400 } : html.length > MAX_HTML ? { error: 'edit too large', status: 413 } : null; };
/** 편집본 저장 (빌더 PUT · 벌크 Fix 저장 공용) — dir: 크롤 폴더 */
async function putEdit(dir, channel, raw, who) {
  if (!CHANNELS.has(channel) || !dir) return { error: 'channel must be shopee, lazada or tiktok', status: 400 };
  const bad = badHtml(raw); if (bad) return bad;
  const html = clean(raw || '');
  const f = files(dir, channel);
  const src = readJson(path.join(dir, 'source.json')) || {};
  const meta = { at: (who && who.at) || Date.now(), crawledAt: src.crawled_at ? Math.round(src.crawled_at * 1000) : 0, sig: contentSig(dir),
    ...(who && who.by ? { by: String(who.by).slice(0, 120), ...(who.org ? { org: String(who.org).slice(0, 60) } : {}) } : {}),   // 고친 사람 (2026-12-10)
    ...(who && who.base ? { base: String(who.base).slice(0, 40) } : {}) };   // 벌크 검토에서 빠진 것을 넣어 생긴 편집본: 넣기 전 HTML 의 지문 (2026-12-24, bulk-jobs.js missingUndo)
  fs.writeFileSync(f.html, html);
  fs.writeFileSync(f.meta, JSON.stringify(meta));
  await store.pushPaths([f.html, f.meta]).catch(() => {});
  console.log(`[edits] saved ${path.basename(dir)} ${channel} (${html.length} chars)`);
  return { meta };
}

// 벌크 작업 안에서 연 빌더(bulk.js openEditor — 주소에 &job=)가 저장하면 그 작업 Activity 에 「수정」 한 줄 (2026-12-10).
//   빌더는 고치지 않는다: 빌더 화면 주소(Referer)의 job 을 읽고, 그 작업에 이 제품이 있을 때만 남긴다
async function logBulkEdit(req, a, who) {
  let job = '';
  try { job = new URL(String(req.get('referer') || '')).searchParams.get('job') || ''; } catch (_) { return; }
  if (!/^[0-9a-f]{16}$/.test(job)) return;
  let j = await require('./bulk-jobs').getJob(job);
  if (j && j.isGroup) j = j.kids[a.channel] || null;   // 통합 업로드: 그 마켓플레이스의 작업에 남긴다
  const slug = path.basename(a.dir), its = j ? j.items.filter((x) => x.slug === slug || (x.bundle || []).some((y) => y.slug === slug)) : [];
  if (!its.length || (j.channel && j.channel !== a.channel)) return;
  await require('./review-log').append([{ job: j.id, rows: its.map((x) => x.row), slug, model: its[0].model || '', channel: a.channel, action: 'edit', by: who.by || '', org: who.org, actor: who.actor, via: 'direct' }]);
}
router.put('/api/v1/edits', async (req, res) => {
  const a = args(req);
  if (a.error) return res.status(a.status).json({ error: a.error });
  const who = require('./auth/guard').actorOf(req);
  const r = await putEdit(a.dir, a.channel, (req.body || {}).html, who);
  if (r.error) return res.status(r.status).json({ error: r.error });
  logBulkEdit(req, a, who).catch(() => {});
  res.json({ ...r.meta, changed: false });
});

// 편집본 그대로 쓰기 — 바뀐 LG.com 내용을 확인했으니 지문을 지금 것으로 (다음에 또 바뀌면 다시 표시)
router.post('/api/v1/edits/keep', async (req, res) => {
  const a = args(req);
  if (a.error) return res.status(a.status).json({ error: a.error });
  const meta = readJson(a.f.meta);
  if (!meta || !fs.existsSync(a.f.html)) return res.status(404).json({ error: 'no saved edit', code: 'none' });
  Object.assign(meta, { sig: contentSig(a.dir), keptAt: Date.now() });
  fs.writeFileSync(a.f.meta, JSON.stringify(meta));
  await store.pushPaths([a.f.meta]).catch(() => {});
  res.json({ ...meta, changed: false });
});

router.delete('/api/v1/edits', async (req, res) => {
  const a = args(req);
  if (a.error) return res.status(a.status).json({ error: a.error });
  await removeEdit(a.dir, a.channel);
  res.json({ ok: true });
});

module.exports = { rawEdit, editMark, putRaw, badHtml, router, getEdit, putEdit, removeEdit, productDir, listEdits, clean, contentSig };
