/* pdp-block.js — PDP HTML 블록 표시 (2026-12-10): 벌크 Review 하나씩 보기에서 고른 블록을 빌더 Fix 에서 다시 찾는다.
   블록 = 의미 있는 가장 작은 단위 (이미지 · 제목 · 문단 · 목록 항목 · 표 칸 · 글자를 바로 가진 상자).
   표시 = 경로(뿌리 아래 자식 번호, 같은 문서에서만 맞다) + 모양(태그 · 글자 160자 · 그림 파일 이름) + 같은 모양 중 몇 번째(k).
   리뷰 문서(슬라이스를 찍은 HTML)와 빌더 문서는 감싸는 틀이 달라 경로가 다를 수 있다 → 빌더는 모양으로 찾는다.
   CliaPdpBlock.blockOf(el, root) · describe(el, root) · match(root, block, { path }) */
(function () {
  const BLOCK = 'img,picture,video,svg,h1,h2,h3,h4,h5,h6,p,li,td,th,dt,dd,figcaption,blockquote,caption';
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  function blockOf(el, root) {
    const W = (el && el.ownerDocument && el.ownerDocument.defaultView) || window;
    for (let x = el; x && x !== root; x = x.parentElement) {
      if (x.matches('img') && x.parentElement && x.parentElement.matches('picture')) return x.parentElement;
      if (x.matches(BLOCK) || (ownText(x) && W.getComputedStyle(x).display !== 'inline')) return x;
    }
    return null;
  }
  // 그림 파일 이름 (이미지 사본 주소 …?url=<원래 주소> 는 원래 주소로) — 두 문서가 같은 그림을 같은 이름으로
  const srcOf = (el) => {
    const im = el.matches('img') ? el : el.querySelector('img'); if (!im) return '';
    let u = im.getAttribute('src') || ''; const m = /[?&]url=([^&]+)/.exec(u); if (m) { try { u = decodeURIComponent(m[1]); } catch (_) {} }
    return u.split(/[?#]/)[0].split('/').pop().slice(0, 120);
  };
  // 블록 글자 — 빌더 편집 모드가 블록 안에 넣는 버튼(삭제 × 등) 글자는 빼고
  const textOf = (el) => {
    let t = ''; const w = el.ownerDocument.createTreeWalker(el, 4);
    for (let n = w.nextNode(); n; n = w.nextNode()) { const b = n.parentElement && n.parentElement.closest('button'); if (!b || !el.contains(b)) t += n.data; }
    return norm(t).slice(0, 160);
  };
  const sameAs = (root, tag, text, src) => [...root.querySelectorAll(tag)].filter((x) => textOf(x) === text && srcOf(x) === src);
  function describe(el, root) {
    const path = []; for (let x = el; x && x !== root; x = x.parentElement) path.unshift([...x.parentElement.children].indexOf(x));
    const tag = el.tagName.toLowerCase(), text = textOf(el), src = srcOf(el);
    return { path: path.join('/'), tag, text, src, k: Math.max(0, sameAs(root, tag, text, src).indexOf(el)) };
  }
  // 저장한 블록 → 이 문서의 요소 (path: true 면 경로 먼저 — 같은 문서일 때). 못 찾으면 null
  function match(root, block, o) {
    if (!root || !block || !/^[a-z][a-z0-9]{0,11}$/.test(block.tag || '')) return null;
    if (o && o.path) {
      let el = root; for (const k of String(block.path || '').split('/').filter((x) => x !== '')) el = el && el.children[+k];
      if (el && el !== root && el.tagName.toLowerCase() === block.tag && textOf(el) === block.text) return el;
    }
    const same = sameAs(root, block.tag, block.text || '', block.src || '');
    return same[block.k] || same[0] || null;
  }
  window.CliaPdpBlock = { blockOf, describe, match, norm };
})();
