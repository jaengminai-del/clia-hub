/**
 * mail-darksim.js — 메일 다크 모드 모의 (2026-12-03, Outlook 다크 테마에서 제목 · 소개 글이 흰 바탕 흰 글자로 깨진 건)
 *
 * Outlook(웹 · 새 Outlook) 다크 모드가 하는 일을 흉내 낸다:
 *   1) 칸마다 적힌 색을 바꾼다 — 밝은 바탕은 어둡게, 어두운 글자는 밝게 (HSL 밝기 뒤집기). 바꾼 값은 인라인 !important 로 들어간다.
 *   2) <style> 의 body 선택자를 div 로 바꾼다 ([data-ogsb] body → [data-ogsb] div). [data-ogsb] · [data-ogsc] 는 늘 맞는다고 본다.
 * 그다음 보이는 글자마다 「글자색 · 그 뒤 바탕색」 대비를 잰다 (WCAG). 테스트(tests/mail-dark.test.cjs)와
 * 메일 미리 보기(accounts/mails.html 「Outlook 다크 (모의)」 — /api/v1/accounts/mail-preview?dark=1)가 쓴다.
 *   audit(html, { mode: 'light' | 'outlook' }) → [{ text, fg, bg, ratio }]
 *   outlookHtml(html) → 인라인 색을 바꾼 HTML (미리 보기용)
 * 우리 메일 틀(bulk-mail.js)만 다루는 작은 HTML 읽개 — 일반 HTML 해석기가 아니다.
 */

const VOID = new Set(['meta', 'img', 'br', 'hr', 'input', 'link', 'col', 'area', 'base', 'wbr', 'source']);
const NAMED = { white: '#ffffff', black: '#000000' };

// ── 색 ──
function hex(c) {
  const s = String(c || '').trim().toLowerCase();
  if (NAMED[s]) return NAMED[s];
  const m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (!m) return null;
  return m[1].length === 3 ? '#' + m[1].split('').map((x) => x + x).join('') : '#' + m[1];
}
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (a) => '#' + a.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
function lum(h) {
  const [r, g, b] = rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** HSL 밝기만 뒤집는다 (색상 · 채도는 그대로) */
function invertL(h) {
  let [r, g, b] = rgb(h).map((v) => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let hh = 0, s = 0;
  if (d) {
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    hh /= 6;
  }
  const L = 1 - l;
  if (!s) return toHex([L * 255, L * 255, L * 255]);
  const q = L < 0.5 ? L * (1 + s) : L + s - L * s, p = 2 * L - q;
  const f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return toHex([f(hh + 1 / 3) * 255, f(hh) * 255, f(hh - 1 / 3) * 255]);
}
/** Outlook 다크: 밝은 바탕 → 어둡게, 어두운 글자 → 밝게. 이미 어두운 바탕(빨간 버튼 등) · 밝은 글자는 그대로 */
const darkBg = (h) => (lum(h) > 0.4 ? invertL(h) : h);
const darkFg = (h) => (lum(h) < 0.4 ? invertL(h) : h);

// ── 읽기 ──
function attrs(s) {
  const o = {};
  for (const m of s.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) o[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return o;
}
function decls(style) {
  const o = {};
  for (const part of String(style || '').split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const k = part.slice(0, i).trim().toLowerCase(); let v = part.slice(i + 1).trim();
    const imp = /!important\s*$/i.test(v); if (imp) v = v.replace(/!important\s*$/i, '').trim();
    if (k) o[k] = { v, imp };
  }
  return o;
}
function parse(html) {
  const root = { tag: '#root', a: {}, kids: [], parent: null };
  const re = /<!--[\s\S]*?-->|<![^>]*>|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g;
  let cur = root, last = 0, m;
  while ((m = re.exec(html))) {
    if (m.index > last) cur.kids.push({ text: html.slice(last, m.index), parent: cur });
    last = re.lastIndex;
    if (!m[2]) continue;
    const tag = m[2].toLowerCase();
    if (m[1]) { let n = cur; while (n && n.tag !== tag) n = n.parent; if (n && n.parent) cur = n.parent; continue; }
    const el = { tag, a: attrs(m[3] || ''), kids: [], parent: cur };
    el.s = decls(el.a.style);
    cur.kids.push(el);
    if (tag === 'style' || tag === 'title' || tag === 'script') {
      const end = html.toLowerCase().indexOf(`</${tag}`, last);
      el.raw = html.slice(last, end < 0 ? html.length : end);
      last = end < 0 ? html.length : html.indexOf('>', end) + 1; re.lastIndex = last;
      continue;
    }
    if (!VOID.has(tag) && !m[4]) cur = el;
  }
  if (last < html.length) cur.kids.push({ text: html.slice(last), parent: cur });
  return root;
}
function walk(n, fn) { for (const k of n.kids || []) { fn(k); if (k.kids) walk(k, fn); } }

// <style> 규칙: @media 안의 것도 (Outlook 은 미디어 조건을 안 따질 수 있다) · 주석 빼고
function rules(root, mode) {
  const out = [];
  walk(root, (n) => {
    if (n.tag !== 'style') return;
    const css = n.raw.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
      for (let sel of m[1].split(',')) {
        sel = sel.trim();
        if (!sel || /^(from|to|\d+%)$/.test(sel)) continue;
        const og = /\[data-ogs[bc]\]/.test(sel);
        if (mode === 'light' && og) continue;
        if (mode === 'outlook') sel = sel.replace(/(^|[\s>+~])body\b/g, '$1div');   // Outlook 이 body 를 div 로
        const last = sel.split(/[\s>+~]+/).pop().replace(/\[data-ogs[bc]\]/g, '');
        if (!last || /^:/.test(last)) continue;   // :root 등
        const t = last.match(/^[a-z][a-z0-9]*/i), cls = [...last.matchAll(/\.([\w-]+)/g)].map((x) => x[1]);
        out.push({ tag: t ? t[0].toLowerCase() : null, cls, d: decls(m[2]) });
      }
    }
  });
  return out;
}
const matches = (el, r) => (!r.tag || r.tag === el.tag) && r.cls.every((c) => String(el.a.class || '').split(/\s+/).includes(c));
const colorOf = (v) => { const m = String(v || '').match(/#[0-9a-fA-F]{3,6}\b|\b(white|black)\b/); return m ? hex(m[0]) : null; };

/** 칸마다 실제로 그려질 글자색 · 바탕색 (모드별) */
function paint(root, mode) {
  const rs = rules(root, mode), dark = mode === 'outlook';
  walk(root, (el) => {
    if (!el.tag) return;
    const s = el.s;
    let bg = colorOf((s['background-color'] || s.background || {}).v) || colorOf(el.a.bgcolor);
    let fg = colorOf((s.color || {}).v);
    el.own = !!(bg && fg);   // 인라인으로 바탕 · 글자색을 둘 다 적었나
    let bgImp = !!bg && dark, fgImp = !!fg && dark;   // Outlook 이 바꾼 인라인 색은 !important
    if (dark) { if (bg) bg = darkBg(bg); if (fg) fg = darkFg(fg); }
    if (!dark) { bgImp = !!bg && !!((s['background-color'] || s.background || {}).imp); fgImp = !!fg && !!(s.color || {}).imp; }
    for (const r of rs) {
      if (!matches(el, r)) continue;
      const rb = r.d['background-color'] || r.d.background, rf = r.d.color;
      if (rb && colorOf(rb.v) && (rb.imp ? !bgImp : !bg)) { bg = colorOf(rb.v); bgImp = rb.imp; }
      if (rf && colorOf(rf.v) && (rf.imp ? !fgImp : !fg)) { fg = colorOf(rf.v); fgImp = rf.imp; }
    }
    el.bg = bg; el.fg = fg;
  });
}
const hidden = (el) => { for (let n = el; n; n = n.parent) if (n.s && /none/.test((n.s.display || {}).v || '')) return true; return false; };
const inHead = (el) => { for (let n = el; n; n = n.parent) if (n.tag === 'head' || n.tag === 'style' || n.tag === 'title') return true; return false; };
const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

/** 보이는 글자마다 { text, fg, bg, ratio, owner } — owner: 글자를 바로 감싼 요소가 인라인으로 바탕 · 글자색을 둘 다 적었는지 */
function audit(html, { mode = 'outlook' } = {}) {
  const root = parse(html);
  paint(root, mode);
  const dark = mode === 'outlook';
  const out = [];
  walk(root, (n) => {
    if (n.tag || !n.parent) return;
    const text = decode(n.text).trim();
    if (!text || inHead(n.parent) || hidden(n.parent)) return;
    let fg = null, bg = null;
    for (let e = n.parent; e && (!fg || !bg); e = e.parent) { if (!fg && e.fg) fg = e.fg; if (!bg && e.bg) bg = e.bg; }
    fg = fg || (dark ? darkFg('#000000') : '#000000'); bg = bg || (dark ? darkBg('#ffffff') : '#ffffff');
    out.push({ text: text.slice(0, 60), tag: n.parent.tag, fg, bg, ratio: Math.round(contrast(fg, bg) * 100) / 100, owner: !!n.parent.own });
  });
  return out;
}

/** 미리 보기용: 인라인 색(bgcolor · background · color · border)을 Outlook 다크처럼 바꾸고 <style> 의 body → div */
function outlookHtml(html) {
  const bgHex = (h) => darkBg(hex(h) || h), fgHex = (h) => darkFg(hex(h) || h);
  return html
    .replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, a, css, c) => a + css.replace(/(^|[\s>+~,{}])body\b/g, '$1div') + c)
    .replace(/\sbgcolor="(#[0-9a-fA-F]{3,6})"/g, (_, h) => ` bgcolor="${bgHex(h)}" data-ogsb="${h}"`)
    .replace(/\sstyle="([^"]*)"/g, (_, st) => ` style="${st
      .replace(/(^|;)\s*(background(?:-color)?|border(?:-[a-z]+)*)\s*:([^;]*)/gi, (m, p, k, v) => `${p}${k}:${v.replace(/#[0-9a-fA-F]{3,6}\b/g, (h) => bgHex(h))}`)
      .replace(/(^|;)\s*color\s*:\s*(#[0-9a-fA-F]{3,6})/gi, (m, p, h) => `${p}color:${fgHex(h)}`)}"`);
}

module.exports = { audit, outlookHtml, contrast, lum, invertL, darkBg, darkFg, parse };
