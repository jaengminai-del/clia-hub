/* bulk-uni.js — 통합 벌크 업로드 화면 (2026-12-23): 마켓플레이스 엑셀 1~3개를 한 화면에서 올리고, 제품마다 한 번만 검토한다.
   여기는 올리기 화면(칸 셋 · 매칭 뒤 요약 · 준비 시작)과 통합 화면에서 쓰는 문구. 준비 · Check · Review 는 bulk-check.js · bulk-review.js 가 묶음(job.group)일 때 같이 그린다.
   주소: /bulk/?channel=all&corp=th&check=1 · 나중에 하나 더 올리기는 &add=<묶음 id>. 서버: bulk-group.js */
(function () {
  const TX = {
    en: { start: 'Start', onlyT: (x) => `Start with ${x} only?`, onlyB: (x) => `Not included: ${x}. You can add more later in Review.`, onlyNo: 'Add a marketplace', addF: 'Add Excel file', addS: 'Drop it here or click to choose', remove: 'Remove', reading: 'Reading the file', rows: (n) => `${n} row${n === 1 ? '' : 's'}`, matched: (n) => `${n} product${n === 1 ? '' : 's'} matched`,
      isOther: (x) => `This is a ${x} file, and ${x} already has one`, noDesc: 'No description column in this file', noneM: 'No products matched', moved: (x) => `Moved to ${x}`,
      rev: (n) => (n === 1 ? 'product to review' : 'products to review'), sep: 'if reviewed one marketplace at a time', shared: 'in more than one marketplace', prepAdd: (x) => `Prepare ${x}`,
      unm: (n) => `${n} not matched · rows stay as they are`, view: 'View', hide: 'Hide', inUp: 'In this upload',
      differs: 'Differs by marketplace', guide: (x) => `Over ${x}’s image guide`, firstN: (x, n) => `${x} only shows the first ${n} image${n === 1 ? '' : 's'}`, must: 'Must check', moreN: (n) => `+${n} more`, notIn: 'Not in file', oldC: 'Old lg.com content', oldN: (n) => `Content ${n} day${n === 1 ? '' : 's'} old`, sumS: 'Numbers not on lg.com', hidS: 'Not visible on lg.com', inAll: (n) => (n === 2 ? 'In both' : `In all ${n}`), onlyIn: (x) => `${x} only`, prodH: 'Product', same: (x) => `Same content in ${x}. One review covers them.`, differL: 'Content differs by marketplace. Check each one.', applies: 'Applies to', first: (x) => `See ${x} first`,
      openFirst: (n) => `${n} left out: open each one first`, imgs: (n) => `${n} image${n === 1 ? '' : 's'}`, done: 'Done', add: (x) => `Add ${x}`, dlT: 'Excel files', left: (n) => `${n} left`, prodN: (n) => `${n} product${n === 1 ? '' : 's'}`, blocked: 'Cannot be approved yet', partFail: (x, m) => `${x}: ${m}`, byMk: 'Marketplace' },
    ko: { start: '시작', onlyT: (x) => `${x}만 시작할까요?`, onlyB: (x) => `빠지는 곳: ${x}. 나중에 Review에서 추가할 수 있어요.`, onlyNo: '마켓플레이스 추가', addF: '엑셀 파일 추가', addS: '여기에 놓거나 눌러서 고르세요', remove: '빼기', reading: '파일 읽는 중', rows: (n) => `${n}행`, matched: (n) => `제품 ${n}개 매칭`,
      isOther: (x) => `${x} 파일인데, ${x} 칸에 이미 파일이 있어요`, noDesc: '이 파일에 상품 설명 칸이 없어요', noneM: '매칭된 제품이 없어요', moved: (x) => `${x} 칸으로 옮겼어요`,
      rev: () => '검토할 제품', sep: '마켓플레이스마다 따로 검토하면', shared: '둘 이상의 마켓플레이스에 있는 제품', prepAdd: (x) => `${x} 준비 시작`,
      unm: (n) => `${n}개 매칭 안 됨 · 행은 그대로 둬요`, view: '보기', hide: '접기', inUp: '이미 올린 파일',
      differs: '마켓플레이스마다 다름', guide: (x) => `${x} 가이드보다 이미지가 많음`, firstN: (x, n) => `${x}에는 앞 ${n}장만 보여요`, must: '꼭 확인', moreN: (n) => `외 ${n}건`, notIn: '파일에 없음', oldC: '오래된 lg.com 내용', oldN: (n) => `${n}일 전 내용`, sumS: 'lg.com에 없는 숫자', hidS: 'lg.com에 안 보이는 문구', inAll: (n) => (n === 2 ? '둘 다' : `${n}곳 모두`), onlyIn: (x) => `${x}만`, prodH: '제품군', same: (x) => `${x} 내용이 같아요. 한 번만 검토하면 돼요.`, differL: '마켓플레이스마다 내용이 달라요. 하나씩 확인하세요.', applies: '적용할 곳', first: (x) => `${x} 먼저 보기`,
      openFirst: (n) => `${n}개는 뺐어요: 먼저 하나씩 열어 보세요`, imgs: (n) => `이미지 ${n}장`, done: '완료', add: (x) => `${x} 추가`, dlT: '엑셀 파일', left: (n) => `${n}개 남음`, prodN: (n) => `제품 ${n}개`, blocked: '아직 승인할 수 없어요', partFail: (x, m) => `${x}: ${m}`, byMk: '마켓플레이스' },
    th: { start: 'เริ่ม', onlyT: (x) => `เริ่มเฉพาะ ${x} ใช่ไหม`, onlyB: (x) => `ไม่รวม: ${x} · เพิ่มภายหลังได้ในขั้นตอน Review`, onlyNo: 'เพิ่มมาร์เก็ตเพลส', addF: 'เพิ่มไฟล์ Excel', addS: 'วางที่นี่หรือคลิกเพื่อเลือก', remove: 'นำออก', reading: 'กำลังอ่านไฟล์', rows: (n) => `${n} แถว`, matched: (n) => `จับคู่ได้ ${n} สินค้า`,
      isOther: (x) => `นี่คือไฟล์ ${x} และ ${x} มีไฟล์อยู่แล้ว`, noDesc: 'ไฟล์นี้ไม่มีคอลัมน์คำอธิบายสินค้า', noneM: 'ไม่พบสินค้าที่ตรงกัน', moved: (x) => `ย้ายไปที่ ${x}`,
      rev: () => 'สินค้าที่ต้องตรวจ', sep: 'ถ้าตรวจแยกทีละมาร์เก็ตเพลส', shared: 'อยู่ในมากกว่าหนึ่งมาร์เก็ตเพลส', prepAdd: (x) => `เตรียม ${x}`,
      unm: (n) => `จับคู่ไม่ได้ ${n} รายการ · แถวจะคงเดิม`, view: 'ดู', hide: 'ซ่อน', inUp: 'อยู่ในการอัปโหลดนี้แล้ว',
      differs: 'ต่างกันตามมาร์เก็ตเพลส', guide: (x) => `รูปเกินที่ ${x} กำหนด`, firstN: (x, n) => `${x} แสดงเฉพาะ ${n} รูปแรก`, must: 'ต้องตรวจ', moreN: (n) => `อีก ${n} ข้อ`, notIn: 'ไม่มีในไฟล์', oldC: 'ข้อมูล lg.com เก่า', oldN: (n) => `ข้อมูลเก่า ${n} วัน`, sumS: 'ตัวเลขไม่มีบน lg.com', hidS: 'ไม่แสดงบน lg.com', inAll: (n) => (n === 2 ? 'มีทั้งสองที่' : `มีทั้ง ${n} ที่`), onlyIn: (x) => `เฉพาะ ${x}`, prodH: 'สินค้า', same: (x) => `เนื้อหาใน ${x} เหมือนกัน ตรวจครั้งเดียวพอ`, differL: 'เนื้อหาต่างกันตามมาร์เก็ตเพลส โปรดตรวจทีละที่', applies: 'ใช้กับ', first: (x) => `ดู ${x} ก่อน`,
      openFirst: (n) => `เว้นไว้ ${n} รายการ: เปิดดูทีละรายการก่อน`, imgs: (n) => `${n} รูป`, done: 'เสร็จแล้ว', add: (x) => `เพิ่ม ${x}`, dlT: 'ไฟล์ Excel', left: (n) => `เหลือ ${n}`, prodN: (n) => `${n} สินค้า`, blocked: 'ยังอนุมัติไม่ได้', partFail: (x, m) => `${x}: ${m}`, byMk: 'มาร์เก็ตเพลส' },
    de: { start: 'Starten', onlyT: (x) => `Nur mit ${x} starten?`, onlyB: (x) => `Nicht dabei: ${x}. Später in Review ergänzbar.`, onlyNo: 'Marktplatz hinzufügen', addF: 'Excel-Datei hinzufügen', addS: 'Hier ablegen oder klicken', remove: 'Entfernen', reading: 'Datei wird gelesen', rows: (n) => `${n} ${n === 1 ? 'Zeile' : 'Zeilen'}`, matched: (n) => `${n} ${n === 1 ? 'Produkt' : 'Produkte'} zugeordnet`,
      isOther: (x) => `Das ist eine ${x}-Datei, und für ${x} gibt es schon eine`, noDesc: 'Diese Datei hat keine Beschreibungsspalte', noneM: 'Keine Produkte zugeordnet', moved: (x) => `Zu ${x} verschoben`,
      rev: (n) => (n === 1 ? 'Produkt zu prüfen' : 'Produkte zu prüfen'), sep: 'bei Prüfung je Marktplatz', shared: 'auf mehreren Marktplätzen', prepAdd: (x) => `${x} vorbereiten`,
      unm: (n) => `${n} nicht zugeordnet · Zeilen bleiben unverändert`, view: 'Anzeigen', hide: 'Ausblenden', inUp: 'Schon in diesem Upload',
      differs: 'Je Marktplatz verschieden', guide: (x) => `Zu viele Bilder für ${x}`, firstN: (x, n) => `${x} zeigt nur ${n === 1 ? 'das erste Bild' : `die ersten ${n} Bilder`}`, must: 'Bitte prüfen', moreN: (n) => `+${n} weitere`, notIn: 'Nicht in Datei', oldC: 'Alter lg.com-Inhalt', oldN: (n) => `Inhalt ${n} ${n === 1 ? 'Tag' : 'Tage'} alt`, sumS: 'Zahlen nicht auf lg.com', hidS: 'Auf lg.com nicht sichtbar', inAll: (n) => (n === 2 ? 'In beiden' : `In allen ${n}`), onlyIn: (x) => `Nur ${x}`, prodH: 'Produkt', same: (x) => `Gleicher Inhalt bei ${x}. Eine Prüfung genügt.`, differL: 'Der Inhalt ist je Marktplatz verschieden. Bitte einzeln prüfen.', applies: 'Gilt für', first: (x) => `Zuerst ${x} ansehen`,
      openFirst: (n) => `${n} ausgelassen: bitte zuerst einzeln öffnen`, imgs: (n) => `${n} ${n === 1 ? 'Bild' : 'Bilder'}`, done: 'Fertig', add: (x) => `${x} hinzufügen`, dlT: 'Excel-Dateien', left: (n) => `${n} übrig`, prodN: (n) => `${n} ${n === 1 ? 'Produkt' : 'Produkte'}`, blocked: 'Freigabe noch nicht möglich', partFail: (x, m) => `${x}: ${m}`, byMk: 'Marktplatz' },
    ar: { start: 'بدء', onlyT: (x) => `البدء مع ${x} فقط؟`, onlyB: (x) => `غير مشمول: ${x}. يمكن إضافته لاحقًا في Review.`, onlyNo: 'إضافة متجر', addF: 'إضافة ملف Excel', addS: 'أفلته هنا أو انقر للاختيار', remove: 'إزالة', reading: 'جارٍ قراءة الملف', rows: (n) => `الصفوف: ${n}`, matched: (n) => `المنتجات المطابقة: ${n}`,
      isOther: (x) => `هذا ملف ${x}، ولدى ${x} ملف بالفعل`, noDesc: 'لا يوجد عمود وصف في هذا الملف', noneM: 'لا توجد منتجات مطابقة', moved: (x) => `نُقل إلى ${x}`,
      rev: () => 'منتجات للمراجعة', sep: 'عند مراجعة كل متجر على حدة', shared: 'في أكثر من متجر', prepAdd: (x) => `تجهيز ${x}`,
      unm: (n) => `غير مطابق: ${n} · تبقى الصفوف كما هي`, view: 'عرض', hide: 'إخفاء', inUp: 'موجود في هذا التحميل',
      differs: 'يختلف حسب المتجر', guide: (x) => `صور أكثر من حد ${x}`, firstN: (x, n) => `‏${x} يعرض أول ${n} من الصور فقط`, must: 'يجب التحقق', moreN: (n) => `+${n} أخرى`, notIn: 'غير موجود في الملف', oldC: 'محتوى lg.com قديم', oldN: (n) => `عمر المحتوى بالأيام: ${n}`, sumS: 'أرقام ليست على lg.com', hidS: 'غير ظاهر على lg.com', inAll: (n) => (n === 2 ? 'في كليهما' : `في المتاجر الـ${n}`), onlyIn: (x) => `${x} فقط`, prodH: 'المنتج', same: (x) => `المحتوى نفسه في ${x}. تكفي مراجعة واحدة.`, differL: 'المحتوى يختلف حسب المتجر. تحقق من كل واحد.', applies: 'ينطبق على', first: (x) => `اعرض ${x} أولًا`,
      openFirst: (n) => `تم استثناء ${n}: افتح كل منتج أولًا`, imgs: (n) => `الصور: ${n}`, done: 'تم', add: (x) => `إضافة ${x}`, dlT: 'ملفات Excel', left: (n) => `المتبقي ${n}`, prodN: (n) => `المنتجات: ${n}`, blocked: 'لا يمكن اعتماده بعد', partFail: (x, m) => `${x}: ${m}`, byMk: 'المتجر' },
  };
  const tx = (L) => ({ ...TX.en, ...(TX[L] || {}) });
  const ALLCH = ['shopee', 'lazada', 'tiktok'];
  const NAME = { shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok Shop' };
  const names = (chs) => chs.map((c) => NAME[c] || c).join(' · ');
  // 법인마다 쓰는 마켓플레이스 — 허브 clia/index.html CORP_MARKETS 와 같다 (TikTok Shop 은 우선 TH)
  const marketsOf = (corp) => (corp === 'th' ? ALLCH : ['shopee', 'lazada']);
  // 묶음 안의 행 번호 (서버 bulk-group.js enc 와 같다)
  const enc = (ch, row) => ALLCH.indexOf(ch) * 1000000 + row;

  /** 올리기 화면. o: bulk.js 가 주는 것 { core, home, L, t, esc, api, take, poll, split, errText, group } */
  function start(o) {
    const T = tx(o.L), e = o.esc, box = document.getElementById('uni'), chs = marketsOf(o.home), KEY = 'clia-bulk-uni-' + o.home + (o.group ? '-' + o.group.id : '');
    const slots = {};   // 채널 → { name, id, st: 'up' | 'ok' | 'err', pct, line, msg, d, S, k }
    let open = '', busy = false, why = '';
    const fixed = (ch) => !!(o.group && o.group.parts[ch]);   // 이미 묶음에 있는 파일 (하나 더 올리기)
    const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(Object.values(slots).filter((s) => s.id && s.st !== 'err').map((s) => ({ ch: s.ch, id: s.id, name: s.name })))); } catch (_) {} };
    const clear = () => { try { sessionStorage.removeItem(KEY); } catch (_) {} };
    const live = (s) => slots[s.ch] === s;   // 읽는 동안 뺐거나 다른 파일로 바꿨으면 결과를 버린다
    const keyOf = (ch, r) => (r.kind === 'bundle' ? `b:${ch}:${r.row}` : r.p.slug || r.p.url);

    async function read(s, first, send) {
      try {
        const d = await o.poll(first ? await first : { id: s.id, pending: true, progress: null }, send, { progress: (p) => { if (p && live(s)) { s.pct = Math.max(s.pct || 0, p.pct || 0); s.line = p.total > 0 && p.phase === 'verify' ? o.t('pChecked', p.done, p.total) : ''; draw(); } }, note: () => {}, id: (id) => { if (live(s)) { s.id = id; save(); } } });
        if (!live(s)) return;
        s.id = d.id || s.id; s.name = d.fileName || s.name;
        const bad = !d.looksLikeMarket ? 'notMarket' : !d.rows.length ? 'noRows' : '';
        if (bad) return fail(s, o.errText({ code: bad }));
        // 다른 마켓플레이스 파일이면 그 칸으로 (비었을 때). 두 칸이 서로 바뀐 것이면 맞바꾼다
        const real = d.channel;
        if (real && real !== s.ch) {
          if (s.only) return fail(s, o.errText({ code: 'wrong_market', info: { detected: real, selected: s.ch } }));
          if (!chs.includes(real) || fixed(real)) return fail(s, T.isOther(NAME[real] || real));
          const other = slots[real];
          if (other && (other.st === 'ok' || other.st === 'err')) return fail(s, T.isOther(NAME[real]));
          const was = s.ch; delete slots[was]; s.ch = real; slots[real] = s; s.moved = T.moved(NAME[real]);
          if (other) { other.ch = was; slots[was] = other; }
        }
        if (!d.cols || !d.cols.desc) return fail(s, T.noDesc);
        s.d = d; s.S = o.split(d); s.k = window.BulkCheck._classify({ S: s.S, d });
        s.n = new Set(s.k.live.map((r) => keyOf(s.ch, r))).size;
        s.st = 'ok'; save(); draw();
      } catch (x) { if (live(s)) fail(s, o.errText({ code: x.code || 'other', info: x.info, error: x.message, maxMb: x.maxMb, channel: s.ch })); }
    }
    function fail(s, msg) { s.st = 'err'; s.msg = msg; save(); draw(); }
    // only: 이 칸에 파일 하나만 골랐다 → 그 마켓플레이스 파일이 아니면 오류 (서버가 매칭 전에 바로 답한다). 여러 개를 한꺼번에 놓으면 종류를 보고 칸을 맞춘다
    function attach(ch, f, only) {
      const s = slots[ch] = { ch, name: f.name, st: 'up', pct: 0, only };
      const send = () => fetch(`/api/v1/bulk/upload?name=${encodeURIComponent(f.name)}&country=${encodeURIComponent(o.home)}&check=1&async=1${only ? '&channel=' + ch : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f }).then(o.take)
        .then((d) => { if (live(s)) { s.id = d.id; save(); } return d; });
      draw();
      read(s, send(), send);
    }
    // 파일을 여러 개 놓으면 누른 칸부터 빈 칸에 차례로 — 마켓플레이스가 다르면 읽은 뒤에 맞는 칸으로 옮겨진다
    function put(ch, files) {
      const free = [ch, ...chs.filter((c) => c !== ch && !slots[c] && !fixed(c))];
      [...files].slice(0, free.length).forEach((f, i) => attach(free[i], f, files.length === 1));
    }

    const ICO = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 3h11l5 5v13H4z"/><path d="M15 3v5h5"/><path d="M12 18v-7M9 14l3-3 3 3"/></svg>';
    function slotHtml(ch) {
      const s = slots[ch], g = o.group && o.group.parts[ch], nm = `<div class="big">${e(NAME[ch])}</div>`;
      if (g) return `<div class="drop in" data-slot="${ch}">${nm}<div class="fn">${e(g.fileName)}</div><div class="small">${e(T.inUp)}</div></div>`;
      if (!s) return `<button type="button" class="drop" data-slot="${ch}" data-pick="${ch}">${ICO}${nm}<div class="small"><b>${e(T.addF)}</b><br>${e(T.addS)}</div></button>`;
      const mid = s.st === 'up' ? `<div class="u-pct">${Math.floor(s.pct || 0)}%</div><div class="ck-bar"><i style="width:${(s.pct || 0).toFixed(1)}%"></i></div><div class="small">${e(s.line || T.reading)}</div>`
        : s.st === 'err' ? `<div class="u-err" role="alert">${e(s.msg)}</div>`
        : `<div class="small">${e([T.rows(s.d.rows.length), s.n ? T.matched(s.n) : T.noneM].join(' · '))}</div>${s.moved ? `<div class="small">${e(s.moved)}</div>` : ''}`;
      return `<div class="drop in" data-slot="${ch}">${nm}<div class="fn">${e(s.name)}</div>${mid}<button type="button" class="clia-btn" data-off="${ch}" aria-label="${e(`${T.remove} · ${NAME[ch]}`)}">${e(T.remove)}</button></div>`;
    }
    function draw() {
      if (busy) return;
      const on = chs.filter((c) => slots[c]), ok = on.filter((c) => slots[c].st === 'ok' && slots[c].n), wait = on.some((c) => slots[c].st === 'up');
      // 겹치는 제품은 한 번만 센다 — 숫자는 파일을 다 읽은 뒤에만
      const by = new Map(); for (const c of ok) for (const k of new Set(slots[c].k.live.map((r) => keyOf(c, r)))) by.set(k, (by.get(k) || 0) + 1);
      const sep = ok.reduce((n, c) => n + slots[c].n, 0), both = [...by.values()].filter((n) => n > 1).length;
      const sum = !ok.length || wait ? '' : `<div class="clia-card u-sum">${`<div><b>${by.size}</b>${e(T.rev(by.size))}</div>`}${both ? `<div><b>${sep}</b>${e(T.sep)}</div><div><b>${both}</b>${e(T.shared)}</div>` : ''}
        <button type="button" class="clia-btn primary" id="uGo">${e(o.group ? T.prepAdd(names(ok)) : T.start)}</button>${why ? `<div class="u-err" role="alert">${e(why)}</div>` : ''}</div>`;
      const un = wait ? '' : ok.filter((c) => slots[c].k.models.length).map((c) => { const m = slots[c].k.models, T2 = window.BulkCheck._tx(o.L);
        return `<div class="u-un"><b>${e(NAME[c])}</b><span>${e(T.unm(m.length))}</span><button type="button" class="ck-lnk" data-un="${c}" aria-expanded="${open === c}">${e(open === c ? T.hide : T.view)}</button>${open === c ? `<div class="ck-sl">${m.map((x) => `<div><span>${e(x.model)}</span><span class="ck-m">${e(x.status === 'unmatched' ? T2.unmatched : x.status === 'unknown' ? T2.unknown : x.status)}${x.rows > 1 ? ` · ${e(T.rows(x.rows))}` : ''}</span></div>`).join('')}</div>` : ''}</div>`; }).join('');
      const h = `<div class="u-slots" style="--n:${chs.length}">${chs.map(slotHtml).join('')}</div>${sum}${un ? `<div class="clia-card u-uns">${un}</div>` : ''}`;
      if (box._h === h) return;
      const a = document.activeElement, fk = a && box.contains(a) ? ['pick', 'off', 'un'].map((k) => a.dataset[k] && `[data-${k}="${a.dataset[k]}"]`).find(Boolean) || (a.id && '#' + a.id) : '';
      box._h = h; box.innerHTML = h;
      if (fk) { const n = box.querySelector(fk); if (n) n.focus({ preventScroll: true }); }
    }
    const file = document.createElement('input'); file.type = 'file'; file.accept = '.xlsx'; file.multiple = true; file.hidden = true; file.id = 'uFile'; box.after(file);
    let at = '';
    file.onchange = () => { if (file.files.length && at) put(at, file.files); file.value = ''; };
    box.onclick = (ev) => {
      const b = ev.target.closest('button'); if (!b) return;
      if (b.dataset.pick) { at = b.dataset.pick; file.click(); }
      else if (b.dataset.off) { delete slots[b.dataset.off]; save(); draw(); }
      else if (b.dataset.un) { open = open === b.dataset.un ? '' : b.dataset.un; draw(); }
      else if (b.id === 'uGo') confirm();
    };
    box.ondragover = (ev) => { ev.preventDefault(); const d = ev.target.closest('[data-pick]'); box.querySelectorAll('.over').forEach((x) => x !== d && x.classList.remove('over')); if (d) d.classList.add('over'); };
    box.ondragleave = (ev) => { if (!box.contains(ev.relatedTarget)) box.querySelectorAll('.over').forEach((x) => x.classList.remove('over')); };
    box.ondrop = (ev) => { ev.preventDefault(); box.querySelectorAll('.over').forEach((x) => x.classList.remove('over')); const d = ev.target.closest('[data-pick]'); const ch = d ? d.dataset.pick : chs.find((c) => !slots[c] && !fixed(c)); if (ch && ev.dataTransfer.files.length) put(ch, ev.dataTransfer.files); };
    // 빠진 마켓플레이스가 있으면 한 번 묻는다 (2026-12-24 장혁님): 이대로 시작 · 하나 더 넣기. 모두 넣었거나, 이미 만든 묶음에 더하는 것이면 바로 시작
    function confirm() {
      const on = chs.filter((c) => slots[c] && slots[c].st === 'ok' && slots[c].n), out = chs.filter((c) => !on.includes(c));
      if (busy || !on.length) return;
      if (o.group || !out.length) return go();
      const list = (x) => { const n = x.map((c) => NAME[c]); try { return new Intl.ListFormat(o.L).format(n); } catch (_) { return n.join(', '); } };
      o.ask({ title: T.onlyT(list(on)), body: T.onlyB(list(out)), no: T.onlyNo, yes: T.start, onYes: go, onNo: () => { const x = box.querySelector('[data-pick]') || box.querySelector('[data-off]'); if (x) x.focus(); } });
    }
    async function go() {
      const files = chs.filter((c) => slots[c] && slots[c].st === 'ok' && slots[c].n).map((c) => ({ ch: c, d: slots[c].d, S: slots[c].S }));
      if (busy || !files.length) return;
      busy = true; why = '';   // 준비가 시작되면 이 화면은 물러난다. [뒤로] · 실패면 파일이 그대로인 이 화면으로 돌아온다
      await window.BulkCheck.beginAll(o.core, files, o.group ? o.group.id : '', { done: clear, back: (msg) => { o.core.chsTag(o.group ? o.group.channels : []); busy = false; why = msg; box._h = ''; draw(); } });
    }
    // 새로고침 · 준비 전에 [뒤로]: 서버에 남은 올린 파일을 이어 본다
    try { for (const x of JSON.parse(sessionStorage.getItem(KEY) || '[]')) if (chs.includes(x.ch) && !fixed(x.ch) && /^[0-9a-f]{16}$/.test(x.id)) { const s = slots[x.ch] = { ch: x.ch, id: x.id, name: x.name, st: 'up', pct: 0 }; read(s, null, null); } } catch (_) {}
    // 지난 업로드에서 연 것 (?upload= — 작업을 만들기 전의 파일): 읽고 나면 제 마켓플레이스 칸으로 간다
    if (o.upload && !Object.values(slots).some((s) => s.id === o.upload)) { const ch = chs.find((c) => !slots[c] && !fixed(c)); if (ch) { const s = slots[ch] = { ch, id: o.upload, name: '', st: 'up', pct: 0 }; read(s, null, null); } }
    box.classList.remove('hidden'); draw();
  }
  window.BulkUni = { tx, NAME, names, enc, marketsOf, ALLCH, start };
})();
