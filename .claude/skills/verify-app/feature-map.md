# 기능 지도: 태국 벌크 업로드

무엇을 바꿨을 때 어디를 봐야 하는지. 줄마다 화면 · API · 할 수 있는 사람 · 볼 것 · 보는 테스트를 적는다.
권한의 원본은 `auth/roles.js` 다. 이 표와 다르면 그 파일이 맞다.

한 바퀴 전체: `tests/qa-flow.test.cjs`(API, `npm test`) · `npm run verify:flow`(화면, 스크린샷 24장).

## 단계

| 단계 | 화면 | API | 할 수 있는 역할 | 볼 것 |
|---|---|---|---|---|
| Upload | `/bulk/?corp=th&channel=shopee&check=1` (통합은 `channel=all`) | `POST /api/v1/bulk/upload` → `GET …/upload/:id` | admin · editor | 파일의 모든 상품 행이 나온다. 다른 나라 · 다른 마켓 파일은 거절. 파일을 고르면 확인 없이 다음 단계로 간다 |
| Crawl | 같은 화면 (`step=check`) | `POST /api/v1/bulk/build` → `GET …/jobs/:job` | admin · editor | CLIA 에 없는 제품만 한 번 크롤. LG.com 404 제품은 빠지고 그 행은 원래대로. 끝나면 저절로 Review 로 |
| Review | `…&job=<id>&step=review` (하나씩 `&view=one&row=<행>`) | `POST …/jobs/:job/check` `{action: ok · changes · remove · undo}` | admin · manager · 승인도 하는 editor | 만든 사람은 자기 것을 승인하지 못한다(관리자는 되고 기록에 남는다). 본 판과 다르면 409 `review_changed` |
| Fix | `/shopee-lazada-pdp/?fix=<id>&row=<행>` · 링크 `/bulk/f/<token>` | `GET …/fix` · `GET …/fix/pdp` · `POST …/fix/save` | 보기는 모두, 저장은 admin · editor | 수정 요청한 제품만 저장된다. 저장하면 크롤 없이 다시 준비 → Fixed → **다시 승인해야** 받기에 들어간다 |
| 체크리스트 | 마지막 제품을 정하면 BU(MS · HS …)마다 한 번 | `POST …/final-check` | admin · manager · 승인도 하는 editor | 네 칸을 모두 체크해야 한다. 한 BU 라도 남으면 받기 전에 묻는다 |
| Download | Review 오른쪽 위 `Download Excel` | `GET …/file` (`?bu=MS` · `?channel=` · `?confirm=1`) | admin · editor | 승인 전 409. `confirm=1` 은 승인된 행만 채운다. 바뀌는 것은 승인된 행의 설명 칸뿐, 나머지 칸 · 시트는 올린 그대로 |

## 역할별 화면 (Review)

| 역할 | 승인 · 수정 요청 · 빼기 | 공유 | 받기 | 업로드 |
|---|---|---|---|---|
| viewer | – | – | – | – |
| manager (법인) | O | – | – | – |
| editor | – | O | O | O |
| editor + 승인 가능 | O (자기가 만든 것 빼고) | O | O | O |
| admin | O | O | O | O |
| 다른 법인 사람 | 작업이 열리지 않는다 (403 `corp_forbidden`) | | | |
| 로그인 안 함 | 401 | | | |

버튼을 숨기는 것과 서버가 막는 것은 따로 본다. 화면은 `verify:flow` 의 `role …` 줄과 `bulk-review-roles.test.cjs`, 서버는 `auth.test.cjs` 와 `qa-flow.test.cjs`.

## Activity 와 되돌리기

- 보는 곳: Review 오른쪽 위 시계. API 는 `GET /api/v1/review-events?job=<id>` (새것부터).
- 결정 하나에 한 줄: `upload` · `approve` · `request_changes` · `remove` · `restore`(되돌리기) · `fixed` · `final_check` · `download`. 거절된 요청은 남지 않는다.
- 되돌리기는 승인 · 수정 요청 · 빼기 모두에 된다. 결과는 언제나 Pending. 되돌릴 것이 없으면 409 `not_decided`.
- 이미 나간 엑셀의 내용은 되돌려도 남는다(`bulk-bu-download.test.cjs`).
- 체크리스트를 마친 뒤 승인을 되돌리고 다시 승인하면 체크리스트는 다시 묻지 않는다(BU 마다 한 번, `buCheck`).

## 부르기만 해도 일이 생기는 GET

운영에서 열기 전에 본다. `npm run verify:prod` 는 이 주소들을 막는다.

| 주소 | 생기는 일 |
|---|---|
| `GET /api/v1/bulk/jobs/:job` · `/fix` | 못 끝낸 행이 있고 서버가 그 작업을 아직 읽지 않았으면 다시 크롤 · 그리기 시작 (`getJob` → `kickRetries`) |
| `GET …/jobs/:job/file` · 공유 링크의 `/file` | Activity 에 `download`, 「나간 내용」 기록, Archive 기록 |
| `GET /api/v1/archive/list?batch=` | 받기를 한 번 만든다 |
| `/api/v1/img-thumb` · `/api/proxy-image` · `/api/v1/lg-fetch` · `/api/v1/fullshot` | LG.com 으로 요청이 나간다 |

## 되풀이된 실수와 그것을 잡는 테스트

| 실수 | 나온 PR | 테스트 |
|---|---|---|
| 배포 직후 제품 · 작업이 404 나 빈 화면 | #278 · #363 · #375~#378 | `warming-product` · `pull-order` · `deploy-safe` |
| 재시작하면 업로드가 사라지거나 두 번 돈다 | #120 · #263 · #270 | `bulk-upload-restart` · `qa-flow`(결정 · 기록 · 받기까지) |
| 승인 전 내용이 엑셀로 나간다 | #206 · #220 · #411 | `bulk-bu-download` · `qa-flow`(칸 하나까지 비교) |
| 바뀐 것이 없는데 Fixed | #218 · #220 · #409 | `bulk-fix` (#409 가 머지되면 완성) |
| 나라 · 마켓이 섞인다 | #174 · #238 · #355 | `bulk-wrong-market` · `archive-upload-result` · `qa-flow`(다른 법인 403) |
| 서버 문제를 제작 실수로 보여 준다 | #177 · #178 | `bulk-fix`(Retry) · `recrawl-safety` |
| 화면을 여는 것만으로 크롤 · AI 가 돈다 | #397 | `review-prewarm-noshot` · `qa-flow` |
| 버튼 글이 잘리거나 팝업 밖으로 나간다 | #383 · #392 · #411 | `qa-buttons`(다섯 언어 · 두 너비, `npm run test:browser`) |
| 링크에 대각선 화살표 | #383 | `qa-guards` |
| 한 마켓의 문제 행이 다른 마켓까지 막는다 | – | `bulk-group` |
| 저장소 폴더의 `.env` 로 띄우고 「운영 값 없이」 라고 한다 | `lessons.md` 2026-12-28 | `qa-guards` |

새로 되풀이된 실수가 있으면 이 표에 한 줄을 더한다. 테스트는 실수를 다시 넣었을 때 **실패하는 것까지** 본다.

## 이 지도에 없는 것

싱가포르(글 고치기) · TikTok · eBay · Amazon A+ · 어드민. 실제 LG.com 크롤과 실제 PDP 그리기는 실험실에서 합성으로 바꾼다. 그 둘은 `tests/test_*.py` 와 운영 결과로만 볼 수 있다.
