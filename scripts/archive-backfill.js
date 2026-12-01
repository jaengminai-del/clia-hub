#!/usr/bin/env node
/**
 * scripts/archive-backfill.js — 예전 벌크 업로드를 Archive 에 채우기 (2026-12-01)
 *
 * 기본은 미리 보기(dry-run): 아무것도 쓰지 않고, 쓰면 무엇이 생길지(새 상품 · 새 버전 · 그대로)만 센다.
 * --apply 를 줘야 archive/ 에 쓴다. 업로드 경로와 같은 기록(archive.recordAll · 정규화 비교)을 쓴다.
 *
 *   node scripts/archive-backfill.js                      미리 보기 (전부)
 *   node scripts/archive-backfill.js --apply --limit 50   50개만 쓰고 멈춤 — 다음은 마지막 줄의 --from 으로 이어서
 *   node scripts/archive-backfill.js --from 2026-11-01    그날 이후 업로드부터 (또는 --from <업로드 ID>)
 *   node scripts/archive-backfill.js --count              업로드 수 · 기간 · 버킷 보관 규칙만 (읽기 전용)
 *   node scripts/archive-backfill.js --assign <업로드 ID> --market shopee --country th [--apply]   마켓 · 국가를 못 정했던 업로드 지정
 *   --json                                                 마지막 요약을 JSON 으로
 *   서버 자동 실행: 환경 변수 ARCHIVE_BACKFILL=dry|apply (auto() — 아래)
 *
 * 읽는 곳 (읽기만): 버킷 bulk/<업로드>/source.xlsx · meta.json(올린 시각 · 파일 이름) — 없으면 로컬 media-cache/bulk/…,
 *   작업 bulk/jobs/*.json (그 업로드로 만든 작업의 마켓 · 나라), bulk/history.json (상품 ID → 나라).
 * 순서: 올린 시각 → 파일 이름의 export 시각 → 업로드 ID. 버전 번호는 내용이 처음 보인 때 순서라, 이미 기록된 최근 업로드보다
 *   오래된 파일을 나중에 넣어도 v1 이 가장 오래된 내용이 된다.
 * 하지 않는 것: LG.com · Firecrawl 호출, 이미지 사본(글 · 이미지 주소만), bulk/ 아래 쓰기. 이미 기록된 업로드 ID 는 건너뛴다(멱등).
 */
const fs = require('fs');
const path = require('path');
const store = require('../crawl-store');
const archive = require('../archive');
const xlsx = require('../bulk-xlsx');

let LOCAL = null;
const BULK_DIR = () => LOCAL || require('../bulk-jobs').DIR;   // 로컬 media-cache/bulk (테스트는 setLocalDir)
const setLocalDir = (d) => { LOCAL = d; };
const ID = /^[0-9a-f]{16}$/;

function args(argv) {
  const o = { apply: false, limit: 0, from: '', count: false, json: false, assign: '', market: '', country: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i] || '';
    if (a === '--apply') o.apply = true;
    else if (a === '--dry-run') o.apply = false;
    else if (a === '--limit') o.limit = Math.max(0, parseInt(next(), 10) || 0);
    else if (a === '--from') o.from = next();
    else if (a === '--count') o.count = true;
    else if (a === '--json') o.json = true;
    else if (a === '--assign') o.assign = next();
    else if (a === '--market') o.market = next();
    else if (a === '--country') o.country = next().toLowerCase();
    else throw new Error('unknown option ' + a);
  }
  return o;
}

// ── 읽기 (버킷 → 로컬, 로컬 캐시는 쓰지 않는다) ──
async function read(key) {
  const local = path.join(BULK_DIR(), key.replace(/^bulk\//, ''));
  if (fs.existsSync(local)) return fs.readFileSync(local);
  return store.enabled() ? store.getBuffer(key).catch(() => null) : null;
}
const readJson = async (key) => { const b = await read(key); try { return b ? JSON.parse(b.toString('utf8')) : null; } catch (_) { return null; } };

async function keys(prefix) {
  const out = new Set();
  if (store.enabled()) for (const k of (await store.listRemote(prefix)).keys()) out.add(k);
  const walk = (dir, rel) => { let es = []; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of es) { const r = rel + e.name; if (e.isDirectory()) walk(path.join(dir, e.name), r + '/'); else out.add('bulk/' + r); } };
  walk(BULK_DIR(), '');
  return [...out].filter((k) => k.startsWith(prefix));
}

/** 업로드 목록 (시간순) — [{ id, fileName, at, exportAt, job }] · 원본이나 meta 가 없는 것은 { id, missing } */
async function uploads(log) {
  const all = await keys('bulk/');
  const ids = new Set(), metas = new Set(), sources = new Set();
  for (const k of all) {
    const m = /^bulk\/([0-9a-f]{16})\/(source\.xlsx|meta\.json)$/.exec(k);
    if (!m) continue;
    ids.add(m[1]);
    (m[2] === 'meta.json' ? metas : sources).add(m[1]);
  }
  // 작업: 그 업로드로 만든 작업의 마켓 · 나라 (여러 개면 처음 것)
  const jobOf = new Map();
  const jobKeys = all.filter((k) => /^bulk\/jobs\/[0-9a-f]{16}\.json$/.test(k));
  for (const k of jobKeys) {
    const j = await readJson(k);
    if (!j || !ID.test(j.upload || '') || jobOf.has(j.upload)) continue;
    jobOf.set(j.upload, { channel: j.channel, country: require('../bulk-jobs').countryOf(j) });
  }
  log(`업로드 ${ids.size}개 (원본 ${sources.size} · meta ${metas.size}) · 작업 ${jobKeys.length}개`);
  const list = [];
  for (const id of ids) {
    if (!sources.has(id)) { list.push({ id, missing: 'source.xlsx missing', at: 0 }); continue; }
    const meta = await readJson(`bulk/${id}/meta.json`);
    if (!meta || !(meta.at > 0)) { list.push({ id, missing: 'meta.json missing (upload time unknown)', at: 0 }); continue; }
    const fileName = meta.fileName || 'upload.xlsx';
    list.push({ id, fileName, at: meta.at, exportAt: archive.exportAt(fileName, meta.at), job: jobOf.get(id) || null });
  }
  const ms = (u) => (u.exportAt ? Date.parse(u.exportAt + 'Z') : u.at);
  return list.sort((a, b) => a.at - b.at || ms(a) - ms(b) || a.id.localeCompare(b.id));
}

// 상품 ID 히스토리 (bulk/history.json, 읽기만) → { cc: Set(ids) }
async function history() {
  const h = await readJson('bulk/history.json');
  return Object.fromEntries(Object.entries(h || {}).map(([c, a]) => [c, new Set(a)]));
}

const day = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');

/**
 * 채우기 본체 (명령줄 · 서버 자동 실행이 같이 쓴다).
 * opts: apply · limit · from · compact(서버 로그: 업로드마다 한 줄 대신 10개마다 진행) · pauseMs(업로드 사이 쉬기) ·
 *       stop()(true 면 다음 업로드를 시작하지 않음 — 재배포) · busy(n)(지금 처리 중 0/1)
 */
async function run(opts = {}, log = console.log) {
  const o = { apply: false, limit: 0, from: '', compact: false, pauseMs: 0, stop: () => false, busy: () => {}, ...opts };
  const body = async () => {
    const t0 = Date.now();
    log(`${o.compact ? 'start ' : 'Archive backfill — '}${o.apply ? 'APPLY (archive/ 에 씀)' : 'DRY-RUN (아무것도 쓰지 않음)'} · 버킷 ${store.enabled() ? '켜짐' : '꺼짐 (로컬만)'}`);
    const list = await uploads(log);
    const hist = await history();
    const S = { mode: o.apply ? 'apply' : 'dry-run', uploads: list.length, recorded: 0, pending: 0, newItems: 0, newVersions: 0, same: 0,
      skipped: {}, byMarketCountry: {}, pendingList: [], errors: [], next: null, stopped: false };
    const skip = (why) => { S.skipped[why] = (S.skipped[why] || 0) + 1; };
    const line = (msg) => { if (!o.compact) log(msg); };
    let started = !o.from, done = 0;
    const fromTime = /^\d{4}-\d{2}-\d{2}/.test(o.from) ? Date.parse(o.from) : null;
    for (const [i, u] of list.entries()) {
      if (o.compact && i && i % 10 === 0) log(`${i}/${list.length} · 기록 ${S.recorded} · 보류 ${S.pending} · 건너뜀 ${Object.values(S.skipped).reduce((x, y) => x + y, 0)}`);
      if (!started) started = ID.test(o.from) ? u.id === o.from : fromTime != null && u.at >= fromTime;
      if (!started) { skip('before --from'); continue; }
      const tag = `[${i + 1}/${list.length}] ${u.at ? day(u.at) : '—'} ${u.id} ${u.fileName || ''}`;
      if (u.missing) { line(`${tag}  건너뜀: ${u.missing}`); skip(u.missing); continue; }
      if (o.stop()) { S.stopped = true; S.next = u.id; log(`멈춤 (재배포) — 다음 시작 때 ${u.id} 부터 이어서`); break; }
      // 이미 한 것은 원본을 읽지도 않고 건너뜀 (재시작해도 빠르게)
      if (await archive.getJson(`archive/uploads/${u.id}.json`)) { line(`${tag}  건너뜀: already recorded`); skip('already recorded'); continue; }
      const held = await archive.getJson(`archive/pending/${u.id}.json`);
      if (held && !held.resolved) { line(`${tag}  건너뜀: pending — needs assign`); skip('pending — needs assign'); continue; }
      if (o.limit && done >= o.limit) { S.next = u.id; break; }
      o.busy(1);
      try {
        const buf = await read(`bulk/${u.id}/source.xlsx`);
        let wb, analysis;
        try { wb = await xlsx.load(buf); analysis = require('../bulk-routes').analyze(wb, u.fileName); }
        catch (e) { log(`${tag}  건너뜀: 읽을 수 없음 (${e.message})`); skip('unreadable file'); continue; }
        const r = await archive.recordAll({ upload: u.id, buf, wb, analysis, rows: archive.rowsOf(analysis), selected: '', fileName: u.fileName,
          uploadAt: u.at, job: u.job, hist });
        if (r.status === 'skip') { line(`${tag}  건너뜀: ${r.reason}`); skip(r.reason); continue; }
        done++;
        if (r.status === 'pending') {
          S.pending++; S.pendingList.push({ id: u.id, fileName: u.fileName, reason: r.reason, market: r.market || '', country: r.country || '' });
          log(`${tag}  보류: ${r.reason}${r.market ? ' · ' + r.market : ''} — 지정: --assign ${u.id} --market <shopee|lazada> --country <cc>`);
          continue;
        }
        const m = r.man, k = `${m.market}-${m.country}`;
        S.recorded++; S.newItems += m.stats.newItems; S.newVersions += m.stats.newVersions; S.same += m.stats.same;
        S.byMarketCountry[k] = S.byMarketCountry[k] || new Set();
        Object.keys(m.items).forEach((p) => S.byMarketCountry[k].add(p));
        line(`${tag}  ${m.market}/${m.country} · 상품 ${Object.keys(m.items).length} → 새 상품 ${m.stats.newItems} · 새 버전 ${m.stats.newVersions} · 그대로 ${m.stats.same}`);
      } catch (e) {   // 하나가 실패해도 나머지는 계속
        S.errors.push({ id: u.id, fileName: u.fileName || '', error: String(e.message || e).slice(0, 200) });
        log(`${tag}  건너뜀: 오류 (${String(e.message || e).slice(0, 200)})`); skip('error');
      } finally {
        o.busy(0);
        await new Promise((r) => setImmediate(r));   // 요청 처리에 양보
        if (o.pauseMs) await new Promise((r) => setTimeout(r, o.pauseMs));
      }
    }
    S.byMarketCountry = Object.fromEntries(Object.entries(S.byMarketCountry).map(([k, set]) => [k, set.size]));
    S.seconds = Math.round((Date.now() - t0) / 1000);
    if (!o.compact) log('');
    log(`${o.compact ? 'done' : '요약'} (${S.mode}${o.compact ? `, ${S.seconds}초` : ''}): 업로드 ${S.uploads}개 중 기록 ${S.recorded} · 보류 ${S.pending}`);
    log(`  마켓 · 국가별 상품: ${Object.entries(S.byMarketCountry).map(([k, n]) => `${k} ${n}`).join(', ') || '없음'}`);
    log(`  새 상품 ${S.newItems} · 새 버전 ${S.newVersions} · 그대로(같은 내용) ${S.same}`);
    log(`  건너뜀: ${Object.entries(S.skipped).map(([k, n]) => `${k} ${n}`).join(', ') || '없음'}`);
    if (S.next && !S.stopped) log(`  이어서: node scripts/archive-backfill.js ${o.apply ? '--apply ' : ''}--limit ${o.limit} --from ${S.next}`);
    if (!o.apply) log('  (미리 보기 — 아무것도 쓰지 않았습니다)');
    return S;
  };
  return o.apply ? body() : archive.withDryRun(body);
}

/** 마켓 · 국가를 못 정했던 업로드를 지정해서 기록 */
async function assign({ assign: id, market, country, apply }, log = console.log) {
  if (!ID.test(id) || !['shopee', 'lazada'].includes(market) || !/^[a-z]{2}$/.test(country)) throw new Error('--assign <upload id> --market shopee|lazada --country <cc>');
  const body = async () => {
    const meta = await readJson(`bulk/${id}/meta.json`);
    let buf = await read(`bulk/${id}/source.xlsx`), fileName = meta && meta.fileName, at = meta && meta.at;
    if (!buf) {   // 나라가 달라 거절된 업로드는 Archive 쪽에만 파일이 있다
      const p = await archive.getJson(`archive/pending/${id}.json`);
      buf = p && await archive.get(`archive/files/${p.file}.xlsx`); fileName = p && p.fileName; at = p && p.uploadAt;
    }
    if (!buf) throw new Error('upload not found: ' + id);
    const wb = await xlsx.load(buf), analysis = require('../bulk-routes').analyze(wb, fileName || 'upload.xlsx');
    const r = await archive.recordAll({ upload: id, buf, wb, analysis, rows: archive.rowsOf(analysis), fileName, uploadAt: at, market, country });
    log(`${id} → ${r.status}${r.reason ? ' (' + r.reason + ')' : ''}${r.man ? ` · 상품 ${Object.keys(r.man.items).length} · 새 버전 ${r.man.stats.newVersions}` : ''}${apply ? '' : ' (미리 보기)'}`);
    return r;
  };
  return apply ? body() : archive.withDryRun(body);
}

/** 업로드 수 · 기간 · 버킷 보관 규칙 (읽기 전용) */
async function count(log = console.log) {
  const list = await uploads(log);
  const ok = list.filter((u) => !u.missing);
  const months = {};
  for (const u of ok) { const m = new Date(u.at).toISOString().slice(0, 7); months[m] = (months[m] || 0) + 1; }
  log(`기간: ${ok.length ? `${day(ok[0].at)} ~ ${day(ok[ok.length - 1].at)}` : '—'} · 월별 ${Object.entries(months).map(([m, n]) => `${m} ${n}`).join(', ')}`);
  log(`원본 또는 meta 없음: ${list.length - ok.length}`);
  if (store.enabled()) log(`Archive 에 이미 기록된 업로드: ${(await store.listRemote('archive/uploads/')).size}`);
  if (store.enabled()) {
    try {
      const { GetBucketLifecycleConfigurationCommand } = require('@aws-sdk/client-s3');
      const r = await store.s3().send(new GetBucketLifecycleConfigurationCommand({ Bucket: store.bucketName() }));
      log(`버킷 보관 규칙: ${JSON.stringify(r.Rules || [])}`);
    } catch (e) { log(`버킷 보관 규칙: 없음 또는 확인 불가 (${e.name || e.message})`); }
  }
  return { uploads: list.length, ok: ok.length, months };
}

/**
 * 서버가 스스로 (2026-12-01 — 운영 셸 없이): 환경 변수 ARCHIVE_BACKFILL
 *   없음 · 빈 값 = 아무것도 안 함 · 'dry' = 미리 보기(쓰기 없음, 로그만) · 'apply' = 기록 + 요약을 버킷 archive/backfill-report.json 에
 * 서버가 뜬 뒤 delayMs(기본 60초) 뒤, 버킷 → 로컬 제품 데이터를 받고 이전 서버가 끝난 뒤(drain gate) 시작한다.
 * 한 번에 하나씩, 업로드 사이 pauseMs(기본 300ms) 쉬며 요청 처리에 양보. 재배포 때(drain)는 다음 업로드를 시작하지 않고 멈춘다.
 * 이미 기록된 업로드는 건너뛰므로 켜 둔 채 다시 시작해도 안전 — 할 일이 없으면 버킷에 아무것도 쓰지 않는다.
 */
let autoRun = null;
function auto({ mode = process.env.ARCHIVE_BACKFILL, delayMs = 60000, pauseMs = 300, log, gate } = {}) {
  const m = String(mode || '').trim().toLowerCase();
  if (!m) return null;
  const L = log || ((x) => console.log('[archive-backfill] ' + x));
  if (!['dry', 'apply'].includes(m)) { L(`ARCHIVE_BACKFILL=${m} — 'dry' 또는 'apply' 만 — 실행하지 않음`); return null; }
  if (autoRun) return autoRun;
  const drain = require('../drain');
  let stop = false, busy = 0;
  drain.register({ name: 'archive-backfill', pause: () => { stop = true; }, busy: () => busy });
  L(`${m === 'apply' ? 'apply' : 'dry-run'} — ${Math.round(delayMs / 1000)}초 뒤 시작`);
  autoRun = new Promise((r) => setTimeout(r, delayMs))
    .then(async () => {
      if (store.enabled()) await store.whenPulled(10 * 60 * 1000);   // 모델명 매칭용 제품 데이터
      await (gate || drain.gate)();
      if (stop) return null;
      const S = await run({ apply: m === 'apply', compact: true, pauseMs, stop: () => stop, busy: (n) => { busy = n; } }, L);
      if (m === 'apply' && (S.recorded || S.pending || S.errors.length)) {
        await archive.putJson('archive/backfill-report.json', { ...S, finishedAt: new Date().toISOString() });
        L('요약 → archive/backfill-report.json');
      } else if (m === 'apply') L('할 일 없음 — 버킷에 쓰지 않음');
      return S;
    })
    .catch((e) => { L('실패: ' + e.message); return null; });
  return autoRun;
}

module.exports = { run, assign, count, args, setLocalDir, auto, _resetAuto: () => { autoRun = null; } };

if (require.main === module) {
  const o = args(process.argv.slice(2));
  const job = o.count ? count() : o.assign ? assign(o) : run(o);
  job.then((r) => { if (o.json) console.log(JSON.stringify(r, null, 1)); })
    .catch((e) => { console.error('archive-backfill:', e.message); process.exit(1); });
}
