/* clia-sgtext.js — 「Write PDP info」 for Singapore products (2026-12-22)
   Written before a marketplace is chosen: a button above the product list, and one window with the same screen as bulk (shared/clia-pdptext.js).
   Data and saves: sg-listing.js. The window's code is fetched with the Singapore list, ahead of the product pictures, so the window opens at once. */
(function () {
  const API = '/api/v1/sg-text', V = document.currentScript.src.split('?')[1] || '';
  const ORDER = ['TV', 'Audio', 'Monitor', 'Laptop', 'Projector', 'Fridge', 'Washer', 'Dryer', 'Vacuum', 'Dishwasher', 'Cooking', 'Styler', 'AC', 'Purifier', 'Dehumidifier'];   // same as bulk (GORDER)
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function api(body) {
    const r = await fetch(API + (body ? '' : '?country=sg'), body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ country: 'sg', ...body }) } : { priority: 'high' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    return d;
  }

  // ── the button above the bulk uploads, in the product list (2026-12-22: it writes many products, so it is not on one product's page) ──
  function side() { const b = document.getElementById('sgtBtn'); b.textContent = t('lt.sgOpen'); b.parentNode.style.display = CORP === 'sg' ? '' : 'none'; if (CORP === 'sg') load().catch(() => {}); }

  // ── the window ──
  let code = null;
  const load = () => code || (code = Promise.all([
    new Promise((ok, no) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '../shared/clia-pdptext.css' + (V ? '?' + V : ''); l.onload = ok; l.onerror = no; document.head.appendChild(l); }),
    new Promise((ok, no) => { const s = document.createElement('script'); s.src = '../shared/clia-pdptext.js' + (V ? '?' + V : ''); s.fetchPriority = 'high'; s.onload = ok; s.onerror = no; document.head.appendChild(s); }),
  ]).catch(() => { code = null; throw new Error('could not load'); }));
  let up = false;
  async function open() {
    if (up) return;
    up = true;
    const p = P.find((x) => x && x.id === selId && x._slug && productCorp(x) === 'sg');   // starts on the product on screen, else on the first one
    const back = document.activeElement;
    let ov = null, panel = null, closing = false, toastT = 0;
    const shut = () => { up = false; if (ov) ov.remove(); document.removeEventListener('keydown', key, true); removeEventListener('beforeunload', leave); if (back && back.isConnected) back.focus({ preventScroll: true }); };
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
      ov = document.createElement('div'); ov.className = 'lx-ov show'; ov.setAttribute('data-no-i18n', '');
      ov.innerHTML = `<div class="lx-modal pt-dlg" role="dialog" aria-modal="true" aria-label="${esc(t('lt.sgOpen'))}"><div class="sgt-wait"><span role="status">${esc(t('lt.sgWait'))}</span><button type="button" class="lx-x" aria-label="${esc(t('lt.close'))}">${lxIc('close', 18)}</button></div></div><div class="pt-toast" role="status" hidden></div>`;
      ov.querySelector('.lx-x').onclick = close;
      document.body.appendChild(ov); document.addEventListener('keydown', key, true); addEventListener('beforeunload', leave);
      ov.querySelector('.lx-x').focus({ preventScroll: true });
      await load(); if (!ov.isConnected) return;   // closed while loading
      const T = window.CliaPdpText.T({ L: 'en' });
      ov.firstElementChild.textContent = '';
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
      const made = await window.CliaPdpText.panel({ core: { L: 'en', esc }, el: ov.firstElementChild, one: true, order: ORDER, max: 5000, start: p ? num({ slug: p._slug }).row : 0, close, toast,
        load: async () => { if (!cache) { const r = await api(); cache = { auto: r.auto, ret: r.ret, by: new Map() }; put(r); } return { auto: cache.auto, ret: cache.ret, products: [...cache.by.values()] }; },
        name: (x) => ({ AC: 'Air conditioner', Purifier: 'Air purifier' }[x.grp] || x.grp),
        save: async (r, text) => put(await api({ slug: slug(r), text })),
        section: async (list, section, body, add) => { const r = put(await api({ slugs: list.map(slug), section, body, add })); r.skipped.forEach((x) => { x.row = rows.get(x.slug); }); return r; },
        undo: async (list, was, r) => put(await api({ undo: r.undo })).skipped.length,
      });
      if (up && ov.isConnected) { panel = made; const f = ov.querySelector('.pt-i.on button'); if (f) f.focus({ preventScroll: true }); } else made.off();
    } catch (e) { if (ov && !ov.isConnected) return; shut(); alert(t('lt.fail') + e.message); }
  }
  window.CliaSgText = { side, open };
})();
