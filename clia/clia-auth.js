/* clia-auth.js — 허브 로그인 · 역할별 메뉴 (2026-12-02, auth/)
   ACCOUNTS off (서버 기본, 2026-12-03 — /me 가 accounts:false): 아무것도 바꾸지 않는다 = #144 이전 시연 로그인 그대로
     (「Demo mode」 안내 · 예전 오류 문구 · /api/v1/auth/login 을 부르지 않음 · 계정 동그라미 · 계정 관리 메뉴 · 첫 로그인 프로필 고르기 없음).
   아래는 ACCOUNTS=on 일 때.
   AUTH_MODE=off (기본): 지금과 똑같이 시연 로그인. 다만 /auth/ 에서 관리자로 로그인해 두었으면 [Admin] 메뉴(→ /admin/accounts/)가 보인다.
   soft · on: 허브 로그인 카드(그대로)를 진짜 로그인으로 — 메일 + 비밀번호, [가입] · [비밀번호를 잊었어요] 는 /auth/.
     법인은 계정의 담당 법인에서 (여럿이면 위 법인 버튼으로 바꾼다 · 전체 법인 역할은 모든 법인). 승인 대기 계정은 /auth/ 안내로.
     메뉴는 역할을 따른다: Review(review.read) · Archive(archive.read) · 벌크 버튼(bulk.run) · 크롤 칸(crawl) · 제품 목록(read) · Admin(admin, 승인 대기 수 — 2026-12-10 「계정 관리」→「Admin」: 이 메뉴가 곧 어드민 화면).
     화면에서 숨기는 것은 편의일 뿐 — 막는 것은 서버(auth/guard.js). */
(function () {
  const TX = {
    en: { accounts: 'Admin', signup: 'Create an account', forgot: 'Forgot password?', pw: 'Change password', corp: 'Corporation', bad: 'Check your email and password.', locked: 'Too many tries. Try again in 15 minutes.', suspended: 'This account is suspended. Ask an admin.', fail: 'Could not sign in. Try again.', denied: 'No access to this page' },
    ko: { accounts: '관리자', signup: '가입', forgot: '비밀번호를 잊었어요', pw: '비밀번호 바꾸기', corp: '법인', bad: '메일과 비밀번호를 확인해 주세요.', locked: '시도가 너무 많아요. 15분 뒤에 다시 해 주세요.', suspended: '중지된 계정이에요. 관리자에게 문의해 주세요.', fail: '로그인하지 못했어요. 다시 해 주세요.', denied: '이 화면을 볼 권한이 없어요' },
    th: { accounts: 'ผู้ดูแลระบบ', signup: 'สร้างบัญชี', forgot: 'ลืมรหัสผ่าน?', pw: 'เปลี่ยนรหัสผ่าน', corp: 'บริษัทในเครือ', bad: 'โปรดตรวจสอบอีเมลและรหัสผ่าน', locked: 'ลองหลายครั้งเกินไป โปรดลองอีกครั้งใน 15 นาที', suspended: 'บัญชีนี้ถูกระงับ โปรดติดต่อผู้ดูแล', fail: 'เข้าสู่ระบบไม่ได้ โปรดลองอีกครั้ง', denied: 'ไม่มีสิทธิ์เข้าหน้านี้' },
    de: { accounts: 'Admin', signup: 'Konto erstellen', forgot: 'Passwort vergessen?', pw: 'Passwort ändern', corp: 'Landesgesellschaft', bad: 'Bitte E-Mail und Passwort prüfen.', locked: 'Zu viele Versuche. In 15 Minuten erneut versuchen.', suspended: 'Dieses Konto ist gesperrt. Bitte an einen Admin wenden.', fail: 'Anmeldung fehlgeschlagen. Bitte erneut versuchen.', denied: 'Kein Zugriff auf diese Seite' },
    ar: { accounts: 'الإدارة', signup: 'إنشاء حساب', forgot: 'نسيت كلمة المرور؟', pw: 'تغيير كلمة المرور', corp: 'الشركة التابعة', bad: 'تحقق من البريد وكلمة المرور.', locked: 'محاولات كثيرة. حاول بعد 15 دقيقة.', suspended: 'هذا الحساب موقوف. تواصل مع المسؤول.', fail: 'تعذّر تسجيل الدخول. حاول مرة أخرى.', denied: 'لا يمكنك الوصول إلى هذه الصفحة' },
  };
  const L = () => { const l = typeof _txLang === 'function' ? _txLang() : 'en'; return TX[l] ? l : 'en'; };
  const t = (k) => (TX[L()] || TX.en)[k] || TX.en[k];
  const $ = (id) => document.getElementById(id);
  let ME = { mode: 'off', user: null };
  const real = () => ME.mode !== 'off';
  const off = () => ME.accounts === false;   // 계정 기능 꺼짐 (ACCOUNTS off)
  const active = () => !!(ME.user && ME.user.status === 'active' && !ME.user.mustChange);
  const can = (cap) => active() && (ME.user.caps || []).includes(cap);
  // 역할에 없는 버튼 숨기기 (2026-12-10): 로그인한 계정에 그 권한이 없을 때만 참 — 계정 꺼짐 · 시연 로그인은 늘 거짓 (지금 그대로)
  const lacks = (cap) => !off() && active() && !(ME.user.caps || []).includes(cap);
  const roleCss = () => { for (const c of ['crawl', 'build']) document.body.classList.toggle('no-' + c, lacks(c)); };
  const allowed = () => (!active() ? [] : ME.user.all ? Object.keys(CORPS) : (ME.user.corps || []).filter((c) => CORPS[c]));
  const safeNext = () => { const n = new URLSearchParams(location.search).get('next') || ''; return /^\/(?!\/)\S*$/.test(n) && !/^\/clia\/?(\?|$)/.test(n) ? n : ''; };

  // /me 는 shared/clia-gate.js 가 <head> 에서 먼저 불러 둔다 (2026-12-10 — 2MB 를 다 읽은 뒤에야 묻던 것을 앞당김). 로그인 직후처럼 새로 물을 때는 fresh
  async function me(fresh) {
    try { ME = await (window.CliaGate ? window.CliaGate.me(fresh) : fetch('/api/v1/auth/me', { credentials: 'same-origin' }).then((r) => r.json())); } catch (_) { ME = { mode: 'off', user: null }; }
    try { sessionStorage.setItem('clia_auth_mode', ME.mode || 'off'); } catch (_) {}
    if (!off()) { window.cliaAccountsOn = true; const h = document.querySelector('#loginView .clia-login-hint'); if (h) h.hidden = true; }   // 계정이 켜져 있으면 시연 안내 · 문구 없이 (2026-12-02 그대로)
    return ME;
  }
  // 허브 로그인 카드를 진짜 로그인으로 (모양은 그대로): 법인 칸 · 시연 안내 대신 [가입] · [비밀번호를 잊었어요]
  function realCard() {
    const sel = $('loginCorp'); if (sel) sel.closest('.clia-field').hidden = true;
    const hint = document.querySelector('#loginView .clia-login-hint'); if (hint) hint.hidden = true;
    const card = document.querySelector('#loginView .clia-login-card');
    if (card && !$('loginLinks')) {
      const q = 'lang=' + encodeURIComponent(L()) + (safeNext() ? '&next=' + encodeURIComponent(safeNext()) : '');
      card.insertAdjacentHTML('beforeend', `<div class="clia-login-links" id="loginLinks">${ME.signup === false ? '' : `<a class="clia-link" id="loginSignup" href="/auth/?view=signup&${q}"></a>`}<a class="clia-link" id="loginForgot" href="${ME.peer ? ME.peer + '/auth/?view=forgot&lang=' + encodeURIComponent(L()) : '/auth/?view=forgot&' + q}"></a></div>`);   // 가입 없음(초대제) · staging 은 비밀번호를 운영(계정 원본)에서
    }
    if ($('loginSignup')) $('loginSignup').textContent = t('signup');
    if ($('loginForgot')) $('loginForgot').textContent = t('forgot');
  }
  async function realLogin() {
    const err = $('loginErr'), email = $('loginId').value.trim(), password = $('loginPw').value;
    err.textContent = '';
    const r = await fetch('/api/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { err.textContent = t(d.code === 'bad_login' ? 'bad' : d.code === 'locked' || d.code === 'rate_limited' ? 'locked' : d.code === 'suspended' ? 'suspended' : 'fail'); return; }
    if (d.user && (d.user.status === 'pending' || d.user.mustChange)) { location.href = '/auth/?lang=' + L() + (safeNext() ? '&next=' + encodeURIComponent(safeNext()) : ''); return; }
    await me(true); enter(true);
  }
  // 로그인한 계정으로 허브 열기: 법인 · 메뉴 · (있으면) 가려던 화면으로
  function enter(fresh) {
    const al = allowed();
    if (!al.length) { go('/auth/?denied=corp_forbidden'); return; }
    let c = ''; try { c = sessionStorage.getItem('clia_corp') || ''; } catch (_) {}
    CORP = al.includes(c) ? c : al[0];
    try { sessionStorage.setItem('clia_corp', CORP); sessionStorage.setItem('clia_user', ME.user.name || ME.user.email); } catch (_) {}
    const lv = $('loginView'); lv.classList.add('hidden');
    if (window.CliaGate) window.CliaGate.done('in');
    const n = safeNext(); if (n && fresh) { go(n); return; }
    applyCorpUI(); if (typeof renderList === 'function') renderList(); if (fresh && typeof loadCrawledProducts === 'function') loadCrawledProducts();
    if (!can('read')) { if (can('review.read') && REVIEW_PAGE_ON() && SL_CORPS.includes(CORP)) openReview(); else if (can('archive.read') && SL_CORPS.includes(CORP)) openArchive(); }
  }
  // 역할별 메뉴 (applyCorpUI 뒤에)
  function menus() {
    if (off()) return;
    const rail = document.querySelector('.clia-rail-bottom');
    let acc = $('railAccounts');
    const admin = can('accounts');
    if (admin && !acc && rail) {
      rail.insertAdjacentHTML('beforebegin', `<button class="clia-rail-item" id="railAccounts" type="button" onclick="location.href='/admin/accounts/?lang='+encodeURIComponent(document.documentElement.lang||'en')"><svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.6.8 2.6 2.6 3 5.2"/></svg><span id="railAccountsL"></span><b class="clia-rail-badge" id="railAccountsN" hidden></b><i class="clia-rail-dot" id="railAccountsDot" hidden></i></button>`);
      acc = $('railAccounts');
    }
    if (acc) {
      acc.hidden = !admin;
      $('railAccountsL').textContent = t('accounts'); acc.title = t('accounts');
      const n = ME.pending || 0, b = $('railAccountsN');
      b.hidden = !n; b.textContent = n; $('railAccountsDot').hidden = !n;
      acc.setAttribute('aria-label', t('accounts') + (n ? ` (${n})` : ''));
    }
    roleCss();
    if (!active()) return;   // 계정으로 로그인했을 때만 역할별 메뉴 · 법인 바꾸기 (off 여도)
    const show = (el, on) => { if (el) el.style.display = on ? '' : 'none'; };
    show($('railReview'), can('review.read') && REVIEW_PAGE_ON() && SL_CORPS.includes(CORP));   // REVIEW_PAGE_ON: shared/clia-flags.js
    show($('railArchive'), can('archive.read') && SL_CORPS.includes(CORP));
    show($('bulkRow'), can('bulk.run') && SL_CORPS.includes(CORP));
    const crawl = document.querySelector('.crawl-url-row'); show(crawl, can('crawl'));
    const left = document.querySelector('.wrap > .left'); show(left, can('read'));
    // 내 계정 (2026-12-02): 위 오른쪽 동그라미 → 작은 창 (shared/clia-account.js)
    if (window.CliaAccount) {
      const onChange = (u) => { ME.user = { ...ME.user, ...u }; window.CliaAccount.mount($('tbAvatar'), ME, { lang: L(), onLogout: () => window.cliaLogout(), onChange }); };
      window.CliaAccount.mount($('tbAvatar'), ME, { lang: L(), onLogout: () => window.cliaLogout(), onChange: (u) => { ME.user = { ...ME.user, ...u }; } });
      window.CliaAccount.firstRun(ME, { lang: L(), onChange });   // 처음 로그인: 프로필 사진 고르기 (한 번)
    }
    corpSwitch();
  }
  // 담당 법인이 여럿이면 위 법인 버튼으로 바꾼다. 하나면 글자만 — 언어는 옆의 따로 있는 버튼 (2026-12-24)
  function corpSwitch() {
    const al = allowed(), tb = $('tbCorp'); if (!tb) return;
    let w = tb.closest('.ddw');
    if (al.length > 1 && !w) { w = document.createElement('span'); w.className = 'ddw'; tb.before(w); w.appendChild(tb); }
    tb.disabled = al.length < 2;
    if (al.length > 1) tb.setAttribute('aria-haspopup', 'menu'); else tb.removeAttribute('aria-haspopup');
  }
  document.addEventListener('click', (ev) => {
    const tb = ev.target.closest && ev.target.closest('#tbCorp');
    const pop = $('corpPop');
    if (pop && !ev.target.closest('#corpPop')) { pop.remove(); if (tb) { ev.stopPropagation(); ev.preventDefault(); return; } }
    if (!tb || !active() || allowed().length < 2) return;
    ev.stopPropagation(); ev.preventDefault();
    const box = document.createElement('div'); box.className = 'ddpop'; box.id = 'corpPop'; box.setAttribute('role', 'menu');
    box.innerHTML = `<div class="gh">${t('corp')}</div>` + allowed().map((c) => `<button class="opt" type="button" role="menuitemradio" aria-checked="${c === CORP}" data-c="${c}"><span class="cb${c === CORP ? ' on' : ''}"></span>${corpLabel(c)}</button>`).join('');
    tb.closest('.ddw').appendChild(box);
    box.querySelectorAll('[data-c]').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); CORP = b.dataset.c; try { sessionStorage.setItem('clia_corp', CORP); } catch (_) {} box.remove(); applyCorpUI(); if (typeof cliaGoHome === 'function') cliaGoHome(); if (typeof loadCrawledProducts === 'function') loadCrawledProducts(); }; });
  }, true);

  // 허브 함수 바꿔 끼우기 (전역 함수 — onclick 이 부르는 이름 그대로)
  const demoLogin = window.cliaLogin, demoLogout = window.cliaLogout, baseApply = window.applyCorpUI;
  window.applyCorpUI = function () { baseApply(); menus(); };
  // off (2026-12-02 피드백): 계정이 있는 메일 · 비밀번호면 그 계정으로 (관리자는 위 국기 버튼으로 모든 법인), 아니면 지금처럼 시연 로그인
  async function offLogin() {
    const email = $('loginId').value.trim(), password = $('loginPw').value;
    if (email && password) {
      try {
        const r = await fetch('/api/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
        if (r.ok) { const d = await r.json().catch(() => ({})); if (d.user && (d.user.status === 'pending' || d.user.mustChange)) { location.href = '/auth/?lang=' + L(); return; } await me(true); if (active()) { enter(true); return; } }
      } catch (_) {}
    }
    return demoLogin();
  }
  window.cliaLogin = function () { return off() ? demoLogin() : real() ? realLogin() : offLogin(); };
  window.cliaLogout = async function () {
    if (ME.user) { try { await fetch('/api/v1/auth/logout', { method: 'POST' }); } catch (_) {} ME.user = null; const a = $('railAccounts'); if (a) a.hidden = true; if (window.CliaAccount) window.CliaAccount.unmount($('tbAvatar')); roleCss(); }
    demoLogout();
    if (real()) realCard();
  };
  window.CliaAuth = { me: () => ME, can, allowed, lacks, deniedText: () => t('denied') };

  // 로그인 확인이 끝나면 shared/clia-gate.js 에 알린다: 로그인 카드가 남아 있을 때만 'out' (그때만 카드가 보인다). 다른 화면으로 넘어가는 중이면 알리지 않는다
  const decide = () => { if (!leaving && window.CliaGate) window.CliaGate.done($('loginView').classList.contains('hidden') ? 'in' : 'out'); };
  let leaving = false;
  const go = (url) => { leaving = true; location.href = url; };
  (async () => {
    try { await init(); } finally { decide(); }
  })();
  async function init() {
    await me();
    if (off()) {   // 계정 꺼짐: 예전 initLogin 그대로 — 시연 로그인이 살아 있으면 바로 허브 (전에 켜져 있을 때 남은 clia_auth_mode 때문에 로그인 카드가 남지 않게)
      let c = '', u = ''; try { c = sessionStorage.getItem('clia_corp') || ''; u = sessionStorage.getItem('clia_user') || ''; } catch (_) {}
      if (CORPS[c] && u && !$('loginView').classList.contains('hidden')) { $('loginView').classList.add('hidden'); applyCorpUI(); }
      return;
    }
    if (!real()) { if (active()) { enter(false); return; } menus(); return; }   // off: 계정으로 로그인해 있으면 그 계정으로 (법인 · 메뉴), 아니면 시연 로그인 그대로
    realCard();
    if (ME.user && (ME.user.status === 'pending' || ME.user.mustChange)) { go('/auth/?lang=' + L()); return; }   // 승인 대기 · 임시 비밀번호 → /auth/
    if (active()) enter(false);
    else { try { sessionStorage.removeItem('clia_user'); } catch (_) {} $('loginView').classList.remove('hidden'); }
  }
})();
