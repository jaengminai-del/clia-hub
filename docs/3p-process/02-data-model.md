# ② 데이터 모델

지금 모양은 `requests-store.js` 그대로 둔다: Jira REST 와 같은 필드 이름, `fields` 안에 값, 짧은 키, `changelog`.
아래는 **더하는 것**과 **바꾸는 것**만 적는다. 저장은 지금처럼 `tickets.json` + 버킷이다(규모 한계는 ⑥ 열린 질문 O7).

## 1. 법인 설정 (Q8)
`SL_CORPS`(requests-flow.js) · `CHANNEL_CORPS`(requests-store.js) · `CORP_MARKETS`(clia/index.html)가 따로 들고 있던 법인 목록을 설정 하나로 모은다.

```jsonc
// config/corps.json (코드에 들어가는 기본값) — CORPS_ENABLED=th,sg 로 켤 법인만 고른다
[
  { "code": "th", "country": "TH", "markets": ["shopee", "lazada", "tiktok"], "lang": "th", "obsBuilder": "https://th-retail-obs-content-builder.lge-d2c.com" },
  { "code": "sg", "country": "SG", "markets": ["shopee", "lazada"], "lang": "en", "obsBuilder": "https://retail-obs-content-builder.lge-d2c.com" },
  { "code": "my", "country": "MY", "markets": ["shopee", "lazada"], "lang": "en", "enabled": false }
]
```
- 서버 · 화면 · 메일이 모두 `GET /api/v1/corps` 하나를 읽는다. 국가를 하나 추가할 때는 이 파일에 한 줄을 넣고 `CORPS_ENABLED` 만 고친다.
- 크롤러(crawler-py)의 국가 지원은 별개다. 그 법인의 LG.com 사이트맵이 없으면 자동 매칭이 꺼지고 PDP URL 을 손으로 넣는다.

## 2. 계정: 조직 칸 (Q1)
`auth/store.js` 계정에 `org` 한 칸을 더한다. 권한은 지금 `role` 그대로다.

| org | 뜻 | 보통 쓰는 role |
|---|---|---|
| `obs` | LG Local OBS(법인 채널) — 요청 · 법인 승인 | manager |
| `bu` | LG Local BU — 제품 정보 검증 | viewer + BU Review 권한 |
| `th` | HSAD TH 운영 · 제작 — 접수 · 제작 · QA · Live QA | editor · manager |
| `hq` | HSAD HQ — 기준 · CLIA 운영 · PDP Clinic · 보고 · 본부 교정 | admin · manager |
| `publisher` | 게시 담당(Seller Centre) | editor |

- `org` 는 **누가 무슨 단계를 맡는지**(내 할 일 · 기본 담당 · 메일 받는 사람)를 정한다. **할 수 있는지**는 지금처럼 `role` 이 정한다.
  예외는 하나다. BU Review 승인은 `org = bu` 이거나 admin 만 할 수 있다(③).
- 기존 계정은 `org` 가 빈 채로 둔다. 계정 관리에 「조직 지정 필요」 표시를 단다. 법인 지정과 같은 방식이다.

## 3. 티켓 (공통 칸)
| 칸 | 지금 | 개편 | 덱 5장 |
|---|---|---|---|
| `issuetype` | new_listing · update | + `correction`(본부 교정 상위) | Request Type |
| `corporation` | th · sg | 법인 설정의 코드 | Country |
| `channel` | shopee · lazada · tiktok | 그대로 | Marketplace |
| `shop` | — | **새 칸**, 문자열. 그 채널에 Shop 이 둘 이상일 때만 필수 | Shop |
| `summary` · `description` | 있음 | 그대로(제목 · 사유) | 제목 / 사유 |
| `scope` | — | **새 칸**, 짧은 글(작업 범위) | 작업 범위 |
| `duedate` | 있음 | 그대로(희망 반영일) | 희망 반영일 |
| `assignee` · `approver` | 있음 | 그대로 | Assignee · Approver |
| `origin` | — | **새 칸**: `corp`(법인 요청) · `clinic`(PDP Clinic 발의) · `hq`(본부 교정 하위) | — |
| `buReview` | — | **새 칸**, 참 / 거짓. 기본 거짓. 행마다 덮어쓸 수 있다 | — |
| `parent` | — | **새 칸**: 상위 교정 티켓 키(하위 티켓만) | — |
| `approval` | — | **새 칸**: `corp`(법인 승인자) · `hq`(HQ 승인). 하위 교정 티켓만 고를 수 있고, 나머지는 `corp` | 07 승인 규칙 |
| `needInfo` | — | **새 칸**: `{ reason: 'request' \| 'materials', from: 사람, ask: 글, at, prev: 상태 }` | N03 · N05 · H06 |
| `models[]` | 모델 문자열 | → **`items[]`** 로 바뀐다(아래) | 제품별 행 |

## 4. 제품 행 `items[]`
지금의 `models[]` + `modelMatch[]` 를 행 하나로 합친다.

```jsonc
{
  "id": "r1",                       // 티켓 안에서만 쓰는 행 id (다시 쓰지 않는다)
  "bu": "HE", "category": "TV",     // BU / Category
  "model": "OLED65C5PSA", "suffix": ".ATM",          // Sales Model (+Suffix)
  "itemId": "123456789", "sellerSku": "OLED65C5-TH", // Update 는 필수 · 신규는 게시 때 채운다
  "pdpUrl": "https://www.lg.com/th/...", "pdpUrlFrom": "auto",   // auto = 자동 매칭 · manual = 손으로
  "scope": "pdp",                   // pdp · gallery · both
  "change": "replace",              // Update 만: replace(전체 교체) · partial(부분 수정, 3단계)
  "positions": [3, 4],              // change = partial 일 때 바꿀 슬라이스 위치 (3단계)
  "keepNote": "가격 영역 유지",       // 변경 · 유지 범위 글 (Update 필수)
  "note": "", "attachments": [],    // 추가 소재 / Note
  "buReview": null,                 // null = 티켓 값을 따른다 · true / false = 이 행만
  "pdp":     { "slug": "...", "status": "in_clia" },                  // 지금 modelMatch 와 같은 값
  "gallery": { "status": "todo", "obs": null, "files": [] },          // ⑦ — scope 가 gallery · both 일 때만
  "live":    { "text": "pending", "image": "pending", "by": null, "at": null, "note": "" }
}
```

검사(requests-routes.js, 만들 때 · 고칠 때):
- 모든 행: `model` 과 `scope` 는 필수.
- `issuetype = update`: `itemId` · `keepNote` 필수, `change` 기본값은 `replace`.
- `issuetype = new_listing`: `itemId` 는 비어도 된다. 게시 때(Mark as published) 필수가 된다(Live QA 가 Item ID 로 Archive 를 찾는다).
- `pdpUrl` 이 비면 지금처럼 자동 매칭한다. 못 찾으면 행에 「URL 필요」를 띄운다. 막지는 않는다.

`live.text`: `pending` · `match` · `differ` · `n/a`(Single 모드라 'clia' 버전이 없음 · Gallery 만인 행)
`live.image`: `pending` · `ok` · `fail` · `n/a`

**옮기기**: staging 의 기존 티켓은 `models[i]` + `modelMatch[i]` → `items[i]`(`scope: pdp`). 운영에는 티켓이 없다(ACCOUNTS off). 그래서 1단계를 0보다 먼저 한다.

## 5. 본부 교정: 상위 · 하위 (Q6)
```
CLIA-120  issuetype=correction  (상위 — 제작 단계가 없다)
  fields: summary · directive(HQ BU 지시 글) · effectiveDate(시행일) · policy(LG HQ 정책 · 적용 범위)
          models[] · changes(변경사항) · approvalDefault(hq | corp) · reporter(HQ)
  children: ["CLIA-121", "CLIA-122", …]
  rollup: { targetRows, publishedRows, liveOkRows, failedRows, byCorpChannel: {...} }  (저장하지 않고 열 때 센다)

CLIA-121  issuetype=update · origin=hq · parent=CLIA-120 · corporation=th · channel=shopee · approval=hq
  items[] = 영향 받는 Item ID 들 (H04)
  localConfirm: { by, at, note } | null   (H18 — OBS 가 현지 대상 · 일정을 확인)
```
- 하위 티켓은 **보통 Update 티켓과 같은 흐름**을 탄다(③). 다른 점은 `approval` 하나다.
  `hq` 면 승인자가 HQ 사람이다(법인에는 메일로 미리 알린다). `corp` 면 법인 승인자다(현지 영향 교정, H10).
- 상위 티켓의 상태는 하위 티켓에서 나온다: 하위가 하나라도 열려 있으면 `in_progress`, 모두 `done` 이면 HQ BU 가 「Close」를 눌러 `done`(H17).
- 반영률 = 하위 행 중 Live QA 통과 / 하위 행 전체(H15).

## 6. 다른 저장소와의 연결
| 무엇 | 지금 | 개편 |
|---|---|---|
| 벌크 작업 | `t.job` | 그대로 |
| Archive | `archive/jobs/<job>.json` 이 작업과 상품을 잇는다 | 티켓 → job → 'clia' 버전. Live QA 자동이 이 길로 찾는다(P2.1) |
| 기준 버전(Update) | — | `items[].base = { upload, version }`: 티켓을 시작할 때의 Archive 최신 버전(P3.2) |
| PDP Clinic | `/bulk/?check=1&clinic=<토큰>` | Update 티켓 초안 → 티켓에서 벌크(P3.1) |
| OBS 빌더 | — | `items[].gallery.obs` = 넘겨준 링크 토큰 id · 마지막 보고(⑦) |
