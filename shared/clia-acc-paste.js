/**
 * shared/clia-acc-paste.js — 계정 여러 개 한 번에 만들기: 붙여넣은 메일 → 줄 (2026-12-15 장혁님)
 *   어드민 계정 화면 (admin/accounts/) 과 테스트 (tests/accounts-bulk-set.test.cjs) 가 같이 쓴다.
 *   한 줄에 하나 — 앞뒤 공백 · 쉼표 · 세미콜론 · 「이름 <메일>」 도 받는다. 빈 줄 = 그룹 나눔 (빈 줄이 여러 개여도 한 번).
 *   이름: 메일 앞부분을 . _ - 로 나눠 첫 토큰 = First, 마지막 = Last · 숫자 빼기 · 첫 글자 대문자 (xavier1.chang → Xavier / Chang). 토큰이 하나면 Last 는 빈칸.
 *   비밀번호 규칙은 auth/store.js pwProblem 과 같다 (서버가 다시 본다).
 */
(function (root) {
  const EMAIL_RE = /^[^\s@<>"(),;:\\[\]]+@[^\s@<>"(),;:\\[\]]+\.[a-z]{2,}$/i;   // auth/store.js EMAIL_RE
  const PW_MIN = 10, PW_MAX = 200;   // auth/store.js
  const MAX_ROWS = 100;   // 한 번에 최대 100줄
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
  const words = (s) => String(s || '').split(/[._\-\s]+/).map((x) => x.replace(/[0-9]+/g, '')).filter(Boolean);
  /** 메일 (또는 「이름 <메일>」 의 이름) → { first, last } */
  function nameOf(email, display) {
    const w = display ? words(display) : words(String(email || '').split('@')[0].split('+')[0].toLowerCase());
    return { first: cap(w[0] || ''), last: w.length > 1 ? cap(w[w.length - 1]) : '' };
  }
  /** 한 조각 → { email, first, last, ok } | null (빈 조각) */
  function piece(raw) {
    let s = String(raw || '').trim().replace(/^["']+|["']+$/g, '').trim();
    if (!s) return null;
    let display = '';
    const m = s.match(/^(.*?)<\s*([^<>]+?)\s*>\s*$/);
    if (m) { display = m[1].trim().replace(/^["']+|["']+$/g, '').trim(); s = m[2]; }
    s = s.replace(/^mailto:/i, '').trim().toLowerCase();
    const n = nameOf(s, display);
    return { email: s, first: n.first, last: n.last, ok: EMAIL_RE.test(s) && s.length <= 254 };
  }
  /** 붙여넣은 글 → { groups: [[row…]…], dup: [메일…], over: 넘친 수 } — 같은 메일은 처음 것만, 100줄까지 */
  function parse(text, { max = MAX_ROWS, skip = [] } = {}) {
    const groups = [], dup = [], seen = new Set(skip.map((x) => String(x).toLowerCase()));
    let cur = [], n = 0, over = 0;
    for (const line of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
      if (!line.trim()) { if (cur.length) { groups.push(cur); cur = []; } continue; }
      for (const part of line.split(/[,;]+/)) {
        const r = piece(part); if (!r) continue;
        if (seen.has(r.email)) { dup.push(r.email); continue; }
        if (n >= max) { over++; continue; }
        seen.add(r.email); cur.push(r); n++;
      }
    }
    if (cur.length) groups.push(cur);
    return { groups, dup, over };
  }
  function pwProblem(pw, email) {
    const s = String(pw || '');
    if (s.length < PW_MIN) return 'password_short';
    if (s.length > PW_MAX) return 'password_long';
    if (s.trim().toLowerCase() === String(email || '').trim().toLowerCase()) return 'password_is_email';
    return null;
  }
  // 관리자가 정하는 비밀번호는 빈칸만 막는다 (auth/store.js adminPwProblem, 2026-12-15)
  const adminPwProblem = (pw) => (String(pw == null ? '' : pw).trim() ? null : 'password_required');
  const api = { parse, nameOf, pwProblem, adminPwProblem, EMAIL_RE, PW_MIN, MAX_ROWS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CliaAccPaste = api;
})(typeof window !== 'undefined' ? window : globalThis);
