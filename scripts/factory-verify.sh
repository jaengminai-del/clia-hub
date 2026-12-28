#!/usr/bin/env bash
# Software Factory 검증 루틴이 PR 마다 돌리는 것 (GitHub Actions 대신): 설치 → 단위 · API 테스트 → 스모크 체크.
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
  if [[ "$name" =~ $SECRET ]]; then unset "$name"; fi
done

step test npm test
step smoke npm run smoke
echo "FACTORY_VERIFY: pass"
