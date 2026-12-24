/**
 * system-status.js — 어드민 「시스템 현황」 (2026-12-23, /admin/system/)
 *
 * 연결 상태 · 크롤 진행 · 크롤 순서 · 로그를 한 화면에. 보기 전용. 사람이 시킨 캡처(벌크 비교 화면의 「다시 캡처」)도 크롤과 함께 센다 (2026-12-24).
 * 연결 상태는 실제로 쓴 결과(note)와 서버가 5분마다 하는 확인(check, system-check.js)을 함께 본다. 화면을 열거나 새로 읽어도 밖으로 요청하지 않는다.
 *   note(svc, ok, why)   외부 서비스를 한 번 쓴 결과. why 는 짧은 코드만 (주소 · 키 · 응답 원문은 받지 않는다)
 *   event(kind, data)    로그 한 줄: done · failed · shot_done · shot_failed (캡처) · retry · kept · block · unblock · restart · restart_stop (lg-restart.js) · job_start · job_done · job_paused
 *   mail(msg, recipients, code)   보낸 메일 한 줄 (mail-send.js sendMail): 시각 · 제목 · 가린 주소 · 계정 id(받는 사람 · 시킨 사람 msg.by) · 결과만. 이름은 볼 때 계정에서 찾는다. 본문 · 링크 · 인증 코드 · 첨부는 남기지 않는다
 *   view({ filter })     화면이 묻는 것 (GET /api/v1/admin/status)
 * 저장: 로컬 + 버킷 system/status.json (15초 모아서). 재배포 중에는 두 서버가 함께 쓰므로 덮지 않고 합친다 (merge).
 * 파이썬의 Gemini · Firecrawl 결과: POST /api/v1/svc-note (이 서버 안에서만 — crawler-py/svc_note.py)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

const TEST = process.env.NODE_ENV === 'test' || !!process.env.NODE_TEST_CONTEXT;
const DIR = process.env.SYSTEM_STATUS_DIR || (TEST ? '' : path.join(__dirname, 'media-cache', 'system'));
const KEY = 'system/status.json';
const KEEP = 2000, MAILS = 500, SAVE_MS = 15 * 1000, SHOW = 100, SHOW_MAILS = 100, QUEUE = 8;
const SERVICES = ['lg', 'storage', 'gemini', 'firecrawl', 'mail', 'staging'];
const BOOT = crypto.randomBytes(4).toString('hex');
const LG_LIMIT = 10;   // LG 와 정한 초당 상한 (고정 IP 3개 합쳐)
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' });   // 오늘 = 한국 날짜
const dayOf = (ms) => DAY.format(ms);

const empty = () => ({ svc: {}, events: [], mails: [], uses: { day: '', by: {} } });   // uses: 오늘 센 수 — 서버(BOOT)마다 따로 세어 재배포 중 두 서버가 겹쳐도 더하기만 하면 맞다
let S = empty(), dirty = false, timer = null, loading = null, seq = 0, leaving = false;

// ── 모으기 ──
const code = (v) => String(v == null ? '' : v).replace(/[^\w .-]/g, '').slice(0, 40);
function count(what) {
  const d = dayOf(Date.now());
  if (S.uses.day !== d) S.uses = { day: d, by: {} };
  const b = S.uses.by[BOOT] || (S.uses.by[BOOT] = {});
  b[what] = (b[what] || 0) + 1;
}
const today = (what) => (S.uses.day === dayOf(Date.now()) ? Object.values(S.uses.by).reduce((n, b) => n + (b[what] || 0), 0) : 0);
function note(svc, ok, why) {
  if (!SERVICES.includes(svc)) return;
  const s = S.svc[svc] || (S.svc[svc] = {}), t = Date.now();
  if (ok) s.okAt = t; else { s.failAt = t; s.why = code(why); s.used = 1; }
  if (svc === 'firecrawl') count('firecrawl');
  // 자주 오는 성공(LG.com · 저장소 · 스테이징)은 저장을 일으키지 않는다 — 저장이 다시 저장소 성공을 남겨 끝없이 쓰게 된다
  if (!ok || svc === 'gemini' || svc === 'firecrawl' || svc === 'mail') save();
}
/** 서버가 스스로 한 연결 확인 (system-check.js). 실제로 쓰다 난 실패는 1시간 동안 확인 성공으로 지우지 않는다 — 연결은 돼도 한도가 다 된 경우가 있다 */
const USED_FAIL_MS = 60 * 60 * 1000;
function check(svc, ok, why) {
  if (!SERVICES.includes(svc)) return;
  const s = S.svc[svc] || (S.svc[svc] = {}), t = Date.now(), failing = (s.failAt || 0) > (s.okAt || 0);
  if (ok && failing && s.used && t - s.failAt < USED_FAIL_MS) return;
  const changed = !s.okAt && !s.failAt ? true : failing === !!ok;
  if (ok) s.okAt = t; else { s.failAt = t; s.why = code(why); delete s.used; }
  if (changed) save();
}
function event(kind, data = {}) {
  const e = { id: `${BOOT}-${++seq}`, at: Date.now(), kind };
  for (const k of ['url', 'name', 'code', 'from']) if (data[k]) e[k] = String(data[k]).slice(0, 300);
  for (const k of ['sec', 'n', 'failed', 'until']) if (Number.isFinite(data[k])) e[k] = data[k];
  if (/^(shot_)?(done|failed)$/.test(kind)) count(kind.replace('shot_', ''));
  S.events.push(e);
  if (S.events.length > KEEP) S.events.splice(0, S.events.length - KEEP);
  save();
}
// 계정 찾기 — 계정 기능이 꺼져 있거나 아직 읽는 중이면 못 찾은 것으로 (이름 없이 가린 주소만)
const account = (how, v) => { try { return (v && require('./auth/store')[how](v)) || null; } catch (_) { return null; } };
/** 보낸 메일 한 통 — 받는 사람마다 한 줄. 여기서 난 오류가 메일 보내기를 막지 않는다 */
function mail(msg, recipients, code) {
  try {
    const { maskMail } = require('./mail-send'), to = (v) => (Array.isArray(v) ? v : v ? [v] : []);
    const rows = recipients || [...to(msg.to), ...to(msg.cc)].map((address) => ({ address, ok: !code, code }));
    const subject = String(msg.label || msg.subject || '').replace(/[^\s@<]+@[^\s@>]+/g, maskMail).slice(0, 200);
    for (const r of rows) S.mails.push({ id: `${BOOT}-${++seq}`, at: Date.now(), to: maskMail(r.address), ...((a) => (a ? { toId: a.id } : {}))(account('byEmail', r.address)), ...(msg.by ? { by: String(msg.by).slice(0, 64) } : {}), subject, ok: !!r.ok, ...(r.ok ? {} : { code: String(r.code || code || 'failed').slice(0, 40) }) });
    if (S.mails.length > MAILS) S.mails.splice(0, S.mails.length - MAILS);
    save();
  } catch (e) { console.warn('[status] mail', e.message); }
}
/** LG.com 응답 하나 (lg-rate.js sawStatus) — n: 연달아 막힌 수 */
let blockedAt = 0;
const BLOCK_N = 3;
function lgSeen(status, n) {
  const bad = status === 403 || status === 429;
  if (!bad && !(status >= 200 && status < 500)) return;
  note('lg', !bad, status);
  if (bad && n >= BLOCK_N && !blockedAt) { blockedAt = Date.now(); event('block', { code: status }); }
  else if (!bad && blockedAt) { event('unblock', { sec: Math.round((Date.now() - blockedAt) / 1000) }); blockedAt = 0; }
}

// ── 저장 ──
function merge(a, b) {
  const out = empty();
  for (const k of SERVICES) {
    const x = (a.svc || {})[k], y = (b.svc || {})[k];
    if (!x && !y) continue;
    const okAt = Math.max((x && x.okAt) || 0, (y && y.okAt) || 0), f = ((x && x.failAt) || 0) >= ((y && y.failAt) || 0) ? x : y;
    out.svc[k] = { ...(okAt ? { okAt } : {}), ...(f && f.failAt ? { failAt: f.failAt, why: f.why || '', ...(f.used ? { used: 1 } : {}) } : {}) };
  }
  const join = (x, y, keep) => [...new Map([...(x || []), ...(y || [])].filter((e) => e && e.id).map((e) => [e.id, e])).values()].sort((p, q) => p.at - q.at).slice(-keep);
  out.events = join(a.events, b.events, KEEP);
  out.mails = join(a.mails, b.mails, MAILS);
  const ua = a.uses || { day: '', by: {} }, ub = b.uses || { day: '', by: {} };
  out.uses = ua.day === ub.day ? { day: ua.day, by: { ...ua.by } } : { ...(ua.day > ub.day ? ua : ub) };
  if (ua.day === ub.day) for (const [k, b] of Object.entries(ub.by || {})) { const c = out.uses.by[k] = { ...out.uses.by[k] }; for (const w of Object.keys(b)) c[w] = Math.max(c[w] || 0, b[w]); }
  return out;
}
const parse = (buf) => { try { const j = JSON.parse(buf.toString('utf8')); return j && Array.isArray(j.events) ? j : null; } catch (_) { return null; } };
function load() {
  if (!loading) loading = (async () => {
    if (!DIR) return;
    let j = null;
    try { j = parse(fs.readFileSync(path.join(DIR, 'status.json'))); } catch (_) {}
    if (j) S = merge(S, j);
    j = parse((await require('./crawl-store').getBuffer(KEY).catch(() => null)) || Buffer.alloc(0));
    if (j) S = merge(S, j);
  })();
  return loading;
}
function save() {
  dirty = true;
  if (!DIR || timer) return;
  timer = setTimeout(write, leaving ? 500 : SAVE_MS);
  if (timer.unref) timer.unref();
}
async function write() {
  await load();
  const store = require('./crawl-store');
  dirty = false;
  try {
    const j = parse((await store.getBuffer(KEY)) || Buffer.alloc(0));   // 재배포 중이면 다른 서버가 쓴 것과 합친다
    if (j) S = merge(S, j);
    const buf = Buffer.from(JSON.stringify(S));
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(path.join(DIR, 'status.json'), buf);
    await store.putBuffer(KEY, buf, 'application/json');
  } catch (e) { console.warn('[status] save', e.message); }
  timer = null;
  if (dirty) save();
}
// 재배포: 끝나기 전에 남은 기록까지 저장한다
require('./drain').register({ name: 'status', pause: () => { leaving = true; if (timer) { clearTimeout(timer); timer = null; save(); } }, busy: () => (DIR && leaving && (dirty || timer) ? 1 : 0) });

// ── 보기 ──
function services() {
  const rate = require('./lg-rate'), r = rate.stats(), u = require('./lg-fetch').usage(), now = Date.now();
  const on = { lg: true, storage: require('./crawl-store').enabled(), gemini: !!process.env.GEMINI_API_KEY, firecrawl: !!process.env.FIRECRAWL_API_KEY,
    mail: require('./mail-send').ready(), staging: !!process.env.LG_GATE_TOKEN && !process.env.LG_GATE_URL };
  return SERVICES.map((k) => {
    const s = S.svc[k] || {}, o = { id: k, okAt: s.okAt || 0, failAt: s.failAt || 0 };
    if (!on[k]) return { ...o, state: 'off' };
    const failing = o.failAt > o.okAt;
    o.state = failing ? 'fail' : o.okAt ? 'ok' : 'none';
    if (failing) o.why = s.why || '';
    if (k === 'lg') {
      const n = rate.blockedStreak(), last = r.lastMinute.normal + r.lastMinute.low;
      Object.assign(o, { perSec: Math.round(last / 6) / 10, limit: LG_LIMIT, waiting: r.queued + r.highQueued + r.lowQueued + r.otherQueued });
      // 한두 번 막힌 것은 저절로 다시 한다 — 연달아 막힐 때만 「막힘」
      if (u.blockedMode || n >= BLOCK_N) Object.assign(o, { state: 'blocked', streak: n, nextAt: u.blockedMode ? u.blockedMode.nextAt : r.restingMs ? now + r.restingMs : 0 });
      else if (failing && o.okAt && /^(403|429)$/.test(s.why)) o.state = 'ok';
    }
    if (k === 'firecrawl') o.today = today('firecrawl');
    return o;
  });
}
const modelOf = (url) => { try { const p = new URL(url).pathname.split('/').filter(Boolean); return (p[p.length - 1] || '').toUpperCase(); } catch (_) { return ''; } };
const siteOf = (url) => { const m = /lg\.com\/([a-z]{2}(?:_[a-z]{2})?)\//i.exec(url || ''); return m ? m[1].split('_')[0].toUpperCase() : ''; };
const product = (url) => ({ model: modelOf(url), site: siteOf(url), url });

/** 지금 크롤 줄 전체: 진행 중 → 기다리는 순서. sec 은 크롤 하나의 최근 중앙값 */
function crawl({ routes, bulk, imports, shots = [], sec, conc, gap = 4.5, blocked = false }) {
  const running = routes.filter((x) => !x.queued), started = routes.filter((x) => x.queued);
  const queue = [...started, ...bulk.waiting, ...imports.waiting];
  const jobs = new Map();
  for (const j of [...bulk.jobs, ...imports.jobs]) jobs.set(`${j.kind}:${j.id}`, { ...j, running: 0, last: -1, queued: 0 });
  const own = (from) => {
    const f = from || { kind: 'page' }, k = `${f.kind}:${f.id || ''}`;
    if (!jobs.has(k)) jobs.set(k, { kind: f.kind, id: f.id || '', name: f.name || '', loose: true, running: 0, last: -1, queued: 0 });
    return jobs.get(k);
  };
  for (const x of running) own(x.from).running++;
  queue.forEach((x, i) => { const j = own(x.from); j.last = i; j.queued++; });
  const list = [...jobs.values()].map((j) => {
    const left = j.loose ? j.running + j.queued : j.total - j.done - j.failed;
    // 이 작업의 마지막 제품까지 앞에 있는 것이 모두 끝나야 한다. 제품 등록은 한 작업 안에서 한 개씩 차례로
    const shared = ((j.last + 1) + running.length) / conc * sec, serial = j.kind === 'import' ? left * (sec + gap) : 0;
    const eta = blocked || j.paused || !left ? 0 : Math.round(Math.max(j.last < 0 ? sec : shared, serial));
    return { kind: j.kind, id: j.id, name: j.name, site: j.site || '', startedAt: j.startedAt || 0, total: j.loose ? 0 : j.total, done: j.done || 0, failed: j.failed || 0, left, etaSec: eta, paused: !!j.paused, resumeAt: j.resumeAt || 0 };
  }).filter((j) => j.left > 0).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  // 캡처는 크롤과 다른 줄에서 돈다 — 크롤의 남은 시간에 넣지 않고, 순서에서는 기다리는 크롤보다 앞에
  const cap = { kind: 'capture' }, shot = shots.filter((x) => !x.queued), shotWait = shots.filter((x) => x.queued), wait = [...shotWait.map((x) => ({ url: x.url, from: cap })), ...queue], now = running.length + shot.length;
  if (shots.length) list.unshift({ kind: 'capture', id: '', name: '', site: '', startedAt: 0, total: 0, done: 0, failed: 0, left: shots.length, etaSec: 0, paused: false, resumeAt: 0 });
  const left = list.reduce((n, j) => n + j.left, 0);
  return { running: now, waiting: Math.max(0, left - now), left, etaSec: list.reduce((m, j) => Math.max(m, j.etaSec), 0), jobs: list,
    queue: [...shot.map((x) => ({ ...product(x.url), from: cap, now: true, step: x.step || '', startedAt: x.startedAt })), ...running.map((x) => ({ ...product(x.url), from: x.from || { kind: 'page' }, now: true, step: x.step || '', percent: x.percent || 0, startedAt: x.startedAt })),
      ...wait.slice(0, QUEUE).map((x) => ({ ...product(x.url), from: x.from || { kind: 'page' } }))],
    more: Math.max(0, left - now - Math.min(wait.length, QUEUE)) };
}
const FILTERS = { failed: (e) => e.kind === 'failed' || e.kind === 'shot_failed', blocked: (e) => /^(un)?block$|^restart/.test(e.kind) };
/** 화면용 한 줄: 계정 id → 이름. 시킨 사람이 없으면 CLIA 가 자동으로 보낸 것 */
function mailView({ toId, by, ...m }) {
  const name = (id) => (account('byId', id) || {}).name || '';
  return { ...m, toName: name(toId), auto: !by, byName: name(by) };
}
async function view({ filter = '' } = {}) {
  await load();
  const bulk = require('./bulk-jobs'), eta = require('./bulk-eta'), svc = services(), lg = svc[0];
  const c = crawl({ routes: require('./crawler-routes').crawlView(), bulk: bulk.crawlView(), imports: require('./admin-imports').crawlView(), shots: require('./review').captureView(), sec: eta.recentCrawl(), conc: bulk.CRAWL_CONC, blocked: lg.state === 'blocked' });
  c.doneToday = today('done');
  c.failedToday = today('failed');
  const pick = FILTERS[filter] || (() => true);
  return { at: Date.now(), services: svc, crawl: c, mails: S.mails.slice(-SHOW_MAILS).reverse().map(mailView), log: S.events.filter(pick).slice(-SHOW).reverse().map((e) => ({ ...e, ...(e.url ? product(e.url) : {}) })) };
}

const router = express.Router();
router.get('/api/v1/admin/status', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { res.json(await view({ filter: String(req.query.log || '') })); }
  catch (e) { console.error('[status]', e.message); res.status(500).json({ code: 'status_failed' }); }
});

module.exports = { note, check, load, event, mail, lgSeen, view, router, merge, _crawl: crawl, _services: services, _state: () => S, _reset: () => { S = empty(); blockedAt = 0; dirty = false; } };
