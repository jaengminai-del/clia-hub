/**
 * listing-routes.js — 제품별 "리스팅 문구" 저장·버전 관리 (2026-10-26)
 *
 * 문구 5종: promotion(맨 위) · details · delivery · aftercare · returns(맨 아래) — eBay·Lazada HTML 에 자동 부착,
 * Shopee 는 설명란 텍스트 복사. 제품당 1세트(세 마켓 공통), 템플릿은 법인 + 제품군 단위.
 * 저장: 버킷 listing-texts/ (+ 로컬 data/listing-texts 캐시). 버전은 쌓이고, 사용자가 직접 지울 때만 삭제.
 *
 *   GET  /api/v1/listing?url=                    → { record, current }         (제품 문구 · 현재 버전)
 *   POST /api/v1/listing {url, corp, category, title, fields, titles, note, by, from}  → 새 버전
 *   POST /api/v1/listing/pin {url, v|null}       → 특정 버전 고정 (null = 최신 버전 사용)
 *   POST /api/v1/listing/delete {url, v}         → 버전 삭제 (고정된 버전이면 최신 버전 사용으로 돌아감)
 *   GET  /api/v1/listing/draft?url=              → { details } 제품 상세 초안 (LG.com 원문)
 *   GET  /api/v1/listing/text?url=               → Shopee 설명란용 일반 텍스트
 *   GET  /api/v1/listing/index?corp=             → 문구가 저장된 제품 목록 (다른 제품에서 가져오기)
 *   GET  /api/v1/listing-templates?corp=         → 템플릿 목록
 *   GET  /api/v1/listing-template?corp=&category=  → 템플릿 (버전 포함)
 *   POST /api/v1/listing-template {corp, category, fields, titles, note, by, from} → 새 버전
 *
 * currentFor(url) — 1차 컨텐츠 생성이 붙일 현재 문구 {fields, titles} (없으면 null)
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const store = require('./crawl-store');

const DIR = process.env.LISTING_TEXTS_DIR || path.join(__dirname, 'data', 'listing-texts');
const FIELDS = ['promotion', 'details', 'delivery', 'aftercare', 'returns'];
const CRAWLER_DIR = path.join(__dirname, 'crawler-py');
const slugify = (url) => String(url).trim().replace(/https?:\/\//, '').replace(/[^\p{L}\p{N}_]+/gu, '-').replace(/-+$/, '');
const catKey = (c) => String(c || 'general').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'general';
const corpOk = (c) => /^[a-z_]{2,8}$/.test(c || '');

const people = require('./auth/people');   // names · emails sealed at rest (2026-12-23)
async function readJson(key, strict) {
  const abs = path.join(DIR, key);
  try { return people.parse(fs.readFileSync(abs, 'utf8')); } catch (_) {}
  const buf = await store.getBuffer(`listing-texts/${key}`, strict);
  if (!buf) return null;
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
  try { return people.parse(buf); } catch (_) { return null; }
}
// strict: the bucket first, and a failure is an error (the local copy alone is gone after a deploy)
async function writeJson(key, obj, strict) {
  const abs = path.join(DIR, key);
  const buf = Buffer.from(people.stringify(obj, 1));
  if (strict) await store.putBuffer(`listing-texts/${key}`, buf, 'application/json');
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
  if (!strict) await store.putBuffer(`listing-texts/${key}`, buf, 'application/json').catch((e) => console.warn('[listing] 버킷 저장 실패', key, e.message));
}

const clean = (fields) => Object.fromEntries(FIELDS.map((k) => [k, String((fields || {})[k] || '').slice(0, 20000)]));
const cleanTitles = (t) => Object.fromEntries(FIELDS.map((k) => [k, String((t || {})[k] || '').slice(0, 120)]).filter(([, v]) => v));
const current = (rec) => (rec && rec.versions && rec.versions.length)
  ? (rec.versions.find((v) => v.v === rec.pinned) || rec.versions[rec.versions.length - 1]) : null;

function addVersion(rec, body) {
  // 지운 번호는 다시 쓰지 않는다 (maxV = 지금까지 발급한 가장 큰 번호)
  const v = Math.max(rec.maxV || 0, rec.versions.length ? rec.versions[rec.versions.length - 1].v : 0) + 1;
  rec.maxV = v;
  rec.versions.push({ v, at: new Date().toISOString(), by: String(body.by || '').slice(0, 40), note: String(body.note || '').slice(0, 200),
                      from: body.from ? String(body.from).slice(0, 200) : undefined, fields: clean(body.fields), titles: cleanTitles(body.titles) });
  return v;
}

async function currentFor(url) {
  if (!url) return null;
  const rec = await readJson(`products/${slugify(url)}.json`);
  const cur = current(rec);
  if (!cur || !FIELDS.some((k) => (cur.fields[k] || '').trim())) return null;
  return { fields: cur.fields, titles: cur.titles || {}, v: cur.v, ...(typeof cur.sg === 'string' ? { sg: cur.sg } : {}) };
}

// ── Singapore: the whole text as one version (2026-12-22, sg-listing.js) ──
let lock = Promise.resolve();   // one save at a time: record and index are read, changed and written back
const locked = (fn) => { const r = lock.then(fn); lock = r.catch(() => {}); return r; };
const indexKey = (corp) => `index-${corp || 'all'}.json`;
/** the version in use, looked up through the index — most products have none, and asking the bucket for each of them would be slow */
async function savedVersion(url) {
  const slug = slugify(url), known = await indexRow(slug);
  if (!known && !fs.existsSync(path.join(DIR, `products/${slug}.json`))) return null;
  const rec = await readJson(`products/${slug}.json`, true);
  if (!rec && known) throw new Error('saved text could not be read');   // never treat it as "nothing saved" and write over it
  const cur = current(rec);
  return cur && (typeof cur.sg === 'string' || FIELDS.some((k) => (cur.fields[k] || '').trim())) ? cur : null;
}
let idxAt = 0, idxNone = false;
async function indexRow(slug) {
  if (idxNone && Date.now() - idxAt < 60 * 1000) return null;   // no Singapore index yet: ask the bucket once a minute, not once per product
  const idx = await readJson(indexKey('sg'), true); idxNone = !idx; idxAt = Date.now();
  return (idx || {})[slug] || null;
}
async function eachOf(list, n, fn) {
  const out = new Array(list.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) { const k = i++; try { out[k] = await fn(list[k]); } catch (e) { out[k] = { error: e.message }; } } }));
  return out;
}
/** many products, one new version each → [{ v, pin }] · { error }. The index is written once. */
const saveVersions = (list) => locked(async () => {
  if (!list.length) return [];
  const idx = (await readJson(indexKey('sg'), true)) || {};
  const res = await eachOf(list, 8, async (b) => {
    const slug = slugify(b.url), key = `products/${slug}.json`, was = await readJson(key, true);
    if (!was && idx[slug]) throw new Error('saved text could not be read');
    const rec = was || { kind: 'product', slug, url: b.url, versions: [], pinned: null }, pin = rec.pinned == null ? null : rec.pinned;
    Object.assign(rec, { corp: 'sg', category: b.category || rec.category || '', title: b.title || rec.title || '' });
    const v = addVersion(rec, b), last = rec.versions[rec.versions.length - 1];
    Object.assign(last, { sg: b.sg, ok: b.ok || [] });
    rec.pinned = null;   // what was just saved is what is used
    await writeJson(key, rec, true);
    idx[slug] = { url: rec.url, title: rec.title, category: rec.category, v, at: last.at };
    return { v, pin };
  });
  await writeJson(indexKey('sg'), idx, true); idxNone = false;
  return res;
});
/** undo: take back the version just saved — only while it is still the newest → [{ ok }] */
const dropVersions = (list) => locked(async () => {
  const idx = (await readJson(indexKey('sg'), true)) || {};
  const res = await eachOf(list, 8, async ({ url, v, pin }) => {
    const slug = slugify(url), key = `products/${slug}.json`, rec = await readJson(key, true), last = rec && rec.versions[rec.versions.length - 1];
    if (!last || last.v !== v) return { ok: false };
    rec.maxV = Math.max(rec.maxV || 0, v); rec.versions.pop();
    rec.pinned = rec.versions.some((x) => x.v === pin) ? pin : null;
    await writeJson(key, rec, true);
    const now = rec.versions[rec.versions.length - 1];
    if (now) idx[slug] = { url: rec.url, title: rec.title, category: rec.category, v: now.v, at: now.at }; else delete idx[slug];
    return { ok: true };
  });
  await writeJson(indexKey('sg'), idx, true);
  return res;
});

function plainText(listing) {
  if (listing && typeof listing.sg === 'string') return listing.sg + '\n';
  const T = { promotion: 'Promotion Details', details: 'Product Details', delivery: 'Delivery & Installation Notice',
              aftercare: 'After Care Service Information', returns: 'Terms & Conditions for Return Policy' };
  const titles = { ...T, ...Object.fromEntries(Object.entries((listing && listing.titles) || {}).filter(([, v]) => v)) };
  const parts = FIELDS.filter((k) => ((listing && listing.fields[k]) || '').trim()).map((k) => `${titles[k]}:\n\n${listing.fields[k].trim()}`);
  return parts.length ? parts.join('\n\n\n\n') + '\n' : '';
}

// ── 결과물에 넣는 모양 (2026-11-25) ──
// 태국: 크롤 때 자동으로 만든 PDP 요약이 Product details 자리. 사용자가 Product details 를 저장했으면 그 글이 요약 대신 맨 위에 들어간다
//   (/api/v1/pdp-summary 가 그 글을 돌려준다 — 빌더 복사 · ZIP · 벌크 모두 같은 곳에서 받는다). 그래서 태국은 아래쪽에 Product details 를 또 넣지 않는다.
// 싱가포르 등: 지금 규칙 그대로 — Promotion 은 위, Product details · Delivery · After care · Returns 는 아래
const isTh = (u) => /lg\.com\/th\//i.test(String(u || ''));
const TITLES = { promotion: 'Promotion Details', details: 'Product Details', delivery: 'Delivery & Installation Notice',
                 aftercare: 'After Care Service Information', returns: 'Terms & Conditions for Return Policy' };
const titlesOf = (listing) => ({ ...TITLES, ...Object.fromEntries(Object.entries((listing && listing.titles) || {}).filter(([, v]) => v)) });
const escH = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// 저장한 Product details(● 제목 · - 들여쓰기) → PDP 요약과 같은 모양의 HTML (Lazada · eBay 맨 위)
function detailsHtml(text) {
  const F = "font-family:'LGEIText','LG EI Text','LINESeedSansTH',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;";
  const rows = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    if (/^●/.test(l)) return `<h3 style="${F}font-weight:700;font-size:18px;line-height:1.5;color:#111111;margin:14px 0 6px 0;">${escH(l.replace(/^●\s*/, ''))}</h3>`;
    if (/^-/.test(l)) return `<p style="${F}font-size:16px;line-height:1.6;color:#333333;margin:0 0 6px 16px;">${escH(l.replace(/^-\s*/, ''))}</p>`;
    return `<p style="${F}font-size:16px;line-height:1.6;color:#333333;margin:0 0 8px 0;">${escH(l)}</p>`;
  });
  return `<div class="lg-pdp-summary" style="max-width:1000px;margin:0 auto;padding:24px 20px;box-sizing:border-box;">${rows.join('')}</div>`;
}
// Shopee 설명 글: 위(Promotion) · 아래(나머지 — 태국은 Product details 제외). 가운데에 요약 · 이미지 주소가 들어간다
function shopeeParts(listing, url) {
  if (!listing) return { top: '', bottom: '' };
  // Singapore: the text as written, then the image URLs. Shopee does not count URL lines there, so no image is dropped for length (bulk-shopee.js)
  if (typeof listing.sg === 'string') return { top: listing.sg, bottom: '', max: require('./bulk-shopee').CELL_MAX };
  const T = titlesOf(listing), f = listing.fields || {};
  const block = (k) => ((f[k] || '').trim() ? `${T[k]}:\n\n${f[k].trim()}` : '');
  const bottomKeys = (isTh(url) ? [] : ['details']).concat(['delivery', 'aftercare', 'returns']);
  return { top: block('promotion'), bottom: bottomKeys.map(block).filter(Boolean).join('\n\n') };
}
// 결과물(렌더러)에 넘길 문구: 태국은 Product details 를 빼고 (맨 위 요약 자리에 들어가므로)
function forRender(listing, url) {
  if (!listing || !isTh(url)) return listing;
  const fields = { ...listing.fields, details: '' };
  return Object.values(fields).some((v) => (v || '').trim()) ? { ...listing, fields } : null;
}

const router = express.Router();
router.get('/api/v1/listing/shopee', async (req, res) => {
  const url = String(req.query.url || '');
  if (!/^https?:\/\/(www\.)?lg\.com\//i.test(url)) return res.status(400).json({ error: 'LG.com url required' });
  res.json(shopeeParts(await currentFor(url), url));
});

router.get('/api/v1/listing', async (req, res) => {
  if (typeof req.query.url !== 'string') return res.status(400).json({ error: 'url required' });
  const rec = await readJson(`products/${slugify(req.query.url)}.json`);
  res.json({ record: rec, current: current(rec) });
});

router.post('/api/v1/listing', async (req, res) => {
  const b = req.body || {};
  if (typeof b.url !== 'string' || !b.url) return res.status(400).json({ error: 'url required' });
  const slug = slugify(b.url);
  const rec = (await readJson(`products/${slug}.json`)) || { kind: 'product', slug, url: b.url, versions: [], pinned: null };
  Object.assign(rec, { corp: b.corp || rec.corp || '', category: b.category || rec.category || '', title: b.title || rec.title || '' });
  const v = addVersion(rec, b);
  await writeJson(`products/${slug}.json`, rec);
  const idx = (await readJson(`index-${rec.corp || 'all'}.json`)) || {};
  idx[slug] = { url: rec.url, title: rec.title, category: rec.category, v, at: rec.versions[rec.versions.length - 1].at };
  await writeJson(`index-${rec.corp || 'all'}.json`, idx);
  res.json({ ok: true, v, record: rec, current: current(rec) });
});

router.post('/api/v1/listing/pin', async (req, res) => {
  const { url, v = null } = req.body || {};
  const slug = slugify(url || '');
  const rec = await readJson(`products/${slug}.json`);
  if (!rec) return res.status(404).json({ error: 'no listing' });
  rec.pinned = v == null ? null : Number(v);
  await writeJson(`products/${slug}.json`, rec);
  res.json({ ok: true, record: rec, current: current(rec) });
});

router.post('/api/v1/listing/delete', async (req, res) => {
  const { url, v } = req.body || {};
  const slug = slugify(url || '');
  const rec = await readJson(`products/${slug}.json`);
  if (!rec) return res.status(404).json({ error: 'no listing' });
  const i = rec.versions.findIndex((x) => x.v === Number(v));
  if (i < 0) return res.status(404).json({ error: 'no such version' });
  rec.maxV = Math.max(rec.maxV || 0, ...rec.versions.map((x) => x.v));
  rec.versions.splice(i, 1);
  if (rec.pinned === Number(v)) rec.pinned = null;
  await writeJson(`products/${slug}.json`, rec);
  // 다른 제품에서 가져오기 목록: 남은 최신 버전으로 갱신, 다 지웠으면 빼기
  const idxKey = `index-${rec.corp || 'all'}.json`;
  const idx = (await readJson(idxKey)) || {};
  const last = rec.versions[rec.versions.length - 1];
  if (last) idx[slug] = { url: rec.url, title: rec.title, category: rec.category, v: last.v, at: last.at };
  else delete idx[slug];
  await writeJson(idxKey, idx);
  res.json({ ok: true, record: rec, current: current(rec) });
});

router.get('/api/v1/listing/draft', (req, res) => {
  if (typeof req.query.url !== 'string') return res.status(400).json({ error: 'url required' });
  const out = path.join(CRAWLER_DIR, 'out', slugify(req.query.url));
  if (!fs.existsSync(path.join(out, 'mirror.json'))) return res.status(404).json({ error: 'mirror not ready — crawl first' });
  const venv = path.join(CRAWLER_DIR, '.venv', 'bin', 'python');
  const py = process.env.CRAWLER_PYTHON || (fs.existsSync(venv) ? venv : 'python3');
  execFile(py, ['listing_draft.py', out], { cwd: CRAWLER_DIR, env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, maxBuffer: 8 * 1024 * 1024 },
    (err, stdout, stderr) => {
      if (err) return res.status(500).json({ error: String(stderr || err.message).slice(0, 300) });
      try { res.json(JSON.parse(stdout)); } catch (e) { res.status(500).json({ error: 'bad draft output' }); }
    });
});

router.get('/api/v1/listing/text', async (req, res) => {
  const cur = await currentFor(req.query.url);
  res.json({ text: cur ? plainText(cur) : '', v: cur ? cur.v : null });
});

router.get('/api/v1/listing/index', async (req, res) => {
  const corp = corpOk(req.query.corp) ? req.query.corp : 'all';
  res.json((await readJson(`index-${corp}.json`)) || {});
});

router.get('/api/v1/listing-templates', async (req, res) => {
  if (!corpOk(req.query.corp)) return res.status(400).json({ error: 'corp required' });
  res.json((await readJson(`templates/${req.query.corp}/index.json`)) || {});
});

router.get('/api/v1/listing-template', async (req, res) => {
  if (!corpOk(req.query.corp)) return res.status(400).json({ error: 'corp required' });
  const rec = await readJson(`templates/${req.query.corp}/${catKey(req.query.category)}.json`);
  res.json({ record: rec, current: current(rec) });
});

router.post('/api/v1/listing-template', async (req, res) => {
  const b = req.body || {};
  if (!corpOk(b.corp)) return res.status(400).json({ error: 'corp required' });
  const key = catKey(b.category);
  const rec = (await readJson(`templates/${b.corp}/${key}.json`)) || { kind: 'template', corp: b.corp, category: b.category || 'General', versions: [], pinned: null };
  const v = addVersion(rec, b);
  await writeJson(`templates/${b.corp}/${key}.json`, rec);
  const idx = (await readJson(`templates/${b.corp}/index.json`)) || {};
  idx[key] = { category: rec.category, v, at: rec.versions[rec.versions.length - 1].at };
  await writeJson(`templates/${b.corp}/index.json`, idx);
  res.json({ ok: true, v, record: rec, current: current(rec) });
});

module.exports = { titlesOf, savedVersion, saveVersions, dropVersions, router, currentFor, plainText, slugify, isTh, detailsHtml, shopeeParts, forRender };
