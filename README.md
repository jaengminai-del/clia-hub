# CLIA Content Hub

LG.com 제품 페이지(PDP)를 한 번 크롤링해서 **eBay · Amazon A+ · Shopee / Lazada** 리테일 컨텐츠를 만드는 웹 솔루션입니다.
크롤러 하나와 컨텐츠 스타일 엔진 하나를 모든 채널 빌더가 함께 씁니다.

## 구성

| 경로 | 내용 |
|---|---|
| `clia/` | CLIA 허브 — 로그인(법인 선택·4개 언어), 제품 목록, URL 크롤, GEO, 채널별 컨텐츠 생성 |
| `ebay-listing/` | eBay 리스팅 빌더 (단독 실행 가능) |
| `shopee-lazada-pdp/` | Shopee / Lazada PDP 빌더 — 이미지 슬라이스 ZIP(+슬라이스별 텍스트) |
| `amazon-aplus/` | Amazon A+ 빌더 — Feature Card 7개 선택 → A+ 모듈 자동 구성 |
| `shared/` | 공용 UI 스타일(`clia-ui.css`, LG Design System v3), 빌더 번역 엔진(`clia-i18n.js`), LG 로고 |
| `server.js`, `crawler-routes.js` | Node 서버 (기본 :3001) — 정적 파일 + API |
| `crawl-store.js` | 크롤링 결과 ↔ S3 호환 버킷 동기화 (서버 시작 시 내려받기, 크롤 후 올리기, `node crawl-store.js push`) |
| `crawler-py/` | LG.com PDP 크롤러 (Python) + 크롤링 캐시(`out/`) |
| `crawler-py/content_gen/` | **1차 컨텐츠 생성 엔진** — `model.py`(공통 컨텐츠 모델) → `media/<매체>/spec.json`(매체 규격: 글자 크기·색·카드 비율·레이아웃 패턴) → `render_html.py`(렌더). 매체: `ebay`, `shopee_lazada`(Shopee·Lazada 공통 — 값은 규격 확정 시 교체). `slices.py`가 Shopee/Lazada 세로 슬라이스 이미지 ZIP 생성(`/api/render-slices`). `ebay_builder.py`는 이 엔진을 부르는 CLI |
| `crawler/` | Firecrawl 기반 보조 크롤러 |
| `css/`, `fonts/` | LG EI Headline / LG EI Text 폰트 |

## 클라우드 배포

**[DEPLOY.md](DEPLOY.md)** 참고 — `Dockerfile`이 Node.js·Python·Chromium을 모두 설치하므로, 이 저장소를 Docker 지원 클라우드(Railway·Render·Cloud Run)에 연결하고 API 키만 환경 변수로 넣으면 됩니다.

## 로컬 실행

```bash
npm install
cp .env.example .env          # API 키 입력

# 크롤러 (Python 3.12+)
python3 -m venv crawler-py/.venv
crawler-py/.venv/bin/pip install -r crawler-py/requirements.txt
crawler-py/.venv/bin/playwright install chromium

node server.js                # http://localhost:3001/clia/
```

- 로그인은 시연 모드입니다. 아무 이메일·비밀번호와 법인(영국·독일·태국·사우디)을 선택하면 들어갑니다.
- 저장된 크롤링 캐시(`crawler-py/out/`)의 제품은 바로 열 수 있습니다. 새 URL 크롤링은 보통 1분 이내입니다(HTML 컴포넌트 구조로 바로 생성). 컴포넌트 구조가 부족한 예전 형식 페이지만 Gemini 분석으로 10~15분 걸립니다.
- 크롤 결과 품질이 떨어지면 `CRAWLER_FULL_AI=1`로 기존 방식(스크린샷 + Gemini 분석·시각 QA)으로 되돌릴 수 있습니다. 한 건만 기존 방식으로 돌리려면 `POST /api/v1/crawl`에 `"full_ai": true`를 보냅니다. 기존 방식 코드는 GitHub 태그 `pre-fast-crawl`에도 남아 있습니다.
- 서버는 **하나만** 띄우세요. 같은 3001 포트를 쓰는 다른 서버가 떠 있으면 크롤러·스타일이 적용되지 않은 예전 방식으로 동작합니다.

## 주요 API

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/api/v1/products?country=uk` | 크롤링된 제품 목록 (`info`: SKU·상태·모델 연도·분류·바코드 — 2026-12-22 이후 크롤한 제품) |
| GET | `/api/v1/products/:slug` | 제품 1건 (원본 URL + mirror + geo + product: SKU·분류·상태·바코드·가격 등 페이지 소스의 제품 정보, `crawler-py/product_info.py`) |
| POST | `/api/v1/products/:slug/geo` | GEO Q&A·키워드 생성 — Gemini (`geo.json` 캐시) |
| POST | `/api/v1/crawl` → GET `/api/v1/jobs/:id` | URL 크롤링 작업 등록 / 상태 조회 |
| GET | `/api/v1/ebay-html?url=` | eBay HTML (CCG 스타일) |
| GET | `/api/v1/content-html?url=&medium=` | 매체별 1차 컨텐츠 HTML (`ebay`, `shopee_lazada`) |
| POST | `/api/pcg-vision` | 빌더용 크롤 결과(mirror) |
| POST | `/api/render-slices` | Shopee/Lazada 이미지 슬라이스 ZIP |
| GET | `/api/v1/archive/list?market=&country=&q=&days=&batch=` · `/api/v1/archive/item?market=&country=&pid=&v=` | Archive (`archive.js`, 화면 `/archive/`) — 엑셀 업로드 때 매칭된 행의 설명 칸 · CLIA 결과의 시점별 버전 (마켓 + 국가 + 상품 ID) |
| GET | `/api/v1/archive/item/original?…&v=` · `/api/v1/archive/batch/:job/original` | 원복용 엑셀 (상품: 그 칸만 바로 앞 버전 · 배치: 바뀐 칸 모두 업로드 때 값) |
| — | `node scripts/archive-backfill.js [--apply] [--limit N] [--from <업로드 ID·YYYY-MM-DD>]` · `--count` · `--assign <업로드> --market --country` | 버킷에 남아 있는 예전 벌크 업로드를 시간순으로 Archive 에 채우기 (기본은 미리 보기 — 쓰지 않음, LG.com 호출 · 이미지 사본 없음, 멱등) |
| — | 환경 변수 `ARCHIVE_BACKFILL=dry` · `apply` | 서버가 뜬 뒤 60초 뒤 같은 채우기를 뒤에서 한 번 (dry 는 로그만, apply 는 기록 + 요약 `archive/backfill-report.json`). 비우면 아무것도 안 함 · 이미 한 업로드는 건너뜀 |
| GET | `/api/v1/archive/summary?market=&country=[&q=&days=&batch=]` · `/api/v1/archive/list?…&pdp=none\|text\|spec\|img-1-3\|img-4-7\|img-8-11\|img-12&offset=&limit=` | Archive 목록 화면: PDP 유형별 상품 수(합계 = 상품 수) · 60개씩 쪽 나누기 · 유형 필터. 유형 규칙은 `archive.js` 의 `PDP` 상수 한 곳 |
| — | `ARCHIVE_BACKFILL=reindex-dry` · `reindex` (명령줄 `--reindex [--apply]`) | 예전 목록(index)에 PDP 유형 · 썸네일을 다시 계산 — 예전 이미지 키(image-part · image-full)도 새 키로 (세기만 / 저장, 멱등, 마켓 CDN 작은 썸네일 주소가 되는지 몇 장 확인해 로그에) — 새 업로드는 저절로 |
| — | `ARCHIVE_BACKFILL=list` · `rebuild-dry` · `rebuild` (+ `ARCHIVE_PURGE_UPLOADS=<id,id,…>`) | list: 업로드마다 한 줄 (마켓 · 국가 · 행 수 · 상품 ID 범위 · 모델 샘플 · 합성 의심) · rebuild-dry / rebuild: 그 업로드들의 기록을 Archive 에서 빼기 (세기만 / 실제로, archive/ 안만 지우고 원본 bulk/ 는 그대로, 다시 기록되지 않음). 명령줄: `--list` · `--purge <ids> [--apply]` |
| POST | `/api/v1/bulk/upload?…&archive=0` (또는 헤더 `X-Archive: off`) | **성능 · 합성 테스트 업로드는 꼭 이것으로** — Archive 에 기록하지 않는다 (작업 · 받기 · 채우기 때도) |

## 개발 메모

이 저장소는 작업 원본(`lg-web-project`)에서 `scripts/export-clia-hub.sh`로 내보낸 결과물입니다.
