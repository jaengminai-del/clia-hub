/**
 * sg-listing.js — Shopee / Lazada Singapore: the whole product text of one product, written in the hub before a marketplace is chosen (2026-12-22).
 *
 * Same text rules as the bulk 「Write PDP info」 screen (sg-text.js · sg-draft.js), for products made one by one:
 *   GET  /api/v1/sg-text?country=sg[&slug=]  → { auto, products: [{ slug, model, grp, saved, text, fixed, marks, sections, notes }] }
 *   POST /api/v1/sg-text { country: 'sg', slug, text }                       → save one (what is left to check counts as seen)
 *   POST /api/v1/sg-text { country: 'sg', slugs, section, body, add }        → one people's section on many products
 *   POST /api/v1/sg-text { country: 'sg', undo: [{ slug, v, pin }] }         → take those versions back
 *   Every POST answers { products } with the new state of the products it touched.
 * Stored as a version of the product info text (listing-routes.js): `sg` is the text itself, `fields` the same words split for Lazada cards.
 * Nothing is saved before a person presses Save, and only saved text goes into an export. No lg.com request, no AI.
 */
const express = require('express');
const path = require('path');
const sg = require('./sg-text');
const D = require('./sg-draft');
const LR = require('./listing-routes');
const { isImgLine, TEXT_MAX } = require('./bulk-shopee');

const MAX = 20000, MANY = 1000;
const tidy = (s) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').split('\n').filter((l) => !isImgLine(l)).join('\n').replace(/\s+$/, '');
const crawled = () => Object.values(require('./bulk-catalog').productIndex().products).filter((p) => p.country === 'sg' && !p.gone && !p.failed && !p.part);   // 실패한 크롤 · 부품은 대상이 아니다 (2026-12-24)
function find(slug) {
  const hit = () => crawled().find((p) => p.slug === slug);
  const p = hit(); if (p) return p;
  require('./bulk-catalog').invalidate();   // crawled a moment ago
  return hit();
}

/** the five-field text people saved before (Product info) → one text */
function fromFields(cur) {
  const T = LR.titlesOf(cur), f = cur.fields || {};
  let s = ['details', 'delivery', 'aftercare', 'returns'].filter((k) => (f[k] || '').trim()).map((k) => `${T[k]}:\n${f[k].trim()}`).join('\n\n');
  if ((f.promotion || '').trim()) s = sg.setSection(s, 'promotion', f.promotion.trim());
  return tidy(s);
}

/** one product now: saved words, or CLIA's first draft */
async function stateOf(p) {
  const dir = path.join(require('./crawler-routes').OUT_DIR, p.slug), cur = await LR.savedVersion(p.url);
  const old = cur && typeof cur.sg !== 'string' ? fromFields(cur) : '';
  const dr = D.forListing(old, p.url, dir);
  let text = cur && typeof cur.sg === 'string' ? cur.sg : dr ? D.insert(old, dr) : old;
  if (sg.on() && !(cur && typeof cur.sg === 'string')) text = sg.build(text, { name: p.title, model: p.model, url: p.url, ...(dr ? { delivery: true } : {}) }).text;
  const f = D.facts(dir), seen = new Set((cur && cur.ok) || []);
  let need = D.needIn(text, dr ? dr.need : ['warranty'], sg.on());
  if (!dr && !D.hasCopy(text)) need = ['copy', ...need];
  if (p.grp === 'AC') need = need.filter((k) => k !== 'returns');   // aircon listings carry no return T&C
  const diff = f ? D.diff(text, f.specs) : [];
  return { p, cur, text, dr, miss: need, all: [...need, ...diff], need: need.filter((k) => !seen.has(D.noteKey(k))), diff: diff.filter((x) => !seen.has(D.noteKey(x))) };
}
function view(s) {
  const sections = {}; for (const k of sg.SECTION_KEYS) sections[k] = sg.getSection(s.text, k);
  return { slug: s.p.slug, model: s.p.model, grp: s.p.grp, saved: !!(s.cur && typeof s.cur.sg === 'string'), text: s.text, sections, miss: s.miss, fixed: sg.fixedRanges(s.text),
    marks: s.dr ? D.marksIn(s.text, s.dr) : [], notes: s.need.length || s.diff.length ? { need: s.need, diff: s.diff } : null };
}
const viewOf = async (p) => { try { return view(await stateOf(p)); } catch (e) { console.warn('[sg-text]', p.slug, e.message); return { slug: p.slug, model: p.model, grp: p.grp, error: e.message }; } };
async function views(list) {
  const out = [];
  for (const p of list) { out.push(await viewOf(p)); await new Promise((r) => setImmediate(r)); }   // let other requests in between
  return out;
}

/** the text split into the five Lazada cards: "Heading:" → ● bold line, "● line" → - indented line. No word is left out. */
function toFields(text) {
  const blocks = sg.parse(text), of = (k) => blocks.filter((b) => b.k === k), titles = {}, fields = {};
  const lineOf = (l) => { const t = l.trim(); return /^[●•]/.test(t) ? '- ' + t.replace(/^[●•]\s*/, '') : /^[A-Za-z][^●•]{0,68}:$/.test(t) ? '● ' + t.slice(0, -1) : l; };
  const conv = (s) => s.split('\n').map(lineOf).join('\n').trim();
  let rest = of('text').map((b) => b.lines.join('\n').trim()).filter(Boolean).join('\n\n');
  const top = [];
  for (const [k, name] of [['preorder', 'Pre-order'], ['promotion', 'Promotion Details'], ['redemption', 'Redemption Details']]) {
    const b = sg.getSection(rest, k); if (b) { top.push([name, conv(b)]); rest = sg.setSection(rest, k, ''); }
  }
  fields.promotion = top.length === 1 && top[0][0] === 'Promotion Details' ? top[0][1] : top.map(([n, b]) => `● ${n}\n${b}`).join('\n\n');
  fields.details = conv(rest);
  for (const [k, f] of [['deliv', 'delivery'], ['aftercare', 'aftercare'], ['ret', 'returns']]) {
    const L = of(k).flatMap((b) => b.lines.filter((l) => l.trim()));
    if (L.length && /:\s*$/.test(L[0])) titles[f] = L.shift().trim().replace(/:$/, '');
    fields[f] = L.map(lineOf).join('\n');
  }
  const disc = of('disc').flatMap((b) => b.lines).join('\n').trim();
  if (disc) { const k = ['returns', 'aftercare', 'delivery'].find((x) => fields[x]) || 'details'; fields[k] = [fields[k], disc].filter(Boolean).join('\n\n'); }
  return { fields, titles };
}
/** what is stored for one product: seen = what a person has looked at (Save), or what was seen before (many products) */
const entry = (s, text, ok, by) => ({ url: s.p.url, corp: 'sg', category: s.p.grp, title: s.p.title, by, sg: text, ok, ...toFields(text) });

async function saveOne(slug, text, by) {
  const p = find(slug); if (!p) return { status: 404, error: 'product not found' };
  const t = tidy(text);
  if (!t.trim()) return { status: 400, error: 'text is empty', code: 'empty' };
  if (t.length > MAX) return { status: 400, error: `text is too long (${t.length})`, code: 'long' };
  const s = await stateOf(p), after = { ...s, cur: { sg: t, ok: [] } };
  // the notes of the new words, all of them: pressing Save means a person looked at them
  const f = D.facts(path.join(require('./crawler-routes').OUT_DIR, p.slug));
  const ok = [...D.needIn(t, s.dr ? s.dr.need : ['warranty'], sg.on()), ...(!s.dr && !D.hasCopy(t) ? ['copy'] : []), ...(f ? D.diff(t, f.specs) : [])].map(D.noteKey);
  if (!(s.cur && s.cur.sg === t && JSON.stringify(s.cur.ok || []) === JSON.stringify(ok))) await LR.saveVersions([entry(after, t, ok, by)]);
  return { ok: true, chars: t.length, products: await views([p]) };
}
async function saveSection(slugs, key, body, add, by) {
  const want = [...new Set(slugs)], put = [], skipped = [], list = [];
  let same = 0;
  for (const slug of want) {
    const p = find(slug); if (!p) { skipped.push({ slug, reason: 'product not found' }); continue; }
    let s; try { s = await stateOf(p); } catch (e) { skipped.push({ slug, reason: e.message }); continue; }
    const t = tidy(add ? sg.addToSection(s.text, key, body) : sg.setSection(s.text, key, body));
    if (t === tidy(s.text)) { same++; continue; }
    if (!t.trim() || t.length > MAX) { skipped.push({ slug, reason: t.trim() ? 'text is too long' : 'text is empty' }); continue; }
    put.push(entry(s, t, (s.cur && s.cur.ok) || [], by)); list.push(p);
    await new Promise((r) => setImmediate(r));
  }
  const res = await LR.saveVersions(put), undo = [], done = [];
  res.forEach((r, i) => { if (r.error) skipped.push({ slug: list[i].slug, reason: r.error }); else { undo.push({ slug: list[i].slug, v: r.v, pin: r.pin }); done.push(list[i]); } });
  return { ok: true, changed: done.length, same, tooLong: put.filter((x, i) => !res[i].error && x.sg.length > TEXT_MAX).length, skipped, undo, products: await views(done) };
}
async function takeBack(list) {
  const ps = list.map((x) => ({ ...x, p: find(x.slug) })), have = ps.filter((x) => x.p);
  const res = await LR.dropVersions(have.map((x) => ({ url: x.p.url, v: x.v, pin: x.pin })));
  return { ok: true, changed: res.filter((r) => r.ok).length, skipped: [...ps.filter((x) => !x.p).map((x) => ({ slug: x.slug })), ...have.filter((_, i) => !res[i].ok).map((x) => ({ slug: x.slug }))], products: await views(have.map((x) => x.p)) };
}

const router = express.Router();
const isSg = (x) => String(x || '').toLowerCase() === 'sg';
router.get('/api/v1/sg-text', async (req, res) => {
  if (!isSg(req.query.country)) return res.status(400).json({ error: 'country=sg required' });
  try {
    if (!(await D.pagesReady(typeof req.query.slug === 'string' ? [find(req.query.slug)] : crawled()))) return res.status(503).json(D.WARMING);
    if (typeof req.query.slug === 'string') { const p = find(req.query.slug); return p ? res.json({ auto: sg.on(), ret: sg.returnTexts(), products: await views([p]) }) : res.status(404).json({ error: 'product not found' }); }
    res.json({ auto: sg.on(), ret: sg.returnTexts(), max: TEXT_MAX, products: await views(crawled().sort((a, b) => a.model.localeCompare(b.model))) });
  } catch (e) { console.warn('[sg-text]', e.message); res.status(500).json({ error: 'could not read the texts' }); }
});
router.post('/api/v1/sg-text', async (req, res) => {
  const b = req.body || {}, who = require('./auth/guard').actorOf(req), by = String(who.by || '').slice(0, 40);
  if (!isSg(b.country)) return res.status(400).json({ error: 'country=sg required' });
  const slugOk = (x) => typeof x === 'string' && x.length < 400;
  try {
    if (!(await D.pagesReady((Array.isArray(b.slugs) ? b.slugs : Array.isArray(b.undo) ? b.undo.map((x) => x && x.slug) : [b.slug]).filter(slugOk).slice(0, MANY).map(find)))) return res.status(503).json(D.WARMING);
    let r;
    if (Array.isArray(b.undo)) {
      if (!b.undo.length || b.undo.length > MANY || !b.undo.every((x) => x && slugOk(x.slug) && Number.isInteger(x.v))) return res.status(400).json({ error: 'undo list required' });
      r = await takeBack(b.undo);
    } else if (Array.isArray(b.slugs)) {
      if (!b.slugs.length || b.slugs.length > MANY || !b.slugs.every(slugOk)) return res.status(400).json({ error: 'slugs required' });
      if (!sg.SECTION_KEYS.includes(b.section) || typeof b.body !== 'string' || b.body.length > MAX) return res.status(400).json({ error: 'section and body required' });
      r = await saveSection(b.slugs, b.section, b.body, b.add !== false, by);
    } else if (slugOk(b.slug) && typeof b.text === 'string') r = await saveOne(b.slug, b.text, by);
    else return res.status(400).json({ error: 'slug and text required' });
    if (r.error) return res.status(r.status || 500).json({ error: r.error, code: r.code });
    res.json(r);
  } catch (e) { console.warn('[sg-text] save', e.message); res.status(500).json({ error: 'could not save' }); }
});

module.exports = { router, toFields, fromFields };
