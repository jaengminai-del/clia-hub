/**
 * lg-restart.js — 막힌 출구 IP 를 받으면 이 서버를 다시 배포한다 (2026-12-24 장혁님 「막혔을 때 자동으로 재배포되도록」)
 *
 * Railway 고정 IP 3개는 켜질 때마다 하나가 정해진다. 그중 하나(12-23~ .242)가 lg.com 에서 403 이면 새로 켜질 때까지 모든 크롤이 막힌다.
 * 임시방편: LG 가 그 IP 를 허용하거나 전용 IP 로 옮기면 LG_RESTART_TOKEN 을 지워 끈다.
 *   켜기   LG_RESTART_TOKEN = Railway 프로젝트 토큰 (이 환경만). 없으면 아무것도 하지 않는다 — 스테이징 · 시험 · 내 컴퓨터
 *   시작   403 이 연달아 3번 (429 는 속도 문제라 다시 켜지 않는다) → 1분 지켜보고 그래도 막혀 있으면
 *   기다림 크롤 · 캡처 · 업로드 · 벌크 등 돌고 있는 일이 있거나 이전 서버가 마무리 중이면 끝날 때까지
 *   멈춤   이어서 3번 다시 켜도 막힘 · 하루 9번 · LG 에 보낸 IP(LG_EGRESS_IPS)가 모두 막힘 → 관리자에게 메일 한 번. 사람이 새로 배포하거나 lg.com 이 답하면 다시 센다
 *   안 함  더 새 배포가 있을 때(그 서버가 새 IP 를 받는다) · 횟수를 버킷에서 읽거나 쓰지 못할 때 (끝없이 다시 켜지 않게)
 * 횟수: 버킷 system/lg-restart.json { n, at, next, times[], blocked: { ip: 시각 }, told }
 */
const KEY = 'system/lg-restart.json', API = 'https://backboard.railway.com/graphql/v2';
const MAX = 3, DAY_MAX = 9, HOUR = 3600 * 1000, DAY = 24 * HOUR, OURS_MS = 15 * 60 * 1000;
const T = { watch: 60 * 1000, every: 15 * 1000 };
const env = (k) => String(process.env[k] || '').trim();
const on = () => !!(env('LG_RESTART_TOKEN') && env('RAILWAY_DEPLOYMENT_ID') && env('RAILWAY_SERVICE_ID') && env('RAILWAY_ENVIRONMENT_ID') && env('RAILWAY_PROJECT_ID'));
const wait = (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t.unref) t.unref(); });

async function gql(query, variables) {
  const r = await fetch(API, { method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'application/json', 'Project-Access-Token': env('LG_RESTART_TOKEN') }, body: JSON.stringify({ query, variables }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j.errors && j.errors.length) || !j.data) throw new Error(`Railway ${r.status} ${String((j.errors && j.errors[0] && j.errors[0].message) || '').slice(0, 120)}`);
  return j.data;
}
// 시험에서 바꿔 끼운다
const io = {
  read: async () => { const b = await require('./crawl-store').getBuffer(KEY, true); return b ? JSON.parse(b.toString('utf8')) : {}; },
  write: async (s) => { if (!(await require('./crawl-store').putBuffer(KEY, Buffer.from(JSON.stringify(s)), 'application/json'))) throw new Error('no bucket'); },
  ip: () => require('./lg-probe').egressIp(),
  streak: () => require('./lg-rate').blockedStreak(),
  busy: async () => { const d = require('./drain'); return d.busy() > 0 || d.sharing() || d.peerDraining(); },
  leaving: () => require('./drain').isDraining(),
  latest: async () => { const d = await gql('query($i:DeploymentListInput!){deployments(first:1,input:$i){edges{node{id}}}}', { i: { projectId: env('RAILWAY_PROJECT_ID'), serviceId: env('RAILWAY_SERVICE_ID'), environmentId: env('RAILWAY_ENVIRONMENT_ID') } }); return ((d.deployments.edges[0] || {}).node || {}).id; },
  redeploy: async (id) => (await gql('mutation($id:String!){deploymentRedeploy(id:$id){id}}', { id })).deploymentRedeploy.id,
  mail: async (text) => {
    const store = require('./auth/store'); await store.load();
    const to = store.activeAdmins().map((a) => a.email).filter(Boolean);
    if (to.length) await require('./mail-send').sendMail({ to, subject: 'CLIA: LG.com is still blocking us', text, html: `<p>${text}</p>` });
  },
  event: (kind, data) => require('./system-status').event(kind, data),
};

/** 지금 다시 켜도 되는지 → { go } | { stop: 'tries' | 'day' | 'all_blocked' }. s 는 이 막힘까지 적어 돌려준다 */
function decide(s, ip, now = Date.now()) {
  const me = env('RAILWAY_DEPLOYMENT_ID'), ours = s.next === me || now - (s.at || 0) < OURS_MS;
  if (!ours) { s.n = 0; delete s.told; }   // 사람이 새로 배포했다 — 처음부터 센다
  s.times = (s.times || []).filter((t) => now - t < DAY);
  s.blocked = Object.fromEntries(Object.entries(s.blocked || {}).filter(([, t]) => now - t < DAY));
  s.blocked[ip] = now;
  const all = env('LG_EGRESS_IPS').split(',').map((x) => x.trim()).filter(Boolean);
  if (all.length && all.every((x) => s.blocked[x])) return { stop: 'all_blocked' };
  if ((s.n || 0) >= MAX) return { stop: 'tries' };
  if (s.times.length >= DAY_MAX) return { stop: 'day' };
  return { go: true };
}

let running = false, cleared = false;
async function watch() {
  await wait(T.watch);
  for (;; await wait(T.every)) {
    if (io.leaving() || io.streak() < 3) return 'over';
    if (await io.busy()) continue;
    const ip = await io.ip();
    if (!ip) continue;   // 어느 IP 인지 모르면 다시 켜지 않는다
    const s = await io.read(), d = decide(s, ip);
    if (d.stop) {
      const first = !s.told; s.told = 1; await io.write(s);
      if (first) {
        console.warn(`[lg-restart] 그만함 (${d.stop}) — 출구 IP ${ip}`);
        io.event('restart_stop', { code: d.stop });
        await io.mail(`LG.com is still blocking CLIA (IP ${ip}). CLIA stopped restarting by itself. New crawls use Firecrawl until LG.com opens again. Reviews and downloads are not affected.`);
      }
      return d.stop;
    }
    const me = env('RAILWAY_DEPLOYMENT_ID');
    if ((await io.latest()) !== me) return 'newer';
    if (io.leaving() || io.streak() < 3 || (await io.busy())) continue;
    const at = Date.now();
    Object.assign(s, { n: (s.n || 0) + 1, at, times: [...s.times, at], next: '' });
    await io.write(s);   // 세고 나서 켠다
    console.warn(`[lg-restart] lg.com 이 출구 IP ${ip} 를 막음 — 다시 배포 (${s.n}/${MAX})`);
    io.event('restart', { n: s.n });
    s.next = await io.redeploy(me);
    await io.write(s);
    return 'restarted';
  }
}
/** lg-rate.js: 이 서버의 요청이 연달아 막혔다 */
function blocked() {
  if (running || !on()) return null;
  running = true; cleared = false;
  return watch().catch((e) => { console.warn('[lg-restart]', e.message); return 'error'; }).finally(() => { const t = setTimeout(() => { running = false; }, 10 * 60 * 1000); if (t.unref) t.unref(); });
}
/** lg-rate.js: lg.com 이 답했다 — 이 서버에서 처음 한 번만 횟수를 지운다 */
function opened() {
  if (cleared || !on()) return null;
  cleared = true;
  return (async () => {
    const s = await io.read(), ip = await io.ip();
    if (!s.n && !s.told && !(s.blocked || {})[ip]) return;
    s.n = 0; delete s.told; if (s.blocked) delete s.blocked[ip];
    await io.write(s);
  })().catch((e) => { console.warn('[lg-restart]', e.message); });
}
module.exports = { blocked, opened, decide, _io: io, _T: T, _reset: () => { running = false; cleared = false; } };
