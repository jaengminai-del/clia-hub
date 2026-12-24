// 벌크 업로드 가이드 (/guide/bulk/): 허브 왼쪽 아래 메뉴는 태국 법인만, 두 언어의 영상 · PDF · 슬라이드 파일이 모두 있다
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('hub: the item is hidden by default and shown for Thailand only', () => {
  const h = read('clia/index.html');
  assert.match(h, /id="railBulkGuide" onclick="openBulkGuide\(\)" style="display:none"/);
  assert.match(h, /getElementById\('railBulkGuide'\);r\.style\.display=CORP==='th'\?'':'none'/);
  assert.equal((h.match(/'rail\.bulkGuide':/g) || []).length, (h.match(/'rail\.guide':/g) || []).length);
});

test('guide page: every linked file exists, 28 slides in each language', () => {
  const h = read('guide/bulk/index.html');
  const files = [...h.matchAll(/(?:src|poster|href)="([^"#/][^"]*)"/g)].map((m) => m[1]);
  for (const f of files) assert.ok(fs.statSync(path.join(root, 'guide/bulk', f)).size > 0, f);
  for (const l of ['en', 'th']) assert.equal(files.filter((f) => f.startsWith(`s/${l}-`)).length, 28);
  for (const l of ['EN', 'TH']) for (const x of ['pdf', 'mp4']) assert.match(h, new RegExp(`href="CLIA_Bulk_Excel_Review_Guide_${l}\\.${x}" download`));
});

test('guide page needs a signed-in account', () => {
  assert.equal(require('../auth/roles').pageCap('/guide/bulk/'), 'user');
});
