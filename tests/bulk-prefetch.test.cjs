// 슬라이스 차례를 기다리는 동안 PDP 의 lg.com 이미지를 사본으로 미리 받는다 (lg.com 주소만, 같은 주소는 한 번)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ic = require('../image-cache');
const jobs = require('../bulk-jobs');

test('the PDP\'s lg.com images are fetched into the copy before the slice is drawn', (t) => {
  const asked = [];
  t.mock.method(ic, 'get', async (u) => { asked.push(u); return {}; });
  const html = `<img src="https://www.lg.com/content/dam/a.jpg"><img data-src="https://www.lg.com/content/dam/b.png?x=1&amp;y=2">
    <img src="https://www.lg.com/content/dam/a.jpg"><img src="https://example.test/c.jpg"><img src="/media/slices/x.jpg">`;
  assert.equal(jobs._prefetchImages(html).size, 2);
  assert.deepEqual(asked.sort(), ['https://www.lg.com/content/dam/a.jpg', 'https://www.lg.com/content/dam/b.png?x=1&y=2']);
});
