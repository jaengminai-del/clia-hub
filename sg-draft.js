/**
 * sg-draft.js — Shopee Singapore: first draft of the product text, and number checks against lg.com (2026-12-22).
 *
 * Uses only what the crawl already stored (mirror.json spec rows, the "Key Features" list in pc.html). No AI, no lg.com request.
 *   - draft: only for TVs, fridges and monitors whose uploaded cell has NO product text. Text people wrote is never changed.
 *     The headings and line order follow the SG team's own listings. A value that lg.com does not have is left out and
 *     named in `need` (Review shows it) — never guessed, never written into the listing as a placeholder.
 *   - diff: numbers in the listing (size, capacity, resolution …) that lg.com states differently. Shown in Review only.
 */
const fs = require('fs');
const path = require('path');
const sg = require('./sg-text');
const { isImgLine } = require('./bulk-shopee');

const B = '● ';
const clean = (s) => String(s == null ? '' : s).replace(/[\u200b-\u200d\u2060\ufeff®]/g, '').replace(/\s+/g, ' ').trim();
const yes = (v) => !!v && !/^(?:no|none|n\/a|-)$/i.test(v);

// ── what the crawl knows ──
/** spec rows → Map(label → value). The "Key Specs" block repeats rows of the full table ("GROUP - Label") → left out. */
function specMap(mirror) {
  const m = new Map();
  for (const s of (mirror && mirror.sections) || []) for (const r of s.specs || []) {
    if (/^key specs?$/i.test(r.group || '')) continue;
    const k = clean(r.label), v = clean(r.value);
    if (k && v && !m.has(k)) m.set(k, v);
  }
  return m;
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', trade: '™', reg: '®' };
const unent = (s) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (a, d, h, n) => (d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : ENT[n.toLowerCase()] ?? a));
/** the page's own "Key Features" list */
function keyFeatures(html) {
  const s = String(html || ''), a = s.search(/<ul[^>]*id="keyFeatureList"/i);
  if (a < 0) return [];
  const e = s.indexOf('</ul>', a);
  return [...s.slice(a, e < 0 ? a : e).matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => clean(unent(m[1].replace(/<[^>]*>/g, ' ')))).filter(Boolean);
}
const get = (d, re) => { for (const [k, v] of d) if (re.test(k)) return v; return ''; };

/** tv · fridge · monitor · '' — by the lg.com category and the rows that kind of product always has */
function kindOf(url, d) {
  const u = String(url || '');
  if (/\/refrigerators?\//i.test(u) && get(d, /^Storage Volume Total/i)) return 'fridge';
  if (/monitors?\//i.test(u) && get(d, /^Resolution$/i) && get(d, /^Panel Type$/i)) return 'monitor';
  if (/\/tvs/i.test(u) && get(d, /^Picture Processor$/i) && get(d, /^TV Dimensions/i)) return 'tv';
  return '';
}

// ── the draft ──
const dims = (v) => v.replace(/\s*[x×]\s*/gi, ' x ').replace(/\s*mm\b/gi, '').replace(/\)\s*\/?\s*(?=\d)/g, ') / ').replace(/\s+/g, ' ').trim();
const paren = (v) => (v.match(/\(([^)]*)\)/) || ['', ''])[1];
const SERVICE = {   // the SG team's standard line per product type (2026-12-16 export)
  fridge: 'Free Delivery + Free Installation + Free Disposal',
  tv: 'Free Delivery + Free Wall Mount Installation worth $200 + Free Disposal',
  monitor: 'Free Delivery + Free Table Top Setup',
};
function sections() {
  const out = [];
  return { out, add(h, lines) { const l = lines.filter(Boolean); if (l.length) out.push([h, ...l.map((x) => B + x)].join('\n')); } };
}
const line = (label, v, tail = '') => (v ? label + v + tail : '');

function fridge(d, kf, need) {
  const s = sections(), g = (re) => get(d, re);
  const type = { 'B/Freezer': 'Bottom Freezer Refrigerator', 'Top Mount': 'Top Freezer Refrigerator', 'Side by Side': 'Side by Side Refrigerator', 'French Door': 'French Door Refrigerator' }[g(/^Product Type$/i)] || '';
  // two-star freezer drawers are listed on their own row — the freezer figure would be wrong without it, so it is left out
  const split = !!g(/^Storage Volume Freezer \(2Star\)/i), L = (re) => { const v = g(re); return /^\d+(?:\.\d+)?$/.test(v) ? v : ''; };
  s.add('Product Description:', [type, line('Net Capacity: ', L(/^Storage Volume Total/i), 'L'), split ? '' : line('Freezer: ', L(/^Storage Volume Freezer/i), 'L'),
    line('Refrigerator: ', L(/^Storage Volume Refrigerator/i), 'L'), line('Dimension (W x H x D): ', dims(g(/^Product Dimension/i)), ' mm')]);
  const tick = (g(/^ENERGY CONSUMPTION GRADE$/i).match(/^(\d) ?tick/i) || [])[1], kwh = (g(/^Energy Consumption \(kWh/i).match(/^\d+(?:\.\d+)?$/) || [])[0];
  if (tick) s.add('Energy Efficiency:', [`${tick} ticks${kwh ? ` (${kwh}kWh)` : ''}`]); else need.push('energy');
  const f = kf.filter((x) => x.length < 60).map((x) => (/^(?:LG )?ThinQ/i.test(x) ? 'ThinQ (Wi-Fi)' : x));
  if (!f.length) need.push('features');
  else {
    if (/^yes/i.test(g(/^ThinQ/i)) && !f.includes('ThinQ (Wi-Fi)')) f.push('ThinQ (Wi-Fi)');
    if (/^\d/.test(g(/^Shelf_Tempered Glass$/i)) && !f.some((x) => /tempered/i.test(x))) f.push('Tempered Glass Shelves');
    s.add('Key Features:', [...new Set(f)]);
  }
  const col = g(/^Finish \(Door\)$/i), h = g(/^Handle Type$/i);
  s.add('Design:', [line('Colour: ', col), h && !/handle/i.test(h) ? h + ' Handle' : h]);
  return s.out;
}
function monitor(d, kf, need, title) {
  const s = sections(), g = (re) => get(d, re), on = (re) => yes(g(re));
  const size = (g(/^Size \[Inch\]$/i).match(/^\d+(?:\.\d+)?/) || String(title || '').match(/(\d{2}(?:\.\d+)?)\s*(?:["”]|-?inch)/i) || [''])[0].replace(/[^\d.]/g, '');
  const num = (v) => (v.match(/^\d+(?:\.\d+)?/) || [''])[0];
  s.add('Display:', [`${size ? size + '" ' : ''}(${g(/^Resolution$/i)}) ${g(/^Panel Type$/i)} Display`,
    line('Color Gamut: ', g(/^Color Gamut \(Typ/i).replace(/\s*\(CIE[^)]*\)/i, '')), line('Brightness: ', num(g(/^Brightness \(Typ/i)), ' nits (Typ.)'), line('Aspect Ratio: ', g(/^Aspect Ratio$/i)),
    line('Color Depth: ', g(/^Color Depth/i)), line('Contrast Ratio: ', g(/^Contrast Ratio \(Typ/i)), line('Response Time: ', g(/^Response Time$/i)), line('Refresh Rate: ', num(g(/^Refresh Rate/i)), 'Hz')]);
  const ea = (v) => (v.match(/(\d+)\s*ea/i) || ['', '1'])[1], list = (...x) => x.filter(Boolean).join(', ');
  const hdr = g(/^VESA DisplayHDR/i), sync = g(/^AMD FreeSync/i), stand = g(/^Display Position Adj/i), dp = g(/^DP Version$/i).split(' ')[0];
  s.add('Product Features:', [
    yes(hdr) ? (/^VESA/i.test(hdr) || /^yes$/i.test(hdr) ? 'VESA DisplayHDR™' + hdr.replace(/^VESA DisplayHDR™?|^yes$/i, '') : 'VESA ' + hdr) : on(/^HDR ?10$/i) ? 'HDR10' : '',
    on(/^NVIDIA G-Sync/i) ? 'NVIDIA G-Sync™ Compatible' : '',
    yes(sync) ? 'AMD FreeSync™' + (sync.match(/ Premium(?: Pro)?/i) || [''])[0] : '',
    list(on(/^Flicker Safe$/i) && 'Flicker Safe', on(/^Reader Mode$/i) && 'Reader Mode'),
    list(on(/^Black Stabilizer$/i) && 'Black Stabilizer', on(/^Dynamic Action Sync$/i) && 'Dynamic Action Sync'),
    list(on(/^HDMI$/i) && `HDMI (x${ea(g(/^HDMI$/i))}; cable not included)`, on(/^DisplayPort$/i) && `Display Port${dp ? ' v' + dp : ''} (x${ea(g(/^DisplayPort$/i))}; cable not included)`,
      on(/^USB-C$/i) && `USB Type-C (x${ea(g(/^USB-C$/i))}; cable not included)`),
    on(/^Headphone out$/i) ? 'Headphone Out' : '',
    stand ? list(...stand.split('/').map((x) => x.trim()).filter((x) => x && !/^height$/i.test(x)), /height/i.test(stand) && 'Height Adjustable Stand') : '']);
  s.add('Dimension (W x H x D, mm):', [line('With Stand: ', dims(g(/^Dimension with Stand/i))), line('W/O Stand: ', dims(g(/^Dimension without Stand/i)))]);
  s.add('Weight (kg):', [line('With Stand: ', num(g(/^Weight with Stand/i))), line('W/O Stand: ', num(g(/^Weight without Stand/i)))]);
  return s.out;
}
function tv(d, kf, need) {
  const s = sections(), g = (re) => get(d, re), on = (re) => yes(g(re));
  const al = (v) => v.replace(/Alpha (\d+)/gi, 'α$1');
  const withStand = g(/^TV Dimensions with Stand/i);
  s.add('Dimensions with Stand (WxHxD in mm):', [dims(withStand)]);
  if (!withStand) s.add('Dimensions without Stand (WxHxD in mm):', [dims(g(/^TV Dimensions without Stand/i))]);
  need.push('energy');   // lg.com/sg has no tick rating for TVs
  const proc = al(g(/^Picture Processor$/i)), a = (proc.match(/α\d+/) || [''])[0], vrr = (g(/^VRR/i).match(/\d+Hz/) || [''])[0], tone = g(/^Dynamic Tone Mapping$/i);
  s.add('Picture:', [proc, on(/^AI Picture Pro$/i) ? `${a} AI Picture Pro`.trim() : '', yes(g(/^Wide Color Gamut$/i)) ? g(/^Wide Color Gamut$/i) : '', on(/^AI Picture\/Sound Wizard$/i) ? 'Personalized Picture Wizard' : '',
    on(/^AI Genre Selection$/i) ? 'AI Genre Selection' : '', on(/^Auto Brightness Control$/i) ? 'Auto Brightness Control' : '', yes(g(/^AI Upscaling$/i)) ? al(g(/^AI Upscaling$/i)) : '',
    yes(tone) ? (/oled/i.test(g(/^Display Type$/i)) ? 'OLED ' : '') + (paren(tone) || 'Dynamic Tone Mapping') : '',
    [g(/^HDR \(/i), on(/^FILMMAKER/i) && 'FILMMAKER MODE™'].filter(Boolean).join(' / '),
    [on(/^G-Sync/i) && 'G-SYNC Compatible', on(/^FreeSync/i) && 'AMD FreeSync', vrr && 'VRR ' + vrr, on(/^ALLM/i) && 'ALLM', on(/^QMS/i) && 'QMS', on(/^QFT/i) && 'QFT', on(/^HGIG/i) && 'HGiG'].filter(Boolean).join(' / ')]);
  s.add('Sound:', [on(/^AI Picture\/Sound Wizard$/i) ? 'Personalized Sound Wizard' : '', [g(/^Speaker System$/i).replace(/ Channel/i, ' Ch.'), g(/^Audio Output$/i)].filter(Boolean).join(' / '),
    on(/^Dolby Atmos$/i) ? 'Dolby Atmos' : '', yes(g(/^AI Sound$/i)) ? al(g(/^AI Sound$/i)).replace(/\s*\(.*/, '') : '',
    ...['Adaptive Acoustic Tuning', 'Clear Voice Pro', 'Sound Mode Share', 'WOW Orchestra'].map((k) => (yes(d.get(k)) ? k : ''))]);
  const smart = [['My Page', 'Home (My Page)'], ['Home Hub', 'Home Hub (LG ThinQ / Google Home)'], ['AI Chatbot'], ['AI Voice ID'], ['Works with Apple Airplay', 'Works with Apple AirPlay'], ['Works with Apple Home'], ['Google Cast'], ['Intelligent Voice Recognition'],
    ['Game Optimizer', 'Game Optimizer & Dashboard'], ['Multi View'], ['AI Magic Remote'], ['Always Ready'], ['LG Channels'], ['LG Shield']];
  s.add('Smart Features:', [g(/^Operating System/i), ...smart.map(([k, t]) => (yes(d.get(k)) ? t || k : ''))]);
  const ea = (v) => (v.match(/\d+ea/i) || [''])[0], usb = g(/^USB Input$/i), usbV = (usb.match(/v ?([\d.]+)/i) || ['', ''])[1];
  s.add('Connectivity:', [line('HDMI: ', ea(g(/^HDMI Input$/i))), line('eARC: ', /earc/i.test(g(/^HDMI Audio Return/i)) ? paren(g(/^HDMI Audio Return/i)) : ''), line(`USB${usbV ? ' ' + usbV : ''}: `, ea(usb)),
    line('WiFi: ', paren(g(/^Wi-Fi$/i))), line('Bluetooth: ', paren(g(/^Bluetooth Support$/i)))]);
  return s.out;
}
const MAKE = { fridge, monitor, tv };

/** product → { kind, text, need } · null when this product type has no draft */
function draft({ url, title, specs, features }) {
  const kind = kindOf(url, specs); if (!kind) return null;
  const need = [], body = MAKE[kind](specs, features || [], need, title);
  if (body.length < 3) return null;   // too little on lg.com to call it a draft
  need.push('warranty');              // differs by model (1 / 3 / 5 years) and is not on lg.com — a person writes it
  return { kind, text: body.join('\n\n'), service: SERVICE[kind], need };
}

// ── does the listing already have product text? ──
const SMALL = /^\W*(?:free (?:delivery|installation|services?|gifts?)\b|this is a pre-?order\b)/i;
/** true when anything is left besides pre-order · promotion · redemption · note, the service line, image URLs and the fixed sections */
function hasCopy(orig) {
  let t = sg.parse(orig).filter((b) => b.k === 'text').map((b) => b.lines.join('\n')).join('\n\n');
  for (const k of sg.SECTION_KEYS) t = sg.setSection(t, k, '');
  return t.split('\n').some((l) => { const x = clean(l); return x && !SMALL.test(x); });
}
/** the uploaded cell with the draft put in: after people's text, before the first fixed section and the image URLs. */
function insert(orig, dr) {
  let s = String(orig || '').replace(/\r\n?/g, '\n');
  if (!sg.getSection(s, 'promotion') && !/free delivery/i.test(s)) s = sg.setSection(s, 'promotion', B + dr.service);
  const L = s.split('\n');
  let at = L.findIndex((l) => isImgLine(l) || !!sg.headOf(l)); if (at < 0) at = L.length;
  const tidy = (a) => a.join('\n').replace(/^\s*\n|\s+$/g, '');
  return [tidy(L.slice(0, at)), dr.text, tidy(L.slice(at))].filter((x) => x.trim()).join('\n\n');
}
/** [start, end) of the draft's lines in `text` (Review paints them green — only while they are still exactly CLIA's) */
function marksIn(text, dr) {
  const mine = new Set([...dr.text.split('\n'), B + dr.service].filter((l) => l.trim())), out = [];
  let at = 0;
  for (const l of String(text || '').split('\n')) { if (mine.has(l)) out.push([at, at + l.length]); at += l.length + 1; }
  return out;
}
/** what is still missing from `text` (a person may have written it since) */
function needIn(text, need, sectionsOn) {
  const t = clean(text), has = { energy: /\b\d\s*-?ticks?\b/i, warranty: /\d+[\s-]*years?\b.*warranty|warranty.*\d+[\s-]*years?\b/i, features: /key features/i, returns: /\d+-day return/i, fixed: /after care service/i };
  return [...need, 'returns', ...(sectionsOn ? [] : ['fixed'])].filter((k) => !has[k].test(t));
}

// ── numbers in the listing that lg.com states differently ──
const nums = (s) => (String(s).replace(/(\d),(?=\d{3}\b)/g, '$1').match(/\d+(?:\.\d+)?/g) || []).map(Number);
const TRIPLE = /(\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)*)\s*(?:mm)?\s*(?:\([WHD]\))?\s*[x×]\s*(\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)*)\s*(?:mm)?\s*(?:\([WHD]\))?\s*[x×]\s*(\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)*)/gi;
function triples(s) {   // "1842 x 1096/1144 x 297" → both heights; order (W H D / W D H) does not matter
  const out = [];
  for (const m of String(s).matchAll(TRIPLE)) for (const a of m[1].split('/')) for (const b of m[2].split('/')) for (const c of m[3].split('/')) out.push([+a, +b, +c].sort((x, y) => x - y).join('x'));
  return out;
}
// The edit that puts lg.com's numbers into the listing's own line: [[start, length, new], …] in `raw` (the line as written) — words, bullets
// and symbols stay. Only when it is certain which number is which; otherwise undefined (the value is shown, a person types it).
const TOK = /\d+(?:,\d{3})*(?:\.\d+)?/g;
function edits(raw, l, at, news) {
  const from = [...l.matchAll(TOK)].findIndex((m) => m.index >= at), toks = [...raw.matchAll(TOK)];
  if (from < 0 || toks.length !== [...l.matchAll(TOK)].length || !toks[from + news.length - 1]) return undefined;
  return news.map((v, i) => [toks[from + i].index, toks[from + i][0].length, v]).filter(([i, n, v]) => raw.slice(i, i + n) !== v);
}
/** three listing numbers ↔ three lg.com numbers in the same order (W x H x D on both) — undefined when another order would fit better */
function sizeEdits(raw, l, lg, sec) {
  const M = [...l.matchAll(TRIPLE)], b = lg.match(TOK) || [];
  if (M.length !== 1 || b.length !== 3 || /\//.test(M[0][0])) return undefined;
  const a = M[0].slice(1, 4).map(Number), v = b.map(Number), off = (p) => p.reduce((s, j, i) => s + Math.abs(a[i] - v[j]), 0);
  const said = (sec + ' ' + l).match(/\bW(?:idth)?\s*[x×]\s*([HD])[a-z]*\s*[x×]\s*[HD]/i);   // the listing says its order
  if (said ? said[1].toUpperCase() !== 'H' : [[0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]].some((p) => off(p) <= off([0, 1, 2]))) return undefined;
  return edits(raw, l, M[0].index, b);
}
/** → [{ k, text, lg, raw, fix }] — raw: the line as written · fix: see edits() · k: size · capacity · energy · ticks · resolution · brightness · contrast · refresh · weight */
function diff(words, d) {
  const out = [], add = (k, t, lg, raw, fix) => { if (!out.some((x) => x.k === k && x.text === t)) out.push({ k, text: t, lg, raw, ...(fix && fix.length ? { fix } : {}) }); };
  if (!d || !d.size) return out;
  const sizeRows = [...d].filter(([k, v]) => /dimension/i.test(k) && triples(v).length);
  // washers: lg.com also gives the depth up to the door — W x H x that depth is lg.com's size too (not the depth with the door open)
  const door = [...d].filter(([k, v]) => /\bdepth\b/i.test(k) && /door/i.test(k) && !/open/i.test(k) && /^\d+(?:\.\d+)?(?:\s*mm)?$/i.test(v)).map(([, v]) => v.match(TOK)[0]);
  for (const [k, v] of sizeRows.filter(([k2, v2]) => /product dimension/i.test(k2) && /W\s*x\s*H\s*x\s*D/i.test(k2) && (v2.match(TOK) || []).length === 3)) for (const x of door) sizeRows.push([k, [...v.match(TOK).slice(0, 2), x].join(' x ')]);
  const known = new Set(sizeRows.flatMap(([, v]) => triples(v)));
  // the lg.com row to show beside a listing's size: with stand / without stand when the listing says so, else the one closest to its numbers
  const gap = (v, l) => Math.min(...triples(v).flatMap((x) => triples(l).map((y) => { const p = x.split('x'), q = y.split('x'); return p.reduce((n, z, i) => n + Math.abs(z - q[i]), 0); })));
  const rowFor = (sec, l) => {
    const t = sec + ' ' + l, no = /w\/o|without/i.test(t), stand = /with stand/i.test(t), pick = sizeRows.filter(([k]) => !/pack|ship|carton/i.test(k));
    const said = no || stand ? pick.filter(([k]) => (no ? /without/i : /with stand/i).test(k)) : [];
    return ((said.length ? said : pick).map(([, v]) => [gap(v, l), v]).sort((x, y) => x[0] - y[0])[0] || [])[1];
  };
  const has = (re) => get(d, re);
  let line0 = '';
  const one = (k, l, re, lg) => { if (!lg) return; const m = l.match(re); if (!m) return; const a = nums(m[1]), b = nums(lg); if (a.length && b.length && !a.some((x) => b.includes(x))) {
    const at = m.index + m[0].lastIndexOf(m[1]);
    add(k, l, lg, line0, a.length === 1 && (b.length === 1 || k === 'contrast') ? edits(line0, l, at, [lg.match(TOK)[0]]) : undefined);
  } };
  let sec = '';
  for (const raw of String(words || '').split('\n')) {
    const l = clean(raw).replace(/^[●•\-*]\s*/, ''); if (!l || isImgLine(l)) continue;
    line0 = raw;
    if (!/^[●•\-*]/.test(clean(raw)) && l.length < 70) sec = l;
    if (known.size && !/\b(?:cm|inch(?:es)?|pack\w*|carton|shipping|box)\b/i.test(l + ' ' + sec)) {
      const t = triples(l), lg = t.length ? rowFor(sec, l) : '';
      if (lg && !t.some((x) => known.has(x))) add('size', l, dims(lg), raw, sizeEdits(raw, l, dims(lg), sec));
    }
    one('capacity', l, /^net capacity\s*:?\s*(\d+(?:\.\d+)?)/i, has(/^Storage Volume Total/i));
    one('energy', l, /(\d+(?:\.\d+)?)\s*kwh/i, has(/^Energy Consumption \(kWh/i));
    one('ticks', l, /\b(\d)\s*ticks?\b/i, has(/^ENERGY CONSUMPTION GRADE$/i));
    if (has(/^Panel Type$/i)) {
      const res = l.match(/\b(\d{4})\s*[x×]\s*(\d{4})\b/), lr = has(/^Resolution$/i);
      if (res && lr && nums(lr).slice(0, 2).join() !== [+res[1], +res[2]].join()) add('resolution', l, lr, raw, nums(lr).length === 2 ? edits(raw, l, res.index, lr.replace(/,/g, '').match(TOK)) : undefined);
      one('brightness', l, /^brightness\D*(\d+)/i, has(/^Brightness \(Typ/i));
      one('contrast', l, /^contrast ratio\D*([\d,]+)/i, has(/^Contrast Ratio \(Typ/i));
      one('refresh', l, /^refresh rate(.*)$/i, has(/^Refresh Rate/i));
      if (/^weight/i.test(sec)) { one('weight', l, /^with stand\s*:?\s*(\d+(?:\.\d+)?)/i, has(/^Weight with Stand/i)); one('weight', l, /^(?:w\/o|without) stand\s*:?\s*(\d+(?:\.\d+)?)/i, has(/^Weight without Stand/i)); }
    }
  }
  return out;
}

// ── reading the crawl folder (small results kept per crawl; a new crawl is read again) ──
const cache = new Map();
/** folder → { specs, title, features() } · null when the crawl is not there */
function facts(dir) {
  const f = path.join(dir, 'mirror.json');
  let st; try { st = fs.statSync(f); } catch (_) { return null; }
  const key = `${st.mtimeMs}:${st.size}`, hit = cache.get(dir);
  if (hit && hit.key === key) return hit.v;
  let m; try { m = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; }
  let kf = null;
  const v = { specs: specMap(m), title: m.product_title || '', features() {
    if (kf) return kf;
    let read = false;
    for (const n of ['pc_raw.html', 'pc.html']) { let l; try { l = keyFeatures(fs.readFileSync(path.join(dir, n), 'utf8')); } catch (_) { continue; } read = true; if (l.length) return (kf = l); }
    if (read) kf = [];   // no page file yet (the copy after a deploy brings mirror.json first): do not remember "none"
    return [];
  } };
  cache.set(dir, { key, v });
  while (cache.size > 1500) cache.delete(cache.keys().next().value);
  return v;
}
/** After a deploy the crawled pages arrive after mirror.json (crawl-store.js): get the pages these products' drafts are made from.
 *  false = not all here yet — answer 503 warming_up, never a draft without its features. list: [{ slug, url }] */
async function pagesReady(list, ms = 12000) {
  const store = require('./crawl-store'), end = Date.now() + ms, OUT = require('./crawler-routes').OUT_DIR;
  if (await store.whenPulled(0)) return true;   // no copy is running
  if (!(await store.whenListed(ms))) return false;
  const slugs = new Set((list || []).filter((x) => { if (!x || !x.slug) return false; const f = facts(path.join(OUT, x.slug)); return f && kindOf(x.url, f.specs); }).map((x) => x.slug));
  const got = await Promise.all([...slugs].map((s) => store.ensureProduct(s, Math.max(0, end - Date.now()), /^pc(_raw)?\.html$/)));
  return got.every(Boolean);
}
const WARMING = { error: 'The server is still loading product data. Try again in a minute.', code: 'warming_up' };
/** the draft for one listing: null when it has product text already, or the product has no draft */
function forListing(orig, url, dir) {
  if (hasCopy(orig)) return null;
  const f = facts(dir); if (!f || !kindOf(url, f.specs)) return null;
  return draft({ url, title: f.title, specs: f.specs, features: f.features() });
}

/** one note → a stable key: 'need|warranty' · 'diff|size|…' (what a person has seen is remembered by these) */
const noteKey = (x) => (typeof x === 'string' ? 'need|' + x : ['diff', x.k, x.text, x.lg].join('|'));

module.exports = { noteKey, specMap, keyFeatures, kindOf, draft, hasCopy, insert, marksIn, needIn, diff, triples, facts, forListing, pagesReady, WARMING };
