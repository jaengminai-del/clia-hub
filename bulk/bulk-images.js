/* bulk-images.js — 하나씩 보기: Shopee 에 넣을 이미지 고르기 (2026-12-24, 장혁님 요청)
   왜: Shopee 는 앞 12장만 들어가 뒤가 잘린다. 위의 이미지를 누르면 빠지고, 잘렸던 다음 이미지가 그 자리에 들어온다.
   BulkImages.all(it) → 그려 둔 이미지 전부 [{ n, src }] (차례를 모르면 []) · BulkImages.open(o) → 창. 서버는 bulk-images.js
   창 크기는 무엇을 골라도 같다: 표시 줄 · 알림 두 줄의 자리를 처음부터 비워 둔다 */
(function () {
  const TX = {
    en: { btn: 'Choose images', title: 'Choose images for Shopee', sub: 'Checked images go into Excel. Uncheck one and the next image is checked in its place.', count: (n, m) => `${n} of ${m} images in Excel`, cancel: 'Cancel', save: 'Save', saving: 'Saving…', out: 'Taken out', over: 'Not in Excel', now: 'Now in Excel',
      next: (n) => `This part continues in image\u00a0${n}`, prev: (n) => `This part starts in image\u00a0${n}`, both: (a, b) => `Part of images ${a} and ${b}`, back: 'Undone. The earlier images are back.', saved: 'Images saved. Review this product again.', err: 'Could not save. Try again.', changed: 'The images changed. Close this window and open it again.', busy: 'This product is being prepared. Try again soon.', head: 'Images chosen for Shopee', took: (a) => `Taken out: image ${a.join(', ')}`, img: (n) => `Image ${n}` },
    ko: { btn: '이미지 고르기', title: 'Shopee에 넣을 이미지 고르기', sub: '체크된 이미지가 Excel에 들어가요. 하나를 빼면 다음 이미지가 대신 체크돼요.', count: (n, m) => `Excel에 ${m}장 중 ${n}장`, cancel: '취소', save: '저장', saving: '저장 중…', out: '뺌', over: 'Excel에 없음', now: '새로 들어감',
      next: (n) => `이 부분은 ${n}번 이미지로 이어져요`, prev: (n) => `이 부분은 ${n}번 이미지에서 시작해요`, both: (a, b) => `${a}번 · ${b}번 이미지와 이어져요`, back: '되돌렸어요. 이전 이미지로 돌아왔어요.', saved: '이미지를 저장했어요. 이 제품을 다시 검토하세요.', err: '저장하지 못했어요. 다시 시도하세요.', changed: '이미지가 바뀌었어요. 창을 닫고 다시 여세요.', busy: '이 제품을 준비 중이에요. 잠시 뒤 다시 시도하세요.', head: 'Shopee에 넣을 이미지를 골랐어요', took: (a) => `뺀 이미지: ${a.join(', ')}번`, img: (n) => `이미지 ${n}` },
    th: { btn: 'เลือกรูป', title: 'เลือกรูปสำหรับ Shopee', sub: 'รูปที่ติ๊กไว้จะอยู่ใน Excel เมื่อเอาออกหนึ่งรูป รูปถัดไปจะถูกติ๊กแทน', count: (n, m) => `อยู่ใน Excel ${n} จาก ${m} รูป`, cancel: 'ยกเลิก', save: 'บันทึก', saving: 'กำลังบันทึก…', out: 'เอาออกแล้ว', over: 'ไม่อยู่ใน Excel', now: 'เข้า Excel แล้ว',
      next: (n) => `ส่วนนี้ต่อในรูปที่ ${n}`, prev: (n) => `ส่วนนี้เริ่มในรูปที่ ${n}`, both: (a, b) => `ต่อเนื่องกับรูปที่ ${a} และ ${b}`, back: 'เลิกทำแล้ว กลับไปใช้รูปเดิม', saved: 'บันทึกรูปแล้ว โปรดตรวจสินค้านี้อีกครั้ง', err: 'บันทึกไม่ได้ ลองอีกครั้ง', changed: 'รูปเปลี่ยนไปแล้ว ปิดหน้าต่างนี้แล้วเปิดใหม่', busy: 'กำลังเตรียมสินค้านี้ ลองอีกครั้งในอีกสักครู่', head: 'เลือกรูปสำหรับ Shopee แล้ว', took: (a) => `เอาออก: รูปที่ ${a.join(', ')}`, img: (n) => `รูปที่ ${n}` },
    de: { btn: 'Bilder auswählen', title: 'Bilder für Shopee auswählen', sub: 'Markierte Bilder kommen in die Excel-Datei. Wenn Sie eins abwählen, wird das nächste Bild markiert.', count: (n, m) => `${n} von ${m} Bildern in Excel`, cancel: 'Abbrechen', save: 'Speichern', saving: 'Wird gespeichert…', out: 'Entfernt', over: 'Nicht in Excel', now: 'Jetzt in Excel',
      next: (n) => `Geht in Bild ${n} weiter`, prev: (n) => `Beginnt in Bild ${n}`, both: (a, b) => `Gehört zu Bild ${a} und ${b}`, back: 'Rückgängig gemacht. Die vorherigen Bilder sind wieder da.', saved: 'Bilder gespeichert. Bitte dieses Produkt erneut prüfen.', err: 'Speichern nicht möglich. Bitte erneut versuchen.', changed: 'Die Bilder haben sich geändert. Bitte das Fenster schließen und neu öffnen.', busy: 'Dieses Produkt wird vorbereitet. Bitte gleich erneut versuchen.', head: 'Bilder für Shopee ausgewählt', took: (a) => `Entfernt: Bild ${a.join(', ')}`, img: (n) => `Bild ${n}` },
    ar: { btn: 'اختيار الصور', title: 'اختيار صور Shopee', sub: 'الصور المحددة تدخل في Excel. عند إلغاء تحديد صورة، تُحدَّد الصورة التالية بدلاً منها.', count: (n, m) => `${n} من ${m} صورة في Excel`, cancel: 'إلغاء', save: 'حفظ', saving: 'جارٍ الحفظ…', out: 'أُزيلت', over: 'ليست في Excel', now: 'أصبحت في Excel',
      next: (n) => `يتابع هذا الجزء في الصورة ${n}`, prev: (n) => `يبدأ هذا الجزء في الصورة ${n}`, both: (a, b) => `مرتبط بالصورتين ${a} و${b}`, back: 'تم التراجع. عادت الصور السابقة.', saved: 'حُفظت الصور. راجع هذا المنتج مرة أخرى.', err: 'تعذّر الحفظ. حاول مرة أخرى.', changed: 'تغيّرت الصور. أغلق هذه النافذة وافتحها من جديد.', busy: 'يجري تجهيز هذا المنتج. حاول بعد قليل.', head: 'تم اختيار صور Shopee', took: (a) => `أُزيلت: الصورة ${a.join('، ')}`, img: (n) => `الصورة ${n}` },
  };
  const tx = (L) => TX[L] || TX.en;
  const RE = /^(.*\/slice-)(\d+)(\.(?:jpg|png).*)$/;
  const outOf = (it) => ((it.ai || []).find((a) => a.k === 'n12') || {}).out || [];
  /** 파일 이름이 차례(slice-01 · 02 …)이고 들어간 장 · 뺀 장 · 잘린 장의 수가 맞을 때만 */
  function all(it) {
    const c = (it.ai || []).find((a) => a.k === 'n12') || {}, imgs = it.imgs || [], total = it.allImages || (c.all || 0) + (c.out || []).length, m = imgs.map((u) => RE.exec(u)); if (!imgs.length || total < imgs.length || m.some((x) => !x || x[1] !== m[0][1])) return [];
    const out = outOf(it), want = Array.from({ length: total }, (_, k) => k + 1).filter((n) => !out.includes(n)).slice(0, imgs.length);
    if (!imgs.every((_, k) => Number(m[k][2]) === want[k])) return [];
    return Array.from({ length: total }, (_, k) => ({ n: k + 1, src: m[0][1] + String(k + 1).padStart(m[0][2].length, '0') + m[0][3] }));
  }
  /** o: { it, L, esc, api, base, small(src), who() → Promise<이름|null>, done() } */
  function open(o) {
    const T = tx(o.L), e = o.esc, ims = all(o.it); if (!ims.length || document.getElementById('biWin')) return;
    const first = outOf(o.it), key = (a) => [...a].sort((x, y) => x - y).join(',');
    let out = [...first], info = null, busy = false, back = document.activeElement;
    const w = document.createElement('div'); w.id = 'biWin'; w.className = 'clia-modal';
    w.innerHTML = `<div class="clia-modal-box bi-box" role="dialog" aria-modal="true" aria-labelledby="biT"><div class="bi-h"><div><h3 id="biT">${e(T.title)}</h3><p>${e(T.sub)}</p></div><span class="bi-n" aria-live="polite"></span><button type="button" class="clia-btn" data-b="x">${e(T.cancel)}</button><button type="button" class="clia-btn primary" data-b="ok">${e(T.save)}</button></div>`
      + `<p class="bi-e" role="alert"></p><div class="bi-g">${ims.map((x) => `<button type="button" class="bi-c" data-n="${x.n}"><span class="bi-i"><img src="${e(o.small(x.src))}" alt="${e(T.img(x.n))}" decoding="async"><i class="bi-k" aria-hidden="true"></i></span><span class="bi-t"><b>${x.n}</b><span></span></span><span class="bi-w"></span></button>`).join('')}</div></div>`;
    document.body.appendChild(w);
    const q = (s) => w.querySelector(s), okB = q('[data-b="ok"]'), errEl = q('.bi-e');
    const max = () => (info ? info.max : Math.min(12, ims.length));
    function draw() {
      const inN = ims.map((x) => x.n).filter((n) => !out.includes(n)), use = new Set(inN.slice(0, max())), links = new Set(info ? info.links : []);
      for (const b of w.querySelectorAll('.bi-c')) {
        const n = +b.dataset.n, off = out.includes(n), over = !off && !use.has(n), fresh = use.has(n) && n > max();
        b.classList.toggle('on', use.has(n)); b.classList.toggle('off', off || over); b.classList.toggle('new', fresh);
        b.setAttribute('aria-pressed', String(use.has(n))); b.disabled = busy || over || (!off && inN.length < 2);
        b.querySelector('.bi-t span').textContent = off ? T.out : over ? T.over : fresh ? T.now : '';
        const p = off && links.has(n - 1) && use.has(n - 1), x = off && links.has(n) && use.has(n + 1);
        b.querySelector('.bi-w').textContent = p && x ? T.both(n - 1, n + 1) : x ? T.next(n + 1) : p ? T.prev(n - 1) : '';
      }
      q('.bi-n').textContent = T.count(use.size, max());
      okB.disabled = busy || !info || key(out) === key(first); okB.textContent = busy ? T.saving : T.save;
      q('[data-b="x"]').disabled = busy;
    }
    const fail = (t) => { errEl.textContent = t; };
    function close() { document.removeEventListener('keydown', keys, true); w.remove(); if (back && back.isConnected) back.focus({ preventScroll: true }); }
    function keys(ev) {   // 창이 열린 동안 뒤 화면의 키(← → 넘기기 · Esc 닫기)는 쉰다
      ev.stopPropagation();
      if (ev.key === 'Escape') { ev.preventDefault(); if (!busy) close(); }
      if (ev.key === 'Tab') { const f = [...w.querySelectorAll('button:not(:disabled)')], a = document.activeElement, z = f[f.length - 1]; if (!f.length) return; if (!w.contains(a) || (ev.shiftKey ? a === f[0] : a === z)) { ev.preventDefault(); (ev.shiftKey && w.contains(a) ? z : f[0]).focus(); } }
    }
    document.addEventListener('keydown', keys, true);
    w.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button');
      if (!b) { if (ev.target === w && !busy) close(); return; }
      if (b.dataset.n) { const n = +b.dataset.n; out = out.includes(n) ? out.filter((x) => x !== n) : [...out, n]; fail(''); draw(); return; }
      if (b.dataset.b === 'x') return close();
      const by = await o.who(); if (by === null) return;
      busy = true; fail(''); draw();
      const put = (hash, o2) => o.api(`${o.base}/images`, { row: o.it.row, hash, out: o2, by });
      try { await put(info.hash, out); }
      catch (x) { busy = false; draw(); fail(['changed', 'none'].includes(x.code) ? T.changed : ['busy', 'approved', 'removed', 'not_ready', 'warming_up'].includes(x.code) ? T.busy : T.err); return; }
      // 되돌리기 (2026-12-30): 저장 전에 골랐던 그대로 다시 저장한다 — 그 사이 그림이 바뀌었으면 서버가 막는다
      const undo = async () => { try { const now = await o.api(`${o.base}/images?row=${o.it.row}`); if (key(now.out || []) !== key(out)) throw new Error('changed'); await put(now.hash, first); } catch (_) { return o.done(T.err); } await o.done(T.back); };
      try { await o.done(T.saved, undo); } finally { close(); }
    });
    draw(); q('[data-b="x"]').focus({ preventScroll: true });
    o.api(`${o.base}/images?row=${o.it.row}`).then((r) => { if (r.hash && r.all !== ims.length) throw new Error('changed'); info = r; draw(); }).catch(() => fail(T.changed));
  }
  window.BulkImages = { tx, all, outOf, open };
})();
