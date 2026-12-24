/* draw.js — 갤러리 자동 제작의 그림 (2026-12-24): 1200×1200 캔버스 한 장. 화면 미리보기와 내려받는 파일이 같은 코드로 그려진다.
     사진은 자르지 않는다 (장혁님 2026-12-24): 원래 비율 그대로 두고 남는 자리에 글을 놓는다. 아주 넓은 사진만 위아래로 배경을 늘린다.
     첫 장의 틀 셋(기본 · 장점 · 행사)은 Retail OBS 갤러리의 첫 이미지와 같은 자리 · 크기 */
(function () {
  const W = 1200, HEAD = "LGEIHeadline, LINESeedSansTH, 'Apple SD Gothic Neo', 'Noto Sans Arabic', sans-serif", TEXT = "LGEIText, LINESeedSansTH, 'Apple SD Gothic Neo', 'Noto Sans Arabic', sans-serif";
  const C = { ink: '#262626', mid: '#4A4946', sub: '#716F6A', warm: '#F0ECE4', soft: '#F6F3EB', line: '#CBC8C2' };
  const proxy = (u) => (/^(blob:|data:|\/)/.test(u) ? u : '/api/proxy-image?url=' + encodeURIComponent(u));
  const cache = new Map();
  /** 사진 하나: { img, x, y, w, h 여백을 걷어낸 자리, blank 검은 화면, bg 위아래 가장자리 색 } */
  function load(url) {
    if (!cache.has(url)) cache.set(url, (async () => {
      const img = new Image(); img.src = proxy(url); await img.decode();
      return { img, ...measure(img) };
    })().catch((e) => { cache.delete(url); throw e; }));
    return cache.get(url);
  }
  function measure(img) {
    const iw = img.naturalWidth, ih = img.naturalHeight, k = Math.min(1, 480 / Math.max(iw, ih)), w = Math.max(1, Math.round(iw * k)), h = Math.max(1, Math.round(ih * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h); const d = g.getImageData(0, 0, w, h).data;
    const at = (x, y) => (y * w + x) * 4, base = [d[at(1, 1)], d[at(1, 1) + 1], d[at(1, 1) + 2]];
    const off = (i) => Math.max(Math.abs(d[i] - base[0]), Math.abs(d[i + 1] - base[1]), Math.abs(d[i + 2] - base[2])) > 14;
    let T = 0, B = h - 1, L = 0, R = w - 1;
    if (Math.min(...base) > 205) {   // 밝은 바탕의 여백만 걷어낸다 — 어두운 바탕은 사진의 일부
      const row = (y) => { let n = 0; for (let x = 0; x < w; x++) if (off(at(x, y))) n++; return n > w * 0.004; }, col = (x) => { let n = 0; for (let y = T; y <= B; y++) if (off(at(x, y))) n++; return n > (B - T) * 0.004; };
      while (T < B && !row(T)) T++; while (B > T && !row(B)) B--; while (L < R && !col(L)) L++; while (R > L && !col(R)) R--;
    }
    if (B - T < h * 0.08 || R - L < w * 0.08) { T = 0; B = h - 1; L = 0; R = w - 1; }
    let black = 0, n = 0; for (let y = T; y <= B; y += 2) for (let x = L; x <= R; x += 2) { const i = at(x, y); n++; if (d[i] < 14 && d[i + 1] < 14 && d[i + 2] < 14) black++; }
const cut = T > 2 || L > 2 || R < w - 3 || B < h - 3;
    let round = 0;   // LG.com 카드의 둥근 모서리가 사진에 남아 있으면 그 크기 (원본 픽셀)
    if (cut) for (const [x, y, a] of [[L, T, 1], [R, T, -1], [L, B, 1], [R, B, -1]]) { let n = 0; while (n < (R - L) * 0.08 && !off(at(x + a * n, y))) n++; if (n < (R - L) * 0.08) round = Math.max(round, n); }
    return { round: round > 1 ? (round + 3) / k : 0, px: 1 / k, x: L / k, y: T / k, w: Math.min(iw, (R - L + 1) / k), h: Math.min(ih, (B - T + 1) / k), blank: black / n > 0.985, trimmed: cut };
  }
  const font = (g, px, wt, fam) => { g.font = `${wt} ${px}px ${fam || HEAD}`; };
  /** 글을 폭에 맞춰 줄로 (낱말 단위, 띄어쓰기 없는 말은 글자 단위) */
  function lines(g, text, w) {
    const out = [];
    for (const para of String(text || '').split('\n')) {
      let cur = ''; const seg = para.match(/\S+\s*/g) || [''];
      for (const s of seg) {
        if (g.measureText((cur + s).trimEnd()).width <= w) { cur += s; continue; }
        if (cur) out.push(cur.trimEnd()); cur = s;
        if (g.measureText(s.trimEnd()).width > w) { let part = ''; for (const ch of [...s]) { if (g.measureText(part + ch).width > w) { out.push(part); part = ''; } part += ch; } cur = part; }
      }
      out.push(cur.trimEnd());
    }
    return out;
  }
  /** 정한 줄 수에 들어갈 때까지 글자를 줄인다. 그래도 넘치면 over */
  function fit(g, text, w, max, from, to, wt, fam) {
    let px = from, L; for (; ; px -= 2) { font(g, px, wt, fam); L = lines(g, text, w); if (L.length <= max || px <= to) break; }
    return { px, wt, fam, L: L.slice(0, max), over: L.length > max };
  }
  function put(g, f, x, y, lh, color, align) {
    font(g, f.px, f.wt, f.fam); g.fillStyle = color; g.textAlign = align || (g.canvas.dir2 === 'rtl' ? 'right' : 'left'); g.textBaseline = 'alphabetic';
    f.L.forEach((l, i) => g.fillText(l, x, y + f.px * 0.82 + i * f.px * lh)); return f.L.length * f.px * lh;
  }
  const box = (g, x, y, w, h, r, fill) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = fill; g.fill(); };
  function contain(g, p, x, y, w, h) { const k = Math.min(w / p.w, h / p.h), dw = p.w * k, dh = p.h * k; g.drawImage(p.img, p.x, p.y, p.w, p.h, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh); return k; }
  /** 사진에 남은 둥근 모서리 메우기: 모서리 밖 점마다 가장 가까운 안쪽 점의 색을 쓴다 — 사진을 깎지 않는다 */
  function corners(g, x, y, w, h, r) {
    for (const [cx, cy, ox, oy] of [[r, r, x, y], [0, r, x + w - r, y], [r, 0, x, y + h - r], [0, 0, x + w - r, y + h - r]]) {
      const im = g.getImageData(ox, oy, r, r), a = im.data, src = a.slice();
      for (let j = 0; j < r; j++) for (let i = 0; i < r; i++) {
        const u = i + 0.5 - cx, v = j + 0.5 - cy, d = Math.hypot(u, v); if (d <= r - 3) continue;
        const f = (r - 3) / d, sx = Math.min(r - 1, Math.max(0, Math.floor(cx + u * f))), sy = Math.min(r - 1, Math.max(0, Math.floor(cy + v * f))); const t = (j * r + i) * 4, q = (sy * r + sx) * 4;
        a[t] = src[q]; a[t + 1] = src[q + 1]; a[t + 2] = src[q + 2];
      }
      g.putImageData(im, ox, oy);
    }
  }
  /** 사진 자리: 비율대로. 넓은 사진(2.6:1 넘음)은 위아래 가장자리를 늘려 채우고, 세로로 긴 사진은 옆을 늘린다 */
  function photo(g, p, x, y, w, minH, maxH, r) {
    const nat = w / (p.w / p.h), h = Math.round(Math.max(minH, Math.min(maxH, nat))); g.save(); g.beginPath(); g.roundRect(x, y, w, h, r); g.clip();
    const inset = p.trimmed ? p.px : 0, q = { ...p, x: p.x + inset, y: p.y + inset, w: p.w - inset * 2, h: p.h - inset * 2 };
    const k = Math.min(w / q.w, h / q.h), dw = q.w * k, dh = q.h * k, dx = x + (w - dw) / 2, dy = y + (h - dh) / 2;
    g.drawImage(q.img, q.x, q.y, q.w, q.h, dx, dy, dw, dh); if (p.round) corners(g, Math.round(dx), Math.round(dy), Math.round(dw), Math.round(dh), Math.ceil(p.round * k));
    // 남는 자리는 (모서리를 메운) 그림의 가장자리 줄을 늘려 채운다
    const L = Math.ceil(dx), Rt = Math.floor(dx + dw), T = Math.ceil(dy), Bt = Math.floor(dy + dh), cv = g.canvas;
    if (Bt - T < h - 1) { g.drawImage(cv, x, T + 1, w, 1, x, y, w, T + 1 - y); g.drawImage(cv, x, Bt - 2, w, 1, x, Bt - 1, w, y + h - Bt + 1); }
    if (Rt - L < w - 1) { g.drawImage(cv, L + 1, y, 1, h, x, y, L + 1 - x, h); g.drawImage(cv, Rt - 2, y, 1, h, Rt - 1, y, x + w - Rt + 1, h); }
    g.restore(); return { h, scale: k };
  }
  let logo;
  const getLogo = () => (logo = logo || (async () => { const i = new Image(); i.src = '/shared/assets/lg-logo.svg'; await i.decode(); return i; })());
  async function brand(g, cx, model, maxW) {
    const l = await getLogo(), lw = 48 * (l.naturalWidth / l.naturalHeight || 2.27); font(g, 44, 400); const s = 'Official Store', sw = g.measureText(s).width, x = cx - (lw + 49 + sw) / 2;
    g.drawImage(l, x, 76, lw, 48); g.fillStyle = C.line; g.fillRect(x + lw + 24, 80, 1, 40); g.fillStyle = C.sub; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(s, x + lw + 49, 102);
    if (!model) return; const f = fit(g, model, maxW - 64, 2, 28, 22, 400); const w = Math.max(...f.L.map((t) => g.measureText(t).width)) + 64, h = 32 + f.L.length * f.px * 1.2;
    box(g, cx - w / 2, 164, w, h, 16, C.warm); put(g, f, cx, 164 + 16 + f.px * 0.1, 1.2, C.mid, 'center');
  }
  async function frame(g, s, m) {
    const side = s.frame === 'usp' || s.frame === 'promo', cx = side ? 380 : 600; let over = false, scale = null;
    if (s.pics[0]) { const p = await load(s.pics[0]); scale = side ? contain(g, p, 50, 294, 660, 800) : contain(g, p, 200, 280, 800, 800); }
    await brand(g, cx, m.model, side ? 650 : 700);
    if (!side) return { scale };
    g.fillStyle = C.warm; g.fillRect(760, 0, 440, W); const X = 800; let y = 50; const o = s.side || {};
    const pill = (t, bg, fg, px, wt, pad, lh) => { if (!t) return; const f = fit(g, t, 320, 2, px, 24, wt), h = f.L.length * f.px * lh + pad * 2; box(g, X, y, 360, h, 16, bg); put(g, f, X + 180, y + pad + f.px * (lh - 1) / 2, lh, fg, 'center'); over = over || f.over; y += h + 16; };
    if (s.frame === 'usp') {
      pill(o.top, C.mid, '#fff', 30, 400, 18, 1.2); pill(o.big, C.soft, C.ink, 48, 600, 34, 1.15); for (const t of [o.a, o.b]) pill(t, C.soft, C.ink, 30, 400, 20, 1.2);
      const rows = (o.rows || []).filter((r) => r.on !== false && r.text).slice(0, 5); if (rows.length) {
        const H = Math.min(190, (1138 - y) / rows.length); box(g, X, y, 360, H * rows.length + 12, 20, '#fff');
        for (const [i, r] of rows.entries()) { const ry = y + 6 + i * H, t = Math.min(128, H - 28); if (i) { g.fillStyle = '#E6E1D6'; g.fillRect(X + 20, ry, 320, 1); }
          if (r.pic) { try { const p = await load(r.pic); g.save(); g.beginPath(); g.roundRect(X + 20, ry + (H - t) / 2, t, t, 12); g.clip(); const q = Math.min(p.w, p.h), sq = p.w / p.h > 0.6 && p.w / p.h < 1.35; g.fillStyle = '#fff'; g.fillRect(X + 20, ry, t, H); if (sq) contain(g, p, X + 20, ry + (H - t) / 2, t, t); else g.drawImage(p.img, p.x + (p.w - q) / 2, p.y + (p.h - q) / 2, q, q, X + 20, ry + (H - t) / 2, t, t); g.restore(); } catch (_) {} }
          const tx = X + 20 + (r.pic ? t + 18 : 0), f = fit(g, r.text, X + 346 - tx, 4, 28, 20, 400); put(g, f, tx, ry + (H - f.L.length * f.px * 1.15) / 2, 1.15, C.mid, 'left'); over = over || f.over; }
      }
    } else {
      if (o.kv) { const p = await load(o.kv); photo(g, p, X, y, 360, 200, 260, 20); y += 290; }
      else if (o.name) { box(g, X, y, 360, 260, 20, '#A50034'); const f = fit(g, o.name, 310, 3, 58, 32, 700); put(g, f, X + 180, y + (260 - f.L.length * f.px * 1.1) / 2, 1.1, '#fff', 'center'); over = over || f.over; y += 290; }
      pill(o.date, C.mid, '#fff', 30, 400, 18, 1.2); y += 14;
      for (const v of (o.v || []).filter((q) => q.value).slice(0, 4)) {
        box(g, X, y, 360, 165, 12, '#fff'); g.fillStyle = C.warm; for (const e of [X, X + 360]) { g.beginPath(); g.arc(e, y + 82, 20, 0, Math.PI * 2); g.fill(); }
        if (v.title) put(g, fit(g, v.title, 300, 1, 30, 22, 600), X + 180, y + 20, 1.18, C.ink, 'center');
        const f = fit(g, v.value, 300, 1, 80, 36, 600); put(g, f, X + 180, y + (v.title ? 62 : 42) + (80 - f.px) / 2, 1.1, C.ink, 'center'); over = over || f.over; y += 181; }
    }
    return { scale, over };
  }
  async function card(g, s, m) {
    const p = s.pics[0] ? await load(s.pics[0]) : null, ms = m.style === 'ms', X = 90, w = W - X * 2, tx = m.rtl ? W - X : X;
    const wide = ms && p && p.w / p.h > 1.9;   // 사진이 낮으면 글을 키워 빈자리를 채운다
    const H = fit(g, s.title, w, 2, wide ? 72 : 60, 44, 600), B = s.body ? fit(g, s.body, w, 4, wide ? 42 : 36, 28, 400, TEXT) : null;
    const th = H.L.length * H.px * 1.12 + (B ? 28 + B.L.length * B.px * 1.3 : 0); let r = null, ty;
    const text = (y) => { const a = put(g, H, tx, y, 1.12, '#000', m.rtl ? 'right' : 'left'); if (B) put(g, B, tx, y + a + 28, 1.3, C.ink, m.rtl ? 'right' : 'left'); };
    if (ms) { if (p) r = photo(g, p, 0, 0, W, 520, Math.min(860, W - th - 150), 0); const h = r ? r.h : 700; if (!p) box(g, 0, 0, W, h, 0, C.soft); ty = h + Math.max(60, (W - h - th) / 2 - 16); text(ty); }
    else { if (p) { const nat = w / (p.w / p.h), max = W - 90 - 90 - th - 40, h = Math.max(440, Math.min(max, nat)); r = photo(g, p, X, W - 90 - h, w, h, h, 15); ty = Math.max(80, (W - 90 - h - th) / 2 + 10); } else { box(g, X, 412, w, 698, 15, C.soft); ty = 90; } text(ty); }
    return { scale: r && r.scale, over: H.over || !!(B && B.over) };
  }
  async function draw(canvas, s, m) {
    canvas.width = canvas.height = W; canvas.dir2 = m.rtl ? 'rtl' : 'ltr'; canvas.dir = 'ltr'; const g = canvas.getContext('2d'); g.direction = m.rtl ? 'rtl' : 'ltr'; g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, W);
    await Promise.all([[400, HEAD], [600, HEAD], [700, HEAD], [400, TEXT]].map(([wt, f]) => document.fonts.load(`${wt} 40px ${f.split(',')[0]}`, 'Ag').catch(() => {})));
    if (s.kind === 'frame') return frame(g, s, m);
    if (s.kind === 'photo') { if (!s.pics[0]) { box(g, 90, 200, 1020, 800, 15, C.soft); return {}; } return { scale: contain(g, await load(s.pics[0]), 60, 60, 1080, 1080) }; }
    return card(g, s, m);
  }
  /* 압축 없이 묶는 zip (JPEG 은 더 줄지 않는다) */
  const CRC = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  function zip(files) {
    const enc = new TextEncoder(), parts = [], dir = []; let at = 0;
    for (const [name, b] of files) {
      const n = enc.encode(name); let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); c = ~c >>> 0;
      const rec = (sig, extra) => { const v = new DataView(new ArrayBuffer(extra ? 46 : 30)); let o = 0; const u4 = (x) => { v.setUint32(o, x, true); o += 4; }, u2 = (x) => { v.setUint16(o, x, true); o += 2; };
        u4(sig); if (extra) u2(20); u2(20); u2(0x800); u2(0); u2(0); u2(0x21); u4(c); u4(b.length); u4(b.length); u2(n.length); u2(0); if (extra) { u2(0); u2(0); u2(0); u4(0); u4(at); } return new Uint8Array(v.buffer); };
      dir.push(rec(0x02014b50, true), n); parts.push(rec(0x04034b50, false), n, b); at += 30 + n.length + b.length;
    }
    const size = dir.reduce((a, x) => a + x.length, 0), e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, at, true);
    return new Blob([...parts, ...dir, new Uint8Array(e.buffer)], { type: 'application/zip' });
  }
  window.GmDraw = { draw, load, zip, proxy };
})();
