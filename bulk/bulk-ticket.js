/* bulk-ticket.js — 요청 티켓에서 연 벌크 (2026-12-03, ?ticket=CLIA-12 · requests-flow.js)
   벌크 머리 줄에만: 키 · 상태 태그(Clinic 태그와 같은 .ch) + 기한 · 승인자 + [View ticket] [Request approval] (알약 버튼 .pill). 그 밖의 벌크 화면은 그대로.
   머리 줄은 Check · Review 화면에서도 보인다 (.body 가 숨어도). 상태는 서버가 바꾼다 (준비 시작 → In Progress, Review 의 승인 · 수정 요청 → 저절로) — 15초마다 다시 읽는다 */
(function () {
  const TX = {
    en: { view: 'View ticket', submit: 'Request approval', due: 'Due', approver: 'Approver', sent: 'Approval requested.',
      status: { todo: 'To Do', in_progress: 'In Progress', in_review: 'In Review', changes_requested: 'Changes Requested', approved: 'Approved', done: 'Done' } },
    ko: { view: '티켓 보기', submit: '승인 요청', due: '기한', approver: '승인자', sent: '승인을 요청했어요.',
      status: { todo: '해야 할 일', in_progress: '진행 중', in_review: '검토 중', changes_requested: '수정 요청', approved: '승인됨', done: '완료' } },
    th: { view: 'ดูคำขอ', submit: 'ขออนุมัติ', due: 'กำหนดส่ง', approver: 'ผู้อนุมัติ', sent: 'ส่งคำขออนุมัติแล้ว',
      status: { todo: 'ต้องทำ', in_progress: 'กำลังทำ', in_review: 'กำลังตรวจ', changes_requested: 'ขอแก้ไข', approved: 'อนุมัติแล้ว', done: 'เสร็จแล้ว' } },
    de: { view: 'Anfrage ansehen', submit: 'Freigabe anfragen', due: 'Fällig', approver: 'Freigabe durch', sent: 'Freigabe angefragt.',
      status: { todo: 'Zu erledigen', in_progress: 'In Arbeit', in_review: 'In Prüfung', changes_requested: 'Änderungen angefragt', approved: 'Freigegeben', done: 'Fertig' } },
    ar: { view: 'عرض الطلب', submit: 'طلب الموافقة', due: 'الاستحقاق', approver: 'المعتمِد', sent: 'تم طلب الموافقة.',
      status: { todo: 'للتنفيذ', in_progress: 'قيد التنفيذ', in_review: 'قيد المراجعة', changes_requested: 'مطلوب تعديلات', approved: 'تمت الموافقة', done: 'تم' } },
  };
  let C = null, T = TX.en, timer = 0, note = '';
  const $ = (id) => document.getElementById(id);
  const get = async () => {
    const r = await fetch('/api/v1/requests/' + encodeURIComponent(C.ticket));
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.code || 'HTTP ' + r.status), { status: r.status });
    return d.issue;
  };
  const hide = () => ['tkTag', 'tkMeta', 'tkView', 'tkSubmit'].forEach((id) => $(id).classList.add('hidden'));
  function draw(i) {
    const due = i.duedate ? new Intl.DateTimeFormat(C.L, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(i.duedate + 'T00:00:00Z')) : '';
    $('tkTag').textContent = `${i.key} · ${T.status[i.status] || i.status}`;
    $('tkTag').title = i.summary;
    $('tkMeta').textContent = note || [due && `${T.due} ${due}`, i.approver && `${T.approver} ${i.approver.displayName}`].filter(Boolean).join(' · ');
    $('tkView').textContent = T.view;
    $('tkSubmit').textContent = T.submit;
    $('tkSubmit').disabled = false;
    ['tkTag', 'tkMeta', 'tkView'].forEach((id) => $(id).classList.remove('hidden'));
    $('tkSubmit').classList.toggle('hidden', !(i.can && i.can.submit));
  }
  async function refresh() {
    clearTimeout(timer);
    let i = null;
    try { i = await get(); draw(i); } catch (e) { if (e.status === 404 || e.status === 401) { hide(); return null; } }
    timer = setTimeout(() => { if (!document.hidden) refresh(); else refresh.later = true; }, 15000);
    return i;
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && refresh.later) { refresh.later = false; refresh(); } });
  function bind() {
    $('tkView').onclick = () => { location.href = `/requests/?key=${encodeURIComponent(C.ticket)}${C.L === 'en' ? '' : '&lang=' + C.L}`; };
    $('tkSubmit').onclick = async () => {
      $('tkSubmit').disabled = true;
      try {
        const r = await fetch(`/api/v1/requests/${encodeURIComponent(C.ticket)}/submit`, { method: 'POST' });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.code || 'HTTP ' + r.status);
        note = T.sent; draw(d.issue);
      } catch (_) { refresh(); }
    };
  }
  window.BulkTicket = {
    /** 티켓 줄을 그리고 티켓을 돌려준다 (없거나 볼 수 없으면 null) */
    boot(core) {
      C = core; T = TX[core.L] || TX.en;
      bind();
      return refresh();
    },
    refresh: () => (C ? refresh() : null),
  };
})();
