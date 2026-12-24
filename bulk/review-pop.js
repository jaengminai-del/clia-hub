/* review-pop.js — 하나씩 보기 옆 팝업 (2026-12-08 장혁): [LG.com과 비교] · [As is description]
   - 같은 자리(오른쪽)에 하나만 — 두 버튼이 서로 바꾼다. 다시 누르거나 ✕ · Esc 로 닫는다. 제목은 크게, 안은 스크롤
   - LG.com: 준비된 lg.com 캡처(PDP 범위로 자름)를 보고 있는 PDP 카드와 1:1 로 같이 스크롤 — 짝은 카피 + 이미지 세트의 위끼리 (Lt · Rt)
   - As is description: 올린 엑셀의 그 행 원래 설명 (HTML 은 허용한 태그 · 속성만, 글은 줄바꿈 그대로)
   브라우저: window.ReviewPop · 테스트: require('./bulk/review-pop') (계산 · 정리 · 문구만) */
(function (root) {
  const TX = {
    en: { lg: 'LG.com', asis: 'As is description', lgB: 'Compare with LG.com', asisB: 'As is description', open: 'Open lg.com ↗', re: 'Recapture', close: 'Close',
      noShot: 'No LG.com capture yet', making: 'Capturing LG.com…', lining: 'Lining up with the PDP…', size: 'Drag to resize', gone: 'No product page on LG.com', empty: 'No description in this row', err: 'Couldn’t load this now', retry: 'Retry', only: (d) => `Specs only. LG.com showed no feature section for this product${d ? ` on ${d}` : ''}.`, blank: 'Part of this capture is blank.', again: 'Capture LG.com again', againErr: 'Couldn’t capture LG.com now. This is still the old capture.', row: (n) => `Excel · row ${n}` },
    th: { lg: 'LG.com', asis: 'คำอธิบายเดิม', lgB: 'เทียบกับ LG.com', asisB: 'คำอธิบายเดิม', open: 'เปิด lg.com ↗', re: 'จับภาพใหม่', close: 'ปิด',
      noShot: 'ยังไม่มีภาพหน้าจอ LG.com', making: 'กำลังจับภาพหน้าจอ LG.com…', lining: 'กำลังจับคู่กับ PDP…', size: 'ลากเพื่อปรับขนาด', gone: 'ไม่มีหน้าสินค้านี้บน LG.com', empty: 'แถวนี้ไม่มีคำอธิบาย', err: 'โหลดไม่ได้ในตอนนี้', retry: 'ลองอีกครั้ง', only: (d) => `มีเฉพาะสเปค LG.com ไม่แสดงส่วนฟีเจอร์ของสินค้านี้${d ? ` (${d})` : ''}`, blank: 'ภาพหน้าจอนี้มีบางส่วนว่างเปล่า', again: 'จับภาพ LG.com อีกครั้ง', againErr: 'จับภาพ LG.com ไม่ได้ในตอนนี้ ยังเป็นภาพเดิม', row: (n) => `Excel · แถว ${n}` },
    ko: { lg: 'LG.com', asis: 'As is description', lgB: 'LG.com과 비교', asisB: 'As is description', open: 'lg.com 열기 ↗', re: '다시 캡처', close: '닫기',
      noShot: '아직 LG.com 캡처가 없어요', making: 'LG.com 캡처하는 중…', lining: 'PDP와 맞추는 중…', size: '끌어서 크기 조절', gone: 'LG.com에 제품 페이지가 없어요', empty: '이 행에는 설명이 없어요', err: '지금 불러오지 못했어요', retry: '다시 시도', only: (d) => `스펙만 있어요. LG.com에 이 제품의 기능 섹션이 없었어요${d ? ` (${d})` : ''}.`, blank: '이 캡처는 일부가 비어 있어요.', again: 'LG.com 다시 캡처', againErr: '지금 LG.com을 캡처하지 못했어요. 예전 캡처 그대로예요.', row: (n) => `엑셀 · ${n}행` },
    de: { lg: 'LG.com', asis: 'Ursprüngliche Beschreibung', lgB: 'Mit LG.com vergleichen', asisB: 'Ursprüngliche Beschreibung', open: 'lg.com öffnen ↗', re: 'Neu aufnehmen', close: 'Schließen',
      noShot: 'Noch keine LG.com-Aufnahme', making: 'LG.com wird aufgenommen…', lining: 'Wird mit der PDP abgeglichen…', size: 'Ziehen, um die Größe zu ändern', gone: 'Keine Produktseite auf LG.com', empty: 'Keine Beschreibung in dieser Zeile', err: 'Konnte gerade nicht geladen werden', retry: 'Erneut versuchen', only: (d) => `Nur technische Daten. LG.com zeigte für dieses Produkt keinen Feature-Bereich${d ? ` (${d})` : ''}.`, blank: 'Ein Teil dieser Aufnahme ist leer.', again: 'LG.com erneut aufnehmen', againErr: 'LG.com konnte gerade nicht aufgenommen werden. Das ist noch die alte Aufnahme.', row: (n) => `Excel · Zeile ${n}` },
    ar: { lg: 'LG.com', asis: 'الوصف الأصلي', lgB: 'مقارنة مع LG.com', asisB: 'الوصف الأصلي', open: 'فتح lg.com ↗', re: 'إعادة الالتقاط', close: 'إغلاق',
      noShot: 'لا توجد لقطة LG.com بعد', making: 'جارٍ التقاط LG.com…', lining: 'جارٍ المطابقة مع PDP…', size: 'اسحب لتغيير الحجم', gone: 'لا توجد صفحة لهذا المنتج على LG.com', empty: 'لا يوجد وصف في هذا الصف', err: 'تعذّر التحميل الآن', retry: 'إعادة المحاولة', only: (d) => `المواصفات فقط. لم يعرض LG.com قسم ميزات لهذا المنتج${d ? ` (${d})` : ''}.`, blank: 'جزء من هذه اللقطة فارغ.', again: 'التقاط LG.com مرة أخرى', againErr: 'تعذّر التقاط LG.com الآن. هذه هي اللقطة القديمة.', row: (n) => `Excel · الصف ${n}` },
  };
  const tx = (L) => Object.assign({}, TX.en, TX[L] || {});

  // ── 짝 (원본 px): l = lg.com 캡처 px, r = CLIA 슬라이스 누적 px. 세트(카피 + 이미지)의 위끼리 — 예전 준비 결과는 이미지 윗변 ──
  const setL = (a) => (a.Lt != null ? a.Lt : a.L), setR = (a) => (a.Rt != null ? a.Rt : a.R);
  function pairs(align, shot, rTotal) {
    const top = shot.top || 0, bot = shot.bottom || shot.h || top, out = [{ l: top, r: 0 }];
    for (const a of (align && align.anchors) || []) {
      if (!a || !Number.isFinite(+setL(a)) || !Number.isFinite(+setR(a))) continue;
      const l = Math.max(top, Math.min(bot, +setL(a))), r = Math.max(0, Math.min(rTotal, +setR(a))), q = out[out.length - 1];
      if (l >= q.l && r >= q.r && (l > q.l || r > q.r) && !(l === bot && r === rTotal)) {
        // lg.com 은 한 줄에 여러 칸, CLIA 는 세로로 쌓은 섹션 (2026-12-24): 칸마다 맞추면 한 칸 굴릴 때 카드가 섹션을 통째로 건너뛴다 → 줄의 첫 칸만 맞추고 그 줄 안은 고르게
        if (out.length > 1 && l - q.l < 150 && r - q.r > 200 && r - q.r > 4 * (l - q.l)) continue;
        out.push({ l, r });
      }   // 거꾸로 가는 점은 버린다
    }
    const q = out[out.length - 1];
    out.push({ l: Math.max(q.l, bot), r: Math.max(q.r, rTotal) });
    return out;
  }
  // 조각마다 직선 — 한 쪽만 늘어나는 구간에서는 다른 쪽이 기다린다. 끝 너머는 같은 속도로
  function map(pts, x, from, to) {
    if (!pts.length) return 0;
    if (x <= pts[0][from]) return pts[0][to];
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k];
      if (x <= b[from]) { const d = b[from] - a[from]; return d > 0 ? a[to] + (x - a[from]) * (b[to] - a[to]) / d : b[to]; }
    }
    const z = pts[pts.length - 1]; return z[to] + (x - z[from]);
  }

  // ── 카드 그림 ↔ 비교 자료 그림 (2026-12-24): 엑셀에 든 그림과 비교 자료의 그림은 다를 수 있다 — Shopee 12장 제한으로 뒤가 잘렸거나, 그 사이 lg.com 이 바뀌어
  //   다시 만들었거나. 운영 201개 중 97개가 장 수가 달라 길이 비율로만 맞춰 다른 섹션을 보여 줬다 → 같은 그림이 어디 있는지 찾는다.
  //   그림을 가로 COLS 칸 · 세로 10px(폭 1000 기준) 줄의 밝기로 줄여, 카드의 조각(WIN 줄)마다 비교 자료에서 가장 닮은 곳을 찾고 차례가 맞는 것만 남긴다 ──
  const COLS = 16, WIN = 24;
  /** a, b: { px: 밝기 배열 (줄 × COLS), n: 줄 수 } → [{ a: 카드 줄, b: 비교 자료 줄 }] 차례대로 */
  async function matchRows(a, b, rest) {
    const hits = [], len = WIN * COLS;
    for (let y = 0, c = 0; y + WIN <= a.n; y += WIN / 2) {
      const o = y * COLS; let lo = 255, hi = 0, sum = 0, dif = 0;
      for (let k = 0; k < len; k++) { const v = a.px[o + k]; if (v < lo) lo = v; if (v > hi) hi = v; sum += v; }
      for (let k = 0, m = sum / len; k < len; k++) dif += Math.abs(a.px[o + k] - m);
      if (hi - lo < 40 || dif / len < 6) continue;   // 거의 빈 조각은 어디에나 맞는다
      if (++c % 12 === 0 && rest) await rest();
      let best = Infinity, at = -1, next = Infinity;
      for (let z = 0; z + WIN <= b.n; z++) {
        const q = z * COLS, cap = Math.max(next, best); let d = 0;
        for (let k = 0; k < len && d < cap; k++) d += Math.abs(a.px[o + k] - b.px[q + k]);
        if (d < best) { if (Math.abs(z - at) > 8) next = best; best = d; at = z; } else if (d < next && Math.abs(z - at) > 8) next = d;
      }
      if (best / len < 9 && next > best * 1.5 + 2 * len) hits.push({ a: y, b: at });
    }
    // 차례가 맞는 가장 긴 줄기 (둘 다 늘어난다)
    const n = hits.length, L = new Array(n).fill(1), P = new Array(n).fill(-1); let e = -1;
    for (let k = 0; k < n; k++) { for (let q = 0; q < k; q++) if (hits[q].b < hits[k].b && L[q] + 1 > L[k]) { L[k] = L[q] + 1; P[k] = q; } if (e < 0 || L[k] > L[e]) e = k; }
    const out = []; for (; e >= 0; e = P[e]) out.unshift(hits[e]);
    return out;
  }

  // ── 원래 설명: HTML 이면 허용한 태그 · 속성만 (스크립트 · 프레임 · 스타일 · 이벤트 · javascript: 없음) ──
  const KEEP = new Set(['p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'span', 'div', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'img', 'a', 'small', 'sup', 'sub', 'hr', 'blockquote']);
  const DROP = /<(script|style|iframe|noscript|template|textarea|title|object|embed|svg|math|select)\b[\s\S]*?<\/\1\s*>/gi;
  const attrEsc = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeUrl = (u) => { const v = String(u || '').trim().replace(/&amp;/g, '&').replace(/^\/\/(?=[a-z0-9])/i, 'https://'); return /^https?:\/\//i.test(v) ? v : ''; };   // //호스트/… 주소는 https
  function cleanHtml(html) {
    return String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(DROP, '').replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (m, tag, rest) => {
      const t = tag.toLowerCase(); if (!KEEP.has(t)) return '';
      if (m[1] === '/') return `</${t}>`;
      const at = {}; rest.replace(/([a-zA-Z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g, (_, k, __, a, b, c) => { at[k.toLowerCase()] = a != null ? a : b != null ? b : c; return ''; });
      let out = '';
      if (t === 'a' && safeUrl(at.href)) out = ` href="${attrEsc(safeUrl(at.href))}" target="_blank" rel="noopener noreferrer"`;
      if (t === 'img') { if (!safeUrl(at.src)) return ''; out = ` src="${attrEsc(safeUrl(at.src))}" alt="${attrEsc(at.alt || '')}" loading="lazy" referrerpolicy="no-referrer"`; }
      if ((t === 'td' || t === 'th') && /^\d{1,2}$/.test(at.colspan || '')) out += ` colspan="${at.colspan}"`;
      if ((t === 'td' || t === 'th') && /^\d{1,2}$/.test(at.rowspan || '')) out += ` rowspan="${at.rowspan}"`;
      return `<${t}${out}>`;
    });
  }
  // 글로 된 설명 (Shopee 등): 이미지 주소는 그림으로 — 주소 말고는 글 그대로 (2026-12-09)
  const URL_RE = /https?:\/\/[^\s<>"']+/gi;
  const hasUrl = (s) => /https?:\/\/[^\s<>"']+/i.test(String(s || ''));
  function textHtml(s) {
    const t = String(s || ''); let out = '', at = 0;
    t.replace(URL_RE, (u, i) => { out += attrEsc(t.slice(at, i)); at = i + u.length; const v = safeUrl(u); out += v ? `<img src="${attrEsc(v)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : attrEsc(u); return u; });
    return out + attrEsc(t.slice(at));
  }
  const isHtml = (s) => /<\/?(p|br|div|b|strong|ul|ol|li|h[1-6]|table|tr|td|span|img|a|em|i)\b[^>]*>/i.test(String(s || ''));

  // ── 폭 조절 (2026-12-24): 안쪽 가장자리를 끌거나 ← →, 두 번 누르면 처음 폭. 고른 폭은 이 브라우저에 남는다. PDP 카드와 넘기기 화살표는 가리지 않는다 ──
  const W0 = 400, WMIN = 280, SHIFT = 200, EDGE = 16, GAP = 60, WKEY = 'clia-lgpop-w';   // SHIFT = 팝업이 열리면 PDP 가 비켜 주는 거리 (bulk-review.css body.dk-popped)
  function resizer(el, rtl) {
    const doc = root.document, bar = el.querySelector('.dk-pop-rs'), sgn = rtl ? 1 : -1;
    let want = 0; try { want = parseInt(root.localStorage.getItem(WKEY), 10) || 0; } catch (_) {}
    const max = () => {
      const dk = doc.getElementById('dk'), card = dk && dk.querySelector('.dk-card.dk-on .dk-ph'), vw = doc.documentElement.clientWidth; if (!card) return W0;
      const mid = dk.offsetLeft + dk.offsetWidth / 2, half = card.offsetWidth / 2;
      // 위의 승인 버튼 줄도 가리지 않는다 (버튼이 넷이면 카드보다 넓다)
      const bs = [...dk.querySelectorAll('.dk-bar button')].filter((b) => b.getClientRects().length).map((b) => b.getBoundingClientRect()), row = bs.length ? Math.max(...bs.map((x) => x.right)) - Math.min(...bs.map((x) => x.left)) : 0;
      return Math.floor((rtl ? mid + SHIFT : vw - (mid - SHIFT)) - Math.max(half + GAP, row / 2 + 12) - EDGE);
    };
    function fit() {
      if (el.hidden) return;
      const hi = max(), can = hi > WMIN + 40, w = can ? Math.max(WMIN, Math.min(hi, want || W0)) : 0;
      bar.hidden = !can; el.style.width = w && (want || hi < W0) ? w + 'px' : '';
      bar.setAttribute('aria-valuemin', WMIN); bar.setAttribute('aria-valuemax', Math.max(WMIN, hi)); bar.setAttribute('aria-valuenow', w || W0);
      // 넓힌 팝업이 넘기기 화살표를 덮지 않게 화살표를 카드 쪽으로
      const ar = doc.getElementById(rtl ? 'dkPrev' : 'dkNext'), dk = doc.getElementById('dk'); if (!ar || !dk) return;
      const x = dk.offsetLeft + ar.offsetLeft + (ar.offsetParent && ar.offsetParent !== dk ? ar.offsetParent.getBoundingClientRect().left - dk.getBoundingClientRect().left : 0) + sgn * SHIFT, pw = el.offsetWidth + EDGE + 8;
      const d = rtl ? Math.max(0, pw - x) : Math.min(0, doc.documentElement.clientWidth - pw - (x + ar.offsetWidth));
      doc.body.style.setProperty('--dk-arx', (can ? Math.round(d) : 0) + 'px');
    }
    const set = (w, keep) => { want = w ? Math.round(Math.max(WMIN, Math.min(Math.max(WMIN, max()), w))) : 0; fit(); if (keep) try { if (want) root.localStorage.setItem(WKEY, want); else root.localStorage.removeItem(WKEY); } catch (_) {} };
    let from = null;
    bar.addEventListener('pointerdown', (ev) => { if (ev.button !== 0) return; ev.preventDefault(); from = { x: ev.clientX, w: el.offsetWidth }; bar.setPointerCapture(ev.pointerId); el.classList.add('dk-pop-drag'); });
    bar.addEventListener('pointermove', (ev) => { if (from) set(from.w + sgn * (ev.clientX - from.x)); });
    const end = () => { if (!from) return; from = null; el.classList.remove('dk-pop-drag'); set(want, true); };
    bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end);
    bar.addEventListener('dblclick', () => set(0, true));
    bar.addEventListener('keydown', (ev) => { if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return; ev.preventDefault(); ev.stopPropagation(); set(el.offsetWidth + (ev.key === 'ArrowRight' ? 1 : -1) * sgn * 40, true); });   // 화살표는 제품 넘기기에 쓰이니 여기서 멈춘다
    root.addEventListener('resize', fit);
    return { fit, off() { root.removeEventListener('resize', fit); doc.body.style.removeProperty('--dk-arx'); } };
  }

  // ── 팝업 (브라우저) ──
  //   o: { L, esc, rtl, api(url) → Promise<json>, base (작업 · 공유 링크 API), share, channel, facts(row) → Promise<{slug,url,compare}>, onChange(kind), canPrep() → 비교 자료를 만들 권한, next() → 다음에 볼 제품 몇 개,
  //        누락 표시 (2026-12-24, bulk-missing.js): onLg(it|null) LG.com 창이 열림 · 닫힘, onShot(crop, { key, w, top, bottom }, it) 캡처를 그렸을 때, onEsc() → 먼저 처리했으면 true }
  function create(o) {
    const T = tx(o.L), e = o.esc, doc = root.document;
    const old = doc.getElementById('dkPop'); if (old) old.remove();   // 앞 화면이 남긴 것
    doc.body.classList.remove('dk-popped');
    const el = doc.createElement('aside');
    el.className = 'dk-pop clia-card' + (o.rtl ? ' dk-pop-rtl' : ''); el.id = 'dkPop'; el.hidden = true;
    el.setAttribute('role', 'region'); el.setAttribute('aria-labelledby', 'dkPopT');
    el.innerHTML = `<div class="dk-pop-h"><div class="dk-pop-tt"><b id="dkPopT"></b><span class="dk-pop-sub"></span></div>`
      + `<button class="clia-btn dk-pop-x" type="button" aria-label="${e(T.close)}" title="${e(T.close)}">✕</button></div><div class="dk-pop-ac"><a class="clia-btn dk-pop-open" target="_blank" rel="noopener noreferrer" hidden>${e(T.open)}</a><div class="dk-pop-mk" hidden></div><button class="clia-btn dk-pop-re" type="button" hidden>${e(T.re)}</button></div><div class="dk-pop-nt" role="note" hidden></div><div class="dk-pop-b" id="dkPopB" tabindex="0"></div><div class="dk-pop-ft" hidden></div>`
      + `<div class="dk-pop-rs" role="separator" aria-orientation="vertical" tabindex="0" aria-label="${e(T.size)}" title="${e(T.size)}"></div>`;
    doc.body.appendChild(el);
    const size = resizer(el, o.rtl);
    const ttl = el.querySelector('#dkPopT'), sub = el.querySelector('.dk-pop-sub'), lnk = el.querySelector('.dk-pop-open'), re = el.querySelector('.dk-pop-re'), body = el.querySelector('#dkPopB'), info = el.querySelector('.dk-pop-nt');
    let ch = o.channel === 'lazada' ? 'lazada' : 'shopee';   // TikTok 은 Shopee 준비본 (비교 화면과 같은 규칙)
    let again = null, kind = null, row = null, card = null, data = null, seq = 0, unbind = () => {};
    const cache = new Map();
    const once = (k, f) => { if (!cache.has(k)) cache.set(k, f().catch((x) => { cache.delete(k); throw x; })); return cache.get(k); };
    el.querySelector('.dk-pop-x').onclick = () => close();
    re.onclick = () => { if (again) again(); };
    const taking = new Map();   // 다시 찍는 중인 비교 자료 → 예전 캡처의 크기. 다른 제품에 다녀와도 이어서 기다린다
    const reSync = () => { re.hidden = !again; re.disabled = held || taking.has(reKey); };
    let reKey = '';
    let held = false, nudge = null;   // 누락을 표시하는 동안은 같이 스크롤하지 않는다 (hold)
    const key = (ev) => { if (ev.key === 'Escape' && kind && !doc.querySelector('.rv-modal') && o.onEsc && o.onEsc()) { ev.preventDefault(); ev.stopPropagation(); return; } if (ev.key === 'Escape' && kind && !doc.querySelector('.rv-modal')) { ev.preventDefault(); ev.stopPropagation(); close(); } };

    function close() {
      if (!kind) return;
      kind = null; seq++; unbind(); unbind = () => {}; el.hidden = true; doc.body.classList.remove('dk-popped');
      doc.removeEventListener('keydown', key, true);
      if (o.onLg) o.onLg(null);
      if (o.onChange) o.onChange(null);
    }
    function head(k, it) {
      ttl.textContent = k === 'lg' ? T.lg : T.asis;
      sub.textContent = k === 'lg' ? (it.model || '') : T.row(it.srcRow || it.row);   // 통합 업로드: 엑셀의 행 번호
      lnk.hidden = true; again = null; reKey = ''; reSync(); info.hidden = true; info.innerHTML = '';
    }
    const note = (it, t) => { sub.textContent = [it.model, t].filter(Boolean).join(' · '); };   // 제목 아래 짧은 상태
    const fail = (my, k, it) => { if (my !== seq) return; body.innerHTML = `<div class="dk-pop-none"><p>${e(T.err)}</p><button class="clia-btn" type="button">${e(T.retry)}</button></div>`; body.querySelector('button').onclick = () => show(k, it, card); if (k === 'lg' && o.onLg) o.onLg(it); };
    async function show(k, it, c) {
      if (it.channel) ch = it.channel === 'lazada' ? 'lazada' : 'shopee';   // 통합 업로드: 보고 있는 마켓플레이스
      const my = ++seq; kind = k; row = it.row; card = c; data = null; unbind(); unbind = () => {};
      head(k, it); el.dataset.kind = k; el.hidden = false; doc.body.classList.add('dk-popped'); size.fit();
      doc.addEventListener('keydown', key, true);
      body.innerHTML = '<div class="dk-pop-load" aria-busy="true"></div>'; body.scrollTop = 0;
      if (o.onLg) o.onLg(k === 'lg' ? it : null);
      if (o.onChange) o.onChange(k);
      try {
        if (k === 'asis') {
          const r = await once('a' + it.row, () => o.api(`${o.base}/asis?row=${it.row}`));
          if (my !== seq) return;
          const text = String(r.text || '');
          // 이미지 칸 (TikTok main_image · image_N / Shopee 표지 · 상품 이미지) → 설명 위에 그림 (2026-12-09)
          body.innerHTML = !text.trim() ? `<p class="dk-pop-none">${e(T.empty)}</p>` : isHtml(text) ? `<div class="dk-pop-html">${cleanHtml(text)}</div>` : hasUrl(text) ? `<div class="dk-pop-txt">${textHtml(text)}</div>` : `<div class="dk-pop-txt">${e(text)}</div>`;
          // 그림이 안 열리면 주소를 링크로 남긴다
          body.querySelectorAll('img').forEach((im) => im.addEventListener('error', () => { const a = doc.createElement('a'); a.href = im.src; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = im.src; a.className = 'dk-pop-url'; im.replaceWith(a); }, { once: true }));
          return;
        }
        const f = await o.facts(it.row);
        if (my !== seq) return;
        if (f && f.url) { lnk.href = f.url; lnk.hidden = false; }
        const url = f && f.slug ? (o.share ? `${o.base}/compare/${encodeURIComponent(f.slug)}?channel=${ch}` : `/api/v1/review/item/${encodeURIComponent(f.slug)}?channel=${ch}`) : '', ck = 'l' + ch + (f && f.slug);
        const v = url ? await once(ck, () => o.api(url)) : null;
        if (my !== seq) return;
        if (v && v.lgNoFeature && !v.lgGone) tell('only', T.only(day(v.lgNoFeature.at)));
        again = url && !o.share && o.canPrep && o.canPrep() ? () => retake(k, it, url, ck, v) : null; reKey = ck; reSync();
        if (taking.has(ck) && v) { const s = v.data && v.data.shot && v.data.shot.w ? v.data.shot : v.lgShot; if (s && v.data && v.data.shot) draw(my, k, it, v.data); else if (s) paint(my, k, it, s.w ? { ...s, top: 0, bottom: s.h } : s, true); else { body.innerHTML = `<div class="dk-pop-none"><p role="status">${e(T.making)}</p></div>`; if (o.onLg) o.onLg(it); } return retaken(my, k, it, url, ck); }
        if (v && v.data && v.data.shot && v.data.shot.w) { draw(my, k, it, v.data); ahead(my); }
        else { cache.delete(ck); await fill(my, k, it, f, v, url, ck); }
      } catch (_) { fail(my, k, it); }
    }
    // 캡처에 대해 알려 줄 것 (2026-12-24): lg.com 에 기능 섹션이 없어 스펙만 찍힌 것 · 일부가 빈 채로 찍힌 것 — 말이 없으면 캡처가 깨진 것처럼 보였다
    const day = (at) => { try { return at ? new Intl.DateTimeFormat(o.L || 'en', { month: 'short', day: 'numeric' }).format(new Date(at)) : ''; } catch (_) { return ''; } };
    function tell(id, t, act) {
      let p = info.querySelector(`[data-n="${id}"]`); if (p) p.remove();
      if (t) { p = doc.createElement('p'); p.dataset.n = id; p.textContent = t; if (act) { const b = doc.createElement('button'); b.type = 'button'; b.className = 'clia-btn'; b.textContent = act.t; b.onclick = act.f; p.append(' ', b); } info.append(p); }
      info.hidden = !info.children.length;
    }
    /** 사람이 누를 때만 lg.com 을 다시 찍는다. 실패하면 서버가 예전 캡처를 그대로 둔다 */
    async function retake(k, it, url, ck, v) {
      if (taking.has(ck)) return;
      const my = data ? seq : ++seq;   // 아직 채우는 중(fill)이면 그 일을 멈추고 새로 찍는 것만 기다린다
      const old = (data && data.shot) || (v && v.lgShot) || null; taking.set(ck, old ? old.bytes || 0 : -1); reSync();
      tell('blank', T.making); note(it, '');
      try { await o.api(url.replace(/\?.*$/, '') + '/prepare', { channel: ch, force: true, recapture: true }); } catch (_) { taking.delete(ck); if (my === seq) { reSync(); tell('blank', old ? T.againErr : T.err); } return; }
      cache.delete(ck);   // 기억해 둔 예전 자료를 다시 보여 주지 않게
      await retaken(my, k, it, url, ck);
    }
    async function retaken(my, k, it, url, ck) {
      tell('blank', T.making);
      const n = await until(my, url); if (my !== seq) return;
      while (held) { await wait(300); if (my !== seq) return; }   // 누락을 표시하는 동안 캡처를 바꾸면 하던 것이 사라진다
      const was = taking.get(ck), s = n && n.data && n.data.shot; taking.delete(ck); reSync();
      if (!s || !s.w || (s.bytes || 0) === was) return tell('blank', n && n.lgGone ? T.gone : was >= 0 ? T.againErr : T.err);
      cache.set(ck, Promise.resolve(n)); tell('blank'); tell('only', n.lgNoFeature ? T.only(day(n.lgNoFeature.at)) : ''); note(it, '');
      draw(my, k, it, n.data);
    }
    /** 준비가 끝날 때까지 물어본다 → 비교 자료 (다른 제품으로 넘어갔거나 너무 오래면 null) */
    async function until(my, url) {
      for (const end = Date.now() + LIMIT; Date.now() < end;) {
        await wait(POLL); if (my !== seq) return null;
        let n; try { n = await o.api(url); } catch (_) { continue; }   // 잠깐 끊긴 것 — 다음에 다시
        if (my !== seq) return null;
        if (n.state !== 'pending') return n;
      }
      return null;
    }
    // 비교 자료에 캡처가 비어 있을 때 (2026-12-24 — 묶음 201개 중 102개가 캡처가 있는데도 「아직 없음」이었다): 미리 준비는 캡처를 비워 두고
    //   (review.js shotLater) 비교를 열 때 채우기로 했는데 이 창에는 그 일이 없었다. 서버에 있는 캡처를 먼저 보여 주고, 권한이 있으면 자료를 채운 뒤
    //   PDP 범위 · 같이 스크롤되는 보기로 바꾼다. 새로 찍는 것은 캡처가 없을 때만 (keepShot)
    const POLL = 1000, SETTLE = 400, LIMIT = 7 * 60 * 1000;
    const asked = new Set();   // 이 화면에서 이미 맡긴 것 — 채우지 못한 것을 열 때마다 다시 맡기지 않는다 (다시 시도를 누르면 다시)
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    async function fill(my, k, it, f, v, url, ck) {
      const open = f && f.url ? `<a href="${e(f.url)}" target="_blank" rel="noopener noreferrer">${e(T.open)}</a>` : '';
      const say = (t, more) => {
        body.innerHTML = `<div class="dk-pop-none"><p role="status">${e(t)}</p>${more ? `<button class="clia-btn" type="button">${e(T.retry)}</button> ` : ''}${open}</div>`;
        if (more) body.querySelector('button').onclick = () => { asked.delete(ck); show(k, it, card); };
        if (o.onLg) o.onLg(it);   // 불러오기가 끝났다 (캡처 없음)
      };
      if (!v) return say(T.noShot);
      if (v.lgGone) return say(T.gone);
      const can = !o.share && !!(o.canPrep && o.canPrep()), raw = v.lgShot;
      if (raw) paint(my, k, it, raw.w ? { ...raw, top: 0, bottom: raw.h } : raw, true);
      const none = () => { note(it, ''); if (!raw) say(T.noShot, can); };
      if (!can || (asked.has(ck) && v.state !== 'pending')) return none();
      if (raw) note(it, T.lining); else say(T.making);
      if (v.state !== 'pending' || (v.job && v.job.bg)) {
        await wait(SETTLE); if (my !== seq) return;   // 빠르게 넘기는 제품은 맡기지 않는다
        asked.add(ck);
        try { await o.api(url.replace(/\?.*$/, '') + '/prepare', { channel: ch, force: true, keepShot: true }); } catch (_) { if (my === seq) none(); return; }
      }
      const n = await until(my, url); if (my !== seq) return;
      if (n && n.data && n.data.shot && n.data.shot.w) {
        cache.set(ck, Promise.resolve(n));
        note(it, '');
        // 먼저 보여 준 캡처를 이미 내려 보고 있으면 보던 자리를 지키고 카드가 따라온다 (캡처 원본 px)
        const rc = raw && body.querySelector('.dk-pop-raw'), at = rc && body.scrollTop > 0 && rc.clientWidth ? (body.getBoundingClientRect().top - rc.getBoundingClientRect().top) * n.data.shot.w / rc.clientWidth : null;
        draw(my, k, it, n.data, at); return ahead(my);
      }
      if (n && n.lgGone) return say(T.gone);
      none();
    }
    // 다음에 볼 제품의 비교 자료를 미리 (2026-12-24): 만드는 데 12~24초라 넘길 때마다 같이 스크롤되지 않는 동안이 생겼다. 지금 제품이 끝난 뒤, 한 번에 하나,
    //   서버에 캡처가 있는 것만 (lg.com 에 가지 않는다)
    async function ahead(my) {
      if (o.share || !o.next || !(o.canPrep && o.canPrep())) return;
      for (const nx of o.next()) {
        try {
          const c = nx.channel ? (nx.channel === 'lazada' ? 'lazada' : 'shopee') : ch, f = await o.facts(nx.row); if (my !== seq) return;
          if (!f || !f.slug) continue;
          const url = `/api/v1/review/item/${encodeURIComponent(f.slug)}?channel=${c}`, ck = 'l' + c + f.slug;
          if (cache.has(ck) || asked.has(ck)) continue;
          let v = await o.api(url); if (my !== seq) return;
          if (!(v.data && v.data.shot) && v.lgShot && v.state !== 'pending') { asked.add(ck); await o.api(url.replace(/\?.*$/, '') + '/prepare', { channel: c, force: true, keepShot: true }); v = { state: 'pending' }; }
          for (const end = Date.now() + LIMIT; v.state === 'pending' && Date.now() < end;) { await wait(2 * POLL); if (my !== seq) return; v = await o.api(url); }
          if (v.data && v.data.shot && v.data.shot.w) cache.set(ck, Promise.resolve(v));
        } catch (_) { if (my !== seq) return; }
      }
    }
    function draw(my, k, it, d, at = null) { paint(my, k, it, d.shot); data = d; bind(it, at); }
    function paint(my, k, it, s, raw) {   // raw: 아직 맞추지 않은 전체 캡처 (폭 · 높이를 모르면 한 장 그대로)
      const top = s.top || 0, bot = s.bottom || s.h, src = s.src || `/media/fullshot/${s.key}.jpg`;
      // 위 조각부터 (2026-12-09 장혁 「10초 동안 회색」): 960×7791 한 장(2~3MB)을 다 받기 전엔 안 보였다 → 서버가 높이 1000 씩 자른 WebP 를
      //   위에서부터 쌓는다 (slice-preview.js /media/fullshot-t). 조각이 하나라도 안 오면 예전처럼 한 장으로
      const ver = /[?&]v=(\d+)/.exec(src), step = 1000;
      const one = () => !s.w ? `<img src="${e(src)}" alt="${e(T.lg)}">` : `<img src="${e(src)}" width="${s.w}" height="${s.h}" style="margin-top:-${(top / s.w * 100).toFixed(4)}%" alt="${e(T.lg)}">`;
      const tiles = () => {
        const i0 = Math.floor(top / step), i1 = Math.floor((Math.max(top + 1, bot) - 1) / step), out = [];
        for (let i = i0; i <= i1; i++) out.push(`<img src="/media/fullshot-t/${e(s.key)}/${ver[1]}/${i}.webp" width="${s.w}" height="${Math.min(step, s.h - i * step)}" alt="${i === i0 ? e(T.lg) : ''}"${i === i0 ? ' fetchpriority="high"' : i > i0 + 1 ? ' loading="lazy"' : ''}>`);   // 위 두 조각만 바로, 나머지는 스크롤해 다가갈 때 (2Mbps 측정 11초 → 1.2~1.5초)
        return `<div class="dk-pop-tiles" style="margin-top:-${((top - i0 * step) / s.w * 100).toFixed(4)}%">${out.join('')}</div>`;
      };
      const tiled = !!(ver && /^[0-9a-f]{20}$/.test(s.key || '') && s.h);
      body.innerHTML = `<div class="dk-pop-crop${raw ? ' dk-pop-raw' : ''}" aria-busy="true"${s.w ? ` style="aspect-ratio:${s.w}/${Math.max(1, bot - top)}"` : ''}>${tiled ? tiles() : one()}</div>`;
      // 캡처 그림 (2026-12-09 장혁 「PDP 가 안 보임」): 오는 동안은 회색 · 못 받으면 빈 흰 칸 대신 짧은 상태 문구 + 다시 시도 (#178)
      const crop = body.querySelector('.dk-pop-crop');
      if (o.onShot) o.onShot(crop, { key: s.key || '', w: s.w || 0, top, bottom: bot || 0 }, it);
      // 덜 찍힌 캡처 (2026-12-24): 폭 전체가 흰 띠가 길면 찍지 못한 곳 — lg.com 바탕은 베이지색이다. 말해 주고, 권한이 있으면 다시 찍게
      const look = async () => {
        const ims = [...crop.querySelectorAll('img')]; if (!s.w) return;
        for (const im of ims) if (!(im.complete && im.naturalWidth)) await new Promise((ok) => { im.addEventListener('load', ok, { once: true }); im.addEventListener('error', ok, { once: true }); });
        if (my !== seq || !crop.isConnected || ims[0] !== crop.querySelector('img')) return;
        let run = 0, worst = 0;
        try { for (const im of ims) { const g = gray(im, 12, Math.max(1, Math.round(im.naturalHeight * s.w / im.naturalWidth / 20))); for (let y = 0; y < g.length; y += 12) { let w = true; for (let x = 0; x < 12; x++) if (g[y + x] < 253) { w = false; break; } run = w ? run + 20 : 0; if (run > worst) worst = run; } } } catch (_) { return; }
        if (worst >= 400) tell('blank', T.blank, again && { t: T.again, f: again });
      };
      const watch = (whole) => {
        // 첫 조각이 오면 나머지도 받아 둔다 — 스크롤이 닿은 뒤에 받으면 빈 칸이 보였다 (2026-12-24)
        const im = crop.querySelector('img'), ok = () => { crop.removeAttribute('aria-busy'); crop.querySelectorAll('img[loading]').forEach((x) => { x.loading = 'eager'; }); look(); };
        if (im.complete && im.naturalWidth) ok(); else im.addEventListener('load', ok, { once: true });
        if (whole) { im.addEventListener('error', () => fail(my, k, it), { once: true }); return; }
        let gone = false;
        crop.querySelectorAll('img').forEach((x) => x.addEventListener('error', () => { if (gone || my !== seq) return; gone = true; crop.setAttribute('aria-busy', 'true'); crop.innerHTML = one(); watch(true); }, { once: true }));
      };
      watch(!tiled);
    }
    // 그림 → 줄마다 밝기 (cols 칸)
    function gray(im, cols, rows) {
      const c = doc.createElement('canvas'); c.width = cols; c.height = rows;
      const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, cols, rows); g.drawImage(im, 0, 0, cols, rows);
      const p = g.getImageData(0, 0, cols, rows).data, out = new Uint8Array(cols * rows);
      for (let k = 0; k < out.length; k++) out[k] = (p[k * 4] * 77 + p[k * 4 + 1] * 150 + p[k * 4 + 2] * 29) >> 8;
      return out;
    }
    const loaded = (im) => (im.complete ? Promise.resolve(im) : new Promise((ok) => { im.addEventListener('load', () => ok(im), { once: true }); im.addEventListener('error', () => ok(im), { once: true }); }));
    const thumb = (src) => { const im = new root.Image(); im.fetchPriority = 'high'; im.src = String(src).replace(/^https?:\/\/[^/]+/, '').replace(/\/media\/slices(-\w)?\//, '/media/slices-t/'); return loaded(im); };
    async function strip(srcs) {   // 그림들(주소 또는 이미 떠 있는 그림)을 위에서부터 이어 { px, n, at: 그림마다 시작 줄 }
      const ims = await Promise.all(srcs.map((x) => (typeof x === 'string' ? thumb(x) : loaded(x)))), at = [0], parts = [];
      for (const im of ims) { const rows = im.naturalWidth ? Math.max(1, Math.round(im.naturalHeight / im.naturalWidth * 100)) : 0; parts.push(rows ? gray(im, COLS, rows) : new Uint8Array(0)); at.push(at[at.length - 1] + rows); }
      const n = at[at.length - 1], px = new Uint8Array(n * COLS); parts.forEach((x, k) => px.set(x, at[k] * COLS));
      return { px, n, at };
    }
    const placed = new WeakMap();   // 카드 → { hash, last: 점들, on: 들을 곳 }
    /** 카드의 어느 그림 어디가 비교 자료의 어디인지 [{ el, f: 그림 안 비율, r: 비교 자료 누적 px }] 를 on 으로 (못 찾으면 null).
     *  두 번에 나눠 (TV 는 그림이 60장이라 한 번에 받으면 5~8초): 엑셀에 든 그림부터, 그다음 「엑셀에 없음」 아래까지 */
    function locate(c, sl, cum, hash, on) {
      const old = placed.get(c);
      if (old && old.hash === hash) { old.on = on; if (old.last !== undefined) on(old.last); return; }
      const me = { hash, last: undefined, on }; placed.set(c, me);
      const say = (x) => { me.last = x; me.on(x); };
      (async () => {
        const sis = [...c.querySelectorAll('.dk-si')], cut = [...c.querySelectorAll('.ck-cut-i img')], rTot = cum[cum.length - 1];
        if (!sis.length || !sl.length) return say(null);
        const im = await Promise.all(sis.map((x) => loaded(x.querySelector('img')))), ratio = (x) => x.naturalHeight / Math.max(1, x.naturalWidth);
        // 앞에서부터 장마다 모양이 같으면 같은 그림 (뒤가 잘린 것뿐) — 받을 것 없이 여기서 끝난다
        //   이미지를 뺀 제품(bulk-images.js)은 번호가 건너뛴다 — 모양이 같아도 다른 그림
        const nth = (x, k) => { const m = /slice-(\d+)\./.exec(x.getAttribute('src') || ''); return !m || Number(m[1]) === k + 1; };
        let same = 0; while (same < sis.length && same < sl.length && nth(im[same], same) && im[same].naturalWidth && Math.abs(ratio(im[same]) - sl[same].h / (sl[same].w || 1000)) < 0.006) same++;
        if (same === sis.length && (same >= 3 || same === sl.length))
          return say([...sis, ...cut].slice(0, sl.length).flatMap((x, k) => [{ el: x, f: 0, r: cum[k] }, { el: x, f: 1, r: cum[k + 1] }]));
        // 앞의 몇 장만 같으면 그만큼은 바로 맞춰 두고(그 뒤는 같은 길이만큼) 나머지를 찾는다
        if (same >= 2) say([...sis.slice(0, same).flatMap((x, k) => [{ el: x, f: 0, r: cum[k] }, { el: x, f: 1, r: cum[k + 1] }]), { el: sis[sis.length - 1], f: 1, r: Math.min(rTot, cum[same] + im.slice(same).reduce((q, x) => q + ratio(x) * 1000, 0)) }]);
        const part = async (els, n) => {
          const [A, B] = await Promise.all([strip(els.map((x) => (x.matches('img') ? x.getAttribute('src') : x.querySelector('img')))), strip(sl.slice(0, n).map((x) => x.src))]);
          const m = await matchRows(A, B, () => new Promise((ok) => setTimeout(ok, 0))); if (!m.length) return null;
          const pa = (y) => { let k = 0; while (k < els.length - 1 && y >= A.at[k + 1]) k++; return { el: els[k], f: (y - A.at[k]) / Math.max(1, A.at[k + 1] - A.at[k]) }; };
          const pb = (y) => { let k = 0; while (k < n - 1 && y >= B.at[k + 1]) k++; return cum[k] + (y - B.at[k]) / Math.max(1, B.at[k + 1] - B.at[k]) * (sl[k].h || 0); };
          const z = m[m.length - 1], per = cum[n] / Math.max(1, B.n);
          return [{ el: els[0], f: 0, r: 0 }, ...m.map((x) => ({ ...pa(x.a), r: pb(x.b) })), { el: els[els.length - 1], f: 1, r: Math.min(rTot, pb(z.b) + (A.n - z.a) * per) }];
        };
        const n = Math.min(sl.length, sis.length + 6), first = await part(sis, n);
        if (first) say(first);
        if (cut.length || n < sl.length) { const all = await part([...sis, ...cut], sl.length); if (all) say(all); else if (!first && me.last === undefined) say(null); } else if (!first && me.last === undefined) say(null);
      })().catch(() => { if (me.last === undefined) say(null); });
    }
    // 1:1 스크롤: 카드(.dk-sc) ↔ 팝업. 화면 위에서 OFF 만큼 아래 줄을 맞춘다. 서로 부르지 않게 한 번 쉰다
    const OFF = 40;
    function bind(it, at = null) {   // at: 지킬 자리 (캡처 원본 px) — 있으면 카드가 팝업을 따라온다
      unbind(); unbind = () => {};
      const sc = card && card.querySelector('.dk-sc'), crop = body.querySelector('.dk-pop-crop');
      if (!sc || !crop || !data) return;
      const d = data, sl = d.slices || [], cum = [0]; sl.forEach((x, k) => cum.push(cum[k] + (x.h || 0)));
      const rTot = cum[cum.length - 1] || 1, P0 = pairs(d.align, d.shot, rTot), top = d.shot.top || 0;
      const relTop = (x, box) => x.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
      // 카드의 자리 ↔ 비교 자료의 자리 (locate). 못 찾으면 길이 비율로. 찾는 동안은 기다린다 — 틀린 곳으로 갔다가 다시 움직이지 않게
      let spots, live = true;
      const lines = () => {
        if (!spots) return P0.map((p) => ({ c: p.r / rTot * sc.scrollHeight, p: popY(p.l) }));
        const ys = spots.map((x) => ({ r: x.r, c: relTop(x.el, sc) + x.f * x.el.getBoundingClientRect().height }));
        const all = [...P0.map((p) => ({ c: map(ys, p.r, 'r', 'c'), p: popY(p.l) })), ...ys.map((y) => ({ c: y.c, p: popY(map(P0, y.r, 'r', 'l')) }))].sort((x, y) => x.c - y.c || x.p - y.p);
        for (let k = 1; k < all.length; k++) all[k].p = Math.max(all[k].p, all[k - 1].p);
        return all;
      };
      const popY = (l) => relTop(crop, body) + (l - top) * (crop.getBoundingClientRect().width / d.shot.w);
      // 2026-12-24 (「나중에 스크롤되거나 갑자기 튄다」): 사람이 만지는 쪽(lead)만 이끌고 다른 쪽은 따라온다 — 서로 되부르지 않는다. 화면 한 번 그릴 때 한 번만 옮기고,
      //   멀리 가야 하면 한 번에 뛰지 않고 미끄러진다. 자리 재기는 크기가 바뀔 때만 (예전엔 스크롤마다 모든 섹션을 다시 쟀다)
      const calm = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches), NEAR = 60;
      let geo = null, raf = 0, lead = at == null ? 'c' : 'p', first = at == null, pos = null, keep = at;
      const put = new Map([[sc, sc.scrollTop], [body, body.scrollTop]]);   // 따라오는 쪽이 있어야 할 자리 (우리가 옮긴 자리 · 크기가 바뀌어 브라우저가 민 자리)
      const move = (x, y) => { x.scrollTop = y; put.set(x, x.scrollTop); };
      const step = () => {
        raf = 0;
        if (held) return;
        if (keep != null) { move(body, Math.max(0, popY(keep))); keep = null; }
        if (spots === undefined) return;
        if (!geo) geo = lines();
        const x = lead === 'c' ? body : sc, want = lead === 'c' ? map(geo, sc.scrollTop + OFF, 'c', 'p') : map(geo, body.scrollTop + OFF, 'p', 'c');
        const y = Math.max(0, Math.min(want - OFF, x.scrollHeight - x.clientHeight)), now = pos != null && Math.abs(pos - x.scrollTop) < 2 ? pos : x.scrollTop, gap = y - now;
        if (Math.abs(gap) < 1) { pos = null; first = false; return; }
        const to = first || calm || Math.abs(gap) <= NEAR ? y : now + Math.sign(gap) * Math.max(NEAR, Math.abs(gap) * 0.3);
        first = false; move(x, to); pos = to;
        if (to !== y) kick(); else pos = null;
      };
      const kick = () => { if (!raf) raf = requestAnimationFrame(step); };
      const take = (side) => { if (lead === side) return; lead = side; const x = side === 'c' ? body : sc; put.set(x, x.scrollTop); pos = null; first = false; if (raf) { cancelAnimationFrame(raf); raf = 0; } };
      const onScroll = (side, x) => {
        // 입력 없이 움직인 것(찾기 · 화면 읽기 프로그램 · 카드의 문제 자리로 가기)도 이끄는 쪽으로. 크기가 막 바뀐 때의 밀림은 아니다
        if (side !== lead) { if (Math.abs(x.scrollTop - put.get(x)) <= 2) return; take(side); }
        kick();
      };
      const onC = () => onScroll('c', sc), onP = () => onScroll('p', body);
      const input = (ev) => { const inPop = body.contains(ev.target); if (ev.type === 'keydown') take(inPop && ev.key !== 'Home' && ev.key !== 'End' ? 'p' : 'c'); else if (inPop) take('p'); else if (card.contains(ev.target) || ev.type === 'pointerdown' && !el.contains(ev.target)) take('c'); };
      const EV = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
      EV.forEach((n) => doc.addEventListener(n, input, { capture: true, passive: true }));
      sc.addEventListener('scroll', onC, { passive: true }); body.addEventListener('scroll', onP, { passive: true });
      const ro = new ResizeObserver(() => { geo = null; const x = lead === 'c' ? body : sc; put.set(x, x.scrollTop); kick(); });
      [crop, sc, sc.firstElementChild, ...card.querySelectorAll('.dk-si, .ck-cut-i img')].forEach((x) => { if (x) ro.observe(x); });
      kick();
      const late = setTimeout(() => { if (live && spots === undefined) { spots = null; geo = null; kick(); } }, 8000);
      const tag = setTimeout(() => { if (live && spots === undefined && row === it.row) note(it, T.lining); }, 300);
      locate(card, sl, cum, d.hash || '', (x) => { if (!live) return; clearTimeout(late); clearTimeout(tag); if (row === it.row) note(it, ''); spots = x; geo = null; kick(); });
      nudge = () => { geo = null; pos = null; put.set(sc, sc.scrollTop); put.set(body, body.scrollTop); kick(); };
      unbind = () => { live = false; nudge = null; ro.disconnect(); if (raf) cancelAnimationFrame(raf); raf = 0; EV.forEach((n) => doc.removeEventListener(n, input, { capture: true })); sc.removeEventListener('scroll', onC); body.removeEventListener('scroll', onP); };
    }
    return {
      el,
      get kind() { return kind; },
      /** 같은 버튼이면 닫고, 다른 버튼이면 그쪽으로 바꾼다 */
      toggle(k, it, c) { if (kind === k && row === it.row) close(); else show(k, it, c); },
      /** 다른 제품으로 넘어가면 같은 팝업을 그 제품으로 · 같은 제품이면 카드만 다시 잇는다 */
      follow(it, c) { if (!kind) return; if (it.row !== row) show(kind, it, c); else if (c !== card) { card = c; if (data) bind(it); } },
      close,
      hold(on) { held = !!on; reSync(); if (!held && nudge) nudge(); },
      destroy() { close(); size.off(); el.remove(); },
    };
  }

  const api = { TX, tx, pairs, map, matchRows, COLS, cleanHtml, isHtml, textHtml, hasUrl, create };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReviewPop = api;
})(typeof window !== 'undefined' ? window : globalThis);
