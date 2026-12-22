/**
 * campaigns-crawl.js — 요청(Gallery · Shop-in-shop · PDP · Banner)을 등록하면 제품을 CLIA 공용 크롤로 한 번 크롤한다 (2026-12-18 장혁님)
 *
 * "각각 크롤하는 게 아니라 한 곳에서 크롤해서 나눠줄 수 있도록":
 *   - 크롤은 PDP 요청 자동 크롤(requests-flow.js autoCrawl)과 같은 엔진 — admin-imports.js startFor → crawler-routes.js crawl.
 *     URL 하나에 결과 한 벌(crawler-py/out/<slug>/mirror.json) · 이미 있으면 건너뜀 · 크롤 중이면 합류 · 버킷 공유.
 *   - 그 결과를 허브 · PDP 빌더 · 벌크가 쓰고, CLIA 안의 OBS 빌더도 obs-crawl.js 로 같은 결과를 받는다.
 *   - 주소가 없는 제품(모델만)은 PDP 요청과 같은 규칙(requests-routes.js matchModels)으로 LG.com 주소를 찾는다.
 * 저장: c.crawl = 크롤 작업 id · 작업이 끝나면 c.crawlDone · c.crawlFailed(실패한 slug) — 재시작해도 남는다.
 *   제품마다 상태는 화면에 줄 때 계산한다 (state): ready(결과 있음) · crawling · failed · null(주소 없음).
 * requested(url, who): 이 사람이 볼 수 있는 요청의 제품 주소인가 — OBS 빌더가 새 크롤을 시작해도 되는지 (obs-crawl.js).
 * CAMPAIGNS_AUTOCRAWL=off 로 끈다.
 */
const fs = require('fs');
const path = require('path');

const on = () => !/^(0|off|no|false)$/i.test(String(process.env.CAMPAIGNS_AUTOCRAWL || '').trim());
const deps = {
  cs: () => require('./campaigns-store'),
  cr: () => require('./crawler-routes'),
  imports: () => require('./admin-imports'),
  match: (corp, models) => require('./requests-routes').matchModels(corp, models),
  myCorps: (who) => require('./campaigns-routes').myCorps(who),
};

function slugOf(url) { const cr = deps.cr(); return cr.slugify(cr.cleanUrl(url)); }
function hasMirror(slug) { try { return fs.existsSync(path.join(deps.cr().OUT_DIR, slug, 'mirror.json')); } catch (_) { return false; } }

/** 제품 하나의 크롤 상태 — 화면용 */
function state(c, p) {
  if (!p || !p.url) return null;
  const slug = slugOf(p.url);
  if (hasMirror(slug)) return 'ready';
  if (deps.cr().crawlingNow(slug)) return 'crawling';
  if ((c.crawlFailed || []).includes(slug) || c.crawlDone) return 'failed';   // 작업은 끝났는데 결과가 없다
  const j = c.crawl && (deps.imports()._jobs || new Map()).get(c.crawl);
  if (j && j.status === 'stopped') return 'failed';   // an admin stopped the job: it never reports back, so do not keep Make locked
  return c.crawl ? 'crawling' : null;   // 작업이 줄에서 기다리는 중
}

/** 등록 뒤 (응답은 먼저 나간다): 주소 없는 모델 찾기 → 공용 크롤 작업 하나 */
async function start(c, by, base) {
  if (!on() || !c || c.crawl) return null;
  const miss = c.products.filter((p) => !p.url);
  if (miss.length) {
    const { results } = await deps.match(c.corp, miss.map((p) => p.model)).catch(() => ({ results: [] }));
    for (const r of results || []) {
      const p = r && r.url && miss.find((x) => x.model === r.model);
      if (p) p.url = r.url;
    }
  }
  const rows = c.products.filter((p) => p.url && !hasMirror(slugOf(p.url))).map((p) => ({ model: p.model, url: p.url }));
  if (!rows.length) { if (miss.length) deps.cs().save(); return null; }
  const j = await deps.imports().startFor({ rows, by: by || null, base: base || '', file: c.id, source: { campaign: c.id } });
  c.crawl = j.id;
  if (j.status === 'done') done(j);   // 줄에 설 것이 없으면 startFor 안에서 이미 끝났다 (그때는 c.crawl 이 아직 없었다)
  deps.cs().save();
  console.log(`[campaigns] ${c.id} auto crawl ${j.id}: ${rows.length}`);
  return j;
}

/** 크롤 작업이 끝나면 요청에 적어 둔다 (admin-imports onFinish) — 실패한 제품이 'crawling' 으로 남지 않게 */
function done(j) {
  const id = j && j.source && j.source.campaign; if (!id) return;
  const c = deps.cs().get(id); if (!c || c.crawl !== j.id) return;
  c.crawlFailed = [...new Set((j.rows || []).filter((r) => r.state === 'failed' || r.state === 'invalid').map((r) => (r.slug || (r.url ? slugOf(r.url) : ''))).filter(Boolean))];
  c.crawlDone = Date.now();
  deps.cs().save();
}
try { deps.imports().onFinish(done); } catch (_) {}

/** 이 주소가 이 사람이 볼 수 있는 요청(담당 법인)의 제품인가 */
function requested(url, who) {
  if (!who || !url) return false;
  const slug = slugOf(url), corps = deps.myCorps(who);
  return deps.cs().all().some((c) => corps.includes(c.corp) && (c.products || []).some((p) => p.url && slugOf(p.url) === slug));
}

module.exports = { start, state, done, requested, _deps: deps };
