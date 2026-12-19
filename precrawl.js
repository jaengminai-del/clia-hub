/**
 * precrawl.js — 뒤에서 미리 크롤 (2026-12-19). CLIA_PRECRAWL=1 일 때만 돈다 — 기본은 꺼짐 (lg.com 요청을 하루 종일 쓴다).
 *
 * 사람이 크롤을 누를 때 결과가 이미 있으면 기다림 없이 바로 열린다 (startCrawl 의 cached 길, lg.com 요청 0).
 * 그래서 사람이 누르기 전에 미리 크롤해 둔다:
 *   ① 새 제품: CLIA_PRECRAWL_SITES(예 "th,sg") 사이트맵에 있는데 아직 크롤하지 않은 제품
 *   ② 새로 고침: 마지막 크롤이 CLIA_PRECRAWL_REFRESH_H(기본 24)시간보다 오래된 제품 — 다시 크롤.
 *      페이지가 그대로면 crawl_reuse 로 지난 결과를 쓴다 (lg.com 페이지 한 번)
 *   둘을 번갈아 고른다 (한쪽이 다른 쪽을 굶기지 않게).
 *
 * lg.com 을 지키는 것 (화이트리스트 초당 상한):
 *   - 한 번에 하나 · 시간당 CLIA_PRECRAWL_PER_HOUR(기본 60)개까지
 *   - 사람이 띄운 크롤이 대기 · 실행 중이거나 lg.com 줄(lg-rate)에 보통 · 높은 요청이 기다리면 쉰다
 *   - 크롤의 lg.com 페이지 · 이미지 확인은 낮은 우선순위 줄(CLIA_LG_LOW) — 전체 초당 상한(LG_RATE)은 그대로 함께 센다
 *   - 끝난 뒤 lg.com 캡처 · 검토 준비는 하지 않는다 (CLIA_PRECRAWL_CAPTURE=1 이면 함 — crawler-routes.js)
 *   - 실패한 제품은 하루 동안 다시 고르지 않는다
 */
const fs = require('fs');
const path = require('path');

const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const cfg = () => ({
  on: process.env.CLIA_PRECRAWL === '1',
  sites: String(process.env.CLIA_PRECRAWL_SITES || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  refreshMs: num(process.env.CLIA_PRECRAWL_REFRESH_H, 24, 1, 24 * 30) * 3600e3,
  perHour: num(process.env.CLIA_PRECRAWL_PER_HOUR, 60, 1, 3600),
  everyMs: num(process.env.CLIA_PRECRAWL_EVERY_S, 15, 1, 3600) * 1000,
});
const FAIL_MS = 24 * 3600e3;

const st = { started: 0, ok: 0, failed: 0, fresh: 0, refreshed: 0, skippedBusy: 0, last: null, running: null };
const starts = [];          // 최근 1시간 시작 시각
const failedAt = new Map(); // slug → 실패 시각
let turn = 0, timer = null, busy = false;

// 크롤해 둔 제품: slug → 마지막 크롤 시각(ms) · URL
function known(outDir) {
  const m = new Map();
  let names = [];
  try { names = fs.readdirSync(outDir); } catch (_) { return m; }
  for (const slug of names) {
    try {
      if (!fs.existsSync(path.join(outDir, slug, 'mirror.json'))) continue;
      const src = JSON.parse(fs.readFileSync(path.join(outDir, slug, 'source.json'), 'utf8'));
      // gone: lg.com 에서 사라진 제품 (lg-gone.js) — 있는 제품으로 세되(새로 크롤하지 않게) 다시 크롤하지 않는다
      if (src && src.url) m.set(slug, { url: src.url, at: (Number(src.crawled_at) || 0) * 1000, ...(fs.existsSync(path.join(outDir, slug, 'lg_gone.json')) ? { gone: true } : {}) });
    } catch (_) {}
  }
  return m;
}

// 사이트맵의 제품 주소 (모델마다 가장 최근에 바뀐 주소 하나 — bulk-sitemap.js 와 같은 고르기)
async function sitemapUrls(site) {
  const { idx } = await require('./bulk-sitemap').index(site);
  const out = [];
  for (const list of idx.values()) {
    const best = [...list].sort((a, b) => String(b.lastmod).localeCompare(String(a.lastmod)) || a.url.length - b.url.length)[0];
    if (best) out.push(best.url);
  }
  return out;
}

// 다음에 크롤할 것 → { url, force, kind } | null (순수 — 시험에서 바로 부른다)
function pick({ have, fresh, now, refreshMs, slugify, failed, turnNo }) {
  const ok = (slug) => !(failed.has(slug) && now - failed.get(slug) < FAIL_MS);
  const newOne = () => {
    for (const url of fresh) { const s = slugify(url); if (!have.has(s) && ok(s)) return { url, force: false, kind: 'fresh' }; }
    return null;
  };
  const staleOne = () => {
    let best = null;
    for (const [slug, p] of have) if (!p.gone && now - p.at > refreshMs && ok(slug) && (!best || p.at < best.at)) best = { slug, ...p };
    return best && { url: best.url, force: true, kind: 'refresh' };
  };
  return turnNo % 2 ? (staleOne() || newOne()) : (newOne() || staleOne());
}

function peopleBusy(routes) {
  if (routes.peopleCrawling() > 0) return true;
  const s = require('./lg-rate').stats();
  return (s.queued || 0) + (s.highQueued || 0) > 0;
}

const freshCache = { at: 0, urls: [] };
async function freshUrls(sites) {
  if (Date.now() - freshCache.at < 3600e3) return freshCache.urls;
  const urls = [];
  for (const site of sites) {
    try { urls.push(...await sitemapUrls(site)); } catch (e) { console.warn(`[precrawl] ${site} 사이트맵 못 읽음 — ${e.message}`); }
  }
  Object.assign(freshCache, { at: Date.now(), urls });
  return urls;
}

async function tick() {
  const c = cfg();
  if (!c.on || busy || require('./drain').isDraining()) return;
  const now = Date.now();
  while (starts.length && now - starts[0] > 3600e3) starts.shift();
  if (starts.length >= c.perHour) return;
  const routes = require('./crawler-routes');
  if (peopleBusy(routes)) { st.skippedBusy++; return; }
  busy = true;
  try {
    const next = pick({ have: known(routes.OUT_DIR), fresh: c.sites.length ? await freshUrls(c.sites) : [], now,
      refreshMs: c.refreshMs, slugify: routes.slugify, failed: failedAt, turnNo: turn++ });
    if (!next) return;
    starts.push(now);
    st.started++; st[next.kind === 'fresh' ? 'fresh' : 'refreshed']++;
    const { jobId } = routes.startCrawl(next.url, { force: next.force, prio: 2, low: true });
    st.running = { url: next.url, kind: next.kind, since: now };
    const t0 = Date.now();
    for (;;) {   // 끝날 때까지 (한 번에 하나)
      await new Promise((r) => setTimeout(r, 500));
      const j = routes.jobOf(jobId);
      if (!j || (j.exited && !j.post)) {
        const ok = !!j && !j.failedRun;
        st[ok ? 'ok' : 'failed']++;
        if (!ok) failedAt.set(routes.slugify(next.url), Date.now());
        st.last = { url: next.url, kind: next.kind, ok, seconds: +((Date.now() - t0) / 1000).toFixed(1) };
        break;
      }
      if (Date.now() - t0 > 20 * 60e3) break;   // 크롤 상한(CRAWL_MAX_SECONDS)보다 넉넉히 — 줄이 막혀도 미리 크롤이 멈추지 않게
    }
  } catch (e) {
    console.warn('[precrawl]', e.message);
  } finally {
    st.running = null;
    busy = false;
  }
}

function start() {
  if (timer || !cfg().on) return false;
  const c = cfg();
  console.log(`[precrawl] 켜짐 — 사이트맵 ${c.sites.join(',') || '없음'} · 새로 고침 ${c.refreshMs / 3600e3}시간 · 시간당 ${c.perHour}개`);
  timer = setInterval(() => { tick().catch(() => {}); }, c.everyMs);
  timer.unref?.();
  return true;
}
function stop() { if (timer) clearInterval(timer); timer = null; }
const stats = () => ({ ...cfg(), ...st, lastHour: starts.length });

module.exports = { start, stop, tick, stats, pick, known, _reset: () => { starts.length = 0; failedAt.clear(); turn = 0; busy = false; Object.assign(st, { started: 0, ok: 0, failed: 0, fresh: 0, refreshed: 0, skippedBusy: 0, last: null, running: null }); } };
