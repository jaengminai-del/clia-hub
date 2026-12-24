/*
 * crawl-shot.js — 크롤 단계 캡처를 다시 찍어야 하나 (2026-12-22)
 *
 * 크롤이 끝날 때마다 lg.com 전체 화면을 새로 찍었다 (force) — 같은 제품을 다시 크롤해도, 페이지가 그대로여도. 크롤 + 캡처의 lg.com 요청 중
 * 절반 넘게가 캡처다. 캡처를 그냥 다시 쓰면 안 된다: 검토는 크롤 내용과 캡처를 나란히 비교하고, 「lg.com 화면에 기능 섹션 없음」 판단
 * (lg-visibility.js)도 캡처의 이미지 위치로 한다. 그래서 아래가 모두 맞을 때만 있는 캡처를 그대로 둔다. 하나라도 모르면 다시 찍는다:
 *   · 있는 캡처를 찍을 때의 크롤 내용과 지금 크롤 내용이 같다 (mark)
 *   · 직접 찍은 캡처다 (Firecrawl 캡처는 이미지 위치가 없다) · 위치 기록이 그 캡처의 것이다 (파일 크기)
 *   · KEEP_DAYS 안에 찍었다 (가격 · 행사 띠처럼 크롤이 읽지 않는 것도 바뀐다)
 *   · 그 캡처로 보면 기능 섹션이 lg.com 화면에 있다 — 「없음」이면 lg.com 이 고쳤는지 새로 찍어 봐야 한다 (숨김이 풀릴 수 있게)
 * 사람이 누르는 「다시 캡처」는 mark 를 보내지 않으니 늘 새로 찍는다. CRAWL_CAPTURE_KEEP_DAYS=0 이면 예전처럼 크롤마다
 */
const crypto = require('crypto');
const vis = require('./lg-visibility');

const keepDays = () => { const n = parseFloat(process.env.CRAWL_CAPTURE_KEEP_DAYS); return Number.isFinite(n) && n >= 0 ? n : 7; };

/** 크롤 내용의 지문. 크롤이 끝난 직후의 mirror 로 (기능 섹션을 숨기거나 동영상 장면을 넣기 전) — 늘 같은 때라야 비교가 맞다.
 *  부분마다 따로 (PARTS 순서) — 다르면 무엇이 바뀌었는지 로그에 나온다.
 *  source_keys 는 뺀다: 컴포넌트 HTML 전체의 해시라 (component_parser.py) lg.com 이 그릴 때마다 붙이는 id 만 달라도 바뀐다. 글 · 이미지 · 순서는 그대로 비교한다 */
const PARTS = ['title', 'text', 'pictures', 'gallery'];
const VER = 'v2';
function markOf(mirror) {
  if (!mirror || !Array.isArray(mirror.sections) || !mirror.sections.length) return '';
  const h = (v) => crypto.createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 16);
  const text = mirror.sections.map((s) => { const { source_keys, media, ...rest } = s || {}; return rest; });
  return [VER, h(mirror.product_title || ''), h(text), h(mirror.sections.map((s) => (s && s.media) || [])), h(mirror._gallery || [])].join(':');
}
/** 두 지문에서 다른 부분의 이름. 예전 모양의 지문이면 null (비교할 수 없음) */
function changedParts(a, b) {
  const x = String(a).split(':'), y = String(b).split(':');
  if ([x, y].some((m) => m[0] !== VER || m.length !== PARTS.length + 1)) return null;
  return PARTS.filter((_, i) => x[i + 1] !== y[i + 1]);
}

/** 있는 캡처를 그대로 둘까 → { keep, why }. meta = 캡처 기록, boxes = 이미지 위치 기록, bytes = 캡처 파일 크기, h = 캡처 높이 px */
function decide({ mark, meta, boxes, bytes, h, mirror, now = Date.now() }) {
  const no = (why) => ({ keep: false, why });
  const days = keepDays();
  if (!days) return no('off');
  if (!mark || !meta || !meta.mark) return no('no record');
  const diff = changedParts(meta.mark, mark);
  if (!diff) return no('no record');
  if (diff.length) return no(`page changed: ${diff.join(', ')}`);
  if (meta.via !== 'direct') return no('not a direct capture');
  if (!(now - meta.at < days * 24 * 3600 * 1000)) return no('old');
  if (!boxes || !Array.isArray(boxes.items) || !bytes || boxes.jpg_bytes !== bytes) return no('no matching positions');
  if (h && !(boxes.v >= 3) && boxes.doc_h * (boxes.scale || 0.5) > h * 1.02) return no('capture cut short');   // 아래가 빈 채로 끊긴 예전 캡처 (2026-12-24, fullshot.py _stitch_steps)
  if (!('never' in boxes)) return no('no visibility record');   // 화면에 안 보이는 것의 기록 전 캡처 (2026-12-23, bulk-visible.js) — 한 번 새로
  const c = vis.check(mirror, boxes);
  if (c && c.hide) return no('feature sections were not on lg.com');
  return { keep: true, why: 'same page' };
}

module.exports = { markOf, decide };
