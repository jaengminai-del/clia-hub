/* clia-auth.js — 허브 로그인 · 역할별 메뉴 (2026-12-02, auth/)
   ACCOUNTS off (서버 기본, 2026-12-03 — /me 가 accounts:false): 아무것도 바꾸지 않는다 = #144 이전 시연 로그인 그대로
     (「Demo mode」 안내 · 예전 오류 문구 · /api/v1/auth/login 을 부르지 않음 · 계정 동그라미 · 계정 관리 메뉴 · 첫 로그인 프로필 고르기 없음).
   아래는 ACCOUNTS=on 일 때.
   AUTH_MODE=off (기본): 지금과 똑같이 시연 로그인. 다만 /auth/ 에서 관리자로 로그인해 두었으면 [계정 관리] 메뉴가 보인다.
   soft · on: 허브 로그인 카드(그대로)를 진짜 로그인으로 — 메일 + 비밀번호, [가입] · [비밀번호를 잊었어요] 는 /auth/.
     법인은 계정의 담당 법인에서 (여럿이면 위 법인 버튼으로 바꾼다 · 전체 법인 역할은 모든 법인). 승인 대기 계정은 /auth/ 안내로.
     메뉴는 역할을 따른다: Review(review.read) · Archive(archive.read) · 벌크 버튼(bulk.run) · 크롤 칸(crawl) · 제품 목록(read) · 계정 관리(admin, 승인 대기 수).
     화면에서 숨기는 것은 편의일 뿐 — 막는 것은 서버(auth/guard.js). */
(function () {
  const TX = {
    en: { accounts: 'Accounts', signup: 'Create an account', forgot: 'Forgot password?', pw: 'Change password', corp: 'Corporation', bad: 'Check your email and password.', locked: 'Too many tries. Try again in 15 minutes.', suspended: 'This account is suspended. Ask an admin.', fail: 'Could not sign in. Try again.' },
    ko: { accounts: '계정 관리', signup: '가입', forgot: '비밀번호를 잊었어요', pw: '비밀번호 바꾸기', corp: '법인', bad: '메일과 비밀번호를 확인해 주세요.', locked: '시도가 너무 많아요. 15분 뒤에 다시 해 주세요.', suspended: '중지된 계정이에요. 관리자에게 문의해 주세요.', fail: '로그인하지 못했어요. 다시 해 주세요.' },
    th: { accounts: 'บัญชีผู้ใช้', signup: 'สร้างบัญชี', forgot: 'ลืมรหัสผ่าน?', pw: 'เปลี่ยนรหัสผ่าน', corp: 'บริษัทในเครือ', bad: 'โปรดตรวจสอบอีเมลและรหัสผ่าน', locked: 'ลองหลายครั้งเกินไป โปรดลองอีกครั้งใน 15 นาที', suspended: 'บัญชีนี้ถูกระงับ โปรดติดต่อผู้ดูแล', fail: 'เข้าสู่ระบบไม่ได้ โปรดลองอีกครั้ง' },
    de: { accounts: 'Konten', signup: 'Konto erstellen', forgot: 'Passwort vergessen?', pw: 'Passwort ändern', corp: 'Landesgesellschaft', bad: 'Bitte E-Mail und Passwort prüfen.', locked: 'Zu viele Versuche. In 15 Minuten erneut versuchen.', suspended: 'Dieses Konto ist gesperrt. Bitte an einen Admin wenden.', fail: 'Anmeldung fehlgeschlagen. Bitte erneut versuchen.' },
    ar: { accounts: 'الحسابات', signup: 'إنشاء حساب', forgot: 'نسيت كلمة المرور؟', pw: 'تغيير كلمة المرور', corp: 'الشركة التابعة', bad: 'تحقق من البريد وكلمة المرور.', locked: 'محاولات كثيرة. حاول بعد 15 دقيقة.', suspended: 'هذا الحساب موقوف. تواصل مع المسؤول.', fail: 'تعذّر تسجيل الدخول. حاول مرة أخرى.' },
  };
  const L = () => { const l = typeof _txLang === 'function' ? _txLang() : 'en'; return TX[l] ? l : 'en'; };
  const t = (k) => (TX[L()] || TX.en)[k] || TX.en[k];
  const $ = (id) => document.getElementById(id);
  let ME = { mode: 'off', user: null };
  const real = () => ME.mode !== 'off';
  const off = () => ME.accounts === false;   // 계정 기능 꺼짐 (ACCOUNTS off)
  const active = () => !!(ME.user && ME.user.status === 'active' && !ME.user.mustChange);
  const can = (cap) => active() && (ME.user.caps || []).includes(cap);
  const allowed = () => (!active() ? [] : ME.user.all ? Object.keys(CORPS) : (ME.user.corps || []).filter((c) => CORPS[c]));
  const safeNext = () => { const n = new URLSearchParams(location.search).get('next') || ''; return /^\/(?!\/)\S*$/.test(n) && !/^\/clia\/?(\?|$)/.test(n) ? n : ''; };

  async function me() {
    try { ME = await fetch('/api/v1/auth/me', { credentials: 'same-origin' }).then((r) => r.json()); } catch (_) { ME = { mode: 'off', user: null }; }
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
    await me(); enter(true);
  }
  // 로그인한 계정으로 허브 열기: 법인 · 메뉴 · (있으면) 가려던 화면으로
  function enter(fresh) {
    const al = allowed();
    if (!al.length) { location.href = '/auth/?denied=corp_forbidden'; return; }
    let c = ''; try { c = sessionStorage.getItem('clia_corp') || ''; } catch (_) {}
    CORP = al.includes(c) ? c : al[0];
    try { sessionStorage.setItem('clia_corp', CORP); sessionStorage.setItem('clia_user', ME.user.name || ME.user.email); } catch (_) {}
    const lv = $('loginView'); lv.classList.add('hidden');
    const n = safeNext(); if (n && fresh) { location.href = n; return; }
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
    if (!active()) return;   // 계정으로 로그인했을 때만 역할별 메뉴 · 법인 바꾸기 (off 여도)
    // 요청 티켓 (2026-12-03, /requests/ — requests/index.html): 계정으로 로그인했고 Shopee · Lazada 법인(th · sg)을 볼 수 있을 때만. ACCOUNTS off 면 위 off() 에서 이미 돌아갔다
    if (rail && (ME.user.all || (ME.user.corps || []).some((c) => c === 'th' || c === 'sg'))) { if (!$('railRequests')) rail.insertAdjacentHTML('beforebegin', '<button class="clia-rail-item" id="railRequests" type="button"><svg viewBox="0 0 24 24"><rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M9 3.5V6h6V3.5M8.5 11h7M8.5 15h4.5"/></svg><span id="railRequestsL"></span></button>'); const rq = $('railRequests'), lb = ({ en: 'Requests', ko: '요청', th: 'คำขอ', de: 'Anfragen', ar: 'الطلبات' })[L()]; $('railRequestsL').textContent = lb; rq.title = lb; rq.onclick = () => { location.href = '/requests/' + (L() === 'en' ? '' : '?lang=' + L()); }; }
    // 캠페인 (2026-12-16 장혁님 1번, /campaign/): 요청자(매니저) · 제작자(에디터) · 관리자만. 숫자 = 지금 내가 할 일 (요청자: 검수 대기 · 제작자: 새 캠페인 + 수정 요청)
    const KIND = { admin: 'admin', manager: 'manager', approver: 'manager', editor: 'editor', operator: 'editor' }, ck = KIND[ME.user.role];   // requests-flow.js KIND 와 같은 뜻
    if (rail && ck) {
      if (!$('railCampaigns')) rail.insertAdjacentHTML('beforebegin', '<button class="clia-rail-item" id="railCampaigns" type="button"><svg viewBox="0 0 24 24"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg><span id="railCampaignsL"></span><b class="clia-rail-badge" id="railCampaignsN" hidden></b><i class="clia-rail-dot" id="railCampaignsDot" hidden></i></button>');
      const cb = $('railCampaigns'), cl = ({ en: 'Campaigns', ko: '캠페인', th: 'แคมเปญ', de: 'Kampagnen', ar: 'الحملات' })[L()] || 'Campaigns';
      $('railCampaignsL').textContent = cl; cb.title = cl; cb.onclick = () => { location.href = '/campaign/'; };
      if (!cb.dataset.n) { cb.dataset.n = '1'; fetch('/api/v1/campaigns', { credentials: 'same-origin' }).then((r) => r.ok ? r.json() : null).then((j) => {
        if (!j) return; const want = ck === 'editor' ? ['not_started', 'changes'] : ['in_review']; let n = 0;
        (j.campaigns || []).forEach((c) => Object.values(c.contents || {}).forEach((x) => { if (want.includes(x.status)) n++; }));
        if (j.inbox && j.inbox.unread) n = j.inbox.unread;   // 새 알림이 있으면 그 수 (2026-12-17)
        const b = $('railCampaignsN'); b.hidden = !n; b.textContent = n; $('railCampaignsDot').hidden = !n; cb.setAttribute('aria-label', cl + (n ? ` (${n})` : ''));
      }).catch(() => {}); }
    }
    const show = (el, on) => { if (el) el.style.display = on ? '' : 'none'; };
    show($('railReview'), can('review.read') && REVIEW_PAGE_ON() && SL_CORPS.includes(CORP));   // REVIEW_PAGE_ON: shared/clia-flags.js
    show($('railArchive'), can('archive.read') && SL_CORPS.includes(CORP));
    show($('bulkRow'), can('bulk.run') && SL_CORPS.includes(CORP) && !TK_KEY);   // 요청 티켓에서 열면 티켓 줄이 대신 (clia/index.html TK_KEY)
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
  // 담당 법인이 여럿이면 위 법인 버튼으로 바꾼다 (언어 부분을 누르면 지금처럼 언어)
  function corpSwitch() {
    const al = allowed(), tb = $('tbCorp'); if (!tb) return;
    let w = tb.closest('.ddw');
    if (al.length > 1 && !w) { w = document.createElement('span'); w.className = 'ddw'; tb.before(w); w.appendChild(tb); }
    if (al.length > 1) { tb.disabled = false; tb.setAttribute('aria-haspopup', 'menu'); }
  }
  document.addEventListener('click', (ev) => {
    const tb = ev.target.closest && ev.target.closest('#tbCorp');
    const pop = $('corpPop');
    if (pop && !ev.target.closest('#corpPop')) { pop.remove(); if (tb && !ev.target.closest('#tbLang')) { ev.stopPropagation(); ev.preventDefault(); return; } }
    if (!tb || ev.target.closest('#tbLang') || !active() || allowed().length < 2) return;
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
        if (r.ok) { const d = await r.json().catch(() => ({})); if (d.user && (d.user.status === 'pending' || d.user.mustChange)) { location.href = '/auth/?lang=' + L(); return; } await me(); if (active()) { enter(true); return; } }
      } catch (_) {}
    }
    return demoLogin();
  }
  window.cliaLogin = function () { return off() ? demoLogin() : real() ? realLogin() : offLogin(); };
  window.cliaLogout = async function () {
    if (ME.user) { try { await fetch('/api/v1/auth/logout', { method: 'POST' }); } catch (_) {} ME.user = null; const a = $('railAccounts'); if (a) a.hidden = true; if (window.CliaAccount) window.CliaAccount.unmount($('tbAvatar')); }
    demoLogout();
    if (real()) realCard();
  };
  window.CliaAuth = { me: () => ME, can, allowed };

  (async () => {
    await me();
    if (off()) {   // 계정 꺼짐: 예전 initLogin 그대로 — 시연 로그인이 살아 있으면 바로 허브 (전에 켜져 있을 때 남은 clia_auth_mode 때문에 로그인 카드가 남지 않게)
      let c = '', u = ''; try { c = sessionStorage.getItem('clia_corp') || ''; u = sessionStorage.getItem('clia_user') || ''; } catch (_) {}
      if (CORPS[c] && u && !$('loginView').classList.contains('hidden')) { $('loginView').classList.add('hidden'); applyCorpUI(); }
      return;
    }
    if (!real()) { if (active()) { enter(false); return; } menus(); return; }   // off: 계정으로 로그인해 있으면 그 계정으로 (법인 · 메뉴), 아니면 시연 로그인 그대로
    realCard();
    if (ME.user && (ME.user.status === 'pending' || ME.user.mustChange)) { location.href = '/auth/?lang=' + L(); return; }   // 승인 대기 · 임시 비밀번호 → /auth/
    if (active()) enter(false);
    else { try { sessionStorage.removeItem('clia_user'); } catch (_) {} $('loginView').classList.remove('hidden'); }
  })();
})();
