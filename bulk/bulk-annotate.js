/* bulk-annotate.js — 수정 요청 주석 (2026-12-01, 장혁님 요청)
   하나씩 보기(bulk-check.js viewer)에서 [수정 요청] → 그 PDP 위에 주석 모드:
   - PDP 위에서 끌면 사각형 · 누르면 핀 → 번호 마커(1, 2, 3…) + 바로 옆 짧은 댓글 칸. 여러 개.
   - 마커 · 사각형은 끌어서 옮기고, 사각형은 오른쪽 아래 손잡이로 크기 조절.
   - 목록(번호 · 댓글 · 수정 · 삭제, 누르면 그 자리로)은 화면이 놓을 자리를 정한다 (opts.list · opts.place).
   위치: PDP 전체(.ck-imgs) 기준 비율 x, y, w, h + 시작 · 끝 슬라이스 번호와 그 안 비율(slice/sy · slice2/sy2) —
     해상도 · 카드 크기가 달라도 같은 곳에 보이게, 그릴 때는 슬라이스 기준으로 다시 잰다.
   카드의 마켓 틀(.cm)은 zoom 으로 줄어 있어 주석 층은 1/zoom 으로 되돌려 글자 · 마커 크기를 화면 그대로.
   BulkAnnotate.edit(card, opts) → { count(), result(), destroy() } · show(card, anns, { resolved }) · clear(card)
   HTML 로 띄운 PDP (bulk-pdp-html.js, 2026-12-10): 마우스를 올리면 HTML 블록(제목 · 문단 · 이미지 · 목록 항목…)이 테두리로 보이고, 누르면 그 블록을 고른다 —
     블록 테두리 + 번호 + 바로 옆 댓글 칸. 저장은 블록 표시(block: 경로 · 모양) + 그때의 자리(x · y · w · h). 끌어서 사각형은 블록으로 안 잡히는 곳(빈 자리 · 여러 블록에 걸침)의 보조 */
(function () {
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const PEN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>';
  const DEL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  const CK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  // 주석 층: PDP 장들(.ck-imgs) 위에 겹친다
  function layerOf(card, make) {
    const box = card.querySelector('.ck-imgs');
    if (!box) return null;
    let L = box.querySelector(':scope > .an-layer');
    if (!L && make) {
      L = document.createElement('div'); L.className = 'an-layer';
      const cm = card.querySelector('.cm'), z = cm ? parseFloat(cm.style.zoom || getComputedStyle(cm).zoom) || 1 : 1;
      if (z !== 1) L.style.zoom = String(1 / z);
      box.appendChild(L);
    }
    return L;
  }
  // 슬라이스들의 자리 (층 높이 기준 비율) — 그릴 때마다 다시 잰다 (이미지가 늦게 와도)
  function slices(L) {
    const lr = L.getBoundingClientRect();
    return { lr, s: [...L.parentElement.querySelectorAll(':scope > .dk-si')].map((x) => { const r = x.getBoundingClientRect(); return { t: (r.top - lr.top) / (lr.height || 1), h: r.height / (lr.height || 1) }; }) };
  }
  const at = (g, y) => { const k = g.s.findIndex((x) => y >= x.t && y < x.t + x.h); const i = k < 0 ? (y <= 0 ? 0 : g.s.length - 1) : k; const s = g.s[i]; return s ? { slice: i + 1, sy: clamp((y - s.t) / (s.h || 1)) } : { slice: null, sy: 0 }; };
  const yOf = (g, slice, sy, fb) => { const s = slice && g.s[slice - 1]; return s ? s.t + sy * s.h : fb; };
  function fix(g, a) {   // 비율 → 슬라이스 위치도
    const p = at(g, a.y), q = at(g, a.y + a.h);
    return Object.assign(a, { slice: p.slice, sy: p.sy, slice2: q.slice, sy2: q.sy });
  }
  function box(g, a) {   // 그릴 자리 (층 기준 %)
    const top = yOf(g, a.slice, a.sy, a.y), bot = a.h ? yOf(g, a.slice2, a.sy2, a.y + a.h) : top;
    return { left: a.x * 100, top: top * 100, width: a.w * 100, height: Math.max(0, bot - top) * 100 };
  }
  function draw(L, anns, cls, esc, labelOf) {
    const g = slices(L);
    L.querySelectorAll('.an-a').forEach((x) => x.remove());
    anns.forEach((a, i) => {
      const b = box(g, a), pin = !a.w && !a.h, d = document.createElement('div');
      d.className = `an-a ${pin ? 'an-pin' : 'an-rect'}${a.block ? ' an-blk' : ''} ${cls}`; d.dataset.i = i;
      Object.assign(d.style, { left: b.left + '%', top: b.top + '%', width: pin ? '0' : b.width + '%', height: pin ? '0' : b.height + '%' });
      d.innerHTML = `${pin ? '' : '<span class="an-box"></span>'}<span class="an-m"${a.comment ? ` title="${esc(a.comment)}"` : ''}>${labelOf(a, i)}</span>${!pin && !a.block && cls.includes('an-ed-on') ? '<span class="an-h" aria-hidden="true"></span>' : ''}`;
      L.appendChild(d);
    });
  }

  /** 다시 열었을 때: 남은 주석(번호 마커) · 승인 뒤면 '해결됨'(회색 ✓) — 누르는 것은 없음, 마우스를 올리면 댓글 */
  function show(card, anns, o = {}) {
    clear(card);
    if (!anns || !anns.length) return;
    const L = layerOf(card, true); if (!L) return;
    L.classList.add('an-ro'); L.classList.toggle('an-done', !!o.resolved);
    if (o.resolved && o.label) L.setAttribute('aria-label', o.label);
    const esc = o.esc || ((s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])));
    const paint = () => { if (L.isConnected) draw(L, anns, o.resolved ? 'an-res' : '', esc, (a) => (o.resolved ? CK : String(a.n))); };
    paint();
    card.querySelectorAll('.ck-imgs img').forEach((im) => { if (!im.complete) im.addEventListener('load', paint, { once: true }); });
    L._repaint = paint;
  }
  function clear(card) { const L = layerOf(card, false); if (L) L.remove(); }

  /** 주석 모드. opts: { T, esc, rtl, list(목록 상자), place(), onChange(n), onCancel() } */
  function edit(card, opts) {
    clear(card);
    const L = layerOf(card, true); if (!L) return null;
    const { T, esc } = opts;
    L.classList.add('an-edit');
    const anns = [];
    let cur = -1, op = null;
    const ed = document.createElement('div'); ed.className = 'an-ed'; ed.hidden = true;
    ed.innerHTML = `<input type="text" maxlength="500" aria-label="${esc(T.annC)}">`;
    const inp = ed.firstElementChild;
    const sc = card.querySelector('.dk-sc');
    const paint = () => {
      draw(L, anns, 'an-ed-on', esc, (a) => String(a.n));
      L.querySelectorAll('.an-a').forEach((x) => x.classList.toggle('an-cur', +x.dataset.i === cur));
      L.appendChild(ed);
      if (cur >= 0 && anns[cur]) {
        // 댓글 칸은 주석 바로 아래 (카드 안에 들어오게 — 오른쪽 끝이면 왼쪽으로 당긴다)
        const b = box(slices(L), anns[cur]);
        Object.assign(ed.style, { top: `calc(${b.top + b.height}% + ${b.height ? 10 : 18}px)`, left: `max(4px, min(${b.left}%, calc(100% - 248px)))` });
        ed.hidden = false;
      } else ed.hidden = true;
      list();
      opts.onChange && opts.onChange(anns.length);
    };
    function list() {
      const box2 = opts.list; if (!box2) return;
      box2.hidden = !anns.length;
      box2.innerHTML = `<ol>${anns.map((a, i) => `<li data-i="${i}" class="${i === cur ? 'on' : ''}"><button type="button" class="an-go"><b class="an-n">${a.n}</b><span>${esc(a.comment || '')}</span></button>
        <button type="button" class="an-ic an-e" aria-label="${esc(T.annEdit)} ${a.n}">${PEN}</button><button type="button" class="an-ic an-x" aria-label="${esc(T.annDel)} ${a.n}">${DEL}</button></li>`).join('')}</ol>`;
      opts.place && opts.place();
    }
    const renumber = () => anns.forEach((a, i) => { a.n = i + 1; });
    const commit = () => { if (cur >= 0 && anns[cur]) anns[cur].comment = inp.value.trim().slice(0, 500); };
    const open = (i) => { commit(); cur = i; inp.value = (anns[i] && anns[i].comment) || ''; paint(); if (i >= 0) setTimeout(() => inp.focus({ preventScroll: true }), 0); };
    const go = (i) => {   // 목록에서 누르면 그 자리로 (PDP 를 내림)
      const m = L.querySelector(`.an-a[data-i="${i}"]`); if (!m || !sc) return;
      const r = m.getBoundingClientRect(), s = sc.getBoundingClientRect();
      sc.scrollTo({ top: sc.scrollTop + r.top - s.top - s.height * 0.25, behavior: 'smooth' });
      open(i);
    };
    const pt = (ev) => { const r = L.getBoundingClientRect(); return { x: clamp((ev.clientX - r.left) / r.width), y: clamp((ev.clientY - r.top) / r.height), r }; };
    // HTML 블록 (opts.pick(x, y) → { el, block } · opts.rectOf(el) → 층 기준 비율). 없으면 예전처럼 끌기 · 누르기만
    const hov = document.createElement('div'); hov.className = 'an-hov'; hov.hidden = true;
    const pickAt = (ev) => (opts.pick && !ev.target.closest('.an-a, .an-ed') ? opts.pick(ev.clientX, ev.clientY) : null);
    const hover = (ev) => {
      const b = !op && pickAt(ev), r = b && opts.rectOf(b.el);
      if (!r || !r.w || !r.h) { hov.hidden = true; L.classList.remove('an-onblk'); return; }
      Object.assign(hov.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' });
      hov.hidden = false; L.classList.add('an-onblk');
      if (hov.parentElement !== L) L.appendChild(hov);
    };
    L.addEventListener('pointerleave', () => { hov.hidden = true; L.classList.remove('an-onblk'); });
    L.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || ev.target.closest('.an-ed')) return;
      ev.preventDefault(); ev.stopPropagation();
      commit();
      const p = pt(ev), a = ev.target.closest('.an-a'), i = a ? +a.dataset.i : -1;
      if (ev.target.closest('.an-h') && i >= 0) op = { kind: 'size', i, p, a0: { ...anns[i] } };
      else if (i >= 0 && anns[i].block) op = { kind: 'pick', i };   // 블록 주석은 블록에 붙어 있다 (옮기기 없음)
      else if (i >= 0) op = { kind: 'move', i, p, a0: { ...anns[i] }, moved: false };
      else op = { kind: 'draw', p, cx: ev.clientX, cy: ev.clientY, tmp: null, blk: pickAt(ev) };
      L.setPointerCapture(ev.pointerId);
    });
    L.addEventListener('pointermove', (ev) => {
      if (!op) { hover(ev); return; }
      if (op.kind === 'pick') return;
      const p = pt(ev);
      if (op.kind === 'draw') {
        if (!op.tmp && Math.hypot(ev.clientX - op.cx, ev.clientY - op.cy) < 6) return;
        if (!op.tmp) { hov.hidden = true; op.tmp = document.createElement('div'); op.tmp.className = 'an-a an-rect an-tmp'; op.tmp.innerHTML = '<span class="an-box"></span>'; L.appendChild(op.tmp); }
        const x = Math.min(op.p.x, p.x), y = Math.min(op.p.y, p.y);
        Object.assign(op.tmp.style, { left: x * 100 + '%', top: y * 100 + '%', width: Math.abs(p.x - op.p.x) * 100 + '%', height: Math.abs(p.y - op.p.y) * 100 + '%' });
      } else {
        const a = anns[op.i], dx = p.x - op.p.x, dy = p.y - op.p.y;
        if (op.kind === 'move') { op.moved = op.moved || Math.abs(dx) + Math.abs(dy) > 0.004; a.x = clamp(op.a0.x + dx, 0, 1 - a.w); a.y = clamp(op.a0.y + dy, 0, 1 - a.h); }
        else { a.w = clamp(op.a0.w + dx, 0.02, 1 - a.x); a.h = clamp(op.a0.h + dy, 0.004, 1 - a.y); }
        fix(slices(L), a); paint();
      }
    });
    const up = (ev) => {
      if (!op) return;
      const o = op; op = null;
      try { L.releasePointerCapture(ev.pointerId); } catch (_) {}
      if (o.kind === 'draw') {
        const p = pt(ev); if (o.tmp) o.tmp.remove();
        let a = o.tmp ? { x: Math.min(o.p.x, p.x), y: Math.min(o.p.y, p.y), w: Math.abs(p.x - o.p.x), h: Math.abs(p.y - o.p.y) } : { x: o.p.x, y: o.p.y, w: 0, h: 0 };
        if (anns.length >= 50) return;
        if (!o.tmp && o.blk) {   // 누른 곳의 블록 — 같은 블록을 또 누르면 그 주석을 연다
          const same = anns.findIndex((x) => x.block && x.block.path === o.blk.block.path);
          if (same >= 0) { open(same); return; }
          const r = opts.rectOf(o.blk.el);
          if (r && r.w && r.h) { a = { ...r, block: o.blk.block }; hov.hidden = true; }
        }
        anns.push(fix(slices(L), { n: anns.length + 1, ...a, comment: '' }));
        open(anns.length - 1);
      } else open(o.i);
    };
    L.addEventListener('pointerup', up); L.addEventListener('pointercancel', up);
    inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); commit(); cur = -1; paint(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); commit(); cur = -1; paint(); }
    });
    inp.addEventListener('input', () => { if (cur >= 0 && anns[cur]) { anns[cur].comment = inp.value.slice(0, 500); const s = opts.list && opts.list.querySelector(`li[data-i="${cur}"] .an-go span`); if (s) s.textContent = inp.value; } });
    const onList = (ev) => {
      const li = ev.target.closest('li[data-i]'); if (!li) return;
      const i = +li.dataset.i;
      if (ev.target.closest('.an-x')) { commit(); anns.splice(i, 1); renumber(); cur = -1; paint(); }
      else if (ev.target.closest('.an-e')) { go(i); }
      else if (ev.target.closest('.an-go')) go(i);
    };
    if (opts.list) opts.list.addEventListener('click', onList);
    const key = (ev) => {   // 주석 모드에서 Esc = 취소 (댓글 칸에서는 칸만 닫음)
      if (ev.key === 'Escape' && !ev.target.closest('.an-ed') && !document.querySelector('.rv-modal')) { ev.preventDefault(); ev.stopPropagation(); opts.onCancel && opts.onCancel(); }
    };
    document.addEventListener('keydown', key, true);
    const imgs = [...card.querySelectorAll('.ck-imgs img')];
    imgs.forEach((im) => { if (!im.complete) im.addEventListener('load', paint, { once: true }); });
    paint();
    return {
      count: () => anns.length,
      result: () => { commit(); return anns.map((a) => ({ ...a })); },
      repaint: paint,
      destroy() {
        document.removeEventListener('keydown', key, true);
        if (opts.list) { opts.list.removeEventListener('click', onList); opts.list.hidden = true; opts.list.innerHTML = ''; }
        L.remove();
      },
    };
  }
  window.BulkAnnotate = { edit, show, clear };
})();
