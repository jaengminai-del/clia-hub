/**
 * media-pair.js — PC · 모바일 이미지 짝 찾기 + 섹션 정리 (2026-12-14) — crawler-py/media_pair.py · pdp_clean.py 의 JS 판 (이름 규칙만, 그림 비교 없음)
 *
 * 두 구현은 tests/fixtures/media-pair-cases.json 의 같은 사례로 함께 시험한다 — 한쪽을 바꾸면 그 파일과 다른 쪽도 고친다.
 * 쓰는 곳: lg-visibility.js (stem) · server.js (모바일 주소 → PC 주소 추정, 브라우저 안) · shopee-lazada-pdp/index.html (cleanSections)
 *
 *   deviceOf(url)  → 'pc' | 'mobile' | ''      기기 토큰이 이름 앞 · 중간 · 끝 어디에 있든 (desktop/mobile/pc/mo/d/m/dt/mb/web/app/sp …)
 *   stem(url)      → 비교용 이름 (기기 토큰 · 버전 · 크기 · 확장자 뺌)
 *   nameScore(a,b) → 0~1 (1 = 같은 stem, 0.7 = 끝 번호만 다름 — 그림으로 확인할 후보)
 *   pairMedia(media) → { media, left }        한 섹션의 PC만 + 모바일 전용을 한 항목으로
 *   cleanSections(sections) → { sections, stats }   짝 · LG 구독 홍보 빼기 · 앞 섹션 그림 다시 붙이지 않기
 */
(function (root) {
  'use strict';
  const EXT = /\.(jpe?g|png|webp|gif|avif|svg|mp4|webm|mov)$/i;
  const PC = new Set(['desktop', 'desk', 'dsk', 'dt', 'pc', 'web', 'd']);
  const LONG_DEV = new Set(['desktop', 'desk', 'mobile', 'moblie', 'mobil', 'mobi']);
  const DEV_TOKEN = /^(desktop|desk|dsk|dt|pc|web|d|mobile|moblie|mobil|mobi|mob|mo|mb|m|sp|app)(v+\d{0,3}|\d{1,4})?$/;
  const NOISE = /^(v|v\d+|ver\d*|new|final|vf|edit|re|copy|thumbnail|thumb|\d{3,4}x\d{3,4}|\d{3,4}w|\d{4})$/;
  const SEP = /[-_ .()+,~]+/;
  const PATH_DEV = /\/(desktop|pc|d|dt|web|mobile|mo|m|mob|sp)\//gi;
  const NAME_MIN = 0.88, NEAR = 0.7;

  const name = (u) => String(u || '').split('?')[0].split('#')[0].replace(/\/+$/, '').split('/').pop().toLowerCase().replace(EXT, '');

  function tokens(u) {
    const out = [];
    for (const t of name(u).split(SEP)) {
      if (!t) continue;
      const m = DEV_TOKEN.exec(t);
      if (m) {
        out.push(['', PC.has(m[1]) ? 'pc' : 'mobile']);
        let suf = m[2] || '';
        if (suf && !LONG_DEV.has(m[1])) {
          suf = suf.replace(/^v+/, '');
          if (suf) out.push([suf, '']);
        }
        continue;
      }
      out.push([t, '']);
    }
    return out;
  }

  function deviceOf(u) {
    const devs = new Set(tokens(u).map((x) => x[1]).filter(Boolean));
    if (devs.size === 1) return [...devs][0];
    if (!devs.size) {
      const m = String(u || '').split('?')[0].toLowerCase().match(PATH_DEV);
      if (m) return /^\/(desktop|pc|d|dt|web)\/$/.test(m[m.length - 1]) ? 'pc' : 'mobile';
    }
    return '';
  }

  function stem(u) {
    const toks = tokens(u).filter(([t, d]) => !d && t && !NOISE.test(t)).map((x) => x[0]);
    return toks.join('-') || name(u);
  }

  function pictureKey(u) {
    const path = String(u || '').split('?')[0].split('#')[0].toLowerCase().replace(/^https?:\/\/[^/]+/, '');
    const folder = path.split('/').slice(0, -1).filter((p) => p && !DEV_TOKEN.test(p)).join('/');
    return folder + '/' + stem(u);
  }

  const numTokens = (u) => tokens(u).filter(([t, d]) => !d && /^\d+$/.test(t)).map((x) => x[0]);

  // difflib.SequenceMatcher.ratio 와 같은 뜻의 간단판 (최장 공통 부분 문자열을 되풀이)
  function ratio(a, b) {
    const match = (a, b) => {
      if (!a || !b) return 0;
      let best = 0, ia = 0, ib = 0;
      for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) {
        let k = 0; while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++;
        if (k > best) { best = k; ia = i; ib = j; }
      }
      if (!best) return 0;
      return best + match(a.slice(0, ia), b.slice(0, ib)) + match(a.slice(ia + best), b.slice(ib + best));
    };
    return (a.length + b.length) ? 2 * match(a, b) / (a.length + b.length) : 1;
  }

  function nameScore(a, b) {
    const sa = stem(a), sb = stem(b);
    if (sa === sb) return 1;
    const na = numTokens(a), nb = numTokens(b);
    const ta = sa.split('-'), tb = sb.split('-');
    if (na.join('-') !== nb.join('-')) {
      const words = (ts) => ts.filter((t) => !/^\d+$/.test(t)).join('-');
      const lead = (ts) => { let k = -1; ts.forEach((t, i) => { if (!/^\d+$/.test(t)) k = i; }); return ts.slice(0, k + 1).join('-'); };
      return words(ta) && words(ta) === words(tb) && lead(ta) === lead(tb) ? NEAR : 0;
    }
    if (ta.length !== tb.length) {
      const [s, l] = ta.length < tb.length ? [ta, tb] : [tb, ta];
      if (l.slice(-s.length).join('-') === s.join('-')) return 0.9;
    }
    return ratio(sa, sb);
  }

  const pcOnly = (m) => m.type !== 'video' && !!m.pc_url && !m.mobile_url && deviceOf(m.pc_url) !== 'mobile';
  const mobileOnly = (m) => m.type !== 'video' && !!m.mobile_url && (!m.pc_url || m.pc_url === m.mobile_url) && deviceOf(m.mobile_url) !== 'pc';

  function pairMedia(list) {
    const media = (list || []).map((m) => ({ ...m }));
    const pcs = [], mos = [];
    media.forEach((m, i) => { if (pcOnly(m)) pcs.push(i); else if (mobileOnly(m)) mos.push(i); });
    if (!pcs.length || !mos.length) return { media, left: 0 };
    const cand = [];
    for (const p of pcs) for (const q of mos) cand.push([nameScore(media[p].pc_url, media[q].mobile_url), p, q]);
    cand.sort((x, y) => y[0] - x[0] || y[1] - x[1] || y[2] - x[2]);
    const usedPc = new Set(), drop = new Set();
    for (const [sc, p, q] of cand) {
      if (sc < NAME_MIN) break;
      if (usedPc.has(p) || drop.has(q)) continue;
      media[p].mobile_url = media[q].mobile_url;
      if (!media[p].alt && media[q].alt) media[p].alt = media[q].alt;
      usedPc.add(p); drop.add(q);
    }
    const left = Math.min(pcs.filter((p) => !usedPc.has(p)).length, mos.filter((q) => !drop.has(q)).length);
    return { media: media.filter((_, i) => !drop.has(i)), left };
  }

  const SUBSCRIBE_URL = /subscribe-feature|\/subscribe\/|lg-subscribe/i;
  const SUBSCRIBE_TEXT = /\bLG\s*Subscribe\b|[฀-๿]\s*Subscribe\b|\bSubscribe\s*[฀-๿]/i;

  function isSubscribe(s) {
    const urls = [];
    for (const m of s.media || []) for (const k of ['pc_url', 'mobile_url', 'unified_url']) if (m[k]) urls.push(m[k]);
    for (const c of s.cards || []) if (c.img) urls.push(c.img);
    if (urls.length && urls.every((u) => SUBSCRIBE_URL.test(u))) return true;
    const text = [s.text || '', ...(s.text_roles || []).map((r) => r.text || ''), ...(s.disclaimers || [])].join(' ');
    return SUBSCRIBE_TEXT.test(text);
  }

  function cleanSections(sections) {
    const stats = { paired: 0, pair_suspects_left: 0, subscribe_dropped: 0, repeat_images_dropped: 0 };
    let secs = (sections || []).map((s) => {
      const r = pairMedia(s.media || []);
      stats.paired += (s.media || []).length - r.media.length; stats.pair_suspects_left += r.left;
      return r.media.length !== (s.media || []).length ? { ...s, media: r.media } : s;
    });
    const out = []; let prev = false;
    for (const s of secs) {
      const disc = typeof s.order === 'string' && s.order.includes('disclaimer');
      if (s.specs && s.specs.length) { out.push(s); prev = false; continue; }
      if (isSubscribe(s) || (prev && disc && !(s.media || []).length)) { stats.subscribe_dropped++; prev = true; continue; }
      prev = false; out.push(s);
    }
    secs = []; const seen = new Set();
    for (let s of out) {
      const media = s.media || [];
      if ((s.specs && s.specs.length) || !media.length) { secs.push(s); continue; }
      const keep = [], mine = new Set();
      for (const m of media) {
        const ks = ['pc_url', 'mobile_url', 'unified_url'].filter((k) => m[k]).map((k) => pictureKey(m[k]));
        if (m.type !== 'video' && ks.length && ks.some((k) => seen.has(k))) { stats.repeat_images_dropped++; continue; }
        keep.push(m); ks.forEach((k) => mine.add(k));
      }
      mine.forEach((k) => seen.add(k));
      if (keep.length !== media.length) {
        if (!keep.length && !String(s.text || '').trim()) continue;
        s = { ...s, media: keep };
      }
      secs.push(s);
    }
    return { sections: secs, stats };
  }

  /** 모바일 주소 → 같은 그림의 PC 주소 후보들 (브라우저 DOM 에서 찾아볼 것) — 기기 토큰을 짝 낱말로 바꾼다 */
  function desktopGuesses(u) {
    if (deviceOf(u) !== 'mobile') return [];
    const swap = { mobile: 'desktop', moblie: 'desktop', mobil: 'desktop', mobi: 'desktop', mob: 'desk', mo: 'pc', mb: 'dt', m: 'd', sp: 'pc', app: 'web' };
    const out = new Set();
    const s = String(u);
    const re = /(^|[-_ ./(])(mobile|moblie|mobil|mobi|mob|mo|mb|m|sp|app)(?=(v+\d{0,3}|\d{1,4})?([-_ ./)]|$))/gi;
    let m;
    while ((m = re.exec(s))) {
      const w = m[2], lower = w.toLowerCase();
      let rep = swap[lower];
      if (w === w.toUpperCase()) rep = rep.toUpperCase(); else if (w[0] === w[0].toUpperCase()) rep = rep[0].toUpperCase() + rep.slice(1);
      out.add(s.slice(0, m.index + m[1].length) + rep + s.slice(m.index + m[1].length + w.length));
      if (lower === 'mobile' || lower === 'm') {
        const alt = lower === 'mobile' ? 'pc' : 'D';
        out.add(s.slice(0, m.index + m[1].length) + (w === w.toUpperCase() ? alt.toUpperCase() : alt) + s.slice(m.index + m[1].length + w.length));
      }
    }
    return [...out];
  }

  const api = { deviceOf, stem, pictureKey, nameScore, pairMedia, cleanSections, isSubscribe, desktopGuesses, NAME_MIN, NEAR };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CliaMediaPair = api;
})(typeof window !== 'undefined' ? window : this);
