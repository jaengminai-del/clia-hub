/**
 * drain.js — 재배포해도 백그라운드 작업이 끊기지 않게 (2026-11-24)
 *
 * Railway 는 새 배포가 켜지면 이전 서버에 SIGTERM 을 보내고 RAILWAY_DEPLOYMENT_DRAINING_SECONDS(15분) 뒤에 강제로 끈다.
 *   이전 서버: SIGTERM → 새 작업은 시작하지 않고(미리 준비 · 벌크 엑셀 다음 행) 돌고 있는 크롤 · 준비 · 벌크 행을 끝까지 마친 뒤
 *             결과를 버킷에 올리고 끝낸다 (최대 DRAIN_MAX_SECONDS, 기본 840초 — 강제 종료 전에).
 *             마무리하는 동안 버킷에 system/draining.json { at } 을 30초마다 새로 쓴다.
 *   새 서버:   gate() — 이전 서버가 마무리 중이면(draining.json 이 90초 안에 새로 쓰였으면) 끝날 때까지 기다렸다가
 *             버킷을 다시 받아(이전 서버가 마친 결과) 이어서 시작한다 → 벌크 엑셀 이어 하기 · 미리 준비가 같은 일을 두 번 하지 않는다.
 *
 * 각 모듈은 register({ name, pause(), busy() }) 로 붙는다 — pause: 새 작업을 시작하지 않음, busy: 돌고 있는 작업 수.
 *
 * 2026-12-19 (장혁님 「서버 머지와 상관없이 캡쳐 혹은 파일 첨부 멈추거나 오류 나지 않게」):
 *   - middleware: 받고 있는 요청(GET 아닌 것 — 파일 첨부 · 캡처 시작 · 빌더 요청)도 마칠 때까지 기다린다. 예전엔 등록된 작업만 셌다 →
 *     업로드 · 렌더 중에 busy 0 이면 바로 끝나 요청이 끊겼다
 *   - track(promise): 끝난 작업의 버킷 업로드(크롤 결과 · 캡처)도 기다린다 — 예전엔 3초만 주고 끝냈다
 *   - peerDraining(): 새 서버가 이전 서버가 아직 마무리 중인지 (버킷 표시, 5초 캐시) — 크롤 · 캡처를 두 번 하지 않고 그 결과를 이어 받게
 */
const store = require('./crawl-store');

const KEY = 'system/draining.json';
const MAX_MS = (parseInt(process.env.DRAIN_MAX_SECONDS, 10) || 840) * 1000;
const FRESH_MS = 90 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hooks = [];
let draining = false;

const register = (h) => { hooks.push(h); };
const isDraining = () => draining;
// 끝까지 기다릴 일 (버킷 업로드 등) — 받은 promise 를 그대로 돌려준다
const pending = new Set();
function track(p) {
  if (!p || typeof p.then !== 'function') return p;
  pending.add(p);
  const done = () => pending.delete(p);
  p.then(done, done);
  return p;
}
register({ name: 'upload-to-bucket', pause: () => {}, busy: () => pending.size });
// 받고 있는 요청 (GET · HEAD 빼고) — 파일 첨부 · 캡처 시작 · 빌더 요청이 응답 전에 끊기지 않게
let inflight = 0;
function middleware(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  inflight++;
  let open = true;
  const end = () => { if (open) { open = false; inflight--; } };
  res.on('finish', end); res.on('close', end);
  next();
}
register({ name: 'requests', pause: () => {}, busy: () => inflight });
const busy = () => hooks.reduce((n, h) => n + (Number(h.busy()) || 0), 0);
const busyText = () => hooks.map((h) => `${h.name} ${h.busy()}`).join(' · ');
// gate: 이 서버가 lg.com 요청을 새 서버의 줄에 맡기고 있는지 (lg-rate.js) — 그러면 새 서버는 상한을 나누지 않는다
const gateNow = () => { try { return require('./lg-rate').gateState() === 'remote'; } catch (_) { return false; } };
const putLease = (at) => store.putBuffer(KEY, Buffer.from(JSON.stringify({ at, pid: process.pid, deployment: process.env.RAILWAY_DEPLOYMENT_ID || '', gate: at ? gateNow() : false })), 'application/json').catch(() => {});

async function drainAndExit(sig) {
  if (draining) return;
  draining = true;
  const t0 = Date.now();
  for (const h of hooks) { try { h.pause(); } catch (_) {} }
  console.log(`[drain] ${sig}: 새 작업은 시작하지 않고, 돌고 있는 작업을 마친 뒤 끝냄 (최대 ${MAX_MS / 1000}초) — ${busyText()}`);
  if (busy() > 0) {
    await putLease(Date.now());
    const t = setInterval(() => putLease(Date.now()), 30 * 1000);
    let last = 0;
    while (busy() > 0 && Date.now() - t0 < MAX_MS) {
      await sleep(5000);
      if (Date.now() - last > 60 * 1000) { last = Date.now(); console.log(`[drain] 마무리 중 ${Math.round((Date.now() - t0) / 1000)}초 — ${busyText()}`); }
    }
    clearInterval(t);
    await sleep(3000);   // 끝난 작업의 버킷 업로드가 나갈 틈 (track 하지 않은 것)
    if (pending.size) await Promise.race([Promise.allSettled([...pending]), sleep(60 * 1000)]);
  }
  await putLease(0);
  console.log(`[drain] 끝 (${Math.round((Date.now() - t0) / 1000)}초, 남은 작업 ${busy()})`);
  process.exit(0);
}

/** 이전 서버가 아직 마무리 중인지 (draining.json 이 90초 안에 새로 쓰였으면) — 5초 캐시 */
let peerAt = 0, peerVal = false, peerGate = false, peerP = null;
function peerDraining() {
  if (!store.enabled() || draining) return Promise.resolve(false);
  if (Date.now() - peerAt < 5000) return Promise.resolve(peerVal);
  if (!peerP) {
    peerP = store.getBuffer(KEY).then((b) => { const j = b ? JSON.parse(b.toString('utf8')) : null; const v = !!(j && j.at && Date.now() - j.at < FRESH_MS); peerGate = v && !!j.gate; return v; })
      .catch(() => false)
      .then((v) => { peerVal = v; peerAt = Date.now(); peerP = null; return v; });
  }
  return peerP;
}
/** lg.com 속도 상한을 이전 서버와 나눠 써야 하는지 (lg-rate.js) — 동기, 자주 불린다.
 *  새 서버: 켜진 뒤 1분(이전 서버가 아직 SIGTERM 을 받기 전일 수 있다) + 이전 서버의 마무리 표시가 살아 있는 동안 참. watchPeer() 가 정한다.
 *  버킷이 없으면(로컬 · 시험) 이전 서버도 없다 → 거짓 */
const BOOT = Date.now();
let peerSeenFresh = false, peerSettled = false;
const sharing = () => store.enabled() && !draining && !peerSettled;
/** 새 서버가 켜질 때 (server.js listen): 이전 서버의 마무리 표시를 5초마다 보다가, 켜진 뒤 1분이 지나고 표시가 없어지면 끝 */
function watchPeer() {
  if (!store.enabled() || peerSettled) return;
  const tick = async () => {
    const fresh = await peerDraining().catch(() => false);
    if (fresh && !peerSeenFresh) { peerSeenFresh = true; console.log(`[drain] 이전 서버가 마무리 중 — ${peerGate ? '이 서버의 lg.com 줄을 같이 씀' : 'lg.com 속도 상한을 나눠 씀'}`); }
    // 이전 서버가 없거나, 있어도 이 서버의 줄에 서고 있으면(gate) 숫자는 이 서버 하나가 센다 → 상한을 모두 쓴다
    if ((!fresh || peerGate) && Date.now() - BOOT > 60 * 1000) {
      peerSettled = true;
      console.log(`[drain] ${fresh ? '이전 서버도 이 서버의 줄을 씀' : '이전 서버 없음'} — lg.com 속도 상한을 모두 씀 (켜진 뒤 ${Math.round((Date.now() - BOOT) / 1000)}초)`);
      return;
    }
    setTimeout(tick, 5000).unref();
  };
  tick();
}

/** 이전 서버가 마무리 중이면 끝날 때까지(그 결과를 버킷에서 다시 받을 때까지) 기다린다. 아니면 바로 */
async function waitPeer() {
  if (await peerDraining()) await gate();
}

/** 새 서버: 이전 서버의 마무리를 기다린다 (시작 뒤 1분 동안은 SIGTERM 이 늦게 올 수 있어 지켜본다). 기다렸으면 버킷을 다시 받는다. */
let gateP = null;
function gate() {
  if (gateP) return gateP;
  gateP = (async () => {
    if (!store.enabled()) return false;
    const t0 = Date.now();
    let waited = false;
    for (;;) {
      let j = null;
      try { const b = await store.getBuffer(KEY); j = b ? JSON.parse(b.toString('utf8')) : null; } catch (_) {}
      const fresh = j && j.at && Date.now() - j.at < FRESH_MS;
      if (fresh) {
        if (!waited) console.log('[drain] 이전 서버가 작업을 마무리하는 중 — 끝나면 이어서 시작');
        waited = true;
      } else if (waited || Date.now() - t0 > 60 * 1000) break;
      if (Date.now() - t0 > MAX_MS + 2 * 60 * 1000) break;
      await sleep(fresh ? 20 * 1000 : 10 * 1000);
    }
    if (waited) {
      console.log('[drain] 이전 서버 마무리 끝 → 버킷 다시 받기 (그 서버가 마친 결과)');
      await store.pullAll().then((s) => s && console.log(`[drain] 다시 받기: 다운로드 ${s.downloaded}, 같음 ${s.unchanged}`)).catch((e) => console.warn('[drain] 다시 받기 실패', e.message));
      try { require('./bulk-catalog').invalidate(); } catch (_) {}
      try { require('./bulk-jobs').forgetStale(); } catch (_) {}   // 기다리는 동안 읽어 둔 벌크 작업은 이전 서버가 마치기 전 것 — 다시 읽게
    }
    peerVal = false; peerAt = Date.now();
    return waited;
  })();
  return gateP;
}

module.exports = { register, isDraining, drainAndExit, gate, busy, track, middleware, peerDraining, waitPeer, sharing, watchPeer, _settlePeer: () => { peerSettled = true; } };
