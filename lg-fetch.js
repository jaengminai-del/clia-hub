/**
 * lg-fetch.js — 서버가 lg.com 에 가는 요청은 모두 여기로 (2026-12-01, 장혁 결정)
 *
 * 기본은 직접 접속이되 '진짜 Chrome 처럼' (LG_VIA=cffi): crawler-py/lg_worker.py — curl_cffi(impersonate=chrome)로 TLS · HTTP2 지문까지 Chrome,
 * 세션 풀(쿠키 · 머리를 세션 단위로, 403/429 난 세션은 은퇴), 실제 Chrome(Patchright)으로 받은 Akamai 쿠키를 심고 파일 + 버킷에 저장.
 * LG_VIA=chrome 이면 상시 Chrome(Puppeteer) 페이지 안 fetch (비교용 · 예비).
 *   예전 벌크 경로(Node fetch · https.get — UA 없음 · Node TLS 지문)는 운영에서 자주 막혔다 (11/28 TH 이미지 · 11/30 매칭 794/900 확인 못 함 ·
 *   12/1 SG 이미지). 크롤(pdp_pipeline_sl)은 Chrome 위장이라 통과하던 것과 같은 방식으로.
 *   속도 조절: 서버 전체 동시 LG_FETCH_CONC(기본 4) · 요청 사이 50~250ms 무작위 · 403/429 가 오면 전체가 잠깐 쉬고(5 → 10 → 20 → 40초)
 *   첫 화면을 다시 열어 쿠키를 새로 받은 뒤 다시. 그래도 막히면 Firecrawl(기존 FIRECRAWL_API_KEY) — 마지막 폴백.
 *
 *   page(url, { headOnly })   → { html, statusCode, url (최종), contentType, via }   headOnly: </head> 까지만 읽고 끊는다 (업로드 매칭 확인)
 *   binary(url)               → { buf, statusCode, contentType, via }                 이미지 · 파일
 *   usage()                   → 이 서버가 시작한 뒤: chrome · plain · firecrawl 호출 수 · 막힘(403/429) 수 · 쉰 시간
 * 환경 변수: LG_VIA = cffi(기본) | chrome(Puppeteer 페이지 안) | plain(Chrome 헤더만 붙인 Node 요청 — 예전 방식에 가까움) | firecrawl(Firecrawl 만)
 *           LG_FIRECRAWL_FALLBACK=0 이면 Firecrawl 폴백 끔 · LG_FETCH_CONC 동시 수
 * 이미 받은 것(로컬 · 버킷 사본)을 먼저 쓰는 것은 부르는 쪽(image-cache.js 등)의 몫 — 여기는 '정말 lg.com 에 가야 할 때'만.
 */
const CONC = Math.max(1, Math.min(16, parseInt(process.env.LG_FETCH_CONC, 10) || 4));
const FC_BASE = (process.env.FIRECRAWL_API_BASE || 'https://api.firecrawl.dev').replace(/\/$/, '');
const via = () => (['plain', 'firecrawl', 'chrome'].includes(process.env.LG_VIA) ? process.env.LG_VIA : 'cffi');
// 롤백 스위치 (2026-12-01): LG_DIRECT=only 면 이 PR 전의 방식 그대로 — Node fetch 한 번(UA · Accept 만), 일꾼 · 세션 풀 · 쉬기 없음,
//   Firecrawl 은 예전처럼 사이트맵(전체 페이지)에서만. 페이지 확인 · 이미지 사본은 bulk-check-match · image-cache 가 예전 함수를 직접 쓴다
const legacy = () => process.env.LG_DIRECT === 'only';
const LEGACY_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const fcOn = () => process.env.LG_FIRECRAWL_FALLBACK !== '0' && !!process.env.FIRECRAWL_API_KEY;
const isLg = (u) => { try { const h = new URL(u).hostname; return h === 'lg.com' || h.endsWith('.lg.com'); } catch (_) { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Chrome 과 같은 요청 머리 (plain 경로 · Python 쪽과 같은 값). 브라우저 안 fetch 는 Chrome 이 스스로 붙인다
const CHROME_MAJOR = 131;
const UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`;
const CH = `"Google Chrome";v="${CHROME_MAJOR}", "Chromium";v="${CHROME_MAJOR}", "Not_A Brand";v="24"`;
const headersFor = (kind) => ({
  'User-Agent': require('./lg-rate').botUa() ? require('./lg-rate').UA : UA,   // 화이트리스트 UA (2026-12-14) — LG_UA=chrome 이면 예전 Chrome UA
  Accept: kind === 'image' ? 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
    : 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
  'Accept-Language': 'en-US,en;q=0.9',
  'Accept-Encoding': 'gzip, deflate, br',
  'sec-ch-ua': CH, 'sec-ch-ua-mobile': '?0', 'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': kind === 'image' ? 'image' : 'document', 'sec-fetch-mode': kind === 'image' ? 'no-cors' : 'navigate',
  'sec-fetch-site': kind === 'image' ? 'same-origin' : 'none', ...(kind === 'image' ? {} : { 'sec-fetch-user': '?1', 'Upgrade-Insecure-Requests': '1' }),
  Referer: 'https://www.lg.com/', Connection: 'keep-alive',
});

const counts = { cffi: 0, chrome: 0, plain: 0, firecrawl: 0, blocked: 0, failed: 0, skipped: 0, restWaitMs: 0, warm: 0, since: Date.now() };

// 막힘 모드 (2026-12-20 장혁님 「추후에도 막히면 아예 끝나지 않게 firecrawl 작동되게만 하자」):
//   lg.com 이 이 서버를 연달아 BLOCK_AFTER 번 막으면(403 · 429 · Access Denied) 직접 받기는 PROBE_MS 에 한 번만 시험하고
//   나머지는 lg.com 에 보내지 않고 바로 Firecrawl 로 — 막힌 IP 로 계속 두드리지 않고, 쉬기(최대 60초씩) · 다시 하기를 기다리지 않는다.
//   시험이 통과하면(막히지 않은 응답 — 404 도) 바로 직접 받기로 돌아간다. fc=0(파이프라인이 Firecrawl 을 따로 부름)이면 막힘(403)으로 바로 답한다
const BLOCK_AFTER = 3;
const PROBE_MS = Math.max(10000, parseInt(process.env.LG_BLOCKED_PROBE_MS, 10) || 2 * 60 * 1000);
const blk = { n: 0, on: 0, probeAt: 0 };
function sawBlocked() {
  blk.n++;
  if (blk.n >= BLOCK_AFTER && !blk.on) {
    blk.on = blk.probeAt = Date.now();
    console.warn(`[lg-fetch] 막힘 모드 — lg.com 이 이 서버를 ${blk.n}번 연달아 막음. 직접 받기는 ${Math.round(PROBE_MS / 1000)}초에 한 번만 시험하고 나머지는 Firecrawl${fcOn() ? '' : ' (Firecrawl 꺼짐 — 막힘으로 답함)'}`);
  }
}
function sawOk() {
  if (blk.on) console.log(`[lg-fetch] 막힘 풀림 — 직접 받기로 돌아감 (막힘 모드 ${Math.round((Date.now() - blk.on) / 1000)}초)`);
  blk.n = 0; blk.on = 0;
}
// 지금 lg.com 에 보내지 않고 건너뛸 차례인가 (막힘 모드에서 시험 차례가 아니면). 시험 차례면 다음 시험 시각을 잡는다 (동시 요청 중 하나만 시험)
function skipDirect() {
  if (!blk.on) return false;
  if (Date.now() - blk.probeAt < PROBE_MS) return true;
  blk.probeAt = Date.now();
  return false;
}
const usage = () => ({ ...counts, via: via(), conc: CONC, firecrawlFallback: fcOn(), blockedMode: blk.on ? { since: blk.on, probeAt: blk.probeAt, nextAt: blk.probeAt + PROBE_MS } : null });

// ── 속도 조절: 동시 수 + 무작위 간격 + 막히면 모두 쉼 ──
let active = 0, lastStart = 0, restUntil = 0, strikes = 0;
const waiters = [];
async function turn() {
  while (active >= CONC) await new Promise((r) => waiters.push(r));
  active++;
  for (let w; (w = restUntil - Date.now()) > 0;) { counts.restWaitMs += Math.min(w, 2000); await sleep(Math.min(w, 2000)); }
  const gap = 50 + Math.random() * 200 - (Date.now() - lastStart);
  if (gap > 0) await sleep(gap);
  lastStart = Date.now();
}
function done() { active--; const w = waiters.shift(); if (w) w(); }
function blockedNow() {   // 403/429: 모두 잠깐 쉰다 (5 → 10 → 20 → 40초, 성공하면 다시 5초부터)
  counts.blocked++;
  strikes = Math.min(strikes + 1, 4);
  restUntil = Math.max(restUntil, Date.now() + 5000 * 2 ** (strikes - 1));
  session.stale = true;   // 다음 요청 전에 첫 화면을 다시 열어 쿠키를 새로
}
const isBlocked = (status, text) => status === 403 || status === 429 || (status === 200 && /<title>\s*Access Denied\s*<\/title>/i.test(text || ''));

// ── 상시 Chrome (페이지 한 개, 쿠키 유지) ──
const session = { browser: null, page: null, opening: null, uses: 0, stale: true };
const RECYCLE = 400;
async function chromePage(forUrl) {
  if (session.opening) return session.opening;
  if (session.page && !session.page.isClosed() && !session.stale && session.uses < RECYCLE) return session.page;
  session.opening = (async () => {
    if (!session.browser || !session.browser.connected || session.uses >= RECYCLE) {
      if (session.browser) await session.browser.close().catch(() => {});
      const puppeteer = require('puppeteer');
      const args = ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled', '--lang=en-US,en'];
      if (process.env.LG_FETCH_PROXY) args.push(`--proxy-server=${process.env.LG_FETCH_PROXY}`);   // (로컬 시험용)
      session.browser = await puppeteer.launch({ headless: 'new', args });
      session.page = null; session.uses = 0;
    }
    if (!session.page || session.page.isClosed()) {
      const page = await session.browser.newPage();
      const ver = (await session.browser.version()).match(/\/(\d+)\./);
      const major = ver ? ver[1] : String(CHROME_MAJOR);
      await page.setUserAgent(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`, {
        brands: [{ brand: 'Google Chrome', version: major }, { brand: 'Chromium', version: major }, { brand: 'Not_A Brand', version: '24' }],
        fullVersion: `${major}.0.0.0`, platform: 'Windows', platformVersion: '10.0.0', architecture: 'x86', model: '', mobile: false });
      await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' });
      await page.evaluateOnNewDocument(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });
      // lg.com 요청은 서버 하나의 초당 상한 · CLIA-Bot UA (2026-12-14, lg-rate.js)
      await require('./lg-rate').guardPage(page, { skip: (r) => ['image', 'media', 'font', 'stylesheet'].includes(r.resourceType()) && r.isNavigationRequest() === false });
      session.page = page;
    }
    // 첫 화면 한 번 (Akamai 쿠키) — 나라 첫 화면, 실패해도 그대로 진행 (fetch 가 막히면 다시)
    const cc = (/lg\.com\/([a-z]{2})\//i.exec(forUrl || '') || [, 'sg'])[1].toLowerCase();
    counts.warm++;
    await session.page.goto(`https://www.lg.com/${cc}/`, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    session.stale = false;
    return session.page;
  })().finally(() => { session.opening = null; });
  return session.opening;
}

async function viaChrome(url, kind, headOnly) {
  const page = await chromePage(url);
  session.uses++; counts.chrome++;
  const r = await page.evaluate(async ({ url, kind, headOnly }) => {
    const res = await fetch(url, { credentials: 'include', redirect: 'follow',
      headers: kind === 'image' ? { Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' } : { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } });
    const out = { status: res.status, url: res.url, type: res.headers.get('content-type') || '', robots: res.headers.get('x-robots-tag') || '' };
    if (kind === 'image') {
      const b = new Uint8Array(await res.arrayBuffer());
      let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
      out.b64 = btoa(s);
    } else if (headOnly) {
      const reader = res.body.getReader(), dec = new TextDecoder(); let text = '', n = 0;
      while (n < 384 * 1024) { const { value, done } = await reader.read(); if (done) break; n += value.length; text += dec.decode(value, { stream: true }); if (/<\/head\s*>/i.test(text)) break; }
      reader.cancel().catch(() => {});
      out.text = text;
    } else out.text = await res.text();
    return out;
  }, { url, kind, headOnly: !!headOnly });
  return { statusCode: r.status, url: r.url || url, contentType: r.type, robots: r.robots, html: r.text || '', buf: r.b64 != null ? Buffer.from(r.b64, 'base64') : null, via: 'chrome' };
}

// ── curl_cffi 일꾼 (crawler-py/lg_worker.py) — 세션 풀 · 쿠키 · 속도 조절은 일꾼 안에서 ──
const path = require('path'), fs = require('fs');
const SESSION_FILE = process.env.LG_SESSION_FILE || path.join(__dirname, 'media-cache', 'lg-sessions.json');
const worker = { p: null, seq: 0, wait: new Map(), buf: '', restored: null };
async function restoreCookies() {   // 재배포 뒤: 버킷에 저장한 쿠키를 먼저 (agent-browser · browser-use 의 세션 상태 저장처럼)
  if (fs.existsSync(SESSION_FILE)) return;
  const b = await Promise.race([require('./crawl-store').getBuffer('lg/sessions.json').catch(() => null), sleep(5000).then(() => null)]);
  if (b) { fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true }); fs.writeFileSync(SESSION_FILE, b); }
}
function spawnWorker() {
  const dir = path.join(__dirname, 'crawler-py');
  const venv = path.join(dir, '.venv', 'bin', 'python');
  const py = process.env.CRAWLER_PYTHON || (fs.existsSync(venv) ? venv : 'python3');
  const p = require('child_process').spawn(py, ['lg_worker.py'], { cwd: dir, env: { ...process.env, PYTHONIOENCODING: 'utf-8', LG_SESSION_FILE: SESSION_FILE } });
  p.stdout.on('data', (d) => {
    worker.buf += d;
    for (let i; (i = worker.buf.indexOf('\n')) >= 0;) {
      const line = worker.buf.slice(0, i); worker.buf = worker.buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch (_) { continue; }
      if (m.event === 'cookies') {   // 브라우저로 새로 받은 쿠키 → 버킷에도 (재배포 뒤 유지)
        fs.promises.readFile(SESSION_FILE).then((b) => require('./crawl-store').putBuffer('lg/sessions.json', b, 'application/json')).catch(() => {});
        continue;
      }
      const w = worker.wait.get(m.id); if (!w) continue;
      worker.wait.delete(m.id); w(m);
    }
  });
  p.stderr.on('data', (d) => { const t = String(d).trim(); if (t) console.log(t.slice(0, 300)); });
  p.on('exit', () => { if (worker.p === p) worker.p = null; for (const [, w] of worker.wait) w({ status: 0, error: 'lg worker exited' }); worker.wait.clear(); });
  p.stdin.on('error', () => {});
  return p;
}
async function viaCffi(url, kind, headOnly, low, held, high) {
  counts.cffi++;
  if (!worker.restored) worker.restored = restoreCookies().catch(() => {});
  await worker.restored;
  if (!worker.p) worker.p = spawnWorker();
  const id = ++worker.seq;
  const m = await new Promise((resolve) => {
    worker.wait.set(id, resolve);
    worker.p.stdin.write(JSON.stringify({ id, url, kind: kind === 'image' ? 'image' : 'html', head: !!headOnly, ...(low ? { low: true } : {}), ...(high ? { high: true } : {}), ...(held ? { held: true } : {}) }) + '\n');
    setTimeout(() => { if (worker.wait.delete(id)) resolve({ status: 0, error: 'lg worker timeout' }); }, 3 * 60 * 1000);
  });
  if (m.error && !m.status) throw new Error(m.error);
  return { statusCode: m.status, url: m.url || url, contentType: m.ctype || '', html: m.text || '', buf: m.b64 != null ? Buffer.from(m.b64, 'base64') : null,
    via: 'cffi', blocked: !!m.blocked, session: m.session, ms: m.ms };
}
const workerStats = () => new Promise((resolve) => {
  if (!worker.p) return resolve(null);
  const id = ++worker.seq; worker.wait.set(id, resolve);
  worker.p.stdin.write(JSON.stringify({ id, op: 'stats' }) + '\n');
  setTimeout(() => { if (worker.wait.delete(id)) resolve(null); }, 5000);
});

const rateHdr = (low, held, high) => ({ ...(low ? { [require('./lg-rate').LOW]: '1' } : {}), ...(high ? { [require('./lg-rate').HIGH]: '1' } : {}), ...(held ? { [require('./lg-rate').HELD]: '1' } : {}) });
async function viaPlain(url, kind, headOnly, low, held, high) {
  counts.plain++;
  const res = await fetch(url, { headers: { ...headersFor(kind), ...rateHdr(low, held, high) }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
  const out = { statusCode: res.status, url: res.url || url, contentType: res.headers.get('content-type') || '', robots: res.headers.get('x-robots-tag') || '', via: 'plain' };
  if (kind === 'image') out.buf = Buffer.from(await res.arrayBuffer());
  else if (headOnly && res.body) {
    const reader = res.body.getReader(), dec = new TextDecoder(); let text = '', n = 0;
    try { while (n < 384 * 1024) { const { value, done } = await reader.read(); if (done) break; n += value.length; text += dec.decode(value, { stream: true }); if (/<\/head\s*>/i.test(text)) break; } }
    finally { await reader.cancel().catch(() => {}); }
    out.html = text;
  } else out.html = await res.text();
  return out;
}

const api = {
  // Firecrawl (마지막 폴백) — 시험에서 바꿔 끼운다
  firecrawl: async (url, kind) => {
    counts.firecrawl++;
    const seen = (ok, why) => require('./system-status').note('firecrawl', ok, why);   // 어드민 시스템 현황
    const r = await fetch(`${FC_BASE}/v2/scrape`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.FIRECRAWL_API_KEY}` },
      body: JSON.stringify({ url, formats: [kind === 'image' ? 'rawBase64' : 'rawHtml'], onlyMainContent: false, proxy: 'auto', timeout: 60000 }), signal: AbortSignal.timeout(90000) }).catch((e) => { seen(false, e.name); throw e; });
    const j = await r.json().catch(() => ({}));
    seen(r.ok && j.success !== false, r.status);
    if (!r.ok || j.success === false) throw Object.assign(new Error(`firecrawl ${r.status}`), { status: r.status });
    const d = j.data || {}, md = d.metadata || {};
    return { statusCode: md.statusCode || 0, url: md.url || url, contentType: md.contentType || '', html: d.rawHtml || '',
      buf: kind === 'image' ? Buffer.from(String(d.rawBase64 || '').replace(/^data:[^,]*,/, ''), 'base64') : null, via: 'firecrawl' };
  },
  chrome: viaChrome,
  plain: viaPlain,
  cffi: viaCffi,
};

// low (2026-12-15, lg-proxy.js — 디자이너 앱): lg.com 자리를 낮은 우선순위로 (lg-rate.js). chrome 경로(비교용)는 보통 줄 그대로
// held: 부른 쪽이 lg-rate 자리를 이미 받아 둠 — 첫 요청은 다시 줄을 서지 않는다 (다시 하기는 줄을 선다). 부른 쪽이 release 한다
async function get(url, kind, headOnly, fallback = true, low = false, held = false, high = false) {
  if (legacy()) {
    const res = await fetch(url, { headers: { 'User-Agent': LEGACY_UA, Accept: kind === 'image' ? 'image/avif,image/webp,image/png,image/*,*/*;q=0.8' : 'application/xml,text/xml;q=0.9,text/html;q=0.9,*/*;q=0.8', ...rateHdr(low, held, high) }, signal: AbortSignal.timeout(60000) });
    const r = { statusCode: res.status, url: res.url || url, contentType: res.headers.get('content-type') || '', robots: res.headers.get('x-robots-tag') || '', via: 'legacy' };
    if (kind === 'image') r.buf = Buffer.from(await res.arrayBuffer()); else r.html = await res.text();
    if (kind !== 'image' && !headOnly && fallback && fcOn() && isBlocked(r.statusCode, r.html)) { try { return await api.firecrawl(url, kind); } catch (_) {} }
    return r;
  }
  if (via() === 'firecrawl') return api.firecrawl(url, kind);
  let last = null;
  if (via() === 'cffi') {   // 일꾼이 세션 풀 · 쉬기 · 쿠키 새로 받기 · 다시 하기를 한다
    if (skipDirect()) {   // 막힘 모드 — lg.com 에 보내지 않는다
      counts.skipped++;
      if (fallback && fcOn()) { try { return await api.firecrawl(url, kind); } catch (e) { counts.failed++; } }
      return { statusCode: 403, url, contentType: '', html: '', ...(kind === 'image' ? { buf: Buffer.alloc(0) } : {}), via: 'skip', blocked: true };
    }
    try { const r = await api.cffi(url, kind, headOnly, low, held, high); if (!r.blocked && !isBlocked(r.statusCode, r.html)) { sawOk(); return r; } last = r; counts.blocked++; sawBlocked(); }
    catch (e) { last = { error: e }; counts.failed++; }
    if (fallback && fcOn()) { try { return await api.firecrawl(url, kind); } catch (e) { counts.failed++; } }
    if (last && last.error) throw last.error;
    return last;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    await turn();
    try {
      const r = via() === 'plain' ? await api.plain(url, kind, headOnly, low, held && attempt === 0, high) : await api.chrome(url, kind, headOnly);
      if (!isBlocked(r.statusCode, r.html)) { strikes = 0; return r; }
      last = r; blockedNow();
    } catch (e) {
      last = { error: e };
      if (via() === 'chrome') session.stale = true;   // 브라우저가 죽었거나 페이지가 닫힘 — 다음에 새로
      counts.failed++;
    } finally { done(); }
  }
  // 직접이 계속 막히면(또는 실패) 마지막 폴백 — Firecrawl
  if (fallback && fcOn()) { try { return await api.firecrawl(url, kind); } catch (e) { counts.failed++; } }
  if (last && last.error) throw last.error;
  return last;
}

/** 페이지 (headOnly: </head> 까지만) */
// high (2026-12-18): 사람이 화면에서 기다리는 요청(벌크 Check) — lg-rate 의 높은 줄로
const page = (url, { headOnly = false, fallback = true, low = false, held = false, high = false } = {}) => get(url, 'html', headOnly, fallback, low, held, high);
/** 이미지 · 파일 (opts: { fallback, low, held } — 예전 부르는 곳은 그대로 binary(url)) */
const binary = (url, { fallback = true, low = false, held = false } = {}) => get(url, 'image', false, fallback, low, held);
const close = async () => { if (session.browser) await session.browser.close().catch(() => {}); session.browser = null; session.page = null; if (worker.p) { worker.p.kill(); worker.p = null; } };

module.exports = Object.assign(api, { legacy, page, binary, usage, workerStats, isLg, headersFor, close, UA, _counts: counts, _reset: () => { restUntil = 0; strikes = 0; session.stale = true; blk.n = 0; blk.on = 0; blk.probeAt = 0; }, _blk: blk });
