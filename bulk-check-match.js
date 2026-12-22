// Bulk Check only: the workbook decides marketplace status; the public LG
// sitemap and the actual product page corroborate the SKU and exposure.
const { norm, skuKeys, classifyUrl } = require('./bulk-catalog');
const sitemap = require('./bulk-sitemap');
const live = (r, cols) => !cols.status || /^(live|active)(\s*\(\d+\))?$/i.test(String(r.status || '').trim());   // TikTok 은 'Live(1)' (2026-12-07)
const parsed = value => { try { const u = new URL(value); return u.origin === 'https://www.lg.com' && !u.username && !u.password ? u : null; } catch (_) { return null; } };
const keyOf = u => u.pathname.replace(/\/+$/, '').replace(/\.html?$/i, '').toLowerCase();
const entries = html => [...html.matchAll(/<(meta|link)\b[^>]*>/gi)].map(([tag, type]) => [type.toLowerCase(), Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map(([, k, a, b, c]) => [k.toLowerCase(), a ?? b ?? c]))]);
const hidden = v => /\b(?:noindex|none)\b/i.test(v || '');
// true: 공개 제품 페이지 · false: LG 가 비공개(noindex)로 표시했거나 다른 제품 주소가 정식 주소 · null: 판단할 근거가 없음
//   (운영 서버에는 lg.com 이 봇 확인 페이지 등 제품 정보가 없는 응답을 주기도 한다 — 그것을 '없음'으로 치지 않는다, 2026-11-28)
function pagePublic(html, u, robots) {
  if (hidden(robots)) return false;
  const tags = entries(html);
  if (tags.some(([t, a]) => t === 'meta' && /^(robots|googlebot|bingbot)$/i.test(a.name || '') && hidden(a.content))) return false;
  const canonical = parsed(tags.find(([t, a]) => t === 'link' && /\bcanonical\b/i.test(a.rel || ''))?.[1].href);
  if (canonical && keyOf(canonical) !== keyOf(u)) return false;
  return !!canonical && /"@type"\s*:\s*(?:"Product"|\[[^\]]*"Product")/i.test(html) ? true : null;
}
// One light request per distinct sitemap URL, shared across uploads and builds.
// 매칭 = LG.com 사이트맵에 그 모델 주소가 정확히 있음. 페이지 확인은 '없어진 제품'을 거르는 데만 쓴다 (2026-11-28):
//   false(LG 가 없다고 답함 — 404 · 410 · 다른 페이지로 보냄 · 비공개 표시 · 다른 제품이 정식 주소)만 뺀다.
//   null(확인 못 함 — 차단 403 · 429 · 5xx · 시간 초과 · 봇 확인 페이지)은 빼지 않는다 — 운영 서버(싱가포르)에서 lg.com 이 페이지 요청을
//   자주 막거나 다른 응답을 줘서, 태국 Shopee 파일 Live 142행 중 22행(1차 수정 뒤 55행)만 남던 것. 진짜 없어진 제품이면 크롤이 실패하고,
//   실패한 행은 엑셀에 쓰지 않으니 그 행은 그대로 남는다
// 확인 결과 캐시 (2026-11-30): 확인됨 · 없음은 12시간(사이트맵 캐시와 같음), 확인 못 함은 10분 — 예전 5분 · 30초라서
//   업로드 직후 /build 가 같은 페이지 수백 개를 다시 확인했다 (운영 SG 1,158행: 업로드 282.7초)
const KEEP_SURE = 12 * 3600 * 1000, KEEP_UNSURE = 10 * 60 * 1000;
// 동시에 여는 lg.com 페이지 수 — 늘리면 lg.com 이 더 자주 막을 수 있어 기본은 예전과 같은 8
const CONC = Math.max(1, Math.min(32, parseInt(process.env.BULK_CHECK_CONC, 10) || 8));
const cache = new Map();
let active = 0;
const queue = [];
function pump() {
  while (active < CONC && queue.length) {
    const { url, resolve } = queue.shift(); active++;
    verifyPage(url).then(resolve, () => resolve(null)).finally(() => { active--; pump(); });
  }
}
// lg.com 페이지 확인 (2026-12-01, 장혁 결정): lg-fetch.js — 상시 Chrome 페이지 안에서 head 까지만 (Chrome 지문 · 쿠키, 막히면 쉬었다 다시 →
//   마지막 Firecrawl). 예전 Node fetch(UA 없음)는 운영에서 900개 중 794개가 '확인 못 함'이었다 (11/30). 넘겨주기는 최종 주소로 판단
async function verifyPage(u) {
  if (process.env.BULK_CHECK_VIA === 'node' || process.env.LG_DIRECT === 'only') return verifyNode(u);   // 예전 방식 (LG_DIRECT=only 롤백 · 비교 측정)
  let r;
  try { r = await require('./lg-fetch').page(u.href, { headOnly: true, high: true }); } catch (_) { return null; }   // high: 업로드 화면에서 사람이 기다린다 (2026-12-18)
  if (!r) return null;
  if (r.via === 'firecrawl') return firecrawlVerdict(r, u);
  if (r.statusCode === 404 || r.statusCode === 410 || (r.statusCode === 200 && hidden(r.robots))) return false;
  const to = parsed(r.url);
  if (to && keyOf(to) !== keyOf(u)) return to.pathname.split('/')[1] === u.pathname.split('/')[1] ? false : null;
  if (r.statusCode !== 200) return null;
  const text = r.html || '', end = text.search(/<\/head\s*>/i);
  return end < 0 ? null : pagePublic(text.slice(0, end), u);
}
// Firecrawl(마지막 폴백)이 준 페이지는 '없음'의 근거로 쓰지 않는다 (2026-12-01 Railway 측정: 공개 제품 19개 중 7개를 '없음'으로 판정 —
//   Firecrawl 이 돌려준 최종 주소 · 정식 주소가 lg.com 실제와 달랐다). 404 · 410 만 없음, 공개 제품이 확인되면 있음, 나머지는 확인 못 함
function firecrawlVerdict(r, u) {
  if (r.statusCode === 404 || r.statusCode === 410) return false;
  if (r.statusCode !== 200) return null;
  const text = r.html || '', end = text.search(/<\/head\s*>/i);
  return end >= 0 && pagePublic(text.slice(0, end), u) === true ? true : null;
}
async function verifyNode(u) {
  const res = await fetch(u.href, { redirect: 'manual', headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(6500) });
  if (res.status !== 200 || !/text\/html/i.test(res.headers.get('content-type') || '') || hidden(res.headers.get('x-robots-tag'))) {
    await res.body?.cancel();
    if (res.status === 404 || res.status === 410 || (res.status === 200 && hidden(res.headers.get('x-robots-tag')))) return false;
    if (res.status >= 300 && res.status < 400) {   // 다른 lg.com 페이지(카테고리 등)로 보내면 없어진 제품, 같은 주소 · 다른 곳(확인 페이지)이면 모름
      const to = parsed(new URL(res.headers.get('location') || '', u).href);
      return to && to.pathname.split('/')[1] === u.pathname.split('/')[1] && keyOf(to) !== keyOf(u) ? false : null;
    }
    return null;
  }
  const reader = res.body?.getReader();
  if (!reader) return null;
  const decode = new TextDecoder(); let text = '', bytes = 0;
  try {
    while (bytes < 384 * 1024) {
      const { value, done } = await reader.read(); if (done) break;
      bytes += value.length;
      text += decode.decode(value, { stream: true });
      if (/<\/head\s*>/i.test(text)) break;
    }
  } finally { await reader.cancel().catch(() => {}); }
  const end = text.search(/<\/head\s*>/i);
  return end < 0 ? null : pagePublic(text.slice(0, end), u);
}
function publicPage(value) {
  const u = parsed(value); if (!u) return Promise.resolve(false);
  u.search = ''; u.hash = '';
  const k = u.href, old = cache.get(k);
  if (old && old.until > Date.now()) return old.promise;
  if (cache.size >= 20000) for (const [key, x] of cache) { if (x.until <= Date.now()) cache.delete(key); }
  const entry = { until: Infinity };
  entry.promise = new Promise(resolve => { queue.push({ url: u, resolve }); pump(); })
    .then(ok => { entry.until = Date.now() + (ok === null ? KEEP_UNSURE : KEEP_SURE); return ok; });
  cache.set(k, entry); return entry.promise;
}
const tokenKeys = name => [...new Set(String(name || '').toUpperCase().split(/[^A-Z0-9.\-]+/).flatMap(s => skuKeys(s)).filter(k => /[A-Z]/.test(k) && /\d/.test(k)))];
const rowKeys = (r, has) => r.bundle
  ? String([r.parentSku, r.sku].find(x => /[+&]/.test(x)) || '').split(/[+&]/).map(s => skuKeys(s, has))
  : [r.parentSku || r.sku ? skuKeys(r.parentSku || r.sku, has) : tokenKeys(r.name)];
// onProgress(p) — 업로드 화면의 진행 표시 (2026-11-30): { phase: 'sitemap' } → { phase: 'verify', total, done, matched, pages, unsure }
//   total · done · matched 는 모델(SKU) 단위 (같은 모델이 여러 행이면 한 번), pages 는 확인한 lg.com 페이지, unsure 는 그중 '확인 못 함'
async function select(out, country, idx, probe = publicPage, onProgress = () => {}) {
  const cc = String(country || '').toLowerCase();
  const by = out.cols.status ? 'status' : 'match';
  const eligible = out.rows.filter(r => live(r, out.cols));
  const t0 = Date.now();
  const stats = { phase: 'sitemap', total: 0, done: 0, matched: 0, pages: 0, unsure: 0, expect: 0, sitemapMs: 0, ms: 0 };
  const report = () => { try { onProgress({ ...stats }); } catch (_) {} };
  if (!eligible.length) { stats.phase = 'done'; report(); return { by, hits: new Map(), stats }; }
  stats.expect = eligible.length;   // 모델 수를 알기 전 진행 % 의 어림 (bulk-eta.uploadPct)
  report();
  const own = Object.values(idx.products).filter(p => p.country === cc);
  const sites = [...new Set([cc, ...own.map(p => parsed(p.url)?.pathname.split('/')[1])].filter(s => sitemap.siteOk(s) && s.slice(0, 2) === cc))];
  const indices = await Promise.all(sites.map(async site => {
    // 운영 서버(싱가포르)에서는 lg.com 이 사이트맵도 'Access Denied' 로 막는다 — 다른 화면들처럼 막히면 Firecrawl 로 (12시간 캐시, 2026-11-28)
    try { return { site, ...(await sitemap.index(site)) }; } catch (_) { return null; }
  }));
  stats.sitemapMs = Date.now() - t0;
  const look = async u => { const v = await probe(u); stats.pages++; if (v === null) stats.unsure++; return v; };
  const ownByPath = new Map(own.flatMap(p => { const u = parsed(p.url); return u ? [[keyOf(u), p]] : []; }));
  const resolve = async keys => {
    const exact = keys.filter(key => indices.some(i => i?.idx.has(key)));
    // Don't guess the model when different exact models can explain this row.
    // 사이트맵을 받았는데 없으면 매칭 없음 (그 행은 그대로). 사이트맵을 아예 못 받았을 때만: 이미 CLIA 에 크롤된
    // 같은 나라 제품 중 모델이 정확히 같은 것 하나 (크롤 = LG.com 에 있던 제품)
    if (!exact.length) {
      if (indices.some(Boolean)) return null;
      const known = [...new Set(keys.flatMap(key => (idx.byModel?.get(key) || []).map(slug => idx.products[slug]).filter(x => x && x.country === cc)))];
      const models = new Set(known.map(x => norm(x.model)));
      if (models.size !== 1 || known.length !== 1) return null;
      return (await look(known[0].url)) === false ? null : known[0];   // 확실히 없어진 페이지(404 · noindex)는 빼고, 모르면 포함
    }
    if (exact.length !== 1) return null;
    const key = exact[0], paths = new Map();
    for (const index of indices.filter(Boolean)) {
      for (const entry of index.idx.get(key) || []) {
        const u = parsed(entry.url);
        if (!u || u.pathname.split('/')[1] !== index.site || norm(u.pathname.split('/').filter(Boolean).at(-1).replace(/\.html?$/i, '')) !== key) continue;
        paths.set(keyOf(u), { ...entry, url: u.href, local: ownByPath.get(keyOf(u)) });
      }
    }
    const ranked = [...paths.values()].sort((a, b) => Number(!!b.local) - Number(!!a.local) || String(b.lastmod).localeCompare(String(a.lastmod)) || a.url.localeCompare(b.url));
    let unsure = null;   // 확인 못 한 첫 후보 (이미 CLIA 에 있는 주소가 먼저 오도록 정렬돼 있다)
    for (const p of ranked) {
      const seen = await look(p.url);
      if (seen === true) return p.local || { ...classifyUrl(p.url), register: true };
      if (seen === null && !unsure) unsure = p;
    }
    return unsure ? unsure.local || { ...classifyUrl(unsure.url), register: true } : null;
  };
  // 먼저 확인할 모델을 모두 모은다 (진행 표시의 '전체' 숫자) → 그다음 한꺼번에 확인
  // 접미사 전용 페이지(사은품 · 묶음)가 사이트맵이나 같은 나라 CLIA 제품에 있으면 기본 모델 대신 그것 (bulk-catalog skuKeys)
  const ownModels = new Set(own.map(p => norm(p.model)));
  const has = key => ownModels.has(key) || indices.some(i => i?.idx.has(key));
  const todo = eligible.map(r => [r, rowKeys(r, has)]).filter(([r, keys]) => keys.length && keys.length <= 6 && !(r.bundle && keys.length < 2));
  const pending = new Map();
  for (const [, keys] of todo) for (const k of keys) pending.set(JSON.stringify(k), k);
  stats.phase = 'verify'; stats.total = pending.size; report();
  for (const [k, keys] of pending) pending.set(k, resolve(keys).then(v => { stats.done++; if (v) stats.matched++; report(); return v; }));
  const hits = new Map();
  await Promise.all(todo.map(async ([r, keys]) => {
    const parts = await Promise.all(keys.map(k => pending.get(JSON.stringify(k))));
    if (parts.every(Boolean)) hits.set(r.row, parts);
  }));
  stats.phase = 'done'; stats.ms = Date.now() - t0; report();
  return { by, hits, stats };
}
module.exports = { live, select, pagePublic, publicPage, _verifyPage: verifyPage };
