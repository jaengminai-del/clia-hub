// 과거에 되풀이된 실수 가운데 코드 모양으로 바로 알 수 있는 것 (2026-12-30). 나머지는 어느 테스트가 보는지 .claude/skills/verify-app/feature-map.md 표에.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const walk = (dir, ok) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
  const p = path.posix.join(dir, e.name);
  return e.isDirectory() ? (['node_modules', 'out', '.venv'].includes(e.name) ? [] : walk(p, ok)) : ok.test(e.name) ? [p] : [];
});
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// 저장소 폴더에서 띄우면 server.js 가 그 폴더의 .env 를 다른 환경 변수보다 먼저 쓴다 → 테스트가 운영 버킷에 붙는다 (.claude/rules/lessons.md 2026-12-28)
test('everything that starts server.js runs it in a temp folder, without any .env', () => {
  const START = /spawn(?:Sync)?\(\s*process\.execPath,\s*\[[^\]]*server\.js['"]\)?\s*\]\s*,\s*\{([\s\S]*?)\}\s*\)/g;
  const files = ['tests', 'scripts', '.claude/skills'].flatMap((d) => walk(d, /\.(c?js|mjs)$/)).filter((f) => f !== 'tests/qa-guards.test.cjs');
  const seen = [];
  for (const f of files) {
    const s = read(f);
    for (const m of s.matchAll(START)) {
      seen.push(f);
      const cwd = /\bcwd(?::\s*([^,}\s]+))?/.exec(m[1]);
      assert.ok(cwd, `${f}: give server.js a temp folder as cwd`);
      assert.doesNotMatch(cwd[1] || 'cwd', /ROOT|__dirname|process\.cwd/, `${f}: server.js must not run in the repository folder`);
      assert.match(s, /PYTHON_DOTENV_DISABLED: '1'/, `${f}: the Python crawler reads the repository .env unless PYTHON_DOTENV_DISABLED is set`);
      assert.doesNotMatch(m[1], /\.\.\.process\.env/, `${f}: name the variables to pass, do not pass them all`);
    }
  }
  assert.ok(seen.length >= 12, 'the pattern still finds the places that start the server: ' + seen.length);
});

// 링크 · 버튼에 대각선 화살표를 쓰지 않는다 (#383 에서 뺐다). clia/index.html 의 둘은 SNS 미리보기 속 공유 그림이라 남는다
test('no diagonal arrow in the screens', () => {
  const MOCK = { 'clia/index.html': 2 };
  const dirs = ['admin', 'amazon-aplus', 'archive', 'auth', 'bulk', 'clia', 'ebay-listing', 'review', 'shared', 'shopee-lazada-pdp'];
  for (const f of dirs.filter((d) => fs.existsSync(path.join(ROOT, d))).flatMap((d) => walk(d, /\.(js|html|css)$/))) {
    const n = (read(f).match(/[↗⬈🡕]|&#8599;|&#x2197;|\\u2197/giu) || []).length;
    assert.equal(n, MOCK[f] || 0, f);
  }
});

// 운영 확인(npm run verify:prod)은 읽기만 한다. GET 이라도 크롤 · 받기 기록을 시작하는 주소는 부르지 않고, 공개 저장소에 올릴 결과에서 사람 · 파일을 가린다
test('the production check only reads, and hides people and files', () => {
  const { allowed, mask } = require('../.claude/skills/verify-app/prod.cjs');
  const B = 'https://clia.example.test', job = '0123456789abcdef', ok = (m, p) => allowed(m, B + p, B);
  for (const p of ['/api/health', '/api/v1/products?country=th', '/api/v1/bulk/jobs?country=th&channel=shopee', `/api/v1/review-events?job=${job}`, '/bulk/?lang=en&corp=th', '/clia/clia-auth.js']) assert.ok(ok('GET', p), p);
  for (const p of [`/api/v1/bulk/jobs/${job}`, `/api/v1/bulk/jobs/${job}/fix`, `/api/v1/bulk/jobs/${job}/file`, `/api/v1/bulk/jobs/${job}/file?confirm=1`, `/api/v1/archive/list?market=shopee&country=th&batch=${job}`,
    `/bulk/?job=${job}`, '/bulk/s/token', '/bulk/f/token', '/api/v1/share/token/file', '/api/v1/img-thumb?url=x', '/api/proxy-image?url=x', '/api/v1/lg-fetch?url=x', '/api/v1/fullshot?url=x', `/media/slices-t/${'a'.repeat(20)}/slice-01.jpg`, '/admin/', '/api/v1/accounts']) assert.ok(!ok('GET', p), p);
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']) assert.ok(!ok(m, '/api/v1/products'), m);
  assert.ok(!allowed('GET', 'https://www.lg.com/th/', B), 'another site');
  assert.deepEqual(mask({ jobs: [{ id: 1, by: 'A Person', file: 'x.xlsx', files: { shopee: 'y.xlsx' }, state: 'review', n: 3 }] }), { jobs: [{ id: 1, by: '(hidden)', file: '(hidden)', files: { shopee: '(hidden)' }, state: 'review', n: 3 }] });
});
