/* draw.js — 갤러리 자동 제작의 그림 (2026-12-24): 1200×1200 캔버스 한 장. 화면 미리보기와 내려받는 파일이 같은 코드로 그려진다.
     사진은 자르지 않는다 (장혁님 2026-12-24): 상자에 통째로 넣고 남는 자리는 배경을 늘려 채운다.
     디자인은 하나 (장혁님 2026-12-24): 모든 장이 같은 상자 · 글 자리를 쓴다. OBS 에서 온 것은 '장점 모아보기'와 '행사 알림' 두 장의 구성뿐이다 */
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
    const at = (x, y) => (y * w + x) * 4, bold = (i) => Math.max(Math.abs(d[i] - base[0]), Math.abs(d[i + 1] - base[1]), Math.abs(d[i + 2] - base[2])) > 40, base = [d[at(1, 1)], d[at(1, 1) + 1], d[at(1, 1) + 2]];
    const off = (i) => Math.max(Math.abs(d[i] - base[0]), Math.abs(d[i + 1] - base[1]), Math.abs(d[i + 2] - base[2])) > 14;
    let T = 0, B = h - 1, L = 0, R = w - 1;
    if (Math.min(...base) > 205) {   // 밝은 바탕의 여백만 걷어낸다 — 어두운 바탕은 사진의 일부
      const row = (y) => { let n = 0; for (let x = 0; x < w; x++) if (off(at(x, y))) n++; return n > 0; }, col = (x) => { let n = 0; for (let y = T; y <= B; y++) if (off(at(x, y))) n++; return n > 0; };
      while (T < B && !row(T)) T++; while (B > T && !row(B)) B--; while (L < R && !col(L)) L++; while (R > L && !col(R)) R--;
    }
    if (B - T < h * 0.08 || R - L < w * 0.08) { T = 0; B = h - 1; L = 0; R = w - 1; }
    let black = 0, n = 0; for (let y = T; y <= B; y += 2) for (let x = L; x <= R; x += 2) { const i = at(x, y); n++; if (d[i] < 14 && d[i + 1] < 14 && d[i + 2] < 14) black++; }
    const cut = T > 2 || L > 2 || R < w - 3 || B < h - 3;
    let round = 0;   // LG.com 카드의 둥근 모서리가 사진에 남아 있으면 그 크기 (원본 픽셀)
    if (cut) {   // 줄마다 거의 꽉 찬 네모 = 카드 사진. 가장자리가 옅어지면(그림자) 물건 사진이다
      const full = (n, of) => n > of * 0.7, rows = (y) => { let n = 0; for (let x = L; x <= R; x++) if (bold(at(x, y))) n++; return full(n, R - L); }, cols = (x) => { let n = 0; for (let y = T; y <= B; y++) if (bold(at(x, y))) n++; return full(n, B - T); };
      let t = T, b = B, l = L, r = R; while (t < T + 4 && !rows(t)) t++; while (b > B - 4 && !rows(b)) b--; while (l < L + 4 && !cols(l)) l++; while (r > R - 4 && !cols(r)) r--;
      if (rows(t) && rows(b) && cols(l) && cols(r)) { T = t; B = b; L = l; R = r; round = 2; for (const [x, y, a] of [[L, T, 1], [R, T, -1], [L, B, 1], [R, B, -1]]) { let n = 0; while (n < (R - L) * 0.08 && !off(at(x + a * n, y))) n++; round = Math.max(round, n); } }
    }
    return { base, round: round > 1 ? (round + 3) / k : 0, px: 1 / k, x: L / k, y: T / k, w: Math.min(iw, (R - L + 1) / k), h: Math.min(ih, (B - T + 1) / k), blank: black / n > 0.985, trimmed: cut };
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
    if (/[\u0E00-\u0E7F]/.test(text)) fam = "LINESeedSansTH, 'LG Smart UI', Thonburi, sans-serif";   // 태국어는 LGEI 글꼴에서 글자 사이가 벌어진다
    let px = from, L; for (; ; px -= 2) { font(g, px, wt, fam); L = lines(g, text, w); if (L.length <= max || px <= to) break; }
    if (L.length > 1 && L.length <= max && g.measureText(L[L.length - 1]).width < w * 0.25) {   // 끝 줄에 한 낱말만 남으면 조금 줄여 한 줄을 없앤다
      for (let q = px - 2; q >= Math.max(to, px * 0.85); q -= 2) { font(g, q, wt, fam); const M = lines(g, text, w); if (M.length < L.length) { px = q; L = M; break; } }
      font(g, px, wt, fam);
    }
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
  /* 자리: 모든 장이 같다. ms = 그림 상자 위 · 글 아래 왼쪽, hs = 글 위 가운데 · 그림 상자 아래 */
  const LAY = { ms: { x: 58, y: 58, w: 1084, h: 700, r: 24, tx: 58, tw: 1084, ty: 806 }, hs: { x: 36, y: 464, w: 1128, h: 700, r: 48, tx: 600, tw: 1020, ty: 250 } };
  // 장점 · 행사 장은 제품이 크게 보이게 상자만 더 높다 (여백 · 모서리 · 글꼴은 같다)
  const TALL = { ms: { ...LAY.ms, h: 880, ty: 966, small: true }, hs: { ...LAY.hs, y: 300, h: 864, ty: 168, small: true } };
  const layOf = (s, m) => (s.kind === 'sum' || s.kind === 'promo' ? TALL : LAY)[m.style];
  const sheet = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return [c, c.getContext('2d', { willReadFrequently: true })]; };
  /** 사진을 자르지 않고 상자에 넣는다. 남는 위아래(또는 옆)는 사진을 뒤집어 흐리게 이어 붙인다. 흰 · 베이지 바탕의 물건 사진은 그 바탕색으로 */
  function fill(g, p, b) {
    const flat = p.trimmed && !p.round, m = flat ? 48 : 0, e = p.trimmed ? p.px : 0, sw = p.w - e * 2, sh = p.h - e * 2, k = Math.min((b.w - m * 2) / sw, (b.h - m * 2) / sh);
    const [c, q] = sheet(sw * k, sh * k), w = c.width, h = c.height, x = Math.round((b.w - w) / 2), y = Math.round((b.h - h) / 2); q.imageSmoothingQuality = 'high';
    q.drawImage(p.img, p.x + e, p.y + e, sw, sh, 0, 0, w, h); if (p.round) corners(q, 0, 0, w, h, Math.ceil(p.round * k));
    g.save(); g.beginPath(); g.roundRect(b.x, b.y, b.w, b.h, b.r); g.clip(); g.translate(b.x, b.y);
    if (flat) { g.fillStyle = `rgb(${p.base})`; g.fillRect(0, 0, b.w, b.h); g.drawImage(p.img, x - (p.x + e) * k, y - (p.y + e) * k, p.img.naturalWidth * k, p.img.naturalHeight * k); }   // 그림자가 끊기지 않게 바탕까지 통째로
    else if (x < 1 && y < 1) g.drawImage(c, 0, 0, b.w, b.h);
    else {
      const [t, u] = sheet(b.w, b.h);
      for (const [dx, dy] of [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]]) { u.save(); u.translate(x + dx * w + (dx ? w : 0), y + dy * h + (dy ? h : 0)); u.scale(dx ? -1 : 1, dy ? -1 : 1); u.drawImage(c, 0, 0); u.restore(); }
      g.filter = 'blur(26px)'; g.drawImage(t, -40, -40, b.w + 80, b.h + 80); g.filter = 'none';
      const F = 18; q.globalCompositeOperation = 'destination-out';   // 이음매만 살짝 풀어 준다
      for (const [on, x0, y0, x1, y1] of [[y > 0, 0, 0, 0, F], [y > 0, 0, h, 0, h - F], [x > 0, 0, 0, F, 0], [x > 0, w, 0, w - F, 0]]) { if (!on) continue; const a = q.createLinearGradient(x0, y0, x1, y1); a.addColorStop(0, 'rgba(0,0,0,1)'); a.addColorStop(1, 'rgba(0,0,0,0)'); q.fillStyle = a; q.fillRect(0, 0, w, h); }
      g.drawImage(c, x, y);
    }
    if (flat && Math.min(...p.base) > 240) { g.beginPath(); g.roundRect(1, 1, b.w - 2, b.h - 2, b.r); g.lineWidth = 2; g.strokeStyle = '#E6E1D6'; g.stroke(); }   // 흰 바탕 사진은 상자 테두리로
    g.restore(); return k;
  }
  /** 제목 · 설명: 모든 장이 같은 자리 · 같은 크기 */
  function words(g, s, m) {
    const ms = m.style === 'ms', b = layOf(s, m), w = b.tw, H = fit(g, s.title, w, 2, b.small ? 56 : 72, 40, 600), B = s.body ? fit(g, s.body, w, b.small ? 2 : 3, b.small ? 36 : 42, 28, 400, TEXT) : null;
    const hh = H.L.length * H.px * 1.15, bh = B ? 14 + B.L.length * B.px * 1.32 : 0, al = ms ? (m.rtl ? 'right' : 'left') : 'center', x = ms ? (m.rtl ? W - b.tx : b.tx) : b.tx, y = ms ? b.ty : Math.max(36, b.ty - (hh + bh) / 2);
    if (s.title) put(g, H, x, y, 1.15, '#1a1a1a', al); if (B) put(g, B, x, y + hh + 14, 1.32, '#333', al); return H.over || !!(B && B.over);
  }
  /** 장점 모아보기 · 행사 알림 (Retail OBS 의 첫 이미지 구성을 같은 상자 안에). 넓은 제품은 위아래, 긴 제품은 좌우로 나눈다 */
  async function panel(g, s, m) {
    const b = layOf(s, m), G = 24, p = s.pics[0] ? await load(s.pics[0]) : null, wide = !p || p.w / p.h > 1.25; box(g, b.x, b.y, b.w, b.h, b.r, C.soft); let over = false, scale = null;
    const list = s.kind === 'promo' ? (s.v || []).filter((q) => q.value).slice(0, wide ? 3 : 4) : (s.rows || []).filter((r) => r.on !== false && r.text).slice(0, wide ? 4 : 5), n = list.length, R = Math.max(12, b.r - 10);
    const a = { x: b.x + G, y: b.y + G, w: n && !wide ? b.w * 0.52 : b.w - G * 2, h: n && wide ? b.h - G * 3 - (s.kind === 'promo' ? 190 : 252) : b.h - G * 2 };
    box(g, a.x, a.y, a.w, a.h, R, '#fff'); if (p) scale = contain(g, p, a.x + 28, a.y + 28, a.w - 56, a.h - 56); if (!n) return { scale };
    const z = wide ? { x: b.x + G, y: a.y + a.h + G, w: b.w - G * 2, h: b.y + b.h - G - (a.y + a.h + G) } : { x: a.x + a.w + G, y: b.y + G, w: b.x + b.w - G - (a.x + a.w + G), h: b.h - G * 2 };
    const gap = 16, cw = wide ? (z.w - gap * (n - 1)) / n : z.w, ch = wide ? z.h : Math.min(230, (z.h - gap * (n - 1)) / n), top = wide ? z.y : z.y + (z.h - ch * n - gap * (n - 1)) / 2;
    for (const [i, r] of list.entries()) {
      const x = z.x + (wide ? i * (cw + gap) : 0), y = top + (wide ? 0 : i * (ch + gap)); box(g, x, y, cw, ch, Math.min(R, 24), '#fff');
      if (s.kind === 'promo') {
        const T = r.title ? fit(g, r.title, cw - 40, 1, 32, 22, 400, TEXT) : null, V = fit(g, r.value, cw - 40, 1, 78, 34, 600), hh = (T ? T.px * 1.3 + 6 : 0) + V.px * 1.1, y0 = y + (ch - hh) / 2;
        if (T) put(g, T, x + cw / 2, y0, 1.3, '#333', 'center'); put(g, V, x + cw / 2, y0 + (T ? T.px * 1.3 + 6 : 0), 1.1, '#A50034', 'center'); over = over || V.over || !!(T && T.over); continue;
      }
      const t = wide ? 112 : Math.min(150, ch - 28), th = async (tx, ty) => { try { const q = await load(r.pic), k = Math.min(q.w, q.h), sq = q.w / q.h > 0.6 && q.w / q.h < 1.35; g.save(); g.beginPath(); g.roundRect(tx, ty, t, t, 14); g.clip(); if (sq) contain(g, q, tx, ty, t, t); else g.drawImage(q.img, q.x + (q.w - k) / 2, q.y + (q.h - k) / 2, k, k, tx, ty, t, t); g.restore(); } catch (_) {} };
      if (wide) { const f = fit(g, r.text, cw - 28, 3, 26, 20, 600), hh = f.L.length * f.px * 1.18, y0 = y + (ch - (r.pic ? t + 14 : 0) - hh) / 2; if (r.pic) await th(x + (cw - t) / 2, y0); put(g, f, x + cw / 2, y0 + (r.pic ? t + 14 : 0), 1.18, '#1a1a1a', 'center'); over = over || f.over; }
      else { const tx = m.rtl ? x + cw - 16 - t : x + 16, lx = r.pic ? t + 20 : 0; if (r.pic) await th(tx, y + (ch - t) / 2); const f = fit(g, r.text, cw - 40 - lx, 3, 30, 20, 600); put(g, f, m.rtl ? x + cw - 20 - lx : x + 20 + lx, y + (ch - f.L.length * f.px * 1.18) / 2, 1.18, '#1a1a1a', m.rtl ? 'right' : 'left'); over = over || f.over; }
    }
    return { scale, over };
  }
  async function draw(canvas, s, m) {
    canvas.width = canvas.height = W; canvas.dir2 = m.rtl ? 'rtl' : 'ltr'; canvas.dir = 'ltr'; const g = canvas.getContext('2d'); g.direction = m.rtl ? 'rtl' : 'ltr'; g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, W);
    await Promise.all([[400, HEAD], [600, HEAD], [700, HEAD], [400, TEXT], [400, 'LINESeedSansTH'], [600, 'LINESeedSansTH']].map(([wt, f]) => document.fonts.load(`${wt} 40px ${f.split(',')[0]}`, 'Agก').catch(() => {})));
    if (s.kind === 'sum' || s.kind === 'promo') { const r = await panel(g, s, m); return { ...r, over: words(g, s, m) || r.over }; }
    if (s.kind === 'photo' || (s.pics[0] && !s.title && !s.body)) { /* 글이 없는 칸은 사진만 */ if (!s.pics[0]) { box(g, 90, 200, 1020, 800, 15, C.soft); return {}; } return { scale: contain(g, await load(s.pics[0]), 60, 60, 1080, 1080) }; }
    const b = layOf(s, m), u = s.view || s.pics[0]; let scale = null; if (u) scale = fill(g, await load(u), b); else box(g, b.x, b.y, b.w, b.h, b.r, C.soft); return { scale, over: words(g, s, m) };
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
