/**
 * admin-production.js — 제작 기록 읽기 API (1단계 1b, 2026-12-08 · docs/one-producer-design.md 4.1 · 4.2)
 *
 *   GET /api/v1/admin/production/:slug   → { slug, records: { shopee, lazada, tiktok } } (없는 채널은 null)
 *
 * Admin 만 (auth/routes admin 가드 — admin-imports.js 와 같음). 읽기만 — 기록을 만들거나 고치지 않는다.
 * 오류 원문(errors[])은 여기 · 로그에서만 보인다. 제작자 · 승인자 화면 API(jobView · 공유 · /review/)는 기록을 읽지 않는다.
 * 화면(/admin/production/)은 1c.
 */
const express = require('express');
const R = require('./production/record');
const { admin } = require('./auth/routes');

const router = express.Router();
router.get('/api/v1/admin/production/:slug', admin, (req, res) => {
  const slug = String(req.params.slug || '');
  if (!R.fileOf(slug, R.CHANNELS[0])) return res.status(400).json({ code: 'bad_slug' });
  const records = Object.fromEntries(R.CHANNELS.map((ch) => [ch, R.read(slug, ch)]));
  res.set('Cache-Control', 'no-store').json({ slug, records });
});

module.exports = { router };
