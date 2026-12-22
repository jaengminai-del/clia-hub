/* clia-sgtext.js — product info text on the product page, Singapore (2026-12-22)
   Written before a marketplace is chosen: a row above 「Choose a marketplace」, and one window with the same screen as bulk (shared/clia-pdptext.js).
   Data and saves: sg-listing.js. The window's code is fetched the first time it is opened. */
(function () {
  const API = '/api/v1/sg-text', V = document.currentScript.src.split('?')[1] || '';
  const ORDER = ['TV', 'Audio', 'Monitor', 'Laptop', 'Projector', 'Fridge', 'Washer', 'Dryer', 'Vacuum', 'Dishwasher', 'Cooking', 'Styler', 'AC', 'Purifier', 'Dehumidifier'];   // same as bulk (GORDER)
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const is = (p) => productCorp(p) === 'sg' && !document.body.classList.contains('no-build');
  async function api(body, q) {
    const r = await fetch(API + (body ? '' : '?country=sg' + (q || '')), body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ country: 'sg', ...body }) } : undefined);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    return d;
  }

  // ── the row on the product page ──
  const row = (p) => (is(p) ? `<div class="ch-section sgt"><div class="ch-label">${t('lt.sgTitle')}</div><div class="sgt-in"><button type="button" class="ch-btn ch-main" onclick="CliaSgText.open('${esc(p.id)}')">${t('lt.sgOpen')}</button><span id="sgtSt" aria-live="polite"></span></div></div>` : '');
  function status(x) {
    const el = document.getElementById('sgtSt'); if (!el) return;
    const n = x && x.notes, bad = !!n;
    el.className = bad ? 'sgt-bad' : '';
    el.textContent = !x || x.error ? '' : n ? [n.diff.length ? t('lt.sgDiff', { n: n.diff.length }) : '', n.need.length ? t('lt.sgNeed', { n: n.need.length }) : ''].filter(Boolean).join(' · ') : x.saved ? t('lt.sgSaved') : t('lt.sgNot');
  }
  let shown = null;
  async function detail(p) {
    shown = p; if (!is(p) || !p._slug) return;
    const d = await api(null, '&slug=' + encodeURIComponent(p._slug)).catch(() => null);
    if (d && shown === p) status(d.products[0]);
  }

  // ── the window ──
  let code = null;
  const load = () => code || (code = Promise.all([
    new Promise((ok, no) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '../shared/clia-pdptext.css' + (V ? '?' + V : ''); l.onload = ok; l.onerror = no; document.head.appendChild(l); }),
    new Promise((ok, no) => { const s = document.createElement('script'); s.src = '../shared/clia-pdptext.js' + (V ? '?' + V : ''); s.onload = ok; s.onerror = no; document.head.appendChild(s); }),
  ]).catch(() => { code = null; throw new Error('could not load'); }));
  let up = false;
  async function open(id) {
    const p = P.find((x) => x.id === id); if (!p || !is(p) || up) return;
    up = true;
    const back = document.activeElement;
    let ov = null, panel = null, closing = false, toastT = 0;
    const shut = () => { up = false; if (ov) ov.remove(); document.removeEventListener('keydown', key, true); removeEventListener('beforeunload', leave); if (back && back.isConnected) back.focus({ preventScroll: true }); if (shown) detail(shown); };
    const leave = (ev) => { if (panel && panel.dirty()) { ev.preventDefault(); ev.returnValue = ''; } };
    /** closing saves what was being written; when that fails the window stays, with the reason */
    async function close() { if (closing) return; closing = true; const ok = !panel || (await panel.keep()); closing = false; if (ok) { if (panel) panel.off(); shut(); } }
    function key(ev) {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); return; }
      if (ev.key !== 'Tab') return;
      const f = [...ov.querySelectorAll('button,input,select,textarea,summary,[contenteditable]')].filter((x) => !x.disabled && x.offsetParent), a = f[0], z = f[f.length - 1]; if (!a) return;
      if (ev.shiftKey ? document.activeElement === a : document.activeElement === z) { ev.preventDefault(); (ev.shiftKey ? z : a).focus(); } else if (!ov.contains(document.activeElement)) { ev.preventDefault(); a.focus(); }
    }
    try {
      if (!(await ensureCrawled(p))) { up = false; return; }
      const q = P.find((x) => x.url === p.url && x._slug) || p;   // the list is read again after a crawl
      await load();
      const T = window.CliaPdpText.T({ L: 'en' });
      ov = document.createElement('div'); ov.className = 'lx-ov show'; ov.setAttribute('data-no-i18n', '');
      ov.innerHTML = `<div class="lx-modal pt-dlg" role="dialog" aria-modal="true" aria-label="${esc(t('lt.sgOpen'))}"></div><div class="pt-toast" role="status" hidden></div>`;
      document.body.appendChild(ov); document.addEventListener('keydown', key, true); addEventListener('beforeunload', leave);
      const rows = new Map(), slugs = []; let cache = null;   // the screen works with numbers, the server with slugs
      const num = (x) => { if (!rows.has(x.slug)) { slugs.push(x.slug); rows.set(x.slug, slugs.length); } x.row = rows.get(x.slug); return x; };
      const put = (r) => { for (const x of r.products || []) cache.by.set(x.slug, num(x)); return r; };
      const slug = (r) => slugs[r - 1];
      const toast = (text, undo) => {
        const el = ov.querySelector('.pt-toast'); clearTimeout(toastT); el.hidden = false;
        el.innerHTML = `<span>${esc(text)}</span>${undo ? `<button type="button">${esc(T.undo)}</button>` : ''}`;
        if (undo) el.querySelector('button').onclick = () => { el.hidden = true; undo(); };
        toastT = setTimeout(() => { el.hidden = true; }, undo ? 8000 : 3500);
      };
      const made = await window.CliaPdpText.panel({ core: { L: 'en', esc }, el: ov.firstElementChild, one: true, order: ORDER, max: 5000, start: num({ slug: q._slug }).row, close, toast,
        load: async () => { if (!cache) { const r = await api(); cache = { auto: r.auto, by: new Map() }; put(r); } return { auto: cache.auto, products: [...cache.by.values()] }; },
        name: (x) => ({ AC: 'Air conditioner', Purifier: 'Air purifier' }[x.grp] || x.grp),
        save: async (r, text) => put(await api({ slug: slug(r), text })),
        section: async (list, section, body, add) => { const r = put(await api({ slugs: list.map(slug), section, body, add })); r.skipped.forEach((x) => { x.row = rows.get(x.slug); }); return r; },
        undo: async (list, was, r) => put(await api({ undo: r.undo })).skipped.length,
      });
      if (up && ov.isConnected) { panel = made; const f = ov.querySelector('.pt-i.on button'); if (f) f.focus({ preventScroll: true }); } else made.off();
    } catch (e) { shut(); alert(t('lt.fail') + e.message); }
  }
  window.CliaSgText = { row, detail, open };
})();
