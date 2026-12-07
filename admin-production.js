/**
 * admin-production.js — 제작 기록 읽기 API (1단계 1b · 1c, 2026-12-08 · docs/one-producer-design.md 4.1 · 4.2)
 *
 *   GET /api/v1/admin/production?q=      → { items: [{ slug, model, title, country, url, ch: { shopee, lazada, tiktok } }] } (최대 30)
 *       q 있음: 제품 목록(bulk-catalog)에서 모델 · slug · 제목으로 찾기. 기록이 없는 제품도 나온다 (ch 가 null)
 *       q 없음: 기록이 있는 제품 · 묶음을 최근 순으로
 *       ch.<채널> = { at, state: ok|fail|run|wait, content, system, errors } — 목록 한 줄 요약 (원문 없음)
 *   GET /api/v1/admin/production/:slug   → { slug, product: { url, title, model, country } | null, records: { shopee, lazada, tiktok } } (없는 채널은 null)
 *
 * Admin 만 (auth/routes admin 가드 — admin-imports.js 와 같음). 읽기만 — 기록을 만들거나 고치지 않는다 · 캡처를 새로 찍지 않는다.
 * 오류 원문(errors[])은 여기 · 로그에서만 보인다. 제작자 · 승인자 화면 API(jobView · 공유 · /review/)는 기록을 읽지 않는다.
 * 화면: /admin/production/ (1c).
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const R = require('./production/record');
const { admin } = require('./auth/routes');

const MAX = 30;
const outDir = () => require('./crawler-routes').OUT_DIR;

// 목록 한 줄: 단계 중 하나라도 실패면 fail, 도는 중이면 run, 다 ok 면 ok
function brief(r) {
  if (!r) return null;
  const st = Object.values(r.steps || {}).map((s) => s.state);
  const state = st.includes('fail') ? 'fail' : st.includes('run') ? 'run' : st.length && st.every((s) => s === 'ok') ? 'ok' : 'wait';
  const probs = r.problems || [];
  return { at: r.at || 0, state, content: probs.filter((p) => p.tag === 'content').length, system: probs.filter((p) => p.tag === 'system').length, errors: (r.errors || []).length };
}
const chOf = (slug) => Object.fromEntries(R.CHANNELS.map((ch) => [ch, brief(R.read(slug, ch))]));
const latest = (ch) => Math.max(0, ...Object.values(ch).map((x) => (x ? x.at : 0)));

function productOf(slug) {
  const p = require('./bulk-catalog').productIndex().products[slug];
  return p ? { url: p.url, title: p.title, model: p.model, country: p.country } : null;
}
const row = (slug, p) => ({ slug, model: p ? p.model : '', title: p ? p.title : '', country: p ? p.country : '', url: p ? p.url : '', ch: chOf(slug) });

function search(q) {
  const s = String(q || '').trim().toLowerCase().slice(0, 80);
  const idx = require('./bulk-catalog').productIndex();
  if (s) {
    const hit = (p) => [p.model, p.slug, p.title].some((v) => String(v || '').toLowerCase().includes(s));
    return Object.values(idx.products).filter(hit).slice(0, MAX).map((p) => row(p.slug, productOf(p.slug)));
  }
  // 최근 기록: 제품 폴더마다 production-<ch>.json 이 있는지 (기록 파일의 수정 시각 순)
  let dirs = [];
  try { dirs = fs.readdirSync(outDir(), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch (_) {}
  const seen = [];
  for (const d of dirs) {
    if (!R.fileOf(d, R.CHANNELS[0])) continue;
    let t = 0;
    for (const ch of R.CHANNELS) { try { t = Math.max(t, fs.statSync(path.join(outDir(), d, `production-${ch}.json`)).mtimeMs); } catch (_) {} }
    if (t) seen.push([d, t]);
  }
  return seen.sort((a, b) => b[1] - a[1]).slice(0, MAX).map(([d]) => row(d, productOf(d)));
}

const router = express.Router();
router.get('/api/v1/admin/production', admin, (req, res) => {
  const items = search(req.query.q);
  if (!String(req.query.q || '').trim()) items.sort((a, b) => latest(b.ch) - latest(a.ch));
  res.set('Cache-Control', 'no-store').json({ items });
});
router.get('/api/v1/admin/production/:slug', admin, (req, res) => {
  const slug = String(req.params.slug || '');
  if (!R.fileOf(slug, R.CHANNELS[0])) return res.status(400).json({ code: 'bad_slug' });
  const records = Object.fromEntries(R.CHANNELS.map((ch) => [ch, R.read(slug, ch)]));
  res.set('Cache-Control', 'no-store').json({ slug, product: productOf(slug), records });
});

module.exports = { router, _brief: brief };
