/* clia-flags.js — 화면 입구 스위치 (2026-12-09 장혁님: Review 페이지 잠시 숨김)
   reviewPage — 검토·승인 화면(/review/)으로 들어가는 입구:
     허브 사이드바 Review 아이콘 · 승인자(approver) 로그인 때 자동으로 열던 Review · 빌더 「Not approved」 배지를 누르면 열던 Review.
   false 면 입구만 숨긴다. /review/ 주소 자체 · 벌크 업로드의 Review 단계 · 공유 리뷰 링크(/bulk/s/…)는 그대로 동작한다.
   되돌리기: 아래 false 를 true 로. */
window.CLIA_FLAGS = Object.assign({ reviewPage: false }, window.CLIA_FLAGS || {});
