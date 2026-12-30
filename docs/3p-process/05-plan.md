# ⑤ 단계별 개발 계획 (PR 단위)

순서(장혁님 결정): **1 → 0 → 2 → 3 → 4**. PR 하나가 한 가지를 하고, 각자 `tests/*.test.cjs` 를 갖는다.
Requests 코드는 staging 에만 있으므로 1단계 PR 은 staging 브랜치 기준으로 만든다. Requests 가 main 에 들어가는 것은 1단계를 마친 뒤 0단계에서 계정과 함께다.

## 1단계 — 티켓 칸 · 상태 (계정을 켜기 전)
| PR | 내용 | 바뀌는 곳 | 매핑 |
|---|---|---|---|
| P1.1 | 법인 설정 `config/corps.json` + `GET /api/v1/corps`. `SL_CORPS` · `CHANNEL_CORPS` · `CORP_MARKETS` 를 이 값으로 바꾼다. 켜는 법인은 `CORPS_ENABLED=th,sg` | requests-flow.js · requests-store.js · clia/index.html · bulk-country.js | Q8 |
| P1.2 | 계정 「조직」 칸(`org`) · 계정 관리 화면(5개 언어) · 「조직 지정 필요」 표시 · 내 계정 창에 표시 | auth/store.js · admin/accounts · shared/clia-account.js · auth/roles.js | Q1 |
| P1.3 | 티켓 공통 칸(shop · scope · origin · buReview) + 제품 행 `items[]`(BU/Category · Model+Suffix · Item ID · Seller SKU · PDP URL · Content Scope · 변경/유지 · Note) + 검사 + staging 티켓 옮기기 + 만들기 화면 · 엑셀 붙여넣기(행 칸) | requests-store.js · requests-routes.js · requests/index.html | N01–N04 · U01 · U03 |
| P1.4 | 새 상태 넷(`needs_info` · `waiting_listing` · `live_qa` · `qa_failed`) + 이동 · 버튼 · 메일 · 목록 거르기 | requests-flow.js · requests-routes.js · requests/index.html · bulk-mail.js · bulk/bulk-ticket.js | N03 · N05 · N14 · U15 |
| P1.5 | BU Review: 티켓 · 행 켜고 끄기, `in_review` 의 BU 단계, `review.bu` 권한(org = bu), 벌크 Review 에 BU 모드 | requests-flow.js · approvals.js(`via: 'bu'`) · bulk Review · auth/roles.js | N11 · U07 · H10 |
| P1.6 | 「Mark as published」(행마다 Item ID 필수) → `live_qa`, 행별 수동 Live QA(글 · 이미지 둘 다 손으로 — 자동은 P2.1), 모두 정상이면 done + 완료 메일 | requests-flow.js · requests/index.html · bulk-mail.js | N15–N17 · U14 · U16 |

→ **0단계: 계정 켜기**(장혁님, 운영 설정: `ACCOUNTS=on` · `AUTH_MODE`). 1단계 PR 이 모두 머지된 뒤.

## 2단계 — Live QA 자동 · Gallery 연결 A
| PR | 내용 | 바뀌는 곳 | 매핑 |
|---|---|---|---|
| P2.1 | Archive 업로드 훅: 새 Export 를 올리면 `live_qa` · `qa_failed` 티켓의 행(마켓 + 국가 + Item ID)을 찾아, 그 티켓 작업이 남긴 'clia' 버전과 정규화 글(`normKey`)로 비교 → `live.text = match \| differ`. Single 모드(엑셀 없음)는 `n/a` · 이미지 체크는 계속 손으로 | archive.js(업로드 끝) · requests-flow.js · requests/index.html | N16 · U14 · H13 |
| P2.2 | OBS 빌더 연결 A(⑦): 넘김 토큰 · `GET /api/v1/handoff/:t` · `POST …/report` · CORS · 행 「Open in OBS Builder」 · 「Mark delivered」 · Gallery 상태 칸 | 새 requests-handoff.js · requests-routes.js · auth/roles.js · requests/index.html | N07 · N09 · H08 |
| (OBS) O1 · O2 | 빌더 쪽: 링크로 열기 · 완료 알리기 — ⑦ 표 | OBS 빌더 TH 레포 | |

## 3단계 — PDP Clinic → Update · 부분 수정
| PR | 내용 | 바뀌는 곳 | 매핑 |
|---|---|---|---|
| P3.1 | PDP Clinic 「Fix N with CLIA」 → Update 티켓 초안(origin clinic · 법인 · 채널 · 행 = 고른 Item ID · SKU · 모델, change replace). 티켓에서 「Start production」 하면 지금의 벌크 Check 경로 | archive/index.html · archive.js · requests-routes.js | U02 |
| P3.2 | 기준 버전(`items[].base`) 기억 + 티켓 안 Before/After(Archive 기준 버전 vs 새 결과) + 「Base changed」(U12) 잠금 · Keep | archive.js · requests-flow.js · requests/index.html | U05 · U06 · U10 · U12 |
| P3.3 | 슬라이스 위치 지도: 기존 설명 칸을 PDP 슬라이스 위치로 나눈다(Shopee 글 · Lazada HTML). 위치별 해시 — 승인 기록의 `pos` · `hashes` 와 같은 단위 | 새 pdp-slices.js · slice-pick.js | U09 |
| P3.4 | 부분 수정 만들기: `change: partial` 행은 `positions` 의 슬라이스만 새로 만들고 나머지는 기준 버전 그대로 합친다 → 결과 엑셀 | bulk-jobs.js · bulk-xlsx.js | U09 |
| P3.5 | 변경 · 유지 Review(바뀐 위치 강조) + Live QA 가 유지 위치도 그대로인지 확인 | bulk Review · P2.1 비교 | U10 · U14 |

## 4단계 — 본부 교정 · 보고 · Gallery B
| PR | 내용 | 바뀌는 곳 | 매핑 |
|---|---|---|---|
| P4.1 | `correction` 상위 티켓(지시 · 시행일 · 정책 · 모델 · 변경사항) + 하위 티켓(`parent` · `approval` hq/corp · Local confirm) + 상위 집계(반영률) · Close | requests-store.js · requests-flow.js · requests-routes.js · requests/index.html | H01 · H02 · H09–H11 · H15 · H17 · H18 |
| P4.2 | 영향 찾기: 모델로 Archive 목록(`archive/index/<market>-<cc>.json`)을 훑어 법인 × 채널 × Item ID 후보 → 골라서 하위 티켓 만들기 | archive.js · requests-routes.js | H03 · H04 |
| P4.3 | 보고 화면 `/requests/report`: Coverage · Quality · Progress(법인 × 채널, 기간) + 교정별 반영률 + CSV 받기 | 새 화면 · archive.js(진단 수) · requests-flow.js | U17 · H15 · H16 |
| P4.4 | Gallery B: 파일 받기 · Gallery 승인 탭 · 이미지 Live QA 가 승인 파일 옆에 · CLIA SSO 창구(⑦ ①) | requests-handoff.js · auth/routes.js · bulk Review | N13 · ⑦ B |
| (OBS) O3–O5 | 빌더 쪽: 파일 올리기 · 로그인 · 다른 템플릿 | OBS 빌더 | |

## 보고 지표 (덱 11장) — P4.3
| 지표 | 식 | CLIA 에서 세는 곳 |
|---|---|---|
| Coverage | 진단 SKU / 관리 대상 SKU | 관리 대상 = 법인 × 채널의 최신 Export 에 있는 Item ID(Archive 목록) · 진단 = PDP Clinic 판정이 있는 Item ID |
| Quality | 정상 SKU / 진단 SKU | PDP Clinic 판정 Good |
| Progress | Live QA 완료 / 개선 대상 SKU | 개선 대상 = 기간 안 티켓 행(Update · 교정) · 완료 = `live.text` · `live.image` 모두 통과 |

## 하지 않는 것
- Seller Centre 에 직접 게시하기(게시는 게시 담당이 한다 — CLIA 밖).
- Gallery 를 CLIA 안에서 만들기(OBS 빌더가 만든다).
- Jira 와 주고받기(필드 이름만 맞춰 둔다. 지금과 같다).
