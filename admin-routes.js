/**
 * admin-routes.js — CLIA 어드민 (2026-12-03, /admin/)
 *
 * 화면: /admin/accounts/ (계정 관리) · /admin/accounts/mails.html (계정 메일 미리 보기) · /admin/products/ (제품 등록하기, admin-imports.js) · /admin/competitors/ (경쟁사 콘텐츠, admin-competitors.js) · /admin/system/ (시스템 현황, system-status.js). 틀은 admin/admin-shell.js.
 * 막기는 auth/guard.js: /admin/ 은 어느 모드에서나 활성 관리자만 (auth/roles.js PAGES admin:'accounts'),
 *   ACCOUNTS off(운영)면 화면은 /clia/ 로 · /api/v1/admin/* 는 404 accounts_off — 로그인이 없으면 누구나 쓰게 되니 닫는다.
 * 예전 주소는 새 주소로 (메일 · 즐겨찾기에 남은 링크): /accounts/ → /admin/accounts/ · /accounts/mails.html → /admin/accounts/mails.html
 */
const express = require('express');
const router = express.Router();

const qs = (req) => req.url.slice(req.path.length);   // ?lang=… 그대로
router.get(['/admin', '/admin/', '/admin/index.html'], (req, res) => res.redirect(302, '/admin/accounts/' + qs(req)));
router.get(['/accounts', '/accounts/', '/accounts/index.html'], (req, res) => res.redirect(301, '/admin/accounts/' + qs(req)));
router.get('/accounts/mails.html', (req, res) => res.redirect(301, '/admin/accounts/mails.html' + qs(req)));

router.use(require('./admin-imports').router);   // 제품 등록하기 API (/api/v1/admin/imports…, 2026-12-03)
router.use(require('./admin-models').router);   // LG 제품 목록 · 단계 (/api/v1/admin/models…, 2026-12-22)
router.use(require('./admin-production').router);   // 제작 기록 읽기 API (/api/v1/admin/production/:slug, 1b 2026-12-08)

router.use(require('./admin-competitors').router);   // 경쟁사 콘텐츠 저장 · 읽기 API (/api/v1/admin/competitors…, 2026-12-10)

router.use(require('./system-status').router);   // 시스템 현황 (/api/v1/admin/status, 2026-12-23)

module.exports = { router };
