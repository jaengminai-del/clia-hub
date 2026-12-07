/**
 * production/record.js — 제품 × 채널 제작 기록 (1단계 1a, 2026-12-08 · docs/one-producer-design.md 2.2 · 4.1)
 *
 * 한 제품(또는 묶음)이 한 채널로 납품될 때까지의 결과를 파일 하나에 모은다. 1a 는 형식 · 읽기 · 쓰기.
 * 1b: 벌크 · /review/ · lg.com 캡처가 끝날 때 지금 결과를 같은 모양으로 같이 남긴다 (production/hooks.js).
 * 읽는 곳은 어드민 읽기 API 뿐 — 화면 · 엑셀 · 메일 동작 변화 없음.
 *
 * 저장 (결정 1 · 4 · 7, 12-08): 서버 저장소 — 화면이 아니다.
 *   제품   crawler-py/out/<slug>/production-<ch>.json
 *   묶음   crawler-py/out/_bundle-<16 hex>/production-<ch>.json
 *   approval.json 과 같은 자리 · 같은 버킷 동기화(crawl-store.pushPaths → 그 서버 환경 변수의 버킷: staging 은 staging 버킷).
 *   다시 크롤해도 남는다(크롤 결과 파일만 .prev 로 옮김). 벌크 작업 7일 보관(KEEP_MS)과 상관없이 제품 폴더가 있는 동안 남는다.
 * 스위치: PRODUCTION_RECORD=1 일 때만 쓴다 (기본 꺼짐). 읽기는 언제나.
 * 쓰기 실패는 던지지 않는다 — 로그 한 줄. 제작 흐름을 막지 않는다.
 *
 *   read(slug, ch)                   → 기록 | null (없음 · 형식 버전이 다름 · 깨짐)
 *   note(slug, ch, part, { src, onlyIfExists })   → 합친 기록 | null (꺼짐 · 잘못된 이름 · 제품 폴더 없음 · 쓰기 실패)
 *     onlyIfExists: 그 채널 기록이 이미 있을 때만 (채널을 모르는 쓰기 — lg.com 캡처)
 *   errors[] (1b): 오류 원문 { step, code, msg(300자), at } — 최근 20개. Admin 화면 · 로그에만, 제작자 · 승인자 화면 API 에는 싣지 않는다
 *   deliverOf(rec) · sameDelivery(a, b)   납품 지문 (결정 3, 12-08: 슬라이스 해시 + 셀 digest, 채널별)
 *   bundleSlug(key) · fileOf(slug, ch)
 */
const fs = require('fs');
const path = require('path');

const V = 1;
const CHANNELS = ['shopee', 'lazada', 'tiktok'];
const STEPS = ['crawl', 'html', 'img', 'slices', 'preview', 'summary', 'checks', 'cell', 'shot', 'compare'];
const STATES = ['wait', 'run', 'ok', 'fail'];
const PARTS = ['inputs', 'steps', 'slices', 'summary', 'spec', 'cell', 'deliver', 'problems', 'errors', 'lg', 'logRef'];
const ERR_MAX = 20;
const BUNDLE_RE = /^_bundle-[0-9a-f]{16}$/;

const on = () => process.env.PRODUCTION_RECORD === '1';
const outDir = () => require('../crawler-routes').OUT_DIR;

/** 폴더 이름: 제품 slug 그대로, 또는 묶음 '_bundle-<16 hex>'. 그 밖의 '_' 로 시작하는 이름 · 경로는 거절 */
function cleanSlug(slug) {
  const s = path.basename(String(slug || ''));
  if (!s || s !== String(slug) || s === '.' || s === '..') return '';
  if (s.startsWith('_') && !BUNDLE_RE.test(s)) return '';
  return s;
}
const bundleSlug = (key) => (/^[0-9a-f]{16}$/.test(String(key || '')) ? `_bundle-${key}` : '');
function fileOf(slug, ch) {
  const s = cleanSlug(slug);
  if (!s || !CHANNELS.includes(ch)) return '';
  return path.join(outDir(), s, `production-${ch}.json`);
}

function read(slug, ch) {
  const fp = fileOf(slug, ch);
  if (!fp) return null;
  try {
    const r = JSON.parse(fs.readFileSync(fp, 'utf8'));
    return r && r.v === V && r.ch === ch ? r : null;
  } catch (_) { return null; }
}

const deliverOf = (r) => (r && r.deliver && r.deliver.slices && r.deliver.cell ? { slices: r.deliver.slices, cell: r.deliver.cell } : null);
const sameDelivery = (a, b) => { const x = deliverOf(a), y = deliverOf(b); return !!x && !!y && x.slices === y.slices && x.cell === y.cell; };

// 같은 값인지 (키 순서 무관) — inputs 가 바뀌었을 때만 gen +1
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

/** 들어온 조각을 기록 모양으로 다듬는다 — 모르는 칸 · 단계 · 상태는 버린다 */
function cleanPart(part) {
  const out = {};
  for (const k of PARTS) if (part && part[k] !== undefined) out[k] = part[k];
  if (out.steps) {
    const st = {};
    for (const [k, v] of Object.entries(out.steps || {})) {
      if (!STEPS.includes(k) || !v || !STATES.includes(v.state)) continue;
      st[k] = Object.fromEntries(Object.entries(v).filter(([f]) => ['state', 'at', 'tries', 'nextAt', 'key'].includes(f)));
    }
    out.steps = st;
  }
  if (out.problems) {
    out.problems = (Array.isArray(out.problems) ? out.problems : []).filter((p) => p && p.code).slice(0, 50)
      .map((p) => ({ code: String(p.code), tag: require('./kinds').tagOf(p.code, p.sys), ...(p.step && STEPS.includes(p.step) ? { step: p.step } : {}),
        ...(p.why ? { why: String(p.why).slice(0, 200) } : {}) }));
  }
  if (out.errors) {
    out.errors = (Array.isArray(out.errors) ? out.errors : []).filter((e) => e && e.msg).slice(-ERR_MAX)
      .map((e) => ({ step: STEPS.includes(e.step) ? e.step : '', code: String(e.code || ''), msg: String(e.msg).slice(0, 300), at: +e.at || Date.now() / 1000 }));
  }
  if (out.deliver) out.deliver = out.deliver.slices && out.deliver.cell ? { slices: String(out.deliver.slices), cell: String(out.deliver.cell) } : null;
  if (out.logRef !== undefined) out.logRef = String(out.logRef || '').slice(0, 200);
  return out;
}

/** 합치기: steps 는 단계마다 덮어쓰기, 나머지 칸은 통째로. inputs 가 바뀌면 gen +1
 *  problems: 이번 조각이 다시 본 단계(steps 에 있는 단계)의 문제만 바꾼다 — 벌크 · /review/ · 캡처가 서로의 문제를 지우지 않게
 *  errors: 쌓는다 (최근 20개, 같은 단계 · 같은 원문은 한 번) · lg: 칸마다 (shot · compare) */
function merge(prev, slug, ch, part, src) {
  const p = cleanPart(part);
  const r = prev ? { ...prev } : { v: V, slug, ch, gen: 0, at: 0, src: '', inputs: {}, steps: {}, slices: null, summary: null, spec: null, cell: null, deliver: null, problems: [], errors: [], lg: null, logRef: '' };
  if (p.inputs && !same(p.inputs, r.inputs)) { r.inputs = p.inputs; r.gen = (r.gen || 0) + 1; }
  if (p.steps) r.steps = { ...r.steps, ...p.steps };
  if (p.problems || p.steps) {
    const now = p.problems || [], seen = new Set([...Object.keys(p.steps || {}), ...now.map((x) => x.step || '')]);
    r.problems = [...(r.problems || []).filter((x) => !seen.has(x.step || '')), ...now];
  }
  if (p.errors) {
    const all = [...(r.errors || []), ...p.errors], keep = [];
    for (const e of all) { const i = keep.findIndex((x) => x.step === e.step && x.msg === e.msg); if (i >= 0) keep.splice(i, 1); keep.push(e); }
    r.errors = keep.slice(-ERR_MAX);
  }
  if (p.lg !== undefined) r.lg = p.lg && typeof p.lg === 'object' ? { ...(r.lg || {}), ...p.lg } : p.lg;
  for (const k of PARTS) if (!['inputs', 'steps', 'problems', 'errors', 'lg'].includes(k) && p[k] !== undefined) r[k] = p[k];
  r.at = Date.now() / 1000;
  if (src) r.src = String(src).slice(0, 80);
  return r;
}

// 같은 파일에 쓰는 것은 차례대로 (읽고-합치고-쓰기 사이에 다른 쓰기가 끼지 않게)
const chains = new Map();
function note(slug, ch, part, { src = '', onlyIfExists = false } = {}) {
  if (!on()) return Promise.resolve(null);
  const fp = fileOf(slug, ch);
  if (!fp) return Promise.resolve(null);
  const s = cleanSlug(slug), dir = path.dirname(fp);
  const run = (chains.get(fp) || Promise.resolve()).then(async () => {
    try {
      if (!s.startsWith('_') && !fs.existsSync(path.join(dir, 'mirror.json'))) return null;   // 크롤 안 된 제품에는 만들지 않는다
      if (onlyIfExists && !fs.existsSync(fp)) return null;
      fs.mkdirSync(dir, { recursive: true });
      const r = merge(read(s, ch), s, ch, part, src);
      const tmp = `${fp}.${process.pid}.${Date.now().toString(36)}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(r, null, 1));
      fs.renameSync(tmp, fp);
      require('../crawl-store').pushPaths([fp]).catch((e) => console.warn('[production] 버킷 업로드 실패', s, ch, e.message));
      return r;
    } catch (e) {
      console.warn('[production] 기록 쓰기 실패', s, ch, e.message);
      return null;
    }
  });
  const tail = run.catch(() => {});
  chains.set(fp, tail);
  tail.then(() => { if (chains.get(fp) === tail) chains.delete(fp); });
  return run;
}

module.exports = { V, CHANNELS, STEPS, read, note, fileOf, bundleSlug, deliverOf, sameDelivery, _cleanSlug: cleanSlug, _merge: merge };
