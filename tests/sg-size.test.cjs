// Shopee SG size check (sg-draft.js diff) — the full sg-draft tests live on main
const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../sg-draft');
test('size check: the closest lg.com size is shown, and a washer depth with the door is not a difference (2026-12-23)', () => {
  const tv = new Map([['TV Dimensions without Stand (WxHxD, mm)', '623 x 364 x 28.5'], ['TV Dimensions with Stand (WxHxD, mm)', '623 x 1265 x 398']]);
  const line = 'Dimensions (W x H x D): 623 x 1277 x 398 mm', [x] = D.diff(line, tv);
  assert.equal(x.lg, '623 x 1265 x 398');
  assert.deepEqual(x.fix, [[line.indexOf('1277'), 4, '1265']]);
  assert.equal(D.diff('Dimensions with Stand (W x H x D):\n\u25cf 623 x 370 x 30', tv)[0].lg, '623 x 1265 x 398', 'the listing says with stand');
  assert.equal(D.diff('W/O Stand: 623 x 1277 x 398', tv)[0].lg, '623 x 364 x 28.5');
  const washer = new Map([['Product Dimensions (WxHxD mm)', '600 x 850 x 475'], ["Product Depth from back cover to door (D' mm)", '535'], ["Product Depth with door open 90\u02da (D' mm)", '1015']]);
  const size = (d) => `\u25cf Product Dimension: 600mm (W) x 850mm (H) x ${d}mm (D)`;
  assert.deepEqual(D.diff(size(535), washer), []); assert.deepEqual(D.diff(size(475), washer), []);
  assert.equal(D.diff(size(1015), washer).length, 1); assert.equal(D.diff(size(560), washer)[0].lg, '600 x 850 x 535');
});
