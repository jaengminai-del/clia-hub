/**
 * bulk-eta.js — 벌크 작업 예상 시간 (2026-11-30)
 *
 * 신규 등록(크롤) 개수 제한(BULK_MAX_REGISTER 300)을 없애는 대신, 준비를 시작하기 전에 얼마나 걸리는지 먼저 알려 준다.
 *   크롤:  운영의 최근 실제 크롤 시간(크롤 하나, 동영상 장면까지 — crawler-routes '[crawl] 완료 … 총 N초')의 25% · 중앙값 · 75%
 *          ÷ 벌크 크롤 동시 수(BULK_CRAWL_CONC, 운영 2). 다른 벌크 작업이 이미 줄 세운 크롤(ahead)도 먼저 끝나야 한다
 *   내용:  CLIA 에 이미 있는 행의 행당 시간(own — 페이지 생성 · 슬라이스 · 요약, 동시 실행 포함한 벽시계, 크롤이 있던 작업도)
 *          — 크롤과 함께 돌아가므로 둘 중 긴 쪽 + 마지막 신규 제품의 내용 만들기 (TAIL)
 *          (2026-12-01: 예전 'row' 는 크롤 없는 작업만, 기본값 0.6~1.4초는 슬라이스가 이미 있던 작업 기준이라 처음 그리는 제품이 많으면
 *           10배 넘게 틀렸다 — 운영 SG 94행: 카드 '약 2분', 실제 CLIA 90행에 수십 분)
 * 최근 기록이 모자라면 운영 실측 기본값(SEED)으로 범위를 낸다. 기록은 로컬 + 버킷(bulk/timings.json, 재배포 뒤에도).
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'media-cache', 'bulk', 'timings.json');
const KEY = 'bulk/timings.json';
// 운영 실측 (2026-11-27 SG Check 작업 72행 · 신규 65개, 14분 10초): 실제 크롤 48건 — 총 시간 25% 22초 · 중앙값 29초 · 75% 38초 (가끔 95~105초).
//   크롤 없는 작업(2026-11-27 · 11-28, 99~140행): 행당 0.6~1.4초
//   업로드 매칭의 lg.com 페이지 확인(2026-11-30 SG 1,158행): 853페이지 165초 → 페이지당 0.19초 (11-30 첫 업로드 282.7초는 약 0.31초)
//   CLIA 행(own, 2026-12-01): 슬라이스가 이미 있는 작업 0.2~1.4초(11-28 · 11-29 TH 99~140행) · 처음 그리는 SG 94행(12-01) 슬라이스 4개 동시에
//   lg.com 이 막지 않을 때 약 6초 — 섞여 있다는 전제로 넓게. 진행 중에는 그 작업의 실제 속도로 다시 계산 (bulk-jobs remaining)
const SEED = { crawl: [22, 29, 38], row: [0.6, 1.0, 1.4], own: [1.5, 4, 8], page: [0.15, 0.2, 0.32] };
const MIN = { crawl: 10, row: 3, own: 3, page: 3 };    // 이보다 기록이 적으면 SEED
const KEEP = { crawl: 200, row: 30, own: 30, page: 30 };
const TAIL = 20;                       // 마지막 신규 제품의 내용 만들기 (슬라이스 · 요약)
const LONG = 10 * 60;                  // 예상(중앙값)이 이보다 길면 화면에서 확인을 받고 시작

let samples = { crawl: [], row: [], own: [], page: [] };
let loaded = null, dirty = false, saveTimer = null;

function load() {
  if (loaded) return loaded;
  loaded = (async () => {
    let txt = null;
    try { txt = fs.readFileSync(FILE, 'utf8'); } catch (_) {}
    if (!txt) { const b = await require('./crawl-store').getBuffer(KEY).catch(() => null); if (b) txt = b.toString('utf8'); }
    if (!txt) return;
    try {
      const j = JSON.parse(txt);
      for (const k of Object.keys(KEEP)) if (Array.isArray(j[k])) samples[k] = [...j[k].filter((x) => x > 0 && x < 3600), ...samples[k]].slice(-KEEP[k]);
    } catch (_) {}
  })().catch(() => {});
  return loaded;
}
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    if (!dirty) return;
    dirty = false;
    const txt = JSON.stringify(samples);
    try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, txt); } catch (_) {}
    await require('./crawl-store').putBuffer(KEY, Buffer.from(txt), 'application/json').catch(() => {});
  }, 60 * 1000);
  if (saveTimer.unref) saveTimer.unref();
}
/** kind: 'crawl' (크롤 하나의 초) · 'own' (CLIA 에 있던 행의 행당 초, 모든 작업) · 'row' (예전 기록) · 'page' (업로드 매칭의 lg.com 페이지 하나, 동시 확인 포함) */
function record(kind, sec) {
  if (!KEEP[kind] || !(sec > 0) || sec > 3600) return;
  load();
  samples[kind].push(+sec.toFixed(2));
  if (samples[kind].length > KEEP[kind]) samples[kind].splice(0, samples[kind].length - KEEP[kind]);
  dirty = true; save();
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); const i = (s.length - 1) * p, lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };
/** → { p: [25%, 50%, 75%], n, source: 'live' | 'seed' } */
function stats(kind) {
  const a = samples[kind];
  if (a.length < MIN[kind]) return { p: SEED[kind], n: a.length, source: 'seed' };
  return { p: [q(a, 0.25), q(a, 0.5), q(a, 0.75)], n: a.length, source: 'live' };
}
/** 가장 최근 크롤 10건의 중앙값(초). 기록에 날짜가 없고 200건까지 남아서, 예전 속도(lg.com 화이트리스트 2026-12-14 전)가 섞이지 않게 최근 것만. 모자라면 SEED */
const recentCrawl = () => (samples.crawl.length < MIN.crawl ? SEED.crawl[1] : q(samples.crawl.slice(-MIN.crawl), 0.5));
/**
 * crawls: 이 작업이 새로 크롤할 제품 수 (같은 주소는 한 번) · rows: 이 작업이 채울 행 수
 * ahead: 이미 벌크 크롤 줄에 있는 다른 작업의 크롤 · conc: 벌크 크롤 동시 수 · crawlSec: 이 작업에서 실제로 잰 크롤 하나의 벽시계(있으면)
 * → { low, mid, high (초), long, crawls, rows, ahead, conc, basis }
 */
function estimate({ crawls = 0, rows = 0, ahead = 0, conc = 2, crawlSec = null, rowSec = null } = {}) {
  const c = stats('crawl'), r0 = stats('own');
  // rowSec: 이 작업에서 실제로 잰 행당 초 (진행 중) — 있으면 그것으로 (±15 · 20%)
  const r = rowSec ? { p: [rowSec * 0.85, rowSec, rowSec * 1.2], n: r0.n, source: 'job' } : r0;
  conc = Math.max(1, conc);
  const one = (i) => {
    const crawlPart = crawls ? (crawlSec ? crawlSec * (i === 0 ? 0.85 : i === 2 ? 1.15 : 1) * crawls : (crawls + ahead) * c.p[i] / conc) : 0;
    return Math.max(crawlPart, rows * r.p[i]) + (crawls ? TAIL : 0);
  };
  const [low, mid, high] = [0, 1, 2].map((i) => Math.round(one(i)));
  return { low, mid, high, long: mid >= LONG, crawls, rows, ahead, conc, tail: TAIL,   // tail · basis: 화면이 제품군을 고를 때 같은 식으로 다시 계산
    basis: { crawl: { p: c.p.map((x) => +x.toFixed(1)), n: c.n, source: crawlSec ? 'job' : c.source }, row: { p: r.p.map((x) => +x.toFixed(2)), n: r.n, source: r.source } } };
}
// ── 진행 % (2026-11-30) ──
//   매칭 로딩 화면: 엑셀 확인 → LG.com 상품 목록 → 페이지 확인만으로 0→100 (단계 비중 = 실제 시간: 엑셀 확인 2초 · 상품 목록 3초 ·
//     페이지 확인 = 모델 수 × 페이지당 시간). 모델 수를 알기 전에는 엑셀 행 수(expect)로 어림 — 숫자는 뒤로 가지 않는다 (부르는 쪽이 최대값)
//   내보내기(준비 시작) 뒤 진행 화면: 따로 0→100 — 지난 시간 ÷ (지난 시간 + 남은 시간)
const W_COUNTRY = 2, W_SITEMAP = 3;
/** p: select 진행 { phase, total, done, expect } → { pct (0~100) } */
function uploadPct(p) {
  const page = stats('page').p[1];
  const n = p.total || p.expect || 0;
  const verify = Math.max(1, n * page);
  const all = W_COUNTRY + W_SITEMAP + verify;
  const doneW = p.phase === 'done' ? all
    : p.phase === 'verify' ? W_COUNTRY + W_SITEMAP + verify * ((p.done || 0) / Math.max(1, p.total || 0))
    : p.phase === 'sitemap' ? W_COUNTRY : 0;   // warming · country: 0
  return { pct: 100 * doneW / all };
}
/** 준비 진행 (2026-12-01): 끝난 행 ÷ 전체 행 — 예전엔 지난 시간 ÷ (지난 + 남은 시간)이라 남은 시간이 틀리면 %도 틀렸다
 *  (운영 SG 94행: 14행 끝났을 때 85%). 끝나기 전엔 99 까지 */
function prepPct(done, total) {
  if (!total) return 100;
  return Math.min(99, 100 * Math.max(0, done) / total);
}
load();
module.exports = { uploadPct, prepPct, record, stats, recentCrawl, estimate, LONG, SEED, _reset: () => { samples = { crawl: [], row: [], own: [], page: [] }; dirty = false; clearTimeout(saveTimer); saveTimer = null; } };
