/**
 * slice-preview.js — 상세 이미지(슬라이스)의 작은 미리보기 (2026-11-26, 벌크 Check)
 *
 *   GET /media/slices-p/<hash>/<file>  → 폭 400px JPEG (원본 /media/slices/<hash>/<file> 은 1000px — 엑셀 · 다운로드는 원본 그대로)
 *   GET /media/slices-t/<hash>/<file>  → 폭 320px WebP (2026-12-01, 그리드 칸 — 400 JPEG 의 1/3쯤)
 *   GET /media/slices-m/<hash>/<file>  → 폭 1000px WebP (2026-12-02, 하나씩 보기 카드 — 2배 화면에서 카드가 ~940px 로 그려져 400 은 뭉개짐.
 *                                        원본(1000px JPEG q88)과 같은 폭, q80 — 스펙 표 글자는 q86 과 구별되지 않고 21% 작다)
 *   ensure(urls)                       → 미리 만들어 둔다 (벌크 준비가 끝난 제품 — Review 화면이 바로 받게). 그리드 칸 앞 3장이 먼저, 그다음 하나씩 보기용 1000 WebP
 *   GET /media/fullshot-t/<key>/<v>/<i>.webp → lg.com 전체 캡처(/media/fullshot/<key>.jpg)를 위에서부터 높이 1000px 씩 자른 i 번째 (2026-12-09, Compare with LG.com —
 *                                        960×7791 한 장(2~3MB)을 다 받을 때까지 회색이던 것을 위 조각부터 바로). v = 캡처 바이트 수 (다시 찍으면 바뀐다). 로컬에만 둔다 (다시 만들기 0.5초)
 * 처음 요청 때 만들고 로컬(media-cache/slices-p · slices-t) + 버킷(media-slices-p/ · media-slices-t/)에 둔다 → 재배포 뒤에도 다시 안 만든다.
 * 만들기는 파이썬 일꾼(crawler-py/preview_worker.py, Pillow) 2개(SLICE_PREVIEW_WORKERS)를 띄워 두고 한 장씩 맡긴다 — 화면이 기다리는 것이 먼저.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const store = require('./crawl-store');

const paths = { src: path.join(__dirname, 'media-cache', 'slices') };   // 원본 사본 (시험이 바꿔 쓴다)
// 두 가지 (2026-12-01): p = 폭 400px JPEG (검수 카드 · 자세히 보기), t = 폭 320px WebP (그리드 칸 — 칸이 104~196px 라 이 정도면 2배 화면에서도 선명, 크기는 1/3쯤)
const KINDS = {
  p: { dir: path.join(__dirname, 'media-cache', 'slices-p'), key: 'media-slices-p', w: 400, ext: '.jpg', type: 'image/jpeg' },
  t: { dir: path.join(__dirname, 'media-cache', 'slices-t'), key: 'media-slices-t', w: 320, ext: '.webp', type: 'image/webp', fmt: 'webp' },
  // m = 폭 1000px WebP (2026-12-02): 하나씩 보기 카드 (공유 링크 포함) — 카드 폭 × 화면 배율이 400 을 넘으면 이것 (bulk-check.js sharp)
  m: { dir: path.join(__dirname, 'media-cache', 'slices-m'), key: 'media-slices-m', w: 1000, ext: '.webp', type: 'image/webp', fmt: 'webp', q: 80 },
};
const okName = (hash, file) => /^[0-9a-f]{20}$/.test(hash) && /^[\w-]+\.(jpg|png)$/.test(file);

// 일꾼(파이썬 · Pillow) 여러 개 + 차례 (2026-12-01, 운영 측정: 재배포 직후 그리드가 한꺼번에 391장을 청하자 한 일꾼 앞에 줄이 서 0.7~3초씩).
//   차례는 셋 — 0 화면이 지금 기다리는 것 · 1 그리드 칸 미리 만들기 · 2 나머지 장 미리 만들기. 뒤 차례에 있던 것을 화면이 청하면 앞으로 옮긴다
const WORKERS = Math.max(1, Math.min(4, parseInt(process.env.SLICE_PREVIEW_WORKERS, 10) || 2));
const pool = [], queues = [[], [], []];
const drop = (slot) => { const k = pool.indexOf(slot); if (k >= 0) pool.splice(k, 1); };   // 멈춘 일꾼은 바로 빼서 새 일을 주지 않게
let seq = 0;
function spawnWorker() {
  const dir = path.join(__dirname, 'crawler-py');
  const venv = path.join(dir, '.venv', 'bin', 'python');
  const py = process.env.CRAWLER_PYTHON || (fs.existsSync(venv) ? venv : 'python3');
  const w = require('child_process').spawn(py, ['preview_worker.py'], { cwd: dir, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  const slot = { w, cur: null, buf: '' };
  w.stdout.on('data', (d) => {
    slot.buf += d;
    let i;
    while ((i = slot.buf.indexOf('\n')) >= 0) {
      const line = slot.buf.slice(0, i); slot.buf = slot.buf.slice(i + 1);
      let m = null; try { m = JSON.parse(line); } catch (_) { continue; }
      const t = slot.cur; if (!t || t.id !== m.id) continue;
      slot.cur = null; clearTimeout(t.timer);
      m.ok ? t.ok(m) : t.no(new Error(m.error || 'preview failed'));   // 결과 줄 그대로 (op: 'sharp' 는 w · h · sharp · n)
      pump();
    }
  });
  w.stderr.on('data', (d) => console.warn('[slice-preview]', String(d).trim().slice(0, 300)));
  w.on('exit', () => {
    drop(slot);
    if (slot.cur) { clearTimeout(slot.cur.timer); slot.cur.no(new Error('preview worker exited')); }
    pump();
  });
  w.stdin.on('error', () => {});
  pool.push(slot);
  return slot;
}
function pump() {
  for (;;) {
    const q = queues.find((x) => x.length); if (!q) return;
    let slot = pool.find((x) => !x.cur);
    if (!slot && pool.length < WORKERS) slot = spawnWorker();
    if (!slot) return;
    const t = q.shift();
    slot.cur = t;
    t.timer = setTimeout(() => { if (slot.cur === t) { slot.cur = null; t.no(new Error('preview timeout')); drop(slot); slot.w.kill(); } }, 30 * 1000);
    slot.w.stdin.write(JSON.stringify({ ...t.job, id: t.id }) + '\n');
  }
}
// 일꾼에게 한 장 맡기기 — job: { src, dst, w[, h, fmt] } (img-thumb.js 도 같은 일꾼을 쓴다). prio 0(기본) · 1 · 2
const run = (job, prio = 0) => {
  let task;
  const p = new Promise((ok, no) => { task = { id: ++seq, job, ok, no }; });
  task.p = p;
  queues[Math.max(0, Math.min(2, prio))].push(task);
  pump();
  return p;
};
const raise = (task, prio) => {   // 이미 줄에 있는 것을 앞 차례로
  for (let k = prio + 1; k < queues.length; k++) {
    const i = queues[k].indexOf(task);
    if (i >= 0) { queues[k].splice(i, 1); queues[prio].push(task); pump(); return; }
  }
};

const making = new Map();   // 같은 그림을 동시에 두 번 만들지 않게 — { p: Promise, task, prio }
function make(hash, file, kind = 'p', prio = 0) {
  const K = KINDS[kind];
  const dst = path.join(K.dir, hash, file.replace(/\.(png|jpg)$/, K.ext));
  if (fs.existsSync(dst)) return Promise.resolve(dst);
  const k = kind + ':' + hash + '/' + file;
  const cur = making.get(k);
  if (cur) { if (prio < cur.prio) { cur.prio = prio; if (cur.task) raise(cur.task, prio); } return cur.p; }
  const m = { prio, task: null };
  m.p = (async () => {
    const key = `${K.key}/${hash}/${path.basename(dst)}`;
    const cached = await store.getBuffer(key).catch(() => null);   // 재배포 뒤: 버킷에 있으면 그대로
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (cached) { fs.writeFileSync(dst, cached); return dst; }
    const src = path.join(paths.src, hash, file);
    if (!fs.existsSync(src)) {   // 원본도 로컬에 없으면 버킷에서 (/media/slices 와 같은 방식)
      const b = await store.getBuffer(`media-slices/${hash}/${file}`).catch(() => null);
      if (!b) return null;
      fs.mkdirSync(path.dirname(src), { recursive: true });
      fs.writeFileSync(src, b);
    }
    const job = { src, dst, w: K.w, ...(K.fmt ? { fmt: K.fmt } : {}), ...(K.q ? { q: K.q } : {}) };
    const p = run(job, m.prio);
    m.task = queues.flat().find((x) => x.p === p) || null;
    await p;
    m.task = null;
    store.putBuffer(key, fs.readFileSync(dst), K.type).catch((e) => console.warn('[slice-preview] 버킷 업로드 실패', key, e.message));
    return dst;
  })().finally(() => making.delete(k));
  making.set(k, m);
  return m.p;
}

const parse = (u) => /\/media\/slices\/([0-9a-f]{20})\/([\w-]+\.(?:jpg|png))/.exec(String(u));
// 그리드 칸이 쓰는 앞 장 수 (bulk-check.js fill — 통과한 칸은 앞 3장)
const TILE_N = 3;
/** 미리 만들어 두기 — 슬라이스 주소들(/media/slices/<hash>/<file>). 실패해도 예외 없음 (요청 때 다시 만든다).
 *  그리드 칸(앞 3장, 320 WebP)을 먼저 — 모든 행의 칸이 나머지 장보다 앞 차례. 그다음 1000 WebP 전부(하나씩 보기 카드, 2026-12-02 — 예전엔 400 JPEG.
 *  400 은 받기 직전 표 미리보기 · 좁은 화면만 쓰여 요청 때 만든다) */
async function ensure(urls) {
  const ms = (urls || []).map(parse).filter(Boolean);
  await Promise.all(ms.slice(0, TILE_N).map((m) => make(m[1], m[2], 't', 1).catch(() => null)));
  await Promise.all(ms.map((m) => make(m[1], m[2], 'm', 2).catch(() => null)));
}

// 캡처 조각 (2026-12-09): 한 장을 한 번에 다 자른다 (요청 조각마다 7791px 를 다시 디코드하지 않게)
paths.fullshot = path.join(__dirname, 'media-cache', 'fullshot');
paths.fullshotT = path.join(__dirname, 'media-cache', 'fullshot-t');
const TILE_STEP = 1000;
async function fullshotTile(key, v, i) {
  const dst = path.join(paths.fullshotT, `${key}-${v}`);
  const one = `${dst}-${i}.webp`;
  if (fs.existsSync(one)) return one;
  const k = 'ft:' + key + '-' + v;
  let m = making.get(k);
  if (!m) {
    m = { prio: 0, task: null };
    m.p = (async () => {
      const src = path.join(paths.fullshot, `${key}.jpg`);
      if (!fs.existsSync(src)) {   // 재배포 뒤: 버킷에서 (server.js fullshotReady 와 같은 열쇠)
        const b = await store.getBuffer(`media-fullshot/${key}.jpg`).catch(() => null);
        if (!b || b.length < 80 * 1024) return null;
        fs.mkdirSync(paths.fullshot, { recursive: true });
        fs.writeFileSync(src, b);
      }
      fs.mkdirSync(paths.fullshotT, { recursive: true });
      await run({ op: 'tiles', src, dst, step: TILE_STEP, q: 80 }, 0);
      return true;
    })().finally(() => making.delete(k));
    making.set(k, m);
  }
  if (!(await m.p) && !fs.existsSync(one)) return null;
  return fs.existsSync(one) ? one : null;
}

const router = express.Router();
const serve = (kind) => async (req, res) => {
  const { hash, file } = req.params;
  if (!okName(hash, file)) return res.status(400).end();
  try {
    const abs = await make(hash, file, kind, 0);
    if (!abs) return res.status(404).end();
    res.set({ 'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*' });
    res.type(KINDS[kind].type).sendFile(abs);
  } catch (e) {
    console.warn('[slice-preview]', kind, hash, file, e.message);
    res.redirect(302, `/media/slices/${hash}/${file}`);   // 못 만들면 원본으로
  }
};
// 첫 장 먼저 (2026-12-01): 그리는 중인 PDP 의 맨 위 (server.js slice-html earlyId) — 정식 슬라이스가 나오면 화면이 바꾼다
const EARLY_DIR = path.join(__dirname, 'media-cache', 'slices-early');
const events = new (require('events'))();
events.setMaxListeners(0);
// 먼저 보여 준 맨 위 그림은 잠깐만 쓴다 — 6시간 지난 것은 지운다 (한 시간마다)
setInterval(() => {
  let names = []; try { names = fs.readdirSync(EARLY_DIR); } catch (_) { return; }
  for (const n of names) { const f = path.join(EARLY_DIR, n); try { if (Date.now() - fs.statSync(f).mtimeMs > 6 * 3600 * 1000) fs.rmSync(f, { force: true }); } catch (_) {} }
}, 3600 * 1000).unref();
router.get('/media/slices-early/:id', (req, res) => {
  const m = /^([\w-]{1,64})\.jpg$/.exec(req.params.id);
  if (!m) return res.status(400).end();
  const abs = path.join(EARLY_DIR, `${m[1]}.jpg`);
  if (!fs.existsSync(abs)) return res.status(404).end();
  res.set('Cache-Control', 'public, max-age=3600').type('jpeg').sendFile(abs);
});
router.get('/media/fullshot-t/:key/:v/:file', async (req, res) => {
  const { key, v, file } = req.params, m = /^(\d{1,3})\.webp$/.exec(file);
  if (!/^[0-9a-f]{20}$/.test(key) || !/^\d{1,12}$/.test(v) || !m) return res.status(400).end();
  try {
    const abs = await fullshotTile(key, v, +m[1]);
    if (!abs) return res.status(404).end();
    res.set({ 'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*' });
    res.type('image/webp').sendFile(abs);
  } catch (e) {
    console.warn('[slice-preview] fullshot tile', key, file, e.message);
    res.status(404).end();
  }
});
router.get('/media/slices-p/:hash/:file', serve('p'));
router.get('/media/slices-t/:hash/:file', serve('t'));
router.get('/media/slices-m/:hash/:file', serve('m'));

module.exports = { router, ensure, run, make, KINDS, TILE_STEP, paths, events, EARLY_DIR, _stop: () => { for (const x of pool.splice(0)) x.w.kill(); } };   // _stop: 시험이 일꾼을 끝낼 때
