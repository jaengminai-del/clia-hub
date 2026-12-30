# ① 54단계 ↔ CLIA 기능 매핑

판정: **있음** = 지금 CLIA(main 또는 staging)에 있다 · **일부** = 비슷한 것이 있지만 덱과 다르다 · **없음** = 만들어야 한다 · **CLIA 밖** = Seller Centre · OBS 빌더 · 사람이 한다.
PR 번호는 [05-plan.md](05-plan.md).

## 05 신규 등록 (New Listing)
| 단계 | 주체 | 지금 CLIA | 판정 | 개편 후 | PR |
|---|---|---|---|---|---|
| N01 신규 모델 · 범위 요청 | OBS | Requests 만들기(new_listing · 법인 · 채널 · 모델 · 승인자) — staging | 일부 | 필수 입력(덱 5장)과 제품 행 칸 | P1.3 |
| N02 요청 · 모델 검토(체크리스트) | TH | LG.com 자동 매칭 · 자동 크롤 | 일부 | 필수 칸 자동 검사 + 접수 체크 | P1.3 |
| N03 누락 보완 | OBS | — | 없음 | `needs_info`(사유 request, 보완할 사람 = 요청자) | P1.4 |
| N04 영역별 원천 확인 | TH | 모델별 In CLIA · Crawling · Crawl failed | 일부 | 행별 PDP · Gallery 원천 상태 | P1.3 |
| N05 제품정보 · 소재 보완 | BU | — | 없음 | `needs_info`(사유 materials, 보완할 사람 = BU 조직) | P1.4 |
| N06 PDP 매칭 · 원천 확보(Crawl · Recrawl) | TH | 자동 크롤 · 다시 크롤 | 있음 | 그대로 | — |
| N07 Gallery 소재 | TH | — | CLIA 밖 | OBS 빌더. 티켓 행에서 열기 | P2.2 |
| N08 PDP 최초 구성(Single · Bulk Check) | TH | Start production(Single · Bulk) | 있음 | 그대로 | — |
| N09 Gallery 구성 | TH | — | CLIA 밖 | OBS 빌더 썸네일 빌더. 완료를 티켓에 돌려준다 | P2.2 |
| N10 구성 · 규격 QA | TH | 벌크 Check · Review · 체크리스트 | 있음 | 그대로 | — |
| N11 제품 · 사양 검증 | BU | — | 없음 | BU Review 단계(켜고 끄기) | P1.5 |
| N12 법인 최종 승인 | 법인 승인자 | 제품별 승인(approvals.js) → Approved | 있음 | BU Review 다음에 온다 | P1.5 |
| N13 승인 결과물 확정(Excel · Image) | TH | 결과 엑셀 받기 · 슬라이스 | 있음 | Gallery 결과 파일도 행에 붙는다(2단계 B) | P4.4 |
| N14 상품 · 권한 확인 | 게시 담당 | — | 없음 | `waiting_listing` | P1.4 |
| N15 최초 게시 | 게시 담당 | Mark as uploaded | CLIA 밖 | Seller Centre 에서 게시. CLIA 는 「Mark as published」 + Item ID 입력 | P1.6 |
| N16 Live QA(실제 PDP vs 승인본) | TH | — | 없음 | `live_qa`: 글 자동(P2.1) · 이미지 수동(P1.6) | P1.6 · P2.1 |
| N17 반영 결과 확인 · 완료 보고 | OBS | Done 메일 | 일부 | Live QA 결과가 든 완료 메일 | P1.6 |
| N18 반려 범위 재작업 | TH | Changes Requested(제품별) | 있음 | 그대로 | — |

## 06 기존 수정 (Update)
| 단계 | 주체 | 지금 CLIA | 판정 | 개편 후 | PR |
|---|---|---|---|---|---|
| U01 수정 요청 | OBS · BU | Requests issuetype update | 일부 | Item ID · 변경/유지 범위 필수 | P1.3 |
| U02 Clinic 개선 발의 | HSAD HQ | PDP Clinic 「Fix N with CLIA」 → 바로 벌크 Check | 일부 | Update 티켓 초안을 만든다(origin clinic) | P3.1 |
| U03 대상 Listing 확인(SKU · Item ID) | TH | — | 없음 | 행에 Item ID · Seller SKU | P1.3 |
| U04 최신 현행본 Export | 게시 담당 | 엑셀 올리기 → Archive | CLIA 밖 | Export 는 Seller Centre. 올리면 Archive 에 쌓인다(지금처럼) | — |
| U05 기존본 · 원복본 보관 | TH | Archive 버전 · 원복용 엑셀 | 있음 | 티켓이 기준 버전을 기억한다(`baseVersion`) | P3.2 |
| U06 현행 · 최신 원천 비교 | TH | PDP Clinic(최신 엑셀 vs LG.com) | 일부 | 티켓 안 Before/After | P3.2 |
| U07 제품정보 · 소재 확인 | BU | — | 없음 | BU Review | P1.5 |
| U08 지정 범위 전체 교체 | TH | 벌크(설명 칸 통째 교체) | 있음 | 행 `change: replace` | — |
| U09 부분 수정 · 병합 · 유지 | TH | — | 없음 | 슬라이스 단위 부분 수정(`change: partial`) | P3.3–P3.5 |
| U10 변경 · 유지 QA(Before/After) | TH | 벌크 Review | 일부 | 슬라이스별 바뀜 · 그대로 표시 | P3.2 |
| U11 법인 승인 | 법인 승인자 | 제품별 승인 | 있음 | 그대로 | — |
| U12 승인본 · 최신 상태 확인 | TH | — | 없음 | 승인 뒤 새 Export 가 기준 버전과 다르면 「Base changed」 표시 · 다시 비교 | P3.2 |
| U13 승인 범위만 게시 | 게시 담당 | 결과 엑셀은 바뀐 행만 | CLIA 밖 | 게시는 Seller Centre | — |
| U14 변경 · 유지 Live QA | TH | — | 없음 | `live_qa`(유지 슬라이스도 그대로인지 본다) | P1.6 · P2.1 |
| U15 실패 SKU 재처리 · 원복 | TH | 원복용 엑셀 | 일부 | `qa_failed` → 다시 게시 또는 원복 | P1.4 · P2.1 |
| U16 결과 확인 | OBS | Done 메일 | 일부 | 완료 메일 | P1.6 |
| U17 Clinic 결과 취합 · 정기 보고 | HSAD HQ | PDP Clinic 목록 | 일부 | 보고 화면(Coverage · Quality · Progress) | P4.3 |
| U18 반려 범위 재작업 | TH | Changes Requested | 있음 | 그대로 | — |

## 07 본부 주도 일괄 교정
| 단계 | 주체 | 지금 CLIA | 판정 | 개편 후 | PR |
|---|---|---|---|---|---|
| H01 교정 지시 · 원천 확정(모델 · 변경사항 · 시행일) | HQ BU | — | 없음 | 상위 교정 티켓(`correction`) | P4.1 |
| H02 정책 · 적용 범위 | LG HQ | — | 없음 | 상위 티켓 칸 | P4.1 |
| H03 영향 국가 · 채널 식별 | HSAD HQ | Archive 목록(마켓 · 국가 · 모델) | 없음 | 모델로 Archive 를 찾아 법인 × 채널 후보 | P4.2 |
| H04 대상 Listing · 교정 범위 | HSAD HQ | — | 없음 | 후보에서 하위 티켓 만들기(행 = Item ID) | P4.2 |
| H18 현지 대상 · 일정 확인 | OBS | — | 없음 | 하위 티켓 「Local confirm」 | P4.1 |
| H05 최신 원천 · 기존본 확보 | TH | Archive · 크롤 | 있음 | 하위 티켓마다 | — |
| H06 교정 자료 추가 | BU | — | 없음 | 하위 티켓 `needs_info`(materials) | P1.4 |
| H07 PDP 재수집 · 재생성(Recrawl · Bulk) | TH | 다시 크롤 · 벌크 | 있음 | 그대로 | — |
| H08 Gallery | TH | — | CLIA 밖 | OBS 빌더 | P2.2 |
| H09 교정 · 누락 · 유지 QA | HSAD HQ | 벌크 Review | 일부 | HQ 가 하위 티켓 Review | P4.1 |
| H10 OBS · BU 추가 검증(현지 영향 시) | OBS · BU | — | 없음 | 하위 티켓 `approval: corp` + BU Review | P1.5 · P4.1 |
| H11 HQ 승인 범위 · 게시본 확정 | HSAD HQ | — | 없음 | 하위 티켓 `approval: hq` | P4.1 |
| H12 국가 · 채널별 일괄 반영 | 게시 담당 | — | CLIA 밖 | 하위 티켓마다 Mark as published | P1.6 |
| H13 Live QA | TH | — | 없음 | `live_qa` | P1.6 · P2.1 |
| H14 재처리 · 원복 | TH | 원복용 엑셀 | 일부 | `qa_failed` | P1.4 |
| H15 반영률 · 미완료 취합 | HSAD HQ | — | 없음 | 상위 티켓에 하위 티켓 집계 | P4.1 |
| H16 현황 확인 | LG HQ | — | 없음 | 보고 화면 | P4.3 |
| H17 교정 완료 확인 | HQ BU | — | 없음 | 상위 티켓 닫기 | P4.1 |

## 합계
| | 있음 | 일부 | 없음 | CLIA 밖 |
|---|---|---|---|---|
| 05 신규 | 6 | 4 | 5 | 3 |
| 06 수정 | 4 | 7 | 5 | 2 |
| 07 교정 | 2 | 2 | 12 | 2 |
| 합 54 | 12 | 13 | 22 | 7 |

「있음」은 앞으로도 그대로 쓰는 기능이다. 새로 만들 것은 거의 07 교정과 Live QA 에 몰려 있다.
