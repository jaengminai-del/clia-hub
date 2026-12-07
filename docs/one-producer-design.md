# 제품 제작을 한 곳에서 — 설계 초안

- 기준 코드: main `91f0549` (#177까지).
- 다른 브랜치에서 가져온 부분: TikTok은 #176 `claude/tiktok-shop`, 시스템 분류와 상한은 #178 `claude/system-not-content`, LG.com 비교는 #143.
- 이번 PR은 문서만 바꾼다. 코드 변경은 없다.

**한 줄 요약:**
- 지금은 크롤 뒤 여러 곳이 각자 생성 · 슬라이스 · 요약 · 캡처를 부르고, '바뀜 · 실패 · 재시도'도 각자 판정한다. 그런 곳은 벌크, /review/ 준비, 빌더, 크롤 종료 훅, 벌크 미리보기, 허브다.
- 목표는 제작 모듈 하나가 제품마다 기록 하나를 만들고, 화면은 그 기록만 읽게 하는 것이다.

---

## 1. 현재 지도

### 1.1 크롤 뒤 단계

| # | 단계 | 코드 | 입력 → 출력 | 저장 | 실패 시 남는 것 | 재시도 주체 |
|---|---|---|---|---|---|---|
| 0 | 크롤 | `crawler-routes.js:352` `startCrawl` → `:153` `launchPipeline` | URL → `mirror.json` · `qa_report.json` · `lgcom_full.jpg` · `source.json`(crawled_at) | `crawler-py/out/<slug>/` + 버킷 `crawler-py-out/` (`:208`) | `.prev/` 복원 (`:184-185`, `:338-349`). job은 메모리 Map에만 있다 (`:45`). 재시작하면 404 | 벌크 `retryLater`가 최대 3회 (`bulk-jobs.js:906`). 다른 곳은 재시도 없음 |
| 1 | 페이지 생성 | `server.js:2063` `/api/ebay-generate` → `ebay_builder.py` (`:2089-2102`) | mirror · listing · reviewMap → HTML | `out/<slug>/<medium>[_review]_content.html`, `listing.json`. 파일 이름에 채널이 없다 | 400 문구만 남는다. 파이썬 원인은 로그에만 (`:2108`) | 벌크만 (draw) |
| 1a | 저장된 편집 | `edits.js:67` `getEdit` (`bulk-jobs.js:416`, `review.js:297`) | `edit-<ch>.html` → 생성 대신 사용 | `out/<slug>/edit-<ch>.{html,json}` + 버킷 | — | — |
| 1b | 묶음 | `bulk-jobs.js:498-511` (`bundle_pto.py` → `ebay_builder`) | mirror 여러 개 → HTML | `media-cache/bulk/bundles/<key>/`. Check에서는 임시 폴더 | 없음 | 벌크 |
| 2 | 이미지 사본 | `bulk-jobs.js:449` `prefetchImages`, `image-cache.js:120` `get` → `:103` `fromLg` → `lg-fetch.js:214` | lg 이미지 URL → 바이트 | `media-cache/img` + 버킷 `media-img/` | 차단 시 COOL 60초, `pending` Map | `fromLg` 0/2/6초, 벌크 `refetch` (`bulk-jobs.js:952`) |
| 3 | 슬라이스 | `server.js:2590` `/api/v1/slice-html` (키 `:2600-2605`, 그리기 `:2637-2671`), `slice-pick.js:14` | HTML(+review · 갤러리) → JPG · `manifest.json` · `broken[]` | `media-cache/slices/<hash>/` + 버킷 `media-slices/` | `fixed.json` 리다이렉트 | 크로미움 1회 (`:2651`), 벌크 `drawsFor` (`bulk-jobs.js:701`) |
| 3a | 미리보기 | `slice-preview.js:128` `ensure` | 슬라이스 → t/p/m | `media-cache/slices-{t,p,m}` + 버킷 | 없음 | 없음 |
| 4 | 태국 요약 | `server.js:2826` `/api/v1/pdp-summary` | mirror(또는 listing 상세 `:2839`) → `summary.json` | `out/<slug>/` + 버킷 (`:2877`) | `summary-fail.json`. 24시간 또는 30분 (`:2852-2884`) | 벌크가 다시 부르지만 실패 기록에 막힌다. /review/ 미리 준비 |
| 5 | 스펙 · 텍스트 검사 | `bulk-jobs.js:526` `qaOf`, `:578` `aiChecks` | `qa_report` · 슬라이스 · 요약 → `it.ai[]` | 작업 기록 `bulk/jobs/<id>.json` | 실패한 행에도 `ai` · `hash`가 남는다 (`:1133` 다음 `:1135`) | 벌크 `retryLater` |
| 6 | 채널 셀 | Shopee `bulk-jobs.js:425-437`, Lazada `:439-440`, TikTok (#176) `bulk-jobs.js:440` → `bulk-tiktok.js` | 요약 · 슬라이스 URL · listing → 셀 | `texts-<job>.json` | `CELL_MAX` 초과 시 throw (`:1135`) | — |
| 7 | lg.com 캡처 | `crawler-routes.js:195` `publishPageShot`, `:196` `crawlCapture`, `server.js:3123` `startFullshot`, `review.js:154` `fullshot()` | URL → `<key>.jpg/.json/.boxes.json` | `media-cache/fullshot` + 버킷 `media-fullshot/` | `fullshotJobs` 메모리 오류, `gone` 메타 7일 | /review/ 차단기 · 5분×3 · 6시간 (`review.js:174-204`, `:535`), 빌더 버튼 |
| 8 | 비교 데이터 | `review.js:285` `prepare` → `review_prep.py` · `review_align.py` | 슬라이스 + 캡처 + 요약 → `review-<ch>.json` (usps · align · shot · missing) | `out/<slug>/` + 버킷 (`:418-420`) | `jobs` Map `{state:'error'}`. 재시작하면 사라진다 | 미리 준비 10분 (`:526-570`) |
| 9 | 승인 | `approvals.js:32` 기록, `:39-53` stale, `:83` 게이트, `bulk-jobs.js:775` `checkAction` | 슬라이스 해시(클라이언트가 보냄) → `approval.json` | `out/<slug>/` + 버킷 | — | — |
| 10 | 엑셀 쓰기 | `bulk-jobs.js:735` `writeResult`, `:864` `commitRows`, `:263` `deliver` | 셀 · 검토 → `result-<job>.xlsx` | `media-cache/bulk/<upload>/` + 버킷 `bulk/` | 막는 규칙 `exportBlocked` (`:198`) | — |
| 11 | 납품 기록 | `archive.js:1091` `recordDelivery` | 업로드 · 결과 시트 → `archive/` | 버킷 `archive/` | 경고만 | 없음 |

### 1.2 같은 일을 여러 곳에서 (중복)

| 일 | 부르는 곳 | 공유 장치 | 문제 |
|---|---|---|---|
| 크롤 | 빌더 `/api/pcg-vision` (`server.js:2457`), 허브 `clia/index.html:7229`, 벌크 `bulk-jobs.js:929 · 991 · 1062`, `admin-imports.js:178` | 같은 slug면 합류만 한다 (`crawler-routes.js:359-364`) | 상한이 벌크 · admin에만 있다 (`crawlSlot`, `bulk-jobs.js:25`). 빌더 · 허브 크롤은 상한이 없다 |
| 페이지 생성 | 빌더 `shopee-lazada-pdp/index.html:604 · 740`, `review.js:297`, `bulk-jobs.js:417`, `bulk/bulk.js:661` | 없음 | 같은 출력 파일 `<medium>_content.html` · `listing.json`을 서로 덮어쓴다 |
| 슬라이스 | `shared/clia-image-html.js:65`, `review.js:301`, `bulk-jobs.js:474 · 483` | 해시별 합류 `sliceDrawing` (`server.js:2575`) | /review/는 review 플래그를 안 보낸다. 그래서 벌크 Check와 **해시가 다르다**. LG.com 비교(#143)는 승인한 것과 다른 세트를 보여 준다 |
| 요약 | 빌더 `:1264`, `clia-image-html.js:60`, `review.js:309`, `bulk-jobs.js:413`, `bulk.js:660`, `clia/index.html:3074` | `summaryJobs` (`server.js:2823`) | — |
| 캡처 | `publishPageShot`와 `crawlCapture`(바로 이어서 force), /review/ prepare · upgrade · verify, 빌더 prefetch · 팝업 | `fullshotJobs` 대기 (`server.js:3165`) | 크롤 직후 두 번 찍는다 |
| Shopee 자르기 | `bulk-jobs.js:425-433`, `review.js:315-320`, `clia-image-html.js:86-92` | 없음 | `review.js`만 listing 위 · 아래를 빼고 센다. 주석은 셋이 같다고 적혀 있다 |
| slug | `server.js:2077 · 2835` `[^\w]+`, `crawler-routes.js:93-94` `\p{L}\p{N}_` | — | ASCII가 아닌 주소에서 서로 다른 폴더를 가리킨다 |

### 1.3 '바뀜' 판정이 다섯 가지

| 판정 | 곳 | 기준 |
|---|---|---|
| 승인 stale | `approvals.js:39-53` | 크롤 시각, 편집 시각 |
| 벌크 승인 게이트 | `approvals.js:83`, `bulk-jobs.js:829-830` | 슬라이스 해시만. 셀 digest는 기록하지 않는다 |
| /review/ stale | `review.js:46-68`, `:637-647` | 크롤 시각, 편집 시각, 요약 해시, 캡처 크기, `PREP_V` |
| 편집 changed | `edits.js:34-46` | 내용 서명 |
| 벌크 화면 | `bulk/bulk-check.js:1285-1290` | 슬라이스 해시 + 셀 digest |

### 1.4 동시 실행 상한 (지금 11개)

| 이름 | 곳 | 기본값 |
|---|---|---|
| `crawlSlot` | `bulk-jobs.js:25` | 2 (벌크 · admin만) |
| `contentSlot` | `bulk-jobs.js:50` | 16 |
| `sliceSlot` | `bulk-jobs.js:56` | 6 (`contentSlot` 안에 중첩) |
| `retrySlot` | `bulk-jobs.js:685` | 2 |
| `fetchSlot` | `bulk-jobs.js:707` | 3 |
| /review/ 레인 | `review.js:99-102` | 그리기 2 · 요약 6 · 캡처 1 · 분석 3 |
| `IMG_FETCH_CONC` | `image-cache.js:21` | 6 |
| `LG_FETCH_CONC` | `lg-fetch.js:19` | 4 |
| `FULLSHOT_WORKER_CONC` | `fullshot_worker.py:25` | 6 |
| `SLICE_PREVIEW_WORKERS` | `slice-preview.js` | 2 |
| `PROC_BUDGET` (#178) | `proc-slot.js` | 24 (가중치) |

### 1.5 재시작하면

| 대상 | 남는 것 | 사라지는 것 |
|---|---|---|
| 크롤 | 디스크의 `out/<slug>/` | job Map (`crawler-routes.js:45`). 남은 `.prev/`를 정리하는 곳이 없다. `pushProduct` 전에 죽으면 업로드가 빠진다 |
| 벌크 | 작업 기록. `resumeAll` (`bulk-jobs.js:1233`) | `working` 행은 "Preparation interrupted"로 바뀐다 (`:148-151`) |
| /review/ 준비 | `review-<ch>.json` | 줄과 오류 상태 (`review.js:71`). 30초 뒤 다시 채운다 |
| 메모 | 디스크 캐시 | `summaryJobs` · `sliceDrawing` · 카탈로그 메모 · `fullshotJobs` |

---

## 2. 목표 구조

### 2.1 모듈 하나: `production/` (가칭)

| 파일 | 책임 | 지금 어디에 |
|---|---|---|
| `index.js` | `ensure` · `get` · `on` · `invalidate` | 없음 |
| `record.js` | 기록 읽기 · 쓰기 · 버전 | 없음 |
| `steps/*.js` | 단계마다 파일 하나 (아래 2.3) | `bulk-jobs.js` `contentFor` · `review.js` `prepare` · 크롤 종료 훅 |
| `queue.js` | 줄 · 우선순위 · 서버 전체 상한 · lg.com 호스트 한도 | 1.4의 11곳, #178 `proc-slot.js` |
| `kinds.js` | 문제 코드 등록부 (code → 내용/시스템 태그, 5개 언어 문구) | `flagsFor` · `aiChecks` · `failureOf` · `isTransientErr`, #178 `fail-kind.js` |

| API | 뜻 |
|---|---|
| `ensure(slug, ch, {prio})` | 기록을 최신으로 만든다. 이미 최신이면 아무것도 하지 않는다. 진행 중이면 합류한다 |
| `get(slug, ch)` | 기록만 읽는다. 계산하지 않는다 |
| `on(slug, ch, fn)` | 단계가 바뀌면 알린다 |
| `invalidate(slug, why)` | 크롤 · 편집 저장 · 사람이 누른 다시 준비 |

`/api/ebay-generate` · `slice-html` · `pdp-summary` · `fullshot`을 부르는 곳은 이 모듈만 남긴다. 기존 HTTP 경로는 얇은 래퍼로 둔다.

### 2.2 기록 (제품 × 채널 하나)

| 필드 | 내용 |
|---|---|
| `v` | 기록 형식 버전 |
| `gen` | 내용 세대. `inputs`가 바뀌면 +1 |
| `inputs` | `crawled_at`, mirror sha, 편집 서명, listing sha, 규칙 버전(요약 · 슬라이스 · 비교) |
| `steps.<단계>` | `state` (wait · run · ok · fail), `tries`, `at`, `nextAt`, `key`(멱등 키) |
| `html` | sha |
| `slices` | 해시, URL 목록, `broken[]` |
| `summary` · `spec` | 요약 텍스트 · sha, 스펙 비교 결과 |
| `cell` | 채널 셀 텍스트 · digest · 잘림 정보 |
| `problems[]` | `{code, tag:'content'|'system', step}`. **태그가 없으면 시스템이다** |
| `lg` | 캡처 `{key, w, h, top, bottom, via, at}`, 비교 `{usps, align, missing, copyDiff}` |
| `logRef` | 로그 id. 원문 오류는 로그에만 남긴다 |

### 2.3 단계 · 멱등 키

키가 같고 결과가 있으면 건너뛴다. 재시작 뒤에는 `run` 상태를 `wait`로 되돌리고 이어서 한다.

| 단계 | 앞 단계 | 멱등 키 | 결과 위치 |
|---|---|---|---|
| crawl | — | URL (+force) | 지금과 같다 |
| html | crawl · 편집 | mirror sha + 편집 서명 + listing sha + 채널 + 빌더 버전 | 채널별 파일 이름 |
| img | html | 이미지 URL 목록 | 지금과 같다 |
| slices | html · img | 지금 해시 (`server.js:2605`) | 지금과 같다 |
| preview | slices | 슬라이스 해시 | 지금과 같다 |
| summary | crawl | mirror sha + 규칙 버전 | 지금과 같다 |
| checks | slices · summary | 슬라이스 해시 + 요약 sha + qa sha | 기록 |
| cell | slices · summary | + 채널 규칙 버전 | 기록 |
| shot | crawl(URL) | URL + 열린 질문 5번 | 지금과 같다 |
| compare | slices · shot · summary | 슬라이스 해시 + 캡처 key · 바이트 + 비교 버전 | 기록 |

### 2.4 이 모듈만 하는 일

| 책임 | 지금 | 목표 |
|---|---|---|
| 줄 · 상한 | 1.4의 11곳 | 가중 줄 하나 + lg.com 호스트 한도 하나 |
| 우선순위 | 곳마다 다르다 | 사람 0 · 벌크 1 · 미리 준비 2 |
| 재시도 | `retryLater` · `refetch` · /review/ 미리 준비 · 차단기 · `fromLg` 0/2/6초 · 크로미움 1회 | 단계별 표 하나. 시스템 문제만 자동으로 재시도하고, 내용 문제는 재시도하지 않는다 |
| 분류 | 1.3 + 2.1 `kinds.js`의 여러 곳 | 등록부 하나 |
| 오류 문구 | 화면마다 | 등록부의 code만 쓴다. 원문은 로그에만 |

---

## 3. 화면이 읽는 법

### 3.1 화면 × 기록 필드

| 화면 | `steps` | `slices` | `cell` | `summary`·`spec` | `problems` | `lg` | `gen`·해시 | 비고 |
|---|---|---|---|---|---|---|---|---|
| 벌크 Check | ● | ● | ● | ● | ● | | ● | |
| Review 목록 | ● | 첫 장 | | | ● | | ● | |
| 하나씩 보기 | ● | ● | ● | ● | ● | ● | ● | |
| 공유 | ● | ● | | ● | ● | ● | ● | `shareView` 범위 |
| 메일 | | | | | 개수만 | | | |
| 빌더 | ● | ● | | ● | ● | ● | | 저장 전 편집은 열린 질문 2번 |
| 받기 (엑셀) | ● | | ● | | ● | | ● | 승인 해시 = 열린 질문 3번 |
| PDP Clinic | | | | | | | | `archive/`만 읽는다. 변경 없음 |
| 요청 티켓 | ● | | | | 개수만 | | | main에 없다 (#161 계열) |

### 3.2 화면이 지금 직접 계산하는 것

| 화면 | 계산 | 코드 | 옮길 곳 |
|---|---|---|---|
| 벌크 Check | `aiRows` · `shown` · `busy` · `redoOf` · `settled` · `passed` | `bulk/bulk-check.js:249-262` | `steps`, `problems` |
| 벌크 Check | `isOk` · `isChg` · `problems()` · `needs` · `catOf` · `stateOf` | `:263-293`, `:352-354`, `:930` | `problems` |
| 벌크 Check | 바뀜 = 해시 + digest | `:1285-1290` | `gen` |
| 벌크 Check | `passed`는 sys 행도 ok를 요구하는데, `aiBad`는 sys 행을 뺀다 | `:262`, `:999` | `problems.tag` |
| Review | `stateOf` · `aiBad` · `canApprove` · `canChange` · `canRemove` · 개수 | `bulk/bulk-review.js:88-92`, `:262-266` | `steps`, `problems` |
| bulk.js | `normFlag` · `editChanged` · `reviewRows` · 탭 개수 · `apLock` | `bulk/bulk.js:235-242`, `:390-393`, `:440-457` | `problems`, `gen` |
| bulk.js | 미리보기를 다시 그린다 (편집 → `ebay-generate` + 요약) | `bulk/bulk.js:651-665` | `slices` |
| 메일 | `needs` · `ok` · `failKind` | `bulk-mail.js:231-256` | `problems` 개수 |
| 서버 | `normStored` · `currentFlags` (다시 열 때 재계산) | `bulk-jobs.js:166-178` | 기록 |
| /review/ | `missing`이 있으면 다시 준비 · 진행을 localStorage에 | `review/index.html:308-309`, `:412` | `steps` |
| 빌더 | `showCrawlFail` · 생성 재시도 · ZIP sys 재시도 | `shopee-lazada-pdp/index.html:548-562`, `clia-image-html.js:80-88` | `steps`, `problems` |
| 서버 | `exportBlocked` · `incompletePdp` · `blocking` | `bulk-jobs.js:192-199` | `problems.tag` + `steps` |

---

## 4. 옮기는 순서

| 단계 | 내용 | 되돌리기 | 운영 위험 | PR | 선행 조건 |
|---|---|---|---|---|---|
| 1 기록 형식 | `production/record.js` · `kinds.js` 등록부 · 스키마 테스트. 아무 데서도 쓰지 않는다 | revert | 없음 | 1 · 소 | #178 머지, 문제 태그 등록부 합의 |
| 2 이중 쓰기 | 벌크 `run` · `retryLater`, /review/ `prepare`, `startFullshot` 끝에서 같은 모양으로 기록을 쓴다. 읽는 곳은 없다 | 스위치 off | 낮음. 제품마다 파일이 하나 늘고, 쓰기 실패는 무시한다 | 1–2 · 중 | 1단계, #176 머지 (TikTok 셀) |
| 3 새 경로 (staging) | 스위치가 켜지면 벌크 · /review/가 `ensure()`를 부른다. 운영 기본값은 off | 스위치 off | staging만 | 2–3 · 대 | 2단계, 열린 질문 1 · 3 · 4 |
| 4 비교 | 같은 파일을 옛 경로와 새 경로로 돌린다: TikTok TH `_3` 133행, Shopee TH 큰 파일. 행별 슬라이스 해시 · 셀 digest · 문제(태그) · 시간 · 프로세스 최대치 · 실패 수를 표로 | 해당 없음 | staging 부하 | 0–1 · 소 (비교 스크립트, 숫자는 PR 코멘트) | 3단계 |
| 5 화면 전환 | 하나씩: 메일 → 공유 → 벌크 Check · Review → 하나씩 보기 → /review/ → 빌더 → 받기 | 화면별 revert | 표시 차이. 받기는 중 | 화면당 1 · 소–중 (약 7개) | 4단계 숫자 확인 |
| 6 정리 | 중복 호출 · 상한 11곳 · 판정 다섯 가지 삭제. HTTP 경로는 래퍼만 남긴다 | revert | 중 | 2–3 · 중 | 5단계 전부 |

---

## 5. 열린 질문 (결정하지 않음)

| # | 질문 | 선택지 | 걸리는 것 |
|---|---|---|---|
| 1 | 기록을 어디에 둘까 | ① `out/<slug>/production-<ch>.json` + 버킷 push ② 버킷만 ③ 작은 DB | `pullAll`은 지우지 않는다 (`crawl-store.js:190-200`). 재시작 뒤 이어 하기, 동시 쓰기 |
| 2 | 편집과의 관계 | ① 편집을 `html` 단계의 입력으로 ② 편집본을 별도 기록으로 | 빌더의 저장 전 미리보기는 기록 밖에 둘지 |
| 3 | 승인 해시를 어느 버전에 묶을까 | ① 슬라이스 해시 (지금) ② 슬라이스 + 셀 digest ③ `gen` | 요약만 바뀌었을 때 stale인지. 1.3의 다섯 판정을 하나로 |
| 4 | 묶음 | ① 묶음 키로 별도 기록 ② 구성 제품 기록을 참조 | 묶음에는 요약이 없다 (`bulk-jobs.js:516-522`) |
| 5 | lg.com 캡처 시점 | ① 크롤과 함께 (지금 종료 훅에서 두 번) ② 비교가 필요할 때 별도 단계 | Firecrawl 비용, 차단기, 캡처 키 |
| 6 | Check 슬라이스(review 플래그)와 일반 슬라이스 | ① 하나로 ② 기록에 둘 다 | #143 비교가 승인한 세트를 보여 주는지 |
| 7 | 채널 축 | ① 제품 × 채널 기록 ② 제품 기록 + 채널 셀 칸 | Shopee · Lazada가 html · 슬라이스를 공유한다 |
