/**
 * slice-doc-backfill.js — 이미 그려 둔 슬라이스 묶음에 찍은 문서(doc.json)만 채우기 (2026-12-10, #217 보완)
 *
 * doc.json 은 이 변경 뒤에 그린 묶음에만 생긴다. 그 전에 그린 묶음(예: 운영 TH 작업)은 하나씩 보기에서 블록 고르기 대신 박스 그리기였다.
 * 해시 판을 올리면 전부 다시 그려야 해서, 대신 작업 행마다:
 *   1) 행이 쓰는 PDP HTML 을 지금 다시 만든다 (bulk-jobs pdpHtml — 편집본 또는 크롤 데이터, Check 면 리뷰 표시 포함)
 *   2) 같은 열쇠(slice-pick sliceKey)의 해시가 그 행의 묶음 해시와 같을 때만 (또는 그 해시의 fixed.json 이 행의 묶음을 가리킬 때)
 *   3) slices.py docOnly 로 레이아웃만 재고 (이미지는 만들지 않는다) 장 수 · 장마다 높이가 그 묶음 manifest 와 같을 때만
 *   4) 그 묶음에 doc.json 하나만 써 넣는다 (로컬 + 버킷). 이미지 · manifest · 작업 기록 · 승인 상태는 건드리지 않는다
 * 하나라도 다르면 건너뛰고 이유를 남긴다. dry 는 1~3 만 하고 쓰지 않는다.
 *
 * 관리자 API (server.js): POST /api/v1/admin/slice-docs { job, dry } → 뒤에서 돌림 · GET /api/v1/admin/slice-docs/:job → 진행 · 결과
 */
const crypto = require('crypto');

const REASONS = ['bundle', 'no_slices', 'has_doc', 'no_bundle', 'no_html', 'hash_differs', 'count_differs', 'layout_differs', 'error'];
const runs = new Map();   // 작업 id → 지금 · 마지막 실행

const sha20 = (k) => crypto.createHash('sha1').update(k).digest('hex').slice(0, 20);
const hashOfUrl = (u) => (String(u || '').match(/\/media\/slices\/([0-9a-f]{20})\//) || [])[1] || '';

// 장마다 높이(CSS px)가 같은가 — 그림은 같은 레이아웃이면 같은 자리에서 잘렸다
function sameCuts(doc, man) {
  const ims = (man && man.images) || [], cuts = (doc && doc.cuts) || [];
  if (cuts.length !== ims.length + 1) return 'count_differs';
  for (let i = 0; i < ims.length; i++) {
    const h = cuts[i + 1] - cuts[i];
    if (!(Math.abs(h - Number(ims[i].css_height)) <= 0.5)) return 'layout_differs';
  }
  return '';
}

/**
 * 한 행. deps: { pdpHtml(channel,url,opt), reviewGallery(slug), sliceKey, readFixed(h), readManifest(h), hasDoc(h), renderDoc(body), writeDoc(h, doc) }
 */
async function rowResult(j, it, deps, dry) {
  if (it.bundle) return { reason: 'bundle' };
  const hash = it.hash || hashOfUrl((it.imgs || [])[0]);
  if (!/^[0-9a-f]{20}$/.test(hash)) return { reason: 'no_slices' };
  if (await deps.hasDoc(hash)) return { hash, reason: 'has_doc' };
  const man = await deps.readManifest(hash);
  if (!man || !(man.images || []).length) return { hash, reason: 'no_bundle' };
  let g;
  try { ({ g } = await deps.pdpHtml(j.channel, it.url, { check: !!j.check, bg: 2 })); } catch (e) { return { hash, reason: 'no_html', note: String(e.message || e).slice(0, 120) }; }
  const body = { html: g.html, medium: 'shopee_lazada', ...(j.check ? { review: true, reviewGallery: deps.reviewGallery(it.slug) } : {}) };
  const k = deps.sliceKey(body);
  const base = sha20(k.key);
  const via = base === hash ? 'same' : (await deps.readFixed(base)) === hash ? 'fixed' : '';
  if (!via) return { hash, reason: 'hash_differs' };
  const r = await deps.renderDoc({ html: k.html, medium: k.med, review: j.check ? true : false, reviewGallery: k.gallery, docOnly: true, prio: 2 });
  const doc = r && r.doc;
  const bad = sameCuts(doc, man);
  if (bad) return { hash, reason: bad, via };
  if (!dry) await deps.writeDoc(hash, doc);
  return { hash, fill: true, via };
}

async function run(j, deps, { dry = true, conc = 2, onRow } = {}) {
  const items = (j.items || []).filter((it) => it && (it.url || it.bundle));
  const out = { job: j.id, dry: !!dry, total: items.length, fill: 0, skip: 0, reasons: {}, rows: [] };
  const queue = items.slice();
  await Promise.all(Array.from({ length: Math.max(1, Math.min(conc, queue.length)) }, async () => {
    for (let it; (it = queue.shift());) {
      let r;
      try { r = await rowResult(j, it, deps, dry); } catch (e) { r = { reason: 'error', note: String(e && e.message || e).slice(0, 120) }; }
      const row = { row: it.row, model: it.model || '', hash: r.hash || '', ...(r.fill ? { result: dry ? 'would_fill' : 'filled' } : { result: 'skip', reason: r.reason }), ...(r.via ? { via: r.via } : {}), ...(r.note ? { note: r.note } : {}) };
      if (r.fill) out.fill++; else { out.skip++; out.reasons[r.reason] = (out.reasons[r.reason] || 0) + 1; }
      out.rows.push(row);
      if (onRow) onRow(out);
    }
  }));
  out.rows.sort((a, b) => (a.row || 0) - (b.row || 0));
  return out;
}

// 뒤에서 돌리기 — 같은 작업은 한 번에 하나
function start(j, deps, opts) {
  const cur = runs.get(j.id);
  if (cur && cur.state === 'running') return cur;
  const st = { state: 'running', job: j.id, dry: !!opts.dry, at: Date.now(), done: 0, total: (j.items || []).length, result: null, error: null };
  runs.set(j.id, st);
  run(j, deps, { ...opts, onRow: (o) => { st.done = o.rows.length; st.total = o.total; } })
    .then((r) => { st.state = 'done'; st.result = r; st.done = r.total; })
    .catch((e) => { st.state = 'failed'; st.error = String(e && e.message || e).slice(0, 200); });
  return st;
}
const status = (id) => runs.get(id) || null;

// 관리자 API — deps 는 부를 때마다 (server.js sliceDocDeps · 테스트는 가짜)
function router(depsOf, getJob = (id) => require('./bulk-jobs').getJob(id)) {
  const express = require('express');
  const { admin } = require('./auth/routes');
  const r = express.Router();
  r.post('/api/v1/admin/slice-docs', express.json(), admin, async (req, res) => {
    const id = String((req.body && req.body.job) || '');
    if (!/^[0-9a-f]{16}$/.test(id)) return res.status(400).json({ code: 'bad_job' });
    const j = await Promise.resolve(getJob(id)).catch(() => null);
    if (!j) return res.status(404).json({ code: 'no_job' });
    const st = start(j, depsOf(), { dry: !(req.body && req.body.dry === false) });   // dry 가 기본 — dry:false 일 때만 쓴다
    res.status(202).set('Cache-Control', 'no-store').json(st);
  });
  r.get('/api/v1/admin/slice-docs/:job', admin, (req, res) => {
    const st = status(String(req.params.job || ''));
    if (!st) return res.status(404).json({ code: 'no_run' });
    res.set('Cache-Control', 'no-store').json(st);
  });
  return r;
}

module.exports = { router, run, start, status, sameCuts, rowResult, REASONS, _runs: runs };
