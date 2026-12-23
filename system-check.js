/**
 * system-check.js — 시스템 현황의 「연결 상태」를 서버가 직접 확인한다 (2026-12-23 장혁님 「연결되는 지 쭉 봐야하는거 아니야?」)
 *
 * 화면을 열지 않아도 5분마다. 서버가 켜지면 바로 한 번. 결과는 system-status.js 의 check() 로.
 * 만들거나 보내지 않는 요청만 쓴다:
 *   lg         첫 화면의 <head> 까지만 한 번 (크롤과 같은 길 · 낮은 순서). 최근 5분 안에 크롤이 성공했거나 막힘 모드면 보내지 않는다. Firecrawl 로 넘기지 않는다
 *   storage    작은 파일 하나 읽기 (결과는 crawl-store.js 가 남긴다)
 *   gemini     모델 정보 보기 (글을 만들지 않는다)
 *   firecrawl  남은 크레딧 보기 (페이지를 받지 않는다). 크레딧이 0 이면 실패
 *   mail       메일 서버에 연결 · 인사까지만, 메일은 보내지 않는다. 상대 서버라 30분마다 (실패 중이면 5분마다)
 *   staging    /api/health
 * 끄기: CLIA_STATUS_CHECK=0
 */
const sys = require('./system-status');
const EVERY = 5 * 60 * 1000, MAIL_EVERY = 30 * 60 * 1000, WAIT_MS = 15 * 1000;
const LG_URL = 'https://www.lg.com/th/';
const STAGING_URL = 'https://clia-staging.lge-d2c.com/api/health';
const fail = (code) => Object.assign(new Error(String(code)), { code });
const why = (e) => (e && (e.code || (e.cause && e.cause.code))) || (e && /timeout/i.test(e.name) ? 'timeout' : 'connect_failed');

async function get(url, headers) {
  const r = await fetch(url, { headers: headers || {}, signal: AbortSignal.timeout(WAIT_MS) });
  if (!r.ok) throw fail(r.status);
  return r.json().catch(() => ({}));
}
const CHECKS = {
  async lg() {
    const lg = require('./lg-fetch');
    if (lg.usage().blockedMode) return null;   // 막힘 모드의 시험은 lg-fetch 가 스스로 한다
    const r = await lg.page(LG_URL, { headOnly: true, fallback: false, low: true });
    if (r.via === 'skip' || (r.statusCode >= 200 && r.statusCode < 500)) return null;   // 답을 받은 것은 lg-rate 가 남겼다 (403 · 429 포함)
    throw fail(r.statusCode || 'no_answer');
  },
  async storage() { await require('./crawl-store').getBuffer('system/status.json'); return null; },
  async gemini() { await get('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash', { 'x-goog-api-key': process.env.GEMINI_API_KEY }); return true; },
  async firecrawl() {
    const j = await get(`${(process.env.FIRECRAWL_API_BASE || 'https://api.firecrawl.dev').replace(/\/$/, '')}/v2/team/credit-usage`, { Authorization: `Bearer ${process.env.FIRECRAWL_API_KEY}` });
    if (j.data && Number.isFinite(j.data.remainingCredits) && j.data.remainingCredits <= 0) throw fail('no credits');
    return true;
  },
  async mail() { await require('./mail-send').check(); return true; },
  async staging() { await get(STAGING_URL); return true; },
};

const last = {};
/** 서비스 하나: 실패하면 한 번 더 해 보고 실패로 남긴다 (LG.com 은 한 번만) */
async function one(id, retryMs) {
  for (let n = 0; ; n++) {
    try { if (await CHECKS[id]()) sys.check(id, true); return; }
    catch (e) {
      if (n || id === 'lg') { sys.check(id, false, why(e)); return; }
      await new Promise((r) => { const t = setTimeout(r, retryMs); if (t.unref) t.unref(); });
    }
  }
}
async function run({ now = Date.now(), retryMs = 5000 } = {}) {
  await sys.load();
  const due = sys._services().filter((s) => {
    if (s.state === 'off') return false;
    if (s.id === 'lg' && now - s.okAt < EVERY) return false;   // 크롤이 방금 확인했다
    return s.id !== 'mail' || s.state !== 'ok' || !last.mail || now - last.mail >= MAIL_EVERY - 1000;
  }).map((s) => s.id);
  for (const id of due) last[id] = now;
  await Promise.all(due.map((id) => one(id, retryMs)));
  return due;
}
let timer = null;
/** 서버가 켜진 뒤 server.js 가 부른다 — 배포된 서버에서만 (내 컴퓨터 · 시험에서는 밖으로 나가지 않는다) */
function start() {
  if (timer || process.env.CLIA_STATUS_CHECK === '0' || !process.env.RAILWAY_ENVIRONMENT_ID) return false;
  const go = () => { if (!require('./drain').isDraining()) run().catch((e) => console.warn('[status] check', e.message)); };
  setTimeout(go, 5000).unref();
  timer = setInterval(go, EVERY); timer.unref();
  return true;
}
module.exports = { start, run, EVERY, _CHECKS: CHECKS, _reset: () => { for (const k of Object.keys(last)) delete last[k]; } };
