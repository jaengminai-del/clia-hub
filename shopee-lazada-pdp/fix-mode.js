// Fix = Build (2026-12-08 장혁 결정): 벌크 Review 에서 수정 요청한 제품을 이 빌더에서 그대로 고친다.
//   열기: ?fix=<job>&row=<n>&channel=&lang=&from=bulk (벌크 Review [Fix N]) · /bulk/f/<token>?row= (수정용 링크 — Fix 빌더만)
//   들어오면 이미 편집 상태. 왼쪽 상태 목록(Changes requested / Fixed / Approved / Removed, BU › 제품군) · 오른쪽 요청 패널 ·
//   위 한 줄(Back to review · ‹ n/N › · Save) · 미리보기 카드 위 핀. Home · How it works · 주소 칸은 숨긴다.
//   Save(위 · 툴바 둘 다) → 편집본 저장 → 서버가 다시 크롤 없이 다시 준비 → Fixed → 다음 Changes requested 제품. 다 고치면 'All fixed'.
//   Fixed: 편집 가능 · 'Waiting for review' · 핀 회색. Approved · Removed: 보기만 (서버도 저장을 받지 않는다).
//   다시 준비가 서버 쪽 이유로 실패하면 Fixed 가 아니라 'Retry' (#178 — 제작 잘못으로 보이지 않게)
(function () {
  const qs = new URLSearchParams(location.search);
  const tok = (location.pathname.match(/^\/bulk\/f\/([^/]+)\/?$/) || [])[1] || '';   // 모양이 틀린 링크도 Fix 화면에서 'This link does not exist' (보통 빌더로 열지 않는다)
  const job = qs.get('fix') || '';
  if (!tok && !/^[0-9a-f]{16}$/.test(job)) return;
  const API = tok ? `/api/v1/fix/${tok}` : `/api/v1/bulk/jobs/${job}/fix`;
  const tx = (s) => (window.CLIA_I18N && CLIA_I18N.tx && CLIA_I18N.tx(s)) || s;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (id) => document.getElementById(id);
  const F = { view: null, row: parseInt(qs.get('row'), 10) || 0, cur: null, open: { changes: true, fixed: true, approved: false, removed: false }, busy: false };
  window.CLIA_FIX = F;
  document.documentElement.classList.add('fix-mode');
  document.body.classList.add('from-bulk', 'fix-mode');
  if (tok) document.body.classList.add('fix-token');

  async function api(p, body) {
    const r = await fetch(API + p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { code: j.code, status: r.status });
    return j;
  }
  const SEC = [['changes', 'Changes requested'], ['fixed', 'Fixed'], ['approved', 'Approved'], ['removed', 'Removed']];
  const secOf = (u) => (u.state === 'retry' || u.state === 'fixing' ? 'changes' : u.state);
  const units = () => (F.view ? F.view.units : []);
  const todo = () => units().filter((u) => !u.bundle && (u.state === 'changes' || u.state === 'retry'));
  const editable = (u) => !!u && !u.bundle && ['changes', 'fixed', 'retry'].includes(u.state);
  const when = (at) => (at ? new Intl.DateTimeFormat(qs.get('lang') || document.documentElement.lang || 'en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(at)) : '');
  const ORDER = ['MS', 'IT', 'HS', 'ES'];

  // ── 화면 틀: 머리줄을 위 한 줄로, 주소 칸 · 안내 · 승인 상태 · 내보내기 숨김 ──
  function frame() {
    const bar = $('bulkBackBar'), back = bar.querySelector('.bb-back'), save = $('bbSave');
    back.textContent = '← ' + tx('Back to review');
    back.hidden = !!tok; save.hidden = true; $('btnEditMode').hidden = true;   // 제품을 불러오기 전엔 숨김 (paintTop 이 정한다)
    const hd = $('mainHeader'), brand = document.createElement('span');
    brand.className = 'fx-brand';
    brand.innerHTML = `<img src="../amazon-aplus/assets/lg-logo-symbol.png" alt="LG"><span>${esc(tx('Shopee / Lazada PDP Content Builder'))}</span>`;
    back.after(brand);
    // 단계 줄 (2026-12-09 장혁: Fix 는 Review 다음 단계) — 벌크 화면(bulk-check.js steps)과 같은 말 · 수정용 링크로 연 화면은 Fix 만
    const STEPS = { en: ['Attach', 'Prepare', 'Check', 'Review', 'Fix', 'Download'], th: ['แนบไฟล์', 'เตรียม', 'ตรวจ', 'รีวิว', 'แก้ไข', 'ดาวน์โหลด'], ko: ['첨부', '준비', 'Check', 'Review', '수정', '받기'],
      de: ['Anhängen', 'Vorbereiten', 'Prüfen', 'Freigeben', 'Korrigieren', 'Herunterladen'], ar: ['إرفاق', 'تجهيز', 'تحقق', 'مراجعة', 'تصحيح', 'تنزيل'] };
    const sl = STEPS[qs.get('lang')] || STEPS.en, steps = document.createElement('div');
    steps.className = 'fx-steps'; steps.setAttribute('aria-label', sl[4]);
    steps.innerHTML = (tok ? [[sl[4], 4]] : sl.map((x, i) => [x, i])).map(([x, i]) => `<span class="ck-st ${i < 4 ? 'ck-d' : i === 4 ? 'ck-o' : ''}"${i === 4 ? ' aria-current="step"' : ''}>${esc(x)}</span>`).join('<span class="ck-sep">›</span>');
    bar.after(steps);
    const nav = document.createElement('span'); nav.className = 'fx-nav'; nav.id = 'fxNav';
    save.before(nav);
    // 마지막 저장 되돌리기 (2026-12-30) — 저장한 적이 있는 제품에만
    const un = document.createElement('button'); un.type = 'button'; un.id = 'fxUndo'; un.className = 'fx-undo'; un.hidden = true; un.textContent = tx('Undo save'); un.onclick = () => fixUndo();
    save.before(un);
    hd.style.display = 'none';
    $('introView').classList.add('hidden');
    $('mainWorkspace').style.display = '';
    const ws = $('mainWorkspace');
    const rail = document.createElement('nav'); rail.className = 'fx-rail clia-card'; rail.id = 'fxRail'; rail.setAttribute('aria-label', tx('Changes requested'));
    ws.prepend(rail);
    const req = document.createElement('section'); req.className = 'fx-req clia-card'; req.id = 'fxReq'; req.setAttribute('aria-live', 'polite');
    $('sectionsPanel').prepend(req);
    // 설명 글 (2026-12-28): 엑셀에서 PDP 이미지 위에 들어가는 글 — Review 에서 이 글에 남긴 요청을 여기서 고친다
    const ds = document.createElement('section'); ds.className = 'fx-desc clia-card'; ds.id = 'fxDesc'; ds.hidden = true;
    ds.innerHTML = `<label for="fxDescT">${esc(tx('Description text'))}</label><p>${esc(tx('Goes above the images in the Excel file. Start each bullet with •'))}</p><p class="fx-over" id="fxDescO" role="status" hidden></p><textarea id="fxDescT" class="clia-input" lang="th" spellcheck="false"></textarea>`;
    req.after(ds);
    $('fxDescT').addEventListener('input', () => { paintOver(); window.syncSave(); });
    const pins = document.createElement('div'); pins.className = 'fx-pins'; pins.id = 'fxPins'; pins.setAttribute('aria-hidden', 'true');
    $('previewScroll').appendChild(pins);
    rail.addEventListener('click', (ev) => { const a = ev.target.closest('[data-row]'); if (a) { ev.preventDefault(); go(+a.dataset.row); return; } const s = ev.target.closest('[data-sec]'); if (s) { F.open[s.dataset.sec] = !F.open[s.dataset.sec]; paintRail(); } });
    nav.addEventListener('click', (ev) => { const b = ev.target.closest('[data-step]'); if (b) step(+b.dataset.step); });
    new ResizeObserver(() => drawPins()).observe($('previewFrame'));
    addEventListener('resize', drawPins);
    $('previewScroll').addEventListener('scroll', () => {}, { passive: true });
  }

  // ── 왼쪽 상태 목록 ──
  function paintRail() {
    const rail = $('fxRail'); if (!rail) return;
    const us = units(), n = Object.fromEntries(SEC.map(([k]) => [k, us.filter((u) => secOf(u) === k).length])), N = us.length || 1;
    const bar = `<span class="fx-bar">${[['approved', 'a'], ['fixed', 'f'], ['changes', 'c']].map(([k, c]) => `<i class="fx-b${c}" style="width:${(n[k] / N * 100).toFixed(2)}%"></i>`).join('')}</span>`;
    const head = `<div class="fx-sum">${SEC.slice(0, 3).map(([k, l]) => `<span>${esc(tx(l))} <b>${n[k]}</b></span>`).join('<span aria-hidden="true">·</span>')}${bar}</div>`;
    const chev = (o) => `<svg viewBox="0 0 24 24" aria-hidden="true" class="${o ? '' : 'shut'}"><path d="m6 9 6 6 6-6"/></svg>`;
    const rowH = (u) => {
      const c = u.change, k = ((c && c.annotations) || []).length || (c && c.comment ? 1 : 0), who = u.state === 'approved' ? u.checkedBy : c ? c.by : '';
      const meta = [k ? `${k} ${tx('req')}` : '', who].filter(Boolean).join(' · ');
      if (u.bundle) return `<div class="fx-it fx-mute"><b>${esc(u.model)}</b><span>${esc(tx('Edit in Review'))}</span></div>`;
      return `<a href="#" class="fx-it${F.cur && F.cur.row === u.row ? ' on' : ''}" data-row="${u.row}"${F.cur && F.cur.row === u.row ? ' aria-current="true"' : ''}><b>${esc(u.model)}</b><span>${esc(u.state === 'retry' ? tx('Retry') : u.state === 'fixing' ? tx('Preparing again') : meta)}</span></a>`;
    };
    const group = (list) => {
      const by = [...list].sort((a, b) => ((ORDER.indexOf(a.dv) + 1) || 9) - ((ORDER.indexOf(b.dv) + 1) || 9) || String(a.grp).localeCompare(String(b.grp)));
      let h = '', dv = null, grp = null;
      for (const u of by) {
        if (u.dv !== dv) { h += `<div class="fx-bu">${esc(u.dv || tx('Other'))}</div>`; dv = u.dv; grp = null; }
        if (u.grp !== grp) { h += `<div class="fx-grp">${esc(u.grp || tx('Other'))}</div>`; grp = u.grp; }
        h += rowH(u);
      }
      return h;
    };
    const body = SEC.map(([k, l]) => { const list = us.filter((u) => secOf(u) === k); if (!list.length && k !== 'changes') return '';
      const o = !!F.open[k];
      return `<div class="fx-sec fx-s-${k}"><button type="button" class="fx-sh" data-sec="${k}" aria-expanded="${o}">${chev(o)}<b>${esc(tx(l))}</b><b class="fx-n">${list.length}</b></button>${o ? group(list) : ''}</div>`; }).join('');
    const h = head + body;
    if (rail._h !== h) { rail._h = h; rail.innerHTML = h; }
  }

  // ── 위 한 줄: ‹ n/N › (고칠 것 안에서) · 상태 · Save ──
  function paintTop() {
    const nav = $('fxNav'), save = $('bbSave'), u = F.cur, t = todo();
    const back = document.querySelector('#bulkBackBar .bb-back');
    if (back) back.hidden = !!tok;   // 수정용 링크: 돌아갈 Review 가 없다
    if (!nav) return;
    const arr = (d, dis) => `<button type="button" class="fx-arw" data-step="${d}" aria-label="${esc(tx(d < 0 ? 'Previous' : 'Next'))}"${dis ? ' disabled' : ''}>${d < 0 ? '‹' : '›'}</button>`;
    const i = u ? t.findIndex((x) => x.row === u.row) : -1;
    let h;
    if (!t.length && !units().some((x) => x.state === 'fixing')) h = `<b>${esc(tx('All fixed'))}</b>`;
    else if (i >= 0) h = `${arr(-1, t.length < 2)}<span class="fx-pos">${esc(u.model)} · ${i + 1} / ${t.length}</span>${arr(1, t.length < 2)}`;
    else h = `${u ? `<span class="fx-pos">${esc(u.model)} · ${esc(tx(label(u)))}</span>` : ''}${t.length ? arr(1, false) : ''}`;
    if (nav._h !== h) { nav._h = h; nav.innerHTML = h; }
    const can = editable(u) && u.state !== 'fixing';
    save.hidden = !can;
    if (can && !/^⏳/.test(save.textContent)) save.textContent = u.state === 'retry' ? tx('Retry') : tx('Save');
    if (can && u.state === 'retry') save.disabled = false;
    $('btnEditMode').hidden = !can;
    const un = $('fxUndo'); un.hidden = !can || !u.undo; un.disabled = F.busy;
    if (u && u.undo) un.title = [tx('Undo save'), u.undo.by, when(u.undo.at)].filter(Boolean).join(' · ');
    document.documentElement.classList.toggle('fx-ro', !!u && !can);   // 편집 꺼짐 (Approved 등): 「Drag to reorder …」 안내 숨김 (2026-12-09 목업)
  }
  const label = (u) => ({ changes: 'Changes requested', retry: 'Changes requested', fixing: 'Preparing again', fixed: 'Fixed', approved: 'Approved', removed: 'Removed' }[u.state] || '');

  // ── 설명 글 칸 ──
  F.desc = null;   // 불러온(저장된) 글 — null 이면 이 제품은 고칠 설명 글이 없다
  const descDirty = () => F.desc !== null && $('fxDescT').value !== F.desc;
  function paintDesc() {
    const box = $('fxDesc'); if (!box) return;
    box.hidden = F.desc === null;
    $('fxDescT').readOnly = F.busy || !editable(F.cur) || F.cur.state === 'fixing';
    paintOver();
  }
  // Shopee 글자 수 한도: 글이 길어지면 뒤 이미지가 빠진다 — 저장 전에 알린다
  function paintOver() {
    const o = $('fxDescO'), n = F.desc === null || F.room == null ? 0 : $('fxDescT').value.trim().length - F.room;
    o.hidden = n <= 0; o.textContent = n > 0 ? tx('{n} characters over the Shopee limit. The last images will be left out.').replace('{n}', n) : '';
  }
  const bare = (s) => String(s).replace(/^\s*•\s*/, '').trim();
  /** 그 요청이 가리키는 줄 (글이 그대로 남아 있을 때만) → [시작, 끝] */
  function descLine(a) {
    if (!a || !a.text || F.desc === null || !bare(a.text.q || '')) return null;
    const q = bare(a.text.q); let at = 0;
    for (const l of $('fxDescT').value.split('\n')) { if (bare(l).slice(0, q.length) === q && (bare(l) === q || q.length > 140)) return [at, at + l.length]; at += l.length + 1; }
    return null;
  }
  function pickDesc(n) {
    const t = $('fxDescT'), r = descLine(notesOf(F.cur).find((x) => x.n === n));
    if (F.desc === null) return;
    t.focus(); if (!r) return;
    t.setSelectionRange(r[0], r[1]);
    // 고른 줄이 보이게: 그 줄까지의 높이를 같은 폭의 칸으로 잰다
    const m = t.cloneNode(); m.removeAttribute('id'); m.style.cssText = `position:absolute;visibility:hidden;height:0;min-height:0;width:${t.offsetWidth}px`; m.value = t.value.slice(0, r[0]);
    t.after(m); t.scrollTop = Math.max(0, m.scrollHeight - t.clientHeight / 2); m.remove();
  }

  // ── 오른쪽 요청 패널 ──
  function paintReq() {
    const box = $('fxReq'), u = F.cur; if (!box) return;
    if (!u) { box.innerHTML = ''; return; }
    const c = u.change || {}, notes = (c.annotations || []).filter((a) => a.comment);
    let h;
    if (u.state === 'approved') h = `<div class="fx-rh"><b class="fx-ok">${esc(tx('Approved'))}</b><span>${esc([u.checkedBy, when(u.checkedAt)].filter(Boolean).join(' · '))}</span></div>`;
    else if (u.state === 'removed') h = `<div class="fx-rh"><b>${esc(tx('Removed'))}</b></div>`;
    else {
      const n = notes.length + (c.comment ? 1 : 0), waiting = u.state === 'fixed';
      const st = waiting ? tx('Waiting for review') : u.state === 'fixing' ? tx('Preparing again') : u.state === 'retry' ? tx('Couldn’t prepare on the server') : '';
      h = `<div class="fx-rh"><b>${esc(n === 1 ? tx('1 request') : tx('{n} requests').replace('{n}', n))}</b><span>${esc([c.by, when(c.at)].filter(Boolean).join(' · '))}</span>${st ? `<span class="fx-st">${esc(st)}</span>` : ''}</div>`
        + (c.comment ? `<p class="fx-rc">${esc(c.comment)}</p>` : '')
        + (notes.length ? `<ol class="fx-rl${waiting ? ' fx-done' : ''}">${(c.annotations || []).map((a) => (a.comment ? `<li data-n="${a.n}"${a.block || a.text ? ' class="fx-bl"' : ''}><b>${a.n}</b><span>${esc(a.comment)}${a.text && a.text.q ? `<q class="fx-q">${esc(a.text.q)}</q>` : ''}${lgBtn(u, a)}</span></li>` : '')).join('')}</ol>` : '');
    }
    if (box._h !== h) { box._h = h; box.innerHTML = h; }
    box.onclick = (ev) => { const ad = ev.target.closest('[data-lg]'); if (ad) { ad.disabled = true; addLg(+ad.dataset.lg); return; } const li = ev.target.closest('.fx-bl'); if (li) { const n = +li.dataset.n, a = notesOf(u).find((x) => x.n === n); if (a && a.text) pickDesc(n); else pick(n); } };
  }

  // ── LG.com 캡처에서 찾은 누락 (2026-12-24, bulk/bulk-missing.js): 요청에 적힌 글 · 그림을 요청한 자리에 넣는다 — 손으로 다시 만들지 않게. 저장은 사람이 Save 로 ──
  const lgBtn = (u, a) => (a.lg && !a.lg.done && editable(u) && u.state !== 'fixing' && window.CliaMissing ? ` <button type="button" class="clia-btn fx-lg" data-lg="${a.n}">${esc(tx('Add to PDP'))}</button>` : '');
  async function addLg(n) {
    const u = F.cur, a = notesOf(u).find((x) => x.n === n), g = a && a.lg; if (!g || F.busy) return;
    if (editMode) { toggleEdit(); await (window._bakeP || Promise.resolve()); }
    if (F.cur !== u) return;
    const id = 'r' + n + Math.random().toString(16).slice(2, 10), had = CliaMissing.has(generatedHTML, { text: g.text, img: g.img });
    const html = had ? null : CliaMissing.insert(generatedHTML, { id, y: g.y, img: g.img, text: g.text, head: g.head, after: g.after });
    if (html) { generatedHTML = html; showPreview(generatedHTML); renderSections(); }
    if (!editMode) toggleEdit();
    if (html) { _touched = true; window.syncSave(); }
    const s = $('previewFrame').querySelector(`[data-clia-add="${id}"]`), b = $('fxReq').querySelector(`[data-lg="${n}"]`);
    if (s) s.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (b) { const ok = had || !!html; b.textContent = tx(ok ? 'Added' : 'Add to PDP'); b.disabled = ok; }
    setTimeout(drawPins, 400);
  }

  // ── 블록 (Review 에서 HTML 블록을 눌러 남긴 요청, 2026-12-10): 이 문서에서 모양으로 다시 찾아 핀을 그 블록에 · Fix 로 열면 그 블록을 고른 채로 ──
  const notesOf = (u) => (u && ['changes', 'fixed', 'retry', 'fixing'].includes(u.state) ? ((u.change && u.change.annotations) || []) : []);
  const blockEl = (a) => (a && a.block && window.CliaPdpBlock ? CliaPdpBlock.match($('previewFrame'), a.block) : null);
  F.sel = 0;
  function pick(n, quiet) {
    const a = notesOf(F.cur).find((x) => x.n === n), el = blockEl(a);
    F.sel = el ? n : 0; drawPins();
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: quiet ? 'auto' : 'smooth' });
    if (el.isContentEditable) {   // 편집 모드: 그 블록에 커서 (글 끝)
      el.focus({ preventScroll: true });
      try { const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); const g = getSelection(); g.removeAllRanges(); g.addRange(r); } catch (_) {}
    }
    setTimeout(drawPins, 400);
  }
  // 처음 열 때: 주소의 ann=<번호> 또는 첫 블록 요청
  function pickFirst(u) {
    const want = parseInt(qs.get('ann'), 10); qs.delete('ann');   // 한 번만 (다른 제품으로 가면 그 제품의 첫 블록)
    const anns = notesOf(u).filter((a) => a.block);
    const a = anns.find((x) => x.n === want) || anns[0];
    if (a && F.cur === u) pick(a.n, true);
  }

  // ── 핀: 미리보기 위 (리뷰 때 PDP 기준 위치 — 고친 뒤에는 조금 어긋날 수 있다) ──
  function drawPins() {
    const g = $('fxPins'), fr = $('previewFrame'), sc = $('previewScroll'), u = F.cur;
    if (!g) return;
    const anns = notesOf(u);
    if (!anns.length || fr.style.display === 'none' || !fr.innerHTML.trim()) { g.innerHTML = ''; return; }
    const box = fr.getBoundingClientRect(), sr = sc.getBoundingClientRect();
    Object.assign(g.style, { left: (box.left - sr.left + sc.scrollLeft) + 'px', top: (box.top - sr.top + sc.scrollTop) + 'px', width: box.width + 'px', height: box.height + 'px' });
    const S = typeof sliceCuts === 'function' ? sliceCuts(fr) : null;
    const yOf = (slice, sy, yy) => {
      if (S && slice && S.cuts[slice]) return S.top0 + (S.cuts[slice - 1] + sy * (S.cuts[slice] - S.cuts[slice - 1])) * S.z;
      return yy * box.height;
    };
    const gray = u.state === 'fixed';
    g.classList.toggle('fx-gray', gray);
    g.innerHTML = anns.map((a) => {
      if (a.text) return '';   // 설명 글 요청 (2026-12-14): 미리보기 그림 위 자리가 없다 — 오른쪽 목록에만
      const el = blockEl(a);
      if (el) {   // 블록: 지금 문서의 그 블록 자리 (고친 뒤에도 따라간다)
        const b = el.getBoundingClientRect(), P = 4, l = b.left - box.left - P, t = b.top - box.top - P;
        return `<div class="fx-pin fx-blk${F.sel === a.n ? ' fx-on' : ''}" style="left:${l.toFixed(1)}px;top:${t.toFixed(1)}px;height:${(b.height + 2 * P).toFixed(1)}px"><span class="fx-pbox" style="width:${(b.width + 2 * P).toFixed(1)}px;height:${(b.height + 2 * P).toFixed(1)}px"></span><span class="fx-pm">${a.n}</span></div>`;
      }
      const x = a.x * box.width, y = yOf(a.slice, a.sy, a.y);
      const rect = a.w > 0 && a.h > 0 ? { w: a.w * box.width, h: Math.max(8, (a.slice2 ? yOf(a.slice2, a.sy2, a.y + a.h) : (a.y + a.h) * box.height) - y) } : null;
      return `<div class="fx-pin" style="left:${x.toFixed(1)}px;top:${y.toFixed(1)}px">${rect ? `<span class="fx-pbox" style="width:${rect.w.toFixed(1)}px;height:${rect.h.toFixed(1)}px"></span>` : ''}<span class="fx-pm">${a.n}</span></div>`;
    }).join('');
  }

  // ── 제품 열기 ──
  async function go(row) {
    if (F.busy) return;
    const u = units().find((x) => x.row === row || (x.rows || []).includes(row));
    if (!u || u.bundle) return;
    if (((typeof isDirty === 'function' && isDirty()) || descDirty()) && F.cur && F.cur.row !== u.row && !confirm(tx('You have unsaved edits. Go back without saving?'))) return;
    F.cur = u; F.row = u.row; F.desc = null; paintDesc();
    try { const p = new URLSearchParams(location.search); p.set('row', u.row); history.replaceState(null, '', location.pathname + '?' + p); } catch (_) {}
    paintRail(); paintTop(); paintReq();
    if (editMode) { toggleEdit(); await (window._bakeP || Promise.resolve()); }
    $('previewFrame').innerHTML = ''; $('fxPins').innerHTML = '';
    setStatus('<span class="spinner"></span> ' + esc(tx('Loading…')), '');
    let d;
    try { d = await api(`/pdp?row=${u.row}`); }
    catch (e) { document.body.classList.add('fx-dead'); setStatus(esc(tx('Couldn’t open this product now. Try again in a moment.')), 'warn'); return; }
    if (F.cur !== u) return;
    F.seen = d.seen; F.room = d.descRoom; F.renew = !!d.renew;
    F.desc = typeof d.desc === 'string' ? d.desc : null; $('fxDescT').value = F.desc || ''; if (F.desc !== null) F.desc = $('fxDescT').value; paintDesc();
    $('pdpUrl').value = d.url;
    try { crawledFeatures = mirrorToEbayFeatures(d.mirror || {}); } catch (_) { crawledFeatures = []; }
    originalHTML = d.html;
    generatedHTML = d.edit && d.edit.html ? d.edit.html : d.html;
    savedBase = generatedHTML;
    showPreview(generatedHTML);
    setStatus(F.renew && u.state !== 'fixing' ? esc(tx('CLIA cleaned up this PDP (repeated headings, stray signs). Check it and press Save.')) : '', 'ok');
    renderSections();
    if (editable(u) && u.state !== 'fixing' && !editMode) toggleEdit();
    paintTop();
    F.sel = 0; setTimeout(drawPins, 50); setTimeout(() => pickFirst(u), 120); setTimeout(drawPins, 800);
  }
  function step(d) {
    const t = todo(); if (!t.length) return;
    const i = F.cur ? t.findIndex((x) => x.row === F.cur.row) : -1;
    go(t[(i + d + t.length) % t.length].row);
  }

  // ── 저장 (두 Save 모두) ──
  const NAME = 'clia-review-name';
  function askName() {
    let v = ''; try { v = localStorage.getItem(NAME) || ''; } catch (_) {}
    if (v || !tok) return Promise.resolve(v || '');
    return new Promise((res) => {
      const m = document.createElement('div'); m.className = 'fx-modal';
      m.innerHTML = `<form class="clia-card fx-dlg" role="dialog" aria-modal="true" aria-labelledby="fxNmT"><b id="fxNmT">${esc(tx('Your name'))}</b><input class="clia-input" id="fxNm" autocomplete="name" maxlength="80" required><div class="fx-db"><button type="button" class="clia-btn" data-x>${esc(tx('Cancel'))}</button><button class="clia-btn primary">${esc(tx('Save'))}</button></div></form>`;
      document.body.appendChild(m);
      const f = m.querySelector('form'), i = m.querySelector('input');
      const done = (val) => { m.remove(); res(val); };
      m.querySelector('[data-x]').onclick = () => done(null);
      f.onsubmit = (ev) => { ev.preventDefault(); const val = i.value.trim(); if (!val) return; try { localStorage.setItem(NAME, val); } catch (_) {} done(val); };
      setTimeout(() => i.focus(), 0);
    });
  }
  async function fixSave() {
    const u = F.cur;
    if (!editable(u) || F.busy) return;
    // 설명 글 요청이 그대로 남아 있으면 저장 전에 묻는다 — PDP 만 고치고 Fixed 가 되지 않게
    const left = notesOf(u).filter((a) => descLine(a)).length;
    if (left && !confirm(tx('{n} requested lines in the description text are not changed yet. Save as Fixed anyway?').replace('{n}', left))) return;
    const by = await askName(); if (by === null) return;
    const desc = descDirty() ? $('fxDescT').value : undefined;
    await bakeNow();
    const html = _touched ? generatedHTML : undefined;   // 글만 고쳤으면 PDP 편집본은 만들지 않는다
    const btns = ['btnEditMode', 'bbSave'].map((id) => $(id)).filter(Boolean);
    btns.forEach((b) => { b.disabled = true; b.textContent = tx('⏳ Saving…'); });
    F.busy = true; paintDesc(); $('fxUndo').disabled = true;
    try {
      F.view = await api('/save', { row: u.row, html, by, desc, seen: F.seen });
      F.seen = F.view.seen || F.seen;
      if (desc !== undefined) F.desc = desc;
      _touched = false; F.renew = false; savedBase = generatedHTML;
      F.cur = units().find((x) => x.row === u.row) || u;
      paintRail(); paintReq();
      // 다시 준비가 끝날 때까지 (다시 크롤 없이 슬라이스 · 엑셀 칸) — 그동안 이 제품은 '다시 준비 중'
      for (let k = 0; k < 600; k++) {
        const cur = units().find((x) => x.row === u.row);
        if (!cur || cur.state !== 'fixing') break;
        await new Promise((r) => setTimeout(r, 1500));
        try { F.view = await api(''); } catch (_) {}
        paintRail();
      }
      const now = units().find((x) => x.row === u.row);
      F.busy = false;
      btns.forEach((b) => { b.textContent = ''; b.disabled = false; });
      window.syncSave();   // 위 Save 는 고친 것이 있을 때만 (2026-12-10 운영 — 저장 직후 · All fixed 에도 빨갛게 켜져 있었다)
      syncEditBtn();
      // 다시 시도 · 바뀐 것이 없어 수정 요청 그대로(#408): Fixed 라고 하지 않고 이 제품에 머문다
      if (now && (now.state === 'retry' || now.state === 'changes')) { F.cur = now; paintRail(); paintTop(); paintReq(); paintDesc(); drawPins(); if (!editMode) toggleEdit(); return; }
      showDone(tx('Fixed'), '');
      const next = todo()[0];
      if (next) return go(next.row);
      F.cur = now || F.cur; paintRail(); paintTop(); paintReq(); paintDesc(); drawPins();
      if (editMode) toggleEdit();
    } catch (e) {
      F.busy = false;
      btns.forEach((b) => { b.textContent = ''; b.disabled = false; });
      window.syncSave();   // 저장 못 함: 고친 내용이 그대로라 Save 는 켜진 채
      syncEditBtn(); paintTop(); paintDesc();
      if (!editMode) toggleEdit();
      // 서버 · 네트워크 문제는 제작 잘못이 아니다 — 고친 내용은 그대로, 다시 누르면 된다
      setStatus(esc(e.code === 'approved' ? tx('Approved products cannot be edited.') : e.code === 'desc_empty' ? tx('The description text is empty.') : e.code === 'not_saved' ? tx('Your last PDP edit was not saved. Edit it again and save, or undo the save.') : e.code === 'changed' ? tx('Someone else changed this product. Open it again to see the latest.') : tx('Couldn’t save on the server. Your edit is still here — try again.')), 'warn');
      try { F.view = await api(''); F.cur = units().find((x) => x.row === u.row) || F.cur; paintRail(); paintTop(); paintReq(); } catch (_) {}
    }
  }
  // 마지막 저장 되돌리기: 저장 전의 PDP · 설명 글로. 그 뒤 다른 사람이 고쳤으면 서버가 막는다
  async function fixUndo() {
    const u = F.cur;
    if (!editable(u) || !u.undo || F.busy) return;
    const dirty = (typeof isDirty === 'function' && isDirty()) || descDirty();
    if (!confirm(tx(dirty ? 'Undo the last save? Edits you have not saved will be lost too.' : 'Undo the last save? The PDP and description text go back to how they were before it.'))) return;
    const by = await askName(); if (by === null) return;
    F.busy = true; paintDesc(); $('fxUndo').disabled = true; const sv = $('bbSave'); sv.disabled = true;
    let msg = '';
    try {
      const v = await api('/save', { row: u.row, undo: u.undo.id, by }); F.view = v;
      const no = (v.skipped || []).map((x) => ({ shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok' }[x.channel] || x.channel));
      if (no.length) msg = tx('Not undone on {n}: it was approved or changed after that save.').replace('{n}', no.join(' · '));
      showDone(tx('Undone'), '');
    } catch (e) {
      msg = tx(e.code === 'changed' ? 'Someone else changed this product after that save, so it was not undone.' : e.code === 'approved' ? 'Approved products cannot be edited.' : e.code === 'none' ? 'There is nothing to undo.' : 'Couldn’t undo on the server. Nothing was changed. Try again.');
      try { F.view = await api(''); } catch (_) {}
      F.busy = false; F.cur = units().find((x) => x.row === u.row) || u; paintRail(); paintTop(); paintReq(); paintDesc(); window.syncSave(); setStatus(esc(msg), 'warn');
      return;
    }
    // 저장 안 한 것은 버리기로 했다 — go() 가 또 묻지 않게
    F.busy = false; F.desc = null; savedBase = generatedHTML; if (typeof _touched !== 'undefined') _touched = false; F.cur = null;
    if (editMode) { toggleEdit(); await (window._bakeP || Promise.resolve()); _touched = false; }
    await go((units().find((x) => x.row === u.row || (x.rows || []).includes(u.row)) || u).row);
    if (msg) setStatus(esc(msg), 'warn');
  }
  window.saveEdit = fixSave;   // 위 Save · 툴바 Save(editOrSave) 둘 다
  const _sync = window.syncSave;
  window.syncSave = function () { if (typeof _sync === 'function') _sync(); if (F.cur && editable(F.cur) && (F.cur.state === 'retry' || F.renew || descDirty())) { const b = $('bbSave'); if (b && !/^⏳/.test(b.textContent)) b.disabled = false; } };

  const _eos = window.editOrSave, _back = window.backToBulk;
  window.editOrSave = function () { if (editMode && (descDirty() || F.renew)) fixSave(); else _eos(); };   // 툴바 Save: 설명 글만 고쳤을 때도 저장
  window.backToBulk = function () { if (descDirty() && !isDirty() && !confirm(tx('You have unsaved edits. Go back without saving?'))) return; _back(); };

  // 새로고침 · 탭 닫기: 저장하지 않은 수정이 있으면 브라우저가 묻는다 (2026-12-28)
  window.addEventListener('beforeunload', (e) => { if (!window._leaving && (isDirty() || descDirty())) { e.preventDefault(); e.returnValue = ''; } });
  window.addEventListener('pageshow', () => { window._leaving = false; });

  async function boot() {
    frame();
    setStatus('<span class="spinner"></span> ' + esc(tx('Loading…')), '');
    try { F.view = await api(''); }
    catch (e) { document.body.classList.add('fx-dead'); setStatus(esc(e.status === 410 ? tx('This link was turned off') : e.status === 404 ? tx('This link does not exist') : tx('Couldn’t open this product now. Try again in a moment.')), 'warn'); return; }
    // 수정용 링크는 주소에 채널이 없다 — 한 번만 채널을 붙여 다시 연다 (빌더가 채널로 Shopee · Lazada 를 정한다)
    if (!qs.get('channel') && F.view.channel) { const p = new URLSearchParams(location.search); p.set('channel', F.view.channel); location.replace(location.pathname + '?' + p); return; }
    setStatus('', 'ok');
    const first = units().find((x) => !x.bundle && (x.row === F.row || (x.rows || []).includes(F.row))) || todo()[0] || units().find((x) => !x.bundle);
    paintRail(); paintTop();
    if (first) go(first.row); else paintReq();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
