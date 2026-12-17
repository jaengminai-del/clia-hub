/**
 * pdp-top.js — 싱가포르(SG) PDP 상단 글 (2026-12-17 장혁님 2번)
 *
 * SG Shopee · Lazada 상세 설명의 PDP 이미지 위에 붙는 글은 두 종류:
 *   AI generated   제품마다 CLIA 가 만든다 — 기존 PDP 요약 생성(/api/v1/pdp-summary · content_gen/pdp_summary.py)을 영어 지시문으로.
 *   Human written  사용자가 여러 제품을 고르고 한 번 쓰면, 고른 제품 모두에 같은 글이 붙는다.
 * 붙는 순서: Human written → AI generated → PDP 이미지. 엑셀은 칸을 늘리지 않는다 — 지금처럼 설명 칸 하나에 (Shopee 글 · Lazada HTML).
 * 합치는 곳은 /api/v1/pdp-summary 한 곳 (merge) — 빌더 · 벌크 · 검토 · 미리보기가 모두 그 주소를 쓴다.
 *
 * 저장: crawler-py/out/<slug>/top-human.json { text, at, by, batch } (버킷에도 — 재배포 뒤에도 남게)
 *   GET  /api/v1/pdp-top?url=                         → { url, human: { text, at, by, batch } | null }
 *   POST /api/v1/pdp-top/human { country: 'sg', urls, text } → { saved, cleared, skipped: [{ url, code }], batch }
 *        text 가 비어 있으면 고른 제품의 글을 지운다. SG 제품(lg.com/sg/ · 크롤한 것)만.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const store = require('./crawl-store');

const router = express.Router();
const MAX_TEXT = 1500;      // Shopee 설명 3,000자 — AI 요약(최대 2,000자) · 이미지 주소와 함께 들어가야 한다
const MAX_URLS = 500;
const cr = () => require('./crawler-routes');
const isSg = (url) => /^https:\/\/www\.lg\.com\/sg\//i.test(String(url || ''));
const readJson = (fp) => { try { return JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (_) { return null; } };
const dirOf = (url) => path.join(cr().OUT_DIR, cr().slugify(url));
const fileOf = (url) => path.join(dirOf(url), 'top-human.json');
const cleanText = (t) => String(t == null ? '' : t).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\n{3,}/g, '\n\n').trim();

function humanFor(url) {
  if (!isSg(url)) return null;
  const j = readJson(fileOf(url));
  return j && j.text ? j : null;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FONT_B = "'LGEIText','LG EI Text',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif";
/** Human written 글 → Lazada HTML 블록 (AI 요약 블록과 같은 폭 · 글꼴, 인라인 스타일만) */
function humanHtml(text) {
  const paras = cleanText(text).split(/\n{2,}/).map((p) => `<p style="font-family:${FONT_B};font-size:16px;line-height:1.6;color:#333333;margin:0 0 8px 0;">${esc(p).replace(/\n/g, '<br>')}</p>`);
  return `<div class="lg-pdp-human" style="max-width:1000px;margin:0 auto;padding:24px 20px 0 20px;box-sizing:border-box;">${paras.join('')}</div>`;
}

/** /api/v1/pdp-summary 결과(d: AI · 없으면 null)에 Human written 을 앞에 붙인다. SG 가 아니거나 사람 글이 없으면 d 그대로 */
function merge(url, d, human = humanFor(url)) {
  if (!human) return d;
  const ai = d && (d.text || d.html) ? d : null;
  const text = cleanText(human.text) + (ai && ai.text ? '\n\n' + ai.text.trim() : '');
  const html = humanHtml(human.text) + (ai && ai.html ? '\n' + ai.html : '');
  return { ...(ai || {}), text, html, chars: text.length, top: { human: true, ai: !!ai, human_at: human.at || 0 } };
}

router.get('/api/v1/pdp-top', (req, res) => {
  const url = String(req.query.url || '');
  if (!isSg(url)) return res.status(400).json({ error: 'SG LG.com url required', code: 'not_sg' });
  const h = humanFor(url);
  res.json({ url, human: h ? { text: h.text, at: h.at || 0, by: h.by || '', batch: h.batch || '' } : null });
});

router.post('/api/v1/pdp-top/human', async (req, res) => {
  const b = req.body || {};
  const urls = [...new Set((Array.isArray(b.urls) ? b.urls : []).map((u) => String(u || '').trim()).filter(Boolean))];
  const text = cleanText(b.text);
  if (String(b.country || '').toLowerCase() !== 'sg') return res.status(400).json({ error: 'country must be sg', code: 'not_sg' });
  if (!urls.length) return res.status(400).json({ error: 'pick products', code: 'no_urls' });
  if (urls.length > MAX_URLS) return res.status(400).json({ error: `at most ${MAX_URLS} products`, code: 'too_many' });
  if (text.length > MAX_TEXT) return res.status(400).json({ error: `at most ${MAX_TEXT} characters`, code: 'too_long', max: MAX_TEXT });
  const who = req.user || req.account || {};
  const by = String(who.name || who.email || '').slice(0, 80);
  const batch = 'H' + Date.now().toString(36);
  const skipped = [], push = [], drop = [];
  for (const url of urls) {
    if (!isSg(url)) { skipped.push({ url, code: 'not_sg' }); continue; }
    if (!fs.existsSync(path.join(dirOf(url), 'mirror.json'))) { skipped.push({ url, code: 'not_crawled' }); continue; }
    const fp = fileOf(url);
    if (text) { fs.writeFileSync(fp, JSON.stringify({ text, at: Date.now(), by, batch, url })); push.push(fp); }
    else if (fs.existsSync(fp)) { fs.rmSync(fp, { force: true }); drop.push(fp); }
  }
  if (push.length) await store.pushPaths(push).catch((e) => console.warn('[pdp-top] 버킷 업로드 실패', e.message));
  if (drop.length) await Promise.resolve(store.removePaths && store.removePaths(drop)).catch(() => {});
  res.json({ saved: push.length, cleared: drop.length, skipped, batch: text ? batch : '' });
});

module.exports = { router, isSg, humanFor, humanHtml, merge, MAX_TEXT, MAX_URLS };
