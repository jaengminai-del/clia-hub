#!/usr/bin/env bash
# Software Factory 검증 루틴이 PR 마다 돌리는 것 (GitHub Actions 대신): 설치 → 바뀐 파일 린트 → 단위 · API 테스트 → 스모크 체크 → 핵심 화면.
# 마지막 줄은 `FACTORY_VERIFY: pass` 또는 `FACTORY_VERIFY: fail <단계>` 이고, 종료 코드도 같다.
# 운영 시크릿 · 운영 버킷 · 실제 크롤은 쓰지 않는다: 설치가 끝나면 그런 환경 변수를 모두 지우고 돌린다
# (scripts/smoke.js 와 같은 기준). 세션에 운영 값이 들어 있어도 테스트가 그것을 쓰지 못한다.
set -u
cd "$(dirname "$0")/.."
export PUPPETEER_SKIP_DOWNLOAD=1 CI=1 PYTHON_DOTENV_DISABLED=1

step() {
  local name="$1"; shift
  echo "── $name"
  if ! "$@"; then
    echo "FACTORY_VERIFY: fail $name"
    exit 1
  fi
}

# 이미지 크기 · 선명도 테스트가 Pillow · numpy 를 쓴다. 이미 있으면 넘어간다.
pydeps() { python3 -c 'import PIL, numpy' 2>/dev/null || python3 -m pip install --quiet Pillow numpy; }

step install npm ci
step pydeps pydeps

SECRET='KEY|SECRET|TOKEN|PASSWORD|^BUCKET$|^ENDPOINT$|^REGION$|^DATA_DIR$|^SMTP_|^MAIL_|^AUTH_|^ACCOUNTS$|^RAILWAY_|^ARCHIVE_|^CLIA_|^LG_|^S3_|^R2_|^AWS_'
for name in $(compgen -e); do
  # git 이 쓰는 설정 이름(GIT_CONFIG_KEY_0 …)은 시크릿이 아니다. 지우면 린트 단계의 git 이 멈춘다.
  [[ "$name" == GIT_CONFIG_KEY_* ]] && continue
  if [[ "$name" =~ $SECRET ]]; then unset "$name"; fi
done

step lint node scripts/factory-lint.mjs
step test npm test
step smoke npm run smoke
# 브라우저가 없으면 실패다. 돌리지 않은 확인을 통과로 치지 않는다.
step screens npm run verify:app
echo "FACTORY_VERIFY: pass"
