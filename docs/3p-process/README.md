# CLIA 3P 프로세스 개편 설계 (Draft)

2026-12-08 · 설계 문서만 있는 Draft. 코드 · 배포 · 운영 데이터는 바꾸지 않았다.

## 왜
HSAD 남재욱 책임의 「APAC 3P 콘텐츠 운영 프로세스 및 Governance」(2026-12-08 WIP) 덱에 나오는 프로세스 셋을 기준으로 CLIA 를 개편한다(장혁님 결정).
대상: 05 신규 등록(N01–N18) · 06 기존 수정(U01–U18) · 07 본부 주도 일괄 교정(H01–H18). 단계는 모두 54개다.

덱의 원칙 넷:
- **승인 = 게시 허용, 완료 = Live QA 정상.** 요청 접수 ≠ 착수 ≠ 게시 가능.
- Seller Centre 의 최신 Export 가 실제 게시본의 기준이다.
- PDP 는 CLIA 가 맡는다. Gallery(썸네일 · Frame)는 **Retail OBS Content Builder** 가 맡는다.
- CLIA Requests 티켓 하나가 3P 요청을 받는 공통 창구다. 승인 · Live QA · 반영률을 이 티켓에서 함께 본다.

## 정해진 것 (장혁님 2026-12-08)
| # | 결정 |
|---|---|
| 순서 | 1 티켓 칸 · 상태 → 0 계정 켜기(1단계 PR 이 머지된 뒤) → 2 Live QA 자동 → 3 Clinic → Update + 부분 수정 → 4 본부 교정 |
| Q1 | 계정에 「조직」 칸을 더한다(OBS · BU · TH · HQ · Publisher). 권한은 지금 역할(Admin · Manager · Editor · Viewer) 그대로 |
| Q2 | 법인 승인 앞에 「BU Review」 단계. 티켓마다 · 제품 행마다 켜고 끌 수 있다(덱의 "필요시") |
| Q3 | 상태 4개를 더한다: Needs info(N03 · N05 를 합침) · Waiting for listing · Live QA · QA failed |
| Q4 | 글은 다음 Export 를 올릴 때 Archive 의 'clia' 버전과 자동 비교, 이미지는 TH 가 SKU 별로 수동 체크 |
| Q5 | 제품 행의 Content Scope 로 갈린다: PDP → CLIA, Gallery → OBS 빌더, Both → 둘 다. 처음에는 「티켓에서 링크로 열기 + 빌더가 완료 표시를 돌려주기」만 |
| Q6 | 상위 교정 지시 아래에 법인 × 채널 하위 티켓. 반영률은 하위 티켓을 모아 센다 |
| Q7 | PDP 슬라이스(위치) 단위 부분 수정. 3단계 |
| Q8 | 법인 목록은 설정값으로 뺀다. 지금은 th · sg 만 켠다 |
| Q9 | 계정 켜기는 1단계 PR 이 머지된 뒤 |

## 문서
| | 파일 |
|---|---|
| ⓪ 전체 프로세스 한 장(스윔레인 · 탭) | [00-overview.html](00-overview.html) · [00-overview.png](00-overview.png) |
| ① 54단계 ↔ CLIA 기능 매핑 | [01-mapping.md](01-mapping.md) |
| ② 데이터 모델 | [02-data-model.md](02-data-model.md) |
| ③ 상태 · 역할 · 권한 | [03-states-roles.md](03-states-roles.md) |
| ④ 화면 목록 · 와이어프레임 | [04-screens.md](04-screens.md) · [wireframes/](wireframes/) |
| ⑤ 단계별 개발 계획(PR 단위) | [05-plan.md](05-plan.md) |
| ⑥ 열린 질문 | [06-open-questions.md](06-open-questions.md) |
| ⑦ CLIA ↔ Retail OBS Content Builder 연결 | [07-obs-builder-link.md](07-obs-builder-link.md) |

## 읽은 코드 (2026-12-08)
- clia-hub `main` `bb5ca62` · `staging` `8d35d88`. Requests 는 staging 에만 있다(`requests-store.js` · `requests-flow.js` · `requests-routes.js` · `requests/index.html` · `bulk/bulk-ticket.js`).
- Retail OBS Content Builder TH `cced476`(th-retail-obs-content-builder.lge-d2c.com) · 글로벌 `9819421`(retail-obs-content-builder.lge-d2c.com).

## UI 규칙 (모든 새 화면)
버튼은 항상 위에 둔다 · 글은 최소로, 설명 박스는 넣지 않는다 · 5개 언어(en · ko · th · de · ar), ar 은 좌우 반전 · Clinic 의 이름은 「PDP Clinic」 · CLIA 가 PDP 를 만들었다고 주장하는 문구를 쓰지 않는다(CLIA 는 준비 · 검토 · 기록을 돕는다).
