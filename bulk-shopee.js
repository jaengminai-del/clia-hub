/**
 * bulk-shopee.js — Shopee 싱가포르(SG) 설명 칸: 원래 글은 그대로, 이미지 주소만 CLIA 것으로 (2026-12-15 장혁님)
 *
 * 실제 SG 파일(mass_update_basic_info, 1,158행): 설명 칸 = 긴 글(프로모션 · 사은품 · Product Description · Key Features ·
 *   Warranty · 배송 · A/S · 반품 약관 · 면책 문구) + 맨 끝에 Shopee 이미지 주소(cf.shopee.sg, 한 줄에 하나, 최대 12줄).
 *   705행이 이미지 주소가 있고, 그중 3행만 주소 뒤에 글이 더 있다.
 * → 원래 칸에서 Shopee 이미지 주소 줄만 빼고 나머지 글은 글자 · 줄바꿈 · 기호(보이지 않는 문자 포함) 하나도 바꾸지 않는다.
 *   새 이미지 주소는 원래 주소가 있던 자리에 (주소 뒤 글은 그대로 그 뒤에). 주소가 없던 행은 글 맨 아래에 빈 줄 하나 + 주소.
 *
 * 한도 (근거는 PR 본문):
 *   TEXT_MAX 5,000 — 이미지 주소 줄을 뺀 글자 수. 실제 SG 파일의 글만 길이 최대가 정확히 5,000 (라이브 상품).
 *     주소까지 합치면 5,707 인 행도 라이브 → Shopee 는 주소 줄을 이 한도에 세지 않는다 (archive.js textLen 과 같은 셈).
 *     글은 절대 자르지 않는다 — 넘으면 Review 에 알림만 (tooLong).
 *   CELL_MAX 32,767 — 엑셀 칸 한 개 한도. 이것을 넘을 때만 뒤 이미지부터 뺀다 (cut — Review 의 n12 안내).
 */
// Shopee 이미지 주소 — bulk-routes.js MARKET_SIG.shopee.host 와 같은 규칙
const HOST = /susercontent\.com|(?:^|[/.])cf\.shopee\.|shopee\.(?:co\.th|sg|com\.my|ph|vn|co\.id|tw)\//;
const MAX_IMAGES = 12;
const TEXT_MAX = 5000;
const CELL_MAX = 32767;

/** 한 줄 전체가 Shopee 이미지 주소 하나인지 (앞뒤 공백 · \r 은 봐 준다) */
const isImgLine = (l) => { const t = String(l).trim(); return /^https?:\/\/\S+$/i.test(t) && HOST.test(t); };

/** 원래 칸 → { before, after, text, n } — before + [이미지 자리] + after. text = 이미지 주소를 뺀 글 (세는 글), n = 원래 이미지 줄 수 */
function split(orig) {
  const s = String(orig || ''), L = s.split('\n');
  const idx = L.reduce((a, l, i) => (isImgLine(l) ? [...a, i] : a), []);
  if (!idx.length) {
    const sep = !s ? '' : s.endsWith('\n\n') ? '' : s.endsWith('\n') ? '\n' : '\n\n';
    return { before: s + sep, after: '', text: s, n: 0 };
  }
  const a = idx[0], b = idx[idx.length - 1];
  // 주소 사이에 낀 글(드묾)은 주소 바로 뒤로 — 주소 사이 빈 줄은 이미지 자리의 일부라 뺀다
  const mid = L.slice(a, b + 1).filter((l) => !isImgLine(l) && l.trim());
  const rest = [...mid, ...L.slice(b + 1)];
  const before = L.slice(0, a).join('\n') + (a > 0 ? '\n' : '');
  const after = rest.length ? '\n' + rest.join('\n') : '';
  return { before, after, text: before + after.slice(1), n: idx.length };
}

/**
 * SG 설명 칸 = 원래 글 그대로 + 그 자리에 CLIA 이미지 주소 (앞 12장)
 *   → { text, used, all, chars (세는 글자 수), tooLong (넘으면 글자 수, 아니면 0), cut (이미지를 뺐는지) }
 */
function compose(orig, urls, o = {}) {
  const max = o.max ?? MAX_IMAGES, textMax = o.textMax ?? TEXT_MAX, cellMax = o.cellMax ?? CELL_MAX;
  const p = split(orig), all = (urls || []).filter(Boolean), use = all.slice(0, max);
  const join = () => p.before + use.join('\n') + p.after;
  while (use.length > 1 && join().length > cellMax) use.pop();
  const chars = p.text.replace(/\n+$/, '').length;   // 줄 끝 빈 줄만 빼고 센다 (앞의 보이지 않는 문자도 글자)
  return { text: join(), used: use.length, all: all.length, chars, tooLong: chars > textMax ? chars : 0, cut: use.length < all.length };
}

module.exports = { HOST, MAX_IMAGES, TEXT_MAX, CELL_MAX, isImgLine, split, compose };
