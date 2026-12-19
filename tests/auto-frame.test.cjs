// 크롤 직후 동영상 자동 장면 (video-frames.js autoFrame) — 빌더가 이 단계를 기다린다 (2026-12-19).
// 운영 SG OLED83C6PSA: 섹션 17개를 하나씩, lg.com 요청은 보통 줄(캡처가 늘 채움) → 364~637초. 이제 섹션 몇 개를 함께 · 사람이 연 크롤이면 높은 줄.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { EventEmitter, once } = require('node:events');
const { PassThrough } = require('node:stream');
const lr = require('../lg-rate');
const vf = require('../video-frames');

test('autoFrame checks several sections at once and takes the high lane when a person waits', async (t) => {
  const tag = `t${process.pid}${Date.now()}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-frame-'));
  const sections = Array.from({ length: 8 }, (_, i) => ({ order: i + 1, media: [
    { type: 'video', pc_url: `https://www.lg.com/content/dam/${tag}/v${i}.mp4` },
    { type: 'image', pc_url: `https://www.lg.com/content/dam/${tag}/p${i}.jpg` }] }));
  fs.writeFileSync(path.join(dir, 'mirror.json'), JSON.stringify({ _gen: 2, sections }));
  const lanes = [];
  t.mock.method(lr, 'acquire', async (o = {}) => { lanes.push(!!o.high); return () => {}; });
  let now = 0, max = 0;
  t.mock.method(https, 'get', (url, opts, cb) => {   // 그림 하나 = 50ms (lg.com 에 가지 않는다)
    const req = new EventEmitter(); req.destroy = () => {};
    now++; max = Math.max(max, now);
    setTimeout(() => {
      const res = new PassThrough(); res.statusCode = 200; res.headers = {};
      cb(res); res.end(Buffer.from('not an image')); now--;
    }, 50);
    return req;
  });
  const old = process.env.PUBLIC_BASE_URL; process.env.PUBLIC_BASE_URL = 'http://localhost';
  t.after(() => {
    if (old === undefined) delete process.env.PUBLIC_BASE_URL; else process.env.PUBLIC_BASE_URL = old;
    fs.rmSync(dir, { recursive: true, force: true });
    const posters = path.join(__dirname, '..', 'media-cache', 'posters');
    for (const f of fs.existsSync(posters) ? fs.readdirSync(posters) : []) if (f.includes('.jpg') && fs.statSync(path.join(posters, f)).size === 12) fs.rmSync(path.join(posters, f), { force: true });
  });
  await vf.autoFrame(dir, { high: true });   // 가짜 그림이라 장면은 못 고른다 — 요청 모양만 본다
  assert.equal(lanes.length, 8);
  assert.ok(lanes.every(Boolean), 'person-waited crawl → high lane');
  assert.ok(max >= 2 && max <= 8, `sections at once: ${max}`);
  lanes.length = 0;
  for (const s of sections) s.media[1].pc_url += '?2';   // 새 그림 주소 (받아 둔 것 말고)
  fs.writeFileSync(path.join(dir, 'mirror.json'), JSON.stringify({ _gen: 2, sections }));
  await vf.autoFrame(dir, {});
  assert.ok(lanes.length && lanes.every((h) => !h), 'background → normal lane');
});
