/* bulk-pdp-html.js — 하나씩 보기 PDP 를 슬라이스 JPG 대신 같은 HTML 로 (2026-12-10, 장혁님 요청)
   슬라이스는 crawler-py/content_gen/slices.py 가 HTML 을 크롬으로 찍어 자른 것 → 같은 문서(_document) · 같은 폭 · 같은 글꼴로 띄우면 똑같이 보인다.
   - 문서: 그 슬라이스 묶음(해시)을 찍은 바로 그 HTML (/media/slices/<hash>/doc.json, slices.py 가 같이 남김). 없거나 장 수가 다르면 슬라이스 그대로
   - iframe sandbox="allow-same-origin" (스크립트 없음 — 문서 안의 스크립트 · onerror 는 돌지 않는다). 부모가 블록을 찾으려고 문서를 읽는다
   - [수정 요청] 동안 가운데 제품 하나만 (bulk-check.js annotate). 평소 보기 · 에디터 화면 · 양옆 카드 · 목록은 슬라이스 이미지 + 저장한 블록 자리 (속도, 2026-12-10 장혁님)
   - 카드 폭에 맞게 축소 (transform), 슬라이스 장은 그대로 아래에 두어 높이 · 문제 표시 · 주석 자리가 바뀌지 않게 (그림만 숨김)
   - 자른 자리는 얇은 선 (CSS .ck-html .dk-si + .dk-si::before)
   BulkPdpHtml.attach(card, imgs) → Promise<bool> · detach(card) · blockAt(card, x, y) · rectIn(card, el, layer) · find(card, block) · frameOf(card) */
(function () {
  const docs = new Map();   // hash → Promise<doc|null>
  const hashOf = (imgs) => { const m = /\/media\/slices\/([0-9a-f]{20})\/[\w-]+\.(?:jpg|png)/.exec((imgs && imgs[0]) || ''); return m && imgs.every((s) => s.includes(`/media/slices/${m[1]}/`)) ? m[1] : null; };
  function load(hash) {
    if (!docs.has(hash)) docs.set(hash, fetch(`/media/slices/${hash}/doc.json`, { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).catch(() => null));
    return docs.get(hash);
  }
  // slices.py _document 과 같은 문서. lg.com 이미지는 이 서버의 사본으로 (slices.py 도 사본으로 그렸다 — image-cache.js)
  const LG = /https:\/\/(?:[a-z0-9-]+\.)*lg\.com\/[^"'\s)<>]+/gi;
  const docHtml = (d) => `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="${location.origin}/css/fonts.css">
<style>
  html, body { margin: 0; padding: 0; background: #FFFFFF; }
  #slice-root { width: ${d.vw}px; background: #FFFFFF; }
  #slice-root img { max-width: 100%; }
</style></head><body><div id="slice-root">${String(d.html).replace(LG, (u) => `${location.origin}/api/v1/img-cache?url=${encodeURIComponent(u.replace(/&amp;/g, '&'))}`)}</div></body></html>`;

  // 작은 그림은 원래 크기까지만 — slices.py _JS_SMALL_IMAGES 와 같은 규칙 · 같은 기준(SMALL_IMAGE_PX 480, 2026-12-14).
  //   슬라이스를 찍을 때 그렇게 그렸으니 여기서도 같게 해야 자른 자리 · 블록 자리가 맞는다
  const SMALL_IMAGE_PX = 480;
  function smallImages(D) {
    const root = D.getElementById('slice-root'); if (!root) return;
    for (const im of root.querySelectorAll('img')) {
      const nw = im.naturalWidth;
      if (!(im.complete && nw > 0 && nw < SMALL_IMAGE_PX)) continue;
      const cs = D.defaultView.getComputedStyle(im);
      if (cs.maxWidth === 'none' || cs.position === 'absolute' || im.getBoundingClientRect().width <= nw + 0.5) continue;
      im.style.maxWidth = nw + 'px';
      if (cs.display === 'block') { im.style.marginLeft = 'auto'; im.style.marginRight = 'auto'; }
    }
  }
  function fit(card) {
    const f = card._html; if (!f || !f.ifr.isConnected) return;
    const box = f.ifr.parentElement, s = box.clientWidth / f.doc.content_width;
    const d = f.doc, right = Math.max(0, d.vw - d.content_left - d.content_width);   // 슬라이스는 콘텐츠 폭만 찍었다 — 양옆 여백은 잘라 낸다
    Object.assign(f.ifr.style, { width: d.vw + 'px', height: (f.bottom || d.height) + 'px', transform: `scale(${s}) translateX(${-d.content_left}px)`, clipPath: `inset(0 ${right}px 0 ${d.content_left}px)` });
    f.s = s;
  }
  // 띄우는 중이면 다 뜰 때까지 같이 기다린다 (예전엔 뜨기 전에 '됐다'고 답해 넣을 자리가 안 나올 수 있었다)
  function attach(card, imgs) {
    if (!card._htmlTry) { card._htmlTry = true; card._htmlP = start(card, imgs); }
    return card._htmlP;
  }
  async function start(card, imgs) {
    const hash = hashOf(imgs), box = card.querySelector('.ck-imgs');
    if (!hash || !box) return false;
    const d = await load(hash);
    // 그 묶음의 문서여야 한다: 장 수 = 자른 자리 수 - 1 (다르면 다른 판 — 슬라이스 그대로)
    //   Shopee 는 앞 12장만 쓴다 (SG 는 PDP 가 길어 거의 늘 — 2026-12-21): 이름이 slice-01 · 02 … 차례인 앞 N장이면 문서도 N장째 아래 끝까지만
    const n = imgs.length, lead = imgs.every((s, i) => Number((/\/slice-(\d+)\.(?:jpg|png)(?:[?#]|$)/.exec(s) || [])[1]) === i + 1);
    if (!d || !d.html || !Array.isArray(d.cuts) || !(d.cuts.length === n + 1 || (lead && d.cuts.length > n + 1)) || !card.isConnected) return false;
    const ifr = document.createElement('iframe');
    ifr.className = 'dk-html'; ifr.setAttribute('sandbox', 'allow-same-origin'); ifr.setAttribute('aria-hidden', 'true'); ifr.tabIndex = -1;
    ifr.setAttribute('scrolling', 'no'); ifr.loading = 'eager';
    card._html = { ifr, doc: d, hash, s: 1, bottom: d.cuts[n] };   // 보이는 문서 높이 = 마지막으로 쓴 장의 아래 끝
    box.prepend(ifr); fit(card);
    await new Promise((ok) => { ifr.addEventListener('load', ok, { once: true }); setTimeout(ok, 20000); ifr.srcdoc = docHtml(d); });   // 지워진 문서는 load 가 안 온다
    if ((card._html && card._html.ifr) !== ifr) return false;
    const D = ifr.contentDocument;
    if (!D || !D.getElementById('slice-root')) { ifr.remove(); card._html = null; return false; }
    // 그림 · 글꼴이 다 온 뒤 바꾼다 (반쯤 그려진 문서가 보이지 않게) — 오래 걸리면 슬라이스 그대로 두고 뒤에서 바꿈
    await Promise.race([Promise.all([D.fonts ? D.fonts.ready : 0, ...[...D.images].map((im) => (im.complete ? 0 : new Promise((r) => { im.addEventListener('load', r, { once: true }); im.addEventListener('error', r, { once: true }); })))]), new Promise((r) => setTimeout(r, 20000))]);
    if (!ifr.isConnected || (card._html && card._html.ifr) !== ifr) return false;
    smallImages(D);
    fit(card); box.classList.add('ck-html');
    if (!card._htmlRo) { card._htmlRo = new ResizeObserver(() => fit(card)); card._htmlRo.observe(box); }
    return true;
  }
  // 문서 지우기 (다른 제품으로 넘어갈 때 — 메모리). 받은 문서(doc.json) · 글꼴 · 그림은 브라우저 · 위 Map 에 남아 다시 띄울 때 그대로 쓴다
  function detach(card) {
    if (!card || (!card._html && !card._htmlTry)) return;
    if (card._liveOff) card._liveOff();   // 화면에서 고친 문서였다 (bulk-missing.js)
    if (card._htmlRo) { card._htmlRo.disconnect(); card._htmlRo = null; }
    if (card._html) { card._html.ifr.remove(); card._html = null; }
    card._htmlTry = false;
    const box = card.querySelector('.ck-imgs'); if (box) box.classList.remove('ck-html');
  }
  const frameOf = (card) => (card && card._html && card.querySelector('.ck-html') ? card._html : null);

  const B = () => window.CliaPdpBlock;   // 블록 표시 (shared/pdp-block.js — 빌더 Fix 도 같은 규칙으로 찾는다)
  // 화면 좌표 → 블록 (없으면 null)
  function blockAt(card, cx, cy) {
    const f = frameOf(card); if (!f) return null;
    const r = f.ifr.getBoundingClientRect(), z = r.width / f.doc.vw, D = f.ifr.contentDocument, root = D && D.getElementById('slice-root');
    if (!root || !z) return null;
    const hit = D.elementFromPoint((cx - r.left) / z, (cy - r.top) / z);
    const el = hit && B().blockOf(hit, root);
    return el ? { el, block: B().describe(el, root) } : null;
  }
  // 블록의 자리 — 층(주석 층 · .ck-imgs) 기준 비율
  function rectIn(card, el, layer) {
    const f = frameOf(card); if (!f) return null;
    const r = f.ifr.getBoundingClientRect(), z = r.width / f.doc.vw, b = el.getBoundingClientRect(), lr = layer.getBoundingClientRect();
    const P = 4;   // 테두리가 글자에 붙지 않게 화면 4px 바깥으로
    const left = Math.max(r.left + b.left * z - P, lr.left), right = Math.min(r.left + b.right * z + P, lr.right);
    const top = Math.max(r.top + b.top * z - P, lr.top), bottom = Math.min(r.top + b.bottom * z + P, lr.bottom);
    return { x: (left - lr.left) / lr.width, y: (top - lr.top) / lr.height, w: Math.max(0, right - left) / lr.width, h: Math.max(0, bottom - top) / lr.height };
  }
  // 저장한 블록을 이 문서에서 다시 찾기 (같은 문서 — 경로 먼저, 그다음 모양)
  function find(card, block) {
    const f = frameOf(card); return f ? B().match(f.ifr.contentDocument.getElementById('slice-root'), block, { path: true }) : null;
  }
  window.BulkPdpHtml = { attach, detach, blockAt, rectIn, find, frameOf, fit, _hashOf: hashOf, _docHtml: docHtml };
})();
