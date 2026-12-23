/**
 * sg-text.js — Shopee Singapore description: CLIA writes the fixed sections, people keep the rest (2026-12-21).
 *
 * Source: the SG team's own exports (Shopee 273 rows, Lazada 1,226 rows) and the 2026-12-17 Teams thread
 * (강재영 · Xavier Chang · Corrinne Kang):
 *   - After Care, the disclaimer and the return T&C text are the same on every listing.
 *   - Delivery & Installation is one standard text, except air conditioners (a whole different notice),
 *     TVs 83" and above (one extra line) and washing machines (three extra lines: tap adaptor x2, 1m hose).
 *   - Pre-order, Promotion, Redemption, Note and the product copy are written by people (Sales updates promotions).
 *   - 15 vs 30 day return: no rule found (mixed inside every category) → the period comes from the original text.
 *
 * build(original, ctx) keeps every section people write, verbatim and in its own order, and rewrites the fixed
 * sections from the templates below in the standard order:
 *   [people's sections] → Delivery → After Care → Return T&C → disclaimer
 * Shopee image URL lines are left out here (bulk-shopee.compose puts them back).
 * It returns the text and `marks`: [start, end) ranges of the parts CLIA wrote (Review shows them green).
 * build(build(x).text) gives the same text (idempotent).
 */
const { isImgLine } = require('./bulk-shopee');

// ── templates (the most common body in the SG Shopee export, 2026-12-16) ──
const B = '● ';
const DELIVERY_BASE = [
  'Upon purchase of item, our logistics team will contact you within 3 – 5 working days to schedule the delivery appointment.',
  'All orders are to be fulfilled within 30 days from the date of purchase. We appreciate your kind understanding.',
  'Delivery surcharges apply for delivery to Jurong Island and Changi Airport.',
  'Installation for the new item is non-chargeable (FOC) on lift-landing floors only.',
  'Disposal of old item is non-chargeable (FOC) on lift-landing floors only.',
  'Additional fees apply for installation on non-lift landing floors, or if shipping address requires moving of item on staircase.',
];
const DELIVERY_END = 'Do contact us should you have other conditions or queries with regards to our delivery and installation notice.';
const WASHER_LINES = [
  'Tap adaptor not included; additional charges apply for separate purchase on-site.',
  "If you're unsure whether your tap requires an adaptor, please send us a photo via chat message for verification.",
  'Washing machine hose provided is around 1m. If you require an extended hose, please purchase it separately from any hardware store before the installation date.',
];
const TV83_LINE = 'Additional fees may apply for deliveries of TVs 83" and above if the TV cannot fit into the lift and requires special handling.';
const AIRCON_LINES = [
  'Upon order placement, our installation team will contact you within 2–3 working days to schedule a free site visit + delivery.',
  'Free basic installation includes 1 installation trip, 45ft of ½” Thick Insulation, K Flex, Thermaflex, Armaflex, 16mm PVC Drainage Pipe, 22 Gauge Copper Piping and Copper Wire (3C/40 IDU) (3C/70 ODU).',
  'Additional charges apply for (but not limited to) insulation / pipe / wire lengths exceeding 45ft, Power Point / Isolator, bracket and water tray for outdoor unit.',
  'Disposal of old item is non-chargeable (FOC) on lift-landing floors only. Additional fees may apply otherwise.',
  'If you would like to install combinations including 24K BTU/h fan coil unit or multiple outdoor compressors, please consult us.',
  'Warranty does NOT cover condensation caused by environment or lack of maintenance.',
  'Do contact us should you have other conditions or queries with regards to delivery and installation.',
];
// Small items (monitors, dehumidifiers, …) in the export use "Delivery Details" (97 of 131 rows) — kept when the original has it
const DETAILS_LINES = [
  'All orders are to be fulfilled within 30 days from the date of purchase. We appreciate your kind understanding.',
  'Delivery surcharges apply for delivery to Jurong Island and Changi Airport.',
  'Installation for the new item is non-chargeable (FOC) on lift-landing floors only.',
  'Disposal of old item (Applicable to Washing Machine and Refrigerator only) is non-chargeable (FOC) on lift-landing floors only.',
  'Additional fees apply for installation on non-lift landing floors, or if shipping address requires moving of item on staircase.',
  DELIVERY_END,
];
const AFTER_CARE = [
  'LG Singapore After Care Service Information:',
  B + 'Address: New Tech Park, 151 Lorong Chuan, Lobby H, #02-08/09, Singapore 556741',
  B + 'Contact: 6512 0555',
].join('\n');
const returnText = (days) => [
  `LG Singapore Terms & Conditions for ${days}-day return policy:`,
  `1. Only purchases that follow our valid return reasons are entitled to a ${days}-day return period from the date of delivery. Once the period is exceeded, we will not accept any return. Therefore, please check on the condition of item(s) as soon as possible after delivery.`,
  '2. Valid return reasons are as follows:',
  'a. Received wrong item(s) from what was ordered.',
  'b. Do not want item(s) anymore (Change of Mind). If you have changed your mind and would like to return your item(s), please note that we only accept return that:',
  'i. Have not been opened and are in original condition i.e., with original labels, tags, security seals, serial numbers, etc. must be intact and not tampered with.',
  'ii. Are in original box packaging, product packaging, includes but not limited to, protective shields, protective plastic, protective covers, product boxes, dust bag, accessories and peripherals that secure products for shipping must be included in the return package.',
  '3. Damaged/faulty item(s): This return reason requires approval from an LG technician. Please contact us via platform chat to arrange an onsite check before raising your request. If you raise return without a valid diagnosis from the technician, your request will be rejected until the process is adhered to.',
].join('\n');
const DISCLAIMER = '*Video and images in this listing are for explanation purposes only and may differ from actual ones.';

function deliveryText(kind) {
  if (kind === 'aircon') return ['Delivery & Installation Notice:', ...AIRCON_LINES.map((l) => B + l)].join('\n');
  if (kind === 'details') return ['Delivery Details:', ...DETAILS_LINES.map((l) => B + l)].join('\n');
  const extra = kind === 'washer' ? WASHER_LINES : kind === 'tv83' ? [TV83_LINE] : [];
  return ['Delivery & Installation Notice:', ...[...DELIVERY_BASE, ...extra, DELIVERY_END].map((l) => B + l)].join('\n');
}

// ── reading the original ──
// A heading starts a section. Fixed sections: deliv · aftercare · ret · disc. Everything else is people's text.
const HEAD = [
  ['deliv', /^delivery (?:details|(?:&|and) installation(?: notice)?)\b/i],
  ['aftercare', /after care service/i],
  ['ret', /terms (?:&|and) conditions for \d+-day return/i],
  ['ret', /^1\.\s*only purchases that follow our valid return reasons/i],   // return text with no heading (5 rows)
  ['disc', /for explanation purposes only/i],
];
// SG cells use no-break spaces (U+00A0) and zero-width marks inside headings — read them as plain spaces
const norm = (l) => String(l).replace(/[\u00a0\u2007\u202f]/g, ' ').replace(/[\u200b-\u200d\u2060\ufeff]/g, '');
const blank = (l) => !norm(l).trim();
const headOf = (l) => { const t = norm(l).trim(); if (t.length > 160) return ''; const h = HEAD.find(([, r]) => r.test(t)); return h ? h[0] : ''; };
// which following lines still belong to a fixed section (anything else goes back to people's text — never dropped)
const BODY = {
  deliv: (l) => /^\s*[●•\-*]/.test(norm(l)),
  aftercare: (l) => /^\s*[●•\-*]/.test(norm(l)) && /address|contact|lorong chuan|6512/i.test(l),
  // numbered, or the same T&C sentences without numbers (some rows lost the list marks)
  ret: (l) => /^\s*(?:\d+\.|[a-z]\.|[ivx]+\.)\s/i.test(norm(l)) || /return (?:period|reasons|package)|item\(s\)|original condition|original box packaging|LG technician/i.test(l),
  disc: () => false,
};

/** original text → blocks [{ k: 'text'|'deliv'|'aftercare'|'ret'|'disc', lines }] (image URL lines dropped) */
function parse(orig) {
  const L = String(orig || '').replace(/\r\n?/g, '\n').split('\n').filter((l) => !isImgLine(l));
  const out = [];
  let cur = null;
  for (const l of L) {
    const h = headOf(l);
    if (h) { cur = { k: h, lines: [l] }; out.push(cur); continue; }
    if (cur && cur.k !== 'text') {
      if (blank(l)) continue;                       // blank lines inside a fixed section
      if (BODY[cur.k](l)) { cur.lines.push(l); continue; }
      cur = null;                                   // not part of the fixed section → people's text again
    }
    if (!cur) { cur = { k: 'text', lines: [] }; out.push(cur); }
    cur.lines.push(l);
  }
  return out;
}

// ── product rules ──
function productKind(ctx = {}, blocks = []) {
  // accessories (an aircon remote, a washer hose, a TV bracket) are not the big product — go by the original text only
  const acc = /remote control|charger|adapt[eo]r|filter|nozzle|cable|bracket|cartridge|replacement|spare part|accessor|\bhose\b|\bremote\b/i;
  const hay0 = [ctx.name, ctx.title, ctx.model, ctx.url, ...(ctx.parts || []).flatMap((p) => [p && p.model, p && p.url, p && p.name])].filter(Boolean).join(' ');
  const hay = acc.test(hay0) ? '' : hay0;
  const orig = norm(blocks.filter((b) => b.k === 'deliv').map((b) => b.lines.join('\n')).join('\n'));
  const aircon = /air[\s-]?con|split (?:type|system)|\bbtu\b/i.test(hay) || /45ft of/i.test(orig);
  if (aircon) return 'aircon';
  const washer = /\bwash(?:er|ing[\s-]machine)|washtower|wash[\s-]tower|washers?-dryers?/i.test(hay) || /tap adaptor/i.test(orig);
  if (washer) return 'washer';
  if (tvSize(hay) >= 83 || /TVs 83" and above/i.test(orig)) return 'tv83';
  return blocks.some((b) => b.k === 'deliv' && /^delivery details/i.test(norm(b.lines[0]).trim())) ? 'details' : 'base';
}
/** biggest TV size (inches) named in model / URL / name — 0 when not a TV */
function tvSize(hay) {
  if (!/\btvs?\b|oled|qned|nanocell|\bnano\b|uhd|micro ?rgb|mrgb|\/tvs?[-/]/i.test(hay)) return 0;
  const n = [];
  for (const m of hay.matchAll(/(\d{2,3})\s*(?:"|”|''|-?inch\b)/gi)) n.push(+m[1]);              // 83" · 100-inch
  for (const m of hay.matchAll(/\boled(\d{2})[a-z]/gi)) n.push(+m[1]);                          // OLED83C5
  for (const m of hay.matchAll(/\b(\d{2,3})(?:qned|nano|mrgb|u[a-z]\d)/gi)) n.push(+m[1]);     // 86QNED86 · 100MRGB95 · 86UT80
  // series names (QNED86 · MRGB96 · NU80) are not sizes
  return Math.max(0, ...n.filter((x) => x >= 32 && x <= 120));
}
/** return period from the original: 30 · 15 · 0 (none) */
function returnDays(blocks) {
  const t = norm(blocks.filter((b) => b.k === 'ret').map((b) => b.lines.join('\n')).join('\n'));
  const m = t.match(/(\d+)-day return/i);
  return m ? +m[1] : 0;
}

/**
 * original + product → { text, marks, info }
 *   ctx: { name, model, url, parts: [{ model, url, name }], delivery } — the listing's product (bundle: parts); delivery: true = always add the notice
 *   info: { delivery: kind, returnDays, missing: ['return'] when the original has no return period }
 */
function build(orig, ctx = {}) {
  const blocks = parse(orig);
  const kind = productKind(ctx, blocks);
  const days = returnDays(blocks);
  // people's text, verbatim, in its own order (leading/trailing blank lines of each piece trimmed)
  const human = [];
  for (const b of blocks.filter((x) => x.k === 'text')) {
    const ls = [...b.lines];
    while (ls.length && blank(ls[0])) ls.shift();
    while (ls.length && blank(ls[ls.length - 1])) ls.pop();
    if (ls.length) human.push(ls.join('\n'));
  }
  // delivery only where the original has one or the product needs its own notice — accessories ship without one
  const hasDeliv = ctx.delivery === true || blocks.some((b) => b.k === 'deliv') || ['aircon', 'washer', 'tv83'].includes(kind);
  const auto = [...(hasDeliv ? [deliveryText(kind)] : []), AFTER_CARE];
  if (days) auto.push(returnText(days));
  auto.push(DISCLAIMER);
  let text = human.join('\n\n');
  const marks = [];
  for (const a of auto) {
    if (text) text += '\n\n';
    marks.push([text.length, text.length + a.length]);
    text += a;
  }
  const missing = days || kind === 'aircon' ? [] : ['return'];   // aircon listings carry no return T&C in the export
  return { text, marks, info: { delivery: hasDeliv ? kind : '', returnDays: days, missing } };
}

/** [start, end) ranges in `text` that are exactly a CLIA template (Review paints them green — still right after a person edits around them) */
function marksIn(text) {
  const s = String(text || ''), out = [];
  const all = [...['base', 'details', 'washer', 'tv83', 'aircon'].map(deliveryText), AFTER_CARE, returnText(15), returnText(30), DISCLAIMER];
  for (const t of all) for (let i = s.indexOf(t); i >= 0; i = s.indexOf(t, i + t.length)) out.push([i, i + t.length]);
  return out.sort((a, b) => a[0] - b[0]);
}

/** [start, end) of the fixed sections (delivery · After Care · return T&C · disclaimer) in `text`, whoever wrote them — neighbours joined.
 *   Same bounds as parse(). The Write PDP info screen folds them (2026-12-22). */
function fixedRanges(text) {
  const out = []; let cur = '', at = 0;
  for (const l of String(text || '').split('\n')) {
    const s = at, e = at + l.length; at = e + 1;
    const h = headOf(l), last = out[out.length - 1];
    if (h) { cur = h; if (last && last.open) last.r[1] = e; else out.push({ r: [s, e], open: true }); continue; }
    if (!cur) { if (last && !blank(l)) last.open = false; continue; }
    if (blank(l)) continue;
    if (BODY[cur](l)) last.r[1] = e; else { cur = ''; last.open = false; }
  }
  return out.map((x) => x.r);
}

// ── people's sections, many products at once (Review 「Edit SG text」, 2026-12-21) ──
// Pre-order · Promotion · Redemption · Note: a heading line, then its lines up to the next heading (any heading, people's or CLIA's).
const PEOPLE = [
  ['preorder', 'Pre-order:', /^pre[\s-]?order(?: details)?\s*:/i],
  ['promotion', 'Promotion Details:', /^promotion details\s*:/i],
  ['redemption', 'Redemption Details:', /^redemption details\s*:/i],
  ['note', 'Note:', /^notes?\s*:/i],
];
const SECTION_KEYS = PEOPLE.map((x) => x[0]);
// any heading: a short line that ends with ':' and is not a bullet or a numbered line, or one of CLIA's fixed headings
const COPY_HEAD = /^(?:product description|key features|design|energy efficiency|specifications?|warranty|what'?s in the box|in the box)\s*:?$/i;
const anyHead = (l) => { const t = norm(l).trim(); return !!headOf(l) || COPY_HEAD.test(t) || (t.length <= 60 && /^[A-Za-z][^●•*]*:$/.test(t) && !/^\d/.test(t)) || PEOPLE.some(([, , r]) => r.test(t)); };
const peopleOf = (l) => { const t = norm(l).trim(); const h = PEOPLE.find(([, , r]) => r.test(t)); return h ? h[0] : ''; };

/** text → the body of one people's section (heading left out), '' when it is not there. Same bounds as setSection. */
function getSection(text, key) {
  if (!SECTION_KEYS.includes(key)) throw new Error('unknown section ' + key);
  const L = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const at = L.findIndex((l) => peopleOf(l) === key);
  if (at < 0) return '';
  let end = at + 1;
  while (end < L.length && L[end].trim() && !anyHead(L[end])) end++;
  return L.slice(at + 1, end).join('\n').replace(/\s+$/, '');
}

/**
 * text → the same text with one people's section set to `body` (CLIA's sections, image lines and every other line untouched).
 *   body empty → the section is taken out. A section that is not there is added: Pre-order · Promotion · Redemption go
 *   before the first later section of the four (or before the product copy), Note goes just before CLIA's first fixed section.
 */
function setSection(text, key, body) {
  const P = PEOPLE.find((x) => x[0] === key); if (!P) throw new Error('unknown section ' + key);
  const L = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const b = String(body || '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, ''));
  // a section is one block with no blank line inside — a blank line ends it, so own lines after it are never eaten
  for (let i = b.length - 1; i >= 0; i--) if (!b[i].trim()) b.splice(i, 1);
  const block = b.length ? [P[1], ...b] : [];
  // where the section is now: from its heading to the next heading or blank line
  const at = L.findIndex((l) => peopleOf(l) === key);
  if (at >= 0) {
    let end = at + 1;
    while (end < L.length && L[end].trim() && !anyHead(L[end])) end++;
    let cut = end; while (cut > at + 1 && !L[cut - 1].trim()) cut--;
    const out = [...L.slice(0, at), ...block, ...L.slice(cut)];
    if (!block.length) { let i = at; while (i < out.length && !out[i].trim() && (i === 0 || !out[i - 1].trim())) out.splice(i, 1); }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '');
  }
  if (!block.length) return L.join('\n');
  let pos;
  const order = SECTION_KEYS.indexOf(key);
  if (key === 'note') pos = L.findIndex((l) => !!headOf(l));
  else {
    // standard order: Pre-order → Promotion → Redemption → product copy — after the earlier ones that are there, else at the top
    const prev = L.reduce((m, l, i) => { const k = peopleOf(l); return k && SECTION_KEYS.indexOf(k) < order ? i : m; }, -1);
    if (prev >= 0) { let e = prev + 1; while (e < L.length && L[e].trim() && !anyHead(L[e])) e++; while (e > prev + 1 && !L[e - 1].trim()) e--; pos = e; }
    else pos = 0;
  }
  if (pos < 0) pos = L.length;
  const before = L.slice(0, pos), after = L.slice(pos);
  while (before.length && !before[before.length - 1].trim()) before.pop();
  while (after.length && !after[0].trim()) after.shift();
  return [...before, ...(before.length ? [''] : []), ...block, ...(after.length ? ['', ...after] : [])].join('\n');
}

// Off until the SG team signs off the templates (2026-12-21) — set SG_TEXT_SECTIONS=1 to turn it on
const on = () => process.env.SG_TEXT_SECTIONS === '1';

/** one people's section with `body` put under what is there — lines already in it are not added twice */
function addToSection(text, key, body) {
  const now = getSection(text, key), have = new Set(now.split('\n').map((l) => norm(l).trim()));
  const add = String(body || '').replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim() && !have.has(norm(l).trim()));
  return add.length ? setSection(text, key, [now, ...add].filter(Boolean).join('\n')) : text;
}

/** the return text of both periods — Write PDP info puts one in when a person picks the days */
const returnTexts = () => ({ 15: returnText(15), 30: returnText(30) });

module.exports = { returnTexts, fixedRanges, addToSection, headOf, setSection, getSection, SECTION_KEYS, build, marksIn, parse, productKind, tvSize, returnDays, deliveryText, returnText, AFTER_CARE, DISCLAIMER, on };
