/* draw.js — 갤러리 자동 제작의 그림 (2026-12-24): 1200×1200 캔버스 한 장. 화면 미리보기와 내려받는 파일이 같은 코드로 그려진다.
     사진은 자르지 않는다 (장혁님 2026-12-24): 상자에 통째로 넣고 남는 자리는 배경을 늘려 채운다.
     모든 장이 Retail OBS 빌더의 포맷을 따른다 (장혁님 2026-12-24): 제품 · 장점 · 행사 = 로고와 모델명이 있는 첫 이미지, 기능 = 글 위 · 사진 아래 */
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
  /** 일부러 거칠게 만든 사진(화질 개선 '전' 그림)인가: 세로 경계가 일정한 간격(4~16점)으로 몰려 있으면 그렇다 */
  function mosaic({ img }) {
    const [, g] = sheet(img.naturalWidth, img.naturalHeight), w = g.canvas.width, h = g.canvas.height; g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, w, h).data, E = new Float64Array(w - 1);
    for (let y = 0; y < h; y += 3) for (let x = 0; x < w - 1; x++) { const i = (y * w + x) * 4; E[x] += Math.min(40, Math.abs(d[i + 1] - d[i + 5])); }
    const avg = E.reduce((a, b) => a + b, 0) / E.length || 1; for (let n = 4; n <= 16; n++) for (let o = 0; o < n; o++) { let v = 0, c = 0; for (let x = o; x < E.length; x += n) { v += E[x]; c++; } if (v / c > avg * 2.4) return true; } return false;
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
    if (wt > 400 && L.length > 1 && L.length <= max && g.measureText(L[L.length - 1]).width < w * 0.25) {   // 끝 줄에 한 낱말만 남으면 조금 줄여 한 줄을 없앤다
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
  /* 자리 (1200 기준): 기능 장 = 여백 90 · 사진 상자 1020×698 / 장점 · 행사 장 = 왼쪽 760 제품, 오른쪽 440 베이지 단 */
  const BOX = { x: 90, y: 412, w: 1020, h: 698, r: 15 }, COL = { x: 800, y: 50, w: 360, bottom: 1150 };
  const sheet = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return [c, c.getContext('2d', { willReadFrequently: true })]; };
  /** 상자 크기는 모든 장이 같다 (장혁님 2026-12-24). 사진은 많아야 8% 만 자르고 남는 자리는 사진을 뒤집어 흐리게 이어 붙인다. full = 사람이 고르면 꽉 채운다. 밝은 바탕의 물건 사진은 그 바탕색으로 통째로 */
  function fill(g, p, full) {
    const flat = p.trimmed && !p.round, white = flat && Math.min(...p.base) > 240, m = flat ? (white ? 28 : 48) : 0, e = p.trimmed ? p.px : 0, sw = p.w - e * 2, sh = p.h - e * 2, b = BOX, k0 = Math.min((b.w - m * 2) / sw, (b.h - m * 2) / sh), k = flat ? k0 : k0 * Math.min(full ? 99 : 1 / 0.92, Math.max(b.w / sw, b.h / sh) / k0);
    const [c, q] = sheet(sw * k, sh * k), w = c.width, h = c.height, x = Math.round((b.w - w) / 2), y = Math.round((b.h - h) / 2); q.imageSmoothingQuality = 'high';
    q.drawImage(p.img, p.x + e, p.y + e, sw, sh, 0, 0, w, h); if (p.round) corners(q, 0, 0, w, h, Math.ceil(p.round * k));
    g.save(); g.beginPath(); g.roundRect(b.x, b.y, b.w, b.h, b.r); g.clip(); g.translate(b.x, b.y);
    if (flat) { g.fillStyle = `rgb(${p.base})`; g.fillRect(0, 0, b.w, b.h); g.drawImage(p.img, x - (p.x + e) * k, y - (p.y + e) * k, p.img.naturalWidth * k, p.img.naturalHeight * k); }   // 그림자가 끊기지 않게 바탕까지 통째로
    else if (x < 1 && y < 1) g.drawImage(c, x, y);
    else {
      const [t, u] = sheet(b.w, b.h);
      for (const [dx, dy] of [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]]) { u.save(); u.translate(x + dx * w + (dx ? w : 0), y + dy * h + (dy ? h : 0)); u.scale(dx ? -1 : 1, dy ? -1 : 1); u.drawImage(c, 0, 0); u.restore(); }
      g.filter = 'blur(26px)'; g.drawImage(t, -40, -40, b.w + 80, b.h + 80); g.filter = 'none';
      const F = 18; q.globalCompositeOperation = 'destination-out';   // 이음매만 살짝 풀어 준다
      for (const [on, x0, y0, x1, y1] of [[y > 0, 0, 0, 0, F], [y > 0, 0, h, 0, h - F], [x > 0, 0, 0, F, 0], [x > 0, w, 0, w - F, 0]]) { if (!on) continue; const a = q.createLinearGradient(x0, y0, x1, y1); a.addColorStop(0, 'rgba(0,0,0,1)'); a.addColorStop(1, 'rgba(0,0,0,0)'); q.fillStyle = a; q.fillRect(0, 0, w, h); }
      g.drawImage(c, x, y);
    }
    if (white) { g.beginPath(); g.roundRect(1, 1, b.w - 2, b.h - 2, b.r); g.lineWidth = 2; g.strokeStyle = '#E6E1D6'; g.stroke(); }   // 흰 바탕 사진도 상자가 보이게
    g.restore(); return k;
  }
  /** 제목 · 설명 (기능 장 위쪽) */
  function words(g, s, m) {
    const x = m.rtl ? W - 90 : 90, al = m.rtl ? 'right' : 'left', H = fit(g, s.title, 1020, 2, 56, 40, 700), B = s.body ? fit(g, s.body, 1020, 3, 35, 26, 400, TEXT) : null;
    if (s.title) put(g, H, x, 90, 1.1, '#000', al); if (B) put(g, B, x, 90 + (s.title ? H.L.length * H.px * 1.1 + 32 : 0), 1.2, '#000', al); return H.over || !!(B && B.over);
  }
  /** 로고 줄 + 모델명. cx = 가운데 자리 */
  async function head(g, cx, model) {
    const lw = 109, t = 'Official Store'; font(g, 44, 600); g.letterSpacing = '-0.88px'; const tw = g.measureText(t).width, x = cx - (lw + 24 + 1 + 24 + tw) / 2;
    const logo = await load('/shared/assets/lg-logo.svg'); g.drawImage(logo.img, x, 76, lw, 48); g.fillStyle = C.line; g.fillRect(x + lw + 24, 80, 1, 40);
    g.fillStyle = C.sub; g.textAlign = 'left'; g.textBaseline = 'middle'; g.direction = 'ltr'; g.fillText(t, x + lw + 49, 102); g.letterSpacing = '0px';
    if (!model) return false; const f = fit(g, model, 620, 2, 28, 22, 600); font(g, f.px, f.wt, f.fam); const w = Math.max(...f.L.map((l) => g.measureText(l).width)) + 64, h = Math.max(66, f.L.length * f.px * 1.2 + 32);
    box(g, cx - w / 2, 164, w, h, 16, C.warm); put(g, f, cx, 167 + (h - f.L.length * f.px * 1.2) / 2, 1.2, C.mid, 'center'); return f.over;
  }
  /** 정사각 작은 사진 (장점 줄) */
  async function thumb(g, url, x, y, t) {
    try { const q = await load(url), k = Math.min(q.w, q.h), sq = q.w / q.h > 0.6 && q.w / q.h < 1.35; g.save(); g.beginPath(); g.roundRect(x, y, t, t, 12); g.clip(); if (sq) contain(g, q, x, y, t, t); else g.drawImage(q.img, q.x + (q.w - k) / 2, q.y + (q.h - k) / 2, k, k, x, y, t, t); g.restore(); } catch (_) {}
  }
  function ticket(g, x, y, w, h) { const n = 20, c = y + h / 2; g.beginPath(); g.roundRect(x, y, w, h, 12); g.fillStyle = '#fff'; g.fill(); g.fillStyle = C.warm; for (const cx of [x, x + w]) { g.beginPath(); g.arc(cx, c, n, 0, Math.PI * 2); g.fill(); } }
  /** 장점 모아보기 · 행사 알림 */
  async function panel(g, s, m) {
    let over = await head(g, 380, m.model), y = COL.y, scale = null; if (s.pics[0]) scale = contain(g, await load(s.pics[0]), 50, 294, 660, 800); else box(g, 50, 394, 660, 600, 15, C.soft);
    g.fillStyle = C.warm; g.fillRect(760, 0, 440, W); const { x, w } = COL, bar = (t) => { const f = fit(g, t, w - 40, 2, 30, 22, 600), h = f.L.length * f.px * 1.2 + 36; box(g, x, y, w, h, 12, C.mid); put(g, f, x + w / 2, y + 18, 1.2, '#fff', 'center'); over = over || f.over; y += h + 30; };
    if (s.kind === 'promo') {
      if (s.kv) { const { img } = await load(s.kv), iw = img.naturalWidth, ih = img.naturalHeight, k = Math.max(w / iw, 260 / ih); g.save(); g.beginPath(); g.roundRect(x, y, w, 260, 20); g.clip(); g.drawImage(img, x + (w - iw * k) / 2, y + (260 - ih * k) / 2, iw * k, ih * k); g.restore(); y += 290; }
      else if (s.title) { box(g, x, y, w, 260, 20, '#A50034'); const f = fit(g, s.title, w - 50, 3, 64, 30, 700); put(g, f, x + w / 2, y + (260 - f.L.length * f.px * 1.1) / 2, 1.1, '#fff', 'center'); over = over || f.over; y += 290; }
      if (s.body) bar(s.body);
      for (const r of (s.v || []).filter((q) => q.value).slice(0, 4)) {
        ticket(g, x, y, w, 165); const T = r.title ? fit(g, r.title, 300, 1, 30, 22, 700) : null, V = fit(g, r.value, 300, 1, 80, 34, 700), th = T ? T.px * 1.18 : 0;
        if (T) put(g, T, x + w / 2, y + 20, 1.18, C.ink, 'center'); put(g, V, x + w / 2, y + 20 + th + (125 - th - V.px * 1.1) / 2, 1.1, C.ink, 'center'); over = over || V.over || !!(T && T.over); y += 181;
      }
      return { scale, over };
    }
    if (s.bar) bar(s.bar);
    const list = (s.rows || []).filter((r) => r.on !== false && r.text).slice(0, 5), n = list.length; if (!n) return { scale, over };
    const rh = Math.min(230, (COL.bottom - y - 32) / n), H = rh * n + 32, t = 120; box(g, x, y, w, H, 20, '#fff');
    for (const [i, r] of list.entries()) {
      const ry = y + 16 + i * rh, lx = r.pic ? t + 16 : 0; if (i) { g.fillStyle = C.warm; g.fillRect(x + 20, ry, w - 40, 2); }
      if (r.pic) await thumb(g, r.pic, m.rtl ? x + w - 20 - t : x + 20, ry + (rh - t) / 2, t);
      const f = fit(g, r.text, w - 40 - lx, 4, 28, 20, 600); put(g, f, m.rtl ? x + w - 20 - lx : x + 20 + lx, ry + (rh - f.L.length * f.px * 1.2) / 2, 1.2, C.mid, m.rtl ? 'right' : 'left'); over = over || f.over;
    }
    return { scale, over };
  }
  async function draw(canvas, s, m) {
    canvas.width = canvas.height = W; canvas.dir2 = m.rtl ? 'rtl' : 'ltr'; canvas.dir = 'ltr'; const g = canvas.getContext('2d'); g.direction = m.rtl ? 'rtl' : 'ltr'; g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, W);
    await Promise.all([[600, HEAD], [700, HEAD], [400, TEXT], [400, 'LINESeedSansTH'], [600, 'LINESeedSansTH'], [700, 'LINESeedSansTH']].map(([wt, f]) => document.fonts.load(`${wt} 40px ${f.split(',')[0]}`, 'Agก').catch(() => {})));
    if (s.kind === 'sum' || s.kind === 'promo') return panel(g, s, m);
    if (s.kind === 'photo' || (s.pics[0] && !s.title && !s.body)) {   // 제품 사진 장: 로고 · 모델명 · 제품. 정면 말고는(치수 등) 옆으로 더 넓게
      const over = await head(g, 600, m.model), w = s.front ? 800 : 1040; if (!s.pics[0]) { box(g, 200, 330, 800, 700, 15, C.soft); return { over }; }
      return { over, scale: contain(g, await load(s.pics[0]), 600 - w / 2, 280, w, 800) };
    }
    const u = s.view || s.pics[0]; let scale = null; if (u) scale = fill(g, await load(u), s.full); else box(g, BOX.x, BOX.y, BOX.w, BOX.h, BOX.r, C.soft); return { scale, over: words(g, s, m) };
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
  window.GmDraw = { draw, load, mosaic, zip, proxy };
})();
