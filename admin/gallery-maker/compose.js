/* compose.js — 갤러리 자동 제작 (2026-12-24): LG.com 크롤 결과(mirror) + 순서표(plan) → 장 목록. 화면 없음 — 시험은 tests/admin-gallery-maker.test.cjs
     sources(mirror)          쓸 수 있는 사진 [{ url, tk 제목 · 파일 이름의 낱말, title, body, note 원문 주석 번호 있음, from 'gallery'|'page' }]
     planFor(doc, o)          비공개 제안 자료(/api/v1/admin/competitors/proposals)에서 그 나라 · 제품의 순서 → { exact, item } | null. 순서와 고객 질문은 여기(공개 repo)에 적지 않는다
     compose(mirror, item, max) → { slides:[{ kind:'photo'|'card', key, label, role, effect, title, body, note, pics:[url …좋은 순] }], sources }
       맞는 사진이 없는 칸은 pics 가 빈 채로 둔다 (지어내지 않는다) */
(function (root) {
  const STOP = new Set('the a an and or of to in on for with your you is are lg evo tv tvs new pro jpg jpeg png webp feature features gallery product image oled qned nano uhd 4k 2024 2025 2026 2027 d m pc mo inch thum renditions jcr content that every how does type desktop mobile thumbnail sub img card ha wd wm'.split(' '));
  const words = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w));
  const file = (u) => { try { return decodeURIComponent(new URL(u).pathname.split('/jcr:content')[0].split('/').pop() || ''); } catch (_) { return ''; } };
  /** 갤러리 사진은 작은 크기(?w=800)로 온다 — 원래 크기로 */
  const full = (u) => String(u || '').replace(/([?&])w=\d+(&|$)/, (m, a, b) => (b ? a : '')).replace(/[?&]$/, '');
  const urlOf = (m) => full(m && (m.pc_url || m.unified_url || m.mobile_url));
  // 'for free12)' · 'evo3)' · 'TV*' — 원문 각주 번호. 글에서는 빼고 그 장에 표시한다 (각주 내용은 사람이 확인)
  const MARK = /(?<=[\p{L}\p{N}.!?%])\d{1,2}\)|(?<=\S)\*+(?=\s|$)/gu;
  const clean = (s) => String(s || '').replace(/ /g, ' ').replace(MARK, '').replace(/\s+/g, ' ').trim();
  const noted = (s) => { MARK.lastIndex = 0; return MARK.test(String(s || '')); };
  /** 본문은 문장 단위로 자른다 (중간에서 끊지 않는다) */
  function brief(s, max = 150) {
    const t = clean(s); if (t.length <= max) return t;
    let out = ''; for (const x of t.split(/(?<=[.!?。])\s+/)) { if ((out + ' ' + x).length > max) break; out += ' ' + x; }   // 99.9% 의 점에서 나누지 않는다
    return out.trim();
  }
  /** 구간 글 → 제목 · 본문. '짧은 이름 / ## 문장 / 설명' 이면 짧은 이름이 제목 */
  function textOf(s) {
    const L = String((s && s.text) || '').split('\n').map((l) => l.trim()).filter((l) => l && !/^(play|pause) video$/i.test(l) && !/^-\s/.test(l));
    const h = L.findIndex((l) => /^##\s/.test(l)); if (h < 0) return { title: '', body: '', raw: '' };
    const eye = h > 0 ? L[h - 1] : '', head = L[h].replace(/^#+\s*/, ''), rest = L.slice(h + 1).filter((l) => !/^#/.test(l)).join(' ');
    const title = eye && eye.length <= 60 ? eye : head, sub = title === eye ? head : '';
    return { title: clean(title), body: brief(rest) || clean(sub), raw: L.slice(Math.max(0, h - 1)).join(' ') };
  }
  function sources(mirror) {
    const out = [], seen = new Set(), secs = [...(mirror.sections || []), ...(mirror._feature_cards || [])].filter((s) => s && !(s.specs && s.specs.length));
    const add = (m, t, from) => {
      if (!m || m.type === 'video' || m.role === 'icon') return; const url = urlOf(m), k = url.split('?')[0].toLowerCase(); if (!/^https?:/.test(url) || seen.has(k)) return;
      const alt = full(m.mobile_url); seen.add(k); out.push({ url, alt: /^https?:/.test(alt) && alt !== url ? alt : '', from, name: new Set(words(file(url))), tk: new Set(words(t.title + ' ' + t.head)), title: t.title, body: t.body, note: noted(t.raw) });
    };
    const texts = secs.map((s) => ({ s, t: textOf(s) }));
    for (const { s, t } of texts) {
      const head = String(s.text || '').split('\n').filter((l) => /^##\s/.test(l)).join(' ');
      for (const m of s.media || []) add(m, { ...t, head }, 'page');
    }
    // 본문 없는 사진: 같은 제목으로 설명이 있는 구간의 글을 쓴다 (LG.com 은 사진과 설명이 나뉘어 있곤 한다)
    const rich = texts.map((x) => x.t).filter((t) => t.title && t.body);
    for (const o of out) {
      const mine = [...o.name], best = rich.map((t) => ({ t, w: words(t.title) })).filter(({ w }) => w.length > 1 && w.every((x) => mine.includes(x))).sort((a, b) => b.w.length - a.w.length)[0];
      if (best && (!o.body || o.title.length > 60)) { o.title = best.t.title; o.body = best.t.body; o.note = o.note || noted(best.t.raw); }
    }
    for (const g of mirror._gallery || []) add(g, { title: '', body: '', raw: '', head: '' }, 'gallery');
    return out;
  }
  // 낱말이 같거나 앞 세 글자 이상이 같고 길이가 비슷하면 같은 말 (gaming · game, cinema · cinematic)
  const same = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b.slice(0, 4)) || b.startsWith(a.slice(0, 4))) && Math.abs(a.length - b.length) <= 4) || (/^gam(e|ing)/.test(a) && /^gam(e|ing)/.test(b));
  const has = (set, w) => [...set].some((x) => same(x, w));
  /** 그 칸의 낱말과 얼마나 맞나: 파일 이름이 가장 믿을 만하고 제목이 그다음 */
  function fit(src, want) {
    if (want.length > 1 && (src.name.has(want.join('')) || src.tk.has(want.join('')))) return 4;   // ai-dd = AIDD
    let n = 0, hit = 0; if (!want.some((w) => w !== 'ai' && (has(src.name, w) || has(src.tk, w)))) return 0;   // 'AI' 하나만 겹치는 것은 맞은 게 아니다
    for (const w of want) { const f = has(src.name, w), t = has(src.tk, w); if (f || t) hit++; n += (f ? 2 : 0) + (t ? 1.5 : 0); }
    return hit ? n / want.length + hit * 0.5 + (src.body ? 0.3 : 0) + (src.from === 'page' ? 0.2 : 0) : 0;
  }
  const FRONT = /front|정면/i, DIM = /dimension|치수/i;
  const keyWords = (name) => words(String(name || '').replace(/^\d+[-_]?/, ''));
  function compose(mirror, item, max) {
    const src = sources(mirror), gal = src.filter((s) => s.from === 'gallery'), used = new Set(), slides = [];
    const front = gal.find((s) => FRONT.test(file(s.url))) || gal[0], dim = gal.find((s) => DIM.test(file(s.url)));
    const plan = item ? item.cards : [{ name: 'front' }, ...(dim ? [{ name: 'dimension' }] : [])];
    if (front) used.add(front.url);
    plan.forEach((c, i) => {
      const o = { key: c.name || 's' + i, label: c.t || '', role: c.role || '', effect: c.effect || '', title: '', body: '', note: false, pics: [] };
      if (i === 0) return slides.push({ ...o, kind: 'photo', pics: front ? [front.url] : [] });
      if (DIM.test(o.key)) { if (dim) used.add(dim.url); return slides.push({ ...o, kind: 'photo', pics: dim ? [dim.url] : [] }); }
      slides.push({ ...o, kind: 'card', want: keyWords(c.name) });
    });
    // 잘 맞는 칸부터 사진을 준다 — 한 사진은 한 칸만
    const page = src.filter((s) => s.from === 'page'), rank = [];
    slides.forEach((s, i) => { if (s.want) for (const x of page) { const f = fit(x, s.want); if (f > 0) rank.push({ i, x, f }); } });
    rank.sort((a, b) => b.f - a.f);
    for (const r of rank) { const s = slides[r.i]; if (s.pics.length || used.has(r.x.url)) continue; used.add(r.x.url); s.pics = [r.x.url]; Object.assign(s, { title: r.x.title, body: r.x.body, note: r.x.note }); }
    for (const r of rank) { const s = slides[r.i]; if (!used.has(r.x.url) && s.pics.length < 4) s.pics.push(r.x.url); }   // 첫 사진을 못 쓸 때(검은 화면 · 너무 작음)의 다음 후보
    // 순서표가 없으면 페이지에 나온 순서대로
    if (!item) for (const x of page) { if (slides.length >= (max || 8)) break; if (x.title && x.body && !slides.some((s) => s.title === x.title)) slides.push({ kind: 'card', key: 's' + slides.length, label: '', role: '', effect: '', title: x.title, body: x.body, note: x.note, pics: [x.url] }); }
    for (const s of slides) delete s.want;
    return { slides, sources: src.map(({ url, alt, title, body, note, from }) => ({ url, alt, title, body, note, from })) };
  }
  /** 그 칸에 사진 url 을 넣을 때의 글: 설명이 딸린 사진이면 그 글, 같은 이야기의 사진이면 지금 글 그대로, 다른 이야기면 그 사진 제목만 */
  function textFor(slide, url, srcs) {
    const x = srcs.find((s) => s.url === url), now = srcs.find((s) => s.url === slide.pics[0]);
    if (!x || !x.title && !x.body) return { title: slide.title, body: slide.body, note: slide.note };
    if (x.body) return { title: x.title, body: x.body, note: x.note };
    const a = words(file(url)).filter((w) => !/\d/.test(w)), near = now ? words(file(now.url)).filter((w) => a.includes(w)).length : 0;   // 모델 번호(qned85)는 어느 사진에나 있다
    return near >= 2 && slide.title ? { title: slide.title, body: slide.body, note: slide.note } : { title: x.title, body: '', note: x.note };
  }
  const siteOf = (url) => { const m = /^https:\/\/(?:www\.)?lg\.com\/([a-z]{2}(?:_[a-z]{2})?)\/.+/i.exec(String(url || '').trim()); return m ? m[1].toLowerCase() : ''; };
  const REGION = { sea: 'my sg th id ph vn', eu: 'uk de fr it es pl nl se pt at ch be cz hu ro gr dk no fi', la: 'br mx cl co pe ar pa ec', na: 'us ca', me: 'ae sa eg tr il ma', as: 'kr jp tw hk in au nz kz' };
  const regionOf = (site) => Object.keys(REGION).find((k) => REGION[k].split(' ').includes(String(site).split('_')[0])) || '';
  /** 제품군: LG.com 분류(product.category) → 화면의 제품 종류 */
  function typeOf(category, url) {
    const s = [...(category || []), url].join(' ').toLowerCase();
    return /refrig|fridge/.test(s) ? 'fridge' : /wash|laundry|dryer/.test(s) ? 'washer' : /air.?con|air-care|residential air/.test(s) ? 'aircon' : /\btvs?\b|oled|qned/.test(s) ? 'tv' : '';
  }
  const KIND = { tv: /TV/i, washer: /세탁/, aircon: /에어컨/, fridge: /냉장/ };
  function planFor(doc, { site, type }) {
    const all = ((doc && doc.items) || []).filter((i) => KIND[type] && KIND[type].test(i.product)); if (!all.length) return null;
    const own = all.find((i) => i.k === String(site).split('_')[0]); return { exact: !!own, item: own || all[0] };
  }
  const api = { compose, textFor, sources, textOf, brief, clean, noted, siteOf, regionOf, typeOf, planFor, REGION, full, words };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.GmCompose = api;
})(typeof window !== 'undefined' ? window : globalThis);
