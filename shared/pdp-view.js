/* pdp-view.js — show a producer's PDP HTML to the reviewer and find what was selected in it (2026-12-22).
   The HTML is someone's upload: it opens in <iframe sandbox="allow-same-origin" srcdoc> without allow-scripts, so its scripts never run,
   and clean() also takes out scripts, frames, redirects and forms. The page above only reads the frame's DOM.
     CliaPdp.clean(html)            → HTML for srcdoc
     CliaPdp.sections(doc)          → [{ el, title }] — jump links, in page order
     CliaPdp.pick(doc, x, y)        → { el, kind: text|picture|section } at a point of the page
     CliaPdp.pathOf(el) · at(doc, path) — child indexes from <body>, stored with the comment
     CliaPdp.label(el, kind, secs)  → 'Dual Inverter Heat Pump' (the text itself, or the section's title) */
(function (root) {
  const CSP = "default-src 'none'; img-src * data: blob:; media-src *; style-src 'unsafe-inline' https:; font-src https: data:; form-action 'none'";
  function clean(html) {
    const d = new DOMParser().parseFromString(String(html || ''), 'text/html');
    d.querySelectorAll('script,noscript,iframe,frame,object,embed,base,meta[http-equiv],link:not([rel~="stylesheet"])').forEach((x) => x.remove());
    d.querySelectorAll('*').forEach((x) => [...x.attributes].forEach((q) => { if (/^on/i.test(q.name) || /^\s*javascript:/i.test(q.value)) x.removeAttribute(q.name); }));
  d.querySelectorAll('img[loading]').forEach((x) => x.removeAttribute('loading'));
    d.querySelectorAll('video').forEach((x) => { x.removeAttribute('autoplay'); x.setAttribute('preload', 'metadata'); });
    d.head.insertAdjacentHTML('afterbegin', `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><meta name="referrer" content="no-referrer"><style>html{overflow:hidden}body{margin:0}</style>`);
    return '<!DOCTYPE html>' + d.documentElement.outerHTML;
  }
  const txt = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();
  const box = (el) => el.getBoundingClientRect();
  const kids = (el) => [...el.children].filter((x) => !/^(STYLE|LINK|META|TITLE|BR|TEMPLATE)$/.test(x.tagName) && box(x).height >= 24 && box(x).width >= 80);
  function headOf(el) {   // the heading of a block: h1–h4, else its largest short text
    const h = [...(el.matches('h1,h2,h3,h4') ? [el] : []), ...el.querySelectorAll('h1,h2,h3,h4')].find((x) => txt(x));
    if (h) return txt(h);
    let best = '', size = 15;
    for (const x of el.querySelectorAll('p,div,span,b,strong,td,th')) {
      if (![...x.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) continue;
      const t = txt(x), s = parseFloat(x.ownerDocument.defaultView.getComputedStyle(x).fontSize) || 0;
      if (t && t.length <= 90 && s > size) { best = t; size = s; }
    }
    return best;
  }
  const hasPic = (el) => el.matches('img,video,picture,svg') || !!el.querySelector('img,video,picture,svg');
  function sections(doc) {
    const out = [], leaf = [];
    // Take a wrapper apart while it holds several blocks and more than one heading (or is very long)
    (function walk(el, deep) {
      const k = kids(el), heads = el.querySelectorAll('h1,h2,h3,h4').length;
      if (deep < 12 && k.length === 1 && box(k[0]).height > box(el).height * .6) return walk(k[0], deep + 1);
      const stacked = k.length > 1 && k.every((x, i) => !i || box(x).top >= box(k[i - 1]).bottom - 2);
      if (deep < 12 && stacked && (el === doc.body || heads > 1 || box(el).height > 2400)) return k.forEach((x) => walk(x, deep + 1));
      if (el !== doc.body) leaf.push(el);
    })(doc.body, 0);
    for (const el of leaf) {
      const t = headOf(el).slice(0, 80);
      if (t) out.push({ el, title: t });
      else if (!out.length && hasPic(el)) out.push({ el, title: 'Main picture' });   // later blocks without a title belong to the section above
    }
    return out;
  }
  /** The section an element is in: the last one that starts at or above it */
  function sectionAt(secs, el) {
    const y = box(el).top + 1; let hit = null;
    for (const s of secs) if (s.el.contains(el)) return s; else if (box(s.el).top <= y) hit = s;
    return hit;
  }
  const PIC = 'img,video,picture,svg,canvas';
  function pick(doc, x, y) {
    let el = doc.elementFromPoint(x, y);
    if (!el || el === doc.documentElement || el === doc.body) return null;
    const p = el.closest(PIC); if (p) return { el: p.closest('picture') || p, kind: 'picture' };
    // a letter in <b> or <span> stands for its whole line or paragraph
    const cs = (e) => doc.defaultView.getComputedStyle(e);
    if ([...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) {
      while (cs(el).display.startsWith('inline') && el.parentElement && el.parentElement !== doc.body) el = el.parentElement;
      return { el, kind: 'text' };
    }
    if (/url\(/.test(cs(el).backgroundImage)) return { el, kind: 'picture' };
    if (!txt(el) && el.querySelectorAll(PIC).length === 1) return { el: el.querySelector(PIC), kind: 'picture' };
    return { el, kind: 'section' };
  }
  function pathOf(el) { const out = []; const b = el.ownerDocument.body; for (let e = el; e && e !== b; e = e.parentElement) out.unshift([...e.parentElement.children].indexOf(e)); return out; }
  function at(doc, path) { let e = doc && doc.body; for (const i of path || []) e = e && e.children[i]; return e && e !== doc.body ? e : null; }
  function label(el, kind, secs) {
    const s = sectionAt(secs, el);
    return (kind === 'text' ? txt(el) : (s && s.title) || (el.getAttribute('alt') || '')).slice(0, 80);
  }
  root.CliaPdp = { clean, sections, sectionAt, pick, pathOf, at, label };
})(window);
