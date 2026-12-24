// 크롤 결과가 제품 페이지인지 · 부품인지 (2026-12-24, QA) — 허브 목록 · Review · Write PDP info 가 같은 규칙을 쓴다
//   실패: 제품 대신 「Page Not Found」 · 「Access Denied」 화면을 읽은 것, 또는 섹션도 갤러리도 없는 것.
//   섹션 0 · 갤러리만 있는 제품(TH PFSDNC01 등)이나 갤러리만 없는 제품은 실제 제품이라 실패가 아니다.
const BAD_TITLE = /^\s*(access denied|page (not (found|available)|unavailable)|seite nicht (verfügbar|gefunden)|es tut uns leid\W+die von dir angeforderte seite|404\b|ไม่พบหน้า)/i;
const failed = ({ title = '', sections = 0, gallery = 0 }) => BAD_TITLE.test(title) || (!sections && !gallery);

// 부품 · 액세서리: LG.com 이 주소에서 따로 묶는다 (/care-accessories/ · /haushaltsgeraete-zubehoer/ · /tv-zubehoer/).
//   모델 코드(AKB… · ADQ…)로는 가리지 않는다 — 제품 모델과 겹칠 수 있다
const isPart = (url) => { try { return new URL(url).pathname.toLowerCase().split('/').some((s) => /(^|-)(accessor(y|ies)|zubehoer)$/.test(s)); } catch (_) { return false; } };

module.exports = { failed, isPart };
