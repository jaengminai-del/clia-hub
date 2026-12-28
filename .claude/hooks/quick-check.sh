#!/bin/bash
# Stop 훅: 코드를 바꾼 세션은 빠른 테스트(약 30초)가 통과해야 끝난다. 실패하면 종료 코드 2 로 이유를 돌려준다.
# 전체 테스트(npm test · npm run smoke · 화면)는 PR 전에 따로 돌린다 — 이것은 그 대신이 아니다.
cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
cat > /dev/null
say() { printf '{"systemMessage":"%s"}\n' "$1"; exit 0; }

base=$(git merge-base HEAD origin/main 2>/dev/null) || base=$(git rev-parse HEAD 2>/dev/null) || exit 0
{ git diff --name-only "$base"; git ls-files -o --exclude-standard; } | grep -qE '\.(js|cjs|mjs|json|html|css|py)$' || exit 0
[ -d node_modules ] || say "빠른 테스트를 돌리지 못했습니다: node_modules 가 없습니다 (npm ci)."

# 같은 파일 상태는 한 번만 본다. 통과했으면 넘어가고, 이미 막은 상태 그대로면 다시 막지 않는다 (끝없이 돌지 않게).
state="$(git rev-parse --absolute-git-dir)/claude-quick-check"
now=$({ echo "$base"; git diff --binary "$base"; git ls-files -o -z --exclude-standard | xargs -0 -r sha1sum; } | sha1sum | cut -d' ' -f1)
last=$(cat "$state" 2>/dev/null)
[ "$last" = "pass $now" ] && exit 0
[ "$last" = "fail $now" ] && say "빠른 테스트가 실패한 채로 끝납니다. 이유를 확인하세요: npm run test:quick"

# 운영 값은 지우고 돌린다 (scripts/factory-verify.sh 와 같은 기준).
SECRET='KEY|SECRET|TOKEN|PASSWORD|^BUCKET$|^ENDPOINT$|^REGION$|^DATA_DIR$|^SMTP_|^MAIL_|^AUTH_|^ACCOUNTS$|^RAILWAY_|^ARCHIVE_|^CLIA_|^LG_|^S3_|^R2_|^AWS_'
for name in $(compgen -e); do if [[ "$name" =~ $SECRET ]]; then unset "$name"; fi; done
log=$(mktemp); trap 'rm -f "$log"' EXIT
timeout -k 5 120 npm run -s test:quick > "$log" 2>&1
code=$?
if [ $code -eq 0 ]; then echo "pass $now" > "$state"; exit 0; fi
[ $code -eq 124 ] || [ $code -eq 137 ] && say "빠른 테스트가 2분 안에 끝나지 않아 멈췄습니다. 통과로 치지 않습니다: PR 전에 npm test 를 돌리세요."
echo "fail $now" > "$state"
{ echo "빠른 테스트가 실패했습니다. 원인을 고치고 끝내세요. 테스트를 끄거나 느슨하게 하지 않습니다. 이 변경 때문이 아니면 그 근거를 말하고 끝내세요."; sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -E '^not ok|SyntaxError|^ +error:|  at .*tests/|failureType' | head -40; } >&2
exit 2
