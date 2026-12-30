/**
 * bulk-jobs.js — 벌크 엑셀 작업 실행 (2026-11-19)
 *
 * 한 작업 = 고른 행들을 (필요하면 먼저 LG.com 에서 크롤해 CLIA 에 등록하고) 설명 칸 내용을 만들어 엑셀에 쓴다.
 *   크롤: 서버 전체에서 동시에 BULK_CRAWL_CONC(기본 2)개 — 200개를 한 번에 띄우면 서버가 버티지 못한다
 *   내용: 작업마다 동시에 2개 (/api/ebay-generate → /api/v1/slice-html, 태국 제품은 /api/v1/pdp-summary 도 — Lazada 는 HTML, Shopee 는 글)
 *   확인 필요(flags): 크롤·생성 실패, 원문 누락, 동영상 장면 자동 선택, Shopee 12장 초과, Lazada 요약 실패, 주소 추정, TikTok 인증 라벨 없음
 *   TikTok Shop (2026-12-07): Lazada 와 같은 내용을 <p> · <img src> 로 (bulk-tiktok.js) — 행마다 기존 설명의 인증 라벨을 맨 아래에
 *   보관: 작업·올린 파일·결과를 로컬 + 버킷(bulk/…)에 7일 — 재배포·재시작 뒤 진행 중이던 작업을 이어서 한다
 *   알림: 끝나면 메일 (mail-send.js — LG 메일 SMTP, clia@lge.com 에서만. 설정이 없으면 안 나감) · 화면은 브라우저 알림
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const xlsx = require('./bulk-xlsx');
const mailer = require('./mail-send');   // 메일 보내는 한 곳 (SMTP clia@lge.com, 2026-12-16)
const store = require('./crawl-store');
const catalog = require('./bulk-catalog');
const vis = require('./bulk-visible');   // 누락 기준 = lg.com 화면에 보이는 것 (2026-12-23)
const { productVideos } = require('./video-frames');   // 동영상 장면: 빌더와 같은 목록·저장 (video-frames.js)

const DIR = path.join(__dirname, 'media-cache', 'bulk');
const KEEP_MS = 7 * 24 * 3600 * 1000;
const SHOPEE_MAX_IMAGES = 12;
const SHOPEE_DESC_MAX = 3000;   // Shopee 설명 글자 수 한도 — 요약(최대 2,000자) + 이미지 주소가 넘으면 뒤 이미지부터 뺀다
const CELL_MAX = 32767;
const CRAWL_CONC = Math.max(1, Math.min(4, parseInt(process.env.BULK_CRAWL_CONC, 10) || 2));
const LOCAL = () => (process.env.BULK_API_BASE || `http://127.0.0.1:${process.env.PORT || 3001}`).replace(/\/$/, '');
const idOk = (s) => /^[0-9a-f]{16}$/.test(String(s || ''));
const readJson = (fp) => { try { return JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (_) { return null; } };
const OUT_DIR = () => require('./crawler-routes').OUT_DIR;

// ── 동시에 몇 개까지 (크롤은 서버 전체 공용) ──
function limiter(n) {
  let active = 0;
  const q = [];
  const next = () => { if (active >= n || !q.length) return; active++; const { fn, ok, no } = q.shift(); new Promise((r) => r(fn())).then(ok, no).finally(() => { active--; next(); }); };   // fn 이 바로 throw 해도(중단) 자리를 돌려준다
  // prio (작을수록 먼저, 같으면 들어온 순서) — 슬라이스: 그리드 앞 칸(작업의 앞 행)부터 그리게 (2026-12-01)
  let seq = 0;
  const slot = (fn, prio = Infinity, info = null) => new Promise((ok, no) => {
    const job = { fn, ok, no, prio, seq: seq++, info };
    const i = q.findIndex((x) => x.prio > prio || (x.prio === prio && x.seq > job.seq));
    if (i < 0) q.push(job); else q.splice(i, 0, job);
    next();
  });
  slot.size = () => active + q.length;   // 돌고 있거나 기다리는 수 (예상 시간: 앞에 줄 선 크롤)
  slot.waiting = () => q.map((x) => x.info).filter(Boolean);   // 기다리는 순서 (어드민 시스템 현황)
  return slot;
}
const crawlSlot = limiter(CRAWL_CONC);
// 작업별로 번갈아 (2026-12-07, H8 · H9): 자동 재시도 줄을 큰 작업 하나가 다 차지하지 않게 — 작업마다 줄을 따로 두고 한 개씩 돌아가며 꺼낸다
//   (staging 12-07: 173행 작업의 재시도 119개가 줄을 채워, 뒤에 시작한 작은 작업의 재시도가 한참 기다렸다)
function fairLimiter(n) {
  let active = 0;
  const qs = new Map();   // key → [job]
  const next = () => {
    while (active < n && qs.size) {
      const [key, q] = qs.entries().next().value;
      const job = q.shift();
      qs.delete(key);
      if (q.length) qs.set(key, q);   // 맨 뒤로 — 다음 꺼낼 때는 다른 작업부터
      active++;
      new Promise((r) => r(job.fn())).then(job.ok, job.no).finally(() => { active--; next(); });
    }
  };
  const slot = (fn, key = '') => new Promise((ok, no) => {
    if (!qs.has(key)) qs.set(key, []);
    qs.get(key).push({ fn, ok, no });
    next();
  });
  slot.size = () => active + [...qs.values()].reduce((a, q) => a + q.length, 0);
  return slot;
}
// 내용 만들기(페이지 생성 · 슬라이스 · 요약)도 서버 전체 공용. 예전엔 작업마다 2개 — 운영 측정(2026-11-27, 100개 같은 호출):
//   동시 2 → 45s · 4 → 22s · 8 → 12s · 16 → 6s (거의 비례). 기본 16, BULK_CONTENT_CONC 로 1~24
const CONTENT_CONC = Math.max(1, Math.min(24, parseInt(process.env.BULK_CONTENT_CONC, 10) || 16));
const contentSlot = limiter(CONTENT_CONC);
// 슬라이스 그리기(파이썬 + 크로미움)는 따로 더 좁게 (2026-11-28): 캐시가 없는 제품을 한꺼번에 그리면 서버가 프로세스 한도에 걸린다 —
//   운영 11-27 실제 Check(72개)에서 spawn EAGAIN · 'Chromium을 실행할 수 없습니다' · 'browser has been closed', 11-28 엔 8개 동시에 2개 실패.
//   캐시가 있는 것은 바로 지나간다. 기본 4 → 6 (2026-12-01: 운영 SG 94행 작업의 가장 바쁜 때 CPU 6.3/16 · 메모리 5.7/24GB, 로컬 실측 그리기 하나에
//   프로세스 약 12 · 스레드 약 115. 8 에서 실패한 적이 있어 6 — 크로미움이 닫히면 slice-html 이 한 번 더 그린다). BULK_SLICE_CONC 로 1~16
const SLICE_CONC = Math.max(1, Math.min(16, parseInt(process.env.BULK_SLICE_CONC, 10) || 6));
const sliceSlot = limiter(SLICE_CONC);

// ── 올린 파일 (로컬 + 버킷) ──
async function saveUpload(id, buf, meta) {
  fs.mkdirSync(path.join(DIR, id), { recursive: true });
  fs.writeFileSync(path.join(DIR, id, 'source.xlsx'), buf);
  fs.writeFileSync(path.join(DIR, id, 'meta.json'), JSON.stringify(meta));
  await store.putBuffer(`bulk/${id}/source.xlsx`, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').catch(() => {});
  await store.putBuffer(`bulk/${id}/meta.json`, Buffer.from(JSON.stringify(meta)), 'application/json').catch(() => {});
}
// 업로드 매칭 진행 상태 (2026-12-17): 재시작 · 재배포 뒤에도 남게 — { status(0=진행 중), body, at, country, channel, file, by, resumed } (로컬 + 버킷)
//   + 목록 한 파일(upload-tasks.json): 서버가 켜질 때 끝나지 않은 매칭을 찾고(bulk-routes resumeUploads), 지난 업로드에 「확인 끝 — 이어 하기」를 보인다.
//   본문(행 목록)은 task.json 에만 — 목록에는 id · 상태 · 이름만
const TASKS_KEY = 'bulk/upload-tasks.json';
const TASKS_FILE = () => path.join(DIR, 'upload-tasks.json');
const TASKS_MAX = 300, TASKS_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
let tasksQ = Promise.resolve();   // 목록 읽기-고치기-쓰기를 한 줄로 (같은 서버 안에서 겹쳐 쓰지 않게)
async function readTaskList() {
  let l = readJson(TASKS_FILE());
  if (!Array.isArray(l)) { const b = await store.getBuffer(TASKS_KEY).catch(() => null); try { l = b && JSON.parse(String(b)); } catch (_) { l = null; } }
  return Array.isArray(l) ? l : [];
}
function noteTask(id, patch) {
  tasksQ = tasksQ.then(async () => {
    const l = await readTaskList();
    const i = l.findIndex((x) => x.id === id);
    const e = { ...(i >= 0 ? l[i] : { id }), ...patch };
    if (i >= 0) l[i] = e; else l.push(e);
    const keep = l.filter((x) => Date.now() - (x.at || 0) < TASKS_KEEP_MS).sort((a, b) => b.at - a.at).slice(0, TASKS_MAX);
    const b = Buffer.from(JSON.stringify(keep));
    try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(TASKS_FILE(), b); } catch (_) {}
    await store.putBuffer(TASKS_KEY, b, 'application/json').catch(() => {});
  }).catch(() => {});
  return tasksQ;
}
async function saveTask(id, t) {
  if (!idOk(id)) return;
  const b = Buffer.from(JSON.stringify(t));
  try { fs.mkdirSync(path.join(DIR, id), { recursive: true }); fs.writeFileSync(path.join(DIR, id, 'task.json'), b); } catch (_) {}
  await store.putBuffer(`bulk/${id}/task.json`, b, 'application/json').catch(() => {});
  const { body: _b, ...head } = t;
  await noteTask(id, { ...head, rows: t.body && Array.isArray(t.body.rows) ? t.body.rows.length : head.rows });
}
// remote: 버킷을 먼저 (재배포 때 이전 서버가 끝낸 결과는 버킷에만 있다)
async function readTask(id, { remote = false } = {}) {
  if (!idOk(id)) return null;
  const fp = path.join(DIR, id, 'task.json');
  const fromBucket = async () => { const b = await store.getBuffer(`bulk/${id}/task.json`).catch(() => null); try { return b ? JSON.parse(String(b)) : null; } catch (_) { return null; } };
  return remote ? ((await fromBucket()) || readJson(fp)) : (readJson(fp) || (await fromBucket()));
}
async function listTasks() { await tasksQ; return readTaskList(); }
async function readUpload(id) {
  if (!idOk(id)) return null;
  const d = path.join(DIR, id);
  if (!fs.existsSync(path.join(d, 'source.xlsx'))) {   // 재배포 뒤: 버킷에서
    const [b, m] = await Promise.all([store.getBuffer(`bulk/${id}/source.xlsx`), store.getBuffer(`bulk/${id}/meta.json`)]);
    if (!b || !m) return null;
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'source.xlsx'), b);
    fs.writeFileSync(path.join(d, 'meta.json'), m);
  }
  const meta = readJson(path.join(d, 'meta.json'));
  return meta ? { meta, buf: fs.readFileSync(path.join(d, 'source.xlsx')) } : null;
}
function cleanup() {
  let ents = [];
  try { ents = fs.readdirSync(DIR); } catch (_) { return; }
  for (const n of ents) {
    if (n === 'fix-snapshots') continue;   // Fix 저장 되돌리기 (2026-12-30)
    try { if (Date.now() - fs.statSync(path.join(DIR, n)).mtimeMs > KEEP_MS) fs.rmSync(path.join(DIR, n), { recursive: true, force: true }); } catch (_) {}
  }
}

// ── 작업 보관 ──
const jobs = new Map();
const loadingJobs = new Map();
const jobFile = (id) => path.join(DIR, 'jobs', `${id}.json`);
let saveTimers = new Map();
// 바뀔 때마다 숫자 하나 (2026-12-01): 화면이 0.6초마다 묻는 대신 '바뀌면 알려 줘'(긴 조회)로 기다린다 — 바뀐 뒤 0.12초 모아서 한 번에
const vers = new Map(), waiters = new Map();
const version = (id) => vers.get(id) || 0;
function touch(j) {
  vers.set(j.id, version(j.id) + 1);
  const w = waiters.get(j.id);
  if (w && !w.timer) w.timer = setTimeout(() => { waiters.delete(j.id); for (const f of w.fs) f(); }, 120);
}
/** 작업이 v 다음으로 바뀔 때까지 (최대 ms) — 바뀌었으면 바로 */
function whenChanged(id, v, ms) {
  if (version(id) !== v) return Promise.resolve(true);
  return new Promise((ok) => {
    let w = waiters.get(id); if (!w) { w = { fs: new Set(), timer: null }; waiters.set(id, w); }
    const f = () => { clearTimeout(t); ok(true); };
    const t = setTimeout(() => { w.fs.delete(f); ok(false); }, ms);
    w.fs.add(f);
  });
}
function persist(j, now) {
  touch(j);
  noteOwnDone(j);
  const write = async () => {
    saveTimers.delete(j.id);
    const buf = Buffer.from(JSON.stringify(j));
    fs.mkdirSync(path.dirname(jobFile(j.id)), { recursive: true });
    fs.writeFileSync(jobFile(j.id), buf);
    await store.putBuffer(`bulk/jobs/${j.id}.json`, buf, 'application/json').catch(() => {});
  };
  if (now) { clearTimeout(saveTimers.get(j.id)); return write(); }
  if (!saveTimers.has(j.id)) saveTimers.set(j.id, setTimeout(write, 4000));
  return Promise.resolve();
}
async function activeList(update) {
  const buf = await store.getBuffer('bulk/jobs/active.json').catch(() => null);
  let ids = [];
  try { ids = buf ? JSON.parse(buf.toString('utf8')) : readJson(path.join(DIR, 'jobs', 'active.json')) || []; } catch (_) {}
  if (!update) return ids;
  ids = update(ids);
  const out = Buffer.from(JSON.stringify(ids));
  fs.mkdirSync(path.join(DIR, 'jobs'), { recursive: true });
  fs.writeFileSync(path.join(DIR, 'jobs', 'active.json'), out);
  await store.putBuffer('bulk/jobs/active.json', out, 'application/json').catch(() => {});
  return ids;
}
async function getJob(id) {
  if (!idOk(id)) return null;
  if (jobs.has(id)) return jobs.get(id);
  if (!loadingJobs.has(id)) {
    loadingJobs.set(id, (async () => {
      let j = readJson(jobFile(id));
      if (!j) { const b = await store.getBuffer(`bulk/jobs/${id}.json`).catch(() => null); try { j = b && JSON.parse(b.toString('utf8')); } catch (_) {} }
      if (j) {
        jobs.set(id, j);
        if (j.status === 'ready') {
          for (const it of j.items) {
            if (j.check && it.status === 'working') {
              clearConfirmation(it);
              // 재시작으로 끊김 = 시스템 (2026-12-07): 실패로 두지 않고 뒤에서 이어 한다 (fixPlan → 그리기)
              Object.assign(it, { status: 'failed', unified: false, error: 'Preparation interrupted', sys: 'interrupted', retrying: 1 });
            }
          }
          // 재배포 중 (2026-12-19): 이전 서버가 아직 이 작업을 마무리 중이면 그 서버가 끝낸 뒤에 — 두 서버가 같은 재시도를 하지 않게.
          //   마무리가 끝나면 gate() 가 이 사본을 버리고(forgetStale) 새로 읽는다 → 그때도 이 사본이면 재시도
          require('./drain').gate().then(() => { if (jobs.get(id) === j) kickRetries(j); }, () => {});
        }
      }
      return j || null;
    })().finally(() => loadingJobs.delete(id)));
  }
  return loadingJobs.get(id);
}

// 지난 업로드 (2026-12-09 장혁): 그 나라 · 채널의 모든 벌크 작업 — 누가 어느 브라우저에서 올렸든. 저장된 작업 기록(로컬 + 버킷 bulk/jobs/*.json)을
//   읽기만 해서 요약한다 (새로 쓰는 것 없음 · 옮기기 없음). 요약은 메모리에 (같은 크기면 다시 안 읽는다). 새 필드: by (올린 사람) · downloadedAt (전체 받기)
const summaries = new Map();   // id → { sig, s } — sig: 버킷 ETag 또는 로컬 크기:수정 시각
function summarize(j) {
  const its = j.items || [], N = its.length, upName = String(j.outName || '').replace(/-clia-[a-z]+\.xlsx$/i, '.xlsx');
  let state, n = 0, total = N;
  if (j.status === 'running' || j.status === 'queued') { state = 'prep'; n = its.filter(fin).length; }
  else if (j.status === 'cancelled') state = 'stop';
  else if (j.status === 'error') state = 'fail';
  else if (j.downloadedAt) state = 'got';
  else if (j.check) {
    // Review 화면의 「Reviewed n / N」 과 같은 수 (2026-12-10): 제품 단위 · 승인 + 삭제 / 사람이 정하는 제품 — 정할 것이 없는 제품(내용 없음 · 시스템 보류)은 세지 않는다
    //   (예전: 행 단위로 세어, 내용 없는 제품이 하나 있으면 다 끝나도 「Review 172/173」 에서 멈췄다)
    const us = units(its).filter((u) => !noDecision(u));
    n = us.filter((u) => u.every((x) => x.check === 'ok') || u.every((x) => x.check === 'removed')).length; total = us.length; state = n >= total ? 'ready' : 'review';
  }
  else state = 'ready';
  return { id: j.id, file: upName, by: j.by || (j.createdBy && j.createdBy.name) || (j.notify && j.notify.email) || '', at: j.at || 0, rows: N, country: countryOf(j), channel: j.channel || '', state, n, N: total, ...(j.group ? { group: j.group } : {}), ...(j.hidden ? { hidden: true } : {}) };
}
async function listJobs({ country, channel } = {}) {
  const ids = new Map();   // id → sig (모르면 '')
  try { for (const f of fs.readdirSync(path.join(DIR, 'jobs'))) { const m = /^([0-9a-f]{16})\.json$/.exec(f); if (m) { const st = fs.statSync(path.join(DIR, 'jobs', f)); ids.set(m[1], `${st.size}:${st.mtimeMs}`); } } } catch (_) {}
  if (store.enabled && store.enabled()) {
    const remote = await (store.listRemoteSoon || store.listRemote)('bulk/jobs/').catch(() => new Map());
    for (const [k, v] of remote) { const m = /^bulk\/jobs\/([0-9a-f]{16})\.json$/.exec(k); if (m && !ids.has(m[1])) ids.set(m[1], v.etag || `${v.size}`); }
  }
  for (const id of jobs.keys()) if (!ids.has(id)) ids.set(id, '');
  const out = [];
  const todo = [...ids];
  const one = async ([id, sig]) => {
    const live = jobs.get(id);
    if (live) { out.push(summarize(live)); return; }
    const c = summaries.get(id);
    if (c && sig && c.sig === sig) { out.push(c.s); return; }
    let j = readJson(jobFile(id));
    if (!j) { const b = await store.getBuffer(`bulk/jobs/${id}.json`).catch(() => null); try { j = b && JSON.parse(b.toString('utf8')); } catch (_) {} }
    if (!j || !j.id) return;
    const sm = summarize(j);
    summaries.set(id, { sig, s: sm });
    out.push(sm);
  };
  for (let i = 0; i < todo.length; i += 16) await Promise.all(todo.slice(i, i + 16).map(one));
  return out.filter((x) => (!country || x.country === country) && (!channel || x.channel === channel)).sort((a, b) => b.at - a.at);
}

// 끝난 작업을 다시 열 때 '확인 필요'를 지금 규칙으로 다시 센다 (2026-11-23) — 작업 기록·결과 엑셀은 그대로, 화면에 보내는 값만.
// 작업이 끝난 뒤 그 제품을 다시 크롤했으면 지금 데이터는 엑셀에 들어간 내용과 다르므로 그때 저장한 것을 쓴다.
// 저장한 이유를 그대로 쓸 때도 제품 데이터 없이 알 수 있는 것은 지금 규칙으로 (화면 bulk.js normFlag 와 같은 규칙):
// 동영상 장면 자동 선택은 안내, 이미지 없이 글만 빠진 원문 누락도 안내
function normStored(flags) {
  if (!flags) return flags;
  // 요약 실패는 서버 쪽 (sys, 2026-12-07) — 예전 기록의 'warn' 도
  const out = flags.map((f) => (f.code === 'frame' ? { ...f, sev: 'info' } : f.code === 'qa' && !f.images ? { ...f, code: 'qaTx', sev: 'info' } : f.code === 'summary' && f.sev !== 'sys' ? { ...f, sev: 'sys' } : f));
  return out.every((f, i) => f === flags[i]) ? flags : out;
}
function currentFlags(j, it) {
  if (it.status !== 'ok' || !it.slug || !j.finishedAt) return normStored(it.flags);
  const dir = path.join(OUT_DIR(), it.slug);
  const src = readJson(path.join(dir, 'source.json'));
  if (!src || !fs.existsSync(path.join(dir, 'mirror.json'))) return normStored(it.flags);
  if (!(src.crawled_at > 0) || src.crawled_at * 1000 > j.finishedAt) return normStored(it.flags);
  return flagsFor(j, it, { allImages: it.allImages, summaryErr: it.summaryErr, audit: it.audit });
}

// 작업의 나라 (2026-11-23): 벌크는 나라별로 완전히 나눈다 — 태국 작업이 싱가포르 화면에 보이지 않게.
// 이 기능 전에 만든 작업은 나라 기록이 없어 행의 LG.com 주소(lg.com/<cc>/…)에서 가장 많은 나라로 정한다
function countryOf(j) {
  if (j.country) return j.country;
  const n = {};
  for (const it of j.items || []) { const c = (/lg\.com\/([a-z]{2})(?:_[a-z]{2})?\//i.exec(it.url || '') || [])[1]; if (c) n[c.toLowerCase()] = (n[c.toLowerCase()] || 0) + 1; }
  return Object.keys(n).sort((a, b) => n[b] - n[a])[0] || '';
}

const units = (its) => { const m = new Map(); for (const it of its) { const k = it.bundle ? 'b:' + it.row : it.slug || it.url || 'r:' + it.row; if (!m.has(k)) m.set(k, []); m.get(k).push(it); } return [...m.values()]; };
const reviewWrites = new WeakSet();
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
// 스펙 비교 못 함(기준 없음)만 남은 스펙 행 — 시스템 상태 (2026-12-07). 예전 작업 기록(sys 표시 없음)도 같은 규칙으로
const cmpOnly = x => x.k === 'spec' && !x.ok && !!x.unknown && (x.issues || []).every(i => i.unknown);
// 스펙 표가 lg.com 과 다른 것은 알리기만 하고 승인 · 받기를 막지 않는다 — 사람이 보고 정한다 (2026-12-29 결정: 검토자가 고친 스펙 때문에 3개 제품을 승인할 수 없었다)
const specWarn = x => x.k === 'spec' && !x.ok;
const blocking = x => x.blocked && !x.ok && x.k !== 'n12' && !specWarn(x);   // 예전 작업 기록의 'Shopee 12장 차단'은 이제 막지 않는다
const incompletePdp = it => it.unified !== true || !it.hash || !it.contentDigest ||
  (it.ai || []).some(blocking);
// lg.com 에 내용이 없는 제품(empty): 엑셀 행은 그대로 두고 받기를 막지 않는다 (2026-11-28 결정)
// 이번 엑셀에서 빠진 행: 뺌(removed) · 수정 요청(changes — Review 2026-12-01, 원래 내용 그대로 두고 받기 전에 경고)
const excluded = it => it.check === 'removed' || it.check === 'changes';
// 서버에서 끝내 준비하지 못한 행 (시스템 보류, 2026-12-07): 사람이 정할 것이 없다 — 엑셀 행은 그대로 두고 받기를 막지 않는다 (화면 sysHold 와 같은 규칙)
const sysHeld = it => !it.retrying && (!!sysOf(it) || (it.status === 'ok' &&
  (it.ai || []).some(x => !x.ok && x.sys && x.blocked) && (it.ai || []).every(x => x.ok || x.sys || x.k === 'n12')));
const exportBlocked = it => reviewWrites.has(it) || (!excluded(it) && !it.empty && !sysHeld(it) &&
  (it.status !== 'ok' || it.retrying || incompletePdp(it)));
const skuConflict = ({ descCol, skuCol, skus }) => Number(descCol) === Number(skuCol) && !!skus?.length;
function assertSeparateColumns(job) {
  if (skuConflict(job)) throw new Error('SKU and PDP description must use different columns');
}
async function workbookMatches(j, bytes, proofs) {
  try {
    const sheet = (await xlsx.load(bytes)).sheets.find(s => s.path === j.sheet);
    return !!sheet && Object.entries(proofs).every(([row, proof]) => {
      const text = sheet.rows.get(Number(row))?.get(Number(j.descCol));
      return typeof text === 'string' && digest(text) === proof.contentDigest;
    });
  } catch (_) { return false; }
}
const included = it => it.status === 'ok' && !excluded(it) && !sysHeld(it);
// 사람이 정할 것이 없는 행 — 전체 받기(deliveryDenial)가 건너뛰는 행: 뺌 · lg.com 에 내용 없음(empty) · 시스템 보류(sysHeld).
//   남은 수 · BU 숫자 · BU 잠금 · BU 체크리스트가 모두 이 기준을 쓴다 (2026-12-10 운영 T2310NBTB: 내용 없는 제품 하나가 BU 를 영원히 「1 left」 로 잠갔다)
const skipped = it => it.check !== 'changes' && !included(it) && !exportBlocked(it);
// 그 가운데 뺀 것이 아닌 것 (내용 없음 · 시스템 보류): 제품 수에도 세지 않는다 — 화면 Review 목록의 'none' 과 같다
const noDecision = u => u.every(skipped) && !u.every(x => x.check === 'removed');
// 다운로드 = 그 작업의 승인이 다 끝난 뒤에만 (2026-12-09 장혁님 결정). 수정 요청이 남은 행이 있으면 늘 막는다
//   (예전: 기본은 경고만, BULK_CHANGES_GATE=block 일 때만 막음 — 그 설정은 이제 읽지 않는다)
const changesGate = () => 'block';
// lg.com 화면에 기능 섹션도 스펙도 없는 제품 (lg-visibility 가 페이지 데이터에만 있는 섹션을 다 숨김, 예: T2310NBTB): 만들 PDP 가 없다 —
//   실패가 아니라 'lg.com 에 내용 없음', 엑셀 행은 그대로 (2026-11-28 결정: lg.com 에 있는데 못 가져온 것만 오류)
function lgEmpty(slug) {
  const m = slug ? readJson(path.join(OUT_DIR(), slug, 'mirror.json')) : null;
  return !!(m && m._lg_hidden && !(m.sections || []).length);
}
// 스펙 때문에 막혀 있던 예전 기록은 결과 엑셀에 아직 없다 — 승인할 때 넣는다 (checkActionNow)
const specLeftOut = (j, it) => it.status === 'ok' && !incompletePdp(it) && !j.resultRows?.[it.row] && (it.ai || []).some(x => specWarn(x) && x.blocked);
const isCurrentRow = (j, it) => {
  const row = j.resultRows?.[it.row];
  return !!row && row.hash === it.hash && row.contentDigest === it.contentDigest;
};
function deliveryDenial(j) {
  if (j.status !== 'ready') return { status: 404, error: 'file not ready' };
  // 일반 Bulk (Check 없음 — /bulk/ 를 check=1 없이 연 옛 흐름): 파일을 내주지 않는다 (2026-12-10 운영 0ac18fe69c317c7b — 에디터가 허브를 거치지 않고
  //   올려 Review · 승인 없이 받았다. 예전 규칙은 제품 승인 기록(채널 · 내용 상관없이, 다른 작업의 승인도)만 봐서 그대로 통과했다). 승인은 Check → Review 에서만
  if (!j.check) return { status: 409, error: 'Review and approve this job before downloading', code: 'review_required' };
  if (skuConflict(j)) return { status: 409, error: 'SKU and PDP description must use different columns', code: 'sku_description_conflict' };
  const rows = j.check ? j.items.filter(included) : [];
  if (j.check && (!j.resultDigest || !j.resultRows || Object.keys(j.resultRows).length !== rows.length ||
      j.items.some(exportBlocked) || rows.some(it => !isCurrentRow(j, it) || it.check !== 'ok' ||
        it.checkedHash !== it.hash || it.checkedChannel !== j.channel ||
        it.checkedContentDigest !== it.contentDigest))) {
    return { status: 409, error: 'Some PDPs are incomplete or need review again', code: 'pdp_export_blocked' };
  }
  if (j.check && j.items.some(it => it.check === 'changes')) {
    return { status: 409, error: 'Some products have change requests', code: 'changes_requested',
      changes: units(j.items.filter(it => it.check === 'changes')).length };
  }
  const approvals = require('./approvals');
  // Check 작업은 위에서 모든 행 확인(= 승인)을 이미 봤다. APPROVAL_GATE=1 이면 제품 승인 기록까지 (예전 그대로)
  if (approvals.gateOn()) {
    const pending = approvals.pendingOf(j.items, j.channel);
    if (pending.length) return { status: 409, error: 'not approved', code: 'not_approved', pending: pending.length,
      models: pending.slice(0, 20).map(x => x.model || x.slug) };
  }
  return null;
}
async function resultBytes(j) {
  const fp = path.join(DIR, j.upload, `result-${j.id}.xlsx`);
  const buf = fs.existsSync(fp) ? fs.readFileSync(fp) : await store.getBuffer(`bulk/${j.upload}/result-${j.id}.xlsx`).catch(() => null);
  if (!j.check || !buf) return buf;
  if (skuConflict(j) || !j.resultRows || !j.resultDigest || digest(buf) !== j.resultDigest) return null;
  return await workbookMatches(j, buf, j.resultRows) ? buf : null;
}
const jobTransactions = new Map();
function transact(j, fn) {
  const run = (jobTransactions.get(j.id) || Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  jobTransactions.set(j.id, tail);
  tail.then(() => { if (jobTransactions.get(j.id) === tail) jobTransactions.delete(j.id); });
  return run;
}
// out: 사람에게 파일을 내주는 받기 (bulk-routes.js sendFile) — 이 파일에 실린 내용을 「나간 내용」 으로 적는다 (아래 loadSent). Archive 를 채우려고 부르는 것 · 한 칸 보기는 적지 않는다
function deliver(j, row, { record = true, out = false } = {}) {
  return transact(j, async () => {
    const denial = deliveryDenial(j);
    if (denial) return denial;
    if (row !== undefined && !j.items.some(it => it.row === row && included(it))) {
      return { status: 404, error: 'row not filled by this job', code: 'not_filled' };
    }
    let bytes = await resultBytes(j);
    if (j.check && bytes && row === undefined) {
      // 이미 나간 행 가운데 이 파일이 채우지 않는 것(나간 뒤 뺀 행 등)은 마지막으로 나간 내용으로 — 올린 원래 내용으로 되돌리지 않는다
      const sent = await loadSent(j);
      if (!sent) return SENT_LOST;
      const rows = j.items.filter((it) => j.resultRows[it.row]), kept = keptOf(j, sent, new Set(rows.map((it) => it.row)));
      if (kept.size) {   // 결과 엑셀(검증된 것)에 그 칸만 더 적는다 — 적힌 것을 다시 읽어 확인
        const wb = await xlsx.load(bytes);
        for (const [r, t] of kept) wb.setCell(j.sheet, r, j.descCol, t);
        bytes = await wb.save();
        const proofs = { ...j.resultRows, ...Object.fromEntries([...kept].map(([r, t]) => [r, { contentDigest: digest(t) }])) };
        if (!(await workbookMatches(j, bytes, proofs))) return { status: 409, error: 'Written PDP cells differ from review', code: 'pdp_export_blocked' };
      }
      if (out && !deliveryDenial(j)) {   // 나간 내용 = 내주는 파일에 실제로 적힌 칸 (resultBytes 가 승인 기록과 맞는지 이미 봤다)
        const sheet = (await xlsx.load(bytes)).sheets.find((x) => x.path === j.sheet);
        const texts = new Map(rows.map((it) => [it.row, sheet && sheet.rows.get(it.row)?.get(Number(j.descCol))]));
        if ([...texts.values()].some((t) => typeof t !== 'string') || !(await saveSent(j, new Map([...sent, ...texts])))) return SENT_FAIL;
      }
    }
    const denied = deliveryDenial(j);
    // 엑셀 전체를 내줄 때: 바뀐 행의 새 칸을 Archive 에 'CLIA' 버전으로 (archive.js) — 기다리지 않고, 실패해도 받기는 그대로
    if (!denied && bytes && row === undefined && record) require('./archive').recordDelivery(j, bytes);
    return denied || (bytes ? { bytes } : { status: j.check ? 409 : 404, error: 'file unavailable or needs preparation again' });
  });
}

// 지금 켜진 공유 링크 (꺼짐 · 만료 제외, 가장 최근 것) — bulk-share.js 가 j.shares 에 해시로 둔다
function shareInfo(j, role) {
  const now = Date.now();
  const s = (j.shares || []).filter(x => !x.revokedAt && x.expiresAt > now && (x.role || '') === (role || '')).pop();
  return s ? { id: s.id, createdAt: s.createdAt, expiresAt: s.expiresAt } : null;
}
const groupCache = new Map();
function groupOf(it) {
  const url = it.bundle ? ((it.bundle[0] || {}).url || '') : it.url || '';
  if (!url) return { dv: '', grp: 'Other' };
  if (!groupCache.has(url)) {
    const c = catalog.classifyUrl(url);
    if (groupCache.size > 5000) groupCache.clear();
    groupCache.set(url, c ? { dv: c.dv, grp: c.grp } : { dv: '', grp: 'Other' });
  }
  // path = LG.com 제품 계층 (2026-12-24, lg-taxonomy.js) — 화면의 분류. dv 는 엑셀 단위(받기 · BU 승인)로, 주소 규칙과 다르면 LG.com 이 맞다
  const c = groupCache.get(url), x = require('./lg-taxonomy').of(url, c.dv, c.grp);
  return { dv: x.dv, grp: x.dv === c.dv ? c.grp : catalog.grpOf({ dv: x.dv, cat: x.path.join(' '), sub: '', url: '' }), path: x.path };
}
function jobView(j) {
  const done = j.status !== 'running' && j.status !== 'queued';
  // 동영상 수(장면 바꾸기 버튼)는 이 기능 전에 끝난 작업 기록에 없어서 다시 열 때 센다
  const withVideos = (it) => (it.status === 'ok' && it.slug && it.videos == null
    ? { ...it, videos: productVideos(readJson(path.join(OUT_DIR(), it.slug, 'mirror.json'))).length } : it);
  const approvals = require('./approvals');
  const pending = done ? approvals.pendingOf(j.items, j.check ? j.channel : undefined) : [];
  const pendingSlugs = new Set(pending.map(x => x.slug).filter(Boolean));
  // 시스템 실패 행 (2026-12-07): 예전 기록(원인 종류 없음)도 지금 규칙(fail-kind.js)으로 — 원문 오류(error)는 화면에 보내지 않는다
  const sysView = (it) => { const k = sysOf(it); if (!k) return it; const { error, ...rest } = it; return { ...rest, sys: k, flags: [{ code: 'sys', sev: 'sys' }] }; };
  // 다시 준비 중(fixing)은 원래 행 객체로 판정한다 — 아래 map 들이 행을 복사하면 reviewWrites(WeakSet) 가 못 알아봐 준비 중인 제품이 늘 「다시 시도」로 보였다
  //   (2026-12-10 운영: Fix 저장 뒤 Back 하면 로딩 표시 없이 옛 그림 · 화면이 기다리지 않아 새로고침해야 새 그림)
  const fixingRows = new Set(j.items.filter(fixingNow).map((x) => x.row));
  let its = (done ? j.items.map((it) => { const flags = currentFlags(j, it); return withVideos(flags === it.flags ? it : { ...it, flags }); }) : j.items)
    .map(sysView)
    .map(it => (it.fixing && !fixingRows.has(it.row) ? { ...it, fixing: undefined, fixErr: it.fixErr || { sys: true, code: 'other' }, ...(it.missing ? { missErr: { at: 0, code: 'restart' } } : {}) } : it))   // Fix 다시 준비가 재시작으로 끊김 → 다시 시도
    .map(it => ((it.ai || []).some(x => cmpOnly(x) && !x.sys)
      ? { ...it, ai: it.ai.map(x => (cmpOnly(x) ? { ...x, sys: true, blocked: false, gaveUp: x.gaveUp || !it.retrying } : x)) } : it))   // 예전 기록의 스펙 '확인 못 함' → 시스템
    .map(it => (j.check && (it.ai || []).some(x => x.k === 'n12' && !x.ok && x.blocked)
      ? { ...it, ai: it.ai.map(x => (x.k === 'n12' ? { ...x, ok: true, blocked: false, cut: true } : x)) } : it))   // 예전 기록의 12장 차단은 정보로만
    .map(it => (specLeftOut(j, it) ? { ...it, check: it.check === 'ok' ? null : it.check, specLeft: true } : it))
    .map(it => ((it.ai || []).some(x => specWarn(x) && x.blocked) ? { ...it, ai: it.ai.map(x => (specWarn(x) ? { ...x, blocked: false } : x)) } : it))
    .map(({ specLeft, ...it }) => {
      if (!j.check || excluded(it) || it.status !== 'ok') return it;
      if (specLeft) return it;
      if (!exportBlocked(it) && isCurrentRow(j, it)) {
        return it.check !== 'ok' || (it.checkedHash === it.hash && it.checkedChannel === j.channel &&
          it.checkedContentDigest === it.contentDigest && (!approvals.gateOn() || !pendingSlugs.has(it.slug))) ? it : { ...it, check: null };
      }
      if (it.unified && it.contentDigest && ((it.ai || []).some(blocking) || it.retrying)) return { ...it, check: null };
      // 작업이 도는 동안: 결과 파일은 끝에 한 번 쓰므로 다 준비된 행도 아직 그 안에 없다 — 그 PDP · AI 결과를 그대로 (2026-12-09 장혁: 빈 칸 · 'AI 확인 필요'로 보였다)
      if (!done && !exportBlocked(it) && !j.resultRows?.[it.row]) return { ...it, check: null };
      return { ...it, check: null, imgs: [], ai: [{ k: 'preview', ok: false, blocked: true }] };
    });
  // Review 목록의 BU · 제품군 (2026-12-08): lg.com 주소로 — 허브 목록 · Check 시작 화면과 같은 분류 (bulk-catalog.js classifyUrl). 묶음은 첫 구성품
  if (j.check) its = its.map(({ fixUndo, ...it }) => ({ ...it, ...groupOf(it) }));   // fixUndo(되돌리기 표)는 Fix 화면(fixView)에만
  const fin = (x) => x.status === 'ok' || x.status === 'failed';
  const reg = regProgress(j);
  // 예전에 그려 둔 PDP 첫 장 (2026-12-01 장혁 피드백 — 제품 사진이 아니라 PDP): 이번 작업이 아직 그리지 않은 행은 그 제품의 예전 PDP 를
  //   그리드 칸에 먼저 (화면이 slices-t 로) — 이번 작업의 PDP(early · imgs)가 나오면 바뀐다. 벌크가 마지막에 그린 것 → 검토 준비 때 그린 것
  if (j.check && !done) its = its.map((it) => (it.status === 'ok' || (it.early || []).length || !it.slug ? it : { ...it, prev: lastPdp(it.slug, j.channel) }));
  // 작업 전체 실패의 원인이 서버 쪽이면 (모든 행이 서버에서 준비 못 함 · 자원 · 재시작) 화면에는 시스템 상태 한 줄만 — 원문은 로그에만
  const fk = j.status === 'failed' && j.error ? failKind(j.error) : null;
  const errorSys = !!fk && ((fk.sys && fk.code !== 'other') || (/no row could be filled/.test(j.error) && j.items.some(sysOf) && j.items.every((x) => x.status === 'ok' || x.empty || sysOf(x))));
  return { id: j.id, v: version(j.id), createdBy: j.createdBy || null, downloadedBy: j.downloadedBy || null, upload: j.upload, status: j.status, error: errorSys ? undefined : j.error, errorSys, channel: j.channel, country: countryOf(j), phase: j.phase,
    total: its.length, done: its.filter(fin).length,
    ok: its.filter((x) => x.status === 'ok').length, failed: its.filter((x) => x.status === 'failed' && !x.sys).length,
    sys: its.filter((x) => x.status === 'failed' && x.sys).length,   // 서버에서 준비하지 못함 (제작 실패 아님)
    replaced: its.filter((x) => x.status === 'ok' && x.prevLen > 0).length,
    crawlTotal: its.filter((x) => x.register || x.force || x.refresh).length, crawlDone: its.filter((x) => (x.register || x.force || x.refresh) && (x.crawled || x.status === 'failed')).length,
    // 신규 등록(크롤) — 같은 주소는 하나 (묶음 구성품 포함) · 진행 중이면 남은 시간 (bulk-eta.js)
    reg: { total: reg.all.size, done: reg.done.size }, eta: done ? null : remaining(j, reg), pct: pctOf(j, done),
    review: its.filter((x) => (x.flags || []).some((f) => f.sev !== 'info' && f.sev !== 'sys')).length,
    notify: j.notify ? { email: !!j.notify.email, sent: !!j.notify.sent } : null,
    skus: j.skus || [], items: its, file: j.status === 'ready' && !deliveryDenial(j) ? `/api/v1/bulk/jobs/${j.id}/file` : null,
    dlLock: j.status === 'ready' ? ((deliveryDenial(j) || {}).code || (deliveryDenial(j) ? 'locked' : null)) : null,   // 받기 잠김 이유 (버튼을 잠긴 모양으로) fileName: j.outName, at: j.at, finishedAt: j.finishedAt,
    // 벌크 Check (?check=1): 라이브 아닌 것 건너뜀 수 · 확인 · 뺀 수
    // 확인 · 뺀 수는 제품 기준 (같은 제품의 여러 행은 하나) — 진행 막대 · 건너뜀 수와 같은 단위
    check: j.check ? { ...j.check, confirmed: units(its).filter((u) => u.every((x) => x.check === 'ok')).length, removed: units(its).filter((u) => u.every((x) => x.check === 'removed')).length,
      changes: units(its).filter((u) => u.every((x) => x.check === 'changes')).length, changesGate: changesGate(),
      finalCheck: j.finalCheck ? { by: j.finalCheck.by, at: j.finalCheck.at } : null,
      buChecks: Object.fromEntries(Object.entries(j.buChecks || {}).map(([k, v]) => [k, { by: v.by, org: v.org || '', at: v.at, n: v.n }])),
      dl: buState(j) } : null,   // 받기 메뉴: BU 마다 남은 수 · 체크리스트 (BU 별 받기, 2026-12-10)   // BU 별 체크리스트 (2026-12-10)   // Review complete 체크리스트 (2026-12-08)
    // 공유 링크 (bulk-share.js): 켜져 있으면 만료 시각만 — 토큰은 서버에 해시로만 있다
    share: shareInfo(j), fixShare: shareInfo(j, 'fix'),   // 수정용 링크 (Fix = Build, role 'fix') — 따로 하나
    // 검토·승인 (approvals.js): 승인 안 된 제품 수. gate 가 켜져 있으면 엑셀 받기가 잠긴다
    approval: done ? { gate: !j.check || approvals.gateOn(), pending: pending.length, models: pending.slice(0, 20).map(x => x.model || x.slug) } : null };
}

// 신규 등록(크롤)할 주소 · 끝난 주소 (실패 · 중단도 끝난 것으로)
// 어드민 시스템 현황 (system-status.js): 어느 작업의 크롤인지 · 기다리는 순서 · 크롤이 남은 작업
const upNameOf = (j) => String(j.outName || '').replace(/-clia-[a-z]+\.xlsx$/i, '.xlsx');
const fromOf = (j) => ({ kind: 'bulk', id: j.id, name: upNameOf(j) });
function crawlView() {
  const waiting = crawlSlot.waiting().filter((x) => x.from || (x.j && x.j.status !== 'cancelled')).map((x) => ({ url: x.url, from: x.from || fromOf(x.j) }));
  const list = [];
  for (const j of jobs.values()) {
    if (j.status !== 'running') continue;
    const { all, done } = regProgress(j);
    if (!all.size || all.size === done.size) continue;
    const bad = new Set((j.items || []).filter((x) => x.status === 'failed' && !x.crawled && done.has(x.url)).map((x) => x.url));
    list.push({ ...fromOf(j), site: String(countryOf(j) || '').toUpperCase(), startedAt: j.at || 0, total: all.size, done: done.size - bad.size, failed: bad.size });
  }
  return { waiting, jobs: list };
}
function regProgress(j) {
  const all = new Set(), done = new Set();
  const over = (it) => it.status === 'failed' || it.status === 'cancelled';
  for (const it of j.items || []) {
    if (it.bundle) {
      for (const x of it.bundle) if (x.register || it.force || x.refresh) { all.add(x.url); if (x.crawled || it.crawled || over(it)) done.add(x.url); }
    } else if (it.register || it.force || it.refresh) { all.add(it.url); if (it.crawled || over(it)) done.add(it.url); }
  }
  return { all, done };
}
// 남은 시간: 크롤이 5개 이상 끝났으면 이 작업에서 잰 크롤 하나의 벽시계, 아니면 운영 최근 기록
// 제품 · 채널마다 벌크가 마지막에 그린 PDP 첫 장 (로컬 + 버킷 bulk/pdp-last.json — 재배포 뒤에도). 화면이 다음 작업에서 먼저 보여 준다
const PDP_LAST = process.env.BULK_PDP_LAST || path.join(DIR, 'pdp-last.json');   // (시험은 임시 파일로)
let pdpLast = null, pdpDirty = false;
function pdpIndex() {
  if (pdpLast) return pdpLast;
  pdpLast = new Map(Object.entries(readJson(PDP_LAST) || {}));
  store.getBuffer('bulk/pdp-last.json').then((b) => {
    if (!b) return;
    try { for (const [k, v] of Object.entries(JSON.parse(b.toString('utf8')))) if (!pdpLast.has(k)) pdpLast.set(k, v); } catch (_) {}
  }).catch(() => {});
  return pdpLast;
}
function rememberPdp(slug, channel, urls) {
  const first = String((urls || [])[0] || '').replace(/^https?:\/\/[^/]+/, '');
  if (!slug || !/^\/media\/slices\/[0-9a-f]{20}\//.test(first)) return;
  pdpIndex().set(`${slug}|${channel}`, first);
  if (pdpDirty) return;
  pdpDirty = true;
  setTimeout(() => {
    pdpDirty = false;
    const buf = Buffer.from(JSON.stringify(Object.fromEntries(pdpIndex())));
    try { fs.mkdirSync(path.dirname(PDP_LAST), { recursive: true }); fs.writeFileSync(PDP_LAST, buf); } catch (_) {}
    store.putBuffer('bulk/pdp-last.json', buf, 'application/json').catch(() => {});
  }, 20 * 1000).unref?.();
}
function lastPdp(slug, channel) {
  return pdpIndex().get(`${slug}|${channel}`) || (() => { try { return require('./review').firstSlice(slug, channel); } catch (_) { return ''; } })() || '';
}
// CLIA 행이 다 끝난 시각 (예상 시간 기록용, bulk-eta 'own') — 진행 중 작업에서만
function noteOwnDone(j) {
  if (j.ownDoneAt || j.status !== 'running' || !Array.isArray(j.items)) return;
  const own = j.items.filter((x) => !isReg(x));
  if (own.length && own.every(fin)) Object.assign(j, { ownDoneAt: Date.now(), ownN: own.length });
}
// 행 나누기: own = CLIA 에 있던 행(크롤 없음) · reg = 신규 등록(크롤)이 있는 행
const isReg = (x) => !!(x.register || x.force || x.refresh || (x.bundle || []).some((y) => y.register || y.refresh));
const fin = (x) => ['ok', 'failed', 'cancelled'].includes(x.status);
// 남은 시간 (2026-12-01): CLIA 행이 5개 이상 끝나면 이 작업의 실제 속도(지난 시간 ÷ 끝난 CLIA 행)로 — 기록 · 기본값은 그 전까지만
//   (운영 SG 94행: 기본값 행당 1초로 '약 80초'를 7분 넘게 보여 줌 — 실제는 행당 20초 넘게)
function remaining(j, reg) {
  const left = reg.all.size - reg.done.size;
  const items = j.items || [];
  const rows = items.filter((x) => !fin(x)).length;
  if (!rows && !left) return null;
  const doneHere = reg.done.size - (j.crawlBase || 0);
  const crawlSec = left && doneHere >= 5 && j.crawlAt ? (Date.now() - j.crawlAt) / 1000 / doneHere : null;
  const own = items.filter((x) => !isReg(x)), ownDone = own.filter(fin).length;
  const since = j.resumedAt || j.at || Date.now(), ownHere = ownDone - (j.resumedAt ? j.ownBase || 0 : 0);   // 이어 하는 작업은 이어 한 뒤부터
  const rowSec = ownHere >= 5 ? Math.max(0.05, (Date.now() - since) / 1000 / ownHere) : null;
  const e = require('./bulk-eta').estimate({ crawls: left, rows, conc: CRAWL_CONC, crawlSec, rowSec });
  return { low: e.low, mid: e.mid, high: e.high, sure: !!crawlSec || !!rowSec || (left ? e.basis.crawl.source : e.basis.row.source) !== 'seed' };
}

// 준비(내보내기 뒤) 진행 %: 끝난 행 ÷ 전체 행 (bulk-eta.prepPct) — 뒤로 가지 않는다 (매칭 % 와는 따로)
function pctOf(j, done) {
  if (done) return 100;
  const items = j.items || [];
  const p = require('./bulk-eta').prepPct(items.filter(fin).length, items.length);
  j.pctRows = Math.max(j.pctRows || 0, p);   // (예전 pctMax 는 시간 기준이라 이어 하는 작업에 남아 있어도 쓰지 않는다)
  return +j.pctRows.toFixed(1);
}

// ── 내용 만들기 (같은 서버의 기존 API) ──
async function post(p, body, timeoutMs) {
  const r = await fetch(LOCAL() + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...require('./auth/guard').internalHeaders() }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });   // 서버 자기 호출 = system (auth/guard.js)
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || j.detail || `HTTP ${r.status} ${p}`);
  return j;
}
// 준비한 뒤에 기능 섹션이 숨겨진 제품 (lg-visibility.js — lg.com 캡처가 늦게 끝남): Review 가 보여 준 PDP 에는 기능 섹션이 있는데 Fix · 다시 준비는
//   스펙만 그려, 고쳐 달라는 곳이 Fix 에 없고 저장하면 기능 섹션이 통째로 빠졌다 (2026-12-29 태국 Shopee 6개). 그 행이 지금 쓰는 그림의 문서(doc.json)에
//   숨긴 섹션이 그려져 있으면 다시 그릴 때도 넣는다. 처음 준비 · 스펙만 그린 행은 숨긴 그대로
const SLICE_DIR = path.join(__dirname, 'media-cache', 'slices');
//   지금 숨겨져 있지 않아도 판단한다 — 다시 크롤하면 풀렸다가 뒤에서 도는 캡처가 다시 숨긴다 (그 사이에 그리면 기능 섹션이 빠진다).
//   버킷을 잠깐 못 읽은 것이면(문서가 없는 것과 다르다) 멈추고 다시 시도하게 한다 (고친 내용은 화면에 그대로)
async function drawnDoc(it) {
  if (!/^[0-9a-f]{20}$/.test(it.hash || '')) return null;
  let doc = readJson(path.join(SLICE_DIR, it.hash, 'doc.json'));
  if (!doc) { const b = await store.getBuffer(`media-slices/${it.hash}/doc.json`, true); try { doc = b && JSON.parse(b.toString('utf8')); } catch (_) {} }
  return (doc && typeof doc.html === 'string' && doc.html) || null;
}
async function rowHasHidden(it) {
  if (!it || it.bundle || !it.slug || !it.hash) return false;
  await store.ensureProduct(it.slug, 3 * 60 * 1000);
  const m = readJson(path.join(OUT_DIR(), it.slug, 'mirror.json'));
  if (!m || !(m._lg_hidden || (m.sections || []).some((s) => String(s.component_id || '').startsWith('AEM:')))) return false;
  const html = await drawnDoc(it);
  if (!html) return true;   // 그렸던 문서가 없다 (예전에 만든 행) — 막지 않고 넣는다: 더 보이는 것은 Fix 에서 지울 수 있지만 말없이 빠진 것은 모른다. 아직 숨기지 않은 자료도 그리는 사이 숨겨질 수 있어 같게
  return require('./lg-visibility').drawnIn(m, html);
}
// Review 가 보여 준 PDP 의 글 줄 가운데 지금 그리면 없는 것이 있는가 — 자동 정리(반복 제목 · '$ ' 등, pdp_clean.py)가 고친 제품. Fix 에서 고칠 것 없이 Save 로 받는다.
//   없어진 줄이 모두 반복이거나 '$' 찌꺼기일 때만 — lg.com 글 자체가 바뀐 것은 정리가 아니다
const linesOf = (html) => { const m = new Map(); for (const l of String(html || '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<\/(?:p|h\d|td|th|li|div)>|<br[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').split('\n')) { const t = l.replace(/\s+/g, ' ').trim(); if (t) m.set(t, (m.get(t) || 0) + 1); } return m; };
const cleanedUp = (was, now) => { const a = linesOf(was), b = linesOf(now); return a.size > 0 && b.size > 0 && (() => { const gone = [...a].filter(([t, n]) => (b.get(t) || 0) < n); return gone.length > 0 && gone.every(([t]) => b.has(t) || /^\$ +\S|\$X{2,}|^\$[0-9a-f]{3,4}$/.test(t) || t === 'ซื้อโดยตรง'); })(); };
// 행의 PDP HTML (슬라이스를 그리는 그것) — 빌더 편집본이 있으면 그것, 없으면 크롤 데이터로. doc.json 채우기(slice-doc-backfill.js)도 같은 것을 쓴다
async function pdpHtml(channel, url, opt = {}) {
  const listing = channel !== 'shopee' && !opt.check;
  const slug = require('./crawler-routes').slugify(url);
  const ed = require('./edits').getEdit(slug, channel);
  const g = ed ? { html: ed.html } : await post('/api/ebay-generate', { url, medium: 'shopee_lazada', listing, bg: opt.bg ?? 1, ...(opt.check ? { reviewMap: true } : {}), ...(opt.withHidden ? { withHidden: true } : {}) }, 5 * 60 * 1000);
  if (!g.html) throw new Error('generate returned no HTML');
  return { slug, ed, g };
}
// Check 의 리뷰 필터가 남길 갤러리 사진 (slice-html reviewGallery)
function reviewGallery(slug) {
  const mirror = slug && readJson(path.join(OUT_DIR(), slug, 'mirror.json'));
  return ((mirror && mirror._gallery) || []).flatMap(g => [g.pc_url, g.mobile_url, g.unified_url]).filter(Boolean).map(imgKey);
}
async function contentFor(channel, url, opt = {}) {   // opt.fresh: 슬라이스를 새로 그림(캐시 무시 — 자동 다시 하기)
  // PDP 요약(태국어)은 태국 제품만 — 싱가포르 등은 요약 없이 이미지만 (2026-11-23). Shopee 도 (2026-11-24, 글로 이미지 주소 위에)
  await store.ensureProduct(require('./crawler-routes').slugify(url), 3 * 60 * 1000);   // 재배포 직후: 작업은 열려도 이 제품의 큰 파일은 아직일 수 있다 (2026-12-24)
  const t0 = Date.now(), T = {};   // 단계별 시간 (2026-12-15) — [bulk-timing] 한 줄. 결과에는 영향 없음
  const mine = typeof opt.desc === 'string' && opt.desc ? { text: opt.desc, html: require('./bulk-desc').toHtml(opt.desc) } : null;   // 사람이 Fix 에서 고친 설명 글 (2026-12-28) — 요약 대신
  const summaryP = mine ? Promise.resolve(mine) : /lg\.com\/th\//i.test(url) ? post('/api/v1/pdp-summary', { url, bg: opt.bg ?? 1 }, 7 * 60 * 1000).catch((e) => ({ error: e.message })).finally(() => { T.summary = Date.now() - t0; }) : null;
  // 빌더에서 저장한 편집본이 있으면 그것으로 (edits.js) — 없으면 크롤 데이터로 새로 만든다
  const { slug, ed, g } = await pdpHtml(channel, url, opt);
  T.build = Date.now() - t0;
  const pre = prefetchImages(g.html);   // 슬라이스 차례를 기다리는 동안 이미지를 사본으로 미리 받아 둔다 — 그리기 직전에 끝나기를 기다린다
  pre.done.then(() => { T.images = Date.now() - t0; });
  const sliceOpts = { medium: 'shopee_lazada', ...(opt.fresh ? { rev: 'r' + Date.now().toString(36) } : {}), ...(opt.bg ? { bg: opt.bg } : {}) };
  let sl = await sliceContent(g.html, sliceOpts, opt.check, slug, { prio: opt.prio, onEarly: opt.onEarly, ready: pre.done });
  T.slice = Date.now() - t0;
  await sortBroken(sl);
  if (channel === 'shopee') sl = await keepOut(sl, opt.out);
  T.sort = Date.now() - t0;
  if (opt.onSlices) { try { opt.onSlices(sl.urls || []); } catch (_) {} }   // PDP 장이 나오면 바로 (요약 · 확인을 기다리지 않고 — 화면이 그리드 칸 그림을 미리 받게)
  const sm = await summaryP;
  console.log(`[bulk-timing] ${slug}${opt.fresh ? ' (again)' : ''}: build ${T.build} · images ${pre.size}장 ${T.images ?? '-'} · slice ${T.slice} · sort ${T.sort} · summary ${T.summary ?? '-'} · total ${Date.now() - t0} ms (start 기준 누적) · broken ${Array.isArray(sl && sl.broken) ? sl.broken.length : 0}`);
  if (channel === 'shopee' && typeof opt.base === 'string') return shopeeKeep(opt.base, sl, { edited: !!ed, editedBy: edBy(ed), audit: auditOf(g.audit) }, opt.check);
  const summary = sm && sm.text ? sm.text : '';   // 엑셀에 들어가는 요약글 — aiChecks 가 lg.com 과 대조
  if (channel === 'shopee') {
    // Shopee 설명은 HTML 을 받지 않는다 → Promotion(상품 설명 정보) · 요약(태국)은 태그 없는 글로 위, 그 아래 이미지 주소 (한 줄에 하나, 앞 12장),
    // 맨 아래 상품 설명 정보의 나머지 (2026-11-25 — 태국은 Product details 가 요약 자리)
    const LR = require('./listing-routes');
    const parts = opt.check ? {} : LR.shopeeParts(await LR.currentFor(url).catch(() => null), url);
    const head = (parts.top ? parts.top + '\n\n' : '') + (sm && sm.text ? sm.text.trim() + '\n\n' : '');
    const tail = parts.bottom ? '\n\n' + parts.bottom : '';
    const urls = (sl.urls || []).slice(0, SHOPEE_MAX_IMAGES);
    while (urls.length > 1 && (head + urls.join('\n') + tail).length > SHOPEE_DESC_MAX) urls.pop();
    if (!urls.length) throw new Error('no images');
    const text = head + urls.join('\n') + tail;
    return { text, images: urls.length, allImages: sl.count, summary, summaryErr: sm && sm.error ? sm.error.slice(0, 200) : '', edited: !!ed, editedBy: edBy(ed),
             tooLong: text.length > SHOPEE_DESC_MAX ? text.length : 0, urls, hash: sl.hash, audit: auditOf(g.audit), ...sliceEvidence(sl, opt.check) };
  }
  if (channel === 'tiktok') {   // 요약 <p> + PDP <img src> + 그 행 기존 설명의 인증 라벨 (opt.keep) — 30장 · 10,000자
    const d = require('./bulk-tiktok').description({ summary: sm && sm.text ? sm.text : '', urls: sl.urls || [], keep: opt.keep || [] });
    if (!d.used) throw new Error('no images');
    return { text: d.text, images: d.used, allImages: sl.count, summary, summaryErr: sm && sm.error ? sm.error.slice(0, 200) : '', edited: !!ed, editedBy: edBy(ed),
             tooLong: d.tooLong, cut: d.cut, keep: d.keep, urls: (sl.urls || []).slice(0, d.used), hash: sl.hash, audit: auditOf(g.audit), ...sliceEvidence(sl, opt.check) };
  }
  return { text: (sm && sm.html ? sm.html + '\n' : '') + sl.html, images: sl.count, allImages: sl.count, summary, summaryErr: sm && sm.error ? sm.error.slice(0, 200) : '', edited: !!ed, editedBy: edBy(ed),
           urls: sl.urls || [], hash: sl.hash, audit: auditOf(g.audit), ...sliceEvidence(sl, opt.check) };
}

// Shopee SG (2026-12-15 장혁님): 그 행의 원래 설명 글은 그대로 두고 이미지 주소만 CLIA 것으로 (bulk-shopee.js — 글은 자르지 않는다)
/** Fix 에서 고친 설명 글 (평문) — 없으면 undefined */
const descOf = (it) => (it.descEdit && it.descEdit.text) || undefined;
function shopeeKeep(base, sl, more, check) {
  const d = require('./bulk-shopee').compose(base, sl.urls || []);
  if (!d.used) throw new Error('no images');
  return { text: d.text, images: d.used, allImages: sl.count, summaryErr: '', ...more, keepText: true, chars: d.chars,
           tooLong: d.tooLong, longMax: require('./bulk-shopee').TEXT_MAX, cut: d.cut, urls: (sl.urls || []).slice(0, d.used), hash: sl.hash, ...sliceEvidence(sl, check) };
}
// 원래 글을 두는 작업인지 — Shopee 싱가포르만 (TH 등은 예전대로)
const keepsText = (j) => j.channel === 'shopee' && countryOf(j) === 'sg';
// 그 행의 원래 설명 칸 (올린 source.xlsx — As is description 과 같은 것). 원래 글을 두지 않는 작업은 undefined.
//   원래 파일을 못 읽으면 만들지 않는다 (글이 통째로 지워진 칸이 나가지 않게)
//   SG sections (2026-12-21, sg-text.js — off until SG_TEXT_SECTIONS=1): CLIA rewrites the fixed sections (delivery · After Care · return T&C ·
//   disclaimer) from the templates, people's sections stay as they are. Text a person saved in Review (Edit text) wins over both.
/** Shopee SG 글 초안(sg-draft.js)이 읽는 크롤 원문이 다 있는가 — 재배포 직후엔 앞당겨 받는다. false 면 503 warming_up (2026-12-24). 묶음 작업도 */
function draftsReady(j, ms, its) {
  const list = its || (j.isGroup ? j.list : [j]).filter(keepsText).flatMap((k) => k.items || []);
  return require('./sg-draft').pagesReady(list.filter((it) => !it.bundle && it.slug), ms);
}
async function baseOf(j, it) {
  if (!keepsText(j)) return undefined;
  if (!(await draftsReady(j, 3 * 60 * 1000, [it]))) throw Object.assign(new Error('product pages are still loading'), { stage: 'content' });
  if (it.textEdit && typeof it.textEdit.words === 'string') return it.textEdit.words;
  const r = await asisOf(j, it.row);
  if (r.error) throw Object.assign(new Error('original description unavailable: ' + r.error), { stage: 'content' });
  return sgBase(it, r.text).text;
}
/** uploaded cell → { text (what the cell becomes, image URL lines still in when sections are off), draft }.
 *   A cell with no product text gets a first draft from the crawl (2026-12-22, sg-draft.js: TV · fridge · monitor, not bundles). */
function sgBase(it, orig) {
  const sg = require('./sg-text'), D = require('./sg-draft');
  let dr = null;
  if (!it.bundle && it.slug) { try { dr = D.forListing(orig, it.url, path.join(OUT_DIR(), it.slug)); } catch (e) { console.warn('[bulk] sg draft', it.slug, e.message); } }
  const words = dr ? D.insert(orig, dr) : orig;
  if (!sg.on()) return { text: words, draft: dr, marks: [], info: null };
  const b = sg.build(words, { ...sgCtx(it), ...(dr ? { delivery: true } : {}) });
  return { text: b.text, draft: dr, marks: b.marks, info: b.info };
}
/** Review notes for one listing's current text: { need: [...], diff: [...] } — undefined when there is nothing to say */
function sgNotes(it, dr, text, all) {
  if (it.bundle || !it.slug) return undefined;
  const D = require('./sg-draft'), f = D.facts(path.join(OUT_DIR(), it.slug));
  const need = dr ? D.needIn(text, dr.need, require('./sg-text').on()) : [], diff = f ? D.diff(text, f.specs) : [];
  // a person looked at it in Write PDP info and kept it (textDone) → not shown again; another lg.com value or another line is a new note
  const seen = new Set(all ? [] : it.textOk || []), left = { need: need.filter((k) => !seen.has(noteKey(k))), diff: diff.filter((x) => !seen.has(noteKey(x))) };
  return left.need.length || left.diff.length ? left : undefined;
}
const noteKey = (x) => require('./sg-draft').noteKey(x);
/** the listing's words now: saved in Review, or CLIA's text → { words, draft } · { error } */
async function sgWords(j, it) {
  const cl = await sgTextOf(j, it.row).catch((e) => ({ error: e.message })), ed = it.textEdit && typeof it.textEdit.words === 'string';
  if (cl.error && !ed) return { error: cl.error };
  return { words: ed ? it.textEdit.words : cl.clia, draft: cl.dr || null };
}
// Write PDP info 「Next」 (2026-12-22): save the words when they changed (approval must be given again), then remember that a person has seen what is
//   left to check. Words that did not change keep the approval.
async function textDone(j, row, text, by, org) {
  if (!keepsText(j) || !j.check) return { status: 404, error: 'not a Shopee SG review job' };
  const u = units(j.items || []).find((v) => v.some((x) => x.row === row)), it = u && u[0];
  if (!it || it.status !== 'ok') return { status: 404, error: 'row not found' };
  const now = await sgWords(j, it); if (now.error) return { status: 503, error: now.error };
  const tidy = (s) => String(s).replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  let r = { ok: true };
  if (tidy(text) !== tidy(now.words)) { r = await textSave(j, it.row, text, by, org); if (r.error) return r; }
  await transact(j, async () => {
    const n = sgNotes(it, now.draft, tidy(text), true), was = u.map((x) => x.textOk);
    for (const x of u) if (n) x.textOk = [...n.need, ...n.diff].map(noteKey); else delete x.textOk;
    try { await persist(j, true); } catch (e) { u.forEach((x, i) => { if (was[i]) x.textOk = was[i]; else delete x.textOk; }); throw e; }
  });
  return { ...r, changed: tidy(text) !== tidy(now.words) };
}
const sgCtx = (it) => ({ name: it.title || '', model: it.model || '', url: it.url || '', parts: (it.bundle || []).map((x) => ({ model: x.model || '', url: x.url || '' })) });
// Review 「Edit text」 기준 글 (2026-12-21): CLIA 가 만들 글(이미지 주소 빼고) — Reset to CLIA text · 초록 표시
async function sgTextOf(j, row) {
  const it = (j.items || []).find((x) => x.row === row);
  if (!keepsText(j) || !it) return { status: 404, error: 'row not found' };
  const r = await asisOf(j, row);
  if (r.error) return { status: r.status || 503, error: r.error, code: r.code };
  const sg = require('./sg-text');
  const b = sgBase(it, r.text), clia = sg.on() ? b.text : require('./bulk-shopee').split(b.text).text.replace(/\n+$/, '');
  const marks = b.draft ? [...b.marks, ...require('./sg-draft').marksIn(clia, b.draft)].sort((x, y) => x[0] - y[0]) : b.marks;
  return { row, clia, marks, info: b.info, on: sg.on(), ...(b.draft ? { draft: true } : {}), dr: b.draft };
}
// Review 「Edit text」 저장 (2026-12-21): 그 제품의 글만 바꾼다 — 이미지 주소 줄은 그대로(사람이 쓴 주소 줄은 버린다), 승인은 다시 받아야 한다.
//   다시 보는 것은 글자 수 한도(5,000 · 엑셀 칸) 하나 — 이미지 검사 결과는 그대로. 다시 준비해도 저장한 글이 남는다 (baseOf)
function textSave(j, row, words, by, org) {
  return transact(j, async () => {
    const [r] = await saveWords(j, [{ row, words }], by, org);
    return r;
  });
}
const SLICE_LINE = /^https?:\/\/\S+\/media\/slices\/\S+$/;   // CLIA 이미지 주소 줄 — Shopee 주소만 보면 글을 저장할 때 이미지가 다 빠진다 (2026-12-24)
// Many products in one write (2026-12-22): the result workbook is written once, not once per product. Inside a transaction. → one result per item,
//   in order: { ok, chars, tooLong, edited } or { status, error, code } — an item that cannot be saved does not stop the others
async function saveWords(j, list, by, org) {
  const no = !keepsText(j) || !j.check ? { status: 404, error: 'not a Shopee SG review job' } : j.status !== 'ready' ? { status: 409, error: 'job is not ready' } : null;
  if (no) return list.map(() => no);
  const texts = await loadTexts(j), all = units(j.items || []), updates = [], logs = [], out = [];
  const one = async ({ row, words }) => {
    const u = all.find((v) => v.some((x) => x.row === row)), it = u && u[0];
    if (!it || it.status !== 'ok') return { status: 404, error: 'row not found' };
    if (u.some((x) => reviewWrites.has(x) || x.status === 'working' || x.retrying || x.fixing)) return { status: 409, error: 'already preparing', code: 'busy' };
    const S = require('./bulk-shopee');
    const w = String(words == null ? '' : words).replace(/\r\n?/g, '\n').split('\n').filter((l) => !S.isImgLine(l) && !SLICE_LINE.test(l.trim())).join('\n').replace(/\s+$/, '');
    if (!w.trim()) return { status: 400, error: 'text is empty', code: 'empty' };
    const cur = texts.get(it.row);
    if (typeof cur !== 'string') return { status: 404, error: 'row not ready' };
    const urls = cur.split('\n').map((l) => l.trim()).filter((l) => S.isImgLine(l) || SLICE_LINE.test(l));
    const d = S.compose(w, urls);
    if (d.text.length > CELL_MAX) return { status: 400, error: `too long for one Excel cell (${d.text.length} chars)`, code: 'cell' };
    const cl = await sgTextOf(j, it.row).catch(() => null);
    const edit = cl && !cl.error && cl.clia === w ? null : { words: w, by: String(by || '').slice(0, 120), org: String(org || '').slice(0, 60), at: Date.now() };   // CLIA 글과 같으면 편집 아님
    const c = { text: d.text, images: it.images, allImages: it.allImages, urls: it.imgs || [], hash: it.hash, audit: it.audit, tooLong: d.tooLong, longMax: S.TEXT_MAX };
    updates.push(...u.map((x) => ({ it: x, text: d.text, apply: (staged) => {
      const out = staged.check === 'removed';
      clearConfirmation(staged);
      if (out) staged.check = 'removed';
      if (edit) staged.textEdit = edit; else delete staged.textEdit;
      Object.assign(staged, { chars: d.text.length, contentDigest: digest(d.text) });
      staged.flags = flagsFor(j, staged, c);
    } })));
    logs.push({ job: j.id, rows: u.map((x) => x.row), slug: it.slug || '', model: it.model || it.title || '', channel: j.channel, action: 'edit', by: edit ? edit.by : String(by || ''), org, via: 'review' });
    return { ok: true, chars: d.chars, tooLong: d.tooLong, edited: !!edit };
  };
  for (const x of list) out.push(await one(x).catch((e) => ({ status: 500, error: e.message })));
  if (updates.length) {
    await commitRows(j, updates);
    require('./review-log').append(logs).catch((e) => console.warn('[bulk] review log', j.id, e.message));
  }
  return out;
}
/** many products, each with its own words (undo of an Apply) → { ok, changed, skipped } */
function textsSave(j, list, by, org) {
  const want = (Array.isArray(list) ? list : []).filter((x) => x && Number.isInteger(x.row) && typeof x.text === 'string' && x.text.length <= 40000);
  if (!want.length || want.length > 2000 || new Set(want.map((x) => x.row)).size !== want.length) return Promise.resolve({ status: 400, error: 'items required', code: 'rows' });
  return transact(j, async () => {
    const r = await saveWords(j, want.map((x) => ({ row: x.row, words: x.text })), by, org);
    return { ok: true, changed: r.filter((x) => x.ok).length, skipped: want.map((x, i) => ({ row: x.row, reason: r[i].error })).filter((x) => x.reason) };
  });
}
// Review 「Edit SG text」 (2026-12-21): one people's section (Pre-order · Promotion · Redemption · Note) set to the same text on many products.
//   Each product starts from its own current words (a saved edit, or CLIA's text) and is saved like Edit text (textSave): image URLs kept,
//   approval cleared. Products that cannot be saved now are skipped with the reason — the rest still go.
async function sectionSave(j, rows, key, body, by, org, add) {   // add: put it under what is there (2026-12-22) — else it replaces the section
  const sg = require('./sg-text');
  if (!sg.SECTION_KEYS.includes(key)) return { status: 400, error: 'unknown section', code: 'section' };
  if (!keepsText(j) || !j.check) return { status: 404, error: 'not a Shopee SG review job' };
  const want = [...new Set((rows || []).map((r) => parseInt(r, 10)).filter((r) => r > 0))];
  if (!want.length || want.length > 2000) return { status: 400, error: 'rows required', code: 'rows' };
  return transact(j, async () => {
    const skipped = [], seen = new Set(), put = [];
    let same = 0;
    for (const row of want) {
      const u = units(j.items || []).find((v) => v.some((x) => x.row === row)), it = u && u[0];
      if (!it) { skipped.push({ row, reason: 'row not found' }); continue; }
      if (seen.has(it.row)) continue; seen.add(it.row);
      const { words, error } = await sgWords(j, it); if (error) { skipped.push({ row: it.row, reason: error }); continue; }
      const tidy = (x) => String(x).replace(/\r\n?/g, '\n').replace(/\s+$/, '');   // textSave stores it this way
      const next = tidy(add ? sg.addToSection(words, key, body) : sg.setSection(words, key, body));
      if (next === tidy(words)) { same++; continue; }
      put.push({ row: it.row, words: next });
    }
    const res = await saveWords(j, put, by, org);
    put.forEach((x, i) => { if (res[i].error) skipped.push({ row: x.row, reason: res[i].error }); });
    return { ok: true, changed: res.filter((x) => x.ok).length, same, tooLong: res.filter((x) => x.tooLong).length, skipped };
  });
}
// Write PDP info (2026-12-21): every product's people's sections (Pre-order · Promotion · Redemption · Note), read from its saved
//   words or CLIA's text — the Write PDP info screen lists them by category. Removed products and products not ready are left out.
async function sgSections(j) {
  const sg = require('./sg-text');
  if (!keepsText(j) || !j.check) return { status: 404, error: 'not a Shopee SG review job' };
  const out = [];
  for (const u of units(j.items || [])) {
    const it = u[0];
    if (it.status !== 'ok' || it.check === 'removed') continue;
    const { words, draft, error } = await sgWords(j, it); if (error) { out.push({ row: it.row, model: it.model || it.title || '', grp: it.grp || '', error }); continue; }
    const sections = {}; for (const k of sg.SECTION_KEYS) sections[k] = sg.getSection(words, k);
    out.push({ row: it.row, model: it.model || it.title || '', grp: it.grp || '', sections,
      // for the text on the right: the words, the fixed sections folded, lines CLIA drafted (green), what to check
      text: words, fixed: sg.fixedRanges(words), marks: draft ? require('./sg-draft').marksIn(words, draft) : [], notes: sgNotes(it, draft, words) || null, miss: (sgNotes(it, draft, words, true) || { need: [] }).need });
  }
  return { ok: true, auto: sg.on(), ret: sg.returnTexts(), products: out };
}
// 슬라이스 차례를 기다리는 동안 그 PDP 의 lg.com 이미지를 사본(image-cache.js)으로 미리 받는다 (2026-12-01).
//   운영 SG Check(94행, 처음 그리는 제품들): 슬라이스가 그릴 때 이미지를 하나씩 받느라 한 장 그리기가 20초 넘게 걸렸다.
//   이미 받은 · 받는 중인 이미지는 사본이 한 번만 받는다. 실패는 무시 (그릴 때 다시 묻고, lg.com 이 막는 동안은 바로 빈칸)
//   2026-12-07: 그리기 직전에 받기가 끝나기를 기다린다(done, 최대 PREFETCH_WAIT) — 기다리지 않고 그리면 그 순간 못 받은 이미지가 빈칸으로 잘려
//   제작자에게 '빠진 이미지'로 갔다 (staging TikTok TH 22개 중 21개, 크롤은 정상). 못 받은 것은 그린 뒤 sortBroken 이 가린다
const PREFETCH_WAIT = 120 * 1000;
function prefetchImages(html) {
  const ic = require('./image-cache');
  const urls = ic.lgSrcs(html);
  // 막힘(COOL) 동안 바로 끝나지 않게 — 풀릴 때까지 기다렸다 다시 (H3, image-cache settle)
  const done = Promise.race([ic.settle(urls, PREFETCH_WAIT), nap(PREFETCH_WAIT)]).then(() => {});
  return { size: urls.length, done };
}
// 그리기에서 빠진 lg.com 이미지를 나눈다 (2026-12-07, 장혁 결정 — 서버가 못 받은 것은 제작자 문제가 아니다): image-cache sortBroken
//   lgGone  lg.com 이 404 · 410 — lg.com 에도 없다 (문제 아님, 예전 settleImg 와 같음)
//   sys     서버 쪽: 사본이 지금은 있음('got' → 다시 그리면 채워짐) 또는 받기 실패('fail' — 막힘 · 시간 초과). 벌크가 뒤에서 다시 받고 다시 그린다
//   그 밖(lg.com 이 아닌 주소)은 예전처럼 빠진 이미지. 슬라이스 서버(/api/v1/slice-html)도 같은 표시를 달아 보낸다 — 여기서는 지금 상태로 다시 본다
async function sortBroken(sl) {
  if (Array.isArray(sl && sl.broken)) await require('./image-cache').sortBroken(sl.broken, SORT_WAIT);
  return sl;
}
const SORT_WAIT = 30 * 1000;
const nap = (ms) => new Promise((r) => setTimeout(r, ms).unref());   // 경주(race)용 — 끝난 뒤 남아도 프로세스를 붙잡지 않는다
// 시스템 실패 (2026-12-07, 장혁 원칙 — fail-kind.js): 서버 · 자원 · 순서 · 외부 때문에 실패한 행은 제작자 실패가 아니다.
//   사람에게 묻지 않고 그 자리에서 잠시 뒤 다시 (자원이 잠잠해질 때까지 기다렸다 — proc-slot.js waitQuiet). 그동안 화면은 '준비 중'.
//   간격 SYS_GAP (흔들기 ±25%) — 합쳐 약 10분 + 잠잠해질 때까지. 끝내 안 되면 행은 시스템 상태(it.sys = 원인 종류)로 끝난다:
//   'AI 확인 필요' · 실패 수 · 승인 · 수정 요청에 들어가지 않고, 원문 오류는 작업 기록(it.error) · 서버 로그에만
const SYS_GAP = [15, 60, 180, 360].map((x) => x * 1000);
const { failKind } = require('./fail-kind');
const sysOf = (it) => (it.status !== 'failed' || it.empty ? '' : it.sys || (failKind(it.error).sys ? failKind(it.error).code : ''));   // 예전 작업 기록도 지금 규칙으로

// Check sends only the PDP render to XLSX and reviews the exact URLs retained in that cell.
// hooks (2026-12-01, 벌크 Check 그리드): prio = 그리기 차례(작을수록 먼저 — 작업의 앞 행), onEarly(url) = PDP 맨 위가 먼저 나오면
//   이미 그려 둔 묶음(같은 HTML)은 그리기 차례를 기다리지 않고 바로 (cacheOnly)
// slice-html 요청 몸통 한 곳 (2026-12-15) — Check 와 Check 미리 그리기(prewarmCheck)가 같은 해시(slice-pick sliceKey)에 닿게
function sliceBody(html, sliceOpts, check, slug) {
  return { bg: 1, html, ...sliceOpts, ...(check ? { review: true, reviewGallery: reviewGallery(slug) } : {}) };   // bg: 서버 전체 줄에서 벌크 차례 (proc-slot.js)
}
async function sliceContent(html, sliceOpts, check, slug, hooks = {}) {
  const body = sliceBody(html, sliceOpts, check, slug);
  if (!sliceOpts.rev) { try { return await post('/api/v1/slice-html', { ...body, cacheOnly: true }, 60 * 1000); } catch (_) { /* 없으면 그린다 */ } }
  if (hooks.ready) await hooks.ready;   // 이미지 사본 받기가 끝난 뒤 그린다 (prefetchImages)
  let earlyId = null, onEarly = null;
  if (hooks.onEarly) {
    earlyId = crypto.randomBytes(10).toString('hex');
    onEarly = (id, url) => { if (id === earlyId) { try { hooks.onEarly(url); } catch (_) {} } };
    require('./slice-preview').events.on('early', onEarly);
  }
  try {
    return await sliceSlot(() => post('/api/v1/slice-html', { ...body, ...(earlyId ? { earlyId } : {}) }, 12 * 60 * 1000), hooks.prio);
  } finally { if (onEarly) require('./slice-preview').events.off('early', onEarly); }
}
// Check 미리 그리기 (2026-12-15, CHECK_PREWARM=1 일 때 review.js 미리 준비가 부른다)
//   운영 TEST-173(12-14): 172행 중 90행이 Check 때 처음 그려져 약 11분. 미리 준비(review.js)는 TH · SG 제품을 이미 그려 두지만
//   Check 는 다른 HTML(reviewMap) · 다른 열쇠(review: true + 갤러리)로 그려 그 묶음을 한 번도 쓰지 못했다.
//   여기서 Check 와 똑같은 HTML · 몸통(sliceBody)으로 가장 낮은 차례(bg 2)에 그려 둔다 → Check 는 cacheOnly 로 바로 받는다.
//   결과는 그대로: 같은 열쇠 = 같은 묶음. 내용이 바뀌면 열쇠가 바뀌어 Check 가 예전처럼 그린다. 빈칸 묶음은 cacheOnly 가 돌려주지 않는다 (slice-pick)
//   AI 호출 없음 (요약은 부르지 않는다). 벌크 그리기 줄(sliceSlot)을 쓰지 않아 돌고 있는 Check 를 밀어내지 않는다
async function prewarmCheck(channel, url) {
  const { slug, g } = await pdpHtml(channel, url, { check: true, bg: 2 });
  await prefetchImages(g.html).done;
  const sl = await post('/api/v1/slice-html', { ...sliceBody(g.html, { medium: 'shopee_lazada' }, true, slug), bg: 2 }, 12 * 60 * 1000);
  return { slug, hash: sl && sl.hash, broken: Array.isArray(sl && sl.broken) ? sl.broken.length : 0 };
}
// 마지막 그림 검사 (crawler-py/content_gen/image_audit.py, 2026-12-14) — Review 표시에 쓸 것만 작게
const auditOf = (a) => (a && a.stats ? { removed: a.stats.removed || 0, similar: (a.flags || []).filter((f) => f.code === 'similar').length,
  adjacent: (a.flags || []).filter((f) => f.code === 'adjacent').length, small: (a.flags || []).filter((f) => f.code === 'small').length, tabs: (a.flags || []).filter((f) => f.code === 'tabs').length } : null);
// 사람이 뺀 이미지 (bulk-images.js, 2026-12-24) — 다시 그려도 그림이 같으면 계속 뺀다
const keepOut = async (sl, rec) => { const I = require('./bulk-images'); return I.apply(sl, await I.carry(sl, rec)); };
const sliceEvidence = (sl, check) => ({
  ...(sl.outImgs ? { outImgs: sl.outImgs } : {}),
  loaded: sl.images_loaded, broken: sl.broken || null,
  ...(check ? { unified: true, sections: sl.sections, specTables: sl.specTables } : {}),
});

// 묶음 상품 ('A + B' 행, 2026-11-23): 구성품 크롤 결과를 빌더 번들과 같은 모양으로 합쳐(crawler-py/bundle_pto.py combine)
// 같은 렌더러(ebay_builder.py)로 그리고, 단품과 같은 슬라이스 이미지로 만든다. 묶음 결과는 media-cache/bulk/bundles/<키>/ (제품 목록엔 안 나옴)
const PY_DIR = path.join(__dirname, 'crawler-py');
const python = () => process.env.CRAWLER_PYTHON || (fs.existsSync(path.join(PY_DIR, '.venv', 'bin', 'python')) ? path.join(PY_DIR, '.venv', 'bin', 'python') : 'python3');
const runPy = (args, timeoutMs) => require('./proc-slot').run('bundle', () => new Promise((resolve, reject) => require('child_process').execFile(python(), args, { cwd: PY_DIR, timeout: timeoutMs, env: { ...process.env, CLIA_IMAGE_CACHE: LOCAL() + '/api/v1/img-cache?url=' } },   // 그림 검사도 서버 사본으로
  (err, out, stderr) => (err ? reject(new Error(String(stderr || err.message).trim().split('\n').pop().slice(0, 300))) : resolve(String(out))))), 1);   // 서버 전체 줄 (proc-slot.js)
const bundleKey = (it) => crypto.createHash('sha1').update(it.bundle.map((x) => x.slug).join('+')).digest('hex').slice(0, 16);
// 제작 기록에 같이 남기기 (1b, production/hooks.js — PRODUCTION_RECORD=1 일 때만, 읽는 화면 없음 · 결과 변화 없음)
const noteRow = (j, it, text, err) => { for (const x of [].concat(it)) require('./production/hooks').bulk(j, x, { bundleKey: x.bundle ? bundleKey(x) : '', text, err }); };
async function contentForBundle(channel, it, title, opt = {}) {
  await Promise.all(it.bundle.map((x) => (x.slug ? store.ensureProduct(x.slug, 3 * 60 * 1000) : null)));   // 재배포 직후 (contentFor 와 같다)
  const dir = opt.check ? fs.mkdtempSync(path.join(os.tmpdir(), 'clia-check-bundle-')) : path.join(DIR, 'bundles', bundleKey(it));
  const spec = { title: title || it.model, components: it.bundle.map((x) => ({ model: x.model || '', url: x.url, slug: x.slug })) };
  const outputName = opt.check ? 'check-content.html' : 'content.html';
  let html, audit = null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify(spec));
    await runPy(['bundle_pto.py', 'combine', dir, path.join(dir, 'spec.json')], 60 * 1000);
    await runPy(['ebay_builder.py', dir, '--fragment', '--medium', 'shopee_lazada', '-o', outputName, ...(opt.check ? ['--map-sections'] : [])], 3 * 60 * 1000);
    html = fs.readFileSync(path.join(dir, outputName), 'utf8');
    try { audit = auditOf(JSON.parse(fs.readFileSync(path.join(dir, outputName.replace(/\.html$/, '.audit.json')), 'utf8'))); } catch (_) {}
  } finally {
    if (opt.check) fs.rmSync(dir, { recursive: true, force: true });
  }
  const sliceOpts = { medium: 'shopee_lazada', ...(opt.fresh ? { rev: 'r' + Date.now().toString(36) } : {}) };
  // 묶음도 단품과 같은 규칙 (H5, 2026-12-07): 그리기 전에 이미지 사본 받기를 기다리고, 그린 뒤 빈칸을 나눈다
  let sl = await sliceContent(html, sliceOpts, opt.check, null, { ready: prefetchImages(html).done });
  await sortBroken(sl);
  if (channel === 'shopee') sl = await keepOut(sl, opt.out);
  if (channel === 'shopee' && typeof opt.base === 'string') return shopeeKeep(opt.base, sl, { audit }, opt.check);
  if (channel === 'shopee') {
    const urls = (sl.urls || []).slice(0, SHOPEE_MAX_IMAGES);
    if (opt.check) while (urls.length > 1 && urls.join('\n').length > SHOPEE_DESC_MAX) urls.pop();
    if (!urls.length) throw new Error('no images');
    return { tooLong: opt.check && urls.join('\n').length > SHOPEE_DESC_MAX, text: urls.join('\n'), images: urls.length, allImages: sl.count, summaryErr: '', urls, hash: sl.hash, audit, ...sliceEvidence(sl, opt.check) };
  }
  if (channel === 'tiktok') {
    const d = require('./bulk-tiktok').description({ urls: sl.urls || [], keep: opt.keep || [] });
    if (!d.used) throw new Error('no images');
    return { text: d.text, images: d.used, allImages: sl.count, summaryErr: '', tooLong: d.tooLong, cut: d.cut, keep: d.keep, urls: (sl.urls || []).slice(0, d.used), hash: sl.hash, audit, ...sliceEvidence(sl, opt.check) };
  }
  return { text: sl.html, images: sl.count, allImages: sl.count, summaryErr: '', urls: sl.urls || [], hash: sl.hash, audit, ...sliceEvidence(sl, opt.check) };   // 묶음은 PDP 요약 없이 (요약은 제품 하나 기준)
}

// 크롤 검사 기록(qa_report)으로 센 원문 누락 — 확인 필요(flagsFor) · 벌크 Check 의 AI 체크(aiChecks)가 같이 쓴다
function qaOf(slug, url) {   // url: 캡처 기록으로 '화면에 안 보이는 것'을 뺀다
  const dir = path.join(OUT_DIR(), slug || '');
  const mirror = readJson(path.join(dir, 'mirror.json'));
  const ev = url ? vis.evidence(url, crawledAt(slug), mirror) : null;
  const qa = readJson(path.join(dir, 'qa_report.json')) || (mirror && mirror._qa) || {};
  // 원문 누락: 일부러 빼는 것(바로가기 링크 영역 ST0018 · 탭 카드 안 글)은 세지 않는다 — 그대로 세면 거의 모든 제품이 걸린다.
  // 구매처 영역(PD0016 Where to buy)도 컨텐츠가 아니다 — 이 규칙 전에 크롤한 제품의 검사 기록에는 그 썸네일이 누락으로 들어 있다
  // 기준은 lg.com 화면에 보이는 것 누락 0개 (2026-12-23): 카드에만 있는 글도 세고, 어떤 화면에서도 안 보이는 것(ev)만 뺀다
  const cov = qa.coverage || {}, chk = qa.checks || {};
  const real = (x) => x && !NON_CONTENT.has(x.component_id);
  const tx = (cov.missing_texts || []).filter((x) => real(x) && !GALLERY.has(x.component_id) && !vis.isSpecLabel(x) && !vis.neverText(ev, x.text));
  // 예전에 크롤한 결과의 검사 기록에는 '크롤러가 일부러 뺀 이미지(LG 가 404·자리표시를 내줌)'가 누락으로 들어 있다 — 그것은 빼고 센다.
  // 새 크롤은 검사가 이미 제외한다. 주소가 겹쳐 있던 것은 실제로 이미지를 잃은 것이라 그대로 센다 (다시 가져오면 고쳐진다).
  const dead = new Set(((mirror && mirror._dead_media_dropped) || []).filter((d) => !DUP_DAM.test(d.url || '')).map((d) => imgKey(d.url)));
  // 갤러리는 우리가 만드는 것(엑셀 설명 칸)이 아니다 — 갤러리 컴포넌트(PD0012 · PD0033)나 갤러리 사진과 같은 그림은 세지 않는다.
  // 새 크롤은 검사(coverage_check.py)가 이미 빼지만, 예전 기록에 섞여 있어도 걸리지 않게 (2026-11-27)
  const gal = new Set(((mirror && mirror._gallery) || []).flatMap((g) => [g.pc_url, g.mobile_url]).filter(Boolean).map(imgKey));
  const gone = (cov.missing_images || []).filter(real).filter((x) => !GALLERY.has(x.component_id) && !gal.has(imgKey(x.image)) && !dead.has(imgKey(x.image)) && !vis.neverImg(ev, x.image));
  const images = gone.length + (chk.images_missing_url || 0);
  const files = gone.slice(0, 3).map((x) => String(x.image || '').split('/').pop());   // 어떤 이미지가 빠졌는지 (화면에서 마우스를 올리면 보임)
  // Keep the original evidence and its source section together.
  const keyOf = x => cov.source_ownership === 2 ? x.source_key : undefined;
  const imageIssues = gone.map((x) => ({ src: fullImg(dir, x.image), source_key: keyOf(x) }));
  const textIssues = tx.map(x => ({ ...x, source_key: keyOf(x) }));
  // 스펙 원본: 검사 기록의 source_specs. 그 전 방식으로 크롤한 제품(기록에 source_specs 가 없음)은 크롤 결과(mirror)의 스펙 행으로 (2026-11-28).
  //   예전엔 그 기록의 '빠진 글' 중 스펙 영역 글자(표 제목 'สรุป' · 'ข้อมูลจำเพาะพื้นฐาน' 등)를 빠진 스펙으로 세서, 태국 Shopee Live 140개 중
  //   35개가 '빠진 스펙'이 되고 다시 크롤(제품마다 3번)이 한꺼번에 몰렸다. 스펙 행은 크롤 결과에 그대로 있으니 다시 크롤할 필요가 없다
  const mirrorSpecs = (mirror?.sections || []).filter(s => s.specs?.length).map(s => ({ component_id: s.component_id, section: s.component_id,
    source_key: (s.source_keys || [])[0], rows: s.specs.map(r => ({ label: r.label, value: r.value })), fromMirror: true }));
  const sourceSpecs = Array.isArray(cov.source_specs) ? cov.source_specs.map(x => ({ ...x, source_key: keyOf(x) }))
    : mirrorSpecs.length ? mirrorSpecs : null;
  const specIds = new Set(mirrorSpecs.map(x => x.component_id).filter(Boolean));
  const legacySpecs = sourceSpecs === null ? (cov.missing_texts || []).filter(x => x.component_id === 'PD0008') : [];
  // 스펙 영역 글자는 스펙 표로 확인하니 '빠진 글'로 따로 세지 않는다 (예전 기록만 — 새 기록은 이미 스펙 행으로 나뉜다)
  const textIssuesOut = sourceSpecs?.[0]?.fromMirror ? textIssues.filter(x => !specIds.has(x.component_id)) : textIssues;
  const textsMain = textIssuesOut.filter((x) => !x.only_in_cards).length;   // 다시 크롤을 여러 번 할지 정할 때만 (fewTxt)
  return { ev, dir, images, textsMain, texts: textIssuesOut.length, files, mirror, imageIssues, textIssues: textIssuesOut, sourceSpecs, legacySpecs };
}

// 검사 기록의 이미지 주소는 끝 120자만 남아 있을 수 있다 → 크롤한 원문(pc.html)에서 그 끝으로 끝나는 전체 주소를 찾는다
function fullImg(dir, tail) {
  tail = String(tail || '');
  const abs = (u) => (/^https?:\/\//.test(u) ? u : u.startsWith('//') ? 'https:' + u : u.startsWith('/') ? 'https://www.lg.com' + u : null);
  if (/^(https?:)?\/\/|^\/content\//.test(tail)) return abs(tail);
  let html = ''; try { html = fs.readFileSync(path.join(dir, 'pc.html'), 'utf8'); } catch (_) { return null; }
  if (!tail) return null;
  const i = html.indexOf(tail); if (i < 0) return null;
  let s = i; while (s > 0 && !/["'\s(,=]/.test(html[s - 1])) s--;
  return abs(html.slice(s, i + tail.length));
}

// ── 벌크 Check (?check=1, 2026-11-26) ──
// AI 체크: 미리 계산해 두고 화면이 한 줄씩 보여 준다. 항목: 이미지 다 불러옴 · lg.com 문구와 같음 · (태국) 요약 · Shopee 12장 · 스펙표.
//   ok=false 인 항목이 있으면 사람이 '다시 준비' / '이번 엑셀에서 빼기'. Shopee 12장 넘는 것은 자동으로 앞 12장 — 통과 + 회색 안내.
function aiChecks(j, it, c) {
  const out = [];
  const q = it.bundle ? { images: 0, texts: 0, mirror: null } : qaOf(it.slug, it.url);
  const lgImg = q.images;
  const collect = (report, used) => {
    const m = /^(\d+)\/(\d+)$/.exec(String(report?.loaded || ''));
    if (!Array.isArray(report?.broken)) {
      return Array.from({ length: m ? Math.max(0, +m[2] - +m[1]) : 0 }, () => ({}));
    }
    return report.broken.flatMap(b => {
      if (!Array.isArray(b.regions)) return !used || b.slice <= used ? [{ ...b, regions: [b] }] : [];
      const regions = b.regions.filter(r => r.slice <= used);
      return regions.length || !b.regions.length ? [{ ...b, regions }] : [];
    });
  };
  const used = c?.urls?.length || 0;
  const all = collect(c, used);
  // 이 서버가 만든 그림(동영상 장면 /media/frames 등 — lg.com 이 아닌 주소)의 빈칸도 서버 쪽 (H12, 2026-12-07)
  for (const b of all) if (b.src && !b.sys && !b.lgGone && /^(\/|https?:\/\/(127\.0\.0\.1|localhost)[:/])/.test(b.src)) b.sys = true;
  // 서버가 못 받은 것(sys)은 제작자에게 보이는 '빠진 이미지'가 아니다 → 'fetch' (시스템 상태, 뒤에서 자동으로). lg.com 404 · 410(lgGone)은 문제 아님
  const sys = all.filter((b) => b.sys), at = all.filter((b) => !b.sys && !b.lgGone);
  const bad = at.length;
  const regions = ({ source_key }) => {
    const map = c?.sections || {};
    return source_key && Object.hasOwn(map, source_key) ? map[source_key].filter(r => r.slice <= used) : [];
  };
  const imageIssues = (q.imageIssues || []).map((x) => ({ src: x.src, regions: regions(x) }));
  const specsInMirror = !!q.mirror?.sections?.some(s => s.specs?.length);
  // 스펙 표가 PDP 에 그려져 있으면 있는 것 — Shopee 한도로 앞 12장 밖에 있어도 '빠짐'이 아니다 (2026-11-28 결정)
  const completeInCell = regions => !!regions?.length && regions.every(r => Number.isInteger(r.slice) && r.slice > 0);
  const cellText = v => String(v ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  // lg.com 자료의 스펙 행에 '$ ' 가 잘못 붙은 것은 사람이 지워도 같은 행이다 (2026-12-29 태국 냉장고 2개가 승인되지 않았다).
  //   이름에도 '$ ' 가 붙은 행만 — 값만 '$ 100' 이면 금액일 수 있어 그대로 비교한다
  const noDollar = v => cellText(v).replace(/^\$ /, '');
  const sameRow = (r, [label, value]) => (/^\$ /.test(cellText(r.label))
    ? noDollar(r.label) === noDollar(label) && noDollar(r.value) === noDollar(value)
    : cellText(r.label) === cellText(label) && cellText(r.value) === cellText(value));
  const specSources = it.bundle?.length
    ? it.bundle.map((component, i) => ({ qa: component.slug ? qaOf(component.slug) : null,
      part: i + 1, model: component.model || component.slug || String(i + 1) }))
    : [{ qa: q, part: 0, model: '' }];
  const expectedRows = (table, rows) => {
    if (!rows?.length) return false;
    return rows.every(r => (table.rows || []).some(pair => sameRow(r, pair)));
  };
  // 사람이 항목 이름만 고친 표: 행 수 · 순서 · 값이 원본과 모두 같다. 값이 바뀌었거나 행이 빠졌으면 아니다 (2026-12-29 GC-B48FPGAM)
  const onlyRenamed = (table, rows) => !!rows?.length && rows.length === (table.rows || []).length &&
    rows.every((r, i) => {
      const [label, value] = table.rows[i], name = noDollar(label);
      if (sameRow(r, [label, value])) return true;
      // 새 이름이 비었거나 원본의 다른 항목 이름이면 이름만 고친 것이 아니다 (WiFi · NFC 를 맞바꾸면 뜻이 반대)
      return !!name && !rows.some(o => noDollar(o.label) === name) && sameRow(r, [r.label, value]);
    });
  const hasTable = ({ source_key, rows, part, fromMirror }) => {
    const tables = (c?.specTables || []).filter(t => (t.part || 0) === part);
    const keyed = source_key ? tables.filter(t => t.sourceKeys.includes(source_key)) : [];
    if (keyed.length) return keyed.some(t => completeInCell(t.regions) && (expectedRows(t, rows) ||
      // 이름만 고친 표는, 같은 PDP 의 다른 표에 원본 행이 전부 그려져 있을 때만
      (!part && onlyRenamed(t, rows) && tables.some(o => o !== t && completeInCell(o.regions) && expectedRows(o, rows)))));
    // 예전 방식 크롤(크롤 결과의 스펙 행으로 확인): 그 행이 전부 들어 있는 표가 PDP 에 다 그려져 있으면 있는 것
    if (fromMirror && !part) return tables.some(t => completeInCell(t.regions) && expectedRows(t, rows));
    // Older saved HTML has no section key. Only the exact expected pairs in a
    // single, complete, unkeyed table can corroborate the source.
    if (part || !c?.edited) return false;
    const matches = tables.filter(t => !t.sourceKeys.length && expectedRows(t, rows));
    return matches.length === 1 && completeInCell(matches[0].regions);
  };
  const missingTables = specSources.flatMap(({ qa, part, model }) =>
    (qa?.sourceSpecs || []).map(x => ({ ...x, part, model })).filter(x => !hasTable(x)));
  const specIssues = missingTables.map(x => ({
    ...(x.model ? { model: x.model } : {}), rows: x.rows,
    regions: x.source_key ? regions({ source_key: x.part ? `part:${x.part}:${x.source_key}` : x.source_key }) : [],
  }));
  const specComponents = new Set(missingTables.map(x => x.source_key || x.component_id));
  const crawlParts = specSources.filter(({ qa, part }) => part &&
    (!Array.isArray(qa?.sourceSpecs) || (missingTables.some(x => x.part === part) && !qa?.mirror?.sections?.some(s => s.specs?.length))))
    .map(x => x.part);
  let legacyUnknown = false;
  for (const { qa, model } of specSources) {
    if (Array.isArray(qa?.sourceSpecs)) continue;
    const lines = qa?.legacySpecs?.map(x => x.text).filter(Boolean) || [];
    if (lines.length) {
      specIssues.push({ ...(model ? { model } : {}), lines, regions: [] });
      specComponents.add('PD0008');
    } else {
      legacyUnknown = true;
      if (model) specIssues.push({ model, unknown: true, regions: [] });
    }
  }
  const textGroups = new Map();
  for (const x of q.textIssues || []) {
    if (specComponents.has(x.source_key || x.component_id)) continue;
    const key = x.source_key || x.section || x.component_id;
    if (!textGroups.has(key)) textGroups.set(key, { lines: [], regions: regions(x) });
    textGroups.get(key).lines.push(x.text);
  }
  const textIssues = [...textGroups.values()];
  const texts = textIssues.reduce((n, x) => n + x.lines.length, 0);
  out.push({ k: 'img', ok: !bad && !lgImg, n: bad + lgImg, bad, lg: lgImg,
    ...(at && at.length ? { at } : {}), issues: imageIssues });
  if (sys.length) out.push({ k: 'fetch', ok: false, sys: true, n: sys.length, src: [...new Set(sys.map((b) => b.src))] });
  out.push({ k: 'txt', ok: !texts, n: texts, main: q.textsMain || 0, issues: textIssues });
  // 요약을 못 만든 것은 서버 쪽(AI 응답 · 시간 · 자원) — 제작자에게 묻는 문제가 아니다 (sys, 2026-12-07). 뒤에서 다시 만든다
  if (!it.bundle && /lg\.com\/th\//i.test(it.url || '')) out.push({ k: 'sum', ok: !(c && c.summaryErr), ...(c && c.summaryErr ? { sys: true } : {}) });
  if (!it.bundle && q.mirror) {
    // 요약글의 숫자가 lg.com 에 없음 · 화면에 안 보이는 글이 PDP 에 들어감 (2026-12-23) — 막지 않고 사람이 확인
    const wrong = vis.summaryIssues(c?.summary, q.dir, q.mirror, `${it.url || ''} ${it.model || ''}`);
    if (wrong.length) out.push({ k: 'sumv', ok: false, n: wrong.length, issues: [{ lines: wrong, regions: [] }] });
    const hid = vis.hiddenIn(q.ev, q.mirror);
    if (hid.length) out.push({ k: 'hid', ok: false, n: hid.length, issues: [{ lines: hid, regions: [] }] });
  }
  // lg.com 내용이 오래됨: 시작할 때 자동으로 다시 크롤하지 못한 것 (승인된 제품 · 크롤 실패) — 오늘의 lg.com 과 비교한 것이 아니다
  const days = Math.max(0, ...(it.bundle || [it]).map((x) => vis.staleDays(x.url, crawledAt(x.slug))));
  if (days) out.push({ k: 'old', ok: false, n: days });
  if (j.channel === 'shopee') {
    // Shopee 한도(앞 12장 · 3,000자)로 뒤가 잘리면 앞 12장만 엑셀에 — 막지는 않지만 lg.com 과 1:1 이 아니니 사람이 확인하고 승인한다 (2026-12-23, 예전엔 늘 통과)
    //   사람이 뺀 이미지(outImgs, 2026-12-24)는 잘린 것이 아니다: all 에서 빼고 out 에 번호로
    const gone = ((c && c.outImgs) || { list: [] }).list.map((x) => x.n), all = (c?.allImages ?? used + gone.length) - gone.length, cut = used < all || !!c?.tooLong;
    out.push({ k: 'n12', ok: !cut, cut, used, all, ...(gone.length ? { out: gone } : {}) });
  }
  if (j.channel === 'tiktok') {
    // TikTok 한도(30장 · 10,000자)로 뒤 PDP 이미지를 뺀 것은 자동 — 안내만 (Shopee 와 같게). 인증 라벨이 없으면 사람이 확인 (막지는 않는다)
    out.push({ k: 'n30', ok: true, cut: !!c?.cut, used, all: c?.allImages ?? used, keep: c?.keep || 0 });
    if (it.labelNeed !== false) out.push({ k: 'label', ok: !!it.labels, warn: !it.labels, n: it.labels || 0 });   // 라벨 칸이 없는 카테고리(모니터 등)는 보지 않는다
  }
  // 스펙 '비교 못 함'(예전 방식 크롤 · 원본 스펙 기준 source_specs 없음, 2026-12-07 장혁 결정): 서버 문제 — 제작자 · 승인자가 대신 확인할 일이 아니다.
  //   자동으로 다시 크롤해 기준을 만들고 다시 비교(retryLater, 그동안 '준비 중'). 그래도 없으면 시스템 상태 한 줄 — 승인 · 받기를 막지 않는다
  const realSpec = specIssues.filter(x => !x.unknown), cmpSys = legacyUnknown && !realSpec.length;
  out.push({ k: 'spec', ok: !specIssues.length && !legacyUnknown, unknown: cmpSys, ...(cmpSys ? { sys: true } : {}), blocked: !!realSpec.length,
    crawl: it.bundle ? !!crawlParts.length : !specsInMirror || legacyUnknown || !!q.legacySpecs?.length, crawlParts, issues: cmpSys ? specIssues : realSpec });
  return out;
}
// 방금 크롤했고 빠진 것이 있으면 캡처를 잠깐 기다렸다 판정한다 (화면에 안 보이는 것이면 누락이 아니다)
async function checksOf(j, it, c) {
  if (!it.bundle) { const q = qaOf(it.slug, it.url); if (q.images || q.texts) await vis.settle(it.url, crawledAt(it.slug), q.mirror); }
  return aiChecks(j, it, c);
}
/** 그 제품을 lg.com 에서 크롤한 때 (초) — 모르면 0 */
function crawledAt(slug) {
  if (!slug) return 0;
  const dir = path.join(OUT_DIR(), slug), src = readJson(path.join(dir, 'source.json'));
  if (src && Number(src.crawled_at)) return Number(src.crawled_at);
  try { return fs.statSync(path.join(dir, 'mirror.json')).mtimeMs / 1000; } catch (_) { return 0; }
}
const aiFail = (ai) => (ai || []).some((x) => !x.ok);
// 고쳐질 수 있는 문제(이미지 · 글 누락)면 한 번 자동으로 다시 (retryLater — 작업이 끝난 뒤 뒤에서):
// 마지막 크롤이 하루보다 오래됐으면 다시 크롤, 아니면 다시 그리기만 (방금 크롤한 것은 다시 크롤해도 같다 — 크롤 비용만 든다)
// 자동으로 고칠 수 있는 것 (2026-11-27, PR #103 표 · 장혁 결정): 사람에게 묻기 전에 뒤에서 다시.
//   누락(lg.com 이미지 · 글 · 스펙 표, 준비 실패) → 크롤 시점과 상관없이 force 로 다시 크롤 — 누락이 없어질 때까지, 안전장치: 최대 3번 · 간격 0 / 30초 / 90초
//     (운영 로그 11-25~27 크롤 41건: 중앙값 31초 · 느린 것 ~2분. 하루 전 새로 크롤한 제품도 같은 글이 계속 빠져 있어 — 크롤러가 못 읽는 구조 —
//      더 돌려도 크롤 비용과 기다림만 늘어난다. 3번이면 일시적 실패(네트워크 · 차단)에 간격을 두고 두 번 더 기회)
//   슬라이스에서 못 가져온 이미지 · 요약 실패 → 다시 그리기(슬라이스 캐시 무시) 최대 2번
//   Shopee 12장은 자동(앞 12장만 엑셀에)이라 묻지도 막지도 않는다 (2026-11-28 결정).
const MAX_CRAWLS = 3, CRAWL_GAP = [0, 30 * 1000, 90 * 1000], MAX_DRAWS = 2;
// 자동 재시도는 서버 전체에서 동시에 BULK_RETRY_CONC(기본 2)개 제품만 (2026-11-28). 한 제품의 재시도 = 크롤 + 페이지 생성 + 슬라이스 + 요약이라
//   무겁다 — 운영에서 127개가 한꺼번에 재시도에 들어가자 'can't start new thread' · spawn EAGAIN · 'Chromium을 실행할 수 없습니다'로
//   재시도 자체가 실패했다. 사람이 연 작업(첫 결과)은 이 줄을 서지 않는다
const RETRY_CONC = Math.max(1, Math.min(8, parseInt(process.env.BULK_RETRY_CONC, 10) || 2));
const retrySlot = fairLimiter(RETRY_CONC);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 빠진 글이 적은 것(본문 5개 미만 · 카드 글만): 한 번만 다시 크롤해 본다 (2026-12-23) — 기준이 0개가 되어 예전에 통과하던 제품도 걸리므로
//   3번씩 크롤하지 않고, 승인된 제품(다시 크롤하면 승인이 풀린다)과 이 작업에서 방금 새로 크롤한 제품은 자동으로 다시 크롤하지 않는다
const manyTxt = (ai) => (ai || []).some((x) => x.k === 'txt' && !x.ok && (x.main ?? x.n) >= 5);
const fewTxt = (it, ai) => !manyTxt(ai) && (ai || []).some((x) => x.k === 'txt' && !x.ok) && !it.refresh && !approvedNow(it.slug);
function fixPlan(it, ai) {
  if (it.empty) return null;   // lg.com 에 내용이 없음 — 다시 크롤해도 같다
  // 준비 실패 (2026-12-07, H8): 예전엔 무조건 다시 크롤 3번이었다 — 자원 부족 실패도 다시 크롤해 lg.com · 서버 부하만 늘었다.
  //   시스템 실패는 준비할 때 그 자리에서 이미 다시 했다(sysRetry). 재시작으로 끊긴 것만 뒤에서 이어 한다: 크롤이 끝났으면 그리기만
  //   내용 문제(lg.com 제품 페이지 아님 · 엑셀 칸 한도)는 다시 해도 같다
  if (it.status === 'failed') {
    if (it.sys !== 'interrupted') return null;
    return it.bundle || it.crawled || !(it.register || it.force) ? { crawl: false, draw: true } : { crawl: true, draw: false };
  }
  const bad = (k) => (ai || []).some((x) => x.k === k && !x.ok);
  const img = (ai || []).find((x) => x.k === 'img') || {};
  const spec = (ai || []).find((x) => x.k === 'spec');
  const crawl = (!it.bundle && ((!img.ok && img.lg > 0) || manyTxt(ai) || fewTxt(it, ai))) || (bad('spec') && spec.crawl !== false);
  const draw = (!img.ok && img.bad > 0) || bad('sum') || bad('preview') || (bad('spec') && spec.crawl === false);
  const fetch = (ai || []).some((x) => x.k === 'fetch' && !x.ok && !x.gaveUp);
  return crawl || draw || fetch ? (fetch ? { crawl, draw, fetch } : { crawl, draw }) : null;
}
// 다시 그리기 횟수: 빠진 이미지만이면 1번 (2026-11-28) — 같은 이미지가 또 빠지면 다시 그려도 그대로라 사람에게 바로 넘긴다.
//   운영 140개 Check: 처음 결과는 30초에 나왔는데 같은 4개를 2번씩 다시 그리느라(이미지마다 최대 90초 기다림) 4분 30초를 더 썼고 결과는 같았다
// 다시 크롤 횟수: 스펙 비교 기준만 없으면 1번 (2026-12-07) — 지금 방식으로 한 번 크롤해도 기준이 없으면 lg.com 에 스펙이 없는 것. 같은 크롤을 3번 하지 않는다
const crawlOther = (it, ai) => {   // 스펙 비교 기준 말고 다른 이유(빠진 이미지 · 문구 · 진짜 스펙 누락)로 다시 크롤
  const img = (ai || []).find((x) => x.k === 'img') || {}, spec = (ai || []).find((x) => x.k === 'spec');
  return (!it.bundle && ((!img.ok && img.lg > 0) || manyTxt(ai))) || (!!spec && !spec.ok && !cmpOnly(spec) && spec.crawl !== false);
};
// 승인된 제품은 스펙 비교만을 위한 자동 다시 크롤에서 뺀다 (2026-12-08 장혁 결정 B): 다시 크롤하면 crawled_at 이 늘어 결과가 같아도
//   승인이 풀린다(approvals.js status() 'stale'). 승인한 크롤 결과를 시스템이 바꾸지 않게 — 화면은 'Couldn’t compare specs' 한 줄(막지 않음).
//   TODO(#179 ② 납품 지문 비교가 들어오면 제거): 그때는 다시 크롤해도 결과가 같으면 승인이 유지된다
const approvedNow = (slug) => !!slug && require('./approvals').status(slug).status === 'approved';
const cmpParts = (it, ai) => {   // 스펙 비교 기준을 만들려고 다시 크롤할 제품 [{ url, slug }] — 승인된 것은 뺌 (읽는 시점: 크롤 직전)
  const spec = (ai || []).find((x) => x.k === 'spec') || {};
  const parts = it.bundle ? (spec.crawlParts || []).map((n) => it.bundle[n - 1]).filter(Boolean) : [{ url: it.url, slug: it.slug }];
  return parts.filter((x) => x.url && !approvedNow(x.slug));
};
const crawlsFor = (it, ai) => (crawlOther(it, ai) ? MAX_CRAWLS : (ai || []).some(cmpOnly) && !cmpParts(it, ai).length ? 0 : 1);
// 승인돼 있어 스펙 비교 다시 크롤을 하지 않은 제품: 로그 · 작업 기록에 한 번 (어드민 — '비교 못 함'과 같은 자리)
function noteCmpSkip(j, it, ai) {
  if (it.cmpGaveUp || crawlOther(it, ai) || !(ai || []).some(cmpOnly) || cmpParts(it, ai).length) return;
  console.warn('[bulk] spec compare skipped (approved)', j.id, it.slug || `row ${it.row}`);
  it.cmpGaveUp = Date.now(); it.cmpSkip = 'approved';
  for (const r of ai) if (cmpOnly(r)) r.gaveUp = true;   // 자동 재시도를 거치지 않으므로 여기서 — 화면 'Couldn’t compare specs' 한 줄
}
const drawsFor = (ai) => { const bad = (k) => (ai || []).some((x) => x.k === k && !x.ok); return bad('sum') || bad('preview') || bad('spec') ? MAX_DRAWS : 1; };
const retryable = (it, ai) => { const p = fixPlan(it, ai); return !!p && ((p.crawl && (it.crawls || 0) < crawlsFor(it, ai)) || (p.draw && (it.tries || 0) < drawsFor(ai)) || (!!p.fetch && (it.fetches || 0) < FETCH_GAP.length)); };
// 서버가 lg.com 이미지를 못 받아 빈칸으로 그려진 것 (2026-12-07): 사본으로 다시 받기 → 받아지면 다시 그리기. lg.com 이 막는 동안은 간격을 두고 뒤에서.
//   간격 FETCH_GAP (근거: PR 본문 — 운영 로그의 lg.com 막힘 길이). 끝까지 못 받으면 'fetch' 행을 gaveUp(받기 막음)으로 남기고 로그
const FETCH_GAP = [30, 120, 300, 300, 300, 300].map((x) => x * 1000);
const imgCache = () => require('./image-cache');
const fetchSlot = limiter(Math.max(1, Math.min(8, parseInt(process.env.BULK_FETCH_CONC, 10) || 3)));   // 뒤에서 다시 받기 — 동시에 3개 제품 (H16)
// 다시 해도 못 가져온 이미지: lg.com 원본 주소를 직접 열어 본다 — lg.com 에서도 없으면(404 · 410) PDP 에 없는 게 맞다 → 문제 아님
async function settleImg(ai) {
  const img = (ai || []).find((x) => x.k === 'img'); if (!img || img.ok || !(img.at || []).length) return ai;
  await Promise.all(img.at.map(async (b) => {
    if (!/^https:\/\/www\.lg\.com\//.test(b.src || '')) return;
    // lg.com 에 정말 없는 이미지인지 (2026-12-01): 이미지 사본(image-cache — 로컬 · 버킷 → lg-fetch Chrome → Firecrawl)으로.
    //   예전 HEAD('Mozilla/5.0' 만)는 막혀서 판단을 못 했다. 받히면 사본이 남아 다음 그리기에 쓰인다
    try { await require('./image-cache').get(b.src); } catch (e) { if (e.gone) b.lgGone = 1; }
  }));
  const left = img.at.filter((b) => !b.lgGone).length;
  img.goneOnLg = img.at.length - left; img.bad = left; img.n = left + (img.lg || 0); img.ok = !img.n;
  return ai;
}
// 작업 결과 글(행 → 설명 칸)을 남겨 둔다 — Check 에서 뺀 행만 빼고 엑셀을 다시 만들 때 (로컬 + 버킷)
const textsFile = (j) => path.join(DIR, j.upload, `texts-${j.id}.json`);
async function saveTexts(j, texts, bucket) {
  fs.mkdirSync(path.join(DIR, j.upload), { recursive: true });
  const buf = Buffer.from(JSON.stringify(Object.fromEntries(texts)));
  fs.writeFileSync(textsFile(j), buf);
  if (bucket) await store.putBuffer(`bulk/${j.upload}/texts-${j.id}.json`, buf, 'application/json').catch(() => {});
}
async function loadTexts(j) {
  let d = readJson(textsFile(j));
  if (!d) { const b = await store.getBuffer(`bulk/${j.upload}/texts-${j.id}.json`).catch(() => null); try { d = b && JSON.parse(b.toString('utf8')); } catch (_) {} }
  return new Map(Object.entries(d || {}).map(([k, v]) => [+k, v]));
}
// Review 카드의 설명 글 (2026-12-14 장혁님 — 카드에 이미지만 있어 오타 · 번역 · 핵심 기능을 볼 수 없었다): 엑셀 칸에 들어가는 내용(준비 때 만든 texts)에서
//   이미지 앞 글(h) · 뒤 글(t)만 그대로 — 가공 · 요약 없음. 이미지는 카드가 이미 슬라이스로 보여 준다.
//   Shopee: 글 + 이미지 주소(한 줄에 하나) · Lazada · TikTok: HTML(<img> 앞뒤). 받기(승인 뒤) 규칙과 따로 — 읽기만, 승인 전 행도
function splitText(channel, text) {
  const s = String(text || '');
  if (channel === 'shopee') {
    const L = s.split('\n'), isUrl = (x) => /^https?:\/\/\S+$/.test(x.trim());
    const a = L.findIndex(isUrl), b = L.length - 1 - [...L].reverse().findIndex(isUrl);
    if (a < 0) return { h: s.trim(), t: '', html: false };
    return { h: L.slice(0, a).join('\n').trim(), t: L.slice(b + 1).join('\n').trim(), html: false };
  }
  const a = s.search(/<img\b/i);
  if (a < 0) return { h: s.trim(), t: '', html: true };
  let e = a; const re = /<img\b[^>]*>/gi; re.lastIndex = a; for (let m; (m = re.exec(s));) e = m.index + m[0].length;
  return { h: s.slice(0, a).trim(), t: s.slice(e).trim(), html: true };
}
async function reviewTexts(j) {
  const texts = await loadTexts(j), out = {};
  const ro = keepsText(j);   // Shopee SG: 원래 글 그대로 — 보기만 (수정 요청 · 편집 대상 아님, 2026-12-15)
  const sg = ro && require('./sg-text').on() ? require('./sg-text') : null;   // SG sections on: CLIA 가 쓴 부분 (h 안의 [시작, 끝)) — 화면이 초록으로
  for (const it of j.items || []) {
    if (!texts.has(it.row)) continue;
    const x = { ...splitText(j.channel, texts.get(it.row)), d: it.contentDigest || '', ...(ro ? { ro: true } : {}) };
    if (sg) x.m = sg.marksIn(x.h);
    if (ro) {   // 2026-12-22: lines CLIA drafted (green) · what a person still has to write · numbers lg.com states differently
      const o = await asisOf(j, it.row).catch(() => null), dr = o && !o.error ? sgBase(it, o.text).draft : null;
      if (dr) x.m = [...(x.m || []), ...require('./sg-draft').marksIn(x.h, dr)].sort((p, q) => p[0] - q[0]);
      const n = sgNotes(it, dr, [x.h, x.t].filter(Boolean).join('\n')); if (n) x.nt = { need: n.need, diff: n.diff.map(({ k, text, lg }) => ({ k, text, lg })) };
    }
    if (ro && it.textEdit) x.ed = { by: it.textEdit.by || '', at: it.textEdit.at || 0 };
    out[it.row] = x;
  }
  return out;
}
// 이미 나간 내용 (2026-12-10 장혁님 — 「우리가 승인해 나간 것은 절대 덮어쓰지 않게」): 받은 파일에 승인된 내용으로 들어간 행은, 그 뒤의 어떤 파일
//   (다른 BU · 전체 · 다시 받기)에서도 올린 원래 내용으로 돌아가지 않는다. 그래서 행마다 마지막으로 나간 내용을 따로 적어 둔다 —
//   sent-<job>.json { 행: 내용 } (texts 와 같은 자리 · 버킷에도). 작업에는 그 행 번호만 (j.sentRows): 번호는 있는데 내용을 못 읽으면
//   파일을 내주지 않는다 (조용히 원래 내용으로 되돌리지 않으려고 — loadSent 가 null)
const sentFile = (j) => path.join(DIR, j.upload, `sent-${j.id}.json`);
const SENT_LOST = { status: 503, error: 'The record of earlier downloads could not be read — try again', code: 'sent_record_unavailable' };
const SENT_FAIL = { status: 503, error: 'The download record could not be saved — try again', code: 'sent_record_failed' };
async function loadSent(j) {
  let d = readJson(sentFile(j));
  if (!d) { const b = await store.getBuffer(`bulk/${j.upload}/sent-${j.id}.json`).catch(() => null); try { d = b && JSON.parse(b.toString('utf8')); } catch (_) {} }
  const m = new Map(Object.entries(d || {}).map(([k, v]) => [+k, v]));
  // 이 기록이 생기기 전에 전체를 받은 작업 (j.downloadedAt 만 있다): 그때 나간 내용은 Archive 의 배치 기록에 있다 — 거기서 읽어 온다 (없으면 그대로)
  if (!j.sentRows && j.downloadedAt) for (const [row, t] of await require('./archive').deliveredTexts(j).catch(() => new Map())) if (!m.has(row)) m.set(row, t);
  return (j.sentRows || []).every((row) => typeof m.get(row) === 'string') ? m : null;
}
// 기록을 남기지 못하면 false — 부른 쪽이 파일을 내주지 않는다 (기록 없이 나간 행은 다음 파일에서 되돌아갈 수 있다)
async function saveSent(j, sent) {
  try {
    const buf = Buffer.from(JSON.stringify(Object.fromEntries(sent)));
    fs.mkdirSync(path.join(DIR, j.upload), { recursive: true });
    fs.writeFileSync(sentFile(j), buf);
    await store.putBuffer(`bulk/${j.upload}/sent-${j.id}.json`, buf, 'application/json');
    j.sentRows = [...sent.keys()].sort((x, y) => x - y);
    await persist(j, true);
    return true;
  } catch (e) { console.warn('[bulk] sent record', j.id, e.message); return false; }
}
// 이 파일에 「마지막으로 나간 내용」 으로 넣을 행: 나간 적이 있는데 이번에 지금 내용으로 채우지 않는 행 (다시 열림 · 뺌 · 그 BU 가 다시 잠김 …)
const keptOf = (j, sent, now) => { const live = new Set(j.items.map((it) => it.row)); return new Map([...sent].filter(([row]) => live.has(row) && !now.has(row))); };
// 결과 엑셀 = 올린 파일 + (빼지 않은) 채운 행. 뺀 행은 원래 내용 그대로
async function writeResult(j, texts) {
  assertSeparateColumns(j);
  const up = await readUpload(j.upload);
  if (!up) throw new Error('uploaded file expired');
  const wb = await xlsx.load(up.buf);
  const sheet = wb.sheets.find((x) => x.path === j.sheet);
  if (!sheet) throw new Error('sheet not found');
  let n = 0;
  const resultRows = {};
  for (const it of j.items) {
    if (it.status !== 'ok' || excluded(it) || (j.check && incompletePdp(it)) || !texts.has(it.row)) continue;
    if (j.check) {
      if (digest(texts.get(it.row)) !== it.contentDigest) continue;
      resultRows[it.row] = { hash: it.hash, contentDigest: it.contentDigest };
    }
    it.prevLen = String((sheet.rows.get(it.row) || new Map()).get(j.descCol) || '').trim().length;
    wb.setCell(j.sheet, it.row, j.descCol, texts.get(it.row));
    n++;
  }
  for (const x of j.skus || []) if (j.skuCol) wb.setCell(j.sheet, x.row, j.skuCol, x.sku);
  const buf = await wb.save();
  if (j.check && !(await workbookMatches(j, buf, resultRows))) throw new Error('Written PDP cells differ from review');
  fs.mkdirSync(path.join(DIR, j.upload), { recursive: true });
  fs.writeFileSync(path.join(DIR, j.upload, `result-${j.id}.xlsx`), buf);
  await store.putBuffer(`bulk/${j.upload}/result-${j.id}.xlsx`, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').catch(() => {});
  if (j.check) { j.resultDigest = digest(buf); j.resultRows = resultRows; }
  return n;
}
// Check · Review 화면의 버튼 — 한 제품(같은 제품의 여러 행)에 한 번: ok(승인 → 승인 기록 via 'bulk' + 본 이미지 해시) ·
//   changes(수정 요청 — 승인 기록 'changes_requested' + 사유 · PDP 위치, 이번 엑셀엔 원래 내용 그대로) ·
//   remove(이번 엑셀에서 빼기 — 그 행들은 원래 내용 그대로) · undo(뺌 · 수정 요청 되돌리기 → 대기) · retry(다시 준비)
//   수정 요청한 것을 승인하면 다시 엑셀에 넣고 승인한다 (뺀 것은 되돌리기 먼저). 결정은 모두 review-log.js 에 (meta: { via, share, comment, pos })
function clearConfirmation(it) {
  it.check = null;
  delete it.checkedHash;
  delete it.checkedChannel;
  delete it.checkedContentDigest;
  delete it.checkedBy;
  delete it.checkedOrg;
  delete it.checkedAt;
  delete it.removedBy; delete it.removedOrg; delete it.removedAt;
  delete it.checkedSelf;
  delete it.checkList;   // 승인 체크리스트 (2026-12-02) — 내용이 바뀌면(다시 준비 · stale) 같이 지운다
  delete it.checkMode;
}
// Review complete 체크리스트 (2026-12-08 장혁: 체크는 한 번만 — 리뷰를 끝내고 받기 전에): 네 항목을 모두 체크해야 기록한다.
//   작업에 한 줄 j.finalCheck { by, at, via, items } + 결정 기록 'final_check'. 제품별 승인에는 더 묻지 않는다
// BU 별 (2026-12-10 장혁 — BU 마다 승인자가 다르다): meta.bu 가 있으면 그 BU 의 제품이 모두 끝났을 때(승인 · 빼기) 그 BU 한 번 → j.buChecks[bu]
const buOf = (it) => groupOf(it).dv || 'Other';
function buUnits(j, bu) { return units(j.items.filter((it) => buOf(it) === bu)).filter((u) => !noDecision(u)); }   // 정할 것이 없는 제품(내용 없음 · 시스템 보류)은 BU 의 제품 수에 없다
function finalCheck(j, list, by, meta = {}) {
  const CL = require('./bulk/review-checklist');
  if (!CL.complete(list)) return Promise.resolve({ status: 400, error: 'Check every item first', code: 'checklist_incomplete', missing: CL.missing(list) });
  if (meta.bu != null) return buCheck(j, String(meta.bu).slice(0, 20), list, by, meta);
  return transact(j, async () => {
    j.finalCheck = { by: String(by || '').trim().slice(0, 120), ...(meta.org ? { org: String(meta.org || '').slice(0, 60) } : {}), at: Date.now(), via: meta.via === 'share' ? 'share' : 'direct', items: CL.clean(list) };
    await persist(j, true);
    require('./review-log').append([{ job: j.id, rows: [], channel: j.channel, action: 'final_check', by: j.finalCheck.by, org: meta.org, actor: meta.actor || null, via: j.finalCheck.via, share: meta.share, checklist: j.finalCheck.items }])
      .catch(e => console.warn('[bulk] review log', j.id, e.message));
    return { ok: true };
  });
}
function buCheck(j, bu, list, by, meta) {
  const CL = require('./bulk/review-checklist');
  const us = buUnits(j, bu);
  if (!us.length) return Promise.resolve({ status: 400, error: 'unknown BU', code: 'unknown_bu' });
  if (us.some(reviewLeft(j))) return Promise.resolve({ status: 409, error: 'This BU still has products to review', code: 'bu_not_done' });   // BU 잠금(buState)과 같은 기준
  return transact(j, async () => {
    j.buChecks = j.buChecks || {};
    if (j.buChecks[bu]) return { ok: true };   // 한 번만 — 확인한 BU 는 다시 남기지 않는다
    j.buChecks[bu] = { by: String(by || '').trim().slice(0, 120), ...(meta.org ? { org: String(meta.org).slice(0, 60) } : {}), at: Date.now(), via: meta.via === 'share' ? 'share' : 'direct', n: us.length, items: CL.clean(list) };
    await persist(j, true);
    require('./review-log').append([{ job: j.id, rows: [], channel: j.channel, action: 'final_check', bu, n: us.length, by: j.buChecks[bu].by, org: meta.org, actor: meta.actor || null, via: j.buChecks[bu].via, share: meta.share, checklist: j.buChecks[bu].items }])
      .catch(e => console.warn('[bulk] review log', j.id, e.message));
    return { ok: true };
  });
}
// As is description (2026-12-08): 올린 엑셀(source.xlsx) 그 행의 설명 칸 원문 — 이 작업의 행만 · 읽기만 (최근 5개 작업만 기억)
const asisCache = new Map();
async function asisOf(j, row) {
  if (!Number.isInteger(row) || !j.items.some((x) => x.row === row)) return { status: 404, error: 'row not found' };
  let cells = asisCache.get(j.id);
  if (!cells) {
    const up = await readUpload(j.upload);
    const sheet = up && (await xlsx.load(up.buf)).sheets.find((s) => s.path === j.sheet);
    if (!sheet) return { status: 404, error: 'original file unavailable', code: 'no_source' };
    // 원래 설명 칸만 — 글과 설명 안의 이미지 (Shopee 줄마다 주소 · Lazada · TikTok <img>). 갤러리 이미지 칸은 보여 주지 않는다 (2026-12-09 장혁)
    cells = new Map(j.items.map((x) => [x.row, String((sheet.rows.get(x.row) || new Map()).get(Number(j.descCol)) || '')]));
    asisCache.set(j.id, cells);
    while (asisCache.size > 5) asisCache.delete(asisCache.keys().next().value);
  }
  return { row, text: cells.get(row) || '' };
}
function checkAction(j, rows, action, by, override, reviewed, meta = {}) {
  return transact(j, async () => {
    const r = await checkActionNow(j, rows, action, by, override, reviewed, meta);
    if (r && r.ok) logDecision(j, j.items.filter(x => rows.includes(x.row)), action, by, meta);
    return r;
  });
}
const LOG_ACTION = { ok: 'approve', changes: 'request_changes', remove: 'remove', undo: 'restore', retry: 'retry' };
function logDecision(j, its, action, by, meta) {
  require('./review-log').append(units(its).map(u => ({ job: j.id, rows: u.map(x => x.row), slug: u[0].bundle ? '' : u[0].slug,
    slugs: u[0].bundle ? u[0].bundle.map(x => x.slug).filter(Boolean) : [], model: u[0].model || u[0].title || '', channel: j.channel,
    action: LOG_ACTION[action], by, org: meta.org, actor: meta.actor || null, via: meta.via || 'direct', self: action === 'ok' && !!meta.self, share: meta.share, comment: action === 'changes' ? meta.comment : '', pos: action === 'changes' ? meta.pos : null,
    ...(action === 'ok' && meta.checked ? { check: meta.checked.mode, checklist: meta.checked.list } : {}),
    annotations: action === 'changes' ? meta.annotations : null })))
    .catch(e => console.warn('[bulk] review log', j.id, e.message));
}
// 편집본을 저장한 사람 (2026-12-10, edits.js meta.by · org) — 화면 「Edited」 옆 「Made by」. 예전 편집본은 null
const edBy = (ed) => (ed && ed.by ? { by: ed.by, org: ed.org || '', at: ed.at || 0 } : null);
async function checkActionNow(j, rows, action, by, override, reviewed, meta) {
  {
    const its = j.items.filter(x => rows.includes(x.row));
    if (!j.check || !its.length) return { error: 'not found', status: 404 };
    if (j.status !== 'ready') return { error: 'job is not ready', status: 409 };
    // 자동 재시도 중이어도 '빼기'는 된다 (2026-11-28) — 기다리지 않고 나머지만 받게. 뒤의 재시도는 뺀 것을 건드리지 않는다
    if (its.some(it => reviewWrites.has(it) || it.status === 'working' || (it.retrying && action !== 'remove'))) {
      return { error: 'already preparing', status: 409 };
    }
    if (action === 'ok' && its.some(missLeft)) return { error: 'What was added is not in the PDP yet. Try again or undo it first.', status: 409, code: 'add_left' };
    const approvals = require('./approvals');
    const slugsOf = list => [...new Set(list.filter(it => !it.bundle && it.slug).map(it => it.slug))];
    if (action === 'ok') {
      if (its.some(it => {
        const seen = reviewed?.[it.row];
        return !it.hash || !it.contentDigest || seen?.hash !== it.hash || seen?.contentDigest !== it.contentDigest;
      })) return { error: 'The PDP changed. Review it again before confirming.', status: 409, code: 'review_changed' };
      // 승인 체크리스트 (2026-12-02, bulk/review-checklist.js): 보냈으면 모두 체크해야 한다 → 항목별 true + 확인 방식(개별 single · 일괄 bulk).
      //   안 보낸 승인(받기 전 한 번에 확인 · 이 기능 전)은 '체크 기록 없음'으로 남는다
      const CL = require('./bulk/review-checklist');
      if (meta.checklist != null && !CL.complete(meta.checklist)) return { error: 'Check every item before approving', status: 400, code: 'checklist_incomplete', missing: CL.missing(meta.checklist) };
      meta.checked = meta.checklist != null ? { list: CL.clean(meta.checklist), mode: meta.checkMode === 'bulk' ? 'bulk' : 'single' } : null;
      // 수정 요청한 것을 승인: 먼저 엑셀에 다시 넣는다 (그 행의 결과 칸 · 증명을 같이 다시 쓴다). 뺀 것은 되돌리기(undo)를 먼저 — 그대로 409
      const back = its.filter(it => it.status === 'ok' && it.check === 'changes');
      // 주석은 '해결됨'으로 남긴다 (다시 열면 회색 마커)
      if (back.length) await commitRows(j, back.map(it => ({ it, apply: staged => { clearConfirmation(staged); if (staged.change) staged.change = { ...staged.change, resolvedAt: Date.now(), resolvedBy: String(by || '').slice(0, 120) }; } })));
      const left = its.filter(it => included(it) && specLeftOut(j, it));
      if (left.length) await commitRows(j, left.map(it => ({ it, apply: () => {} })));
      if (its.some(it => !included(it) || incompletePdp(it) || !isCurrentRow(j, it)) || !(await resultBytes(j))) {
        return { error: 'Review the actual Excel PDP before including this item', status: 409 };
      }
      const who = String(by || '').slice(0, 120), org = String(meta.org || '').slice(0, 60), stamped = new Map();   // org: 소속 한 줄 (2026-12-10 — 화면 「Reviewed by」)
      if (approvals.gateOn()) {
        const hashes = new Map();
        for (const it of j.items.filter(x => included(x) && !x.bundle && x.slug)) {
          if (hashes.has(it.slug) && hashes.get(it.slug) !== it.hash) hashes.set(it.slug, null);
          else hashes.set(it.slug, it.hash);
        }
        if (its.some(it => !it.bundle && hashes.get(it.slug) === null)) {
          return { error: 'Prepare the rows for this product together before confirming', status: 409 };
        }
      }
      for (const it of its) {
        if (!it.bundle && it.slug && stamped.get(it.slug) !== it.hash) {
          stamped.set(it.slug, it.hash);
          const prior = approvals.status(it.slug);
          const hashes = prior.status === 'approved' ? prior.hashes : null;
          approvals.write(it.slug, { state: 'approved', by: who, org, self: !!meta.self, via: meta.via === 'share' ? 'share' : meta.via === 'admin_override' ? 'admin_override' : override ? 'bulk-override' : 'bulk',
            hashes: { ...hashes, [j.channel]: it.hash }, checklist: meta.checked && meta.checked.list, check: meta.checked && meta.checked.mode });
        }
        Object.assign(it, { check: 'ok', checkedBy: who, checkedAt: Date.now(), ...(org ? { checkedOrg: org } : {}),
          checkedHash: it.hash, checkedChannel: j.channel, checkedContentDigest: it.contentDigest });
        if (meta.self) it.checkedSelf = true; else delete it.checkedSelf;   // 본인 승인 (만든 사람 = 승인자) — Review 목록에 표시
        if (meta.checked) Object.assign(it, { checkList: meta.checked.list, checkMode: meta.checked.mode });
        else { delete it.checkList; delete it.checkMode; }
      }
    } else if (action === 'remove') {
      const rm = { removedBy: String(by || '').slice(0, 120), removedAt: Date.now(), ...(meta.org ? { removedOrg: String(meta.org || '').slice(0, 60) } : {}) };   // 뺀 사람 (2026-12-10)
      await commitRows(j, its.map(it => ({ it, apply: staged => { clearConfirmation(staged); staged.check = 'removed'; Object.assign(staged, rm); delete staged.retrying; delete staged.redo; } })));
      return { ok: true };
    } else if (action === 'changes') {   // 수정 요청 (Review, 2026-12-01): 사유 · PDP 위치는 없어도 된다
      // annotations: PDP 위 주석 (번호 · 위치 · 댓글, review-log cleanAnnotations) — 다시 열면 마커로
      const cleanAnn = require('./review-log').cleanAnnotations;
      const who = String(by || '').slice(0, 120), note = { comment: String(meta.comment || '').slice(0, 2000), pos: require('./review-log').cleanPos(meta.pos),
        annotations: cleanAnn(meta.annotations), by: who, ...(meta.org ? { org: String(meta.org || '').slice(0, 60) } : {}), at: Date.now(), via: String(meta.via || 'direct').slice(0, 20) };
      // append (2026-12-24): LG.com 캡처에서 찾은 누락 하나를 요청에 더한다 — 이미 있는 요청(아직 고치지 않은 것)은 그대로 두고
      const noteOf = (it) => { const c = meta.append && it.check === 'changes' && it.change && !it.change.fixedAt ? it.change : null; return c ? { ...note, comment: note.comment || c.comment || '', pos: note.pos || c.pos, annotations: cleanAnn([...(c.annotations || []), ...note.annotations]) } : note; };
      const asked = new Map(its.map((it) => [it.slug, noteOf(it)]));
      await commitRows(j, its.map(it => ({ it, apply: staged => { clearConfirmation(staged); staged.check = 'changes'; staged.change = asked.get(it.slug); delete staged.retrying; delete staged.redo; } })));
      for (const slug of slugsOf(its)) approvals.write(slug, { state: 'changes_requested', by: who, org: note.org || '', via: note.via === 'share' ? 'share' : 'bulk', comment: asked.get(slug).comment, pos: asked.get(slug).pos, annotations: asked.get(slug).annotations });
      return { ok: true };
    } else if (action === 'undo') {   // 되돌리기 (검수 화면 · 공유 링크 Undo) — 승인 · 수정 요청 · 빼기 모두 다시 검토할 것(Pending)으로 (2026-12-10 장혁님: 언제든)
      //   수정 요청 되돌리기 = 요청 철회: 요청 내용은 결정 기록(History)에만 남고 행에서는 지운다 → 에디터 할 일에서 빠진다
      //   승인 되돌리기: 이 채널 승인 기록을 거둔다 (같은 작업에 같은 제품의 다른 승인 행이 남으면 그대로). 이미 받은 엑셀에 나간 내용은 그대로(exported) — 그 BU 는 다시 끝나야 받기가 열린다
      if (its.some(it => it.check !== 'ok' && !excluded(it))) return { error: 'nothing to undo', status: 409, code: 'not_decided' };
      const wasChanges = slugsOf(its.filter(it => it.check === 'changes')), wasOk = its.filter(it => it.check === 'ok' && !it.bundle && it.slug);
      await commitRows(j, its.map(it => ({ it, apply: staged => { if (staged.check === 'changes') delete staged.change; clearConfirmation(staged); } })));
      for (const slug of wasChanges) if (approvals.status(slug).status === 'changes_requested') approvals.write(slug, { state: 'pending' });
      for (const it of wasOk) if (!j.items.some(x => x.slug === it.slug && x.check === 'ok')) approvals.revoke(it.slug, j.channel, it.hash);
      return { ok: true };
    } else if (action === 'retry') {
      for (const it of its) { clearConfirmation(it); it.status = 'working'; reviewWrites.add(it); }
      await persist(j, true);
      redoAll(j, its).catch(e => console.warn('[bulk] check redo', j.id, rows.join(','), e.message));
      return { ok: true };
    } else return { error: 'unknown action', status: 400 };
    await persist(j, true);
    return { ok: true };
  }
}

// The caller holds the per-job transaction. Stage row changes while storage awaits,
// then publish the row state and the proof for the workbook in the same turn.
async function commitRows(j, updates) {
  const texts = await loadTexts(j);
  const staged = { ...j, items: j.items.map(it => ({ ...it })) };
  for (const { it, text, apply } of updates) {
    const other = staged.items.find(x => x.row === it.row);
    apply(other);
    if (text !== undefined) texts.set(it.row, text);
  }
  await saveTexts(staged, texts, true);
  await writeResult(staged, texts);
  await persist(staged, true);
  for (const { it: item } of updates) {
    const other = staged.items.find(x => x.row === item.row);
    for (const k of Object.keys(item)) if (!Object.hasOwn(other, k)) delete item[k];
    Object.assign(item, other);
  }
  j.resultDigest = staged.resultDigest;
  j.resultRows = staged.resultRows;
}
function commitRender(j, items, c, ai, opt = {}) {
  return transact(j, () => commitRows(j, items.map(it => ({
    it, text: c.text, apply: staged => {
      const out = staged.check === 'removed';   // 재시도가 끝나기 전에 뺀 것은 뺀 채로
      const asked = opt.keep && staged.check === 'changes';   // 빠진 것을 넣고 다시 준비 (missingAdd): 남은 수정 요청은 그대로
      clearConfirmation(staged);
      if (asked) staged.check = 'changes';
      if (out) staged.check = 'removed';
      // Fix 저장 뒤 다시 준비 (2026-12-08): 수정 요청 상태 · 주석은 그대로 + 고친 시각 — Review 에서 다시 본다
      if (opt.fixed && !out) { staged.check = 'changes'; staged.change = { ...(staged.change || {}), fixedAt: opt.fixed.at, fixedBy: opt.fixed.by || '', ...(opt.fixed.org ? { fixedOrg: opt.fixed.org } : {}) }; delete staged.fixErr; }
      if (opt.fixed && staged.fixUndo) staged.fixUndo = { ...staged.fixUndo, digest: digest(c.text) };   // 되돌릴 때 이 내용 그대로인지 본다
      Object.assign(staged, { status: 'ok', error: '', images: c.images, allImages: c.allImages,
        chars: c.text.length, summaryErr: c.summaryErr || '', audit: c.audit || null, imgs: c.urls || [], unified: c.unified === true,
        hash: c.hash || '', contentDigest: digest(c.text), ai: JSON.parse(JSON.stringify(ai)) });
      if (c.outImgs) staged.outImgs = c.outImgs; else delete staged.outImgs;
      addedAt(staged, c);
      delete staged.missErr; if (!staged.fixing) delete staged.missing;
      staged.flags = flagsFor(j, staged, c);
    },
  })))).then((v) => { noteRow(j, items, c.text); return v; });
}
// 자동 재시도 (2026-11-27): 작업이 끝난 뒤 뒤에서 — 사람은 결과를 바로 보고, 고쳐지면 그 제품이 '준비됨'으로 옮겨 간다
const retryingJobs = new Set();
function kickRetries(j) {
  if (!j.check || retryingJobs.has(j.id)) return;
  const its = j.items.filter((x) => x.retrying && (x.status === 'ok' || x.status === 'failed'));
  if (!its.length) return;
  retryingJobs.add(j.id);
  return Promise.all(units(its).map(([it, ...same]) => retryLater(j, it, same)))
    .finally(() => retryingJobs.delete(j.id));
}
async function retryLater(j, it, same) {
  const cr = require('./crawler-routes'), all = [it, ...same];
  for (;;) {
    if (all.every((x) => x.check === 'removed')) break;   // 사람이 이번 엑셀에서 뺐으면 그만
    const plan = fixPlan(it, it.ai); if (!plan) break;
    const doCrawl = plan.crawl && (it.crawls || 0) < crawlsFor(it, it.ai), doDraw = plan.draw && (it.tries || 0) < drawsFor(it.ai);
    const doFetch = !doCrawl && !doDraw && plan.fetch && (it.fetches || 0) < FETCH_GAP.length;
    if (doFetch) { await refetch(j, it, all); continue; }
    if (!doCrawl && !doDraw) break;
    // 화면에 무엇을 다시 하는지 알린다 (2026-11-28): 'crawl' lg.com 에서 다시 크롤 · 'draw' PDP 를 다시 그림 — 문제는 it.ai 그대로
    await transact(j, async () => { for (const x of all) x.redo = doCrawl ? 'crawl' : 'draw'; await persist(j, true); });
    if (doCrawl && CRAWL_GAP[it.crawls || 0]) await sleep(CRAWL_GAP[it.crawls || 0]);   // 기다리는 동안은 자리를 잡지 않는다
    await require('./proc-slot').waitQuiet(30 * 1000, 10 * 60 * 1000);   // 서버가 자원 부족에서 잠잠해진 뒤 (2026-12-07)
    await retrySlot(async () => {
      try {
        if (doCrawl) {   // 누락이면 크롤 시점과 상관없이 force 로 — 간격을 두고 (화면은 기다리지 않는다, 뒤에서)
          const k = it.crawls || 0;
          await transact(j, async () => {
            for (const x of all) x.crawls = k + 1;
            await persist(j, true);
          });
          const targets = !crawlOther(it, it.ai) && it.ai.some(cmpOnly) ? cmpParts(it, it.ai).map((x) => x.url)   // 스펙 비교만: 승인된 제품은 뺌 (크롤 직전에 읽음)
            : it.bundle ? (it.ai.find(x => x.k === 'spec')?.crawlParts || []).map(part => it.bundle[part - 1]?.url).filter(Boolean) : [it.url];
          for (const url of new Set(targets)) {
            await crawlSlot(() => cr.crawl(url, { force: true, base: j.base, prio: 1, from: fromOf(j) }), undefined, { url, j }).catch((e) => console.warn('[bulk] check auto crawl', it.slug, e.message));
          }
          catalog.invalidate();
        }
        if (doDraw) await transact(j, () => { const tries = (it.tries || 0) + 1; for (const x of all) x.tries = tries; });
        const base = await baseOf(j, it);
        const c = await contentSlot(async () => (it.bundle ? contentForBundle(j.channel, it, it.bundleTitle, { fresh: true, check: j.check, keep: it.keep, out: it.outImgs, base }) : contentFor(j.channel, it.url, { fresh: true, check: j.check, keep: it.keep, out: it.outImgs, bg: 2, base, desc: descOf(it), withHidden: await rowHasHidden(it) })));
        if (c.text.length > CELL_MAX) throw new Error(`too long for one Excel cell (${c.text.length} chars)`);
        const ai = await checksOf(j, it, c);
        if (!retryable({ ...it, status: 'ok' }, ai)) await settleImg(ai);   // 마지막이면 lg.com 원본도 확인
        await commitRender(j, all, c, ai);
        for (const x of all) require('./slice-preview').ensure(x.imgs).catch(() => {});
      } catch (e) {
        console.warn('[bulk] check auto retry', j.id, it.slug, it.crawls || 0, it.tries || 0, e.message);
        const fk = failKind(e);
        if (it.status === 'failed') await transact(j, () => { for (const x of all) Object.assign(x, { error: String(e.message || e).slice(0, 300), sys: fk.sys ? fk.code : undefined }); });
        noteRow(j, all, undefined, e);
      }
    }, j.id);
    await transact(j, () => persist(j, true));
  }
  await giveUpFetch(j, it, all);
  // 다시 크롤해도 스펙 비교 기준이 없음: 어드민 · 로그에만 (작업 기록 it.cmpGaveUp · 서버 로그) — 화면은 시스템 상태 한 줄
  const cmp = (it.ai || []).find(cmpOnly);
  if (cmp && !it.crawls && !all.every((x) => x.check === 'removed')) await transact(j, () => noteCmpSkip(j, it, it.ai));   // 승인돼 있어 크롤하지 않음
  if (cmp && !it.cmpGaveUp && !all.every((x) => x.check === 'removed')) {
    console.warn('[bulk] spec compare gave up', j.id, it.slug, `crawls ${it.crawls || 0}`, (cmp.issues || []).map((x) => x.model).filter(Boolean).join(' '));
    await transact(j, () => { for (const x of all) x.cmpGaveUp = Date.now(); });
  }
  // 다시 해도 남은 시스템 항목(요약 등)은 '받지 못함'으로 끝낸다 — 화면은 시스템 상태 한 줄, 'AI 확인 필요'에는 넣지 않는다
  await transact(j, async () => { for (const x of all) { delete x.retrying; delete x.redo; for (const r of x.ai || []) if (r.sys && !r.ok && !r.gaveUp) r.gaveUp = true; } await persist(j, true); });
}
// 서버가 못 받은 lg.com 이미지 (2026-12-07): 간격(FETCH_GAP)을 두고 사본으로 다시 받기 → 다 받아지면(또는 lg.com 에 없음) 다시 그리기.
//   기다리는 동안 화면은 '준비 중'(redo 'fetch') — 제작자가 정할 것이 아니다. 받기는 가볍다(사본 · 같은 주소는 한 번) — 그리기만 retrySlot
async function refetch(j, it, all) {
  const k = it.fetches || 0, row = (it.ai || []).find((x) => x.k === 'fetch') || { src: [] };
  await transact(j, async () => { for (const x of all) { x.redo = 'fetch'; x.fetches = k + 1; } await persist(j, true); });
  await sleep(Math.round(FETCH_GAP[k] * (0.75 + Math.random() * 0.5)));   // 흔들기 (H16): 140개가 같은 순간 lg.com 에 가지 않게
  if (all.every((x) => x.check === 'removed')) return;
  // 한 번에 FETCH_CONC 개 제품만 받고, 막힘(COOL)이면 풀릴 때까지 기다렸다 (image-cache settle)
  const failed = (await fetchSlot(() => imgCache().settle(row.src || [], 60 * 1000))).fail;
  const log = { at: Date.now(), try: k + 1, n: (row.src || []).length, failed: failed.length, err: failed[0] ? failed[0].err : '' };
  await transact(j, () => { for (const x of all) x.fetchLog = [...(x.fetchLog || []), log].slice(-FETCH_GAP.length); });
  if (failed.length) { console.warn('[bulk] lg.com image fetch retry', j.id, it.slug, `${k + 1}/${FETCH_GAP.length}`, `${failed.length}/${log.n}`, log.err); return; }
  await retrySlot(async () => {
    try {
      const base = await baseOf(j, it);
      const c = await contentSlot(async () => (it.bundle ? contentForBundle(j.channel, it, it.bundleTitle, { fresh: true, check: j.check, out: it.outImgs, base }) : contentFor(j.channel, it.url, { fresh: true, check: j.check, bg: 2, out: it.outImgs, base, desc: descOf(it), withHidden: await rowHasHidden(it) })));
      if (c.text.length > CELL_MAX) throw new Error(`too long for one Excel cell (${c.text.length} chars)`);
      await commitRender(j, all, c, await checksOf(j, it, c));
      for (const x of all) require('./slice-preview').ensure(x.imgs).catch(() => {});
    } catch (e) { console.warn('[bulk] lg.com image redraw', j.id, it.slug, e.message); }
  }, j.id);
  await transact(j, () => persist(j, true));
}
// 끝까지 못 받음: 'fetch' 행을 받기 막음(blocked)으로 — 빈칸 있는 PDP 를 엑셀에 넣지 않는다. 제작자용 '빠진 이미지'가 아니라 시스템 상태 한 줄 (화면 w_fetch)
//   어드민용 기록: 서버 로그 + 작업 기록의 it.fetchLog (시도마다 시각 · 못 받은 수 · 오류)
async function giveUpFetch(j, it, all) {
  const row = (it.ai || []).find((x) => x.k === 'fetch' && !x.ok);
  if (!row || row.gaveUp || all.every((x) => x.check === 'removed')) return;
  console.warn('[bulk] lg.com image fetch gave up', j.id, it.slug, `tries ${it.fetches || 0}`, `images ${row.n}`, (row.src || []).slice(0, 3).join(' '));
  await transact(j, async () => {
    for (const x of all) { const r = (x.ai || []).find((y) => y.k === 'fetch'); if (r) Object.assign(r, { gaveUp: true, blocked: true }); }
    await persist(j, true);
  });
}
async function redoAll(j, its) {
  await Promise.all(units(its).map(([first, ...rest]) => redo(j, first, rest)));
}
// 다시 준비 (사람이 누름): 다시 크롤 → 내용 → AI 체크(자동 재시도 없이) → 엑셀 다시
async function redo(j, it, same = []) {
  const cr = require('./crawler-routes');
  // 서버가 못 만든 행(시스템 보류)의 '다시 준비' (2026-12-07): 크롤이 문제였을 때만 다시 크롤 — 그 밖(자원 · 생성 · 받기)은 줄 서서 다시 만들기만
  const sysCode = sysOf(it) || ((it.ai || []).find((a) => !a.ok && a.sys && a.blocked) || {}).code || ((it.ai || []).some((a) => !a.ok && a.sys && a.blocked) ? 'other' : '');
  const crawled = !it.bundle && it.slug && fs.existsSync(path.join(OUT_DIR(), it.slug, 'mirror.json'));
  const recrawl = !sysCode || !crawled || sysCode === 'crawl' || sysCode === 'no_crawl';
  try {
    const targets = it.bundle ? it.bundle.map(x => x.url).filter(Boolean) : [it.url];
    if (recrawl) for (const url of new Set(targets)) await crawlSlot(() => cr.crawl(url, { force: true, base: j.base, prio: 1, from: fromOf(j) }), undefined, { url, j });
    catalog.invalidate();
    // 사람이 누른 다시 준비도 같은 줄에 (서버 전체 동시 실행 상한 — 띄우다 실패하지 않게)
    const base = await baseOf(j, it);
    const c = await contentSlot(async () => (it.bundle ? contentForBundle(j.channel, it, it.bundleTitle, { check: j.check, keep: it.keep, out: it.outImgs, base }) : contentFor(j.channel, it.url, { check: j.check, keep: it.keep, out: it.outImgs, bg: 0, base, desc: descOf(it), withHidden: await rowHasHidden(it) })));
    if (c.text.length > CELL_MAX) throw new Error(`too long for one Excel cell (${c.text.length} chars)`);
    const ai = await checksOf(j, it, c);
    await commitRender(j, [it, ...same], c, ai);
    // 서버가 못 받은 이미지가 있으면 사람이 누른 '다시 준비'도 뒤에서 이어서 받는다 (자동 재시도와 같은 규칙)
    if (ai.some((x) => x.k === 'fetch')) {
      await transact(j, () => { for (const x of [it, ...same]) { x.retrying = 1; x.fetches = 0; delete x.fetchLog; } });
      retryLater(j, it, same).catch((e) => console.warn('[bulk] lg.com image retry', j.id, it.slug, e.message));
    }
  } catch (e) {
    await transact(j, () => {
      // 다시 준비가 서버 쪽 이유로 실패했으면 시스템 상태 (sys) — 제작자에게 '만들지 못함'으로 보이지 않게
      const fk = failKind(e);
      for (const x of [it, ...same]) Object.assign(x, { status: x.error && !x.imgs ? 'failed' : 'ok',
        unified: false, ai: [...(x.ai || []).filter(y => y.k !== 'redo'), { k: 'redo', ok: false, msg: String(e.message || e).slice(0, 200), ...(fk.sys ? { sys: true, gaveUp: true, blocked: true, code: fk.code } : {}) }] });
    });
    noteRow(j, [it, ...same], undefined, e);
  }
  await transact(j, async () => { for (const x of [it, ...same]) reviewWrites.delete(x); await persist(j, true); });
}

// ── Fix = Build (2026-12-08 장혁 결정) ──
//   Review 에서 수정 요청한 제품을 빌더에서 고치고 [Save] → 편집본 저장 → 다시 크롤 없이 다시 준비(슬라이스 · 엑셀 칸) →
//   그 행은 Fixed (change.fixedAt — 수정 요청 상태는 그대로, Review 맨 위에서 다시 본다). 승인하면 주석 '해결됨' · 다시 요청하면 Changes requested.
//   다시 준비가 실패하면 Fixed 가 아니라 '다시 시도'(fixErr — 원문 오류는 로그에만, #178). 승인 · 뺀 · 대기 행은 저장을 받지 않는다.
//   상태: changes · fixing(다시 준비 중) · fixed · retry · approved · removed (대기 = pending 은 Fix 목록에 없다)
const fixingNow = (x) => !!x.fixing && reviewWrites.has(x);   // 재시작 뒤 남은 fixing 은 '다시 시도'로
function fixState(u) {
  const it = u[0];
  if (it.check === 'removed') return 'removed';
  if (it.check === 'ok') return 'approved';
  if (it.check !== 'changes') return 'pending';
  if (u.some(fixingNow)) return 'fixing';
  if (u.some((x) => x.fixErr || x.fixing)) return 'retry';
  return it.change && it.change.fixedAt ? 'fixed' : 'changes';
}
function fixView(j) {
  const out = [];
  for (const u of units(j.items)) {
    const state = fixState(u);
    if (state === 'pending') continue;
    const it = u[0], c = it.change || null;
    out.push({ row: it.row, rows: u.map((x) => x.row), model: it.model || it.title || '', ...groupOf(it), bundle: !!it.bundle, url: it.bundle ? '' : it.url || '', state,
      change: c ? { comment: c.comment || '', annotations: c.annotations || [], by: c.by || '', org: c.org || '', at: c.at || 0, fixedAt: c.fixedAt || 0, fixedBy: c.fixedBy || '', fixedOrg: c.fixedOrg || '', resolvedAt: c.resolvedAt || 0 } : null,
      checkedBy: it.check === 'ok' ? it.checkedBy || '' : '', checkedOrg: it.check === 'ok' ? it.checkedOrg || '' : '', checkedAt: it.check === 'ok' ? it.checkedAt || 0 : 0,
      ...(state === 'retry' ? { fixErr: { sys: true, code: (it.fixErr && it.fixErr.code) || 'other' } } : {}), ...(!it.bundle && undoOf(u) ? { undo: { id: it.fixUndo.id, at: it.fixUndo.at, by: it.fixUndo.by } } : {}) });
  }
  return { v: version(j.id), status: j.status, channel: j.channel, country: countryOf(j), units: out };
}
// ── 빠진 것 넣기 (2026-12-24) ──
//   검토하는 사람이 LG.com 캡처에서 찾은 누락 → 그 자리의 글 · 그림을 PDP 의 섹션 하나로 넣는다 (shared/pdp-missing.js). 자동 체크가 못 잡은 것도 사람이 바로 채울 수 있게.
//   저장은 빌더 편집본(edits.js) — 편집본이 없던 제품은 지금 만든 HTML 에 넣은 것이 편집본이 된다. 그 뒤 크롤 없이 다시 준비 (Fix 저장과 같다).
//   승인은 사람이 다시 본 뒤에: 넣은 제품은 대기로 돌아온다 (수정 요청 중이면 그 요청은 남는다). 준비하는 동안 또 넣거나 되돌려도 된다 — 끝나기 전에 한 번 더 그린다.
//   행의 added: [{ id, box(캡처의 네모), text, img, by, org, at, regions(PDP 그림에서의 자리 — 그려진 뒤) }]. 실패하면 missErr — 넣은 것은 저장돼 있고, 다시 시도(missingRetry)하거나 되돌릴 때까지 승인할 수 없다.
const missRuns = new Map();
const missKey = (j, u) => `${j.id}|${u[0].row}`;
const missDone = (it, id) => ((it.change && it.change.annotations) || []).find((a) => a.lg && (id ? a.lg.done === id : !a.lg.done));
/** 그린 뒤: 넣은 것이 PDP 그림의 어디에 있는지. 빌더에서 지웠으면 기록도 뺀다 */
function addedAt(it, c) {
  if (!it.added || !c.sections) return;
  it.added = it.added.filter((a) => !a.regions || c.sections['clia:' + a.id]).map((a) => (c.sections['clia:' + a.id] ? { ...a, regions: c.sections['clia:' + a.id] } : a));
  if (!it.added.length) delete it.added;
}
function missDeny(j, u) {
  if (!u || !j.check) return { status: 404, error: 'row not found' };
  if (j.status !== 'ready') return { status: 409, error: 'job is not ready', code: 'not_ready' };
  const it = u[0];
  if (it.bundle) return { status: 409, error: 'not for bundles', code: 'bundle' };
  if (it.check === 'removed') return { status: 409, error: 'this product was left out', code: 'removed' };
  if (it.check === 'ok') return { status: 409, error: 'approved products cannot be edited', code: 'approved' };
  if (missRuns.has(missKey(j, u))) return null;
  if (u.some((x) => reviewWrites.has(x) || x.status !== 'ok' || x.retrying)) return { status: 409, error: 'already preparing', code: 'busy' };
  return null;
}
/** x: { id, box, text, head, img, after, view, ann(수정 요청의 그 항목을 넣는 것이면 n), other(다른 마켓플레이스에 함께 — 이미 있으면 넣지 않는다) } */
async function missingAdd(j, row, x, who = {}) {
  const M = require('./shared/pdp-missing'), E = require('./edits');
  const no = missDeny(j, fixUnit(j, row)); if (no) return no;
  const it0 = fixUnit(j, row)[0], url = it0.url, dir = E.productDir(url); if (!dir) return { status: 404, error: 'product not crawled', code: 'not_crawled' };
  // 빌더가 여는 것과 같은 HTML + 섹션 표시 (검토 화면의 문제 위치용)
  const gen = E.getEdit(dir, j.channel) ? '' : E.clean((await post('/api/ebay-generate', { url, medium: 'shopee_lazada', listing: false, reviewMap: true, ...((await rowHasHidden(it0)) ? { withHidden: true } : {}) }, 5 * 60 * 1000)).html || '');   // 검토 화면에 보이는 그 PDP (contentFor check 와 같게 — 마켓플레이스마다 갈라지지 않는다)
  return transact(j, async () => {
    const u = fixUnit(j, row), again = missDeny(j, u); if (again) return again;
    const ed = E.getEdit(dir, j.channel), from = ed ? ed.html : gen;
    if (!from) return { status: 409, error: 'try again', code: 'busy' };
    if (x.other && M.has(from, x)) return { ok: true, had: true };
    if ((u[0].added || []).some((a) => a.id === x.id)) return { ok: true, id: x.id };   // 같은 것을 두 번 보냈다
    const html = M.insert(from, { ...x, y: M.posOf(x.box) });
    if (!html) return { status: 409, error: 'no place in this PDP', code: 'no_place' };
    const r = await E.putEdit(dir, j.channel, html, { by: who.by, org: who.org, base: ed ? ed.base : digest(gen).slice(0, 40) });
    if (r.error) return { status: r.status, error: r.error };
    const rec = { id: x.id, box: x.box, text: String(x.text || '').slice(0, 200), img: x.img || '', by: String(who.by || '').slice(0, 120), ...(who.org ? { org: String(who.org).slice(0, 60) } : {}), at: Date.now() };
    for (const y of u) {
      y.added = [...(y.added || []), rec];
      if (x.ann && y.check === 'changes' && y.change) y.change = { ...y.change, annotations: (y.change.annotations || []).map((a) => (a.n === x.ann && a.lg ? { ...a, lg: { ...a.lg, done: x.id } } : a)) };
    }
    await missStart(j, u, who);
    missLog(j, u, who, 'Added from LG.com: ' + (String(x.text || '').split('\n')[0].slice(0, 160) || 'picture'));
    return { ok: true, id: x.id };
  });
}
const missLog = (j, u, who, comment) => require('./review-log').append([{ job: j.id, rows: u.map((x) => x.row), slug: u[0].slug, model: u[0].model || '', channel: j.channel, action: 'edit', by: who.by || '', org: who.org, actor: who.actor, via: who.via || 'direct', share: who.share, comment }])
  .catch((e) => console.warn('[bulk] review log', j.id, e.message));
async function missingUndo(j, row, id, who = {}) {
  const M = require('./shared/pdp-missing'), E = require('./edits');
  return transact(j, async () => {
    const u = fixUnit(j, row), no = missDeny(j, u); if (no) return no;
    const dir = E.productDir(u[0].url), ed = dir && E.getEdit(dir, j.channel);
    if (!(u[0].added || []).some((a) => a.id === id) || !ed) return { status: 404, error: 'nothing to undo', code: 'none' };
    const html = M.remove(ed.html, id);
    // 넣기 전과 같아졌으면 편집본을 지운다 — 다음 크롤의 새 내용이 다시 그대로 들어오게
    if (ed.base && digest(html).slice(0, 40) === ed.base) await E.removeEdit(dir, j.channel);
    else { const r = await E.putEdit(dir, j.channel, html, { by: who.by, org: who.org, base: ed.base }); if (r.error) return { status: r.status, error: r.error }; }
    for (const y of u) {
      y.added = y.added.filter((a) => a.id !== id); if (!y.added.length) delete y.added;
      if (missDone(y, id)) { const { fixedAt, fixedBy, fixedOrg, ...c } = y.change; y.change = { ...c, annotations: c.annotations.map((a) => { if (!a.lg || a.lg.done !== id) return a; const { done, ...lg } = a.lg; return { ...a, lg }; }) }; }
    }
    await missStart(j, u, who);
    missLog(j, u, who, 'Undo: added from LG.com');
    return { ok: true, id };
  });
}
/** 넣은 것을 다른 자리로 (2026-12-24 장혁님: 넣은 뒤에는 옮길 수 없었다) */
async function missingMove(j, row, id, after, who = {}) {
  const M = require('./shared/pdp-missing'), E = require('./edits');
  return transact(j, async () => {
    const u = fixUnit(j, row), no = missDeny(j, u); if (no) return no;
    const dir = E.productDir(u[0].url), ed = dir && E.getEdit(dir, j.channel);
    if (!(u[0].added || []).some((a) => a.id === id) || !ed) return { status: 404, error: 'nothing to move', code: 'none' };
    const html = M.move(ed.html, id, after); if (!html) return { status: 409, error: 'no place in this PDP', code: 'no_place' };
    if (html === ed.html) return { ok: true, id };
    const r = await E.putEdit(dir, j.channel, html, { by: who.by, org: who.org, base: ed.base }); if (r.error) return { status: r.status, error: r.error };
    await missStart(j, u, who);
    missLog(j, u, who, 'Moved: added from LG.com');
    return { ok: true, id };
  });
}
async function missStart(j, u, who, fresh = false) {   // transact 안에서
  const k = missKey(j, u), run = missRuns.get(k);
  if (run) { run.again = true; run.fresh = run.fresh || fresh; }
  else {
    missRuns.set(k, { fresh });
    for (const x of u) { x.fixing = Date.now(); x.missing = true; delete x.fixErr; delete x.missErr; reviewWrites.add(x); }
  }
  await persist(j, true);
  if (!run) missRedo(j, u, k, who).catch((e) => console.warn('[bulk] missing redo', j.id, u[0].row, e.message));
}
/** 넣었는데(또는 뺐는데) 아직 PDP 그림에 반영되지 않은 행 — 실패했거나 재시작으로 끊김. 화면의 PDP 와 저장된 내용이 달라 승인을 막는다 */
const missLeft = (x) => !!x.missErr || (!!x.missing && !reviewWrites.has(x));
/** 「다시 시도」 */
function missingRetry(j, row, who = {}) {
  return transact(j, async () => {
    const u = fixUnit(j, row), no = missDeny(j, u); if (no) return no;
    if (u.some(missLeft)) await missStart(j, u, who, true);
    return { ok: true };
  });
}
async function missRedo(j, u, k, who) {
  const it = u[0], run = missRuns.get(k);
  for (;;) {
    run.again = false;
    let err = null;
    // 그려 둔 것이 있으면 그대로 쓴다 (2026-12-24): 뺀 뒤 · 되돌린 뒤 바로 끝나고, 같은 내용의 마켓플레이스가 같은 그림을 나눠 쓴다
    //   (늘 새로 그리니 주소만 달라져 내용이 같은데도 '다름'이 됐다). 실패 뒤 다시 시도만 새로
    try {
      const base = await baseOf(j, it);
      const c = await contentSlot(async () => contentFor(j.channel, it.url, { check: j.check, keep: it.keep, out: it.outImgs, bg: 0, fresh: run.fresh, base, desc: descOf(it), withHidden: await rowHasHidden(it) }));
      if (c.text.length > CELL_MAX) throw new Error(`too long for one Excel cell (${c.text.length} chars)`);
      if (run.again) continue;
      const ai = await checksOf(j, it, c);
      if (run.again) continue;
      await commitRender(j, u, c, ai, { keep: true });
      for (const x of u) require('./slice-preview').ensure(x.imgs).catch(() => {});
    } catch (e) { err = e; console.warn('[bulk] missing prepare failed', j.id, it.slug, e.message); }
    const end = await transact(j, async () => {
      if (run.again) return false;   // 그사이 또 넣었거나 되돌렸다
      for (const x of u) {
        if (err) { const fk = failKind(err); x.missErr = { at: Date.now(), code: fk.sys ? fk.code : 'other' }; }
        else {
          // 요청한 것이 모두 채워졌으면 Fixed — PDP 위의 다른 요청이나 전체 메모가 남아 있으면 그대로 수정 요청
          const c = x.check === 'changes' ? x.change : null;
          if (c && !c.fixedAt && !c.comment && (c.annotations || []).length && c.annotations.every((a) => a.lg && a.lg.done)) x.change = { ...c, fixedAt: Date.now(), fixedBy: String(who.by || '').slice(0, 120), ...(who.org ? { fixedOrg: String(who.org).slice(0, 60) } : {}) };
        }
        reviewWrites.delete(x); delete x.fixing; delete x.missing;
      }
      missRuns.delete(k);
      await persist(j, true);
      return true;
    });
    if (end) { if (err) noteRow(j, u, undefined, err); return; }
  }
}
// ── Shopee 에 넣을 이미지 고르기 (2026-12-24, bulk-images.js) ──
//   그려 둔 이미지는 그대로 두고 그 행의 이미지 주소 줄만 바꾼다. 승인은 사람이 다시 본 뒤에 (수정 요청 중이면 그 요청은 남는다)
const imgLimit = (j) => (keepsText(j) ? CELL_MAX : SHOPEE_DESC_MAX);
function imgDeny(j, u) {
  if (!u || !j.check || j.channel !== 'shopee') return { status: 404, error: 'row not found' };
  if (j.status !== 'ready') return { status: 409, error: 'job is not ready', code: 'not_ready' };
  if (u[0].check === 'removed') return { status: 409, error: 'this product was left out', code: 'removed' };
  if (u[0].check === 'ok') return { status: 409, error: 'approved products cannot be edited', code: 'approved' };
  if (u.some((x) => reviewWrites.has(x) || x.status !== 'ok' || x.retrying || x.fixing)) return { status: 409, error: 'already preparing', code: 'busy' };
  return null;
}
const slBase = (it) => String((it.imgs || [])[0] || '').split('/media/slices/')[0];
async function imagesView(j, row) {
  const I = require('./bulk-images'), u = fixUnit(j, row), it = u && u[0];
  if (!it || !j.check || j.channel !== 'shopee' || it.status !== 'ok') return { status: 404, error: 'row not found' };
  const sl = await I.saved(it.hash, slBase(it)), text = (await loadTexts(j)).get(it.row);
  const d = sl && typeof text === 'string' ? I.compose(text, sl.urls, imgLimit(j), SHOPEE_MAX_IMAGES) : null;
  if (!d) return { status: 404, error: 'no images', code: 'none' };
  return { hash: it.hash, all: sl.count, max: d.used, out: ((it.outImgs || {}).list || []).map((x) => x.n), links: I.links(sl) };
}
async function imagesSave(j, row, x, who = {}) {
  const I = require('./bulk-images'), u0 = fixUnit(j, row), no = imgDeny(j, u0); if (no) return no;
  const it = u0[0], CHANGED = { status: 409, error: 'the images changed', code: 'changed' };
  if (it.hash !== x.hash) return CHANGED;
  if (!(await Promise.all((it.bundle || [it]).map((y) => (y.slug ? store.ensureProduct(y.slug, 12000) : true)))).every(Boolean)) return { status: 503, ...require('./sg-draft').WARMING };
  const all = await I.saved(it.hash, slBase(it)); if (!all) return { status: 404, error: 'no images', code: 'none' };
  if (x.out.some((n) => n > all.count) || x.out.length >= all.count) return { status: 400, error: 'keep at least one image', code: 'empty' };
  await sortBroken(all);
  const sl = I.apply(all, await I.record(all, x.out)), was = it.contentDigest;
  const text0 = (await loadTexts(j)).get(it.row), d = typeof text0 === 'string' ? I.compose(text0, sl.urls, imgLimit(j), SHOPEE_MAX_IMAGES) : null;
  if (!d) return { status: 404, error: 'no images', code: 'none' };
  const E = require('./edits'), S = require('./bulk-shopee'), dir = it.bundle ? null : E.productDir(it.url), sg = keepsText(j);
  const long = sg ? (d.words.length > S.TEXT_MAX ? d.words.length : 0) : d.text.length > SHOPEE_DESC_MAX ? d.text.length : 0;
  const c = { text: d.text, urls: sl.urls.slice(0, d.used), images: d.used, allImages: sl.count, hash: it.hash, audit: it.audit, summaryErr: it.summaryErr, edited: !!(dir && E.getEdit(dir, j.channel)),
    tooLong: long, ...(sg ? { longMax: S.TEXT_MAX } : {}), ...sliceEvidence(sl, true) };
  // 이미지 자리에 달린 검사만 다시 — 요약 · 오래됨 등은 그대로. 자동 재시도를 다 한 표시(gaveUp)도 그대로
  const AGAIN = ['img', 'txt', 'spec', 'fetch', 'n12'], fresh = (await checksOf(j, it, c)).filter((a) => AGAIN.includes(a.k)).map((a) => { const o = (it.ai || []).find((y) => y.k === a.k); return o && o.gaveUp && !a.ok ? { ...a, gaveUp: true } : a; });
  const order = [...new Set([...(it.ai || []).map((a) => a.k), ...fresh.map((a) => a.k)])];
  const ai = order.flatMap((k) => (AGAIN.includes(k) ? fresh : it.ai).filter((a) => a.k === k));
  // 이미 있는 수정 요청 표시는 같은 이미지를 따라간다. 그 이미지를 뺐으면 자리 없는 메모로 남는다
  const numOf = (s) => all.urls.indexOf(s) + 1, old = (it.imgs || []).map(numOf), next = c.urls.map(numOf), pos = (p) => next.indexOf(old[p - 1]) + 1;
  const move = (a) => { if (!a.slice) return a; const p = pos(a.slice), q = a.slice2 ? pos(a.slice2) : p; return p ? { ...a, slice: p, ...(a.slice2 ? { slice2: q >= p ? q : p, ...(q >= p ? {} : { sy2: 1 }) } : {}) } : { ...a, x: 0, y: 0, w: 0, h: 0, slice: null, sy: 0, slice2: null, sy2: 0 }; };
  return transact(j, async () => {
    const u = fixUnit(j, row), again = imgDeny(j, u); if (again) return again;
    if (u[0].hash !== x.hash || u[0].contentDigest !== was) return CHANGED;
    await commitRows(j, u.map((y) => ({ it: y, text: c.text, apply: (staged) => {
      const asked = staged.check === 'changes', ch = staged.change;
      clearConfirmation(staged);
      if (asked) { staged.check = 'changes'; staged.change = { ...ch, annotations: ((ch || {}).annotations || []).map(move) }; }
      if (sl.outImgs) staged.outImgs = sl.outImgs; else delete staged.outImgs;
      Object.assign(staged, { images: c.images, imgs: c.urls, chars: c.text.length, contentDigest: digest(c.text), ai: JSON.parse(JSON.stringify(ai)) });
      addedAt(staged, c);
      staged.flags = flagsFor(j, staged, c);
    } })));
    noteRow(j, u, c.text);
    for (const y of u) require('./slice-preview').ensure(y.imgs).catch(() => {});
    missLog(j, u, who, x.out.length ? `Shopee images: ${x.out.join(', ')} taken out` : 'Shopee images: all back in');
    return { ok: true, images: c.images, out: x.out };
  });
}
const fixUnit = (j, row) => units(j.items).find((u) => u.some((x) => x.row === row)) || null;
// 지금 엑셀 칸의 설명 글 (평문) — 태국 단품만. 그 밖은 null (Shopee SG 는 Write PDP info 에서 고친다)
async function descNow(j, it) {
  if (it.bundle || keepsText(j) || !/lg\.com\/th\//i.test(it.url || '')) return null;
  if (descOf(it)) return descOf(it);
  const cell = (await loadTexts(j)).get(it.row);
  if (typeof cell !== 'string') return null;
  const { h, html } = splitText(j.channel, cell);
  return html ? require('./bulk-desc').toText(h) : h;
}
/** Shopee: 이미지를 하나도 빼지 않고 쓸 수 있는 설명 글 글자 수 — 넘으면 뒤 이미지부터 빠진다 (contentFor). 그 밖은 null */
async function descRoom(j, it) {
  if (j.channel !== 'shopee' || (await descNow(j, it)) === null) return null;
  return Math.max(0, SHOPEE_DESC_MAX - 2 - (it.imgs || []).join('\n').length);
}
// 화면이 본 것의 표 (2026-12-30): PDP 편집본 + 설명 글. 저장할 때 돌려받아, 화면을 연 뒤 다른 사람이 저장한 것을 모르고 덮지 않게 한다 (409 changed)
const seenOf = (j, it) => { const E = require('./edits'), dir = it.slug ? E.productDir(it.url) : null; return `${dir ? E.editMark(E.rawEdit(dir, j.channel)) : ''}|${(it.descEdit && it.descEdit.at) || 0}`; };
const fixSeen = (j, row) => { const u = fixUnit(j, row); return u ? seenOf(j, u[0]) : ''; };
async function fixPdp(j, row) {
  const u = fixUnit(j, row);
  if (!u || !j.check) return { status: 404, error: 'row not found' };
  const state = fixState(u), it = u[0];
  if (state === 'pending') return { status: 409, error: 'not change-requested', code: 'not_requested' };
  if (it.bundle) return { status: 409, error: 'edit bundles in Review', code: 'bundle' };
  await store.ensureProduct(it.slug, 3 * 60 * 1000);
  const dir = require('./edits').productDir(it.url);
  if (!dir) return { status: 404, error: 'product not crawled' };
  const withHidden = await rowHasHidden(it), m0 = readJson(path.join(dir, 'mirror.json'));
  const mirror = withHidden ? require('./lg-visibility').unhide(m0) : m0, qa = readJson(path.join(dir, 'qa_report.json'));
  const ed = require('./edits').getEdit(dir, j.channel), seen = seenOf(j, it);
  const g = await post('/api/ebay-generate', { url: it.url, medium: 'shopee_lazada', listing: j.channel !== 'shopee', ...(withHidden ? { withHidden } : {}) }, 5 * 60 * 1000);
  const was = ed ? null : await drawnDoc(it).catch(() => null);
  return { row: it.row, url: it.url, channel: j.channel, state, seen, renew: !!was && cleanedUp(was, g.html), desc: await descNow(j, it), descRoom: await descRoom(j, it), mirror: { ...mirror, _qa: qa }, html: g.html || '', edit: ed ? { html: ed.html, at: ed.at || 0, changed: !!ed.changed } : null };
}
// → { ok, text: 설명 글이 정말 바뀌었나 } (bulk-group.js 가 다른 마켓플레이스에도 옮길지 본다)
// desc: 고친 설명 글 (평문, 2026-12-28) — 안 고쳤으면 없음. html 도 안 고쳤으면 없음 (글만 고칠 때 PDP 편집본을 만들지 않는다)
// edited: 같은 줄의 다른 마켓플레이스에서 글을 정말 고쳤다 — 이쪽 글은 이미 맞아도 함께 Fixed 로 (bulk-group.js)
// 자동 정리(renew, #411): CLIA 가 정리한 PDP 를 확인만 하고 Save 한 것은 바뀐 저장이다 — 화면이 아니라 서버가 다시 본다. 새로 그려 비교하므로 작업 잠금 밖에서
// who: { by, org, actor(계정 id), via, share(공유 링크 id) } — 활동 기록에 그대로 남긴다 (2026-12-30)
async function fixSave(j, row, html, who, desc, edited = false) {
  const r = await fixSaveOnce(j, row, html, who, desc, edited, false);
  if (!r.same) return r;
  const p = await fixPdp(j, row);
  if (p.error && p.status !== 404) return p;   // 404: 크롤이 없으면 정리한 PDP 도 없다
  return p.renew ? fixSaveOnce(j, row, html, who, desc, edited, true) : { ok: true, text: false, seen: r.seen };
}
async function fixSaveOnce(j, row, html, who, desc, edited, renew) {
  const { by, org } = who, E = require('./edits');
  const u0 = fixUnit(j, row);   // 재배포 직후: 저장된 편집본을 아직 못 받았으면 「없던 것」 으로 남기지 않게 먼저 받는다
  if (u0 && u0[0].slug && !(await store.ensureProduct(u0[0].slug, 12000))) return { status: 503, ...require('./sg-draft').WARMING };
  return transact(j, async () => {
    const u = fixUnit(j, row);
    if (!u || !j.check) return { status: 404, error: 'row not found' };
    if (j.status !== 'ready') return { status: 409, error: 'job is not ready' };
    const state = fixState(u), it = u[0];
    if (state === 'approved') return { status: 409, error: 'approved products cannot be edited', code: 'approved' };
    if (it.bundle) return { status: 409, error: 'edit bundles in Review', code: 'bundle' };
    if (state !== 'changes' && state !== 'fixed' && state !== 'retry') return { status: state === 'fixing' ? 409 : 409, error: state === 'fixing' ? 'already preparing' : 'not change-requested', code: state === 'fixing' ? 'busy' : 'not_requested' };
    if (u.some((x) => reviewWrites.has(x) || x.status === 'working' || x.retrying)) return { status: 409, error: 'already preparing', code: 'busy' };
    let words = null;
    if (desc != null) {
      const D = require('./bulk-desc'), now = await descNow(j, it);
      if (now === null) return { status: 400, error: 'this product has no description text to edit', code: 'no_desc' };
      if (typeof desc !== 'string' || desc.length > D.MAX) return { status: 400, error: 'description text is too long', code: 'desc_long' };
      words = D.tidy(desc);
      if (!words) return { status: 400, error: 'description text is empty', code: 'desc_empty' };
      if (words === D.tidy(now)) words = null;
    }
    const noHtml = html == null || html === '';
    // 바뀐 것이 없으면 다시 준비하지 않고 상태도 그대로 — 고치지 않은 제품이 Fixed 가 되지 않게 (#408). '다시 시도'는 내용이 이미 저장돼 있어 그대로 다시 준비한다
    if (noHtml && !words && !edited && !renew && state !== 'retry') return { same: true, seen: who.seen || seenOf(j, it) };
    const dir = E.productDir(it.url), what = [noHtml ? '' : 'PDP', words || edited ? 'Description text' : '', renew ? 'PDP cleaned up by CLIA' : ''].filter(Boolean).join(' · ');
    if (!noHtml) { if (!dir) return { status: 404, error: 'product not crawled' }; const bad = E.badHtml(html); if (bad) return bad; }
    // 덮기 전 상태를 먼저 남긴다 — 남기지 못하면 아무것도 바꾸지 않는다. what 이 없으면('다시 시도'만) 내용이 그대로라 남기지 않고, 앞 저장의 되돌리기가 이어진다
    // 앞 저장이 PDP 를 쓰기 전에 서버가 멈췄다: 고친 PDP 가 없으니 '다시 시도' 만으로 Fixed 가 되지 않게 — 다시 고쳐 저장하거나 되돌린다
    const last = it.fixUndo;
    if (!what && last && last.from !== undefined && last.from !== last.edit && seenOf(j, it).split('|')[0] === last.from) return { status: 409, error: 'the last PDP edit was not saved', code: 'not_saved' };
    let snap = '', was = null;
    if (what) {
      if (who.seen && who.seen !== seenOf(j, it)) return { status: 409, error: 'someone else changed this product after it was opened', code: 'changed' };
      was = dir ? E.rawEdit(dir, j.channel) : null;
      try { snap = await fixSnap(j, u, was, who, 'save'); }
      catch (e) { console.warn('[bulk] fix snapshot', j.id, row, e.message); return { status: 503, error: 'could not keep the version before this save', code: 'snapshot' }; }
      if (dir && E.editMark(E.rawEdit(dir, j.channel)) !== E.editMark(was)) return { status: 409, error: 'someone else just saved this PDP', code: 'changed' };   // 남기는 사이 빌더에서 저장됨
    }
    // 글만 고쳤으면 그림은 다시 그리지 않는다 — 같은 그림(hash)이라 두 마켓플레이스가 계속 한 줄로 남는다
    const fresh = !((words || edited) && noHtml && state !== 'retry');
    const at = Date.now(), had = seenOf(j, it), mark = noHtml ? had.split('|')[0] : E.editMark({ html: E.clean(html), meta: { at } });   // 이 저장이 남길 표 — 쓴 뒤 디스크를 다시 읽으면 그 사이 남이 저장한 것이 내 것이 된다
    const prev = u.map((x) => ({ fixErr: x.fixErr, descEdit: x.descEdit, fixUndo: x.fixUndo }));
    for (const x of u) { x.fixing = at; delete x.fixErr; reviewWrites.add(x); if (words) x.descEdit = { text: words, by: String(by || '').slice(0, 120), org: String(org || '').slice(0, 60), at }; }
    if (snap) for (const x of u) x.fixUndo = { id: snap, set: who.set || snap, parts: who.parts, at, by: String(by || '').slice(0, 120), what, from: had.split('|')[0], edit: mark, desc: (x.descEdit && x.descEdit.at) || 0, digest: x.contentDigest || '', added: addedIds(x) };
    const seen = what ? `${mark}|${(it.descEdit && it.descEdit.at) || 0}` : who.seen || had;   // 바뀐 것 없는 저장은 화면이 본 표를 새것으로 바꿔 주지 않는다
    let wrote = false;
    const back = async () => {
      if (wrote && (E.rawEdit(dir, j.channel) || {}).html === E.clean(html)) await E.putRaw(dir, j.channel, was).catch(() => {});   // 쓰다 만 것
      u.forEach((x, n) => { delete x.fixing; reviewWrites.delete(x); for (const [k, v] of Object.entries(prev[n])) if (v === undefined) delete x[k]; else x[k] = v; });
      await persist(j, true).catch(() => {});
    };
    try { await persist(j, true); } catch (e) { await back(); throw e; }   // 덮기 전에 되돌릴 곳부터 — 덮는 도중 서버가 멈춰도 Undo 가 남는다
    if (!noHtml) {
      if (E.editMark(E.rawEdit(dir, j.channel)) !== had.split('|')[0]) { await back(); return { status: 409, error: 'someone else just saved this PDP', code: 'changed' }; }
      wrote = true;
      const r = await E.putEdit(dir, j.channel, html, { by, org, at }).catch((e) => ({ status: 500, error: e.message }));
      if (r.error) { await back(); return { status: r.status, error: r.error }; }
    }
    // 저장한 것은 바로 남긴다 — 다시 준비가 실패해도 무엇을 고쳤는지 알 수 있게. 다 준비되면 'fixed' 한 줄이 더 남는다
    if (what) fixLog(j, u, who, { action: 'edit', comment: what, snap });
    fixRedo(j, u, { ...who, by: String(by || '').slice(0, 120), org: String(org || '').slice(0, 60) }, fresh).catch((e) => console.warn('[bulk] fix redo', j.id, row, e.message));
    return { ok: true, text: !!words, seen };
  });
}
const addedIds = (x) => (x.added || []).map((a) => a.id).join(' ');
async function fixSnap(j, u, edit, who, what) {
  const texts = await loadTexts(j), S = require('./fix-snapshots');
  return S.save({ job: j.id, channel: j.channel, slug: u[0].slug || '', url: u[0].url || '', by: who.by || '', org: who.org || '', actor: who.actor || null, via: who.via || 'fix', share: who.share || null, what, edit,
    rows: u.map((x) => ({ row: x.row, text: texts.has(x.row) ? texts.get(x.row) : null, item: S.pick(x), change: x.change ? JSON.parse(JSON.stringify(x.change)) : null })) });
}
/** Fix 저장 되돌리기 (2026-12-30) — id: 화면이 보고 있던 저장(fixUndo.id). 다시 크롤하거나 그리지 않고, 저장 전에 있던 편집본 · 설명 글 · 엑셀 칸을 그대로 돌려놓는다.
 *  그 저장 뒤에 누가 또 고쳤으면(PDP · 설명 글 · 이미지 · 빠진 것 넣기) 되돌리지 않는다 (409 changed). 승인했으면 승인을 먼저 되돌린다. 권한은 저장과 같다 (같은 API) */
const undoOf = (u) => { const s = fixState(u); return ['changes', 'fixed', 'retry'].includes(s) && u.every((x) => x.fixUndo && x.fixUndo.id === u[0].fixUndo.id) ? u[0].fixUndo : null; };
async function fixUndo(j, row, id, who) {
  const E = require('./edits'), S = require('./fix-snapshots'), CHANGED = { status: 409, error: 'this product was changed after that save', code: 'changed' };
  const u0 = fixUnit(j, row);
  if (u0 && u0[0].slug && !(await store.ensureProduct(u0[0].slug, 12000))) return { status: 503, ...require('./sg-draft').WARMING };
  return transact(j, async () => {
    const u = fixUnit(j, row);
    if (!u || !j.check) return { status: 404, error: 'row not found' };
    if (j.status !== 'ready') return { status: 409, error: 'job is not ready' };
    const state = fixState(u);
    if (state === 'approved') return { status: 409, error: 'approved products cannot be edited', code: 'approved' };
    if (state === 'fixing' || u.some((x) => reviewWrites.has(x) || x.status === 'working' || x.retrying)) return { status: 409, error: 'already preparing', code: 'busy' };
    const m = undoOf(u); if (!m) return { status: 404, error: 'nothing to undo', code: 'none' };
    if (m.id !== id) return CHANGED;
    const dir = E.productDir(u[0].url), edit = () => (dir ? E.editMark(E.rawEdit(dir, j.channel)) : ''), rows = () => u.every((x) => ((x.descEdit && x.descEdit.at) || 0) === m.desc && (x.contentDigest || '') === m.digest && addedIds(x) === m.added);
    if (!rows()) return CHANGED;
    let s, now, snap, words;
    try {
      s = await S.load(j.id, id);
      if (!s || !u.every((x) => s.rows.some((r) => r.row === x.row))) return { status: 404, error: 'the earlier version was not found', code: 'none' };
      // 저장 전 것과 이미 같으면: 되돌리는 도중 서버가 멈췄던 것 — 나머지를 이어서 한다
      if (edit() !== m.edit && edit() !== E.editMark(s.edit)) return CHANGED;
      now = dir ? E.rawEdit(dir, j.channel) : null; words = await loadTexts(j);
      snap = await fixSnap(j, u, now, who, 'undo');   // 되돌리기 직전 것도 남긴다
    } catch (e) { console.warn('[bulk] fix undo', j.id, row, e.message); return { status: 503, error: 'could not read or keep a version now', code: 'snapshot' }; }
    if (!rows() || edit() !== E.editMark(now)) return CHANGED;   // 읽고 남기는 사이 빌더에서 저장됨 — 여기부터 편집본을 쓸 때까지 끊기지 않는다
    const touch = dir && E.editMark(s.edit) !== E.editMark(now);
    for (const x of u) reviewWrites.add(x);
    try {
      if (touch) await E.putRaw(dir, j.channel, s.edit);
      await commitRows(j, u.map((x) => { const r = s.rows.find((y) => y.row === x.row); return { it: x, text: r.text == null ? undefined : r.text, apply: (staged) => {
        S.put(staged, r.item); delete staged.fixing;
        // 수정 요청은 지금 것 그대로. 같은 요청이면 '고침' 표시만 저장 전으로 (그 뒤 새로 요청했으면 그 요청에는 고침이 없다)
        const { fixedAt, fixedBy, fixedOrg, ...c } = staged.change || {}, b = r.change && r.change.at === c.at ? r.change : {};
        staged.change = { ...c, ...(b.fixedAt ? { fixedAt: b.fixedAt, fixedBy: b.fixedBy, ...(b.fixedOrg ? { fixedOrg: b.fixedOrg } : {}) } : {}) };
      } }; }));
    } catch (e) {   // 엑셀 칸을 못 돌려놓았으면 편집본도 되돌리기 전으로
      if (touch && edit() === E.editMark(s.edit)) await E.putRaw(dir, j.channel, now).catch(() => {});
      try { await saveTexts(j, words, true); } catch (_) {}
      throw e;
    } finally { for (const x of u) reviewWrites.delete(x); }
    fixLog(j, u, who, { action: 'restore', comment: `Fix: ${m.what}`, snap, undo: id });
    return { ok: true };
  });
}
const fixLog = (j, u, who, ev) => require('./review-log').append(units(u).map((v) => ({ job: j.id, rows: v.map((x) => x.row), slug: v[0].slug, model: v[0].model || '', channel: j.channel, by: who.by, org: who.org, actor: who.actor, via: who.via || 'fix', share: who.share, ...ev })))
  .catch((e) => console.warn('[bulk] review log', j.id, e.message));
async function fixRedo(j, u, who, fresh = true) {
  const it = u[0], { by, org } = who;
  try {
    const base = await baseOf(j, it);
    const c = await contentSlot(async () => contentFor(j.channel, it.url, { check: j.check, keep: it.keep, out: it.outImgs, bg: 0, fresh, base, desc: descOf(it), withHidden: await rowHasHidden(it) }));
    if (c.text.length > CELL_MAX) throw new Error(`too long for one Excel cell (${c.text.length} chars)`);
    const ai = await checksOf(j, it, c);
    await commitRender(j, u, c, ai, { fixed: { at: Date.now(), by, org } });
    for (const x of u) require('./slice-preview').ensure(x.imgs).catch(() => {});
    fixLog(j, u, who, { action: 'fixed' });
  } catch (e) {
    console.warn('[bulk] fix prepare failed', j.id, it.slug, e.message);
    const fk = failKind(e);
    await transact(j, () => { for (const x of u) { x.fixErr = { at: Date.now(), sys: true, code: fk.sys ? fk.code : 'other' }; delete x.fixing; } });
    noteRow(j, u, undefined, e);
  } finally {
    await transact(j, async () => { for (const x of u) { reviewWrites.delete(x); delete x.fixing; } await persist(j, true); });
  }
}
// 승인된 것만 지금 받기: 승인(지금 내용 그대로)된 행만 채운 엑셀 — 나머지 행은 올린 원래 내용 (이미 나간 행은 마지막으로 나간 내용). Archive 기록은 하지 않는다 (전체 받기 때만)
const approvedCurrent = (j, it) => included(it) && !exportBlocked(it) && isCurrentRow(j, it) && it.check === 'ok' &&
  it.checkedHash === it.hash && it.checkedChannel === j.channel && it.checkedContentDigest === it.contentDigest;
// 올린 파일 + 그 행들(승인된 지금 내용)만 채운 엑셀 — 나머지 행은 올린 원래 내용 (칸만 고친다 · 행 · 열 · 시트는 그대로). skuRow: SKU 를 채울 행.
//   kept: 이미 나간 행 가운데 지금 채우지 않는 것 → 마지막으로 나간 내용 (행 → 내용, keptOf). texts: 이번에 지금 내용으로 채운 행 → 내용
async function fillApproved(j, rows, skuRow = () => true, kept = new Map()) {
  const texts = await loadTexts(j);
  const up = await readUpload(j.upload);
  if (!up) return { status: 404, error: 'uploaded file expired' };
  const wb = await xlsx.load(up.buf);
  if (!wb.sheets.find((x) => x.path === j.sheet)) return { status: 404, error: 'sheet not found' };
  const proofs = {};
  for (const it of rows) {
    const t = texts.get(it.row);
    if (t == null || digest(t) !== it.contentDigest) return { status: 409, error: 'Some PDPs need review again', code: 'pdp_export_blocked' };
    wb.setCell(j.sheet, it.row, j.descCol, t);
    proofs[it.row] = { hash: it.hash, contentDigest: it.contentDigest };
  }
  for (const [row, t] of kept) { wb.setCell(j.sheet, row, j.descCol, t); proofs[row] = { contentDigest: digest(t) }; }
  for (const x of j.skus || []) if (j.skuCol && (skuRow(x.row) || kept.has(x.row))) wb.setCell(j.sheet, x.row, j.skuCol, x.sku);
  const bytes = await wb.save();
  if (!(await workbookMatches(j, bytes, proofs))) return { status: 409, error: 'Written PDP cells differ from review', code: 'pdp_export_blocked' };
  return { bytes, texts: new Map(rows.map((it) => [it.row, texts.get(it.row)])) };
}
// 사람에게 내줄 파일: rows 는 지금 승인된 내용, 이미 나간 나머지 행은 마지막으로 나간 내용. commit() 이 이번에 나간 내용을 적는다 (파일을 내주기 직전에)
async function fillOut(j, rows, skuRow) {
  const sent = await loadSent(j);
  if (!sent) return SENT_LOST;
  const r = await fillApproved(j, rows, skuRow, keptOf(j, sent, new Set(rows.map((it) => it.row))));
  return r.error ? r : { bytes: r.bytes, commit: () => saveSent(j, new Map([...sent, ...r.texts])) };
}
function deliverApproved(j) {
  return transact(j, async () => {
    if (j.status !== 'ready' || !j.check) return { status: 404, error: 'file not ready' };
    // 「승인된 것만 먼저 받기」도 승인이 다 끝나기 전엔 잠근다 (2026-12-09 장혁님 결정 — 승인 전엔 누구도 · 관리자도)
    const denial = deliveryDenial(j);
    if (denial) return denial;
    const rows = j.items.filter((it) => approvedCurrent(j, it));
    if (!rows.length) return { status: 409, error: 'nothing approved yet', code: 'none_approved' };
    const r = await fillOut(j, rows);
    if (r.error) return r;
    return deliveryDenial(j) || ((await r.commit()) ? { bytes: r.bytes, rows: units(rows).length } : SENT_FAIL);
  });
}
// ── BU 별 받기 (2026-12-10 장혁님 요청): BU(MS · IT · HS · ES)마다 승인자 · 제작자가 달라, 한 BU 가 끝나면 그 BU 만 먼저 받는다 ──
//   열리는 때: 그 BU 의 제품이 모두 끝나고(지금 내용 그대로 승인 · 빼기 — BU 체크리스트 buCheck 와 같은 기준) 그 BU 체크리스트까지 확인했을 때.
//   파일 (장혁님 12-10 결정): 올린 엑셀 그대로에, 받는 시점에 이미 끝난 BU(제품이 모두 끝남 + 체크리스트 확인)의 승인된 행을 모두 채운다 —
//     고른 BU 만이 아니다. 파일 이름 · Activity 는 고른 BU. 행 · 열 · 시트는 전체 받기와 같다.
//   한 번 나간 내용은 되돌리지 않는다 (장혁님 12-10 추가, 위 loadSent): 받은 파일에 승인된 내용으로 들어간 행은 그 뒤 어떤 파일에서도 올린 원래 내용으로
//     돌아가지 않는다 — 그 BU 가 다시 잠겼거나(수정 요청 등) 그 행을 뺐어도 마지막으로 나간 내용을 싣고, 그 BU 가 다시 끝나면 새로 승인된 내용을 싣는다.
//   한 번도 나간 적 없는 행 (안 끝난 BU 의 승인된 행 · 승인 전 · 뺀 행)은 올린 원래 내용. 승인만 된 행을 BU 가 끝나기 전에 싣지 않는 까닭: 나간 적이 없으니
//     원래 내용을 실어도 덮어쓸 승인 내용이 없고, 실으면 그 BU 의 승인 · 체크리스트가 끝나기 전에 내용이 나가며(12-09 결정: 승인이 다 끝나기 전엔 받지 못한다)
//     한 번 나간 내용은 위 규칙으로 다시 거둘 수 없다.
//   BU 를 모르는 제품(lg.com 주소로 분류 못 함 — buOf 'Other')은 BU 별 받기에 없다 (전체 받기에만 — 전체로 나간 뒤에는 위 규칙대로 BU 파일에도 그 내용)
const BUS = ['MS', 'IT', 'HS', 'ES'];
// 아직 남은 제품인가 (승인도 빼기도 안 됨 · 수정 요청 · 준비 안 됨): 전체 받기를 막는 제품과 같다. 정할 것이 없는 행(skipped)은 남은 것이 아니다
function reviewLeft(j) {
  const approvals = require('./approvals');
  const pend = approvals.gateOn() ? new Set(approvals.pendingOf(j.items, j.channel).map((x) => x.slug).filter(Boolean)) : null;
  return (u) => !u.every((x) => skipped(x) || (approvedCurrent(j, x) && !(pend && pend.has(x.slug))));
}
/** 받기 메뉴가 그리는 것 → { ok, left, bus: [{ bu, n, ok, left, checked }] } · 끝나지 않은 작업 · 일반 Bulk 는 null.
 *  ok = 승인된(지금 내용 그대로) 제품 수 · left = 승인도 빼기도 안 된 제품 수 (수정 요청 포함) — ok + left = 뺀 것 · 정할 것이 없는 것(내용 없음 · 시스템 보류)을 뺀 전체.
 *  맨 위 ok · left 는 작업 전체 (BU 모르는 제품 포함) — left 가 0 이면 전체 받기가 열린다. n = 그 BU 에서 사람이 정하는 제품 수 (뺀 것 포함) */
function buState(j) {
  if (!j.check || j.status !== 'ready') return null;
  const gone = (u) => u.every(skipped), open = reviewLeft(j);
  const count = (us) => ({ ok: us.filter((u) => !gone(u) && !open(u)).length, left: us.filter(open).length });
  return { ...count(units(j.items)),
    bus: BUS.map((bu) => [bu, buUnits(j, bu)]).filter(([, us]) => us.length)
      .map(([bu, us]) => ({ bu, n: us.length, ...count(us), checked: !!((j.buChecks || {})[bu] || j.finalCheck) })) };
}
function buDenial(j, bu) {
  if (j.status !== 'ready' || !j.check) return { status: 404, error: 'file not ready' };
  if (skuConflict(j)) return { status: 409, error: 'SKU and PDP description must use different columns', code: 'sku_description_conflict' };
  const st = buState(j).bus.find((x) => x.bu === bu);
  if (!st) return { status: 400, error: 'unknown BU', code: 'unknown_bu' };
  if (st.left) return { status: 409, error: 'This BU still has products to review', code: 'bu_not_done', left: st.left };
  if (!st.checked) return { status: 409, error: 'Confirm the checklist for this BU first', code: 'bu_not_checked' };
  return null;
}
function deliverBu(j, bu) {
  return transact(j, async () => {
    const denial = buDenial(j, bu);
    if (denial) return denial;
    // 이 파일에 채울 BU: 지금 끝난 것 모두 (고른 BU 는 위에서 끝난 것을 봤다)
    const done = new Set(buState(j).bus.filter((x) => !x.left && x.checked).map((x) => x.bu));
    const mine = new Set(j.items.filter((it) => done.has(buOf(it))).map((it) => it.row));
    const rows = j.items.filter((it) => mine.has(it.row) && approvedCurrent(j, it));
    const r = await fillOut(j, rows, (row) => mine.has(row));
    if (r.error) return r;
    const denied = buDenial(j, bu);
    if (denied) return denied;
    if (!(await r.commit())) return SENT_FAIL;
    // 마켓에 올라갈 파일이라 Archive 에도 (archive.js) — 이 파일에 지금 내용으로 채운 BU 의 행을 고쳐 적는다 (먼저 적힌 다른 행은 지우지 않는다)
    require('./archive').recordDelivery(j, r.bytes, [...mine]);
    return { bytes: r.bytes, rows: units(rows.filter((it) => buOf(it) === bu)).length };   // rows: 고른 BU 의 제품 수 (Activity 한 줄 「Downloaded HS · N products」)
  });
}
/** 아직 정하지 않은 제품이 남았어도 담당자가 안내를 보고 확인했으면 내준다 (2026-12-29 장혁님 — 12-09 「승인이 다 끝나야 받기」 를 바꿈).
 *  승인된 지금 내용만 채운다: bu 면 그 BU + 이미 끝난 BU, 없으면 전체. 승인 안 된 행은 올린 내용(이미 나간 행은 마지막으로 나간 내용) 그대로 → { bytes, rows, left } */
function deliverConfirmed(j, bu) {
  return transact(j, async () => {
    if (j.status !== 'ready' || !j.check) return { status: 404, error: 'file not ready' };
    if (skuConflict(j)) return { status: 409, error: 'SKU and PDP description must use different columns', code: 'sku_description_conflict' };
    const st = buState(j), one = bu ? st.bus.find((x) => x.bu === bu) : st;
    if (!one) return { status: 400, error: 'unknown BU', code: 'unknown_bu' };
    const open = reviewLeft(j), done = new Set(st.bus.filter((x) => x.bu === bu || (!x.left && x.checked)).map((x) => x.bu));
    const ready = units(j.items).filter((u) => !open(u) && (!bu || done.has(buOf(u[0])))).flat().filter((it) => approvedCurrent(j, it));
    const mine = ready.filter((it) => !bu || buOf(it) === bu), rows = new Set(ready.map((it) => it.row));
    if (!mine.length) return { status: 409, error: 'nothing approved yet', code: 'none_approved' };
    const r = await fillOut(j, ready, (row) => rows.has(row));
    if (r.error) return r;
    if (ready.some((it) => !approvedCurrent(j, it))) return { status: 409, error: 'Some PDPs need review again', code: 'pdp_export_blocked' };   // 만드는 사이 바뀜
    if (!(await r.commit())) return SENT_FAIL;
    require('./archive').recordDelivery(j, r.bytes, [...rows]);
    return { bytes: r.bytes, rows: units(mine).length, left: one.left };
  });
}

// ── 확인 필요 ──
function autoFrames(mirror) {
  const out = [];
  for (const s of (mirror && mirror.sections) || []) for (const m of s.media || []) if (m.auto_frame) out.push(m);
  return out;
}
// 이미지 파일 이름 비교용 (crawler-py/coverage_check.py 의 _img_key 와 같은 규칙)
const imgKey = (u) => {
  let k = String(u || '').split('?')[0].replace(/\/jcr:content\/.*$/, '');
  k = k.slice(k.lastIndexOf('/') + 1).toLowerCase().replace(/%20/g, ' ');
  try { k = decodeURIComponent(k); } catch (_) {}
  return k.replace(/[._-]\d{2,4}x\d{2,4}/g, '');
};
const GALLERY = new Set(['PD0012', 'PD0033']);   // 제품 갤러리 (큰 사진 + 썸네일) — 상세(PDP)가 아니다
const NON_CONTENT = new Set(['ST0018', 'PD0016']);   // 누락으로 세지 않는 영역: 바로가기 링크(ST0018) · 구매처(PD0016)
const DUP_DAM = /(?:\/content\/dam\/channel\/wcms){2,}/;   // LG 페이지가 경로를 두 번 붙인 주소 — 이미지가 실제로 있어서 크롤러가 바로잡는다
function flagsFor(j, it, c) {
  const f = [];
  if (it.bundle) f.push({ code: 'bundle', sev: 'info', n: it.bundle.length });   // 묶음 상품: 구성품 N개를 합친 내용 (안내)
  const { images, texts, files, mirror } = qaOf(it.slug, it.url);
  // 확인 필요(warn·error)는 '다른 제품일 수 있음' 또는 '다시 돌리면 고쳐질 수 있음'만. 그대로 써도 되는 것은 info(작은 안내)
  if (images) f.push({ code: 'qa', sev: 'warn', images, texts, files });                       // 이미지 누락: 다시 가져오기 · 확인
  if (texts) f.push({ code: 'qaTx', sev: 'info', texts });                         // 글 누락: 캐러셀 버튼 글자 같은 오탐이 많아 안내만
  const frames = autoFrames(mirror).filter((m) => !m.auto_frame.confirmed).length;
  if (frames) f.push({ code: 'frame', sev: 'info', n: frames });                        // 자동으로 고른 장면은 정상 동작 — 바꾸고 싶을 때만
  if (c && j.channel === 'shopee' && c.allImages - ((it.outImgs || {}).list || []).length > SHOPEE_MAX_IMAGES) f.push({ code: 'over12', sev: 'info', all: c.allImages });   // 앞 12장만 넣는 것은 정한 동작 — 안내만
  if (c && j.channel === 'tiktok' && c.cut) f.push({ code: 'over30', sev: 'info', used: c.images, all: c.allImages });   // TikTok 30장 · 10,000자 — 뒤 이미지부터 뺌 (안내만)
  if (j.channel === 'tiktok' && it.labelNeed !== false && !it.labels) f.push({ code: 'label', sev: 'warn' });   // 인증 라벨(TIS) 칸이 비어 있음 — TikTok 필수, 빠지면 비활성화될 수 있다
  if (c && c.summaryErr) f.push({ code: 'summary', sev: 'sys' });   // 요약을 못 만든 것은 서버 쪽 — '확인 필요'에 세지 않는다 (2026-12-07)
  if (c && c.tooLong) f.push({ code: 'long', sev: 'warn', n: c.tooLong, ...(c.longMax ? { max: c.longMax } : {}) });   // Shopee 한도(3,000자 · SG 원래 글은 5,000자 — bulk-shopee.js) 넘음 — 문구를 줄여야
  // 마지막 그림 검사 (2026-12-14): 같은 캐러셀의 비슷한 그림 · 같은 그림 연속(다른 feature) · 혼자 남은 작은 그림 · 정리 못 한 탭 글 — 사람이 보고 정한다
  const au = c && c.audit;
  if (au && au.similar) f.push({ code: 'similar', sev: 'warn', n: au.similar });
  if (au && au.adjacent) f.push({ code: 'adjacent', sev: 'warn', n: au.adjacent });   // 다른 feature 가 같은 그림으로 이어짐
  if (au && au.small) f.push({ code: 'small', sev: 'warn', n: au.small });
  if (au && au.tabs) f.push({ code: 'tabs', sev: 'warn', n: au.tabs });
  if (au && au.removed) f.push({ code: 'dedup', sev: 'info', n: au.removed });   // 같은 그림 · 빈 검은 그림 · 아이콘 칸을 자동으로 뺐다 (안내만)
  if (it.fuzzy) f.push({ code: 'fuzzy', sev: 'warn' });
  if (it.alts) f.push({ code: 'alts', sev: 'info', n: it.alts });
  return f;
}

// ── 실행 ──
// 재배포로 끝나는 중 (drain.js): 다음 행은 시작하지 않고 돌고 있는 행만 마친다. 작업은 「진행 중」으로 남겨 새 서버가 이어 한다
let paused = false, runningJobs = 0;
require('./drain').register({ name: 'bulk', pause: () => { paused = true; }, busy: () => runningJobs });

async function run(j) {
  assertSeparateColumns(j);
  const cr = require('./crawler-routes');
  const wbUp = await readUpload(j.upload);
  if (!wbUp) throw new Error('uploaded file expired');
  const wb = await xlsx.load(wbUp.buf);
  const sheet = wb.sheets.find((s) => s.path === j.sheet);
  if (!sheet) throw new Error('sheet not found');
  const contentBy = new Map();     // slug → Promise<content>
  const texts = new Map();         // row → 설명 칸 내용 (작업 기록에는 넣지 않는다)
  // 같은 제품은 작업 안에서 한 번만 크롤 (단품 행과 여러 묶음의 구성품이 겹칠 수 있다 — 같은 폴더에 두 크롤이 동시에 쓰지 않게)
  const crawlBy = new Map();
  // since (2026-12-23, 통합 업로드): 마켓플레이스 엑셀을 함께 올리면 같은 제품을 작업마다 다시 크롤했다 — 이 작업을 올릴 무렵(10분 전) 뒤에 다른 작업이 마친 크롤이 있으면 그것을 쓴다
  const crawlOnce = (url, force, onStart) => {   // onStart: 차례가 와서 실제로 크롤을 시작할 때 ('등록 대기' → '가져오는 중')
    if (!crawlBy.has(url)) {
      const p = crawlSlot(() => { stop(); if (!j.crawlAt) j.crawlAt = Date.now(); if (onStart) onStart(); return cr.crawl(url, { force: !!force, since: (j.at || 0) / 1000 - (j.check ? 600 : 0), base: j.base, prio: 1, from: fromOf(j) }); }, undefined, { url, j }).then(() => { catalog.invalidate(); });
      p.catch(() => { if (crawlBy.get(url) === p) crawlBy.delete(url); });   // 실패하면 다음 시도가 새로 크롤하게 (시스템 실패 다시 하기 — sysRetry)
      crawlBy.set(url, p);
    }
    return crawlBy.get(url);
  };
  // Check 는 오늘의 lg.com 과 비교한다 (2026-12-23): 크롤이 오래된 제품(bulk-visible staleDays)은 먼저 다시 크롤. 승인된 제품은 뺀다 —
  //   다시 크롤하면 승인이 풀린다 (12-08 결정 B) → 'old' 로 표시해 사람이 [다시 준비] 할지 정한다
  if (j.check) for (const x of j.items.flatMap((it) => (it.status === 'queued' && !it.crawled ? it.bundle || [it] : []))) {
    if (!x.register && !x.force && !x.crawled && x.slug && !approvedNow(x.slug) && vis.staleDays(x.url, crawledAt(x.slug))) x.refresh = true;
  }
  // 못 가져오면(lg.com 막힘 등) 지난 크롤로 계속한다 — 행을 실패시키지 않고 'old' 로 남긴다
  const freshen = (x, onStart) => crawlOnce(x.url, true, onStart).catch((e) => {
    if (e.cancelled || e.paused || !fs.existsSync(path.join(OUT_DIR(), x.slug, 'mirror.json'))) throw e;
    console.warn('[bulk] refresh failed, using last crawl', j.id, x.slug, String(e.message || e).slice(0, 160));
  });
  j.phase = j.items.some((x) => (x.register || x.force || x.refresh) && !x.crawled) ? 'crawl' : 'content';
  persist(j);
  // 시스템 실패면 잠시 뒤 다시 (위 SYS_GAP). before(e, k): 다시 하기 전에 할 일 (크롤 없음이면 크롤부터)
  const sysRetry = async (it, fn, before) => {
    for (let k = 0; ; k++) {
      try { const v = await fn(); if (it.sysWait) { delete it.sysWait; persist(j); } return v; } catch (e) {
        const fk = failKind(e);
        if (e.cancelled || e.paused || j.status === 'cancelled' || !fk.sys || k >= SYS_GAP.length) throw e;
        if (it.url) require('./system-status').event('retry', { url: it.url, code: fk.code });
        console.warn('[bulk] 시스템 실패 → 잠시 뒤 다시', j.id, it.slug || it.url, fk.code, `${k + 1}/${SYS_GAP.length}`, String(e.message || e).slice(0, 160));
        Object.assign(it, { sysWait: fk.code, sysTries: k + 1 }); persist(j);
        await sleep(Math.round(SYS_GAP[k] * (0.75 + Math.random() * 0.5)));
        await require('./proc-slot').waitQuiet(30 * 1000, 10 * 60 * 1000);
        stop();
        if (before) await before(fk);
      }
    }
  };
  // 중단(cancel): 아직 시작 안 한 크롤·내용 만들기는 하지 않는다. 이미 돌고 있는 것은 끝나도 결과를 버린다
  const stop = () => {
    if (j.status === 'cancelled') throw Object.assign(new Error('cancelled'), { cancelled: true });
    if (paused) throw Object.assign(new Error('paused for redeploy'), { paused: true });
  };
  await Promise.all(j.items.map(async (it) => {
    if (it.status === 'failed' && !it.retry) return;      // 이어서 할 때: 이미 실패한 것은 그대로
    try {
      stop();
      if (it.bundle) {   // 묶음 상품: 필요한 구성품만 크롤 → 합쳐서 내용 만들기
        if (!it.crawled) {
          const need = it.bundle.filter((x) => x.register || it.force || x.refresh);
          const started = () => { if (it.status !== 'crawling') { it.status = 'crawling'; persist(j); } };
          for (const x of need) { await (x.refresh ? freshen(x, started) : sysRetry(it, () => crawlOnce(x.url, it.force, started))); x.crawled = true; }
          it.crawled = true;
          await persist(j, true);
          stop();
        }
        if (!j.items.some((x) => (x.register || x.force || x.refresh) && !x.crawled && x.status !== 'failed')) j.phase = 'content';
        it.status = 'working'; persist(j);
        const key = 'bundle:' + (j.check ? it.row : bundleKey(it));
        const base = await baseOf(j, it);
        const c = await sysRetry(it, () => {
          if (!contentBy.has(key)) {
            const p = contentSlot(() => { stop(); return contentForBundle(j.channel, it, it.bundleTitle, { check: j.check, keep: it.keep, out: it.outImgs, base }); });
            p.catch(() => { if (contentBy.get(key) === p) contentBy.delete(key); });
            contentBy.set(key, p);
          }
          return contentBy.get(key);
        });
        stop();
        if (c.text.length > CELL_MAX) throw Object.assign(new Error(`too long for one Excel cell (${c.text.length} chars)`), { stage: 'content' });
        texts.set(it.row, c.text);
        if (j.check) {
          const ai = await checksOf(j, it, c);
          if (retryable({ ...it, status: 'ok' }, ai)) it.retrying = 1; else noteCmpSkip(j, it, ai);
          Object.assign(it, { contentDigest: digest(c.text), ai, imgs: c.urls || [], unified: c.unified === true, hash: c.hash || '' });
          await saveTexts(j, texts, false);
          require('./slice-preview').ensure(it.imgs).catch(() => {});
        }
        Object.assign(it, { status: 'ok', error: '', images: c.images, allImages: c.allImages, chars: c.text.length, summaryErr: '', audit: c.audit || null });
        it.flags = flagsFor(j, it, c);
        it.videos = 0;
        persist(j);
        noteRow(j, it, c.text);
        return;
      }
      if ((it.register || it.force || it.refresh) && !it.crawled) {
        // 차례가 오면 '가져오는 중' (그 전에는 '등록 대기')
        const started = () => { it.status = 'crawling'; persist(j); };
        await (it.refresh ? freshen(it, started) : sysRetry(it, () => crawlOnce(it.url, it.force, started)));
        it.crawled = true;
        it.slug = cr.slugify(it.url);
        catalog.invalidate();
        const sum = cr.productSummary(it.slug);   // 목록에 새로 등록한 제품 썸네일·제목
        if (sum) Object.assign(it, { thumb: sum.thumb || '', title: sum.title || '' });
        await persist(j, true);   // 크롤이 끝난 것은 바로 기록 — 재시작해도 다시 크롤하지 않게
        stop();
      }
      if (!it.slug) it.slug = cr.slugify(it.url);
      if (!j.items.some((x) => (x.register || x.force || x.refresh) && !x.crawled && x.status !== 'failed')) j.phase = 'content';
      if (lgEmpty(it.slug)) throw Object.assign(new Error('no content on lg.com'), { empty: true });
      it.status = 'working'; persist(j);
      // Check: PDP 장이 나오면 앞 3장을 바로 알린다(it.early) — 화면이 그리드 칸 그림을 미리 받아 두고, 서버는 칸 미리보기를 먼저 만든다
      //   PDP 맨 위가 먼저 나오면(그리는 중) 그것부터 (onEarly) — 정식 슬라이스가 나오면 바뀐다. 그리기 차례는 작업의 앞 행부터 (prio)
      const sameSlug = () => j.items.filter((x) => x.slug === it.slug && x.status !== 'ok');
      const onSlices = j.check ? (urls) => { for (const x of sameSlug()) x.early = urls.slice(0, 3); rememberPdp(it.slug, j.channel, urls); require('./slice-preview').ensure(urls.slice(0, 3)).catch(() => {}); persist(j); } : null;
      const onEarly = j.check ? (url) => { for (const x of sameSlug()) if (!(x.early || []).length) x.early = [url]; persist(j); } : null;
      const prio = j.items.indexOf(it);
      // TikTok: 행마다 기존 설명의 인증 라벨이 다를 수 있다 → 제품 + 라벨 묶음마다 한 번 (그리기 · 요약은 캐시라 같은 제품이면 바로)
      // Shopee SG: 행마다 원래 글이 다르다 → 제품 + 원래 글마다 한 번
      const base = await baseOf(j, it);
      const ckey = j.channel === 'tiktok' && (it.keep || []).length ? it.slug + '|' + it.keep.join('|') : base !== undefined ? it.slug + '|' + digest(base) : it.slug;
      let c = await sysRetry(it, () => {
        if (!contentBy.has(ckey)) {
          const p = contentSlot(() => { stop(); return contentFor(j.channel, it.url, { check: j.check, onSlices, onEarly, prio, keep: it.keep, out: it.outImgs, base, desc: descOf(it) }); });
          p.catch(() => { if (contentBy.get(ckey) === p) contentBy.delete(ckey); });
          contentBy.set(ckey, p);
        }
        return contentBy.get(ckey);
      }, async (fk) => {   // 크롤 결과가 없으면(다른 크롤이 지웠거나 되살리기 전) 크롤부터 — 한 번만
        if (fk.code !== 'no_crawl' || it.sysCrawled) return;
        it.sysCrawled = 1;
        await crawlSlot(() => cr.crawl(it.url, { force: true, base: j.base, prio: 1, from: fromOf(j) }), undefined, { url: it.url, j }).catch((e) => console.warn('[bulk] 크롤 없음 → 다시 크롤 실패', it.slug, e.message));
        catalog.invalidate();
      });
      stop();
      if (j.check) {   // 자동 재시도(다시 크롤)는 기다리지 않는다 — 작업이 끝난 뒤 뒤에서 (retryLater). 그동안 화면엔 '검토 필요 · 다시 시도 중'
        const ai = await checksOf(j, it, c);
        if (retryable(it, ai)) it.retrying = 1; else noteCmpSkip(j, it, ai);
        Object.assign(it, { ai, contentDigest: digest(c.text), imgs: c.urls || [], unified: c.unified === true, hash: c.hash || '' }); stop();
        require('./slice-preview').ensure(it.imgs).catch(() => {}); }   // Check 화면용 작은 미리보기를 미리 (원본은 그대로)
      if (c.text.length > CELL_MAX) throw Object.assign(new Error(`too long for one Excel cell (${c.text.length} chars)`), { stage: 'content' });
      texts.set(it.row, c.text);
      if (j.check) await saveTexts(j, texts, false);
      Object.assign(it, { status: 'ok', error: '', images: c.images, allImages: c.allImages, chars: c.text.length, summaryErr: c.summaryErr, audit: c.audit || null, edited: !!c.edited, editedBy: c.editedBy || null });
      delete it.early;
      it.flags = flagsFor(j, it, c);
      it.videos = productVideos(readJson(path.join(OUT_DIR(), it.slug, 'mirror.json'))).length;   // 동영상 장면 바꾸기 버튼 (shared/clia-frame-picker.js)
    } catch (e) {
      if (e.cancelled || j.status === 'cancelled') { it.status = 'cancelled'; persist(j); return; }
      if (e.paused) { it.status = 'queued'; return; }   // 새 서버가 이어서 (크롤이 끝난 것은 crawled 로 남아 다시 크롤하지 않는다)
      const msg = String(e.message || e).slice(0, 300), fk = failKind(e);
      if (fk.code === 'empty') { Object.assign(it, { status: 'failed', empty: true, error: msg, flags: [{ code: 'empty', sev: 'info', msg }] }); persist(j); noteRow(j, it); return; }
      const stage = (it.register || it.force) && !it.crawled ? 'crawl' : 'content';
      // 시스템 실패(다시 해도 끝내 안 됨): 원인 종류만 행에 (화면은 시스템 상태 한 줄), 원문은 작업 기록 · 로그에만
      if (fk.sys) {
        Object.assign(it, { status: 'failed', sys: fk.code, error: msg, flags: [{ code: 'sys', sev: 'sys', stage }] });
        delete it.sysWait;
        console.warn('[bulk] 시스템 실패 — 다시 해도 안 됨', j.id, it.slug || it.url, fk.code, msg.slice(0, 160));
      } else Object.assign(it, { status: 'failed', error: msg, flags: [{ code: stage, sev: 'error', msg }] });
    }
    persist(j);
    noteRow(j, it, texts.get(it.row));
  }));
  if (j.status === 'cancelled') return;   // 중단했으면 엑셀을 만들지 않는다
  if (paused) return;                      // 재배포: 새 서버가 이어서 엑셀까지 만든다
  j.phase = 'write';
  if (j.check) {
    await transact(j, async () => { await saveTexts(j, texts, true); await writeResult(j, texts); });
    return;
  }
  for (const it of j.items) {
    if (it.status !== 'ok' || (j.check && incompletePdp(it))) continue;
    it.prevLen = String((sheet.rows.get(it.row) || new Map()).get(j.descCol) || '').trim().length;
    wb.setCell(j.sheet, it.row, j.descCol, texts.get(it.row));
  }
  // SKU 번호가 비어 있던 행에 사용자가 넣은 SKU
  for (const x of j.skus || []) if (j.skuCol) wb.setCell(j.sheet, x.row, j.skuCol, x.sku);
  if (!j.items.some((x) => x.status === 'ok')) throw new Error('no row could be filled');
  const buf = await wb.save();
  fs.mkdirSync(path.join(DIR, j.upload), { recursive: true });
  fs.writeFileSync(path.join(DIR, j.upload, `result-${j.id}.xlsx`), buf);
  await store.putBuffer(`bulk/${j.upload}/result-${j.id}.xlsx`, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').catch(() => {});
}

// 이 서버에서 지금 돌고 있는 작업 (2026-11-29): 배포 직후 resumeAll(약 1분 뒤 실행)이 그 사이 새로 시작한 작업을
//   '이어 할 작업'으로 보고 한 번 더 시작해, 다 된 행을 대기로 되돌리고 같은 작업을 두 번 돌렸다
//   (운영 c7843fa2d93a6586: 06:11:08 시작 → 06:11:22 resume → 'ready' 가 두 번, 결과 화면이 잠깐 '확인 필요 70').
const live = new Set();
function start(j) {
  if (live.has(j.id)) return j;
  live.add(j.id);
  jobs.set(j.id, j);
  j.status = 'running';
  if (!j.resumed) require('./system-status').event('job_start', { from: 'bulk', name: upNameOf(j), n: j.items.length });
  activeList((ids) => [...new Set([...ids, j.id])]).catch(() => {});
  runningJobs++;
  run(j)
    .then(() => { if (j.status !== 'cancelled' && !paused) j.status = 'ready'; })
    .catch((e) => { if (j.status === 'cancelled') return; j.status = 'failed'; j.error = e.message; console.error('[bulk] failed', j.id, e.message); })
    .finally(async () => {
      if (paused && j.status === 'running') {   // 재배포로 멈춤 — 「진행 중」으로 남겨 두고 새 서버가 이어 한다
        await persist(j, true).catch(() => {});
        console.log(`[bulk] paused for redeploy ${j.id} (${j.items.filter((x) => x.status === 'ok').length} ok so far)`);
        runningJobs--;
        live.delete(j.id);
        return;
      }
      runningJobs--;
      live.delete(j.id);
      j.finishedAt = Date.now(); j.phase = 'done';
      // 예상 시간 (bulk-eta.js): 크롤이 없던 작업의 행당 시간 — 처음부터 끝까지 돈 작업만 (재시작 · 이어 하기는 빼고)
      // CLIA 행의 행당 시간은 크롤이 있던 작업도 (2026-12-01) — CLIA 행이 다 끝난 시각 ÷ CLIA 행 수
      if (j.status === 'ready' && !j.resumed && j.ownDoneAt && j.ownN >= 10) require('./bulk-eta').record('own', (j.ownDoneAt - j.at) / 1000 / j.ownN);
      if (j.status !== 'cancelled') require('./system-status').event('job_done', { from: 'bulk', name: upNameOf(j), n: j.items.length, failed: j.items.filter((x) => x.status === 'failed').length });
      console.log(`[bulk] ${j.status} ${j.outName}: ok ${j.items.filter((x) => x.status === 'ok').length}, failed ${j.items.filter((x) => x.status === 'failed').length}`);
      if (j.status !== 'cancelled') await notify(j).catch((e) => console.warn('[bulk] notify', e.message));   // 중단한 작업은 메일을 보내지 않는다
      if (j.status === 'failed') await alertAdmin(j).catch((e) => console.warn('[bulk] admin alert', e.message));
      await transact(j, () => persist(j, true));
      await activeList((ids) => ids.filter((x) => x !== j.id)).catch(() => {});
      if (j.status === 'ready') kickRetries(j);
      if (j.group) await require('./bulk-group').childDone(j).catch((e) => console.warn('[bulk-group]', j.group, e.message));   // 통합 업로드: 메일 한 통 (2026-12-23)
    });
  return j;
}

// 만든 사람 (2026-12-03): 벌크 작업에 createdBy {id, name, at} — 본인 승인 막기 (auth/guard.js selfApproval).
// 제품 단위 승인(Review 화면 /api/v1/approvals)도 막으려고 제품 → 마지막으로 만든 사람을 따로 둔다 (bulk/jobs/made-by.json · 버킷)
const MADE_FILE = path.join(DIR, 'jobs', 'made-by.json');
let madeBy = null;
async function loadMadeBy() {
  if (madeBy) return madeBy;
  let o = readJson(MADE_FILE);
  if (!o) { const b = await store.getBuffer('bulk/jobs/made-by.json').catch(() => null); try { o = b && JSON.parse(b.toString('utf8')); } catch (_) {} }
  if (!madeBy) madeBy = o && typeof o === 'object' ? o : {};
  return madeBy;
}
async function noteMadeBy(j) {
  if (!j.createdBy) return;
  const m = await loadMadeBy();
  const slugs = new Set(j.items.flatMap((it) => (it.bundle ? it.bundle.map((x) => x.slug) : [it.slug])).filter(Boolean));
  for (const s of slugs) m[s] = { id: j.createdBy.id, name: j.createdBy.name, job: j.id, at: j.createdBy.at };
  const buf = Buffer.from(JSON.stringify(m));
  fs.mkdirSync(path.dirname(MADE_FILE), { recursive: true }); fs.writeFileSync(MADE_FILE, buf);
  await store.putBuffer('bulk/jobs/made-by.json', buf, 'application/json').catch(() => {});
}
/** 이 제품을 벌크로 마지막에 만든 사람 { id, name, job, at } — 기록 전(예전 작업)이면 null */
async function madeByOf(slug) { return (await loadMadeBy())[slug] || null; }
function create({ upload, channel, country, sheet, descCol, items, outName, base, notify: nt, lang, skus, skuCol, check, createdBy, by }) {
  const j = { id: crypto.randomBytes(8).toString('hex'), upload, channel, country: country || countryOf({ items }), sheet, descCol, items, outName, base, lang, check: check || null,
    skus: skus && skus.length && skuCol ? skus : [], skuCol: skuCol || null,
    notify: nt && nt.email ? { email: nt.email, lang } : null, status: 'running', phase: 'queued', error: '', at: Date.now(),
    createdBy: createdBy && createdBy.id ? { id: String(createdBy.id), name: String(createdBy.name || '').slice(0, 80), ...(createdBy.org ? { org: String(createdBy.org).slice(0, 60) } : {}), at: Date.now() } : null, ...(by ? { by: String(by).slice(0, 120) } : {}) };
  noteMadeBy(j).catch((e) => console.warn('[bulk] made-by', e.message));
  for (const [k, x] of jobs) if (Date.now() - (x.at || 0) > KEEP_MS) jobs.delete(k);
  cleanup();
  return start(j);
}

// 중단: 실수로 내보내기를 눌렀을 때. 이미 CLIA 에 등록한 제품은 그대로 두고, 엑셀은 만들지 않는다
async function cancel(j) {
  if (j.status !== 'running') return false;
  j.status = 'cancelled'; j.cancelledAt = Date.now();
  for (const it of j.items) if (it.status === 'queued') it.status = 'cancelled';
  console.log(`[bulk] cancel ${j.id} (${j.outName})`);
  await persist(j, true);
  await activeList((ids) => ids.filter((x) => x !== j.id)).catch(() => {});   // 재시작해도 다시 돌리지 않게
  return true;
}

// 재배포·재시작 뒤: 진행 중이던 작업을 이어서 (크롤이 끝난 제품은 캐시라 바로 넘어간다)
async function resumeAll() {
  const ids = await activeList().catch(() => []);
  for (const id of ids) {
    if (live.has(id)) continue;   // 이 서버가 이미 돌리고 있는 작업 (배포 뒤 새로 시작한 것) — 다시 시작하지 않는다
    const j = await getJob(id);
    if (!j || j.status !== 'running') { await activeList((xs) => xs.filter((x) => x !== id)).catch(() => {}); continue; }
    for (const it of j.items) if (it.status !== 'failed') it.status = 'queued';
    if (j.notify) j.notify.sending = false;   // 크롤이 끝난 것(crawled)은 내용만 다시
    // 남은 시간은 이어 한 뒤의 크롤로 다시 잰다 (멈춰 있던 시간을 빼고) · 행당 시간 기록에서도 뺀다
    Object.assign(j, { resumed: true, crawlAt: null, crawlBase: regProgress(j).done.size, resumedAt: Date.now(), ownBase: j.items.filter((x) => !isReg(x) && fin(x)).length });
    console.log(`[bulk] resume ${id} (${j.items.length} rows)`);
    start(j);
  }
}

// ── 끝났을 때 메일 (LG 메일 SMTP clia@lge.com — mail-send.js) — 내용은 bulk-mail.js ──
function notify(j) {
  return transact(j, async () => {
    const to = j.notify && j.notify.email;
    if (!to || !mailReady() || j.notify.sent) return;
    await sendMail(j, to);
  });
}
async function sendMail(j, to) {
  const base = (process.env.PUBLIC_BASE_URL || j.base || '').replace(/\/$/, '');
  // 완성된 엑셀을 메일에 첨부 (너무 크면 받기 링크만)
  let attachments;
  const denied = deliveryDenial(j);
  const bytes = denied ? null : await resultBytes(j);
  const buf = bytes && !deliveryDenial(j) ? bytes : null;
  if (buf && buf.length <= MAIL_ATTACH_MAX) {
    attachments = [{ filename: j.outName, content: buf.toString('base64') }];
    require('./archive').recordDelivery(j, buf);   // 메일로 내준 엑셀도 마켓에 올라갈 수 있다 (archive.js)
  }
  const m = require('./bulk-mail').build(j, { base, attached: !!attachments, reviewRequired: !!(j.check && !buf) });
  // 엑셀 먼저, 그다음 로고(붙인 그림 cid — bulk-mail.js)
  await mailer.sendMail({ to: [to], subject: m.subject, html: m.html, text: m.text, attachments: [...(attachments || []), ...(m.attachments || [])] });
  j.notify.sent = true;
}
// 작업이 실패하면 담당자(BULK_ADMIN_EMAIL, 쉼표로 여러 명 — 첫 번째 To, 나머지 CC)에게 자동으로 — 사용자가 메일을 신청했든 안 했든
async function alertAdmin(j) {
  const mail = require('./bulk-mail');
  const to = mail.admins();
  if (!to.length || !mailReady() || j.adminSent) return;
  j.adminSent = true;
  const m = mail.buildAdmin(j, { base: (process.env.PUBLIC_BASE_URL || j.base || '').replace(/\/$/, '') });
  // 첫 번째 담당자는 받는 사람(To), 나머지는 참조(CC)
  try { await mailer.sendMail({ to: [to[0]], ...(to.length > 1 ? { cc: to.slice(1) } : {}), subject: m.subject, html: m.html, text: m.text, ...(m.attachments && m.attachments.length ? { attachments: m.attachments } : {}), ...(j.notify && j.notify.email ? { reply_to: j.notify.email } : {}) }); }
  catch (e) { j.adminSent = false; throw e; }
}
const MAIL_ATTACH_MAX = 15 * 1024 * 1024;   // M365 SMTP 한도(기본 35MB, base64 로 약 1.37배)보다 넉넉히 작게
// 내보내기 시작 뒤 팝업에서 받은 메일 주소 — 이미 끝났으면 바로 보낸다
async function setNotify(j, email, lang) {
  await transact(j, async () => {
    j.notify = { email, lang: lang || j.lang || 'en' };
    await persist(j, true);
  });
  if (j.status !== 'running') { await notify(j); await transact(j, () => persist(j, true)); }
  return j;
}
// 한 통 (공유 링크 bulk-share.js · 계정 메일 auth/routes.js · 제품 등록 admin-imports.js 가 쓴다) — 보내는 곳은 mail-send.js 한 군데
async function postMail(payload) { return mailer.sendMail(payload); }   // { id, transport: 'smtp' | 'mx' | 'resend' | 'mx+resend', recipients?(MX 길: 받는 사람별 route · ok · code) } — 안 나가면 code(실패 종류) 가 붙은 Error
const mailReady = () => mailer.ready();   // SMTP(SMTP_HOST · SMTP_USER · SMTP_PASS) 또는 MX 직접 발송(MAIL_MX_HOST) 기준 — Resend 로 대신 보내지 않는다
function emailOk(e) {
  if (!/^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[a-z]{2,}$/i.test(String(e || ''))) return false;
  const allow = String(process.env.BULK_NOTIFY_DOMAINS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return !allow.length || allow.some((d) => String(e).toLowerCase().endsWith('@' + d) || String(e).toLowerCase().endsWith('.' + d));
}

module.exports = { deliverConfirmed, imagesView, imagesSave, _qaOf: qaOf, textDone, textsSave, textSave, sectionSave, sgSections, sgTextOf, saveTask, readTask, listTasks, noteTask, _baseOf: baseOf, _shopeeKeep: shopeeKeep, _keepsText: keepsText, prewarmCheck, _sliceBody: sliceBody, draftsReady, reviewTexts, _splitText: splitText, _pdpHtml: pdpHtml, _reviewGallery: reviewGallery, listJobs, _summaries: summaries, _summarize: summarize, finalCheck, asisOf, _asisCache: asisCache, missingAdd, missingUndo, missingMove, missingRetry, fixView, fixPdp, fixSave, fixUndo, fixSeen, deliverApproved, deliverBu, buState, _fixState: fixState, _groupOf: groupOf, _cmpOnly: cmpOnly, _crawlsFor: crawlsFor, _noteCmpSkip: noteCmpSkip, _redo: redo, shareInfo, excluded, postMail, persistNow: (j) => persist(j, true), _limiter: limiter, _lastPdp: lastPdp, _rememberPdp: rememberPdp, loadTexts, _prefetchImages: prefetchImages, version, whenChanged, _touch: touch, crawlQueue: () => crawlSlot.size(), countryOf, create, cancel, setNotify, getJob, jobView, resumeAll, saveUpload, readUpload, mailReady, emailOk, CRAWL_CONC, DIR, checkAction, exportBlocked, deliver, aiChecks, skuConflict, _kickRetries: kickRetries, RETRY_CONC, _commitRender: commitRender, _sendMail: sendMail, _contentFor: contentFor, _writeResult: writeResult, _fixPlan: fixPlan, _settleImg: settleImg, _sortBroken: sortBroken, _refetch: refetch, _giveUpFetch: giveUpFetch, _retryLater: retryLater, FETCH_GAP, _retryable: retryable, _lgEmpty: lgEmpty, _live: live, _fetchSlot: fetchSlot, _fairLimiter: fairLimiter, _sysOf: sysOf, _sysHeld: sysHeld, SYS_GAP, _flagsFor: flagsFor, madeByOf, _noteMadeBy: noteMadeBy, _resetMadeBy: () => { madeBy = null; } };
// 재배포 (drain.gate, 2026-12-19): 이전 서버가 마무리하는 동안 읽어 둔 작업 사본은 그 서버가 마치기 전 것 — 이 서버가 돌리고 있지 않은 것은 버리고 다시 읽게
module.exports.forgetStale = () => { for (const id of [...jobs.keys()]) if (!live.has(id) && !retryingJobs.has(id)) jobs.delete(id); };
module.exports.crawlView = crawlView;   // 어드민 시스템 현황
module.exports.crawlSlot = crawlSlot;   // 크롤 줄 — 어드민 제품 등록하기(admin-imports.js)도 같은 줄을 쓴다: 벌크와 합쳐 LG.com 에 동시 CRAWL_CONC 개까지 (2026-12-03)
// 통합 벌크 업로드 (bulk-group.js, 2026-12-23): 묶음 id 도 작업 id 처럼 — 위 함수들을 감싼다. 내보내는 것을 모두 적은 뒤 맨 끝에
Object.assign(module.exports, { _regProgress: regProgress, _units: units, _skipped: skipped, _noDecision: noDecision, _reviewLeft: reviewLeft, _buOf: buOf, _BUS: BUS });
require('./bulk-group').attach(module.exports);
