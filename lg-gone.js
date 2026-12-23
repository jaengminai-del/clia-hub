/**
 * lg.com 에서 사라진 제품 (2026-12-19 장혁님 「사라진 제품이면 계속 시도하지 말고 사라진 제품이라고 안내 남기고 리스트에 없애자」).
 *
 * 제품 폴더(crawler-py/out/<slug>/)의 lg_gone.json = { at, src, why, final? } — 버킷에도 올린다 (재배포해도 남는다).
 *   src 'crawl'   다시 크롤이 lg.com 404 · 410 을 받음 (lg-fetch 로그 「lg 404」 · lg.com errors/404 로 넘어감)
 *   src 'capture' lg.com 캡처가 제품 페이지 없음으로 판정 (server.js fullshot gone — 홈 등으로 넘어감)
 * 표시가 있으면: 허브 · 검토 목록에서 빠지고(안내로 따로 보인다), 미리 준비 · 미리 크롤 · 벌크 자동 다시 크롤이 손대지 않는다.
 * 사람이 허브에서 누른 「다시 크롤」은 그대로 lg.com 을 본다 — 크롤이 되면(또는 캡처가 제품 페이지를 찍으면) 표시를 지운다.
 * 지난 크롤 결과는 지우지 않는다 (되돌릴 수 있게).
 */
const fs = require('fs');
const path = require('path');

const FILE = 'lg_gone.json';
const OUT_DIR = () => require('./crawler-routes').OUT_DIR;
const fileOf = (slug) => path.join(OUT_DIR(), path.basename(String(slug || '')), FILE);

// 크롤 실패 내용이 「lg.com 에 그 페이지가 없음」인가 — 404 · 410 만 (403 차단 · 시간 초과 · 빈 응답은 아님)
const GONE_RE = /\blg 4(04|10)\b|errors\/404|\b(404|410) (not found|gone)\b|status[ =:]+4(04|10)\b/i;
const goneDetail = (detail) => GONE_RE.test(String(detail || ''));

function read(slug) {
  try {
    const m = JSON.parse(fs.readFileSync(fileOf(slug), 'utf8'));
    return m && m.at ? m : null;
  } catch (_) { return null; }
}

/** 표시를 남긴다 — 크롤 결과(mirror.json)가 있는 제품만 (처음 크롤이 404 면 목록에 원래 없다). 반환: 새로 남겼나 */
function mark(slug, { src = 'crawl', why = '', final = '' } = {}) {
  const fp = fileOf(slug);
  if (!fs.existsSync(path.join(path.dirname(fp), 'mirror.json'))) return false;
  const was = read(slug);
  const m = { at: Date.now(), src, why: String(why || '').slice(0, 300), ...(final ? { final } : {}) };
  fs.writeFileSync(fp, JSON.stringify(m));
  if (!was) console.warn(`[lg-gone] lg.com 에서 사라진 제품 — 목록에서 빼고 자동으로 다시 시도하지 않음: ${path.basename(path.dirname(fp))} (${src}${why ? ' · ' + String(why).slice(0, 120) : ''})`);
  try { require('./bulk-catalog').invalidate(); } catch (_) {}
  try { require('./drain').track(require('./crawl-store').pushPaths([fp]).catch(() => 0)); } catch (_) {}
  return !was;
}

/** 표시를 지운다 (크롤 성공 · 캡처가 제품 페이지를 찍음). onlySrc 를 주면 그 판정만 */
function clear(slug, onlySrc = '') {
  const was = read(slug);
  if (!was || (onlySrc && was.src !== onlySrc)) return false;
  const fp = fileOf(slug);
  try { fs.unlinkSync(fp); } catch (_) {}
  console.log(`[lg-gone] lg.com 에 다시 있음 — 목록에 되돌림: ${path.basename(path.dirname(fp))}`);
  try { require('./bulk-catalog').invalidate(); } catch (_) {}
  try { require('./drain').track(require('./crawl-store').removePaths([fp]).catch(() => 0)); } catch (_) {}
  return true;
}

module.exports = { FILE, read, mark, clear, goneDetail };
