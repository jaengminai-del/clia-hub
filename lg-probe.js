/**
 * lg-probe.js — 화이트리스트로 lg.com 이 CLIA 에 정말 풀렸는지 소량 시험 (2026-12-14, 장혁님 · 강재영 선임 메일)
 *
 * 읽기만 한다: 캐시 · 작업 · 버킷에 아무것도 쓰지 않는다. 결과는 이 프로세스 메모리에만 (재배포하면 사라진다).
 * 모든 lg.com 요청은 lg-rate.js 의 초당 상한 · CLIA-Bot UA 를 탄다 (server.js 가 fetch 를 감싼다 · CLI 는 여기서 감싼다).
 *
 *   PDP 페이지   — 직접 GET (Firecrawl 없이). 상태 · 시간 · 크기 · 막힘 페이지인지 · 제품 페이지인지
 *   스펙         — lg.com 은 스펙을 따로 부르지 않고 PDP HTML 안에 싣는다 (component_parser.py SPEC_COMPONENT_IDS PD0008 · ST0035, c-specs)
 *                  → 받은 HTML 에 스펙 블록과 줄이 있는지 센다
 *   이미지       — PDP 의 /content/dam 이미지 몇 장 (기본 3)
 *   에셋         — PDP 가 부르는 lg.com CSS · JS 하나씩
 *   Firecrawl    — 앞쪽 몇 개(기본 0)만 같은 PDP 를 Firecrawl 로 받아 글자 수 · 이미지 수 · 스펙 줄 수를 비교 (유료 — 1건 = 1 크레딧)
 *   출구 IP      — api.ipify.org (lg.com 아님)
 *
 * 관리자 API (server.js): POST /api/v1/admin/lg-probe { job | urls, n, images, firecrawl } → 뒤에서 · GET /api/v1/admin/lg-probe → 진행 · 결과
 * CLI (등록 안 된 곳에서 비교): node lg-probe.js <url…>  또는  node lg-probe.js --sitemap th 8
 */
const lgRate = require('./lg-rate');

const DAM_RE = /https?:\/\/(?:www\.)?lg\.com\/content\/dam\/[^"'\s)<>,]+?\.(?:jpe?g|png|webp|avif)/gi;
const DAM_REL_RE = /["'(](\/content\/dam\/[^"'\s)<>,]+?\.(?:jpe?g|png|webp|avif))/gi;
// 막힘 · 챌린지 페이지의 표시 (Akamai · 일반 WAF)
const CHALLENGE = [
  [/<title>\s*Access Denied\s*<\/title>/i, 'access-denied'],
  [/Pardon Our Interruption/i, 'pardon-interruption'],
  [/\/_sec\/cp_challenge|sec-if-cpt|bm-verify|_abck.*challenge/i, 'akamai-challenge'],
  [/Request unsuccessful\. Incapsula|_Incapsula_Resource/i, 'incapsula'],
  [/Attention Required! \| Cloudflare|cf-chl-/i, 'cloudflare'],
  [/errors\.edgesuite\.net/i, 'edgesuite-error'],
];
const SPEC_RE = /c-specs|c-spec-table|c-compare-selling__spec|PD0008|ST0035/;
const SPEC_ROW_RE = /c-compare-selling__spec-name|c-spec-table__(?:label|title|name)|<dt[\s>]/gi;

function challengeOf(html) { for (const [re, k] of CHALLENGE) if (re.test(html)) return k; return null; }
function textLen(html) {
  return String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim().length;
}
function damImages(html) {
  const s = new Set();
  for (const m of String(html || '').matchAll(DAM_RE)) s.add(m[0].replace(/^http:/, 'https:'));
  for (const m of String(html || '').matchAll(DAM_REL_RE)) s.add('https://www.lg.com' + m[1]);
  return [...s];
}
function assetsOf(html) {
  const out = [];
  const css = String(html).match(/<link[^>]+rel=["']?stylesheet["']?[^>]*href=["']([^"']+)["']/i) || String(html).match(/<link[^>]+href=["']([^"']+\.css[^"']*)["']/i);
  const js = String(html).match(/<script[^>]+src=["']([^"']+)["']/i);
  for (const m of [css, js]) {
    if (!m) continue;
    try { const u = new URL(m[1].replace(/&amp;/g, '&'), 'https://www.lg.com/'); if (lgRate.isLgHost(u.href)) out.push(u.href); } catch (_) {}
  }
  return out;
}
function pageFacts(html) {
  const title = (String(html).match(/<title[^>]*>([^<]*)/i) || [])[1] || '';
  return {
    title: title.trim().slice(0, 120),
    product: /"@type"\s*:\s*"Product"/.test(html),
    challenge: challengeOf(html),
    spec: SPEC_RE.test(html), specRows: (String(html).match(SPEC_ROW_RE) || []).length,
    textLen: textLen(html), images: damImages(html).length,
  };
}

async function timed(url, { kind, maxBytes = 25 * 1024 * 1024 } = {}) {
  // 자리를 먼저 잡고(줄 서는 시간은 빼고) 응답 시간만 잰다 — fetch 는 HELD 머리를 보고 다시 줄 서지 않는다(UA 는 바꾼다)
  const release = lgRate.isLgHost(url) ? await lgRate.acquire() : () => {};
  const t0 = Date.now();
  try {
    const r = await fetch(url, {
      redirect: 'follow', signal: AbortSignal.timeout(45000),
      headers: { [lgRate.HELD]: '1', Accept: kind === 'image' ? 'image/avif,image/webp,image/*,*/*;q=0.8' : kind === 'asset' ? '*/*' : 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', Referer: 'https://www.lg.com/' },
    });
    release(r.status, r.headers.get('retry-after'));
    const buf = Buffer.from(await r.arrayBuffer());
    return { url, status: r.status, ms: Date.now() - t0, bytes: buf.length > maxBytes ? maxBytes : buf.length, ctype: r.headers.get('content-type') || '', final: r.url, body: kind === 'page' ? buf.toString('utf8') : null,
      server: r.headers.get('server') || '', akamai: r.headers.get('x-akamai-transformed') || r.headers.get('akamai-grn') || '' };
  } catch (e) { release(); return { url, status: 0, ms: Date.now() - t0, error: String(e.message || e).slice(0, 160) }; }
}

async function firecrawlFacts(url) {
  const key = process.env.FIRECRAWL_API_KEY;
  if (!key) return { error: 'no FIRECRAWL_API_KEY' };
  const base = (process.env.FIRECRAWL_API_BASE || 'https://api.firecrawl.dev').replace(/\/$/, '');
  const t0 = Date.now();
  try {
    const r = await fetch(`${base}/v1/scrape`, { method: 'POST', signal: AbortSignal.timeout(120000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, formats: ['rawHtml'], onlyMainContent: false }) });
    const j = await r.json().catch(() => ({}));
    const html = (j.data && (j.data.rawHtml || j.data.html)) || '';
    return { status: r.status, ms: Date.now() - t0, ...(html ? pageFacts(html) : { error: (j.error || 'no html').toString().slice(0, 160) }) };
  } catch (e) { return { error: String(e.message || e).slice(0, 160), ms: Date.now() - t0 }; }
}

async function egressIp() {
  try { const r = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(10000) }); return (await r.json()).ip || null; } catch (_) { return null; }
}

// 제품군 고루: 같은 그룹에서 차례로 하나씩 (round-robin)
function pickSpread(items, n, groupOf) {
  const by = new Map();
  for (const it of items) { const g = groupOf(it); if (!by.has(g)) by.set(g, []); by.get(g).push(it); }
  const groups = [...by.values()], out = [];
  for (let i = 0; out.length < n && groups.some((g) => g.length > i); i++) for (const g of groups) if (g[i] && out.length < n) out.push(g[i]);
  return out;
}

const pct = (a, b) => (b ? `${a}/${b}` : '0/0');
function median(xs) { const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; }
function p90(xs) { const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.9))] : null; }
function statusDist(rs) { const d = {}; for (const r of rs) { const k = r.challenge ? `${r.status} ${r.challenge}` : String(r.status || ('error' + (r.error ? '' : ''))); d[k] = (d[k] || 0) + 1; } return d; }

/** targets: [{url, model, group}] */
async function probe(targets, { images = 3, firecrawl = 0, onStep } = {}) {
  const st = { startedAt: new Date().toISOString(), ua: lgRate.botUa() ? lgRate.UA : 'browser UA (LG_UA=chrome)', rate: lgRate.stats().rate,
    egressIp: await egressIp(), pages: [], images: [], assets: [], firecrawl: [], done: false };
  const before = lgRate.stats().started;
  const t0 = Date.now();
  await Promise.all(targets.map(async (t, i) => {
    const p = await timed(t.url, { kind: 'page' });
    const facts = p.body ? pageFacts(p.body) : {};
    const ok = p.status === 200 && !facts.challenge && facts.product !== false;
    st.pages.push({ i, url: t.url, model: t.model || '', group: t.group || '', status: p.status, ms: p.ms, bytes: p.bytes, final: p.final, error: p.error, ...facts, ok, server: p.server });
    onStep && onStep(st);
    if (!p.body || facts.challenge) return;
    const imgs = damImages(p.body);
    const pick = imgs.length <= images ? imgs : Array.from({ length: images }, (_, k) => imgs[Math.floor((k * imgs.length) / images)]);
    const [ri, ra] = await Promise.all([
      Promise.all(pick.map((u) => timed(u, { kind: 'image' }))),
      Promise.all(assetsOf(p.body).map((u) => timed(u, { kind: 'asset' }))),
    ]);
    for (const r of ri) st.images.push({ page: i, url: r.url, status: r.status, ms: r.ms, bytes: r.bytes, ctype: r.ctype, error: r.error, ok: r.status === 200 && /^image\//.test(r.ctype) && r.bytes > 300 });
    for (const r of ra) st.assets.push({ page: i, url: r.url, status: r.status, ms: r.ms, bytes: r.bytes, ctype: r.ctype, error: r.error, ok: r.status === 200 && r.bytes > 0 });
    onStep && onStep(st);
  }));
  for (const t of targets.slice(0, Math.max(0, firecrawl))) {
    const fc = await firecrawlFacts(t.url);
    const d = st.pages.find((p) => p.url === t.url) || {};
    st.firecrawl.push({ url: t.url, direct: { textLen: d.textLen, images: d.images, specRows: d.specRows, title: d.title }, firecrawl: fc,
      sameTitle: !!(d.title && fc.title && d.title === fc.title), sameImages: d.images === fc.images, sameSpecRows: d.specRows === fc.specRows,
      textRatio: d.textLen && fc.textLen ? +(d.textLen / fc.textLen).toFixed(3) : null });
    onStep && onStep(st);
  }
  st.pages.sort((a, b) => a.i - b.i);
  const rs = lgRate.stats();
  st.summary = {
    seconds: +((Date.now() - t0) / 1000).toFixed(1), lgRequests: rs.started - before, maxInAnySecond: rs.maxInWindow, rests: rs.rests,
    pages: pct(st.pages.filter((p) => p.ok).length, st.pages.length),
    spec: pct(st.pages.filter((p) => p.ok && p.spec).length, st.pages.filter((p) => p.ok).length),
    images: pct(st.images.filter((x) => x.ok).length, st.images.length),
    assets: pct(st.assets.filter((x) => x.ok).length, st.assets.length),
    pageStatus: statusDist(st.pages), imageStatus: statusDist(st.images), assetStatus: statusDist(st.assets),
    pageMs: { median: median(st.pages.map((p) => p.ms)), p90: p90(st.pages.map((p) => p.ms)) },
    imageMs: { median: median(st.images.map((p) => p.ms)), p90: p90(st.images.map((p) => p.ms)) },
    blocked: [...st.pages, ...st.images, ...st.assets].filter((x) => !x.ok).map((x) => ({ url: x.url, status: x.status, challenge: x.challenge || null, error: x.error || null, title: x.title || undefined })),
  };
  st.done = true; st.finishedAt = new Date().toISOString();
  return st;
}

// ── 관리자 API ──
let current = null;
function router(getJob = (id) => require('./bulk-jobs').getJob(id), groupOf = (it) => require('./bulk-jobs')._groupOf(it).grp) {
  const express = require('express');
  const { admin } = require('./auth/routes');
  const r = express.Router();
  r.post('/api/v1/admin/lg-probe', express.json(), admin, async (req, res) => {
    if (current && !current.done) return res.status(409).json({ code: 'running' });
    const b = req.body || {};
    const n = Math.max(1, Math.min(40, parseInt(b.n, 10) || 30));
    const opts = { images: Math.max(0, Math.min(5, b.images == null ? 3 : parseInt(b.images, 10) || 0)), firecrawl: Math.max(0, Math.min(10, parseInt(b.firecrawl, 10) || 0)) };
    let targets = [];
    if (Array.isArray(b.urls)) targets = b.urls.map((u) => String(u)).filter((u) => lgRate.isLgHost(u)).slice(0, n).map((url) => ({ url }));
    else {
      const id = String(b.job || '');
      if (!/^[0-9a-f]{16}$/.test(id)) return res.status(400).json({ code: 'bad_job' });
      const j = await Promise.resolve(getJob(id)).catch(() => null);
      if (!j) return res.status(404).json({ code: 'no_job' });
      const items = (j.items || []).filter((it) => it.url && lgRate.isLgHost(it.url));
      targets = pickSpread(items, n, (it) => groupOf(it) || 'Other').map((it) => ({ url: it.url, model: it.model, group: groupOf(it) || 'Other' }));
    }
    if (!targets.length) return res.status(400).json({ code: 'no_targets' });
    current = { done: false, startedAt: new Date().toISOString(), targets: targets.length };
    probe(targets, { ...opts, onStep: (s) => { current = s; } }).then((s) => { current = s; }, (e) => { current = { done: true, error: String(e.message || e) }; });
    res.status(202).set('Cache-Control', 'no-store').json({ started: true, targets: targets.length, ...opts });
  });
  r.get('/api/v1/admin/lg-probe', admin, (req, res) => {
    if (!current) return res.status(404).json({ code: 'no_run' });
    res.set('Cache-Control', 'no-store').json(current);
  });
  return r;
}

module.exports = { probe, pageFacts, damImages, assetsOf, challengeOf, pickSpread, router, egressIp };

// ── CLI: 등록 안 된 곳에서 같은 시험 (비교용) ──
if (require.main === module) {
  (async () => {
    lgRate.install();
    const a = process.argv.slice(2);
    let targets;
    if (a[0] === '--sitemap') {
      const cc = a[1] || 'th', n = parseInt(a[2], 10) || 8;
      const xml = await (await fetch(`https://www.lg.com/${cc}/sitemap.xml`)).text();
      let locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
      if (locs.every((u) => /\.xml$/.test(u))) {   // 사이트맵 묶음 → 제품 사이트맵 하나
        const sub = locs.find((u) => /product/i.test(u)) || locs[0];
        locs = [...(await (await fetch(sub)).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
      }
      const grp = (u) => (new URL(u).pathname.split('/')[2] || 'other');
      targets = pickSpread(locs.filter((u) => new URL(u).pathname.split('/').length >= 4).map((url) => ({ url, group: grp(url) })), n, (t) => t.group);
    } else targets = a.map((url) => ({ url }));
    const s = await probe(targets, { images: 3 });
    console.log(JSON.stringify(s, null, 1));
  })().catch((e) => { console.error(e); process.exit(1); });
}
