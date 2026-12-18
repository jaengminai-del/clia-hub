# Requests (요청) — 작업 이어하기 노트


> **2026-12-18**: Home 레이아웃 고르는 중 → `docs/handoff/home-layout.md` 먼저 읽기. 새 세션은 클라우드 환경 `Janghyuk's Cloud` 에서.
> **2026-12-17 (PR #264)**: Requests 는 **Home 에 합침** (`/home/`). 왼쪽 메뉴 = `shared/clia-nav.js` 한 곳 — Home · Contents(서브: Gallery · Shop-in-shop · PDP · Banner — PDP builder 없앰, #b/pdp → /clia/) · PDP Clinic · Admin(서브: 어드민 메뉴).
> `/campaign/#…` → `/home/#…` (화면 코드가 넘김). Home = Waiting for you → 전체 목록. 예전 Review 탭 = Waiting for you 필터. 확인: 356 pass.

마지막 갱신: 2026-12-17 · staging 반영: #251, #252, #253 (e8ef41d)

## 지금 있는 것
- 주소: `/campaign/` (제목 "CLIA · Requests"). 예전 `/requests/` 페이지는 `/campaign/`으로 넘김. 예전 요청 API와 데이터는 그대로 둠.
- 코드
  - `campaigns-store.js`: 저장소. JSON 파일 + 버킷. 요청 ID는 `REQ-n` (예전 `CMP-n`도 읽음). 알림함(`inbox`)도 여기 있음.
  - `campaigns-routes.js`: `/api/v1/campaigns*` API. 알림 메일은 `bulk-mail.js` `buildCampaignMail`.
  - `campaign/index.html`: 한 페이지 앱. 해시 주소로 화면을 바꿈.
  - `clia/clia-auth.js`: 허브 메뉴. 항목 이름은 "Requests".
  - `tests/campaigns.test.cjs`, `tests/requests.test.cjs`
- 요청 만들기 (`#new`)
  - 입력: 제목 · 법인 · 마켓 · **Send to `<대행사명>`** (가입할 때 적은 회사명. HSAD가 맨 앞) · 마감일.
  - 마감일은 하나가 기본. "Different date for some"을 켜면 컨텐츠마다 날짜를 따로 넣음.
  - 캠페인 기간은 선택.
  - 컨텐츠 종류: Shop-in-shop / Gallery / Banner / PDP.
  - 제품: URL을 여러 개 한 번에 붙여넣기. 시트 행을 붙이면 URL 오른쪽 칸이 열 값으로 들어감. "+ Column"으로 열 추가 (정가·세일가·혜택 등, 최대 8개).
  - 브리프(필수)와 참고 링크.
- 알림: 종 아이콘 알림함 + 메일.
  - 등록 → 고른 대행사의 제작자에게.
  - 제작자 send → 요청자에게.
  - 검토 결과 → 보낸 제작자에게.
  - 스테이징은 허용 도메인 밖으로는 메일을 보내지 않음.
- **Home** (`#home`): 지금 내가 검토할 요청만 보여 줌 (마감 이른 순). 아래 숫자 버튼(In production / Overdue / Done / See all)을 누르면 그 필터가 걸린 Requests로 감. 범위는 Requests 기본과 같음: Manager는 내 것만, Admin과 Viewer는 전체. 메뉴 숫자도 이 목록과 같음. Viewer는 "View only" 한 줄과 In review 숫자만.
- **Requests 페이지** (`#requests`, 예전 `#mine`도 여기로 옴): 요청마다 카드 하나.
  - 카드 내용: 다음 할 일 한 줄 · 진행 막대 · 컨텐츠별 상태/마감/버전 · 마지막 활동.
  - 필터 칩: All / Waiting for you / In production / Overdue / Done.
  - 권한별
    - Manager: Mine(기본) / Everyone 토글.
    - Admin: Everyone이 기본 + 법인 고르기.
    - Viewer: 보기만 (View only).
    - Editor: My work + 빌더.

## 아직 안 한 것 / 확인 못 한 것
- 스테이징에서 실제 계정으로 로그인해 써보기.
- 실제 lg.com 제품 가져오기, 실제 메일 받기.
- Home/Requests 정리는 draft PR로 올림 (staging 머지 전).
- 다음 후보: 사용자가 정할 것.

## 지켜야 할 규칙
- 가짜 데이터만. 경쟁사 실데이터, 실제 계정, 비밀번호는 쓰지 않음.
- 비밀번호·ID를 코드·로그·테스트·PR에 쓰지 않음. 테스트에서 실제 메일 보내지 않음.
- main/production은 건드리지 않음. PR은 staging으로 draft로 올림. 머지는 사용자가 말할 때만.
- OBS 저장소(lg-retail-obs-content-builder)는 바꾸지 않음.
- 답은 한국어 짧게. 화면 문구와 예시는 영어로.
- 확인: `node --test tests/*.test.cjs` (2026-12-17 기준 334 pass). 스테이징 상태는 https://clia-staging.lge-d2c.com/api/health 의 `rev`로 봄.
