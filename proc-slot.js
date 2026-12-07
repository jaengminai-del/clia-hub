/**
 * proc-slot.js — 서버 전체 무거운 일(파이썬 · 크로미움) 동시 실행 상한 (2026-12-07, H18)
 *
 * 크롤 · 페이지 생성(ebay_builder.py) · 슬라이스 그리기 · 요약이 각자 따로 프로세스를 띄웠다. 벌크 · /review/ 미리 준비 ·
 * 새 제품 크롤 · 자동 재시도가 겹치면 컨테이너 프로세스 한도에 걸려 띄우다 실패했다
 * (staging 12-07 TikTok TH 133행: spawn python3 EAGAIN · can't start new thread · Chromium 실행 불가 → 행 116개 '실패').
 * 여기서는 띄우기 전에 줄을 선다 — 띄우다 실패하지 않게.
 *
 *   무게(weight): 그리기 · 크롤 3 (크로미움 + 파이썬, 그리기 하나에 프로세스 약 12), 캡처 2, 페이지 생성 · 요약 · 묶음 1
 *   상한 PROC_BUDGET (기본 24, 4~96) — 그리기 6 + 크롤 2 = 24 가 지금까지 버틴 조합 (bulk-jobs.js SLICE_CONC · CRAWL_CONC 주석)
 *   몰림: 어디선가 자원 부족 오류가 나면(pressure) 60초 동안 상한을 반으로 — 그동안 새 일은 줄에서 기다린다
 *   줄 순서: prio 작은 것 먼저(같으면 들어온 순서). 사람이 기다리는 일(빌더 · /review/ 열기)은 prio 0, 벌크는 1, 뒤에서 하는 일은 2
 */
const BUDGET = Math.max(4, Math.min(96, parseInt(process.env.PROC_BUDGET, 10) || 24));
const WEIGHT = { slice: 3, crawl: 3, shot: 2, build: 1, summary: 1, bundle: 1, other: 1 };
const COOL_MS = 60 * 1000;

let used = 0, seq = 0, cutUntil = 0, lastSys = 0, sysCount = 0;
const q = [];
const cap = () => (Date.now() < cutUntil ? Math.max(WEIGHT.slice, Math.floor(BUDGET / 2)) : BUDGET);
let timer = null;
function pump() {
  while (q.length) {
    const job = q[0];
    // 한 일의 무게가 상한보다 커도(상한이 작게 잡힌 경우) 아무것도 돌지 않을 때는 들여보낸다 — 영원히 기다리지 않게
    if (used > 0 && used + job.w > cap()) break;
    q.shift();
    used += job.w;
    job.go();
  }
  // 줄이 남았는데 반으로 줄인 상한 때문이면, 풀리는 시각에 다시 본다
  if (q.length && Date.now() < cutUntil && !timer) {
    timer = setTimeout(() => { timer = null; pump(); }, cutUntil - Date.now() + 10);
    timer.unref?.();
  }
}
// 자리를 잡고 fn 을 돌린다. fn 이 끝나면(성공 · 실패) 자리를 돌려준다
function run(kind, fn, prio = 1) {
  const w = WEIGHT[kind] || 1;
  return new Promise((ok, no) => {
    const job = { w, prio, seq: seq++, go: () => {
      let done = false;
      const release = () => { if (done) return; done = true; used -= w; pump(); };
      Promise.resolve().then(fn).then((v) => { release(); ok(v); }, (e) => { if (isResource(e)) pressure(kind, e); release(); no(e); });
    } };
    const i = q.findIndex((x) => x.prio > prio || (x.prio === prio && x.seq > job.seq));
    if (i < 0) q.push(job); else q.splice(i, 0, job);
    pump();
  });
}
// 띄우기 · 실행 중 자원이 모자란 오류 (자원 부족 — 다시 하면 되는 것)
const RESOURCE = /EAGAIN|EMFILE|ENFILE|ENOMEM|Resource temporarily unavailable|can't start new thread|cannot allocate memory|Chromium을 실행할 수 없|Failed to launch|browser has been closed|Target (page, context or browser )?(has been )?closed/i;
const isResource = (e) => RESOURCE.test(String((e && (e.message || e)) || ''));
function pressure(kind, e) {
  const now = Date.now();
  if (now - lastSys > COOL_MS) sysCount = 0;
  sysCount++; lastSys = now;
  if (now >= cutUntil) console.warn(`[proc-slot] 자원 부족 (${kind}) — 60초 동안 동시 상한 ${BUDGET} → ${Math.floor(BUDGET / 2)}: ${String(e && (e.message || e)).slice(0, 120)}`);
  cutUntil = now + COOL_MS;
}
// 최근 자원 부족이 없는지 — 시스템 실패를 다시 하기 전에 잠잠해질 때까지 기다린다 (bulk-jobs.js)
const quietFor = (ms) => Date.now() - lastSys >= ms;
async function waitQuiet(ms = 30 * 1000, maxMs = 10 * 60 * 1000) {
  const end = Date.now() + maxMs;
  while (!quietFor(ms) && Date.now() < end) await new Promise((r) => setTimeout(r, 2000).unref?.());
}
const stats = () => ({ used, queued: q.length, cap: cap(), budget: BUDGET, lastSys, sysCount });
const _reset = () => { used = 0; q.length = 0; cutUntil = 0; lastSys = 0; sysCount = 0; };

module.exports = { run, pressure, isResource, quietFor, waitQuiet, stats, BUDGET, WEIGHT, _reset };
