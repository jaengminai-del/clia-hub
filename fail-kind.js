/**
 * fail-kind.js — 준비 실패를 '내용 문제'와 '시스템 문제'로 나눈다 (2026-12-07, 장혁 원칙)
 *
 * 제작자 · 승인자에게 보이는 문제 표시는 '이 PDP 내용에 실제로 문제가 있다'일 때만.
 * 서버 · 순서 · 자원 · 캐시 · 외부(lg.com 차단) 때문에 생긴 것은 내용 문제처럼 보이면 안 된다 → 시스템 문제(sys).
 * 그래서 목록은 거꾸로: 내용 문제로 확인된 것만 content, 나머지는 모두 시스템.
 *
 *   content  empty        lg.com 에 PDP 내용이 없음 (갤러리만 · 내용 영역 없음) — 안내
 *            not_product  lg.com 제품 페이지가 아님 (주소 확인)
 *            too_long     엑셀 한 칸 한도를 넘음
 *   sys      busy         서버 자원 부족 (EAGAIN · 스레드 · 크로미움 · 메모리)
 *            build        페이지 생성 실패 (ebay_builder.py — 크롤은 있음)
 *            no_crawl     크롤 결과가 없음 (크롤이 아직 · 실패)
 *            crawl        크롤 실패 (lg.com 응답 없음 · 막힘 · 멈춤)
 *            timeout      시간 초과
 *            net          서버 안 통신 실패
 *            interrupted  재시작 · 재배포로 끊김
 *            other        그 밖 (원인 모름 — 내용 문제로 보이지 않게 시스템으로 둔다)
 * 원문(오류 메시지)은 어드민 · 서버 로그에만 — 화면에는 code 만.
 */
const CONTENT = [
  ['empty', /no content on lg\.com|No PDP detail to review/i],
  ['not_product', /isn't an LG\.com product page|\bnot_product\b/i],
  ['too_long', /too long for one Excel cell/i],
];
const SYS = [
  ['busy', /EAGAIN|EMFILE|ENFILE|ENOMEM|Resource temporarily unavailable|can't start new thread|cannot allocate memory|Chromium|Failed to launch|browser has been closed|Target (page, context or browser )?(has been )?closed|server is busy|\bbusy\b|warming_up|overloaded|RESOURCE_EXHAUSTED|\b429\b/i],
  ['build', /page build failed|\bbuild_failed\b|generate returned no HTML/i],
  ['no_crawl', /no crawl cache|\bno_crawl\b|not crawled|mirror not found/i],
  ['interrupted', /Preparation interrupted|paused for redeploy|SIGKILL|SIGTERM|killed by|worker exited|exit null/i],
  ['timeout', /timed? ?out|TimeoutError|aborted due to timeout|operation was aborted/i],
  ['net', /fetch failed|ECONN|ETIMEDOUT|socket hang up|EPIPE|HTTP 5\d\d/i],
  ['crawl', /LG\.com isn't responding|crawl stopped|can't be crawled|Crawling is unavailable|Something went wrong|unreachable|declined|incomplete/i],
];
function failKind(e) {
  const code = e && typeof e === 'object' && e.code;
  if (e && typeof e === 'object' && e.empty) return { sys: false, code: 'empty' };
  if (code === 'not_product') return { sys: false, code: 'not_product' };
  const msg = String((e && (e.message || e.error)) || e || '');
  for (const [c, re] of CONTENT) if (re.test(msg)) return { sys: false, code: c };
  for (const [c, re] of SYS) if (re.test(msg)) return { sys: true, code: c };
  return { sys: true, code: 'other' };
}
const isSys = (e) => failKind(e).sys;

module.exports = { failKind, isSys };
