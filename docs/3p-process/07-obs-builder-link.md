# ⑦ CLIA ↔ Retail OBS Content Builder 연결

Gallery(썸네일 · Frame)는 Retail OBS Content Builder 가 만든다. CLIA 티켓은 요청 · 승인 · Live QA · 반영률을 맡는 공통 창구다.
제품 행의 `scope` 가 `gallery` 또는 `both` 이면 그 행에 OBS 빌더가 붙는다.

## 지금 OBS 빌더 (2026-12-08 코드로 확인)
| | TH (`lg-retail-obs-content-builder-th` `cced476`) | 글로벌 (`lg-retail-obs-content-builder` `9819421`) |
|---|---|---|
| 주소 | th-retail-obs-content-builder.lge-d2c.com | retail-obs-content-builder.lge-d2c.com |
| 서버 | Express `server.ts`: `/api/proxy-image` · `/api/crawl-page` · `/api/crawl-pdp` · `/api/pdp-still` + 정적 파일 | 같은 틀 |
| 로그인 · 계정 | **없음** | 없음 |
| 저장 | **브라우저 IndexedDB 만**(`utils/draftStore.ts`, 「저장한 작업」). 서버 저장 없음 | 같음 |
| 진입 | 홈 → 빌더 카드. 주소 쿼리를 읽는 곳이 없다 | 같음 |
| 썸네일 대량 생성 | `ThumbnailBulkGenerator`: LG.com URL 목록 또는 엑셀 → 템플릿 → **ZIP 을 브라우저에서 받기** | 같음 |
| 밖으로 보내는 것 | 사용 통계(`VITE_ANALYTICS_URL/api/track`, 실패 시 localStorage 큐) | 같음 |
| UI 언어 | EN · TH | EN + TH · VI · ID · MS · TL |

⇒ 결과 파일은 지금 사람의 PC 에만 남는다. 빌더가 결과를 티켓에 돌려주려면 **빌더 쪽 변경이 꼭 필요하다**(아래 O1–O3).

## 단계
| 단계 | 하는 것 | 하지 않는 것 |
|---|---|---|
| **A(가볍게, P2.2)** | 티켓 행에서 「Open in OBS Builder」 → 빌더가 모델 목록 · 티켓 키를 받아 썸네일 대량 생성을 미리 채운다 → ZIP 을 받을 때 빌더가 **완료 표시 + 파일 목록**을 티켓에 돌려준다 | 파일 자체 보내기 · 승인 · Live QA · 로그인 맞추기 |
| **B(P4.4)** | 결과 PNG 를 티켓에 올린다 → 행별 Gallery 승인(지금 Review 화면) → 이미지 Live QA 가 그 파일을 기준으로 · 로그인 맞추기 | — |

## 계약 (A 단계)
### 1) CLIA → 빌더: 링크로 열기
티켓의 행(들)에서 「Open in OBS Builder」를 누르면, CLIA 가 **넘김 토큰**(handoff)을 만들고 새 탭을 연다.
```
https://th-retail-obs-content-builder.lge-d2c.com/?clia=CLIA-42&h=<토큰>
```
- 어느 빌더를 여는지는 법인 설정이 정한다(`corps.json` 의 `obsBuilder`). th → TH 빌더, 그 밖은 → 글로벌 빌더(열린 질문 O3).
- 토큰: 무작위 32바이트 · CLIA 가 저장한다(`requests/handoff/<id>.json`). 내용은 `{ ticket, rows[], corp, channel, by, exp }` · 유효 기간 7일 · 그 티켓의 그 행에서만 쓴다 · 티켓이 done 이 되거나 행이 빠지면 무효다.
  주소에 실려 가므로 **그 행을 읽고, 완료를 알리는 것 말고는 아무것도 못 한다.**

### 2) 빌더 → CLIA: 행 읽기
```
GET https://clia.lge-d2c.com/api/v1/handoff/<토큰>
→ 200 {
  "ticket": "CLIA-42", "corp": "th", "channel": "shopee", "lang": "th",
  "rows": [ { "row": "r1", "model": "OLED65C5PSA", "pdpUrl": "https://www.lg.com/th/...", "itemId": "123", "note": "" } ],
  "ticketUrl": "https://clia.lge-d2c.com/requests/?key=CLIA-42"
}
→ 404 not_found · 410 expired | ticket_closed
```

### 3) 빌더 → CLIA: 완료 알리기
ZIP 을 받는 순간(`saveBlob` 성공 뒤) 빌더가 보낸다.
```
POST https://clia.lge-d2c.com/api/v1/handoff/<토큰>/report
{ "rows": ["r1", "r2"], "status": "delivered",
  "template": "default", "builder": "th@cced476",
  "files": [ { "row": "r1", "name": "01-tv-default-1200x1200-…png", "w": 1200, "h": 1200, "sha256": "…" } ],
  "at": "2026-12-08T09:00:00Z", "by": "이름(빌더에서 입력 · 선택)" }
→ 200 { "ok": true }   → 409 rows_changed { "valid": ["r1"] }   → 410 expired
```
- CLIA 는 행의 `gallery = { status: 'delivered', files, at, by }` 로 쓰고 changelog 에 한 줄을 남긴다.
  사람은 지금처럼 ZIP 을 티켓에 첨부할 수 있다(A 단계에서는 파일이 사람 PC 를 거친다).
- 같은 `(토큰, row, sha256)` 를 다시 보내도 결과는 같다(멱등). 빌더가 다시 보내도 안전하다.
- 행의 `gallery.status`: `todo` → `opened`(2에서 처음 읽었을 때) → `delivered`(3) · B 단계에서 → `approved`.

### 인증 · 보안
- **A 단계에서는 로그인을 맞추지 않는다.** 넘김 토큰이 권한이다(그 행 · 7일 · 읽기 + 완료 알리기).
- CLIA 는 `/api/v1/handoff/*` 에만 CORS 를 연다: `OBS_BUILDER_ORIGINS=https://th-retail-obs-content-builder.lge-d2c.com,https://retail-obs-content-builder.lge-d2c.com`. 쿠키는 쓰지 않는다(`credentials: omit`).
- `auth/roles.js` ROUTES 에 `['GET', '/api/v1/handoff/:token', 'public']` · `['POST', …/report, 'public']` 두 줄을 넣는다. 토큰 검사는 라우트가 한다.
- 빌더는 토큰을 IndexedDB 의 draft 에 저장해 둔다. 「저장한 작업」으로 다시 열어도 같은 티켓에 보고된다.

### 실패할 때
| 경우 | 빌더 | CLIA |
|---|---|---|
| 토큰 만료 · 티켓 닫힘(410) | 위 막대에 「Link expired — reopen from ticket」. 빌더는 그대로 쓸 수 있다 | — |
| CLIA 가 내려가 있음 · 네트워크 | ZIP 은 그대로 받는다. 보고는 localStorage 큐에 넣고 다음에 열 때 다시 보낸다(사용 통계 큐와 같은 방식) | — |
| 행이 바뀜(409) | 남은 행만 다시 보낸다. 빠진 행은 막대에 표시 | 남은 행만 쓴다 |
| 사람이 빌더를 토큰 없이 엶 | 지금과 똑같이 동작한다(티켓 막대 없음) | — |
| 보고가 끝내 안 옴 | — | 행이 `opened` 에 머문다. 제작자가 행에서 「Mark delivered」를 손으로 누를 수 있다 |

## 계약 (B 단계, 개요)
- 파일: `POST /api/v1/handoff/<토큰>/files`(multipart, 행당 PNG, 한 장 10MB · 한 번 100MB) → CLIA 버킷 `requests/files/<키>/gallery/<row>/…`.
- 승인: 행 Review 화면에 Gallery 탭. 법인 승인이 PDP 와 Gallery 를 함께 본다. 「승인 = 게시 허용」은 행 단위로 그대로.
- 이미지 Live QA: TH 의 수동 체크가 승인된 Gallery 파일을 옆에 놓고 비교한다.
- **로그인 맞추기**(두 앱 다 `*.lge-d2c.com`):
  | 안 | 방법 | 판단 |
  |---|---|---|
  | ⭐ ① CLIA 가 로그인 창구 | 빌더가 `clia.lge-d2c.com/auth/sso?return=…` 로 보냄 → CLIA 가 로그인을 확인하고 1분짜리 코드를 붙여 돌려보냄 → 빌더 서버가 서명된 요청으로 코드를 계정으로 바꾼다(`auth/peer.js` 와 같은 HMAC 서명) → 빌더 자체 세션 | 쿠키를 다른 앱과 나누지 않는다. CLIA 가 이미 staging ↔ 운영 사이에 쓰는 방식이다 |
  | ② 상위 도메인 쿠키 | `clia_sid` 를 `Domain=.lge-d2c.com` 으로 | 배너 빌더 등 다른 모든 `*.lge-d2c.com` 앱에 세션 쿠키가 간다. 쓰지 않는다 |
  | ③ 빌더는 계속 로그인 없이 | 넘김 토큰만 | 파일 업로드 · 승인에는 사람이 누군지 알아야 해서 B 단계에는 모자란다 |
  - 빌더의 로그인은 **티켓 모드에서만** 묻는다. 토큰 없이 여는 지금 사용(키오스크 등)은 그대로 열어 둔다.

## OBS 빌더 쪽에 필요한 변경 (PR 단위)
빌더에는 CSP 헤더가 없어서(`server.ts` · `index.html` 확인) 브라우저가 CLIA 를 바로 부를 수 있다. 빌더 서버는 A 단계에서 바꾸지 않는다.
TH 레포에 먼저 넣는다. 글로벌 레포는 같은 커밋을 손으로 cherry-pick 한다(두 레포는 자동으로 동기화되지 않는다 — TH CLAUDE.md). 영어 키는 `en.json` 에 넣고, 번역은 기능이 다 끝난 뒤 한 번만 돌린다.

| PR | 단계 | 내용 | 파일(예상) |
|---|---|---|---|
| O1 | A | 주소의 `?clia=&h=` 를 읽는다 → `GET /api/v1/handoff` → 위에 얇은 티켓 막대(키 · 법인 · 행 수 · 「Back to ticket」) → 썸네일 대량 생성의 URL 목록을 행의 `pdpUrl` 로 미리 채운다 | `App.tsx`, 새 `utils/cliaHandoff.ts`, `thumbnail/ThumbnailBulkGenerator.tsx`(phase `urls`), `en.json` |
| O2 | A | ZIP 저장이 성공하면 `POST …/report`(행 · 파일 이름 · 크기 · sha256). 실패하면 localStorage 큐에 넣고 다시 보낸다 · draft 에 토큰을 저장한다 | `utils/cliaHandoff.ts`, `ThumbnailBulkGenerator.tsx`(zip 저장 뒤), `utils/draftStore.ts` |
| O3 | B | 결과 PNG 를 `…/files` 로 올린다(진행 표시, 다시 올리기) | `cliaHandoff.ts`, `ThumbnailBulkGenerator.tsx` |
| O4 | B | CLIA 로그인 창구(①): `/auth/callback` + 서버 세션 + 서명 요청 | `server.ts`, 새 `auth.ts` |
| O5 | B | Gallery Slide(`GallerySlideBulk`) 등 다른 템플릿에도 같은 보고를 붙인다(덱의 「Frame」이 무엇인지 정해진 뒤 — 열린 질문 O4) | `thumbnail/GallerySlideBulk.tsx` |

## CLIA 쪽 변경 (⑤ 계획에 포함)
P2.2: `handoff` 저장 · 두 API · CORS · 행 「Open in OBS Builder」 · 「Mark delivered」 · 행 Gallery 상태 표시 · `corps.json` 의 `obsBuilder`.
P4.4: 파일 받기 · Gallery 승인 탭 · SSO 창구.
