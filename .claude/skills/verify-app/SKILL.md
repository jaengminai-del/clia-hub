---
name: verify-app
description: 클리아 앱을 운영 버킷 · 시크릿 없이 로컬에서 띄워 핵심 화면과 API 를 실제로 확인한다. 화면 · 라우트 · 서버 코드를 바꾼 뒤, "되는지 봐줘" · "화면 확인" · "스크린샷" 요청 때, PR 을 열기 전에 쓴다.
---

# 앱을 띄워 확인하기

`/api/health` 가 200 이어도 화면은 깨져 있을 수 있다. 바꾼 화면을 직접 연다.

## 1. 핵심 화면 한 번에

```bash
npm ci                       # node_modules 가 없을 때만
npm run verify:app           # 약 10초. 스크린샷은 출력에 나온 임시 폴더에
npm run verify:app -- /review/ /archive/    # 이 화면만
npm run verify:app -- --keep               # 끝나도 서버를 켜 둔다 (Ctrl+C 로 끔)
```

`look.cjs` 가 하는 일: 빈 임시 폴더에서 서버를 띄운다(운영 변수는 넘기지 않고, 저장소의 `.env` 도 읽지 않는다) → 시연 로그인(법인 TH) → 화면마다 200 · 자바스크립트 · 콘솔 오류 없음 ·
서버 5xx 없음 · 빈 화면 아님 · 로그인 화면으로 튕기지 않음을 본다 → 스크린샷을 남긴다. 바깥 네트워크(LG.com · CDN)는 막는다. 하나라도 어긋나면 종료 코드 1.

**스크린샷을 직접 연다.** 통과는 "깨지지 않았다" 일 뿐, "맞게 보인다" 가 아니다.

## 2. 바꾼 것을 눌러 본다

`--keep` 으로 켠 서버에 붙어 바꾼 버튼 · 입력을 실제로 쓴다. 저장된 결과를 새로고침해 다시 본다. 빈 목록 · 실패 응답 · 긴 글도 본다.

- 계정은 꺼진 상태(시연 로그인)다. 역할별 화면은 `tests/fixtures/role-ui.cjs` 의 `open(역할, 주소)`, 진짜 로그인과 403 은 `tests/auth.test.cjs` 를 본다.
- `/admin/` 은 계정이 켜져 있어야 열린다. `role-ui.cjs` 의 `open('admin', '/admin/')` 로 본다.
- 저장소에는 제품 데이터가 없어 목록이 비어 보인다. 제품이 필요한 화면은 `role-ui.cjs` 의 `routes` 로 응답을 끼운다(예: `tests/hub-login-loading.test.cjs`). 운영 버킷을 붙이지 않는다.

## 3. 남는 테스트로 만든다

- 브라우저 테스트는 `tests/<이름>.test.cjs` 에서 `role-ui.cjs` 를 쓴다. 저절로 `npm run test:browser` 에 들어간다. 하나만: `node --test tests/<이름>.test.cjs`
- 서버 라우트는 `tests/auth.test.cjs` 처럼 임시 서버에 `fetch` 한다. `npm test` 에 들어간다.
- 새 핵심 화면이 생기면 `look.cjs` 의 `SCREENS` 에 더한다.

## 하지 않는다

운영 버킷 · 운영 `.env` 로 띄우기, 실제 크롤 · 메일 · AI 호출. 이것이 있어야 확인되는 것은 PR 의 `확인하지 못한 항목(Not Verified)` 에 적는다.

Playwright 가 없으면 화면은 확인되지 않는다(명령이 실패로 끝난다). `npm i --no-save playwright && npx playwright install chromium` 후 다시 돌린다.
