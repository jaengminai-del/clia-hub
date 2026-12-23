/**
 * admin-imports.js — 어드민 「제품 등록하기 (Register products)」 (2026-12-03, /admin/products/)
 *
 * 관리자가 엑셀(LG.com URL, Model 은 있어도 없어도)을 올리면 그 URL 들을 차례로 크롤해 CLIA 제품 목록에 넣는다.
 * 법인은 고르지 않는다 — 행마다 URL 의 나라 경로(/th/ · /sa_en/ …)로 정한다 (crawler-routes.js countryOf, 제품 목록 법인 필터와 같은 규칙).
 * 한 파일에 여러 법인이 섞여도 되고, 각 행은 자기 법인 제품 목록에 들어간다. CLIA 법인이 아닌 나라 · LG.com 이 아님 · 나라 경로 없음 → 실행 안 함.
 *   1) 미리 보기  POST /api/v1/admin/imports/preview   (본문 = .xlsx)  → 행마다 new · exists · dup · bad + 법인별 행 수 + 예상 시간
 *   2) 시작       POST /api/v1/admin/imports { token, existing: 'skip' | 'recrawl', notify }
 *   3) 진행       GET  /api/v1/admin/imports/:id   (화면이 몇 초마다 다시 읽는다)
 *      멈추기 POST :id/stop · 이어하기 POST :id/resume · 실패만 다시 POST :id/retry
 *   4) 결과 엑셀  GET  /api/v1/admin/imports/:id/result.xlsx  · 양식 GET /api/v1/admin/imports/template.xlsx
 *
 * 크롤은 단건 크롤과 같은 엔진(crawler-routes.js crawl()) — 결과가 같은 자리(제품 목록 · 버킷)에 쌓여 허브 제품 목록에 바로 보인다.
 * 동시 실행은 벌크 작업의 크롤 줄(bulk-jobs.js crawlSlot, BULK_CRAWL_CONC 기본 2)을 같이 쓴다 → 벌크와 합쳐 LG.com 에 동시 2개까지.
 * LG.com 차단 이력 때문에: 건 사이 3~6초 쉬고, 막힘(busy · unreachable)이 연달아 BLOCK_STREAK 번이면 스스로 멈춘다(paused · blocked)
 *   → 그 행들은 다시 줄에 넣고, 30분 뒤 한 번 스스로 이어 한다 (관리자가 먼저 「이어하기」를 눌러도 된다).
 * 서버가 다시 떠도 이어 한다 (resumeAll — 제품 목록 동기화 · drain 뒤). 기록: media-cache/admin/imports/<id>.json + 버킷 admin/imports/.
 * 끝나면 시작한 관리자에게 메일 (bulk-mail.js buildImportDone, 메일 설정이 있을 때만).
 * 관리자만 — auth/routes.js admin + auth/guard.js (/api/v1/admin* 은 accounts 권한, ACCOUNTS off 면 404).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const JSZip = require('jszip');
const roles = require('./auth/roles');
const store = require('./crawl-store');

const router = express.Router();
const DIR = process.env.IMPORT_DIR || path.join(__dirname, 'media-cache', 'admin', 'imports');
const MAX_ROWS = Math.max(1, +process.env.IMPORT_MAX_ROWS || 500);
const MAX_MB = 5;
const BLOCK_STREAK = 5;
const PAUSE_MS = 30 * 60 * 1000;
const gapMs = () => (process.env.IMPORT_GAP_MS != null ? +process.env.IMPORT_GAP_MS : 3000 + Math.floor(Math.random() * 3000));
const conc = () => require('./bulk-jobs').CRAWL_CONC || 2;

// 바꿔 끼울 수 있는 것 (테스트): 크롤 · 크롤 줄 · 메일
const deps = {
  crawl: (url, o) => require('./crawler-routes').crawl(url, o),
  lane: (fn, info) => require('./bulk-jobs').crawlSlot(fn, undefined, info),
  mail: (p) => require('./bulk-jobs').postMail(p),
  mailReady: () => require('./bulk-jobs').mailReady(),
  inClia: (url) => fs.existsSync(path.join(require('./crawler-routes').OUT_DIR, slugOf(url), 'mirror.json')),   // 이미 CLIA 제품 목록에 있나
};

// ── 행 검사 ──
const cr = () => require('./crawler-routes');
const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** URL → CLIA 법인 (uk · de · th · sg · sa). 나라 경로는 제품 목록과 같은 규칙 (sa_en · sa_ar → sa) */
const corpOf = (url) => { const c = cr().countryOf(url); return roles.CORPS.includes(c) ? c : ''; };
/** LG.com 제품 주소인지 · CLIA 법인 사이트인지 (bulk-routes.js lgUrlOk 와 같은 규칙) */
function urlProblem(url) {
  let u;
  try { u = new URL(String(url || '').trim()); } catch (_) { return 'bad_url'; }
  if (u.protocol !== 'https:' || u.hostname !== 'www.lg.com') return 'not_lg';
  const segs = u.pathname.split('/').filter(Boolean);
  if (!segs.length || !/^[a-z]{2}(_[a-z]{2})?$/.test(segs[0])) return 'no_country';
  if (!corpOf(u.href)) return 'not_clia_corp';
  if (segs.length < 3) return 'not_product';
  return '';
}
const urlModel = (url) => { try { const s = new URL(url).pathname.split('/').filter(Boolean); return (s[s.length - 1] || '').replace(/\.html?$/i, ''); } catch (_) { return ''; } };
const slugOf = (url) => cr().slugify(cr().cleanUrl(url));

/** 엑셀 → 행. 첫 시트, 머리줄에서 URL · Model 칸을 찾는다 (없으면 A · B). Model 칸은 없어도 된다 */
async function readRows(buf) {
  const wb = await require('./bulk-xlsx').load(buf);
  const sh = wb.sheets[0];
  if (!sh) return { rows: [], error: 'empty' };
  const nums = [...sh.rows.keys()].sort((a, b) => a - b);
  let head = 0, cM = 1, cU = 2, cN = 3;
  for (const n of nums.slice(0, 5)) {
    const cells = sh.rows.get(n);
    const find = (re) => { for (const [c, v] of cells) if (re.test(String(v).trim())) return c; return 0; };
    const m = find(/^(model|모델|모델명|sku)/i), u = find(/(url|주소|link)/i);
    if (u) { head = n; cM = m; cU = u; cN = find(/^(note|메모|비고)/i) || 0; break; }
  }
  const rows = [];
  for (const n of nums) {
    if (n <= head) continue;
    const cells = sh.rows.get(n), g = (c) => (c ? String(cells.get(c) || '').trim() : '');
    let model = g(cM), url = g(cU);
    const note = g(cN);
    if (!url && /^https?:\/\//i.test(model)) { url = model; model = ''; }   // 머리줄 없이 URL 만 있는 파일
    if (!model && !url) continue;
    rows.push({ row: n, model, url, note });
  }
  return { rows };
}

/** 미리 보기: 행마다 법인 · 상태 + 경고. Model 이 비면 CLIA 제품 목록과 같이 URL 끝 경로가 모델명 */
function check(rows) {
  const seen = new Map();
  return rows.map((r) => {
    const o = { row: r.row, model: r.model || '', url: r.url, note: r.note || '', corp: '' };
    if (!r.url) return { ...o, status: 'bad', reason: 'no_url' };
    const p = urlProblem(r.url);
    if (p) return { ...o, status: 'bad', reason: p };
    o.corp = corpOf(r.url);
    const url = cr().cleanUrl(r.url), slug = slugOf(url), um = urlModel(url);
    if (!o.model) o.model = um.toUpperCase();
    if (seen.has(slug)) return { ...o, url, status: 'dup', reason: 'dup', dupOf: seen.get(slug) };
    seen.set(slug, r.row);
    const warn = r.model && norm(um) && !norm(um).includes(norm(r.model)) && !norm(r.model).includes(norm(um)) ? 'model_mismatch' : '';
    return { ...o, url, slug, status: deps.inClia(url) ? 'exists' : 'new', ...(warn ? { warn } : {}) };
  });
}
/** 들어간 법인 (CLIA 법인 순서) */
const corpsIn = (rows) => roles.CORPS.filter((c) => rows.some((r) => r.corp === c));
const countBy = (rows, k) => rows.reduce((m, r) => { m[r[k]] = (m[r[k]] || 0) + 1; return m; }, {});
/** 제품 하나에 걸리는 초: (최근 크롤 중앙값 + 쉬는 시간 평균 4.5초) ÷ 동시 수 */
const secPer = () => (require('./bulk-eta').recentCrawl() + 4.5) / conc();
const etaSec = (n) => Math.round(n * secPer());

// ── 작업 기록 ──
const jobs = new Map();       // id → job (이 서버가 아는 것)
const running = new Set();    // 지금 돌리는 id
const timers = new Map();     // 막혀서 멈춘 작업의 자동 이어하기
const fileOf = (id) => path.join(DIR, `${id}.json`);
async function save(j) {
  j.updatedAt = Date.now();
  const buf = Buffer.from(JSON.stringify(j));
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(fileOf(j.id), buf);
  await store.putBuffer(`admin/imports/${j.id}.json`, buf, 'application/json').catch(() => {});
}
async function readIndex() {
  const b = await store.getBuffer('admin/imports/index.json').catch(() => null);
  try { return b ? JSON.parse(b.toString('utf8')) : JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8')); } catch (_) { return []; }
}
async function writeIndex(ids) {
  const buf = Buffer.from(JSON.stringify(ids.slice(0, 100)));
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, 'index.json'), buf);
  await store.putBuffer('admin/imports/index.json', buf, 'application/json').catch(() => {});
}
async function load(id) {
  if (!/^imp_[a-z0-9]+$/.test(String(id || ''))) return null;
  if (jobs.has(id)) return jobs.get(id);
  let j = null;
  try { j = JSON.parse(fs.readFileSync(fileOf(id), 'utf8')); } catch (_) {
    const b = await store.getBuffer(`admin/imports/${id}.json`).catch(() => null);
    try { j = b ? JSON.parse(b.toString('utf8')) : null; } catch (_) { j = null; }
  }
  if (j) jobs.set(id, j);
  return j;
}

const DONE = new Set(['added', 'recrawled', 'skipped', 'failed', 'invalid']);
function counts(j) {
  const c = countBy(j.rows, 'state');
  return { total: j.rows.length, queued: c.queued || 0, running: c.running || 0, added: c.added || 0, recrawled: c.recrawled || 0, skipped: c.skipped || 0, failed: c.failed || 0, invalid: c.invalid || 0 };
}
// 들어간 법인 — 법인을 고르던 때(12-03 전) 기록은 j.corp 하나
const corpsOfJob = (j) => j.corps || (j.corp ? [j.corp] : []);
function view(j, full = true) {
  const c = counts(j), left = c.queued + c.running;
  const v = { id: j.id, corps: corpsOfJob(j), file: j.file, by: j.by && { name: j.by.name, email: j.by.email }, status: j.status, pause: j.pause || null, existing: j.existing, notify: !!j.notify,
    createdAt: j.createdAt, startedAt: j.startedAt, finishedAt: j.finishedAt || null, resumeAt: j.resumeAt || null, counts: c, etaSec: j.status === 'running' || j.status === 'paused' ? etaSec(left) : 0, mailed: j.mailed || null };
  if (full) v.rows = j.rows.map((r) => ({ row: r.row, corp: r.corp ?? j.corp ?? '', model: r.model, url: r.url, state: r.state, code: r.code || '', reason: r.reason || '', warn: r.warn || '', slug: r.slug || '', ms: r.ms || 0, at: r.at || 0 }));
  return v;
}

// 어드민 시스템 현황 (system-status.js): 돌고 있거나 막혀 쉬는 작업 · 그 작업의 남은 제품 (지금 줄에 선 것은 bulk-jobs 의 크롤 줄이 센다)
const fromOf = (j) => ({ kind: 'import', id: j.id, name: j.file });
function crawlView() {
  const waiting = [], list = [];
  for (const j of jobs.values()) {
    if (j.status !== 'running' && !(j.status === 'paused' && j.pause === 'blocked')) continue;
    const c = counts(j), total = c.total - c.skipped - c.invalid;
    if (!(c.queued + c.running)) continue;
    list.push({ ...fromOf(j), site: corpsOfJob(j).map((x) => String(roles.CORP_CODE[x] || x).toUpperCase()).join(' · '), startedAt: j.startedAt || 0, total, done: c.added + c.recrawled, failed: c.failed, paused: j.status === 'paused', resumeAt: j.resumeAt || 0 });
    for (const r of j.rows) if (r.state === 'queued') waiting.push({ url: r.url, from: fromOf(j) });
  }
  return { waiting, jobs: list };
}

// ── 돌리기 ──
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BLOCKED = new Set(['busy', 'unreachable']);
async function run(j) {
  if (running.has(j.id)) return;
  running.add(j.id);
  try {
    let streak = [];
    for (const r of j.rows) {
      if (j.status !== 'running') break;
      if (r.state !== 'queued') continue;
      r.state = 'running'; r.at = Date.now(); await save(j);
      const t0 = Date.now();
      try {
        await deps.lane(() => (j.status === 'running' ? deps.crawl(r.url, { force: !!r.force, base: j.base, from: fromOf(j) }) : Promise.reject(Object.assign(new Error('stopped'), { code: 'stopped_by_admin' }))), { url: r.url, from: fromOf(j) });
        r.state = r.force ? 'recrawled' : 'added'; r.code = ''; r.reason = ''; streak = [];
        try { require('./bulk-catalog').invalidate(); } catch (_) {}
      } catch (e) {
        if (e.code === 'stopped_by_admin') { r.state = 'queued'; r.at = 0; break; }
        r.state = 'failed'; r.code = e.code || 'unknown'; r.reason = String(e.message || '').slice(0, 200);
        streak = BLOCKED.has(r.code) ? [...streak, r] : [];
      }
      r.ms = Date.now() - t0;
      if (streak.length >= BLOCK_STREAK) {   // LG.com 이 막는 중 → 멈추고 그 행들은 다시 줄에
        for (const x of streak) { x.state = 'queued'; x.code = ''; x.reason = ''; }
        j.status = 'paused'; j.pause = 'blocked'; j.resumeAt = Date.now() + PAUSE_MS;
        console.warn(`[import] ${j.id} paused: LG.com blocked ${BLOCK_STREAK} in a row`);
        require('./system-status').event('job_paused', { from: 'import', name: j.file, until: j.resumeAt });
        schedule(j);
      }
      await save(j);
      if (j.status === 'running' && j.rows.some((x) => x.state === 'queued')) await sleep(gapMs());
    }
    if (j.status === 'running' && !j.rows.some((x) => x.state === 'queued' || x.state === 'running')) {
      j.status = 'done'; j.finishedAt = Date.now(); j.pause = null;
      require('./system-status').event('job_done', { from: 'import', name: j.file, n: j.rows.length, failed: counts(j).failed });
      await save(j);
      await mailDone(j);
    }
  } finally {
    running.delete(j.id);
  }
}
function schedule(j) {
  clearTimeout(timers.get(j.id));
  if (!j.resumeAt) return;
  const t = setTimeout(() => { timers.delete(j.id); if (j.status === 'paused' && j.pause === 'blocked') resume(j, 'auto').catch(() => {}); }, Math.max(0, j.resumeAt - Date.now()));
  if (t.unref) t.unref();
  timers.set(j.id, t);
}
async function resume(j, why) {
  if (j.status === 'done' && !j.rows.some((r) => r.state === 'queued')) return j;
  for (const r of j.rows) if (r.state === 'running') r.state = 'queued';
  j.status = 'running'; j.pause = null; j.resumeAt = null; j.finishedAt = null;
  clearTimeout(timers.get(j.id)); timers.delete(j.id);
  console.log(`[import] ${j.id} resume (${why})`);
  await save(j);
  run(j).catch((e) => console.warn('[import] run', j.id, e.message));
  return j;
}
async function mailDone(j) {
  if (!j.notify || !j.by || !j.by.email || !deps.mailReady()) return;
  try {
    const m = require('./bulk-mail').buildImportDone({ id: j.id, corp: corpsOfJob(j).map((c) => roles.CORP_CODE[c] || c.toUpperCase()).join(' · '), file: j.file, total: j.rows.length, counts: counts(j), base: j.base }, j.by.lang === 'ko' ? 'ko' : 'en');
    await deps.mail({ to: [j.by.email], subject: m.subject, html: m.html, text: m.text, ...(m.attachments && m.attachments.length ? { attachments: m.attachments } : {}) });
    j.mailed = { to: j.by.email, at: Date.now() };
  } catch (e) { j.mailed = { error: e.code || e.message, at: Date.now() }; console.warn('[import] mail', j.id, e.message); }
  await save(j);
}
/** 서버가 다시 떴을 때: 돌던 작업 이어 하기 · 막혀 멈춘 작업은 시간 맞춰 (제품 목록 동기화 · 이전 서버 마무리 뒤) */
async function resumeAll() {
  const g = require('./auth/guard'); if (!g.accounts() && !g.adminConsole()) return 0;   // 어드민만 켠 운영(ADMIN_CONSOLE)에서도 이어 한다
  await store.whenPulled(10 * 60 * 1000);
  await require('./drain').gate().catch(() => {});
  let n = 0;
  for (const id of await readIndex()) {
    const j = await load(id);
    if (!j) continue;
    if (j.status === 'running' && !running.has(j.id)) { await resume(j, 'restart'); n++; } else if (j.status === 'paused' && j.pause === 'blocked') schedule(j);
  }
  return n;
}

// ── 엑셀 쓰기 (양식 · 결과) — 새 파일이라 최소 xlsx 를 직접 만든다 (글자 칸만) ──
const xesc = (s) => String(s ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
async function writeXlsx(sheet, rows, widths = []) {
  const { colName } = require('./bulk-xlsx');
  const body = rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => `<c r="${colName(c + 1)}${i + 1}" t="inlineStr"${i === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${xesc(v)}</t></is></c>`).join('')}</row>`).join('');
  const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  z.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xesc(sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  z.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  z.file('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>');
  z.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${body}</sheetData></worksheet>`);
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const RESULT = { added: 'Added', recrawled: 'Crawled again', skipped: 'Skipped (already in CLIA)', failed: 'Failed', invalid: 'Not run', queued: 'Waiting', running: 'Running' };
const REASON = { bad_url: 'Not a web address', not_lg: 'Not a www.lg.com address', no_country: 'No country in the URL', not_clia_corp: 'Country not in CLIA', not_product: 'Not an LG.com product address', dup: 'Same URL as an earlier row', no_url: 'URL is empty', model_mismatch: "Model doesn't match the URL" };

// ── API ──
const { admin } = require('./auth/routes');
const json = express.json({ limit: '256kb' });
const raw = express.raw({ type: () => true, limit: MAX_MB + 'mb' });
const bad = (res, code, status = 400) => res.status(status).json({ code });
const previews = new Map();   // token → { file, rows, by, at } (30분)
const base = (req) => (process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

router.get('/api/v1/admin/imports/template.xlsx', admin, async (req, res) => {
  const buf = await writeXlsx('Register products', [['LG.com URL', 'Model', 'Note'], ['https://www.lg.com/th/tvs-soundbars/oled-evo/oled65c4pta/', 'OLED65C4PTA', 'Example — delete this row'], ['https://www.lg.com/sg/tvs-soundbars/oled-evo/oled65c4psa/', '', 'Model can be empty']], [70, 22, 30]);
  res.set({ 'Content-Type': XLSX, 'Content-Disposition': 'attachment; filename="clia-register-products-template.xlsx"' }).send(buf);
});
router.post('/api/v1/admin/imports/preview', admin, raw, async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return bad(res, 'no_file');
  let parsed;
  try { parsed = await readRows(req.body); } catch (_) { return bad(res, 'not_xlsx'); }
  if (!parsed.rows.length) return bad(res, 'empty');
  if (parsed.rows.length > MAX_ROWS) return res.status(400).json({ code: 'too_many', max: MAX_ROWS, rows: parsed.rows.length });
  const rows = check(parsed.rows), c = countBy(rows, 'status');
  const ok = rows.filter((r) => r.status === 'new' || r.status === 'exists'), byCorp = countBy(ok, 'corp');
  const token = crypto.randomBytes(12).toString('hex');
  for (const [k, v] of previews) if (Date.now() - v.at > 30 * 60 * 1000) previews.delete(k);
  previews.set(token, { file: String(req.query.file || '').slice(0, 120), rows, by: req.admin.id, at: Date.now() });
  res.json({ token, file: String(req.query.file || '').slice(0, 120), max: MAX_ROWS, rows,
    corps: corpsIn(ok).map((k) => ({ corp: k, rows: byCorp[k] })),
    counts: { total: rows.length, new: c.new || 0, exists: c.exists || 0, dup: c.dup || 0, bad: c.bad || 0, warn: rows.filter((r) => r.warn).length },
    eta: { skip: etaSec(c.new || 0), recrawl: etaSec((c.new || 0) + (c.exists || 0)), conc: conc() } });
});
router.post('/api/v1/admin/imports', admin, json, async (req, res) => {
  const b = req.body || {}, p = previews.get(String(b.token || ''));
  if (!p || p.by !== req.admin.id) return bad(res, 'preview_expired', 410);
  const existing = b.existing === 'recrawl' ? 'recrawl' : 'skip';
  const rows = p.rows.map((r) => {
    const o = { row: r.row, corp: r.corp || '', model: r.model, url: r.url, slug: r.slug || '', warn: r.warn || '' };
    if (r.status === 'new') return { ...o, state: 'queued' };
    if (r.status === 'exists') return existing === 'recrawl' ? { ...o, state: 'queued', force: true } : { ...o, state: 'skipped', code: 'exists' };
    return { ...o, state: 'invalid', code: r.reason || r.status, reason: REASON[r.reason] || '' };
  });
  previews.delete(String(b.token));
  res.json(view(await create({ req, file: p.file, existing, notify: b.notify !== false, rows })));
});
/** 작업을 만들고 바로 돌린다 */
async function create({ req, file, existing, notify, rows }) {
  const id = 'imp_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
  const by = { id: req.admin.id, name: req.admin.name, email: req.admin.email, lang: req.admin.lang };
  const j = { id, corps: corpsIn(rows.filter((r) => r.state !== 'invalid')), file, by, existing, notify, base: base(req), createdAt: Date.now(), startedAt: Date.now(), status: 'running', rows };
  jobs.set(id, j);
  await save(j);
  await writeIndex([id, ...(await readIndex()).filter((x) => x !== id)]);
  if (rows.some((r) => r.state === 'queued')) require('./system-status').event('job_start', { from: 'import', name: file, n: rows.filter((r) => r.state === 'queued').length });
  if (!rows.some((r) => r.state === 'queued')) { j.status = 'done'; j.finishedAt = Date.now(); await save(j); }
  else run(j).catch((e) => console.warn('[import] run', id, e.message));
  return j;
}
/** LG 제품 목록(admin-models.js)에서 고른 제품으로 시작: rows = [{ row, model, url, force }] (주소 확인은 부르는 쪽) */
const start = ({ rows, ...o }) => create({ ...o, rows: rows.map((r) => {
  const url = cr().cleanUrl(r.url);
  return { row: r.row, corp: corpOf(url), model: r.model, url, slug: slugOf(url), warn: '', state: 'queued', ...(r.force ? { force: true } : {}) };
}) });
router.get('/api/v1/admin/imports', admin, async (req, res) => {
  const out = [];
  for (const id of (await readIndex()).slice(0, 30)) { const j = await load(id); if (j) out.push(view(j, false)); }
  res.json({ imports: out, max: MAX_ROWS, corps: roles.CORPS, conc: conc(), mail: deps.mailReady() });
});
router.get('/api/v1/admin/imports/:id', admin, async (req, res) => {
  const j = await load(req.params.id);
  if (!j) return bad(res, 'not_found', 404);
  res.json(view(j));
});
router.post('/api/v1/admin/imports/:id/:op', admin, json, async (req, res) => {
  const j = await load(req.params.id), op = req.params.op;
  if (!j) return bad(res, 'not_found', 404);
  if (op === 'stop') {
    if (j.status !== 'running' && j.status !== 'paused') return bad(res, 'not_running', 409);
    j.status = 'stopped'; j.pause = null; j.resumeAt = null; clearTimeout(timers.get(j.id)); timers.delete(j.id);
    for (const r of j.rows) if (r.state === 'running' && !running.has(j.id)) r.state = 'queued';
    await save(j);
  } else if (op === 'resume') {
    if (!['stopped', 'paused'].includes(j.status)) return bad(res, 'not_stopped', 409);
    await resume(j, 'admin');
  } else if (op === 'retry') {
    if (j.status === 'running') return bad(res, 'running', 409);
    const failed = j.rows.filter((r) => r.state === 'failed');
    if (!failed.length) return bad(res, 'nothing_failed', 409);
    for (const r of failed) { r.state = 'queued'; r.code = ''; r.reason = ''; }
    j.mailed = null;
    await resume(j, 'retry failed');
  } else return bad(res, 'bad_op', 404);
  res.json(view(j));
});
router.get('/api/v1/admin/imports/:id/result.xlsx', admin, async (req, res) => {
  const j = await load(req.params.id);
  if (!j) return bad(res, 'not_found', 404);
  const b = base(req);
  // 시각 칸은 없다 — 걸린 시간(초)만. 행 법인은 법인 코드(LGETH …)
  const rows = [['Row', 'Corporation', 'Model', 'LG.com URL', 'Result', 'Reason', 'Warning', 'CLIA link', 'Time (s)']]
    .concat(j.rows.map((r) => { const corp = r.corp ?? j.corp ?? ''; return [String(r.row), roles.CORP_CODE[corp] || '', r.model, r.url, RESULT[r.state] || r.state, r.state === 'failed' ? r.reason || r.code : r.state === 'invalid' ? REASON[r.code] || r.code : '', REASON[r.warn] || '',
      ['added', 'recrawled', 'skipped'].includes(r.state) && r.slug && corp ? `${b}/review/?url=${encodeURIComponent(r.url)}&country=${corp}` : '', r.ms ? String(Math.round(r.ms / 1000)) : '']; }));
  const buf = await writeXlsx('Result', rows, [6, 12, 20, 60, 24, 30, 26, 50, 9]);
  res.set({ 'Content-Type': XLSX, 'Content-Disposition': `attachment; filename="clia-register-products-${corpsOfJob(j).join('-') || 'none'}-${j.id.slice(4)}.xlsx"` }).send(buf);
});

module.exports = { crawlView, router, start, etaSec, secPer, resumeAll, readRows, check, urlProblem, corpOf, writeXlsx, view, counts, _deps: deps, _jobs: jobs, _running: running, MAX_ROWS, BLOCK_STREAK };
