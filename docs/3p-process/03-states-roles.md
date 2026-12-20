# ③ 상태 · 역할 · 권한

## 상태 (10개 = 지금 6개 + 새로 4개)
| 키 | 화면 이름 | 새 상태? | 뜻 |
|---|---|---|---|
| `todo` | To Do | | 접수됨. 착수 전 |
| `needs_info` | Needs info | ✓ | 요청 정보가 모자라거나(N03) BU 의 제품 정보 · 소재가 필요하다(N05 · H06). `needInfo.reason` 으로 나눈다 |
| `in_progress` | In Progress | | 제작 중(Single · Bulk) |
| `in_review` | In Review | | 검토 중. 단계가 둘이다: **BU**(켜져 있을 때) → **법인**(또는 HQ). 화면에는 「In Review · BU」 처럼 보인다 |
| `changes_requested` | Changes Requested | | 반려 범위 재작업(N18 · U18) |
| `approved` | Approved | | 승인 = 게시 허용 |
| `waiting_listing` | Waiting for listing | ✓ | 게시 담당이 보니 마켓에 상품이 아직 없다(N14) |
| `live_qa` | Live QA | ✓ | 게시됨. 실제 PDP 를 승인본과 비교하는 중 |
| `qa_failed` | QA failed | ✓ | Live QA 에서 하나 이상의 SKU 가 다르다 |
| `done` | Done | | 완료 = Live QA 정상 |

BU Review 는 **상태가 아니라 `in_review` 안의 단계**다(Q3 「화면 단순하게」). 그래서 상태 목록은 10개다.

## 흐름
```
            ┌──────────── needs_info ◄───────┐  (돌아갈 때는 prev 상태로)
            ▼                                │
 todo ──► in_progress ──► in_review[BU] ──► in_review[법인|HQ] ──► approved ──► live_qa ──► done
   ▲          ▲                │                  │                  │  ▲         │
   │          └── changes_requested ◄─────────────┘                  ▼  │         ▼
   │                                                         waiting_listing   qa_failed ──► live_qa (다시 게시)
   └──────────────────────────────────────────────────────────────────────────────┘       └─► in_progress (다시 만들기)
```

| 이동 | 버튼(위쪽 막대) | 누가 | 조건 · 자동 |
|---|---|---|---|
| todo · in_progress → needs_info | Ask for info | 제작자(TH) | 사유(request · materials) + 짧은 글. 받는 사람: request = 요청자 · materials = 그 법인의 BU 조직 |
| needs_info → (prev) | Info added | 요청자 · BU · 제작자 | 댓글 · 첨부 · 행 수정과 함께 |
| todo → in_progress | Start production | 제작자 | 지금과 같다 |
| in_progress · changes_requested → in_review | Request approval | 제작자 | 지금과 같다. BU Review 대상 행이 있으면 BU 단계부터 |
| in_review[BU] → in_review[법인] | (자동) | — | BU 대상 행을 BU 가 모두 승인 |
| in_review → changes_requested | Request changes | BU · 승인자 | 제품 행 하나라도(지금과 같다) |
| in_review[법인] → approved | (자동) | — | 모든 행 승인(지금과 같다) |
| approved → waiting_listing | Listing not ready | 게시 담당 | — |
| waiting_listing → approved | Listing ready | 게시 담당 | — |
| approved → live_qa | Mark as published | 게시 담당 · 제작자 | 행마다 Item ID 가 있어야 한다(신규는 여기서 넣는다). 지금의 「Mark as uploaded」를 바꾼다 |
| live_qa → done | (자동) | — | 모든 행의 `live.text` 가 match 또는 n/a, `live.image` 가 ok 또는 n/a |
| live_qa → qa_failed | (자동) | — | differ 또는 fail 이 하나라도 있으면 |
| qa_failed → live_qa | Republished | 게시 담당 · 제작자 | 실패 행만 다시 pending |
| qa_failed → in_progress | Rework | 제작자 | 콘텐츠를 다시 만들어야 할 때 |

- Approved 뒤에 수정 요청 · 되돌리기가 생기면 지금처럼 Changes Requested · In Review 로 돌아간다.
- **U12**: Update 티켓이 approved · waiting_listing 인데, 새 Export 의 그 Item ID 가 `base` 버전과 다르면 「Base changed」 표시가 붙고 Mark as published 가 잠긴다.
  제작자가 다시 비교한 뒤(Before/After) 「Keep」을 누르거나 Rework 로 간다(P3.2).
- 상위 교정 티켓(`correction`)에는 이 흐름이 없다: `todo` → `in_progress`(하위 티켓 생성) → `done`(Close).

## 역할 × 조직 × 동작
권한(`role`)은 지금 `auth/roles.js` 표 그대로다. 조직(`org`)은 **기본 담당 · 내 할 일**을 정한다. ●= 할 수 있다 · ○ = 담당 조직일 때 기본으로 보인다.

| 동작 | 권한 | OBS | BU | TH | HQ | Publisher |
|---|---|---|---|---|---|---|
| 요청 만들기 | manager · admin | ○ | | ● | ○(Update · 교정) | |
| Ask for info · Start · Request approval | editor 이상, 그 법인 | | | ○ | ● | |
| Info added | 요청자 · 그 법인 계정 | ○ | ○ | ● | ● | |
| BU Review 승인 · 수정 요청 | `org = bu` 또는 admin | | ○ | | | |
| 법인 승인(`approval = corp`) | 지정 승인자(manager), 자기 작업 제외 | ○ | | | | |
| HQ 승인(`approval = hq`) | `org = hq` 승인자(manager · admin) | | | | ○ | |
| Listing not ready · ready · Mark as published · Republished | editor 이상, 그 법인 | | | ● | | ○ |
| 이미지 Live QA 체크 | editor 이상, 그 법인 | | | ○ | ● | |
| 교정 상위 티켓 만들기 · 하위 만들기 · Close | admin · `org = hq` manager | | | | ○ | |
| Local confirm(H18) | 그 법인 manager | ○ | | | | |
| 보고 화면 | admin · `org = hq` · 그 법인 manager(자기 법인만) | ● | | | ○ | |

- 새 권한은 둘이다: `review.bu`(BU Review)와 `correction.manage`(교정). `auth/roles.js` CAPS 에 넣는다.
  `review.bu` 는 role 이 아니라 org 로 준다. **표 한 곳**(roles.js)에서 그 조건을 읽는다.
- BU 계정은 보통 viewer 다. viewer + `org = bu` 이면 BU Review 화면과 그 버튼만 더 열린다.
- 자기 작업 승인 금지(self_approval)는 BU Review 에도 똑같이 걸린다.

## 메일 (지금 buildRequestMail 에 더할 종류)
| 언제 | 받는 사람 |
|---|---|
| needs_info | request → 요청자 · materials → 그 법인 BU 조직 |
| in_review[BU] 시작 | 그 법인 BU 조직 |
| waiting_listing | 제작자 · 요청자 |
| qa_failed | 제작자 · 게시 담당 |
| done(Live QA 정상) | 요청자 · 승인자(Live QA 요약을 담는다) — N17 · U16 |
| 하위 교정 티켓 생성(`approval = hq`) | 그 법인 OBS(미리 공유) |
