// 자동 검증의 린트: 이 브랜치가 새로 만든 것만 막는다. 줄이 밀린 옛 것은 막지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = (file, rule, line) => ({ file, rule, line, message: '' });

test('새로 늘어난 것만 센다', async () => {
  const { added } = await import('../scripts/factory-lint.mjs');
  assert.deepEqual(added([f('a.js', 'no-dupe-keys', 9)], [f('a.js', 'no-dupe-keys', 3)]), []);
  assert.equal(added([f('a.js', 'no-dupe-keys', 9), f('a.js', 'no-dupe-keys', 12)], [f('a.js', 'no-dupe-keys', 3)]).length, 1);
  assert.equal(added([f('b.js', 'no-dupe-keys', 1)], [f('a.js', 'no-dupe-keys', 1)]).length, 1);
});
