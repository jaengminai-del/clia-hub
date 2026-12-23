/**
 * production/kinds.js — 문제 code 등록부 (1단계 1a, 2026-12-08 · docs/one-producer-design.md 2.1)
 *
 * 문제 code → 태그. 원칙(2026-12-07 장혁): 제작자 · 승인자에게 보이는 문제는 'PDP 내용에 실제로 문제가 있다'일 때만.
 *   content  내용 문제 — 사람이 볼 일
 *   system   서버 · 순서 · 자원 · 캐시 · 외부(lg.com 차단) — 사람이 볼 일이 아님
 *   info     문제 아님, 안내만 (채널 한도로 뒤를 자동으로 뺌 등)
 * 등록부에 없는 code 는 system (내용 문제로 보이지 않게). 같은 code 라도 행에 sys 가 붙어 있으면 system.
 * 문구(5개 언어)는 아직 화면 쪽 그대로 — 1a 는 태그만 (화면 변화 없음).
 */
const KINDS = {
  // 준비 실패 — #178 fail-kind.js 와 같은 code (#178 머지 뒤 그 파일을 이 등록부로 합친다)
  empty: 'content',          // lg.com 에 PDP 내용이 없음
  not_product: 'content',    // lg.com 제품 페이지가 아님
  too_long: 'content',       // 엑셀 한 칸 한도를 넘음
  busy: 'system', build: 'system', no_crawl: 'system', crawl: 'system', timeout: 'system', net: 'system', interrupted: 'system', other: 'system',
  // AI 체크 (bulk-jobs.js aiChecks 의 k)
  img: 'content',            // lg.com 원본에 있는 이미지가 PDP 에 빠짐 (서버가 못 받은 것은 sys → system)
  txt: 'content',            // lg.com 원본 문구가 PDP 에 빠짐
  spec: 'content',           // 스펙 표 누락 (비교 기준이 없어 비교 못 함은 sys → system)
  sum: 'content',            // 요약 규칙 미충족 (요약을 못 만든 것은 sys → system)
  sumv: 'content',           // 요약글의 숫자가 lg.com 에 없음 (2026-12-23)
  hid: 'content',            // lg.com 화면에 안 보이는 글이 PDP 에 들어감
  old: 'system',             // lg.com 내용이 오래됨 (다시 크롤 안 됨)
  label: 'content',          // TikTok 인증 라벨 없음 (#176)
  preview: 'system',         // 엑셀 PDP 를 다시 준비해야 함 (캐시 · 엑셀 불일치)
  fetch: 'system',           // 서버가 lg.com 이미지를 받지 못함
  fail: 'system', redo: 'system',   // 준비 · 다시 준비 실패 — code 를 모를 때 (아는 경우는 위 준비 실패 code)
  n12: 'info', n30: 'info',  // Shopee 12장 · TikTok 30장 한도로 뒤를 자동으로 뺌
  // 'crawl has no page sections' (server.js /api/ebay-generate → no_crawl) 를 기록에서만 나눈다 (1b, 2026-12-08) — noSections()
  lg_no_features: 'content', // lg.com 화면에 기능 섹션이 없음 (갤러리 · 스펙 · 리뷰만) — 캡처로 확인 (mirror._lg_hidden visible 0/N)
  old_crawl: 'system',       // 2026-11-25(#81) 전 크롤 형식 (mirror._aem_stats 없음) — 다시 크롤하면 새 형식으로 판정된다
  no_sections: 'system',     // 그 밖 — 원인 모름
  shot: 'system',            // lg.com 캡처 실패 (막힘 · 시간 초과)
  sum_failed: 'system',      // 요약을 만들지 못함 (서버)
};
const TAGS = ['content', 'system', 'info'];
// AI 체크 k → 기록의 단계 (production/record.js STEPS)
const STEP_OF = { fetch: 'img', preview: 'cell', n12: 'cell', n30: 'cell', label: 'cell' };

/** code 의 태그. sys 가 참이면 언제나 system, 모르는 code 도 system */
function tagOf(code, sys) {
  if (sys === true) return 'system';
  return KINDS[String(code || '')] || 'system';
}
/** 크롤은 있는데 페이지 섹션이 없음 → 어느 쪽인지와 근거 (mirror.json 만 읽는다).
 *  운영 12-08 시작 로그의 5개 제품을 읽기로만 확인한 결과가 기준이다:
 *    - 섹션을 모두 숨긴 제품(캡처에서 기능 섹션 0개 보임): lg.com 화면도 갤러리 · 스펙 · 리뷰만 → 다시 크롤해도 같다 → 내용
 *    - 11-25 전 형식 크롤: 다시 크롤해야 안다 (확인한 3개는 지금 lg.com 이 404 — 다시 크롤하면 '제품 페이지 아님'으로 바뀜) → 그때까지 시스템
 *  꼬리표를 정할 근거가 없으면 시스템 (원칙). */
function noSections(mirror) {
  const m = mirror || {}, secs = m.sections || [], hid = m._lg_hidden || null;
  if (secs.some((x) => x && x.component_id)) return null;
  if (hid && /^0\//.test(String(hid.visible || '')) && !secs.length) return { code: 'lg_no_features', why: `lg.com capture: ${hid.visible} feature sections visible` };
  if (!m._aem_stats) return { code: 'old_crawl', why: 'crawl format before 2026-11-25 (no _aem_stats) — recrawl decides' };
  return { code: 'no_sections', why: '' };
}
const NO_SECTIONS = /crawl has no page sections/i;

/** 작업 기록의 AI 체크 행(it.ai) → 기록의 problems — 통과한 것 · 안내만인 것은 뺀다 */
function fromAi(ai) {
  return (ai || []).filter((x) => x && x.k && !x.ok && tagOf(x.k, x.sys) !== 'info')
    .map((x) => ({ code: x.k, sys: !!x.sys, step: STEP_OF[x.k] || 'checks' }));
}

module.exports = { KINDS, TAGS, tagOf, fromAi, noSections, NO_SECTIONS };
