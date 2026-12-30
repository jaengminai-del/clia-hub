/* bulk-check.js — 벌크 업로드 Check 단계 (?check=1 일 때만, 2026-11-26)
   흐름: 첨부 › 준비 › Check › 받기. 라이브 제품만 준비 · 모든 제품을 한 그리드에 나열하고 결과가 나오는 대로 칸마다 검토 필요만 빨강 (통과 칸엔 표시 없음) (2026-11-28 예시 A).
   - Status 칸이 있으면 Live/Active만, 없으면 모든 상품 행을 공개 LG.com 매칭 후보로 삼는다.
     매칭되지 않았거나 라이브가 아닌 행의 원래 내용은 그대로 둔다.
   - 건너뛴 수는 제품(모델) 기준 — 진행 막대와 같은 단위. 목록에는 엑셀 행 수도.
   - AI 체크는 서버가 계산(bulk-jobs.js aiChecks) · 화면은 기다리게 하지 않는다 (스캔 띠는 결과가 닿은 칸 위에서만).
   - 확인 = 승인 기록(approvals.js, via 'bulk' + 본 이미지 해시). 실제 다운로드 잠금은 APPROVAL_GATE 켤 때만.
   bulk.js 가 매칭(setData)까지 하고 BulkCheck.begin(core) 로 넘긴다. 기존 벌크 흐름은 그대로. */
(function () {
  const TX = {
    en: { steps: ['Attach', 'Prepare', 'Check', 'Review', 'Fix', 'Download'], rows: (n) => `${n} rows`, prep: (a, b) => `Preparing ${a} / ${b}`, liveP: "matched products",
      skip: n=>`${n} ${n === 1 ? 'product' : 'products'} left unchanged`, view: 'View', hide: 'Hide', asOf: (d) => `Live list as of ${d}`, byStatus: 'Based on the Status column',
      skipRows: (n) => `${n} rows left unchanged in the Excel`, notLive: 'Not live', unknown: 'Unknown', none: "No products in this file match a live LG.com product.", unmatched: "LG.com match not confirmed",

      w_fail: "Couldn’t prepare", w_retried: 'still failing after a retry', redo: 'Prepare again', remove: 'Remove from this Excel',
      selfApp: 'Work you created needs another approver', redoing: 'Preparing again', tkFirst: 'TikTok: upload one product first to check', doneT: (n) => `${n} checked`, removed: (n) => `${n} removed`, skipped: n=>`${n} ${n === 1 ? 'product' : 'products'} left unchanged`, dl: 'Download Excel', dlLock: 'Download locked — waiting for approval', err: 'Something went wrong: ', reviewChanged: 'The PDP has changed. Review the latest version before you confirm.' },
    th: { steps: ['แนบไฟล์', 'เตรียม', 'ตรวจ', 'รีวิว', 'แก้ไข', 'ดาวน์โหลด'], rows: (n) => `${n} แถว`, prep: (a, b) => `กำลังเตรียม ${a} / ${b}`, liveP: "สินค้าที่จับคู่ได้",
      skip: n=>`คงเดิม ${n} รายการ`, view: 'ดู', hide: 'ซ่อน', asOf: (d) => `สินค้าที่วางขาย ณ ${d}`, byStatus: 'อ้างอิงคอลัมน์ Status',
      skipRows: (n) => `${n} แถวใน Excel — คงเดิม`, notLive: 'ไม่ได้วางขาย', unknown: 'ไม่ทราบ', none: "ไฟล์นี้ไม่มีสินค้าที่จับคู่กับ LG.com ได้", unmatched: "ยังยืนยันการจับคู่กับ LG.com ไม่ได้",

      w_fail: 'เตรียมไม่สำเร็จ', w_retried: 'ลองใหม่แล้วยังพบปัญหา', redo: 'เตรียมใหม่', remove: 'นำออกจาก Excel นี้',
      selfApp: 'งานที่คุณสร้างเองต้องให้ผู้อนุมัติคนอื่นอนุมัติ', redoing: 'กำลังเตรียมใหม่', tkFirst: 'TikTok: อัปโหลด 1 รายการก่อนเพื่อตรวจสอบ', doneT: (n) => `ตรวจแล้ว ${n} รายการ`, removed: (n) => `นำออก ${n}`, skipped: n=>`คงเดิม ${n} รายการ`, dl: 'ดาวน์โหลด Excel', dlLock: 'ดาวน์โหลดถูกล็อก — รออนุมัติ', err: 'เกิดข้อผิดพลาด: ', reviewChanged: 'PDP มีการเปลี่ยนแปลง โปรดดูฉบับล่าสุดก่อนยืนยัน' },
    ko: { steps: ['첨부', '준비', 'Check', 'Review', '수정', '받기'], rows: (n) => `${n}행`, prep: (a, b) => `준비 중 ${a} / ${b}`, liveP: "매칭된 제품",
      skip: n=>`제품 ${n}개는 그대로 둬요`, view: '보기', hide: '접기', asOf: (d) => `${d} 라이브 목록 기준`, byStatus: 'Status 열 기준',
      skipRows: (n) => `엑셀 ${n}행 · 원래 내용 그대로 둬요`, notLive: '라이브 아님', unknown: '알 수 없음', none: "LG.com 공개 상품과 매칭된 제품이 없어요.", unmatched: "LG.com 매칭 확인 안 됨",

      w_fail: '준비 실패', w_retried: '다시 해도 그대로예요', redo: '다시 준비', remove: '이번 엑셀에서 빼기',
      selfApp: '직접 만든 작업은 다른 승인자가 승인해야 해요', redoing: '다시 준비하는 중', tkFirst: 'TikTok: 1개 먼저 올려 확인', doneT: (n) => `${n}개 확인 완료`, removed: (n) => `${n}개 뺌`, skipped: n=>`${n}개 그대로 둠`, dl: '엑셀 받기', dlLock: '받기 잠김 — 승인 대기', err: '문제가 생겼어요: ', reviewChanged: 'PDP가 바뀌었어요. 바뀐 내용을 보고 다시 확인해 주세요.' },
    de: { steps: ['Anhängen', 'Vorbereiten', 'Prüfen', 'Freigeben', 'Korrigieren', 'Herunterladen'], rows: (n) => (n === 1 ? '1 Zeile' : `${n} Zeilen`), prep: (a, b) => `${a} von ${b}`, liveP: "zugeordneten Produkten vorbereitet",
      skip: n=>(n === 1 ? '1 Produkt bleibt unverändert' : `${n} Produkte bleiben unverändert`), view: 'Anzeigen', hide: 'Ausblenden', asOf: (d) => `Laut Live-Liste vom ${d}`, byStatus: 'Laut Spalte Status',
      skipRows: (n) => (n === 1 ? '1 Zeile in der Excel-Datei – bleibt unverändert' : `${n} Zeilen in der Excel-Datei – bleiben unverändert`), notLive: 'Nicht live', unknown: 'Unbekannt', none: "Keine passenden LG.com-Produkte in dieser Datei.", unmatched: "LG.com-Zuordnung nicht bestätigt",

      w_fail: 'Vorbereitung fehlgeschlagen', w_retried: 'auch nach erneutem Versuch', redo: 'Neu vorbereiten', remove: 'Aus Excel entfernen',
      selfApp: 'Selbst erstellte Arbeit muss jemand anderes freigeben', redoing: 'Wird neu vorbereitet', tkFirst: 'TikTok: zuerst ein Produkt hochladen und prüfen', doneT: (n) => `${n} geprüft`, removed: (n) => `${n} entfernt`, skipped: n=>(n === 1 ? '1 Produkt bleibt unverändert' : `${n} Produkte bleiben unverändert`), dl: 'Excel herunterladen', dlLock: 'Download gesperrt – Freigabe ausstehend', err: 'Fehler: ', reviewChanged: 'Die PDP hat sich geändert. Bitte prüfen Sie die neue Version, bevor Sie bestätigen.' },
    ar: { steps: ['إرفاق', 'تجهيز', 'تحقق', 'مراجعة', 'تصحيح', 'تنزيل'], rows: (n) => ({ one: 'صف واحد', two: 'صفّان', few: `${n} صفوف`, many: `${n} صفًا` })[new Intl.PluralRules('ar').select(n)] || `${n} صف`, prep: (a, b) => `جارٍ تجهيز ${a} / ${b}`, liveP: "من المنتجات المطابقة",
      skip: n=>`${({ one: 'منتج واحد', two: 'منتجان', few: `${n} منتجات`, many: `${n} منتجًا` })[new Intl.PluralRules('ar').select(n)] || `${n} منتج`} دون تغيير`, view: 'عرض', hide: 'إخفاء', asOf: (d) => `حسب قائمة المنتجات المعروضة للبيع في ${d}`, byStatus: 'حسب عمود Status',
      skipRows: (n) => `${({ one: 'صف واحد', two: 'صفّان', few: `${n} صفوف`, many: `${n} صفًا` })[new Intl.PluralRules('ar').select(n)] || `${n} صف`} في Excel — دون تغيير`, notLive: 'غير معروض للبيع', unknown: 'غير معروف', none: "لا توجد في هذا الملف مطابقات مؤهلة على LG.com.", unmatched: "لم تُؤكَّد المطابقة على LG.com",

      w_fail: 'تعذّر التجهيز', w_retried: 'لا يزال قائمًا بعد إعادة المحاولة', redo: 'إعادة التجهيز', remove: 'إزالة من ملف Excel هذا',
      selfApp: 'العمل الذي أنشأته يحتاج إلى معتمِد آخر', redoing: 'جارٍ إعادة التجهيز', tkFirst: 'TikTok: ارفع منتجًا واحدًا أولًا للتحقق', doneT: (n) => `تم التحقق من ${n}`, removed: (n) => `تمت إزالة ${n}`, skipped: n=>`${({ one: 'منتج واحد', two: 'منتجان', few: `${n} منتجات`, many: `${n} منتجًا` })[new Intl.PluralRules('ar').select(n)] || `${n} منتج`} دون تغيير`, dl: 'تنزيل Excel', dlLock: 'التنزيل مقفل — بانتظار الاعتماد', err: 'حدث خطأ: ', reviewChanged: 'تغيّرت صفحة PDP. راجع النسخة المحدّثة قبل التأكيد.' },
  };
  // Check 화면 (덱 2026-11-27 → 그리드 2026-11-28) 문구 — 위 TX 에 덧붙인다
  const TXD = {
    en: { archive: 'PDP Clinic', stStart: 'Starting', stItems: n => `${n} products`, stWrite: n => `Writing AI summaries · ${n}`, stRedo: n => `Preparing again · ${n}`, w_cmp: 'Couldn’t compare specs', bCmp: 'Couldn’t compare specs with LG.com', prepN: n => `${n} preparing`, retryB: 'Retry', rmS: 'Remove', viewAll: (n) => `View all ${n}`, moreBelow: 'More below', back: '← Back', prev: 'Previous', next: 'Next', removedL: 'Removed from this Excel', fReady: 'Ready', noLg: 'No content on lg.com', sysL: 'Couldn’t prepare on the server · retries failed', sysN: n => `${n} not prepared on the server`, w_sumSys: 'Couldn’t make the Thai summary on the server', noneN: n => `${n} with no content on lg.com`, fReview: 'Needs review', aiChk: 'AI checking', goDl: 'Confirm & download',
      okIn: 'Looks good · keep',
      rsFix: (n) => `Fixing ${n} automatically`, rsFixAll: (n) => (n === 1 ? `${n} PDP is being fixed automatically` : `${n} PDPs are being fixed automatically`), undo: 'Undo', undone: 'Removed', rsNeed: (n) => (n === 1 ? `${n} PDP needs checking` : `${n} PDPs need checking`), rsAll: (n) => (n === 1 ? `${n} PDP is ready` : `All ${n} PDPs are ready`), rv: 'Review', redoN: (n) => `Preparing ${n} again…`,
      rcCrawl: 'Fetching from lg.com again…', rcFetch: 'Getting images from lg.com · retrying automatically…', rcDraw: 'Preparing the PDP again…', rcWait: 'Waiting to retry…', rcHint: 'Marked as checked once it succeeds', chk: 'Checked',
      allDone: 'All checked', colModel: 'Model', colDesc: 'Description', imgsN: (n) => `${n} ${n === 1 ? 'image' : 'images'}`, moreRows: (n) => `+ ${n} more ${n === 1 ? 'row' : 'rows'}`, confirmDl: (n) => `Confirm ${n} & download` },
    th: { archive: 'PDP Clinic', stStart: 'กำลังเริ่ม', stItems: n => `${n} สินค้า`, stWrite: n => `กำลังเขียนสรุป AI · ${n}`, stRedo: n => `กำลังเตรียมใหม่ · ${n}`, w_cmp: 'เทียบสเปกไม่ได้', bCmp: 'เทียบสเปกกับ LG.com ไม่ได้', prepN: n => `กำลังเตรียม ${n} รายการ`, retryB: 'ลองอีกครั้ง', rmS: 'นำออก', viewAll: (n) => `ดูทั้งหมด ${n}`, moreBelow: 'ยังมีอีกด้านล่าง', back: '← กลับ', prev: 'ก่อนหน้า', next: 'ถัดไป', removedL: 'นำออกจาก Excel นี้แล้ว', fReady: 'พร้อม', noLg: 'ไม่มีเนื้อหาบน lg.com', sysL: 'เซิร์ฟเวอร์เตรียมไม่สำเร็จ · ลองใหม่อัตโนมัติไม่สำเร็จ', sysN: n => `เซิร์ฟเวอร์เตรียมไม่สำเร็จ ${n} รายการ`, w_sumSys: 'เซิร์ฟเวอร์สร้างสรุปภาษาไทยไม่สำเร็จ', noneN: n => `ไม่มีเนื้อหาบน lg.com ${n} รายการ`, fReview: 'ต้องตรวจสอบ', aiChk: 'AI กำลังตรวจ', goDl: 'ยืนยันและดาวน์โหลด',
      okIn: 'ใช้ได้ · ใส่ไว้',
      rsFix: (n) => `กำลังแก้อัตโนมัติ ${n} รายการ`, rsFixAll: (n) => `กำลังแก้ PDP อัตโนมัติ ${n} รายการ`, undo: 'เลิกทำ', undone: 'นำออกแล้ว', rsNeed: (n) => `PDP ${n} รายการต้องตรวจสอบ`, rsAll: (n) => `PDP ทั้ง ${n} รายการพร้อมแล้ว`, rv: 'ตรวจสอบ', redoN: (n) => `กำลังเตรียมใหม่ ${n} รายการ…`,
      rcCrawl: 'กำลังดึงข้อมูลจาก lg.com ใหม่…', rcFetch: 'กำลังดึงรูปจาก lg.com · ลองใหม่อัตโนมัติ…', rcDraw: 'กำลังเตรียม PDP ใหม่…', rcWait: 'รอลองใหม่…', rcHint: 'สำเร็จแล้วจะขึ้นว่า “ตรวจแล้ว”', chk: 'ตรวจแล้ว',
      allDone: 'ตรวจครบแล้ว', colModel: 'รุ่น', colDesc: 'รายละเอียด', imgsN: (n) => `${n} รูป`, moreRows: (n) => `+ อีก ${n} แถว`, confirmDl: (n) => `ยืนยัน ${n} รายการและดาวน์โหลด` },
    ko: { archive: 'PDP Clinic', stStart: '시작 중', stItems: n => `제품 ${n}개`, stWrite: n => `AI 요약 작성 중 · ${n}`, stRedo: n => `다시 준비 중 · ${n}`, w_cmp: '스펙 비교 못 함', bCmp: 'LG.com과 스펙을 비교하지 못했어요', prepN: n => `${n}개 준비 중`, retryB: '다시 준비', rmS: '빼기', viewAll: (n) => `전체 ${n}개 보기`, moreBelow: '아래에 더 있어요', back: '← 돌아가기', prev: '이전', next: '다음', removedL: '이번 엑셀에서 뺌', fReady: '준비 완료', noLg: 'lg.com에 내용 없음', sysL: '서버에서 준비하지 못했어요 · 자동 재시도 실패', sysN: n => `서버에서 준비 못 함 ${n}`, w_sumSys: '서버에서 태국어 요약을 만들지 못했어요', noneN: n => `lg.com에 내용 없음 ${n}`, fReview: '검토 필요', aiChk: 'AI 확인 중', goDl: '확인하고 받기',
      okIn: '이대로 포함',
      rsFix: (n) => `${n}개 자동 수정 중`, rsFixAll: (n) => `PDP ${n}개를 자동으로 고치고 있어요`, undo: '되돌리기', undone: '뺐어요', rsNeed: (n) => `확인이 필요한 PDP가 ${n}개 있어요`, rsAll: (n) => `PDP ${n}개 모두 준비됐어요`, rv: '검토', redoN: (n) => `${n}개 다시 준비 중…`,
      rcCrawl: 'lg.com에서 다시 가져오는 중…', rcFetch: 'lg.com에서 이미지를 받는 중 · 자동으로 다시 시도 중…', rcDraw: 'PDP 다시 만드는 중…', rcWait: '재시도 대기 중…', rcHint: '성공하면 확인됨으로 바뀌어요', chk: '확인됨',
      allDone: '모두 확인했어요', colModel: '모델', colDesc: '설명', imgsN: (n) => `이미지 ${n}장`, moreRows: (n) => `+ ${n}행 더`, confirmDl: (n) => `${n}개 확인하고 받기` },
    de: { archive: 'PDP Clinic', stStart: 'Wird gestartet', stItems: n => `${n} Produkte`, stWrite: n => `KI-Zusammenfassungen · ${n}`, stRedo: n => `Erneut vorbereiten · ${n}`, w_cmp: 'Specs nicht verglichen', bCmp: 'Specs nicht mit LG.com verglichen', prepN: n => `${n} in Vorbereitung`, retryB: 'Erneut versuchen', rmS: 'Entfernen', viewAll: (n) => `Alle ${n} anzeigen`, moreBelow: 'Weitere unten', back: '← Zurück', prev: 'Zurück', next: 'Weiter', removedL: 'Aus Excel entfernt', fReady: 'Bereit', noLg: 'Kein Inhalt auf lg.com', sysL: 'Auf dem Server nicht vorbereitet · automatische Versuche fehlgeschlagen', sysN: n => `${n} auf dem Server nicht vorbereitet`, w_sumSys: 'Thai-Zusammenfassung auf dem Server nicht erstellt', noneN: n => `${n} ohne Inhalt auf lg.com`, fReview: 'Zu prüfen', aiChk: 'KI-Prüfung', goDl: 'Bestätigen & herunterladen',
      okIn: 'Passt · übernehmen',
      rsFix: (n) => (n === 1 ? `${n} wird automatisch korrigiert` : `${n} werden automatisch korrigiert`), rsFixAll: (n) => (n === 1 ? `${n} PDP wird automatisch korrigiert` : `${n} PDPs werden automatisch korrigiert`), undo: 'Rückgängig', undone: 'Entfernt', rsNeed: (n) => (n === 1 ? `${n} PDP muss geprüft werden` : `${n} PDPs müssen geprüft werden`), rsAll: (n) => (n === 1 ? `${n} PDP ist bereit` : `Alle ${n} PDPs sind bereit`), rv: 'Prüfen', redoN: (n) => (n === 1 ? `${n} wird neu vorbereitet…` : `${n} werden neu vorbereitet…`),
      rcCrawl: 'Wird erneut von lg.com geladen…', rcFetch: 'Bilder werden von lg.com geladen · automatischer neuer Versuch…', rcDraw: 'PDP wird neu erstellt…', rcWait: 'Wartet auf neuen Versuch…', rcHint: 'Bei Erfolg als geprüft markiert', chk: 'Geprüft',
      allDone: 'Alles geprüft', colModel: 'Modell', colDesc: 'Beschreibung', imgsN: (n) => (n === 1 ? '1 Bild' : `${n} Bilder`), moreRows: (n) => (n === 1 ? '+ 1 weitere Zeile' : `+ ${n} weitere Zeilen`), confirmDl: (n) => `${n} bestätigen & herunterladen` },
    ar: { archive: 'PDP Clinic', stStart: 'جارٍ البدء', stItems: n => `${n} منتجات`, stWrite: n => `جارٍ كتابة ملخصات الذكاء الاصطناعي · ${n}`, stRedo: n => `إعادة التجهيز · ${n}`, w_cmp: 'تعذّرت مقارنة المواصفات', bCmp: 'تعذّرت مقارنة المواصفات مع LG.com', prepN: n => `${n} قيد التجهيز`, retryB: 'إعادة المحاولة', rmS: 'إزالة', viewAll: (n) => `عرض الكل (${n})`, moreBelow: 'المزيد بالأسفل', back: '→ رجوع', prev: 'السابق', next: 'التالي', removedL: 'أُزيل من ملف Excel هذا', fReady: 'جاهز', noLg: 'لا محتوى على lg.com', sysL: 'تعذّر التجهيز على الخادم · فشلت المحاولات التلقائية', sysN: n => `${n} لم تُجهَّز على الخادم`, w_sumSys: 'تعذّر إنشاء الملخص بالتايلاندية على الخادم', noneN: n => `${n} بلا محتوى على lg.com`, fReview: 'بحاجة إلى مراجعة', aiChk: 'فحص بالذكاء الاصطناعي', goDl: 'تأكيد وتنزيل',
      okIn: 'سليم · تضمين',
      rsFix: (n) => `جارٍ إصلاح ${n} تلقائيًا`, rsFixAll: (n) => `جارٍ إصلاح ${n} PDP تلقائيًا`, undo: 'تراجع', undone: 'تمت الإزالة', rsNeed: (n) => `${n} PDP بحاجة إلى مراجعة`, rsAll: (n) => `جميع صفحات PDP جاهزة (${n})`, rv: 'مراجعة', redoN: (n) => `جارٍ تجهيز ${n} مجددًا…`,
      rcCrawl: 'جارٍ الجلب من lg.com مجددًا…', rcFetch: 'جارٍ جلب الصور من lg.com · إعادة المحاولة تلقائيًا…', rcDraw: 'جارٍ تجهيز PDP مجددًا…', rcWait: 'بانتظار إعادة المحاولة…', rcHint: 'يُعلَّم «تم التحقق» عند النجاح', chk: 'تم التحقق',
      allDone: 'تم التحقق من الكل', colModel: 'الطراز', colDesc: 'الوصف', imgsN: (n) => ({ one: 'صورة واحدة', two: 'صورتان', few: `${n} صور` })[new Intl.PluralRules('ar').select(n)] || `${n} صورة`, moreRows: (n) => `+ ${({ one: 'صف آخر', two: 'صفّان آخران', few: `${n} صفوف أخرى`, many: `${n} صفًا آخر` })[new Intl.PluralRules('ar').select(n)] || `${n} صف آخر`}`, confirmDl: (n) => `تأكيد ${n} وتنزيل` },
  };
  // 문제 문구 (2026-11-27 장혁 피드백 '단순하게'): 오른쪽 칸 맨 위 큰 한 문장 · 다섯 언어 같은 톤. w_* 는 그리드 칸 아래 짧은 글
  const TXP = {
    en: { cutHere: (n) => `Not in Excel from here · ${n} image${n === 1 ? '' : 's'}`, w_cut: (x) => `Shopee only shows the first ${x.used} image${x.used === 1 ? '' : 's'}`, bSumv: 'Numbers not on lg.com in the summary', bHid: 'In the PDP but not visible on lg.com', w_old: (n) => `LG.com content is ${n} day${n === 1 ? '' : 's'} old`, bOld: 'LG.com content is old · prepare again to compare with today’s page', txMore: 'More', txLess: 'Less', bImg: 'Missing lg.com image', bFetch: 'Couldn’t get images from lg.com · automatic retries failed', bLines: 'Missing lg.com text', bSum: 'Couldn’t create the Thai summary', bSpec: 'Missing lg.com spec table', bFail: "Couldn’t create the PDP", noOrig: 'Original image unavailable', noLocation: 'Can’t show where this is in the PDP', bSpecUnknown: 'Couldn’t verify lg.com specs', bPreview: 'Excel PDP needs to be prepared again', bLimit: 'Part of the Excel PDP was cut to fit Shopee limits',
      w_img: (n) => `${n} missing image${n === 1 ? '' : 's'}`, w_fetch: 'Couldn’t get images from lg.com', w_txt: (n) => `${n} missing line${n === 1 ? '' : 's'}`, w_spec: 'Missing spec table', w_sum: 'No Thai summary', w_label: 'No TIS label', bLabel: 'No product label photo (TIS) — TikTok needs it', nextP: 'Next' },
    th: { cutHere: (n) => `จากตรงนี้ไม่ได้ใส่ใน Excel · ${n} รูป`, w_cut: (x) => `Shopee แสดงเฉพาะ ${x.used} รูปแรก`, bSumv: 'ตัวเลขในสรุปไม่มีบน lg.com', bHid: 'อยู่ใน PDP แต่ไม่แสดงบน lg.com', w_old: (n) => `ข้อมูล LG.com เก่า ${n} วัน`, bOld: 'ข้อมูล LG.com เก่าแล้ว · เตรียมใหม่เพื่อเทียบกับหน้าวันนี้', txMore: 'ดูเพิ่มเติม', txLess: 'ย่อ', bImg: 'รูปจาก lg.com หายไป', bFetch: 'ดึงรูปจาก lg.com ไม่สำเร็จ · ลองใหม่อัตโนมัติแล้วไม่สำเร็จ', bLines: 'ข้อความจาก lg.com หายไป', bSum: 'สร้างสรุปภาษาไทยไม่สำเร็จ', bSpec: 'ตารางสเปกจาก lg.com หายไป', bFail: 'สร้าง PDP ไม่สำเร็จ', noOrig: 'โหลดรูปต้นฉบับไม่ได้', noLocation: 'ไม่ทราบตำแหน่งใน PDP', bSpecUnknown: 'เช็กสเปกจาก lg.com ไม่ได้', bPreview: 'ต้องเตรียม PDP สำหรับ Excel ใหม่', bLimit: 'PDP ใน Excel ถูกตัดบางส่วนตามข้อจำกัดของ Shopee',
      w_img: (n) => `รูปหายไป ${n} รูป`, w_fetch: 'ดึงรูปจาก lg.com ไม่สำเร็จ', w_txt: (n) => `ข้อความหายไป ${n} บรรทัด`, w_spec: 'ไม่มีตารางสเปก', w_sum: 'ไม่มีสรุปภาษาไทย', w_label: 'ไม่มีฉลาก มอก.', bLabel: 'ไม่มีรูปฉลากสินค้า (มอก.) — TikTok ต้องใช้', nextP: 'ถัดไป' },
    ko: { cutHere: (n) => `여기부터 Excel에 안 들어감 · 이미지 ${n}장`, w_cut: (x) => `Shopee에는 앞 ${x.used}장만 보여요`, bSumv: '요약글에 lg.com에 없는 숫자가 있어요', bHid: 'lg.com 화면에 안 보이는 문구가 PDP에 있어요', w_old: (n) => `${n}일 전 LG.com 내용`, bOld: 'LG.com 내용이 오래됐어요 · 오늘 화면과 비교하려면 다시 준비하세요', txMore: '더 보기', txLess: '접기', bImg: 'lg.com 원본 이미지가 빠졌어요', bFetch: 'lg.com에서 이미지를 못 받아왔어요 · 자동 재시도 실패', bLines: 'lg.com 원본 문구가 빠졌어요', bSum: '태국어 요약을 만들지 못했어요', bSpec: 'lg.com 원본 스펙 표가 빠졌어요', bFail: 'PDP를 만들지 못했어요', noOrig: '원본 이미지를 표시할 수 없어요', noLocation: 'PDP에서 위치를 찾을 수 없어요', bSpecUnknown: 'lg.com 원본 스펙을 확인할 수 없어요', bPreview: 'Excel용 PDP를 다시 준비해야 해요', bLimit: 'Shopee 제한 때문에 Excel에 PDP를 다 담지 못했어요',
      w_img: (n) => `빠진 이미지 ${n}장`, w_fetch: 'lg.com에서 이미지를 못 받아왔어요', w_txt: (n) => `빠진 문구 ${n}줄`, w_spec: '빠진 스펙 표', w_sum: '태국어 요약 없음', w_label: 'TIS 라벨 없음', bLabel: '제품 라벨 사진(TIS)이 없어요 — TikTok 필수', nextP: '다음' },
    de: { cutHere: (n) => `Ab hier nicht in Excel · ${n} ${n === 1 ? 'Bild' : 'Bilder'}`, w_cut: (x) => `Shopee zeigt nur ${x.used === 1 ? 'das erste Bild' : `die ersten ${x.used} Bilder`}`, bSumv: 'Zahlen in der Zusammenfassung fehlen auf lg.com', bHid: 'In der PDP, aber auf lg.com nicht sichtbar', w_old: (n) => `LG.com-Inhalt ist ${n} ${n === 1 ? 'Tag' : 'Tage'} alt`, bOld: 'LG.com-Inhalt ist veraltet · neu vorbereiten, um mit heute zu vergleichen', txMore: 'Mehr', txLess: 'Weniger', bImg: 'Bild von lg.com fehlt', bFetch: 'Bilder von lg.com nicht geladen · automatische Versuche fehlgeschlagen', bLines: 'Text von lg.com fehlt', bSum: 'Thailändische Zusammenfassung nicht erstellt', bSpec: 'Technische Daten von lg.com fehlen', bFail: 'PDP konnte nicht erstellt werden', noOrig: 'Originalbild nicht verfügbar', noLocation: 'Position in der PDP unbekannt', bSpecUnknown: 'Technische Daten von lg.com nicht prüfbar', bPreview: 'Excel-PDP muss neu vorbereitet werden', bLimit: 'Excel-PDP wegen Shopee-Limit gekürzt',
      w_img: (n) => (n === 1 ? `${n} Bild fehlt` : `${n} Bilder fehlen`), w_fetch: 'Bilder von lg.com nicht geladen', w_txt: (n) => (n === 1 ? `${n} Textzeile fehlt` : `${n} Textzeilen fehlen`), w_spec: 'Technische Daten fehlen', w_sum: 'Keine thailändische Zusammenfassung', w_label: 'Kein TIS-Etikett', bLabel: 'Kein Foto des Produktetiketts (TIS) — TikTok verlangt es', nextP: 'Weiter' },
    ar: { cutHere: (n) => `من هنا غير موجود في Excel · عدد الصور: ${n}`, w_cut: (x) => `‏Shopee يعرض أول ${x.used} من الصور فقط`, bSumv: 'أرقام في الملخص غير موجودة على lg.com', bHid: 'موجود في PDP وغير ظاهر على lg.com', w_old: (n) => `عمر محتوى LG.com بالأيام: ${n}`, bOld: 'محتوى LG.com قديم · أعد التجهيز للمقارنة بصفحة اليوم', txMore: 'المزيد', txLess: 'أقل', bImg: 'صورة lg.com مفقودة', bFetch: 'تعذّر جلب الصور من lg.com · فشلت إعادة المحاولة التلقائية', bLines: 'نص lg.com مفقود', bSum: 'لم يُنشأ الملخص بالتايلاندية', bSpec: 'جدول مواصفات lg.com مفقود', bFail: 'تعذّر إنشاء PDP', noOrig: 'الصورة الأصلية غير متاحة', noLocation: 'موضعها في PDP غير معروف', bSpecUnknown: 'تعذّر التحقق من مواصفات lg.com', bPreview: 'يلزم إعادة تجهيز PDP لملف Excel', bLimit: 'حدود Shopee اقتطعت جزءًا من PDP في Excel',
      w_img: (n) => ({ one: 'صورة مفقودة', two: 'صورتان مفقودتان', few: `${n} صور مفقودة` })[new Intl.PluralRules('ar').select(n)] || `${n} صورة مفقودة`, w_fetch: 'تعذّر جلب الصور من lg.com', w_txt: (n) => ({ one: 'سطر مفقود', two: 'سطران مفقودان', few: `${n} أسطر مفقودة`, many: `${n} سطرًا مفقودًا` })[new Intl.PluralRules('ar').select(n)] || `${n} سطر مفقود`, w_spec: 'جدول المواصفات مفقود', w_sum: 'لا يوجد ملخص بالتايلاندية', w_label: 'لا يوجد ملصق TIS', bLabel: 'لا توجد صورة ملصق المنتج (TIS) — مطلوبة في TikTok', nextP: 'التالي' },
  };
  // 신규 등록 · 예상 시간 (2026-11-30): 오래 걸리면 시작 전에 '모든 제품 준비까지 약 X' (신규 가져오기 + PDP 만들기, 사람의 Check 는 빼고)
  //   진행 중에는 등록 수 · 남은 시간. 시간 표기(분 · 시간 · 범위)는 bulk-i18n.js BULK_DUR
  const TXE = {
    en: {
      regFetch: 'Fetching products from LG.com',
      grpSearch: 'Search BU or product group', grpAllBu: 'All', grpAll: 'Select all', grpNone: 'Clear', grpOnlyNew: 'Only groups with new products', grpSum: (g, n) => `${g} ${g === 1 ? 'group' : 'groups'} · ${n.toLocaleString()} new`, grpRow0: 'No new products', grpEmpty: 'No matching product groups.',
      optAll: (n) => `Match all ${n.toLocaleString()} products`, optOwn: (n) => `Match ${n.toLocaleString()} existing CLIA products only`, optGrp: 'Match selected product groups', optBack: 'Back',
      grpT: (x) => `Ready in ${x}`, grpOwn: (n) => `${n.toLocaleString()} products already in CLIA · always included`, grpRow: (n, x) => `${n.toLocaleString()} new · ${x}`,
      grpNote: 'New products you don’t select stay unchanged this time. Upload the same file again later to do the rest.', grpStart: 'Start',
      estAll: (x) => `Ready in ${x}`,
      estMail: 'Want us to email you when it’s done?', estMailPh: 'name@lge.com', estBadMail: 'Enter a valid email address.',
      regEta: (d, n, x) => `Registered ${d.toLocaleString()} of ${n.toLocaleString()}` + (x ? ` · ${x} left` : '') },
    th: {
      regFetch: 'กำลังดึงสินค้าจาก LG.com',
      grpSearch: 'ค้นหา BU หรือกลุ่มสินค้า', grpAllBu: 'ทั้งหมด', grpAll: 'เลือกทั้งหมด', grpNone: 'ล้าง', grpOnlyNew: 'เฉพาะกลุ่มที่มีสินค้าใหม่', grpSum: (g, n) => `${g} กลุ่ม · ใหม่ ${n.toLocaleString()} รายการ`, grpRow0: 'ไม่มีสินค้าใหม่', grpEmpty: 'ไม่พบกลุ่มสินค้าที่ค้นหา',
      optAll: (n) => `จับคู่สินค้าทั้งหมด ${n.toLocaleString()} รายการ`, optOwn: (n) => `จับคู่เฉพาะ ${n.toLocaleString()} รายการที่มีใน CLIA`, optGrp: 'จับคู่เฉพาะกลุ่มสินค้าที่เลือก', optBack: 'กลับ',
      grpT: (x) => `สินค้าที่เลือกจะพร้อมให้ตรวจในอีก${x}`, grpOwn: (n) => `สินค้าที่มีใน CLIA ${n.toLocaleString()} รายการ · รวมไว้เสมอ`, grpRow: (n, x) => `ใหม่ ${n.toLocaleString()} · ${x}`,
      grpNote: 'แถวใหม่ที่ไม่ได้เลือกจะคงเดิมในรอบนี้ อัปโหลดไฟล์เดิมอีกครั้งภายหลังเพื่อทำส่วนที่เหลือ', grpStart: 'เริ่ม',
      estAll: (x) => `สินค้าทั้งหมดจะพร้อมให้ตรวจในอีก${x}`,
      estMail: 'ให้ส่งอีเมลแจ้งเมื่อเสร็จไหม?', estMailPh: 'name@lge.com', estBadMail: 'โปรดกรอกอีเมลให้ถูกต้อง',
      regEta: (d, n, x) => `ลงทะเบียนแล้ว ${d.toLocaleString()} จาก ${n.toLocaleString()}` + (x ? ` · เหลืออีก${x}` : '') },
    ko: {
      regFetch: 'LG.com에서 제품을 가져오고 있어요',
      grpSearch: 'BU·제품군 검색', grpAllBu: '전체', grpAll: '전체 선택', grpNone: '선택 해제', grpOnlyNew: '신규 제품 있는 것만 보기', grpSum: (g, n) => `제품군 ${g}개 · 신규 ${n.toLocaleString()}개`, grpRow0: '신규 없음', grpEmpty: '일치하는 제품군이 없어요.',
      optAll: (n) => `전체 ${n.toLocaleString()}개 제품 매칭`, optOwn: (n) => `CLIA에 있는 제품 ${n.toLocaleString()}개만 매칭`, optGrp: '선택한 제품군만 매칭', optBack: '뒤로',
      grpT: (x) => `선택한 제품을 준비하는 데 ${x} 걸려요`, grpOwn: (n) => `CLIA에 있는 제품 ${n.toLocaleString()}개는 항상 포함돼요`, grpRow: (n, x) => `신규 ${n.toLocaleString()}개 · ${x}`,
      grpNote: '선택하지 않은 신규 행은 이번에는 그대로 둬요. 같은 파일을 다시 올리면 남은 것만 다시 보여 드려요.', grpStart: '시작',
      estAll: (x) => `모든 제품을 준비하는 데 ${x} 걸려요`,
      estMail: '끝나면 메일로 알려 드릴까요?', estMailPh: 'name@lge.com', estBadMail: '메일 주소를 확인해 주세요.',
      regEta: (d, n, x) => `${n.toLocaleString()}개 중 ${d.toLocaleString()}개 등록했어요` + (x ? ` · ${x} 남음` : '') },
    de: {
      regFetch: 'Produkte werden von LG.com abgerufen',
      grpSearch: 'BU oder Produktgruppe suchen', grpAllBu: 'Alle', grpAll: 'Alle auswählen', grpNone: 'Auswahl aufheben', grpOnlyNew: 'Nur Gruppen mit neuen Produkten', grpSum: (g, n) => `${g} ${g === 1 ? 'Gruppe' : 'Gruppen'} · ${n.toLocaleString()} neu`, grpRow0: 'keine neuen Produkte', grpEmpty: 'Keine passenden Produktgruppen.',
      optAll: (n) => (n === 1 ? `${n.toLocaleString()} Produkt zuordnen` : `Alle ${n.toLocaleString()} Produkte zuordnen`), optOwn: (n) => (n === 1 ? `Nur das ${n.toLocaleString()} CLIA-Produkt zuordnen` : `Nur die ${n.toLocaleString()} CLIA-Produkte zuordnen`), optGrp: 'Nur bestimmte Produktgruppen zuordnen', optBack: 'Zurück',
      grpT: (x) => `In ${x} sind die gewählten Produkte bereit zur Prüfung`, grpOwn: (n) => (n === 1 ? `${n.toLocaleString()} Produkt schon in CLIA · immer dabei` : `${n.toLocaleString()} Produkte schon in CLIA · immer dabei`), grpRow: (n, x) => `${n.toLocaleString()} neu · ${x}`,
      grpNote: 'Nicht gewählte neue Zeilen bleiben diesmal unverändert. Für den Rest laden Sie dieselbe Datei später erneut hoch.', grpStart: 'Starten',
      estAll: (x) => `In ${x} sind alle Produkte bereit zur Prüfung`,
      estMail: 'Sollen wir Ihnen eine E-Mail schicken, wenn alles fertig ist?', estMailPh: 'name@lge.com', estBadMail: 'Bitte geben Sie eine gültige E-Mail-Adresse ein.',
      regEta: (d, n, x) => `${d.toLocaleString()} von ${n.toLocaleString()} registriert` + (x ? ` · noch ${x}` : '') },
    ar: {
      regFetch: 'جارٍ جلب المنتجات من LG.com',
      grpSearch: 'ابحث عن BU أو مجموعة منتجات', grpAllBu: 'الكل', grpAll: 'تحديد الكل', grpNone: 'مسح', grpOnlyNew: 'المجموعات التي بها منتجات جديدة فقط', grpSum: (g, n) => `${({ one: 'مجموعة واحدة', two: 'مجموعتان', few: `${g} مجموعات` })[new Intl.PluralRules('ar').select(g)] || `${g} مجموعة`} · ${n.toLocaleString()} جديد`, grpRow0: 'لا منتجات جديدة', grpEmpty: 'لا توجد مجموعات منتجات مطابقة.',
      optAll: (n) => `مطابقة كل المنتجات (${n.toLocaleString()})`, optOwn: (n) => `مطابقة منتجات CLIA الحالية فقط (${n.toLocaleString()})`, optGrp: 'مطابقة مجموعات المنتجات المحددة', optBack: 'رجوع',
      grpT: (x) => `يستغرق تجهيز المنتجات المختارة ${x}`, grpOwn: (n) => `منتجات موجودة في CLIA: ${n.toLocaleString()} · مشمولة دائمًا`, grpRow: (n, x) => `${n.toLocaleString()} جديد · ${x}`,
      grpNote: 'تبقى الصفوف الجديدة التي لم تخترها كما هي هذه المرة. ارفع الملف نفسه لاحقًا لإكمال الباقي.', grpStart: 'بدء',
      estAll: (x) => `يستغرق تجهيز كل المنتجات ${x}`,
      estMail: 'هل نرسل إليك بريدًا عند الانتهاء؟', estMailPh: 'name@lge.com', estBadMail: 'أدخل بريدًا إلكترونيًا صحيحًا.',
      regEta: (d, n, x) => `تم تسجيل ${d.toLocaleString()} من ${n.toLocaleString()}` + (x ? ` · يتبقى ${x}` : '') },
  };
  // Review (2026-12-01, bulk-review.js 의 BULK_RV_TX): 승인 · 수정 요청 · 삭제 · 상태 · 이력 문구
  const RV = () => window.BULK_RV_TX || {};
  const tOf = (L) => Object.assign({}, TX.en, TXD.en, TXP.en, TXE.en, RV().en || {}, TX[L] || {}, TXD[L] || {}, TXP[L] || {}, TXE[L] || {}, RV()[L] || {});
  // 초 → '약 3시간' · '약 2~4시간' (bulk-i18n.js BULK_DUR — 예전 화면의 내보내기 팝업과 같은 표기)
  const fmtDur = (T, e, sure) => (window.BULK_DUR ? window.BULK_DUR.fmt(C.core.L, e, sure) : '');
  const pctText = (p) => `${p < 10 ? (Math.floor(p * 10) / 10).toFixed(1) : Math.floor(p)}%`;   // 10% 미만은 소수 한 자리 (오래 걸리는 작업에서도 움직임이 보이게)
  const sureOf = (e) => !!(window.BULK_DUR && window.BULK_DUR.sure(e));   // 근거가 충분하면 범위 없이 가운데 값
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const DN = '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>';
  const CK = '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>', XX = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  let C = null;   // { core, T, job, units, idx, skip, el }

  const modelOf = (r) => (r.p && r.p.model) || String(r.parentSku || r.sku || '').split('.')[0] || String(r.name || '').slice(0, 40) || '—';

  // Status is optional. The server only supplies verified public PDP matches.
  function classify(core) {
    const { S, d } = core;
    const hasStatus = !!d.cols?.status;
    const live = [], skip = [];
    for (const r of [...S.ok, ...S.reg, ...S.skip]) {
      if (S.clinic && !S.clinic.has(String(r.id || '').trim())) continue;   // PDP Clinic 에서 고른 상품만 (2026-12-03) — 나머지 행은 엑셀 원본 그대로
      const isProduct = ['clia', 'new', 'bundle'].includes(r.kind);
      const eligible = !hasStatus || /^(live|active)(\s*\(\d+\))?$/i.test(String(r.status || '').trim());   // TikTok 'Live(1)'
      if (eligible && isProduct) live.push(r);
      else skip.push({ r, model: modelOf(r), status: eligible ? 'unmatched' : r.status || 'unknown' });
    }
    const models = new Map();
    for (const x of skip) {
      const k = x.model.toUpperCase() + ':' + x.status;
      if (!models.has(k)) models.set(k, { model: x.model, status: x.status, rows: 0 });
      models.get(k).rows++;
    }
    return { live, skip, models: [...models.values()], by: hasStatus ? 'status' : 'match', asOf: '' };
  }

  // ── 화면 틀 ──
  function steps(core, step) {
    const T = C.T;
    let st = document.getElementById('ckSteps');
    if (!st) { st = document.createElement('div'); st.id = 'ckSteps'; st.className = 'ck-steps'; document.querySelector('.hd').after(st); }
    const labels = C.share ? [[T.steps[3], 3]] : T.steps.map((x, i) => [x, i]);   // 공유 링크로 연 화면은 Review 만
    st.innerHTML = labels.map(([x, i]) => `<span class="ck-st ${i < step ? 'ck-d' : i === step ? 'ck-o' : ''}">${core.esc(x)}</span>`).join('<span class="ck-sep">›</span>');
  }
  // 지금 화면 정리 (주소 이동 · 뒤로 가기로 다른 화면을 그리기 전에): 각 화면이 C.off 에 정리 함수를 둔다
  function stop() { const f = C && C.off; if (C) C.off = null; if (f) try { f(); } catch (_) {} }
  // 주소 (bulk-review.js BulkNav): 단계 · 작업 · 보기 상태. push 면 뒤로 가기 한 칸
  const nav = (st, push) => { if (window.BulkNav) BulkNav.patch(st, push); };
  function frame(core, step, full) {   // full: 화면 전체 틀 (검수 · 끝 · 완료 — 버튼 줄이 늘 같은 자리)
    steps(core, step);
    document.querySelector('.body').classList.add('hidden');
    let el = document.getElementById('ck');
    if (!el) { el = document.createElement('div'); el.id = 'ck'; el.className = 'ck'; document.querySelector('.body').after(el); }
    el.classList.toggle('ck-full', step === 2 || step === 3 || !!full);
    return el;
  }
  const units = (j) => {   // 한 제품 = 같은 제품의 행들 (진행 막대 · 건너뜀 수와 같은 단위)
    const m = new Map();
    for (const it of j.items || []) { const k = it.bundle ? 'b:' + it.row : it.slug || it.url || 'r:' + it.row; if (!m.has(k)) m.set(k, []); m.get(k).push(it); }
    return j.group ? [...m].map(([k, u]) => tabbed(k, u)) : [...m.values()];
  };
  // ── 통합 업로드 (2026-12-23, bulk-group.js · bulk-uni.js): 한 제품에 마켓플레이스마다의 행이 함께 있다 (item.channel · diff · cut) ──
  //   화면은 늘 u[0] 을 그린다 → 고른 마켓플레이스 탭의 행을 맨 앞에 둔다. 고르지 않았으면 잘리는 곳이 먼저 (어디까지 들어가는지 보이게)
  const G_ = () => !!(C && C.job && C.job.group);
  const U = () => window.BulkUni, UT = () => U().tx(C.core.L);
  const chsOf = (u) => [...new Set(u.map((x) => x.channel))];
  function tabbed(k, u) {
    if (chsOf(u).length < 2) return u;
    const w = (C && C.tab && C.tab.get(k)) || (C && u.some((x) => x.channel === C.pref) && C.pref) || (u.find((x) => x.cut) || {}).channel;
    return w && u[0].channel !== w && u.some((x) => x.channel === w) ? [...u.filter((x) => x.channel === w), ...u.filter((x) => x.channel !== w)] : u;
  }
  const prefer = (ch) => { C.pref = ch || ''; C.tab = null; C.units = units(C.job); };
  const noDec = (x) => !!x.empty || sysHold([x]);   // 사람이 정할 것이 없는 행 (lg.com 에 내용 없음 · 서버에서 준비하지 못함)
  const undecided = (u) => u.filter((x) => !x.check && !noDec(x));
  const kept = (u) => { if (!G_()) return u; const a = u.filter((x) => x.check !== 'removed' && !noDec(x)); return a.length ? a : u; };   // 막힘 · 통과는 남은 행만 본다
  const okRow = (x) => x.status === 'ok' && !x.retrying && !x.fixing && !x.check?.match(/^(ok|removed)$/) && !noDec(x) && !(x.ai || []).some((a) => !a.ok && a.blocked);
  /** 이 결정을 보낼 행. 통합이 아니면 그 제품의 행 모두 (예전 그대로). chs: 고른 마켓플레이스 — 없으면(여러 제품을 한 번에) 아직 정하지 않은 곳 먼저 */
  function rowsFor(u, action, chs) {
    if (!G_()) return u;
    const un = undecided(u), a = chs ? u.filter((x) => chs.includes(x.channel)) : ['ok', 'changes'].includes(action) && un.length ? un : u;
    return a.filter((x) => (action === 'ok' ? okRow(x) : action === 'undo' ? !!x.check : action === 'retry' ? x.check !== 'removed' : x.check !== 'removed' && !noDec(x)));
  }
  // 열어 본 것: 마켓플레이스마다 다르거나 잘리는 제품은 그 화면을 본 뒤에 승인한다. 내용이 바뀌면 다시 (서버 bulk-group.js checkAction 과 같은 규칙)
  const seenKey = () => 'clia-uni-seen-' + (C.share || C.job.id), markOf = (x) => (x.contentDigest || '') + (x.hash || '');
  function seen() { if (!C.seen) { let o = {}; try { o = JSON.parse(sessionStorage.getItem(seenKey())) || {}; } catch (_) {} C.seen = new Map(Object.entries(o)); } return C.seen; }
  const isSeen = (x) => seen().get(String(x.row)) === markOf(x);
  function sawTab(u) {
    if (!G_() || !C.job.id && !C.share) return;
    const d = u.some((x) => x.diff), m = seen(); let n = 0;
    for (const x of u) if (x.status === 'ok' && !isSeen(x) && (x.channel === u[0].channel || (!d && !x.cut))) { m.set(String(x.row), markOf(x)); n++; }
    if (n) try { sessionStorage.setItem(seenKey(), JSON.stringify(Object.fromEntries(m))); } catch (_) {}
  }
  /** 승인 전에 열어 봐야 하는데 아직 안 본 행 */
  function unseen(u) {
    if (!G_()) return [];
    const need = u.filter((x) => x.status === 'ok' && !['ok', 'removed'].includes(x.check));
    return u.some((x) => x.diff && x.check !== 'removed') || need.some((x) => x.cut) ? need.filter((x) => !isSeen(x)) : [];
  }
  // 마켓플레이스 하나의 상태 (칸의 표시 · 적용할 곳)
  const stOf = (a) => (isRemoved(a) ? 'removed' : isChg(a) ? 'changes' : isOk(a) ? 'approved' : empty(a) ? 'none' : 'pending');
  const uDone = (u) => u.every((x) => x.status === 'ok' || x.status === 'failed' || x.status === 'cancelled');

  function prepView(core) {
    const T = C.T, e = core.esc, j = C.job, us = j ? units(j) : null;
    const total = us ? us.length : C.liveN, done = us ? us.filter(uDone).length : 0;
    const sk = C.skip;
    const el = frame(core, 1);
    el.innerHTML = `<div class="ck-wrap"><div class="ck-card">
      <div class="ck-file"><svg viewBox="0 0 24 24"><path d="M4 3h11l5 5v13H4z"/><path d="M15 3v5h5"/></svg><b>${e(C.fileName)}</b><span>${e(T.rows(C.rowsN))}</span></div>
      ${total ? `<div class="ck-pt">${e(T.prep(done, total))}<span>${e(T.liveP)}</span></div><div class="ck-bar"><i style="width:${total ? done / total * 100 : 0}%"></i></div>` : `<div class="ck-pt">${e(T.none)}</div>`}
      ${sk.n ? `<div class="ck-skip">${e(T.skip(sk.n))} ${sk.models.length ? `<a href="#" id="ckView">${e(C.open ? T.hide : T.view)}</a>` : ''}</div>
        ${C.open ? `<div class="ck-sl"><div class="ck-slh">${e(T.skipRows(sk.rows))}</div>${sk.models.map((x) => `<div><span>${e(x.model)}</span><span class="ck-m">${e(x.status === 'unmatched' ? T.unmatched : x.status === 'unknown' ? T.unknown : x.status || T.notLive)}${x.rows > 1 ? ` · ${e(T.rows(x.rows))}` : ''}</span></div>`).join('')}</div>` : ''}` : ''}
    </div></div>`;
    const v = document.getElementById('ckView'); if (v) v.onclick = (ev) => { ev.preventDefault(); C.open = !C.open; prepView(core); };
  }

  // ── Check: 전체 그리드 (2026-11-28 결정 · 예시 A — 덱 · 양쪽 더미를 대신) ──
  // 처음부터 모든 제품이 한 그리드에 칸으로 있고, 서버(bulk-jobs.js CONTENT_CONC)의 결과가 닿는 대로 그 칸만 스캔 띠가 한 번 훑는다 →
  // 통과 칸엔 표시를 두지 않고(11/28), 검토 필요는 빨간 테두리 + 문제 자리 빨간 칸(PDP 를 그 자리까지 내려 둠). 연출 때문에 기다리게 하지 않는다 — 몰리면 간격을 줄인다.
  // 위 고정 줄: 가운데 큰 숫자(진행 중엔 'AI 확인 중 n / N' + 얇은 막대) · 버튼은 늘 같은 자리(끝 쪽) — '검토 N' · '확인하고 받기'.
  // 사람이 정할 것은 목록으로 늘어놓지 않는다 (2026-11-28 장혁 피드백): 하나씩 검수 화면(viewer 'review') — 가운데 큰 카드 · 비교 칸 · 위 고정 버튼 셋,
  // 하나 정하면 다음으로. 돌아가기는 그리드로, 다 정하면 끝 화면(확인하고 받기).
  // 결과 화면 (2026-11-28 장혁 시안 확정): 첫 판이 끝나면 바로(자동 재시도를 기다리지 않음 — 운영 140개에서 4분 반을 헛기다림) 장면이 바뀐다 —
  // 그리드는 사라지고 확인이 필요한 PDP 만 위쪽에 큰 칸으로 한 줄(문제 자리까지 내려 둠 · 빨간 칸), 가운데 위 '확인이 필요한 PDP 6개'(검정 · 숫자와 글 같은 크기)
  // 바로 아래 가운데 버튼 하나 '검토' — 다음 화면(검수 화면)의 'n / N' · 버튼 줄과 같은 자리. 저절로 넘어가지 않음(Enter 도). 0개면 '모두 준비됨' + 확인하고 받기.
  // 모션: 스프링(stiffness 260 · damping 26, 라이브러리 없이 linear() 이징)으로 아주 조금 올라옴 — PDP 14px(50ms 차례) · 머리글 8px · 검수 화면 가운데 카드 16px.
  // 자동 재시도 중인 것도 그 줄에 — 확인이 필요 없을 수도 있어 그림 위에 분명히: 썸네일을 어둡게 · 살짝 흐리게 덮고 정가운데 흰 글로 지금 하는 일(lg.com 다시 크롤 ·
  // PDP 다시 그림 · 차례 기다림) + '성공하면 확인됨'(장혁 피드백). 찾은 문제는 다른 칸처럼 칸 아래. 다시 크롤 · 그림 중이면 밝은 띠가 천천히 반복해 훑는다(보이는 칸만, 글 뒤).
  // 계속 물어보다 통과하면 가운데 ✓ 확인됨(덮개가 걷히며) → 줄에서 빠지고 숫자가 줄어든다(다 빠지면 '모두 준비됨').
  // 결과 화면은 한 번만 (돌아온 뒤엔 위 '검토' 버튼으로).
  // 칸을 누르면 그 제품의 자세히 보기(viewer 'all'), 돌아오면 같은 상태.
  // 자동 재시도는 서버가 뒤에서 — 고쳐지면 그 칸이 준비됨으로 옮겨 간다. 100~300개여도 부드럽게: 작은 미리보기 앞 몇 장만 · lazy, 연출은 보이는 몇십 개만.
  const small = (u) => String(u || '').replace('/media/slices/', '/media/slices-p/');
  // 하나씩 보기 카드 (2026-12-02): 카드 폭 × 화면 배율이 400 을 넘으면(2배 화면에서 카드 ~940px) 폭 1000 WebP — 400 JPEG 은 늘어나 뭉개짐 (slice-preview.js m)
  const big = (u) => String(u || '').replace('/media/slices/', '/media/slices-m/');
  const needBig = (cw) => cw * (window.devicePixelRatio || 1) > 400;
  // 그리드 칸은 더 작게 (2026-12-01): 폭 320 WebP — 400 JPEG 의 1/3쯤. 검수 카드 · 자세히 보기는 small 그대로
  const tiny = (u) => String(u || '').replace('/media/slices/', '/media/slices-t/');
  const ukey = (u) => (u[0].bundle ? 'b:' + u[0].row : u[0].slug || u[0].url || 'r:' + u[0].row);
  // 제품군 (2026-12-08): 서버가 lg.com 주소로 정한 BU · 제품군 (bulk-catalog.js classifyUrl — 허브 목록 · Check 시작 화면과 같은 분류, bulk-jobs.js groupOf)
  const grpName = (g) => { const N = ((window.BULK_TX || {})[C.core.L] || (window.BULK_TX || {}).en || {}).grp || {}; return N[g] || g || ''; };
  const typeOf = (u) => { const p = u[0].path; return p && p.length > 2 ? p[p.length - 1] : familyOf(u); };   // 카드 · 하나씩 보기의 분류 = LG.com 계층의 가장 자세한 이름 (2026-12-24)
  function familyOf(u) { const g = u[0].grp; return g && g !== 'Other' ? grpName(g) : ''; }
  // 서버에서 준비하지 못한 행(sys, 2026-12-07)은 '실패'가 아니라 시스템 상태 — 사람이 정할 문제로 세지 않는다
  const aiOne = (u) => (u[0].empty ? [] : u[0].status === 'failed' ? [u[0].sys ? { k: 'fail', ok: false, sys: true, gaveUp: true, blocked: true } : { k: 'fail', ok: false, msg: u[0].error }] : u[0].ai || []);
  // 통합: 마켓플레이스마다 한 행씩 모은다. 일부에만 있는 것은 이름을 붙인다 (why)
  const aiRows = (u) => {
    if (!G_() || u.length < 2) return aiOne(u);
    const a = kept(u), chs = chsOf(a), m = new Map();
    for (const c of chs) for (const x of aiOne([a.find((y) => y.channel === c)])) { const k = JSON.stringify(x); if (m.has(k)) m.get(k).chs.push(c); else m.set(k, { ...x, chs: [c] }); }
    return [...m.values()].map((x) => (x.chs.length === chs.length ? { ...x, chs: null } : x));
  };
  // 이미지: 슬라이스에서 못 가져온 것이나 크롤에서 빠진 것이나 사람 눈에는 같은 '빠진 이미지'
  const whyImg = (x) => C.T.w_img(x.n);
  const shown = (x) => !x.ok && !(x.sys && !x.gaveUp);   // 서버가 아직 다시 받는 중인 이미지는 문제로 적지 않는다 (2026-12-07)
  const why = (x) => (x.chs && x.chs.length ? U().names(x.chs) + ': ' : '') + why1(x);
  const why1 = (x) => ({ img: () => whyImg(x), txt: () => C.T.w_txt(x.n), sum: () => (x.sys ? C.T.w_sumSys : C.T.w_sum), spec: () => (x.sys ? C.T.w_cmp : x.unknown ? C.T.bSpecUnknown : C.T.w_spec), preview: () => C.T.bPreview, n12: () => (x.all > x.used ? C.T.w_cut(x) : C.T.bLimit), sumv: () => C.T.bSumv, hid: () => C.T.bHid, old: () => C.T.w_old(x.n), label: () => C.T.w_label, fetch: () => C.T.w_fetch, fail: () => (x.sys ? C.T.sysL : C.T.w_fail), redo: () => (x.sys ? C.T.sysL : C.T.w_fail) }[x.k] || (() => x.k))();   // 실패 이유: 서버의 기술 오류 문구(영어)는 화면에 내지 않는다 — 로그 · 작업 기록에만 (2026-11-28)
  const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; } };
  const EZ = { out: 'cubic-bezier(.16,1,.3,1)', p3out: 'cubic-bezier(.33,1,.68,1)', p3in: 'cubic-bezier(.32,0,.67,0)', io: 'cubic-bezier(.45,0,.55,1)' };
  const busy = (u) => u.some((x) => x.status === 'working' || x.retrying || x.fixing);   // fixing: Fix 저장 뒤 다시 준비 중 (2026-12-08)
  const quiet = (u) => busy(u) && u.every((x) => x.status !== 'working' && !x.retrying && (!x.fixing || x.missing));   // 사람이 넣기 · 빼기 · 옮기기를 한 뒤 그림만 새로 그리는 중 (bulk-missing.js) — 이어서 고칠 수 있다
  // 자동 재시도에서 지금 하는 일 (2026-11-28, 서버 retryLater 가 it.redo 를 둔다): crawl lg.com 다시 크롤 · draw PDP 다시 그림 · 없으면 차례 기다림. 사람이 누른 '다시 준비'는 null
  //   fetch (2026-12-07): 서버가 lg.com 이미지를 다시 받는 중 — 제작자가 정할 것이 아니라 '준비 중'
  const redoOf = (u) => { const it = u.find((x) => x.retrying); return !it ? null : it.redo === 'crawl' || it.redo === 'draw' || it.redo === 'fetch' ? it.redo : 'wait'; };
  const redoLine = (u) => ({ crawl: C.T.rcCrawl, draw: C.T.rcDraw, fetch: C.T.rcFetch, wait: C.T.rcWait }[redoOf(u)] || C.T.redoing);
  const settled = (u) => u.every((x) => x.status === 'ok' || x.status === 'failed' || x.status === 'cancelled');
  // 시스템 항목(요약을 못 만듦 등 — 막지 않는 것)은 통과를 막지 않는다. 막는 시스템 항목은 sysHold (아래)
  const passed = (u) => !busy(u) && kept(u).every((x) => x.status === 'ok') && aiRows(u).every((x) => x.ok || (x.sys && !x.blocked));
  //   통합: 마켓플레이스마다 따로 정할 수 있다 — 정할 것이 남지 않았을 때 승인 · 뺌, 하나라도 수정 요청이면 수정 요청
  const isRemoved = (u) => (G_() ? u.some((x) => x.check === 'removed') && u.every((x) => x.check === 'removed' || noDec(x)) : u.every((x) => x.check === 'removed'));
  // 사람이 정할 것 없음: lg.com 에 내용 없음(2026-11-28) 또는 서버에서 준비하지 못함(sysHold, 2026-12-07) — 엑셀 행은 그대로
  //   서버 쪽 이유(자원 · 받기 · 재시작)로 끝내 준비하지 못한 것은 제작 문제가 아니다: 승인 · 수정 요청 · 'AI 확인 필요' 수에서 빠지고 시스템 상태 한 줄만
  const sysHold = (u) => !busy(u) && u.every((x) => (x.status === 'failed' ? !!x.sys
    : x.status === 'ok' && (x.ai || []).some((a) => !a.ok && a.sys && a.blocked) && (x.ai || []).every((a) => a.ok || a.sys || a.k === 'n12')));
  const empty = (u) => (G_() && u.length > 1 ? u.every(noDec) : u.every((x) => x.empty) || sysHold(u));
  const isOld = (u) => !busy(u) && !isRemoved(u) && aiRows(u).some((x) => x.k === 'old' && !x.ok);   // lg.com 내용이 오래됨 (2026-12-23) — 승인된 제품도 이유와 [다시 준비]를 보인다
  const noneL = (u) => { if (!sysHold(u)) return C.T.noLg; const x = aiRows(u).find((a) => !a.ok && a.sys && a.blocked); return x ? why(x) : C.T.sysL; };
  // 막지 않는 시스템 상태 한 줄 (자동 재시도 뒤, 2026-12-07): 스펙 비교 못 함 · 요약 못 만듦 — 승인은 그대로, 'AI 확인 필요'는 아님
  const sysNote = (u) => (busy(u) ? null : aiRows(u).find((x) => !x.ok && x.sys && x.gaveUp && !x.blocked) || null);
  const isOk = (u) => (G_() ? u.some((x) => x.check === 'ok') && u.every((x) => x.check === 'ok' || x.check === 'removed' || noDec(x)) : u.every((x) => x.check === 'ok'));
  const isChg = (u) => (G_() ? u.some((x) => x.check === 'changes') : u.every((x) => x.check === 'changes'));   // 수정 요청 (Review, 2026-12-01) — 사람이 정한 것 · 이번 엑셀엔 원래 내용
  /** 승인 방식: 'single' 개별 확인 · 'bulk' 일괄 확인 · '' 체크 기록 없음 (이 기능 전 · 받기 전 한 번에 확인) — 승인한 것만 */
  const checkModeOf = (u) => (u.every((x) => x.check === 'ok' && x.checkMode === u[0].checkMode) && u[0].checkMode) || '';

  const rel = (el) => { const a = el.getBoundingClientRect(), b = C.dk.root.getBoundingClientRect(); return { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height }; };
  function problems(it) {
    if (it.empty) return [];
    if (it.status === 'failed') return it.sys ? [] : [{ kind: 'fail' }];   // 서버에서 준비하지 못함은 문제 자리가 아니다
    const out = [];
    for (const check of it.ai || []) {
      if (check.ok) continue;
      if (check.k === 'img') {
        const broken = (check.at || []).filter((b) => !b.lgGone);
        for (const b of broken) out.push({ kind: 'img', src: b.src, regions: b.regions || [b] });
        const missing = check.issues || (check.src || []).map((src) => ({ src }));
        for (const issue of missing) out.push({ kind: 'img', ...issue });
        if ((check.bad || 0) > broken.length || (check.lg || 0) > missing.length || (!broken.length && !missing.length)) {
          out.push({ kind: 'img' });
        }
      } else if (check.k === 'fetch') {
        if (check.gaveUp) out.push({ kind: 'fetch' });   // 시스템 상태 (자동 재시도를 다 하고도 못 받음) — 위치 표시 없음
      } else if (check.k === 'spec' && check.sys) {
        if (check.gaveUp) out.push({ kind: 'cmp' });   // 스펙 비교 못 함 (시스템 · 자동 재크롤 뒤) — 위치 표시 없음
      } else if (check.k === 'txt' || check.k === 'spec' || check.k === 'sum' || check.k === 'preview' || ['n12', 'label', 'sumv', 'hid', 'old'].includes(check.k)) {
        if (check.k === 'n12' && check.all > check.used) {   // 잘리는 자리: 마지막으로 들어가는 장의 아래 끝에 굵은 선 (2026-12-23)
          out.push({ kind: 'n12', lines: [C.T.w_cut(check)], regions: [{ slice: check.used, y: 0.999, h: 0.001, kind: 'gone' }] });
          continue;
        }
        const kind = check.k === 'txt' ? 'lines' : check.unknown && check.k === 'spec' ? 'specUnknown' : check.k;
        const issues = check.issues && check.issues.length ? check.issues : [{ lines: check.lines }];
        for (const issue of issues) out.push({ kind: check.k === 'spec' && issue.unknown ? 'specUnknown' : kind, ...issue });
      }
    }
    // 사람이 고른 이미지 (2026-12-24): 무엇을 뺐는지 + 다시 고르기. 문제가 아니라 안내 (pick)
    const took = BulkImages.outOf(it); if (took.length && !out.some((p) => p.kind === 'n12')) out.push({ kind: 'pick', lines: [BulkImages.tx(C.core.L).took(took)] });
    return out;
  }

  const pdpImgs = it => it.imgs || [];
  // Shopee 이미지 한도로 엑셀에 안 들어가는 장들 (2026-12-23 장혁님: 어디까지 잘리는지 표시가 없다) → 주소 목록
  //   그려 둔 묶음에는 전부 남아 있다. 이름이 차례(slice-01 · 02 …)라 마지막으로 쓴 장 다음 번호부터. 차례가 다르면 그리지 않는다
  function cutImgs(it) {
    const x = (it.ai || []).find((a) => a.k === 'n12' && a.all > a.used); if (!x) return [];
    const used = new Set(pdpImgs(it)), out = new Set(BulkImages.outOf(it));   // 사람이 뺀 장(bulk-images.js)은 잘린 것이 아니다
    return BulkImages.all(it).filter((y) => !used.has(y.src) && !out.has(y.n)).map((y) => y.src);
  }
  // 카드의 잘리는 부분: 안내 띠 + 흐린 그림. .ck-imgs 밖에 둔다 — 주석 · 문제 자리는 엑셀에 들어가는 장만 기준으로 잰다
  function cutHtml(it, esc) {
    const cut = cutImgs(it); if (!cut.length) return '';
    return `<div class="ck-cut"><div class="ck-cut-h">${esc(C.T.cutHere(cut.length))}</div><div class="ck-cut-i">${cut.map((src) => `<img src="${esc(big(src))}" alt="" loading="lazy" decoding="async">`).join('')}</div></div>`;
  }
  // 문제 자리 (issues[].regions — 몇 번째 장 slice · y · h · x · w, 장 안의 비율): 장마다 [{ i: 문제 번호, … }]. 검수 카드 · 그리드 칸이 같이 쓴다
  function regionsBySlice(issues, n) {
    const out = Array.from({ length: n }, () => []);
    issues.forEach((issue, i) => {
      for (const r of issue.regions || []) {
        if (!out[r.slice - 1] || !Number.isFinite(r.y) || !Number.isFinite(r.h) ||
            r.y < 0 || r.y >= 1 || r.h <= 0 || r.h > 1) continue;
        const x = r.x ?? 0, w = r.w ?? 1;
        if (!Number.isFinite(x) || !Number.isFinite(w) || x < 0 || w <= 0 || x + w > 1.00001) continue;
        out[r.slice - 1].push({ i, kind: issue.kind, gone: r.kind === 'gone', y: r.y, h: r.h, x, w });
      }
    });
    return out;
  }
  // ── 설명 글 (2026-12-14 장혁님): 엑셀 설명 칸의 글 부분 그대로 — 그림 위(h) · 아래(t). 승인 전에도 보이게 출력 칸 API 와 따로 읽는다 (/texts, 읽기만).
  //    글의 줄 · 문단 하나하나(.ck-tp)가 수정 요청으로 고를 단위. Shopee 는 평문(줄바꿈 그대로), 그 밖은 HTML 을 허용 태그만 남겨서
  if (document.addEventListener) document.addEventListener('click', (ev) => {   // 「더 보기」 · 「접기」 — 카드의 다른 동작(주석 · 열기)으로 가지 않게
    const b = ev.target.closest && ev.target.closest('.ck-more'); if (!b || !C) return;
    ev.preventDefault(); ev.stopPropagation();
    const box = b.previousElementSibling, open = !box.classList.contains('ck-unclip');
    box.classList.toggle('ck-unclip', open); b.setAttribute('aria-expanded', String(open)); b.textContent = open ? C.T.txLess : C.T.txMore;
  }, true);
  function txLoad(force) {   // force: 방금 글을 저장했다 (Edit text) — 4초 간격을 기다리지 않는다
    if (!C || !C.api || !C.job || C.starting) return;   // 공유 링크의 작업에는 id 가 없다 (C.api 가 토큰 주소)
    const api = C.api;
    if (C.tx && C.tx.api === api && (C.tx.p || (!force && performance.now() - C.tx.at < 4000))) return;
    const tx = C.tx = { api, rows: (C.tx && C.tx.api === api && C.tx.rows) || {}, at: performance.now(), p: null };
    tx.p = C.core.api(api + '/texts').then((d) => { tx.rows = (d && d.rows) || {}; }).catch(() => {}).then(() => {
      tx.p = null; tx.at = performance.now();
      if (C && C.tx === tx) window.dispatchEvent(new Event('clia-texts'));
    });
  }
  // 글을 다 읽을 때까지 (Review 전체 선택 — 읽기 전에는 어느 제품이 글 확인 필요인지 모른다). 이미 있으면 바로
  async function txReady() {
    if (C.units.every((u) => u[0].status !== 'ok' || txOf(u[0]))) return;
    txLoad(true); if (C.tx && C.tx.p) await C.tx.p;
  }
  function txOf(it) {   // 이 행의 글 — 내용이 바뀐 행(다시 준비 · Fix 뒤)은 새로 읽는다
    if (!C) return null;
    const x = C.tx && C.tx.api === C.api && C.tx.rows[it.row];
    if (x && x.d === (it.contentDigest || '')) return x;
    if (it.contentDigest || !C.tx) txLoad();
    return x && !it.contentDigest ? x : null;
  }
  const ckey = (it) => { const x = txOf(it); return JSON.stringify([G_() ? it.channel : 0, it.status === 'failed', pdpImgs(it), it.ai, x ? x.d + (x.h ? 1 : 0) + (x.t ? 1 : 0) + (x.nt ? JSON.stringify(x.nt) : '') : '']); };
  const TX_OK = /^(P|BR|B|STRONG|I|EM|U|S|SUB|SUP|SMALL|UL|OL|LI|H[1-6]|SPAN|DIV|SECTION|TABLE|THEAD|TBODY|TR|TD|TH|BLOCKQUOTE|PRE|HR)$/;
  const TX_UNIT = /^(P|LI|H[1-6]|TD|TH|BLOCKQUOTE|PRE)$/, TX_BLOCK = /^(P|LI|H[1-6]|UL|OL|DIV|SECTION|TABLE|THEAD|TBODY|TR|TD|TH|BLOCKQUOTE|PRE|HR)$/;
  function txHtml(s, html, esc, from) {   // → { html, n } — n: 다음 번호 (그림 아래 글은 위 글 다음 번호부터)
    let n = from;
    if (!s) return { html: '', n };
    if (!html) return { html: String(s).split('\n').map((l) => (l.trim() ? `<div class="ck-tp" data-p="${n++}">${esc(l)}</div>` : '<div class="ck-tb"></div>')).join(''), n };
    let doc; try { doc = new DOMParser().parseFromString('<!doctype html><body>' + s, 'text/html'); } catch (_) { return { html: '', n }; }
    const walk = (node, top) => [...node.childNodes].map((c) => {
      if (c.nodeType === 3) { const t = esc(c.nodeValue); return top && c.nodeValue.trim() ? `<div class="ck-tp" data-p="${n++}">${t}</div>` : t; }
      if (c.nodeType !== 1) return '';
      const tag = c.tagName;
      if (/^(SCRIPT|STYLE|IMG|PICTURE|VIDEO|IFRAME|OBJECT|SVG|TEMPLATE|NOSCRIPT|HEAD|TITLE|META|LINK)$/.test(tag)) return '';
      if (!TX_OK.test(tag)) return walk(c, top);   // 모르는 태그는 벗기고 속 글만
      const t = tag.toLowerCase();
      if (t === 'br' || t === 'hr') return `<${t}>`;
      const unit = (TX_UNIT.test(tag) || (tag === 'DIV' && ![...c.querySelectorAll('*')].some((d) => TX_BLOCK.test(d.tagName)))) && c.textContent.trim();
      const p = unit ? n++ : -1, inner = walk(c, false);
      return `<${t}${unit ? ` class="ck-tp" data-p="${p}"` : ''}>${inner}</${t}>`;
    }).join('');
    return { html: walk(doc.body, true), n };
  }
  // Shopee SG (2026-12-15): 원래 글 그대로 — 보기만. 줄을 고르는 단위(.ck-tp)가 없어 수정 요청 대상이 아니다. 길면 접어 두고 「더 보기」
  const TX_FOLD = 6;
  // m: CLIA 가 쓴 부분 [시작, 끝) (2026-12-21 sg-text.js) — 그 줄을 초록으로
  function txRo(s, esc, cls, m) {
    if (!s) return '';
    const L = String(s).split('\n'), long = L.length > TX_FOLD || s.length > 360;
    let at = 0;
    const body = L.map((l) => { const a = at; at += l.length + 1; const g = m && m.some(([x, y]) => a >= x && a < y);
      return l.trim() ? `<div class="ck-tl${g ? ' ck-a' : ''}">${esc(l)}</div>` : '<div class="ck-tb"></div>'; }).join('');
    return `<div class="${cls} ck-ro${long ? ' ck-clip' : ''}">${body}</div>` + (long ? `<button type="button" class="ck-more" aria-expanded="false">${esc(C.T.txMore)}</button>` : '');
  }
  // Shopee SG (2026-12-22, sg-draft.js): what a person still has to write · numbers lg.com states differently — above the text, never in the file
  const NT = {
    en: { need: 'Write these yourself', diff: 'Different on lg.com', here: 'Listing', n: (n) => `Text (${n})`,
      k: { energy: 'Energy rating', warranty: 'Warranty period', features: 'Key features', returns: 'Return period (15 or 30 days)', fixed: 'Delivery, After Care and disclaimer' } },
    ko: { need: '직접 입력해 주세요', diff: 'lg.com과 다른 값', here: '등록 글', n: (n) => `글 (${n})`,
      k: { energy: '에너지 등급', warranty: '보증 기간', features: '주요 기능', returns: '반품 기간 (15일 또는 30일)', fixed: '배송, After Care, 고지문' } },
  };
  function noteHtml(nt, esc) {
    if (!nt) return '';
    const t = NT[C.core.L] || NT.en;
    return `<div class="ck-nt" role="note">${nt.need.length ? `<p><b>${esc(t.need)}</b> ${esc(nt.need.map((k) => t.k[k] || k).join(' · '))}</p>` : ''}`
      + (nt.diff.length ? `<p><b>${esc(t.diff)}</b></p><ul>${nt.diff.map((x) => `<li>${esc(t.here)}: ${esc(x.text)}<br>lg.com: <b>${esc(x.lg)}</b></li>`).join('')}</ul>` : '') + '</div>';
  }
  const noteN = (it) => { const x = txOf(it), nt = x && x.nt; return nt ? (NT[C.core.L] || NT.en).n(nt.need.length + nt.diff.length) : ''; };
  function txParts(it, esc) {   // → [위 글, 아래 글] (.ck-txt)
    const x = txOf(it); if (!x) return ['', ''];
    if (x.ro) return [noteHtml(x.nt, esc) + txRo(x.h, esc, 'ck-txt', x.m), txRo(x.t, esc, 'ck-txt ck-tt')];
    const A = txHtml(x.h, x.html, esc, 0), B = txHtml(x.t, x.html, esc, A.n), cls = `ck-txt${x.html ? ' ck-th' : ''}`;
    return [A.html ? `<div class="${cls}">${A.html}</div>` : '', B.html ? `<div class="${cls} ck-tt">${B.html}</div>` : ''];
  }
  function cardEl(core, u, sharp) {   // sharp: 처음부터 큰 사본 (지금 제품 · 앞뒤 하나) — 아니면 작은 사본, 나중에 sharpen() 이 바꾼다
    const e = core.esc, it = u[0], issues = problems(it);
    const images = it.status === 'failed' ? [] : pdpImgs(it);
    const marks = regionsBySlice(issues, images.length).map((ms) => ms.map((m) =>
      `<span class="dk-bad${m.gone ? ' gone' : ''}${m.kind === 'img' ? '' : ' dk-copy-mark'}" data-issue="${m.i}" aria-hidden="true" style="top:${m.y * 100}%;height:${m.h * 100}%;left:${m.x * 100}%;width:${m.w * 100}%"></span>`));
    const slices = images.map((src, k) =>
      `<span class="dk-si"><img src="${e(sharp ? big(src) : small(src))}" data-big="${e(big(src))}" data-src="${e(src)}" alt="" decoding="async">${marks[k].join('')}</span>`).join('');
    const el = document.createElement('div'); el.className = 'dk-card';
    const [tx1, tx2] = txParts(it, e);   // 설명 글: 그림 위 · 아래 (엑셀 칸 순서 그대로, 2026-12-14)
    const detail = `${tx1}<div class="ck-imgs">${slices}</div>${images.length ? cutHtml(it, e) : ''}${tx2}`;
    const body = (images.length || tx1 || tx2) && window.CliaMarket ? CliaMarket.page(it.channel || C.job.channel, { body: detail, country: C.job.country }) : detail;
    el._issues = issues;
    el._content = ckey(it);
    el.innerHTML = `<div class="dk-ph"><div class="dk-sc">${body}</div></div><div class="dk-mo">${e(it.model || '')}</div><div class="dk-st"></div>`;
    // 새로 준비된 묶음의 작은 · 큰 사본이 아직 없으면(다시 준비 직후) 빈 자리로 남지 않게 — 잠깐 뒤 원본 그림으로 한 번 더 (2026-12-10)
    for (const im of el.querySelectorAll('.dk-si img')) im.addEventListener('error', () => { if (im._again) return; im._again = 1; setTimeout(() => { im.src = im.dataset.src; }, 1200); });
    for (const im of el.querySelectorAll('.ck-cut img')) im.addEventListener('error', () => im.remove());   // 그림을 못 받아도 안내 띠는 남는다
    C.dk.root.appendChild(el); cardState(el, u); return el;
  }
  function cardState(el, u) {
    const bad = aiRows(u).filter(shown);
    el.classList.toggle('dk-busy', busy(u) && !(el._live && quiet(u))); el.classList.toggle('dk-ok', passed(u)); el.classList.toggle('dk-rm', isRemoved(u));
    // 사람이 정할 문제가 남은 카드: 나머지 장은 어둡게, 문제 장만 선명하게 (CSS .dk-prob)
    // 아직 안 고친 수정 요청 (PDP 위 핀이 있는 것): 승인자 핀이 먼저 — AI 문제 칸으로 끌고 가지 않는다 (2026-12-10 장혁 — 핀이 가려졌다). AI 표시는 위 칩에 남는다
    const pinned = isChg(u) && u[0].change && !u[0].change.fixedAt && (u[0].change.annotations || []).length > 0;
    el.classList.toggle('dk-prob', !pinned && !passed(u) && !isRemoved(u) && !busy(u) && (!isOk(u) || isOld(u)) && el._issues.some((p) => p.kind !== 'pick'));
    el.querySelector('.dk-st').textContent = isRemoved(u) ? C.T.removedL : busy(u) ? C.T.redoing : empty(u) ? noneL(u)
      : passed(u) ? C.T.fReady : bad.map(why).join(' · ');
    // 다시 준비 · 자동 재시도 중인 카드 (2026-11-28, 결과 화면 칸과 같은 모양): 어둡게 · 흐리게 덮고 가운데 지금 하는 일 + '성공하면 확인됨'.
    //   다시 크롤 · 그림이면 밝은 띠가 반복. 비교 칸은 없음(dk-prob 아님) · 버튼 셋은 흐리게 (panel)
    if (el._checked) return;   // ✓ 확인됨을 보여 주는 중
    el.classList.remove('dk-checked');
    const rd = busy(u) && !(el._live && quiet(u)) ? redoOf(u) || 'work' : null;   // 고친 PDP 가 이미 보이면 덮지 않는다
    for (const k of ['crawl', 'draw', 'wait', 'work']) el.classList.toggle('dk-' + k, rd === k);
    el.classList.toggle('dk-rd', !!rd);
    cardCover(el, rd ? `<span class="dk-o2">${C.core.esc(redoLine(u))}</span><span class="dk-o3">${C.core.esc(C.T.rcHint)}</span>` : null);
  }
  function cardCover(el, html) {
    const ph = el.querySelector('.dk-ph'); let o = ph.querySelector('.dk-ov');
    if (html == null) { if (o) { o.remove(); ph.querySelector('.dk-dim').remove(); ph.querySelector('.dk-bnd').remove(); } return; }
    if (!o) { ph.insertAdjacentHTML('beforeend', '<span class="dk-dim"></span><span class="dk-bnd"></span><span class="dk-ov"><span class="dk-ovt"></span></span>'); o = ph.querySelector('.dk-ov'); }
    o.firstElementChild.innerHTML = html;
  }
  // wait: 진행 중 그리드 — 서버가 '바뀌면' 답한다(긴 조회, 최대 20초). 예전 서버는 바로 답하므로 아래에서 0.6초 쉬고 다시 묻는다
  async function refresh(core, wait) {
    if (C.starting) { await C.starting; return; }   // 작업을 아직 만드는 중 — 생기면 바로
    const q = wait && C.job.v != null ? `?wait=1&v=${C.job.v}${wait === 'all' ? '&all=1' : ''}` : '';   // 'all': 끝난 작업도 바뀔 때까지 (Review 화면)
    const no = refresh.n = (refresh.n || 0) + 1;   // 먼저 물어본 답이 나중에 오면 버린다 — 방금 고친 화면이 옛 상태로 되돌아가지 않게 (2026-12-24)
    try { const j = await core.api(C.api + q); if (no < (refresh.got || 0)) return; refresh.got = no; C.job = j; C.units = units(C.job); } catch (_) { if (wait) await sleep(1500); }
  }
  const running = () => C.job.status === 'running' || C.job.status === 'queued';
  const needs = () => C.units.filter((u) => !isRemoved(u) && !isOk(u) && !isChg(u) && !passed(u) && !empty(u));   // 사람이 아직 정하지 않은 것 (다시 준비 중 포함)
  // 칸 상태: wait(결과 전) · ok(통과) · bad(검토 필요) · busy(다시 준비 중) · in(사람이 포함) · out(뺌)
  const catOf = (u, landed) => (!landed ? 'wait' : isRemoved(u) ? 'out' : isChg(u) ? 'chg' : busy(u) ? 'busy' : empty(u) ? 'none' : isOk(u) ? 'in' : passed(u) ? 'ok' : 'bad');
  // Framer Motion 식 스프링을 라이브러리 없이: 물리 시뮬레이션 → CSS linear() 이징 + 실제 길이(ms). linear() 를 모르는 브라우저는 EZ.out
  function spring({ stiffness = 260, damping = 26, mass = 1 } = {}) {
    let x = 0, v = 0, t = 0; const dt = 1 / 240, pts = [];
    for (; t < 3; t += dt) { v += ((-stiffness * (x - 1) - damping * v) / mass) * dt; x += v * dt; pts.push(x); if (t > 0.1 && Math.abs(1 - x) < 0.0005 && Math.abs(v) < 0.001) break; }
    const out = []; for (let i = 0; i <= 48; i++) out.push(pts[Math.min(pts.length - 1, Math.round((pts.length - 1) * i / 48))].toFixed(4));
    const ease = `linear(${out.join(',')})`, ok = (() => { try { return CSS.supports('animation-timing-function', ease); } catch (_) { return false; } })();
    return { easing: ok ? ease : EZ.out, duration: Math.round(t * 1000) };
  }
  const SPR = spring();
  // 아래에서 아주 조금 올라오며 나타남 (위치는 transform 만) — 모션 줄이기면 움직이지 않음
  const rise = (x, dy, delay = 0) => (reduced() || !x ? null : x.animate([{ transform: `translateY(${dy}px)`, opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], { duration: SPR.duration, easing: SPR.easing, delay, fill: 'backwards' }));
  const fadeIn = (x, ms, dy) => (reduced() ? null : x.animate([{ opacity: 0, transform: `translateY(${dy}px)`, filter: 'blur(6px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }], { duration: ms, easing: EZ.out, fill: 'backwards' }));
  function roll(id, v) {   // 숫자가 바뀔 때 위에서 내려앉기 (블러 · 페이드). 진행 중 숫자는 연출 없이 (몰려오면 계속 다시 시작돼 안 보임)
    const b = document.getElementById(id); if (!b || b.textContent === String(v)) return; b.textContent = v;
    if (!reduced() && !b.getAnimations().length) b.animate([{ transform: 'translateY(-40%)', opacity: 0, filter: 'blur(3px)' }, { transform: 'none', opacity: 1, filter: 'blur(0)' }], { duration: 300, easing: EZ.out });
  }
  const imgsReady = (ims) => Promise.all(ims.map((im) => (im.complete ? 0 : new Promise((r) => { im.addEventListener('load', r, { once: true }); im.addEventListener('error', r, { once: true }); }))));

  function grid(core) {
    // 2026-12-01 장혁 피드백: Check 그리드 대신 Review 레이아웃이 기본 — AI 확인 중에는 진행 표시줄 아래에 같은 레이아웃이 채워진다 (bulk-review.js list)
    if (window.BulkReview) return BulkReview.list(core);
    const T = C.T, e = core.esc, gv = C.gv || (C.gv = { scroll: 0, seen: false, summed: false });
    if (C.g) { C.g.alive = false; if (C.g.io) C.g.io.disconnect(); }
    C.units = units(C.job);
    const N = C.units.length, byId = (id) => document.getElementById(id), restore = gv.seen;
    const el = frame(core, 2);
    el.innerHTML = `<div class="gd" id="gd"><div class="gd-top"><div class="gd-acts"><button class="dk-act" id="gdRev" type="button" disabled>${e(T.rv)}</button><button class="dk-act pri" id="gdGo" type="button" disabled>${e(T.goDl)}</button></div>
      <div class="gd-nums" id="gdNums" aria-live="polite"></div><div class="gd-sub"><div class="gd-pct" id="gdPct" aria-live="polite"></div><div class="gd-prog" id="gdProgW"><i id="gdProg"></i></div><div class="gd-note" id="gdNote" aria-live="polite"></div></div></div>
      <div class="gd-list" id="gdList"><div class="gd-grid" id="gdGrid"></div></div></div><div id="ckGo"></div>`;
    const G = C.g = { alive: true, root: byId('gd'), list: byId('gdList'), tiles: new Map(), landed: new Set(), q: [], qs: new Set(), follow: !restore, chain: Promise.resolve(), mode: running() ? 'scan' : 'done', fT: 0 };
    gv.seen = true;
    nav({ job: C.share ? null : C.job.id, step: running() ? 'prepare' : 'check', view: null, set: null, row: null }, C.push); C.push = false;
    C.off = () => leaveGrid();
    const unitOf = (k) => { if (G.byU !== C.units) { G.byU = C.units; G.by = new Map(C.units.map((u) => [ukey(u), u])); } return G.by.get(k); };
    // 칸: PDP 썸네일(장을 세로로 쌓음 — 문제 자리 표시는 PDP 와 같이 움직이게 안에) · 모델 · 한 줄
    const gridEl = byId('gdGrid'), frag = document.createDocumentFragment();
    for (const u of C.units) {
      const t = document.createElement('div'), it = u[0];
      t.className = 'gd-it gd-wait'; t._k = ukey(u); t._cat = 'wait'; t.dataset.row = it.row;
      // 준비 전 자리 (2026-12-01, 장혁 피드백 — 제품 사진이 아니라 PDP): 이번 작업이 그리는 중인 PDP 맨 위(early) · 없으면 예전에 그려 둔
      //   그 제품의 PDP 첫 장(prev) · 둘 다 없으면 모델명 + 작은 로딩 표시. 이번 작업의 PDP 가 실제로 오면 그 위를 덮는다 (빈 칸 · 깜빡임 없이)
      t.innerHTML = `<div class="gd-pdp" tabindex="-1" aria-label="${e(it.model || '')}"><span class="gd-ph" aria-hidden="true"><img class="gd-th" alt="" decoding="async" loading="lazy"><span class="gd-phm">${e(it.model || '')}</span><i class="gd-spin"></i></span><div class="gd-mv"></div><span class="gd-band"></span></div>
        <div class="gd-mt"><div class="gd-mo">${e(it.model || '')}</div><div class="gd-st"></div></div>`;
      G.tiles.set(t._k, t); frag.appendChild(t);
      thumb(t, u);
    }
    gridEl.appendChild(frag);

    // 먼저 보여 줄 PDP: 이번 작업의 맨 위(early, 그리는 중) → 예전 PDP 첫 장(prev). 다 받은 뒤에 보이게 (빈 그림이 깜빡이지 않게)
    function thumb(t, u) {
      const it = u.find((x) => (x.early || []).length) || u.find((x) => x.prev) || {};
      const src = (it.early || [])[0] || it.prev;
      if (!src || t._th === src) return;
      t._th = src;
      const im = t.querySelector('.gd-th');
      im.onload = () => t.classList.add('gd-hasth');
      im.src = /\/media\/slices\//.test(src) ? tiny(src) : src;
    }
    // PDP 장이 나오면(서버가 요약 · 확인 전에 early 로 알림) 칸이 열리기 전에 첫 장을 미리 받아 둔다 — 칸이 열릴 때 그림이 바로 (브라우저 캐시)
    function warm(t, u) {
      const src = (u[0].early || pdpImgs(u[0]))[0];
      if (!src || t._warm === src || !(G.vis && G.vis.has(t))) return;   // 보이는 칸만 (화면 밖은 preload 가 차례로)
      t._warm = src;
      const im = new Image(); im.decoding = 'async'; im.src = tiny(src);
    }
    // 화면 밖 칸의 PDP 앞 장을 뒤에서 조금씩 (보이는 칸은 브라우저가 먼저 — loading="lazy"). 스크롤하면 이미 받아 둔 그림이 바로
    function preload() {
      if (!G.alive) return;
      const imgs = [...G.list.querySelectorAll('img[loading="lazy"]')].filter((im) => im.getAttribute('src')).slice(0, 4);
      imgs.forEach((im) => { im.loading = 'eager'; });
      setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(preload, { timeout: 1000 }) : preload()), imgs.length ? 300 : 1500);
    }
    setTimeout(preload, 1200);
    // PDP 내용: 통과한 칸은 앞 3장만(lazy) — 칸 높이를 채우기에 충분. 문제 칸은 마지막 문제 자리 다음 장까지(바로 불러옴 · 몇 개뿐)
    function fill(t, u) {
      const it = u[0], key = ckey(it);
      if (t._content === key) return false;
      t._content = key;
      const imgs = it.status === 'failed' ? [] : pdpImgs(it), marks = regionsBySlice(problems(it), imgs.length), open = !passed(u);
      const last = open ? marks.reduce((a, ms, k) => (ms.length ? k : a), -1) : -1, n = Math.min(imgs.length, Math.max(3, last + 2));
      const mv = t.querySelector('.gd-mv');
      mv.innerHTML = txParts(it, e)[0] + imgs.slice(0, n).map((src, k) => `<span class="gd-si"><img src="${e(tiny(src))}" alt="" decoding="async"${open ? '' : ' loading="lazy"'}>${open ? marks[k].map((m) =>
        `<span class="gd-mk" style="top:calc(${m.y * 100}% - 4px);height:calc(${m.h * 100}% + 8px);left:calc(${m.x * 100}% + 3px);width:calc(${m.w * 100}% - 6px)"></span>`).join('') : ''}</span>`).join('');
      mv.style.transform = ''; t._ty = 0; t._marks = last >= 0;
      const txt = !!mv.querySelector('.ck-txt');
      t.querySelector('.gd-pdp').classList.toggle('none', !imgs.length && !txt);
      if (txt && !imgs.length) t.classList.add('gd-filled');
      // PDP 첫 장이 실제로 오면 준비 전 자리를 걷는다 (그 전까지는 대표 이미지 · 모델명이 그대로 — 빈 칸이 보이지 않게)
      const first = mv.querySelector('img');
      if (first) { const show = () => t.classList.add('gd-filled'); if (first.complete && first.naturalWidth) show(); else { first.addEventListener('load', show, { once: true }); first.addEventListener('error', show, { once: true }); } }
      return true;
    }
    // 문제 자리가 보이게 PDP 를 그만큼 내려 둔다 (자리는 첫 문제 표시)
    async function focus(t, anim) {
      const mv = t.querySelector('.gd-mv'), pdp = mv.parentElement, mk = mv.querySelector('.gd-mk'), tok = t._ft = {};
      if (!mk) { if (t._ty) { t._ty = 0; mv.style.transform = ''; } return; }
      await imgsReady([...mv.querySelectorAll('img')]);
      if (t._ft !== tok || !G.alive) return;
      const H = pdp.clientHeight, y = mk.getBoundingClientRect().top - mv.getBoundingClientRect().top;
      const ty = Math.round(Math.max(0, Math.min(mv.offsetHeight - H, y - H * 0.35))), from = t._ty || 0;
      if (ty === from) return;
      t._ty = ty; mv.style.transform = `translateY(${-ty}px)`;
      if (anim && !reduced()) mv.animate([{ transform: `translateY(${-from}px)` }, { transform: `translateY(${-ty}px)` }], { duration: 600, easing: EZ.io });
    }
    // 스캔 띠: 결과가 닿은 칸을 한 번 훑고(0.42초) → 검토 필요면 빨강 (그동안 결과 표시는 숨김)
    //   띠는 칸 높이만 한 투명 판의 아래 끝에 그려져 있어 transform 의 % 만으로 위 → 아래 (칸 크기를 읽지 않음 — 많아도 레이아웃을 다시 하지 않게)
    function sweep(t) {
      const band = t.querySelector('.gd-band');
      t.classList.add('gd-scan');
      band.animate([{ transform: 'translateY(-100%)', opacity: 1 }, { transform: 'translateY(0)', opacity: 1 }], { duration: 420, easing: EZ.io })
        .finished.catch(() => {}).then(() => t.classList.remove('gd-scan'));
    }
    // 썸네일 덮개 (자동 재시도 · 확인됨): 어두운 회색 막(gd-dim, 띠 아래) + 가운데 글(gd-ov, 띠 위). 필요할 때만 만든다
    function cover(t, html) {
      const p = t.querySelector('.gd-pdp'); let o = p.querySelector('.gd-ov');
      if (html == null) { if (o) { o.remove(); p.querySelector('.gd-dim').remove(); } return; }
      if (!o) { p.insertAdjacentHTML('beforeend', '<span class="gd-dim"></span><span class="gd-ov"><span class="gd-ovt"></span></span>'); o = p.querySelector('.gd-ov'); }
      o.firstElementChild.innerHTML = html;
    }
    function paint(t, u, anim) {
      const prev = t._cat, cat = catOf(u, G.landed.has(t._k)), changed = cat !== 'wait' && fill(t, u);
      t._sys = cat === 'none' && sysHold(u);
      const rd = cat === 'busy' ? redoOf(u) : null, reasons = aiRows(u).filter(shown).map(why).join(' · '), sk = [cat, rd, reasons].join('|');
      // 결과 화면에서 다시 준비 · 자동 재시도가 통과: 잠깐(~1초) 썸네일 가운데 ✓ 확인됨 (어둡게 덮인 것이 걷히며) → rowNow 가 줄에서 뺀다
      if (!t._checked && prev === 'busy' && cat === 'ok' && G.root.classList.contains('gd-rs') && !t.classList.contains('gd-hide')) {
        t._checked = performance.now(); t._sk = null;
        t.classList.add('gd-checked'); t.classList.remove('gd-crawl', 'gd-draw', 'gd-queue');
        cover(t, `<span class="gd-okl">${CK}${e(T.chk)}</span>`);
        t.querySelector('.gd-st').textContent = '';
        rise(t.querySelector('.gd-okl'), 6);
      }
      if (t._sk !== sk && !t._checked) {   // 상태 (다시 크롤 · 다시 그림 · 기다림이 바뀌어도)
        t._sk = sk;
        t.className = `gd-it gd-${cat}${rd ? ' gd-rd gd-' + (rd === 'wait' ? 'queue' : rd === 'fetch' ? 'draw' : rd) : ''}${G.vis.has(t) ? ' gd-vis' : ''}${t.classList.contains('gd-hide') ? ' gd-hide' : ''}`;
        const st = t.querySelector('.gd-st');
        if (rd) {   // 자동 재시도: 썸네일 가운데(어둡게 · 흐리게 덮고) 지금 하는 일 · 성공하면 확인됨. 찾은 문제는 다른 칸처럼 칸 아래
          cover(t, `<span class="gd-o2">${e(redoLine(u))}</span><span class="gd-o3">${e(T.rcHint)}</span>`);
          st.textContent = st.title = reasons;
        } else {
          cover(t, null);
          st.textContent = st.title = { wait: '', ok: T.fReady, busy: T.redoing, in: T.stApproved, out: T.removedL, none: noneL(u), chg: T.stChanges }[cat] ?? reasons;   // 사람이 정한 것: 승인 · 수정 요청 · 뺌 (Review 와 같은 말)
        }
      }
      if (cat !== prev || changed) {
        t._cat = cat;
        t.querySelector('.gd-pdp').tabIndex = cat === 'wait' ? -1 : 0;
        const scan = anim && !reduced() && G.vis.has(t) && cat !== 'wait' && cat !== 'busy' && (prev === 'wait' || prev === 'busy' || changed);   // 보이는 칸만
        if (scan) sweep(t);
        if (t._marks && (changed || prev === 'wait')) setTimeout(() => focus(t, anim), scan ? 380 : 0);
      }
      return cat !== prev;
    }
    function nums() {
      let ok = 0, rev = 0, out = 0, bz = 0, none = 0, sy = 0;
      for (const t of G.tiles.values()) { const c = t._cat; if (c === 'ok' || c === 'in') ok++; if (c === 'bad') rev++; if (c === 'out' || c === 'chg') out++; if (c === 'busy') bz++; if (c === 'none') { if (t._sys) sy++; else none++; } }
      // 신규 등록 중이고 아직 AI 확인한 제품이 없으면 위 큰 줄은 지금 단계 ('LG.com에서 제품을 가져오고 있습니다') — AI 확인이 시작되면 'AI 확인 중 N / M'
      const rg0 = C.job.reg, fetching = G.mode === 'scan' && running() && rg0 && rg0.total && rg0.done < rg0.total && !G.landed.size;
      const box = byId('gdNums'), key = G.mode + (out || none || sy ? 'o' : '') + (fetching ? 'f' : '');
      if (box._key !== key) {
        box._key = key;
        box.innerHTML = fetching ? `<div class="gd-n gd-fetch"><b>${e(T.regFetch)}</b></div>`
          : G.mode === 'scan' ? `<div class="gd-n"><span>${e(T.aiChk)}</span><b id="gdA">${G.landed.size}</b><span class="of">/ ${N}</span></div>`
          : `<div class="gd-n"><span class="ck">${CK}</span><b id="gdA">${ok}</b><span>${e(T.fReady)}</span></div><div class="gd-n bad"><i class="dot"></i><b id="gdB">${rev}</b><span>${e(T.fReview)}</span></div>${out || none || sy ? '<div class="gd-n out"><span id="gdC"></span></div>' : ''}`;
      }
      byId('gdProgW').classList.toggle('off', G.mode !== 'scan');
      // 신규 등록이 있는 준비(내보내기 뒤): 따로 0→100 % · 등록 진행 · 남은 시간 (뒤로 가지 않게 화면에서도 최대값)
      const rg = C.job.reg, regOn = G.mode === 'scan' && running() && rg && rg.total;
      if (regOn) C.pct = Math.max(C.pct || 0, C.job.pct || 0);
      // 큰 % + 막대 (매칭 로딩 화면과 같은 모양), 그 아래 한 줄 '등록 275개 중 40개 · 남은 시간 약 X'
      const regLine = regOn ? T.regEta(rg.done, rg.total, C.job.eta ? fmtDur(T, C.job.eta, C.job.eta.sure) : '') : '';
      const pe = byId('gdPct'), pt = regOn ? pctText(C.pct) : '';
      if (pe.textContent !== pt) pe.textContent = pt;
      const note = byId('gdNote'), nt = G.mode === 'done' && bz ? T.redoN(bz) : regLine;   // 스캔 뒤 자동 재시도 · 다시 준비 중: 끝날 때까지 그리드에서
      if (note.textContent !== nt) note.textContent = nt;
      note.parentElement.classList.toggle('two', G.mode === 'scan' && !!regLine);
      if (G.mode === 'scan') { const a = byId('gdA'); if (a) a.textContent = G.landed.size; byId('gdProg').style.width = (regOn ? C.pct : G.landed.size / Math.max(1, N) * 100) + '%'; }
      else { roll('gdA', ok); roll('gdB', rev); const c = byId('gdC'); if (c) c.textContent = [out ? T.removed(out) : '', none ? T.noneN(none) : '', sy ? T.sysN(sy) : ''].filter(Boolean).join(' · '); }
      const rb = byId('gdRev');
      rb.disabled = G.mode === 'scan' || (!(rev + bz) && !window.BulkReview);   // 고치는 중인 것도 검토에서 뺄 수 있다 · Review 목록은 늘 (사람이 모두 승인)
      byId('gdGo').disabled = G.mode === 'scan' || C.job.status !== 'ready' || rev + bz > 0;
    }
    // 결과가 나오는 대로 아래 줄을 따라 내려간다 — 사람이 스크롤하면 그만
    function follow(t) {
      if (!G.follow || G.mode !== 'scan' || G.vis.has(t) || performance.now() < G.fT) return;
      G.fT = performance.now() + 450;
      const y = t.offsetTop - G.list.offsetTop;   // 아래 줄일 때만 (늦게 온 윗줄 때문에 되돌아가지 않음)
      if (y > G.list.scrollTop) G.list.scrollTo({ top: y - t.offsetHeight - 24, behavior: reduced() ? 'auto' : 'smooth' });
    }
    // 보이는 칸 (연출 · 따라가기는 이것만): 칸 위치를 매번 읽지 않게 IntersectionObserver 로
    G.vis = new Set();
    G.io = new IntersectionObserver((es) => { for (const en of es) { if (en.isIntersecting) G.vis.add(en.target); else G.vis.delete(en.target); en.target.classList.toggle('gd-vis', en.isIntersecting); } }, { root: G.list, rootMargin: '80px 0px' });   // gd-vis: 보이는 칸만 반복 띠
    for (const t of G.tiles.values()) G.io.observe(t);
    ['wheel', 'touchstart', 'pointerdown', 'keydown'].forEach((ev) => G.list.addEventListener(ev, () => { G.follow = false; }, { passive: true }));
    function land(k, anim) {
      G.qs.delete(k); const t = G.tiles.get(k), u = unitOf(k); if (!t || !u || !G.alive) return;
      G.landed.add(k); paint(t, u, anim); if (anim) follow(t);
    }
    function update(anim) {
      for (const [k, t] of G.tiles) {
        const u = unitOf(k); if (!u) continue;
        thumb(t, u);
        if (!G.landed.has(k)) { warm(t, u); if (settled(u) && !G.qs.has(k)) { G.qs.add(k); G.q.push(k); } continue; }
        paint(t, u, anim);
      }
      nums();
      if (byId('gdRh')) row(anim);   // 결과 화면: 통과한 칸은 줄에서 빠지고 숫자가 줄어든다
    }
    const onResize = () => {
      if (!G.alive) { removeEventListener('resize', onResize); return; }
      clearTimeout(G.rz); G.rz = setTimeout(() => {
        if (byId('gdRh')) bigVars([...G.tiles.values()].filter((t) => !t.classList.contains('gd-hide')).length);
        for (const t of G.tiles.values()) if (t._marks) focus(t, false);
      }, 150);
    };
    addEventListener('resize', onResize);
    const onTx = () => { if (!G.alive) { removeEventListener('clia-texts', onTx); return; } update(false); };   // 설명 글이 오면 칸을 다시 (2026-12-14)
    addEventListener('clia-texts', onTx);
    function leaveGrid() { if (!G.alive) return false; G.alive = false; document.removeEventListener('keydown', G.rsKey); gv.scroll = G.list.scrollTop; removeEventListener('resize', onResize); G.io.disconnect(); return true; }
    // 칸을 누르면 그 제품의 자세히 보기 (비교 칸 포함) — 돌아가기는 이 그리드 같은 상태로
    function openAt(t) {
      if (!t || t._cat === 'wait' || !leaveGrid()) return;
      C.push = true; viewer(core, 'all', Math.max(0, C.units.findIndex((u) => ukey(u) === t._k)), 'grid');
    }
    // 검토 필요는 하나씩 (가운데 큰 카드 · 비교 칸 · 위 고정 버튼 셋) — 장면은 바로 바뀌고 가운데 카드만 아래에서 16px 올라온다 (스프링)
    function review() {
      if (!leaveGrid()) return;
      C.push = true; viewer(core, 'review', 0, 'grid');
      rise(document.querySelector('#dk .dk-cc.dk-on'), 16);
    }
    gridEl.addEventListener('click', (ev) => {
      const t = ev.target.closest('.gd-it');
      if (t && ev.target.closest('.gd-pdp, .gd-mt')) { if (G.root.classList.contains('gd-rs')) review(); else openAt(t); }   // 결과 화면의 칸 = 검토
    });
    gridEl.addEventListener('keydown', (ev) => {
      if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.classList.contains('gd-pdp')) { ev.preventDefault(); openAt(ev.target.closest('.gd-it')); }
    });
    byId('gdRev').onclick = () => { if (window.BulkReview) { if (leaveGrid()) { C.push = true; BulkReview.list(core); } } else review(); };   // Review 단계 (2026-12-01): 일괄 선택 · 필터 · 공유
    const confirmGo = async () => { if (window.BulkReview && !(await BulkReview.guardDownload(core))) return; if (leaveGrid()) { C.push = true; finishView(core, true); } };
    byId('gdGo').onclick = confirmGo;
    // 자동 재시도 · 다시 준비 중인 칸: 끝날 때까지 2초마다 (통과하면 그 칸이 준비됨으로) → 다 끝나면 결과 알림 (한 번만)
    const anyBusy = () => C.units.some((u) => busy(u) && !isRemoved(u));
    async function watch() {
      if (G.watching || running()) return;
      if (!gv.summed && C.job.status === 'ready') result();   // 첫 판이 끝나면 바로 (자동 재시도는 결과 화면에서 계속)
      G.watching = true;
      while (G.alive && anyBusy()) { await sleep(2000); if (!G.alive) break; await refresh(core); if (G.alive) update(true); }
      G.watching = false;
    }
    // 결과 화면: 장면이 바로 바뀐다 — 그리드 · 위 줄은 숨고 확인이 필요한 칸만 크게, 머리글 · 버튼 '검토' 는 검수 화면의 'n / N' · 버튼 줄 자리.
    //   Enter 도 '검토', Esc 는 그리드로 (그 뒤엔 위 '검토' 버튼)
    const inRow = (t) => t._cat === 'bad' || t._cat === 'busy';   // 결과 화면 줄: 확인이 필요한 것 + 자동 재시도 중인 것
    function result() {
      gv.summed = true;
      const bad = [...G.tiles.values()].filter(inRow);
      const head = document.createElement('div'); head.className = 'gd-rh'; head.id = 'gdRh';
      head.innerHTML = '<h2 id="gdRhH"></h2><button class="dk-act pri" id="gdRhGo" type="button"></button>';
      G.root.insertBefore(head, G.list);
      G.root.classList.add('gd-rs');
      for (const t of G.tiles.values()) t.classList.toggle('gd-hide', !bad.includes(t));
      G.list.scrollTop = 0; bigVars(bad.length); headline();
      for (const t of bad) if (t._marks) { t._ty = 0; t.querySelector('.gd-mv').style.transform = ''; focus(t, false); }   // 큰 칸 크기로 문제 자리 다시
      const b = byId('gdRhGo'); b.onclick = () => (G.rowN ? review() : confirmGo());
      G.rsKey = (ev) => {
        if (ev.key === 'Escape') { ev.preventDefault(); leaveResult(); }
        else if (ev.key === 'Enter' && !ev.target.closest?.('button, a, input')) { ev.preventDefault(); b.click(); }
      };
      document.addEventListener('keydown', G.rsKey);   // 버튼에 포커스를 두지 않는다 (검수 화면 버튼 자리에 포커스 테두리가 남지 않게) — Enter 는 위에서
      rise(byId('gdRhH'), 8);
      bad.slice(0, 24).forEach((t) => rise(t, 14));   // 한꺼번에 살짝 (차례로 올라오지 않게, 2026-11-28 Impeccable 검토)
    }
    // 머리글 · 버튼: n 개면 '확인이 필요한 PDP n개' + 검토, 0 이면 '모두 준비됨' + 확인하고 받기. 글이 같으면 숫자만 굴린다
    // 머리글 · 버튼 (2026-11-28 Impeccable 검토): 사람이 볼 것만 센다 — 자동으로 고치는 중인 것은 아래 한 줄로 따로.
    //   볼 것 n 개면 '확인이 필요한 PDP n개' + 검토, 자동만 남으면 '자동으로 고치는 중 m개' + 검토(빼기만 가능), 0 이면 '모두 준비됨' + 확인하고 받기. 글이 같으면 숫자만 굴린다
    function headline() {
      const h = byId('gdRhH'), b = byId('gdRhGo'); if (!h) return;
      const ts = [...G.tiles.values()], n = ts.filter((t) => t._cat === 'bad').length, m = ts.filter((t) => t._cat === 'busy').length;
      const num = n || m || N, fn = n ? T.rsNeed : m ? T.rsFixAll : T.rsAll, full = fn(num), at = full.indexOf(String(num));   // 숫자는 글과 같은 크기 · 굵기 (자리만 <b>)
      const txt = [full.slice(0, at), full.slice(at + String(num).length)].map(e), key = (n ? 'n' : m ? 'm' : 'a') + txt.join('|');
      if (h._key === key) roll('gdRhN', num);
      else { const first = h._key == null; h._key = key; h.innerHTML = `${txt[0]}<b id="gdRhN">${num}</b>${txt[1]}`; if (!first) rise(h, 8); }
      let sub = byId('gdRh2'); const st = n && m ? T.rsFix(m) : '';
      if (st && !sub) { sub = document.createElement('p'); sub.className = 'gd-rh2'; sub.id = 'gdRh2'; h.after(sub); }
      if (sub) { if (st) sub.textContent = st; else sub.remove(); }
      const bl = n || m ? T.rv : T.goDl; if (b.textContent !== bl) b.textContent = bl;
      G.rowN = n + m;
    }
    // 결과 화면 줄 다시: 통과한 칸은 살짝 작아지며 사라지고(짧게) 남은 칸은 제자리로 미끄러진다 (FLIP · 위치는 transform 만). 모션 줄이기면 바로
    const row = (anim) => (G.rowChain = (G.rowChain || Promise.resolve()).then(() => rowNow(anim)).catch(() => {}));
    async function rowNow(anim) {
      if (!G.alive || !byId('gdRh')) return;
      const tiles = [...G.tiles.values()], out = tiles.filter((t) => !t.classList.contains('gd-hide') && !inRow(t)), back = tiles.filter((t) => t.classList.contains('gd-hide') && inRow(t));
      const n = tiles.filter(inRow).length;
      if (!out.length && !back.length) { headline(); return; }
      // 통과한 칸(paint 가 ✓ 확인됨을 띄움): ~1초 보여 준 뒤 줄에서 빠진다
      const wait = Math.max(0, ...out.map((t) => (t._checked ? t._checked + 1000 - performance.now() : 0)));
      if (wait > 0) { await sleep(wait); if (!G.alive || !byId('gdRh')) return; }
      anim = anim && !reduced();
      const stay = tiles.filter((t) => !t.classList.contains('gd-hide') && inRow(t)), first = new Map(anim ? stay.map((t) => [t, t.getBoundingClientRect()]) : []);
      if (anim) await Promise.all(out.map((t) => t.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-6px) scale(.94)' }], { duration: 260, easing: EZ.p3in, fill: 'forwards' }).finished.catch(() => {})));
      if (!G.alive || !byId('gdRh')) return;
      for (const t of out) {   // 그리드로 돌아가면 보통 통과 칸
        t.classList.add('gd-hide'); t.getAnimations().forEach((a) => a.cancel());
        if (t._checked) { t._checked = 0; t._sk = null; t.classList.remove('gd-checked'); cover(t, null); const u = unitOf(t._k); if (u) paint(t, u, false); }
      }
      for (const t of back) t.classList.remove('gd-hide');
      bigVars(n); headline();
      for (const t of back) { if (t._marks) { t._ty = 0; t.querySelector('.gd-mv').style.transform = ''; focus(t, false); } if (anim) rise(t, 14); }
      for (const [t, r0] of first) {
        const r1 = t.getBoundingClientRect(), dx = r0.left - r1.left, dy = r0.top - r1.top;
        if (Math.abs(dx) + Math.abs(dy) >= 1) t.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: SPR.duration, easing: SPR.easing });
      }
      if (first.size && [...first.keys()].some((t) => t._marks)) for (const t of first.keys()) if (t._marks) focus(t, false);   // 칸 폭이 바뀌었으면 문제 자리 다시
    }
    function leaveResult() {
      const head = byId('gdRh'); if (!head) return;
      document.removeEventListener('keydown', G.rsKey); head.remove(); G.root.classList.remove('gd-rs');
      for (const t of G.tiles.values()) { t.classList.remove('gd-hide'); if (t._marks) { t._ty = 0; t.querySelector('.gd-mv').style.transform = ''; focus(t, false); } }
    }
    // 결과 화면 칸 크기: 한 줄에 다 들어가면 그 폭(150~196px), 아니면 196px 로 여러 줄(좁으면 두 칸씩) · PDP 높이는 남은 높이에 맞춰 (430px 까지)
    function bigVars(n) {
      const w = G.list.clientWidth, h = G.list.clientHeight, narrow = innerWidth <= 560, gap = narrow ? 14 : 22, avail = w - (narrow ? 28 : 48);
      const fit = (avail - gap * (Math.max(1, n) - 1)) / Math.max(1, n);
      const bw = Math.floor(fit >= 150 ? Math.min(196, fit) : Math.max(128, Math.min(196, (avail - gap) / 2))), bh = Math.round(Math.max(150, Math.min(430, h - 64, bw * 2.2)));
      G.root.style.setProperty('--bw', bw + 'px'); G.root.style.setProperty('--bh', bh + 'px');
    }

    (async () => {
      // 이미 끝난 것은 연출 없이 바로 (이어 보기 · 자세히 보기에서 돌아올 때)
      update(false); while (G.q.length) land(G.q.shift(), false);
      nums();
      if (restore) G.list.scrollTop = gv.scroll;
      else if (!reduced()) {
        fadeIn(G.root.querySelector('.gd-top'), 420, 6);
        const lr = G.list.getBoundingClientRect(); let m = 0;
        for (const t of G.tiles.values()) { if (m++ >= 44 || t.getBoundingClientRect().top > lr.bottom) break; fadeIn(t, 420, 8); }   // 한꺼번에 (차례 없이)
      }
      const anim = !reduced();
      let pumping = true;
      const pump = (async () => {
        while (G.alive && (pumping || G.q.length)) {
          if (!G.q.length) { await sleep(40); continue; }
          // 몰려오면 한 번에 여러 칸 (화면이 서버를 따라잡게) · 간격도 줄인다
          for (let n = Math.max(1, Math.ceil(G.q.length / 12)); n > 0 && G.q.length; n--) land(G.q.shift(), anim);
          nums();
          if (anim) await sleep(Math.max(14, Math.min(90, 900 / (G.q.length + 1))));
        }
      })();
      // 바뀌면 바로 (긴 조회) — 바뀐 것이 이어서 오면 0.25초 간격으로만 (큰 작업에서 응답이 너무 잦지 않게). 서버가 긴 조회를 모르면(바로 · 그대로) 0.6초
      while (G.alive && running()) {
        const v0 = C.job.v, t0 = Date.now();
        await refresh(core, true); if (!G.alive) break; update(anim);
        await sleep(C.job.v !== v0 ? 250 : Date.now() - t0 < 1000 ? 600 : 0);
      }
      pumping = false; await pump;
      if (!G.alive) return;
      if (G.mode === 'scan') {   // 다 끝남: 막대는 사라지고 숫자가 '준비됨 · 검토 필요'로 (블러 페이드), 따라 내려갔으면 맨 위로
        const box = byId('gdNums');
        if (anim) { await sleep(400); await box.animate([{ opacity: 1, filter: 'blur(0)' }, { opacity: 0, filter: 'blur(6px)' }], { duration: 200, easing: EZ.p3in, fill: 'forwards' }).finished.catch(() => {}); }
        if (!G.alive) return;
        G.mode = 'done'; nums(); box.getAnimations().forEach((a) => a.cancel());
        if (anim) fadeIn(box, 520, 6);
        if (G.follow && G.list.scrollTop > 0) G.list.scrollTo({ top: 0, behavior: anim ? 'smooth' : 'auto' });
      }
      if (C.job.status !== 'ready') { alertLine(core, C.job.errorSys ? T.sysL : T.err + (C.job.error || C.job.status)); return; }
      watch();   // 다 끝나면(자동 재시도까지) 결과 알림
    })().catch((err) => alertLine(core, T.err + err.message));
  }

  // ── 검수 화면 (2026-11-27): 검토 필요만(review) · 전체 보기(all, 선택) 같은 화면 ──
  // 2026-11-28 그리드부터: 스캔이 끝나면 'review'(하나씩, from 'grid') · 칸을 누르면 'all' 로 그 제품부터. 둘 다 돌아가기는 그리드 같은 상태로
  // PDP 는 가운데 크게 · 이전/다음은 양옆 · 위에 'n / N' 과 한 줄(상태 · 모델 · 이유 — 한 번만) · 아래 고정 버튼 셋(빼기 · 다시 준비 · 괜찮음·포함).
  // 검토 필요 카드면 화면 배경부터 다르게 (와인 톤) — 준비됨(기본 톤) · 뺌(회색)과 한눈에 구분. 하나 처리하면 다음 건으로 자동으로.
  // 키보드: ← → 넘기기 · ↑ ↓ · 스페이스로 PDP 내리기 · (전체 보기) Esc 돌아가기
  // Review 목록에서 (2026-12-01, from 'review'): pick = 지금 필터로 보이는 제품들 — 그 안에서 ‹ › · 버튼 넷(삭제 · 다시 준비 · 수정 요청 · 승인), 공유 링크는 셋
  function viewer(core, mode, start, from, pick) {
    stop();
    const T = C.T, e = core.esc, rtl = document.documentElement.dir === 'rtl', all = mode === 'all';
    const open = (u) => !isRemoved(u) && !isOk(u) && !isChg(u) && !passed(u);   // 사람이 아직 정하지 않은 것
    const countable = (u) => !busy(u) && !passed(u);   // 검토 'n / N': 사람이 정할 수 있는 것 (정한 것 포함 · 다시 준비 중 · 저절로 통과한 것 제외)
    let list = pick ? pick.slice() : all ? C.units.slice() : needs(), i = Math.max(0, Math.min(list.length - 1, start)), el = null, alive = true, polling = false;
    if (!all) { const j = list.findIndex((u) => open(u) && !busy(u)); if (j >= 0) i = j; }
    if (!list.length) { if (from === 'review' && window.BulkReview) BulkReview.list(core); else grid(core); return; }
    const inCheck = all && from === 'grid';   // 그리드 칸을 눌러 연 자세히 보기는 Check 단계, 나머지는 Review
    const view = frame(core, inCheck ? 2 : 3);
    view.innerHTML = '<div class="dk dk-br" id="dk"></div><div id="ckGo"></div>';
    const back = all || from === 'grid' || from === 'review';   // 돌아가기: 전체 보기 · 그리드 · Review 목록에서 온 검토 (같은 자리)
    if (back) document.getElementById('ckSteps').insertAdjacentHTML('afterbegin', `<button class="ck-sback" id="dkBack" type="button">${e(T.back)}</button>`);
    C.dk = { root: document.getElementById('dk'), els: new Map(), side: new Map(), pile: [], minis: [], q: [], readyN: 0, shown: 0 };
    const D = C.dk;
    // 위: 'n / N' + 진행 막대 · 그 아래 고정 버튼 셋 · 카드 바로 위 제목(모델 / 상태 · 이유)
    // 가운데: 캐러셀 — 카드가 가로 한 줄, 가운데 카드가 크고 앞뒤 PDP 는 일부만 보이며 끝으로 갈수록 흐려짐. 넘기면 줄 전체가 미끄러지고
    //         카드 안 이미지는 살짝 늦게 따라옴(패럴랙스). 드래그 · 스와이프 · 가로 휠 · ← → 로 넘기기. 라이브러리 없이 CSS 전환 + 포인터 이벤트
    const ARL = '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>', ARR = '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>';
    D.root.insertAdjacentHTML('beforeend', `<div class="dk-top"><div class="dk-count"><b id="dkI"></b><span id="dkNn"></span><span class="dk-undo" id="dkUndo" hidden><span></span><button type="button"></button></span></div><div class="dk-prog"><i id="dkProg"></i></div></div><div class="dk-cap" id="dkCap"></div>
      <div class="dk-viewport" tabindex="0"><div class="dk-stage">${G_() ? '<div class="u-tabs" id="uTabs" role="tablist"></div>' : ''}<div class="dk-car" id="dkCar"><div class="dk-track" id="dkTrack"></div></div>
      <button class="dk-arw" id="dkPrev" type="button" aria-label="${e(rtl ? T.next : T.prev)}">${ARL}</button><button class="dk-arw" id="dkNext" type="button" aria-label="${e(rtl ? T.prev : T.next)}">${ARR}</button>
      <div class="dk-cmp" id="dkCmp" hidden><div class="dk-cmp-box"><div class="dk-cmp-h"></div><div class="dk-cmp-b"></div><div class="dk-cmp-s"></div><div class="dk-cmp-location"></div></div><div class="dk-cnav"></div></div>
      <div class="dk-side" id="dkSide" hidden>${G_() ? '<div class="clia-card u-ap" id="uAp" hidden></div>' : ''}<div class="dk-ckl clia-card" id="dkCkl" hidden></div><div class="dk-tools" id="dkTools" hidden><button class="clia-btn dk-tb" type="button" id="dkLgB" data-pop="lg" aria-pressed="false"></button><button class="clia-btn dk-tb" type="button" id="dkAsB" data-pop="asis" aria-pressed="false"></button></div><div class="dk-log" id="dkLog" hidden></div></div><div class="dk-anl" id="dkAnL" hidden></div></div></div>
      <div class="dk-bar dk-bar-s"><button class="dk-act pri" data-a="ok" type="button">${e(T.approve || T.okIn)}</button><button class="dk-act" data-a="changes" type="button">${e(T.reqChanges || 'Request changes')}</button><button class="dk-act" data-a="remove" type="button">${e(T.rmS)}</button><button class="dk-act" data-a="undo" type="button" hidden>${e(T.undo)}</button><button class="dk-act" data-a="retry" type="button" hidden>${e(T.retryB)}</button><button class="dk-act pri" data-a="fix" type="button" hidden>${e(T.steps[4])}</button>
        <button class="dk-act pri" data-n="send" type="button" hidden>${e(T.send)}</button><button class="dk-act" data-n="cancel" type="button" hidden>${e(T.cancel)}</button></div>`);
    const cap = document.getElementById('dkCap'), car = document.getElementById('dkCar'), track = document.getElementById('dkTrack');
    const stage = car.closest('.dk-stage'), viewport = stage.parentElement;
    const stageRel = node => {
      const r = node.getBoundingClientRect(), origin = (G.compact ? stage : D.root).getBoundingClientRect();
      return { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
    };
    const prevB = document.getElementById('dkPrev'), nextB = document.getElementById('dkNext');   // 왼쪽 · 오른쪽 (아랍어는 왼쪽이 다음)
    prevB.onclick = () => go(rtl ? 1 : -1); nextB.onclick = () => go(rtl ? -1 : 1);
    // 2026-12-01 장혁 피드백: 왼쪽부터 [승인](빨강) [수정 요청] [삭제] — 카드 왼쪽 끝에서 시작. '다시 준비'는 없음 (자동 재시도는 서버가)
    const acts = [...D.root.querySelectorAll('.dk-act[data-a]')], barEl = D.root.querySelector('.dk-bar');
    const anL = document.getElementById('dkAnL'), sendB = D.root.querySelector('[data-n="send"]'), cancelB = D.root.querySelector('[data-n="cancel"]');
    let msOn = false, ms = null;   // LG.com 캡처에서 찾은 누락 (bulk-missing.js, 2026-12-24) — 그 칸이 오른쪽에 있으면 문제 설명 칸은 접는다
    let annot = null;   // 수정 요청 주석 모드 (bulk-annotate.js) — 그동안 넘기기 · 끌기 · 키는 멈춘다
    // 오른쪽 칸 (2026-11-27 장혁 피드백 '단순하게'): 맨 위 큰 한 문장(무슨 일인지) + 그 아래 lg.com 원본(빠진 문구 · 이미지). 화면에 같은 말은 한 번만.
    //   카드 바로 옆, 꼭지가 문제 자리를 가리킴. 문제가 여럿이면 칸 바로 밑에 '1/3 ⌄' — 누르면 다음 문제로, 칸 내용도 그 문제 것으로
    const cmpEl = document.getElementById('dkCmp'), cmpBox = cmpEl.querySelector('.dk-cmp-box'), cmpH = cmpEl.querySelector('.dk-cmp-h'), cmpB = cmpEl.querySelector('.dk-cmp-b'), cmpS = cmpEl.querySelector('.dk-cmp-s'), cmpN = cmpEl.querySelector('.dk-cnav');
    const HEAD = { img: T.bImg, lines: T.bLines, sum: T.bSum, spec: T.bSpec, specUnknown: T.bSpecUnknown, cmp: T.bCmp, preview: T.bPreview, n12: T.bLimit, sumv: T.bSumv, hid: T.bHid, old: T.bOld, label: T.bLabel, fetch: T.bFetch, fail: T.bFail };
    let cmpT = 0, pointFrame = 0, sliding = false;
    // Shopee 에 넣을 이미지 고르기 (2026-12-24, bulk-images.js): 한도에 걸린 제품의 안내 칸에서. 승인한 것은 승인을 되돌린 뒤에
    const canPick = (u) => (!window.BulkReview || BulkReview.can('build')) && C.job.status === 'ready' && !busy(u) && u[0].status === 'ok' && !['ok', 'removed'].includes(u[0].check) && BulkImages.all(u[0]).length > pdpImgs(u[0]).length;
    function pickImages(u) {
      BulkImages.open({ it: u[0], L: core.L, esc: e, api: core.api, base: C.api, small,
        who: async () => { if (C.share && window.BulkReview) return (await BulkReview.ensureName(core)) || null; try { return sessionStorage.getItem('clia_user') || localStorage.getItem('clia-bulk-mail') || ''; } catch (_) { return ''; } },
        done: async (t, undo) => { await refresh(core); if (alive) { for (const x of list[i]) logs.delete(String(x.row)); sync(); } if (window.BulkReview) BulkReview.toast(core, t, undo); } });
    }
    function cmp(later) {
      if (later) {
        clearTimeout(cmpT);
        sliding = true; cmpEl.hidden = true;
        cmpT = setTimeout(() => { sliding = false; cmp(); }, later);
        return;
      }
      const c = el, prob = !!c && c.classList.contains('dk-prob'), ps = !c ? [] : prob ? c._issues : busy(list[i]) ? [] : (c._issues || []).filter((x) => x.kind === 'pick');
      const k = prob ? c._pi || 0 : 0, p = ps[k];
      if (!p || sliding || (drag && drag.on) || !alive || annot || msOn) { cmpEl.hidden = true; if (alive && el && !sliding && !annot) logPlace(); return; }
      const marks = prob ? issueMarks(c, k) : [];
      const src = /^(https?:)?\/\//i.test(p.src || '') ? p.src : '';
      if (cmpEl._issue !== p) {
        cmpEl._issue = p;
        cmpS.textContent = '';
        cmpH.textContent = p.kind === 'pick' ? BulkImages.tx(core.L).head : HEAD[p.kind]; cmpBox.classList.toggle('dk-info', p.kind === 'pick');
        if (src) {
          cmpB.innerHTML = '<img alt="" decoding="async">';
          const im = cmpB.firstChild;
          im.onerror = () => { if (cmpEl._issue !== p) return; im.hidden = true; cmpS.textContent = T.noOrig; cmp(); };
          im.onload = () => cmp();
          im.src = src;
        } else if (p.rows && p.rows.length) {
          cmpB.innerHTML = `<ul class="dk-pl">${p.rows.map(r => `<li>${e(r.label)} · ${e(r.value)}</li>`).join('')}</ul>`;
        } else {
          cmpB.innerHTML = p.lines && p.lines.length ? `<ul class="dk-pl">${p.lines.map((line) => `<li>${e(line)}</li>`).join('')}</ul>` : '';
        }
        if (p.model) cmpB.insertAdjacentHTML('afterbegin', `<p><strong>${e(p.model)}</strong></p>`);
        if (['n12', 'pick'].includes(p.kind) && canPick(list[i])) {
          cmpB.insertAdjacentHTML('beforeend', `<button type="button" class="clia-btn dk-pickb">${e(BulkImages.tx(core.L).btn)}</button>`);
          cmpB.lastElementChild.onclick = () => pickImages(list[i]);
        }
        const keepFocus = cmpN.contains(document.activeElement);
        cmpN.innerHTML = ps.length > 1 ? `<em>${k + 1}/${ps.length}</em><button type="button" aria-label="${e(T.nextP)}" title="${e(T.nextP)}">${DN}</button>` : '';
        const nb = cmpN.querySelector('button'); if (nb) { nb.onclick = () => seek(el, k + 1); if (keepFocus) nb.focus({ preventScroll: true }); }
      }
      cmpBox.dataset.location = marks.length ? 'mapped' : 'unknown';
      cmpBox.querySelector('.dk-cmp-location').textContent = ['fail', 'preview', 'specUnknown', 'cmp', 'n12', 'pick', 'label', 'sumv', 'hid', 'old'].includes(p.kind) || marks.length ? '' : T.noLocation;
      const rc = stageRel(c.querySelector('.dk-sc'));
      // Point to the visible part of this issue only. A scrolled-out region has no arrow.
      const visible = marks.map(stageRel).find((r) => r.w > 0 && r.y + r.h >= rc.y && r.y < rc.y + rc.h);
      const target = visible && (Math.max(rc.y, visible.y) + Math.min(rc.y + rc.h, visible.y + visible.h)) / 2;
      const room = rtl ? rc.x - 12 : G.w - rc.x - rc.w - 12;
      const W = Math.round(Math.max(0, Math.min(320, G.panel, G.stacked ? G.w - 32 : room - 4)));
      cmpEl.style.width = W + 'px'; cmpEl.hidden = false;
      // Keep natural source image sizing. Scroll only evidence longer than the available card.
      cmpEl.style.setProperty('--evidence-height', Math.max(100, G.ch - (cmpEl.offsetHeight - cmpB.offsetHeight) - 4) + 'px');
      const H = cmpEl.offsetHeight, boxH = cmpBox.offsetHeight;
      const y = G.stacked ? G.y + G.ch + 10 : Math.round(Math.max(G.y, Math.min(G.y + Math.max(0, G.ch - H), visible ? target - boxH * 0.4 : G.y)));
      const x = G.stacked ? (G.w - W) / 2 : rtl ? rc.x - 12 - W : rc.x + rc.w + 12;
      cmpEl.style.transform = `translate(${Math.round(x)}px,${y}px)`;
      stage.style.minHeight = Math.max(G.y + G.ch + 16, y + H + 16) + 'px';
      const alignPoint = () => {
        const offset = target - stageRel(cmpBox).y - cmpBox.clientTop;
        const show = !G.stacked && !!visible && offset >= 0 && offset <= cmpBox.clientHeight;
        cmpBox.classList.toggle('dk-point', show);
        if (show) cmpEl.style.setProperty('--ay', offset + 'px');
        if (alive && cmpEl.getAnimations().some(a => a.playState === 'running')) pointFrame = requestAnimationFrame(alignPoint);
      };
      cancelAnimationFrame(pointFrame);
      alignPoint();
      logPlace();
    }
    const sgn = rtl ? -1 : 1, GAP = 28, PAR = 64, WIN = 2;   // 다음 카드 방향 · 카드 사이 · 패럴랙스 폭 · 앞뒤로 둘 카드 수
    // 카드는 화면 높이에 맞춰 크게 (상세 이미지까지 보게) — 폭은 높이의 ~75%, 320~520px, 가운데. 위 168px 는 숫자 · 버튼 · 모델 · 짧은 한 줄
    const geo = () => {
      const root = rel(D.root), compact = root.w <= 700 || root.h < 520;
      D.root.classList.toggle('dk-compact', compact);
      viewport.tabIndex = compact ? 0 : -1;
      const tabH = G_() ? 44 : 0;   // 통합: PDP 바로 위 마켓플레이스 탭
      if (!compact) {
        const y = 168 + tabH, ch = Math.max(340, root.h - y - 16);
        const cw = Math.round(Math.max(320, Math.min(520, ch * 0.75, root.w * 0.36)));
        const x = Math.round((root.w - cw) / 2);
        const side = Math.max(60, Math.min(cw * 0.55, (root.w - cw) / 2 - GAP - 72));
        return { x, y, ch, cw, w: root.w, side, step: cw + GAP, panel: Math.max(200, side + GAP + 6) };
      }
      const st = rel(viewport), y = 18 + tabH, stacked = st.w < 700;
      const ch = Math.max(190, st.h - y - (stacked ? 265 : 16));
      const cw = Math.round(Math.min(stacked ? st.w - 104 : st.w * 0.36, 520, Math.max(250, ch * 0.75)));
      const x = Math.round((st.w - cw) / 2);
      const side = Math.max(0, Math.min(cw * 0.55, x - GAP - 52));
      return { x, y, ch, cw, w: st.w, side, step: cw + GAP, compact, stacked, panel: stacked ? st.w - 32 : x - 60 };
    };
    let G = geo();
    const cards = new Map();   // list 번호 → 카드 (가운데 ± WIN 장만)
    function place() {   // 캐러셀 틀 · 화살표 · 끝으로 갈수록 흐려지는 가장자리
      G = geo(); stage.style.minHeight = (G.y + G.ch + 16) + 'px'; const L = G.x - GAP - G.side, W = G.cw + 2 * (GAP + G.side), f = ((G.side + GAP) / W * 100).toFixed(1);
      Object.assign(car.style, { left: L + 'px', top: G.y + 'px', width: W + 'px', height: G.ch + 'px' });
      const m = `linear-gradient(to right, transparent 0%, #000 ${f}%, #000 ${100 - f}%, transparent 100%)`; car.style.webkitMaskImage = m; car.style.maskImage = m;
      prevB.style.top = nextB.style.top = (G.y + G.ch / 2 - 20) + 'px'; prevB.style.left = (G.compact ? 6 : L - 52) + 'px'; nextB.style.left = (G.compact ? G.w - 46 : L + W + 12) + 'px';
      const tb = document.getElementById('uTabs'); if (tb) Object.assign(tb.style, { left: G.x + 'px', top: (G.y - 44) + 'px', width: G.cw + 'px' });
      const padS = Math.round(rtl ? G.w - G.x - G.cw : G.x), padE = G.w - G.cw - padS;   // 버튼 줄은 카드 가운데에 (넘치면 양쪽으로 똑같이)
      barEl.style.paddingInlineStart = G.compact ? '' : padS + 'px'; barEl.style.paddingInlineEnd = G.compact ? '' : Math.max(0, padE) + 'px';
    }
    const cardLeft = (k) => G.side + GAP + sgn * k * G.step;
    function mk(k, before) {
      const sharp = needBig(G.cw) && Math.abs(k - i) <= 1;
      const c = cardEl(core, list[k], sharp); track.insertBefore(c, before || null); c.classList.add('dk-cc'); fullCard(c, G);
      if (sharp) c._sharp = true;
      c.style.left = cardLeft(k) + 'px'; c.style.top = '0px';
      c.addEventListener('click', () => { if (!annot && !moved && k !== i) go(k - i); });
      showAnns(c, list[k]); c._c0 = list[k][0].row + '|' + c0(list[k][0]);
      cards.set(k, c); return c;
    }
    // 패럴랙스: 줄이 미끄러질 때 카드 안 내용이 반대쪽으로 조금 밀렸다가 더 늦게(0.78초) 제자리로 — 쉬고 있을 땐 늘 0 (가장자리가 비지 않게)
    const inners = () => [...cards.values()].map((c) => c.querySelector('.dk-sc > *')).filter(Boolean);
    function parallax(from, anim) {   // from: 움직이기 시작할 때 내용이 뒤처진 정도(px). anim 이 없으면 그 자리 (끄는 중)
      for (const n of inners()) {
        if (!anim || reduced()) { n.style.transition = 'none'; n.style.transform = from ? `translate3d(${from}px,0,0)` : ''; continue; }
        if (from != null) { n.style.transition = 'none'; n.style.transform = `translate3d(${from}px,0,0)`; void n.offsetWidth; }
        n.style.transition = 'transform .78s cubic-bezier(.16,1,.3,1) .04s'; n.style.transform = 'translate3d(0,0,0)';
      }
    }
    let guard = 0;   // 정하고 다음 카드로 넘어간 직후 0.4초는 버튼 셋을 잠근다 (두 번 눌러 다음 것까지 빠지지 않게, 2026-11-28)
    function layout(anim, kick) {   // kick: 넘긴 방향(+1 다음 · -1 이전) — 패럴랙스 시작점
      if (anim && !reduced()) track.style.transition = 'transform .52s cubic-bezier(.16,1,.3,1)'; else track.style.transition = 'none';
      track.style.transform = `translate3d(${-sgn * i * G.step}px,0,0)`;
      if (anim && !reduced()) cmp(620);
      else { clearTimeout(cmpT); sliding = false; }
      for (let k = i - WIN; k <= i + WIN; k++) if (k >= 0 && k < list.length && !cards.has(k)) mk(k);
      for (const [k, c] of cards) {
        const on = k === i; if (c.classList.contains('dk-on') && !on) setTimeout(() => { if (!c.classList.contains('dk-on')) c.querySelector('.dk-sc').scrollTop = 0; }, 560);   // 다시 오면 맨 위부터
        const entering = on && !c.classList.contains('dk-on');
        c.classList.toggle('dk-on', on);
        if (entering) seek(c, 0);
        if (Math.abs(k - i) > WIN) { cards.delete(k); setTimeout(() => c.remove(), anim ? 560 : 0); }
      }
      if (el !== cards.get(i)) viewport.scrollTop = 0;
      el = cards.get(i);
      parallax(kick ? sgn * kick * PAR : null, anim);
      panel();
      for (const k of [i, i + 1, i - 1]) if (cards.has(k)) sharpen(cards.get(k));   // 지금 제품부터
      // 지금 제품: 슬라이스를 찍은 같은 HTML 로 (bulk-pdp-html.js — 없으면 슬라이스 그대로). 다 그린 뒤 주석 · 문제 표시를 다시 잰다
      if (window.BulkPdpHtml) cards.forEach((c) => BulkPdpHtml.detach(c));   // HTML 은 [수정 요청] 동안만 (annotate) — 넘기면 지운다 (메모리)
      for (const v of [list[i + WIN + 1], list[i - WIN - 1]]) if (v) for (const src of pdpImgs(v[0]).slice(0, 2).map(small)) { const im = new Image(); im.src = src; }   // 그다음 장 미리
    }
    // 작은 사본 → 큰 사본: 큰 것을 다 받아 풀어 둔 뒤(decode) 바꾼다 — 바뀌는 순간 비거나 깜빡이지 않게. 장 크기 비율은 같아 자리(문제 표시 · 주석)는 그대로
    function sharpen(c) {
      if (!c || c._sharp || !needBig(G.cw)) return;
      c._sharp = true;
      for (const im of c.querySelectorAll('.dk-si img[data-big]')) {
        if (im.getAttribute('src') === im.dataset.big) continue;
        const pre = new Image(); pre.decoding = 'async'; pre.src = im.dataset.big;
        (pre.decode ? pre.decode() : new Promise((ok, no) => { pre.onload = ok; pre.onerror = no; }))
          .then(() => { if (im.isConnected) im.src = pre.src; }).catch(() => {});   // 못 받으면 작은 사본 그대로
      }
    }
    // 드래그 · 스와이프 (세로로 움직이면 PDP 스크롤에 양보) · 트랙패드 가로 밀기
    let drag = null, moved = false, wheelLock = 0;
    car.addEventListener('pointerdown', (ev) => { if (ev.button !== 0 || annot) return; drag = { x: ev.clientX, y: ev.clientY, t: performance.now(), on: false, id: ev.pointerId }; moved = false; });
    car.addEventListener('pointermove', (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
      if (!drag.on) { if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return; if (Math.abs(dy) >= Math.abs(dx)) { drag = null; return; } drag.on = true; moved = true; cmpEl.hidden = true; car.setPointerCapture(ev.pointerId); car.classList.add('dk-drag'); }
      const edge = (sgn * dx > 0 && i === 0) || (sgn * dx < 0 && i === list.length - 1), ddx = edge ? dx * 0.3 : dx;   // 끝에서는 덜 끌림
      track.style.transition = 'none'; track.style.transform = `translate3d(${-sgn * i * G.step + ddx}px,0,0)`;
      parallax(-ddx * 0.22, false);   // 끄는 동안 내용은 덜 따라옴
    });
    const endDrag = (ev) => {
      const d = drag; drag = null; car.classList.remove('dk-drag'); if (!d || !d.on) return;
      const dx = ev.clientX - d.x, v = dx / Math.max(1, performance.now() - d.t), s = sgn * dx, sv = sgn * v;
      if ((s < -60 || sv < -0.45) && go(1)) return; if ((s > 60 || sv > 0.45) && go(-1)) return;
      layout(true);   // 제자리로
    };
    car.addEventListener('pointerup', endDrag); car.addEventListener('pointercancel', endDrag);
    car.addEventListener('wheel', (ev) => {
      if (annot) return;
      if (Math.abs(ev.deltaX) <= Math.abs(ev.deltaY)) return;
      ev.preventDefault(); const now = performance.now(); if (now < wheelLock || Math.abs(ev.deltaX) < 20) return;
      wheelLock = now + 450; go(sgn * Math.sign(ev.deltaX));
    }, { passive: false });
    const stateOf = (u) => (isRemoved(u) ? 'rm' : isChg(u) ? 'chg' : busy(u) || (ms && ms.saving(u[0])) ? 'busy' : passed(u) || isOk(u) ? 'ok' : 'review');   // saving: 저장이 줄 서 있는 동안도 승인을 막는다
    // 지금 상태 (Review): 대기 · 승인 · 수정 요청 · 삭제 — AI 가 통과시켰어도 사람이 승인하기 전엔 대기
    // Fix 에서 고쳐 다시 준비된 수정 요청 = 「Fixed」 (그리드 bulk-review.js fixedU 와 같은 말, 2026-12-10)
    const fixedU = (u) => isChg(u) && (G_() ? u.filter((x) => x.check === 'changes') : u).every((x) => x.change && x.change.fixedAt);
    const stTxt = (u) => (isRemoved(u) ? T.stRemoved : fixedU(u) ? T.stFixed : isChg(u) ? T.stChanges : isOk(u) ? T.stApproved : empty(u) ? noneL(u) : T.stPending) || '';
    // 최근 결정 3건 (review-log.js) — 제품을 바꿀 때마다, 결정하면 다시
    const logEl = document.getElementById('dkLog'), logs = new Map();
    function hist(u) {
      const row = u[0].row, k = String(row);
      if (!window.BulkReview) return;
      if (isChg(u) && u[0].change && u[0].check === 'changes' && BulkReview.changeHtml) { logEl.innerHTML = BulkReview.changeHtml(core, u[0].change); logEl.hidden = !!annot; logPlace(); setTimeout(() => { if (alive) logPlace(); }, 700); return; }   // 수정 요청: 기록 대신 요청 내용 (PDP 위 핀과 같은 번호)
      const draw = (evs) => { if (alive && list[i] && list[i][0].row === row) { logEl.innerHTML = BulkReview.historyHtml(core, evs); logEl.hidden = !evs.length || !!annot; logPlace(); setTimeout(() => { if (alive) logPlace(); }, 700); } };   // 카드가 자리 잡은 뒤 한 번 더
      if (logs.has(k)) { draw(logs.get(k)); return; }
      logEl.hidden = true;
      BulkReview.events(core, row, 3).then((evs) => { logs.set(k, evs); draw(evs); }).catch(() => {});
    }
    // 옆 칸 자리: 넓으면 카드 옆 (side 'start' = 이력, 비교 칸의 반대쪽 · 'end' = 주석 목록, 비교 칸 자리) · 좁으면 카드 아래
    function sidePlace(elm, side) {
      if (elm.hidden || !el) return;
      const rc = stageRel(el.querySelector('.dk-sc')), right = (side === 'end') !== rtl;
      const room = right ? G.w - rc.x - rc.w - 28 : rc.x - 28, W = Math.round(Math.max(0, Math.min(side === 'end' ? 320 : 260, room)));
      if (G.stacked || G.compact || W < 160) {
        const WW = Math.round(Math.min(G.w - 32, 520)), below = cmpEl.hidden ? G.y + G.ch + 10 : Math.max(G.y + G.ch + 10, (parseFloat(stage.style.minHeight) || 0) - 6);
        Object.assign(elm.style, { width: WW + 'px', transform: `translate(${Math.round((G.w - WW) / 2)}px,${Math.round(below)}px)` });
        stage.style.minHeight = (below + elm.offsetHeight + 16) + 'px';
        return;
      }
      elm.style.width = W + 'px';
      elm.style.transform = `translate(${Math.round(right ? rc.x + rc.w + 16 : rc.x - 16 - W)}px,${G.y}px)`;
    }
    // 카드 옆(시작 쪽) 한 줄: [LG.com과 비교] · [As is description] 위 · 이력 아래
    const sideEl = document.getElementById('dkSide'), toolEl = document.getElementById('dkTools'), cklEl = document.getElementById('dkCkl');
    const apEl = document.getElementById('uAp'), tabEl = document.getElementById('uTabs');
    const logPlace = () => { sideEl.hidden = !!annot || (logEl.hidden && toolEl.hidden && cklEl.hidden && (!apEl || apEl.hidden)); sidePlace(sideEl, 'start'); };
    // ── 옆 팝업 (2026-12-08 장혁, review-pop.js): 같은 탭 · 같은 화면에서 오른쪽에 하나만 — 두 버튼이 서로 바꾼다.
    //   LG.com 은 준비된 캡처를 이 카드와 1:1 로 같이 스크롤 (카피 + 이미지 세트끼리) · As is 는 올린 엑셀의 원래 설명. 체크리스트는 Review complete 에서 한 번 (bulk-review.js)
    const PT = window.ReviewPop ? ReviewPop.tx(core.L) : null, facts = new Map();
    const factsOf = (row) => { if (!facts.has(row)) facts.set(row, core.api(`${C.api}/lg?row=${row}`).catch((x) => { facts.delete(row); throw x; })); return facts.get(row); };
    const pop = window.ReviewPop ? ReviewPop.create({ L: core.L, esc: e, rtl, api: core.api, base: C.api, share: !!C.share, channel: C.job.channel, facts: factsOf, canPrep: () => !window.BulkReview || BulkReview.can('review.prepare'), next: () => list.slice(i + 1, i + 4).map((u) => u[0]),
      onLg: (x) => ms && ms.onLg(x), onShot: (c, s, x) => ms && ms.onShot(c, s, x), onEsc: () => !!ms && ms.onEsc(),
      onChange: (k) => { toolEl.querySelectorAll('[data-pop]').forEach((b) => { const on = b.dataset.pop === k; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }); } }) : null;
    // ── 사람이 LG.com 캡처와 견주다 찾은 누락 (2026-12-24 장혁님): 자동 체크에 아무 표시가 없어도 캡처에 표시 → PDP 에 추가 · 수정 요청 ──
    ms = pop && window.BulkMissing && window.CliaMissing ? BulkMissing.create({ L: core.L, esc: e, rtl, api: core.api, base: C.api, root: D.root, pop: () => pop, card: () => el, unit: () => list[i], imgs: (it) => (BulkImages.outOf(it).length ? BulkImages.all(it).map((x) => x.src) : pdpImgs(it)), posOf: (it, n) => { const a = BulkImages.all(it)[n - 1]; return a && BulkImages.outOf(it).length ? pdpImgs(it).indexOf(a.src) + 1 : n; },
      can: (cap) => !window.BulkReview || BulkReview.can(cap), busyDoc: () => !!annot, sync: () => { if (alive) sync(); }, ready: () => C.job.status === 'ready' && !annot && (!busy(list[i]) || quiet(list[i])) && !empty(list[i]) && list[i][0].status === 'ok',
      state: (u) => (isOk(u) ? 'approved' : isRemoved(u) ? 'removed' : ''),
      who: async () => { if (C.share && window.BulkReview) return (await BulkReview.ensureName(core)) || null; try { return sessionStorage.getItem('clia_user') || localStorage.getItem('clia-bulk-mail') || ''; } catch (_) { return ''; } },
      // 이 제품에 머문다 (다음 제품으로 넘기지 않는다) — 하나를 더 찾을 수 있다
      ask: async (a) => {
        const u = list[i]; if (C.share && window.BulkReview && !(await BulkReview.ensureName(core))) return false;
        if ((await act(core, targets(u, 'changes'), 'changes', { annotations: [a], append: true })) !== true) { sync(); return false; }
        for (const x of u) logs.delete(String(x.row)); ticks.delete(ukey(u)); if (window.BulkReview) BulkReview.decided(core); sync(); return true;
      },
      reload: async () => { await refresh(core); if (!alive) return; if (ms) ms.synced(); for (const x of list[i]) logs.delete(String(x.row)); sync(); },
      toast: (t, undo) => window.BulkReview && BulkReview.toast(core, t, undo), names: (chs) => (window.BulkUni ? BulkUni.names(chs) : chs.join(' · ')),
      place: (box) => sidePlace(box, 'end'), onPanel: (on) => { if (on !== msOn) { msOn = on; cmp(); } } }) : null;
    if (ms) pop.el.addEventListener('click', ms.click);
    // ── 통합: 마켓플레이스 탭(보기) · 적용할 곳(결정) (2026-12-23) ──
    const ticks = new Map();   // 제품 → 고른 마켓플레이스. 처음에는 아직 정하지 않은 곳 모두
    const ticksOf = (u) => { const k = ukey(u); if (!ticks.has(k)) { const un = chsOf(undecided(u)); ticks.set(k, new Set(un.length ? un : chsOf(u))); } return ticks.get(k); };
    //   수정 요청은 PDP 위 자리를 가리킨다 → 내용이 다르면 보고 있는 마켓플레이스에만
    const targets = (u, a) => (!G_() ? u : rowsFor(u, a, a === 'changes' && u.some((x) => x.diff) ? [u[0].channel] : [...ticksOf(u)]));
    function setTab(u, ch) { (C.tab || (C.tab = new Map())).set(ukey(u), ch); C.units = units(C.job); sync(); }
    function uniDraw(u) {
      if (!apEl) return;
      const T3 = UT(), N3 = U().NAME, chs = U().ALLCH.filter((c) => u.some((x) => x.channel === c)), diff = u.some((x) => x.diff), tk = ticksOf(u), left = unseen(u);
      tabEl.innerHTML = chs.map((c) => { const it = u.find((x) => x.channel === c), on = u[0].channel === c;
        return `<button type="button" role="tab" class="rv-chip-b${on ? ' on' : ''}" aria-selected="${on}" data-tab="${c}">${e(N3[c])}<b>${it.status === 'ok' ? e(T3.imgs(pdpImgs(it).length)) : '–'}</b>${left.some((x) => x.channel === c) ? '<i class="u-dot"></i>' : ''}</button>`; }).join('');
      tabEl.querySelectorAll('button').forEach((b) => { b.onclick = () => { if (!annot && !(el && el._ed) && b.dataset.tab !== u[0].channel) setTab(u, b.dataset.tab); }; });
      apEl.hidden = !!annot || empty(u);
      const stL = { approved: T.stApproved, changes: T.stChanges, removed: T.stRemoved, none: noneL(u), pending: T.stPending };
      apEl.innerHTML = (chs.length > 1 && !busy(u) ? `<p class="${diff ? 'u-diff' : 'u-same'}">${e(diff ? T3.differL : T3.same(U().names(chs)))}</p>` : '')
        + (u.some((x) => x.cut) && !busy(u) ? `<p class="u-diff">${e(T3.guide(U().names([...new Set(u.filter((x) => x.cut).map((x) => x.channel))])))}</p>` : '')
        + `<b>${e(T3.applies)}</b>` + chs.map((c) => { const sub = u.filter((x) => x.channel === c), st = stOf(sub), bl = st === 'pending' && !busy(sub) ? aiOne(sub).find((a) => !a.ok && a.blocked) : null;
          return `<label><input type="checkbox" data-tick="${c}"${tk.has(c) ? ' checked' : ''}${chs.length < 2 ? ' disabled' : ''}><span>${e(N3[c])}</span><em class="u-s-${bl ? 'bad' : st}"${bl ? ` title="${e(why1(bl))}"` : ''}>${e(bl ? why1(bl) : busy(sub) ? T.redoing : stL[st])}</em></label>`; }).join('');
      apEl.querySelectorAll('input').forEach((c) => { c.onchange = () => { if (c.checked) tk.add(c.dataset.tick); else tk.delete(c.dataset.tick); panel(); const n = apEl.querySelector(`[data-tick="${c.dataset.tick}"]`); if (n) n.focus({ preventScroll: true }); }; });
      // [승인]: 먼저 봐야 할 마켓플레이스가 있으면 그곳으로. 일부에만 적용하면 이름을 붙인다
      const okB = acts.find((b) => b.dataset.a === 'ok'), to = chsOf(targets(u, 'ok')), first = left.find((x) => to.includes(x.channel));
      okB.dataset.see = first ? first.channel : '';
      const lab = (b, l, a) => { b.innerHTML = e(l) + (a.length && a.length < chs.length ? `<span class="u-to"> · ${e(U().names(a))}</span>` : ''); };   // 좁은 화면에서는 이름을 뺀다 (적용할 곳에 보인다)
      if (first) okB.textContent = T3.first(N3[first.channel]); else lab(okB, T.approve || T.okIn, to);
      const chB = acts.find((b) => b.dataset.a === 'changes'), ct = chsOf(targets(u, 'changes'));
      lab(chB, T.reqChanges || 'Request changes', ct);
    }
    // 승인 체크리스트는 보여 주기만 (2026-12-08 장혁): 체크 칸 없이 ✓ 아이콘 + 내용 — 실제 체크는 Review complete 에서 한 번
    const CLX = window.ReviewChecklist;
    if (CLX && !cklEl.firstChild) {
      const X = CLX.tx(core.L), ic = '<svg class="dk-cki-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
      cklEl.innerHTML = `<div class="dk-ckh"><b>${e(X.title)}</b></div><ul class="dk-ckls dk-ckro">${CLX.ITEMS.map((id) => `<li data-ck="${id}">${ic}<span><b>${e(X[id][0])}</b> ${e(X[id][1])}</span></li>`).join('')}</ul>`;
    }
    function toolsDraw(u) {
      cklEl.hidden = !CLX || busy(u) || empty(u) || !!annot;
      // ✓ 는 그 BU 의 체크리스트를 확인했을 때만 (2026-12-10 장혁 — 늘 ✓ 라 확인 전인 BU 도 이미 확인한 것처럼 보였다). 예전에 작업 전체로 확인한 작업은 모두 ✓
      const ckd = (C.job && C.job.check) || {}, ckUl = cklEl.querySelector('.dk-ckro');
      if (ckUl) ckUl.classList.toggle('dk-ckoff', !(ckd.finalCheck || (ckd.buChecks || {})[u[0].dv || 'Other']));
      if (!pop || (busy(u) && !quiet(u)) || empty(u) || annot) { toolEl.hidden = true; if (pop && annot) pop.close(); return; }
      const lb = toolEl.querySelector('#dkLgB'), ab = toolEl.querySelector('#dkAsB');
      if (!lb.textContent) { lb.textContent = PT.lgB; ab.textContent = PT.asisB; toolEl.querySelectorAll('[data-pop]').forEach((b) => { b.onclick = () => pop.toggle(b.dataset.pop, list[i][0], el); }); }
      // Edit text: Shopee SG 글(ro)만 · 편집 권한(build) · 공유 링크 아님 — 그 밖의 작업에는 버튼을 만들지 않는다
      const tx = txOf(u[0]), canEd = !C.share && !!tx && !!tx.ro && !document.body.classList.contains('no-build') && !!el && !!el.querySelector('.ck-txt');
      let eb = toolEl.querySelector('#dkEdB');
      if (canEd && !eb) { eb = document.createElement('button'); eb.className = 'clia-btn dk-tb'; eb.type = 'button'; eb.id = 'dkEdB'; eb.textContent = ED.btn; toolEl.appendChild(eb); }
      if (eb) { eb.hidden = !canEd; eb.onclick = () => editText(list[i], el); }
      toolEl.hidden = false;
      pop.follow(u[0], el);
    }
    // ── Edit text (Shopee SG, 2026-12-21): 이 카드의 글을 그 자리에서 고친다 — 새 화면 없음. 이미지 주소는 고칠 수 없다(서버가 그대로 둔다).
    //   [Reset to CLIA text] CLIA 가 만들 글로 · [Cancel] · [Save] 이 제품만 저장 → 승인은 다시. 초록 = CLIA 가 쓴 부분
    const ED = ({ ko: { btn: '글 편집', reset: 'CLIA 글로 되돌리기', cancel: '취소', save: '저장', unsaved: '저장 안 됨', legend: '초록 = CLIA 가 쓴 부분 · 이미지 주소는 그대로', fail: '저장하지 못했어요', limit: 'Shopee 한도 5,000자를 넘어요 — 줄여 주세요' },
      th: { btn: 'แก้ไขข้อความ', reset: 'กลับเป็นข้อความ CLIA', cancel: 'ยกเลิก', save: 'บันทึก', unsaved: 'ยังไม่บันทึก', legend: 'สีเขียว = ส่วนที่ CLIA เขียน · URL รูปภาพคงเดิม', fail: 'บันทึกไม่สำเร็จ', limit: 'เกินขีดจำกัด 5,000 ตัวอักษรของ Shopee' } })[core.L]
      || { btn: 'Edit text', reset: 'Reset to CLIA text', cancel: 'Cancel', save: 'Save', unsaved: 'Unsaved', legend: 'Green = written by CLIA · image URLs stay as they are', fail: 'Could not save', limit: 'Over the Shopee limit of 5,000 characters — please shorten' };
    const LIMIT = 5000;
    function edHtml(s, m) {   // 글 → 초록 구간을 <span class="ck-a"> 로
      let out = '', at = 0;
      for (const [x, y] of (m || []).filter(([x, y]) => x >= 0 && y <= s.length && x < y)) { if (x < at) continue; out += e(s.slice(at, x)) + `<span class="ck-a">${e(s.slice(x, y))}</span>`; at = y; }
      return out + e(s.slice(at));
    }
    async function editText(u, card) {
      if (!card || card._ed || busy(u)) return;
      const it = u[0], x = txOf(it), box = card.querySelector('.ck-txt'); if (!x || !box) return;
      const start = [x.h, x.t].filter(Boolean).join('\n\n');
      const hide = [...card.querySelectorAll('.ck-txt, .ck-more')];
      const wrap = document.createElement('div'); wrap.className = 'ck-edw';
      wrap.innerHTML = `<div class="ck-edbar"><span class="ck-edn" hidden>${e(ED.unsaved)}</span><span class="ck-edc"></span><span class="ck-edsp"></span>`
        + `<button type="button" class="clia-btn ck-edr">${e(ED.reset)}</button><button type="button" class="clia-btn ck-edx">${e(ED.cancel)}</button><button type="button" class="clia-btn primary ck-eds">${e(ED.save)}</button></div>`
        + `<div class="ck-edl">${e(ED.legend)}</div><div class="ck-ed" spellcheck="true" role="textbox" aria-multiline="true"></div><div class="ck-ede" hidden></div>`;
      const ed = wrap.querySelector('.ck-ed'), cnt = wrap.querySelector('.ck-edc'), dirty = wrap.querySelector('.ck-edn'), err = wrap.querySelector('.ck-ede'), saveB = wrap.querySelector('.ck-eds');
      try { ed.contentEditable = 'plaintext-only'; } catch (_) { ed.contentEditable = 'true'; }
      if (ed.contentEditable !== 'plaintext-only') ed.contentEditable = 'true';
      ed.innerHTML = edHtml(start, x.t ? [] : x.m);
      const val = () => ed.innerText.replace(/\u00a0/g, ' ').replace(/\n+$/, '');
      const count = () => { const n = val().length; cnt.textContent = `${n.toLocaleString()} / ${LIMIT.toLocaleString()}`; cnt.classList.toggle('ck-over', n > LIMIT); dirty.hidden = val() === start; };
      ed.addEventListener('input', count);
      card._ed = true; hide.forEach((h) => { h.hidden = true; }); box.before(wrap); count(); ed.focus();
      const close = () => { card._ed = false; wrap.remove(); hide.forEach((h) => { h.hidden = false; }); sync(); };
      wrap.querySelector('.ck-edx').onclick = close;
      wrap.querySelector('.ck-edr').onclick = async () => {
        try { const r = await core.api(`${C.api}/sgtext?row=${it.row}`); ed.innerHTML = edHtml(r.clia, r.marks); count(); err.hidden = true; }
        catch (x2) { err.textContent = `${ED.fail}: ${x2.message}`; err.hidden = false; }
      };
      saveB.onclick = async () => {
        if (val().length > LIMIT && !confirm(ED.limit)) return;
        saveB.disabled = true; err.hidden = true;
        try { await core.api(`${C.api}/text`, { row: it.row, text: val() }); card._ed = false; wrap.remove(); hide.forEach((h) => { h.hidden = false; }); await refresh(core); txLoad(true); if (alive) sync(); }
        catch (x2) { err.textContent = `${ED.fail}: ${x2.message}`; err.hidden = false; saveB.disabled = false; }
      };
    }
    // 남은 주석 (수정 요청) · 승인 뒤 '해결됨' — 번호 마커를 PDP 위에 (누를 것 없음)
    function showAnns(c, u) {
      if (!window.BulkAnnotate || !c || (annot && c === el)) return;
      const it = u[0], ch = it.change, anns = ch && ch.annotations;
      if (ms) ms.show(c, it);   // LG.com 에서 추가한 곳
      if (anns && anns.length && (it.check === 'changes' || (isOk(u) && ch.resolvedAt))) BulkAnnotate.show(c, anns, { resolved: it.check !== 'changes', esc: e });
      else BulkAnnotate.clear(c);
    }
    // [수정 요청] → 주석 모드: 끌어서 사각형 · 눌러서 핀 · 댓글. 버튼 줄은 [요청 보내기] [취소] 둘만 → 주석 목록 (없으면 null)
    function annotate() {
      return new Promise((done) => {
        if (ms) ms.stop();
        cmpEl.hidden = true; logEl.hidden = true; sideEl.hidden = true; D.root.classList.add('dk-annot');
        acts.forEach((b) => { b.hidden = true; }); sendB.hidden = cancelB.hidden = false; sendB.disabled = true;
        prevB.disabled = nextB.disabled = true;
        let ctl = null;
        const finish = (v) => {
          if (!annot) return;
          annot = null; if (ctl) ctl.destroy();
          if (window.BulkPdpHtml) BulkPdpHtml.detach(card);   // 보내기 · 취소 → 다시 슬라이스 이미지 (저장한 블록 자리에 테두리 + 번호)
          D.root.classList.remove('dk-annot'); sendB.hidden = cancelB.hidden = true; acts.forEach((b) => { if (b.dataset.a !== 'retry' && b.dataset.a !== 'fix' && b.dataset.a !== 'undo') b.hidden = false; });
          if (alive) { panel(); showAnns(el, list[i]); }
          done(v);
        };
        const cur = annot = { finish };
        const card = el, o = { T, esc: e, rtl, list: anL, place: () => sidePlace(anL, 'end'), onChange: (n) => { sendB.disabled = !n; }, onCancel: () => finish(null) };
        ctl = BulkAnnotate.edit(el, o);
        if (!ctl) { finish(null); return; }
        // 이 제품만 슬라이스를 찍은 같은 HTML 로 (다 그려지면) → 블록을 눌러 고른다. 그 전 · 문서가 없으면 끌어서 사각형 · 핀 그대로
        if (window.BulkPdpHtml) BulkPdpHtml.attach(card, pdpImgs(list[i][0])).then((ok) => {
          if (!ok || annot !== cur) return;
          o.pick = (x, y) => BulkPdpHtml.blockAt(card, x, y); o.rectOf = (b) => BulkPdpHtml.rectIn(card, b, card.querySelector('.an-layer'));
        });
        sendB.onclick = () => { const r = ctl.result(); if (r.length) finish(r); };
        cancelB.onclick = () => finish(null);
      });
    }
    const toFix = (u) => u.slice().sort((a, b) => a.row - b.row).find((x) => x.check === 'changes' && !(x.change && x.change.fixedAt));   // 통합: 아직 안 고친 첫 마켓플레이스 (Shopee 부터 — 고친 것이 다른 곳에도 옮겨진다)
    function panel() {
      const u = list[i], it = u[0], g = G, s = stateOf(u);
      if (!busy(u)) sawTab(u);
      D.root.dataset.st = s;   // 화면 배경 · 카드 테두리가 상태를 따른다
      if (all) {
        document.getElementById('dkI').textContent = i + 1; document.getElementById('dkNn').textContent = ' / ' + list.length;
        document.getElementById('dkProg').style.width = ((i + 1) / list.length * 100) + '%';
      } else {   // 검토: 지금 정할 수 있는 것만 센다 (다시 준비 중 · 저절로 통과한 것은 빼고) — 다시 준비 중인 카드에 있으면 'n' 자리는 –
        const cnt = list.filter(countable), k = cnt.indexOf(u);
        document.getElementById('dkI').textContent = k >= 0 ? k + 1 : '–'; document.getElementById('dkNn').textContent = ' / ' + cnt.length;
        if (k >= 0) document.getElementById('dkProg').style.width = ((k + 1) / cnt.length * 100) + '%';
      }
      // 위엔 모델명과 제품군만 표시.
      const fam = typeOf(u);
      const aiBad = !busy(u) && !empty(u) && (G_() ? aiRows([it]) : aiRows(u)).some((x) => !x.ok && !x.sys), nAnn = ((it.change && it.change.annotations) || []).length;
      cap.innerHTML = `<div class="dk-cr"><b>${e(it.model || '')}</b>${fam ? `<span class="dk-fam">${e(fam)}</span>` : ''}</div>` + (s === 'busy' ? `<span>${e(redoLine(u))}</span>`
        : `<div class="dk-stt"><em class="rv-chip rv-c-${isRemoved(u) ? 'removed' : isChg(u) ? 'changes' : isOk(u) ? 'approved' : 'pending'}">${e(stTxt(u))}${isChg(u) && !fixedU(u) && nAnn ? ` · ${nAnn}` : ''}</em>${isOk(u) && u.some((x) => x.checkedSelf) ? `<em class="rv-chip rv-c-self">${e(T.selfOk)}</em>` : ''}${isOk(u) && nAnn && it.change.resolvedAt ? `<em class="rv-chip rv-c-res">${e(T.annRes)} · ${nAnn}</em>` : ''}${aiBad ? `<em class="rv-chip rv-c-ai">${e(T.fReview)}</em>` : ''}${!aiBad && sysNote(u) ? `<em class="rv-chip rv-c-pending">${e(why(sysNote(u)))}</em>` : ''}</div>`);
      cmp();
      toolsDraw(u);
      uniDraw(u);
      if (ms) ms.draw(u);
      hist(u);
      nav({ step: inCheck ? 'check' : 'review', view: 'one', set: all ? null : 'needs', row: it.row }, C.push); C.push = false;
      cap.style.left = g.x + 'px'; cap.style.width = g.cw + 'px';
      (rtl ? nextB : prevB).disabled = !i; (rtl ? prevB : nextB).disabled = i >= list.length - 1;
      // 버튼 셋은 늘 같은 자리 — 상태에 맞지 않는 것은 흐리게
      const chk = !!(el && el._checked);   // ✓ 확인됨을 보여 주는 동안은 누를 것 없음
      // 승인: AI 가 통과시킨 것도 사람이 (2026-12-01) — 이미 승인 · 삭제 · 준비 중 · 막는 문제가 있으면 흐리게. 삭제한 것은 같은 자리 버튼이 '되돌리기'
      // 서버에서 끝내 준비하지 못한 행(시스템 보류, 2026-12-07): [다시 준비]만 더 — 서버가 줄 서서 다시 만든다. 승인 · 수정 요청은 그대로 막힘 (공유 링크는 없음)
      const sysH = !C.share && sysHold(u), rtB = acts.find((b) => b.dataset.a === 'retry'); if (rtB) rtB.hidden = !(sysH || (!C.share && isOld(u)));
      // [Fix] (2026-12-10 장혁 — 제작자의 할 일): 아직 안 고친 수정 요청 · 제작 권한이 있을 때만 (BulkReview.fixJob — 공유 링크는 서버가 준 작업 id)
      const fxB = acts.find((b) => b.dataset.a === 'fix'), fxOn = isChg(u) && !!toFix(u) && s !== 'busy' && !!(window.BulkReview && BulkReview.fixJob()) && C.job.status === 'ready';
      if (fxB) fxB.hidden = !fxOn;
      // [Undo] (2026-12-10 장혁님): 승인 · 수정 요청 · 빼기로 정한 제품은 언제든 다시 Pending 으로 — 버튼 줄의 같은 자리(빼기 옆). 권한은 승인자(body.no-decide 가 숨김 · 서버 403)
      const decided = isOk(u) || isChg(u) || isRemoved(u), unB = acts.find((b) => b.dataset.a === 'undo'); if (unB) unB.hidden = !decided || D.root.classList.contains('dk-annot');
      const can = { undo: !chk && decided && s !== 'busy', fix: !chk && fxOn, retry: !chk && (sysH || isOld(u)), remove: !chk && s !== 'rm', changes: !chk && s !== 'rm' && s !== 'busy' && !empty(u),
        ok: !chk && s !== 'rm' && s !== 'busy' && !isOk(u) && u.every(x => x.status === 'ok' && !(x.ai || []).some(a => !a.ok && a.blocked)) };
      if (G_()) {   // 통합: 고른 마켓플레이스에 할 수 있는 것
        for (const a of ['remove', 'changes', 'ok', 'undo']) can[a] = !chk && s !== 'busy' && targets(u, a).length > 0;
        if (unB) unB.hidden = !u.some((x) => x.check) || D.root.classList.contains('dk-annot');
      }
      const locked = performance.now() < guard;
      acts.forEach((b) => { b.disabled = locked || !can[b.dataset.a]; });
    }
    // 뺀 뒤 5초 동안 '되돌리기' (숫자 옆) — 누르면 그 제품을 다시 검토로, 그 카드로 돌아간다
    const undoEl = document.getElementById('dkUndo'); let undoT = 0;
    function offerUndo(u, label) {
      clearTimeout(undoT);
      undoEl.firstElementChild.textContent = `${label || T.undone} · ${u[0].model || ''}`;
      const ub = undoEl.lastElementChild; ub.textContent = T.undo; undoEl.hidden = false;
      if (!reduced()) undoEl.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: EZ.out });
      ub.onclick = async () => {
        clearTimeout(undoT); undoEl.hidden = true;
        if ((await act(core, u, 'undo')) !== true) { sync(); return; }
        sync();
        const k = list.findIndex((x) => ukey(x) === ukey(u));
        if (alive && k >= 0 && k !== i) { const d = Math.sign(k - i); i = k; layout(true, d); }
      };
      undoT = setTimeout(() => { undoEl.hidden = true; }, 5000);
    }
    // 빌더(Fix)를 닫으면 이 카드를 서버 상태로 다시 (고친 것은 '다시 준비 중' → Fixed)
    const onFixClosed = async () => { if (!alive) { removeEventListener('clia-edit-closed', onFixClosed); return; } await refresh(core); if (alive) sync(); };
    addEventListener('clia-edit-closed', onFixClosed);
    const onTx = () => { if (!alive) { removeEventListener('clia-texts', onTx); return; } sync(); };   // 설명 글이 오면 카드를 다시 (2026-12-14)
    addEventListener('clia-texts', onTx);
    acts.forEach((b) => { b.onclick = async () => {
      const u = list[i];
      let a = b.dataset.a, opts = a === 'ok' ? { override: true } : null;
      if (a === 'retry') { acts.forEach((x) => { x.disabled = true; }); await act(core, u, 'retry'); sync(); return; }   // 다시 준비: 이 카드에 남아 '준비 중'으로
      if (a === 'ok' && b.dataset.see) { setTab(u, b.dataset.see); return; }   // 통합: 아직 안 본 마켓플레이스 먼저
      if (a === 'fix') { BulkReview.openFix(core, toFix(u).row); return; }   // 빌더 Fix 모드 (닫으면 목록을 다시 받는다 — clia-edit-closed)
      if (C.share && window.BulkReview && !(await BulkReview.ensureName(core))) return;   // 공유 링크: 검토자 이름을 먼저 (기록용)
      if (a === 'changes' && window.BulkAnnotate && el && el.querySelector('.ck-imgs img')) {   // 수정 요청: PDP 위 주석 (2026-12-01)
        const anns = await annotate();
        if (!anns || !alive) return;
        // LG.com 에서 찾은 누락으로 이미 보낸 요청은 남긴다 (2026-12-24) — 새 주석 목록이 통째로 바꾸면 사라진다
        const left = u[0].check === 'changes' && u[0].change && !u[0].change.fixedAt ? (u[0].change.annotations || []).filter((x) => x.lg && !x.lg.done) : [];
        opts = { annotations: [...left, ...anns] };
      } else if (a === 'changes') {   // PDP 가 없는 제품(준비 실패 등): 사유 한 칸
        const f = window.BulkReview && await BulkReview.askChanges(core, { n: 1, pos: posNow(), prev: u[0].change && u[0].check === 'changes' ? u[0].change.comment : '' });
        if (!f || !alive) return;
        opts = { comment: f.comment, pos: f.pos };
      }
      acts.forEach((x) => { x.disabled = true; });
      const its = targets(u, a);
      if ((await act(core, its, a, opts)) !== true) { sync(); return; }
      for (const x of u) logs.delete(String(x.row));
      ticks.delete(ukey(u));
      if (window.BulkReview) BulkReview.decided(core);
      sync();
      if (!alive) return;
      if (a === 'remove') offerUndo(its);
      if (a === 'changes') offerUndo(its, T.stChanges);
      if (a === 'undo') return;
      if (G_() && list[i] && ukey(list[i]) === ukey(u) && rowsFor(undecided(list[i]), 'ok', chsOf(u)).length) {   // 통합: 아직 정하지 않은 마켓플레이스가 남았으면 이 제품에 머물고 그곳을 보인다
        const un = undecided(list[i]); if (!un.some((x) => x.channel === list[i][0].channel)) setTab(list[i], un[0].channel);
        return;
      }
      if (all) { if (i < list.length - 1) { guard = performance.now() + 400; go(1); setTimeout(() => { if (alive) panel(); }, 420); } return; }
      // 검토: 아직 정하지 않은 다음 건으로 (다시 준비 중인 것은 건너뜀) — 없으면 다시 준비가 끝나길 기다렸다가 완료로
      const n = list.length, order = [...Array(n).keys()].map((k) => (i + 1 + k) % n);
      let j = order.find((k) => open(list[k]) && !busy(list[k]));
      if (j == null) j = order.find((k) => open(list[k]));   // 남은 것이 다시 준비 중뿐이면 그 카드로 (통과하면 ✓ 확인됨 → 끝 화면)
      if (j != null && j !== i) { const d = Math.sign(j - i); i = j; guard = performance.now() + 400; layout(true, d); setTimeout(() => { if (alive) panel(); }, 420); return; }
      if (j === i && open(list[i]) && !busy(list[i])) return;
      if (!list.some((x) => open(x))) { leave(); return; }
    }; });
    const c0 = (it) => pdpImgs(it).join('|');
    // 새 카드의 그림 자리를 미리 잡는다 (같은 그림의 크기를 이미 안다) — 그림이 놓이기 전에도 스크롤 자리가 맞게
    const sized = (n, ims) => [...n.querySelectorAll('.ck-imgs .dk-si img')].forEach((im, k) => { const q = ims && ims[k]; if (q && q.naturalWidth) { im.setAttribute('width', q.naturalWidth); im.setAttribute('height', q.naturalHeight); } });
    function sync() {   // 서버 상태로 목록 · 지금 카드 · 줄 다시
      const by = new Map(C.units.map((u) => [ukey(u), u]));
      list = list.map((u) => by.get(ukey(u)) || u);
      for (const [k, c] of cards) {
        const it = list[k][0];
        if (c._checked) { if (performance.now() - c._checked < 1200) continue; c._checked = 0; }
        if (c.classList.contains('dk-rd') && !busy(list[k]) && passed(list[k])) {   // 다시 준비 · 자동 재시도가 통과: 가운데 ✓ 확인됨, 덮개가 걷힌다
          c._checked = performance.now();
          c.classList.remove('dk-rd', 'dk-crawl', 'dk-draw', 'dk-wait', 'dk-work'); c.classList.add('dk-checked');
          cardCover(c, `<span class="dk-okl">${CK}${e(T.chk)}</span>`);
          rise(c.querySelector('.dk-okl'), 6);
          continue;
        }
        if (c._ed) { cardState(c, list[k]); continue; }   // 글 편집 중 (Edit text) — 저장 · 취소 전까지 카드를 바꾸지 않는다
        if (c._content === ckey(it)) {
          c._want = null;   // 저장된 그림으로 되돌아왔다 (넣었다 뺌) — 기다릴 새 그림이 없다
          cardState(c, list[k]);
          showAnns(c, list[k]);
          if (c === el && c.classList.contains('dk-prob') && c._pi == null) seek(c, 0);
        } else if (ms && c === el && ms.holds(c, it)) {
          cardState(c, list[k]); showAnns(c, list[k]);
        } else if (c === el && c._live && c._live.row === it.row && c._next !== c0(it)) {   // 새 그림을 다 받을 때까지는 고친 PDP 그대로 (느린 인터넷에서 빈 카드 · 맨 위로 튀지 않게)
          const key = c._want = c0(it), sh = needBig(G.cw);
          const pre = c._pre = pdpImgs(it).map((u) => { const im = new Image(); im.src = sh ? big(u) : small(u); return im; });
          Promise.race([imgsReady(pre), sleep(20000)]).then(() => { if (alive && c.isConnected && c._want === key) { c._next = key; sync(); } });
          cardState(c, list[k]); showAnns(c, list[k]);
        } else if (c === el && c._live && c._live.row === it.row) {   // 이미 고친 PDP 를 보고 있다: 새 그림을 뒤에서 다 받은 뒤 같은 자리에서 바꾼다
          const old = c, top = c.querySelector('.dk-sc').scrollTop, n = el = mk(k, c), sc = n.querySelector('.dk-sc'); sized(n, old._pre); sc.scrollTop = n._top = top;   // _top: 그림이 놓이면 갈 자리 — 그 전에 카드가 또 바뀌어도 이어 간다
         
          n.classList.add('dk-on'); old.classList.remove('dk-on'); seek(n, 0, true); old.style.cssText += ';transition:none;transform:none;opacity:1;z-index:2;pointer-events:none;filter:none';
          Promise.race([imgsReady([...n.querySelectorAll('.ck-imgs img')]), sleep(6000)]).then(() => {
            if (n.isConnected) { sc.scrollTop = top; n._top = 0; if (n._upd) n._upd(); }
            old.style.opacity = ''; old.style.transition = ''; old.classList.add('ms-bye'); old.style.opacity = '0'; setTimeout(() => { if (window.BulkPdpHtml) BulkPdpHtml.detach(old); old.remove(); }, 220);
          });
        } else {
          const top = c === el && c._c0 === it.row + '|' + c0(it) ? Math.max(c._top || 0, c.querySelector('.dk-sc').scrollTop) : 0;   // 그림은 같고 설명 글만 늦게 왔다 → 보던 자리 그대로
          const had = top > 0 ? [...c.querySelectorAll('.ck-imgs .dk-si img')].map((im) => (im.naturalWidth ? im : { naturalWidth: +im.getAttribute('width'), naturalHeight: +im.getAttribute('height') })) : null;
          const replacement = mk(k, c); if (had) sized(replacement, had);
          c.remove();
          if (c === el) {
            el = replacement;
            el.classList.add('dk-on');
            seek(el, 0, top > 0);
            if (top > 0) {
              const sc = replacement.querySelector('.dk-sc'); sc.scrollTop = top; const at = sc.scrollTop;
              if (at < top) replacement._top = top;
              if (at < top) imgsReady([...replacement.querySelectorAll('.ck-imgs img')]).then(() => { replacement._top = 0; if (Math.abs(sc.scrollTop - at) <= 2) sc.scrollTop = top; });
            }
          }
        }
      }
      panel();
      if (!polling && list.some((u) => busy(u) && !isRemoved(u))) {
        polling = true;
        (async () => {
          while (alive && list.some((u) => busy(u) && !isRemoved(u))) {
            await sleep(2000); await refresh(core); if (!alive) break; sync();
            if (el && el._checked) {   // ✓ 확인됨을 잠깐 본 뒤 — 그 카드는 새 내용으로
              await sleep(Math.max(0, el._checked + 1100 - performance.now())); if (!alive) break;
              for (const c of cards.values()) c._checked = 0;
              sync();
            }
            if (!all && !list.some((x) => open(x))) { leave(); break; }   // 다시 준비가 통과로 끝나 남은 게 없으면 완료로
            if (!all && busy(list[i]) === false && !open(list[i])) {
              let j = list.findIndex((x) => open(x) && !busy(x)); if (j < 0) j = list.findIndex((x) => open(x));
              if (j >= 0 && j !== i) { const d = Math.sign(j - i); i = j; layout(true, d); }
            }
          }
          polling = false;
        })();
      }
    }
    function go(d) { const j = i + d; if (annot || (el && el._ed) || j < 0 || j >= list.length) return false; i = j; layout(true, Math.sign(d)); return true; }
    function posNow() {
      const sc = el && el.querySelector('.dk-sc'); if (!sc) return null;
      const sis = [...el.querySelectorAll('.dk-si')]; if (!sis.length) return null;
      const mid = sc.getBoundingClientRect().top + sc.clientHeight * 0.4;
      let k = sis.findIndex((x) => { const r = x.getBoundingClientRect(); return r.top <= mid && r.bottom > mid; });
      if (k < 0) k = 0;
      const prob = el.classList.contains('dk-prob') && el._issues.length ? el._issues[el._pi || 0] : null;
      return { slice: k + 1, of: sis.length, issue: prob ? (el._pi || 0) : null, kind: prob ? prob.kind : null };
    }
    function fullCard(c, g) {   // 크게 + 위치 막대 + '아래에 더 있음' (끝까지 내리면 사라짐)
      c.classList.add('dk-full'); c.style.width = g.cw + 'px';
      const ph = c.querySelector('.dk-ph'), sc = c.querySelector('.dk-sc'); ph.style.height = g.ch + 'px';
      const cm = c.querySelector('.cm'); if (cm) cm.style.zoom = (g.cw / 426).toFixed(3);
      const more = document.createElement('div'); more.className = 'dk-more'; more.setAttribute('aria-hidden', 'true'); more.innerHTML = `<span>${e(T.moreBelow)} ↓</span>`;   // 표시만 (누르는 것 아님 — 버튼은 위에만)
      ph.appendChild(more);
      // 위치 막대: 맥은 스크롤바가 숨어 있어서 직접 그린다 (어디쯤인지 · 얼마나 남았는지)
      const rail = document.createElement('div'); rail.className = 'dk-rail'; rail.innerHTML = '<i></i>'; ph.appendChild(rail);
      const upd = () => {
        const max = sc.scrollHeight - sc.clientHeight, k = max > 0 ? sc.scrollTop / max : 0, hh = Math.max(24, rail.clientHeight * sc.clientHeight / Math.max(1, sc.scrollHeight));
        rail.firstChild.style.height = hh + 'px'; rail.firstChild.style.transform = `translateY(${(rail.clientHeight - hh) * k}px)`; rail.hidden = max <= 4;
        more.classList.toggle('dk-end', sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4);
        // 위치 막대 위 빨간 표시 = 문제 자리 (지금 보는 문제는 더 굵게)
        const ps = c.classList.contains('dk-prob') ? c._issues : [];
        rail.querySelectorAll('s').forEach((x) => x.remove());
        ps.forEach((_, k) => {
          const mark = issueMarks(c, k)[0];
          if (!mark) return;
          const tick = document.createElement('s');
          if (k === c._pi) tick.className = 'on';
          tick.style.top = (Math.min(1, topIn(sc, mark) / Math.max(1, sc.scrollHeight)) * 100) + '%';
          rail.appendChild(tick);
        });
      };
      c._upd = upd;
      const update = () => { upd(); if (c === el) cmp(); };
      sc.addEventListener('scroll', update, { passive: true });
      c.querySelectorAll('img').forEach((im) => {
        im.addEventListener('load', update, { once: true });
        im.addEventListener('error', update, { once: true });
      });
      requestAnimationFrame(update);
    }
    const issueMarks = (c, k) => [...c.querySelectorAll(`.dk-bad[data-issue="${k}"]`)].filter((mark) => {
      const im = mark.parentElement.firstElementChild;
      return im.complete && im.naturalWidth > 0;
    });
    const topIn = (sc, n) => n.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
    function seek(c, k, still) {   // still: 표시만 하고 보던 자리에 머문다
      if (!c || !c._issues.length || !c.classList.contains('dk-prob')) return;
      const n = c._issues.length;
      k = ((k % n) + n) % n;
      c._pi = k;
      c.querySelectorAll('.dk-bad').forEach((r) => r.classList.toggle('dk-cur', Number(r.dataset.issue) === k));
      const hot = c.querySelectorAll('.dk-cur');
      c.querySelectorAll('.dk-hot').forEach(slice => slice.classList.remove('dk-hot'));
      for (const mark of hot) mark.closest('.dk-si').classList.add('dk-hot');
      c.classList.toggle('dk-hotsi', hot.length > 0 && c._issues[k].kind === 'img');
      if (c === el) cmp();
      if (still) { c._seek = null; return; }
      const first = c.querySelector('.dk-cur'), sc = c.querySelector('.dk-sc'), token = c._seek = {};
      sc.scrollTo({ top: sc.scrollTop, behavior: 'instant' });
      if (!first) { c._upd(); return; }
      const from = sc.scrollTop;
      const ims = [...c.querySelectorAll('.ck-imgs img')];
      const upto = ims.slice(0, ims.indexOf(first.parentElement.firstElementChild) + 1);
      const apply = () => {
        if (!alive || c !== el || c._seek !== token || c._pi !== k || !c.classList.contains('dk-prob')) return;
        const mark = issueMarks(c, k)[0];
        // 기다리는 동안(그림 받기 + 0.56초) 사람이 이미 스크롤했으면 끌고 가지 않는다 (2026-12-24 「스크롤하다 갑자기 튄다」)
        if (mark && Math.abs(sc.scrollTop - from) <= 2) sc.scrollTo({ top: Math.max(0, topIn(sc, mark) - 64 - sc.clientHeight * 0.12), behavior: reduced() ? 'instant' : 'smooth' });
        c._upd();
        cmp();
      };
      Promise.all(upto.map((im) => im.complete ? null : new Promise((resolve) => {
        im.addEventListener('load', resolve, { once: true });
        im.addEventListener('error', resolve, { once: true });
      }))).then(() => { if (reduced()) apply(); else setTimeout(apply, 560); }); // 9ce27fd: 카드가 정착한 뒤 문제 위치로 스크롤
    }
    function scrollBy(page, px) {   // ↓ · ↑ 조금, 스페이스 · Page Down 한 화면
      const sc = el && el.querySelector('.dk-sc'); if (!sc) return;
      sc.scrollBy({ top: px != null ? px : page * sc.clientHeight * 0.85, behavior: reduced() ? 'auto' : 'smooth' });
    }
    function key(ev) {
      if (annot) return;   // 주석 모드: 키는 주석 쪽(bulk-annotate.js — Esc 취소)
      // 오른쪽 칸의 근거 목록(스크롤 영역) 안에서만 키를 그 목록에 맡긴다 — 칸 밑 '다음' 버튼을 누른 뒤에도 N · ← → 는 그대로
      if (ev.target && (ev.target.closest?.('.dk-cmp-b') || ev.target.isContentEditable || /input|textarea|select/i.test(ev.target.tagName))) return;
      if (ev.target === viewport && ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(ev.key)) return;
      const k = ev.key;
      if (k === 'ArrowDown' || k === 'ArrowUp') { ev.preventDefault(); scrollBy(0, k === 'ArrowDown' ? 160 : -160); return; }
      if (k === ' ' && ev.target && ev.target.closest('button, a')) return;
      if (k === ' ' || k === 'PageDown' || k === 'PageUp') { ev.preventDefault(); scrollBy(k === 'PageUp' || (k === ' ' && ev.shiftKey) ? -1 : 1); return; }
      if (k === 'Home' || k === 'End') { ev.preventDefault(); const sc = el && el.querySelector('.dk-sc'); if (sc) sc.scrollTo({ top: k === 'Home' ? 0 : sc.scrollHeight, behavior: reduced() ? 'auto' : 'smooth' }); return; }
      if ((k === 'n' || k === 'N') && el && el.classList.contains('dk-prob')) { ev.preventDefault(); seek(el, (el._pi || 0) + 1); return; }
      if (k === 'ArrowRight') { ev.preventDefault(); go(rtl ? -1 : 1); } else if (k === 'ArrowLeft') { ev.preventDefault(); go(rtl ? 1 : -1); } else if (k === 'Escape' && back) { ev.preventDefault(); leave(true); }
    }
    function onResize() { if (!alive) return; place(); for (const k of [i, i + 1, i - 1]) if (cards.has(k)) sharpen(cards.get(k)); for (const [k, c] of cards) { c.style.left = cardLeft(k) + 'px'; c.style.width = G.cw + 'px'; c.querySelector('.dk-ph').style.height = G.ch + 'px'; const cm = c.querySelector('.cm'); if (cm) cm.style.zoom = (G.cw / 426).toFixed(3); c._upd(); } layout(false); if (el) seek(el, el._pi || 0); }
    const cmpSize = new ResizeObserver(() => cmp());
    cmpSize.observe(cmpBox);
    function quit() {
      if (!alive) return false;
      if (annot) annot.finish(null);
      alive = false; cancelAnimationFrame(pointFrame); clearTimeout(cmpT); clearTimeout(undoT); cmpSize.disconnect(); document.removeEventListener('keydown', key); removeEventListener('resize', onResize);
      if (pop) pop.destroy();
      if (ms) { ms.destroy(); ms = null; }
      return true;
    }
    function leave(toGrid) {   // toGrid: 돌아가기 · Esc — 그리드 · Review 목록에서 왔으면 그리로. 아니면(다 정함 · 끝 화면에서 옴) 끝 화면으로
      if (!quit()) return;
      C.off = null; C.push = true;
      if (from === 'review' && window.BulkReview) BulkReview.list(core);
      else if (toGrid && from === 'grid') grid(core); else finishView(core);
    }
    C.off = quit;
    document.addEventListener('keydown', key);
    if (back) document.getElementById('dkBack').onclick = () => leave(true);
    // 처음 자리 · 배경색은 바로 (비교 칸이 왼쪽 위에서 날아오지 않게, 배경이 물들지 않게) — 그 뒤 문제 자리를 따라갈 때만 움직인다
    cmpEl.style.transition = D.root.style.transition = 'none';
    place(); layout(false); sync();
    requestAnimationFrame(() => requestAnimationFrame(() => { cmpEl.style.transition = D.root.style.transition = ''; }));
    addEventListener('resize', onResize);
  }
  // 결정 (승인 ok · 수정 요청 changes · 삭제 remove · 되돌리기 undo · 다시 준비 retry). 공유 링크면 공유 API 로 · 이름은 검토자가 적은 것 (bulk-review.js)
  async function act(core, items, action, opts) {
    let who = ''; try { who = C.share ? (window.BulkReview ? BulkReview.name() : '') : sessionStorage.getItem('clia_user') || localStorage.getItem('clia-bulk-mail') || ''; } catch (_) {}
    const rows = items.map(it => it.row), grp = G_();
    const reviewed = action === 'ok' ? Object.fromEntries(items.map(it =>
      [it.row, { hash: it.hash, contentDigest: it.contentDigest }])) : undefined;
    try {
      C.job = await core.api(`${C.api}/check`, { rows, action, by: who, override: !!(opts && opts.override), reviewed,
        ...(opts && opts.comment != null ? { comment: opts.comment } : {}), ...(opts && opts.pos ? { pos: opts.pos } : {}),
        ...(opts && opts.annotations ? { annotations: opts.annotations } : {}), ...(opts && opts.append ? { append: true } : {}),
        ...(grp && action === 'ok' ? { opened: C.units.flat().filter(isSeen).map((x) => x.row) } : {}),
        ...(opts && opts.checklist ? { checklist: opts.checklist, checkMode: opts.checkMode } : {}) });
      C.units = units(C.job);
      const part = grp && C.job.partial;   // 통합: 일부 마켓플레이스만 된 경우 — 안 된 곳의 이유
      alertLine(core, part && part.length ? part.map((x) => UT().partFail(U().NAME[x.channel], x.code === 'review_changed' ? C.T.reviewChanged : x.code === 'self_approval' ? C.T.selfApp : x.error)).join(' · ') : '');
      return true;
    } catch (e) {
      if (C.share && /^share_/.test(e.code || '') && window.BulkReview) { stop(); BulkReview.dead(core, e.code); return false; }   // 링크가 꺼짐 · 만료
      if (e.code === 'self_approval') { alertLine(core, C.T.selfApp); return false; }   // 본인이 만든 작업 — 다른 승인자가 (2026-12-03)
      if (e.code === 'forbidden' || e.code === 'corp_forbidden') { alertLine(core, ((window.BULK_RV_TX || {})[core.L] || {}).noAccess || C.T.err + e.message); return false; }   // 권한 없음 — 서버 말(forbidden)을 그대로 보이지 않는다 (2026-12-10)
      if (e.code === 'add_left') { await refresh(core); alertLine(core, ((window.BulkMissing && BulkMissing.TX[core.L]) || {}).left || C.T.err + e.message); return false; }   // 넣은 누락이 아직 PDP 에 없다 (2026-12-24)
      if (e.code === 'open_first') { await refresh(core); alertLine(core, UT().openFirst(rows.length)); return false; }
      if (e.code === 'review_changed') {
        await refresh(core);
        alertLine(core, C.T.reviewChanged);
        return 'review_changed';
      }
      alertLine(core, C.T.err + e.message);
      return false;
    }
  }
  function alertLine(core, msg) { const g = document.getElementById('ckGo'); if (g) g.innerHTML = msg ? `<div class="ck-why">${core.esc(msg)}</div>` : ''; }
  // 끝 · 완료 (2026-11-27 · 2026-11-28 그리드와 같은 위 줄): 가운데 한 줄(상태) · 버튼은 그리드와 같은 자리(끝 쪽) · 본문은 엑셀 시트.
  //   버튼은 늘 위 (벌크 Check 전체 규칙 — 아래에는 누르는 것을 두지 않는다)
  function pageFrame(core, step, line, btns, body) {
    const el = frame(core, step, true);
    el.innerHTML = `<div class="gd gd-pg" id="dk"><div class="gd-top"><div class="gd-acts" id="dkBar">${btns}</div><div class="gd-nums dk-line" id="dkLine">${line}</div></div>
      <div class="dk-body"><div class="xs-wrap">${body}</div></div></div><div id="ckGo"></div>`;
    return el;
  }
  const finLine = (core, todo) => { const T = C.T, ck = C.job.check || {}, removed = C.units.filter(isRemoved).length, sy = C.units.filter(sysHold).length, none = C.units.filter(empty).length - sy;
    return `<b>${core.esc(T.allDone)}</b><span>${core.esc([T.fReady + ' ' + todo.length, removed ? T.removed(removed) : '', none ? T.noneN(none) : '', sy ? T.sysN(sy) : '', ck.skipModels ? T.skipped(ck.skipModels) : '', C.job.channel === 'tiktok' ? T.tkFirst : ''].filter(Boolean).join(' · '))}</span>`; };
  const doneLine = (core) => { const T = C.T, ck = C.job.check || {};
    const sy = C.units.filter(sysHold).length;   // 서버에서 끝내 준비하지 못한 행 (엑셀에는 원래 내용 그대로)
    return `${CK}<b>${core.esc(T.doneT(ck.confirmed || 0))}</b><span>${core.esc([ck.removed ? T.removed(ck.removed) : '', ck.skipModels ? T.skipped(ck.skipModels) : '', sy ? T.sysN(sy) : '', C.job.channel === 'tiktok' ? T.tkFirst : ''].filter(Boolean).join(' · '))}</span>`; };
  // 받기: 승인이 다 끝나야 서버가 file 을 준다 (2026-12-09) — 없으면 잠긴 버튼 (누를 수 없음)
  //   BU 가 있는 작업은 같은 버튼이 메뉴를 연다 (All · BU 하나 — bulk-review.js 받기 메뉴, 2026-12-10)
  const dlBtn = (core) => (window.BulkReview && !BulkReview.can('bulk.download') ? '' : (window.BulkReview && BulkReview.dlButton(core, true)) || (C.job.file ? `<a class="dk-act pri" id="ckDl" href="${core.esc(C.job.file)}" download>${core.esc(C.T.dl)}</a>`
    : `<button class="dk-act pri" id="ckDl" type="button" disabled aria-disabled="true">${core.esc(C.T.dlLock)}</button>`));
  // 끝: 준비된 것을 한 번에 확인 (승인 기록 via 'bulk' + 본 이미지 해시) → 받기. 시트는 설명 칸이 빈 채로 미리 보이고, 확인하면 채워진다
  async function finishView(core, go) {   // go: 그리드의 '확인하고 받기'로 왔으면 바로 확인 → 받기
    const T = C.T, e = core.esc;
    // 전체 보기에서 다시 준비한 것: 끝날 때까지 기다렸다가, 걸리면 검토로
    stop();
    const prepping = () => C.units.filter((u) => busy(u) && !isRemoved(u) && !isChg(u)).length;   // 자동 재시도 중인 행이 있으면 받지 않는다 (예전 내용이 올라가지 않게)
    while (prepping()) { alertLine(core, T.prepN(prepping())); await sleep(2000); await refresh(core); }
    alertLine(core, '');
    if (G_()) return C.units.some((u) => undecided(u).length || isChg(u)) ? BulkReview.list(core) : doneView(core);   // 통합: 한꺼번에 승인하는 끝 화면 없이 목록에서
    if (needs().length) return viewer(core, 'review', 0, 'grid');   // 아직 정할 것이 있으면 하나씩 (돌아가기는 그리드로)
    const todo = C.units.filter((u) => passed(u) && !isOk(u) && !isRemoved(u) && !isChg(u));
    if (!todo.length) return doneView(core);
    const sh = sheet(core);
    nav({ step: 'review', view: 'confirm', set: null, row: null }, C.push); C.push = false;
    pageFrame(core, 3, finLine(core, todo), `<button class="dk-act" id="ckView" type="button">${e(T.viewAll(C.units.length))}</button><button class="dk-act pri" id="ckAll" type="button">${e(T.confirmDl(todo.length))}</button>`, sh.html);
    document.getElementById('ckView').onclick = () => { C.push = true; viewer(core, 'all', 0, 'finish'); };
    const b = document.getElementById('ckAll');
    b.onclick = async () => {
      if (window.BulkReview && !(await BulkReview.guardDownload(core))) return;   // 수정 요청이 남았으면 먼저 알림 (설정이 block 이면 여기서 멈춤)
      document.querySelectorAll('#dkBar .dk-act').forEach((x) => { x.disabled = true; });
      const okP = act(core, todo.flat(), 'ok');
      fillSheet(core, sh);   // 칸이 바로 또렷해진다. 다운로드는 확인 요청이 끝나는 대로
      const outcome = await okP;
      if (outcome === 'review_changed') {
        const seen = new Map(todo.flat().map(it => [it.row, it]));
        const changed = C.units.findIndex(u => u.some(it => {
          const prior = seen.get(it.row);
          return prior && (prior.hash !== it.hash || prior.contentDigest !== it.contentDigest);
        }));
        viewer(core, 'all', Math.max(0, changed), 'finish');
        alertLine(core, T.reviewChanged);
        return;
      }
      if (!outcome) { const msg = (document.getElementById('ckGo') || {}).textContent || ''; await finishView(core); alertLine(core, msg); return; }
      download(); doneTop(core);
    };
    if (go) { C.chgOk = true; b.click(); } else b.focus();
  }
  function download() { if (C.job.file) { const a = document.createElement('a'); a.href = C.job.file; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); } }
  function doneTop(core) {   // 같은 자리에서: 확인 버튼 → 엑셀 받기, 위 한 줄 → 완료
    steps(core, 5);   // Fix(4) 다음 (2026-12-09)
    nav({ step: 'download', view: null, set: null, row: null }, false);
    const line = document.getElementById('dkLine'), bar = document.getElementById('dkBar'); if (!line || !bar) return;
    line.innerHTML = doneLine(core); bar.innerHTML = archiveLink(core) + dlBtn(core);
    if (!reduced()) [line, bar].forEach((x) => x.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: EZ.out }));
  }
  // 통합: 받는 파일은 마켓플레이스마다 하나 — 줄마다 [받기]. 규칙(체크리스트 · 남은 수)은 받기 메뉴와 같다 (bulk-review.js pickDl)
  function filesView(core) {
    const T = C.T, T3 = UT(), e = core.esc, can = !window.BulkReview || BulkReview.can('bulk.download');
    const row = (c) => { const p = C.job.parts[c], d = (p.check && p.check.dl) || { ok: p.check && p.check.confirmed || 0, left: 0 };
      return `<div class="u-row"><div><b>${e(U().NAME[c])}</b><span class="pu-m">${e([p.fileName, `${T.stApproved} ${d.ok}`, d.left ? T3.left(d.left) : ''].filter(Boolean).join(' · '))}</span></div>${archiveLink(core, c)}${can ? `<button type="button" class="dk-act pri" data-dlch="${c}"${d.ok || (d.left && BulkReview.can('review.approve')) ? '' : ' disabled'}>${e(d.ok || (d.left && BulkReview.can('review.approve')) ? T.dl : T.dlLock)}</button>` : ''}</div>`; };
    pageFrame(core, 5, doneLine(core), '', `<div class="past-l u-files">${C.job.channels.map(row).join('')}</div>`);
    document.querySelectorAll('[data-dlch]').forEach((b) => { b.onclick = async () => { b.disabled = true; await BulkReview.pickDl(core, '', b.dataset.dlch); b.disabled = false; }; });
  }
  function doneView(core) {
    stop(); nav({ step: 'download', view: null, set: null, row: null }, C.push); C.push = false;
    // 이 화면을 바로 열면 계정을 읽기 전에 그려져 [받기] 가 빠질 수 있었다 → 읽은 뒤 한 번 더 (2026-12-23)
    if (window.BulkReview && !BulkReview.meLoaded()) { const c0 = C; BulkReview.meReady.then(() => { if (C === c0 && (!window.BulkNav || BulkNav.read().step === 'download')) doneView(core); }); }
    if (G_()) return filesView(core); const sh = sheet(core); pageFrame(core, 5, doneLine(core), archiveLink(core) + dlBtn(core), sh.html); fillSheet(core, sh);
  }
  // Archive 로 가는 링크 하나 (2026-12-01, archive.js): 이 배치에서 바뀐 상품만 보이게 — 변경 전 / 후 · 원래 엑셀은 Archive 에서
  const archiveLink = (core, part) => {
    const ch = part || C.job.channel, id = part ? C.job.parts[part].job : C.job.id;
    if (!['shopee', 'lazada'].includes(ch)) return '';   // TikTok 은 PDP Clinic(Archive) 에 아직 없다 (2026-12-07)
    const p = new URLSearchParams({ lang: core.L, country: C.job.country || core.home() || '', market: ch || '', batch: id });
    if (new URLSearchParams(location.search).get('embed') === '1') p.set('embed', '1');
    return `<a class="dk-act"${part ? '' : ' id="ckArchive"'} href="/archive/?${core.esc(p.toString())}">${core.esc(C.T.archive)}</a>`;
  };
  // 엑셀 시트: 행 = 제품(엑셀 순서) · 행 번호 · 모델 · 설명 칸(강조). 9행 넘으면 앞 8행 + '+N행' 막대. 뺀 행은 처음부터 회색 빗금
  function sheet(core) {
    const T = C.T, e = core.esc;
    const rows = C.units.flatMap((u) => u.map((x) => ({ row: x.row, model: x.model || x.title || '', u, rm: isRemoved(u) || empty(u), none: empty(u) ? noneL(u) : '' }))).sort((a, b) => a.row - b.row);
    // 서버에서 준비하지 못한 행은 '+N행' 막대 속에 숨기지 않는다 (2026-12-07) — 앞 행 대신 먼저 보이게, 엑셀 순서는 그대로
    const MAXR = 9, sysRows = rows.filter((r) => sysHold(r.u)).slice(0, MAXR - 1), keep = new Set(sysRows);
    for (const r of rows) { if (keep.size >= Math.min(rows.length, rows.length > MAXR ? MAXR - 1 : MAXR)) break; keep.add(r); }
    const vis = rows.filter((r) => keep.has(r)), rest = rows.filter((r) => !keep.has(r)), restOk = rest.filter((r) => !r.rm).length;
    const fill = (r) => (r.rm ? `<span class="xs-rmv">${e(r.none || T.removedL)}</span>`
      : `<span class="xs-fill">${(r.u[0].imgs || []).slice(0, 3).map((s) => `<img src="${e(small(s))}" alt="">`).join('')}<em>${e(T.imgsN((r.u[0].imgs || []).length))}</em></span>`);
    const html = `<div class="xs" id="xs"><div class="xs-hd"><i></i>${e(C.fileName || 'result.xlsx')}</div>
      <div class="xs-row xs-h"><span class="xs-n"></span><span class="xs-m">${e(T.colModel)}</span><span class="xs-d">${e(T.colDesc)}</span></div>
      ${vis.map((r, k) => `<div class="xs-row${r.rm ? ' xs-out' : ''}" data-k="${k}"><span class="xs-n">${r.row}</span><span class="xs-m">${e(r.model)}</span><span class="xs-d">${fill(r)}</span></div>`).join('')}
      ${rest.length ? `<div class="xs-row xs-more"><span class="xs-n">…</span><span class="xs-m">${e(T.moreRows(rest.length))}</span><span class="xs-d"><span class="xs-bar"><i id="xsBar" style="width:${(restOk / rest.length * 100).toFixed(1)}%"></i></span></span></div>` : ''}</div>`;
    return { html, vis, rest, restOk };
  }
  // 내보내기 (확인하고 받기): 설명 칸은 처음부터 채워진 채 흐리게 보이고(엑셀이 비어 보이지 않게), 확인하면 한꺼번에 또렷해진다.
  //   카드가 날아 들어가는 연출 · 차례 없음 (2026-11-28 Impeccable 검토). 아래 행은 막대로
  function fillSheet(core, sh) {
    const xs = document.getElementById('xs'); if (!xs) return;
    sh.vis.forEach((r, k) => { if (!r.rm) { const x = xs.querySelector(`.xs-row[data-k="${k}"]`); if (x) x.classList.add('xs-on'); } });
    xs.classList.add('xs-done');
  }

  // ── 시작 · 이어 보기 ──
  const gkey = (x) => `${x.dv || ''}:${x.grp || 'Other'}`;
  const infoOf = (live) => live.map((r) => ({ r,
    news: r.kind === 'bundle' ? r.p.parts.filter((x) => x.register).map((x) => ({ url: x.url, g: gkey(x) })) : r.kind === 'new' ? [{ url: r.p.url, g: gkey(r.p) }] : [],
    owns: r.kind === 'bundle' ? r.p.parts.filter((x) => !x.register).map((x) => ({ slug: x.slug, g: gkey(x) })) : r.kind === 'new' ? [] : [{ slug: r.p.slug, g: gkey(r.p) }] }));
  /** 오래 걸리는 준비에서 고른 것 (confirmLong) → 준비할 행 */
  const pickedOf = (info, ok) => info.filter((x) => (ok.mode === 'own' ? !x.news.length : ok.mode === 'groups' ? x.news.every((n) => ok.groups.has(n.g)) : true)).map((x) => x.r);
  const itemsOf = (live) => live.map((r) => (r.kind === 'bundle'
    ? { row: r.row, title: r.name, bundle: r.p.parts.map((x) => (x.register ? { url: x.url, register: true } : { slug: x.slug })) }
    : r.kind === 'new' ? { row: r.row, url: r.p.url, register: true, alts: r.p.alts, fuzzy: r.p.fuzzy } : { row: r.row, slug: r.p.slug }));
  /** 통합 업로드 (2026-12-23): files [{ ch, d, S }] → 마켓플레이스마다 작업을 만들고 한 묶음으로. gid: 이미 있는 묶음에 더하기. done(): 묶음이 생긴 뒤 · back(이유): 시작하지 못해 올리기 화면으로 (파일은 그대로)
   *  작업은 하나씩 만든다 — 겹치는 제품은 서버가 한 번만 가져온다(같은 주소의 크롤은 앞의 것을 같이 쓴다) */
  async function beginAll(core, files, gid, { done, back }) {
    const P = files.map((f) => { const k = classify({ S: f.S, d: f.d }); return { ...f, k, info: infoOf(k.live) }; });
    const keyOf = (p, r) => (r.kind === 'bundle' ? `b:${p.ch}:${r.row}` : r.p.slug || r.p.url), T3 = U().tx(core.L);
    C = { core, T: tOf(core.L), job: null, units: [], open: false, fileName: files.map((f) => f.d.fileName).join(' · '), rowsN: files.reduce((n, f) => n + f.d.rows.length, 0) };
    C.skip = { n: P.reduce((n, p) => n + p.k.models.length, 0), models: [], rows: P.reduce((n, p) => n + p.k.skip.length, 0) };
    const uniq = new Map(); for (const p of P) for (const x of p.info) { const k = keyOf(p, x.r); if (!uniq.has(k)) uniq.set(k, x); }   // 걸리는 시간 · 제품군 수는 겹치는 제품을 한 번만
    C.rowInfo = [...uniq.values()]; C.liveN = uniq.size;
    const regs = new Set(C.rowInfo.flatMap((x) => x.news.map((n) => n.url))), own = new Set(C.rowInfo.flatMap((x) => x.owns.map((o) => o.slug)));
    C.est = await core.api(`/api/v1/bulk/estimate?crawls=${regs.size}&rows=${uniq.size}`).catch(() => null);
    if (C.est) C.est.own = own.size;
    const quit = (msg) => { stop(); C.job = null; if (C.off) { C.off(); C.off = null; } for (const id of ['ck', 'ckSteps']) { const x = document.getElementById(id); if (x) x.remove(); } document.querySelector('.body').classList.remove('hidden'); back(msg || ''); };
    let email = '', pickd = (p) => p.k.live;
    if (C.est && C.est.long) {
      const ok = await confirmLong(core);
      if (!ok) { quit(); return; }
      email = ok.email || ''; pickd = (p) => pickedOf(p.info, ok);
    }
    for (const p of P) { p.live = pickd(p); p.items = itemsOf(p.live); }
    const go = P.filter((p) => p.items.length);
    if (!go.length) { quit(); return; }
    C.job = { id: null, v: null, group: true, channels: go.map((p) => p.ch), parts: {}, channel: 'multi', country: core.home(), status: 'running', phase: 'start', starting: true, check: {},
      items: go.flatMap((p) => p.items.map((x) => ({ ...x, row: U().enc(p.ch, x.row), srcRow: x.row, channel: p.ch, model: modelOf(p.live.find((r) => r.row === x.row) || {}), status: 'queued' }))) };
    const had = gid ? core.S.chs || [] : []; core.chsTag([...had, ...C.job.channels]);   // 머리의 이름표: 올린 마켓플레이스
    C.units = units(C.job);
    let ready; C.starting = new Promise((r) => { ready = r; });
    grid(core);
    const jobs = {}, errs = [];
    for (const p of go) {
      try {
        const j = await core.api('/api/v1/bulk/build', { id: p.d.id, channel: p.ch, sheet: p.d.sheet, descCol: p.d.cols.desc, country: core.home(), lang: core.L, items: p.items,
          check: { skipModels: p.k.models.length, skipRows: p.k.skip.length, by: p.k.by, asOf: p.k.asOf } });
        jobs[p.ch] = j.id;
      } catch (e) { errs.push(T3.partFail(U().NAME[p.ch], e.message)); }
    }
    try {
      if (!Object.keys(jobs).length) throw new Error(errs.join(' · '));
      let g = null;
      if (gid) { for (const [channel, job] of Object.entries(jobs)) g = await core.api(`/api/v1/bulk/jobs/${gid}/parts`, { channel, job }); }
      else g = await core.api('/api/v1/bulk/groups', { country: core.home(), jobs, lang: core.L });
      C.job = g; C.api = '/api/v1/bulk/jobs/' + g.id;
      if (email) await core.api(`${C.api}/notify`, { email, lang: core.L }).catch(() => {});
      done();
      C.skip.n = (g.check || {}).skipModels || 0; C.skip.rows = (g.check || {}).skipRows || 0;
      core.remember(g.id);
      C.units = units(C.job); C.starting = null; ready();
      C.push = true; listen(core); nav({ job: g.id }, false);
      if (errs.length) alertLine(core, C.T.err + errs.join(' · '));   // 시작하지 못한 마켓플레이스 — 나머지는 진행하고, Review 에서 다시 더할 수 있다
    } catch (e) { C.starting = null; ready(); quit(C.T.err + e.message); }
  }
  async function begin(core) {
    const { S, d } = core;
    if (!d.cols || !d.cols.desc) return false;   // 설명 칸을 못 찾은 파일은 예전 흐름(칸 고르기)으로
    C = { core, T: tOf(core.L), job: null, units: [], open: false, fileName: d.fileName, rowsN: d.rows.length };
    const k = classify(core);
    const liveProducts = new Set(k.live.map((r) => (r.kind === 'bundle' ? 'b:' + r.row : r.p.slug || r.p.url)));
    C.skip = { n: k.models.length, models: k.models, rows: k.skip.length, by: k.by, asOf: k.asOf };
    C.liveN = liveProducts.size;
    prepView(core);
    if (!k.live.length) return true;
    // 신규 등록(크롤) · CLIA 에 있는 제품 수와 예상 시간 → 길면 고르고 시작 (2026-11-30, 등록 개수 제한 대신)
    //   행마다: 새로 가져올 주소(제품군) · CLIA 제품. 고르지 않은 신규 행은 /build 에 보내지 않는다 → 엑셀 원본 그대로 (서버가 '원본 유지'로 센다).
    //   같은 파일을 다시 올리면 이번에 가져온 제품은 CLIA 제품으로 매칭되어(다시 크롤하지 않음) 남은 신규만 다시 안내된다
    const rowInfo = infoOf(k.live);
    const regs = new Set(rowInfo.flatMap((x) => x.news.map((n) => n.url))), own = new Set(rowInfo.flatMap((x) => x.owns.map((o) => o.slug)));
    C.est = await core.api(`/api/v1/bulk/estimate?crawls=${regs.size}&rows=${k.live.length}`).catch(() => null);
    if (C.est) C.est.own = own.size;
    C.rowInfo = rowInfo;
    prepView(core);
    let notify = null, live = k.live;
    if (C.est && C.est.long) {
      const ok = await confirmLong(core);
      if (!ok) { location.reload(); return true; }   // 뒤로 — 첨부 화면으로
      notify = ok.email ? { email: ok.email } : null;
      live = pickedOf(rowInfo, ok);
      C.liveN = new Set(live.map((r) => (r.kind === 'bundle' ? 'b:' + r.row : r.p.slug || r.p.url))).size;
      prepView(core);
    }
    const items = itemsOf(live);
    // 작업을 만드는 동안(/build, 운영 30개에 36초)에도 그리드로 바로 (2026-12-09 장혁 「갑자기 확 보여지네」) — 고른 제품의 칸이 먼저 서고
    //   위 줄은 '시작 중'. 작업이 생기면 그 작업으로 바꿔 끼우고 결과가 닿는 대로 채운다
    C.job = { id: null, v: null, status: 'running', phase: 'start', starting: true, check: {},
      items: items.map((x) => ({ ...x, model: modelOf(live.find((r) => r.row === x.row) || {}), status: 'queued' })) };
    C.units = units(C.job);
    let ready; C.starting = new Promise((r) => { ready = r; });
    grid(core);
    try {
      C.job = await core.api('/api/v1/bulk/build', { id: d.id, channel: S.channel || d.channel || 'shopee', sheet: d.sheet, descCol: d.cols.desc, country: core.home(), lang: core.L, items, ...(notify ? { notify } : {}),
        check: { skipModels: k.models.length, skipRows: k.skip.length, by: k.by, asOf: k.asOf } });
      C.skip = { ...C.skip, n: C.job.check?.skipModels ?? C.skip.n, rows: C.job.check?.skipRows ?? C.skip.rows };
      C.api = '/api/v1/bulk/jobs/' + C.job.id;
      core.remember(C.job.id);
      C.units = units(C.job); C.starting = null; ready();
      C.push = true; listen(core);
      nav({ job: C.job.id }, false);
    } catch (e) { C.starting = null; ready(); stop(); C.job = null; prepView(core); alertLine(core, C.T.err + e.message); }
    return true;
  }
  // 오래 걸리는 준비 (2026-11-30 화면 피드백): 다른 Check 화면처럼 위 가운데 버튼 줄 — [뒤로] [제품군 골라서] [CLIA에 있는 것만 먼저] [전체 진행],
  //   그 위 큰 한 줄 '모든 제품 준비까지 약 X', 아래 작은 두 줄과 완료 메일.
  //   [제품군 골라서] 는 같은 자리에서 제품군 목록으로 (허브 목록 · 벌크 화면과 같은 분류, 줄마다 신규 수 · 시간, 고를 때마다 합계 다시)
  //   → { mode: 'all' | 'own' | 'groups', groups: Set('BU:제품군'), email } · [뒤로] 면 null
  const GORDER = [['MS', ['TV', 'Audio', 'Other']], ['IT', ['Monitor', 'Laptop', 'Projector']], ['HS', ['Fridge', 'Washer', 'Dryer', 'Vacuum', 'Dishwasher', 'Cooking', 'Styler', 'Other']], ['ES', ['AC', 'Purifier', 'Dehumidifier']]];
  // 서버(bulk-eta.js estimate)와 같은 식 — 서버가 보낸 근거(최근 크롤 · 행당 시간 · 동시 수 · 앞의 줄)로
  function estFor(est, crawls, rows) {
    const one = (i) => Math.max(crawls ? (crawls + est.ahead) * est.basis.crawl.p[i] / est.conc : 0, rows * est.basis.row.p[i]) + (crawls ? est.tail || 0 : 0);
    return { low: one(0), mid: one(1), high: one(2), crawls, rows, basis: est.basis };
  }
  function confirmLong(core) {
    const T = C.T, e = core.esc, est = C.est, el = frame(core, 1, true), L = core.L;
    const mailOn = !!(core.S.cfg && core.S.cfg.mail);
    let who = ''; try { who = localStorage.getItem('clia-bulk-mail') || sessionStorage.getItem('clia_user') || ''; } catch (_) {}
    const mail = { v: /@/.test(who) ? who : '' };
    const info = C.rowInfo || [];
    const ownRows = info.filter((x) => !x.news.length).length;
    // 제품군: 신규 주소 수 (같은 제품은 한 번) · CLIA 제품만 있는 제품군은 신규 0 — BU > 제품군, 허브 목록(clia/index.html GRP_ORDER)과 같은 순서
    const byG = new Map();
    for (const x of info) {
      for (const n of x.news) { if (!byG.has(n.g)) byG.set(n.g, new Set()); byG.get(n.g).add(n.url); }
      for (const o of x.owns) if (!byG.has(o.g)) byG.set(o.g, new Set());
    }
    const NAMES = (window.BULK_TX[L] || window.BULK_TX.en).grp || {};
    const gName = (g) => { const grp = g.split(':')[1]; return NAMES[grp] || grp; };
    const dvOf = (g) => g.split(':')[0] || 'Other';
    const order = GORDER.flatMap(([dv, gs]) => gs.map((g) => `${dv}:${g}`));
    const groups = [...byG.keys()].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b));
    const dvs = [...GORDER.map(([dv]) => dv), ...groups.map(dvOf)].filter((dv, i, a) => a.indexOf(dv) === i && groups.some((g) => dvOf(g) === dv));
    const chosen = new Set();
    const G = { q: '', chips: new Set(), onlyNew: true, closed: new Set() };   // 검색 · BU 칩(비면 전체) · 신규 있는 것만 · 접힌 BU

    const pick = () => {   // 고른 제품군 → 준비할 행 · 크롤 수
      const rows = info.filter((x) => x.news.every((n) => chosen.has(n.g)));
      return estFor(est, new Set(rows.flatMap((x) => x.news.map((n) => n.url))).size, rows.length);
    };
    // 완료 메일: 체크박스 없이 질문 + 입력칸 — 주소를 넣으면 알림을 받는다 (2026-12-01 피드백)
    const mailRow = () => (mailOn ? `<div class="ck-mail"><label for="ckMail">${e(T.estMail)}</label><input class="ck-mailin" id="ckMail" type="email" autocomplete="email" placeholder="${e(T.estMailPh)}" value="${e(mail.v)}"></div>` : '');
    const top = (line, btns) => `<div class="gd-top"><div class="gd-acts ck-opts">${btns}</div><div class="gd-nums dk-line" id="ckLongT" aria-live="polite"><b>${e(line)}</b></div></div>`;
    const btn = (id, label, pri, dis) => `<button class="dk-act${pri ? ' pri' : ''}" id="${id}" type="button"${dis ? ' disabled' : ''}>${e(label)}</button>`;
    return new Promise((done) => {
      const bindMail = () => {
        const box = document.getElementById('ckMail');
        if (box) box.oninput = () => { mail.v = box.value; };
      };
      const finish = (mode) => {
        const email = mailOn ? mail.v.trim() : '';
        if (email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) { document.getElementById('ckLongErr').textContent = T.estBadMail; document.getElementById('ckMail').focus(); return; }
        if (email) { try { localStorage.setItem('clia-bulk-mail', email); } catch (_) {} }
        done({ mode, groups: new Set(chosen), email });
      };
      function main() {
        el.innerHTML = `<div class="gd gd-pg ck-eta" role="dialog" aria-labelledby="ckLongT">
          ${top(T.estAll(fmtDur(T, est, sureOf(est))), btn('ckBack', T.optBack) + (groups.length ? btn('ckGrp', T.optGrp) : '') + btn('ckOwn', T.optOwn(ownRows), false, !ownRows) + btn('ckAll', T.optAll(info.length), true))}
          <div class="ck-eta-b">${mailRow()}<div class="ck-why" id="ckLongErr" role="alert"></div></div></div>`;
        bindMail();
        document.getElementById('ckBack').onclick = () => done(null);
        document.getElementById('ckAll').onclick = () => finish('all');
        document.getElementById('ckOwn').onclick = () => finish('own');
        const g = document.getElementById('ckGrp'); if (g) g.onclick = groupView;
        document.getElementById('ckAll').focus();
      }
      // 제품군 골라서 (2026-12-01 피드백): BU 헤더(그 BU 전체 선택 · 일부면 중간 상태 · 합계 · 접기) > 제품군(들여쓰기).
      //   위에 고정되는 줄: 검색(BU · 제품군 이름) · BU 칩(여러 개) · 전체 선택/해제(보이는 것만) · 신규 있는 것만 보기
      function groupView() {
        const crawlTime = (n) => fmtDur(T, { mid: n * est.basis.crawl.p[1] / est.conc }, true);
        const total = () => { const p = pick(); return T.grpT(fmtDur(T, p, sureOf(p))); };
        const low = (x) => String(x || '').toLowerCase();
        const q = () => low(G.q.trim());
        const buHit = (dv) => !!q() && low(dv).includes(q());
        const visible = (g) => {
          const dv = dvOf(g);
          if (G.chips.size && !G.chips.has(dv)) return false;
          if (G.onlyNew && !byG.get(g).size) return false;
          if (!q() || buHit(dv)) return true;   // BU 가 맞으면 그 아래 전체
          return low(gName(g)).includes(q()) || low(g.split(':')[1]).includes(q());
        };
        const pickable = (g) => byG.get(g).size > 0;
        const urlsOf = (gs) => new Set(gs.flatMap((g) => [...byG.get(g)])).size;
        el.innerHTML = `<div class="gd gd-pg ck-eta ck-gv" role="dialog" aria-labelledby="ckLongT">
          ${top(total(), btn('ckGBack', T.optBack) + btn('ckGStart', T.grpStart, true, false))}
          <div class="ck-gtopm">${mailRow()}</div>
          <div class="ck-eta-b ck-gscroll">
            <div class="ck-gbar">
              <input class="ck-gq" id="ckGQ" type="search" autocomplete="off" placeholder="${e(T.grpSearch)}" aria-label="${e(T.grpSearch)}" value="${e(G.q)}">
              <div class="ck-gtools">
                <div class="ck-chips" role="group">${['', ...dvs].map((dv) => `<button type="button" class="ck-chip" data-dv="${e(dv)}">${e(dv || T.grpAllBu)}</button>`).join('')}</div>
                <span class="ck-gsp"></span>
                <button type="button" class="ck-lnk" id="ckGAll">${e(T.grpAll)}</button><button type="button" class="ck-lnk" id="ckGNone">${e(T.grpNone)}</button>
                <label class="ck-tog"><input type="checkbox" id="ckGNew" ${G.onlyNew ? 'checked' : ''}><span>${e(T.grpOnlyNew)}</span></label>
              </div>
            </div>
            <div id="ckGList"></div>
            <div class="ck-why" id="ckLongErr" role="alert"></div>
          </div></div>`;
        bindMail();
        const list = document.getElementById('ckGList');
        function paint() {
          document.querySelector('#ckLongT b').textContent = total();
          document.getElementById('ckGStart').disabled = !info.some((x) => !x.news.length) && !chosen.size;
          el.querySelectorAll('.ck-chip').forEach((c) => { const on = c.dataset.dv ? G.chips.has(c.dataset.dv) : !G.chips.size; c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on)); });
          const parts = dvs.map((dv) => {
            const gs = groups.filter((g) => dvOf(g) === dv && visible(g));
            if (!gs.length) return '';
            const pk = gs.filter(pickable), n = urlsOf(gs), sel = pk.filter((g) => chosen.has(g)).length;
            const open = !G.closed.has(dv) || !!q();
            return `<section class="ck-bu${open ? '' : ' closed'}">
              <div class="ck-buh"><label><input type="checkbox" data-bu="${e(dv)}" ${sel && sel === pk.length ? 'checked' : ''} ${pk.length ? '' : 'disabled'} data-mixed="${sel && sel < pk.length ? 1 : ''}"><b>${e(dv)}</b></label>
                <span class="ck-gm">${e(n ? T.grpRow(n, crawlTime(n)) : T.grpRow0)}</span>
                <button type="button" class="ck-fold" data-fold="${e(dv)}" aria-expanded="${open}" aria-label="${e(dv)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></div>
              ${open ? `<ul class="ck-grps">${gs.map((g) => { const k = byG.get(g).size; return `<li class="${k ? '' : 'ck-g0'}"><label><input type="checkbox" data-g="${e(g)}" ${chosen.has(g) ? 'checked' : ''} ${k ? '' : 'disabled'}><span class="ck-gn">${e(gName(g))}</span><span class="ck-gm">${e(k ? T.grpRow(k, crawlTime(k)) : T.grpRow0)}</span></label></li>`; }).join('')}</ul>` : ''}
            </section>`;
          }).join('');
          const f = document.activeElement, fk = f && list.contains(f) ? ['g', 'bu', 'fold'].map((k) => f.dataset[k] && `[data-${k}="${CSS.escape(f.dataset[k])}"]`).find(Boolean) : null;
          list.innerHTML = parts || `<p class="ck-gnone">${e(T.grpEmpty)}</p>`;
          list.querySelectorAll('input[data-mixed="1"]').forEach((c) => { c.indeterminate = true; });
          if (fk) { const n = list.querySelector(fk); if (n) n.focus(); }   // 다시 그려도 키보드 포커스는 같은 자리
        }
        const visPick = (dv) => groups.filter((g) => (!dv || dvOf(g) === dv) && visible(g) && pickable(g));
        list.addEventListener('change', (ev) => {
          const c = ev.target;
          if (c.dataset.g) { if (c.checked) chosen.add(c.dataset.g); else chosen.delete(c.dataset.g); }
          else if (c.dataset.bu) { const gs = visPick(c.dataset.bu), all = gs.every((g) => chosen.has(g)); gs.forEach((g) => (all ? chosen.delete(g) : chosen.add(g))); }
          paint();
        });
        list.addEventListener('click', (ev) => { const f = ev.target.closest('[data-fold]'); if (!f) return; const dv = f.dataset.fold; if (G.closed.has(dv)) G.closed.delete(dv); else G.closed.add(dv); paint(); });
        el.querySelectorAll('.ck-chip').forEach((c) => { c.onclick = () => { const dv = c.dataset.dv; if (!dv) G.chips.clear(); else if (G.chips.has(dv)) G.chips.delete(dv); else G.chips.add(dv); paint(); }; });
        document.getElementById('ckGQ').oninput = (ev) => { G.q = ev.target.value; paint(); };
        document.getElementById('ckGAll').onclick = () => { visPick().forEach((g) => chosen.add(g)); paint(); };
        document.getElementById('ckGNone').onclick = () => { visPick().forEach((g) => chosen.delete(g)); paint(); };
        document.getElementById('ckGNew').onchange = (ev) => { G.onlyNew = ev.target.checked; paint(); };
        document.getElementById('ckGBack').onclick = main;
        document.getElementById('ckGStart').onclick = () => finish('groups');
        paint();
      }
      main();
    });
  }
  // share: 공유 링크 토큰 (bulk-review.js) — 이 작업의 Review 만, API 는 /api/v1/share/<토큰>
  async function resume(core, job, share) {
    C = { core, T: tOf(core.L), job, units: units(job), open: false, fileName: job.fileName || '', rowsN: 0, liveN: units(job).length,
      share: share || '', api: share ? '/api/v1/share/' + share : '/api/v1/bulk/jobs/' + job.id,
      // 이어 볼 때는 건너뛴 목록 없이 숫자만
      skip: { n: (job.check && job.check.skipModels) || 0, models: [], rows: (job.check && job.check.skipRows) || 0, by: job.check && job.check.by, asOf: job.check && job.check.asOf } };
    listen(core);
    if (job.status === 'running' || job.status === 'queued' || job.status === 'ready') return route(core);   // 주소의 단계 · 보기로 (이미 끝난 칸은 연출 없이 바로)
    prepView(core); alertLine(core, job.errorSys ? C.T.sysL : C.T.err + (job.error || job.status));
  }
  // 주소 → 화면 (2026-12-01): 새로고침 · 뒤로 · 앞으로 · 직접 열기가 같은 화면으로. 진행 중인 작업은 늘 그리드
  function route(core) {
    stop();
    const st = window.BulkNav ? BulkNav.read() : {}, row = parseInt(st.row, 10);
    const at = (list) => Math.max(0, list.findIndex((u) => u.some((x) => x.row === row)));
    if (C.share) {
      if (st.view === 'one' && window.BulkReview) { const pick = BulkReview.visible(core); return viewer(core, 'all', at(pick), 'review', pick); }
      return BulkReview.list(core);
    }
    if (running() || C.job.status !== 'ready') return grid(core);
    if (st.step === 'pdptext' && window.BulkPdpText && BulkPdpText.on()) return BulkPdpText.open(core);   // Write PDP info (Shopee SG, 2026-12-21)
    if (st.step === 'review' && window.BulkReview) {
      if (st.view === 'one' && st.set === 'needs') return viewer(core, 'review', at(needs()), 'grid');
      if (st.view === 'one') { const pick = BulkReview.visible(core); return viewer(core, 'all', at(pick), 'review', pick); }
      if (st.view === 'confirm') return finishView(core);
      return BulkReview.list(core);
    }
    // 받기 단계는 모두 정해졌을 때만 (AI 통과 자동 승인 없음, 2026-12-08) — 남은 것이 있으면 Review 목록으로
    if (st.step === 'download') return needs().length || C.units.some((u) => passed(u) && !isOk(u) && !isRemoved(u)) ? (window.BulkReview ? BulkReview.list(core) : finishView(core)) : doneView(core);
    if (st.view === 'one' && Number.isFinite(row)) return viewer(core, 'all', at(C.units), 'grid');
    return grid(core);
  }
  let listening = false;
  function listen(core) { if (listening) return; listening = true; addEventListener('popstate', () => { if (C && C.job) route(core); }); }
  // 최소화 막대에 보일 상태 (2026-12-23, bulk.js → 허브 clia/bulk-min.js): 준비 중(%) · 검토 가능 · 멈춤. Check 가 시작 전이면 null
  function mini() {
    if (!C) return null;
    const j = C.job, file = C.fileName || (j && (j.fileName || j.name)) || '';
    if (!j) return { state: 'idle', file };
    if (j.status === 'running') return { state: 'run', pct: typeof j.pct === 'number' ? j.pct : 100 * (j.done || 0) / Math.max(1, j.total || (j.items || []).length), file };
    return { state: j.status === 'ready' ? 'ready' : 'stop', file };
  }
  window.BulkCheck = { begin, beginAll, resume, route, mini, _classify: classify, _units: units, _tx: tOf,
    // Review 목록 · 공유 링크 (bulk-review.js) 가 쓰는 것
    kit: { ctx: () => C, units, settled, checkModeOf, fmtDur, pctText, ukey, isRemoved, isOk, isChg, passed, busy, empty, sysHold, sysNote, noneL, aiRows, why, familyOf, typeOf, grpName, GORDER, small, tiny, pdpImgs, txParts, txOf, txReady, txLoad, noteN, frame, steps, stop, nav, viewer, finishView, act, refresh, alertLine, running, CK, group: G_, prefer, chsOf, stOf, rowsFor, unseen, undecided, okRow } };
})();
