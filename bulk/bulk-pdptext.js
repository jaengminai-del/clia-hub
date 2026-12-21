/* bulk-pdptext.js — Add PDP Text (Shopee SG, 2026-12-21)
   Review 안의 하위 단계: [Add PDP Text] › [Final Review(= Review 목록)]. Shopee SG · 편집 권한 · 공유 링크 아님.
   - 왼쪽: Final Review 와 똑같은 제품 목록 (bulk-review.js list(core, { mode: 'text' }) — 필터 · BU/제품군 · 검색 · 카드 · 전체 선택)
   - 오른쪽(이 파일 panel): 섹션 종류 (CLIA 자동 · Pre-order · Promotion · Redemption · Note, 섹션마다 글이 있는 제품 수 / 빈 제품 수)
     → 글 한 번 쓰기 → 왼쪽에서 체크한 제품에 [Apply to N] (POST /sgsection — 늘 그 섹션을 바꾼다, 비우면 뺀다)
     → 체크한 제품의 지금 글 · 「이 파일에서 쓴 글」(누르면 글 칸에 넣는다)
   어떤 섹션이 「꼭 있어야」 하는지는 정하지 않았다 — 빈 칸은 빈 칸이라고만 보여 준다 (짐작하지 않는다). */
(function () {
  const K = () => window.BulkCheck.kit;
  const KEYS = ['preorder', 'promotion', 'redemption', 'note'];
  const TX = {
    en: { sub: ['Add PDP Text', 'Final Review'], auto: 'Auto by CLIA', autoT: 'CLIA fills these on every product', autoL: ['Delivery (by product type)', 'After Care', 'Return T&C (period from the file)', 'Disclaimer'],
      autoOff: 'Turned off on this server — the original text is kept as it is', sec: { preorder: 'Pre-order', promotion: 'Promotion', redemption: 'Redemption', note: 'Note' },
      kind: 'Section', nSet: (n) => `${n} set`, nEmpty: (n) => `${n} empty`, ph: 'Write once, then apply to the products you tick on the left',
      rep: (s, n) => (n ? `Replaces ${s} on <b>${n}</b> ${n === 1 ? 'product' : 'products'}. Empty text removes it. Approved products go back to Pending.` : 'Tick products on the left.'), apply: (n) => `Apply to ${n}`,
      now: 'Now on the ticked products', empty: 'empty', more: (n) => `+ ${n} more`,
      used: 'Used in this file', usedH: 'click to reuse', nP: (n) => (n === 1 ? '1 product' : `${n} products`), next: 'Next: Final Review',
      done: (n) => `Text changed on ${n} ${n === 1 ? 'product' : 'products'}`, same: (n) => `${n} already had this text`, skip: (n) => `${n} skipped`, long: (n) => `${n} over 5,000 characters`,
      fail: 'Could not apply', load: 'Could not read the texts', retry: 'Try again' },
    ko: { sub: ['PDP 문구 추가', '최종 리뷰'], auto: 'CLIA 자동', autoT: '모든 제품에 CLIA가 채웁니다', autoL: ['배송 (제품 종류별)', 'After Care', '반품 약관 (기간은 원래 파일에서)', '고지문'],
      autoOff: '이 서버에서는 꺼져 있어요 — 원래 글을 그대로 둡니다', sec: { preorder: 'Pre-order', promotion: 'Promotion', redemption: 'Redemption', note: 'Note' },
      kind: '섹션', nSet: (n) => `${n}개 있음`, nEmpty: (n) => `${n}개 비어 있음`, ph: '한 번 쓰고, 왼쪽에서 체크한 제품에 적용하세요',
      rep: (s, n) => (n ? `제품 <b>${n}</b>개의 ${s}를 이 글로 바꿉니다. 비우면 섹션이 빠집니다. 승인된 제품은 승인 대기로 돌아갑니다.` : '왼쪽에서 제품을 체크하세요.'), apply: (n) => `${n}개에 적용`,
      now: '체크한 제품의 지금 글', empty: '비어 있음', more: (n) => `외 ${n}개`,
      used: '이 파일에서 쓴 글', usedH: '누르면 다시 씀', nP: (n) => `제품 ${n}개`, next: '다음: 최종 리뷰',
      done: (n) => `제품 ${n}개 글을 바꿨어요`, same: (n) => `${n}개는 이미 같은 글`, skip: (n) => `${n}개는 건너뜀`, long: (n) => `${n}개는 5,000자 넘음`,
      fail: '적용하지 못했어요', load: '글을 읽지 못했어요', retry: '다시 시도' },
  };
  const T = (core) => TX[core.L] || TX.en;
  /** 이 작업에서 Add PDP Text 를 쓸 수 있나 — Shopee SG · 공유 링크 아님 · 편집 권한 */
  function on() {
    const C = K().ctx();
    return !!C && !C.share && !!C.job && C.job.channel === 'shopee' && String(C.job.country || '').toLowerCase() === 'sg' && !document.body.classList.contains('no-build');
  }
  const nextL = (core) => T(core).next;

  /** 하위 단계 줄 — which: 'text' | 'review'. 두 화면 다 bulk-review.js list 가 그린다 */
  function bar(core, which, el) {
    const t = T(core), e = core.esc, d = document.createElement('div');
    d.className = 'pt-sub'; d.setAttribute('role', 'tablist');
    d.innerHTML = [['text', t.sub[0]], ['review', t.sub[1]]].map(([w, l], i) => `<button type="button" role="tab" data-w="${w}" aria-selected="${w === which}" class="${w === which ? 'on' : ''}">${i + 1}. ${e(l)}${w === 'text' ? ' <em>SG</em>' : ''}</button>`).join('');
    d.querySelectorAll('[data-w]').forEach((b) => { b.onclick = () => { if (b.dataset.w === which) return; K().ctx().push = true; window.BulkReview.list(core, b.dataset.w === 'text' ? { mode: 'text' } : undefined); }; });
    el.prepend(d);
    return d;
  }
  function open(core) { return window.BulkReview.list(core, { mode: 'text' }); }

  /** 오른쪽 칸. host: 빈 aside · cb.applied(): 적용 뒤 (선택 비우기 · 목록 새로) · cb.toast(msg). 돌려주는 sel(rows) 를 목록이 체크가 바뀔 때마다 부른다 */
  function panel(core, host, cb) {
    const C = K().ctx(), t = T(core), e = core.esc;
    const S = { key: 'promotion', by: new Map(), auto: true, rows: [], text: { preorder: '', promotion: '', redemption: '', note: '' }, ok: false };
    const q = (s) => host.querySelector(s);
    async function load() {
      try { const r = await core.api(`${C.api}/sgsections`); S.by = new Map((r.products || []).filter((p) => !p.error).map((p) => [p.row, p])); S.auto = r.auto !== false; S.ok = true; }
      catch (x) { host.innerHTML = `<p class="pt-err">${e(t.load)}: ${e(x.message)}</p><button class="dk-act" type="button" id="ptRe">${e(t.retry)}</button>`; q('#ptRe').onclick = load; return; }
      draw();
    }
    function draw() {
      if (!S.ok) return;
      const all = [...S.by.values()], n = all.length;
      const tabs = `<b class="pt-k">${e(t.kind)}</b><div class="pt-tabs" role="tablist"><button type="button" role="tab" data-k="auto" class="pt-au${S.key === 'auto' ? ' on' : ''}" aria-selected="${S.key === 'auto'}"><span>✓ ${e(t.auto)}</span><small>${S.auto ? t.autoL.length : '–'}</small></button>`
        + KEYS.map((key) => { const set = all.filter((p) => p.sections[key]).length;
          return `<button type="button" role="tab" data-k="${key}" class="${S.key === key ? 'on' : ''}" aria-selected="${S.key === key}"><span>${e(t.sec[key])}</span><small>${e(t.nSet(set))} · ${e(t.nEmpty(n - set))}</small></button>`; }).join('') + '</div>';
      if (S.key === 'auto') {
        host.innerHTML = tabs + `<p class="pt-lead">${e(S.auto ? t.autoT : t.autoOff)}</p>${S.auto ? `<ul class="pt-aul">${t.autoL.map((x) => `<li>✓ ${e(x)}</li>`).join('')}</ul>` : ''}`;
      } else {
        const key = S.key, used = new Map();
        for (const p of all) { const v = p.sections[key]; if (v) used.set(v, (used.get(v) || 0) + 1); }
        const vals = [...used.entries()].sort((a, b) => b[1] - a[1]);
        host.innerHTML = tabs + `<textarea class="pt-x" id="ptX" rows="6" spellcheck="true" aria-label="${e(t.sec[key])}" placeholder="${e(t.ph)}"></textarea>
          <p class="pt-rep" id="ptRep"></p><button class="clia-btn primary pt-ap" id="ptAp" type="button"></button><p class="pt-err" id="ptErr" hidden></p>
          <div class="pt-now" id="ptNow"></div>
          ${vals.length ? `<div class="pt-used"><b>${e(t.used)}</b> <span>— ${e(t.usedH)}</span>${vals.map(([v, c], i) => `<button type="button" data-u="${i}">${e(v.split('\n')[0].slice(0, 80))}${v.length > 80 || v.includes('\n') ? '…' : ''} <small>(${e(t.nP(c))})</small></button>`).join('')}</div>` : ''}`;
        const x = q('#ptX'); x.value = S.text[key]; x.oninput = () => { S.text[key] = x.value; };
        host.querySelectorAll('[data-u]').forEach((b) => { b.onclick = () => { x.value = S.text[key] = vals[+b.dataset.u][0]; x.focus(); }; });
        q('#ptAp').onclick = apply;
      }
      host.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => { S.key = b.dataset.k; draw(); }; });
      selDraw();
    }
    function selDraw() {
      const ap = q('#ptAp'); if (!ap) return;
      const n = S.rows.length, key = S.key;
      ap.textContent = t.apply(n); ap.disabled = !n;
      q('#ptRep').innerHTML = t.rep(e(t.sec[key]), n);
      const ps = S.rows.map((r) => S.by.get(r)).filter(Boolean), show = ps.slice(0, 8);
      q('#ptNow').innerHTML = n ? `<b>${e(t.now)}</b>` + show.map((p) => { const v = p.sections[key];
        return `<div class="pt-p"><span class="pt-m">${e(p.model)}</span><span class="pt-v${v ? '' : ' pt-no'}">${e(v ? v.split('\n')[0] : t.empty)}</span></div>`; }).join('')
        + (ps.length > show.length ? `<div class="pt-more">${e(t.more(ps.length - show.length))}</div>` : '') : '';
    }
    async function apply() {
      const ap = q('#ptAp'), err = q('#ptErr'), rows = S.rows.slice(), key = S.key;
      if (!rows.length) return;
      ap.disabled = true; err.hidden = true;
      try {
        const r = await core.api(`${C.api}/sgsection`, { rows, section: key, text: S.text[key] });
        S.text[key] = '';
        await load(); await cb.applied();
        cb.toast([t.done(r.changed), r.same ? t.same(r.same) : '', r.skipped && r.skipped.length ? t.skip(r.skipped.length) : '', r.tooLong ? t.long(r.tooLong) : ''].filter(Boolean).join(' · '));
      } catch (x) { err.textContent = `${t.fail}: ${x.message}`; err.hidden = false; ap.disabled = false; }
    }
    load();
    return { sel(rows) { S.rows = rows; selDraw(); } };
  }
  window.BulkPdpText = { on, open, bar, panel, nextL };
})();
