/* clia-flags.js — 화면 입구 스위치 (2026-12-09 장혁님: Review 페이지 잠시 숨김)
   reviewPage — 검토·승인 화면(/review/)으로 들어가는 입구:
     허브 사이드바 Review 아이콘 · 승인자(approver) 로그인 때 자동으로 열던 Review · 빌더 「Not approved」 배지를 누르면 열던 Review.
   false 면 입구만 숨긴다. /review/ 주소 자체 · 벌크 업로드의 Review 단계 · 공유 리뷰 링크(/bulk/s/…)는 그대로 동작한다.
   되돌리기: 아래 false 를 true 로.
   reviewHide — 이 법인에서는 따로 들어가는 리뷰 페이지만 잠시 숨긴다 (2026-12-15 장혁님: 싱가포르).
     숨기는 것: 허브 사이드바 Review 입구 · 자동 열기, 그 법인 단독 목록 화면(/review/?country=sg — 짧은 안내만).
     숨기지 않는 것 (TH 와 똑같이): 벌크 Review 의 Compare with LG.com(비교 전용 · 공유 링크), 빌더 배지 링크로 여는 상품 하나 화면.
     데이터 · 기록은 그대로.
     다시 켜기: 아래 목록에서 'sg' 를 빼기. */
window.CLIA_FLAGS = Object.assign({ reviewPage: false, reviewHide: ['sg'] }, window.CLIA_FLAGS || {});
/** 그 나라에서 /review/ 를 숨기는지 (나라 코드 2자 · 대소문자 무관) */
window.CLIA_REVIEW_HIDDEN = (country) => (window.CLIA_FLAGS.reviewHide || []).includes(String(country || '').toLowerCase().slice(0, 2));
