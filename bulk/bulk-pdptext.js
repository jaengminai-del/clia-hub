/* bulk-pdptext.js — Write PDP info (Shopee SG, 2026-12-21 · new screen 2026-12-22)
   Review 안의 하위 단계: [Write PDP info] › [Final Review(= Review 목록)]. Shopee SG · 편집 권한 · 공유 링크 아님. 글만 쓴다 — 이미지 · 승인은 Final Review.
   화면은 shared/clia-pdptext.js (허브와 같은 것). 여기는 벌크 작업의 자료 · 저장 · 단계만. [Next] = 이대로 확인 · 저장 → 다음 제품 */
(function () {
  const K = () => window.BulkCheck.kit, T = window.CliaPdpText.T;
  /** 이 작업에서 Write PDP info 를 쓸 수 있나 — Shopee SG · 공유 링크 아님 · 편집 권한 */
  function on() {
    const C = K().ctx();
    return !!C && !C.share && !!C.job && (C.job.channel === 'shopee' || !!(C.job.group && C.job.parts.shopee)) && String(C.job.country || '').toLowerCase() === 'sg' && !document.body.classList.contains('no-build');
  }

  /** 하위 단계 줄 — which: 'text' | 'review'. before(): 떠나기 전 저장 (false 면 남는다) */
  function bar(core, which, el, before) {
    const t = T(core), e = core.esc, d = document.createElement('div');
    d.className = 'pt-sub'; d.setAttribute('role', 'tablist');
    d.innerHTML = [['text', t.sub[0]], ['review', t.sub[1]]].map(([w, l], i) => `<button type="button" role="tab" data-w="${w}" aria-selected="${w === which}" class="${w === which ? 'on' : ''}">${i + 1}. ${e(l)}${w === 'text' ? ' <em>SG</em>' : ''}</button>`).join('');
    d.querySelectorAll('[data-w]').forEach((b) => { b.onclick = async () => {
      if (b.dataset.w === which || (before && !(await before()))) return;
      K().ctx().push = true; if (b.dataset.w === 'text') open(core); else window.BulkReview.list(core);
    }; });
    el.prepend(d);
    return d;
  }

  async function open(core) {
    const k = K(), C = k.ctx(), t = T(core);
    k.stop();
    const el = k.frame(core, 3, true);
    k.nav({ job: C.job.id, step: 'pdptext', view: null, set: null, row: null }, C.push); C.push = false;
    el.innerHTML = '';
    let P = null, gone = false;
    const unit = (row) => C.units.find((u) => u.some((x) => x.row === row));
    const leave = (ev) => { if (P && P.dirty()) { ev.preventDefault(); ev.returnValue = ''; } };
    C.off = () => {   // 다른 단계 · 뒤로 가기로 나갈 때도 쓰던 글은 저장한다
      gone = true; removeEventListener('beforeunload', leave);
      const x = P && P.off();
      if (x) core.api(`${C.api}/text`, x).then(() => k.txLoad(true)).catch((er) => window.BulkReview.toast(core, `${t.fail}: ${er.message}`));
    };
    addEventListener('beforeunload', leave);
    bar(core, 'text', el, () => !P || P.keep());
    const p = await window.CliaPdpText.panel({ core, el, order: k.GORDER.flatMap((x) => x[1]),
      load: async () => { const r = await core.api(`${C.api}/sgsections`); for (const x of r.products) { const u = unit(x.row); x.grp = (u && u[0].grp) || 'Other'; } return r; },
      name: (x) => { const u = unit(x.row); return u && k.familyOf(u); },
      okd: (row) => { const u = unit(row); return !!u && k.isOk(u); },
      save: (row, text, done) => core.api(`${C.api}/text`, { row, text, ...(done ? { done: true } : {}) }),
      section: (rows, section, text, add) => core.api(`${C.api}/sgsection`, { rows, section, text, add }),
      undo: async (rows, was) => (await core.api(`${C.api}/text`, { items: rows.map((x) => ({ row: x, text: was.get(x) })) })).skipped.length,
      after: async () => { await k.refresh(core); k.txLoad(true); },
      toast: (text, undo) => window.BulkReview.toast(core, text, undo),
      end: () => { C.push = true; window.BulkReview.list(core); },
    });
    if (gone) p.off(); else P = p;
  }
  window.BulkPdpText = { on, open, bar };
})();
