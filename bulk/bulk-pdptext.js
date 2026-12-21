/* bulk-pdptext.js — Add PDP Text (Shopee SG, 2026-12-21, layout B "section first")
   Review 안의 하위 단계: [Add PDP Text] › [Final Review(= Review 목록)]. Shopee SG · 편집 권한 · 공유 링크 아님.
   - 왼쪽: 섹션 (CLIA 자동 · Pre-order · Promotion · Redemption · Note) — 섹션마다 글이 있는 제품 수 / 빈 제품 수
   - 가운데: 고른 섹션의 글 한 번 쓰기 → 오른쪽에서 체크한 제품에 [Apply to N] (POST /sgsection — 늘 그 섹션을 바꾼다, 비우면 뺀다)
     아래에 「이 파일에서 이미 쓴 글」 — 누르면 글 칸에 넣는다
   - 오른쪽: 제품을 제품군(TV · Washer …)으로 묶어서. 제품군 체크 = 그 제품 전부. 제품마다 그 섹션의 지금 글(없으면 empty)
   어떤 섹션이 「꼭 있어야」 하는지는 정하지 않았다 — 빈 칸은 빈 칸이라고만 보여 준다 (짐작하지 않는다). */
(function () {
  const K = () => window.BulkCheck.kit;
  const KEYS = ['preorder', 'promotion', 'redemption', 'note'];
  const TX = {
    en: { sub: ['Add PDP Text', 'Final Review'], auto: 'Auto by CLIA', autoT: 'CLIA fills these on every product', autoL: ['Delivery (by product type)', 'After Care', 'Return T&C (period from the file)', 'Disclaimer'],
      autoOff: 'Turned off on this server — the original text is kept as it is', sec: { preorder: 'Pre-order', promotion: 'Promotion', redemption: 'Redemption', note: 'Note' },
      nSet: (n) => `${n} set`, nEmpty: (n) => `${n} empty`, lead: 'text for the products you tick', prods: 'Products', ticked: (n) => `${n} ticked`, empty: 'empty',
      rep: (s, n) => `Replaces ${s} on <b>${n}</b> ${n === 1 ? 'product' : 'products'}. Empty text removes it. Approved products go back to Pending.`, apply: (n) => `Apply to ${n}`,
      used: 'Used in this file', usedH: 'click to reuse', nP: (n) => (n === 1 ? '1 product' : `${n} products`), next: 'Next: Final Review', grpT: 'Tick a category = all its products',
      done: (n) => `Text changed on ${n} ${n === 1 ? 'product' : 'products'}`, same: (n) => `${n} already had this text`, skip: (n) => `${n} skipped`, long: (n) => `${n} over 5,000 characters`,
      fail: 'Could not apply', load: 'Could not read the texts', retry: 'Try again', none: 'No products ready yet', other: 'Other' },
    ko: { sub: ['PDP 문구 추가', '최종 리뷰'], auto: 'CLIA 자동', autoT: '모든 제품에 CLIA가 채웁니다', autoL: ['배송 (제품 종류별)', 'After Care', '반품 약관 (기간은 원래 파일에서)', '고지문'],
      autoOff: '이 서버에서는 꺼져 있어요 — 원래 글을 그대로 둡니다', sec: { preorder: 'Pre-order', promotion: 'Promotion', redemption: 'Redemption', note: 'Note' },
      nSet: (n) => `${n}개 있음`, nEmpty: (n) => `${n}개 비어 있음`, lead: '체크한 제품에 넣을 글', prods: '제품', ticked: (n) => `${n}개 체크`, empty: '비어 있음',
      rep: (s, n) => `제품 <b>${n}</b>개의 ${s}를 이 글로 바꿉니다. 비우면 섹션이 빠집니다. 승인된 제품은 승인 대기로 돌아갑니다.`, apply: (n) => `${n}개에 적용`,
      used: '이 파일에서 쓴 글', usedH: '누르면 다시 씀', nP: (n) => `제품 ${n}개`, next: '다음: 최종 리뷰', grpT: '제품군을 체크하면 그 제품 전부',
      done: (n) => `제품 ${n}개 글을 바꿨어요`, same: (n) => `${n}개는 이미 같은 글`, skip: (n) => `${n}개는 건너뜀`, long: (n) => `${n}개는 5,000자 넘음`,
      fail: '적용하지 못했어요', load: '글을 읽지 못했어요', retry: '다시 시도', none: '아직 준비된 제품이 없어요', other: '기타' },
  };
  const T = (core) => TX[core.L] || TX.en;
  const sgJob = (C) => !!C && !C.share && C.job && C.job.channel === 'shopee' && String(C.job.country || '').toLowerCase() === 'sg';
  /** 이 작업에서 Add PDP Text 를 쓸 수 있나 — Shopee SG · 공유 링크 아님 · 편집 권한 */
  function on() { const C = K().ctx(); return sgJob(C) && !document.body.classList.contains('no-build'); }

  /** 하위 단계 줄 — which: 'text' | 'review'. Review 목록(bulk-review.js list)과 이 화면이 같이 쓴다 */
  function bar(core, which, el) {
    const t = T(core), e = core.esc, d = document.createElement('div');
    d.className = 'pt-sub'; d.setAttribute('role', 'tablist');
    d.innerHTML = [['text', t.sub[0]], ['review', t.sub[1]]].map(([w, l], i) => `<button type="button" role="tab" data-w="${w}" aria-selected="${w === which}" class="${w === which ? 'on' : ''}">${i + 1}. ${e(l)}${w === 'text' ? ' <em>SG</em>' : ''}</button>`).join('');
    d.querySelectorAll('[data-w]').forEach((b) => { b.onclick = () => { if (b.dataset.w === which) return; const C = K().ctx(); C.push = true; if (b.dataset.w === 'text') open(core); else window.BulkReview.list(core); }; });
    el.prepend(d);
    return d;
  }

  const order = () => K().GORDER.flatMap(([, gs]) => gs);
  function groupsOf(list, t) {
    const m = new Map();
    for (const p of list) { const g = p.grp || ''; if (!m.has(g)) m.set(g, []); m.get(g).push(p); }
    const o = order(), rank = (g) => { const i = o.indexOf(g); return g && g !== 'Other' ? (i < 0 ? 900 : i) : 999; };
    return [...m.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0])).map(([g, ps]) => ({ g, name: g && g !== 'Other' ? K().grpName(g) : t.other, ps }));
  }

  async function open(core) {
    const k = K(), C = k.ctx(), t = T(core), e = core.esc;
    k.stop();
    const el = k.frame(core, 3, true);
    k.nav({ job: C.job.id, step: 'pdptext', view: null, set: null, row: null }, C.push); C.push = false;
    const S = { alive: true, key: 'promotion', list: null, auto: true, sel: new Set(), text: { preorder: '', promotion: '', redemption: '', note: '' } };
    C.off = () => { S.alive = false; };
    el.innerHTML = `<div class="pt" id="pt"><div class="pt-top"><span class="sp"></span><button class="dk-act pri" id="ptNext" type="button">${e(t.next)}</button></div>
      <div class="pt-body"><nav class="pt-nav" id="ptNav" role="tablist"></nav><section class="pt-ed clia-card" id="ptEd"></section><section class="pt-pr clia-card" id="ptPr"></section></div></div>`;
    bar(core, 'text', el);
    const byId = (id) => document.getElementById(id);
    byId('ptNext').onclick = () => { C.push = true; window.BulkReview.list(core); };

    async function load() {
      try { const r = await core.api(`${C.api}/sgsections`); if (!S.alive) return; const gOf = new Map(); for (const u of k.ctx().units || []) for (const x of u) gOf.set(x.row, u[0].grp || '');   // 제품군은 화면의 제품 목록에서 (서버 행에는 없다)
        S.list = (r.products || []).filter((p) => !p.error).map((p) => ({ ...p, grp: p.grp || gOf.get(p.row) || '' })); S.auto = r.auto !== false; }
      catch (x) { if (!S.alive) return; byId('ptEd').innerHTML = `<p class="pt-err">${e(t.load)}: ${e(x.message)}</p><button class="dk-act" id="ptRe" type="button">${e(t.retry)}</button>`; byId('ptRe').onclick = load; return; }
      paint();
    }
    const hasIt = (p, key) => !!(p.sections && p.sections[key]);
    function paintNav() {
      const n = S.list.length;
      byId('ptNav').innerHTML = `<button type="button" role="tab" data-k="auto" class="pt-au${S.key === 'auto' ? ' on' : ''}" aria-selected="${S.key === 'auto'}"><span>✓ ${e(t.auto)}</span><b>${S.auto ? t.autoL.length : '–'}</b></button>`
        + KEYS.map((key) => { const set = S.list.filter((p) => hasIt(p, key)).length;
          return `<button type="button" role="tab" data-k="${key}" class="${S.key === key ? 'on' : ''}" aria-selected="${S.key === key}"><span>${e(t.sec[key])}</span><small>${e(t.nSet(set))} · ${e(t.nEmpty(n - set))}</small></button>`; }).join('');
      byId('ptNav').querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => { S.key = b.dataset.k; paint(); }; });
    }
    function paintEd() {
      const ed = byId('ptEd');
      if (S.key === 'auto') {
        ed.innerHTML = `<h3 class="pt-h">✓ ${e(t.auto)}</h3><p class="pt-lead">${e(S.auto ? t.autoT : t.autoOff)}</p>${S.auto ? `<ul class="pt-aul">${t.autoL.map((x) => `<li>✓ ${e(x)}</li>`).join('')}</ul>` : ''}`;
        return;
      }
      const key = S.key, used = new Map();
      for (const p of S.list) { const v = p.sections[key]; if (v) used.set(v, (used.get(v) || 0) + 1); }
      ed.innerHTML = `<h3 class="pt-h">${e(t.sec[key])} <span>— ${e(t.lead)}</span></h3>
        <textarea class="pt-x" id="ptX" rows="7" spellcheck="true" aria-label="${e(t.sec[key])}"></textarea>
        <div class="pt-go"><span class="pt-rep" id="ptRep"></span><button class="clia-btn primary" id="ptAp" type="button"></button></div><p class="pt-err" id="ptErr" hidden></p>
        ${used.size ? `<div class="pt-used"><b>${e(t.used)}</b> <span>— ${e(t.usedH)}</span>${[...used.entries()].sort((a, b) => b[1] - a[1]).map(([v, n], i) => `<button type="button" data-u="${i}">${e(v.split('\n')[0].slice(0, 90))}${v.length > 90 || v.includes('\n') ? '…' : ''} <small>(${e(t.nP(n))})</small></button>`).join('')}</div>` : ''}`;
      const x = byId('ptX'), vals = [...used.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
      x.value = S.text[key]; x.oninput = () => { S.text[key] = x.value; };
      ed.querySelectorAll('[data-u]').forEach((b) => { b.onclick = () => { x.value = S.text[key] = vals[+b.dataset.u]; x.focus(); }; });
      byId('ptAp').onclick = apply;
      paintGo();
    }
    function paintGo() {
      const ap = byId('ptAp'); if (!ap) return;
      const n = S.sel.size; ap.textContent = t.apply(n); ap.disabled = !n;
      byId('ptRep').innerHTML = t.rep(e(t.sec[S.key]), n);
    }
    function paintPr() {
      const pr = byId('ptPr'), key = S.key, auto = key === 'auto';
      if (!S.list.length) { pr.innerHTML = `<p class="pt-lead">${e(t.none)}</p>`; return; }
      const gs = groupsOf(S.list, t);
      pr.innerHTML = `<div class="pt-prh"><b>${e(t.prods)}</b><span id="ptN">${e(t.ticked(S.sel.size))}</span></div>`
        + gs.map((G, gi) => `<div class="pt-g"><label class="pt-gh"><input type="checkbox" data-g="${gi}"${auto ? ' disabled' : ''}><b>${e(G.name)}</b><small>${G.ps.length}</small></label>`
          + G.ps.map((p) => { const v = auto ? '' : p.sections[key];
            return `<label class="pt-p"><input type="checkbox" data-r="${p.row}"${auto ? ' disabled' : ''}${S.sel.has(p.row) ? ' checked' : ''}><span class="pt-m">${e(p.model)}</span><span class="pt-v${v ? '' : ' pt-no'}">${auto ? '' : e(v ? v.split('\n')[0] : t.empty)}</span></label>`; }).join('') + '</div>').join('')
        + `<p class="pt-hint">${e(t.grpT)}</p>`;
      const sync = () => {
        gs.forEach((G, gi) => { const c = pr.querySelector(`[data-g="${gi}"]`), n = G.ps.filter((p) => S.sel.has(p.row)).length; c.checked = n === G.ps.length; c.indeterminate = n > 0 && n < G.ps.length; });
        byId('ptN').textContent = t.ticked(S.sel.size); paintGo();
      };
      pr.querySelectorAll('[data-r]').forEach((c) => { c.onchange = () => { const r = +c.dataset.r; if (c.checked) S.sel.add(r); else S.sel.delete(r); sync(); }; });
      pr.querySelectorAll('[data-g]').forEach((c) => { c.onchange = () => { for (const p of gs[+c.dataset.g].ps) { if (c.checked) S.sel.add(p.row); else S.sel.delete(p.row); } pr.querySelectorAll('[data-r]').forEach((x) => { x.checked = S.sel.has(+x.dataset.r); }); sync(); }; });
      sync();
    }
    function paint() { if (!S.alive || !S.list) return; paintNav(); paintEd(); paintPr(); }
    async function apply() {
      const ap = byId('ptAp'), err = byId('ptErr'), rows = [...S.sel];
      if (!rows.length) return;
      ap.disabled = true; err.hidden = true;
      try {
        const r = await core.api(`${C.api}/sgsection`, { rows, section: S.key, text: S.text[S.key] });
        if (!S.alive) return;
        S.sel.clear(); S.text[S.key] = '';
        await load(); k.refresh(core).catch(() => {});
        const msg = [t.done(r.changed), r.same ? t.same(r.same) : '', r.skipped && r.skipped.length ? t.skip(r.skipped.length) : '', r.tooLong ? t.long(r.tooLong) : ''].filter(Boolean).join(' · ');
        if (window.BulkReview && BulkReview.toast) BulkReview.toast(core, msg);
      } catch (x) { err.textContent = `${t.fail}: ${x.message}`; err.hidden = false; ap.disabled = false; }
    }
    load();
  }
  window.BulkPdpText = { on, open, bar };
})();
