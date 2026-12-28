#!/usr/bin/env node
// 시험 고르기 (npm test · npm run test:browser · npm run test:all)
//   기본(npm test): 바깥 네트워크 · 실제 브라우저 · 운영 DB 없이 도는 node:test 파일만 — CI 가 이것을 돌린다.
//   --quick: 기본 묶음에서 10초 넘게 걸리는 파일(아래 SLOW)을 뺀 것 — 세션이 끝날 때 Stop 훅이 돌린다 (.claude/hooks/quick-check.sh).
//   --browser: 실제 브라우저(Playwright Chromium)를 띄우는 파일만. Playwright 가 없으면 그 시험들은 스스로 건너뛴다.
//   --all: 둘 다.  --list: 돌리지 않고 파일 이름만.
// 새 시험 파일(tests/*.test.cjs)은 저절로 기본 묶음에 들어간다. 브라우저를 쓰면(아래 BROWSER) 저절로 브라우저 묶음으로 간다.
// 바깥 사이트(LG.com 등)를 실제로 불러야 하는 시험은 EXTERNAL 에 이름을 적는다 — 어느 묶음에도 넣지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DIR = path.join(__dirname, '..', 'tests');
const BROWSER = /require\(['"]playwright['"]\)|require\(['"]puppeteer['"]\)|fixtures\/role-ui/;
const EXTERNAL = [];   // 예: 'lg-live.test.cjs'

// 하나에 10초 넘게 걸리는 파일 (2026-12-28 측정)
const SLOW = ['lg-rate', 'bulk-eta', 'bulk-missing', 'image-fetch-rule', 'lg-proxy', 'bulk-group', 'archive-backfill-auto', 'auth'].map((n) => n + '.test.cjs');

function pick(mode) {
  const all = fs.readdirSync(DIR).filter((f) => f.endsWith('.test.cjs') && !EXTERNAL.includes(f)).sort();
  const browser = new Set(all.filter((f) => BROWSER.test(fs.readFileSync(path.join(DIR, f), 'utf8'))));
  if (mode === 'all') return all;
  return all.filter((f) => (mode === 'browser') === browser.has(f) && !(mode === 'quick' && SLOW.includes(f)));
}
module.exports = { pick, EXTERNAL };

if (require.main === module) {
  const args = process.argv.slice(2);
  const mode = args.includes('--all') ? 'all' : args.includes('--browser') ? 'browser' : args.includes('--quick') ? 'quick' : 'unit';
  const files = pick(mode);
  if (args.includes('--list')) { console.log(files.join('\n')); process.exit(0); }
  if (!files.length) { console.error('no test files'); process.exit(1); }
  console.log(`[tests] ${mode}: ${files.length} files`);
  const r = spawnSync(process.execPath, ['--test', ...files.map((f) => path.join('tests', f))], { cwd: path.join(__dirname, '..'), stdio: 'inherit' });
  process.exit(r.status == null ? 1 : r.status);
}
