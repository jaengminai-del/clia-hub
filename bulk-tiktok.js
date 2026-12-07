/**
 * bulk-tiktok.js — TikTok Shop 일괄수정 엑셀 (2026-12-07)
 *
 * TikTok Seller Center 일괄수정 내보내기(…batchedit_…_all_information_template….xlsx)의 Template 시트:
 *   1행 = 내부 키 (product_id · product_name · product_description · seller_sku · main_image · image_2…9 · size_chart · product_property/<숫자> …)
 *   2행 = "V4 | All_Information | metric" · 3행 = 표시 이름 · 4행 = Mandatory/Optional · 5행 = 설명 · 데이터는 6행부터
 *   열 수는 카테고리 템플릿마다 다르다 → 열은 1행 키로 찾는다 (bulk-routes.js detect 가 product_id · product_description … 을 찾는다)
 *
 * CLIA 가 쓰는 칸은 product_description 하나. 갤러리 · 가격 · 인증 칸은 건드리지 않는다.
 * 설명 HTML 은 지금 라이브 행과 같은 태그만: 요약은 <p>(줄바꿈 <br>), PDP 이미지는 <img src> 한 줄에 하나.
 *
 * 인증 라벨 (TIS 마크 · 인증번호가 보이는 실물 라벨 사진 — TikTok 필수, 빠지면 상품이 비활성화될 수 있다):
 *   전용 칸(product_property/<숫자>, 값이 <img src="…">)에 있고 PDP 맨 아래에도 붙어 있는 경우가 있다.
 *   → 기존 설명에 그 라벨 칸의 이미지와 같은 주소가 있으면 새 설명 맨 아래에 그대로 남긴다. 라벨 칸은 쓰지 않는다(비우지 않는다).
 *   라벨이 하나도 없는 행은 벌크 Check 에 확인 필요 (bulk-jobs.js flagsFor 'label').
 *
 * 한도 (TikTok Shop Partner API · Seller University TH): 설명 10,000자 · 설명 안 이미지 30장 → 넘으면 뒤 PDP 이미지부터 뺀다 (라벨은 남긴다)
 */
const DESC_MAX = 10000;
const MAX_IMAGES = 30;
const GALLERY = /^(main_image|image_\d+|size_chart)$/;   // 갤러리 · 사이즈표 — 라벨 칸이 아니다

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = (s) => String(s).replace(/&(?!amp;|quot;|#\d+;)/g, '&amp;').replace(/"/g, '&quot;');
/** HTML 안의 <img src> 주소 (원문 그대로) */
const srcs = (html) => [...String(html || '').matchAll(/<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)].map((m) => (m[1] ?? m[2] ?? m[3] ?? '').trim()).filter(Boolean);
/** 같은 그림인지 — TikTok CDN 주소는 뒤에 ~tplv-…(크기 · 서명) · ?쿼리가 붙어 달라질 수 있다 */
const imgKey = (u) => String(u).replace(/&amp;/g, '&').split('?')[0].split('~')[0].replace(/^https?:/, '').toLowerCase();

/** TikTok 일괄수정 시트면 { desc, skip:Set(설명 · 갤러리 열) } — 아니면 null. 1행 키로만 본다 */
function layout(sheet, descCol) {
  const head = sheet.rows.get(1);
  if (!head) return null;
  const key = new Map([...head].map(([c, v]) => [c, String(v || '').trim().toLowerCase()]));
  const keys = new Set(key.values());
  if (!keys.has('product_description') || !keys.has('main_image')) return null;
  const desc = descCol || [...key].find(([, k]) => k === 'product_description')[0];
  const skip = new Set([desc, ...[...key].filter(([, k]) => GALLERY.test(k)).map(([c]) => c)]);
  return { desc, skip };
}
/** 한 행: 라벨 칸(설명 · 갤러리 밖의 <img> 값)의 이미지 수 · 기존 설명에서 그 라벨과 같은 이미지 (원문 주소 그대로, 설명 순서) */
function rowLabels(tk, cells, desc) {
  const labels = [];
  for (const [c, v] of cells) if (!tk.skip.has(c)) labels.push(...srcs(v));
  const lk = new Set(labels.map(imgKey));
  const keep = [...new Set(srcs(desc).filter((u) => lk.has(imgKey(u))))];
  return { labels: labels.length, keep };
}

/** 요약 글 → <p> (빈 줄로 문단, 줄바꿈은 <br>) */
const paras = (text) => String(text || '').trim().split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  .map((p) => '<p>' + esc(p).split(/\n/).join('<br>') + '</p>');
const img = (u) => `<img src="${attr(u)}">`;
/**
 * 설명 칸: 요약 <p> → PDP 이미지 → (기존 설명에 있던) 인증 라벨. 30장 · 10,000자를 넘으면 뒤 PDP 이미지부터 뺀다
 *   → { text, used (PDP 이미지 수), all, keep (라벨 수), cut, tooLong }
 */
function description({ summary = '', urls = [], keep = [] }) {
  const head = paras(summary), tail = keep.slice(0, MAX_IMAGES - 1).map(img);
  const pdp = urls.slice(0, Math.max(1, MAX_IMAGES - tail.length)).map(img);
  const join = () => [...head, ...pdp, ...tail].join('\n');
  while (pdp.length > 1 && join().length > DESC_MAX) pdp.pop();
  const text = join();
  return { text, used: pdp.length, all: urls.length, keep: tail.length, cut: pdp.length < urls.length, tooLong: text.length > DESC_MAX ? text.length : 0 };
}

module.exports = { layout, rowLabels, description, srcs, imgKey, DESC_MAX, MAX_IMAGES };
