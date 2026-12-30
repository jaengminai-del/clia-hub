# ⑥ 열린 질문

| # | 질문 | 선택지 · 제안 | 누가 |
|---|---|---|---|
| O1 | Single 모드(엑셀 없음)로 만든 티켓의 글 Live QA | ⭐ 행을 `n/a` 로 두고 손으로 체크한다 / Single 결과도 'clia' 버전으로 Archive 에 남긴다(설명 칸 글을 만들어 넣는 경로 필요) | 장혁님 |
| O2 | 신규 등록의 Item ID 를 누가 언제 넣나 | ⭐ 게시 담당이 Mark as published 때 넣는다 / 다음 Export 의 Seller SKU 로 자동 매칭한다(SKU 가 정확할 때만) — 둘 다 가능 | 장혁님 · TH |
| O3 | th 밖 법인의 Gallery 는 어느 빌더로 가나 | TH 빌더는 태국 전용 fork 다. sg 등은 글로벌 빌더(retail-obs-content-builder.lge-d2c.com)? `corps.json` 의 `obsBuilder` 로 정한다 | 장혁님 · OBS 빌더 담당 |
| O4 | 덱의 Gallery 「Frame」은 OBS 빌더의 어느 것인가 | 썸네일 빌더의 Gallery Slide(`GallerySlideBulk`)? 아니면 다른 메뉴? A 단계는 썸네일 대량 생성만 연결한다 | OBS 빌더 담당 |
| O5 | 「게시 담당」이 CLIA 계정을 갖나 | ⭐ 갖는다(editor + org publisher) / 계정 없이 메일 링크로 Mark as published 만 | 장혁님 |
| O6 | 하위 교정 티켓이 `approval = hq` 일 때, 법인에 미리 공유하는 방식 | ⭐ 하위 티켓 생성 메일 + 법인 OBS 가 볼 수 있음(댓글 가능) / 법인 OBS 의 「확인」 버튼이 있어야 진행 | 장혁님 · 남재욱 책임 |
| O7 | 티켓 저장 규모 | 지금은 `tickets.json` 한 파일이다. 교정 하나가 하위 수십 개 · 행 수천 개를 만들면 파일이 커진다. 4단계 전에 티켓별 파일(`requests/tickets/<키>.json`) + 목록 파일로 나눌지 정한다 | 개발 |
| O8 | 덱의 「Shop」(복수 Shop) | 같은 법인 · 채널에 Shop 이 여럿인 경우가 지금 있나? 없으면 칸만 두고 숨긴다 | TH |
| O9 | BU 계정 | BU 가 직접 로그인할까, BU Review 를 공유 링크(로그인 없이, 지금 있는 share 방식)로 받을까 | 장혁님 |
| O10 | OBS 빌더 두 레포(TH · 글로벌) 변경 순서 | ⭐ TH 먼저 → 글로벌 cherry-pick. 레포 담당(빌더 CLAUDE.md 의 사용자)의 확인이 필요하다 | OBS 빌더 담당 |
| O11 | PDP Clinic 「진단 SKU」의 정의 | 판정(Needs fix · Review · Good)이 붙은 Item ID 전부인가, Review 를 뺀 것인가 — Coverage · Quality 식이 달라진다 | HQ |
