/* admin-shell.js — CLIA 어드민 틀 (2026-12-03, /admin/)
   허브와 다른 틀: 흰 머리(LG | CLIA Admin [ADMIN]) + 어두운 왼쪽 메뉴(이름이 보이는 240px, 좁은 화면에선 위쪽 가로 메뉴).
   관리자만 — 서버가 막는다 (auth/guard.js: /admin/ 화면은 어느 모드에서나 활성 관리자만, ACCOUNTS off 면 /clia/ 로).
   쓰는 법: <body class="clia-hub clia-admin"><div id="admShell"></div> 다음에 이 파일을 넣고
     CliaAdmin.mount({ sec: 'accounts' | 'mails' | ..., lang })  → 머리 · 메뉴를 그린다 (머리의 #av 는 계정 동그라미 자리)
     CliaAdmin.badge('accounts', n)                             → 메뉴 옆 숫자 (승인 대기 등)
   메뉴 항목은 아래 NAV — 새 메뉴는 여기에 한 줄.
   언어: 영어(기본) · 한국어만 — 다른 lang 값은 영어로. */
(function () {
  const TX = {
    en: { title: 'CLIA Admin', badge: 'Admin', people: 'People', accounts: 'Accounts', mails: 'Account emails', products: 'Products', imports: 'Product import', hub: 'Back to CLIA', menu: 'Admin menu' },
    ko: { title: 'CLIA Admin', badge: 'Admin', people: '사람', accounts: '계정 관리', mails: '계정 메일', products: '제품', imports: '제품 가져오기', hub: 'CLIA로 돌아가기', menu: '어드민 메뉴' },
  };
  const ICON = {
    accounts: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.6.8 2.6 2.6 3 5.2"/>',
    mails: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/>',
    imports: '<path d="M12 3v11m0 0-4-4m4 4 4-4"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
    hub: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  };
  // [묶음, [[id, 주소], ...]]
  const NAV = [
    ['people', [['accounts', '/admin/accounts/'], ['mails', '/admin/accounts/mails.html']]],
    ['products', [['imports', '/admin/products/']]],   // 제품 가져오기 (admin-imports.js)
  ];
  const LANGS = { en: 'English', ko: '한국어' };   // 어드민 화면은 영어 · 한국어만 (2026-12-03). 받는 사람에게 가는 메일은 다섯 언어 그대로
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k] || ''}</svg>`;
  function mount({ sec = '', lang = 'en' } = {}) {
    const L = TX[lang] ? lang : 'en', t = TX[L], q = '?lang=' + encodeURIComponent(L);
    document.documentElement.lang = L; document.documentElement.dir = 'ltr';
    const host = document.getElementById('admShell');
    host.outerHTML = `<header class="adm-top"><img src="/shared/assets/lg-logo.svg" alt="LG"><span class="tb-div"></span><span class="adm-title">${esc(t.title)}</span><span class="adm-badge">${esc(t.badge)}</span>
      <div class="adm-right"><select class="clia-input clia-select adm-lang" id="lang" aria-label="Language">${Object.entries(LANGS).map(([k, n]) => `<option value="${k}"${k === L ? ' selected' : ''}>${n}</option>`).join('')}</select><div class="tb-avatar" id="av" title=""></div></div></header>
      <nav class="adm-side" aria-label="${esc(t.menu)}">${NAV.map(([g, items]) => `<div class="adm-sec">${esc(t[g])}</div><div class="adm-nav">${items.map(([id, href]) =>
        `<a href="${href}${q}" data-adm="${id}"${id === sec ? ' class="act" aria-current="page"' : ''}>${svg(id)}<span>${esc(t[id])}</span><b class="clia-rail-badge" hidden></b></a>`).join('')}</div>`).join('')}
        <div class="adm-foot adm-nav"><a href="/clia/" data-adm="hub">${svg('hub')}<span>${esc(t.hub)}</span></a></div></nav>`;
    // 언어: 주소의 ?lang= 을 바꿔 다시 연다 (화면이 따로 onchange 를 걸면 그쪽이 쓰인다)
    document.getElementById('lang').onchange = (e) => { const u = new URLSearchParams(location.search); u.set('lang', e.target.value); location.search = u.toString(); };
  }
  function badge(id, n) {
    const b = document.querySelector(`[data-adm="${id}"] .clia-rail-badge`);
    if (b) { b.hidden = !n; b.textContent = n || ''; }
  }
  window.CliaAdmin = { mount, badge, NAV, TX };
})();
