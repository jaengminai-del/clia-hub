/* LG 갤러리 제안 (2026-12-24) — 「경쟁사 콘텐츠」 안의 두 번째 보기 (?view=lg · 나라별 상세 &g=<k> · 크게 보기 &p=<번호>).
   index.html 의 스크립트 뒤에 읽는다: L · TT · $ · esc · fill · N · getJ 를 같이 쓴다. 모양은 gallery.css.
   내용(나라 · 질문 · 카드 글 · 숫자)은 모두 GET /api/v1/admin/competitors/proposals 에서 온다 — 여기에는 화면 이름만 둔다 (공개 레포). */
(() => {
  const TXG = {
    en: { data: 'Competitor data', view: 'LG gallery proposals', allA: 'All regions', allP: 'All products', q: 'Question to answer', none: 'No proposals', prev: 'Previous photos', next: 'Next photos', scroll: '{t} gallery, scrolls sideways',
      back: 'All proposals', zip: 'Download {n} photos', asks: 'What customers ask', cnt: '{n}', of: '{n} of {m}', ans: 'Answered by {n}', part: 'Partly answered by {n}', no: 'No photo answers this', now: 'Current LG gallery', nowS: '{s}, captured {d}, {n} photos in total', noNow: 'No product captured',
      refs: 'How competitors answer', refsS: 'Same country, same product', gal: 'Proposed gallery 1–{n}', galS: 'Select a photo to enlarge it. Customer effects are expectations, not confirmed by sales results.', feat: 'Feature area below the gallery', chk: 'Check before publishing', src: 'Market data 2026',
      mQ: 'Questions answered', mE: 'Customer effect', mR: 'Role in the gallery', mC: 'Competitor example', dl: 'Download this photo', p: 'Previous', n: 'Next' },
    ko: { data: '경쟁사 자료', view: 'LG 갤러리 제안', allA: '전체 지역', allP: '전체 제품', q: '답해야 할 고객 질문', none: '해당하는 제안 없음', prev: '앞 사진 보기', next: '뒤 사진 보기', scroll: '{t} 갤러리, 옆으로 스크롤',
      back: '전체 목록', zip: '{n}장 내려받기', asks: '고객이 묻는 것', cnt: '{n}건', of: '{n} / {m}건', ans: '{n}번이 답함', part: '{n}번이 일부 답함', no: '답하는 사진 없음', now: '지금 LG 갤러리', nowS: '{s}, {d} 수집, 모두 {n}장', noNow: '수집한 상품 없음',
      refs: '경쟁사는 이렇게 답함', refsS: '같은 나라, 같은 제품에서 고름', gal: '제안하는 갤러리 1~{n}번', galS: '사진을 누르면 크게 보임. 고객 효과는 예상이며 판매 결과로 확인한 것은 아님', feat: '갤러리 아래 Feature 영역', chk: '내보내기 전에 확인할 것', src: '2026년 시장 자료',
      mQ: '답하는 질문', mE: '고객 효과', mR: '갤러리에서 맡은 역할', mC: '경쟁사 사례', dl: '이 사진 내려받기', p: '이전', n: '다음' },
    th: { data: 'ข้อมูลคู่แข่ง', view: 'ข้อเสนอแกลเลอรี LG', allA: 'ทุกภูมิภาค', allP: 'ทุกสินค้า', q: 'คำถามที่ต้องตอบ', none: 'ไม่มีข้อเสนอ', prev: 'ดูรูปก่อนหน้า', next: 'ดูรูปถัดไป', scroll: 'แกลเลอรี {t} เลื่อนด้านข้าง',
      back: 'ข้อเสนอทั้งหมด', zip: 'ดาวน์โหลด {n} รูป', asks: 'สิ่งที่ลูกค้าถาม', cnt: '{n}', of: '{n} จาก {m}', ans: 'ตอบโดยรูปที่ {n}', part: 'ตอบบางส่วนโดยรูปที่ {n}', no: 'ไม่มีรูปที่ตอบ', now: 'แกลเลอรี LG ปัจจุบัน', nowS: '{s} เก็บ {d} ทั้งหมด {n} รูป', noNow: 'ไม่มีสินค้าที่เก็บไว้',
      refs: 'คู่แข่งตอบอย่างไร', refsS: 'ประเทศและสินค้าเดียวกัน', gal: 'แกลเลอรีที่เสนอ 1–{n}', galS: 'เลือกรูปเพื่อขยาย ผลต่อลูกค้าเป็นการคาดการณ์ ยังไม่ได้ยืนยันด้วยยอดขาย', feat: 'ส่วน Feature ใต้แกลเลอรี', chk: 'ตรวจสอบก่อนเผยแพร่', src: 'ข้อมูลตลาดปี 2026',
      mQ: 'คำถามที่ตอบ', mE: 'ผลต่อลูกค้า', mR: 'บทบาทในแกลเลอรี', mC: 'ตัวอย่างคู่แข่ง', dl: 'ดาวน์โหลดรูปนี้', p: 'ก่อนหน้า', n: 'ถัดไป' },
    de: { data: 'Wettbewerber-Daten', view: 'LG-Galerievorschläge', allA: 'Alle Regionen', allP: 'Alle Produkte', q: 'Zu beantwortende Frage', none: 'Keine Vorschläge', prev: 'Vorherige Bilder', next: 'Nächste Bilder', scroll: 'Galerie {t}, seitlich scrollbar',
      back: 'Alle Vorschläge', zip: '{n} Bilder herunterladen', asks: 'Was Kunden fragen', cnt: '{n}', of: '{n} von {m}', ans: 'Beantwortet durch {n}', part: 'Teilweise beantwortet durch {n}', no: 'Kein Bild beantwortet das', now: 'Aktuelle LG-Galerie', nowS: '{s}, erfasst {d}, insgesamt {n} Bilder', noNow: 'Kein Produkt erfasst',
      refs: 'So antworten Wettbewerber', refsS: 'Gleiches Land, gleiches Produkt', gal: 'Vorgeschlagene Galerie 1–{n}', galS: 'Bild auswählen, um es zu vergrößern. Kundeneffekte sind Erwartungen und nicht durch Verkaufszahlen bestätigt.', feat: 'Feature-Bereich unter der Galerie', chk: 'Vor der Veröffentlichung prüfen', src: 'Marktdaten 2026',
      mQ: 'Beantwortete Fragen', mE: 'Kundeneffekt', mR: 'Rolle in der Galerie', mC: 'Wettbewerber-Beispiel', dl: 'Dieses Bild herunterladen', p: 'Zurück', n: 'Weiter' },
    ar: { data: 'بيانات المنافسين', view: 'مقترحات معرض LG', allA: 'كل المناطق', allP: 'كل المنتجات', q: 'السؤال المطلوب الإجابة عنه', none: 'لا توجد مقترحات', prev: 'الصور السابقة', next: 'الصور التالية', scroll: 'معرض {t}، يُمرَّر جانبيًا',
      back: 'كل المقترحات', zip: 'تنزيل {n} صورة', asks: 'ما يسأل عنه العملاء', cnt: '{n}', of: '{n} من {m}', ans: 'تجيب عنه الصورة {n}', part: 'تجيب عنه جزئيًا الصورة {n}', no: 'لا توجد صورة تجيب عن هذا', now: 'معرض LG الحالي', nowS: '{s}، جُمعت {d}، المجموع {n} صورة', noNow: 'لا يوجد منتج مجموع',
      refs: 'كيف يجيب المنافسون', refsS: 'نفس البلد ونفس المنتج', gal: 'المعرض المقترح 1–{n}', galS: 'اختر صورة لتكبيرها. التأثير على العملاء متوقع ولم تؤكده نتائج المبيعات.', feat: 'قسم Feature أسفل المعرض', chk: 'للتحقق قبل النشر', src: 'بيانات السوق 2026',
      mQ: 'الأسئلة المُجاب عنها', mE: 'التأثير على العميل', mR: 'الدور في المعرض', mC: 'مثال من منافس', dl: 'تنزيل هذه الصورة', p: 'السابق', n: 'التالي' },
  };
  const G = TXG[L] || TXG.en, main = document.querySelector('main.cp-page'), box = $('gp'), API = '/api/v1/admin/competitors/';
  let P = null, cur = null, ci = 0, back = null;
  const F = { a: '', p: '' };
  const src = (x, size) => API + 'items/' + encodeURIComponent(x.id) + '/images/' + encodeURIComponent(x.name) + '?size=' + size + '&v=' + encodeURIComponent(P.updated || '');
  const pic = (x, size, cls, alt) => '<img' + (cls ? ' class="' + cls + '"' : '') + ' loading="lazy" decoding="async" src="' + esc(src(x, size)) + '" alt="' + esc(alt || '') + '">';
  const t = (s, c, tag = 'span') => '<' + tag + (c ? ' class="' + c + '"' : '') + ' dir="auto">' + esc(s) + '</' + tag + '>';
  const val = (d, q) => (d.unit ? N(q.n) + esc(d.unit) : esc(fill(G.cnt, { n: N(q.n) })));
  const state = () => new URLSearchParams(location.search);
  /** 주소를 바꾸고 다시 그린다. 뒤로 가기로 목록 · 상세 · 크게 보기가 차례로 닫힌다 */
  function go(o, replace) {
    const s = state();
    for (const [k, v] of Object.entries(o)) v ? s.set(k, v) : s.delete(k);
    history[replace ? 'replaceState' : 'pushState'](null, '', location.pathname + '?' + s);
    route();
  }
  const chips = (k, xs, all) => ['', ...xs].map((x) => '<button type="button" class="cp-chip' + (F[k] === x ? ' on' : '') + '" data-gf="' + k + '" data-x="' + esc(x) + '" aria-pressed="' + (F[k] === x) + '">' + esc(x || all) + '</button>').join('');
  function row(d) {
    const q = d.questions.find((x) => x.by.length) || d.questions[0];
    return '<button type="button" class="gp-row" data-gg="' + esc(d.k) + '"><span class="gp-n">' + t(d.country + ' ' + d.product, '', 'b') + t(d.summary) + '</span><span class="gp-k">'
      + (q ? '<b>' + (d.unit ? val(d, q) : N(q.n) + (d.base ? ' <small>/ ' + esc(fill(G.cnt, { n: N(d.base) })) + '</small>' : '')) + '</b>' + esc(q.t) + (d.qextra ? ' ' + esc(d.qextra) : '') : '') + '</span>'
      + d.cards.map((c) => '<span class="gp-t">' + pic(c, 'thumb', 'gp-im') + t(c.t) + '</span>').join('') + '</button>';
  }
  function list() {
    const uniq = (f) => [...new Set(P.items.map(f).filter(Boolean))], xs = P.items.filter((d) => (!F.a || d.area === F.a) && (!F.p || d.type === F.p));
    const cmp = F.p && !F.a && (P.compare || {})[F.p];
    box.innerHTML = '<div class="gp-f">' + chips('a', uniq((d) => d.area), G.allA) + '<hr>' + chips('p', uniq((d) => d.type), G.allP) + '</div>' + (cmp ? t(cmp, 'gp-cmp', 'div') : '')
      + (Object.entries(P.groups || {}).map(([k, g]) => {
        const ys = xs.filter((d) => d.g === k); if (!ys.length) return '';
        const n = Math.max(g.heads.length, ...ys.map((d) => d.cards.length));
        return '<div class="gp-bx"><div class="gp-mv"><button type="button" data-mv="-1" aria-label="' + esc(g.t + ' ' + G.prev) + '">‹</button><button type="button" data-mv="1" aria-label="' + esc(g.t + ' ' + G.next) + '">›</button></div>'
          + '<div class="gp-sc" tabindex="0" role="region" aria-label="' + esc(fill(G.scroll, { t: g.t })) + '" style="--n:' + n + '"><div class="gp-row gp-hd"><span>' + t(g.t, '', 'b') + esc(g.s) + '</span><span>' + esc(G.q) + '</span>'
          + Array.from({ length: n }, (_, i) => '<span><b>' + N(i + 1) + '</b>' + esc(g.heads[i] || '') + '</span>').join('') + '</div>' + ys.map(row).join('') + '</div></div>';
      }).join('') || '<div class="empty cp-empty">' + esc(G.none) + '</div>');
    syncAll();
  }
  const refBox = (r) => '<div class="gp-ref">' + pic(r, 'thumb', '', r.label) + t(r.brand, '', 'b') + t(r.label) + '</div>';
  function detail(d) {
    const g = P.groups[d.g] || {}, w = d.now || {};
    box.innerHTML = '<div class="wtabs" role="tablist">' + P.items.map((x) => '<button class="tab' + (x === d ? ' on' : '') + '" type="button" role="tab" aria-selected="' + (x === d) + '" data-gg="' + esc(x.k) + '">' + esc(x.country + ' ' + x.product) + '</button>').join('') + '</div>'
      + '<div class="gp-top"><div>' + t(d.country + ' ' + d.product, '', 'h3') + t(d.summary, '', 'p') + '</div><button type="button" class="clia-btn" data-gg="">' + esc(G.back) + '</button><a class="clia-btn primary" href="' + API + 'proposals/' + encodeURIComponent(d.k) + '/zip" download>' + esc(fill(G.zip, { n: N(d.cards.length + (d.feature ? 1 : 0)) })) + '</a></div>'
      + '<div class="gp-why"><div><h4>' + esc(G.asks) + '</h4>' + t(d.qnote, 'gp-s', 'p')
      + d.questions.map((q) => '<div class="gp-q' + (q.by.length || q.alt ? '' : ' no') + '"><span dir="auto">' + esc(q.t) + ' <b>' + val(d, q) + '</b></span>'
        + (q.by.length ? '<button type="button" class="gp-a" data-gc="' + q.by[0] + '">' + esc(fill(q.part ? G.part : G.ans, { n: [...q.by].sort((a, b) => a - b).join('·') })) + '</button>' : '<em>' + esc(q.alt || G.no) + '</em>')
        + '<u><i style="width:' + Math.min(100, q.n / (d.base || 100) * 100).toFixed(1) + '%"></i></u></div>').join('')
      + '</div><div><h4>' + esc(G.now) + '</h4>' + t(w.text, 'gp-s', 'p')
      + ((w.images || []).length ? '<div class="gp-now">' + w.images.slice(0, 10).map((x) => pic(x, 'thumb', '', x.label)).join('') + '</div>' + t(fill(G.nowS, { s: w.src, d: w.date, n: N(w.total || w.images.length) }), 'gp-s gp-nows', 'p') : '<div class="gp-none">' + esc(G.noNow) + '</div>')
      + '</div><div><h4>' + esc(G.refs) + '</h4><p class="gp-s">' + esc(G.refsS) + '</p><div class="gp-refs">' + d.refs.map(refBox).join('') + '</div></div></div>'
      + '<div class="gp-sec"><h4>' + esc(fill(G.gal, { n: N(d.cards.length) })) + '</h4><p class="gp-s">' + (g.note ? t(g.note) + ' ' : '') + esc(G.galS) + '</p><div class="gp-g' + (d.cards.length > 8 ? ' s5' : '') + '">'
      + d.cards.map((c, i) => '<button type="button" class="gp-c" data-gc="' + (i + 1) + '">' + pic(c, d.cards.length > 8 ? 'thumb' : 'full', 'gp-im') + '<span class="gp-cap"><i>' + N(i + 1) + '</i>' + t(c.t, '', 'strong') + '<em>' + esc(c.label || c.role) + '</em>' + t(c.effect) + '</span></button>').join('') + '</div></div>'
      + (d.feature ? '<div class="gp-sec"><h4>' + esc(G.feat) + '</h4>' + t(d.feature.note, 'gp-s', 'p') + '<div class="gp-ft">' + pic(d.feature, 'full', 'gp-im', d.feature.t) + '<div>' + t(d.feature.t, '', 'strong') + t(d.feature.effect) + '</div></div></div>' : '')
      + '<div class="gp-sec gp-2"><div><h4>' + esc(G.chk) + '</h4><ul class="gp-li">' + d.checks.map((x) => t(x, '', 'li')).join('') + '</ul></div><div><h4>' + esc(G.src) + '</h4><ul class="gp-li">'
      + d.sources.map((x) => '<li>' + t(x.t) + (/^https?:\/\//i.test(x.url || '') ? '<a href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer">' + esc(x.s) + '</a>' : '<small>' + esc(x.s) + '</small>') + '</li>').join('') + '</ul></div></div>';
  }
  function open(i) {
    ci = i; const d = cur, c = d.cards[i], q = d.questions.filter((x) => x.by.includes(i + 1)), r = d.refs.filter((x) => x.n === i + 1), sec = (h, b) => (b ? '<div><h4>' + esc(h) + '</h4>' + b + '</div>' : '');
    const role = (P.roles || {})[c.role] || c.role;
    if ($('gpBg').hidden) back = document.activeElement && document.activeElement.closest('[data-gc]');
    $('gpM').innerHTML = '<div class="cp-imd-hd"><span class="sp"><b id="gpMT" dir="auto">' + N(i + 1) + '. ' + esc(c.t) + '</b>' + t(d.country + ' ' + d.product, 'cp-in-m') + '</span><span class="cp-imd-nav"><button type="button" class="clia-btn" data-gs="-1" aria-label="' + esc(G.p) + '"' + (i ? '' : ' disabled') + '>‹</button><span class="cp-imd-n">' + N(i + 1) + ' / ' + N(d.cards.length)
      + '</span><button type="button" class="clia-btn" data-gs="1" aria-label="' + esc(G.n) + '"' + (i < d.cards.length - 1 ? '' : ' disabled') + '>›</button></span><button type="button" class="clia-btn" data-gx>' + esc(TT.close) + '</button></div>'
      + '<div class="gp-mb"><div class="gp-mi">' + pic(c, 'full', 'gp-im', c.alt || c.t) + '</div><div class="gp-mt">' + sec(G.mQ, q.map((x) => '<p dir="auto">' + esc(x.t) + ' ' + (d.unit ? val(d, x) : esc(fill(G.of, { n: N(x.n), m: N(d.base || 0) }))) + '</p>').join('')) + sec(G.mE, c.effect && t(c.effect, '', 'p'))
      + sec(G.mR, role && t(role, '', 'p') + (c.tag ? t(c.tag, '', 'p') : '')) + sec('Alt Text', c.alt && t(c.alt, '', 'p')) + sec(G.mC, r.map(refBox).join(''))
      + '<a class="clia-btn" href="' + esc(src(c, 'full')) + '" download="' + esc(d.k + '-' + c.name) + '.jpg">' + esc(G.dl) + '</a></div></div>';
    const was = $('gpBg').hidden;
    $('gpBg').hidden = false; document.body.classList.add('cp-noscroll');
    if (was) $('gpM').querySelector('[data-gx]').focus();
  }
  function shut() {
    if ($('gpBg').hidden) return;
    $('gpBg').hidden = true; $('gpM').innerHTML = ''; document.body.classList.remove('cp-noscroll');
    const e = document.contains(back) ? back : document.querySelector('.gp-c[data-gc="' + (ci + 1) + '"]'); if (e) e.focus();
  }
  // 옆으로 스크롤: 끝에 닿은 쪽 단추는 끄고, 넘칠 것이 없으면 단추를 숨긴다. 아랍어는 scrollLeft 가 음수
  function sync(x) {
    const s = x.querySelector('.gp-sc'), m = x.querySelector('.gp-mv'), r = s.scrollWidth - s.clientWidth, at = Math.abs(s.scrollLeft);
    m.hidden = r < 4; s.classList.toggle('moved', at > 2); m.children[0].disabled = at < 3; m.children[1].disabled = at > r - 3;
  }
  const syncAll = () => box.querySelectorAll('.gp-bx').forEach(sync);
  let shown = null;
  async function route() {
    const s = state(), on = s.get('view') === 'lg';
    main.classList.toggle('gp-on', on);
    $('vseg').innerHTML = [['', G.data], ['lg', G.view]].map(([k, x]) => '<button type="button" data-gv="' + k + '" class="' + ((k === 'lg') === on ? 'on' : '') + '" aria-pressed="' + ((k === 'lg') === on) + '">' + esc(x) + '</button>').join('');
    if (!on) { shut(); shown = null; return; }
    if (!P) {
      box.innerHTML = '<div class="empty cp-empty" aria-busy="true">…</div>';
      try { P = await getJ(API + 'proposals'); } catch (e) { box.innerHTML = '<div class="empty cp-empty">' + esc(TT[e.code] || TT.fail) + '</div>'; return; }
      if (state().get('view') !== 'lg') return;
    }
    cur = P.items.find((d) => d.k === state().get('g')) || null;
    const key = cur ? cur.k : 'list', n = +state().get('p');
    if (shown !== key) { shut(); cur ? detail(cur) : list(); if (shown !== null) scrollTo(0, 0); shown = key; }
    if (cur && Number.isInteger(n) && n >= 1 && n <= cur.cards.length) open(n - 1); else shut();
  }
  document.addEventListener('click', (e) => {
    if (e.target === $('gpBg')) return go({ p: '' }, true);
    const x = e.target.closest('[data-gv],[data-gg],[data-gf],[data-gc],[data-gs],[data-gx],[data-mv]'); if (!x) return;
    const s = x.dataset;
    if ('gv' in s) go({ view: s.gv, g: '', p: '' });
    else if ('gg' in s) go({ g: s.gg, p: '' });
    else if ('gf' in s) { F[s.gf] = s.x; list(); const b = box.querySelector('[data-gf="' + s.gf + '"].on'); if (b) b.focus(); }
    else if ('gc' in s) go({ p: s.gc }, true);
    else if ('gs' in s) step(+s.gs);
    else if ('gx' in s) go({ p: '' }, true);
    else if ('mv' in s) { const c = x.closest('.gp-bx').querySelector('.gp-sc'); c.scrollBy({ left: s.mv * (L === 'ar' ? -1 : 1) * Math.max(200, c.clientWidth - 430), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  });
  function step(d) { const j = ci + d; if (j < 0 || j >= cur.cards.length) return; go({ p: String(j + 1) }, true); const b = $('gpM').querySelector('[data-gs="' + d + '"]'); (b && !b.disabled ? b : $('gpM').querySelector('[data-gx]')).focus(); }
  document.addEventListener('keydown', (e) => {
    if ($('gpBg').hidden) return;
    if (e.key === 'Escape') return go({ p: '' }, true);
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); return step((e.key === 'ArrowRight') !== (L === 'ar') ? 1 : -1); }
    if (e.key !== 'Tab') return;
    const f = [...$('gpM').querySelectorAll('button:not([disabled]),a[href]')], a = f[0], z = f[f.length - 1];   // 창 안에서만 Tab 이 돈다
    if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
  });
  document.addEventListener('scroll', (e) => { const x = e.target.closest && e.target.closest('.gp-bx'); if (x) sync(x); }, true);
  addEventListener('resize', syncAll);
  addEventListener('popstate', route);
  route();
})();
