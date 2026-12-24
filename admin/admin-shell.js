/* admin-shell.js — CLIA 어드민 틀 (2026-12-03, /admin/)
   허브와 같은 틀 · 같은 CSS (shared/clia-ui.css): 흰 머리(LG | CLIA Content Hub) + 밝은 아이콘 레일(.clia-rail) + .clia-page-body.
   허브와 다른 점은 주소(/admin/)와 레일 메뉴 항목뿐 — 어드민 전용 색 · 모양은 만들지 않는다 (장혁님 12-03).
   관리자만 — 서버가 막는다 (auth/guard.js: /admin/ 화면은 어느 모드에서나 활성 관리자만, ACCOUNTS off 면 /clia/ 로).
   쓰는 법: <body class="clia-hub clia-admin"><div id="admShell"></div> 다음에 이 파일을 넣고
     CliaAdmin.mount({ sec: 'accounts' | 'mails' | ..., lang })  → 머리 · 레일을 그린다 (머리의 #av 는 계정 동그라미 자리)
     CliaAdmin.badge('accounts', n)                             → 레일 항목의 숫자 · 점 (승인 대기 등)
   레일 항목은 아래 NAV — 새 메뉴는 여기에 한 줄.
   언어: 영어(기본) · 한국어만 — 다른 lang 값은 영어로. 머리의 언어 알약(허브와 같은 .tb-corp.has-lang)을 누르면 바뀐다. */
(function () {
  const TX = {
    en: { accounts: 'Accounts', mails: 'Account emails', imports: 'Register products', production: 'Production records', competitors: 'Competitor content', gallery: 'Gallery maker', hub: 'Home', menu: 'Admin menu', lang: 'Language' },
    ko: { accounts: '계정 관리', mails: '계정 메일', imports: '제품 등록하기', production: '제작 기록', competitors: '경쟁사 콘텐츠', gallery: '갤러리 만들기', hub: '홈', menu: '어드민 메뉴', lang: '언어' },
  };
  // 다섯 언어를 쓰는 화면만 (2026-12-10 장혁님: 경쟁사 콘텐츠 — mount({ langs: ['en','ko','th','de','ar'] })). 다른 어드민 화면은 영어 · 한국어 그대로
  const TX_MORE = {
    th: { accounts: 'บัญชี', mails: 'อีเมลบัญชี', imports: 'ลงทะเบียนสินค้า', production: 'บันทึกการผลิต', competitors: 'คอนเทนต์คู่แข่ง', gallery: 'สร้างแกลเลอรี', hub: 'กลับไปที่ CLIA', menu: 'เมนูผู้ดูแล', lang: 'ภาษา' },
    de: { accounts: 'Konten', mails: 'Konto-E-Mails', imports: 'Produkte registrieren', production: 'Produktionsprotokolle', competitors: 'Wettbewerber-Content', gallery: 'Galerie erstellen', hub: 'Zurück zu CLIA', menu: 'Admin-Menü', lang: 'Sprache' },
    ar: { accounts: 'الحسابات', mails: 'رسائل الحسابات', imports: 'تسجيل المنتجات', production: 'سجلات الإنتاج', competitors: 'محتوى المنافسين', gallery: 'إنشاء معرض', hub: 'العودة إلى CLIA', menu: 'قائمة الإدارة', lang: 'اللغة' },
  };
  const LANG_NAMES = { en: 'EN', ko: '한국어', th: 'ไทย', de: 'DE', ar: 'العربية' };
  const ICON = {
    accounts: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.6.8 2.6 2.6 3 5.2"/>',
    mails: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/>',
    imports: '<path d="M12 15V4m0 0-4 4m4-4 4 4"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
    production: '<path d="M5 4h14v16H5z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    competitors: '<rect x="3" y="4" width="7" height="7" rx="1.5"/><rect x="14" y="4" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 17.5h7M17.5 14v7"/>',
    hub: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  };
  // [id, 주소] — 레일 위쪽에 차례로. "CLIA로 돌아가기"는 레일 아래쪽
  const NAV = [['accounts', '/admin/accounts/'], ['mails', '/admin/accounts/mails.html'], ['imports', '/admin/products/'], ['production', '/admin/production/'], ['competitors', '/admin/competitors/'], ['gallery', '/admin/gallery-maker/']];   // 제품 등록하기 (admin-imports.js) · 제작 기록 (admin-production.js, 1c) · 경쟁사 콘텐츠 (admin-competitors.js)
  const LANGS = { en: 'EN', ko: '한국어' };   // 어드민 화면은 영어 · 한국어만 (2026-12-03). 받는 사람에게 가는 메일은 다섯 언어 그대로
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function mount({ sec = '', lang = 'en', langs = null } = {}) {
    const list = Array.isArray(langs) && langs.length ? langs.filter((k) => TX[k] || TX_MORE[k]) : Object.keys(LANGS);
    const L = list.includes(lang) ? lang : 'en', t = TX[L] || TX_MORE[L], q = '?lang=' + encodeURIComponent(L);
    const names = Object.fromEntries(list.map((k) => [k, LANG_NAMES[k]]));
    document.documentElement.lang = L; document.documentElement.dir = 'ltr';   // 오른쪽에서 왼쪽 글(아랍어)은 그 화면이 정한다
    const host = document.getElementById('admShell');
    host.outerHTML = `<div class="topbar"><div class="tb-logo"><img src="/shared/assets/lg-logo.svg" alt="LG"></div><span class="tb-div"></span><span class="tb-title">CLIA Content Hub</span>
      <div class="tb-right"><button class="tb-corp has-lang" id="lang" type="button" aria-label="${esc(t.lang)}"><span>${esc(t.lang)}</span><span class="tb-lang">${Object.entries(names).map(([k, n]) => `<b${k === L ? ' class="on"' : ''} lang="${k}">${esc(n)}</b>`).join('')}</span></button><div class="tb-avatar" id="av" title=""></div></div></div>
      <nav class="clia-rail labeled clia-nav" aria-label="${esc(t.menu)}"><div class="clia-rail-in" id="rail"></div></nav>`;
    // 왼쪽 메뉴 = shared/clia-nav.js (2026-12-17 장혁님: 모든 화면 같은 메뉴) — 어드민 메뉴는 Admin 아래 서브 항목
    ST.sec = sec; ST.t = t; ST.q = q; paint();
    fetch('/api/v1/auth/me', { credentials: 'same-origin' }).then((r) => r.ok ? r.json() : null).then((m) => { if (m && window.CliaNav) { ST.show = window.CliaNav.fromMe(m).show; ST.show.admin = true; paint(); window.CliaNav.loadTodo().then((n) => { ST.home = n; paint(); }); } }).catch(() => {});
    // 언어: 영어 ↔ 한국어 — 주소의 ?lang= 을 바꿔 다시 연다
    // 다섯 언어 화면은 다음 언어로 차례로
    document.getElementById('lang').onclick = () => { const u = new URLSearchParams(location.search); u.set('lang', list[(list.indexOf(L) + 1) % list.length]); location.search = u.toString(); };
  }
  const ST = { show: { admin: true }, badges: {} };
  function paint() {
    if (!window.CliaNav || !document.getElementById('rail')) return;
    window.CliaNav.mount(document.getElementById('rail'), { cur: 'admin', sub: ST.sec, user: true, show: ST.show, badges: { home: ST.home || 0, admin: ST.badges.accounts || 0 },
      adminSub: NAV.map(([id, href]) => [id, ST.t[id], href + ST.q, ST.badges[id] || 0]) });
  }
  function badge(id, n) { ST.badges[id] = n || 0; paint(); }
  window.CliaAdmin = { mount, badge, NAV, TX, TX_MORE };
})();
