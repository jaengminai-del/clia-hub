// 벌크 화면 최소화 (2026-12-23) — 준비를 기다리는 동안 × 를 누르면 멈출 것 같다는 의견에서.
//   벌크 화면(iframe)을 지우지 않고 숨겨 둔다: 보던 자리 · 고른 것이 그대로이고, 진행률은 아래 막대에 보인다. 막대를 누르면 다시 연다.
//   화면마다 id(bulkOverlay · bulkFrame)는 '지금 띄운 것' 하나만 갖는다 → 최소화하면 id 를 새 빈 틀에 넘긴다.
//   그래서 Shopee 를 최소화한 채 Lazada 를 열 수 있고, 허브의 다른 코드(로고 · 닫기 · 주소 기억)는 그대로다.
//   허브를 새로고침하면 작업이 만들어진 것(job)만 최소화된 채로 되살린다 — 준비 자체는 서버에서 계속된다.
(() => {
  const KEY = 'clia-bulk-min', $ = (id) => document.getElementById(id);
  const TX = {
    en: { open: 'Open Bulk Excel', match: 'Checking the file', run: 'Preparing', ready: 'Ready to review', stop: 'Stopped', idle: 'Open to continue', region: 'Minimized Bulk Excel' },
    ko: { open: '벌크 엑셀 열기', match: '파일 확인 중', run: '준비 중', ready: '검토할 수 있어요', stop: '멈춤', idle: '열어서 계속하기', region: '최소화한 벌크 엑셀' },
    th: { open: 'เปิด Bulk Excel', match: 'กำลังตรวจไฟล์', run: 'กำลังเตรียม', ready: 'พร้อมตรวจสอบ', stop: 'หยุดแล้ว', idle: 'เปิดเพื่อทำต่อ', region: 'Bulk Excel ที่ย่อไว้' },
    de: { open: 'Bulk Excel öffnen', match: 'Datei wird geprüft', run: 'Wird vorbereitet', ready: 'Bereit zur Prüfung', stop: 'Angehalten', idle: 'Zum Fortfahren öffnen', region: 'Minimiertes Bulk Excel' },
    ar: { open: 'فتح Bulk Excel', match: 'جارٍ فحص الملف', run: 'جارٍ التجهيز', ready: 'جاهز للمراجعة', stop: 'متوقف', idle: 'افتح للمتابعة', region: 'Bulk Excel المصغّر' },
  };
  const tx = (k) => (TX[_txLang()] || TX.en)[k];
  const NAME = { all: 'Bulk upload', shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok Shop' };
  const list = [];   // { ov, frame, ch, corp, q, st }
  const qOf = (q, k) => new URLSearchParams(q || '').get(k) || '';
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(list.filter((x) => qOf(x.q, 'job')).map(({ ch, corp, q, st }) => ({ ch, corp, q, st })))); } catch (_) {} };
  const setQ = (q) => { try { if (q) sessionStorage.setItem('clia-bulk-url', q); else sessionStorage.removeItem('clia-bulk-url'); } catch (_) {} };
  const getQ = () => { try { return sessionStorage.getItem('clia-bulk-url') || ''; } catch (_) { return ''; } };
  // 지금 띄운 틀에서 id 를 떼어 숨기고, 같은 자리에 빈 틀을 새로 둔다. iframe 을 옮기면 다시 불러오므로 자리는 그대로 둔다.
  //   display:none 이 아니라 visibility — 크기가 0 이 되면 벌크 화면이 배치를 잃는다
  function park(ov, frame) {
    const blank = ov.cloneNode(true);
    blank.style.display = 'none'; blank.querySelector('iframe').removeAttribute('src');
    ov.removeAttribute('id'); frame.removeAttribute('id');
    ov.style.visibility = 'hidden'; ov.style.pointerEvents = 'none'; ov.inert = true;
    ov.after(blank);
  }
  function minimize(st) {
    const ov = $('bulkOverlay'), frame = $('bulkFrame'), q = getQ();
    if (ov.style.display !== 'block') return;
    const x = { ov, frame, ch: frame.dataset.ch || qOf(q, 'channel'), corp: CORP, q, st: st || { state: 'idle' } };
    park(ov, frame); setQ(''); list.push(x); save(); draw();
    if (x.pill) x.pill.focus();
    loadCrawledProducts();
  }
  function restore(x) {
    const i = list.indexOf(x), now = $('bulkOverlay'); if (i < 0 || now.style.display === 'block') return false;
    now.remove(); list.splice(i, 1);
    x.ov.id = 'bulkOverlay'; x.frame.id = 'bulkFrame'; x.frame.dataset.ch = x.ch;
    x.ov.style.visibility = ''; x.ov.style.pointerEvents = ''; x.ov.inert = false; x.ov.style.display = 'block';
    setQ(x.q); save(); draw(); x.frame.focus();
    return true;
  }
  function line(st) {
    const pct = Math.max(0, Math.min(100, Math.floor(+st.pct || 0)));
    return st.state === 'match' || st.state === 'run' ? `${tx(st.state)} · ${pct}%` : tx(TX.en[st.state] ? st.state : 'idle');
  }
  function draw() {
    let box = $('bulkMin');
    if (!box) { box = document.createElement('div'); box.id = 'bulkMin'; box.className = 'bmin'; box.setAttribute('role', 'group'); box.setAttribute('data-no-i18n', ''); document.body.appendChild(box); }
    box.setAttribute('aria-label', tx('region'));
    for (const x of list) {
      if (!x.pill) {
        x.pill = document.createElement('button'); x.pill.type = 'button'; x.pill.className = 'bmin-it';
        x.pill.innerHTML = '<span class="bmin-ch"></span><span class="bmin-tx"><b></b><span></span></span><i class="bmin-bar"><i></i></i>';
        x.pill.onclick = () => restore(x);
      }
      const [ch, tt] = x.pill.children, busy = x.st.state === 'match' || x.st.state === 'run';
      ch.textContent = x.st.ch || NAME[x.ch] || 'Bulk Excel';   // 통합 화면은 올린 마켓플레이스 이름 (2026-12-24)
      tt.firstChild.textContent = x.st.file || 'Bulk Excel'; tt.lastChild.textContent = line(x.st);
      x.pill.title = tx('open'); x.pill.setAttribute('aria-label', `${tx('open')} · ${ch.textContent} · ${x.st.file || ''} · ${line(x.st)}`);
      x.pill.classList.toggle('bmin-ok', x.st.state === 'ready');
      x.pill.lastChild.style.visibility = busy ? '' : 'hidden';
      x.pill.lastChild.firstChild.style.width = Math.max(0, Math.min(100, +x.st.pct || 0)) + '%';
      x.pill.hidden = x.corp !== CORP;   // 다른 법인으로 들어가면 그 법인 것만 보인다
      if (x.pill.parentNode !== box) box.appendChild(x.pill);
    }
    for (const p of [...box.children]) if (!list.some((x) => x.pill === p)) p.remove();
  }
  const clean = (s) => ({ state: String((s && s.state) || 'idle'), pct: +(s && s.pct) || 0, file: String((s && s.file) || '').slice(0, 200), ch: String((s && s.ch) || '').slice(0, 60) });
  window.addEventListener('message', (e) => {
    const d = e.data; if (!d || typeof d !== 'object') return;
    if (d.type === 'clia-bulk-min' && e.source === $('bulkFrame').contentWindow) return minimize(clean(d.st));
    const x = list.find((y) => y.frame.contentWindow === e.source); if (!x) return;
    if (d.type === 'clia-bulk-state') { const st = clean(d.st); x.st = { ...st, file: st.file || x.st.file }; save(); draw(); }
    if (d.type === 'clia-bulk-url' && typeof d.q === 'string' && BULK_Q.test(d.q)) { x.q = d.q; save(); }
  });
  window.CliaBulkMin = {
    // 올리던 화면(아직 작업이 없는 것)을 최소화해 두었으면 새로 열지 않고 그것을 다시 연다.
    //   이미 준비 중인 것은 막대로 연다 — 버튼이 하나뿐이라(2026-12-24) 다음 파일을 올릴 새 화면이 필요하다
    reopen: (ch) => { const x = list.find((y) => y.ch === ch && y.corp === CORP && !qOf(y.q, 'job')); return !!x && restore(x); },
    draw,
    clear: () => { for (const x of list.splice(0)) x.ov.remove(); save(); draw(); },   // 로그아웃: 화면만 치운다 — 준비는 서버에서 계속된다
  };
  window.addEventListener('load', () => {
    let a = []; try { a = JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch (_) {}
    for (const { ch, corp, q, st } of Array.isArray(a) ? a : []) {
      if (corp !== CORP || !SL_CORPS.includes(corp) || typeof q !== 'string' || !BULK_Q.test(q) || !qOf(q, 'job')) continue;
      const cur = $('bulkOverlay'), ov = cur.cloneNode(true), frame = ov.querySelector('iframe');
      ov.removeAttribute('id'); frame.removeAttribute('id');
      Object.assign(ov.style, { display: 'block', visibility: 'hidden', pointerEvents: 'none' }); ov.inert = true;
      frame.src = CRAWLER_API + '/bulk/' + q; cur.after(ov);
      list.push({ ov, frame, ch, corp, q, st: clean(st) });
    }
    save(); draw();
  });
})();
