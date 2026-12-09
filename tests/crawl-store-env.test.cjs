// 버킷 설정 고르기 — CLIA 버킷 이름이 비면 AWS 기본 이름(AWS_* · S3_BUCKET)으로 넘어가지 않는다 (12-09)
// 로컬 · 클라우드 세션에 다른 프로젝트의 AWS 키가 있으면 그 버킷에 테스트 데이터를 썼다.
// 각 경우를 깨끗한 환경의 자식 프로세스로 돌린다 — 이 프로세스의 환경 · 모듈 캐시와 섞이지 않게.
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const STORE = path.join(__dirname, '..', 'crawl-store.js');
const KEEP = ['PATH', 'HOME'];
const bucketOf = (vars) => {
  const env = {};
  for (const k of KEEP) if (process.env[k]) env[k] = process.env[k];
  Object.assign(env, vars);
  return execFileSync(process.execPath, ['-e', `process.stdout.write(require(${JSON.stringify(STORE)}).bucketName())`],
    { env, encoding: 'utf8' });
};
const AWS = { AWS_ACCESS_KEY_ID: 'k', AWS_SECRET_ACCESS_KEY: 's', AWS_REGION: 'ap-northeast-2', S3_BUCKET: 'other-project' };
const CLIA = { BUCKET: 'clia-data', ACCESS_KEY_ID: 'k', SECRET_ACCESS_KEY: 's', ENDPOINT: 'https://example.invalid' };

test('AWS 기본 이름만 있으면 버킷을 쓰지 않는다', () => {
  assert.strictEqual(bucketOf(AWS), '');
  assert.strictEqual(bucketOf({ ...AWS, AWS_S3_BUCKET_NAME: 'other' }), '');
});

test('Railway 자리표시(${{…}})는 빈 값', () => {
  assert.strictEqual(bucketOf({ BUCKET: '${{clia-data.BUCKET}}', ACCESS_KEY_ID: '${{clia-data.ACCESS_KEY_ID}}', SECRET_ACCESS_KEY: '${{clia-data.SECRET_ACCESS_KEY}}', ...AWS }), '');
});

test('CLIA 버킷 이름은 그대로 쓴다', () => {
  assert.strictEqual(bucketOf(CLIA), 'clia-data');
  assert.strictEqual(bucketOf({ ...CLIA, ...AWS }), 'clia-data');
  assert.strictEqual(bucketOf({ CLIA_BUCKET: 'mine', AWS_ACCESS_KEY_ID: 'k', AWS_SECRET_ACCESS_KEY: 's' }), 'mine');
});

test('AWS 기본 이름은 Railway 위에서나 직접 켰을 때만', () => {
  assert.strictEqual(bucketOf({ ...AWS, RAILWAY_ENVIRONMENT_ID: 'e' }), 'other-project');
  assert.strictEqual(bucketOf({ ...AWS, CLIA_STORE_AWS: '1' }), 'other-project');
});

test('테스트 실행(node --test) 안에서는 버킷을 아예 쓰지 않는다', () => {
  assert.strictEqual(bucketOf({ ...CLIA, NODE_TEST_CONTEXT: 'child-v8' }), '');
  assert.strictEqual(bucketOf({ ...AWS, RAILWAY_ENVIRONMENT_ID: 'e', NODE_TEST_CONTEXT: 'child' }), '');
  assert.strictEqual(bucketOf({ ...CLIA, NODE_TEST_CONTEXT: 'child', CLIA_TEST_BUCKET: '1' }), 'clia-data');
});
