/* clia-pdptext.js — the product text screen for Shopee / Lazada Singapore, shared (2026-12-22)
     bulk 「Write PDP info」 (bulk/bulk-pdptext.js) and the hub's product info text (clia/clia-sgtext.js) give it the data and the saves.
   - 왼쪽 위 토글: One product(제품을 눌러 연다) · Multiple products(체크박스로 고른다). 목록은 제품군별 (벌크는 맨 위에 글 확인 필요)
   - 오른쪽, 하나: 섹션마다 한 칸 (제품 설명은 소제목까지 한 칸). 위 = 사람이 채울 칸(비면 빨강), 아래 초록 = CLIA 가 쓴 글. 엑셀에 이미 있던 글은 흰 칸.
     lg.com 과 숫자가 다른 줄은 빨갛게(숫자를 누르면 그 값으로), 고정 문구는 접어 둔다. 칸은 보이는 자리만 옮긴 것 — 나갈 글의 순서는 그대로다 (안 고치면 한 글자도 안 바뀐다)
   - 오른쪽, 여럿: 섹션 하나(Pre-order · Promotion · Redemption · Note)에 한 번 써서 [Apply]. 새로 들어갈 줄은 굵게 + 표시
   버튼은 오른쪽 위 하나뿐. 쓰다가 다른 제품으로 가면 저장하고 간다. */
(function () {
  const KEYS = ['promotion', 'preorder', 'redemption', 'note'];
  const TX = {
    en: { sub: ['Write PDP info', 'Final Review'], sec: { preorder: 'Pre-order', promotion: 'Promotion', redemption: 'Redemption', note: 'Note' }, search: 'Search model',
      need: 'Text to check', other: 'Other', nDiff: (n) => `${n} different on lg.com`, nNeed: (n) => `${n} ${n === 1 ? 'needs' : 'need'} input`, has: (s) => `${s}: yes`, no: (s) => `${s}: none`, bad: 'Could not read the text',
      next: 'Next', last: 'Final Review', apply: 'Apply', hLg: 'Click a red number to use it', hOk: 'Nothing to check', hAp: 'Approved. A change sends it back to Pending', hNeed: (n) => `${n} left to fill in`,
      mode: ['One product', 'Multiple products'], gIn: 'Needs your input', gAuto: 'Written by CLIA Agent', gXl: 'From your Excel', gMine: 'Your text', edit: 'Click any text to change it', editLg: 'From LG.com. Click any text to change it', todo: 'Needs input', opt: 'Optional', left: 'Left empty', txt: 'Other text',
      k: { copy: 'Product Description', energy: 'Energy Efficiency', warranty: 'Warranty', features: 'Key Features', returns: 'Return period', fixed: 'Delivery, After Care and disclaimer' }, ph: { energy: 'e.g. 3 ticks', warranty: 'e.g. 2 Years Warranty', features: 'e.g. Smart Inverter Compressor', promotion: 'e.g. FREE $50 voucher' }, retPick: 'Choose 15 or 30 days', days: (n) => `${n} days`, fxL: { d: 'Delivery', a: 'After Care', r: 'Return policy', x: 'Disclaimer' }, fxS: 'Standard text',
      many: (n) => (n ? `${n} ${n === 1 ? 'product' : 'products'} selected` : 'Multiple products'), hPick: 'Select products on the left', pick: 'Select products on the left to add the same text to all of them', gSame: 'Same text for all', applyN: (n) => `Apply to ${n}`, hMany: 'You can undo after applying', hMap: (n) => `${n} approved ${n === 1 ? 'product goes' : 'products go'} back to Pending`,
      where: 'Section', how: 'How', add: 'Add below the current text', rep: 'Replace the current text', text: 'Text', pv: 'Preview', nP: (n) => (n === 1 ? '1 product' : `${n} products`), same: 'Same text', diff: 'Other text', eg: 'e.g.', none: (s) => `No ${s} text`, noTx: '(no text)',
      done: (n) => `Text changed on ${n} ${n === 1 ? 'product' : 'products'}`, sameN: (n) => `${n} already had this text`, skip: (n) => `${n} skipped`, long: (n) => `${n} over 5,000 characters`, back: (n) => `Text put back on ${n}`, backF: (n) => `${n} could not be put back`,
      save: 'Save', saved: 'Saved', unsaved: 'Not saved yet', undo: 'Undo', close: 'Close', over: (n, m) => `${n.toLocaleString()} of ${m.toLocaleString()} characters. Shorten the text`,
      fail: 'Could not save', load: 'Could not read the texts', retry: 'Try again', wait: 'Loading…', noneQ: 'No products' },
    ko: { sub: ['Write PDP info', '최종 리뷰'], sec: { preorder: 'Pre-order', promotion: 'Promotion', redemption: 'Redemption', note: 'Note' }, search: '모델명 검색',
      need: '글 확인 필요', other: '기타', nDiff: (n) => `lg.com과 다른 숫자 ${n}`, nNeed: (n) => `입력 필요 ${n}`, has: (s) => `${s} 문구 있음`, no: (s) => `${s} 문구 없음`, bad: '글을 읽지 못했어요',
      next: '다음', last: '최종 리뷰', apply: '적용', hLg: '빨간 숫자를 누르면 그 값으로 바뀝니다', hOk: '확인할 것 없음', hAp: '승인된 제품입니다. 고치면 승인 대기로 돌아갑니다', hNeed: (n) => `채울 칸 ${n}개 남음`,
      mode: ['하나씩', '여러 제품'], gIn: '입력이 필요해요', gAuto: 'CLIA 에이전트가 썼어요', gXl: '엑셀에 있던 글', gMine: '직접 쓴 글', edit: '글을 눌러 고칠 수 있습니다', editLg: 'LG.com 내용입니다. 글을 눌러 고칠 수 있습니다', todo: '입력 필요', opt: '선택', left: '비워 둠', txt: '그 밖의 글',
      k: { copy: '제품 설명', energy: '에너지 등급', warranty: '보증 기간', features: '주요 기능', returns: '반품 기간', fixed: '배송, After Care, 고지문' }, ph: { energy: '예: 3 ticks', warranty: '예: 2 Years Warranty', features: '예: Smart Inverter Compressor', promotion: '예: FREE $50 voucher' }, retPick: '15일 또는 30일 선택', days: (n) => `${n}일`, fxL: { d: '배송', a: 'After Care', r: '반품 규정', x: '고지문' }, fxS: '정해진 문구',
      many: (n) => (n ? `제품 ${n}개 선택됨` : '여러 제품'), hPick: '왼쪽에서 제품을 고르세요', pick: '왼쪽에서 제품을 고르면 같은 글을 한꺼번에 넣을 수 있습니다', gSame: '모두에 넣을 글', applyN: (n) => `${n}개에 적용`, hMany: '적용한 뒤 되돌릴 수 있습니다', hMap: (n) => `승인된 ${n}개는 승인 대기로 돌아갑니다`,
      where: '섹션', how: '넣는 방법', add: '기존 문구 아래에 추가', rep: '기존 문구 대신 넣기', text: '넣을 문구', pv: '미리보기', nP: (n) => `${n}개`, same: '같은 문구', diff: '문구가 다름', eg: '예:', none: (s) => `${s} 문구 없음`, noTx: '(문구 없음)',
      done: (n) => `제품 ${n}개 글을 바꿨어요`, sameN: (n) => `${n}개는 이미 같은 글`, skip: (n) => `${n}개는 건너뜀`, long: (n) => `${n}개는 5,000자 넘음`, back: (n) => `${n}개 글을 되돌렸어요`, backF: (n) => `${n}개는 되돌리지 못했어요`,
      save: '저장', saved: '저장됨', unsaved: '아직 저장 안 함', undo: '되돌리기', close: '닫기', over: (n, m) => `${m.toLocaleString()}자 중 ${n.toLocaleString()}자입니다. 줄여 주세요`,
      fail: '저장하지 못했어요', load: '글을 읽지 못했어요', retry: '다시 시도', wait: '불러오는 중…', noneQ: '제품 없음' },
  };
  const T = (core) => TX[core.L] || TX.en;
  const CH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  const lines = (s) => String(s).split('\n').filter((l) => l.trim());
  const flat = (s) => s.replace(/[\u200b-\u200d\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const isHead = (l) => { const x = flat(l); return x.length > 1 && x.length <= 70 && /^[A-Za-z][^●•]*:$/.test(x); };

  // the fixed sections, by their first line (same as sg-text.js HEAD) — each one is its own folded box
  const FIX = [['d', /^delivery (?:details|(?:&|and) installation)/i], ['a', /after care service/i], ['r', /terms (?:&|and) conditions for \d+-day return|^1\.\s*only purchases that follow/i], ['x', /for explanation purposes only/i]];
  const fixOf = (l) => { const x = l.length > 200 && !/^1\./.test(l) ? '' : flat(l), h = FIX.find(([, r]) => r.test(x)); return h ? h[0] : ''; };
  const RET = /\b(\d+)(?=-day return)/gi;
  // boxes for what is not in the text yet: the heading that goes with the words · its place among the boxes
  const HEADS = { copy: 'Product Description:', energy: 'Energy Efficiency:', features: 'Key Features:', warranty: 'Warranty Period:', promotion: 'Promotion Details:' };
  const RANK = ['copy', 'energy', 'features', 'warranty', 'returns', 'promotion'];
  // Only these start a box of their own. Every other heading (Key Features · Design · Picture · Weight …) is part of the product description: one box, bold inside
  const OWN = /^(?:pre[\s-]?order|promotion|redemption|notes?\b|free (?:services?|gifts?)|warranty)/i;
  const subHead = (l) => isHead(l) || /^(?:product (?:description|details|features)|key features|design|energy efficiency|specifications?|warranty)$/i.test(flat(l));   // some rows have no ':'
  const keyOf = (h) => { const x = flat(h); return (Object.entries({ copy: /^product description/i, energy: /^energy (?:efficiency|rating)/i, features: /^key features/i, warranty: /^warranty/i, promotion: /^promotion details/i }).find(([, r]) => r.test(x)) || [''])[0]; };

  /**
   * o: { core: { L, esc }, el, lock }                                 lock(): leaving is not allowed while a save runs
   *    load() → { products, auto, ret }                               products: { row, model, grp, text, sections, fixed, marks, notes, miss, error?, saved? } · ret: { 15, 30 } = return text
   *                                                                   notes.need: not looked at yet · miss: everything that is not in the text
   *    save(row, text, done) · section(rows, key, text, add) → { changed, same, skipped: [{ row }], tooLong } · undo(rows, was, r) → how many could not
   *    after() · okd(row) · name(p) · order · toast(text, undo) · end() (bulk: after the last product)
   *    one: true (hub): [Save] stays on the product, no 「Text to check」 group · start: row · max: characters · close()
   */
  async function panel(o) {
    const core = o.core, t = T(core), e = core.esc, el = o.el, okd = o.okd || (() => false);
    // cur: 지금 제품(행) · from: 그 제품을 연 묶음 · pick: 체크한 행
    const S = { by: new Map(), auto: true, cur: 0, from: '', pick: new Set(), open: new Set(), many: false, ret: {}, q: '', key: 'promotion', how: 'add', text: '', busy: false, err: '' };
    let alive = true;
    const card = o.one ? '' : 'clia-card ';
    const w = document.createElement('div'); w.className = 'pt-w' + (o.one ? ' pt-in' : ''); w.id = 'ptW';
    w.innerHTML = `<nav class="${card}pt-l"><div class="pt-md" role="tablist">${t.mode.map((x, i) => `<button type="button" role="tab" data-m="${i}">${e(x)}</button>`).join('')}</div><label class="sbox pt-q"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" id="ptQ" autocomplete="off" placeholder="${e(t.search)}" aria-label="${e(t.search)}"></label><div class="pt-ls" id="ptL"></div></nav>
      <section class="${card}pt-r"><header class="pt-h"><div><b id="ptT"></b><small id="ptS" aria-live="polite"></small></div><button type="button" class="clia-btn primary pt-go" id="ptGo" disabled></button>${o.close ? `<button type="button" class="pt-x" id="ptX0" aria-label="${e(t.close)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>` : ''}</header><div class="pt-b" id="ptB"></div></section>`;
    el.appendChild(w);
    const q = (s) => el.querySelector(s), box = q('#ptB'), go = q('#ptGo');
    const nOf = (p) => (p.notes ? p.notes.need.length + p.notes.diff.length : 0);
    if (o.close) q('#ptX0').onclick = () => o.close();

    // ── 자료 ──
    async function load() {
      let r;
      if (!S.by.size) box.innerHTML = `<p class="pt-wait">${e(t.wait)}</p>`;
      try { r = await o.load(); } catch (x) { if (!alive) return false; box.innerHTML = `<p class="pt-err">${e(t.load)}: ${e(x.message)}</p><button class="clia-btn" type="button">${e(t.retry)}</button>`; box.querySelector('button').onclick = start; return false; }
      if (!alive) return false;
      S.by = new Map(r.products.map((p) => [p.row, p])); S.auto = r.auto !== false; S.ret = r.ret || {};
      for (const row of [...S.pick]) if (!S.by.has(row)) S.pick.delete(row);
      return true;
    }
    const order = o.order;
    /** 묶음: 글 확인 필요 → 제품군 (Final Review 와 같은 이름 · 순서) */
    function groups() {
      const all = [...S.by.values()], out = [], m = new Map(), need = o.one || S.many ? [] : all.filter((p) => nOf(p) && !okd(p.row));   // 이미 승인한 제품은 다시 묻지 않는다
      if (need.length) out.push({ id: '!', name: t.need, ps: need });
      for (const p of all) { const id = p.grp || 'Other'; if (!m.has(id)) m.set(id, { id, name: (id !== 'Other' && o.name(p)) || t.other, ps: [] }); m.get(id).ps.push(p); }
      const rank = (g) => { const i = order.indexOf(g.id); return g.id === 'Other' || i < 0 ? 99 : i; };
      return [...out, ...[...m.values()].sort((a, b) => rank(a) - rank(b))];
    }
    const shown = (g) => (S.q ? g.ps.filter((p) => p.model.toLowerCase().includes(S.q)) : g.ps);

    // ── 왼쪽 ──
    function paintL() {
      const L = q('#ptL'), top = L.scrollTop;
      w.classList.toggle('pt-many', S.many);
      w.querySelectorAll('[data-m]').forEach((b) => { const on = !!+b.dataset.m === S.many; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
      L.innerHTML = groups().map((g) => {
        const ps = shown(g); if (!ps.length) return '';
        const isOpen = !!S.q || S.open.has(g.id), n = ps.filter((p) => S.pick.has(p.row)).length;
        return `<div class="${isOpen ? 'pt-open' : ''}"><div class="pt-g">${S.many ? `<input type="checkbox" data-g="${e(g.id)}" aria-label="${e(g.name)}"${n === ps.length ? ' checked' : ''}${n && n < ps.length ? ' data-part="1"' : ''}>` : ''}<button type="button" data-f="${e(g.id)}" aria-expanded="${isOpen}"><b>${e(g.name)}</b><span>${ps.length}</span>${CH}</button></div>`
          + (isOpen ? ps.map((p) => { const ck = S.pick.has(p.row), cur = !S.many && p.row === S.cur && g.id === S.from, sec = t.sec[S.key];
            const [bad, sub] = p.error ? [1, t.bad] : g.id === '!' || (!S.many && o.one && nOf(p)) ? [1, [p.notes.diff.length ? t.nDiff(p.notes.diff.length) : '', p.notes.need.length ? t.nNeed(p.notes.need.length) : ''].filter(Boolean).join(' · ')] : !S.many ? [0, !o.one ? '' : p.saved ? t.saved : t.unsaved] : [0, p.sections[S.key] ? t.has(sec) : t.no(sec)];
            return `<div class="pt-i${cur ? ' on' : ''}${ck ? ' pt-ck' : ''}">${S.many ? `<input type="checkbox" data-r="${p.row}" aria-label="${e(p.model)}"${ck ? ' checked' : ''}>` : ''}<button type="button" data-o="${p.row}" data-in="${e(g.id)}"${cur ? ' aria-current="true"' : ''}><b>${e(p.model)}</b>${sub ? `<small${bad ? ' class="pt-bad"' : ''}>${e(sub)}</small>` : ''}</button></div>`; }).join('') : '') + '</div>';
      }).join('') || `<p class="pt-i">${e(t.noneQ)}</p>`;
      L.querySelectorAll('[data-part]').forEach((x) => { x.indeterminate = true; });
      L.scrollTop = top;
    }
    q('#ptL').addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || S.busy) return;
      if (b.dataset.f) { if (S.open.has(b.dataset.f)) S.open.delete(b.dataset.f); else S.open.add(b.dataset.f); paintL(); return; }
      const row = +b.dataset.o, from = b.dataset.in;
      if (S.many) { const p = S.by.get(row); if (S.pick.has(row)) S.pick.delete(row); else if (p && !p.error) S.pick.add(row); paint(); return; }   // the name works like its checkbox
      if (!(await keep())) return;
      show(row, from);
    });
    // One product ↔ Multiple products. What was being written is saved first; the ticks stay until they are used
    w.querySelector('.pt-md').addEventListener('click', async (ev) => {
      const b = ev.target.closest('button'); if (!b || S.busy || !!+b.dataset.m === S.many) return;
      if (!(await keep())) return;
      S.many = !S.many; S.err = ''; paint();
      const on = q('.pt-i.on'); if (on) on.scrollIntoView({ block: 'nearest' });
    });
    q('#ptL').addEventListener('change', async (ev) => {
      const c = ev.target, g = c.dataset.g && groups().find((x) => x.id === c.dataset.g), rows = g ? shown(g).map((p) => p.row) : [+c.dataset.r], yes = c.checked;
      if (S.busy || !(await keep())) { paintL(); return; }
      for (const r of rows) { if (yes && !(S.by.get(r) || {}).error) S.pick.add(r); else S.pick.delete(r); }
      paint();
    });
    q('#ptQ').oninput = (ev) => { S.q = ev.target.value.trim().toLowerCase(); paintL(); };

    // ── 오른쪽: 하나 ──
    // secs: the text cut into sections, in the order they go out. { k, head, seg: [{ el, s }], tail, auto, virt }
    //   head · tail (blank lines) are kept as they are; virt = a box for something the text does not have yet. ret: the return period on screen
    let secs = [], base = '', ret = '', ret0 = '';
    // 안 고친 조각은 원래 글 그대로 (빈 줄 · 특수 공백까지)
    const read = (x) => (x.el.textContent === x.s && !x.el.querySelector('br') ? x.s : x.el.innerText.replace(/\n+$/, ''));
    const bullets = (v) => v.split('\n').filter((l) => l.trim()).map((l) => (/^\s*[●•*-]/.test(l) || isHead(l) ? l : '● ' + l.trim())).join('\n');
    const val = () => {
      const out = [], gap = () => { if (out.length && out[out.length - 1].trim()) out.push(''); };
      for (const x of secs) {
        const v = x.seg.map(read).join('\n');
        if (x.virt) {
          const w = v.replace(/\s+$/, ''); if (!w.trim()) continue;
          const own = !x.head || isHead(w.split('\n').find((l) => l.trim())); gap(); if (!own) out.push(x.head); out.push(own || x.k === 'copy' ? w : bullets(w), '');
          continue;
        }
        if (x.seg.length && !v.trim() && x.seg.some((y) => y.s.trim())) continue;   // everything in the box was deleted → its heading goes too
        if (x.head != null) out.push(x.head);
        if (x.seg.length && !(x.opt && !v)) out.push(v);
        if (x.tail != null) out.push(x.tail);
      }
      let r = out.join('\n'); if (secs.some((x) => x.virt && x.seg.some((y) => read(y).trim()))) r = r.replace(/\s+$/, '');
      if (ret && ret !== ret0) {
        if (ret0) r = r.replace(RET, ret);
        else { const L = r.split('\n'), at = L.findIndex((l) => fixOf(l) === 'x'), T2 = S.ret[ret] || ''; if (at < 0) r = r.replace(/\s+$/, '') + (r.trim() ? '\n\n' : '') + T2; else { L.splice(at, 0, ...T2.split('\n'), ''); r = L.join('\n'); } }
      }
      return r;
    };
    function dirty() { return !!secs.length && !S.many && val() !== base; }
    function show(row, from) { S.cur = row; if (from) { S.from = from; S.open.add(from); } S.err = ''; paint(); }
    /** 다음 제품: 연 묶음에서 다음 → 글 확인 필요에 남은 것 → 없으면 null (= Final Review) */
    function nextOf() {
      if (o.one) return null;
      const gs = groups(), g = gs.find((x) => x.id === S.from), i = g ? g.ps.findIndex((p) => p.row === S.cur) : -1;
      if (g && i >= 0 && g.ps[i + 1]) return [g.ps[i + 1].row, g.id];
      const n = gs.find((x) => x.id === '!'), p = n && n.ps.find((x) => x.row !== S.cur);
      return p ? [p.row, '!'] : null;
    }
    function editable(host, s, ph, name) {   // 글 조각 하나 (여러 줄)
      const d = document.createElement('div'); d.className = 'pt-t'; d.spellcheck = true; d.setAttribute('role', 'textbox'); d.setAttribute('aria-multiline', 'true'); d.setAttribute('aria-label', name);
      if (ph) d.dataset.ph = ph;
      d.innerHTML = s.split('\n').map((l) => (subHead(l) ? `<span class="pt-hd">${e(l)}</span>` : e(l))).join('\n');
      try { d.contentEditable = 'plaintext-only'; } catch (_) { d.contentEditable = 'true'; }
      d.addEventListener('input', () => { if (!d.innerText.trim()) d.textContent = ''; head(); });   // empty again → the example shows
      host.appendChild(d); return d;
    }
    /** text → sections in their own order (nothing left out: heads, blank lines and words together are the text) */
    function cut(p) {
      const out = []; let cur = null, at = 0;
      const nt = p.notes || { diff: [] }, mk = p.marks || [];
      for (const l of p.text.split('\n')) {
        const a = at, z = a + l.length; at = z + 1;
        const fx = p.fixed.some(([x, y]) => a >= x && a < Math.max(y, x + 1)), fk = fx && fixOf(l), h = !fx && subHead(l), own = h && OWN.test(flat(l));
        if (!cur || cur.fx !== fx || fk || own || (h && cur.own)) {
          const hd = own || (h && /^product description:?$/i.test(flat(l)));   // the box has this name already
          cur = { fx, own, k: fx ? fk || 'x' : own ? keyOf(l) : 'copy', head: hd ? l : null, ls: [], auto: false }; out.push(cur); if (hd) { cur.auto = mk.some(([x, y]) => x <= a && y >= z); continue; }
        }
        if (l && mk.some(([x, y]) => x <= a && y >= z)) cur.auto = true;
        cur.ls.push({ l, df: fx ? [] : nt.diff.filter((x) => x.raw === l) });
      }
      // one box is the product description: the longest. A line before it (Pre-order notice …) or after the fixed text is other text
      const len = (x) => x.ls.reduce((m, y) => m + y.l.trim().length, 0), cs = out.filter((x) => x.k === 'copy' && len(x)), main = cs.reduce((m, x) => (!m || len(x) > len(m) ? x : m), null);
      for (const x of cs) if (x !== main && x.head == null) x.k = '';
      return out.map((x) => {
        let n = x.ls.length; while (n && !x.ls[n - 1].l.trim()) n--;
        const tail = x.ls.slice(n).map((y) => y.l), parts = [];
        for (const y of x.ls.slice(0, n)) { const last = parts[parts.length - 1]; if (last && !last.df.length && !y.df.length) last.ls.push(y.l); else parts.push({ ls: [y.l], df: y.df }); }
        return { ...x, parts, tail: tail.length ? tail.join('\n') : null };
      });
    }
    function paintOne() {
      const p = S.by.get(S.cur); secs = []; ret = ret0 = ''; box.innerHTML = '';
      if (!p) { head(); return; }
      if (p.error) { box.innerHTML = `<p class="pt-err">${e(t.bad)}: ${e(p.error)}</p>`; head(); return; }
      const need = new Set(p.notes ? p.notes.need : []), miss = new Set([...(p.miss || []), ...need]), list = cut(p), draft = !!(p.marks || []).length, blank = (x) => !x.fx && !x.parts.length && x.head == null;
      const words = list.some((x) => !x.fx && !blank(x));
      // boxes for what is missing. Without a draft in bulk the words are the team's own Excel text → only what CLIA asks for
      const add = [...miss].filter((k) => k !== 'returns'); if (!words && !miss.has('copy')) add.unshift('copy');
      if ((draft || o.one) && !list.some((x) => x.k === 'promotion')) add.push('promotion');
      const V = (k) => ({ virt: true, k, head: HEADS[k] || null, parts: [{ ls: [''], df: [] }], tail: null, need: need.has(k) });
      const first = () => { const i = list.findIndex((x) => x.fx); return i < 0 ? list.length : i; };
      for (const k of ['copy', 'energy', 'features', 'warranty'].filter((x) => add.includes(x))) { const same = list.findIndex((x) => x.k === k || (k !== 'copy' && x.k === 'copy' && x.ls && x.ls.some((y) => subHead(y.l) && keyOf(y.l) === k))); if (same < 0) list.splice(first(), 0, V(k)); else list[same].need = need.has(k); }   // the heading is there, the value is not
      if (add.includes('promotion')) { const i = list.findIndex((x) => /^pre[\s-]?order/i.test(flat(x.head || ''))); list.splice(i + 1, 0, V('promotion')); }
      if (add.includes('fixed')) list.push(V('fixed'));

      const G = { in: [], mine: [], auto: [] };
      for (const x of list) {
        const inner = x.parts.map((y) => ({ ...y, s: y.ls.join('\n') })), empty = !inner.length && x.head != null;
        const sec = { k: x.k, head: x.head, tail: x.tail, virt: x.virt, opt: empty, need: x.need, seg: [] }; secs.push(sec);
        if (blank(x)) continue;
        const g = x.fx ? (S.auto ? 'auto' : 'mine') : x.virt || (draft && (!x.auto || x.k === 'promotion')) ? 'in' : x.auto ? 'auto' : 'mine';
        const name = x.fx ? t.fxL[x.k] : x.virt || x.k === 'copy' || (g === 'in' && t.k[x.k]) ? t.k[x.k] || t.sec[x.k] : x.k === 'promotion' ? t.sec.promotion : x.head != null ? flat(x.head).replace(/:$/, '') : t.txt;
        const c = document.createElement(x.fx ? 'details' : 'div'); c.className = 'pt-f' + (g === 'auto' ? ' pt-au' : '') + (x.fx ? ' pt-fx' : ''); c.dataset.k = x.fx ? 'fx-' + x.k : x.k || 'text';
        c.innerHTML = x.fx ? `<summary><b>${e(name)}</b><span>${e(t.fxS)}</span>${CH}</summary><div class="pt-v"></div>` : `<div class="pt-n"><b>${e(name)}</b><small></small></div><div class="pt-v"></div>`;
        const v = c.querySelector('.pt-v'); sec.box = c; sec.sub = c.querySelector('.pt-n small');
        for (const y of empty ? [{ s: '', df: [] }] : inner) {
          let host = v; if (y.df.length) { host = document.createElement('div'); host.className = 'pt-d'; v.appendChild(host); }
          const d = editable(host, y.s, x.virt || empty ? t.ph[x.k] : '', name); sec.seg.push({ el: d, s: y.s });
          if (!y.df.length) continue;   // 한 줄에 다른 숫자가 둘이면 한 번에 바꾼다
          const can = y.df.every((z) => z.fix), b = document.createElement(can ? 'button' : 'span');
          b.className = 'pt-lg'; b.textContent = 'lg.com ' + y.df.map((z) => z.lg).join(' · ');
          if (can) { b.type = 'button'; b.onclick = () => {
            let r = y.s; for (const [i, n, w2] of y.df.flatMap((z) => z.fix).sort((m, n2) => n2[0] - m[0])) r = r.slice(0, i) + w2 + r.slice(i + n);
            d.textContent = r; b.remove(); host.classList.add('pt-ok'); head();
          }; }
          host.appendChild(b);
        }
        // the empty part of the box is part of the box: a click there writes at the end
        v.addEventListener('mousedown', (ev) => { if (ev.target !== v) return; ev.preventDefault(); const d = sec.seg[sec.seg.length - 1].el, r = document.createRange(); d.focus(); r.selectNodeContents(d); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); });
        G[g].push([RANK.indexOf(x.k) < 0 ? 9 : RANK.indexOf(x.k), c]);
      }
      // return period: 15 or 30 days → the standard return text
      const m = p.text.match(RET); ret = ret0 = m ? m[0] : '';
      if (miss.has('returns') || (ret0 && (draft || o.one))) {
        const c = document.createElement('div'); c.className = 'pt-f'; c.dataset.k = 'returns';
        const ds = [...new Set(['15', '30', ret0].filter(Boolean))];
        c.innerHTML = `<div class="pt-n"><b>${e(t.k.returns)}</b><small></small></div><select id="ptD" aria-label="${e(t.k.returns)}">${ret0 ? '' : `<option value="">${e(t.retPick)}</option>`}${ds.map((d) => `<option value="${d}"${d === ret0 ? ' selected' : ''}>${e(t.days(d))}</option>`).join('')}</select>`;
        const sel = c.querySelector('select'); sel.onchange = () => { ret = sel.value; head(); };
        secs.ret = { box: c, sub: c.querySelector('small'), need: need.has('returns') };
        G.in.push([RANK.indexOf('returns'), c]);
      }
      const put = (cs, name, sub) => { if (!cs.length) return; const h = document.createElement('div'); h.className = 'pt-z'; h.innerHTML = `<b>${e(name)}</b>${sub ? `<small>${e(sub)}</small>` : ''}`; box.appendChild(h); cs.forEach(([, c]) => box.appendChild(c)); };
      put(G.in.sort((x, y) => x[0] - y[0]), t.gIn, '');
      put(G.mine, o.one ? t.gMine : t.gXl, t.edit);
      put(G.auto, t.gAuto, draft ? t.editLg : t.edit);
      base = p.text;
      box.scrollTop = 0;
      const d1 = box.querySelector('.pt-d'); if (d1) box.scrollTop = Math.max(0, d1.offsetTop - box.offsetTop - box.clientHeight / 3);
      head();
    }
    /** red while an asked-for box is empty → how many are left */
    function marks() {
      let n = 0;
      const one = (x, empty, opt) => { const red = !!x.need && empty; if (red) n++; x.box.classList.toggle('pt-todo', red); x.sub.textContent = red ? t.todo : opt ? t.opt : empty ? t.left : ''; };
      for (const x of secs) if (x.sub) {
        const left = x.box.querySelectorAll('.pt-lg').length;
        if (left) { x.sub.textContent = t.nDiff(left); x.sub.className = 'pt-bad'; continue; }
        x.sub.className = '';
        // the heading is there but its value is not (e.g. no year under Warranty): red until the words change
        const v = x.seg.map(read).join('\n'), same = !x.virt && x.need && v === x.seg.map((y) => y.s).join('\n');
        one(x, !v.trim() || same, x.k === 'promotion');
      }
      if (secs.ret) one(secs.ret, !ret);
      return n;
    }

    // ── 오른쪽: 여럿 ──
    const after = (cur) => { const have = new Set(lines(cur).map(flat)), w = lines(S.text); return S.how === 'add' ? w.filter((l) => !have.has(flat(l))) : w; };
    const changes = () => [...S.pick].filter((r) => { const cur = S.by.get(r).sections[S.key]; return S.how === 'add' ? after(cur).length : lines(cur).join('\n') !== lines(S.text).join('\n'); });
    function paintMany() {
      secs = [];
      if (!S.pick.size) { box.innerHTML = `<p class="pt-mt">${e(t.pick)}</p>`; head(); return; }
      const f = (l, id, x) => `<div class="pt-f"><label class="pt-n" for="${id}"><b>${e(l)}</b></label>${x}</div>`;
      box.innerHTML = `<div class="pt-z"><b>${e(t.gSame)}</b></div>`
        + f(t.where, 'ptK', `<select id="ptK">${KEYS.map((x) => `<option value="${x}"${x === S.key ? ' selected' : ''}>${e(t.sec[x])}</option>`).join('')}</select>`)
        + f(t.how, 'ptM', `<select id="ptM"><option value="add">${e(t.add)}</option><option value="rep"${S.how === 'rep' ? ' selected' : ''}>${e(t.rep)}</option></select>`)
        + f(t.text, 'ptX', `<textarea id="ptX" rows="4" spellcheck="true" placeholder="${e(t.ph.promotion)}"></textarea>`) + `<div class="pt-z"><b>${e(t.pv)}</b></div><div id="ptP"></div>`;
      const x = q('#ptX'); x.value = S.text; if (S.key !== 'promotion') x.placeholder = ''; x.oninput = () => { S.text = x.value; S.err = ''; preview(); head(); };
      q('#ptK').onchange = (ev) => { S.key = ev.target.value; x.placeholder = S.key === 'promotion' ? t.ph.promotion : ''; paintL(); preview(); head(); };
      q('#ptM').onchange = (ev) => { S.how = ev.target.value; preview(); head(); };
      preview(); box.scrollTop = 0; head();
    }
    function preview() {   // 가장 많은 같은 글 · 그 밖의 글 · 없음
      const m = new Map(), none = [];
      for (const r of S.pick) { const p = S.by.get(r), key = flat(p.sections[S.key]); if (!key) none.push(p); else { if (!m.has(key)) m.set(key, []); m.get(key).push(p); } }
      const gs = [...m.values()].sort((a, b) => b.length - a.length), rest = gs.slice(1).flat();
      const row = (ps, sub) => { if (!ps.length) return ''; const cur = lines(ps[0].sections[S.key]), add = after(ps[0].sections[S.key]);
        const h = S.how === 'add' ? [...cur.map(e), ...add.map((l) => `<mark>${e(l)}</mark>`)] : [...(S.text.trim() ? add.map((l) => `<mark>${e(l)}</mark>`) : [])];
        return `<div class="pt-pv"><div><b>${e(t.nP(ps.length))}</b><small>${e(sub)}</small></div><p>${S.how === 'rep' && cur.length ? `<del>${cur.map(e).join('\n')}</del>\n` : ''}${h.join('\n') || e(t.noTx)}</p></div>`; };
      q('#ptP').innerHTML = row(gs[0] || [], t.same) + row(rest, `${t.diff} · ${t.eg} ${rest[0] ? rest[0].model : ''}`) + row(none, t.none(t.sec[S.key]));
    }

    // ── 제목 줄 + 버튼 하나 ──
    function head() {
      const sub = q('#ptS'); let title = '', s = '', lab = t.next, off = false;
      if (S.many) {
        const n = S.pick.size, ap = [...S.pick].filter(okd).length;
        title = t.many(n); s = !n ? t.hPick : ap ? t.hMap(ap) : t.hMany; lab = n ? t.applyN(n) : t.apply; off = !n || !changes().length;
      } else {
        const p = S.by.get(S.cur), left = marks(); title = p ? p.model : ''; off = !p; lab = o.one ? t.save : nextOf() ? t.next : t.last;
        if (p && !p.error) s = okd(p.row) ? t.hAp : box.querySelector('button.pt-lg') ? t.hLg : left ? t.hNeed(left) : nOf(p) ? '' : o.one ? (p.saved && !dirty() ? t.saved : t.unsaved) : t.hOk;
        if (o.one && p) {   // nothing to save: no words, or saved as it is
          const v = p.error ? '' : val(); off = !v.trim() || (p.saved && !dirty() && !nOf(p));
          if (v.length > o.max) { S.over = true; s = t.over(v.length, o.max); } else S.over = false;
        }
      }
      q('#ptT').textContent = title; sub.textContent = S.err || s; sub.title = sub.textContent; sub.classList.toggle('pt-bad', !!S.err || (!S.many && !!S.over));
      go.textContent = lab; go.disabled = off || S.busy;
    }
    function paint() { paintL(); if (S.many) paintMany(); else paintOne(); }

    // ── 저장 ──
    async function run(fn) {   // 하는 동안 버튼 · 목록을 잠근다. 못 하면 이유를 제목 밑에, 쓴 글은 그대로
      if (S.busy) return false; S.busy = true; S.err = ''; head(); box.inert = true;
      try { await fn(); return true; } catch (x) { if (alive) S.err = `${t.fail}: ${x.message}`; return false; }
      finally { S.busy = false; if (alive) { box.inert = false; head(); } }
    }
    const fresh = async () => { if (o.after) await o.after(); return load(); };
    /** 고치던 글이 있으면 저장 (확인 표시 없이) — 못 하면 false: 그 자리에 남는다 */
    async function keep() {
      if (S.busy) return false; if (!dirty()) return true;
      const row = S.cur, text = val();
      return run(async () => { await o.save(row, text, false); base = text; await fresh(); });
    }
    async function next() {
      const p = S.by.get(S.cur), to = nextOf();
      if (p && !p.error && (dirty() || nOf(p) || (o.one && !p.saved))) {
        const text = val();
        if (!(await run(async () => { await o.save(p.row, text, true); base = text; await fresh(); }))) return;
      }
      if (!alive) return;
      if (o.one) paint(); else if (to && S.by.has(to[0])) show(to[0], to[1]); else o.end();
    }
    async function apply() {
      const rows = changes(), key = S.key, was = new Map(rows.map((r) => [r, S.by.get(r).text])); if (!rows.length) return;
      let r;
      if (!(await run(async () => { r = await o.section(rows, key, S.text, S.how === 'add'); await fresh(); }))) return;
      const same = S.pick.size - rows.length + r.same, skipped = new Set(r.skipped.map((x) => x.row)), done = rows.filter((x) => !skipped.has(x));
      if (skipped.size) for (const x of done) S.pick.delete(x); else { S.pick.clear(); S.text = ''; }   // 못 넣은 제품은 체크한 채로 남긴다
      if (alive) paint();
      o.toast([t.done(r.changed), same ? t.sameN(same) : '', skipped.size ? t.skip(skipped.size) : '', r.tooLong ? t.long(r.tooLong) : ''].filter(Boolean).join(' · '), async () => {
        if (alive && !(await keep())) return;
        const bad = await o.undo(done, was, r).catch(() => done.length);
        if (o.after) await o.after(); if (alive && (await load())) paint();
        o.toast([t.back(done.length - bad), bad ? t.backF(bad) : ''].filter(Boolean).join(' · '));
      });
    }
    go.onclick = () => (S.many ? apply() : next());

    async function start() {
      if (!(await load())) return;
      const gs = groups(), g = (o.start && gs.find((x) => x.ps.some((p) => p.row === o.start))) || gs[0];
      if (g) { S.open.add(g.id); S.from = g.id; S.cur = g.ps.some((p) => p.row === o.start) ? o.start : g.ps[0].row; }
      paint();
      const on = q('.pt-i.on'); if (on) on.scrollIntoView({ block: 'nearest' });
    }
    const start1 = start();
    /** leaving for good: → { row, text } still to be saved, or null */
    const off = () => { const x = alive && !S.busy && dirty() ? { row: S.cur, text: val() } : null; alive = false; return x; };
    await start1;
    return { keep, dirty, off, busy: () => S.busy };
  }
  window.CliaPdpText = { T, panel };
})();
