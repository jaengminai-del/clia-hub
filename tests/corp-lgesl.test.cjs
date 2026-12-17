// 싱가포르 법인 코드 LGESG → LGESL (2026-12-17) — 합성 계정 · 임시 폴더만
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.ACCOUNTS = 'on';
process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-auth-sg-'));
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$)/.test(k)) delete process.env[k];
const roles = require('../auth/roles');
const ROOT = path.join(__dirname, '..');

test('Singapore code is LGESL; display name is LG Electronics Singapore (LGESL); country key stays sg', () => {
  assert.equal(roles.CORP_CODE.sg, 'LGESL');
  assert.equal(roles.CORP_LABEL.sg, 'LG Electronics Singapore (LGESL)');
  assert.ok(roles.CORPS.includes('sg'));
  for (const f of ['shared/clia-account.js', 'admin/accounts/index.html', 'auth/index.html']) assert.match(fs.readFileSync(path.join(ROOT, f), 'utf8'), /sg:\s*'LGESL'/, f);
  assert.match(fs.readFileSync(path.join(ROOT, 'admin/products/index.html'), 'utf8'), /sg:'LG Electronics Singapore \(LGESL\)'/);
});

test('old code LGESG is read as LGESL (compat, no stored data rewritten)', () => {
  assert.equal(roles.corpText('LGESG'), 'LGESL');
  assert.equal(roles.corpText('lgesg'), 'LGESL');
  assert.equal(roles.corpText('LGETH · LGESG'), 'LGETH · LGESL');
  assert.equal(roles.corpText('LGESGX'), 'LGESGX');   // 다른 낱말 안은 그대로
  assert.equal(roles.corpText(''), '');
  assert.equal(roles.corpText(undefined), '');
});

test('LGESG is left only in the compat line and sign-up name matching', () => {
  const skip = new Set(['node_modules', '.git', 'fixtures', 'snapshots', 'out', 'media-cache']);
  const hits = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (skip.has(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(js|cjs|html|json|md|py)$/.test(e.name) && !p.endsWith('corp-lgesl.test.cjs')) {
      fs.readFileSync(p, 'utf8').split('\n').forEach((l, i) => { if (/lgesg/i.test(l)) hits.push(`${path.relative(ROOT, p)}:${i + 1}`); });
    }
  } };
  walk(ROOT);
  assert.deepEqual(hits.map((h) => h.split(':')[0]).sort(), ['auth/roles.js', 'auth/roles.js', 'auth/roles.js', 'auth/store.js'], hits.join('\n'));
});

test('stored account with old company text shows LGESL; typing LGESG / LG Electronics Singapore at sign-up picks Singapore', async () => {
  const store = require('../auth/store');
  await store.load();
  const r1 = await store.signup({ email: 'sg1@example.com', firstName: 'A', lastName: 'B', password: 'Long-enough-pass-1!', corporation: 'other', company: 'LGESG', team: 'SG OBS' });
  assert.equal(r1.error, undefined, JSON.stringify(r1));
  assert.equal(r1.account.corporation, 'sg');
  const r2 = await store.signup({ email: 'sg2@example.com', firstName: 'C', lastName: 'D', password: 'Long-enough-pass-2!', corporation: 'other', company: 'LG Electronics Singapore', team: 'SG OBS' });
  assert.equal(r2.account.corporation, 'sg');
  // 예전에 저장된 회사 이름 (옮기지 않은 값) — 화면에 내보낼 때만 새 코드로
  const stored = { id: 'u_x', email: 'x@example.com', name: 'X', corporation: 'other', company: 'Agency for LGESG', status: 'active', role: 'viewer', corps: ['sg'] };
  assert.equal(store.view(stored).company, 'Agency for LGESL');
  assert.equal(stored.company, 'Agency for LGESG');   // 저장 값은 그대로
});
