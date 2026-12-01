// analyze.cjs <dir> — res-<round>-<method>-<kind>.jsonl + .stat 파일을 읽어 표로
//   페이지 판정은 운영 코드(bulk-check-match.pagePublic)와 같은 규칙: A = verifyNode(redirect manual), 나머지 = verifyPage(최종 주소)
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const REPO = process.env.REPO || '/app';
const { pagePublic } = require(`${REPO}/bulk-check-match`);
const dir = process.argv[2];
const hidden = (v) => /\b(?:noindex|none)\b/i.test(v || '');
const parsed = (v) => { try { const u = new URL(v); return u.origin === 'https://www.lg.com' ? u : null; } catch (_) { return null; } };
const keyOf = (u) => u.pathname.replace(/\/+$/, '').replace(/\.html?$/i, '').toLowerCase();
function verdict(r) {
  const u = new URL(r.url), s = r.status;
  if (r.blocked || !s) return null;
  if (s === 404 || s === 410 || (s === 200 && hidden(r.robots))) return false;
  if (r.m === 'A') {
    if (s >= 300 && s < 400) { const to = parsed(new URL(r.location || '', u).href); return to && to.pathname.split('/')[1] === u.pathname.split('/')[1] && keyOf(to) !== keyOf(u) ? false : null; }
    if (s !== 200 || !/text\/html/i.test(r.ctype || '')) return null;
  } else {
    const to = parsed(r.final || r.url);
    if (to && keyOf(to) !== keyOf(u)) return to.pathname.split('/')[1] === u.pathname.split('/')[1] ? false : null;
    if (s !== 200) return null;
  }
  const head = r.head_z ? zlib.inflateSync(Buffer.from(r.head_z, 'base64')).toString() : '';
  const end = head.search(/<\/head\s*>/i);
  return end < 0 ? null : pagePublic(head.slice(0, end), u);
}
const q = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const files = fs.readdirSync(dir).filter((f) => /^res-.*\.jsonl$/.test(f));
const runs = {};
for (const f of files) {
  const [, round, m, kind] = f.match(/^res-(\w+)-(\w+)-(page|image|shot)\.jsonl$/) || [];
  if (!m) continue;
  const rows = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  let stat = {};
  try { const lines = fs.readFileSync(path.join(dir, f.replace('.jsonl', '.stat')), 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)); stat = Object.assign({}, ...lines); } catch (_) {}
  runs[`${round}|${m}|${kind}`] = { round, m, kind, rows, stat };
}
// 정답: 같은 주소에 대해 '판정을 낸' 방법들의 다수결 (페이지) · 해시 다수결 (이미지)
const truth = { page: new Map(), image: new Map() };
for (const kind of ['page', 'image']) {
  const votes = new Map();
  for (const r of Object.values(runs).filter((x) => x.kind === kind)) for (const row of r.rows) {
    const v = kind === 'page' ? verdict(row) : (row.status === 200 && row.sha ? row.sha : (row.status === 404 || row.status === 410 ? 'GONE' : null));
    if (kind === 'page') row.v = v; else row.v = v;
    if (v === null || v === undefined) continue;
    const m = votes.get(row.url) || new Map(); m.set(String(v), (m.get(String(v)) || 0) + 1); votes.set(row.url, m);
  }
  for (const [u, m] of votes) { const top = [...m].sort((a, b) => b[1] - a[1]); truth[kind].set(u, { v: top[0][0], split: top.length > 1 ? Object.fromEntries(m) : null }); }
}
const bySha = new Map();
for (const r of Object.values(runs)) for (const x of r.rows) if (x.sha && !bySha.has(x.sha)) bySha.set(x.sha, { size: x.size, sniff: x.sniff, dims: x.dims });
const table = [];
for (const r of Object.values(runs).sort((a, b) => (a.kind + a.round + a.m).localeCompare(b.kind + b.round + b.m))) {
  if (r.kind === 'shot') continue;
  const n = r.rows.length, blocked = r.rows.filter((x) => x.blocked).length, err = r.rows.filter((x) => !x.blocked && !x.status).length;
  const decided = r.rows.filter((x) => x.v !== null && x.v !== undefined);
  const wrong = decided.filter((x) => truth[r.kind].get(x.url) && String(x.v) !== truth[r.kind].get(x.url).v);
  const ms = r.rows.filter((x) => x.v !== null && x.v !== undefined).map((x) => x.ms);
  table.push({ kind: r.kind, round: r.round, m: r.m, n, decided: decided.length, unsure: n - decided.length, blocked, blockedPct: +(100 * blocked / n).toFixed(1), errors: err,
    wrong: wrong.length, wrongEx: wrong.slice(0, 5).map((x) => ({ url: x.url, got: String(x.v).slice(0, 12), truth: String(truth[r.kind].get(x.url).v).slice(0, 12), status: x.status, size: x.size, sniff: x.sniff, dims: x.dims, truthDims: (bySha.get(truth[r.kind].get(x.url).v) || {}).dims, ctype: x.ctype, truthSize: (bySha.get(truth[r.kind].get(x.url).v) || {}).size, truthSniff: (bySha.get(truth[r.kind].get(x.url).v) || {}).sniff })),
    wrongSniff: Object.fromEntries(Object.entries(wrong.reduce((a, x) => { const k = `${x.sniff || x.ctype || '?'}`; a[k] = (a[k] || 0) + 1; return a; }, {}))),
    // 진짜 Chrome(E2)이 받은 것과 같은가 — 이미지 바이트 · 페이지 판정의 기준을 사람이 쓰는 브라우저로
    vsE2: (() => { const e2 = runs[`${r.round}|E2|${r.kind}`]; if (!e2 || r.m === 'E2') return undefined; const m = new Map(e2.rows.filter((x) => x.v !== null && x.v !== undefined).map((x) => [x.url, String(x.v)]));
      const both = decided.filter((x) => m.has(x.url)); return { both: both.length, same: both.filter((x) => String(x.v) === m.get(x.url)).length }; })(),
    p50: q(ms, 0.5), p90: q(ms, 0.9), wall_s: r.stat.wall_s, cpu_s: r.stat.cpu_s, maxrss_mb: r.stat.maxrss_mb,
    credits: r.rows.reduce((s, x) => s + (+x.credits || 0), 0) || undefined, pool: r.stat.pool });
}
const splits = { page: [...truth.page].filter(([, t]) => t.split).slice(0, 20), image: [...truth.image].filter(([, t]) => t.split).length };
const shots = Object.values(runs).filter((r) => r.kind === 'shot').map((r) => ({ round: r.round, m: r.m, stat: r.stat, rows: r.rows.map((x) => ({ url: x.url, status: x.status, blocked: !!x.blocked, final: x.final, h: x.h, doc_h: x.doc_h, nbox: x.nbox, ms: x.ms, err: x.err, browser: x.browser })) }));
const truthDist = { page: {}, image: { n: truth.image.size } };
for (const [, t] of truth.page) truthDist.page[t.v] = (truthDist.page[t.v] || 0) + 1;
// Firecrawl 은 나중에 따로(변수를 넣고 다시 배포) 돌리므로, 그 표본 주소의 정답을 같이 남긴다
const sample = {};
for (const f of (process.env.FSAMPLE || '').split(',').filter(Boolean)) {
  const kind = /image/.test(f) ? 'image' : 'page';
  for (const u of fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)) sample[u] = truth[kind].get(u)?.v ?? null;
}
// 시도별 결과 (F 판정을 같은 규칙으로 보려고): F 만
const fRows = Object.values(runs).filter((r) => r.m === 'F').flatMap((r) => r.rows.map((x) => ({ url: x.url, kind: r.kind, v: x.v, status: x.status, ms: x.ms, credits: x.credits, err: x.err })));
console.log(JSON.stringify({ table, splits, truthDist, shots, sample, fRows }));
