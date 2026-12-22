/**
 * admin-lg.js — LG.com 제품 정보만 가져오기 (2026-12-22, 어드민 「제품 등록하기」)
 *
 * PIM 제품마다 LG.com 페이지 소스만 받아 SKU · 판매 상태 · 분류 · 바코드 · 가격을 읽는다. 화면을 열지 않고 이미지도 받지 않는다 —
 * 콘텐츠(이미지 · 글 · 스펙)는 사용자가 제품을 등록할 때 크롤한다. PIM · LG.com · 마켓을 SKU 로 비교하는 데 쓴다 (admin-models.js linkOf).
 *   태국 실측: 소스에 제품 데이터가 있는 70개 모두 PIM 과 SKU · Model ID 가 같음
 *
 * 언제: PIM 엑셀을 올렸을 때 + 하루 한 번. 아직 안 본 제품과, 사이트맵 수정일이 마지막 확인보다 나중인 제품만 받는다.
 *       페이지가 없던 제품은 RECHECK_DAYS 마다 다시 본다.
 * 속도: lg-fetch 의 낮은 줄(low) — 서버 전체의 초당 상한을 같이 세고, 크롤 · 벌크가 먼저. Firecrawl(유료)은 쓰지 않는다.
 *       BLOCK_STREAK 번 연달아 확인하지 못하면 멈추고 PAUSE_MS 뒤 이어서 한다.
 * 환경 변수: LG_INFO_SITES = 켤 사이트 (기본 TH, 쉼표로 여러 개, off = 끔)
 * 저장: admin/models/lg-<SITE>.json { site, checkedAt, rows: { 주소 키: { at, url, none 또는 nosku } | { at, url, sku, id, model, name, st, cat, ean, price, cur } } }
 */
const { spawn } = require('child_process');

const DAY = 864e5, RECHECK_DAYS = 7, SAVE_EVERY = 50, BLOCK_STREAK = 5, PAUSE_MS = 30 * 60 * 1000, CONC = 2;
const sites = () => String(process.env.LG_INFO_SITES || 'TH').toUpperCase().split(',').map((s) => s.trim()).filter((s) => /^[A-Z]{2}(_[A-Z]{2})?$/.test(s));
const runs = new Map();   // SITE → { done, total } 지금 돌고 있는 것
const pausedUntil = new Map();
let H = null;             // admin-models 의 저장 함수들 { read, write, getList, urlOf, pageKey }
const states = new Map();

async function getState(site) {
  if (!states.has(site)) states.set(site, (await H.read(`lg-${site}.json`)) || { site, checkedAt: 0, rows: {} });
  return states.get(site);
}

/** 페이지 소스 → 제품 정보: product_info.py 를 하나 띄워 두고 한 줄씩 주고받는다 */
function parser() {
  const { resolvePython, CRAWLER_DIR } = require('./crawler-routes');
  const p = spawn(resolvePython(), ['product_info.py', '--lines'], { cwd: CRAWLER_DIR, env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, stdio: ['pipe', 'pipe', 'inherit'] });
  const wait = []; let buf = '', dead = null;
  const die = (e) => { dead = dead || e; for (const w of wait.splice(0)) w.no(dead); };
  p.on('error', die); p.on('close', () => die(new Error('product_info.py stopped'))); p.stdin.on('error', die);
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) { const w = wait.shift(); if (w) try { w.ok(JSON.parse(buf.slice(0, i))); } catch (e) { w.no(e); } }
  });
  return { parse: (html, url) => new Promise((ok, no) => { if (dead) return no(dead); wait.push({ ok, no }); p.stdin.write(JSON.stringify({ html, url }) + '\n'); }), close: () => { try { p.stdin.end(); } catch (_) {} } };
}

const deps = {   // 테스트가 바꿔 끼운다
  page: (url) => require('./lg-fetch').page(url, { low: true, fallback: false }),
  sitemap: async (site) => {   // 주소 키 → 수정일(ms)
    const { idx } = await require('./bulk-sitemap').index(site.toLowerCase(), { directOnly: true }), m = new Map();
    for (const a of idx.values()) for (const x of a) { const k = H.pageKey(x.url), t = Date.parse(x.lastmod) || 0; if (t >= (m.get(k) || 0)) m.set(k, t); }
    return m;
  },
  parser,
};

/** 받은 페이지 → 저장할 기록. 확인하지 못했으면(막힘 · 오류 · 봇 확인 화면) null — 예전 기록을 그대로 둔다 */
async function look(url, parse) {
  const r = await deps.page(url), at = Date.now();
  if (!r) return null;
  if (r.statusCode === 404 || r.statusCode === 410) return { at, url, none: true };
  if (r.statusCode !== 200) return null;
  if (r.url && H.pageKey(r.url) !== H.pageKey(url)) return new URL(r.url).pathname.split('/')[1] === new URL(url).pathname.split('/')[1] ? { at, url, none: true } : null;   // 분류 화면 등으로 보냄 = 없어진 제품
  const d = await parse(r.html || '', url);
  if (!d || d.error) throw new Error('product_info.py: ' + (d && d.error));   // 읽지 못한 것은 'SKU 없음'이 아니다
  if (d.sku) return { at, url, ...d };
  return /<link[^>]+rel="canonical"[^>]*lg\.com\//i.test(r.html || '') ? { at, url, nosku: true } : null;   // 제대로 된 LG.com 페이지인데 제품 데이터가 없음 (봇 확인 화면은 아님)
}

const known = (o) => !!(o.sku || o.none || o.nosku);   // 예전 판이 남긴 { empty } 는 읽지 못한 것이라 다시 본다
/** 이번에 볼 제품 [[키, 주소]] */
function todo(list, state, mod) {
  const out = new Map();
  for (const r of Object.values(list.rows).sort((x, y) => H.timeOf(y.aq) - H.timeOf(x.aq))) {   // 최근에 발행한 제품부터
    const url = H.urlOf(r.url), k = url && H.pageKey(url), was = k && state.rows[k];
    if (!k || out.has(k)) continue;
    if (!was || !known(was) || (mod && mod.get(k) > was.at) || ((was.none || was.nosku) && Date.now() - was.at > RECHECK_DAYS * DAY)) out.set(k, url);
  }
  return [...out];
}

async function run(site) {
  if (runs.has(site)) return null;
  const me = { done: 0, total: 0 }; runs.set(site, me);
  let px = null, state = null, dirty = 0;
  const save = async () => { if (dirty) { dirty = 0; await H.write(`lg-${site}.json`, state); } };
  try {
    const list = await H.getList(site);
    if (!list) return null;
    state = await getState(site);
    let mod = null;
    try { mod = await deps.sitemap(site); } catch (e) { console.warn(`[lg-info] ${site} sitemap: ${e.message}`); }   // 못 받아도 안 본 제품은 본다
    const q = todo(list, state, mod);
    me.total = q.length;
    let miss = 0, left = 0, saving = Promise.resolve();
    if (q.length) {
      px = deps.parser();
      await Promise.all(Array.from({ length: CONC }, async () => {
        while (q.length && miss < BLOCK_STREAK && !require('./drain').isDraining()) {   // 재배포로 꺼지는 중이면 새 서버가 이어서
          const [k, url] = q.shift();
          let o = null;
          try { o = await look(url, px.parse); } catch (e) { console.warn(`[lg-info] ${url} — ${e.message}`); }
          me.done++;
          if (!o) { miss++; left++; continue; }
          miss = 0; state.rows[k] = o;
          if (++dirty >= SAVE_EVERY) { saving = saving.then(save); await saving; }
        }
      }));
    }
    const blocked = miss >= BLOCK_STREAK;
    if (blocked) pausedUntil.set(site, Date.now() + PAUSE_MS);
    else if (mod && !q.length) { state.checkedAt = Date.now(); dirty++; }
    await saving; await save();
    if (me.total) console.log(`[lg-info] ${site}: ${me.done - left} / ${me.total}${left ? ` · ${left} not checked` : ''}${blocked ? ' · paused, LG.com blocked' : ''}`);
    return { done: me.done - left, total: me.total, blocked };
  } finally {
    if (px) px.close();
    runs.delete(site);
  }
}

let on = false;
async function tick() {
  for (const site of sites()) {
    if (runs.has(site) || (pausedUntil.get(site) || 0) > Date.now()) continue;
    const list = await H.getList(site);
    if (!list) continue;
    const state = await getState(site);
    if (Date.now() - state.checkedAt > DAY || todo(list, state, null).length) await run(site);
  }
}
const kick = () => { if (on) tick().catch((e) => console.warn('[lg-info]', e.message)); };
/** 서버가 켜질 때 한 번 (server.js) */
function start() {
  if (on || !sites().length) return;
  on = true;
  setTimeout(kick, 2 * 60 * 1000).unref();   // 크롤 결과 복원이 먼저
  setInterval(kick, 30 * 60 * 1000).unref();
}
const progress = (site) => { const r = runs.get(site); return r && r.total ? { ...r } : null; };

module.exports = { init: (h) => { H = h; }, start, kick, run, getState, progress, sites, todo, known, _deps: deps, _reset: () => { states.clear(); runs.clear(); pausedUntil.clear(); } };
