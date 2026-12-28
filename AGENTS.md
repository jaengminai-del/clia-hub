# 작업 규칙 (사람 · AI 에이전트 공통)

## 브랜치 · 머지

- `main` 에 직접 push 하지 않는다. `main` 에서 새 브랜치를 따서 작업하고 PR 로만 머지한다.
- `staging` 브랜치는 건드리지 않는다 (push · 리베이스 · 삭제 금지).
- PR 은 사람이 승인한 뒤 머지한다. 머지 전 자동 검증(`factory/verify`)이 통과해야 한다. GitHub Actions 는 쓰지 않는다:
  Ready 인 PR 마다 Squad Hub 가 Claude 루틴을 깨워 `npm run factory:verify` 를 돌리고, 결과를 그 커밋에 남긴다.
- PR 본문은 `.github/pull_request_template.md` 를 따른다. 맨 위 세 칸(`## 3줄 요약`, `## 변경 리스크`,
  `## 자동 검증 결과(CI·프리뷰 URL)`)은 Squad Hub `/factory` 보드가 읽으므로 제목을 바꾸지 않는다.
- Factory 작업 이슈는 `.github/ISSUE_TEMPLATE/factory.md` 로 만든다 (라벨 `factory`).

## 테스트

- 코드를 바꾸면 PR 전에 `npm test` 와 `npm run smoke` 를 돌려 통과를 확인한다. 실패한 채로 PR 을 올리지 않는다.
- `npm run test:quick`: 느린 파일을 뺀 약 30초짜리. 작업 중에 쓴다. PR 전에는 `npm test` 전체를 돌린다.
- 테스트를 끄거나 건너뛰게 해서 통과시키지 않는다.
- `npm test`: 바깥 네트워크 · 실제 브라우저 · 운영 DB 없이 도는 `tests/*.test.cjs` (자동 검증이 돌린다).
- `npm run test:browser`: 실제 브라우저(Playwright Chromium)를 띄우는 테스트. 자동 검증에서는 돌리지 않는다. 화면을 바꿨으면 로컬에서 돌린다.
- `tests/test_*.py`: 파이썬 크롤러 테스트. `crawler-py/requirements.txt` 설치 후 `python3 -m pytest tests`. 자동 검증에서는 돌리지 않는다.
- 새 테스트는 `tests/<이름>.test.cjs` 로 두면 저절로 `npm test` 에 들어간다. LG.com 등 바깥 사이트를 실제로 불러야 하면
  `scripts/run-tests.js` 의 `EXTERNAL` 에 적어 `npm test` 에서 뺀다.

## 시크릿 · 운영 데이터

- API 키 · 토큰 · 비밀번호를 코드 · 테스트 · 문서 · 스크립트에 적지 않는다. 환경 변수로만 받는다 (`DEPLOY.md`, `.env.example`).
- `.env` 는 커밋하지 않는다.
- 운영 DB(버킷) · 운영 계정 데이터 · Railway 운영 설정을 바꾸지 않는다. 테스트와 자동 검증은 운영 버킷 변수 없이 돈다.
- 테스트 · 자동 검증에서 LG.com 등 실제 사이트를 크롤하지 않는다.
