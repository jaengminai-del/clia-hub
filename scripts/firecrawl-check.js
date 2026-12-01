#!/usr/bin/env node
/*
 * scripts/firecrawl-check.js — Firecrawl 로 lg.com 받기 확인 (2026-12-01, 운영 셸에서 한 번: node scripts/firecrawl-check.js)
 *   기존 FIRECRAWL_API_KEY 만 쓴다. 크레딧 약 4개: 이미지 1 · 페이지 1 · 전체 화면 캡처 1 (+ 남은 크레딧 조회는 무료)
 *   알려 주는 것: 남은 크레딧(전 · 후) · 이미지가 원본 바이트 그대로 오는지(rawBase64 — 형식 · 크기 · 시간) · 페이지 head(canonical · noindex) 시간 ·
 *   전체 화면 캡처 시간 · 크기. lg.com 에 직접 가지 않는다.
 *   node scripts/firecrawl-check.js [이미지 주소] [페이지 주소]
 */
const lf = require('../lg-fetch');
const IMG = process.argv[2] || 'https://www.lg.com/content/dam/channel/wcms/sg/monitor/ultrafine-uhd-4k---5k/40u990a-w/features/ultrafine-uhd-4k-5k-40u990a-2025-feature-02-summary-d.jpg';
const PAGE = process.argv[3] || 'https://www.lg.com/sg/monitors/ultrafine-uhd-4k-5k/40u990a-w/';
(async () => {
  const out = { mode: lf.mode() };
  const c0 = await lf.credits().catch((e) => ({ error: e.message }));
  out.creditsBefore = c0.remainingCredits ?? c0;
  out.planCredits = c0.planCredits;
  let t = Date.now();
  try {
    const f = await lf.binary(IMG);
    const magic = f.buf.subarray(0, 4).toString('hex');
    out.image = { ms: Date.now() - t, bytes: f.buf.length, contentType: f.contentType, statusCode: f.statusCode, magic,
      isJpeg: magic.startsWith('ffd8'), isPng: magic === '89504e47', isWebp: f.buf.subarray(8, 12).toString() === 'WEBP', via: f.via };
  } catch (e) { out.image = { ms: Date.now() - t, error: e.message }; }
  t = Date.now();
  try {
    const p = await lf.page(PAGE, { formats: ['rawHtml'] });
    const head = (p.rawHtml.match(/<head[\s\S]*?<\/head>/i) || [''])[0];
    out.page = { ms: Date.now() - t, statusCode: p.statusCode, finalUrl: p.url, htmlKB: Math.round(p.rawHtml.length / 1024),
      canonical: (head.match(/<link[^>]+rel="canonical"[^>]+href="([^"]+)"/i) || [])[1] || '', noindex: /<meta[^>]+robots[^>]+noindex/i.test(head) };
  } catch (e) { out.page = { ms: Date.now() - t, error: e.message }; }
  t = Date.now();
  try {
    const s = await lf.page(PAGE, { formats: [{ type: 'screenshot', fullPage: true }], timeout: 120000,
      actions: [{ type: 'wait', milliseconds: 1500 }, ...Array.from({ length: 12 }, () => [{ type: 'scroll', direction: 'down' }, { type: 'wait', milliseconds: 400 }]).flat()] });
    const shot = s.screenshot || (s.actions && s.actions.screenshots && s.actions.screenshots[0]) || '';
    let bytes = 0; if (/^https?:/.test(shot)) { const r = await fetch(shot); bytes = (await r.arrayBuffer()).byteLength; } else if (shot) bytes = Buffer.from(shot.split(',').pop(), 'base64').length;
    out.screenshot = { ms: Date.now() - t, kind: /^https?:/.test(shot) ? 'url' : shot ? 'base64' : 'none', bytes };
  } catch (e) { out.screenshot = { ms: Date.now() - t, error: e.message }; }
  const c1 = await lf.credits().catch((e) => ({ error: e.message }));
  out.creditsAfter = c1.remainingCredits ?? c1;
  if (typeof out.creditsBefore === 'number' && typeof out.creditsAfter === 'number') out.creditsUsed = out.creditsBefore - out.creditsAfter;
  out.calls = lf.usage();
  console.log(JSON.stringify(out, null, 2));
})();
