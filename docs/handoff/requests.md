# Handoff — CLIA 메일 (2026-12-17)

## 현재 상태
- main: `0338bfe3ea1403708de9890b6cc7038722b1ca4b` — jaengminai-del/clia-hub#258 squash 머지
  (그 앞 `08e963fc91932d2aff399d263673ca0651a068be` — jaengminai-del/clia-hub#257)
- 전체 테스트: 머지 전 PR head 에서 `node --test tests/*.test.cjs` 456/456 통과 (가짜 전송 · 가짜 fetch, 실제 메일 없음)

## 메일 투 트랙 (코드에 들어간 것)
- `mail-send.js` 한 곳에서 보낸다. `MAIL_MX_HOST` 가 켜져 있을 때:
  - LG 받는 사람(lge.com · lgepartner.com) → MX 직접 발송 (기본 lgesmtp.lge.com:25, 로그인 없음, STARTTLS 있으면 사용 · 인증서 검증 켬), 보내는 주소 clia@lge.com
  - 외부 받는 사람 → Resend (`mail-resend.js`), 보내는 주소는 `CLIA_MAIL_FROM` 의 주소, 표시 이름 「CLIA Content Hub」
    — `RESEND_API_KEY` · `CLIA_MAIL_FROM` 이 둘 다 있을 때만. 없으면 외부는 `external_recipient` 로 안 나감
  - LG 받는 사람은 MX 가 실패해도 Resend 로 넘기지 않는다. 섞인 메일은 따로 보내고 결과에 받는 사람별 route(mx / resend / none) · ok · code
- `MAIL_MX_HOST` 가 없으면 12/16 SMTP 동작 그대로
- 걷어내기: `mail-send.js` 의 `const EXTERNAL = require('./mail-resend');` 를 `null` 로 → 외부는 다시 안 나감
- 관리자 `POST /api/v1/admin/mail-test`: 응답에 transport · route (10초 제한 · 고정 제목 · 한 곳)

## 운영
- 운영 `MAIL_MX_HOST`: 꺼짐 (설정 안 됨 — 투 트랙은 아직 운영에서 동작하지 않음). 이번 작업에서 운영 변수 · 메일 발송은 건드리지 않음

## 남은 것 (장혁님 확인 필요)
1. 운영 스위치: `MAIL_MX_HOST` 켜기 승인 (켜면 LG 는 MX, 외부는 Resend)
2. 외부 시험 발송 승인: mail-test 로 외부 주소 한 곳에 Resend 시험 (HSAD 스팸 필터 통과 여부 확인)
- 아직 모르는 것: MX STARTTLS 인증서 검증 통과 여부 · `CLIA_MAIL_FROM` 도메인 발신이 HSAD 스팸 필터를 통과할지 · 섞인 메일이 받는 사람마다 다른 보낸 주소로 보이는 점

다음 작업은 새 세션에서 이어간다.
