# CLIA Content Hub

LG.com 제품 페이지를 크롤해 eBay · Amazon A+ · Shopee/Lazada 콘텐츠를 만드는 Node 서버(`server.js`) + 정적 화면 + Python 크롤러(`crawler-py/`).
구성과 API 는 `README.md`, 운영과 환경 변수는 `DEPLOY.md`.

@AGENTS.md

## 명령

- `npm run test:quick`: 빠른 테스트(약 30초). 코드를 바꾼 세션이 끝날 때 Stop 훅이 저절로 돌린다.
- `npm test` · `npm run smoke`: PR 전에 돌린다. 화면을 바꿨으면 `npm run test:browser` 도.
- `npm run verify:app`: 운영 버킷 없이 앱을 띄워 핵심 화면을 연다. 벌크를 바꿨으면 `npm run verify:flow`(업로드부터 받기까지). 절차와 기능 지도는 스킬 `verify-app`.

## 규칙은 `.claude/rules/` 에 쌓는다

- `working.md`: 큰 작업을 시작하고 넘기는 법 (먼저 묻기 · 결정 기록 · 고위험 변경).
- `lessons.md`: 사용자가 두 번 이상 지적한 것. **같은 지적을 다시 받으면 그 자리에서 한 줄을 더한다.**
- 이 파일은 60줄을 넘기지 않는다. 어떤 폴더에만 해당하는 규칙은 `paths` 를 단 새 파일로, 여러 단계 절차는 `.claude/skills/` 로 뺀다.
- 지워도 실수가 생기지 않을 줄은 지운다. 코드나 `AGENTS.md` 를 보면 아는 것은 다시 적지 않는다.

## 설정이 막는 것

`.claude/settings.json` 이 `main` · `staging` push, 강제 push, 운영 삭제 명령을 막고, Railway 설정 변경은 매번 묻는다. 막히면 다른 모양의 명령으로 돌아가지 말고 사용자에게 말한다.
막지 못하는 모양(`git -C … push`, `main` 에서 브랜치 이름 없는 `git push`, 파일로 돌리는 SQL)도 똑같이 금지다.
