/**
 * status.js — 요청 콘텐츠 상태 한 곳 (2026-12-18, Home G 안)
 * 서버(campaigns-store.js · require)와 화면(campaign/index.html · <script> → window.CliaStatus)이 같이 쓴다.
 * 상태는 요청이 아니라 콘텐츠마다 있다 (shopinshop · gallery · banner · pdp).
 *   label  = 화면 말 (칩 · 상태 칸)
 *   tone   = 칩 색 (clia-ui.css .clia-tone-*, Design System status 토큰) — neutral · info · warning · error · success
 *   turn   = 지금 누구 차례 (requester · producer · null = 끝)
 *   hint   = 상태 칸 아래 한 줄 (보는 사람별)
 *   act    = 차례인 사람의 버튼 말
 */
(function (root) {
  const ORDER = ['not_started', 'in_progress', 'in_review', 'changes', 'approved'];
  const S = {
    not_started: { label: 'Not started', tone: 'neutral', turn: 'producer', act: 'Start',
      hint: { requester: 'Agency has not opened it', producer: 'New, start it' } },
    in_progress: { label: 'In progress', tone: 'info', turn: 'producer', act: 'Continue',
      hint: { requester: 'Agency is making it', producer: 'You are making it' } },
    in_review: { label: 'In review', tone: 'warning', turn: 'requester', act: 'Review',
      hint: { requester: 'Sent to you to check', producer: 'Requester is checking' } },
    changes: { label: 'Changes requested', tone: 'error', turn: 'producer', act: 'Fix',
      hint: { requester: 'Agency is fixing it', producer: 'Fix and resend' } },
    approved: { label: 'Approved', tone: 'success', turn: null, act: '',
      hint: { requester: 'Finished', producer: 'Finished' } },
  };
  /** 그 사람 차례인 상태들 */
  const mine = (role) => ORDER.filter((k) => S[k].turn === role);
  /** 칩 말: 초안이 있으면 Draft saved · 검수/승인은 버전 번호까지 */
  function label(ct) {
    const s = S[ct.status]; if (!s) return String(ct.status || '');
    const v = (ct.versions || [])[(ct.versions || []).length - 1];
    if (ct.status === 'in_progress' && (ct.draft || []).length) return 'Draft saved';
    if ((ct.status === 'in_review' || ct.status === 'approved') && v && v.n) return `${s.label} · v${v.n}`;
    return s.label;
  }
  /** 다음 단계: 내 차례면 { act }, 아니면 { wait } */
  function next(status, role) {
    const s = S[status]; if (!s) return { wait: '' };
    if (s.turn === role) return { act: s.act };
    if (!s.turn) return { wait: 'Done' };
    return { wait: s.turn === 'producer' ? "Agency's turn" : "Requester's turn" };
  }
  const API = { ORDER, S, BLOCKING: mine('producer'), mine, label, next };
  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.CliaStatus = API;
})(typeof window !== 'undefined' ? window : globalThis);
