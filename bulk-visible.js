/**
 * bulk-visible.js — 벌크 Check 의 '누락 0개' 기준: lg.com 화면에 보이는 것 (2026-12-23)
 *
 * 크롤 검사(coverage_check.py)는 lg.com HTML 과 비교한다. HTML 에는 있지만 화면에는 안 나오는 글 · 이미지도 '빠짐'으로 센다.
 *   → 캡처할 때 적어 둔 '어떤 화면에서도 안 보이는 것'(fullshot.py _JS_NEVER — PC 1920 · 모바일 390 둘 다)만 누락에서 뺀다.
 *   탭 · 슬라이드 · 더보기를 눌러야 보이는 것은 보이는 것으로 친다. 캡처 기록이 없거나 확실하지 않으면 빼지 않는다 (누락으로 남긴다).
 * 요약글: 숫자가 lg.com 에 있는지 (엑셀에 들어가는 글 기준).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = () => process.env.FULLSHOT_DIR_TEST || path.join(__dirname, 'media-cache', 'fullshot');
const keyOf = (url) => crypto.createHash('sha1').update(String(url).trim().replace(/\/+$/, '').toLowerCase()).digest('hex').slice(0, 20);   // server.js fullshotKey 와 같은 키
const read = (fp) => { try { return JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (_) { return null; } };
/** coverage_check.py _norm 과 같은 규칙 */
const norm = (s) => String(s || '').replace(/[\u2122\u00ae\u00a9*\u200b\u00a0]/g, '').replace(/\s+/g, '').toLowerCase();
const imgKey = (u) => {
  let k = String(u || '').split('?')[0].replace(/\/jcr:content\/.*$/, '');
  k = k.slice(k.lastIndexOf('/') + 1).toLowerCase().replace(/%20/g, ' ');
  try { k = decodeURIComponent(k); } catch (_) {}
  return k.replace(/[._-]\d{2,4}x\d{2,4}/g, '');
};
// 스펙 영역의 표 제목 · 탭 이름 — 스펙은 행마다 따로 비교한다 (예전 검사 기록에 '빠진 글'로 남아 있음)
const SPEC_LABELS = new Set(['สรุป', 'สเปคทั้งหมด', 'ข้อมูลจำเพาะทั้งหมด', 'ข้อมูลจำเพาะพื้นฐาน', 'summary', 'all specs', 'all specifications'].map(norm));
const isSpecLabel = (x) => x.component_id === 'PD0008' && SPEC_LABELS.has(norm(x.text));

/** 이 제품 캡처의 기록 → { texts:Set, imgs:Set } | null.
 *  기록이 없거나, 지금 크롤보다 먼저 찍었고 크롤 글이 그때와 다르면(crawl-shot 지문) 쓰지 않는다 — 그 사이 보이게 된 글을 빼지 않게 */
function evidence(url, crawledAt, mirror) {
  if (!url) return null;
  const k = keyOf(url), b = read(path.join(DIR(), `${k}.boxes.json`));
  if (!b || !b.never || !Array.isArray(b.never.texts)) return null;
  const meta = read(path.join(DIR(), `${k}.json`)) || {};
  const part = (m) => String(m || '').split(':')[2] || '';
  const fresh = (meta.at || 0) / 1000 >= (crawledAt || 0);
  if (!fresh && !(meta.mark && part(meta.mark) === part(require('./crawl-shot').markOf(mirror)))) return null;
  return { texts: new Set(b.never.texts.map(norm)), imgs: new Set((b.never.imgs || []).map(imgKey)) };
}
const neverText = (ev, t) => !!ev && ev.texts.has(norm(t));
const neverImg = (ev, u) => !!ev && ev.imgs.has(imgKey(u));

/** 화면에 안 보이는데 우리 내용에 들어간 글 줄 (크롤 결과 섹션) */
function hiddenIn(ev, mirror) {
  if (!ev || !ev.texts.size) return [];
  const out = new Map();
  for (const s of (mirror && mirror.sections) || []) for (const l of String(s.text || '').split('\n')) {
    const t = l.replace(/^#+\s*/, '').trim(), k = norm(t);
    if (k.length >= 4 && ev.texts.has(k)) out.set(k, t);
  }
  return [...out.values()];
}

/** 방금 크롤한 제품의 캡처(뒤에서 찍는 중)를 잠깐 기다린다 — 확인할 누락이 있을 때만 부른다 */
async function settle(url, crawledAt, mirror, ms = 90 * 1000) {
  const age = Date.now() / 1000 - (crawledAt || 0);
  if (!url || !(crawledAt > 0) || age > 15 * 60) return;
  const fp = path.join(DIR(), `${keyOf(url)}.json`), end = Date.now() + ms;
  for (;;) {
    const m = read(fp);
    if ((m && m.via === 'direct' && m.at / 1000 >= crawledAt) || evidence(url, crawledAt, mirror)) return;
    if (Date.now() >= end) return;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

// ── 요약글 ──
const flat = (s) => String(s || '').normalize('NFKC').replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
const nums = (s) => (flat(s).match(/\d+(?:\.\d+)?/g) || []).map((x) => String(parseFloat(x)));
const secText = (l) => (l || []).map((s) => [s.text, s.group_heading, ...(s.specs || []).flatMap((r) => [r.label, r.value, r.group]),
  ...Object.values(s.compare || {}).map((c) => c && c.label)].join(' ')).join(' ');
/** 요약글에서 lg.com 에 없는 숫자가 든 줄. dir = 크롤 폴더 (비교할 원문이 없으면 []) */
function summaryIssues(text, dir, mirror, extra = '') {
  if (!text || !mirror) return [];
  let html = ''; try { html = fs.readFileSync(path.join(dir, 'pc.html'), 'utf8'); } catch (_) {}
  if (!html) return [];
  const page = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(+n, 0x10ffff))).replace(/&nbsp;/g, ' ');
  // 요약글은 페이지 안 컴포넌트 데이터(각주 · 기능 글)도 근거로 쓴다 (pdp_summary.py page_footnotes) — 그 글 · 제목 값만 읽는다 (날짜 · id 의 숫자는 뺀다)
  const data = [...html.replace(/&quot;/g, '"').matchAll(/"(?:xdm:text|text|dc:title|jcr:title|title|description)\\*"\s*:\s*\\*"([\s\S]*?)\\*"\s*[,}]/g)]
    .map((m) => m[1].replace(/\\+u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/<[^>]+>/g, ' ')).join(' ');
  const have = new Set(nums([mirror.product_title, extra, secText(mirror.sections), page, data].join(' ')));
  return String(text).split('\n').map((l) => l.trim()).filter((l) => nums(l.replace(/^[•\-\s]*\d+[.)]\s+/, '')).some((n) => !have.has(n)));   // 앞의 목록 번호 '13.' 은 빼고
}

// ── 오늘의 lg.com 인가 ──
const FRESH_HOURS = () => { const n = parseFloat(process.env.BULK_FRESH_HOURS); return Number.isFinite(n) && n >= 0 ? n : 24; };   // 0 이면 끔
const FRESH_CC = () => new Set(String(process.env.BULK_FRESH_COUNTRIES ?? 'th').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
/** 크롤이 기준보다 오래됐으면 며칠 됐는지, 아니면 0 */
function staleDays(url, crawledAt) {
  const h = FRESH_HOURS(), cc = (/lg\.com\/([a-z]{2})[/_]/i.exec(url || '') || [])[1];
  if (!h || !(crawledAt > 0) || !cc || !FRESH_CC().has(cc.toLowerCase())) return 0;
  const hours = (Date.now() / 1000 - crawledAt) / 3600;
  return hours > h ? Math.max(1, Math.floor(hours / 24)) : 0;
}

module.exports = { keyOf, norm, evidence, neverText, neverImg, isSpecLabel, hiddenIn, settle, summaryIssues, staleDays };
