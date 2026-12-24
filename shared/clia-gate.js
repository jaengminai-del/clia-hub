/* clia-gate.js — 새로고침 깜빡임 막기 (2026-12-10). 로그인 확인하는 화면은 전부 <head> 맨 앞에서 이 파일 하나를 읽는다.
   원칙: 로그인 여부를 모르는 동안에는 로그인 카드도, 빈 목록 · 「0」 숫자도 그리지 않는다.
   1) 로그인 확인 (허브처럼 로그인 카드가 있는 화면 — <script src="/shared/clia-gate.js" data-auth>)
      · 읽자마자 /api/v1/auth/me 를 부르고(CliaGate.me()), 결과가 날 때까지 로그인 카드(.clia-login)를 숨긴다.
      · 지난번에 로그인돼 있었으면(sessionStorage clia_gate=in) 앱 뼈대는 바로 보인다. 처음이거나 로그아웃 상태였으면 화면 전체를 숨긴다.
      · 화면이 결과를 알리면 CliaGate.done('in' | 'out') — 'out' 일 때만 로그인 카드가 보인다.
      · /me 가 끝내 안 오면(네트워크) WAIT_MS 뒤 그냥 연다 — 허브는 그때 로그인 카드가 보인다. 영영 빈 화면으로 두지 않는다.
   2) 데이터 기다리기 (모든 화면): 데이터로 채우는 칸에 data-await="이름" → 그 칸은 CliaGate.ready('이름') 전까지 안 보인다(자리는 그대로).
      불러오기가 실패해도 ready 를 부른다(오류 문구가 보이게). 끝내 안 부르면 WAIT_MS 뒤 연다.
   새 화면도 이 둘만 쓰면 된다. 공유 링크(/bulk/s/ · /bulk/f/) · 로그인/가입(/auth/) 화면은 읽지 않는다 — 지금 그대로. */
(function () {
  if (window.CliaGate) return;
  var WAIT_MS = 6000, KEY = 'clia_gate', root = document.documentElement;
  var script = document.currentScript, auth = !!(script && script.hasAttribute('data-auth'));
  var st = document.createElement('style');
  st.textContent = 'html.cg-auth .clia-login{display:none!important}html.cg-auth.cg-cold body{opacity:0;pointer-events:none}html:not(.cg-open) [data-await]:not(.cg-ready){visibility:hidden}';
  (document.head || root).appendChild(st);
  var seen = ''; try { seen = sessionStorage.getItem(KEY) || ''; } catch (_) {}
  var mePromise = null, decided = false;
  function me(fresh) {
    if (!mePromise || fresh) mePromise = fetch('/api/v1/auth/me', { credentials: 'same-origin', cliaGrace: 0 }).then(function (r) { return r.json(); });
    return mePromise;
  }
  function open() { root.classList.remove('cg-auth', 'cg-cold'); }
  function done(state) {
    decided = true; if (state !== 'in') pastDrop();
    try { sessionStorage.setItem(KEY, state === 'in' ? 'in' : 'out'); } catch (_) {}
    open();
  }
  function ready(name) {
    var els = document.querySelectorAll('[data-await="' + name + '"]');
    for (var i = 0; i < els.length; i++) els[i].classList.add('cg-ready');
  }
  // 3) 지난 업로드 미리 받기 (2026-12-24 장혁님 「누르면 바로 보이게」): 허브가 벌크를 열기 전에, 벌크 화면은 스크립트를 다 받기 전에 부른다.
  //    받은 목록은 이 탭에만 기억(sessionStorage) → 벌크 화면이 그것을 바로 그리고 새 목록으로 바꾼다. 로그아웃하면 지운다
  var PAST = 'clia-past ', jobs = {};
  function past(country, channel) {
    var u = '/api/v1/bulk/jobs?country=' + encodeURIComponent(country) + '&channel=' + channel;
    if (!jobs[u]) {
      jobs[u] = fetch(u, { credentials: 'same-origin' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (d) { pastKeep(u, d); return d; });
      jobs[u].catch(function () {}).then(function () { setTimeout(function () { delete jobs[u]; }, 0); });
    }
    return jobs[u];
  }
  function pastKeep(u, d) { try { sessionStorage.setItem(PAST + u, JSON.stringify(d)); } catch (_) {} }
  function pastSeen(u) { try { return JSON.parse(sessionStorage.getItem(PAST + u)); } catch (_) { return null; } }
  function pastDrop() { try { Object.keys(sessionStorage).forEach(function (k) { if (k.indexOf(PAST) === 0) sessionStorage.removeItem(k); }); } catch (_) {} }
  (function () {   // 벌크 화면의 첫 화면(작업 · 공유 링크가 아님)이면 지금 부른다
    if (location.pathname.replace(/index\.html$/, '') !== '/bulk/') return;
    var q = new URLSearchParams(location.search), c = String(q.get('corp') || '').toLowerCase(), ch = q.get('channel');
    if (/^[a-z]{2}$/.test(c) && /^(shopee|lazada|tiktok|all)$/.test(ch || '') && !q.get('job') && !q.get('upload') && !q.get('clinic') && !q.get('add')) window.CliaPast = past(c, ch);
  })();
  if (auth) {
    root.classList.add('cg-auth');
    if (seen !== 'in') root.classList.add('cg-cold');
    me().catch(function () {});
  }
  // 끝내 아무도 안 알리면 연다 (/me · 데이터가 안 와도 화면이 영영 비지 않게)
  setTimeout(function () { if (!decided) open(); root.classList.add('cg-open'); }, WAIT_MS);
  window.CliaGate = { me: me, done: done, ready: ready, past: past, pastSeen: pastSeen, pastKeep: pastKeep, forget: function () { pastDrop(); try { sessionStorage.removeItem(KEY); } catch (_) {} } };
})();
