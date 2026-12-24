/**
 * review.js — Shopee/Lazada PDP 검토·승인 화면(/review/)의 데이터 (2026-11-24, 목업 v12 를 운영으로)
 *
 * 검토하는 것은 빌더·벌크 엑셀이 내려받는 것과 같은 이미지다:
 *   설명 HTML = 빌더 편집본(edits.js)이 있으면 그것, 없으면 /api/ebay-generate (벌크 엑셀 contentFor 와 같은 순서)
 *   → /api/v1/slice-html (같은 HTML 이면 같은 해시 → 같은 이미지·같은 주소)
 *   + 태국 제품은 /api/v1/pdp-summary (Lazada 는 HTML, Shopee 는 태그 없는 글 + 앞 12장 · 3,000자)
 *   + lg.com 전체 화면 캡처(/api/v1/fullshot — 없으면 캡처) → crawler-py/review_prep.py 로 PDP 시작·끝, 이미지마다 USP 이름
 * 결과는 crawler-py/out/<slug>/review-<channel>.json (버킷에도). 크롤·편집본·요약이 바뀌면 stale → 다시 준비.
 * lg.com 캡처의 PDP 시작·끝을 사람이 고친 값은 out/<slug>/review-crop.json (캡처 key 가 같을 때만 쓴다).
 *
 *   GET  /api/v1/review/list?country=th            → { countries, gate, products: [{ slug, model, title, dv, grp, thumb, approval, prep }] }
 *   GET  /api/v1/review/item/:slug?channel=shopee  → { product, approval, gate, state, job, data }
 *   POST /api/v1/review/item/:slug/prepare { channel, recapture? }  → 준비 시작 (이미 있으면 그대로)
 *   POST /api/v1/review/item/:slug/crop    { top, bottom, by? }      → lg.com 캡처 PDP 범위 고침 (top=null 이면 자동으로)
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const cr = require('./crawler-routes');
const store = require('./crawl-store');
const approvals = require('./approvals');

const router = express.Router();
const CHANNELS = new Set(['shopee', 'lazada', 'tiktok']);   // TikTok Shop (2026-12-15 장혁님): 벌크 TikTok 과 같은 내용 — 요약 <p> + PDP 이미지 (bulk-tiktok.js)
// 준비 결과 판: 2 = 같은 영역 기준점(align) 추가 (2026-11-24) — 낮은 판은 「내용 바뀜」으로 보고 다시 준비
//   3 = 기준점을 섹션 첫 이미지 윗변으로 · lg.com 같은 줄 카드도 짝지음 (2026-11-25) — 캡처 · 요약 · 조각은 그대로 다시 쓰고 맞추기만 새로
//   4 = 영역 상자(Lt · Rt) · 찍기 전에 적은 위치 기록의 어긋남을 캡처에서 다시 찾아 고침 (2026-11-25)
//   5 = lg.com 컴포넌트로 영역 나누기 · 영역 카피 비교(copy) (2026-11-25) — 컴포넌트 기록이 있는 캡처만, 없으면 예전처럼
//   6 = 한 화면씩 찍어 붙인 캡처 판(stitched v2)을 맞춤 결과에 (2026-11-25) — 다시 맞춰야 목록이 v2 캡처만 보여 준다
const PREP_V = 6;
const SHOPEE_MAX_IMAGES = 12, SHOPEE_DESC_MAX = 3000;   // bulk-jobs.js 와 같은 규칙
const LOCAL = () => (process.env.BULK_API_BASE || `http://127.0.0.1:${process.env.PORT || 3001}`).replace(/\/$/, '');
const PY_DIR = path.join(__dirname, 'crawler-py');
const python = () => process.env.CRAWLER_PYTHON || (fs.existsSync(path.join(PY_DIR, '.venv', 'bin', 'python')) ? path.join(PY_DIR, '.venv', 'bin', 'python') : 'python3');
const SLICE_CACHE = path.join(__dirname, 'media-cache', 'slices');
const FULLSHOT_DIR = path.join(__dirname, 'media-cache', 'fullshot');
const readJson = (fp) => { try { return JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (_) { return null; } };
const cleanSlug = (s) => path.basename(String(s || ''));
const dirOf = (slug) => path.join(cr.OUT_DIR, cleanSlug(slug));
const fileOf = (slug, ch) => path.join(dirOf(slug), `review-${ch}.json`);
const cropFile = (slug) => path.join(dirOf(slug), 'review-crop.json');
const isTh = (url) => /lg\.com\/th\//i.test(url || '');

/** 지금 내용의 지문 — 준비한 뒤 크롤·편집본·요약이 바뀌었는지 */
function sigOf(slug, ch, sum = cr.productSummary(cleanSlug(slug))) {   // sum: { url, crawled_at } (목록은 제품 색인 값 — mirror.json 을 다시 읽지 않게)
  const d = dirOf(slug);
  const e = readJson(path.join(d, `edit-${ch}.json`));
  const sumAt = summaryHash(path.join(d, 'summary.json'));
  return { crawled_at: sum ? Number(sum.crawled_at) || 0 : 0, edit_at: e && fs.existsSync(path.join(d, `edit-${ch}.html`)) ? Number(e.at) || 0 : 0,
           sum_at: sum && isTh(sum.url) ? sumAt : 0 };
}
// 요약 지문 = summary.json 내용의 해시 (2026-11-24). 예전에는 파일 시각이었는데, 재배포 뒤 버킷에서 다시 받으면 시각이 바뀌어
//   준비한 것이 모두 「내용 바뀜」이 됐다. 시각·크기가 같으면 다시 읽지 않는다. 요약이 없으면 0.
const sumHashes = new Map();   // 파일 → { m, z, h }
function summaryHash(fp) {
  let st;
  try { st = fs.statSync(fp); } catch (_) { return 0; }
  const c = sumHashes.get(fp);
  if (c && c.m === st.mtimeMs && c.z === st.size) return c.h;
  let h = 0;
  try { h = require('crypto').createHash('sha1').update(fs.readFileSync(fp)).digest('hex').slice(0, 16); } catch (_) {}
  sumHashes.set(fp, { m: st.mtimeMs, z: st.size, h });
  return h;
}
// 예전 준비 결과(요약 지문이 파일 시각 숫자)는 지금 요약이 있으면 같다고 본다 — 배포하자마자 전부 다시 준비하지 않게
const sameSum = (a, b) => a === b || (typeof a === 'number' && a > 0 && typeof b === 'string' && !!b);
const sameSig = (a, b) => !!a && !!b && Math.abs(a.crawled_at - b.crawled_at) <= 1 && a.edit_at === b.edit_at && sameSum(a.sum_at, b.sum_at);

// ── 준비 작업 (한 번에 2개) ──
const jobs = new Map();   // `${slug}|${ch}` → { state: 'pending'|'error', step, at, error, bg }
const queue = [];          // [{ slug, ch, opts, bg }] — 사람이 연 것(bg=false)이 늘 먼저
let running = 0, runningBg = 0;
// 미리 준비 (2026-11-24): 검토하는 사람이 기다리지 않게, 서버가 Shopee/Lazada 법인 제품을 차례로 미리 준비한다.
//   REVIEW_PREWARM=0 이면 끔 · REVIEW_PREWARM_COUNTRIES (기본 th,sg) · REVIEW_PREWARM_CONC (캡처 차선 — 아래 단계별 차선)
//   준비가 안 됐거나(none) 내용이 바뀐(stale) 채널만. 실패한 것은 6시간 뒤에 다시. 10분마다 다시 훑는다(새로 크롤한 제품 · 편집본 저장).
const PREWARM = process.env.REVIEW_PREWARM !== '0';
const PREWARM_COUNTRIES = new Set(String(process.env.REVIEW_PREWARM_COUNTRIES || 'th,sg').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
// 미리 준비 동시 수: 1~4 (운영 4 vCPU · 16GB — 4개면 CPU 한도 가까이, 그 이상은 사용자 작업이 느려지고 lg.com 차단 위험, 2026-11-24)
// 단계별 차선 (2026-11-24): 한 제품의 단계(그리기 · 요약 · 캡처 · 분석)는 쓰는 자원이 달라 차선을 따로 둔다 —
//   요약(Gemini)·캡처(lg.com)는 기다리는 시간이 대부분이라 CPU 를 거의 안 쓰는데, 한 작업이 단계를 차례로 돌면 그동안 자리를 잡고 있었다
//   (운영 CPU 평균 1.1 / 4). 그래서 동시에 도는 제품(BG_CONC)은 늘리고, 단계마다 차선 수로 묶는다. 사람이 연 제품은 차선에서도 먼저.
//   REVIEW_PREWARM_CONC = 캡처 차선 수(기본 1, 최대 8) · 동시 제품 수 = 캡처 차선 × 3 (REVIEW_PREWARM_JOBS 로 바꿈, 최대 24)
//   REVIEW_LANE_RENDER(2) · REVIEW_LANE_SUMMARY(6) · REVIEW_LANE_ANALYZE(3)
const envInt = (k, d, lo, hi) => Math.max(lo, Math.min(hi, parseInt(process.env[k], 10) || d));
const CAPTURE_LANES = envInt('REVIEW_PREWARM_CONC', 1, 1, 8);
const BG_CONC = envInt('REVIEW_PREWARM_JOBS', CAPTURE_LANES * 3, 1, 24);
function lane(name, n) {
  let active = 0;
  const waiting = [];   // [{ hi, go }]
  const run = async (fn, hi = false) => {
    if (active >= n) await new Promise((go) => { const w = { hi, go }; if (hi) { const i = waiting.findIndex((x) => !x.hi); waiting.splice(i < 0 ? waiting.length : i, 0, w); } else waiting.push(w); });
    active++;
    try { return await fn(); } finally { active--; const w = waiting.shift(); if (w) w.go(); }
  };
  run.stats = () => ({ n, active, waiting: waiting.length });
  return run;
}
const LANES = { render: lane('render', envInt('REVIEW_LANE_RENDER', 2, 1, 8)), summary: lane('summary', envInt('REVIEW_LANE_SUMMARY', 6, 1, 16)),
  capture: lane('capture', CAPTURE_LANES), analyze: lane('analyze', envInt('REVIEW_LANE_ANALYZE', 3, 1, 8)) };
// 전체 동시 수 = 미리 준비 + 1 — 미리 준비가 꽉 차 있어도 사람이 연 제품은 바로 시작한다
const CONC = Math.max(2, BG_CONC + 1);
// 기본은 전부 준비 — lg.com 캡처 · 상세 이미지 · PDP 요약까지 (검토 화면에서 누르면 바로 보이게, 2026-11-24 사용자 결정).
//   REVIEW_PREWARM_MODE=existing 이면 크롤 데이터와 이미 있는 요약·캡처만으로 (AI 요약 · Firecrawl 캡처를 새로 만들지 않음 — 빈 것은 사람이 열 때 채움)
const PREWARM_EXISTING_ONLY = process.env.REVIEW_PREWARM_MODE === 'existing';
// 벌크 Check 묶음도 미리 그리기 (2026-12-15) — CHECK_PREWARM=1 이면 켬. 미리 준비 한 번에 그리기가 하나 더 (AI 호출 없음)
const CHECK_PREWARM = process.env.CHECK_PREWARM === '1';
// 미리 준비는 lg.com 캡처 · 분석(같은 영역)을 하지 않는다 (2026-12-19 사용자 결정): html · 이미지 · 요약만 미리 —
//   캡처와 분석은 사람이 비교 화면을 열 때 (missing: fullshot → 화면이 다시 준비). 뒤에서 lg.com 을 부르는 일
//   (캡처 · 캡처 주소 확인 · 위치 기록 다시 찍기)도 함께 멈춘다. REVIEW_PREWARM_SHOT=1 이면 예전처럼 미리 캡처
const PREWARM_SHOT = process.env.REVIEW_PREWARM_SHOT === '1';

async function post(p, body, timeoutMs) {
  const r = await fetch(LOCAL() + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...require('./auth/guard').internalHeaders() }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });   // 서버 자기 호출 = system (auth/guard.js)
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || j.detail || `HTTP ${r.status} ${p}`);
  return j;
}
async function getJ(p, timeoutMs = 30000) {
  const r = await fetch(LOCAL() + p, { headers: require('./auth/guard').internalHeaders(), signal: AbortSignal.timeout(timeoutMs) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || j.detail || `HTTP ${r.status} ${p}`);
  return j;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 그리기에서 빠진 이미지 나누기 (2026-12-07, 장혁 결정 — bulk 와 같은 규칙): 서버가 lg.com 에서 못 받은 것(sys)은 제작자 문제가 아니다
//   miss  진짜 빠진 것 (lg.com 밖 이미지) — 화면에 경고
//   sys   서버가 못 받음 · 받았는데 그림에 안 들어감 — 화면엔 「자동으로 다시 받는 중」, 미리 준비가 다시 그린다
//   lg.com 404 · 410(lgGone)은 lg.com 에도 없다 — 세지 않음. 표시 없는 lg.com 이미지 · broken 없는 예전 기록은 sys 로 (모르는 것은 시스템이 다시)
function imgSort(man, loaded) {
  const ic = require('./image-cache');
  const br = Array.isArray(man && man.broken) ? man.broken : null;
  if (!br) { const m = /^(\d+)\/(\d+)$/.exec(loaded || ''); return { miss: 0, sys: m ? Math.max(0, +m[2] - +m[1]) : 0 }; }
  let miss = 0, sys = 0;
  for (const b of br) { if (!b || b.lgGone) continue; if (b.sys || ic.lgUrl(b.src)) sys++; else miss++; }
  return { miss, sys };
}

// 다시 받기 횟수 — 5분 간격 4번까지 (bulk 와 같은 상한). 다 하고도 못 받으면 gaveUp: 화면엔 시스템 줄, 관리자 로그 한 줄
const IMG_TRIES = 4;
function imgTries(img, prev, slug, ch) {
  const was = prev && prev.img && prev.img.sys ? prev.img.tries || 0 : 0;
  if (!img.sys) return img;
  const tries = prev && prev.img && prev.img.sys ? was + 1 : 0;
  const out = { ...img, tries };
  if (tries >= IMG_TRIES) { out.gaveUp = true; if (!(prev.img && prev.img.gaveUp)) console.warn('[review] lg.com image fetch gave up', slug, ch, `tries ${tries}`, `images ${img.sys}`); }
  return out;
}

async function sliceManifest(hash) {
  const fp = path.join(SLICE_CACHE, hash, 'manifest.json');
  const m = readJson(fp);
  if (m) return m;
  const buf = await store.getBuffer(`media-slices/${hash}/manifest.json`).catch(() => null);
  return buf ? JSON.parse(buf.toString('utf8')) : null;
}

/** lg.com 전체 화면 캡처 — 있으면 그것, 없으면(또는 recapture) 캡처하고 기다린다 (최대 4분) */
async function fullshot(url, recapture, step, existingOnly = false, via = '', bg = false) {   // via: 'direct' (직접만) · 'firecrawl' · '' (직접 → 막히면 Firecrawl)
  const q = '/api/v1/fullshot?url=' + encodeURIComponent(url);
  let st = await getJ(q);
  // 기록 없는 예전 캡처 → 주소만 확인 (4초) — 없어진 제품 페이지(홈으로 넘어감)를 찍은 것이면 gone (2026-11-24)
  if (st.status === 'ready' && st.verified === false && !recapture) {
    step('fullshot-verify');
    st = await post('/api/v1/fullshot', { url, verify: true, ...(bg ? { bg: 2 } : {}) }, 30000);
    for (let i = 0; i < 60 && st.status === 'pending'; i++) { await sleep(2000); st = await getJ(q); }
  }
  if ((st.status === 'ready' || st.status === 'gone') && !recapture) return st;   // gone: lg.com 에 제품 페이지 없음 — 다시 찍지 않는다
  if (existingOnly && st.status !== 'pending') return st;   // 미리 준비: 있는 캡처만 (새로 찍지 않는다)
  if (st.status !== 'pending') {
    step('fullshot');
    // recapture: 있는 캡처도 다시 찍는다 (지연 로드가 덜 찍힌 캡처 — 새 캡처가 성공해야 바뀐다)
    st = await post('/api/v1/fullshot', { url, retry: true, force: !!recapture, ...(via ? { via } : {}), ...(bg ? { bg: 2 } : {}) }, 30000);
  }
  for (let i = 0; i < 120 && st.status === 'pending'; i++) { await sleep(2000); st = await getJ(q); }
  return st;
}

// lg.com 차단 차단기 (2026-11-24): 미리 준비의 직접 캡처가 「lg.com 이 막음」(CSS 가 막힘 등)으로 실패하면 30분 동안
//   미리 준비는 캡처를 건너뛴다 — 이미지·요약·분석은 그대로 준비하고 캡처만 비워 둔다(missing: fullshot).
//   30분 뒤 한 건만 먼저 시험해 보고(probe), 풀렸으면 다시 찍고 비워 둔 캡처를 채운다 (prewarm 이 다시 차례에 넣음).
//   막힌 동안 4개가 동시에 계속 부딪히지 않게. 사람이 연 제품은 상관없이 찍는다 (Firecrawl 로 넘어감).
const BLOCK_MS = (parseInt(process.env.REVIEW_CAPTURE_BLOCK_MINUTES, 10) || 30) * 60 * 1000;
const FIRECRAWL_FALLBACK = process.env.REVIEW_FIRECRAWL_FALLBACK !== '0';
const breaker = { until: 0, probing: false, trips: 0, streak: 0 };   // streak: 서로 다른 제품에서 연달아 막힌 수 (2번이면 쉼)
const isTransientErr = (m) => /thread|crash|has been closed|Target |Timeout|timed out|ECONN|EAGAIN|ENOMEM|exit \d|SIGKILL|socket hang up|fetch failed|KeyboardInterrupt|Chromium|Command failed|worker exited|context was destroyed|exit null|Expecting value|Clipped area/i.test(String(m || ''));
const isBlockErr = (m) => /막음|막는 중|blocked|stylesheet|\b403\b|access denied/i.test(String(m || ''));
function captureGate() {   // 미리 준비만: false = 건너뜀, 'probe' = 풀렸는지 시험하는 한 건, true = 찍음
  if (Date.now() < breaker.until || breaker.probing) return false;
  if (breaker.until) { breaker.probing = true; return 'probe'; }
  return true;
}
function captureResult(gate, err) {
  if (gate === 'probe') breaker.probing = false;
  if (err && isBlockErr(err)) {
    breaker.streak++;
    if (gate !== 'probe' && breaker.streak < 2) return;   // 한 제품만 막힌 것은 그 제품 문제일 수 있다
    if (!breaker.until || gate === 'probe' || Date.now() >= breaker.until) {
      breaker.trips++;
      console.warn(`[review] lg.com 이 캡처를 막음 → 미리 준비 캡처 ${BLOCK_MS / 60000}분 쉼 (캡처만 비워 두고 나중에 채움): ${String(err).slice(0, 120)}`);
    }
    breaker.until = Date.now() + BLOCK_MS;
  } else if (!err) breaker.streak = 0;
  if (gate === 'probe' && !err) {
    console.log('[review] lg.com 캡처 다시 됨 → 미리 준비 캡처 다시 시작 (비워 둔 캡처 채우기)');
    breaker.until = 0;
  }
}
const captureBlocked = () => Date.now() < breaker.until || breaker.probing;

/** 캡처의 이미지 위치 기록 (fullshot.py) — 로컬에 없으면 버킷에서. 이 캡처 파일의 것(jpg_bytes)일 때만 경로를 돌려준다 */
async function boxesFor(key, shotPath) {
  const fp = path.join(FULLSHOT_DIR, `${key}.boxes.json`);
  if (!fs.existsSync(fp)) {
    const buf = await store.getBuffer(`media-fullshot/${key}.boxes.json`).catch(() => null);
    if (!buf) return null;
    fs.writeFileSync(fp, buf);
  }
  const b = readJson(fp);
  try { if (!b || !b.jpg_bytes || b.jpg_bytes !== fs.statSync(shotPath).size) return null; } catch (_) { return null; }
  return fp;
}

// lg.com 화면에 기능 섹션이 없는 제품 (2026-11-25 사용자 결정 — lg-visibility.js): 페이지 데이터에서 만든 기능 섹션을 숨기고(스펙만) 다시 준비
const lgVis = require('./lg-visibility');
async function lgBoxes(rec) {   // 캡처 이미지 위치 기록 (그 캡처의 것인지 파일 크기로 확인 — 캡처 그림은 받지 않음)
  const fp = path.join(FULLSHOT_DIR, `${rec.shot.key}.boxes.json`);
  if (!fs.existsSync(fp)) {
    const buf = await store.getBuffer(`media-fullshot/${rec.shot.key}.boxes.json`).catch(() => null);
    if (!buf) return null;
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, buf);
  }
  const b = readJson(fp);
  return b && (!b.jpg_bytes || !rec.shot.bytes || b.jpg_bytes === rec.shot.bytes) ? b : null;
}
async function lgVisibilityCheck(slug, rec) {
  if (!rec || !rec.shot) return false;
  const boxes = await lgBoxes(rec);
  if (!boxes) return false;
  return applyVisibility(slug, boxes);
}
// 캡처가 끝나는 즉시 (server.js startFullshot — 크롤 단계 캡처 · 사람이 누른 캡처, 2026-12-19): 이미지 위치 기록만 보고 판단한다.
//   예전에는 미리 준비가 캡처 → 분석(45초) 뒤에야 돌았다. 판단 자체는 집합 비교라 1ms 도 안 걸리고 lg.com 을 부르지 않는다
function lgVisibilityFromShot(url, boxesFp) {
  const m = /lg\.com\/([a-z]{2})\//i.exec(url || '');
  if (!m || !PREWARM_COUNTRIES.has(m[1].toLowerCase())) return false;   // 검토 대상 법인만 (예전과 같은 범위)
  const slug = cleanSlug(cr.slugify(String(url).trim()));
  if (!fs.existsSync(path.join(dirOf(slug), 'mirror.json'))) return false;
  const boxes = readJson(boxesFp);
  return boxes ? applyVisibility(slug, boxes) : false;
}
function applyVisibility(slug, boxes) {
  const r = lgVis.applyTo(dirOf(slug), boxes);
  if (!r) return false;
  console.log(`[review] ${slug}: lg.com 화면에 기능 섹션이 없음 (페이지 데이터 이미지 ${r.visible}/${r.media} 보임) → 기능 섹션 ${r.aem}개 숨김 · 스펙 등 ${r.kept}개 남김 → 다시 준비`);
  store.pushPaths([path.join(dirOf(slug), 'mirror.json')]).catch((e) => console.warn('[review] 버킷 업로드 실패', e.message));
  const again = () => {   // 지금 돌고 있는 준비가 끝난 뒤에
    if ([...CHANNELS].some((c) => { const j = jobs.get(`${slug}|${c}`); return j && j.state === 'pending'; })) return setTimeout(again, 5000);
    for (const c of CHANNELS) enqueue(slug, c, {}, true);
  };
  setTimeout(again, 3000);
  return true;
}
async function lgVisibilitySweep() {   // 이미 준비한 제품 (시작할 때 한 번)
  let n = 0;
  try {
    const idx = require('./bulk-catalog').productIndex();
    for (const p of Object.values(idx.products).filter((x) => !x.failed && PREWARM_COUNTRIES.has(x.country) && !x.gone)) {
      const rec = readJson(fileOf(p.slug, 'shopee'));
      if (rec && rec.shot && rec.source === 'crawl' && await lgVisibilityCheck(p.slug, rec).catch(() => false)) n++;
    }
  } catch (e) { console.warn('[review] lg.com 기능 섹션 훑기 실패', e.message); }
  console.log(`[review] lg.com 화면에 기능 섹션이 없는 제품 ${n}개 — 기능 섹션 숨기고 다시 준비`);
  return n;
}

// 다른 채널의 분석을 그대로 써도 되나: 같은 판 · 같은 이미지 묶음 · 같은 캡처.
//   같은 영역이 일시 오류로 비었으면 쓰지 않고 새로 잰다 — 두 채널이 서로의 오류를 베껴 10분마다 다시 준비만 하던 것
//   (2026-11-29 운영 TX2519DT3WT: 'Chromium을 실행할 수 없습니다' 가 몇 시간째 브라우저를 다시 열지 않고 이어짐)
function reusable(other, hash, key, bytes) {
  return !!(other && (other.v || 1) >= PREP_V && other.hash === hash && other.shot && other.shot.key === key
    && other.shot.bytes === bytes && (other.align || !isTransientErr(other.alignErr)));
}

function runPrep(input, prio = 0) {
  // 서버 전체 줄 (proc-slot.js, H18): 검토 준비도 크로미움을 띄운다
  return require('./proc-slot').run('shot', () => new Promise((resolve, reject) => {
    const p = require('child_process').execFile(python(), ['review_prep.py'], { cwd: PY_DIR, timeout: 5 * 60 * 1000, maxBuffer: 16 * 1024 * 1024,
      // 검토 준비의 크로미움도 lg.com 이미지는 서버 사본으로 (2026-12-01 — 예전엔 직접 불렀다)
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', CLIA_IMAGE_CACHE: `http://127.0.0.1:${process.env.PORT || 3001}/api/v1/img-cache?url=` } }, (err, out, stderr) => {
      let d = {};
      try { d = JSON.parse(String(out || '')); } catch (_) {}
      if (err || d.error) return reject(new Error(d.error || String(stderr || err.message).trim().split('\n').pop().slice(0, 300)));
      resolve(d);
    });
    p.stdin.end(JSON.stringify(input));
  }), prio);
}

// existingOnly (미리 준비): 크롤 데이터와 이미 있는 것만으로 — PDP 요약(AI)·lg.com 캡처(Firecrawl)를 새로 만들지 않는다.
//   빠진 것은 사람이 그 제품을 열 때 채운다 (화면이 force 로 다시 준비 → 아래 existingOnly=false)
// bg (미리 준비): lg.com 캡처는 직접(Playwright)만 — 막히면 Firecrawl 로 넘기지 않고 비워 두고, 사람이 열 때 채운다
// keepShot (벌크 비교 창, 2026-12-24): 캡처가 있으면 짧아 보여도 다시 찍지 않는다 — 없을 때만 찍는다
async function prepare(slug, ch, { recapture = false, existingOnly = false, bg = false, upgrade = false, keepShot = false } = {}) {
  const key = `${slug}|${ch}`, job = jobs.get(key);
  // 단계별 시간 (속도 개선용 — 로그 한 줄에 함께)
  const T = {}, t0 = Date.now();
  let cur = '', curT = t0;
  const step = (s) => { const now = Date.now(); if (cur) T[cur] = (T[cur] || 0) + (now - curT); cur = s; curT = now; job.step = s; if (s === 'fullshot') job.shotAt = now; };
  const sum = cr.productSummary(slug);
  if (!sum) throw new Error('product not found');
  const sig = sigOf(slug, ch);
  // 1) 설명 HTML — 벌크 엑셀과 같은 순서 (편집본 → 크롤 데이터로 새로)
  step('html');
  const ed = require('./edits').getEdit(slug, ch);
  const html = ed ? ed.html : (await LANES.render(() => post('/api/ebay-generate', { url: sum.url, medium: 'shopee_lazada', listing: ch !== 'shopee', ...(bg ? { bg: 2 } : {}) }, 5 * 60 * 1000), !bg)).html;   // bulk-jobs pdpHtml 과 같은 규칙 (Shopee 만 listing 아님)
  if (!html) throw new Error('generate returned no HTML');
  // 2) 슬라이스 이미지 (빌더 이미지 ZIP·이미지형 HTML·벌크 엑셀과 같은 해시)
  step('slices');
  const sl = await LANES.render(() => post('/api/v1/slice-html', { html, medium: 'shopee_lazada', ...(bg ? { bg: 2 } : {}) }, 12 * 60 * 1000), !bg);
  const man = await sliceManifest(sl.hash);
  if (!man || !(man.images || []).length) throw new Error('slice manifest missing');
  const slices = man.images.map((im) => ({ src: `/media/slices/${sl.hash}/${im.file}`, w: im.width, h: im.height, text: im.text || '' }));
  // 2b) 벌크 Check 가 쓸 묶음도 미리 (2026-12-15, CHECK_PREWARM=1 — 기본 꺼짐). 실패해도 미리 준비는 그대로 — Check 가 그때 그린다
  if (bg && CHECK_PREWARM) {
    step('check');
    await LANES.render(() => require('./bulk-jobs').prewarmCheck(ch, sum.url), false)
      .catch((e) => console.warn('[review] Check 미리 그리기 실패', slug, ch, String(e.message).slice(0, 160)));
  }
  // 3) PDP 요약 (태국 제품만 — 벌크와 같다)
  let sm = null, summaryErr = '';
  if (isTh(sum.url)) {
    step('summary');
    sm = await LANES.summary(() => post('/api/v1/pdp-summary', { url: sum.url, cachedOnly: existingOnly, ...(bg ? { bg: 2 } : {}) }, 7 * 60 * 1000), !bg).catch((e) => {
      if (!(existingOnly && /no summary yet/.test(e.message))) summaryErr = String(e.message).slice(0, 200);
      return null;
    });
  }
  let shopeeN = slices.length, shopeeChars = 0;
  if (ch === 'shopee') {   // bulk-jobs.contentFor 와 같은 자르기: 앞 12장, 요약 + 주소가 3,000자를 넘으면 뒤에서부터 뺀다
    const top = sm && sm.text ? sm.text.trim() + '\n\n' : '';
    const urls = (sl.urls || []).slice(0, SHOPEE_MAX_IMAGES);
    while (urls.length > 1 && (top + urls.join('\n')).length > SHOPEE_DESC_MAX) urls.pop();
    shopeeN = urls.length; shopeeChars = (top + urls.join('\n')).length;
  }
  let tiktokN = 0;
  if (ch === 'tiktok') tiktokN = require('./bulk-tiktok').description({ summary: sm && sm.text ? sm.text : '', urls: sl.urls || slices.map((x) => x.src) }).used;   // 30장 · 10,000자 (벌크와 같은 자르기)
  // 지문의 요약 시각은 요약을 만든 뒤에 — 처음 만드는 요약 때문에 준비하자마자 「내용 바뀜」이 되지 않게 (2026-11-24 ISC10E)
  sig.sum_at = sigOf(slug, ch).sum_at;
  // 4) lg.com 전체 화면 캡처 → 5) PDP 시작·끝 · 이미지마다 USP 이름 · 같은 영역
  const sliceTotal = slices.reduce((n, x) => n + x.h, 0);
  // 덜 찍힌 캡처(lg.com 에 기능 섹션이 안 보임): PDP 범위가 상세 이미지 전체의 35% 도 안 되거나,
  // 상세 이미지의 그림을 lg.com 에서 25% 도 못 찾았는데 PDP 범위도 60% 가 안 될 때 (2026-11-24 TH ISC10E — 캡처에 요약·스펙만)
  const thin = (an) => {
    const shot = an && an.shot;
    if (!shot || sliceTotal <= 3000) return false;
    const pdp = (Math.min(shot.bottom, shot.h) - shot.top) * (1000 / (shot.w || 960));
    const al = an.align, few = al && al.images ? al.matched / al.images < 0.25 : false;
    return pdp < 0.35 * sliceTotal || (few && pdp < 0.6 * sliceTotal);
  };
  const analyze = async (st, allowReuse) => {
    const shotPath = st && st.status === 'ready' ? path.join(FULLSHOT_DIR, `${st.key}.jpg`) : null;
    step('analyze');
    // 다른 채널을 이미 같은 이미지 묶음 · 같은 캡처로 준비했으면 분석(USP · 같은 영역)을 그대로 쓴다 — 오래 걸리는 다시 그리기를 건너뜀
    const size = shotPath && fs.existsSync(shotPath) ? fs.statSync(shotPath).size : 0;
    const other = [...CHANNELS].filter((c) => c !== ch).map((c) => readJson(fileOf(slug, c))).find((r) => size && reusable(r, sl.hash, st.key, size));
    if (allowReuse && other) {
      const { top, bottom, topHow, bottomHow, auto, w, h } = other.shot;
      return { shotPath, a: { usps: other.usps, sliceUsps: other.sliceUsps, secs: other.secs, kind: other.kind, lead: other.lead,
        align: other.align, alignErr: other.alignErr, shot: { w, h, top, bottom, topHow, bottomHow, auto } } };
    }
    // 같은 영역 맞추기용: 상세 이미지를 만든 HTML 을 slices.py 와 같은 글꼴로 다시 그려 섹션 위치를 잰다 (review_align.py)
    const htmlTmp = path.join(require('os').tmpdir(), `review-${process.pid}-${Date.now()}-${ch}.html`);
    fs.writeFileSync(htmlTmp, html);
    try {
      const boxes = shotPath && fs.existsSync(shotPath) ? await boxesFor(st.key, shotPath) : null;
      // 상세 이미지 HTML 의 섹션 · 이미지 위치 (같은 해시면 같다) — 한 번 재면 다시 쓴다 (브라우저 없이 분석, 버킷에도)
      const layoutCache = path.join(SLICE_CACHE, sl.hash, 'align-layout.json');
      let hadLayout = fs.existsSync(layoutCache);
      if (!hadLayout && boxes) {
        const buf = await store.getBuffer(`media-slices/${sl.hash}/align-layout.json`).catch(() => null);
        if (buf) { fs.mkdirSync(path.dirname(layoutCache), { recursive: true }); fs.writeFileSync(layoutCache, buf); hadLayout = true; }
      }
      const pushLayout = () => { if (!hadLayout && fs.existsSync(layoutCache)) store.putBuffer(`media-slices/${sl.hash}/align-layout.json`, fs.readFileSync(layoutCache), 'application/json').catch(() => {}); };
      const res = { shotPath, a: await LANES.analyze(() => runPrep({ fullshot: shotPath && fs.existsSync(shotPath) ? shotPath : null, boxes, layoutCache, mirror: path.join(dirOf(slug), 'mirror.json'),
        slices: slices.map((s) => ({ text: s.text })), html: htmlTmp, medium: 'shopee_lazada',
        fontsCss: `http://127.0.0.1:${process.env.PORT || 3001}/css/fonts.css`, sliceWidth: slices[0].w }, bg ? 2 : 0), !bg) };
      pushLayout();
      return res;
    } finally { fs.rmSync(htmlTmp, { force: true }); }
  };
  // 미리 준비: 캡처 · 분석은 건너뛰고 빈 채로 기록 (shotLater) — 사람이 열면 화면이 다시 준비해 채운다
  const later = bg && !upgrade && !PREWARM_SHOT;
  step(later ? '' : 'fullshot-check');
  let fsErr = later ? 'lg.com capture is made when the comparison is opened' : '', st = null, skipped = false;
  const shoot = async (re) => {
    // upgrade (위치 기록 다시 찍기, 천천히): 차단기와 상관없이 직접 캡처 한 번 — 실패해도 예전 캡처는 그대로, 차단기 · Firecrawl 에 손대지 않음
    const gate = upgrade ? true : bg && !existingOnly ? captureGate() : true;   // 미리 준비: lg.com 이 막는 중이면 직접 캡처는 하지 않는다
    // 사용자 결정(2026-11-24): 직접 캡처가 막히면 Firecrawl 로 (유료). 막힌 동안(차단기)은 바로 Firecrawl — REVIEW_FIRECRAWL_FALLBACK=0 이면 예전처럼 비워 둠.
    //   Firecrawl 캡처는 이미지 위치 기록이 없어 그림으로 맞춘다 → 풀리면 위치 기록 캡처로 다시 찍는다 (prewarm 의 위치 기록 다시 찍기)
    const fc = !upgrade && bg && !existingOnly && !gate && FIRECRAWL_FALLBACK;
    skipped = !gate && !fc;
    let tried = false;   // 실제로 새로 찍었는지 (있는 캡처를 그대로 쓰면 풀렸는지 알 수 없다)
    const stp = (x) => { if (x === 'fullshot') tried = true; step(x); };
    const viaNow = fc ? 'firecrawl' : bg ? 'direct' : '';
    // 막힌 동안 「다시 찍기」(위치 기록 · 덜 찍힘)는 하지 않는다 — 직접 찍은 캡처를 위치 기록 없는 Firecrawl 캡처로 바꾸지 않게
    try { st = await LANES.capture(() => fullshot(sum.url, re && !skipped && !fc, stp, (existingOnly && !re) || skipped, viaNow, bg), !bg); fsErr = ''; } catch (e) { fsErr = String(e.message).slice(0, 200); tried = true; }
    // 직접 캡처가 막혔으면 바로 Firecrawl 로 한 번 더 (차단기 기록은 직접 캡처 결과로)
    const directBlocked = !upgrade && viaNow === 'direct' && FIRECRAWL_FALLBACK && st && st.status === 'error' && isBlockErr(st.error);
    if (directBlocked) {
      if (gate) captureResult(gate, st.error);
      const blockedErr = st.error;
      try { st = await LANES.capture(() => fullshot(sum.url, false, stp, false, 'firecrawl', bg), !bg); } catch (e) { fsErr = String(e.message).slice(0, 200); }
      if (st && st.status === 'ready') console.log(`[review] ${slug}: lg.com 이 직접 캡처를 막음 → Firecrawl 로 찍음`);
      else if (st && st.status === 'error') st = { ...st, error: `${blockedErr} · Firecrawl: ${st.error}` };
    }
    if (fc && st && st.status === 'ready' && tried) console.log(`[review] ${slug}: lg.com 이 막는 중 → Firecrawl 로 찍음`);
    if (st && st.status === 'none') fsErr = skipped ? 'lg.com 이 막는 중 — 나중에 채움' : existingOnly ? 'not captured yet' : 'no capture';
    if (st && (st.status === 'error' || st.status === 'gone')) fsErr = String(st.error || 'capture failed').slice(0, 200);
    // 새로 찍은 결과 (시스템 현황 로그): 실패해도 예전 캡처가 있으면 상태는 ready 라 lastError 도 본다
    if (tried || re) job.shotErr = st && st.status === 'ready' ? st.lastError || '' : st && st.status === 'gone' ? 'gone' : fsErr || 'capture failed';
    if (!upgrade && gate && bg && !existingOnly && !directBlocked) {
      // 다시 찍기가 막혀 예전 캡처가 남은 것(상태는 ready)도 막힘으로 센다 — 차단기가 열려야 막힌 동안 다시 찍기를 멈춘다
      if (tried) captureResult(gate, st && st.status === 'ready' ? (st.lastError || '') : fsErr);
      else if (gate === 'probe') breaker.probing = false;   // 시험할 기회를 다음 건에 넘긴다
    }
  };
  if (!later) await shoot(recapture);
  let { shotPath, a } = later ? { shotPath: null, a: { usps: [], sliceUsps: [], secs: [], kind: '', lead: null, align: null, alignErr: '', shot: null } } : await analyze(st, true);
  // 미리 준비는 최근(24시간 안) 찍은 캡처를 다시 찍지 않는다 — lg.com 페이지가 원래 짧은 제품(TH 일부, 기능 섹션 없음)을
  // 두 채널이 번갈아 계속 다시 찍던 것 (2026-11-24 운영: T2312VSPB · T2313VSPB · T2314VS2B · ISC10E)
  const shotAge = shotPath && fs.existsSync(shotPath) ? Date.now() - fs.statSync(shotPath).mtimeMs : Infinity;
  if (!later && thin(a) && !recapture && !existingOnly && !keepShot && !(bg && (shotAge < 24 * 3600 * 1000 || captureBlocked()))) {   // 덜 찍혔으면 한 번 다시 캡처하고 다시 본다
    console.log(`[review] ${slug}: lg.com 캡처가 덜 찍힘 (PDP ${a.shot.bottom - a.shot.top}px / 상세 이미지 ${sliceTotal}px) → 다시 캡처`);
    await shoot(true);
    ({ shotPath, a } = await analyze(st, false));
  }
  if (a.shot && thin(a)) a.shot.incomplete = true;   // 다시 찍어도 덜 찍혔으면 화면에 알린다
  const rec = {
    v: PREP_V, slug, channel: ch, url: sum.url, prepared_at: Date.now(), sig, source: ed ? 'edit' : 'crawl', hash: sl.hash,
    slices: slices.map(({ src, w, h }) => ({ src, w, h })), images_loaded: man.images_loaded || sl.images_loaded || '',
    img: imgTries(imgSort(man, man.images_loaded || sl.images_loaded), readJson(fileOf(slug, ch)), slug, ch),
    usps: a.usps, sliceUsps: a.sliceUsps, secs: a.secs, kind: a.kind, lead: a.lead, align: a.align || null, alignErr: a.alignErr || '',
    sum: ch === 'lazada' && sm && sm.html ? sm.html : '', sumText: ch !== 'lazada' && sm && sm.text ? sm.text.trim() : '', summaryErr,   // Shopee · TikTok 은 글 (TikTok 은 화면이 <p> 로)
    // 미리 준비에서 빈 것 — 화면이 제품을 열 때 채운다
    missing: [...(isTh(sum.url) && !sm && !summaryErr ? ['summary'] : []), ...(!a.shot ? ['fullshot'] : [])],
    shopeeN, shopeeChars, ...(ch === 'tiktok' ? { tiktokN } : {}), ...(later ? { shotLater: true } : {}),
    shot: a.shot ? { key: st.key, src: `/media/fullshot/${st.key}.jpg`, bytes: fs.statSync(shotPath).size, ...a.shot } : null, shotErr: a.shot ? '' : (fsErr || 'no capture'),
  };
  const fp = fileOf(slug, ch);
  fs.writeFileSync(fp, JSON.stringify(rec));
  store.pushPaths([fp]).catch((e) => console.warn('[review] 버킷 업로드 실패', e.message));
  require('./production/hooks').review(slug, ch, rec);   // 제작 기록에 같이 남기기 (1b — PRODUCTION_RECORD=1 일 때만, 결과 변화 없음)
  step('');
  const secs = Object.entries(T).filter(([, v]) => v >= 100).map(([k, v]) => `${k} ${(v / 1000).toFixed(1)}`).join(' ');
  if (rec.shot && rec.source === 'crawl') lgVisibilityCheck(slug, rec).catch((e) => console.warn('[review] lg.com 기능 섹션 확인 실패', slug, e.message));
  console.log(`[review] ${slug} ${ch}: 이미지 ${slices.length}장 (${rec.source}) · USP ${a.usps.length} · 캡처 ${a.shot ? `${a.shot.top}~${a.shot.bottom}` : fsErr || '없음'}`
    + ` · 같은 영역 ${a.align ? `${a.align.anchors.length}곳 (이미지 ${a.align.matched}/${a.align.images})` : a.alignErr || '없음'}`
    + ` · ${((Date.now() - t0) / 1000).toFixed(1)}초 (${secs}${bg ? '' : ' · 사람'})`);
  return rec;
}

const runningSlugs = new Map();   // slug → 돌고 있는 채널 수
let paused = false;   // 재배포로 끝나는 중 (drain.js) — 새 준비는 시작하지 않고 돌고 있는 것만 마친다
// 사람이 시킨 캡처 (「다시 캡처」 · 비교를 열 때 캡처가 없어 찍는 것) — 어드민 Crawl 화면에 보인다 (2026-12-24 장혁). 미리 준비 캡처는 넣지 않는다
const isShot = (j) => !!j && !j.bg && !!(j.asked || j.shotAt);
const SHOT_STEP = { fullshot: 'screenshot', 'fullshot-check': 'screenshot', 'fullshot-verify': 'screenshot', analyze: 'ai' };   // 나머지는 페이지 읽는 중
function captureView() {
  return [...jobs].filter(([, j]) => j.state === 'pending' && isShot(j)).sort((a, b) => a[1].at - b[1].at).flatMap(([key, j]) => {
    const sum = cr.productSummary(key.split('|')[0]); if (!sum) return [];
    return [{ url: sum.url, queued: j.step === 'queued', step: SHOT_STEP[j.step] || 'prepare', startedAt: j.at }];
  });
}
function captureEnd(slug, j, err) {
  if (!isShot(j)) return;
  try {
    const why = String((err && err.message) || j.shotErr || ''), sum = cr.productSummary(slug);
    const code = err ? 'unknown' : why === 'gone' ? 'not_product' : isBlockErr(why) ? 'blocked' : /timeout|timed out|net::/i.test(why) ? 'unreachable' : 'unknown';
    require('./system-status').event(why ? 'shot_failed' : 'shot_done', { url: sum && sum.url, sec: Math.round((Date.now() - j.at) / 1000), ...(why ? { code } : {}) });
  } catch (e) { console.warn('[review] 캡처 기록', e.message); }
}
function pump() {
  while (!paused && running < CONC && queue.length) {
    // 사람이 연 것 먼저 · 미리 준비는 BG_CONC 개까지만 동시에.
    // 미리 준비는 같은 제품의 다른 채널이 돌고 있으면 건너뛴다 — 끝난 뒤에 돌아야 그 분석(같은 이미지면 그대로)·요약·캡처를 다시 쓴다
    let i = queue.findIndex((q) => !q.bg);
    if (i < 0) {
      if (runningBg >= BG_CONC) break;
      i = queue.findIndex((q) => !runningSlugs.has(q.slug));
      if (i < 0) break;
    }
    const { slug, ch, opts, bg } = queue.splice(i, 1)[0];
    const key = `${slug}|${ch}`, job = jobs.get(key);
    running++; if (bg) runningBg++;
    runningSlugs.set(slug, (runningSlugs.get(slug) || 0) + 1);
    prepare(slug, ch, { ...opts, bg }).then(() => { jobs.delete(key); captureEnd(slug, job); }).catch((e) => {
      captureEnd(slug, job, e);
      console.warn('[review] 준비 실패', slug, ch, e.message);
      require('./production/hooks').reviewFail(slug, ch, e);
      const prevTries = (jobs.get(key) || {}).tries || 0;   // 같은 채널이 연달아 실패한 수 (일시 오류 빠른 재시도는 3번까지)
      jobs.set(key, { state: 'error', error: String(e.message).slice(0, 300), at: Date.now(), bg, tries: prevTries + 1 });
    }).finally(() => {
      running--; if (bg) runningBg--;
      const n = (runningSlugs.get(slug) || 1) - 1; if (n) runningSlugs.set(slug, n); else runningSlugs.delete(slug);
      pump();
    });
  }
}
function enqueue(slug, ch, opts = {}, bg = false) {
  const key = `${slug}|${ch}`, j = jobs.get(key);
  if (j && j.state === 'pending') {
    // 미리 준비 차례를 기다리던 것을 사람이 열면 → 사람 차례로 (맨 앞)
    const q = queue.findIndex((x) => x.slug === slug && x.ch === ch);
    if (!bg && q >= 0 && queue[q].bg) { const [it] = queue.splice(q, 1); it.bg = false; it.opts = { ...it.opts, ...opts, existingOnly: false }; queue.unshift(it); j.bg = false; j.asked = !!opts.recapture; j.at = Date.now(); pump(); }
    return j;
  }
  const nj = { state: 'pending', step: 'queued', at: Date.now(), bg, asked: !bg && !!opts.recapture, tries: j && j.state === 'error' ? j.tries || 0 : 0 };
  jobs.set(key, nj);
  if (bg) queue.push({ slug, ch, opts, bg }); else queue.unshift({ slug, ch, opts, bg });
  pump();
  return nj;
}

// 위치 기록 다시 찍기 — 천천히 (2026-11-25 사용자 결정): 위치 기록 없이 찍은 캡처(Firecrawl · 예전 캡처, 그림 맞추기)를
//   REVIEW_UPGRADE_INTERVAL_SEC(기본 90초)마다 한 제품씩 직접 다시 찍어 주소 맞추기로 옮긴다. 다른 준비가 없을 때만, 한 번에 하나.
//   lg.com 이 여러 개를 한꺼번에 찍으면 막아서 한꺼번에 하던 것(한 번 훑을 때 60개)은 계속 막혀 진척이 없었다.
//   차단기가 열려 있어도 시도하고(실패해도 예전 캡처 그대로), 실패한 제품은 6시간 뒤 다시.
const UPGRADE_EVERY = envInt('REVIEW_UPGRADE_INTERVAL_SEC', 90, 20, 3600) * 1000;
// 동시에 다시 찍는 수 (2026-11-25 사용자 결정: 2개씩). 0 = 멈춤 — envInt 는 0 을 「없음」으로 봐 기본값이 되므로 따로 읽는다
const UPGRADE_CONC = String(process.env.REVIEW_UPGRADE_CONC || '').trim() === '0' ? 0 : envInt('REVIEW_UPGRADE_CONC', 2, 1, 4);
const upgradeTried = new Map();   // slug → 시도한 시각
const upgradeKeys = new Set();
const isGoneRec = (rec) => !!(rec && !rec.shot && /제품 페이지가 없음/.test(rec.shotErr || ''));
// 검토 화면에 보이는 제품 (2026-11-25 사용자 결정): 두 채널 모두 준비됐고, lg.com 컴포넌트 기록이 있는 캡처로 맞춘 것
//   (또는 lg.com 에 제품 페이지가 없어 캡처할 것이 없는 것). 다시 찍어야 하는 것은 찍고 준비가 끝나면 차례로 보인다.
function reviewVisible(p) {
  for (const ch of CHANNELS) {
    const { state, rec } = prepState(p.slug, ch, p);
    if (state !== 'ready' || !rec) return false;
    // 한 화면씩 찍어 붙인 캡처만 (2026-11-25 — 전체 화면 캡처는 찍는 동안 배치가 바뀌어 위치와 어긋날 수 있음: SG 27G550B-B)
    if (!(rec.align && rec.align.mode === 'component' && rec.align.stitched) && !isGoneRec(rec) && !rec.shotLater) return false;
  }
  return true;
}
function upgradeCandidates() {
  const idx = require('./bulk-catalog').productIndex();
  // 순서 (2026-11-25 사용자 결정): 캡처 없음(실패) → lg.com 에 기능 섹션이 보이는 제품 → lg.com 에 기능 섹션이 없는 제품
  //   (lg.com 오류 — 예전 캡처에서 CLIA 이미지를 10% 도 못 찾음: TH 243개, lg.com HTML 에 기능 컴포넌트가 없고 페이지 데이터에만 있음)
  //   기능 섹션을 숨긴 제품(lg-visibility.js)도 여기 — 숨기면 CLIA 이미지가 줄어 이미지 비율로는 알 수 없다
  const lgNoFeature = (x) => !!lgNoFeatureOf(x.p.slug) || !!(x.rec.align && (x.rec.align.images || 0) >= 3 && (x.rec.align.matched || 0) / x.rec.align.images < 0.1);
  //   정상 제품 중 오늘 컴포넌트 기록으로 다시 찍었지만 전체 화면 캡처(full_page)로 찍은 것은 정상 제품 다음 — 한 화면씩 찍어 붙여 다시
  const rank = (x) => (!x.rec.shot ? 0 : lgNoFeature(x) ? 3 : x.rec.align && x.rec.align.mode === 'component' ? 2 : 1);
  return Object.values(idx.products).filter((p) => !p.failed && PREWARM_COUNTRIES.has(p.country) && !p.gone).sort((a, b) => b.crawled_at - a.crawled_at)
    .map((p) => ({ p, ...prepState(p.slug, 'shopee', p) }))
    // 컴포넌트 기록이 없는 캡처(2026-11-25 이전) · 캡처를 못 한 것 (lg.com 에 페이지가 없는 것은 빼고)
    .filter(({ state, rec }) => state === 'ready' && rec && !isGoneRec(rec) && !(rec.shot && rec.align && rec.align.mode === 'component' && rec.align.stitched))
    .sort((a, b) => rank(a) - rank(b)).map((x) => x.p);
}
function upgradeTick() {
  if (!PREWARM || !PREWARM_SHOT || paused || PREWARM_EXISTING_ONLY || !UPGRADE_CONC) return;   // REVIEW_UPGRADE_CONC=0 이면 다시 찍기 멈춤
  for (const k of [...upgradeKeys]) { const j = jobs.get(k); if (!(j && j.state === 'pending')) upgradeKeys.delete(k); }
  if (queue.length || running > upgradeKeys.size) return;   // 다른 준비가 먼저
  try {
    const now = Date.now();
    const cands = upgradeCandidates().filter((x) => !upgradeKeys.has(`${x.slug}|shopee`));
    while (upgradeKeys.size < UPGRADE_CONC) {
      const p = cands.find((x) => now - (upgradeTried.get(x.slug) || 0) > 6 * 3600 * 1000);
      if (!p) return;
      upgradeTried.set(p.slug, now);
      upgradeKeys.add(`${p.slug}|shopee`);
      console.log(`[review] 컴포넌트 기록 다시 찍기 (${upgradeKeys.size}/${UPGRADE_CONC}개씩, 남은 ${cands.length}개): ${p.slug}`);
      enqueue(p.slug, 'shopee', { recapture: true, upgrade: true }, true);
    }
  } catch (e) { console.warn('[review] 컴포넌트 기록 다시 찍기 실패', e.message); }
}
if (PREWARM) setInterval(upgradeTick, UPGRADE_EVERY).unref();
/** 미리 준비: Shopee/Lazada 법인 제품 중 준비 안 됨 · 내용 바뀜인 채널을 미리 준비 차례에 넣는다 (최근 크롤 먼저) */
function prewarm() {
  if (!PREWARM || paused) return 0;
  let n = 0, refills = 0;
  try {
    const idx = require('./bulk-catalog').productIndex();
    // lg.com 에서 사라진 제품 (lg-gone.js)은 준비 · 캡처 확인을 다시 하지 않는다. 예전 캡처 판정(제품 페이지 없음)만 있는 제품은 여기서 표시를 남긴다
    const ps = Object.values(idx.products).filter((p) => !p.failed && PREWARM_COUNTRIES.has(p.country) && !p.gone && !markCaptureGone(p)).sort((a, b) => b.crawled_at - a.crawled_at);
    for (const p of ps) for (const ch of CHANNELS) {
      const j = jobs.get(`${p.slug}|${ch}`);
      // 실패한 준비는 6시간 뒤 다시 — 단, 일시 오류(프로세스 · 스레드 부족, 브라우저 충돌, 연결)는 5분 뒤 (2026-11-24 운영: EAGAIN · KeyboardInterrupt)
      const retryMs = j && j.state === 'error' && isTransientErr(j.error) && (j.tries || 0) <= 3 ? 5 * 60 * 1000 : 6 * 3600 * 1000;
      if (j && (j.state === 'pending' || (j.state === 'error' && Date.now() - j.at < retryMs))) continue;
      const { state, rec } = prepState(p.slug, ch, p);
      // 캡처를 비워 두고 준비한 것(lg.com 이 막던 때) — 차단이 풀렸으면 다시 (1시간 지난 것만, 한 번 훑을 때 최대 40개)
      // 일시 오류(브라우저 · 스레드 부족 · 시간 초과)로 캡처 없이 준비된 것은 5분 뒤에 (2026-11-24 운영: 동시 실행이 많아 「can't start new thread」 · 「Target crashed」)
      const transient = rec && ((!rec.shot && isTransientErr(rec.shotErr)) || (rec.shot && !rec.align && isTransientErr(rec.alignErr)));
      // 막힌 동안에도 채운다 — 차단기가 열려 있으면 준비가 바로 Firecrawl 로 찍는다 (REVIEW_FIRECRAWL_FALLBACK)
      // 요약이 예전 규칙으로 실패한 것도 다시 (규칙이 바뀌면 서버가 새로 만든다 — 같은 규칙으로 실패한 것은 서버가 24시간 기억해 바로 돌려줌)
      const sumRetry = rec && /rule not met/.test(rec.summaryErr || '');
      // 서버가 lg.com 이미지를 못 받은 채 그린 것 — 5분 뒤 다시 준비 (slice-html 이 받아 두고 다시 그린다). 예전 기록은 images_loaded 로
      const imgRetry = rec && (rec.img ? rec.img.sys > 0 && !rec.img.gaveUp : imgSort(null, rec.images_loaded).sys > 0);
      const shotRefill = PREWARM_SHOT && (transient || (!rec.shot && (isBlockErr(rec.shotErr) || movedBack(rec) || /Firecrawl 캡처 실패/.test(rec.shotErr || ''))));   // 캡처 다시 채우기 — 미리 캡처할 때만
      const refill = state === 'ready' && !PREWARM_EXISTING_ONLY && rec && (sumRetry || imgRetry || shotRefill)
        && (FIRECRAWL_FALLBACK || !captureBlocked()) && refills < 40
        && Date.now() - (rec.prepared_at || 0) > (transient || imgRetry ? 5 : 60) * 60 * 1000;
      if (state === 'none' || state === 'stale' || state === 'error' || refill) {
        // 크롤에 섹션이 하나도 없는 제품(lg.com 이 기능 섹션을 보여 주지 않아 lg-visibility 가 모두 숨김 · 스펙도 없음)은 미리 준비하지 않는다 (2026-12-19).
        //   준비해도 늘 「crawl has no page sections」 로 실패한다 — 재배포마다 15개가 실패 로그를 남기며 다시 돌았다. 다시 크롤하면 crawled_at 이 바뀌어 그때 다시 본다
        if (!refill && emptyCrawl(p.slug)) continue;   // 예전에 준비해 둔 기록이 있어도(stale) 같은 크롤로는 늘 실패한다 — 6시간마다 다시 돌던 TH 2개 (2026-12-22)
        enqueue(p.slug, ch, { existingOnly: PREWARM_EXISTING_ONLY }, true); n++;
        if (refill) refills++;
        continue;
      }
    }
    if (PREWARM_SHOT) verifySweep(ps);
  } catch (e) { console.warn('[review] 미리 준비 목록 실패', e.message); }
  if (n) console.log(`[review] 미리 준비 ${n}개 차례에 넣음 (대기 ${queue.length} · 동시 ${BG_CONC}${refills ? ` · 캡처 채우기 ${refills}` : ''})`);
  return n;
}
if (PREWARM) {
  // 시작 직후에는 버킷 → 로컬 동기화가 끝난 뒤에 (없는 제품을 비었다고 보지 않게).
  // whenPulled 는 동기화가 시작되기 전에 부르면 바로 끝나므로(2026-11-24 운영: 첫 훑기가 제품 0개) 30초 뒤에 묻고 최대 30분 기다린다
  setTimeout(async () => {
    await Promise.resolve(store.whenPulled ? store.whenPulled(30 * 60 * 1000) : null).catch(() => {});
    await require('./drain').gate();   // 재배포: 이전 서버가 마무리 중이면 끝난 뒤에 (그 서버가 마친 준비를 다시 하지 않게)
    try { require('./bulk-catalog').invalidate(); } catch (_) {}   // 동기화 중에 만든 빈 제품 색인을 버린다
    prewarm();
    lgVisibilitySweep();   // lg.com 화면에 기능 섹션이 없는 제품 — 기능 섹션 숨기고 다시 준비 (한 번)
  }, 30 * 1000);
  setInterval(prewarm, 10 * 60 * 1000).unref();
}
// 예전 캡처 확인 (2026-11-24): 기록 없이 찍힌 캡처(이 변경 전)가 제품 페이지인지 한 번씩 주소만 확인한다 — 한 번에 하나, 4초쯤.
//   없어진 제품(단종 · 번들)은 lg.com 이 홈으로 보내 홈 화면이 「LG.com」으로 찍혀 있었다 → 그 제품을 다시 준비해 캡처를 뺀다.
const verifyQ = [], verifyDone = new Set();
let verifying = false;
async function verifyPump() {
  if (verifying) return;
  verifying = true;
  try {
    while (verifyQ.length && !paused) {
      const { url, key, slug } = verifyQ.shift();
      try {
        const q = '/api/v1/fullshot?url=' + encodeURIComponent(url);
        let st = await getJ(q);
        if (st.status === 'ready' && st.verified === false) {
          st = await post('/api/v1/fullshot', { url, verify: true, bg: 2 }, 30000);   // 뒤에서 하는 확인 (lg-rate 보통 줄)
          for (let i = 0; i < 60 && st.status === 'pending'; i++) { await sleep(2000); st = await getJ(q); }
        }
        if (st.status === 'gone') {
          console.log(`[review] ${slug}: 예전 lg.com 캡처는 홈 화면 (제품 페이지 없음) → 캡처 빼고 다시 준비`);
          for (const ch of CHANNELS) enqueue(slug, ch, { existingOnly: PREWARM_EXISTING_ONLY }, true);
        }
      } catch (e) { console.warn('[review] 캡처 확인 실패', slug, e.message); }
      verifyDone.add(key);
    }
  } finally { verifying = false; }
}
function verifySweep(ps) {
  for (const p of ps) for (const ch of CHANNELS) {
    const rec = readJson(fileOf(p.slug, ch));
    const key = rec && rec.shot && rec.shot.key;
    if (!key || verifyDone.has(key) || verifyQ.some((x) => x.key === key) || fs.existsSync(path.join(FULLSHOT_DIR, `${key}.json`))) continue;
    verifyQ.push({ url: rec.url, key, slug: p.slug });
  }
  if (verifyQ.length) { console.log(`[review] 예전 lg.com 캡처 주소 확인 ${verifyQ.length}개 차례에 넣음`); verifyPump(); }
}
// 재배포 마무리는 사람이 연 준비만 기다린다 (2026-12-18). 미리 준비(bg) · 예전 캡처 확인은 아무도 기다리지 않고, 새 서버가 다시 차례에 넣는다 —
//   예전엔 미리 준비 하나가 이전 서버를 최대 840초 붙잡아 새 서버의 미리 준비 · 벌크 이어 하기가 그동안 멈췄다
//   (운영 2026-12-18 23:49 배포: 「review 1」 로 14분 마무리, 그 사이 두 서버가 lg.com 자리를 따로 셌다)
require('./drain').register({ name: 'review', pause: () => { paused = true; }, busy: () => running - runningBg });
function queueStats() {
  return { queued: queue.length, queuedBg: queue.filter((q) => q.bg).length, running, runningBg, prewarm: PREWARM ? [...PREWARM_COUNTRIES] : [],
    mode: PREWARM_EXISTING_ONLY ? 'existing' : 'full', conc: BG_CONC,
    lanes: Object.fromEntries(Object.entries(LANES).map(([k, l]) => [k, l.stats()])),
    captureBlockedUntil: captureBlocked() ? breaker.until : 0, captureBlockTrips: breaker.trips };
}

/** 준비 결과 + 사람이 고친 lg.com 범위 */
function readPrep(slug, ch) {
  const rec = readJson(fileOf(slug, ch));
  if (!rec) return null;
  // 캡처 그림 주소에 판(파일 크기)을 붙인다 — 같은 제품을 다시 찍으면 주소가 같아 브라우저가 하루 동안 예전 그림을 보여 주고,
  // 새 위치 기록을 예전 그림 위에 그려 영역이 어긋났다 (2026-11-25 SG 27G550B-B)
  if (rec.shot && rec.shot.key) rec.shot.src = `/media/fullshot/${rec.shot.key}.jpg?v=${rec.shot.bytes || rec.prepared_at || ''}`;
  const c = readJson(cropFile(slug));
  if (rec.shot && c && c.key === rec.shot.key && (!c.bytes || c.bytes === rec.shot.bytes)) {
    rec.shot = { ...rec.shot, top: c.top, bottom: c.bottom, manual: { by: c.by || '', at: c.at } };
  }
  return rec;
}
/** 준비한 뒤 lg.com 을 다시 캡처했는지 (같은 key 에 다른 파일 — 크기로 본다. 로컬에 없으면(재배포 직후) 모른다 → 그대로) */
// 「페이지가 없음」으로 캡처를 뺐는데, 다시 보니 카테고리만 옮긴 같은 제품(2026-11-24 GN-F392PXAK) → 다시 준비해 캡처를 채운다
function movedBack(rec) {
  if (!/페이지가 없음/.test(rec.shotErr || '')) return false;
  const key = require('crypto').createHash('sha1').update(String(rec.url).trim().replace(/\/+$/, '').toLowerCase()).digest('hex').slice(0, 20);
  const m = readJson(path.join(FULLSHOT_DIR, `${key}.json`));
  return !!(m && m.gone && m.final && lastSeg(m.final) === lastSeg(rec.url));
}
const lastSeg = (u) => String(u || '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase().split('/').pop();
function shotChanged(rec) {
  if (!rec.shot || !rec.shot.bytes) return false;
  const m = readJson(path.join(FULLSHOT_DIR, `${rec.shot.key}.json`));
  if (m && m.gone && !(m.final && m.url && lastSeg(m.final) === lastSeg(m.url))) return true;   // 서버 isGone 과 같은 판정 (기한 없음 — 2026-12-19)   // 확인해 보니 홈 화면을 찍은 것 (제품 페이지 없음) → 다시 준비해 캡처를 뺀다
  try { return fs.statSync(path.join(FULLSHOT_DIR, `${rec.shot.key}.jpg`)).size !== rec.shot.bytes; } catch (_) { return false; }
}
function prepState(slug, ch, sum) {
  const j = jobs.get(`${slug}|${ch}`);
  const rec = readJson(fileOf(slug, ch));
  const state = j && j.state === 'pending' ? 'pending' : rec ? (sameSig(rec.sig, sigOf(slug, ch, sum)) && !shotChanged(rec) && (rec.v || 1) >= PREP_V ? 'ready' : 'stale') : j && j.state === 'error' ? 'error' : 'none';
  return { state, job: j || null, rec };
}

router.get('/api/v1/review/list', (req, res) => {
  const idx = require('./bulk-catalog').productIndex();
  const country = String(req.query.country || '').toLowerCase();
  const all = Object.values(idx.products);
  const countries = {};
  for (const p of all) if (!p.gone && !p.failed) countries[p.country] = (countries[p.country] || 0) + 1;
  // lg.com 에서 사라진 제품은 목록에서 빼고 수만 (화면 안내 — lg-gone.js, 2026-12-19)
  const inCountryAll = all.filter((p) => !p.failed && (!country || p.country === country));   // 실패한 크롤은 검토할 것이 없다 (2026-12-24)
  const inCountry = inCountryAll.filter((p) => !p.gone), gone = inCountryAll.length - inCountry.length;
  const shown = req.query.all ? inCountry : inCountry.filter(reviewVisible);
  const products = shown.map((p) => {
    const prep = {};
    for (const ch of CHANNELS) {
      const { state, job, rec } = prepState(p.slug, ch, p);
      prep[ch] = { state, step: job && job.step, error: job && job.error, bg: !!(job && job.bg),
        n: rec ? rec.slices.length : 0, shopeeN: rec ? rec.shopeeN : 0, first: rec && rec.slices[0] ? rec.slices[0].src : '', hash: rec ? rec.hash : '' };
    }
    const a = approvals.status(p.slug);
    return { slug: p.slug, url: p.url, country: p.country, model: p.model, title: p.title, thumb: p.thumb, dv: p.dv, grp: p.grp, crawled_at: p.crawled_at,
      approval: { status: a.status, via: a.via || '', by: a.by || '', at: a.at || 0, comment: a.comment || '', ...(a.self ? { self: true } : {}) }, prep };
  }).sort((a, b) => b.crawled_at - a.crawled_at);
  res.json({ gate: approvals.gateOn(), countries, products, hidden: inCountry.length - shown.length, gone, queue: queueStats() });
});

/** 비교 화면 한 제품 (읽기만 — 준비를 시작하지 않는다). 벌크 공유 링크의 비교 전용 화면도 같은 것 (bulk-share.js) */
// 캡처의 폭 · 높이 (파일 하나에 한 번만 읽는다) — 화면이 조각으로 위에서부터 보여 주게. 못 읽으면 빈 값 → 한 장으로
const dimsOf = new Map();
function shotDims(key, n) {
  const k = `${key}:${n}`;
  if (!dimsOf.has(k)) {
    let d = null; try { d = require('./admin-competitors').jpegSize(fs.readFileSync(path.join(FULLSHOT_DIR, `${key}.jpg`))); } catch (_) {}
    if (dimsOf.size > 2000) dimsOf.clear();
    dimsOf.set(k, d && d.w && d.h ? { w: d.w, h: d.h } : {});
  }
  return dimsOf.get(k);
}
// 비교 자료에는 아직 없지만 서버에 있는 캡처 (2026-12-24): 미리 준비는 캡처를 비워 두므로 (shotLater) 벌크 비교 창이 이것을 먼저 보여 준다.
//   80KB 미만은 lg.com 의 「Access Denied」 화면 (server.js fullshotReady 와 같은 기준) · 제품 페이지가 없다는 판정이면 홈 화면을 찍은 것
function savedShot(url) {
  if (!url || goneOf(url)) return null;
  const key = require('crypto').createHash('sha1').update(String(url).trim().replace(/\/+$/, '').toLowerCase()).digest('hex').slice(0, 20);
  try { const n = fs.statSync(path.join(FULLSHOT_DIR, `${key}.jpg`)).size; return n >= 80 * 1024 ? { key, src: `/media/fullshot/${key}.jpg?v=${n}`, ...shotDims(key, n) } : null; } catch (_) { return null; }
}
function itemView(slug0, ch0) {
  const slug = cleanSlug(slug0), ch = CHANNELS.has(ch0) ? ch0 : 'shopee';
  const p = require('./bulk-catalog').productIndex().products[slug] || cr.productSummary(slug);
  if (!p) return null;
  const { state, job, rec } = prepState(slug, ch);
  return { product: { slug, url: p.url, model: p.model || '', title: p.title, dv: p.dv || '', grp: p.grp || '' }, channel: ch,
    approval: approvals.status(slug), gate: approvals.gateOn(), state, job, data: state === 'ready' || state === 'stale' ? readPrep(slug, ch) : null,
    lgNoFeature: lgNoFeatureOf(slug), lgGone: goneOf(p.url), lgShot: rec && rec.shot && state !== 'pending' ? null : savedShot(p.url) };
}
// 배포하면 서버 디스크가 비워지고 캡처는 버킷에만 남는다 (2026-12-24 운영 확인: 배포 뒤 디스크에서 찾은 캡처 0 개) → 비교 자료에 캡처가 없고 디스크에도 없으면
//   캡처 상태 주소에 묻는다 — 버킷에 있으면 디스크로 가져온다 (server.js fullshotStatus). 찍지 않는다. 못 물으면 디스크에서 본 것 그대로
async function itemViewSaved(slug, ch) {
  const v = itemView(slug, ch);
  if (!v || (v.data && v.data.shot) || v.lgShot || v.lgGone || !v.product.url) return v;
  try {
    const st = await getJ('/api/v1/fullshot?url=' + encodeURIComponent(v.product.url), 10000);
    if (st.status === 'ready') v.lgShot = savedShot(v.product.url) || { key: st.key, src: st.src };
    else if (st.status === 'gone') v.lgGone = goneOf(v.product.url) || { at: 0, final: st.final || '' };
  } catch (_) {}
  return v;
}
// 배포 직후 제품을 버킷에서 다시 받는 동안 (2026-12-24): 이 제품을 먼저 받고, 그래도 늦으면 '제품 없음'이 아니라 '아직 불러오는 중' — 화면이 기다렸다 다시 묻는다
async function loaded(slug, res) {
  if (await store.ensureProduct(cleanSlug(slug))) return true;
  res.set('Retry-After', '3').status(503).json({ error: 'The server is still loading product data. Try again in a minute.', code: 'warming_up' });
  return false;
}
router.get('/api/v1/review/item/:slug', async (req, res) => {
  if (!(await loaded(req.params.slug, res))) return;
  const v = await itemViewSaved(req.params.slug, req.query.channel);
  if (!v) return res.status(404).json({ error: 'product not found' });
  res.json(v);
});
/** 벌크 Review 승인 체크리스트 (2026-12-02): Key features 옆에 보일 것 — 이미 준비된 것만 (lg.com USP 이름 · 카피 차이 수 · 캡처가 있는지). 없으면 빈 값 */
function lgFacts(slug0, ch) {
  const slug = cleanSlug(slug0);
  const p = require('./bulk-catalog').productIndex().products[slug] || cr.productSummary(slug);
  const rec = readPrep(slug, CHANNELS.has(ch) ? ch : 'shopee') || [...CHANNELS].map((c) => readPrep(slug, c)).find(Boolean);
  const usps = rec && Array.isArray(rec.usps) ? rec.usps.map((u) => (typeof u === 'string' ? u : u && u.t)).filter(Boolean).map((u) => String(u).slice(0, 120)).slice(0, 30) : [];
  const withCopy = ((rec && rec.align && rec.align.anchors) || []).filter((a) => a && a.copy);
  const copyDiff = withCopy.length ? withCopy.reduce((n, a) => n + (a.copy.nMissing || 0) + (a.copy.nExtra || 0), 0) : null;
  return { slug, url: (p && p.url) || '', compare: !!(rec && rec.shot), usps, copyDiff };
}
// lg.com 에 제품 페이지가 없다는 판정 (server.js 캡처 기록 gone) — 화면이 마지막 판정 날짜를 보여 주고, 2주 지나면 「오늘 다시 확인」 (2026-12-19)
function goneOf(url) {
  if (!url) return null;
  const key = require('crypto').createHash('sha1').update(String(url).trim().replace(/\/+$/, '').toLowerCase()).digest('hex').slice(0, 20);
  const m = readJson(path.join(FULLSHOT_DIR, `${key}.json`));
  if (!(m && m.gone) || (m.final && m.url && lastSeg(m.final) === lastSeg(m.url))) return null;
  return { at: Number(m.at) || 0, final: m.final || '' };
}
function emptyCrawl(slug) {   // 섹션 0 개이고 lg.com 이 기능 섹션을 안 보여 줘 숨긴 크롤 — 만들 내용이 없다
  const m = readJson(path.join(dirOf(slug), 'mirror.json'));
  return !!(m && m._lg_hidden && Array.isArray(m.sections) && !m.sections.length);
}
// 캡처 판정이 「lg.com 에 제품 페이지 없음」인 제품 → 사라진 제품 표시 (lg-gone.js) 를 남긴다. 반환: 남겼나 (그 제품은 이번 훑기에서 뺀다)
function markCaptureGone(p) {
  const g = goneOf(p.url);
  if (!g) return false;
  try { require('./lg-gone').mark(p.slug, { src: 'capture', why: 'lg.com capture: no product page', final: g.final }); } catch (_) { return false; }
  return true;
}
function lgNoFeatureOf(slug) {   // lg.com 화면에 기능 섹션이 없어 숨긴 제품 (lg-visibility.js)
  const m = readJson(path.join(dirOf(slug), 'mirror.json'));
  return m && m._lg_hidden ? { visible: m._lg_hidden.visible, at: m._lg_hidden.at, hidden: (m._lg_hidden.sections || []).length } : null;
}

// 같은 영역 맞추기 점검용 (읽기만): lg.com 캡처 때 적은 이미지 위치 + CLIA HTML 의 섹션 · 이미지 위치 — 기준점이 맞는지 밖에서 확인 (2026-11-25)
router.get('/api/v1/review/item/:slug/align-debug', async (req, res) => {
  const slug = cleanSlug(req.params.slug), ch = CHANNELS.has(req.query.channel) ? req.query.channel : 'shopee';
  const rec = readJson(fileOf(slug, ch));
  if (!rec) return res.status(404).json({ error: 'not prepared' });
  const out = { slug, channel: ch, hash: rec.hash, shot: rec.shot ? { key: rec.shot.key, w: rec.shot.w, h: rec.shot.h, top: rec.shot.top, bottom: rec.shot.bottom } : null,
    sliceWidth: rec.slices && rec.slices[0] ? rec.slices[0].w : 0, align: rec.align || null, boxes: null, layout: null };
  try {
    if (rec.shot) {
      const shotPath = path.join(FULLSHOT_DIR, `${rec.shot.key}.jpg`);
      let fp = path.join(FULLSHOT_DIR, `${rec.shot.key}.boxes.json`);   // 점검용 — 캡처 파일 크기 확인 없이 기록 그대로
      if (!fs.existsSync(fp)) { const buf = await store.getBuffer(`media-fullshot/${rec.shot.key}.boxes.json`).catch(() => null); if (buf) fs.writeFileSync(fp, buf); else fp = null; }
      if (fp) out.boxes = readJson(fp);
      void shotPath;
    }
    if (rec.shot) {   // 캡처 기록 (언제 · 어떻게 찍었는지)
      let m = readJson(path.join(FULLSHOT_DIR, `${rec.shot.key}.json`));
      if (!m) { const buf = await store.getBuffer(`media-fullshot/${rec.shot.key}.json`).catch(() => null); try { m = buf ? JSON.parse(buf.toString('utf8')) : null; } catch (_) { m = null; } }
      out.shotMeta = m;
    }
    if (req.query.crawl) {   // 크롤 데이터 (lg.com HTML · 섹션별 컴포넌트) — 크롤 데이터만으로 영역 · 카피를 맞출 수 있는지 점검용
      const dir = dirOf(slug);
      // pc_raw.html 은 Firecrawl 로 받을 때만 — 받은 HTML 을 그대로 쓴 크롤은 pc.html 이 원본
      const raw = ['pc_raw.html', 'pc.html'].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
      out.pcRaw = raw ? fs.readFileSync(raw, 'utf8') : null;
      out.pcRawFile = raw ? path.basename(raw) : null;
      const m = readJson(path.join(dir, 'mirror.json'));
      out.mirror = m ? (m.sections || []).map((x) => ({ order: x.order, component_id: x.component_id, component_dom_index: x.component_dom_index, text: x.text,
        media: (x.media || []).map((v) => v.pc_url || v.unified_url || v.mobile_url).filter(Boolean) })) : null;
    }
    if (req.query.lite) { if (out.boxes) out.boxes = { scale: out.boxes.scale, after: !!out.boxes.after, comps: Array.isArray(out.boxes.comps) ? out.boxes.comps.length : 0, items: (out.boxes.items || []).length }; return res.json(out); }
    const lc = path.join(SLICE_CACHE, rec.hash || '_', 'align-layout.json');
    if (!fs.existsSync(lc)) {
      const buf = await store.getBuffer(`media-slices/${rec.hash}/align-layout.json`).catch(() => null);
      if (buf) { fs.mkdirSync(path.dirname(lc), { recursive: true }); fs.writeFileSync(lc, buf); }
    }
    const l = readJson(lc);
    if (l) out.layout = { contentWidth: l.layout && l.layout.contentWidth, secs: (l.secs || []).map((s) => ({ head: s.head, top: s.top, imgs: (s.imgs || []).map((m) => ({ src: m.src, top: m.top, bottom: m.bottom, left: m.left, width: m.width })) })) };
  } catch (e) { out.error = String(e.message).slice(0, 200); }
  res.json(out);
});

router.post('/api/v1/review/item/:slug/prepare', cr.auth, async (req, res) => {
  if (!(await loaded(req.params.slug, res))) return;
  const slug = cleanSlug(req.params.slug), b = req.body || {};
  const ch = CHANNELS.has(b.channel) ? b.channel : 'shopee';
  if (!cr.productSummary(slug)) return res.status(404).json({ error: 'product not found' });
  const { state } = prepState(slug, ch);
  if (state === 'ready' && !b.recapture && !b.force) return res.json({ state });
  const j = enqueue(slug, ch, { recapture: !!b.recapture, ...(b.keepShot && !b.recapture ? { keepShot: true } : {}) });
  res.json({ state: 'pending', job: j });
});

router.post('/api/v1/review/item/:slug/crop', cr.auth, (req, res) => {
  const slug = cleanSlug(req.params.slug), b = req.body || {};
  const recs = [...CHANNELS].map((ch) => readJson(fileOf(slug, ch))).filter((r) => r && r.shot).sort((a, b) => b.prepared_at - a.prepared_at);
  if (!recs.length) return res.status(404).json({ error: 'no capture prepared' });
  const shot = recs[0].shot, fp = cropFile(slug);
  if (b.top == null) {   // 자동 값으로 되돌림
    fs.rmSync(fp, { force: true });
    Promise.resolve(store.removePaths([fp])).catch(() => {});
    return res.json({ ok: true, auto: true });
  }
  const top = Math.round(Number(b.top)), bottom = Math.round(Number(b.bottom));
  if (!Number.isFinite(top) || !Number.isFinite(bottom) || top < 0 || bottom > shot.h || bottom - top < 200) return res.status(400).json({ error: `need 0 ≤ top < bottom ≤ ${shot.h} (at least 200px)` });
  fs.writeFileSync(fp, JSON.stringify({ key: shot.key, bytes: shot.bytes || 0, top, bottom, by: String(b.by || '').slice(0, 120), at: Date.now() / 1000 }));
  store.pushPaths([fp]).catch((e) => console.warn('[review] 버킷 업로드 실패', e.message));
  res.json({ ok: true, top, bottom });
});

// 검토 준비 때 그려 둔 PDP 첫 장 (2026-12-01, 벌크 Check 그리드): 이번 작업에서 새로 그리기 전에 칸에 먼저 보여 준다. 파일이 바뀔 때만 다시 읽는다
const firstCache = new Map();
function firstSlice(slug, ch) {
  const fp = fileOf(cleanSlug(slug), CHANNELS.has(ch) ? ch : 'shopee');
  let st; try { st = fs.statSync(fp); } catch (_) { return ''; }
  const k = fp, c = firstCache.get(k);
  if (c && c.m === st.mtimeMs) return c.v;
  const rec = readJson(fp), v = (rec && rec.slices && rec.slices[0] && rec.slices[0].src) || '';
  firstCache.set(k, { m: st.mtimeMs, v: /^\/media\/slices\/[0-9a-f]{20}\/[\w-]+\.(jpg|png)$/.test(v) ? v : '' });
  return firstCache.get(k).v;
}
module.exports = { router, lgBoxes, prepState, enqueue, captureView, _captureEnd: captureEnd, _jobs: jobs, firstSlice, itemView, itemViewSaved, loaded, lgFacts, _reusable: reusable, _imgSort: imgSort, _imgTries: imgTries, _shotChanged: shotChanged, _goneOf: goneOf, _emptyCrawl: emptyCrawl, lgVisibilityFromShot };
