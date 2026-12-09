/* review-checklist.js — 승인 체크리스트 (2026-12-02, 12/2 주간 회의: 법인 승인자는 책임질 것만 확인하고 승인 · 누가 무엇을 확인했는지 남긴다)
   항목은 여기 한 곳에서만 정한다 — 바꾸려면 ITEMS 와 아래 말만 고치면 된다 (화면 · 서버 · 기록이 같은 것을 쓴다).
   브라우저: window.ReviewChecklist · 서버: require('./bulk/review-checklist')
   기록 모양: checklist { legal: true, typo: true, usp: true, model: true }
   2026-12-08 장혁: 체크는 한 번만 — Review complete 에서 받기 전에 (작업 기록 finalCheck · 결정 기록 final_check). 제품별 승인에는 묻지 않는다.
   예전 기록의 check 'single'(하나씩 보기) | 'bulk'(목록 일괄)은 이력에 그대로 보인다 */
(function (root) {
  const ITEMS = ['legal', 'typo', 'usp', 'model'];
  const MODES = ['single', 'bulk'];
  // name: 짧은 이름 (남은 항목 · 이력) · say: 승인자가 확인하는 문장 (체크 칸 옆)
  const TX = {
    en: { title: 'Approval checklist', legal: ['Legal', 'Legal copy, disclaimers and certification marks are correct'], typo: ['Typos', 'No typos or wrong translations'],
      usp: ['Key features', 'Key features (USPs) match LG.com'], model: ['Model', 'This is the right product and model name'],
      left: (s) => `Check first: ${s}`, single: 'Checked 4/4', bulk: 'Bulk checked', none: 'No check record', checked: (s) => `Checked: ${s}`,
      compare: 'Compare with LG.com', lgUsp: (n) => (n === 1 ? '1 key feature on LG.com' : `${n} key features on LG.com`), copyDiff: (n) => (n === 1 ? 'Copy differs in 1 place' : `Copy differs in ${n} places`),
      bulkT: (n) => (n === 1 ? 'Approve 1 product' : `Approve ${n} products`), approve: 'Approve', cancel: 'Cancel',
      sumT: 'Approvals in this Excel', sumN: 'Approved', sumSingle: 'Checked one by one', sumBulk: 'Bulk checked', sumNone: 'No check record',
      sumWarn: (n) => (n === 1 ? '1 approval has no check record.' : `${n} approvals have no check record.`), sumTodo: (n) => (n === 1 ? '1 pending product is approved now, without checks.' : `${n} pending products are approved now, without checks.`), sumGo: 'Download', saveErr: 'Couldn’t save the checklist. Try again.' },
    ko: { title: '승인 체크리스트', legal: ['리걸', '리걸 문구·디스클레이머·인증 표기에 문제 없음'], typo: ['오타', '오타·잘못된 번역 없음'],
      usp: ['Key features', 'PDP Key Features(USP) 내용이 LG.com과 같음'], model: ['모델', '이 제품(모델명)이 맞음'],
      left: (s) => `먼저 체크해 주세요: ${s}`, single: '개별 확인 4/4', bulk: '일괄 확인', none: '체크 기록 없음', checked: (s) => `체크: ${s}`,
      compare: 'LG.com과 비교', lgUsp: (n) => `LG.com Key features ${n}개`, copyDiff: (n) => `카피 차이 ${n}곳`,
      bulkT: (n) => `제품 ${n}개 승인`, approve: '승인', cancel: '취소',
      sumT: '이 엑셀의 승인', sumN: '승인', sumSingle: '개별 확인', sumBulk: '일괄 확인', sumNone: '체크 기록 없음',
      sumWarn: (n) => `체크 기록 없는 승인이 ${n}개 있어요.`, sumTodo: (n) => `대기 중인 제품 ${n}개는 체크 없이 지금 승인돼요.`, sumGo: '받기', saveErr: '체크리스트를 저장하지 못했어요. 다시 시도해 주세요.' },
    th: { title: 'รายการตรวจก่อนอนุมัติ', legal: ['กฎหมาย', 'ข้อความทางกฎหมาย ข้อจำกัดความรับผิดชอบ และเครื่องหมายรับรองถูกต้อง'], typo: ['คำผิด', 'ไม่มีคำผิดหรือคำแปลผิด'],
      usp: ['คุณสมบัติเด่น', 'คุณสมบัติเด่น (USP) ตรงกับ LG.com'], model: ['รุ่น', 'เป็นสินค้าและชื่อรุ่นที่ถูกต้อง'],
      left: (s) => `โปรดตรวจก่อน: ${s}`, single: 'ตรวจแล้ว 4/4', bulk: 'ตรวจแบบกลุ่ม', none: 'ไม่มีบันทึกการตรวจ', checked: (s) => `ตรวจแล้ว: ${s}`,
      compare: 'เทียบกับ LG.com', lgUsp: (n) => `คุณสมบัติเด่นบน LG.com ${n} รายการ`, copyDiff: (n) => `ข้อความต่างกัน ${n} จุด`,
      bulkT: (n) => `อนุมัติ ${n} รายการ`, approve: 'อนุมัติ', cancel: 'ยกเลิก',
      sumT: 'การอนุมัติใน Excel นี้', sumN: 'อนุมัติแล้ว', sumSingle: 'ตรวจทีละรายการ', sumBulk: 'ตรวจแบบกลุ่ม', sumNone: 'ไม่มีบันทึกการตรวจ',
      sumWarn: (n) => `มีการอนุมัติ ${n} รายการที่ไม่มีบันทึกการตรวจ`, sumTodo: (n) => `สินค้าที่รอ ${n} รายการจะได้รับอนุมัติตอนนี้โดยไม่ได้ตรวจ`, sumGo: 'ดาวน์โหลด', saveErr: 'บันทึกรายการตรวจไม่ได้ โปรดลองอีกครั้ง' },
    de: { title: 'Freigabe-Checkliste', legal: ['Recht', 'Rechtstexte, Hinweise und Prüfzeichen sind korrekt'], typo: ['Tippfehler', 'Keine Tippfehler oder falschen Übersetzungen'],
      usp: ['Hauptmerkmale', 'Hauptmerkmale (USPs) stimmen mit LG.com überein'], model: ['Modell', 'Richtiges Produkt und richtiger Modellname'],
      left: (s) => `Bitte zuerst prüfen: ${s}`, single: 'Geprüft 4/4', bulk: 'Sammelprüfung', none: 'Keine Prüfung erfasst', checked: (s) => `Geprüft: ${s}`,
      compare: 'Mit LG.com vergleichen', lgUsp: (n) => (n === 1 ? '1 Hauptmerkmal auf LG.com' : `${n} Hauptmerkmale auf LG.com`), copyDiff: (n) => (n === 1 ? 'Text weicht an 1 Stelle ab' : `Text weicht an ${n} Stellen ab`),
      bulkT: (n) => (n === 1 ? '1 Produkt freigeben' : `${n} Produkte freigeben`), approve: 'Freigeben', cancel: 'Abbrechen',
      sumT: 'Freigaben in dieser Excel-Datei', sumN: 'Freigegeben', sumSingle: 'Einzeln geprüft', sumBulk: 'Sammelprüfung', sumNone: 'Keine Prüfung erfasst',
      sumWarn: (n) => (n === 1 ? '1 Freigabe ohne erfasste Prüfung.' : `${n} Freigaben ohne erfasste Prüfung.`), sumTodo: (n) => (n === 1 ? '1 offenes Produkt wird jetzt ohne Prüfung freigegeben.' : `${n} offene Produkte werden jetzt ohne Prüfung freigegeben.`), sumGo: 'Herunterladen', saveErr: 'Checkliste konnte nicht gespeichert werden. Bitte erneut versuchen.' },
    ar: { title: 'قائمة التحقق قبل الاعتماد', legal: ['قانوني', 'النصوص القانونية وإخلاءات المسؤولية وعلامات الاعتماد صحيحة'], typo: ['أخطاء', 'لا أخطاء إملائية أو ترجمة خاطئة'],
      usp: ['الميزات الرئيسية', 'الميزات الرئيسية (USP) مطابقة لـ LG.com'], model: ['الطراز', 'المنتج واسم الطراز صحيحان'],
      left: (s) => `تحقق أولًا: ${s}`, single: 'تم التحقق 4/4', bulk: 'تحقق جماعي', none: 'لا يوجد سجل تحقق', checked: (s) => `تم التحقق: ${s}`,
      compare: 'مقارنة مع LG.com', lgUsp: (n) => `${n} ميزة رئيسية على LG.com`, copyDiff: (n) => `النص مختلف في ${n} مواضع`,
      bulkT: (n) => `اعتماد ${n} منتج`, approve: 'اعتماد', cancel: 'إلغاء',
      sumT: 'الاعتمادات في ملف Excel هذا', sumN: 'معتمد', sumSingle: 'تحقق فردي', sumBulk: 'تحقق جماعي', sumNone: 'لا يوجد سجل تحقق',
      sumWarn: (n) => `${n} اعتماد بلا سجل تحقق.`, sumTodo: (n) => `${n} منتج قيد الانتظار سيُعتمد الآن دون تحقق.`, sumGo: 'تنزيل', saveErr: 'تعذّر حفظ قائمة التحقق. حاول مرة أخرى.' },
  };
  const tx = (L) => Object.assign({}, TX.en, TX[L] || {});
  /** 모두 체크했는지 */
  const complete = (c) => !!c && ITEMS.every((k) => c[k] === true);
  /** 알 수 있는 항목만 · true 만 남긴다 */
  const clean = (c) => Object.fromEntries(ITEMS.filter((k) => c && c[k] === true).map((k) => [k, true]));
  const missing = (c) => ITEMS.filter((k) => !(c && c[k] === true));
  const api = { ITEMS, MODES, TX, tx, complete, clean, missing };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReviewChecklist = api;
})(typeof window !== 'undefined' ? window : globalThis);
