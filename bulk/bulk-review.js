/* bulk-review.js — 벌크 업로드 Review 단계 · 공유 링크 · 주소 (2026-12-01)
   흐름: 첨부 › 준비 › Check › Review › 받기. Review = 사람이 정하는 곳 (AI 가 통과시켰어도 승인 전엔 대기).
   - 목록: 상태(대기 · 승인 · 수정 요청 · 삭제) · 꼭 확인 · 제품군 필터 + 검색, 보이는 것만 전체 선택 → 일괄 [승인] [수정 요청] [삭제].
     칸을 누르면 하나씩 보기(bulk-check.js viewer, from 'review') — 지금 필터의 제품들 안에서 ‹ › · ← →.
   - 공유: 소유자의 [공유하기] → /bulk/s/<토큰> 복사 (bulk-share.js). 받은 사람은 이름을 한 번 적고(로컬 저장) 이 작업의 Review 만.
   - 주소 (BulkNav): ?job=&step=attach|prepare|check|review|download&view=one|confirm&set=needs&row=&f=&ai=&bu=&grp=&q= —
     새로고침 · 뒤로 · 앞으로 · 직접 열기가 같은 화면. 허브 iframe(embed)이면 허브에 주소를 알려 새로고침 뒤 다시 연다.
   - 결정 기록 (review-log.js): 하나씩 보기에 최근 3건.
   버튼 36px/14px · 간격 16/24 · 다섯 언어(en/th/ko/de/ar, RTL). 회색 설명 문구 없음. */
(function () {
  const TR = {
    en: { nProd: (n) => (n === 1 ? '1 product' : `${n} products`), signT: 'Sign in to review', signIn: 'Sign in', signUp: 'Create an account', pendT: 'Your account is waiting for approval', actT: 'Activity',
      dlNote: (n) => `${n === 1 ? '1 product is' : `${n} products are`} not approved yet. You can still download the Excel. These products keep their previous content:`, dlLockT: 'Not everything is approved yet. You can still download: only approved products are filled in.', dlAskT: (n) => (n === 1 ? '1 product is not approved yet' : `${n} products are not approved yet`), dlAskB: (n) => `${n === 1 ? '1 approved product is' : `${n} approved products are`} filled in. The products below keep their previous content in this Excel. You can download again after they are approved.`, dlOnly: (n) => `Download ${n} approved only`, dlAll: (n) => `Approve ${n} and download all`, dlNone: 'No product here is approved yet.', dlCkT: 'The approval checklist is not confirmed yet', dlChg: (n) => (n === 1 ? '1 change request to fix' : `${n} change requests to fix`), dlApr: (n) => `${n} to approve`, dlShow: 'Show products', dlCkl: 'Waiting for the approver to confirm the checklist', undec: 'Not decided', other: 'Other', stAll: 'All', stPending: 'Pending', stApproved: 'Approved', selfOk: 'Self-approved', stChanges: 'Changes requested', stRemoved: 'Removed',
      selAll: 'Select all', selN: (n) => `${n} selected`, approve: 'Approve', reqChanges: 'Request changes', rmAct: 'Remove', restore: 'Restore',
      share: 'Share', shareOff: 'Turn off link', makeLink: 'Create link', mailPh: 'name@lge.com', mailL: 'Email', send2: 'Send', sendNew: 'Send with new link', mailSent: (n) => `Sent to ${n} ${n === 1 ? 'person' : 'people'}`, mailOff: 'the previous link was turned off', mailFail: (n) => `Couldn’t send to ${n}`, mailBad: 'Check the email address', mailMax: 'Up to 10 people', mailLimit: 'Too many emails for this job. Try again later.', rmMail: (m) => `Remove ${m}`, copyB: 'Copy', expires: (d) => `Expires ${d}`, offQ: 'Turn off this link?', copied: 'Link copied', copiedNew: 'New link copied · the previous link no longer works', offDone: 'Link turned off',
      nameT: 'Your name', nameGo: 'Continue', chgT: 'Request changes', chgN: (n) => (n === 1 ? '1 product' : `${n} products`), reason: 'Reason', posL: (k, n) => `Image ${k} of ${n}`, send: 'Send request', cancel: 'Cancel',
      doneN: { ok: (n) => `${n} approved`, changes: (n) => `${n} change ${n === 1 ? 'request' : 'requests'} sent`, remove: (n) => `${n} removed`, undo: (n) => `${n} undone` }, skippedN: (n) => `${n} skipped`, undo: 'Undo',
      dlT: (n) => (n === 1 ? '1 product has a change request' : `${n} products have change requests`), dlB: 'Their rows stay unchanged in this Excel.', dlBlock: 'Approve or remove them before you download.', dlGo: 'Download anyway', okB: 'OK',
      share_expired: 'This link has expired', share_revoked: 'This link was turned off', share_not_found: 'This link does not exist', share_rate_limited: 'Too many attempts. Try again later.',
      acts: { approve: 'Approved', request_changes: 'Changes requested', remove: 'Removed', restore: 'Undone', retry: 'Prepared again', reject: 'Rejected', reset: 'Reset' , upload: 'Uploaded', reattach: 'Attached a new file', edit: 'Edited', share: 'Shared a link', unshare: 'Turned off a link', cancel: 'Stopped', share_mail: 'Sent the link', download: 'Downloaded', fixed: 'Fixed', final_check: 'Review complete', hide: 'Hidden from Past uploads', unhide: 'Shown in Past uploads again' }, viaShare: 'Shared link', histT: 'History', noneF: 'No products match' },
    th: { nProd: (n) => `${n} รายการ`, signT: 'เข้าสู่ระบบเพื่อตรวจสอบ', signIn: 'เข้าสู่ระบบ', signUp: 'สร้างบัญชี', pendT: 'บัญชีของคุณกำลังรอการอนุมัติ', actT: 'กิจกรรม',
      dlNote: (n) => `ยังไม่ได้อนุมัติ ${n} รายการ แต่ดาวน์โหลด Excel ได้ รายการเหล่านี้จะคงเนื้อหาเดิมไว้:`, dlLockT: 'ยังอนุมัติไม่ครบ แต่ดาวน์โหลดได้ โดยจะใส่เฉพาะรายการที่อนุมัติแล้ว', dlAskT: (n) => `ยังไม่ได้อนุมัติ ${n} รายการ`, dlAskB: (n) => `ไฟล์นี้จะใส่ ${n} รายการที่อนุมัติแล้ว ส่วนรายการด้านล่างจะคงเนื้อหาเดิมไว้ใน Excel เมื่ออนุมัติแล้วสามารถดาวน์โหลดใหม่ได้`, dlOnly: (n) => `ดาวน์โหลดเฉพาะที่อนุมัติแล้ว ${n} รายการ`, dlAll: (n) => `อนุมัติ ${n} รายการแล้วดาวน์โหลดทั้งหมด`, dlNone: 'ยังไม่มีรายการที่อนุมัติในไฟล์นี้', dlCkT: 'ยังไม่ได้ยืนยันเช็กลิสต์การอนุมัติ', dlChg: (n) => `คำขอแก้ไขที่ต้องแก้ ${n} รายการ`, dlApr: (n) => `รออนุมัติ ${n} รายการ`, dlShow: 'ดูรายการ', dlCkl: 'รอผู้อนุมัติยืนยันเช็กลิสต์', undec: 'ยังไม่ได้ตัดสินใจ', other: 'อื่นๆ', stAll: 'ทั้งหมด', stPending: 'รอดำเนินการ', stApproved: 'อนุมัติแล้ว', selfOk: 'ผู้สร้างอนุมัติเอง', stChanges: 'ขอแก้ไข', stRemoved: 'นำออกแล้ว',
      selAll: 'เลือกทั้งหมด', selN: (n) => `เลือก ${n} รายการ`, approve: 'อนุมัติ', reqChanges: 'ขอแก้ไข', rmAct: 'นำออก', restore: 'กู้คืน',
      share: 'แชร์', shareOff: 'ปิดลิงก์', makeLink: 'สร้างลิงก์', mailPh: 'name@lge.com', mailL: 'อีเมล', send2: 'ส่ง', sendNew: 'ส่งด้วยลิงก์ใหม่', mailSent: (n) => `ส่งถึง ${n} คนแล้ว`, mailOff: 'ลิงก์เดิมถูกปิดแล้ว', mailFail: (n) => `ส่งไม่สำเร็จ ${n} คน`, mailBad: 'โปรดตรวจสอบอีเมล', mailMax: 'สูงสุด 10 คน', mailLimit: 'ส่งอีเมลสำหรับงานนี้มากเกินไป โปรดลองใหม่ภายหลัง', rmMail: (m) => `ลบ ${m}`, copyB: 'คัดลอก', expires: (d) => `หมดอายุ ${d}`, offQ: 'ปิดลิงก์นี้ไหม?', copied: 'คัดลอกลิงก์แล้ว', copiedNew: 'คัดลอกลิงก์ใหม่แล้ว · ลิงก์เดิมใช้ไม่ได้แล้ว', offDone: 'ปิดลิงก์แล้ว',
      nameT: 'ชื่อของคุณ', nameGo: 'ดำเนินการต่อ', chgT: 'ขอแก้ไข', chgN: (n) => `${n} รายการ`, reason: 'เหตุผล', posL: (k, n) => `รูปที่ ${k} จาก ${n}`, send: 'ส่งคำขอ', cancel: 'ยกเลิก',
      doneN: { ok: (n) => `อนุมัติ ${n} รายการ`, changes: (n) => `ส่งคำขอแก้ไข ${n} รายการ`, remove: (n) => `นำออก ${n} รายการ`, undo: (n) => `เลิกทำ ${n} รายการ` }, skippedN: (n) => `ข้าม ${n} รายการ`, undo: 'เลิกทำ',
      dlT: (n) => `มี ${n} รายการที่ขอแก้ไข`, dlB: 'แถวเหล่านี้ใน Excel จะคงเดิม', dlBlock: 'โปรดอนุมัติหรือนำออกก่อนดาวน์โหลด', dlGo: 'ดาวน์โหลดต่อ', okB: 'ตกลง',
      share_expired: 'ลิงก์นี้หมดอายุแล้ว', share_revoked: 'ลิงก์นี้ถูกปิดแล้ว', share_not_found: 'ไม่พบลิงก์นี้', share_rate_limited: 'ลองหลายครั้งเกินไป โปรดลองใหม่ภายหลัง',
      acts: { approve: 'อนุมัติ', request_changes: 'ขอแก้ไข', remove: 'นำออก', restore: 'เลิกทำ', retry: 'เตรียมใหม่', reject: 'ไม่อนุมัติ', reset: 'รีเซ็ต' , upload: 'อัปโหลด', reattach: 'แนบไฟล์ใหม่', edit: 'แก้ไข', share: 'แชร์ลิงก์', unshare: 'ปิดลิงก์แชร์', cancel: 'หยุดแล้ว', share_mail: 'ส่งลิงก์', download: 'ดาวน์โหลด', fixed: 'แก้ไขแล้ว', final_check: 'ตรวจสอบเสร็จ', hide: 'ซ่อนจากอัปโหลดก่อนหน้า', unhide: 'แสดงในอัปโหลดก่อนหน้าอีกครั้ง' }, viaShare: 'ลิงก์ที่แชร์', histT: 'ประวัติ', noneF: 'ไม่มีสินค้าที่ตรงกัน' },
    ko: { nProd: (n) => `제품 ${n}개`, signT: '로그인하고 리뷰하기', signIn: '로그인', signUp: '계정 만들기', pendT: '계정 승인을 기다리고 있어요', actT: '활동',
      dlNote: (n) => `아직 승인 안 된 제품이 ${n}개 있어요. 엑셀은 지금도 받을 수 있고, 이 제품들은 이전 내용 그대로 들어가요:`, dlLockT: '아직 승인이 남았지만 받을 수 있어요. 승인된 제품만 새 내용으로 채워요.', dlAskT: (n) => `아직 승인 안 된 제품이 ${n}개 있어요`, dlAskB: (n) => `승인된 제품 ${n}개만 새 내용으로 채워요. 아래 제품은 엑셀에 이전 내용 그대로 둬요. 승인한 뒤 다시 받을 수 있어요.`, dlOnly: (n) => `승인된 ${n}개만 받기`, dlAll: (n) => `${n}개 승인하고 모두 받기`, dlNone: '아직 승인된 제품이 없어요.', dlCkT: '승인 체크리스트를 아직 확인하지 않았어요', dlChg: (n) => `고칠 수정 요청 ${n}개`, dlApr: (n) => `승인할 제품 ${n}개`, dlShow: '제품 보기', dlCkl: '승인자가 체크리스트를 확인해야 해요', undec: '아직 안 정함', other: '기타', stAll: '전체', stPending: '대기', stApproved: '승인', selfOk: '본인 승인', stChanges: '수정 요청', stRemoved: '삭제',
      selAll: '전체 선택', selN: (n) => `${n}개 선택`, approve: '승인', reqChanges: '수정 요청', rmAct: '삭제', restore: '되돌리기',
      share: '공유하기', shareOff: '링크 끄기', makeLink: '링크 만들기', mailPh: 'name@lge.com', mailL: '이메일', send2: '보내기', sendNew: '새 링크로 보내기', mailSent: (n) => `${n}명에게 보냈어요`, mailOff: '이전 링크는 꺼졌어요', mailFail: (n) => `${n}명에게 보내지 못했어요`, mailBad: '이메일 주소를 확인해 주세요', mailMax: '최대 10명까지', mailLimit: '이 작업의 메일 발송이 너무 많아요. 잠시 뒤에 다시 보내 주세요.', rmMail: (m) => `${m} 빼기`, copyB: '복사', expires: (d) => `${d}까지`, offQ: '이 링크를 끌까요?', copied: '링크를 복사했어요', copiedNew: '새 링크를 복사했어요 · 이전 링크는 이제 열리지 않아요', offDone: '링크를 껐어요',
      nameT: '이름', nameGo: '계속', chgT: '수정 요청', chgN: (n) => `제품 ${n}개`, reason: '사유', posL: (k, n) => `이미지 ${k} / ${n}`, send: '요청 보내기', cancel: '취소',
      doneN: { ok: (n) => `${n}개 승인했어요`, changes: (n) => `${n}개 수정 요청했어요`, remove: (n) => `${n}개 삭제했어요`, undo: (n) => `${n}개 되돌렸어요` }, skippedN: (n) => `${n}개 건너뜀`, undo: '되돌리기',
      dlT: (n) => `수정 요청이 남은 제품이 ${n}개 있어요`, dlB: '이 제품들의 행은 엑셀에 원래 내용 그대로 둬요.', dlBlock: '받기 전에 승인하거나 삭제해 주세요.', dlGo: '그래도 받기', okB: '확인',
      share_expired: '링크가 만료됐어요', share_revoked: '링크가 꺼졌어요', share_not_found: '없는 링크예요', share_rate_limited: '시도가 너무 많아요. 잠시 뒤에 다시 열어 주세요.',
      acts: { approve: '승인', request_changes: '수정 요청', remove: '삭제', restore: '되돌림', retry: '다시 준비', reject: '반려', reset: '초기화' , upload: '업로드', reattach: '엑셀 다시 첨부', edit: '수정', share: '공유 링크 만듦', unshare: '공유 링크 끔', cancel: '만들기 멈춤', share_mail: '링크 메일 보냄', download: '다운로드', fixed: '고침', final_check: '리뷰 완료', hide: '지난 업로드에서 숨김', unhide: '지난 업로드에 다시 보이기' }, viaShare: '공유 링크', histT: '이력', noneF: '조건에 맞는 제품이 없어요' },
    de: { nProd: (n) => (n === 1 ? '1 Produkt' : `${n} Produkte`), signT: 'Zum Prüfen anmelden', signIn: 'Anmelden', signUp: 'Konto erstellen', pendT: 'Ihr Konto wartet auf Freigabe', actT: 'Aktivität',
      dlNote: (n) => `${n === 1 ? '1 Produkt ist' : `${n} Produkte sind`} noch nicht freigegeben. Sie können die Excel-Datei trotzdem herunterladen. Diese Produkte behalten ihren bisherigen Inhalt:`, dlLockT: 'Noch nicht alles ist freigegeben. Der Download ist trotzdem möglich: Nur freigegebene Produkte werden ausgefüllt.', dlAskT: (n) => (n === 1 ? '1 Produkt ist noch nicht freigegeben' : `${n} Produkte sind noch nicht freigegeben`), dlAskB: (n) => `${n === 1 ? '1 freigegebenes Produkt wird' : `${n} freigegebene Produkte werden`} ausgefüllt. Die Produkte unten behalten in dieser Excel-Datei ihren bisherigen Inhalt. Nach der Freigabe können Sie erneut herunterladen.`, dlOnly: (n) => `Nur ${n} freigegebene herunterladen`, dlAll: (n) => `${n} freigeben und alles herunterladen`, dlNone: 'Hier ist noch kein Produkt freigegeben.', dlCkT: 'Die Freigabe-Checkliste ist noch nicht bestätigt', dlChg: (n) => (n === 1 ? '1 Änderung zu bearbeiten' : `${n} Änderungen zu bearbeiten`), dlApr: (n) => `${n} freizugeben`, dlShow: 'Produkte zeigen', dlCkl: 'Der Freigebende muss die Checkliste noch bestätigen', undec: 'Nicht entschieden', other: 'Andere', stAll: 'Alle', stPending: 'Offen', stApproved: 'Freigegeben', selfOk: 'Selbst freigegeben', stChanges: 'Änderung angefragt', stRemoved: 'Entfernt',
      selAll: 'Alle auswählen', selN: (n) => `${n} ausgewählt`, approve: 'Freigeben', reqChanges: 'Änderung anfragen', rmAct: 'Entfernen', restore: 'Wiederherstellen',
      share: 'Teilen', shareOff: 'Link deaktivieren', makeLink: 'Link erstellen', mailPh: 'name@lge.com', mailL: 'E-Mail', send2: 'Senden', sendNew: 'Mit neuem Link senden', mailSent: (n) => (n === 1 ? 'An 1 Person gesendet' : `An ${n} Personen gesendet`), mailOff: 'der alte Link wurde deaktiviert', mailFail: (n) => `An ${n} nicht gesendet`, mailBad: 'Bitte E-Mail-Adresse prüfen', mailMax: 'Höchstens 10 Personen', mailLimit: 'Zu viele E-Mails für diesen Auftrag. Bitte später erneut senden.', rmMail: (m) => `${m} entfernen`, copyB: 'Kopieren', expires: (d) => `Gültig bis ${d}`, offQ: 'Diesen Link deaktivieren?', copied: 'Link kopiert', copiedNew: 'Neuer Link kopiert · der alte Link funktioniert nicht mehr', offDone: 'Link deaktiviert',
      nameT: 'Ihr Name', nameGo: 'Weiter', chgT: 'Änderung anfragen', chgN: (n) => (n === 1 ? '1 Produkt' : `${n} Produkte`), reason: 'Grund', posL: (k, n) => `Bild ${k} von ${n}`, send: 'Anfrage senden', cancel: 'Abbrechen',
      doneN: { ok: (n) => `${n} freigegeben`, changes: (n) => (n === 1 ? '1 Änderungsanfrage gesendet' : `${n} Änderungsanfragen gesendet`), remove: (n) => `${n} entfernt`, undo: (n) => `${n} rückgängig gemacht` }, skippedN: (n) => `${n} übersprungen`, undo: 'Rückgängig',
      dlT: (n) => (n === 1 ? '1 Produkt hat eine Änderungsanfrage' : `${n} Produkte haben Änderungsanfragen`), dlB: 'Ihre Zeilen bleiben in dieser Excel-Datei unverändert.', dlBlock: 'Geben Sie sie vor dem Herunterladen frei oder entfernen Sie sie.', dlGo: 'Trotzdem herunterladen', okB: 'OK',
      share_expired: 'Dieser Link ist abgelaufen', share_revoked: 'Dieser Link wurde deaktiviert', share_not_found: 'Diesen Link gibt es nicht', share_rate_limited: 'Zu viele Versuche. Bitte später erneut öffnen.',
      acts: { approve: 'Freigegeben', request_changes: 'Änderung angefragt', remove: 'Entfernt', restore: 'Rückgängig gemacht', retry: 'Neu vorbereitet', reject: 'Abgelehnt', reset: 'Zurückgesetzt' , upload: 'Hochgeladen', reattach: 'Neue Datei angehängt', edit: 'Bearbeitet', share: 'Link geteilt', unshare: 'Link deaktiviert', cancel: 'Gestoppt', share_mail: 'Link gesendet', download: 'Heruntergeladen', fixed: 'Korrigiert', final_check: 'Prüfung abgeschlossen', hide: 'In früheren Uploads ausgeblendet', unhide: 'In früheren Uploads wieder eingeblendet' }, viaShare: 'Geteilter Link', histT: 'Verlauf', noneF: 'Keine passenden Produkte' },
    ar: { nProd: (n) => `${n} منتجات`, signT: 'سجّل الدخول للمراجعة', signIn: 'تسجيل الدخول', signUp: 'إنشاء حساب', pendT: 'حسابك بانتظار الموافقة', actT: 'النشاط',
      dlNote: (n) => `لم يُعتمد ${n} من المنتجات بعد. لا يزال بإمكانك تنزيل ملف Excel، وتحتفظ هذه المنتجات بمحتواها السابق:`, dlLockT: 'لم يكتمل الاعتماد بعد. يمكنك التنزيل الآن، وتُملأ المنتجات المعتمدة فقط.', dlAskT: (n) => `منتجات لم تُعتمد بعد: ${n}`, dlAskB: (n) => `عدد المنتجات المعتمدة التي ستُملأ: ${n}. تحتفظ المنتجات أدناه بمحتواها السابق في ملف Excel هذا. يمكنك التنزيل مرة أخرى بعد اعتمادها.`, dlOnly: (n) => `تنزيل المعتمد فقط (${n})`, dlAll: (n) => `اعتماد ${n} وتنزيل الكل`, dlNone: 'لا يوجد منتج معتمد هنا بعد.', dlCkT: 'لم تُؤكَّد قائمة التحقق من الاعتماد بعد', dlChg: (n) => `طلبات تعديل للإصلاح: ${n}`, dlApr: (n) => `بانتظار الاعتماد: ${n}`, dlShow: 'عرض المنتجات', dlCkl: 'بانتظار تأكيد المعتمِد لقائمة التحقق', undec: 'لم يُحسم', other: 'أخرى', stAll: 'الكل', stPending: 'قيد الانتظار', stApproved: 'معتمد', selfOk: 'اعتماد ذاتي', stChanges: 'طُلب تعديل', stRemoved: 'تمت الإزالة',
      selAll: 'تحديد الكل', selN: (n) => `تم تحديد ${n}`, approve: 'اعتماد', reqChanges: 'طلب تعديل', rmAct: 'إزالة', restore: 'استعادة',
      share: 'مشاركة', shareOff: 'إيقاف الرابط', makeLink: 'إنشاء رابط', mailPh: 'name@lge.com', mailL: 'البريد الإلكتروني', send2: 'إرسال', sendNew: 'إرسال برابط جديد', mailSent: (n) => `تم الإرسال إلى ${n}`, mailOff: 'تم إيقاف الرابط السابق', mailFail: (n) => `تعذّر الإرسال إلى ${n}`, mailBad: 'تحقق من عنوان البريد الإلكتروني', mailMax: '10 أشخاص كحد أقصى', mailLimit: 'رسائل كثيرة جدًا لهذه المهمة. حاول لاحقًا.', rmMail: (m) => `إزالة ${m}`, copyB: 'نسخ', expires: (d) => `ينتهي في ${d}`, offQ: 'إيقاف هذا الرابط؟', copied: 'تم نسخ الرابط', copiedNew: 'تم نسخ رابط جديد · الرابط السابق لم يعد يعمل', offDone: 'تم إيقاف الرابط',
      nameT: 'اسمك', nameGo: 'متابعة', chgT: 'طلب تعديل', chgN: (n) => `${n} منتج`, reason: 'السبب', posL: (k, n) => `الصورة ${k} من ${n}`, send: 'إرسال الطلب', cancel: 'إلغاء',
      doneN: { ok: (n) => `تم اعتماد ${n}`, changes: (n) => `أُرسل ${n} طلب تعديل`, remove: (n) => `تمت إزالة ${n}`, undo: (n) => `تم التراجع عن ${n}` }, skippedN: (n) => `تم تخطي ${n}`, undo: 'تراجع',
      dlT: (n) => `${n} منتج عليه طلب تعديل`, dlB: 'تبقى صفوفها في ملف Excel هذا دون تغيير.', dlBlock: 'اعتمدها أو أزلها قبل التنزيل.', dlGo: 'تنزيل على أي حال', okB: 'حسنًا',
      share_expired: 'انتهت صلاحية هذا الرابط', share_revoked: 'تم إيقاف هذا الرابط', share_not_found: 'هذا الرابط غير موجود', share_rate_limited: 'محاولات كثيرة جدًا. حاول لاحقًا.',
      acts: { approve: 'اعتماد', request_changes: 'طلب تعديل', remove: 'إزالة', restore: 'تراجع', retry: 'إعادة التجهيز', reject: 'رفض', reset: 'إعادة ضبط' , upload: 'رفع', reattach: 'إرفاق ملف جديد', edit: 'تعديل', share: 'مشاركة رابط', unshare: 'إيقاف رابط المشاركة', cancel: 'تم الإيقاف', share_mail: 'إرسال الرابط', download: 'تنزيل', fixed: 'تم الإصلاح', final_check: 'اكتملت المراجعة', hide: 'أُخفي من التحميلات السابقة', unhide: 'أُظهر في التحميلات السابقة مجددًا' }, viaShare: 'رابط مشترك', histT: 'السجل', noneF: 'لا توجد منتجات مطابقة' },
  };
  // 수정 요청 주석 (2026-12-01, bulk-annotate.js)
  Object.assign(TR.en, { annC: 'Comment', annEdit: 'Edit', annDel: 'Delete', annRes: 'Resolved', annCount: (n) => (n === 1 ? '1 note' : `${n} notes`) });
  Object.assign(TR.th, { annC: 'ความคิดเห็น', annEdit: 'แก้ไข', annDel: 'ลบ', annRes: 'แก้แล้ว', annCount: (n) => `${n} โน้ต` });
  Object.assign(TR.ko, { annC: '댓글', annEdit: '수정', annDel: '삭제', annRes: '해결됨', annCount: (n) => `주석 ${n}개` });
  Object.assign(TR.de, { annC: 'Kommentar', annEdit: 'Bearbeiten', annDel: 'Löschen', annRes: 'Erledigt', annCount: (n) => (n === 1 ? '1 Notiz' : `${n} Notizen`) });
  Object.assign(TR.ar, { annC: 'تعليق', annEdit: 'تعديل', annDel: 'حذف', annRes: 'تم الحل', annCount: (n) => `${n} ملاحظة` });
  // BU · 제품군 목록 (2026-12-08)
  Object.assign(TR.en, { reviewedL: 'Reviewed', leftN: (n) => `${n} left`, leftOf: (n, N) => `${n} left of ${N}`, navL: 'Product groups', navHide: 'Hide product groups', navShow: 'Show product groups', noType: 'Type not set' });
  Object.assign(TR.th, { reviewedL: 'ตรวจแล้ว', leftN: (n) => `เหลือ ${n}`, leftOf: (n, N) => `เหลือ ${n} จาก ${N}`, navL: 'กลุ่มสินค้า', navHide: 'ซ่อนกลุ่มสินค้า', navShow: 'แสดงกลุ่มสินค้า', noType: 'ไม่ระบุประเภท' });
  Object.assign(TR.ko, { reviewedL: '검토', leftN: (n) => `${n}개 남음`, leftOf: (n, N) => `${N}개 중 ${n}개 남음`, navL: '제품군', navHide: '제품군 접기', navShow: '제품군 열기', noType: '세부 분류 없음' });
  Object.assign(TR.de, { reviewedL: 'Geprüft', leftN: (n) => `${n} offen`, leftOf: (n, N) => `${n} von ${N} offen`, navL: 'Produktgruppen', navHide: 'Produktgruppen ausblenden', navShow: 'Produktgruppen einblenden', noType: 'Kein Typ angegeben' });
  Object.assign(TR.ar, { reviewedL: 'تمت المراجعة', leftN: (n) => `متبقٍ ${n}`, leftOf: (n, N) => `متبقٍ ${n} من ${N}`, navL: 'مجموعات المنتجات', navHide: 'إخفاء مجموعات المنتجات', navShow: 'إظهار مجموعات المنتجات', noType: 'النوع غير محدد' });
  // Fix = Build (2026-12-08): 위 줄 [Next] (2026-12-09 — 'Fix N' → Next, 다음 단계 Fix 빌더로) · [Review complete] · 승인된 것만 받기 · 'Fixed' 칩
  Object.assign(TR.en, { stFixed: 'Fixed', next: 'Next', rvDone: 'Review complete', dlApproved: (n) => `Download approved (${n})` });
  Object.assign(TR.th, { stFixed: 'แก้แล้ว', next: 'ถัดไป', rvDone: 'ตรวจเสร็จแล้ว', dlApproved: (n) => `ดาวน์โหลดที่อนุมัติ (${n})` });
  Object.assign(TR.ko, { stFixed: '수정됨', next: '다음', rvDone: '검토 완료', dlApproved: (n) => `승인된 것만 받기 (${n})` });
  Object.assign(TR.de, { stFixed: 'Korrigiert', next: 'Weiter', rvDone: 'Prüfung abgeschlossen', dlApproved: (n) => `Freigegebene herunterladen (${n})` });
  Object.assign(TR.ar, { stFixed: 'تم التصحيح', next: 'التالي', rvDone: 'اكتملت المراجعة', dlApproved: (n) => `تنزيل المعتمد (${n})` });
  Object.assign(TR.en, { fixLink: 'Fix link' }); Object.assign(TR.th, { fixLink: 'ลิงก์แก้ไข' }); Object.assign(TR.ko, { fixLink: '수정용 링크' }); Object.assign(TR.de, { fixLink: 'Korrektur-Link' }); Object.assign(TR.ar, { fixLink: 'رابط التصحيح' });
  for (const [l, x] of Object.entries({ en: 'Fixed', th: 'แก้แล้ว', ko: '수정됨', de: 'Korrigiert', ar: 'تم التصحيح' })) TR[l].acts = { ...TR[l].acts, fixed: x };
  // 공유 링크: 권한 없음 카드 · 로그아웃 (2026-12-10) — 로그인 화면(auth/index.html)의 같은 말 그대로
  for (const [l, [logout, noAccess, corpDenied, noCorp]] of Object.entries({
    en: ['Log out', 'No access to this page', 'This belongs to a corporation your account does not cover.', 'Your account has no corporation yet. Ask an admin to assign one.'],
    ko: ['로그아웃', '이 화면을 볼 권한이 없어요', '계정의 담당 법인이 아닌 곳이에요.', '계정에 담당 법인이 아직 없어요. 관리자에게 법인 지정을 요청해 주세요.'],
    th: ['ออกจากระบบ', 'ไม่มีสิทธิ์เข้าหน้านี้', 'รายการนี้เป็นของบริษัทในเครือที่บัญชีของคุณไม่ได้ดูแล', 'บัญชีของคุณยังไม่มีบริษัทในเครือ โปรดขอให้ผู้ดูแลกำหนดให้'],
    de: ['Abmelden', 'Kein Zugriff auf diese Seite', 'Dies gehört zu einer Landesgesellschaft, die Ihr Konto nicht abdeckt.', 'Ihrem Konto ist noch keine Landesgesellschaft zugewiesen. Bitten Sie einen Admin darum.'],
    ar: ['تسجيل الخروج', 'لا يمكنك الوصول إلى هذه الصفحة', 'هذا يخص شركة تابعة لا يغطيها حسابك.', 'لم تُحدَّد لحسابك شركة تابعة بعد. اطلب من المسؤول تحديدها.'] })) Object.assign(TR[l], { logout, noAccess, corpDenied, noCorp });
  window.BULK_RV_TX = TR;   // bulk-check.js 하나씩 보기도 같은 말 (approve · reqChanges · restore · st*)
  const tr = (L) => Object.assign({}, TR.en, TR[L] || {});
  const K = () => window.BulkCheck.kit;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; } };

  // ── 주소 ──
  const KEEP = ['embed', 'channel', 'lang', 'corp', 'check', 'mini'];
  const KEYS = ['job', 'step', 'view', 'set', 'row', 'f', 'ai', 'ck', 'bu', 'grp', 'q', 'mk', 'tag'];   // mk: 마켓플레이스 묶음 (shopee.lazada,shopee — 통합 업로드) · tag: diff(마켓플레이스마다 다름) · cut(이미지가 가이드보다 많음) · old(오래된 lg.com 내용)
  const isShare = () => /^\/bulk\/s\//.test(location.pathname);
  const BulkNav = {
    read() { const p = new URLSearchParams(location.search), o = {}; for (const k of KEYS) { const v = p.get(k); if (v != null && v !== '') o[k] = v; } return o; },
    // st: 바꿀 칸만 (null 이면 지움). push: 뒤로 가기 한 칸 (단계 · 화면이 바뀔 때) — 아니면 지금 칸을 고쳐 씀 (넘기기 · 필터 · 검색)
    patch(st, push) {
      const cur = new URLSearchParams(location.search), next = { ...BulkNav.read(), ...st }, p = new URLSearchParams();
      for (const k of KEEP) if (cur.has(k)) p.set(k, cur.get(k));
      if (isShare()) { delete next.job; p.delete('check'); }
      for (const k of KEYS) { const v = next[k]; if (v != null && v !== '' && v !== false) p.set(k, String(v)); }
      const q = p.toString().replace(/%2C/gi, ','), href = location.pathname + (q ? '?' + q : '');
      if (href !== location.pathname + location.search) {
        try { history[push ? 'pushState' : 'replaceState']({ bulk: 1 }, '', href); } catch (_) {}
      }
      if (cur.get('embed') === '1' && parent !== window) try { parent.postMessage({ type: 'clia-bulk-url', q: q ? '?' + q : '' }, '*'); } catch (_) {}
      if (!isShare()) shareIcon(next.step === 'review');
      actIcon(true);   // Activity — 작업이 있으면 어느 단계든 (2026-12-10)   // 공유 아이콘은 Review 단계에서만 (머리 오른쪽)
    },
  };
  window.BulkNav = BulkNav;

  // ── 상태 ──
  const stateOf = (u) => { const k = K(); return k.running() && !k.settled(u) ? 'wait' : k.isRemoved(u) ? 'removed' : k.isChg(u) ? 'changes' : k.isOk(u) ? 'approved' : k.empty(u) ? 'none' : 'pending'; };
  // 통합 업로드 (2026-12-23, bulk-group.js): 마켓플레이스마다의 행이 한 제품에
  const grp = () => K().group(), UU = () => window.BulkUni, UT = () => UU().tx(K().ctx().core.L);
  const chgRows = (u) => (grp() ? u.filter((x) => x.check === 'changes') : u);
  const shopeeOf = (u) => u.find((x) => x.channel === 'shopee') || u[0];
  const tagged = (u, tag) => (tag === 'diff' ? u.some((x) => x.diff) : tag === 'old' ? !aiBad(u) && u.some(oldRow) : u.some(cutOf));
  const fixedU = (u) => chgRows(u).length > 0 && chgRows(u).every((x) => x.check === 'changes' && x.change && x.change.fixedAt);   // Fix 에서 고쳐 다시 준비됨 — 다시 보고 승인
  // 꼭 확인할 이유 (2026-12-24 장혁님): 마켓플레이스 한 곳의 행들 → [{ s: 칸에 쓰는 말, l: 마우스를 올리면 }]. 정한 것(승인 · 빼기 · 고치는 중)에는 없다.
  //   lg.com 내용이 오래됨(old)은 빨간 경고가 아니라 회색 글 + 따로 거르기 · 서버가 lg.com 이미지를 못 받은 것(sys)도 아니다 (2026-12-07)
  const chOf = (x) => x.channel || (K().ctx().job || {}).channel || 'shopee';
  const open1 = (x) => !x.check || (x.check === 'changes' && !!(x.change && x.change.fixedAt));
  const shortW = (r) => ({ sumv: UT().sumS, hid: UT().hidS }[r.k]);   // 칸에 다 들어가지 않는 긴 말은 짧게 (전부는 title)
  const cutOf = (x) => (x.ai || []).find((a) => a.k === 'n12' && a.all > a.used) || (x.cut && x.allImages > x.images ? { used: x.images, all: x.allImages } : null);
  function reasons(a) {
    const k = K(), m = new Map();
    for (const x of a) {
      if (!open1(x) || k.busy([x]) || k.empty([x])) continue;
      const nm = UU().NAME[chOf(x)] || chOf(x), cut = cutOf(x);
      for (const r of k.aiRows([x])) if (!r.ok && !r.sys && r.k !== 'old' && !(r.k === 'n12' && cut)) m.set(shortW(r) || k.why(r), k.why(r));
      if (cut) m.set(UT().guide(nm), UT().firstN(nm, cut.used));
      if (x.diff) m.set(UT().differs, UT().differs);
    }
    return [...m].map(([s, l]) => ({ s, l }));
  }
  const aiBad = (u) => reasons(u).length > 0;
  const oldRow = (x) => open1(x) && !K().busy([x]) && !K().empty([x]) && K().aiRows([x]).find((r) => r.k === 'old' && !r.ok);
  // 마켓플레이스 묶음 (2026-12-24): 'shopee.lazada' 둘 다 · 'shopee' 거기만 · 'lazada' 거기만 (TikTok Shop 까지 셋이면 묶음도 늘어난다)
  // 받기를 막는 제품 (승인도 빼기도 안 됨 · 수정 요청 포함) — ch: 그 마켓플레이스의 행만 (받기 메뉴의 남은 수와 같은 기준)
  const chRows = (u, ch) => (ch ? u.filter((x) => x.channel === ch) : u);
  const leftCh = (f) => (f.match(/^left-(shopee|lazada|tiktok)/) || [])[1] || '';
  const buOfDl = (u) => (['MS', 'IT', 'HS', 'ES'].includes(u[0].dv) ? u[0].dv : '');   // 받기 메뉴의 BU — 모르면 '' (서버 buState 와 같다)
  const undecided = (u, ch) => { const a = chRows(u, ch); return a.length > 0 && ['pending', 'wait', 'changes'].includes(stateOf(a)); };
  const comboOf = (u) => UU().ALLCH.filter((c) => u.some((x) => x.channel === c)).join('.');
  const combosIn = (units) => [...new Set(units.map(comboOf))].sort((a, b) => b.split('.').length - a.split('.').length || UU().ALLCH.indexOf(a.split('.')[0]) - UU().ALLCH.indexOf(b.split('.')[0]) || a.localeCompare(b));
  const comboL = (c, job) => { const a = c.split('.'); return a.length === 1 ? UT().onlyIn(UU().NAME[c]) : a.length === job.channels.length ? UT().inAll(a.length) : UU().names(a); };
  const mksOf = (v, units) => { const all = combosIn(units), s = new Set(String(v || '').split(',').filter((x) => all.includes(x))); return s.size && s.size < all.length ? s : null; };
  // Shopee SG 글 확인 필요 (2026-12-22, sg-draft.js): 아직 승인 전이고 직접 쓸 항목 · lg.com 과 다른 숫자가 있는 제품
  const isSG = () => { const C = K().ctx(); return !!C && !!C.job && (C.job.channel === 'shopee' || !!(C.job.group && C.job.parts.shopee)) && String(C.job.country || '').toLowerCase() === 'sg'; };
  //   전체 선택에서 뺀다 — 글을 못 읽어 모르는 제품도 (모르는 채로 한꺼번에 승인되지 않게). 하나씩은 고를 수 있다
  const textHold = (u) => isSG() && ['pending', 'changes'].includes(stateOf(u)) && (!grp() || shopeeOf(u).channel === 'shopee') && (!K().txOf(shopeeOf(u)) || !!K().noteN(shopeeOf(u)));
  const canApprove = (u) => { const k = K(); if (grp()) return !k.busy(u) && k.rowsFor(u, 'ok').length > 0; return !k.busy(u) && !k.isRemoved(u) && !k.isOk(u) && !k.empty(u) && u.every((x) => x.status === 'ok' && !(x.ai || []).some((a) => !a.ok && a.blocked)); };
  const canChange = (u) => { const k = K(); return !k.busy(u) && !k.isRemoved(u) && !k.empty(u); };
  const canRemove = (u) => { const k = K(); return !k.isRemoved(u) && !k.empty(u); };
  // 되돌리기 (2026-12-10 장혁님): 승인 · 수정 요청 · 빼기로 정한 것 → 다시 Pending (서버 action 'undo', 승인자만)
  const canUndo = (u) => { const k = K(); return !k.busy(u) && ((grp() && u.some((x) => x.check)) || k.isOk(u) || k.isChg(u) || k.isRemoved(u)); };
  // 역할 (2026-12-10 장혁님): 계정 기능이 켜진 서버에서 로그인한 계정의 권한 (/api/v1/auth/me 의 caps). 계정이 없으면(계정 기능이 꺼진 서버) 예전 화면 그대로 — can() 은 늘 참.
  //   못 하는 버튼은 안 보인다 (bulk.js body.no-* · 아래 can). 서버 규칙은 auth/roles.js — 작업 화면 · 공유 링크 같다.
  //   내 할 일 (위 줄 오른쪽 숫자 하나 — 누르면 그 제품만): 승인자(review.approve) = 승인을 기다리는 제품 (대기 + 고쳐서 다시 온 것),
  //     제작자(build 만) = 고쳐야 할 수정 요청 (고쳐서 다시 리뷰로 넘어가면 빠진다). 그 밖(뷰어 · 계정 없음)은 예전의 남은 수
  const capsOf = () => { if (!meDone) return []; const a = acct(); return a ? a.caps || [] : null; };   // 아직 모르는 동안은 권한이 필요한 것을 그리지 않는다 (깜빡 보였다 사라지지 않게)
  const can = (cap) => { const c = capsOf(); return !c || c.includes(cap); };
  const todoRole = () => { const c = capsOf(); return !c ? '' : c.includes('review.approve') ? 'approve' : c.includes('build') ? 'fix' : ''; };
  const isTodo = (u, r) => { const s = stateOf(u); return r === 'approve' ? s === 'pending' || (s === 'changes' && fixedU(u)) : r === 'fix' ? s === 'changes' && !fixedU(u) : false; };
  // 수정(Fix)을 열 작업 id: 작업 화면은 제작 권한이 있을 때, 공유 링크는 서버가 준 것 (제작 권한 + 담당 법인일 때만 — bulk-share.js fixJob). 없으면 Fix 버튼이 없다
  const fixJob = () => { const C = K().ctx(); return !C || !C.job ? '' : C.share ? C.job.fixJob || '' : can('build') ? C.job.id || '' : ''; };
  // 빌더 Fix 모드 (?fix=<job>&row=<n>) — 벌크 화면의 빌더 틀(bulk.js)에. 닫으면 목록을 다시 받아 고친 것을 맨 위로
  function openFix(core, row) {
    const C = K().ctx(), job = fixJob(); if (!job) return;
    const it = C.job.group && (C.job.items || []).find((x) => x.row === row), ch = (it && it.channel) || C.job.channel || 'shopee';   // 통합: 고칠 행의 마켓플레이스 (빌더가 저장 · 이미지 수 규칙을 이것으로 정한다)
    const src = `/shopee-lazada-pdp/index.html?fix=${encodeURIComponent(job)}&row=${row}&channel=${encodeURIComponent(ch)}&lang=${encodeURIComponent(core.L)}&from=bulk`;
    try { sessionStorage.setItem('clia-fix-back', location.pathname + location.search); } catch (_) {}   // 빌더가 탭 전체로 열렸을 때 Back to review 가 돌아올 곳
    if (window.BulkEditor) window.BulkEditor.open(src); else location.href = src;
  }
  // 제품 분류 고르기 (2026-12-24 장혁: LG.com 제품 계층, shared/clia-tax.js): 고른 것은 늘 맨 아래 줄의 열쇠로 들고 있는다.
  //   주소 ?bu=ms,hs (본부 전부) · ?grp=hs.appliance.washer-dryer (그 줄 전부) · 없으면 전체. 이 작업에 없는 열쇠는 무시하고, 남는 것이 없으면 전체.
  //   예전 주소(?bu=it · ?grp=washer · hs-other)도 그대로 열린다
  const TAX = window.CliaTax;
  const pathOf = (u) => u[0].path || TAX.fallback(u[0].dv, u[0].grp);
  const gidOf = (u) => TAX.leafId(pathOf(u));
  const oldGid = (u) => { const { dv, grp } = u[0]; return !grp || grp === 'Other' ? `${String(dv || 'x').toLowerCase()}-other` : grp.toLowerCase(); };
  const splitQ = (v) => new Set(String(v || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean));
  function selOf(st, units) {
    const bus = splitQ(st.bu), gs = splitQ(st.grp);
    if (!bus.size && !gs.size) return null;
    const ids = [...bus, ...gs];
    const sel = new Set(units.filter((u) => { const id = gidOf(u); return ids.some((x) => TAX.under(id, x)) || bus.has(String(u[0].dv || '').toLowerCase()) || gs.has(oldGid(u)); }).map(gidOf));
    return sel.size ? sel : null;
  }
  const filterOf = () => { const st = BulkNav.read(); return { f: ['pending', 'approved', 'changes', 'fixed', 'removed', 'todo'].includes(st.f) || /^left(-(shopee|lazada|tiktok))?(-nobu)?$/.test(st.f || '') ? st.f : 'all', ai: st.ai === '1', sel: selOf(st, K().ctx().units), q: st.q || '', mk: grp() ? mksOf(st.mk, K().ctx().units) : null, tag: ['diff', 'cut', 'old'].includes(st.tag) ? st.tag : '' }; };
  // 체크리스트 (review-checklist.js): Review complete 에서 한 번 (2026-12-08 장혁 — 제품별 체크 · 체크 기록 없음 표시는 없앴다)
  const CLX = () => window.ReviewChecklist;
  const ctx = (L) => (CLX() ? CLX().tx(L) : {});
  function matches(u, F) {
    const k = K();
    if (F.mk && !F.mk.has(comboOf(u))) return false;
    if (F.tag && !tagged(u, F.tag)) return false;
    if (F.f.startsWith('left') ? !(undecided(u, leftCh(F.f)) && (!F.f.endsWith('-nobu') || !buOfDl(u))) : F.f === 'todo' ? !isTodo(u, todoRole()) : F.f === 'fixed' ? !(stateOf(u) === 'changes' && fixedU(u)) : F.f !== 'all' && stateOf(u) !== F.f) return false;
    if (F.ai && !aiBad(u)) return false;
    if (F.sel && !F.sel.has(gidOf(u))) return false;
    if (F.q) {
      const q = F.q.toLowerCase(), it = u[0];
      if (![it.model, it.title, it.slug, it.url, ...u.map((x) => String(x.srcRow || x.row))].some((v) => String(v || '').toLowerCase().includes(q))) return false;
    }
    return true;
  }
  /** 지금 필터로 보이는 제품들 (하나씩 보기 목록 · 주소로 다시 열 때) */
  const visible = () => { const F = filterOf(); return K().ctx().units.filter((u) => matches(u, F)); };

  // ── 작은 것들: 알림 줄 · 대화 상자 ──
  let toastT = 0;
  function toast(core, text, undo) {
    let el = document.getElementById('rvToast');
    if (!el) { el = document.createElement('div'); el.id = 'rvToast'; el.className = 'rv-toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    clearTimeout(toastT);
    el.innerHTML = `<span>${core.esc(text)}</span>${undo ? `<button type="button">${core.esc(tr(core.L).undo)}</button>` : ''}`;
    el.hidden = false;
    if (undo) el.querySelector('button').onclick = () => { el.hidden = true; undo(); };
    if (!reduced()) el.animate([{ opacity: 0, transform: 'translate(-50%,-6px)' }, { opacity: 1, transform: 'translate(-50%,0)' }], { duration: 200, easing: 'cubic-bezier(.16,1,.3,1)' });
    toastT = setTimeout(() => { el.hidden = true; }, undo ? 6000 : 3500);
  }
  // 대화 상자 (기존 .modal 모양): body 는 HTML, buttons [{ label, pri, value }] → 누른 값 (Esc · 바깥 = null)
  function dialog(core, { title, body = '', buttons, init, valueOf }) {
    return new Promise((done) => {
      const m = document.createElement('div');
      m.className = 'modal rv-modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-labelledby', 'rvDlgT');
      m.innerHTML = `<div class="mbox rgbox rv-box"><b class="rgt" id="rvDlgT">${core.esc(title)}</b>${body}<div class="xpb">${buttons.map((b, i) =>
        `<button class="clia-btn${b.pri ? ' primary' : ''}" type="button" data-i="${i}">${core.esc(b.label)}</button>`).join('')}</div></div>`;
      document.body.appendChild(m);
      const prev = document.activeElement;
      const close = (v) => { document.removeEventListener('keydown', key, true); m.remove(); if (prev && prev.focus) prev.focus({ preventScroll: true }); done(v); };
      const key = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(null); } else ev.stopPropagation(); };
      document.addEventListener('keydown', key, true);
      m.addEventListener('click', (ev) => { if (ev.target === m) close(null); });
      m.querySelectorAll('.xpb button').forEach((b) => { b.onclick = () => { const x = buttons[+b.dataset.i]; close(x.value === undefined ? true : x.value === 'form' ? valueOf(m) : x.value); }; });
      if (init) init(m, close);
      const f = m.querySelector('input, textarea') || m.querySelector('.clia-btn.primary'); if (f) f.focus();
    });
  }

  // ── 검토자 이름 (공유 링크): 한 번 묻고 이 브라우저에 ──
  const NAME_KEY = 'clia-review-name';
  // 로그인한 사람 = 리뷰어 (2026-12-10): 계정 이름 · 소속을 쓰고 이름 칸은 묻지 않는다 (서버도 계정으로 기록 — auth/guard.js actorOf)
  let ME = null, meDone = false;
  const acct = () => (ME && ME.user && ME.user.status === 'active' && !ME.user.mustChange ? ME.user : null);
  const meP = () => (window.CliaGate ? window.CliaGate.me() : fetch('/api/v1/auth/me', { credentials: 'same-origin' }).then((r) => r.json())).then((d) => { ME = d; meDone = true; return d; }, () => { ME = null; meDone = true; return null; });
  const meReady = meP();   // 작업 화면 · 공유 링크 둘 다 (역할에 따라 그리는 것이 있다 — 아래 can). 끝나면 목록을 다시 그린다 (list)
  const name = () => { const a = acct(); if (a) return a.name || a.email; try { return localStorage.getItem(NAME_KEY) || ''; } catch (_) { return ''; } };
  const nameOrg = (n, o) => [n, o].filter(Boolean).join(' · ');
  async function askName(core, force) {
    if (acct()) return name();
    if (!force && name()) return name();
    const T = tr(core.L);
    const v = await dialog(core, { title: T.nameT, body: `<input class="ck-mailin rv-in" id="rvName" type="text" autocomplete="name" maxlength="80" aria-labelledby="rvDlgT" value="${core.esc(name())}">`,
      buttons: [{ label: T.nameGo, pri: true, value: 'form' }],
      init: (m) => {
        const inp = m.querySelector('#rvName'), go = m.querySelector('.clia-btn.primary');
        const upd = () => { go.disabled = !inp.value.trim(); }; inp.oninput = upd; upd();
        inp.onkeydown = (ev) => { if (ev.key === 'Enter' && inp.value.trim()) { ev.preventDefault(); go.click(); } };
      },
      valueOf: (m) => m.querySelector('#rvName').value.trim() });
    if (v) { try { localStorage.setItem(NAME_KEY, v.slice(0, 80)); } catch (_) {} paintName(core); }
    return v || name();
  }
  function paintName(core) {
    const hd = document.querySelector('.hd'); if (!hd || !isShare()) return;
    let b = document.getElementById('rvWho');
    if (!b) { b = document.createElement('button'); b.id = 'rvWho'; b.type = 'button'; b.className = 'rv-who'; hd.querySelector('.sp').after(b); b.onclick = () => { if (!acct()) askName(core, true); }; }
    const a = acct(); b.disabled = !!a;   // 계정이면 바꿀 수 없다 (이름 · 소속은 계정에서)
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg><span>${core.esc(a ? nameOrg(name(), a.orgLabel) : name())}</span>`;
    b.hidden = !name();
  }

  // ── Activity (2026-12-10 장혁님): 기록은 머리 오른쪽 버튼 하나 — 누르면 아래 작은 팝오버에 작업 전체 기록 (새것부터).
  //   이름 · 소속 · 한 일 · 대상 제품 · 시각. 길면 팝오버 안에서만 스크롤 · 바깥 클릭 · Esc 로 닫힘. 소유자 화면 · 공유 링크 화면 같은 버튼.
  //   한 번에 여러 제품에 한 일(승인 · 수정 요청 · 빼기 · 다시 준비 …)은 한 줄로 묶고 ▸ 로 제품 목록을 펼친다 (서버 기록은 제품마다 그대로)
  const ACT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>';
  const actCtx = () => { const C = window.BulkCheck && K().ctx(); return C && C.job && (C.share || C.job.id) ? C : null; };
  function actIcon(on) {
    let b = document.getElementById('rvActB');
    const C = on && actCtx(), hd = document.querySelector('.hd');
    if (!C || !hd) { if (b) b.hidden = true; closeAct(); return; }
    const T = tr(C.core.L);
    if (!b) {
      b = document.createElement('button'); b.id = 'rvActB'; b.type = 'button'; b.className = 'x rv-shi'; b.innerHTML = ACT_SVG;
      b.setAttribute('aria-haspopup', 'dialog'); b.setAttribute('aria-expanded', 'false');
      const at = document.getElementById('rvShare') || document.getElementById('bkMin') || document.getElementById('close') || document.getElementById('rvWho');
      if (at) at.before(b); else hd.appendChild(b);
      b.onclick = () => (document.getElementById('rvActP') ? closeAct() : openAct());
    }
    b.setAttribute('aria-label', T.actT); b.title = T.actT; b.hidden = false;
  }
  function closeAct() {
    const p = document.getElementById('rvActP'); if (!p) return;
    p.remove(); document.removeEventListener('pointerdown', actOut, true); document.removeEventListener('keydown', actKey, true);
    const b = document.getElementById('rvActB'); if (b) b.setAttribute('aria-expanded', 'false');
  }
  const actOut = (ev) => { if (!ev.target.closest('#rvActP, #rvActB')) closeAct(); };
  const actKey = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); closeAct(); const b = document.getElementById('rvActB'); if (b) b.focus(); } };
  /** 새것부터 온 기록 → 묶음: 같은 사람 · 같은 일이 끊김 없이 이어진 제품 기록은 한 줄 (사이에 다른 사람 · 다른 일이 없으면 시간 간격과 상관없이 — 2026-12-10).
   *  시각은 그 일을 끝낸 시각 하나 (묶음의 마지막 기록 = 새것부터라 첫 기록의 at) · 펼친 제품 목록에는 시각 없음 */
  const note = (x) => (x.action === 'edit' && x.comment) || '';   // 무엇을 고쳤나 (2026-12-30) — 「Added from LG.com: …」 · 「Shopee images: …」
  function groupActs(evs) {
    const out = [];
    for (const x of evs) {
      const g = out[out.length - 1];
      if (g && x.model && g.model && g.action === x.action && g.by === x.by && (g.org || '') === (x.org || '')) { g.models.push(x.model); g.notes.push(note(x)); g.last = x.at; continue; }
      out.push({ ...x, models: x.model ? [x.model] : [], notes: x.model ? [note(x)] : [], last: x.at });
    }
    return out;
  }
  async function openAct() {
    const C = actCtx(), b = document.getElementById('rvActB'); if (!C || !b) return;
    closePop();
    const core = C.core, T = tr(core.L), e = core.esc;
    const p = document.createElement('div'); p.id = 'rvActP'; p.className = 'rv-pop'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', T.actT);
    p.innerHTML = `<b class="rv-ht">${e(T.actT)}</b><ol class="rv-act" id="rvActL"></ol>`;
    document.body.appendChild(p);
    document.addEventListener('pointerdown', actOut, true); document.addEventListener('keydown', actKey, true);
    b.setAttribute('aria-expanded', 'true');
    const r = b.getBoundingClientRect(), rtl = document.documentElement.dir === 'rtl';
    Object.assign(p.style, { top: Math.round(r.bottom + 8) + 'px', left: rtl ? Math.max(16, Math.round(r.left)) + 'px' : '', right: rtl ? '' : Math.max(16, Math.round(innerWidth - r.right)) + 'px' });
    const url = C.share ? `${C.api}/events?limit=500` : `/api/v1/review-events?job=${encodeURIComponent(C.job.id)}&limit=500`;
    let evs = []; try { evs = (await core.api(url)).events || []; } catch (_) {}
    const fmt = new Intl.DateTimeFormat(core.L, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const l = p.querySelector('#rvActL'); if (!l) return;
    l.innerHTML = evs.length ? groupActs(evs).map((x, i) => {
      const many = x.models.length > 1, what = x.action === 'final_check' && x.bu ? ctx(core.L).checked(`${x.bu} · ${T.nProd(x.n || 0)}`)
        : x.action === 'download' && (x.bu || x.n || x.unchecked) ? `${[T.acts.download, x.bu].filter(Boolean).join(' ')}${x.bu || x.n ? ' · ' + T.nProd(x.n || 0) : ''}${x.left ? ' · ' + T.leftN(x.left) : ''}${x.unchecked ? ' · ' + T.dlCkT : ''}` : T.acts[x.action] || x.action;   // BU 별 받기: 「Downloaded HS · 3 products」
      return `<li><span>${many ? `<button class="rv-ag" type="button" aria-expanded="false" aria-controls="rvAg${i}" aria-label="${e(what)}">▸</button>` : ''}<span class="rv-ha rv-a-${e(x.action)}">${e(what)}</span>
        <span class="rv-hm">${e(many ? T.nProd(x.models.length) : x.models[0] || '')}</span></span>
        ${!many && x.notes[0] ? `<span class="rv-hm rv-hn" dir="auto">${e(x.notes[0])}</span>` : ''}
        <span class="rv-hm">${e([x.by || '—', x.org, fmt.format(new Date(x.at))].filter(Boolean).join(' · '))}</span>
        ${many ? `<ul class="rv-agl" id="rvAg${i}" hidden>${x.models.map((m, k) => `<li>${e(m)}${x.notes[k] ? `<span class="rv-hm rv-hn" dir="auto">${e(x.notes[k])}</span>` : ''}</li>`).join('')}</ul>` : ''}</li>`;
    }).join('') : '<li class="rv-hm">—</li>';
    l.onclick = (ev) => {
      const g = ev.target.closest('.rv-ag'); if (!g) return;
      const open = g.getAttribute('aria-expanded') !== 'true', u = document.getElementById(g.getAttribute('aria-controls'));
      g.setAttribute('aria-expanded', String(open)); g.textContent = open ? '▾' : '▸'; if (u) u.hidden = !open;
    };
  }

  // ── 수정 요청 대화 상자: 사유(없어도 됨) + (하나씩 보기면) 지금 보는 PDP 위치 ──
  async function askChanges(core, { n = 1, pos = null, prev = '' } = {}) {
    const T = tr(core.L), e = core.esc;
    if (isShare() && !(await askName(core))) return null;
    const posRow = pos && pos.slice ? `<label class="ck-tog rv-pos"><input type="checkbox" id="rvPos" checked><span>${e(T.posL(pos.slice, pos.of))}</span></label>` : '';
    return dialog(core, { title: n > 1 ? `${T.chgT} · ${T.chgN(n)}` : T.chgT,
      body: `<label class="rv-lb" for="rvWhy">${e(T.reason)}</label><textarea class="rv-ta" id="rvWhy" rows="4" maxlength="2000">${e(prev)}</textarea>${posRow}`,
      buttons: [{ label: T.cancel, value: null }, { label: T.send, pri: true, value: 'form' }],
      valueOf: (m) => ({ comment: m.querySelector('#rvWhy').value.trim(), pos: pos && m.querySelector('#rvPos') && m.querySelector('#rvPos').checked ? pos : null }) });
  }

  // ── 받기 전: 수정 요청이 남았으면 막음 (2026-12-09 — 승인이 다 끝나야 받기. 「승인된 것만 받기」 링크도 없앴다) ──
  //   ch: 통합 업로드에서 받는 마켓플레이스 — 규칙은 그 파일의 것
  async function guardDownload(core, ch) {
    const C = K().ctx(), ck = (ch ? C.job.parts[ch].check : C.job && C.job.check) || {}, n = ck.changes || 0, T = tr(core.L);
    if (C.chgOk) { C.chgOk = false; return true; }
    if (n) {
      const block = ck.changesGate === 'block';
      const ok = await dialog(core, { title: T.dlT(n), body: `<p class="rgb">${core.esc(block ? T.dlBlock : T.dlB)}</p>`,
        buttons: block ? [{ label: T.okB, pri: true, value: false }] : [{ label: T.cancel, value: false }, { label: T.dlGo, pri: true, value: true }] });
      if (ok !== true) return false;
    }
    const C2 = K().ctx();
    if (C2.finalOk && !ch) return true;
    // BU 별 (2026-12-10): 아직 확인하지 않은 BU 마다 하나씩 — 예전에 작업 전체로 확인한 작업은 그대로 통과
    const ck2 = (ch ? C2.job.parts[ch].check : C2.job && C2.job.check) || {}, has = ch && ck2.dl ? new Set(ck2.dl.bus.map((x) => x.bu)) : null, chks = () => ((ch ? K().ctx().job.parts[ch].check : K().ctx().job.check) || {}).buChecks || {};
    if (ck2.buChecks && !ck2.finalCheck) {
      for (const [bu, us] of buGroups()) {
        if (chks()[bu] || (has && !has.has(bu))) continue;
        if (!can('review.approve') || !(await finalChecklist(core, bu, us.length))) return false;
      }
      if (!ch) C2.finalOk = true; return true;
    }
    if (!ck2.finalCheck && !can('review.approve')) return false;
    const ok = await finalChecklist(core);
    if (ok && !ch) C2.finalOk = true;
    return ok;
  }
  // BU 별 체크리스트 (2026-12-10 장혁 — BU 마다 승인자가 다르다): 한 BU 의 제품이 모두 끝나면(승인 · 빼기) 그 BU 체크리스트를 한 번.
  //   확인한 BU 는 다시 안 뜬다 (서버 j.buChecks). 닫으면 이 화면에서는 다시 묻지 않고, 받기 전에 다시 묻는다
  const buOf = (u) => u[0].dv || 'Other';
  function buGroups() {
    const m = new Map(); for (const u of K().ctx().units || []) { if (stateOf(u) === 'none') continue; const b = buOf(u); if (!m.has(b)) m.set(b, []); m.get(b).push(u); }   // 정할 것이 없는 제품(내용 없음 · 시스템 보류)은 BU 체크리스트의 제품이 아니다 (서버 buUnits 와 같은 기준)
    const ord = (K().GORDER || []).map((x) => x[0]);
    return [...m.entries()].sort((a, b) => (ord.indexOf(a[0]) + 1 || 99) - (ord.indexOf(b[0]) + 1 || 99));
  }
  // 체크리스트를 남기는 것은 승인 권한 (서버 final-check = review.approve, 2026-12-10): 승인자에게만 묻는다 — 결정한 뒤, 그리고 목록을 열 때 한 번
  //   (닫고 나간 승인자가 다시 열면 다시 묻는다 — 그전에는 다시 묻지 않아, 받는 사람(제작자)이 저장 못 하는 체크리스트 앞에서 막혔다).
  //   승인 권한이 없는 계정에는 묻지 않는다: 받기 메뉴에서 아직 확인 안 된 BU 는 꺼져 있다 (openDl)
  const ckOpenBus = () => { const C = window.BulkCheck && K().ctx(), k = K(), ck = (C && C.job && C.job.check) || {};
    return !CLX() || !ck.buChecks || ck.finalCheck ? [] : buGroups().filter(([bu, us]) => !ck.buChecks[bu] && us.every((u) => k.isOk(u) || k.isRemoved(u))); };
  const ckOpen = () => ckOpenBus().length > 0;
  let buBusy = false;
  async function buCheck(core, touched) {
    const C = K().ctx(); if (!C || !C.job || !can('review.approve') || buBusy) return;
    C.buAsked = C.buAsked || new Set();
    const want = touched ? new Set(touched.map((it) => it.dv || 'Other')) : null;
    buBusy = true;
    try {
      for (const [bu, us] of ckOpenBus()) {
        if ((want && !want.has(bu)) || C.buAsked.has(bu)) continue;
        C.buAsked.add(bu);
        await finalChecklist(core, bu, us.length);
      }
    } finally { buBusy = false; }
  }
  // Review complete 체크리스트 (2026-12-08 장혁: 체크는 한 번만 — 리뷰를 끝내고 다음으로 갈 때): 네 항목을 모두 체크해야 [받기].
  //   서버에 작업 기록으로 남긴다 (POST …/final-check) — 남기지 못하면 이 창에 한 줄 (받기는 멈춤)
  async function finalChecklist(core, bu, n) {
    const L = CLX(); if (!L) return true;
    const C2 = K().ctx(), X = ctx(core.L), e = core.esc;
    if (C2.share && !(await askName(core))) return false;
    return dialog(core, { title: bu ? `${bu} · ${tr(core.L).nProd(n)}` : X.title,
      body: `<ul class="dk-ckls rv-ckls">${L.ITEMS.map((id) => `<li><label class="dk-cki"><span class="clia-check"><input type="checkbox" data-ck="${id}"><span class="cb"></span></span><span><b>${e(X[id][0])}</b> ${e(X[id][1])}</span></label></li>`).join('')}</ul><p class="dk-ckw clia-err" id="rvCkw" role="alert" hidden></p><p class="dk-ckw rv-ckerr" id="rvCkErr" role="status" hidden></p>`,
      buttons: [{ label: X.cancel, value: false }, { label: bu ? tr(core.L).okB : X.sumGo, pri: true, value: 'form' }],   // BU 확인은 받기가 아니라 확인 (기존 키 okB)
      init: (m, close) => {
        const go = m.querySelector('.clia-btn.primary'), w = m.querySelector('#rvCkw'), er = m.querySelector('#rvCkErr');
        const val = () => Object.fromEntries([...m.querySelectorAll('input[data-ck]')].map((x) => [x.dataset.ck, x.checked]));
        const upd = () => { const miss = L.missing(val()); go.classList.toggle('dk-need', !!miss.length); m.querySelectorAll('li').forEach((li) => { const id = li.querySelector('input').dataset.ck; li.classList.toggle('dk-ckm', !w.hidden && miss.includes(id)); }); if (!w.hidden) { w.textContent = X.left(miss.map((x) => X[x][0]).join(' · ')); w.hidden = !miss.length; } };
        m.querySelectorAll('input[data-ck]').forEach((x) => { x.onchange = upd; });
        go.setAttribute('aria-describedby', 'rvCkw');
        go.onclick = async () => {
          const v = val(), miss = L.missing(v);
          if (miss.length) { w.hidden = false; upd(); const f = m.querySelector(`input[data-ck="${miss[0]}"]`); if (f) f.focus(); return; }
          go.disabled = true; er.hidden = true;
          try {
            const r = await core.api(`${C2.api}/final-check`, { checklist: L.clean(v), by: name() || undefined, ...(bu ? { bu } : {}) });
            if (r && r.check) C2.job.check = r.check;
            if (r && r.parts) C2.job.parts = r.parts;
            close(true);
          } catch (_) { go.disabled = false; er.textContent = X.saveErr; er.hidden = false; }
        };
        upd();
        const f = m.querySelector('input[data-ck]'); if (f) setTimeout(() => f.focus(), 0);
      } });
  }

  // ── 받기 메뉴 (BU 별 받기, 2026-12-10 장혁님 요청 — BU 마다 승인자 · 제작자가 다르다) ──
  //   받기 버튼 하나 → All · 이 작업에 있는 BU. 한 BU 의 제품이 모두 끝나면(승인 · 빼기) 그 BU 만 받는다 — 아직이면 그 BU 체크리스트를 먼저 묻는다.
  //   줄마다 숫자만 (장혁님 12-10): 승인된 수 / 뺀 것을 뺀 전체, 남은 것이 있으면 · 남은 수 — 「HS 3/9 · 6 left」, 끝난 BU 는 「5/5」. 남은 수 = 승인도 빼기도 안 된 제품 (수정 요청 포함).
  //   승인이 남은 파일도 받는다 (2026-12-29 장혁님): 남은 제품을 보여 주고 고르게 한다 — 승인하고 모두 받기 · 승인된 것만 받기(confirm=1). 승인된 것도 승인할 권한도 없을 때만 흐리게.
  //   숫자 · 남은 것은 서버가 준다 (job.check.dl · dlLock) — 확인 없이 부르면 서버는 409.
  //   파일에는 받는 시점에 끝난 BU 가 모두 채워진다 (bulk-jobs.js deliverBu) — 파일 이름 · Activity 는 고른 BU.
  //   작업 화면(Review 윗줄 · Download 단계)과 공유 링크 화면이 같은 메뉴 (공유 링크는 엑셀을 받을 수 있는 계정일 때만 — job.dl).
  //   모양은 공용 .ddpop · .opt (clia-ui.css), 자리는 Activity 팝오버처럼 버튼 아래에 화면이 잡는다
  const dlState = () => { const C = window.BulkCheck && K().ctx(), d = C && C.job && C.job.check && C.job.check.dl; return d && (d.bus.length || !C.job.file) && (C.share ? C.job.dl : can('bulk.download')) ? d : null; };
  const dlButton = (core, pri) => (dlState() ? `<button class="dk-act${pri ? ' pri' : ''}" id="ckDl" type="button" aria-haspopup="menu" aria-expanded="false">${core.esc(K().ctx().T.dl)}</button>` : '');
  /** 승인이 남은 파일마다 하나: { ch, bu, n 남은 수, chg 고칠 수정 요청, apr 승인할 것 } */
  function dlLocked() {
    const C = K().ctx(), one = (x, ch) => {
      const bus = x.bus.filter((y) => y.left).map((y) => [y.bu, y.left]), more = x.left - bus.reduce((a, y) => a + y[1], 0);
      return [...bus, ...(more > 0 ? [['', more]] : [])].map(([bu, n]) => {
        const mine = C.units.filter((u) => buOfDl(u) === bu && undecided(u, ch)), chg = mine.map((u) => chRows(u, ch)).filter((a) => stateOf(a) === 'changes' && !fixedU(a)).length;
        return { ch: ch || '', bu, n, off: !mine.length, chg: Math.min(chg, n), apr: Math.max(0, n - chg) };
      }); };
    return C.job.group ? C.job.channels.flatMap((c) => { const x = ((C.job.parts[c] || {}).check || {}).dl; return x ? one(x, c) : []; }) : dlState() ? one(dlState()) : [];
  }
  /** 아직 승인 안 된 제품만 Review 목록에 */
  function showLeft(core, ch, bu) {
    const st = { f: 'left' + (ch ? '-' + ch : '') + (bu ? '' : '-nobu'), bu: bu ? bu.toLowerCase() : null, grp: null, mk: null, ai: null, tag: null, q: null };
    if (L && L.alive && L.show) return L.show(st);
    BulkNav.patch({ step: 'review', view: null, row: null, ...st }, true); list(core);
  }
  function closeDl(focus) {
    const p = document.getElementById('rvDlP'); if (!p) return;
    p.remove(); document.removeEventListener('pointerdown', dlOut, true); document.removeEventListener('keydown', dlKey, true); removeEventListener('resize', closeDl); removeEventListener('popstate', closeDl);
    const b = document.getElementById('ckDl'); if (b) { b.setAttribute('aria-expanded', 'false'); if (focus === true) b.focus(); }
  }
  const dlOut = (ev) => { if (!ev.target.closest('#rvDlP, #ckDl')) closeDl(); };
  const dlKey = (ev) => { if (ev.key === 'Escape' && !document.querySelector('.rv-modal')) { ev.stopPropagation(); closeDl(true); } };
  async function openDl(b) {
    const k = K(), core = k.ctx().core, T = tr(core.L), e = core.esc;
    closeAct(); closePop();
    b.setAttribute('aria-expanded', 'true');
    await k.refresh(core);   // 다른 사람이 방금 끝낸 BU 도 보이게
    const C = k.ctx(), d = dlState();
    if (!d || !b.isConnected || b.getAttribute('aria-expanded') !== 'true') { b.setAttribute('aria-expanded', 'false'); return; }
    // 체크리스트 확인 전인 줄: 승인 권한이 있으면 누를 때 체크리스트를, 없으면 안내를 보여 주고 확인만 받는다
    const ap = can('review.approve'), ckT = ctx(core.L).title, ckAll = ap || !ckOpen();
    const opt = (bu, label, on, x, ck, ch) => `<button class="opt" type="button" role="menuitem"${ch ? ` data-ch="${ch}"` : ''} data-bu="${e(bu)}"${x.ok || (on && ck) || (ap && x.left) ? '' : ' disabled'}${on && !ck ? ` title="${e(ckT)}"` : ''}>${e(label)}<span class="n">${e(`${x.ok}/${x.ok + x.left}${x.left ? ' · ' + T.leftN(x.left) : ''}`)}</span></button>${why(bu, on, x, ck, ch)}`;
    // 줄 아래: 무엇이 남았는지 + 그 제품 보기 (2026-12-29 장혁님). All 은 BU 줄이 없을 때만
    const lk = dlLocked(), why = (bu, on, x, ck, ch) => {
      if (on) return ck || !bu ? '' : `<p class="rv-dlw">${e(T.dlCkl)}</p>`;
      const a = lk.find((y) => y.ch === (ch || '') && y.bu === bu) || (x.bus && x.bus.length < 2 && lk.find((y) => y.ch === (ch || ''))); if (!a) return '';
      return `<button type="button" class="rv-dlw" data-see="${e(a.bu)}" data-sch="${e(a.ch)}"${a.off ? ' disabled' : ''}><span>${e([a.chg ? T.dlChg(a.chg) : '', a.apr ? T.dlApr(a.apr) : ''].filter(Boolean).join(' · '))}</span>${a.off ? '' : `<b>${e(T.dlShow)}</b>`}</button>`; };
    const p = document.createElement('div'); p.id = 'rvDlP'; p.className = 'ddpop rv-dlp'; p.setAttribute('role', 'menu'); p.setAttribute('aria-label', C.T.dl);
    // 통합 업로드: 파일은 마켓플레이스마다 하나 — 이름 아래 [전체] · BU
    p.innerHTML = (lk.length ? `<p class="clia-warn rv-dlt">${e(T.dlLockT)}</p>` : '') + (C.job.group ? C.job.channels.map((c) => { const q = C.job.parts[c], x = q.check && q.check.dl; if (!x) return '';
      return `<div class="u-dlh">${e(UU().NAME[c])}</div>` + opt('', T.stAll, !q.dlLock, x, ap || x.bus.every((y) => y.checked), c) + (x.bus.length > 1 ? x.bus.map((y) => opt(y.bu, y.bu, !y.left, y, ap || y.checked, c)).join('') : ''); }).join('')
      : opt('', T.stAll, !C.job.dlLock, d, ckAll) + d.bus.map((x) => opt(x.bu, x.bu, !x.left, x, ap || x.checked)).join(''));
    document.body.appendChild(p);
    const r = b.getBoundingClientRect(), rtl = document.documentElement.dir === 'rtl';
    Object.assign(p.style, { top: Math.round(r.bottom + 6) + 'px', left: rtl ? Math.max(16, Math.round(r.left)) + 'px' : 'auto', right: rtl ? 'auto' : Math.max(16, Math.round(innerWidth - r.right)) + 'px' });
    document.addEventListener('pointerdown', dlOut, true); document.addEventListener('keydown', dlKey, true); addEventListener('resize', closeDl); addEventListener('popstate', closeDl);
    p.onclick = (ev) => { const w = ev.target.closest('[data-see]'); if (w) { closeDl(); showLeft(core, w.dataset.sch, w.dataset.see); return; } const o = ev.target.closest('.opt'); if (o && !o.disabled) { closeDl(); pickDl(core, o.dataset.bu, o.dataset.ch); } };
    const f = p.querySelector('.opt:not(:disabled)'); if (f) f.focus();
  }
  /** 승인이 남은 채 받기 (2026-12-29 장혁님): 남은 제품과 상태를 보여 주고 고르게 한다 — 'ok' 승인하고 모두 받기 (승인 권한이 있을 때) · 'part' 승인된 것만 받기 · 그 밖은 취소 */
  async function askPart(core, bu, ch, x, unck, note) {
    const C = K().ctx(), T = tr(core.L), e = core.esc, us = leftUnits(bu, ch), n = note ? 0 : okRows(us, ch).units;
    const first = grp() && can('review.approve') ? us.filter((u) => unseenIn(u, ch)).length : 0; if (first && !note) note = UT().openFirst(first);
    const li = us.map((u) => { const a = chRows(u, ch), s = stateOf(a); const c = s === 'changes' && !fixedU(a), q = c ? [...new Set(a.flatMap((y) => (y.change ? [y.change.comment, ...(y.change.annotations || []).map((z) => z.comment)] : [])).map((z) => String(z || '').trim()).filter(Boolean))].join(' · ') : '';
      return `<li><b>${e(u[0].model || u[0].title || '')}</b><span>${e(c ? T.stChanges : T.stPending)}</span>${q ? `<q>${e(q)}</q>` : ''}</li>`; }).join('');
    return dialog(core, { title: x.left ? T.dlAskT(x.left) : unck ? T.dlCkT : T.dlLockT,
      body: `${note ? `<p class="rgb clia-err">${e(note)}</p>` : ''}${x.left ? `<p class="rgb">${e(x.ok ? T.dlAskB(x.ok) : T.dlNone)}</p>` : ''}${x.left && unck ? `<p class="rgb">${e(T.dlCkT)}</p>` : ''}${li ? `<ul class="rv-dlm">${li}</ul>` : ''}`,
      buttons: [{ label: T.cancel, value: false }, ...(n ? [{ label: T.dlAll(n), pri: !x.ok, value: 'ok' }] : []), ...(x.ok ? [{ label: x.left ? T.dlOnly(x.ok) : T.dlGo, pri: true, value: 'part' }] : [])] });
  }
  const leftUnits = (bu, ch) => K().ctx().units.filter((u) => (!bu || buOfDl(u) === bu) && undecided(u, ch));
  const unseenIn = (u, ch) => K().unseen(u).some((x) => !ch || x.channel === ch);
  /** 여기서 승인할 수 있는 행 (준비 중 · 막는 문제가 있는 행 · 먼저 열어 봐야 하는 제품은 뺀다). 수정 요청 중인 것은 요청 내용을 보여 주고 고르게 한다 */
  const okRows = (us, ch) => { const a = can('review.approve') ? us.filter((u) => !unseenIn(u, ch)).map((u) => chRows(u, ch)).filter((v) => v.length && v.every(K().okRow)) : []; return { units: a.length, rows: a.flat() }; };
  async function pickDl(core, bu, ch, note) {
    const k = K(), C = k.ctx(), dl0 = ch ? (C.job.parts[ch].check || {}).dl : dlState(), x = bu && ((dl0 || {}).bus || []).find((y) => y.bu === bu);
    const y = bu ? x : dl0, unck = y && (bu ? !y.checked : ch ? y.bus.some((z) => !z.checked) : ckOpen()) && !can('review.approve');
    const part = !!y && !!(y.left || unck || (!bu && (ch ? C.job.parts[ch] : C.job).dlLock));
    if (part) {
      const how = await askPart(core, bu, ch, y, unck, note);
      if (how === 'ok') {   // 승인 (누가 · 언제는 다른 승인과 같은 기록) → 다시: 다 끝났으면 체크리스트 · 받기, 남았으면 (먼저 열어 봐야 하는 제품 등) 왜인지와 함께 다시 고르게
        if (C.share && !(await askName(core))) return;
        const did = await k.act(core, okRows(leftUnits(bu, ch), ch).rows, 'ok', { override: true });
        if (L && L.alive && L.paint) L.paint();
        const n = leftUnits(bu, ch).length, why = (document.getElementById('ckGo') || {}).textContent || '';
        return pickDl(core, bu, ch, did === true ? (n && grp() ? UT().openFirst(n) : n ? tr(core.L).dlAskT(n) : '') : why || C.T.err);
      }
      if (how !== 'part') return;
    } else if (bu ? !x || (!x.checked && !(await finalChecklist(core, bu, x.n))) : !(await guardDownload(core, ch))) return;
    const q = new URLSearchParams({ ...(ch ? { channel: ch } : {}), ...(bu ? { bu } : {}), ...(part ? { confirm: '1' } : {}) }).toString();
    const a = document.createElement('a'); a.href = `${C.api}/file${q ? '?' + q : ''}`; a.download = ''; document.body.appendChild(a); a.click(); a.remove();
    if (!part && !bu && !ch && !C.share && L && L.alive) { L.alive = false; C.push = true; k.finishView(core, false); }   // 전체를 받았으면 Review 를 끝낸 것 — [Review complete] 와 같은 다음 화면
  }
  document.addEventListener('click', (ev) => { const b = ev.target.closest && ev.target.closest('#ckDl[aria-haspopup]'); if (b) { if (document.getElementById('rvDlP')) closeDl(); else if (b.getAttribute('aria-expanded') !== 'true') openDl(b); } });

  // ── 결정 기록 ──
  async function events(core, row, limit) {
    const C = K().ctx();
    const url = C.share ? `${C.api}/events?row=${row}&limit=${limit}` : `/api/v1/review-events?job=${encodeURIComponent(C.job.id)}&row=${row}&limit=${limit}`;
    return (await core.api(url)).events || [];
  }
  function historyHtml(core, evs) {
    const T = tr(core.L), e = core.esc, X = ctx(core.L);
    const fmt = new Intl.DateTimeFormat(core.L, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    return `<b class="rv-ht">${e(T.histT)}</b><ol>${evs.slice(0, 3).map((x) => `<li><span class="rv-ha rv-a-${e(x.action)}">${e(T.acts[x.action] || x.action)}</span>${x.self ? ` <em class="rv-chip rv-c-self">${e(T.selfOk)}</em>` : ''}
      <span class="rv-hm">${e([x.by, x.org, fmt.format(new Date(x.at)), x.via === 'share' ? T.viaShare : ''].filter(Boolean).join(' · '))}</span>
      ${x.action === 'approve' && x.check && CLX() ? `<span class="rv-hc">${e((x.check === 'bulk' ? X.bulk + ' · ' : '') + X.checked(CLX().ITEMS.filter((k) => x.checklist && x.checklist[k]).map((k) => X[k][0]).join(' · ')))}</span>` : ''}
      ${x.comment ? `<q>${e(x.comment)}</q>` : ''}${(x.annotations || []).length ? `<ul class="rv-han">${x.annotations.map((a) => `<li><b>${a.n}</b>${e(a.comment || '')}</li>`).join('')}</ul>` : ''}${x.pos && x.pos.slice ? `<span class="rv-hm">${e(T.posL(x.pos.slice, x.pos.of || '?'))}</span>` : ''}</li>`).join('')}</ol>`;
  }

  // 수정 요청 내용 (하나씩 보기 옆 칸, 2026-12-10 장혁 — 칸 아래 글 대신): PDP 위 번호 핀과 같은 번호로 댓글 한 번씩 · 요청한 사람 · 시간은 작은 한 줄
  function changeHtml(core, ch) {
    const T = tr(core.L), e = core.esc, anns = (ch.annotations || []).filter((a) => a.comment);
    const fmt = new Intl.DateTimeFormat(core.L, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const extra = ch.comment && !anns.some((a) => a.comment.trim() === ch.comment.trim()) ? `<p class="rv-cmt">${e(ch.comment)}</p>` : '';   // 같은 말은 한 번만
    const body = extra + (anns.length ? `<ul class="rv-han rv-cmt">${anns.map((a) => `<li><b>${e(a.n)}</b>${e(a.comment)}</li>`).join('')}</ul>` : '');
    return `<b class="rv-ht">${e(T.stChanges)}</b>${body}<span class="rv-hm">${e([nameOrg(ch.by, ch.org), ch.at ? fmt.format(new Date(ch.at)) : ''].filter(Boolean).join(' · '))}</span>`;
  }

  // ── Review 목록 ──
  let L = null;   // 지금 목록 (정리용)
  function list(core) {
    const k = K(), C = k.ctx(), T = Object.assign({}, C.T, tr(core.L)), e = core.esc;
    k.stop();
    // 2026-12-01: Check 가 끝나면 이 화면이 기본 (그리드 · [Review] 버튼 없음). AI 확인 중이면 위에 진행 표시줄 · 단계는 Check
    const live = k.running();
    const el = k.frame(core, live ? 2 : 3, true);
    const F = filterOf(), sel = new Set();
    const TXC = core.L === 'ko' ? { left: (n) => `글 확인이 필요한 ${n}개는 선택에서 뺐어요` } : { left: (n) => `${n} left out: text to check` };
    const share = !!C.share;
    k.nav({ job: C.share ? null : C.job.id, step: live ? 'check' : 'review', view: null, set: null, row: null }, C.push); C.push = false;
    // Edit SG text (2026-12-21): 고른 제품들의 한 섹션(Pre-order · Promotion · Redemption · Note)을 같은 글로 — Shopee SG · 편집 권한 · 공유 링크 아님
    const sgOn = !share && isSG() && !document.body.classList.contains('no-build');
    const SG = ({ ko: { btn: 'SG 문구 편집', title: (n) => `SG 문구 편집 · 제품 ${n}개`, sec: { preorder: 'Pre-order', promotion: 'Promotion', redemption: 'Redemption', note: 'Note' },
        hint: (s, n) => `제품 ${n}개의 ${s} 섹션을 이 글로 바꿉니다. 비우면 섹션이 빠집니다. 승인된 제품은 승인 대기로 돌아갑니다.`, apply: (n) => `${n}개에 적용`, cancel: '취소',
        done: (n) => `제품 ${n}개 글을 바꿨어요`, same: (n) => `${n}개는 이미 같은 글`, skip: (n) => `${n}개는 건너뜀`, long: (n) => `${n}개는 5,000자 넘음`, fail: '적용하지 못했어요' } })[core.L]
      || { btn: 'Edit SG text', title: (n) => `Edit SG text · ${n} products`, sec: { preorder: 'Pre-order', promotion: 'Promotion', redemption: 'Redemption', note: 'Note' },
        hint: (s, n) => `Replaces ${s} on the ${n} products. Empty = section removed. Approved products go back to Pending.`, apply: (n) => `Apply to ${n}`, cancel: 'Cancel',
        done: (n) => `Text changed on ${n} products`, same: (n) => `${n} already had this text`, skip: (n) => `${n} skipped`, long: (n) => `${n} over 5,000 characters`, fail: 'Could not apply' };
    const btn = (id, label, pri, extra = '') => `<button class="dk-act${pri ? ' pri' : ''}" id="${id}" type="button"${extra}>${e(label)}</button>`;
    el.innerHTML = `<div class="gd gd-pg rv${live ? ' rv-live' : ''}" id="rv">${live ? `<div class="gd-top"><div class="gd-nums" id="rvNums" aria-live="polite"></div>
        <div class="gd-sub"><div class="gd-pct" id="rvPct" aria-live="polite"></div><div class="gd-prog"><i id="rvProg"></i></div><div class="gd-note" id="rvNote" aria-live="polite"></div></div></div>` : ''}
      <div class="rv-bar" id="rvBar">
        <div class="rv-row rv-row1"><div class="rv-chips" role="group" id="rvF"></div><b class="rv-n" id="rvSys"></b><span class="rv-go" id="rvGo"></span></div>
        <div class="rv-row">
          <button class="rv-sel" id="rvSel" type="button" role="checkbox" aria-checked="false"><span class="rv-cb"></span><span>${e(T.selAll)}</span></button>
          <span class="sp"></span>
          <label class="sbox rv-q"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" id="rvQ" autocomplete="off" aria-label="Search" value="${e(F.q)}"></label>
        </div><div class="clia-warn rv-dln" id="rvDlN" role="status" hidden></div></div>
      <div class="rv-body"><nav class="clia-card rv-nav" id="rvNav" aria-label="${e(T.navL)}"></nav>
      <div class="gd-list" id="rvList"><div class="rv-tl"><button type="button" class="rv-navt" id="rvNavT" aria-controls="rvNav" aria-expanded="false" title="${e(T.navShow)}"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg><span>${e(T.navL)}</span></button><div class="clia-card-hd rv-ttl" id="rvTtl" aria-live="polite"></div></div><div class="gd-grid rv-grid" id="rvGrid"></div><p class="rv-empty" id="rvNone" hidden>${e(T.noneF)}</p></div></div>
      <div class="rv-selbar" id="rvSelBar" role="toolbar" aria-label="${e(T.selAll)}" hidden><b class="rv-n" id="rvN"></b>
        <span class="rv-bulk"><button class="dk-act pri" data-b="ok" type="button">${e(T.approve)}</button><button class="dk-act" data-b="changes" type="button">${e(T.reqChanges)}</button><button class="dk-act" data-b="remove" type="button">${e(T.rmAct)}</button><button class="dk-act" data-b="undo" type="button" hidden>${e(T.undo)}</button>${sgOn ? `<button class="dk-act" id="rvSgB" type="button">${e(SG.btn)}</button>` : ''}</span>
        <button class="rv-selx" id="rvSelX" type="button" aria-label="${e(T.cancel || 'Cancel')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div></div><div id="ckGo"></div>`;
    if (sgOn && !live && window.BulkPdpText) BulkPdpText.bar(core, 'review', el);   // Write PDP info › Final Review (2026-12-21)
    const byId = (id) => document.getElementById(id), grid = byId('rvGrid');
    const R = L = { alive: true, tiles: new Map(), polling: false };
    C.off = () => { R.alive = false; };
    // 칸: PDP 앞 장(작게) · 선택 · 모델 · 상태 — 그릴 때마다 새로 들어온 제품의 칸을 더한다
    //   (2026-12-09 장혁: 등록 중에 연 작업은 처음에 제품이 없어서, 끝날 때까지 그리드가 비어 있었다 — 들어오는 대로 나타나게)
    function addTile(u) {
      const t = document.createElement('div'), it = u[0], key = k.ukey(u);
      t.className = 'gd-it rv-it'; t._k = key;
      t.innerHTML = `<label class="rv-ck"><input type="checkbox" aria-label="${e(it.model || '')}"></label><span class="rv-nb" hidden></span><span class="rv-must" hidden>${e(UT().must)}</span><div class="gd-pdp" tabindex="0" role="button" aria-label="${e(it.model || '')}"><div class="gd-mv"></div><span class="rv-ph"><span>${e(it.model || '')}</span><i class="gd-spin"></i></span></div>
        <div class="gd-mt"><div class="gd-mo" title="${e(it.model || '')}">${e(it.model || '')}</div><div class="rv-grp"></div><div class="rv-mks"></div></div>`;
      R.tiles.set(key, t); grid.appendChild(t);
    }
    for (const u of C.units) addTile(u);
    const unitOf = new Map(), thumb = (src) => (devicePixelRatio > 1.3 ? k.small(src) : k.tiny(src));   // 칸이 커져(2026-12-24) 2배 화면에서는 폭 400
    // 마켓플레이스 칸: 어느 제품이든 같은 크기 — 위 줄 이름 · 상태, 아래 이유 한 줄 + 이미지 수 (2026-12-24 장혁님). 이유가 더 있으면 '+n more', 전부는 마우스를 올리면
    function mkBox(c, all, s) {
      const nm = UU().NAME[c] || c, a = grp() ? all.filter((x) => x.channel === c) : all, x0 = a[0], T3 = UT();
      if (!x0) return `<div class="rv-mkb"><div class="rv-mkh"><b>${e(nm)}</b><span class="rv-st none">${e(T3.notIn)}</span></div></div>`;
      const st = s === 'wait' ? 'wait' : k.busy(a) ? 'busy' : k.stOf(a), w = s === 'wait' ? [] : reasons(a), old = a.map(oldRow).find(Boolean), sys = k.sysNote(a), cut = a.map(cutOf).find(Boolean);
      const stL = { busy: k.ctx().T.redoing, pending: T.stPending, approved: T.stApproved, changes: fixedU(a) ? T.stFixed : T.stChanges, removed: T.stRemoved }[st] || '';
      const soft = s === 'wait' ? [] : [st === 'none' ? k.noneL(a) : '', st === 'approved' && a.some((x) => x.checkedSelf) ? T.selfOk : '', sys && st !== 'none' ? k.why(sys) : '', old ? T3.oldN(old.n) : ''].filter(Boolean).map((l) => ({ s: l, l }));
      const L2 = [...w, ...soft], n = cut ? cut.all : x0.images || 0, im = ['wait', 'none'].includes(st) ? '' : [n ? T3.imgs(n) : '', ['pending', 'changes'].includes(st) && (c === 'shopee' || !grp()) ? k.noteN(x0) : ''].filter(Boolean).join(' · ');   // Shopee SG 글 확인 수는 늘 보이게
      return `<div class="rv-mkb${w.length ? ' rv-w' : ''}"><div class="rv-mkh"><b>${e(nm)}</b><span class="rv-st ${st}">${e(stL)}</span></div>`
        + `<p title="${e(L2.map((x) => x.l).join('\n'))}">${L2.length ? `<span>${e(L2[0].s)}</span>` : ''}<small>${e(im)}${L2.length > 1 ? `<i>${e(T3.moreN(L2.length - 1))}</i>` : ''}</small></p></div>`;
    }
    function fill(t, u, wait) {
      // 준비 중이면 그리는 중인 맨 위 장(early) · 예전 PDP 첫 장(prev) — 없으면 모델명 + 작은 로딩 표시 (Check 그리드와 같은 자리)
      const it = u[0], pre = wait ? (u.find((x) => (x.early || []).length) || {}).early || [u.find((x) => x.prev)?.prev].filter(Boolean) : [];
      // 설명 글 (2026-12-14)은 그림 아래에 — 칸에서는 제품 그림이 먼저 보인다 (2026-12-24). 준비 중에는 글 없이
      const imgs = it.status === 'failed' ? [] : wait ? pre.slice(0, 1) : k.pdpImgs(it), tx = wait ? '' : k.txParts(it, e)[0], ck = JSON.stringify([wait, imgs.slice(0, 3), tx]);
      if (t._c === ck) return; t._c = ck;
      t.querySelector('.gd-mv').innerHTML = imgs.slice(0, 3).map((src) => `<span class="gd-si"><img src="${e(/\/media\/slices\//.test(src) ? thumb(src) : src)}" alt="" decoding="async" loading="lazy"></span>`).join('') + tx;
      t.querySelector('.gd-pdp').classList.toggle('none', !imgs.length && !wait && !tx);
    }
    // 진행 (AI 확인 중): 'AI 확인 중 n / N' + 막대 · 신규 등록이 있으면 % · 남은 시간 (Check 그리드와 같은 말)
    function prog() {
      const nums = byId('rvNums'); if (!nums) return;
      const C2 = k.ctx(), us = C2.units, N = us.length, done = us.filter(k.settled).length, rg = C2.job.reg, regOn = !!(rg && rg.total);
      const fetching = regOn && rg.done < rg.total && !done, starting = !!C2.job.starting;
      const h = starting ? `<div class="gd-n gd-fetch"><b>${e(C2.T.stStart)}</b></div>`
        : fetching ? `<div class="gd-n gd-fetch"><b>${e(C2.T.regFetch)}</b></div>` : `<div class="gd-n"><span>${e(C2.T.aiChk)}</span><b>${done}</b><span class="of">/ ${N}</span></div>`;
      if (nums._h !== h) { nums._h = h; nums.innerHTML = h; }
      if (regOn) R.pct = Math.max(R.pct || 0, C2.job.pct || 0);
      byId('rvPct').textContent = regOn ? k.pctText(R.pct) : '';
      byId('rvProg').style.width = (regOn ? R.pct : done / Math.max(1, N) * 100) + '%';
      // 지금 단계 (2026-12-09 장혁): 시작 중 · AI 요약 작성 중 n (PDP 를 그리고 요약하는 제품) · 다시 준비 중 n (뒤에서 다시 가져오기 · 그리기)
      const writeN = us.filter((u) => !k.settled(u) && u.some((x) => x.status === 'working')).length;
      const redoN = us.filter((u) => k.settled(u) && u.some((x) => x.retrying)).length;
      const stage = starting ? C2.T.stItems(N) : [writeN ? C2.T.stWrite(writeN) : '', redoN ? C2.T.stRedo(redoN) : ''].filter(Boolean).join(' · ');
      const note = byId('rvNote'); note.textContent = [regOn ? C2.T.regEta(rg.done, rg.total, C2.job.eta ? k.fmtDur(C2.T, C2.job.eta, C2.job.eta.sure) : '') : '', stage].filter(Boolean).join(' · ');
      note.parentElement.classList.toggle('two', !!note.textContent);
    }
    // 전체 선택이 고를 수 있는 제품 (보이는 것). 글 확인 필요는 빼고 left 로 센다 (글은 Write PDP info 에서 본다)
    function selKeys() {
      const vis = [...R.tiles].filter(([key, t]) => !t.hidden && !['none', 'wait'].includes(stateOf(unitOf.get(key) || [{}]))).map(([key]) => key);
      const keys = vis.filter((key) => !textHold(unitOf.get(key)));
      return { keys, left: vis.length - keys.length };
    }
    function paint() {
      if (!R.alive) return;
      const C2 = k.ctx(), F2 = filterOf();
      unitOf.clear(); for (const u of C2.units) { const key = k.ukey(u); unitOf.set(key, u); if (!R.tiles.has(key)) addTile(u); }
      const counts = { all: 0, pending: 0, approved: 0, changes: 0, fixed: 0, removed: 0, ai: 0, todo: 0, diff: 0, cut: 0, old: 0 };
      const role = todoRole(), counts0 = tally(C2.units);
      let shown = 0;
      for (const [key, t] of R.tiles) {
        const all = unitOf.get(key); if (!all) { t.hidden = true; continue; }
        const u = all, inMk = !F2.mk || F2.mk.has(comboOf(all));
        const s = stateOf(u), bad = aiBad(u), vis = matches(u, F2);
        // All = 사람이 정하는 제품 (대기 · 승인 · 수정 요청 · 삭제의 합). lg.com 에 내용 없음 · 서버에서 준비하지 못함('none')은 칸으로는 보이지만 세지 않는다 (2026-12-10 — 숫자는 어디서나 같게)
        if (inMk && (!F2.sel || F2.sel.has(gidOf(u)))) { if (tagged(u, 'diff')) counts.diff++; if (tagged(u, 'cut')) counts.cut++; if (tagged(u, 'old')) counts.old++; if (s !== 'none') counts.all++; if (counts[s] != null) counts[s]++; if (s === 'changes' && fixedU(u)) counts.fixed++; if (bad) counts.ai++; if (isTodo(u, role)) counts.todo++; }
        fill(t, u, s === 'wait');
        // 끝난 제품은 기다리는 칸들 앞으로 — 끝나는 순서대로 위에 쌓인다 (2026-12-09 장혁)
        if (t._w !== false && s !== 'wait') { const fw = grid.querySelector('.rv-it.rv-wait'); if (fw && fw !== t) grid.insertBefore(t, fw); }
        t._w = s === 'wait';
        t.className = `gd-it rv-it rv-${s}${bad ? ' rv-ai' : ''}${k.busy(u) && s !== 'wait' ? ' gd-busy' : ''}`;
        const gl = k.typeOf(u), gr = t.querySelector('.rv-grp'); if (gr.textContent !== gl) gr.textContent = gl;
        const ms = t.querySelector('.rv-mks'), h = (grp() ? UU().ALLCH.filter((c) => C2.job.channels.includes(c)) : [chOf(u[0])]).map((c) => mkBox(c, u, s)).join('');
        if (ms._h !== h) { ms._h = h; ms.innerHTML = h; }
        t.querySelector('.rv-must').hidden = !bad;
        const nA = s === 'changes' ? ((u[0].change && u[0].change.annotations) || []).length : 0, nb = t.querySelector('.rv-nb');   // 주석 수 배지
        nb.hidden = !nA; if (nA) { nb.textContent = nA; nb.setAttribute('aria-label', T.annCount(nA)); nb.title = T.annCount(nA); }
        t.hidden = !vis; if (vis) shown++; else sel.delete(key);   // 보이지 않게 된 것은 선택에서 뺀다
        const cb = t.querySelector('input'); cb.checked = sel.has(key); cb.disabled = s === 'none' || s === 'wait';
        t.classList.toggle('rv-on', sel.has(key));
      }
      byId('rvNone').hidden = !!shown;
      // 고친 제품(Fixed)은 목록 맨 위 (다시 준비된 새 PDP 로 다시 보게)
      const fx = C2.units.filter((u) => stateOf(u) === 'changes' && fixedU(u)).map(k.ukey), fxk = fx.join('|');
      if (R.fx !== fxk) { R.fx = fxk; for (const key of fx.slice().reverse()) { const t = R.tiles.get(key); if (t) grid.prepend(t); } }
      // 필터 칩: 전체 · 꼭 확인(ai=1) · 상태(개수) · 그 밖의 이유
      const chipB = (cls, attr, on, l, n, off) => `<button type="button" class="rv-chip-b${cls}${on ? ' on' : ''}" ${attr} aria-pressed="${on}"${off ? ' disabled' : ''}>${e(l)}<b>${n}</b></button>`;
      const stC = ([v, l]) => chipB('', `data-f="${v}"`, F2.f === v, l, counts[v]), cutL = UT().guide(UU().names(UU().ALLCH.filter((c) => C2.units.flat().some((x) => cutOf(x) && chOf(x) === c))));
      const chips = stC(['all', T.stAll]) + chipB(' rv-aib', 'data-ai="1"', F2.ai, UT().must, counts.ai, !counts.ai && !F2.ai)
        + [['pending', T.stPending], ['approved', T.stApproved], ['changes', T.stChanges], ...(counts.fixed || F2.f === 'fixed' ? [['fixed', T.stFixed]] : []), ['removed', T.stRemoved]].map(stC).join('')
        + (F2.f.startsWith('left') ? chipB('', `data-f="${e(F2.f)}"`, true, [UU().NAME[leftCh(F2.f)], F2.f.endsWith('-nobu') ? T.other : '', T.undec].filter(Boolean).join(' · '), C2.units.filter((u) => matches(u, F2)).length) : '')
        + [['diff', UT().differs], ['cut', cutL], ['old', UT().oldC]].filter(([v]) => counts[v] || F2.tag === v).map(([v, l]) => chipB('', `data-tag="${v}"`, F2.tag === v, l, counts[v])).join('');
      const box = byId('rvF'); if (box._h !== chips) { box._h = chips; box.innerHTML = chips; }
      paintNav(C2, F2);
      // 전체 선택 (보이는 것만) · 선택 수 · 일괄 버튼
      const visKeys = selKeys().keys;
      const nSel = sel.size, all = visKeys.length && visKeys.every((x) => sel.has(x));
      const sb = byId('rvSel'); sb.setAttribute('aria-checked', all ? 'true' : nSel ? 'mixed' : 'false'); sb.classList.toggle('on', !!all); sb.classList.toggle('part', !all && !!nSel); sb.disabled = !shown;
      byId('rvN').textContent = nSel ? T.selN(nSel) : '';
      byId('rvSelBar').hidden = !nSel; byId('rv').classList.toggle('rv-has-sel', !!nSel);   // 일괄 버튼은 고른 것이 있을 때만, 아래 막대에 (2026-12-09 — 필터 줄에 있어 필터처럼 보였다)
      const picked = [...sel].map((x) => unitOf.get(x)).filter(Boolean);
      // 마켓플레이스마다 다르거나 잘리는 제품은 하나씩 열어 본 뒤에만 한꺼번에 승인된다 (2026-12-23)
      const elig = { ok: picked.filter((u) => canApprove(u) && !k.unseen(u).length), changes: picked.filter(canChange), remove: picked.filter(canRemove), undo: picked.filter(canUndo) };
      el.querySelectorAll('[data-b]').forEach((b) => { b.disabled = !elig[b.dataset.b].length; if (b.dataset.b === 'undo') b.hidden = !elig.undo.length; });   // Undo: 고른 것에 정한 제품이 있을 때만
      // 위 줄 (2026-12-07): 자동 재시도 중 'N 준비 중' · 서버에서 끝내 준비하지 못함 'N not prepared on the server' — 준비 중인 행이 있으면 받기를 막는다
      //   lg.com 에 내용 없음 'N with no content on lg.com' (2026-12-10): 칸은 보이지만 숫자에 없는 제품이 왜 있는지 — Check 단계와 같은 문구
      const prepN = C2.units.filter((u) => k.busy(u) && !k.isRemoved(u) && !k.isChg(u)).length, sysN = C2.units.filter(k.sysHold).length;
      const noN = C2.units.filter((u) => stateOf(u) === 'none' && !k.sysHold(u)).length;
      const sl = byId('rvSys'), st = live ? '' : [prepN ? C2.T.prepN(prepN) : '', sysN ? C2.T.sysN(sysN) : '', noN ? C2.T.noneN(noN) : '', ...(grp() ? C2.job.channels.filter((c) => !['ready', 'running', 'queued'].includes(C2.job.parts[c].status)).map((c) => UT().partFail(UU().NAME[c], C2.job.parts[c].errorSys ? C2.T.sysL : C2.job.parts[c].error || C2.job.parts[c].status)) : [])].filter(Boolean).join(' · ');
      if (sl.textContent !== st) sl.textContent = st;
      // 승인이 남은 엑셀 안내 (2026-12-29 장혁님): 무엇이 남았는지 늘 보이게 — 누르면 그 제품만. 승인이 하나라도 있고 받을 수 있는 계정일 때 (처음 리뷰할 때는 없다)
      const dn = byId('rvDlN'), lk = C2.job.status === 'ready' && !k.running() && counts0.a && dlState() ? dlLocked() : [];
      const dh = lk.length ? `<span>${e(T.dlNote(counts0.left))}</span>` + lk.map((x) => `<button type="button" data-see="${e(x.bu)}" data-sch="${e(x.ch)}"${x.off ? ' disabled' : ''} aria-pressed="${F2.f === 'left' + (x.ch ? '-' + x.ch : '') + (x.bu ? '' : '-nobu') && (BulkNav.read().bu || '') === x.bu.toLowerCase()}">${e([x.ch ? UU().NAME[x.ch] : '', x.bu || T.other].filter(Boolean).join(' '))}<b>${x.n}</b></button>`).join('') : '';
      if (dn._h !== dh) { dn._h = dh; dn.innerHTML = dh; dn.hidden = !dh; }
      const go = byId('rvGo'); if (go) paintGo(C2, go, prepN, role, counts.todo, F2.f === 'todo');
      prog();
      return elig;
    }
    // 위 줄 오른쪽 (Fix = Build, 2026-12-08): 리뷰 중엔 남은 수 · 수정 요청이 있으면 [Next] → 빌더 Fix 모드,
    //   모두 승인 또는 삭제로 정해지면 [Review complete] → 받기. AI 통과 자동 승인은 없다.
    // 역할 (2026-12-10 장혁님): 로그인한 계정이면 남은 수 자리에 「내 할 일」 숫자 하나 (누르면 그 제품만 — 지금 고른 BU · 제품군 안에서, 옆 칩들과 같게):
    //   승인자 = 승인 대기(Pending N — 대기 + 고쳐서 다시 온 것) · 제작자 = 고칠 것(Changes requested N). 0 이면 숫자만 0. 못 하는 버튼은 없다:
    //   [Next](Fix) 는 제작 권한(fixJob), 받기 메뉴는 받기 권한(dlState), [Review complete] 는 체크리스트를 남길 수 있거나(승인 권한) 이미 다 남겨졌을 때
    function paintGo(C2, go, prepN, role, todoN, todoOn) {
      const us = C2.units, sts = us.map((u) => [u, stateOf(u)]);
      const left = sts.filter(([u, x]) => (x === 'pending' || x === 'wait') && !k.sysHold(u)).length;
      const chg = sts.filter(([u, x]) => x === 'changes' && !fixedU(u)), fixedN = sts.filter(([u, x]) => x === 'changes' && fixedU(u)).length;
      const okN = sts.filter(([, x]) => x === 'approved').length, ready = C2.job.status === 'ready' && !k.running();
      const done = ready && !left && !chg.length && !fixedN && !prepN && okN > 0;
      // 받기 메뉴 (BU 별 받기, 2026-12-10): 끝난 작업이면 늘 이 줄에 — 공유 링크 화면은 [Review complete] 없이 (그 다음 화면 = 받기 단계는 작업 화면의 것)
      const dl = ready ? dlButton(core, false) : '';
      const nLeft = tally(us).left;   // 남은 수는 왼쪽 목록 · 받기 메뉴와 같은 수 (승인도 빼기도 안 된 제품 — 수정 요청 포함)
      const num = role ? `<button type="button" class="rv-chip-b rv-todo${todoOn ? ' on' : ''}${todoN ? ' rv-has' : ''}" id="rvTodo" aria-pressed="${todoOn}"${todoN || todoOn ? '' : ' disabled'}>${e(role === 'fix' ? T.stChanges : T.stPending)}<b>${todoN}</b></button>`
        : nLeft && !done && !share ? `<b class="rv-n">${e(T.leftN(nLeft))}</b>` : '';   // 계정 없는 서버의 공유 링크는 예전처럼 받기 메뉴뿐
      const fixB = chg.length && fixJob() ? btn('rvFix', T.next, true, ready ? '' : ' disabled') : '';
      const doneB = done && !share && (can('review.approve') || !ckOpen()) && (dl || ckOpen()) ? btn('rvDone', T.rvDone, true) : '';
      const h = num + dl + (done ? doneB : fixB);
      if (go._h === h) return; go._h = h; go.innerHTML = h; closeDl();
      // 받기 전: 남은 수정 요청 알림 → 체크리스트 (한 번). 받을 수 없는 승인자는 체크리스트만 남기고 이 화면에 그대로
      const d = byId('rvDone'); if (d) d.onclick = async () => { if (!(await guardDownload(core))) return; if (!dlState()) { await k.refresh(core); paint(); return; } R.alive = false; C.push = true; k.finishView(core, false); };
      const f = byId('rvFix'); if (f) f.onclick = () => openFix(core, grp() ? chg.flatMap(([u]) => chgRows(u)).filter((x) => !(x.change && x.change.fixedAt)).map((x) => x.row).sort((a, b) => a - b)[0] : chg[0][0][0].row);
      const td = byId('rvTodo'); if (td) td.onclick = () => setF({ f: filterOf().f === 'todo' ? null : 'todo' });
    }
    const onTx = () => { if (!R.alive) { removeEventListener('clia-texts', onTx); return; } paint(); };   // 설명 글이 오면 칸을 다시 (2026-12-14)
    addEventListener('clia-texts', onTx);
    const onEdClosed = async () => { if (!R.alive) { removeEventListener('clia-edit-closed', onEdClosed); return; } await k.refresh(core); if (R.alive) { paint(); follow(); } };
    addEventListener('clia-edit-closed', onEdClosed);
    // ── 왼쪽 BU · 제품군 목록 (2026-12-08) ──
    //   맨 위 '검토 n / N' + 막대(승인 · 수정 요청 · 삭제 · 남은) — 고른 것 합계. 줄은 모두 같은 칸 [체크][이름][N 남음][막대],
    //   순서 고정(MS → IT → HS → ES, 안에서 허브 목록 순서) · 다 끝난 줄은 흐리게 + ✓ · BU 접기. 이름 = 그것만 · 체크 = 여러 개 · BU 체크 = 아래 전부.
    //   좁은 화면은 같은 목록을 펼침 상자 하나에 (한 번 열고 바로 체크)
    // 숫자는 화면 어디서나 같게 (2026-12-10 장혁 — 운영 T2310NBTB): 전체 N 은 위 'All' 칩과 같은 수, 남은 것(left)은 받기 메뉴 · 서버 BU 잠금과 같은 수
    //   = 승인도 빼기도 안 된 제품 (대기 · 준비 중 · 수정 요청). 검토 n = 승인 + 삭제 (n + left = N). ✓ 는 그 줄이 다 끝났을 때 (남은 것 0) — 그 BU 를 받을 수 있는 때와 같다.
    //   사람이 정할 것이 없는 제품('none': lg.com 에 내용 없음 · 서버에서 준비하지 못함)은 세지 않는다 — 전체 받기가 건너뛰는 행 (11-28 결정).
    //   그런 제품뿐인 줄은 숫자도 ✓ 도 없다 (시스템 문제가 '다 끝남'으로 보이면 안 된다, #178 — 시스템 상태는 윗줄 한 줄 「N not prepared on the server」)
    const tally = (us) => { const n = (st) => us.filter((u) => stateOf(u) === st).length;
      const t = { N: us.length - n('none'), a: n('approved'), c: n('changes'), r: n('removed') }; t.done = t.a + t.r; t.left = t.N - t.done; return t; };
    const barH = (t) => `<span class="ck-bar rv-pb">${[['a', 'rv-pa'], ['c', 'rv-pc'], ['r', 'rv-pr']].map(([x, c]) => `<i class="${c}" style="width:${t.N ? (t[x] / t.N * 100).toFixed(2) : 0}%"></i>`).join('')}</span>`;
    const treeOf = (units) => TAX.tree(units, pathOf);
    const labelOf = (tree, sel) => { if (!sel) return T.stAll;
      const parts = TAX.tops(tree, sel).map((n) => n.name || `${TAX.find(tree, n.id.slice(0, -2)).name} (${T.noType})`);
      return parts.length > 3 ? `${parts.slice(0, 2).join(' · ')} +${parts.length - 2}` : parts.join(' · ');
    };
    // 고른 것 → 주소: 다 고른 줄은 가장 위쪽 것 하나로 (본부 전부는 bu). 전부(또는 없음)면 둘 다 지움
    function setSel(tree, sel) {
      if (!sel || !sel.size || tree.every((n) => TAX.all(n, sel))) return BulkNav.patch({ bu: null, grp: null }, false);
      const tops = TAX.tops(tree, sel), of = (f) => tops.filter(f).map((n) => n.id).join(',') || null;
      BulkNav.patch({ bu: of((n) => n.depth === 1), grp: of((n) => n.depth > 1) }, false);
    }
    // 펼침: 본부 · 분야는 처음부터, 제품군은 누르면 (일부만 골랐으면 펼쳐 보인다). 사람이 여닫은 것이 먼저
    let navTree = []; const folds = new Map();
    const isOpen = (n) => (folds.has(n.id) ? folds.get(n.id) : !(n.group || n.sub));   // 제품군 아래 세부 분류는 펼치기 버튼을 눌렀을 때만 (2026-12-24 장혁) — 골라도 저절로 펼치지 않는다
    function paintNav(C2, F2) {
      const nav = byId('rvNav'); if (!nav) return;
      const sel = F2.sel;
      const ofMk = F2.mk ? C2.units.filter((u) => F2.mk.has(comboOf(u))) : C2.units, pickUs = sel ? ofMk.filter((u) => sel.has(gidOf(u))) : ofMk, tot = tally(pickUs), tree = navTree = treeOf(ofMk), label = labelOf(tree, sel), mkL = F2.mk ? combosIn(C2.units).filter((c) => F2.mk.has(c)).map((c) => comboL(c, C2.job)).join(' + ') : '';
      const num = (t) => `<span class="rv-nl">${t.left ? e(T.leftN(t.left)) : t.N ? '✓' : ''}</span>`;
      const row = (cls, t, cb, name) => `<div class="rv-tr ${cls}${t && t.N && !t.left ? ' rv-done' : ''}">${cb}${name}${t ? num(t) + barH(t) : ''}</div>`;
      const lines = (n) => { const some = !!sel && TAX.some(n, sel), on = some && TAX.all(n, sel), nm = n.name || T.noType, open = n.kids.length && isOpen(n);
        const nameB = `<button type="button" class="rv-nm" data-pick="${e(n.id)}">${e(nm)}</button>`;
        return row(`rv-tx rv-d${n.depth}${on ? ' on' : ''}`, tally(n.rows), `<input type="checkbox" data-g="${e(n.id)}" aria-label="${e(nm)}"${on ? ' checked' : ''} data-mixed="${some && !on ? 1 : ''}">`,
          `<span class="rv-nmc">${nameB}${n.kids.length ? `<button type="button" class="ck-fold${open ? '' : ' shut'}" data-fold="${e(n.id)}" aria-expanded="${!!open}" aria-label="${e(nm)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>` : ''}</span>`)
          + (open ? n.kids.map(lines).join('') : ''); };
      const body = row('rv-all' + (sel ? '' : ' on'), null, '', `<button type="button" class="rv-nm" data-pick="">${e(T.stAll)}</button>`)
        + tree.map((b) => `<div class="rv-bu">${lines(b)}</div>`).join('');
      // 통합: 둘 다 · Shopee만 · Lazada만 (2026-12-24 장혁님) — 이름 = 그것만 · 체크 = 여러 개. 수 = 고른 제품군 안의 제품 · 아직 없는 곳은 더하기
      const inG = C2.units.filter((u) => stateOf(u) !== 'none' && (!sel || sel.has(gidOf(u)))), mkT = (n) => `<span class="rv-nl">${n}</span>`;
      const mks = !grp() ? '' : `<div class="u-mkl"><span class="u-mkh">${e(UT().byMk)}</span><div class="rv-tr rv-all${F2.mk ? '' : ' on'}"><button type="button" class="rv-nm" data-mk="" aria-pressed="${!F2.mk}">${e(T.stAll)}</button>${mkT(inG.length)}</div>`
        + combosIn(C2.units).map((c) => { const on = !!F2.mk && F2.mk.has(c), l = comboL(c, C2.job);
          return `<div class="rv-tr${on ? ' on' : ''}"><input type="checkbox" data-mkc="${c}" aria-label="${e(l)}"${on ? ' checked' : ''}><button type="button" class="rv-nm" data-mk="${c}" aria-pressed="${on}">${e(l)}</button>${mkT(inG.filter((u) => comboOf(u) === c).length)}</div>`; }).join('')
        + (!share && can('bulk.run') && !live ? UU().marketsOf(String(C2.job.country || '').toLowerCase()).filter((c) => !C2.job.channels.includes(c)).map((c) => `<button type="button" class="ck-lnk u-add" data-add="${c}">+ ${e(UT().add(UU().NAME[c]))}</button>`).join('') : '') + '</div>';
      const html = `<div class="rv-navx"><b>${e(T.navL)}</b><button type="button" class="rv-navt" data-navx="1" aria-controls="rvNav" aria-expanded="true" aria-label="${e(T.navHide)}" title="${e(T.navHide)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m11 6-6 6 6 6M18 6l-6 6 6 6"/></svg></button></div><div class="clia-card-hd rv-navhd"><span>${e(T.reviewedL)}</span><b class="rv-big">${tot.done} / ${tot.N}</b>${barH(tot)}<span>${tot.N ? e(T.leftN(tot.left)) : ''}</span></div>${mks}
        <details class="rv-dd"${nav._open ? ' open' : ''}><summary class="rv-fam">${e(label)}</summary><div class="rv-tree">${body}</div></details>`;
      if (nav._h !== html) {
        const f = document.activeElement, fk = f && nav.contains(f) ? ['g', 'fold', 'pick', 'mk', 'mkc', 'navx'].map((x) => f.dataset[x] != null && `[data-${x}="${CSS.escape(f.dataset[x])}"]`).find(Boolean) : null;
        nav._h = html; nav.innerHTML = html;
        nav.querySelectorAll('input[data-mixed="1"]').forEach((c) => { c.indeterminate = true; });
        if (fk) { const n = nav.querySelector(fk); if (n) n.focus(); }   // 다시 그려도 키보드 포커스는 같은 자리
      }
      const ttl = `<b>${e([mkL, sel || !mkL ? label : ''].filter(Boolean).join(' · '))}</b>${tot.N ? `<span>${e(T.leftOf(tot.left, tot.N))}</span>` : ''}`, tt = byId('rvTtl'); if (tt._h !== ttl) { tt._h = ttl; tt.innerHTML = ttl; }
    }
    // 넓은 화면은 목록이 늘 펼쳐져 있고, 좁은 화면은 펼침 상자 (처음은 닫힘)
    const wide = matchMedia('(min-width: 761px)');
    byId('rvNav')._open = wide.matches;
    // 왼쪽 분류 패널 접기 · 열기 (2026-12-24 장혁: 모니터가 작으면 제품을 더 많이): 넓은 화면만 — 좁은 화면은 이미 펼침 상자. 이 브라우저에 기억
    const NAV_KEY = 'clia-rv-nav';
    //   접기 = 패널 맨 위 (내려도 붙어 있다) · 열기 = 접었을 때만 제목 줄 앞에
    const navShown = (on) => byId('rvNavT').closest('.rv-body').classList.toggle('rv-nonav', !on);
    let navOn = true; try { navOn = localStorage.getItem(NAV_KEY) !== '0'; } catch (_) {}
    navShown(navOn);
    const navSet = (on) => { navShown(on); try { localStorage.setItem(NAV_KEY, on ? '1' : '0'); } catch (_) {} const b = on ? byId('rvNav').querySelector('[data-navx]') : byId('rvNavT'); if (b) b.focus(); };
    byId('rvNavT').onclick = () => navSet(true);
    const onWide = () => { const nav = byId('rvNav'); if (!R.alive || !nav) { wide.removeEventListener('change', onWide); return; } nav._open = wide.matches; paint(); };
    wide.addEventListener('change', onWide);
    byId('rvNav').addEventListener('toggle', (ev) => {   // toggle 은 거품이 없어 잡기 단계에서
      const d = ev.target; if (!d.classList || !d.classList.contains('rv-dd')) return;
      if (wide.matches && !d.open) { d.open = true; return; }
      ev.currentTarget._open = d.open; paint();
    }, true);
    const setMk = (a) => { BulkNav.patch({ mk: a.length && a.length < combosIn(k.ctx().units).length ? a.join(',') : null }, false); paint(); };
    byId('rvNav').addEventListener('change', (ev) => {
      if (ev.target.dataset.mkc) { const s = new Set(filterOf().mk || []); if (ev.target.checked) s.add(ev.target.dataset.mkc); else s.delete(ev.target.dataset.mkc); setMk([...s]); return; }
      const c = ev.target, cur = filterOf().sel, sel = new Set(cur || []);
      const n = c.dataset.g != null && TAX.find(navTree, c.dataset.g); if (!n) return;
      const all = TAX.all(n, sel); n.ids.forEach((x) => (all ? sel.delete(x) : sel.add(x)));
      setSel(navTree, sel); paint();
    });
    byId('rvNav').addEventListener('click', (ev) => {
      if (ev.target.closest('[data-navx]')) { navSet(false); return; }
      const m = ev.target.closest('[data-mk]'), ad = ev.target.closest('[data-add]');
      if (m) { const c = m.dataset.mk, cur = filterOf().mk; setMk(!c || (cur && cur.size === 1 && cur.has(c)) ? [] : [c]); return; }
      if (ad) { const p = new URLSearchParams(location.search), q = new URLSearchParams(); for (const x of KEEP) if (p.has(x)) q.set(x, p.get(x)); q.set('channel', 'all'); q.set('corp', String(k.ctx().job.country || '')); q.set('check', '1'); q.set('add', k.ctx().job.id); location.assign(location.pathname + '?' + q); return; }
      const f = ev.target.closest('[data-fold]');
      if (f) { folds.set(f.dataset.fold, f.getAttribute('aria-expanded') !== 'true'); paint(); return; }
      const p = ev.target.closest('[data-pick]'); if (!p) return;
      const n = p.dataset.pick ? TAX.find(navTree, p.dataset.pick) : null;
      setSel(navTree, n ? new Set(n.ids) : null);
      if (!wide.matches) byId('rvNav')._open = false;   // 좁은 화면: 하나만 고르면 상자를 닫는다
      paint();
    });
    // 필터 · 검색 → 주소 (고쳐 씀) · 목록 다시
    const setF = (patch) => { BulkNav.patch(patch, false); paint(); };
    byId('rvF').addEventListener('click', (ev) => {
      const b = ev.target.closest('button'); if (!b) return;
      if (b.dataset.f) setF({ f: b.dataset.f === 'all' || b.dataset.f.startsWith('left') ? null : b.dataset.f }); else if (b.dataset.ai) setF({ ai: filterOf().ai ? null : '1' });
      else if (b.dataset.tag) setF({ tag: filterOf().tag === b.dataset.tag ? null : b.dataset.tag });
    });
    let qT = 0; byId('rvQ').oninput = (ev) => { clearTimeout(qT); qT = setTimeout(() => setF({ q: ev.target.value.trim() || null }), 150); };
    R.show = (st) => { byId('rvQ').value = ''; setF(st); byId('rvList').scrollIntoView({ block: 'nearest' }); };
    byId('rvDlN').onclick = (ev) => { const b = ev.target.closest('[data-see]'); if (b) showLeft(core, b.dataset.sch, b.dataset.see); };
    byId('rvSel').onclick = async () => {
      if (isSG()) { await k.txReady(); if (!R.alive) return; paint(); }
      const { keys: visKeys, left } = selKeys(), all = visKeys.length && visKeys.every((x) => sel.has(x));
      for (const x of visKeys) { if (all) sel.delete(x); else sel.add(x); }
      paint();
      if (!all && left) toast(core, TXC.left(left));
    };
    byId('rvSelX').onclick = () => { sel.clear(); paint(); };
    grid.addEventListener('change', (ev) => {
      const t = ev.target.closest('.rv-it'); if (!t || ev.target.type !== 'checkbox') return;
      if (ev.target.checked) sel.add(t._k); else sel.delete(t._k);
      paint();
    });
    // 칸을 누르면 하나씩 보기 (지금 필터의 제품들 안에서, 그 제품부터)
    const openOne = (key) => {
      if (grp()) k.prefer('');   // 확인할 것이 있는 마켓플레이스의 PDP 부터
      const pick = visible(); if (!pick.length) return;
      const at = Math.max(0, pick.findIndex((u) => k.ukey(u) === key));
      R.alive = false; C.push = true; k.viewer(core, 'all', at, 'review', pick);
    };
    grid.addEventListener('click', (ev) => {
      const t = ev.target.closest('.rv-it'); if (!t) return;
      if (!t.classList.contains('rv-wait') && ev.target.closest('.gd-pdp, .gd-mt')) openOne(t._k);
    });
    grid.addEventListener('keydown', (ev) => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.classList.contains('gd-pdp')) { ev.preventDefault(); openOne(ev.target.closest('.rv-it')._k); } });
    // 일괄: 고른 것 중 할 수 있는 것만 (승인: 준비됨 · 막는 문제 없음 · 삭제 안 됨) — 나머지는 건너뜀 수로
    el.querySelectorAll('[data-b]').forEach((b) => { b.onclick = async () => {
      const rowsOf = (u, a) => k.rowsFor(u, a, null);
      const action = b.dataset.b, elig = paint(), us = elig[action].filter((u) => rowsOf(u, action).length), skipped = sel.size - us.length;
      if (!us.length) return;
      const out = grp() && action === 'ok' ? [...sel].map((x) => unitOf.get(x)).filter((u) => u && canApprove(u) && k.unseen(u).length).length : 0;   // 먼저 열어 볼 것
      const acted = us.flatMap((u) => rowsOf(u, action));
      let opts = action === 'ok' ? { override: true } : null;
      if (share && !(await askName(core))) return;
      if (action === 'changes') { const f = await askChanges(core, { n: us.length }); if (!f) return; opts = { comment: f.comment }; }
      el.querySelectorAll('[data-b]').forEach((x) => { x.disabled = true; });
      const r = await k.act(core, acted, action, opts);
      if (r === true) {
        sel.clear();
        if (action === 'ok' || action === 'remove') setTimeout(() => buCheck(core, us.flat()), 0);
        if (action === 'undo') { toast(core, T.doneN.undo(us.length) + (skipped > 0 ? ' · ' + T.skippedN(skipped) : '')); paint(); return; }
        const msg = T.doneN[action](us.length) + (skipped > out ? ' · ' + T.skippedN(skipped - out) : '') + (out ? ' · ' + UT().openFirst(out) : '');
        const undoable = action === 'remove' || action === 'changes';
        toast(core, msg, undoable ? async () => { if ((await k.act(core, acted, 'undo')) === true) { toast(core, T.doneN.undo(us.length)); paint(); } } : null);
      }
      paint();
    }; });
    const sgB = byId('rvSgB');
    if (sgB) sgB.onclick = () => {
      const us = [...sel].map((x) => unitOf.get(x)).filter(Boolean), rows = us.map(shopeeOf).filter((x) => !grp() || x.channel === 'shopee').map((x) => x.row);
      if (!rows.length || byId('rvSgP')) return;
      let key = 'promotion';
      const p = document.createElement('div'); p.className = 'rv-sgp'; p.id = 'rvSgP'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', SG.title(rows.length));
      p.innerHTML = `<b class="rv-sgt">${e(SG.title(rows.length))}</b><div class="rv-sgs" role="radiogroup">${Object.entries(SG.sec).map(([k2, l]) => `<button type="button" role="radio" data-k="${k2}" aria-checked="${k2 === key}">${e(l)}</button>`).join('')}</div>
        <textarea class="rv-sgx" rows="5" spellcheck="true"></textarea><p class="rv-sgh"></p><p class="rv-sge" hidden></p>
        <div class="rv-sgf"><button type="button" class="clia-btn rv-sgc">${e(SG.cancel)}</button><button type="button" class="clia-btn primary rv-sga">${e(SG.apply(rows.length))}</button></div>`;
      const hint = () => { p.querySelector('.rv-sgh').textContent = SG.hint(SG.sec[key], rows.length); p.querySelectorAll('[data-k]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.k === key))); };
      p.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => { key = b.dataset.k; hint(); }; });
      const close = () => { p.remove(); document.removeEventListener('keydown', esc); sgB.focus(); };
      const esc = (ev) => { if (ev.key === 'Escape') close(); };
      document.addEventListener('keydown', esc);
      p.querySelector('.rv-sgc').onclick = close;
      p.querySelector('.rv-sga').onclick = async (ev) => {
        const go = ev.currentTarget, err = p.querySelector('.rv-sge'); go.disabled = true; err.hidden = true;
        try {
          const r = await core.api(`${C.api}/sgsection`, { rows, section: key, text: p.querySelector('.rv-sgx').value });
          close(); sel.clear(); await k.refresh(core); paint();
          toast(core, [SG.done(r.changed), r.same ? SG.same(r.same) : '', r.skipped && r.skipped.length ? SG.skip(r.skipped.length) : '', r.tooLong ? SG.long(r.tooLong) : ''].filter(Boolean).join(' · '));
        } catch (x) { err.textContent = `${SG.fail}: ${x.message}`; err.hidden = false; go.disabled = false; }
      };
      byId('rvSelBar').before(p); hint(); p.querySelector('.rv-sgx').focus();
    };
    // 다시 준비 중(자동 재시도 · Fix 저장 뒤)인 것이 있으면 2.5초마다
    async function follow() {
      if (R.polling) return; R.polling = true;
      try { while (R.alive && k.ctx().units.some((u) => k.busy(u))) { await sleep(2500); if (!R.alive) break; await k.refresh(core); if (R.alive) paint(); } } finally { R.polling = false; }
    }
    paint();
    R.paint = paint;
    meReady.then(() => { if (!R.alive) return; paint(); if (!live && acct()) buCheck(core, null); });   // 계정을 알면 다시 (역할별 버튼 · 할 일 숫자) · 로그인한 승인자에게는 남은 BU 체크리스트를 (계정 없는 서버는 예전대로 결정한 뒤 · 받기 전에만)
    // AI 확인 중: 바뀌면 바로 (긴 조회 — 그리드와 같은 방식) → 끝나면 Review 로 다시 그림. 그 뒤 다시 준비 중인 것이 있으면 2.5초마다
    (async () => {
      while (R.alive && k.running()) {
        const v0 = k.ctx().job.v, t0 = Date.now();
        await k.refresh(core, true); if (!R.alive) return;
        paint();
        if (!k.running()) { list(core); return; }
        await sleep(k.ctx().job.v !== v0 ? 250 : Date.now() - t0 < 1000 ? 600 : 0);
      }
      follow();
      // 끝난 작업: 다른 사람이 결정하거나 Fix 로 다시 준비를 시작하면 새로고침 없이 (긴 조회 — 바뀔 때만 답한다, 2026-12-10 운영)
      while (R.alive) {
        const v0 = k.ctx().job.v, t0 = Date.now();
        await k.refresh(core, 'all'); if (!R.alive) return;
        if (k.ctx().job.v !== v0) { paint(); follow(); }
        await sleep(Date.now() - t0 < 1000 ? 5000 : 200);   // 예전 서버(바로 답함) · 끊김: 5초 쉬고
      }
    })();
    if (share) paintName(core);
  }
  // 하나씩 보기에서 결정한 뒤 (bulk-check.js) — 공유 링크면 이름을 먼저 물었다
  function decided(core) { setTimeout(() => buCheck(core, null), 0); }

  // ── 공유 (2026-12-01 장혁 피드백): Review 화면 머리 오른쪽, 닫기(X) 바로 옆 아이콘 하나 ──
  //   누르면 이 브라우저에 링크가 있으면 바로 복사 + 짧은 알림, 그리고 작은 팝오버:
  //   주소 + [복사] · 만료일 한 줄 + [링크 끄기](확인 한 번). 링크가 없으면 [링크 만들기]만 (켜진 링크가 서버에만 있으면 만료일 · 링크 끄기도 —
  //   토큰은 서버에 해시로만 있어 다시 보여 줄 수 없다. 새로 만들면 이전 링크는 꺼짐)
  const SHARE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="m8.2 10.8 7.6-4.1M8.2 13.2l7.6 4.1"/></svg>';
  const shareKey = (C) => 'clia-bulk-share-' + C.job.id;
  function savedLink(C) {
    let s = null; try { s = JSON.parse(localStorage.getItem(shareKey(C)) || 'null'); } catch (_) {}
    return s && C.job.share && s.id === C.job.share.id && s.expiresAt > Date.now() ? s : null;
  }
  const ownerCtx = () => { const C = window.BulkCheck && K().ctx(); return C && C.job && C.job.id && !C.share && C.job.check ? C : null; };
  /** 주소가 바뀔 때마다 (BulkNav.patch): Review 단계면 아이콘, 아니면 숨김 */
  function shareIcon(on) {
    let b = document.getElementById('rvShare');
    const C = on && ownerCtx();
    if (!C) { if (b) b.hidden = true; closePop(); return; }
    const T = tr(C.core.L);
    if (!b) {
      b = document.createElement('button'); b.id = 'rvShare'; b.type = 'button'; b.className = 'x rv-shi'; b.innerHTML = SHARE_SVG;
      b.setAttribute('aria-haspopup', 'dialog'); b.setAttribute('aria-expanded', 'false');
      (document.getElementById('bkMin') || document.getElementById('close')).before(b);
      b.onclick = () => (document.getElementById('rvPop') ? closePop() : openShare());
    }
    b.setAttribute('aria-label', T.share); b.title = T.share; b.hidden = false;
  }
  async function openShare() {
    const C = ownerCtx(); if (!C) return;
    renderPop();
    const link = savedLink(C);
    if (link) await copy(C.core, link.url, false);
  }
  function closePop() {
    const p = document.getElementById('rvPop'); if (!p) return;
    p.remove(); document.removeEventListener('pointerdown', popOut, true); document.removeEventListener('keydown', popKey, true);
    const b = document.getElementById('rvShare'); if (b) b.setAttribute('aria-expanded', 'false');
  }
  const popOut = (ev) => { if (!ev.target.closest('#rvPop, #rvShare, .rv-modal')) closePop(); };
  const popKey = (ev) => { if (ev.key === 'Escape' && !document.querySelector('.rv-modal')) { ev.stopPropagation(); closePop(); const b = document.getElementById('rvShare'); if (b) b.focus(); } };
  function renderPop() {
    const C = ownerCtx(); if (!C) return;
    const core = C.core, T = tr(core.L), e = core.esc, link = savedLink(C), on = C.job.share, b = document.getElementById('rvShare');
    let p = document.getElementById('rvPop');
    if (!p) {
      p = document.createElement('div'); p.id = 'rvPop'; p.className = 'rv-pop'; p.setAttribute('role', 'dialog');
      document.body.appendChild(p);
      document.addEventListener('pointerdown', popOut, true); document.addEventListener('keydown', popKey, true);
      b.setAttribute('aria-expanded', 'true');
    }
    p.setAttribute('aria-label', T.share);
    const day = on ? new Intl.DateTimeFormat(core.L, { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(on.expiresAt)) : '';
    p.innerHTML = (link ? `<div class="rv-pl"><input class="rv-pu" id="rvLink" readonly value="${e(link.url)}" aria-label="${e(T.share)}"><button class="dk-act" id="rvCopy" type="button">${e(T.copyB)}</button></div>`
      : `<button class="dk-act pri rv-mk" id="rvMake" type="button">${e(T.makeLink)}</button>`)
      + (on ? `<div class="rv-pe"><span>${e(T.expires(day))}</span><button class="rv-off" id="rvOff" type="button">${e(T.shareOff)}</button></div>` : '')
      + fixPop(C, e, T)
      + (mailOn(C) ? `<div class="rv-pm"><div class="rv-tos" id="rvTo"><input class="rv-tin" id="rvMail" type="email" inputmode="email" autocomplete="email" placeholder="${e(T.mailPh)}" aria-label="${e(T.mailL)}"></div>
        <div class="rv-perr" id="rvMailErr" role="alert"></div><button class="dk-act" id="rvSend" type="button"></button></div>` : '');
    const r = b.getBoundingClientRect(), rtl = document.documentElement.dir === 'rtl';
    Object.assign(p.style, { top: Math.round(r.bottom + 8) + 'px', left: rtl ? Math.max(16, Math.round(r.left)) + 'px' : '', right: rtl ? '' : Math.max(16, Math.round(innerWidth - r.right)) + 'px' });
    const inp = p.querySelector('#rvLink'); if (inp) inp.onfocus = () => inp.select();
    const cp = p.querySelector('#rvCopy'); if (cp) cp.onclick = () => copy(core, link.url, false);
    const mk = p.querySelector('#rvMake'); if (mk) mk.onclick = () => make(core, mk);
    const off = p.querySelector('#rvOff'); if (off) off.onclick = () => turnOff(core, off);
    if (mailOn(C)) bindMail(C, p);
    bindFix(C, p);
    if (!reduced() && !p._shown) { p._shown = true; p.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 160, easing: 'cubic-bezier(.16,1,.3,1)' }); }
  }
  async function copy(core, url, fresh) {
    const T = tr(core.L);
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch (_) {}
    if (!ok) {   // iframe 등에서 클립보드가 막히면 팝오버의 주소 칸을 골라 복사 (안 되면 골라 둔 채로 — 직접 복사)
      const i = document.getElementById('rvLink');
      if (i) { i.focus(); i.select(); try { ok = document.execCommand('copy'); } catch (_) {} }
    }
    if (ok) toast(core, fresh ? T.copiedNew : T.copied);
  }
  async function make(core, btn) {
    const C = ownerCtx(); if (!C) return;
    btn.disabled = true;
    let r;
    try { r = await core.api(`/api/v1/bulk/jobs/${C.job.id}/share`, { by: (() => { try { return sessionStorage.getItem('clia_user') || localStorage.getItem('clia-bulk-mail') || ''; } catch (_) { return ''; } })() }); }
    catch (err) { btn.disabled = false; K().alertLine(core, C.T.err + err.message); return; }
    const fresh = !!C.job.share;   // 켜진 링크가 있었는데 이 브라우저엔 없음 → 새 링크로 바뀜
    const link = { url: location.origin + r.url, id: r.id, expiresAt: r.expiresAt };
    try { localStorage.setItem(shareKey(C), JSON.stringify(link)); } catch (_) {}
    C.job.share = { id: r.id, createdAt: r.createdAt, expiresAt: r.expiresAt };
    renderPop();
    await copy(core, link.url, fresh);
  }
  // ── 수정용 링크 (Fix = Build, 2026-12-08): 작업당 하나 — 받는 사람은 이 작업의 Fix 모드 빌더만 (승인 · 엑셀 받기 없음). 수정 요청이 있을 때만 ──
  const fixKey = (C) => 'clia-bulk-fix-' + C.job.id;
  function savedFix(C) {
    let s = null; try { s = JSON.parse(localStorage.getItem(fixKey(C)) || 'null'); } catch (_) {}
    return s && C.job.fixShare && s.id === C.job.fixShare.id && s.expiresAt > Date.now() ? s : null;
  }
  function fixPop(C, e, T) {
    const on = C.job.fixShare;
    if (!on && !(C.units || []).some((u) => K().isChg(u))) return '';
    const link = savedFix(C);
    return `<div class="rv-pm"><b>${e(T.fixLink)}</b>${link ? `<div class="rv-pl"><input class="rv-pu" id="rvFLink" readonly value="${e(link.url)}" aria-label="${e(T.fixLink)}"><button class="dk-act" id="rvFCopy" type="button">${e(T.copyB)}</button></div>`
      : `<button class="dk-act rv-mk" id="rvFMake" type="button">${e(T.makeLink)}</button>`}${on ? `<div class="rv-pe"><span></span><button class="rv-off" id="rvFOff" type="button">${e(T.shareOff)}</button></div>` : ''}</div>`;
  }
  function bindFix(C, p) {
    const core = C.core, link = savedFix(C);
    const inp = p.querySelector('#rvFLink'); if (inp) inp.onfocus = () => inp.select();
    const cp = p.querySelector('#rvFCopy'); if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(link.url); toast(core, tr(core.L).copied); } catch (_) { inp.focus(); inp.select(); } };
    const mk = p.querySelector('#rvFMake'); if (mk) mk.onclick = async () => {
      mk.disabled = true;
      let r; try { r = await core.api(`/api/v1/bulk/jobs/${C.job.id}/share`, { role: 'fix', by: sender() }); } catch (err) { mk.disabled = false; K().alertLine(core, C.T.err + err.message); return; }
      const l = { url: location.origin + r.url, id: r.id, expiresAt: r.expiresAt };
      try { localStorage.setItem(fixKey(C), JSON.stringify(l)); } catch (_) {}
      C.job.fixShare = { id: r.id, createdAt: r.createdAt, expiresAt: r.expiresAt };
      renderPop();
      try { await navigator.clipboard.writeText(l.url); toast(core, tr(core.L).copied); } catch (_) {}
    };
    const off = p.querySelector('#rvFOff'); if (off) off.onclick = async () => {
      off.disabled = true;
      try { const r = await fetch(`/api/v1/bulk/jobs/${C.job.id}/share?role=fix`, { method: 'DELETE' }); if (!r.ok) throw new Error('HTTP ' + r.status); } catch (err) { off.disabled = false; K().alertLine(core, C.T.err + err.message); return; }
      try { localStorage.removeItem(fixKey(C)); } catch (_) {}
      C.job.fixShare = null; renderPop();
    };
  }
  // ── 이메일로 보내기 (2026-12-01): 받는 사람 칩(쉼표 · 엔터 · 붙여넣기, 최대 10명) + [보내기] — 켜진 링크가 있으면 [새 링크로 보내기] 한 가지 ──
  //   서버가 새 링크를 만들어(이전 링크는 꺼짐) 한 사람에 한 통 (bulk-share.js /share/mail). 입력 중인 받는 사람은 팝오버를 다시 그려도 남는다
  const MAIL_MAX = 10, MAIL_RE = /^[^\s@<>"(),;:\\[\]]+@[^\s@<>"(),;:\\[\]]+\.[a-z]{2,}$/i;
  const MB = { job: '', to: [], bad: new Set(), err: '', busy: false };
  const mailOn = (C) => !!(C.core.S && C.core.S.cfg && C.core.S.cfg.mail);
  const sender = () => { try { return sessionStorage.getItem('clia_user') || name() || ''; } catch (_) { return name(); } };
  function bindMail(C, p) {
    if (MB.job !== C.job.id) Object.assign(MB, { job: C.job.id, to: [], bad: new Set(), err: '' });
    const core = C.core, T = tr(core.L), box = p.querySelector('#rvTo'), inp = p.querySelector('#rvMail'), send = p.querySelector('#rvSend'), errEl = p.querySelector('#rvMailErr');
    const paint = () => {
      box.querySelectorAll('.rv-to').forEach((x) => x.remove());
      for (const m of MB.to) inp.insertAdjacentHTML('beforebegin', `<span class="rv-to${MB.bad.has(m) ? ' rv-bad' : ''}"><span>${core.esc(m)}</span><button type="button" data-m="${core.esc(m)}" aria-label="${core.esc(T.rmMail(m))}">×</button></span>`);
      inp.disabled = MB.busy || MB.to.length >= MAIL_MAX;
      send.textContent = C.job.share ? T.sendNew : T.send2;
      send.disabled = MB.busy || (!MB.to.length && !inp.value.trim());
      errEl.textContent = MB.err; errEl.hidden = !MB.err;
      inp.classList.toggle('rv-bad', MB.err === T.mailBad && !!inp.value.trim());
    };
    const add = () => {
      const parts = inp.value.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean), keep = [];
      MB.err = '';
      for (const m of parts) {
        if (!MAIL_RE.test(m)) { keep.push(m); MB.err = T.mailBad; continue; }
        if (MB.to.includes(m)) continue;
        if (MB.to.length >= MAIL_MAX) { MB.err = T.mailMax; continue; }
        MB.to.push(m);
      }
      inp.value = keep.join(', ');
      paint();
      return !keep.length;
    };
    inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ',' || ev.key === ';') { ev.preventDefault(); add(); }
      else if (ev.key === 'Backspace' && !inp.value && MB.to.length) { MB.bad.delete(MB.to.pop()); paint(); }
    });
    inp.addEventListener('input', () => { if (/[,;\s]/.test(inp.value) && inp.value.trim()) add(); else paint(); });
    inp.addEventListener('blur', () => { if (inp.value.trim()) add(); });
    box.addEventListener('click', (ev) => {
      const x = ev.target.closest('[data-m]');
      if (x) { MB.to = MB.to.filter((m) => m !== x.dataset.m); MB.bad.delete(x.dataset.m); MB.err = ''; paint(); inp.focus(); }
      else if (ev.target === box) inp.focus();
    });
    send.onclick = async () => {
      if (inp.value.trim() && !add()) return;
      if (!MB.to.length) { inp.focus(); return; }
      const by = sender() || await askName(core);   // 보낸 사람 이름 (메일 · 기록) — 처음 한 번 묻고 이 브라우저에
      if (!by) return;
      MB.busy = true; paint();
      let r, d = {};
      try { r = await fetch(`/api/v1/bulk/jobs/${C.job.id}/share/mail`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to: MB.to, by, lang: core.L }) }); d = await r.json().catch(() => ({})); }
      catch (err) { d = { error: err.message }; }
      MB.busy = false;
      if (r && r.ok) {
        const link = { url: location.origin + d.url, id: d.id, expiresAt: d.expiresAt };
        try { localStorage.setItem(shareKey(C), JSON.stringify(link)); } catch (_) {}
        C.job.share = { id: d.id, createdAt: d.createdAt, expiresAt: d.expiresAt };
        Object.assign(MB, { to: (d.failed || []).slice(), bad: new Set(d.failed || []), err: '' });
        toast(core, [T.mailSent(d.sent), d.replaced ? T.mailOff : '', (d.failed || []).length ? T.mailFail(d.failed.length) : ''].filter(Boolean).join(' · '));
        renderPop();
        return;
      }
      if (d.code === 'bad_email') { MB.bad = new Set(d.rejected || []); MB.err = T.mailBad; }
      else if (d.code === 'mail_limit') MB.err = T.mailLimit;
      else if (d.code === 'too_many_recipients') MB.err = T.mailMax;
      else if (d.code === 'mail_failed') { MB.bad = new Set(d.failed || []); MB.err = T.mailFail((d.failed || []).length); }
      else MB.err = C.T.err + (d.error || (r ? 'HTTP ' + r.status : ''));
      if (d.url) {   // 모두 실패해도 새 링크는 만들어졌다 (이전 링크는 꺼짐)
        try { localStorage.setItem(shareKey(C), JSON.stringify({ url: location.origin + d.url, id: d.id, expiresAt: d.expiresAt })); } catch (_) {}
        C.job.share = { id: d.id, createdAt: d.createdAt, expiresAt: d.expiresAt };
        renderPop(); return;
      }
      paint();
    };
    paint();
  }
  async function turnOff(core, btn) {
    const C = ownerCtx(); if (!C) return;
    const T = tr(core.L);
    const ok = await dialog(core, { title: T.offQ, buttons: [{ label: T.cancel, value: false }, { label: T.shareOff, pri: true, value: true }] });
    if (ok !== true) return;
    btn.disabled = true;
    try { const r = await fetch(`/api/v1/bulk/jobs/${C.job.id}/share`, { method: 'DELETE' }); if (!r.ok) throw new Error('HTTP ' + r.status); }
    catch (err) { btn.disabled = false; K().alertLine(core, C.T.err + err.message); return; }
    try { localStorage.removeItem(shareKey(C)); } catch (_) {}
    C.job.share = null;
    renderPop();
    toast(core, T.offDone);
  }

  // ── 공유 링크로 열기 ──
  async function boot(core, token) {
    document.body.classList.add('rv-share');
    // 로그인 먼저 (2026-12-10 장혁님): 계정 기능이 켜져 있으면 공유 링크는 무조건 로그인 — 로그인 · 가입 → 같은 링크로 돌아온다.
    //   승인 대기 · 비밀번호 바꾸기 전 계정은 못 본다 (서버 bulk-share.js gate 도 같은 규칙). 이름만 적고 들어가는 방식은 없앴다.
    //   역할 · 담당 법인도 작업 화면과 같다 (서버 capDenial): 리뷰를 볼 수 없는 계정 · 다른 법인 계정은 「권한 없음」 카드.
    //   임시 비밀번호로 처음 들어온 계정은 비밀번호 바꾸기 화면으로 보냈다가 같은 링크로 (그전에는 「승인 대기」 카드가 떴다)
    const me = await meReady, u = me && me.user, here = encodeURIComponent(location.pathname + location.search);
    if (me && me.accounts !== false && !acct()) {
      if (u && u.status === 'active' && u.mustChange) { location.replace(`/auth/?view=password&lang=${encodeURIComponent(core.L)}&next=${here}`); return; }
      signIn(core, u); return;
    }
    let job;
    try { job = await core.api('/api/v1/share/' + token); }
    catch (err) {
      if (err.code === 'login_required' || err.code === 'pending' || err.code === 'password_change_required') { signIn(core, err.code !== 'login_required'); return; }
      if (err.code === 'forbidden' || err.code === 'corp_forbidden') return denied(core, err.code);
      return dead(core, err.code || 'share_not_found');
    }
    if (core.chTag) core.chTag(job.channel, job.channels);
    paintName(core);
    await window.BulkCheck.resume(core, job, token);
    actIcon(true);
    if (!name()) askName(core);
  }
  // 로그인 카드 자리의 카드들: 로그인 · 가입 / 승인 대기 / 권한 없음. 로그인돼 있는 카드에는 [Log out] 하나 (다른 계정으로 들어갈 수 있게 — 누르면 같은 링크의 로그인 카드)
  function card(core, title, more) {
    const T = tr(core.L), e = core.esc;
    document.querySelector('.body').classList.add('hidden');
    let el = document.getElementById('rvSign');
    if (!el) { el = document.createElement('div'); el.id = 'rvSign'; el.className = 'rv-dead'; document.querySelector('.body').after(el); }
    el.innerHTML = `<div class="ck-card rv-dcard"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg><b>${e(title)}</b>${more != null ? more : `<button class="clia-btn" id="rvOut" type="button">${e(T.logout)}</button>`}</div>`;
    const out = el.querySelector('#rvOut');
    if (out) out.onclick = async () => { out.disabled = true; try { await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'same-origin' }); } catch (_) {} if (window.CliaGate) window.CliaGate.forget(); location.reload(); };
  }
  function signIn(core, waiting) {
    const T = tr(core.L), e = core.esc, q = `lang=${encodeURIComponent(core.L)}&next=${encodeURIComponent(location.pathname + location.search)}`;
    if (waiting) return card(core, T.pendT);
    card(core, T.signT, `<a class="clia-btn primary" href="/auth/?view=login&${q}">${e(T.signIn)}</a><a class="clia-btn" href="/auth/?view=signup&${q}">${e(T.signUp)}</a>`);
  }
  function denied(core, code) {
    const T = tr(core.L), e = core.esc, a = acct(), why = a && a.needsCorp ? T.noCorp : code === 'corp_forbidden' ? T.corpDenied : '';
    card(core, T.noAccess, `${why ? `<span class="rv-hm">${e(why)}</span>` : ''}<button class="clia-btn" id="rvOut" type="button">${e(T.logout)}</button>`);
  }
  function dead(core, code) {
    const T = tr(core.L), e = core.esc;
    document.querySelector('.body').classList.add('hidden');
    const ck = document.getElementById('ck'); if (ck) ck.remove();
    const st = document.getElementById('ckSteps'); if (st) st.remove();
    let el = document.getElementById('rvDead');
    if (!el) { el = document.createElement('div'); el.id = 'rvDead'; el.className = 'rv-dead'; document.querySelector('.body').after(el); }
    el.innerHTML = `<div class="ck-card rv-dcard" role="alert"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1"/><path d="M14 10a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1"/><path d="M4 4l16 16"/></svg><b>${e(T[code] || T.share_not_found)}</b></div>`;
  }

  window.BulkReview = { toast, actIcon, me: meP, meReady, meLoaded: () => meDone, account: acct, can, fixJob, openFix, ckOpenBus, list, boot, dead, denied, visible, guardDownload, dlButton, pickDl, askChanges, events, historyHtml, changeHtml, name, decided, ensureName: (core) => askName(core, false), _matches: matches, _stateOf: stateOf };
})();
