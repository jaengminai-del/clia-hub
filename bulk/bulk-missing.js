/* bulk-missing.js — 하나씩 보기: LG.com 캡처에서 찾은 누락을 표시하고 PDP 에 넣기 · 수정 요청 (2026-12-24, 장혁님 요청)
   왜: 자동 체크에 아무 표시가 없어도 사람이 캡처와 견주다 빠진 것을 찾는다. PDP 에 없는 것이라 [수정 요청]의 주석(PDP 위)으로는 가리킬 수 없었다.
   LG.com 창(review-pop.js) 위의 [Mark missing in CLIA PDP] → 캡처 위에서 끌거나 섹션을 누른다 → 그 자리의 글 · 그림이 채워진 칸 + PDP 에 들어갈 자리 미리보기(↑ ↓)
     → [Add to PDP] (제작 권한) 또는 [Request changes] (수정 요청 권한). 캡처에 없는 것은 표시하는 동안 나오는 [Add a picture] 로 그림 · 글을 직접
     (2026-12-24 장혁님: 맨 아래의 작은 링크는 안 보였다 → 창 위의 버튼 세 개로 모음).
   넣은 뒤 PDP 를 다시 그리고, 승인은 사람이 다시 본 뒤에 한다. 계산은 shared/pdp-missing.js, 서버는 bulk-missing.js
   BulkMissing.create(o) → { onLg, onShot, onEsc, draw(), busy, destroy } */
(function () {
  const TX = {
    en: { mark: 'Mark missing in CLIA PDP', hint: 'Drag over what is missing, or click a section', cancel: 'Cancel', title: 'Missing in the PDP', pic: 'Picture', text: 'Text', out: 'Leave out', back: 'Put back', add: 'Add to PDP', ask: 'Request changes', note: 'Note', noteP: 'Optional', send: 'Send request', here: 'Goes here', up: 'Move up', down: 'Move down', drop: 'Paste, or choose a file', other: 'Add a picture',
      added: 'Added from LG.com', addedS: 'Added', asked: 'Change requested', rm: 'Remove', mv: 'Move', save: 'Save', moved: 'Moved', undo: 'Undo', addedTo: (n) => `Added to ${n}`, addedOne: 'Added to the PDP', skip: (n) => `Not added to ${n}`, sent: 'Request sent', undone: 'Taken out', appr: 'This product is approved. Undo the approval to add.', err: 'Couldn’t do this now', left: 'This is not in the PDP yet', retry: 'Try again', noText: 'No text was found here. Type it.', badPic: 'Use a JPG, PNG or WebP picture', close: 'Close' },
    ko: { mark: 'CLIA PDP에 빠진 곳 표시', hint: '빠진 곳을 끌거나 섹션을 누르세요', cancel: '취소', title: 'PDP에 빠짐', pic: '그림', text: '글', out: '빼기', back: '다시 넣기', add: 'PDP에 추가', ask: '수정 요청', note: '메모', noteP: '선택', send: '요청 보내기', here: '여기에 들어가요', up: '위로', down: '아래로', drop: '붙여 넣거나 파일 선택', other: '그림 추가',
      added: 'LG.com에서 추가함', addedS: '추가함', asked: '수정 요청함', rm: '삭제', mv: '이동', save: '저장', moved: '옮겼어요', undo: '되돌리기', addedTo: (n) => `${n}에 추가했어요`, addedOne: 'PDP에 추가했어요', skip: (n) => `${n}에는 넣지 않았어요`, sent: '요청을 보냈어요', undone: '뺐어요', appr: '승인한 제품이에요. 승인을 되돌리면 추가할 수 있어요.', err: '지금은 할 수 없어요', left: '아직 PDP에 반영되지 않았어요', retry: '다시 시도', noText: '여기서 글을 찾지 못했어요. 직접 적어 주세요.', badPic: 'JPG · PNG · WebP 그림만 쓸 수 있어요', close: '닫기' },
    th: { mark: 'ทำเครื่องหมายส่วนที่ขาดใน CLIA PDP', hint: 'ลากคลุมส่วนที่ขาด หรือคลิกที่ส่วนนั้น', cancel: 'ยกเลิก', title: 'ขาดใน PDP', pic: 'รูปภาพ', text: 'ข้อความ', out: 'ไม่ใส่', back: 'ใส่กลับ', add: 'เพิ่มใน PDP', ask: 'ขอแก้ไข', note: 'หมายเหตุ', noteP: 'ไม่บังคับ', send: 'ส่งคำขอ', here: 'จะอยู่ตรงนี้', up: 'เลื่อนขึ้น', down: 'เลื่อนลง', drop: 'วาง หรือเลือกไฟล์', other: 'เพิ่มรูปภาพ',
      added: 'เพิ่มจาก LG.com', addedS: 'เพิ่มแล้ว', asked: 'ขอแก้ไขแล้ว', rm: 'นำออก', mv: 'ย้าย', save: 'บันทึก', moved: 'ย้ายแล้ว', undo: 'เลิกทำ', addedTo: (n) => `เพิ่มใน ${n} แล้ว`, addedOne: 'เพิ่มใน PDP แล้ว', skip: (n) => `ไม่ได้เพิ่มใน ${n}`, sent: 'ส่งคำขอแล้ว', undone: 'นำออกแล้ว', appr: 'สินค้านี้อนุมัติแล้ว เลิกทำการอนุมัติก่อนจึงจะเพิ่มได้', err: 'ทำไม่ได้ในขณะนี้', left: 'ยังไม่อยู่ใน PDP', retry: 'ลองอีกครั้ง', noText: 'ไม่พบข้อความตรงนี้ กรุณาพิมพ์เอง', badPic: 'ใช้ได้เฉพาะรูป JPG, PNG หรือ WebP', close: 'ปิด' },
    de: { mark: 'Fehlendes in der CLIA PDP markieren', hint: 'Über das Fehlende ziehen oder einen Abschnitt anklicken', cancel: 'Abbrechen', title: 'Fehlt in der PDP', pic: 'Bild', text: 'Text', out: 'Weglassen', back: 'Wieder einfügen', add: 'Zur PDP hinzufügen', ask: 'Änderung anfragen', note: 'Notiz', noteP: 'Optional', send: 'Anfrage senden', here: 'Kommt hierhin', up: 'Nach oben', down: 'Nach unten', drop: 'Einfügen oder Datei wählen', other: 'Bild hinzufügen',
      added: 'Von LG.com ergänzt', addedS: 'Ergänzt', asked: 'Änderung angefragt', rm: 'Entfernen', mv: 'Verschieben', save: 'Speichern', moved: 'Verschoben', undo: 'Rückgängig', addedTo: (n) => `Zu ${n} hinzugefügt`, addedOne: 'Zur PDP hinzugefügt', skip: (n) => `Nicht zu ${n} hinzugefügt`, sent: 'Anfrage gesendet', undone: 'Entfernt', appr: 'Dieses Produkt ist freigegeben. Zum Ergänzen die Freigabe rückgängig machen.', err: 'Das geht gerade nicht', left: 'Noch nicht in der PDP', retry: 'Erneut versuchen', noText: 'Hier wurde kein Text gefunden. Bitte eingeben.', badPic: 'Nur JPG-, PNG- oder WebP-Bilder', close: 'Schließen' },
    ar: { mark: 'تحديد الناقص في CLIA PDP', hint: 'اسحب فوق الجزء الناقص أو انقر على قسم', cancel: 'إلغاء', title: 'ناقص في PDP', pic: 'الصورة', text: 'النص', out: 'استبعاد', back: 'إعادة', add: 'إضافة إلى PDP', ask: 'طلب تعديل', note: 'ملاحظة', noteP: 'اختياري', send: 'إرسال الطلب', here: 'سيظهر هنا', up: 'لأعلى', down: 'لأسفل', drop: 'الصق أو اختر ملفًا', other: 'إضافة صورة',
      added: 'أُضيف من LG.com', addedS: 'أُضيف', asked: 'طُلب التعديل', rm: 'إزالة', mv: 'نقل', save: 'حفظ', moved: 'نُقل', undo: 'تراجع', addedTo: (n) => `أُضيف إلى ${n}`, addedOne: 'أُضيف إلى PDP', skip: (n) => `لم يُضف إلى ${n}`, sent: 'أُرسل الطلب', undone: 'أُزيل', appr: 'هذا المنتج معتمد. تراجع عن الاعتماد للإضافة.', err: 'تعذّر ذلك الآن', left: 'ليس في PDP بعد', retry: 'أعد المحاولة', noText: 'لم يُعثر على نص هنا. اكتبه.', badPic: 'استخدم صورة JPG أو PNG أو WebP', close: 'إغلاق' },
  };
  const MAX = 8 * 1024 * 1024, WIDE = 1100;   // WIDE 보다 좁으면 칸을 LG.com 창 안에 (창이 화면을 덮는다)
  const M = () => window.CliaMissing;
  /** o: { L, esc, rtl, api, base, root(칸을 둘 곳), pop() → 창, card() → 지금 카드, unit() → 지금 제품의 행들, imgs(it), can(cap), ready() → 고칠 수 있는 작업인지, state(u) → 'approved'…, ask(note 붙은 주석) → Promise<bool>, who() → Promise<이름|null>, reload() → Promise, toast(글, 되돌리기), names(채널들), place(칸), onPanel() } */
  function create(o) {
    const T = TX[o.L] || TX.en, e = o.esc, doc = document;
    const box = doc.createElement('div'); box.className = 'ms-c'; box.id = 'dkMs'; box.hidden = true; box.setAttribute('role', 'group'); box.setAttribute('aria-label', T.title); o.root.appendChild(box);
    let fresh = '', it = null, shot = null, L = null, go = false, c = null, seen = null, sending = false, dead = false;
    const looks = new Map();   // 행 → Promise<캡처 기록>
    const look = (row) => { if (!looks.has(row)) looks.set(row, o.api(`${o.base}/missing?row=${row}`).catch(() => { looks.delete(row); return null; })); return looks.get(row); };
    const popEl = () => (o.pop() || {}).el, mk = () => popEl() && popEl().querySelector('.dk-pop-mk'), ft = () => popEl() && popEl().querySelector('.dk-pop-ft');
    const now = () => { const u = o.unit(); return u && it && (u.find((x) => x.row === it.row) || u[0]); };
    const canAdd = () => o.can('build'), canAsk = () => o.can('review.changes');
    const usable = () => { const x = now(); return !!x && !x.bundle && x.check !== 'removed' && o.ready() && (canAdd() || canAsk()); };
    const btn = (m, t, cls = '', more = '') => `<button type="button" class="clia-btn ${cls}" data-m="${m}"${more}>${e(t)}</button>`;

    // ── LG.com 창: 위의 버튼 줄 · 캡처 위 층 (아래 줄은 좁은 화면에서 칸을 둘 때만) ──
    function bar() {
      const b = mk(), f = ft(); if (!b) return;
      const on = !!it && usable();
      b.hidden = !on; f.hidden = !f.contains(box) || box.hidden;
      b.parentElement.classList.toggle('on', go);   // 표시하는 동안은 이 줄이 안내 + 그림 추가 · 취소
      b.innerHTML = go ? `<span>${e(T.hint)}</span>${btn('up', T.other)}${btn('mark', T.cancel)}` : btn('mark', T.mark, 'dark', c || (!shot && popEl().querySelector('.dk-pop-load')) ? ' disabled' : '');   // 캡처를 불러오는 동안은 아직 누르지 못하게
      if (L) L.classList.toggle('go', go);
      if (o.pop()) o.pop().hold(go || !!c);
    }
    function onLg(x) { if (!x || !it || x.row !== it.row) { stop(); shot = null; L = null; } it = x; bar(); panel(); }
    function onShot(crop, s, x) {
      it = x; shot = { ...s, crop };
      L = doc.createElement('div'); L.className = 'ms-l'; crop.appendChild(L);
      const im = crop.querySelector('img');
      const size = () => { if (!shot || shot.crop !== crop) return; if (!shot.w) { shot.w = im.naturalWidth; shot.top = 0; shot.bottom = im.naturalHeight; } marks(); bar(); };
      if (shot.w || (im.complete && im.naturalWidth)) size(); else im.addEventListener('load', size, { once: true });
      bind(L); look(x.row);
      if (c && !c.up && !c.mv) stop();   // 캡처가 바뀌었다 (맞춘 자료가 옴) — 자리가 달라질 수 있어 다시 표시하게
    }
    const H = () => Math.max(1, shot.bottom - shot.top);
    const css = (r) => `left:${r.x / shot.w * 100}%;top:${(r.y - shot.top) / H() * 100}%;width:${r.w / shot.w * 100}%;height:${r.h / H() * 100}%`;
    const asks = (x) => (x && x.check === 'changes' && x.change ? (x.change.annotations || []).filter((a) => a.lg && !a.lg.done && a.lg.w) : []);
    function marks() {   // 이미 넣은 것(초록) · 요청한 것 · 지금 표시한 것(빨강)
      if (!L || !shot || !shot.w) return;
      const x = now(), one = (r, k, t, d) => `<${d ? 'button type="button"' : 'div'} class="ms-r ${k}" style="${css(r)}"${d ? ` data-m="${d}"` : ''}><b>${e(t)}</b></${d ? 'button' : 'div'}>`;
      L.innerHTML = [...((x && x.added) || []).filter((a) => a.box && a.box.w).map((a) => one(a.box, 'ok', T.addedS, 'seen:' + a.id)), ...asks(x).map((a) => one(a.lg, 'rq', T.asked, 'ask:' + a.n)), c && c.box.w && !c.mv ? one(c.box, '', T.title) : ''].join('');
    }
    // 끌어서 네모 · 그냥 누르면 그 섹션. 글 기록이 없는 캡처는 끌기만
    let dr = null;
    function bind(l) {
      const pt = (ev) => { const r = l.getBoundingClientRect(), z = (v, m) => Math.min(m, Math.max(0, v)); return { x: z((ev.clientX - r.left) / r.width, 1) * shot.w, y: shot.top + z((ev.clientY - r.top) / r.height, 1) * H() }; };
      const tmp = (r, k) => { let t = l.querySelector('.ms-t'); if (!r) { if (t) t.remove(); return; } if (!t) { t = doc.createElement('div'); l.appendChild(t); } t.className = 'ms-r ms-t ' + k; t.style.cssText = css(r); };
      const sec = (p) => (seen && seen.lg ? M().sectionAt(seen.lg, p.x, p.y, shot.w) : null);
      l.addEventListener('pointerdown', (ev) => { if (!go || ev.button !== 0) return; ev.preventDefault(); dr = { p: pt(ev), cx: ev.clientX, cy: ev.clientY, r: null }; l.setPointerCapture(ev.pointerId); });
      l.addEventListener('pointermove', (ev) => {
        if (!go) return; const p = pt(ev);
        if (!dr) { tmp(sec(p), 'hv'); return; }
        if (!dr.r && Math.hypot(ev.clientX - dr.cx, ev.clientY - dr.cy) < 6) return;
        dr.r = { x: Math.min(p.x, dr.p.x), y: Math.min(p.y, dr.p.y), w: Math.abs(p.x - dr.p.x), h: Math.abs(p.y - dr.p.y) }; tmp(dr.r, '');
      });
      l.addEventListener('pointerup', () => { if (!dr) return; const d = dr; dr = null; const r = d.r && d.r.w > 24 && d.r.h > 12 ? d.r : sec(d.p); if (r) take(r); else tmp(null); });
      l.addEventListener('pointercancel', () => { dr = null; tmp(null); });
      l.addEventListener('pointerleave', () => { if (!dr) tmp(null); });
      l.addEventListener('click', (ev) => { const b = ev.target.closest('[data-m]'); if (b && !go) act(b.dataset.m); });
    }
    /** 캡처의 네모 → 그림 (960px 폭 캡처 그대로) */
    async function cut(r) {
      const crop = shot.crop, k = crop.getBoundingClientRect().width / shot.w, C0 = crop.getBoundingClientRect();
      const ims = [...crop.querySelectorAll('img')].map((im) => { const q = im.getBoundingClientRect(); return { im, x: (q.left - C0.left) / k, y: (q.top - C0.top) / k + shot.top, w: q.width / k, h: q.height / k }; }).filter((a) => a.y < r.y + r.h && a.y + a.h > r.y);
      await Promise.all(ims.map(({ im }) => { im.loading = 'eager'; return im.decode ? im.decode().catch(() => {}) : 0; }));
      const cv = doc.createElement('canvas'); cv.width = Math.max(1, Math.round(r.w)); cv.height = Math.max(1, Math.round(r.h));
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
      for (const a of ims) if (a.im.naturalWidth) g.drawImage(a.im, a.x - r.x, a.y - r.y, a.w, a.h);
      return cv.toDataURL('image/jpeg', 0.92);
    }
    const round = (r) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) });

    // ── 표시한 것 하나 (c) ──
    async function take(r0) {
      const r = round(r0), my = c = { box: r, text: '', head: '', src: '', data: '', use: true, at: null, bs: null };
      go = false; bar(); marks(); panel();
      const s = seen = await look(it.row); if (c !== my) return;
      if (s && s.lg) { const p = M().pick(s.lg, r); c.text = p.text; c.head = p.head; c.src = p.pic.src; if (!p.pic.src) c.cut = r; } else c.cut = r;
      if (c.cut) { try { c.data = await cut(c.cut); } catch (_) {} if (c !== my) return; }
      c.none = !c.text; c.ready = true;
      panel(); await place(my);
    }
    function other() { go = false; c = { up: true, box: { x: 0, y: 0, w: 0, h: 0 }, text: '', head: '', src: '', data: '', use: true, ready: true, at: null, bs: null }; bar(); marks(); panel(); place(c); }
    function fromAsk(n) {
      const a = asks(now()).find((x) => x.n === n); if (!a) return; const g = a.lg;
      c = { box: { x: g.x, y: g.y, w: g.w, h: g.h }, text: g.text, head: g.head, src: g.img, data: '', use: !!g.img, ready: true, at: null, bs: null, after: g.after, ann: n };
      bar(); marks(); panel(); place(c);
    }
    function startMove(id) {
      const a = ((now() || {}).added || []).find((y) => y.id === id); if (!a) return;
      c = { mv: id, box: a.box || { x: 0, y: 0, w: 0, h: 0 }, text: a.text, head: '', src: a.img || '', data: '', use: true, ready: true, at: null, bs: null };
      bar(); marks(); panel(); place(c);
    }
    function stop() { go = false; dr = null; if (c) { unslot(); c = null; } box.dataset.k = ''; if (L) marks(); bar(); panel(); }

    // ── PDP 에 들어갈 자리: 슬라이스를 찍은 같은 문서(bulk-pdp-html.js) 안에 넣을 섹션을 그대로 끼워 보인다 ──
    async function place(my) {
      const card = o.card(), B = window.BulkPdpHtml; if (!card || !B) return;
      const ok = await B.attach(card, o.imgs(now())); if (c !== my) return;
      if (!ok) { if (my.mv) { my.msg = T.err; panel(); } return; }
      if (!B.frameOf(card)) return; my.card = card; my.bs = M().blocks(B.frameOf(card).doc.html);
      const show = my.bs.filter((b) => !b.skip && !b.add).map((b) => b.n); if (!show.length) return;
      my.spots = [show[0] - 1, ...show];
      if (my.mv) { const n = my.bs.findIndex((b) => b.add === my.mv); if (n < 0) { my.msg = T.err; panel(); return; } my.at = my.from = [...my.spots].reverse().find((k) => k < n) ?? my.spots[0]; slot(true); panel(); return; }
      let at = my.after ? (my.after.first ? my.spots[0] : M().findSig(my.bs, my.after)) : -1;
      if (!my.spots.includes(at)) {
        if (my.up) at = seenSec(card, show);
        else if (seen && seen.lg) { at = M().afterOf(my.bs, seen.lg, M().posOf(my.box)); while (at >= show[0] && !my.spots.includes(at)) at--; if (!my.spots.includes(at)) at = my.spots[0]; } else at = seenSec(card, show);
      }
      my.at = at; slot(true); panel();
    }
    const secEls = (card) => { const D = window.BulkPdpHtml.frameOf(card).ifr.contentDocument; return [...D.querySelectorAll('.lg-container > section:not([data-ms])')]; };
    function seenSec(card, show) {   // 지금 카드에서 보고 있는 섹션
      const f = window.BulkPdpHtml.frameOf(card), r = f.ifr.getBoundingClientRect(), z = r.width / f.doc.vw, sc = card.querySelector('.dk-sc').getBoundingClientRect(), y = (sc.top + sc.height / 2 - r.top) / z;
      const els = secEls(card); let k = show[0]; for (const n of show) if (els[n] && els[n].getBoundingClientRect().top < y) k = n; return k;
    }
    const picOf = () => (!c.use ? '' : c.src || c.data);
    const shownPic = (u) => (M().lgPic(u) ? `${location.origin}/api/v1/img-cache?url=${encodeURIComponent(u)}` : u);
    function slot(scroll) {
      const card = c && c.card, f = card && window.BulkPdpHtml.frameOf(card); if (!f || c.at == null) return;
      const D = f.ifr.contentDocument, old = D.querySelector('[data-ms]'); if (old) old.remove();
      const els = secEls(card), t = D.createElement('div');
      if (c.mv) { const own = D.querySelector(`[data-clia-add="${c.mv}"]:not([data-ms])`); if (!own) return; own.style.display = ''; t.innerHTML = own.outerHTML; own.style.display = 'none'; }
      else {
        const like = M().likeOthers(c.bs, { img: picOf(), text: c.text });   // 실제로 들어갈 모양과 같게 (shared/pdp-missing.js insert)
        t.innerHTML = M().blockHtml({ id: 'new', y: 0, img: shownPic(picOf()), text: c.text, head: c.head, eb: like.eb, media: like.media.replace(/(\ssrc=")([^"]+)/, (_, a, u) => a + shownPic(u.replace(/&amp;/g, '&'))) });
      }
      const n = t.firstElementChild; n.setAttribute('data-ms', '1'); n.style.minHeight = '160px'; n.style.paddingTop = '90px'; n.style.boxSizing = 'border-box';
      if (c.at < c.spots[1]) els[c.spots[1]].before(n); else els[c.at].after(n);
      const im = n.querySelector('img'); if (im && !im.complete) im.addEventListener('load', () => { if (n.isConnected) frame(); }, { once: true });
      frame();
      if (scroll) { const sc = card.querySelector('.dk-sc'), r = n.getBoundingClientRect(), q = f.ifr.getBoundingClientRect(), z = q.width / f.doc.vw; sc.scrollTo({ top: Math.max(0, sc.scrollTop + q.top + r.top * z - sc.getBoundingClientRect().top - 60), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
    }
    function frame() {   // 끼운 만큼 카드를 늘리고, 그 위에 테두리 · 이름표 · ↑ ↓
      const card = c.card, B = window.BulkPdpHtml, f = B.frameOf(card); if (!f) return;
      const n = f.ifr.contentDocument.querySelector('[data-ms]'), wrap = card.querySelector('.ck-imgs'); if (!n) return; card.classList.add('ms-on');
      const r = n.getBoundingClientRect(), base = f.doc.cuts[o.imgs(now()).length] || f.doc.height; f.bottom = Math.max(base + r.height + 16, r.bottom + 16); B.fit(card);
      wrap.style.height = f.bottom * f.s + 'px';
      let ov = wrap.querySelector(':scope > .ms-ov'); if (!ov) { ov = doc.createElement('div'); ov.className = 'ms-ov'; const cm = card.querySelector('.cm'), z = cm ? parseFloat(cm.style.zoom || getComputedStyle(cm).zoom) || 1 : 1; if (z !== 1) ov.style.zoom = String(1 / z); wrap.appendChild(ov); }
      const q = B.rectIn(card, n, ov), k = c.spots.indexOf(c.at);
      ov.innerHTML = `<div class="ms-slot" style="left:${q.x * 100}%;top:${q.y * 100}%;width:${q.w * 100}%;height:${q.h * 100}%"><em>${e(T.here)}</em><span class="ms-mv"><button type="button" data-m="mu" aria-label="${e(T.up)}" title="${e(T.up)}"${k <= 0 ? ' disabled' : ''}>↑</button><button type="button" data-m="md" aria-label="${e(T.down)}" title="${e(T.down)}"${k >= c.spots.length - 1 ? ' disabled' : ''}>↓</button></span></div>`;
      ov.onclick = (ev) => { const b = ev.target.closest('[data-m]'); if (b) { ev.stopPropagation(); act(b.dataset.m); } };
    }
    function unslot() {
      const card = c && c.card; if (!card) return;
      card.classList.remove('ms-on');
      const wrap = card.querySelector('.ck-imgs'), ov = wrap && wrap.querySelector(':scope > .ms-ov'); if (ov) ov.remove(); if (wrap) wrap.style.height = '';
      window.BulkPdpHtml.detach(card);
    }
    function where() {   // 자리 → 보낼 값 + 수정 요청 핀이 설 곳 (슬라이스 · 그 안 비율)
      if (c.at == null) return { after: c.after || null, pin: {} };
      const f = window.BulkPdpHtml.frameOf(c.card), after = c.at < c.spots[1] ? { first: true } : M().sigOf(c.bs[c.at]);
      const n = f && f.ifr.contentDocument.querySelector('[data-ms]'); if (!n) return { after, pin: {} };
      const y = n.getBoundingClientRect().top, cuts = f.doc.cuts, cnt = o.imgs(now()).length, end = cuts[cnt] || f.doc.height; let k = 0; while (k < cnt - 1 && y >= cuts[k + 1]) k++;
      const at = o.posOf ? o.posOf(now(), k + 1) : k + 1; if (!at) return { after, pin: {} };   // 엑셀에서 뺀 이미지 위 (bulk-images.js)
      return { after, pin: { x: 0.5, y: Math.min(1, y / end), slice: at, sy: Math.min(1, Math.max(0, (y - cuts[k]) / Math.max(1, cuts[k + 1] - cuts[k]))) } };
    }

    // ── 칸 ──
    const editable = (x) => canAdd() && o.ready() && x.check !== 'ok' && x.check !== 'removed' && !x.fixing;
    const full = () => !!c && (!!c.text.trim() || !!picOf());
    function panel() {
      if (dead) return;
      const x = now(), bad = !c && x && x.missErr, k = box.dataset.k || '';
      const ad = !c && k.startsWith('seen:') && x && (x.added || []).find((a) => a.id === k.slice(5));
      const narrow = innerWidth < WIDE, f = ft(), home = narrow && f && it ? f : o.root;
      if (box.parentElement !== home) home.prepend(box);
      box.classList.toggle('ms-in', home === f);
      if (c && c.mv) {
        box.innerHTML = `<h3>${e(T.added)}</h3>${c.src ? `<img class="ms-pv" alt="" src="${e(shownPic(c.src))}">` : ''}<p class="ms-tx">${e(c.text)}</p>${c.msg ? `<p class="ms-er" role="alert">${e(c.msg)}</p>` : ''}<div class="ms-b">${btn('mvs', T.save, 'dark', sending || c.at == null || c.at === c.from ? ' disabled' : '')}${btn('x', T.cancel, 'ms-tx-b')}</div>`;
      } else if (c) {
        const old = box.querySelector('textarea[data-f="text"]'), keep = old && old === doc.activeElement;
        const pic = picOf(), have = c.src || c.data, st = o.state(o.unit()), appr = st === 'approved', wait = !c.ready || sending;
        box.innerHTML = `<h3>${e(T.title)}</h3><h4><span>${e(T.pic)}</span>${have ? `<button type="button" class="ms-lk" data-m="pic">${e(c.use ? T.out : T.back)}</button>` : ''}</h4>`
          + (pic ? `<img class="ms-pv" alt="" src="${e(shownPic(pic))}">` : c.up && !have ? `<label class="ms-drop"><span>${e(T.drop)}</span><input type="file" accept="image/jpeg,image/png,image/webp"></label>` : '')
          + `<h4><label for="msText">${e(T.text)}</label></h4><textarea id="msText" data-f="text" maxlength="4000" rows="5"${c.none ? ` placeholder="${e(T.noText)}"` : ''}>${e(c.text)}</textarea>`
          + (c.note != null ? `<h4><label for="msNote">${e(T.note)}</label></h4><textarea id="msNote" data-f="note" maxlength="400" rows="2" placeholder="${e(T.noteP)}">${e(c.note)}</textarea>` : '')
          + (c.msg ? `<p class="ms-er" role="alert">${e(c.msg)}</p>` : appr && canAdd() ? `<p class="ms-nt">${e(T.appr)}</p>` : '')
          + `<div class="ms-b">${c.note != null ? btn('send', T.send, 'dark') : (canAdd() ? btn('add', T.add, 'dark', appr ? ' data-no="1"' : '') : '') + (canAsk() && !c.ann ? btn('ask', T.ask, canAdd() ? '' : 'dark') : '')}${btn('x', T.cancel, 'ms-tx-b')}</div>`;
        const able = () => box.querySelectorAll('[data-m="add"],[data-m="ask"],[data-m="send"]').forEach((b) => { b.disabled = wait || !full() || !!b.dataset.no; }); able();
        box.querySelectorAll('textarea').forEach((t) => { t.oninput = () => { c[t.dataset.f] = t.value; able(); if (t.dataset.f === 'text') { clearTimeout(slot.t); slot.t = setTimeout(() => { if (c) slot(false); }, 200); } }; });
        const file = box.querySelector('input[type="file"]'); if (file) file.onchange = () => pick(file.files[0]);
        if (keep) box.querySelector('textarea[data-f="text"]').focus({ preventScroll: true });
      } else if (bad) {
        const l = (x.added || []).filter((a) => !a.regions);
        box.innerHTML = `<h3>${e(T.left)}</h3>${l.map((a) => `<p class="ms-tx">${e(a.text)}</p>`).join('')}<div class="ms-b">${canAdd() ? btn('retry', T.retry, 'dark') + (l[0] ? btn('undo:' + l[0].id, T.undo) : '') : ''}</div>`;
      } else if (ad) {
        box.innerHTML = `<h3>${e(T.added)}</h3>${ad.img ? `<img class="ms-pv" alt="" src="${e(shownPic(ad.img))}">` : ''}<p class="ms-tx">${e(ad.text)}</p>${ad.by ? `<p class="ms-nt">${e([ad.by, ad.org].filter(Boolean).join(' · '))}</p>` : ''}<div class="ms-b">${editable(x) ? btn('mv:' + ad.id, T.mv) + btn('undo:' + ad.id, T.rm) : ''}${btn('x', T.close)}</div>`;
      } else box.innerHTML = '';
      box.hidden = !box.innerHTML;
      if (home === f && f) f.hidden = box.hidden;
      if (!box.hidden && home !== f) o.place(box);
      o.onPanel(!box.hidden && home !== f);
    }
    box.addEventListener('click', (ev) => { const b = ev.target.closest('[data-m]'); if (b && !b.disabled) act(b.dataset.m); });
    /** 붙여 넣은 · 고른 그림. 너무 크거나 다른 형식이면 줄여서 JPG 로 */
    async function pick(f) {
      const my = c; if (!my || !f) return;
      try {
        const im = await createImageBitmap(f), ok = /^image\/(jpeg|png|webp)$/.test(f.type) && f.size < MAX && im.width <= 2400;
        let d;
        if (ok) d = await new Promise((yes, no) => { const r = new FileReader(); r.onload = () => yes(r.result); r.onerror = no; r.readAsDataURL(f); });
        else { const k = Math.min(1, 2000 / im.width), cv = doc.createElement('canvas'); cv.width = Math.round(im.width * k); cv.height = Math.round(im.height * k); const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(im, 0, 0, cv.width, cv.height); d = cv.toDataURL('image/jpeg', 0.9); }
        if (c !== my) return; Object.assign(c, { data: d, src: '', use: true, msg: '' });
      } catch (_) { if (c !== my) return; c.msg = T.badPic; }
      panel(); slot(false);
    }
    const onPaste = (ev) => { if (!c || !c.up) return; const f = [...(ev.clipboardData ? ev.clipboardData.files : [])].find((x) => /^image\//.test(x.type)); if (f) { ev.preventDefault(); pick(f); } };
    const onKey = (ev) => { if (ev.key === 'Escape' && (go || c || box.dataset.k) && !(o.pop() && o.pop().kind)) { ev.preventDefault(); ev.stopPropagation(); stop(); } };
    const onSize = () => panel();
    doc.addEventListener('paste', onPaste); doc.addEventListener('keydown', onKey, true); addEventListener('resize', onSize);

    // ── 누른 것 ──
    async function imgUrl() {   // 그림이 lg.com 원본이 아니면 먼저 올린다
      if (!c.use) return ''; if (c.src) return c.src; if (!c.data) return '';
      return (await o.api(`${o.base}/missing/image`, { data: c.data })).src;
    }
    const fail = (x) => { sending = false; if (x && /^share_/.test(x.code || '')) { o.reload(); return; } if (c) { c.msg = x && x.code === 'approved' ? T.appr : T.err; panel(); } else o.toast(T.err); };
    async function post(b) { const by = await o.who(); if (by == null) return null; return o.api(`${o.base}/missing`, { row: it ? it.row : o.unit()[0].row, by, ...b }); }
    async function act(m) {
      if (sending) return;
      if (m === 'mark' && !go && !shot) m = 'up';   // 캡처가 없으면 표시할 곳이 없다 → 바로 그림 · 글 칸
      if (m === 'mark') { const on = !go; stop(); go = on; bar(); marks(); if (on) { seen = null; const r = it.row; look(r).then((s) => { if (it && it.row === r) seen = s; }); } return; }
      if (m === 'x') { stop(); return; }
      if (m === 'up') { stop(); other(); return; }
      if (m.startsWith('seen:')) { stop(); box.dataset.k = m; panel(); return; }
      if (m.startsWith('ask:')) { if (canAdd()) { stop(); seen = await look(it.row); fromAsk(+m.slice(4)); } return; }
      if (m === 'pic') { c.use = !c.use; panel(); slot(false); return; }
      if (m === 'mu' || m === 'md') { const k = c.spots.indexOf(c.at) + (m === 'mu' ? -1 : 1); if (k < 0 || k >= c.spots.length) return; c.at = c.spots[k]; slot(true); if (c.mv) panel(); return; }
      if (m.startsWith('mv:')) { stop(); startMove(m.slice(3)); return; }
      if (m === 'mvs') {
        const my = c, id = c.mv, after = where().after; sending = true; c.msg = ''; panel();
        try { const q = await post({ move: id, after }); sending = false; if (!q) { panel(); return; } if (c === my) stop(); fresh = id; await o.reload(); o.toast(T.moved); } catch (x) { fail(x); }
        return;
      }
      if (m === 'ask') { c.note = ''; panel(); box.querySelector('[data-f="note"]').focus({ preventScroll: true }); return; }
      if (m === 'add' || m === 'send') {
        const my = c, w = where(); if (!full()) return; sending = true; c.msg = ''; panel();
        try {
          const img = await imgUrl(), p = { box: c.box, text: c.text.trim(), head: c.head, img, after: w.after };
          if (m === 'send') {
            const l1 = p.text.split('\n')[0].slice(0, 80);
            const ok = await o.ask({ ...w.pin, w: 0, h: 0, comment: [[T.title, l1].filter(Boolean).join(': '), my.note.trim()].filter(Boolean).join(' — ').slice(0, 500), lg: { key: (shot && shot.key) || '', ...my.box, text: p.text, head: p.head, img, after: w.after } });
            sending = false; if (c !== my) return; if (!ok) { panel(); return; } stop(); o.toast(T.sent); return;
          }
          const r = await post({ add: { ...p, ...(my.ann ? { ann: my.ann } : {}) } }); sending = false; if (!r) { panel(); return; }
          if (c === my) stop();
          const row = it ? it.row : 0; fresh = r.id;
          await o.reload();
          o.toast([r.channels ? T.addedTo(o.names(r.channels)) : T.addedOne, r.skipped && r.skipped.length ? T.skip(o.names(r.skipped.map((s) => s.channel))) : ''].filter(Boolean).join(' · '), () => undo(row, r.id));
        } catch (x) { fail(x); }
        return;
      }
      if (m === 'retry') { sending = true; try { await post({ retry: true }); sending = false; await o.reload(); } catch (x) { fail(x); } return; }
      if (m.startsWith('undo:')) { const x = now(); await undo(x ? x.row : 0, m.slice(5)); }
    }
    async function undo(row, id) {
      if (!row) return; sending = true;
      try { const by = await o.who(); if (by == null) { sending = false; return; } await o.api(`${o.base}/missing`, { row, by, undo: id }); sending = false; box.dataset.k = ''; await o.reload(); o.toast(T.undone); } catch (x) { fail(x); }
    }
    /** 막 넣은 것이 그려지면 그 자리로 — 위 그림이 다 와야 자리가 맞는다. 카드가 첫 문제로 내려가는 것(bulk-check.js seek, 560ms) 뒤에 */
    function toFresh() {
      const id = fresh, card = o.card(), d = id && card && card.querySelector(`.ms-ad[data-id="${id}"]`); if (!d) return;   // fresh 는 정말 옮긴 뒤에 지운다 — 그 사이 카드가 또 새로 그려질 수 있다
      const ims = [...card.querySelectorAll('.ck-imgs img')], upto = ims.slice(0, [...card.querySelectorAll('.ck-imgs > .dk-si')].indexOf(d.parentElement) + 1);
      upto.forEach((im) => { im.loading = 'eager'; });
      Promise.all(upto.map((im) => (im.complete ? 0 : new Promise((r) => { im.addEventListener('load', r, { once: true }); im.addEventListener('error', r, { once: true }); })))).then(() => setTimeout(() => {
        const sc = card.querySelector('.dk-sc'); if (fresh !== id || !d.isConnected || card !== o.card()) return;
        fresh = ''; if (!c) sc.scrollTop += d.getBoundingClientRect().top - sc.getBoundingClientRect().top - 60;
      }, 650));
    }
    /** 넣은 것의 자리를 PDP 그림 위에 (초록 테두리) */
    function show(card, x) {
      if (!card) return; card.querySelectorAll('.ms-ad').forEach((y) => y.remove());
      const sis = card.querySelectorAll('.ck-imgs > .dk-si'), cm = card.querySelector('.cm'), z = cm ? parseFloat(cm.style.zoom || getComputedStyle(cm).zoom) || 1 : 1;
      for (const a of x.added || []) (a.regions || []).forEach((r, k) => {
        const s = sis[r.slice - 1]; if (!s) return; const d = doc.createElement('div'); d.className = 'ms-ad'; d.style.cssText = `left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%`;
        d.innerHTML = k ? '' : `<b style="zoom:${1 / z}">${e(T.added)}</b>`; d.setAttribute('role', 'group'); d.setAttribute('aria-label', T.added);
        // 옮기기 · 빼기는 늘 보이게 (2026-12-24 장혁님: 테두리를 눌러야 나와서 되돌릴 수 없는 줄 알았다)
        if (!k && editable(x)) d.innerHTML += `<span class="ms-ed" style="zoom:${1 / z}">${btn('mv:' + a.id, T.mv)}${btn('undo:' + a.id, T.rm)}</span>`;
        d.onclick = (ev) => { ev.stopPropagation(); if (c || go || sending) return; const b = ev.target.closest('[data-m]'); if (b) { it = it || x; act(b.dataset.m); return; } it = it || x; box.dataset.k = 'seen:' + a.id; panel(); }; s.appendChild(d);
        d.dataset.id = a.id;
      });
    }
    return {
      onLg, onShot, show,
      onEsc: () => { if (!go && !c && !box.dataset.k) return false; stop(); return true; },
      /** 목록이 새로 왔거나 제품이 바뀌었을 때 */
      draw(u) {
        const x = u[0];
        if (!it || it.row !== x.row) { if (it) { stop(); shot = null; } it = x; box.dataset.k = ''; }
        if (c && c.card && c.card !== o.card()) { c.card = null; c.at = null; place(c); }   // 카드가 새로 그려졌다
        marks(); bar(); panel(); toFresh();
      },
      stop, get active() { return go || !!c; },
      destroy() { dead = true; if (c) unslot(); c = null; doc.removeEventListener('paste', onPaste); doc.removeEventListener('keydown', onKey, true); removeEventListener('resize', onSize); box.remove(); },
      click(ev) { const b = ev.target.closest('.dk-pop-mk [data-m]'); if (b) act(b.dataset.m); },
    };
  }
  window.BulkMissing = { create, TX };
})();
