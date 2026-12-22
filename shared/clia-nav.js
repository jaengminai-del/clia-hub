/* clia-nav.js — CLIA 왼쪽 메뉴 (2026-12-17 장혁님: 모든 화면이 이 한 파일로 그린다 — 페이지마다 복사 금지)
   큰 항목: Home · Contents · PDP Clinic · Admin (Requests 는 2026-12-17 Home 에 합침 — 예전 /campaign/ 은 /home/ 으로)
   서브 항목은 오른쪽 화살표(▾)로 열고 닫는다 — 어느 화면에서나, 상태는 localStorage 'clia-nav-open'.
   Contents 아래 서브 항목: Gallery · Shop-in-shop · PDP(/clia/) · Banner (PDP builder 는 2026-12-17 장혁님 지시로 없앰 — PDP 하나만) — Contents 화면(+ PDP 화면)에서만 펼침, 고른 것 강조.
   요청자(매니저 · 요청자 화면의 관리자)는 Contents 자리에 Review (2026-12-22 장혁님): 같은 서브 항목 · 만든 것을 검토하는 화면, 옆 숫자 = 검토할 것. show.reviewer 로 켠다.
   Admin 아래 서브 항목: 어드민 화면이 넘긴 목록 (admin-shell.js NAV) — Admin 화면에서만 펼침.
   쓰는 법: <nav class="clia-rail labeled clia-nav"><div class="clia-rail-in" id="rail"></div></nav> 다음
     CliaNav.mount(document.getElementById('rail'), { cur: 'home'|'contents'|'clinic'|'admin', sub: 'gallery'|…,
       show: { clinic, admin }, badges: { home, admin }, labels, href, on: { clinic: fn, 'contents:pdp': fn }, extra: [...], bottom: [...], adminSub: [[k, label, href, icon]] })
   보이는 조건은 화면이 정한다 (CliaNav.fromMe(/api/v1/auth/me 응답) 가 기본값). 막는 것은 서버. */
(function (root) {
  const ICON = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    contents: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/>',
    clinic: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2M8.5 11h5M11 8.5v5"/>',
    admin: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.6.8 2.6 2.6 3 5.2"/>',
    review: '<path d="M9 4H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2"/><rect x="9" y="2.5" width="6" height="3.5" rx="1"/><path d="m9 13.5 2 2 4-4"/>',
    guide: '<path d="M2 4h7a3 3 0 0 1 3 3v14a2 2 0 0 0-2-2H2zM22 4h-7a3 3 0 0 0-3 3v14a2 2 0 0 1 2-2h8z"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  };
  // Contents 서브 항목 [키, 이름, 주소] — 예전 Contents 탭 줄과 같은 순서 · 같은 주소
  const CONTENTS_SUB = [['gallery', 'Gallery', '/contents/#b/gallery'], ['shopinshop', 'Shop-in-shop', '/contents/#b/shopinshop'], ['pdp', 'PDP', '/clia/'], ['banner', 'Banner', '/contents/#b/banner']];
  const REVIEW_SUB = CONTENTS_SUB.map(([k, l]) => [k, l, `/contents/#b/${k}`]);   // 요청자: PDP 도 검토 화면으로
  const BIG = [['home', 'Home', '/home/'], ['contents', 'Contents', '/contents/'], ['clinic', 'PDP Clinic', '/archive/'], ['admin', 'Admin', '/admin/accounts/']];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const producerView = () => { try { return localStorage.getItem('clia-campaign-view') === 'producer'; } catch (_) { return false; } };   // 관리자가 Home 에서 고른 화면
  // /api/v1/auth/me → 보이는 항목 기본값. DEMO = 계정 꺼짐
  function fromMe(m) {
    m = m || {};
    const demo = m.accounts === false || (m.mode === 'off' && !m.user), caps = (m.user && m.user.caps) || [];
    const noCorp = !!m.user && !m.user.all && !(m.user.corps || []).length;   // no corporation yet: PDP Clinic has nothing to show (2026-12-21)
    const reviewer = !demo && caps.includes('review.approve') && (!(m.user && m.user.all) || !producerView());
    return { demo, caps, noCorp, show: { clinic: demo || (caps.includes('archive.read') && !noCorp), admin: !demo && caps.includes('accounts'), reviewer } };
  }
  // Home number = contents that need you, the same on every screen (2026-12-21). j = GET /api/v1/campaigns
  //   agency: to make or fix · requester: my requests in review (admin: all) · viewer: 0
  function todo(j) {
    const me = (j && j.me) || {}, list = (j && j.campaigns) || [];
    let view = me.view; if (me.both) view = producerView() ? 'producer' : 'requester';
    const want = view === 'producer' ? ['not_started', 'in_progress', 'changes'] : me.canRequest ? ['in_review'] : [];
    return list.filter((c) => view === 'producer' || me.kind !== 'manager' || c.mine).reduce((n, c) => n + Object.values(c.contents || {}).filter((x) => want.includes(x.status)).length, 0);
  }
  /** 검토할 것 — 종류마다 몇 개 (Review 서브 항목 숫자) */
  function toReview(j) {
    const me = (j && j.me) || {}, out = {};
    if (me.canRequest) for (const c of (j.campaigns || [])) if (me.kind !== 'manager' || c.mine) for (const [k, x] of Object.entries(c.contents || {})) if (x.status === 'in_review') out[k] = (out[k] || 0) + 1;
    return out;
  }
  let subN = {};   // loadTodo 가 읽은 것 — 그 뒤 mount 가 쓴다
  const loadTodo = () => fetch('/api/v1/campaigns', { credentials: 'same-origin' }).then((r) => r.ok ? r.json() : null).then((j) => { if (!j) return 0; subN = toReview(j); return todo(j); }).catch(() => 0);
  // 그릴 항목 목록 (테스트도 이것을 본다): [{ k, l, h, b, subs }]
  function items(o) {
    o = o || {};
    const show = o.show || {}, badges = o.badges || {};
    const out = BIG.filter(([k]) => k === 'home' || k === 'contents' || show[k]).map(([k, l, h]) => ({ k, l: k === 'contents' && show.reviewer ? 'Review' : (o.labels && o.labels[k]) || l, ...(k === 'contents' && show.reviewer ? { icon: ICON.review } : {}), h: (o.href && o.href[k]) || h, b: badges[k] || 0 }));
    // 서브 항목은 어느 화면에서나 열었다 닫았다 (2026-12-17 장혁님). 기본: 그 페이지에 있으면 열림 · 아니면 닫힘. 사용자가 바꾸면 o.open[k] (mount 가 localStorage 에서)
    const sub = (k, list) => { const it = out.find((x) => x.k === k); if (!it) return; it.subs = list.map(([sk, sl, sh, sb]) => ({ k: sk, l: sl, h: sh, b: sb || 0 }));
      it.open = o.open && typeof o.open[k] === 'boolean' ? o.open[k] : o.cur === k; };
    sub('contents', show.reviewer ? REVIEW_SUB.map(([k, l, h]) => [k, l, h, (o.subBadges || {})[k]]) : CONTENTS_SUB);
    if (o.adminSub) sub('admin', o.adminSub);
    (o.extra || []).forEach((x) => { const i = out.findIndex((y) => y.k === x.after); out.splice(i < 0 ? out.length : i + 1, 0, x); });
    return out;
  }
  const svg = (k, icon) => `<svg viewBox="0 0 24 24" aria-hidden="true">${icon || ICON[k] || ''}</svg>`;
  function one(x, act, on) {
    const attr = `class="clia-rail-item${act ? ' act' : ''}${x.open ? ' open' : ''}" data-nav="${esc(x.k)}" title="${esc(x.l)}"${act && !x.open ? ' aria-current="page"' : ''}`;
    const inner = `${svg(x.k, x.icon)}<span>${esc(x.l)}</span>${x.b ? `<b class="clia-rail-badge">${esc(x.b)}</b>` : ''}`;
    return on || !x.h ? `<button type="button" ${attr}>${inner}</button>` : `<a href="${esc(x.h)}" ${attr}>${inner}</a>`;
  }
  // Same bottom items on every screen (2026-12-22): Content Guide, and Log out when someone is signed in. A page may pass its own list
  const bottomOf = (o) => o.bottom || [{ k: 'guide', l: 'Content Guide', h: '/guide/' }, ...(o.user ? [{ k: 'logout', l: 'Log out' }] : [])];
  async function logout() { try { await fetch('/api/v1/auth/logout', { method: 'POST' }); } catch (_) {} location.href = '/clia/'; }
  function html(o) {
    o = o || {};
    const on = o.on || {};
    const subs = (x) => `<div class="clia-rail-subs" id="clia-nav-sub-${esc(x.k)}" role="group" aria-label="${esc(x.l)}"${x.open ? '' : ' hidden'}>${x.subs.map((s) =>
      `<a class="clia-rail-sub${s.k === o.sub ? ' act' : ''}" href="${esc(s.h)}" data-nav="${esc(x.k)}:${esc(s.k)}"${s.k === o.sub ? ' aria-current="page"' : ''}>${esc(s.l)}${s.b ? `<b class="clia-rail-badge">${esc(s.b)}</b>` : ''}</a>`).join('')}</div>`;
    const tog = (x) => `<button type="button" class="clia-rail-tog" data-tog="${esc(x.k)}" aria-expanded="${!!x.open}" aria-controls="clia-nav-sub-${esc(x.k)}" aria-label="${x.open ? 'Hide' : 'Show'} ${esc(x.l)} pages" title="${x.open ? 'Hide' : 'Show'} ${esc(x.l)} pages"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>`;
    const top = items(o).map((x) => x.subs ? `<div class="clia-rail-grp">${one(x, x.k === o.cur, on[x.k])}${tog(x)}</div>${subs(x)}` : one(x, x.k === o.cur, on[x.k])).join('');
    const bottom = bottomOf(o).map((x) => one(x, false, on[x.k])).join('');
    return top + (bottom ? `<div class="clia-rail-bottom">${bottom}</div>` : '');
  }
  const CSS = `.clia-nav.clia-rail{position:fixed;top:64px;left:0;bottom:0;width:200px;z-index:190}
.clia-nav.no-top{top:0}
[dir=rtl] .clia-nav.clia-rail{left:auto;right:0}
[dir=rtl] .clia-nav .clia-rail-in{inset:0 0 0 auto;border-right:0;border-left:1px solid var(--clia-gray-200,#E8E4DC)}
.clia-nav .clia-rail-in{position:absolute;inset:0 auto 0 0;width:200px;background:#fff;border-right:1px solid var(--clia-gray-200,#E8E4DC);display:flex;flex-direction:column;padding:12px 0;overflow-y:auto;box-shadow:none;box-sizing:border-box}
.clia-nav .clia-rail-item{position:relative;display:flex;align-items:center;gap:14px;height:44px;padding:0 22px;border:0;background:none;color:var(--clia-gray-500,#7A746C);font:500 15px var(--clia-font,'LGEIHeadline',sans-serif);cursor:pointer;white-space:nowrap;text-align:left;width:100%;text-decoration:none;box-sizing:border-box}
.clia-nav .clia-rail-item svg{width:20px;height:20px;flex-shrink:0;stroke:currentColor;stroke-width:1.75;fill:none}
.clia-nav .clia-rail-item span{opacity:1}
.clia-nav .clia-rail-item:hover{color:var(--clia-gray-900,#262626);background:var(--clia-gray-50,#FAF9F5)}
.clia-nav .clia-rail-item.act{color:var(--clia-brand,#FD312E);background:var(--clia-brand-soft,#FFEDEC)}
.clia-nav .clia-rail-item.act.open{background:none;color:var(--clia-gray-900,#262626);font-weight:600}
.clia-nav .clia-rail-badge{margin-inline-start:auto;min-width:20px;height:20px;padding:0 6px;border-radius:999px;background:var(--clia-brand,#FD312E);color:#fff;font-size:12px;font-weight:700;line-height:20px;text-align:center;box-sizing:border-box}
.clia-nav .clia-rail-dot{display:none}
.clia-nav .clia-rail-grp{position:relative}
.clia-nav .clia-rail-grp .clia-rail-item{padding-inline-end:44px}
.clia-nav .clia-rail-tog{position:absolute;top:8px;right:8px;width:28px;height:28px;display:flex;align-items:center;justify-content:center;border:0;border-radius:6px;background:none;color:var(--clia-gray-500,#7A746C);cursor:pointer;padding:0}
.clia-nav .clia-rail-tog:hover{background:var(--clia-gray-100,#F6F3EB);color:var(--clia-gray-900,#262626)}
.clia-nav .clia-rail-tog:focus-visible{outline:2px solid var(--clia-gray-900,#262626);outline-offset:1px}
.clia-nav .clia-rail-tog svg{width:16px;height:16px;stroke:currentColor;stroke-width:2;fill:none;transform:rotate(-90deg);transition:transform .15s}
.clia-nav .clia-rail-tog[aria-expanded=true] svg{transform:none}
[dir=rtl] .clia-nav .clia-rail-tog{right:auto;left:8px}
[dir=rtl] .clia-nav .clia-rail-tog svg{transform:rotate(90deg)}
.clia-nav .clia-rail-subs{display:flex;flex-direction:column;padding:0 0 6px}
.clia-nav .clia-rail-subs[hidden]{display:none}
.clia-nav .clia-rail-sub{display:flex;align-items:center;height:32px;margin:1px 10px 1px 46px;padding:0 10px;border-radius:8px;color:var(--clia-gray-500,#7A746C);font:500 13px var(--clia-font,'LGEIHeadline',sans-serif);text-decoration:none;white-space:nowrap}
.clia-nav .clia-rail-sub:hover{color:var(--clia-gray-900,#262626);background:var(--clia-gray-50,#FAF9F5)}
.clia-nav .clia-rail-sub .clia-rail-badge{margin-inline-start:auto}
.clia-nav .clia-rail-sub.act{color:var(--clia-brand,#FD312E);background:var(--clia-brand-soft,#FFEDEC);font-weight:600}
.clia-nav .clia-rail-bottom{margin-top:auto;padding-top:8px;border-top:1px solid var(--clia-gray-100,#F6F3EB)}
.clia-nav ~ .clia-page-body{margin-left:200px}
body.clia-nav-side{padding-inline-start:200px}
/* Phones (2026-12-22): the menu is one row under the header, swipe sideways. --clia-nav-h = its height, for pages that place fixed parts below it */
:root{--clia-nav-h:0px}
@media (max-width:760px){
:root{--clia-nav-h:48px}
.clia-nav.clia-rail.labeled,[dir=rtl] .clia-nav.clia-rail.labeled{left:0;right:0;bottom:auto;width:auto;height:48px}
.clia-nav.clia-rail.labeled .clia-rail-in,.clia-nav.clia-rail.labeled:hover .clia-rail-in,[dir=rtl] .clia-nav .clia-rail-in{inset:0;width:auto;flex-direction:row;align-items:center;gap:4px;padding:0 8px;overflow:auto hidden;border:0;border-bottom:1px solid var(--clia-gray-200,#E8E4DC);scrollbar-width:none}
.clia-nav .clia-rail-in::-webkit-scrollbar{display:none}
.clia-nav .clia-rail-in>*{flex:none}
.clia-nav .clia-rail-item{width:auto;height:40px;padding:0 12px;gap:8px;font-size:14px;border-radius:8px}
.clia-nav .clia-rail-grp .clia-rail-item{padding-inline-end:40px}
.clia-nav .clia-rail-tog{top:4px;right:4px;width:32px;height:32px}
.clia-nav .clia-rail-subs{flex-direction:row;align-items:center;padding:0}
.clia-nav .clia-rail-sub{height:40px;margin:0;padding:0 12px}
.clia-nav .clia-rail-bottom{display:flex;margin:0;padding:0;border:0}
.clia-hub .clia-nav ~ .clia-page-body,[dir=rtl] .clia-nav ~ .clia-page-body{margin:112px 0 0;padding:20px 16px 32px}
body.clia-nav-side{padding-inline-start:0;padding-top:48px}
.topbar :is(.tb-title,.tb-div){display:none}
body:has(#cliaStaging) .clia-nav.no-top{top:18px}
body.clia-nav-side:has(#cliaStaging){padding-top:66px}
}`;
  function css(doc) {
    if (!doc || doc.getElementById('clia-nav-css')) return;
    const s = doc.createElement('style'); s.id = 'clia-nav-css'; s.textContent = CSS; doc.head.appendChild(s);
  }
  // 열고 닫은 상태는 브라우저에 기억 (모든 화면 같음)
  const KEY = 'clia-nav-open';
  const loadOpen = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) { return {}; } };
  const saveOpen = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (_) {} };
  function mount(el, o) {
    if (!el) return;
    o = o || {};
    css(el.ownerDocument);
    const nav = el.closest && el.closest('nav'); if (nav) nav.classList.add('clia-rail', 'labeled', 'clia-nav');
    el.innerHTML = html({ subBadges: subN, ...o, open: { ...loadOpen(), ...(o.open || {}) } });
    const on = { ...(o.bottom ? {} : { logout }), ...(o.on || {}) };
    if (o.show && o.show.reviewer) delete on['contents:pdp'];   // Products 화면에서도 Review › PDP 는 검토 화면으로
    const act = el.querySelector('.clia-rail-sub.act') || el.querySelector('.clia-rail-item.act');   // phone row: bring the current item into view
    if (act && el.scrollWidth > el.clientWidth) el.scrollLeft += act.getBoundingClientRect().left - el.getBoundingClientRect().left - 16;
    el.querySelectorAll('[data-nav]').forEach((a) => { const f = on[a.dataset.nav]; if (f) a.onclick = (e) => { e.preventDefault(); f(e); }; });
    el.querySelectorAll('[data-tog]').forEach((b) => { b.onclick = (e) => { e.preventDefault(); const k = b.dataset.tog, v = loadOpen(); v[k] = b.getAttribute('aria-expanded') !== 'true'; saveOpen(v); mount(el, o);
      const nb = el.querySelector(`[data-tog="${k}"]`); if (nb) nb.focus(); }; });
  }
  const api = { ICON, BIG, CONTENTS_SUB, fromMe, todo, toReview, loadTodo, items, html, mount, CSS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CliaNav = api;
})(typeof window !== 'undefined' ? window : null);
