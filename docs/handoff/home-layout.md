# Home 레이아웃 — 작업 이어하기 노트

마지막 갱신: 2026-12-18 (G 구현) · PR #264 (브랜치 `claude/home-from-requests-1217`, base `staging`, Draft, **머지 금지**)

## 새 세션 시작 전에 (꼭)
- **클라우드 환경: `Janghyuk's Cloud`** 로 세션을 열 것. `Default` 환경에서는 하지 말 것.
- 같은 브랜치 `claude/home-from-requests-1217` 에서 이어서 커밋. PR #264 에 커밋으로 추가, 머지는 사용자가 말할 때만.
- 먼저 읽기: 이 파일 → `docs/handoff/requests.md` → PR #264 본문의 분류 표.
- 규칙 (requests.md 와 같음): 가짜 데이터만, 실제 계정·비밀번호·ID·메일 주소를 코드/테스트/PR 에 넣지 말 것. main·production 건드리지 말 것. OBS 저장소(lg-retail-obs-content-builder) 수정 금지. UI 문구는 영어.
- 테스트: `node --test --test-concurrency=3 tests/*.test.cjs` (동시 실행 기본값이면 메모리 부족으로 죽음). 마지막 결과 356 pass.

## PR #264 에 들어간 것 (커밋 순서)
1. `e61a211` 왼쪽 메뉴를 `shared/clia-nav.js` 한 곳으로 (Home · Contents ▸ · PDP Clinic · Admin ▸). 모든 페이지가 같은 코드 사용.
2. `cd38ddf` Requests 를 Home 에 합침. `/campaign/#…` → `/home/#…` 로 넘김.
3. `3584e77` requests.md 메모.
4. `54e4946` PDP builder 없앰. `/contents/#b/pdp` 와 요청 안의 PDP Open → `/clia/`.
5. `b275019` 왼쪽 메뉴 하위 항목 열고 닫기 (localStorage `clia-nav-open`).
6. `75d477c` "단순한 Home" (탭 한 줄 + 요청 한 줄). **사용자가 마음에 안 든다고 함** → 아래 G 안으로 바꿀 예정.

## 지금 하던 것: Home 레이아웃 고르기
디자인 캔버스 (사용자 계정의 비공개 아티팩트): https://claude.ai/artifact/BryJQD96fVEq75Zn2HAaiM
- 윗줄 = 요청자 Home, 아랫줄 = 제작자 Home. 안 A–G. 데이터는 전부 가짜.
  - A Start here (큰 카드 1개) · B Board (칸 3개) · C Inbox (목록 + 오른쪽 상세) · D 숫자 칸 + 표 · E 마감일별 · F D + 보기 전환(Table / Board / By due date)
  - **G Detailed table ← 사용자가 가장 마음에 들어 한 방향.** 지금 다듬는 중.
- 캔버스 파일은 아티팩트 안 `project/*.dc.html` (예: `project/Detail.dc.html`). 새 세션에서 `read_file` 로 읽을 수 있음. 만들 때 쓴 스크립트는 이전 세션 임시 폴더에 있어서 사라짐.

### G 안 내용 (Home 에 만들 것)
- **맨 위 상태 칸 5개** (누르면 그 상태만 보기, 다시 누르면 해제): Not started · In progress · In review · Changes requested · Approved. 내 차례인 칸에 「Needs you」 표시.
  - 요청자 차례: In review. 제작자 차례: Not started · In progress · Changes requested.
- **표: 한 줄 = 콘텐츠 하나** (상태가 요청이 아니라 콘텐츠마다 있으므로). 칸: Request · Content · Status · Agency(제작자 화면은 Requester) · Last update · Due · Next step.
- **상태 칩 색**: Not started 회색 · In progress/Draft saved 파랑 · In review · vN 노랑 · Changes requested 빨강 · Approved · vN 초록.
- Next step: 할 일이 있으면 버튼(Review · Fix · Continue · Start), 없으면 "Agency's turn" / "Requester's turn" / "Done".
- 정렬: 내 할 일 → 진행 중 → 완료, 같은 그룹 안에서는 마감 빠른 순. 마감 지난 날짜는 빨간 굵은 글씨. 「Overdue only」 토글.
- Requester / Producer 전환, New request 버튼(요청자만)은 그대로.

### 사용자 피드백 (12/17–18, 반영 완료된 것 포함)
- 단순한 목록(75d477c)은 별로. 표 형식이 좋음, 더 자세하게.
- 상태를 더 구체적으로, 색 칩으로. "With requester" 같은 애매한 말 싫음.
- 단계가 3개뿐이면 부족 (초안, 수정 요청 등).
- **텍스트 정렬이 안 맞음 → 모든 칸 한 줄, 세로 가운데 정렬.** (G 에 반영. 마지막 수정—Late 칩 제거, Next step 문구—은 화면 확인 안 함)

### 실제 상태 값 (서버)
- `campaigns-store.js`: 콘텐츠 `status` = `not_started` · `in_progress` · `in_review` · `changes` · `approved`. Draft saved = `in_progress` + `draft.length > 0`. 버전 = `versions[].n`, 수정 요청 수 = 최신 버전 `comments.length`.
- 상태 문자열이 `campaigns-store.js`, `campaign/index.html`(`cstat()`, `workBucket` 등)에 흩어져 있음. TypeScript 아님(JS).

## 2026-12-18 한 것 (G 를 Home 에)
1. **글자·간격 규칙** `shared/clia-ui.css` `:root`: `--clia-text-xs` 12/16 · `-sm` 13/20 · `-md` 14/20 · `-lg` 16/24 · `-xl` 28/32 (`font: 600 var(--clia-text-sm) var(--clia-font)` 처럼 씀) · `--clia-space-1…6` = 4·8·12·16·24·32 · 상태 색 `--clia-tone-{gray,blue,yellow,red,green}-{bg,fg,dot}`.
   공용 클래스: `.clia-chip` + `.clia-tone-*` (상태 칩) · `.clia-table` (머리줄 40 · 줄 52 · 한 줄 · 세로 가운데 · …) · `.clia-stats` / `.clia-stat` (상태 칸).
2. **상태 한 곳** `shared/status.js` (이름 · 색 · 차례 · 힌트 · 버튼 말 · `label()` · `next()` · `mine()`). 서버 `campaigns-store.js` 의 STATUSES · BLOCKING 도 여기서. 화면 `ST` 이름도 여기서.
3. **Home = G** (`campaign/index.html` `homeRows()` · `vHome()`): 상태 칸 5개(`data-stf`, 다시 누르면 해제, Needs you) · 콘텐츠 한 줄 표 · Overdue only · Show all · Mine/Everyone · 법인. 메뉴 Home 숫자 = Needs you 콘텐츠 수.
   예전 `#review`(id 없음) → In review 칸. 탭(`mineF`) · `mineBucket` · `workBucket` 지움.
4. 테스트 갱신 (`tests/staging-home.test.cjs` 에 줄 만들기 · 상태 파일 직접 돌리는 테스트). 스크린샷 `docs/screens/home-{requester,producer,requester-filter}-1218g.png` (가짜 데이터, API 를 Playwright 로 가로챔).
- 전체 테스트: 357 중 실패 2 — `requests.test.cjs` auto crawl 은 이 변경 전에도 실패(이 환경 네트워크), `archive-backfill` 은 동시 실행 때만 실패(혼자 돌리면 통과).

## 2026-12-18 (2) LG Builder Hub Design System 적용
- Figma 「[Update] LG Builder Hub Design System」 (fileKey 5XdUg3OFN8xNfVgdDeqI0w): 02 Foundations 색 `40:10` · 05 Page Templates 「Table & Dashboard Page」 적용본 `124:3419` 기준.
- `clia-ui.css` 토큰을 Figma 변수 이름으로: `--clia-color-*` (bg/text/border/brand/status) · `--clia-type-display|title|label|body-m|body-s` · `--clia-space-1,2,3,4,6,8,16` (= 4px×n) · `--clia-radius-control 10 | surface 12 | full`.
  앞 커밋의 `--clia-text-*` · `--clia-tone-gray…` 는 없앴다 (Home 말고 쓰는 곳 없었음). 예전 `--clia-gray-*` 는 다른 화면이 써서 그대로.
- 부품: `.clia-chip` + `.clia-tone-neutral|info|warning|error|success` · `.clia-ds-btn` (44 · radius 10, `.sm` 32) · `.clia-ds-select` · `.clia-ds-seg` (My requests / Everyone) · `.clia-table` (머리줄 40 대문자 라벨 · 줄 48) · `.clia-stat`.
- 스크린샷 `docs/screens/home-*-1218ds.png`.
- **아직 안 한 것**: 셸(위 헤더 + 왼쪽 메뉴). DS 템플릿은 「Global Header 64 + 가로 Navigation 48」이고 지금은 왼쪽 메뉴 — 모든 화면이 같이 바뀌므로 사용자 결정 필요.

## 다음에 할 일
- 사용자 화면 확인 → 피드백 반영.
- 단계 더 나누기(예: "Changes sent, 아직 안 열어봄", "Approved, 게시 대기")는 사용자가 원하면 `shared/status.js` 에 추가.
- 다른 화면(`vReview` · `vWork` 의 `rv-chip`)도 `.clia-chip` · 글자 토큰으로 옮길지는 사용자에게 물어볼 것.

## 검토 결과 메모
- WeaveMind 의 언어 = **Weft** (Weave 아님). AI 작업 흐름용, Rust 바이너리로 컴파일, Docker 필요, "early, breaking changes still possible", 라이선스 O'Saasy(조건 미확인). → 상태 5–6개짜리 검토 흐름에는 과함. 비추천, 대신 `shared/status.js` 한 곳에 모으기를 제안함.
- 스테이징 실화면은 이 환경에서 접속이 막혀 못 봄. 캡처는 로컬 서버 + 가짜 계정으로.

## 2026-12-18 (3) 결정: 「G with Figma spacing」

장혁님이 비교 이미지를 보고 고름 — G 의 색 · 모양 · 글꼴 그대로, **글자 크기 · 줄 높이 · 여백만** Figma 「LG Builder Hub Design System」 값.
(2) 의 DS 전체 적용(`f473547`: 토큰 이름 바꿈 · 상태 색 · 나눔 버튼)은 되돌렸다.

- `shared/clia-ui.css`: `--clia-text-xl` 28/32 → 32/40(Display), `--clia-text-sm`(13/20) 삭제 — 표 칸은 `--clia-text-md` 14/20, `--clia-label-spacing` .04em 추가.
  표 줄 52 → 48px, 칸 여백 8 · 양끝 16, 머리줄 대문자 + 자간. 칩 4/8 여백 · 보통 굵기 · 점 6px.
  숫자 칸 여백 24 · 칸 사이 16 · 안 간격 8, 상태 이름 12/16.
- `campaign/index.html`: Home 제목만 `hm-hd`(32/40, 아래 24) — `.clia-page-hd` 는 다른 화면도 써서 그대로. 요청 이름 보통 굵기, 버튼·필터 14/20.
- 스크린샷 `docs/screens/home-*-1218gs.png` (1218ds 는 지움). 모든 줄 48px 확인.
- 남은 질문: 메뉴를 DS 처럼 위쪽 가로 메뉴로 바꿀지(모든 화면에 영향) — 답 없음.

## 2026-12-18 (4) 메뉴 · 버튼 크기

- 메뉴는 왼쪽 그대로 (장혁님 결정 — DS 가로 메뉴 안 씀).
- Home 오른쪽 버튼 · 필터를 한 크기로: New request · Mine/Everyone · Overdue only · Show all · 표의 Review/Fix/Continue/Start
  = 높이 36 · 14/20 · 굵기 500 · 좌우 16 · 알약 (전엔 36/34/32 · 500/600/400 · 18/16/12 로 제각각). 규칙 한 줄 `campaign/index.html` `.hm-hd .clia-btn, …`.

## 2026-12-18 (5) Contents 에 같은 규칙

- `campaign/index.html` 의 `body.mk-contents …` 한 묶음 — Contents 화면에만 걸린다(Home · 검수 화면은 그대로).
- 빌더 위 바: 높이 56 · 좌우 24, 버튼 · 요청 선택 · ⋯ = 36 / 14·20 / 500 / 좌우 16 / 알약, 제목 16/24.
- 상태 칩 = Home 칩(`tchip` → `.clia-chip clia-tone-*`), 마감 칩 12/16 보통 굵기.
- Output 서랍: 폭 360, 안쪽 24, 제목 16/24, 파일 줄 14/20 · 여백 12/16, 보조 글 12/16, 줄 사이 12.
- 전체 화면(`mk-full`)일 때 위 바 0 · 빌더/서랍 56 부터.
- 스크린샷 `docs/screens/contents-1218.png`.

## 2026-12-18 (5) Contents = 단계별 빌더

- CLIA 로 들어온 빌더(Gallery · Shop-in-shop · Banner)는 두 단계. OBS 를 따로 열 때는 그대로.
  1. `#b/<kind>/<id>` — 만들 것 카드 (Gallery = SKU, Shop-in-shop = 섹션 5, Banner = PC/MO). 다음 할 카드는 빨간 테두리. Brief · To fix · 진행 막대.
  2. `#b/<kind>/<id>/<slot>` — 위 바 · 왼쪽 메뉴를 숨기고(`body.mk-solo`) 그 칸 하나만 빌더. Download → 그 카드 → 다음 안 만든 칸 (다 만들면 1단계).
- Gallery 는 SKU 마다 iframe · Saved Work 이름(`REQ-n · Gallery · <SKU>`) · URL 칸(그 SKU 하나)이 따로. Banner · Shop-in-shop 은 요청 하나에 빌더 하나.
- Send for review = 칸을 다 채워야 켜진다 (예전: 파일 하나라도 있으면).
- 화면: `docs/screens/contents-step*-1218.png` (가짜 데이터).
