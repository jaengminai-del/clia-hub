# ④ 화면 목록 (와이어프레임 수준)

그림은 `wireframes/w1.png` – `w6.png`(원본 `wireframes/wireframes.html`). 회색의 작은 글은 와이어프레임 설명이며 실제 화면에는 넣지 않는다.
모든 화면: 버튼은 위 막대에 · 설명 박스 없음 · 5개 언어 · ar 좌우 반전.

| # | 화면 | 주소 | 새로? | 내용 | PR |
|---|---|---|---|---|---|
| W1 | 요청 목록 | `/requests/` | 고침 | 상태 탭에 새 상태 넷 + 「My work」(내 조직 · 내 역할이 할 차례인 티켓). 줄에 행 수 · Scope 요약 · Clinic / HQ 출처 표시 | P1.3 · P1.4 |
| W2 | 새 요청 | `/requests/?new=1` | 고침 | 공통 칸(덱 5장) + 제품 행 표(BU/Category · Model+Suffix · Item ID/SKU · PDP URL 자동 · Content Scope · 변경/유지 · BU · Note). 「Paste rows from Excel」 | P1.3 |
| W3 | 티켓 상세 | `/requests/?key=` | 고침 | 위 막대 = 지금 상태에서 내가 누를 수 있는 버튼만. 상태 줄. 행 표에 PDP · Gallery · Live QA 글 · Live QA 이미지 칸. 오른쪽에 활동 기록 | P1.4 – P2.2 |
| W3a | BU Review | `/bulk/?job=…&review=bu` | 고침 | 지금 벌크 Review 를 BU 모드로. 체크리스트 대신 「Spec OK / Request changes」 | P1.5 |
| W3b | Before / After | 티켓 상세 안 | 새로 | Update 행: 기준 버전 vs 새 결과, 슬라이스별 바뀜 · 그대로 | P3.2 · P3.5 |
| W4 | 본부 교정(상위) | `/requests/?key=`(correction) | 새로 | 지시 · 시행일 · 승인 방식 · 모델, 「Find affected listings」 · 「Create sub-tickets」, 하위 티켓 표 + 반영률 | P4.1 · P4.2 |
| W5 | 보고 | `/requests/report` | 새로 | Coverage · Quality · Progress 세 숫자 + 법인 × 채널 표 + CSV | P4.3 |
| W6 | OBS 빌더 티켓 막대 | OBS 빌더 `?clia=&h=` | 새로(OBS 레포) | 얇은 위 막대(티켓 키 · 법인 · 행 수 · Back to ticket) + URL 목록 미리 채움 | O1 · O2 |
| — | 계정 관리 | `/admin/accounts/` | 고침 | 「조직」 칸 · 「조직 지정 필요」 | P1.2 |
| — | PDP Clinic | `/archive/` | 고침 | 「Fix N with CLIA」가 Update 티켓 초안을 만든다 | P3.1 |

## 그림
W1 요청 목록 · W2 새 요청 · W3 티켓 상세 · W4 본부 교정 · W5 보고 · W6 OBS 빌더 티켓 막대

![W1](wireframes/w1.png)
![W2](wireframes/w2.png)
![W3](wireframes/w3.png)
![W4](wireframes/w4.png)
![W5](wireframes/w5.png)
![W6](wireframes/w6.png)
