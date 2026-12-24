/* bulk-past.js — 벌크 첫 화면의 지난 업로드 (2026-12-24, bulk.js 에서 떼어 냄 — 장혁님 「누르면 바로 보이게」)
   큰 스크립트들보다 먼저 돈다: 이 탭에 기억해 둔 목록을 바로 그리고, clia-gate.js 가 이미 부른 새 목록이 오면 바꾼다. 문구: bulk-i18n.js */
(function () {
  const TX = window.BULK_TX, qs = new URLSearchParams(location.search), L = TX[qs.get('lang')] ? qs.get('lang') : 'en';
  const t = (k, ...a) => { const v = TX[L][k] ?? TX.en[k]; return typeof v === 'function' ? v(...a) : v; };
  const NAME = { shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok Shop' };
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const get = async (p, body) => {
    const r = await fetch(p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  };
  // 지난 업로드 (2026-12-09 장혁 B 확정): 첨부 영역 아래 전체 폭 목록 — 그 나라 · 채널의 모든 벌크 작업 (서버 목록 — 브라우저마다 같다).
  //   최근 10개 + More, 누르면 그 작업 (?job=). 0개면 숨김. 공유 · Fix 링크엔 없다
  // 숨기기 (2026-12-11 장혁님 — 테스트 작업 정리): 관리자에게만 줄마다 Hide · 「Hidden N」 토글(숨긴 것만 보기 → Show). 목록 · 개수에서만 빠지고 작업 · 링크 · 기록은 그대로
  let pastHid = false, at = '', drawn = false, going = null;   // pastHid: 관리자가 숨긴 작업만 보는 중
  async function load() {
    const G = window.CliaGate, hid = pastHid, early = !hid && window.CliaPast, had = !hid && !drawn && G && G.pastSeen ? G.pastSeen(at) : null; window.CliaPast = null;
    if (had) draw(had);
    let r; try { r = await (early ? early.catch(() => get(at)) : get(at + (hid ? '&hidden=1' : ''))); } catch (_) { return; }
    if (hid !== pastHid) return;   // 기다리는 동안 다른 목록으로 바꿨다
    if (!hid && G && G.pastKeep) G.pastKeep(at, r);
    if (!(had && JSON.stringify(had) === JSON.stringify(r))) draw(r);
  }
  function draw(r) {
    drawn = true;
    const list = (r && r.jobs) || [], admin = r && typeof r.hidden === 'number', hidN = admin ? r.hidden : 0;
    if (!pastHid && !list.length && !hidN) { $('past').classList.add('hidden'); $('s1').classList.remove('has-past'); return; }
    if (!$('s1') || $('s1').classList.contains('hidden')) return;
    const fmt = new Intl.DateTimeFormat(L, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const st = (x) => x.state === 'prep' ? t('ps_prep', x.n, x.N) : x.state === 'review' ? t('ps_review', x.n, x.N) : t('ps_' + x.state);
    const row = (x) => `<div class="pu-r"><button class="pu-it" type="button" data-id="${esc(x.group || x.id)}"${x.upload ? ' data-up="1"' : ''}${x.group || x.upload ? ' data-ch="all"' : x.channels && x.channels.length === 1 && !/^c11a/.test(x.id) ? ` data-ch="${esc(x.channels[0])}"` : ''}><span class="pu-f">${esc(x.file || x.id)}</span><span class="pu-s${x.state === 'ready' || x.state === 'checked' ? ' pu-ok' : ''}">${esc(st(x))}</span><span class="pu-m">${esc([(x.channels || []).map((c) => NAME[c] || c).join(', '), x.by, x.at ? fmt.format(new Date(x.at)) : '', t('pastRows', x.rows)].filter(Boolean).join(' · '))}</span></button>${admin && !x.upload ? `<button class="clia-btn pu-x" type="button" data-hide="${esc(x.id)}">${esc(t(pastHid ? 'pastShow' : 'pastHide'))}</button>` : ''}</div>`;
    const FIRST = 10;
    $('pastT').textContent = t('past');
    $('pastN').textContent = String(pastHid ? hidN : (r.total || list.length));
    const hb = $('pastH');
    hb.classList.toggle('hidden', !admin || (!hidN && !pastHid));
    hb.textContent = t('pastHidden', hidN); hb.setAttribute('aria-pressed', pastHid ? 'true' : 'false');
    hb.onclick = () => { pastHid = !pastHid; load(); };
    $('pastL').innerHTML = list.slice(0, FIRST).map(row).join('');
    $('pastMw').classList.toggle('hidden', list.length <= FIRST);
    $('pastM').textContent = t('pastMore');
    $('pastM').onclick = () => { $('pastL').insertAdjacentHTML('beforeend', list.slice(FIRST).map(row).join('')); $('pastMw').classList.add('hidden'); };
    $('pastL').onclick = async (e) => {
      const h = e.target.closest('[data-hide]');
      if (h) {
        h.disabled = true;
        try { await get(`/api/v1/bulk/jobs/${h.dataset.hide}/hide`, { hidden: !pastHid }); }
        catch (_) { h.disabled = false; return; }
        if (pastHid && hidN <= 1) pastHid = false;
        return load();
      }
      const b = e.target.closest('.pu-it'); if (!b) return; const u = new URL(location.href); u.searchParams.set(b.dataset.up ? 'upload' : 'job', b.dataset.id); /* 작업을 만들기 전의 업로드는 ?upload= */ if (b.dataset.ch) u.searchParams.set('channel', b.dataset.ch);   /* 통합 업로드에 들어 있는 작업은 그 묶음으로 · 예전에 하나로 올린 작업은 그 마켓플레이스로 */ location.assign(u.toString());   // 메일 링크와 같은 주소 (?job=) — 화면 종류(check 등)는 그대로
    };
    $('past').classList.remove('hidden');
    $('s1').classList.add('has-past');
  }
  /** 그 나라 · 채널의 목록. 이미 부르고 있으면 그대로 둔다 */
  window.BulkPast = { load(country, channel) { const u = `/api/v1/bulk/jobs?country=${encodeURIComponent(country)}&channel=${channel}`; if (going && at === u) { going = null; return; } at = u; load(); } };
  if (window.CliaPast) { BulkPast.load(String(qs.get('corp')).toLowerCase(), qs.get('channel')); going = true; }
})();
