/**
 * lg-visibility.js — lg.com 화면에 기능 섹션이 없는 제품 (2026-11-25 사용자 결정)
 *
 * 예전 형식 lg.com PDP 는 기능 섹션이 HTML 컴포넌트가 아니라 페이지 안 데이터(AEM · Next.js)에만 있고, 보통은 브라우저가 그 데이터로
 * 화면에 그린다 (크롤러 aem_model.py — 그 데이터를 읽어 CLIA 내용을 만든다). 그런데 TH 243개 제품은 데이터만 있고 lg.com 이 화면에
 * 그리지 않는다 → 고객은 lg.com 에서 기능 섹션을 볼 수 없는데 CLIA 만 상세 내용을 만들었다.
 *
 * 판단: 페이지 데이터(AEM:)에서 온 섹션의 이미지가 lg.com 캡처(이미지 위치 기록)에 거의(10% 미만) 보이지 않으면 「lg.com 에 없음」.
 * 처리: 그 섹션들을 mirror.json 의 _lg_hidden 으로 옮긴다 (지우지 않음 — restore 로 되돌릴 수 있음). 스펙 등 lg.com 이 보여 주는 것은 그대로.
 *       빌더 · 벌크 엑셀 · 검토 화면은 mirror.json 을 읽으므로 모두 lg.com 처럼 스펙만.
 */
const fs = require('fs');
const path = require('path');

const MIN_MEDIA = 3;          // 이보다 이미지가 적으면 판단하지 않는다
const VISIBLE_MAX = 0.1;      // 보이는 비율이 이보다 낮으면 「lg.com 에 없음」

// 이미지 이름 비교 — PC · 모바일 짝 규칙 한 곳 (shared/media-pair.js, 2026-12-14: 예전엔 이름 끝 -d/-m 만 떼서 AIDD-Dv2/Mv2 를 다른 그림으로 봤다)
const { stem } = require('./shared/media-pair');
const isAem = (s) => String((s && s.component_id) || '').startsWith('AEM:');
const mediaOf = (s) => (s.media || []).map((m) => stem(m.pc_url || m.unified_url || m.mobile_url)).filter(Boolean);

function visibleStems(boxes) {
  const out = new Set();
  for (const b of (boxes && boxes.items) || []) {
    if (!b.vis) continue;
    for (const u of String(b.srcs || '').match(/[^\s,]+?\.(?:jpe?g|png|webp|gif|avif|mp4|webm)/gi) || []) out.add(stem(u));
  }
  return out;
}

/** → null (판단할 것 없음) | { aem, media, visible, hide } */
function check(mirror, boxes) {
  const aem = ((mirror && mirror.sections) || []).filter(isAem);
  const media = [...new Set(aem.flatMap(mediaOf))];
  if (!aem.length || media.length < MIN_MEDIA || !boxes || !Array.isArray(boxes.items)) return null;
  const vis = visibleStems(boxes);
  const visible = media.filter((m) => vis.has(m)).length;
  return { aem: aem.length, media: media.length, visible, hide: visible / media.length < VISIBLE_MAX };
}

/** 판단해서 숨긴다 → 숨겼으면 결과, 아니면 null. dir = crawler-py/out/<slug> */
function applyTo(dir, boxes) {
  const fp = path.join(dir, 'mirror.json');
  let m;
  try { m = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (_) { return null; }
  if (m._lg_hidden) return null;
  const c = check(m, boxes);
  if (!c || !c.hide) return null;
  const hidden = m.sections.filter(isAem);
  m.sections = m.sections.filter((s) => !isAem(s));
  m._lg_hidden = { at: Date.now(), reason: 'lg.com 화면에 기능 섹션이 없음 (페이지 데이터에만 있음) — lg.com 처럼 스펙만', visible: `${c.visible}/${c.media}`, sections: hidden };
  fs.writeFileSync(fp, JSON.stringify(m, null, 2));
  return { ...c, kept: m.sections.length };
}

/** 되돌리기 (lg.com 이 페이지를 고쳤거나 그래도 쓰기로 했을 때) */
function restore(dir) {
  const fp = path.join(dir, 'mirror.json');
  let m;
  try { m = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (_) { return false; }
  if (!m._lg_hidden) return false;
  fs.writeFileSync(fp, JSON.stringify(unhide(m), null, 2));
  return true;
}

/** 숨긴 섹션을 넣은 mirror (파일은 그대로) */
function unhide(m) {
  if (!m || !m._lg_hidden) return m;
  const { _lg_hidden: h, ...rest } = m;
  // order 는 숫자이거나 '1 - disclaimer' · 'disclaimer-1' — 정렬하지 않고 두 목록의 순서를 지킨 채 번호로 끼운다 (ebay_builder.py with_hidden 과 같게)
  const no = (s) => +((String(s.order ?? '').match(/\d+/) || [0])[0]), a = [...(h.sections || [])], b = [...(m.sections || [])], out = [];
  while (a.length || b.length) out.push(!b.length || (a.length && no(a[0]) <= no(b[0])) ? a.shift() : b.shift());
  return { ...rest, sections: out };
}

const DRAWN_MIN = 0.3;        // 기능 섹션 그림이 이만큼 그려져 있으면 그 PDP 는 기능 섹션이 있는 PDP (운영 2026-12-29: 있는 것 71~100%, 스펙만 0%)
const nameOf = (u) => { let x = String(u || '').split(/[?#]/)[0]; try { x = decodeURIComponent(x); } catch (_) {} return x.split('/').pop().toLowerCase(); };
const namesOf = (s) => (s.media || []).map((m) => [m.pc_url, m.mobile_url, m.unified_url].map(nameOf).filter(Boolean)).filter((x) => x.length);
/** 이미 그린 PDP(html)에 기능 섹션(AEM: — 지금 숨겨져 있어도, 아직 아니어도)이 들어 있는가. 다른 섹션에도 쓰는 그림은 근거가 아니다 */
function drawnIn(m, html) {
  const secs = [...((m && m.sections) || []), ...((m && m._lg_hidden && m._lg_hidden.sections) || [])];
  const other = new Set(secs.filter((s) => !isAem(s)).flatMap(namesOf).flat());
  const media = secs.filter(isAem).flatMap(namesOf).filter((ns) => !ns.some((n) => other.has(n)));
  if (!html) return false;
  if (!media.length) {   // 그림으로 가릴 수 없으면 제목으로
    const flat = (t) => String(t || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim(), page = flat(html);
    const heads = secs.filter(isAem).map((s) => flat((String(s.text || '').match(/^#+\s*(.+)$/m) || [])[1])).filter(Boolean);
    return heads.length > 0 && heads.filter((t) => page.includes(t)).length / heads.length >= DRAWN_MIN;
  }
  // 주소는 그대로이거나 사본 주소(img-cache?url=…) 안에 한 번 더 인코딩돼 있다
  let h = String(html).replace(/&amp;/g, '&');
  for (let i = 0; i < 2; i++) h += '\n' + h.replace(/(?:%[0-9a-f]{2})+/gi, (x) => { try { return decodeURIComponent(x); } catch (_) { return x; } });
  h = h.toLowerCase();
  return media.filter((ns) => ns.some((n) => h.includes('/' + n))).length / media.length >= DRAWN_MIN;
}
module.exports = { check, applyTo, restore, unhide, drawnIn, stem };
