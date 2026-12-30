/**
 * lg-rate.js — lg.com 으로 나가는 요청 전체의 속도 상한 (2026-12-14, 강재영 선임 메일 — CLIA-Bot 화이트리스트 조건 「초당 10회를 넘지 말 것」)
 *
 * 이 서버(Node)와 서버가 띄운 파이썬(크롤 · 슬라이스 · 일꾼)이 lg.com · LG 이미지 호스트에 보내는 요청은 모두 여기서 순서를 받는다.
 *   - 속도: 어떤 1초 창에서도 시작이 LG_RATE(기본 8, 1~10) 개를 넘지 않는다 (미끄러지는 창) + 시작 사이 최소 1000/LG_RATE ms (고르게)
 *   - 동시: 끝나지 않은 요청이 LG_RATE_CONC(기본 6) 개를 넘지 않는다
 *   - 429 · 503 (· 403 막힘): 모두 잠깐 쉰다 — Retry-After 가 있으면 그만큼, 없으면 5 → 10 → 20 → 40 → 60초. 성공하면 다시 처음부터
 *   - 다른 프로세스(파이썬): 같은 서버의 /api/v1/lg-slot (127.0.0.1 · 내부 머리만) 으로 줄을 선다 — lg_rate.py
 *     → 숫자는 이 한 프로세스가 센다. 운영 clia-hub 는 복제본 1 (Railway multiRegionConfig numReplicas 1, 2026-12-14 확인).
 *       복제본을 늘리면 각자 따로 세니 LG_RATE 를 복제본 수로 나눠야 한다 (예: 2개면 LG_RATE=4).
 *
 *   - 한 화이트리스트 = 한 줄 (2026-12-19 장혁님 「ip는 정해져있고 각자 하면 누적 되니 총 호출 개수를 통합해야해」):
 *     lg.com 은 고정 IP 3개를 합쳐 초당 10회로 본다. 그래서 숫자는 운영 서버 하나만 센다 — 다른 CLIA 프로세스는 운영 서버의 줄에 선다(gate).
 *       · 스테이징 등: LG_GATE_URL=https://clia.lge-d2c.com + LG_GATE_TOKEN → 언제나 운영 줄. 운영에 닿지 못하면 lg.com 에 보내지 않는다(오류)
 *       · 재배포 중 이전 서버: SIGTERM 뒤 PUBLIC_BASE_URL(= 새 서버) 의 줄에 선다 (LG_GATE_TOKEN 이 있을 때). 닿지 못하면 예전처럼 제 줄
 *         (그때는 새 서버가 10 − LG_RATE 만 쓴다 — drain.sharing)
 *       운영 서버는 /api/v1/lg-slot 을 x-clia-gate-token 이 맞는 요청에게도 연다
 *   acquire(opts?)        → release(status?, retryAfter?)  — 줄을 서고, 끝나면 반드시 release
 *                           opts.low: 낮은 우선순위 (디자이너 앱 — lg-proxy.js). 상한(초당 · 동시)은 보통 줄과 같은 숫자를 함께 센다.
 *                             보통 줄이 비었으면 바로. 보통 줄이 차 있어도 굶지 않게 (2026-12-15 운영: 크롤 · 캡처가 줄을 늘 채워 lowStarted 0):
 *                             1초 창마다 LG_RATE_LOW_SHARE(기본 1)개는 낮은 줄이 먼저 — 오래 기다린 요청(LG_RATE_LOW_AGE_MS, 기본 8초)은 +1개까지.
 *                             동시에는 LG_RATE_LOW_CONC(기본 2)개까지 → 바쁠 때 크롤 · 벌크 몫은 초당 8 중 약 7
 *                           opts.high: 사람이 화면에서 기다리는 요청 (벌크 Check 업로드의 사이트맵 · 페이지 확인 — 2026-12-18).
 *                             보통 줄보다 먼저 (속도 · 동시 상한은 그대로 함께 센다). 운영 2026-12-18: PDP Clinic 미리 준비 캡처가
 *                             페이지마다 lg.com 하위 요청 수백 개로 보통 줄을 늘 채워, 업로드 60행의 페이지 확인이 25분 넘게 걸렸다
 *                           opts.signal: AbortSignal — 자리를 받기 전에 abort 되면 줄에서 빠진다 (자리를 쓰지 않는다)
 *                           opts.maxWaitMs: 그 안에 자리를 못 받으면 줄에서 빠지고 queueTimeout 오류 (빠진 요청은 lg.com 에 가지 않는다)
 *   run(url, fn)          → fn() 을 줄 안에서 (결과의 status · headers 를 보고 쉬기)
 *   isLgHost(url)         → lg.com · *.lg.com · LG 이미지 호스트
 *   UA                    → 화이트리스트에 등록된 User-Agent (모든 경로가 이것을 쓴다)
 *   stats()               → 시작 수 · 기다린 시간 · 쉰 시간 · 최근 1초 최대
 */
const UA = 'Mozilla/5.0 (compatible; CLIA-Bot/1.0; +https://clia.lge-d2c.com)';
const clampInt = (v, d, a, b) => Math.max(a, Math.min(b, parseInt(v, 10) || d));
// 재배포 겹침 (2026-12-19): Railway 는 새 서버를 켠 뒤에 이전 서버를 끄고, 이전 서버는 하던 일을 마칠 때까지(drain.js) 더 돈다.
//   두 서버가 각자 LG_RATE 를 세면 그 사이 lg.com 이 받는 수가 최대 2배(16/s)가 된다. 그래서 새 서버는 이전 서버가 있을 수 있는 동안
//   (켜진 뒤 1분 · 이전 서버의 마무리 표시가 살아 있는 동안 — drain.sharing()) 10 − LG_RATE 개(기본 2)만 쓴다 → 합쳐도 초당 10 이하
const WHITELIST_MAX = 10;
const cfg = () => {
  let rate = clampInt(process.env.LG_RATE, 8, 1, 10);
  try { if (require('./drain').sharing()) rate = Math.max(1, Math.min(rate, WHITELIST_MAX - rate)); } catch (_) {}
  return { rate, conc: clampInt(process.env.LG_RATE_CONC, 6, 1, 16) };
};
// 1초 창에 여유 100ms: 네트워크 지연이 요청마다 달라도 lg.com 이 받는 쪽에서 어떤 1초에도 LG_RATE 개를 넘지 않게
const WIN = 1000 + 100;
// 되돌리기 스위치: LG_UA=chrome 이면 UA 는 그대로 둔다(속도 상한은 그대로) — 화이트리스트 IP 밖에서 돌 때 등
const botUa = () => !/^(chrome|browser|keep)$/i.test(String(process.env.LG_UA || 'bot').trim());
// LG 의 페이지 · 이미지 · 에셋 호스트. lg.com · lge.com 하위는 모두. 그 밖의 LG 에셋 호스트는 LG_RATE_HOSTS(쉼표)로 더한다
const EXTRA = () => String(process.env.LG_RATE_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
function isLgHost(u) {
  let h; try { h = new URL(String(u)).hostname.toLowerCase(); } catch (_) { return false; }
  if (h === 'lg.com' || h.endsWith('.lg.com') || h === 'lge.com' || h.endsWith('.lge.com')) return true;   // lge.com = LG 동영상 · 에셋 호스트도 같이 센다
  return EXTRA().some((x) => h === x || h.endsWith('.' + x));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const starts = [];   // 최근 1초 안의 시작 시각 (오름차순)
let active = 0, restUntil = 0, strikes = 0;
let otherRestUntil = 0, otherStrikes = 0;   // 스테이징이 막힌 것(403)은 스테이징만 쉰다 (2026-12-23) — 나가는 IP 가 달라 운영이 막힌 것이 아니다
const q = [];    // 보통 (크롤 · 벌크 · 슬라이스 …)
const ql = [];   // 낮음 (디자이너 앱 — lg-proxy.js)
const qh = [];   // 높음 (사람이 기다리는 요청 — 벌크 Check, 2026-12-18)
const qo = [];   // 다른 서버 (스테이징) — 운영의 어떤 줄에도 기다리는 것이 없을 때만 (2026-12-22 사용자: 「같이 쓰지만 운영이 순서가 먼저야」)
let lowActive = 0, otherActive = 0;
const otherConc = () => clampInt(process.env.LG_RATE_OTHER_CONC, 2, 1, 16);   // 스테이징이 자리를 쥔 채 멈춰도 운영 몫(6 중 4)은 남게
const lowConc = () => clampInt(process.env.LG_RATE_LOW_CONC, 2, 1, 16);
const lowShare = () => clampInt(process.env.LG_RATE_LOW_SHARE, 1, 1, 5);          // 1초 창마다 낮은 줄이 먼저 가는 수 (보통 줄이 차 있어도)
const lowAgeMs = () => clampInt(process.env.LG_RATE_LOW_AGE_MS, 8000, 100, 600000); // 이만큼 기다린 낮은 요청은 창마다 +1 (lg-proxy 줄 대기 상한 10초 전에 — 바쁠 때 크롤 몫을 지키려고 늦게)
const lowStarts = [];   // 최근 1초 창 안의 낮은 줄 시작 시각
const recent = { normal: [], low: [] };   // 최근 1분 시작 시각 (stats)
const st = { started: 0, waitedMs: 0, restMs: 0, rests: 0, maxInWindow: 0, lowStarted: 0, lowWaitedMs: 0, lowMaxWaitMs: 0, lowExpired: 0, since: Date.now() };
let timer = null;
const now = () => Date.now();
function prune(t) {
  while (starts.length && t - starts[0] >= WIN) starts.shift();
  while (lowStarts.length && t - lowStarts[0] >= WIN) lowStarts.shift();
  for (const a of [recent.normal, recent.low]) while (a.length && t - a[0] >= 60000) a.shift();
}
// 다음은 낮은 줄인가: 보통 줄이 비었으면 · 이번 창의 낮은 몫이 남았으면 (오래 기다렸으면 +1)
function lowNext(t) {
  if (!ql.length || lowActive >= lowConc()) return false;
  if (!q.length && !qh.length) return true;
  const share = lowShare() + (t - ql[0].at >= lowAgeMs() ? 1 : 0);
  return lowStarts.length < share;
}
function pump() {
  timer = null;
  const { rate, conc } = cfg();
  for (;;) {
    const own = q.length || qh.length || (ql.length && lowActive < lowConc());
    if (!own && !(qo.length && otherActive < otherConc())) return;
    const t = now();
    const until = own ? restUntil : Math.max(restUntil, otherRestUntil);
    if (t < until) { schedule(until - t); return; }
    prune(t);
    if (starts.length >= rate) { schedule(WIN - (t - starts[0]) + 1); return; }
    // 고르게: 시작 사이 최소 1000/rate ms — 창 경계에서 몰아 보내면 lg.com 이 받는 시각(네트워크 지연이 다르다)으로는 1초에 더 많이 보일 수 있다
    const gap = Math.ceil(WIN / rate), last = starts.length ? starts[starts.length - 1] : -Infinity;
    if (t - last < gap) { schedule(gap - (t - last)); return; }
    if (active >= conc) return;   // release 가 다시 부른다
    const w = !own ? qo.shift() : lowNext(t) ? ql.shift() : (qh.shift() || q.shift());
    if (!w) return;
    if (w.timer) clearTimeout(w.timer);
    starts.push(t); active++; st.started++;
    if (w.low) { lowActive++; lowStarts.push(t); recent.low.push(t); st.lowStarted++; st.lowWaitedMs += t - w.at; st.lowMaxWaitMs = Math.max(st.lowMaxWaitMs, t - w.at); }
    else recent.normal.push(t);
    if (w.other) { otherActive++; st.otherStarted = (st.otherStarted || 0) + 1; }
    st.maxInWindow = Math.max(st.maxInWindow, starts.length);
    minute.started++; minute.maxInWindow = Math.max(minute.maxInWindow, starts.length);
    st.waitedMs += t - w.at;
    w.go();
  }
}
function schedule(ms) { if (timer) return; timer = setTimeout(pump, Math.max(1, ms)); }   // 기다리는 요청이 있는 동안은 살아 있게 (unref 하지 않는다)

// 1분마다 lg.com 요청 수 · 가장 바쁜 1초 · 막힘을 로그에 (2026-12-19) — 화이트리스트 상한(고정 IP 3개 합쳐 초당 10)을 넘었는지
//   로그로 확인할 수 있게. 예전엔 숫자가 메모리(/api/v1/lg-slot/stats)에만 있어 운영 403 때 속도 탓인지 알 수 없었다. 요청이 없던 분은 쓰지 않는다
const minute = { started: 0, maxInWindow: 0 };
function minuteLine() {
  if (!Object.values(minute).some(Boolean)) return null;
  const line = `[lg-rate] 1분: lg.com 요청 ${minute.started} · 가장 바쁜 1초 ${minute.maxInWindow}/${cfg().rate}` +
    ['403', '429', '503', '스테이징 403', '스테이징 429', '스테이징 503'].map((k) => (minute[k] ? ` · ${k} ${minute[k]}` : '')).join('');
  for (const k of Object.keys(minute)) minute[k] = 0;
  return line;
}
if (process.env.NODE_ENV !== 'test') { const t = setInterval(() => { const l = minuteLine(); if (l) console.log(l); }, 60000); if (t.unref) t.unref(); }

function rest(ms) {
  restUntil = Math.max(restUntil, now() + ms);
  st.rests++; st.restMs += ms;
}
// 상태를 보고 쉬기: 429 · 503 · 막힌 403 → 모두 쉰다 (Retry-After 우선, 최대 120초)
//   other(스테이징): 403 은 스테이징 줄만 쉰다. 429 · 503 은 속도 · lg.com 쪽 문제라 모두 쉰다. 막힘 횟수는 따로 센다 (스테이징의 성공이 운영의 횟수를 지우지 않게)
function note(status, retryAfter, other = false) {
  const s = Number(status) || 0;
  if (s === 429 || s === 503 || s === 403) {
    const k = other ? `스테이징 ${s}` : s, n = Math.min((other ? otherStrikes : strikes) + 1, 5);
    minute[k] = (minute[k] || 0) + 1;
    if (other) otherStrikes = n; else strikes = n;
    if (n === 3 && !other) console.warn(`[lg-rate] lg.com ${s} 이 연달아 3번 — 쉬는 시간을 늘린다 (최대 60초). 403 이 이어지면 lg.com 이 이 서버의 IP 를 막은 것`);
    let ms = [5, 10, 20, 40, 60][n - 1] * 1000;
    const ra = retryAfter == null ? NaN : /^\d+$/.test(String(retryAfter).trim()) ? +retryAfter * 1000 : Date.parse(retryAfter) - now();
    if (Number.isFinite(ra) && ra > 0) ms = Math.min(120000, Math.max(ra, 1000));
    if (other && s === 403) otherRestUntil = Math.max(otherRestUntil, now() + ms); else rest(ms);
  } else if (s >= 200 && s < 400) { if (other) otherStrikes = 0; else strikes = 0; }
}

// ── 막힘 기록: 이 서버가 나가는 IP (2026-12-22) ──
//   운영에서 같은 코드 · 같은 속도인데 새 컨테이너마다 갈렸다 (12-19~22: 12대 중 5대가 켜져 있는 동안 모든 요청 403, 나머지는 403 0건).
//   LG 에 보낸 고정 IP 3개로 나가는지 보려고 출구 IP 를 로그에 — 시작할 때 한 번, 이 서버의 요청이 연달아 BLOCK_SAY 번 막히면 주소 · UA 와 함께
//   (IP 를 새로 확인한다: 출구 IP 가 여럿이면 바뀔 수 있다. 10분에 한 번까지). LG_EGRESS_IPS(쉼표 — LG 에 보낸 IP)가 있으면 맞는지도 적는다.
//   확인은 api.ipify.org (lg.com 아님). 로그만 — 속도 · 쉬기는 바꾸지 않는다
const BLOCK_SAY = 3, SAY_EVERY = 10 * 60 * 1000;
const blockLog = { n: 0, urls: [], saidAt: 0 };
const egress = { ip: () => require('./lg-probe').egressIp() };   // 시험에서 바꿔 끼운다
const plainUrl = (u) => { try { const x = new URL(String(u)); return (x.origin + x.pathname).slice(0, 200); } catch (_) { return '?'; } };   // 물음표 뒤는 적지 않는다
async function egressLine(why) {
  if (require('./lg-relay').on()) { const l = `[egress] ${why}: 전용 IP 중계로 나감`; console.log(l); return l; }   // IP 대조는 lg-relay.js 가 중계마다
  const ip = await Promise.resolve().then(egress.ip).catch(() => null), want = String(process.env.LG_EGRESS_IPS || '').split(',').map((x) => x.trim()).filter(Boolean);
  const bad = !!ip && want.length > 0 && !want.includes(ip);
  const line = `[egress] ${why}: 출구 IP ${ip || '모름 (ipify 실패)'}${!ip ? '' : !want.length ? ' — LG_EGRESS_IPS 없음, 대조 못 함' : bad ? ' — ⚠ LG 허용 IP 아님' : ' — LG 허용 IP 맞음'}`;
  (bad ? console.warn : console.log)(line);
  return line;
}
/** 이 서버가 보낸 요청의 결과 (다른 서버가 맡긴 자리는 부르지 않는다 — 출구 IP 가 다르다) */
function sawStatus(status, url) {
  const s = Number(status) || 0;
  if (s) require('./system-status').lgSeen(s, s === 403 || s === 429 ? blockLog.n + 1 : 0);   // 어드민 시스템 현황
  if (s !== 403 && s !== 429) { if (s >= 200 && s < 500) { blockLog.n = 0; blockLog.urls.length = 0; require('./lg-restart').opened(); } return null; }   // 404 도 lg.com 에 닿은 것 — 막힘이 아니다
  blockLog.n++;
  blockLog.urls.push(`${s} ${url ? plainUrl(url) : '(주소 모름)'}`); if (blockLog.urls.length > BLOCK_SAY) blockLog.urls.shift();
  if (s === 403 && blockLog.n >= BLOCK_SAY) { if (require('./lg-relay').on()) require('./lg-relay').check(); else require('./lg-restart').blocked(); }   // 막힌 IP 를 받았으면 다시 배포 (LG_RESTART_TOKEN 이 있을 때만)
  if (blockLog.n < BLOCK_SAY || now() - blockLog.saidAt < SAY_EVERY) return null;
  blockLog.saidAt = now();
  return egressLine(`lg.com 이 연달아 ${blockLog.n}번 막음 · UA ${botUa() ? UA : '브라우저 (LG_UA=chrome)'} · ${blockLog.urls.join(' · ')}`);
}

// ── 한 줄 (gate) ──
const gateToken = () => String(process.env.LG_GATE_TOKEN || '').trim();
let gateLast = '';   // 'remote' | 'local' — 재배포 중 이전 서버가 새 서버의 줄을 쓰고 있는지 (drain.js 가 마무리 표시에 적는다)
/** 이 프로세스가 설 줄: { url, strict } — 없으면 제 줄 */
function gateOf() {
  const own = String(process.env.LG_GATE_URL || '').trim().replace(/\/+$/, '');
  if (own && gateToken()) return { url: own, strict: true };
  const pub = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  let draining = false; try { draining = require('./drain').isDraining(); } catch (_) {}
  if (draining && pub && gateToken()) return { url: pub, strict: false };
  return null;
}
// 운영 줄에 JSON POST — 자리를 받을 때까지 몇 분 기다릴 수 있어 시간 제한 없는 http(s) 로 (fetch 는 머리 5분 제한)
function gatePost(url, body, signal) {
  return new Promise((resolve, reject) => {
    const u = new URL(url), mod = u.protocol === 'https:' ? require('https') : require('http');
    const data = Buffer.from(JSON.stringify(body));
    const req = mod.request(u, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': data.length, 'x-clia-gate-token': gateToken() } }, (res) => {
      const bufs = []; res.on('data', (b) => bufs.push(b));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(Object.assign(new Error(`lg.com gate HTTP ${res.statusCode}`), { gate: true }));
        try { resolve(JSON.parse(Buffer.concat(bufs).toString('utf8') || '{}')); } catch (e) { reject(Object.assign(e, { gate: true })); }
      });
    });
    req.on('error', (e) => reject(Object.assign(e, { gate: true })));
    if (signal) {
      const stop = () => { req.destroy(); reject(Object.assign(new Error('lg.com queue wait aborted'), { aborted: true })); };
      if (signal.aborted) return stop();
      signal.addEventListener('abort', stop, { once: true });
      req.on('close', () => signal.removeEventListener('abort', stop));
    }
    req.end(data);
  });
}
async function acquireGate(g, o) {
  const signals = [o.signal, Number(o.maxWaitMs) > 0 ? AbortSignal.timeout(Number(o.maxWaitMs)) : null].filter(Boolean);
  const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
  let r;
  try { r = await gatePost(g.url + '/api/v1/lg-slot', { low: !!o.low, high: !o.low && !!o.high, ...(g.strict ? {} : { drain: true }) }, signal); }
  catch (e) {
    if (e.aborted && o.signal && o.signal.aborted) throw e;
    if (e.aborted) throw Object.assign(new Error(`lg.com queue wait over ${o.maxWaitMs}ms`), { queueTimeout: true });
    throw e;
  }
  gateLast = 'remote'; st.gateStarted = (st.gateStarted || 0) + 1;
  let done = false;
  return (status, retryAfter, url) => {
    if (done) return; done = true;
    sawStatus(status, url);
    gatePost(g.url + '/api/v1/lg-slot/done', { id: r.id, status: status == null ? null : status, retryAfter: retryAfter == null ? null : String(retryAfter) })
      .catch(() => {});   // 못 돌려주면 운영 줄이 90초 뒤 저절로 돌려받는다
  };
}

/** 줄을 선다 → release(status?, retryAfter?, url?) 를 꼭 부른다 (두 번 불러도 한 번만). opts.low: 낮은 우선순위 줄 · opts.maxWaitMs: 기다림 상한 */
async function acquire(opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const g = gateOf();
  if (g) {
    try { return await acquireGate(g, o); }
    catch (e) {
      if (!e.gate || g.strict) throw e;   // 스테이징: 운영 줄에 닿지 못하면 lg.com 에 보내지 않는다
      if (gateLast !== 'local') console.warn('[lg-rate] 새 서버의 줄에 닿지 못함 — 이 서버의 줄로', e.message);
      gateLast = 'local';
    }
  }
  return acquireLocal(o);
}
function acquireLocal(o) {
  const other = !!o.other, low = !other && !!o.low, high = !other && !low && !!o.high, maxWait = Number(o.maxWaitMs) || 0;
  return new Promise((resolve, reject) => {
    const line = other ? qo : low ? ql : high ? qh : q;
    const w = { at: now(), low, other, go: () => {
      let done = false;
      resolve((status, retryAfter, url) => {
        if (done) return; done = true;
        active--; if (low) lowActive--; if (other) otherActive--;
        if (status != null) note(status, retryAfter, other);
        if (!o.remote) sawStatus(status, url);
        pump();
      });
    } };
    if (maxWait > 0) {
      w.timer = setTimeout(() => {   // 아직 줄에 있으면 빠진다 — lg.com 에 가지 않는다
        const i = line.indexOf(w);
        if (i < 0) return;
        line.splice(i, 1);
        if (low) st.lowExpired++;
        reject(Object.assign(new Error(`lg.com queue wait over ${maxWait}ms`), { queueTimeout: true, waitedMs: now() - w.at }));
        pump();
      }, maxWait);
    }
    if (o.signal) {   // 부른 쪽이 그만 기다림(예: 파이썬 캡처가 닫혀 연결을 끊음) — 줄에서 빠진다. 자리(초당 상한)를 쓰지 않는다 (2026-12-18)
      const drop = () => {
        const i = line.indexOf(w);
        if (i < 0) return;
        line.splice(i, 1);
        if (w.timer) clearTimeout(w.timer);
        st.dropped = (st.dropped || 0) + 1;
        reject(Object.assign(new Error('lg.com queue wait aborted'), { aborted: true }));
        pump();
      };
      if (o.signal.aborted) { drop(); return; }
      o.signal.addEventListener('abort', drop, { once: true });
    }
    line.push(w);
    pump();
  });
}
async function run(fn, opts) {
  const release = await acquire(opts);
  try {
    const r = await fn();
    const ra = r && r.headers && (typeof r.headers.get === 'function' ? r.headers.get('retry-after') : r.headers['retry-after']);
    release(r && (r.status || r.statusCode), ra);
    return r;
  } catch (e) { release(); throw e; }
}
function stats() {
  const t = now(); prune(t); const { rate, conc } = cfg();
  return { ...st, rate, conc, lowConc: lowConc(), lowShare: lowShare(), lowAgeMs: lowAgeMs(), active, lowActive, queued: q.length, highQueued: qh.length, lowQueued: ql.length, otherActive, otherQueued: qo.length,
    lowAvgWaitMs: st.lowStarted ? Math.round(st.lowWaitedMs / st.lowStarted) : 0, lowOldestWaitMs: ql.length ? t - ql[0].at : 0,
    lastMinute: { normal: recent.normal.length, low: recent.low.length }, inWindow: starts.length, restingMs: Math.max(0, restUntil - t), otherRestingMs: Math.max(0, otherRestUntil - t) };
}
function _reset() {
  Object.assign(blockLog, { n: 0, urls: [], saidAt: 0 });
  for (const k of Object.keys(minute)) minute[k] = 0;
  for (const w of [...q, ...ql, ...qo]) if (w.timer) clearTimeout(w.timer);
  starts.length = 0; lowStarts.length = 0; recent.normal.length = 0; recent.low.length = 0; q.length = 0; qh.length = 0; ql.length = 0; qo.length = 0; lowActive = 0; otherActive = 0; active = 0; restUntil = 0; strikes = 0; otherRestUntil = 0; otherStrikes = 0;
  Object.assign(st, { started: 0, waitedMs: 0, restMs: 0, rests: 0, maxInWindow: 0, lowStarted: 0, lowWaitedMs: 0, lowMaxWaitMs: 0, lowExpired: 0, since: now() });
}

// ── 이 프로세스의 모든 fetch 가 lg.com 으로 갈 때 자동으로 줄을 선다 (부르는 곳을 하나하나 고치지 않아도 빠지지 않게) ──
let installed = false;
const HELD = 'x-clia-lg-slot-held';
const LOW = 'x-clia-lg-low';   // 부른 쪽이 낮은 우선순위로 (catalog.js) — lg.com 으로는 보내지 않는다
const HIGH = 'x-clia-lg-high';   // 부른 쪽이 높은 우선순위로 (벌크 Check — lg-fetch.js plain) — lg.com 으로는 보내지 않는다
function install() {
  if (installed) return; installed = true;
  if (process.env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT && process.env.RAILWAY_ENVIRONMENT_ID) { const t = setTimeout(() => egressLine('시작'), 5000); if (t.unref) t.unref(); }   // 배포된 서버만
  const f0 = globalThis.fetch;
  if (typeof f0 === 'function') {
    globalThis.fetch = async function lgRateFetch(input, init) {
      const url = typeof input === 'string' ? input : input && (input.url || input.href) || '';
      if (!isLgHost(url)) return f0.call(this, input, init);
      const relay = require('./lg-relay');
      const h = new Headers((init && init.headers) || (input && input.headers) || undefined);
      const held = h.get(HELD) === '1'; h.delete(HELD);   // 부른 쪽이 이미 acquire() 로 자리를 잡았다 (응답 시간만 재려고 — lg-probe.js)
      const low = h.get(LOW) === '1'; h.delete(LOW);
      const high = h.get(HIGH) === '1'; h.delete(HIGH);
      if (botUa()) { h.set('User-Agent', UA); for (const k of ['sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform']) h.delete(k); }
      // 중계가 켜졌으면 http 주소도 https 로 (http 로 시작하면 옮겨 간 뒤까지 Railway IP 로 나간다). Request 객체로 부르는 곳은 없다
      const send = () => (relay.on() && (typeof input === 'string' || input instanceof URL) ? relay.fetchVia(String(url).replace(/^http:/i, 'https:'), { ...(init || {}), headers: h }) : f0.call(this, input, { ...(init || {}), headers: h }));
      if (held) return send();
      const release = await acquire({ low, high });
      try { const r = await send(); release(r.status, r.headers.get('retry-after'), url); return r; }
      catch (e) { release(); throw e; }
    };
  }
}
// http(s).get · request 를 lg.com 에 직접 쓰는 곳은 없게 한다 (동기 API 라 줄을 세울 수 없다) — tests/lg-rate.test.cjs 가 코드를 훑어 막는다

// ── Puppeteer 페이지: 그 페이지가 lg.com 에 보내는 요청 전부(문서 · 이미지 · CSS · JS · 페이지 안 fetch) ──
//   page.goto 전에 부른다. skip(req) 가 참이면 막는다(abort — lg.com 에 가지 않으니 세지 않는다)
// lg.com 정적 파일(JS · CSS · 글꼴 · 그림)을 페이지끼리 나눠 쓴다 (2026-12-18, crawler-py/lg_rate.py AssetCache 와 같은 규칙).
//   Puppeteer 페이지마다 브라우저 캐시가 비어 있어 lg.com 제품 페이지 하나에 JS · 글꼴 · 공용 그림을 다시 받았다 (페이지당 190~230 요청 중 80개쯤이 같은 주소).
//   한 번 받은 것은 여기서 내준다(req.respond) → lg.com 에 가지 않으니 자리를 쓰지 않는다. 같은 파일을 여러 페이지가 동시에 찾으면 한 번만 받는다.
//   lg.com 은 JS · 그림도 「private」 로 준다 — 이 캐시는 봇 한 몸의 것이라 담는다. no-store · no-cache 만 뺀다. LG_ASSET_CACHE_MB=0 이면 끔
const ASSET_TYPES = new Set(['script', 'stylesheet', 'font', 'image']);
const assets = { map: new Map(), bytes: 0, hits: 0, misses: 0, pending: new Map() };
const assetMax = () => (String(process.env.LG_ASSET_CACHE_MB).trim() === '0' ? 0 : clampInt(process.env.LG_ASSET_CACHE_MB, 100, 1, 2048)) * 1024 * 1024;
const ASSET_TTL = 30 * 60 * 1000, ASSET_ITEM_MAX = 8 * 1024 * 1024;
const ASSET_HEADERS = new Set(['content-type', 'cache-control', 'last-modified', 'etag', 'access-control-allow-origin', 'access-control-allow-credentials', 'timing-allow-origin']);
function assetGet(url) {
  const it = assets.map.get(url);
  if (!it) return null;
  if (now() - it.at > ASSET_TTL) { assets.map.delete(url); assets.bytes -= it.body.length; return null; }
  assets.map.delete(url); assets.map.set(url, it);   // 방금 쓴 것은 뒤로 (오래된 것부터 버린다)
  return it;
}
function assetPut(url, status, headers, body) {
  const cc = String(headers['cache-control'] || '').toLowerCase();
  if (status !== 200 || !body || !body.length || body.length > ASSET_ITEM_MAX || /no-store|no-cache/.test(cc) || !assetMax()) return;
  // 내줄 때 쓸 머리만 (CDP fulfillRequest 는 여러 줄 값 — server-timing 등 — 을 받지 않는다. 본문은 이미 풀렸으니 압축 · 길이 머리도 뺀다)
  const h = {};
  for (const [k, v] of Object.entries(headers)) if (ASSET_HEADERS.has(k.toLowerCase()) && !/[\r\n]/.test(String(v))) h[k] = String(v);
  const old = assets.map.get(url); if (old) { assets.map.delete(url); assets.bytes -= old.body.length; }
  assets.map.set(url, { at: now(), status, headers: h, body });
  assets.bytes += body.length;
  for (const [k, v] of assets.map) { if (assets.bytes <= assetMax()) break; assets.map.delete(k); assets.bytes -= v.body.length; }
}
function assetSettle(url) { const p = assets.pending.get(url); if (p) { assets.pending.delete(url); p.done(); } }   // 받기가 끝남(담았든 못 담았든) — 기다리던 페이지가 캐시를 다시 본다
// 추적은 화면에 아무것도 그리지 않는데 페이지마다 lg.com 요청 20개쯤을 썼다 (서버 쪽 GA · lg.com 안의 GTM · 광고 전환 프록시) — 막는다
const TRACKING = /(^|\.)sst\.lg\.com\/|lg\.com\/(p8qqb33|tz2tlz5)\/|googletagmanager\.com|google-analytics\.com|doubleclick\.net/i;

async function guardPage(page, { skip } = {}) {
  await page.setRequestInterception(true);
  const open = new Map();   // 요청 → release
  const end = (req, status, ra) => { const r = open.get(req); if (r) { open.delete(req); r(status, ra, req.url()); } };
  const cacheable = (req) => assetMax() > 0 && req.method() === 'GET' && ASSET_TYPES.has(req.resourceType()) && isLgHost(req.url());
  const serve = (req, it) => req.respond({ status: it.status, headers: it.headers, body: it.body });
  const mine = new Set();   // 이 페이지가 받기로 한 주소 — 페이지가 닫히면 기다리던 다른 페이지를 풀어 준다
  page.on('request', async (req) => {
    try {
      if (skip && skip(req)) return req.abort();
      if (TRACKING.test(req.url())) return req.abort();
      if (!isLgHost(req.url())) return req.continue();
      if (cacheable(req)) {
        const url = req.url();
        let it = assetGet(url);
        if (!it && assets.pending.has(url)) {   // 다른 페이지가 지금 받는 중 — 기다렸다가 같이 쓴다
          await Promise.race([assets.pending.get(url).p, sleep(30000)]);
          it = assetGet(url);
        }
        if (it) { assets.hits++; await serve(req, it); return; }
        assets.misses++;
        if (!assets.pending.has(url)) { let done; const p = new Promise((r) => { done = r; }); assets.pending.set(url, { p, done }); mine.add(url); }
      }
      const release = await acquire();
      open.set(req, release);
      const h = { ...req.headers() };
      if (botUa()) { for (const k of Object.keys(h)) if (/^(user-agent|sec-ch-ua(-mobile|-platform)?)$/i.test(k)) delete h[k]; h['user-agent'] = UA; }
      await req.continue({ headers: h });
    } catch (_) {
      end(req); assetSettle(req.url());
      try { if (!(req.isInterceptResolutionHandled && req.isInterceptResolutionHandled())) await req.continue(); } catch (_) {}   // 어떤 요청도 멈춘 채 두지 않는다
    }
  });
  page.on('response', async (res) => {
    const req = res.request();
    try { end(req, res.status(), res.headers()['retry-after']); } catch (_) {}
    if (!assets.pending.has(req.url())) return;
    try { if (cacheable(req) && res.status() === 200) assetPut(req.url(), 200, res.headers(), await res.buffer()); } catch (_) {}
    assetSettle(req.url());
  });
  page.on('requestfailed', (req) => { end(req); assetSettle(req.url()); });
  page.on('requestfinished', (req) => end(req));
  page.on('close', () => { for (const [, r] of open) r(); open.clear(); for (const u of mine) assetSettle(u); mine.clear(); });
  return page;
}
const assetStats = () => ({ items: assets.map.size, mb: Math.round(assets.bytes / 1048576), hits: assets.hits, misses: assets.misses, pending: assets.pending.size });

// 재배포 중 이전 서버가 새 서버의 줄을 쓰는지 (마무리 표시에 적는다 — 새 서버는 그때 상한을 나누지 않는다)
const gateState = () => (gateOf() && gateLast !== 'local' ? 'remote' : 'local');
/** 운영 서버: 다른 CLIA 프로세스(스테이징 · 재배포 중 이전 서버)의 줄 요청인지 — 토큰이 맞으면 */
function gateAllowed(req) {
  const tok = gateToken(), got = String(req.get ? req.get('x-clia-gate-token') || '' : '');
  if (!tok || !got || tok.length !== got.length) return false;
  return require('crypto').timingSafeEqual(Buffer.from(tok), Buffer.from(got));
}
module.exports = { blockedStreak: () => blockLog.n, _minuteLine: minuteLine, _egress: egress, _sawStatus: sawStatus, _egressLine: egressLine, UA, HELD, LOW, HIGH, botUa, isLgHost, acquire, acquireHere: (o) => acquireLocal(o && typeof o === 'object' ? o : {}), run, note, stats, install, guardPage, assetStats, _reset, _cfg: cfg, gateOf, gateState, gateAllowed };
