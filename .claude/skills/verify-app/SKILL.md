---
name: verify-app
description: 클리아 앱을 운영 버킷 · 시크릿 없이 로컬에서 띄워 핵심 화면과 벌크 업로드 전체 흐름(Upload · Crawl · Review · Fix · Download, 역할별)을 실제로 확인하고, 머지 뒤 운영을 읽기만 해서 증명한다. 화면 · 라우트 · 서버 코드를 바꾼 뒤, "되는지 봐줘" · "화면 확인" · "스크린샷" · "운영 확인" 요청 때, PR 을 열기 전에 쓴다.
---

# 앱을 띄워 확인하기

`/api/health` 가 200 이어도 화면은 깨져 있을 수 있다. 바꾼 화면을 직접 연다.

| 바꾼 것 | 돌릴 것 | 걸리는 시간 |
|---|---|---|
| 아무 화면 · 라우트 | 1. `npm run verify:app` | 10초 |
| 벌크 · Review · Fix · 받기 · 역할 · Activity | 2. `npm run verify:flow` | 45초 |
| 머지된 뒤 운영 | 5. `npm run verify:prod` | 20초 |

기능마다 화면 · API · 역할 · 테스트는 [feature-map.md](feature-map.md) 에 있다. 벌크를 건드리면 먼저 읽는다.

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

## 2. 벌크 업로드 한 바퀴

```bash
npm run verify:flow                          # 업로드부터 받기까지 누르고, 단계마다 스크린샷
npm run verify:flow -- --lang=de             # 다른 말로
npm run verify:flow -- --out=<폴더> --keep   # 스크린샷 둘 곳 · 끝나도 서버를 켜 둔다
```

`flow.cjs` 는 진짜 `server.js` 를 앱 사본에서 띄우고 계정을 켠다(`tests/fixtures/qa-lab.cjs`). 에디터 · 매니저 · 뷰어 · 다른 법인 사람이 되어 누른다.
LG.com · 크롤 · PDP 그리기 · AI 요약만 합성으로 바꾸고, 그 밖의 바깥 연결은 막고 적는다. 받은 엑셀은 올린 파일과 칸마다 비교한다.

새 테스트에서도 쓸 수 있다: `const lab = await startLab(); await lab.call('manager', 'GET', '/api/…')`. 재배포 흉내는 `lab.restart()`.

## 3. 바꾼 것을 눌러 본다

`--keep` 으로 켠 서버에 붙어 바꾼 버튼 · 입력을 실제로 쓴다. 저장된 결과를 새로고침해 다시 본다. 빈 목록 · 실패 응답 · 긴 글도 본다.

- 계정은 꺼진 상태(시연 로그인)다. 역할별 화면은 `tests/fixtures/role-ui.cjs` 의 `open(역할, 주소)`, 진짜 로그인과 403 은 `tests/auth.test.cjs` 를 본다.
- `/admin/` 은 계정이 켜져 있어야 열린다. `role-ui.cjs` 의 `open('admin', '/admin/')` 로 본다.
- 저장소에는 제품 데이터가 없어 목록이 비어 보인다. 제품이 필요한 화면은 `role-ui.cjs` 의 `routes` 로 응답을 끼운다(예: `tests/hub-login-loading.test.cjs`). 운영 버킷을 붙이지 않는다.

## 4. 남는 테스트로 만든다

- 브라우저 테스트는 `tests/<이름>.test.cjs` 에서 `role-ui.cjs` 를 쓴다. 저절로 `npm run test:browser` 에 들어간다. 하나만: `node --test tests/<이름>.test.cjs`
- 서버 라우트는 `tests/auth.test.cjs` 처럼 임시 서버에 `fetch` 한다. `npm test` 에 들어간다.
- 새 핵심 화면이 생기면 `look.cjs` 의 `SCREENS` 에 더한다.

- 되풀이된 실수를 막는 테스트면 `feature-map.md` 의 표에도 한 줄을 더한다.

## 5. 머지 뒤 운영을 증명한다

```bash
npm run verify:prod -- --rev=<머지 커밋>     # 그 커밋이 떠 있지 않으면 실패
```

읽기만 한다. GET 가운데서도 `prod.cjs` 의 `READ` 에 적은 주소만 나가고, 화면이 부르는 나머지 요청은 막는다. 이 목록을 넓히기 전에 `feature-map.md` 의 「부르기만 해도 일이 생기는 GET」을 본다.
로그인한 사람이 아니라 연결된 서비스 토큰으로 본다. 그래서 허브는 로그인 화면이고, 역할별 버튼 · 작업 안의 화면은 운영에서 확인되지 않는다. 그렇게 적는다.

PR 에 「운영 증명」 코멘트로 남긴다: 배포된 커밋 · 수치 · 스크린샷 · 확인하지 못한 것. **저장소가 공개다.** 올리기 전에 스크린샷을 열어 사람 이름 · 메일 · 파일 이름이 없는지 본다.
운영에서 찾은 문제는 이슈로 올리고 `qa-live` 라벨을 붙인다. `factory` 계열 라벨은 붙이지 않는다(자동 작업이 시작된다).

## 하지 않는다

운영 버킷 · 운영 `.env` 로 띄우기, 실제 크롤 · 메일 · AI 호출, 운영에서 저장 · 승인 · 받기. 이것이 있어야 확인되는 것은 PR 의 `확인하지 못한 항목(Not Verified)` 에 적는다.

Playwright 가 없으면 화면은 확인되지 않는다(명령이 실패로 끝난다). `npm i --no-save playwright && npx playwright install chromium` 후 다시 돌린다.
