/**
 * production/hooks.js — 지금 결과를 제작 기록에 같이 남기기 (1단계 1b, 2026-12-08 · docs/one-producer-design.md 4.1)
 *
 * 벌크 행 · /review/ 준비 · lg.com 캡처가 끝난 자리에서 한 줄로 부른다. 지금 결과를 읽어 기록 모양으로 옮길 뿐 —
 * 작업 기록 · 화면 · 엑셀 · 메일에는 아무것도 쓰지 않는다. PRODUCTION_RECORD=1 이 아니면 바로 돌아간다.
 * 여기서 나는 오류는 모두 삼킨다 (로그 한 줄) — 제작 흐름을 막지 않는다.
 *
 *   bulk(j, it, { bundleKey, text, err })   벌크 행이 준비됨 · 실패로 끝났을 때 (첫 준비 · 자동 재시도 · 다시 준비). err: 재시도 실패 원문
 *   review(slug, ch, rec)              /review/ prepare 가 review-<ch>.json 을 쓴 뒤
 *   reviewFail(slug, ch, err)          /review/ 준비 실패
 *   shot(url, info)                    lg.com 전체 화면 캡처가 끝났을 때 (성공 · 실패 · 없어진 페이지) — 있는 채널 기록에만
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const R = require('./record');
const K = require('./kinds');

const on = () => process.env.PRODUCTION_RECORD === '1';
const now = () => Date.now() / 1000;
const outDir = () => require('../crawler-routes').OUT_DIR;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const warn = (where, e) => console.warn('[production] 같이 남기기 실패', where, e && e.message ? e.message : e);

function mirrorOf(slug) {
  try { return JSON.parse(fs.readFileSync(path.join(outDir(), slug, 'mirror.json'), 'utf8')); } catch (_) { return null; }
}
/** 크롤 입력: crawled_at (제품 목록) + mirror 지문. 같은 크롤이면 같다 → gen 그대로 */
function inputsOf(slug) {
  const sum = require('../crawler-routes').productSummary(slug) || {};
  let mirror = '';
  try { mirror = sha(fs.readFileSync(path.join(outDir(), slug, 'mirror.json'))).slice(0, 16); } catch (_) {}
  return { crawled_at: sum.crawled_at || 0, mirror };
}

/** 실패 → 문제 code · 태그 근거. 'crawl has no page sections' 는 mirror 로 나눈다 (kinds.noSections) */
function failOf(slug, msg, sysCode, empty) {
  if (empty) return { code: 'empty', sys: false };
  const fk = require('../fail-kind').failKind(msg);
  const code = sysCode || fk.code, sys = sysCode ? true : fk.sys;
  // 문구로 본다: /review/ 는 서버 응답의 code(no_crawl) 없이 문구만 받는다 (staging 12-08: 이 경우 'other' 로 남던 것)
  if (K.NO_SECTIONS.test(String(msg || '')) && slug && !slug.startsWith('_')) {
    const ns = K.noSections(mirrorOf(slug));
    if (ns) return { code: ns.code, sys: K.tagOf(ns.code) === 'system', why: ns.why };
  }
  return { code, sys };
}

// ── 벌크 ──
function bulkPart(j, it, { text, err } = {}) {
  const errMsg = err ? String(err.message || err).slice(0, 300) : '';
  const t = now(), steps = {}, part = { steps, logRef: `bulk:${j.id}:row:${it.row}` };
  const slug = it.bundle ? '' : it.slug;
  if (slug) {
    part.inputs = inputsOf(slug);
    if (part.inputs.crawled_at) steps.crawl = { state: 'ok', at: part.inputs.crawled_at, tries: 1 + (it.crawls || 0) + (it.sysCrawled ? 1 : 0) };
  }
  if (it.status === 'ok') {
    const digest = it.contentDigest || (typeof text === 'string' ? sha(text) : '');
    const redo = (it.ai || []).find((x) => x.k === 'redo' && !x.ok);
    steps.html = { state: redo ? 'fail' : 'ok', at: t, tries: 1 + (it.tries || 0) };
    if (it.hash) steps.slices = { state: 'ok', at: t, key: it.hash };
    if (it.summaryErr) steps.summary = { state: 'fail', at: t };
    if (j.check) steps.checks = { state: 'ok', at: t };
    steps.cell = { state: 'ok', at: t };
    part.slices = { hash: it.hash || '', n: (it.imgs || []).length, broken: [] };
    part.cell = { digest, chars: it.chars || 0, cut: false };
    part.deliver = it.hash && digest ? { slices: it.hash, cell: digest } : null;
    part.problems = K.fromAi(it.ai);
    if (it.summaryErr) part.problems.push({ code: 'sum_failed', sys: true, step: 'summary' });
    part.errors = [
      ...(redo && redo.msg ? [{ step: 'html', code: redo.code || '', msg: redo.msg, at: t }] : []),
      ...(it.summaryErr ? [{ step: 'summary', code: 'sum_failed', msg: it.summaryErr, at: t }] : []),
      ...(errMsg && !(redo && redo.msg === errMsg.slice(0, 200)) ? [{ step: 'html', code: failOf(slug, errMsg, '', false).code, msg: errMsg, at: t }] : []),   // 자동 재시도 실패 (결과는 예전 것 그대로)
    ];
    return part;
  }
  // 실패: 크롤 단계였는지 그리기 단계였는지
  const stage = (it.register || it.force) && !it.crawled ? 'crawl' : 'html';
  const f = failOf(slug, it.error, it.sys || '', !!it.empty);
  steps[stage] = { state: 'fail', at: t, tries: 1 + (it.sysTries || 0) };
  part.deliver = null;
  part.problems = [{ ...f, step: stage }];
  part.errors = it.error ? [{ step: stage, code: f.code, msg: it.error, at: t }] : [];
  return part;
}
function bulk(j, it, opt = {}) {
  if (!on()) return Promise.resolve(null);
  try {
    if (!it || (it.status !== 'ok' && it.status !== 'failed')) return Promise.resolve(null);
    const slug = it.bundle ? R.bundleSlug(opt.bundleKey) : it.slug;
    if (!slug || !R.CHANNELS.includes(j.channel)) return Promise.resolve(null);
    return R.note(slug, j.channel, bulkPart(j, it, opt), { src: `bulk:${j.id}` });
  } catch (e) { warn('bulk', e); return Promise.resolve(null); }
}

// ── /review/ ──
function review(slug, ch, rec) {
  if (!on() || !rec) return Promise.resolve(null);
  try {
    const t = (rec.prepared_at || Date.now()) / 1000, a = rec.align || null;
    const steps = { html: { state: 'ok', at: t }, slices: { state: 'ok', at: t, key: rec.hash || '' }, preview: { state: 'ok', at: t } };
    if (rec.summaryErr) steps.summary = { state: 'fail', at: t };
    else if (rec.sum || rec.sumText) steps.summary = { state: 'ok', at: t };
    steps.shot = rec.shot ? { state: 'ok', at: t } : { state: (rec.missing || []).includes('fullshot') && !rec.shotErr ? 'wait' : 'fail', at: t };
    if (rec.shot) steps.compare = { state: a ? 'ok' : 'fail', at: t };
    const problems = [], errors = [];
    if (rec.summaryErr) { problems.push({ code: 'sum_failed', sys: true, step: 'summary' }); errors.push({ step: 'summary', code: 'sum_failed', msg: rec.summaryErr, at: t }); }
    if (steps.shot.state === 'fail') { problems.push({ code: 'shot', sys: true, step: 'shot' }); errors.push({ step: 'shot', code: 'shot', msg: rec.shotErr || 'no capture', at: t }); }
    if (rec.alignErr) errors.push({ step: 'compare', code: 'compare', msg: rec.alignErr, at: t });
    const sh = rec.shot;
    const lg = {
      ...(sh ? { shot: { key: sh.key, w: sh.w || 0, h: sh.h || 0, top: sh.top || 0, bottom: sh.bottom || 0, ...(sh.incomplete ? { incomplete: true } : {}), at: t } } : {}),
      compare: { usps: (rec.usps || []).length, align: a ? { anchors: (a.anchors || []).length, matched: a.matched || 0, images: a.images || 0 } : null, missing: rec.missing || [] },
    };
    const part = { inputs: inputsOf(slug), steps, slices: { hash: rec.hash || '', n: (rec.slices || []).length, broken: [] }, problems, errors, lg, logRef: `review:${slug}:${ch}` };
    return R.note(slug, ch, part, { src: rec.source === 'edit' ? 'review:edit' : 'review' });
  } catch (e) { warn('review', e); return Promise.resolve(null); }
}
function reviewFail(slug, ch, err) {
  if (!on()) return Promise.resolve(null);
  try {
    const msg = String((err && err.message) || err || ''), t = now(), f = failOf(slug, msg, '', false);
    return R.note(slug, ch, { steps: { html: { state: 'fail', at: t } }, problems: [{ ...f, step: 'html' }], errors: [{ step: 'html', code: f.code, msg, at: t }], logRef: `review:${slug}:${ch}` }, { src: 'review' });
  } catch (e) { warn('reviewFail', e); return Promise.resolve(null); }
}

// ── lg.com 캡처 (제품 하나 — 채널을 모른다: 이미 있는 채널 기록에만) ──
function shot(url, info = {}) {
  if (!on()) return Promise.resolve([]);
  try {
    const slug = require('../crawler-routes').slugify(url), t = (info.at || Date.now()) / 1000;
    const part = info.error || info.gone
      ? { steps: { shot: { state: 'fail', at: t } },
          problems: [info.gone ? { code: 'not_product', sys: false, step: 'shot', why: 'lg.com page gone' } : { code: 'shot', sys: true, step: 'shot' }],
          errors: [{ step: 'shot', code: info.gone ? 'not_product' : 'shot', msg: String(info.error || 'gone'), at: t }] }
      : { steps: { shot: { state: 'ok', at: t } }, lg: { shot: { key: info.key || '', w: info.w || 0, h: info.h || 0, via: info.via || '', at: t } } };
    return Promise.all(R.CHANNELS.map((ch) => R.note(slug, ch, part, { src: 'fullshot', onlyIfExists: true })));
  } catch (e) { warn('shot', e); return Promise.resolve([]); }
}

module.exports = { bulk, review, reviewFail, shot, _bulkPart: bulkPart, _failOf: failOf };
