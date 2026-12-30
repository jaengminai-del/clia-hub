#!/usr/bin/env node
// 운영을 읽기만 해서 확인한다 (npm run verify:prod): 배포된 판 · 수치 · 화면. 설명은 SKILL.md.
//   GET 만, 그것도 아래 READ 에 적은 주소만 나간다. 이름만 GET 이고 무언가 시작하는 주소가 있어서다:
//     /api/v1/bulk/jobs/:job (+ /fix)  못 끝낸 행이 있으면 다시 크롤 · 그리기를 시작 (bulk-jobs.js getJob → kickRetries)
//     /api/v1/bulk/jobs/:job/file      받은 기록이 남고 「나간 내용」이 바뀐다 · /api/v1/archive/list?batch=  받기를 한 번 만든다
//     /api/v1/img-thumb · proxy-image · lg-fetch · fullshot  LG.com 에 요청이 나간다 · /media/slices-t|p|m  작은 그림을 새로 만든다
//   저장소가 공개라 결과에 사람 이름 · 메일 · 파일 이름 · 작업 번호를 넣지 않는다 (화면은 응답을 가린 뒤 그린다).
//   --rev=<커밋>  이 커밋이 떠 있어야 통과   --out=<폴더>   --country=th   --base=https://…
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const opt = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const READ = [
  /^\/api\/health$/, /^\/api\/v1\/auth\/(me|lists)$/, /^\/api\/v1\/products$/, /^\/api\/v1\/bulk\/(config|jobs)$/, /^\/api\/v1\/review\/list$/,
  /^\/api\/v1\/review-events$/, /^\/api\/v1\/archive\/summary$/, /^\/api\/v1\/archive\/list$/,
  /^\/media\/slices\/[0-9a-f]{20}\/[\w-]+\.(jpg|png)$/,
  /^\/css\/[\w-]+\.css$/, /^\/(clia|bulk|review|archive|auth|guide|shared|fonts|shopee-lazada-pdp|amazon-aplus|ebay-listing)\/(?!s\/|f\/)[^?]*$/,
];
/** 이 요청을 운영에 보내도 되는가 */
function allowed(method, url, base) {
  const u = new URL(url);
  if (method !== 'GET' || u.origin !== new URL(base).origin) return false;
  if (u.searchParams.has('batch') || u.searchParams.has('job') && u.pathname !== '/api/v1/review-events') return false;
  return READ.some((re) => re.test(u.pathname));
}
const HIDE = /^(by|name|email|file|files|filename|org|actor|user|comment)$|(By|File|Email)$|^(file|up|out|vd|first|last)Name$/;
/** 응답에서 사람 · 파일을 가린다 (모양은 그대로) */
function mask(v, k = '') {
  if (Array.isArray(v)) return v.map((x) => mask(x, k));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([a, x]) => [a, mask(x, HIDE.test(k) ? k : a)]));
  return typeof v === 'string' && v && HIDE.test(k) ? '(hidden)' : v;
}
/** 떠 있는 판이 기대한 커밋인가. 서버가 커밋을 모르면('' — 배포 변수가 없음) 확인한 것이 아니다 */
const sameRev = (want, live) => /^[0-9a-f]{7,40}$/.test(live || '') && want.startsWith(live);
/** 목록은 200건까지만 오고 total 은 전체 수다 (bulk-routes.js GET /api/v1/bulk/jobs) */
const sameCount = (n, total) => n === Math.min(total, 200);
module.exports = { allowed, mask, sameRev, sameCount };

async function main() {
  const base = opt('base', 'https://clia.lge-d2c.com').replace(/\/$/, ''), country = opt('country', 'th'), rev = opt('rev', '');
  const dir = path.resolve(opt('out', fs.mkdtempSync(path.join(os.tmpdir(), 'clia-prod-'))));
  fs.mkdirSync(dir, { recursive: true });
  const pw = require('playwright'), proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined;
  const browser = await pw.chromium.launch({ proxy }).catch(() => pw.chromium.launch({ proxy, executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }));
  let bad = 0; const facts = {}, blocked = {};
  const line = (ok, name, note) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${note ? '  ' + note : ''}`); };
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const get = async (p) => {
      if (!allowed('GET', base + p, base)) throw new Error('읽기 목록에 없는 주소: ' + p);
      const t = Date.now(), r = await ctx.request.get(base + p, { timeout: 90000, maxRedirects: 0 }), body = await r.json().catch(() => null);
      return { status: r.status(), body, ms: Date.now() - t };
    };
    // ── 수치 ──
    const h = await get('/api/health');
    facts.rev = h.body && h.body.rev;
    line(h.status === 200 && h.body.ok && (!rev || sameRev(rev, facts.rev)), 'health', `rev ${facts.rev || '모름'}${rev ? ` (기대 ${rev.slice(0, 7)})` : ''}, ${h.ms} ms`);
    const pr = await get(`/api/v1/products?country=${country}`), list = (pr.body && pr.body.products) || [];
    facts.products = list.length;
    line(pr.status === 200 && list.length > 0, 'products', `${pr.status}, ${list.length}개, ${pr.ms} ms`);
    const other = list.filter((x) => x.url && !new RegExp(`lg\\.com/${country}/`, 'i').test(x.url)).length;
    line(!other, '다른 나라 제품이 섞이지 않음', `${other}개`);
    const jobs = [];
    facts.uploads = {};
    for (const ch of ['all', 'shopee', 'lazada', 'tiktok']) {
      const r = await get(`/api/v1/bulk/jobs?country=${country}&channel=${ch}`), xs = (r.body && r.body.jobs) || [];
      facts.uploads[ch] = { total: r.body && r.body.total, rows: xs.reduce((n, x) => n + (x.rows || 0), 0), decided: xs.reduce((n, x) => n + (x.n || 0), 0), of: xs.reduce((n, x) => n + (x.N || 0), 0) };
      line(r.status === 200 && sameCount(xs.length, r.body.total) && xs.every((x) => x.n <= x.N && x.N <= x.rows), `bulk uploads · ${ch}`, `${r.body && r.body.total}건, 정한 제품 ${facts.uploads[ch].decided}/${facts.uploads[ch].of}, ${r.ms} ms`);
      if (ch !== 'all') jobs.push(...xs);
    }
    const acts = {}; let noWho = 0, order = true;
    for (const r of await Promise.all(jobs.map((j) => get(`/api/v1/review-events?job=${j.id}&limit=500`)))) {
      const ev = (r.body && r.body.events) || [];
      if (r.status !== 200) line(false, 'activity', String(r.status));
      for (const e of ev) { acts[e.action] = (acts[e.action] || 0) + 1; if (!e.by) noWho++; }
      if (ev.some((e, i) => i && e.at > ev[i - 1].at)) order = false;
    }
    facts.activity = acts;
    line(order, 'activity 는 새것부터', `작업 ${jobs.length}개, ` + Object.entries(acts).map(([k, v]) => `${k} ${v}`).join(' · ') + (noWho ? ` · 이름 없는 기록 ${noWho}` : ''));
    for (const m of ['shopee', 'lazada']) {
      const r = await get(`/api/v1/archive/summary?market=${m}&country=${country}`);
      (facts.archive = facts.archive || {})[m] = r.body && r.body.total;
      line(r.status === 200, `archive · ${m}`, `${r.body && r.body.total}개, ${r.ms} ms`);
    }

    // ── 화면 ── (로그인한 사람이 아니라 연결된 서비스 토큰으로 연다. 역할별 버튼은 로컬 verify:flow 가 본다)
    await ctx.route('**/*', async (route) => {
      const q = route.request(), u = new URL(q.url());
      if (u.origin !== new URL(base).origin) return route.abort();
      if (!allowed(q.method(), q.url(), base)) { const k = `${q.method()} ${u.pathname.replace(/[0-9a-f]{16,}/g, ':id')}`; blocked[k] = (blocked[k] || 0) + 1; return route.abort(); }
      if (!u.pathname.startsWith('/api/')) return route.continue();
      const r = await route.fetch({ maxRedirects: 0 }).catch(() => null);
      if (!r) return route.abort();
      const b = await r.json().catch(() => null);
      return b ? route.fulfill({ response: r, json: mask(b) }) : route.abort();
    });
    await Promise.all([['hub', '/clia/?lang=en'], ['bulk-uploads', `/bulk/?lang=en&corp=${country}&channel=shopee&check=1`], ['bulk-unified', `/bulk/?lang=en&corp=${country}&channel=all&check=1`], ['review', '/review/?lang=en'], ['archive', '/archive/?lang=en'], ['guide', '/guide/']].map(async ([name, p]) => {
      const page = await ctx.newPage(), wrong = [];
      page.on('pageerror', (e) => wrong.push('JS 오류: ' + e.message.split('\n')[0].slice(0, 160)));
      page.on('response', (r) => { if (r.status() >= 500) wrong.push(`${r.status()} ${new URL(r.url()).pathname}`); });
      try {
        const r = await page.goto(base + p, { waitUntil: 'load', timeout: 60000 });
        if (r.status() !== 200) wrong.push('status ' + r.status());
        await page.waitForTimeout(4000);
        if ((await page.locator('body').innerText()).trim().length < 20) wrong.push('빈 화면');
        const mails = (await page.locator('body').innerText()).match(/[^\s@]+@[^\s@]+\.[a-z]{2,}/gi) || [];
        if (mails.length) wrong.push('화면에 메일 주소가 보임 — 스크린샷을 남기지 않음'); else await page.screenshot({ path: path.join(dir, name + '.png') });
      } catch (e) { wrong.push(e.message.split('\n')[0]); }
      line(!wrong.length, 'screen ' + name, [...new Set(wrong)].join(' | ') || new URL(page.url()).pathname);
      await page.close();
    }));
  } finally { await browser.close(); }
  console.log('막은 요청 (운영에 나가지 않음):', Object.entries(blocked).map(([k, v]) => `${k} ×${v}`).join(', ') || '없음');
  fs.writeFileSync(path.join(dir, 'facts.json'), JSON.stringify(facts, null, 2));
  console.log(`${bad ? `\n${bad}개 실패` : '\n모두 통과'}. 스크린샷 · 수치: ${dir}  — 올리기 전에 직접 열어 이름이 가려졌는지 본다`);
  return bad ? 1 : 0;
}
if (require.main === module) main().then((c) => process.exit(c), (e) => { console.error(e.message); process.exit(1); });
