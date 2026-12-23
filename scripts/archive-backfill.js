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
 *   node scripts/archive-backfill.js --list                업로드마다 한 줄 (마켓 · 국가 · 행 수 · 상품 ID 범위 · 모델 샘플 · 합성 의심) — 읽기 전용
 *   node scripts/archive-backfill.js --purge <id,id,…> [--apply]   그 업로드들의 기록을 Archive 에서 완전히 빼기 (기본은 세기만)
 *   node scripts/archive-backfill.js --reindex [--apply]   목록(index)에 PDP 유형 · 썸네일을 다시 계산 (기본은 세기만, 멱등)
 *   node scripts/archive-backfill.js --why <업로드 ID>      그 업로드가 왜 그 마켓으로 기록됐는지 (Clinic · 벌크 · 마켓 판정) — 읽기 전용
 *   node scripts/archive-backfill.js --move <업로드 ID> --market lazada --country th [--from shopee/th] [--apply]
 *        잘못된 마켓 · 나라로 기록된 업로드 옮기기: 같은 원본을 그 마켓 · 나라로 다시 기록하고 원래 기록은 빼기 (기본은 미리 보기 — 숫자 전후)
 *   서버 자동 실행: 환경 변수 ARCHIVE_BACKFILL=dry|apply|list|rebuild-dry|rebuild|reindex-dry|reindex|move-dry|move (auto() — 아래)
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
  const o = { apply: false, limit: 0, from: '', count: false, json: false, assign: '', market: '', country: '', list: false, purge: '', reindex: false, why: '', move: '', force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i] || '';
    if (a === '--apply') o.apply = true;
    else if (a === '--dry-run') o.apply = false;
    else if (a === '--limit') o.limit = Math.max(0, parseInt(next(), 10) || 0);
    else if (a === '--from') o.from = next();
    else if (a === '--count') o.count = true;
    else if (a === '--json') o.json = true;
    else if (a === '--list') o.list = true;
    else if (a === '--reindex') o.reindex = true;
    else if (a === '--purge') o.purge = next();
    else if (a === '--assign') o.assign = next();
    else if (a === '--why') o.why = next();
    else if (a === '--move') o.move = next();
    else if (a === '--force') o.force = true;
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
const readJson = async (key) => { const b = await read(key); try { return b ? require('../auth/people').parse(b) : null; } catch (_) { return null; } };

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
  const ids = new Set(), metas = new Set(), sources = new Set(), sizes = new Map();
  if (store.enabled()) for (const [k, v] of await store.listRemote('bulk/')) { const m = /^bulk\/([0-9a-f]{16})\/source\.xlsx$/.exec(k); if (m) sizes.set(m[1], v.size || 0); }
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
    list.push({ id, fileName, at: meta.at, exportAt: archive.exportAt(fileName, meta.at), job: jobOf.get(id) || null, optOut: meta.archive === false,
      size: sizes.get(id) || 0 });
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
    const excluded = await archive.excludedIds();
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
      if (u.optOut) { line(`${tag}  건너뜀: archive=0`); skip('opted out (archive=0)'); continue; }
      if (excluded.has(u.id)) { line(`${tag}  건너뜀: 제외됨 (지운 업로드)`); skip('excluded'); continue; }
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

// ── 목록 (읽기 전용): 업로드마다 한 줄 + 합성 · 테스트 의심 ──
const SYN_NAME = /test|perf|synthetic|bench|dummy|fake|sample|mock|load/i;
/** 합성 의심 표시: 상품 ID 가 1씩 연속 증가 · 둥근 수에서 시작 · 파일 이름 · 모델 반복 */
function suspicion({ fileName, pids, models }) {
  const flags = [];
  const ids = [...new Set(pids)].map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (ids.length >= 10) {
    let seq = 0;
    for (let i = 1; i < ids.length; i++) if (ids[i] - ids[i - 1] === 1) seq++;
    const r = seq / (ids.length - 1);
    if (r >= 0.5) flags.push(`연속 ID ${Math.round(r * 100)}%`);
    if (ids[0] >= 1e6 && ids[0] % 1e5 === 0) flags.push(`ID 가 ${ids[0]} 에서 시작`);
  }
  if (SYN_NAME.test(String(fileName || ''))) flags.push('파일 이름');
  const m = models.filter(Boolean);
  if (m.length >= 20 && new Set(m).size / m.length < 0.3) flags.push(`모델 반복 (${new Set(m).size}종/${m.length}행)`);
  return flags;
}
async function listAll(log = console.log) {
  return archive.withDryRun(async () => {   // 읽기만 — Archive 읽기의 로컬 캐시도 쓰지 않는다
    const list = await uploads(log), hist = await history(), excluded = await archive.excludedIds();
    const out = [];
    for (const [i, u] of list.entries()) {
      const head = `${i + 1}/${list.length} ${u.at ? day(u.at) : '—'} ${u.id} ${u.fileName || ''}`;
      if (u.missing) { log(`${head} · ${u.missing}`); out.push({ id: u.id, missing: u.missing }); continue; }
      const buf = await read(`bulk/${u.id}/source.xlsx`);
      const kb = Math.round((u.size || (buf ? buf.length : 0)) / 1024);
      let analysis;
      try { analysis = require('../bulk-routes').analyze(await xlsx.load(buf), u.fileName); }
      catch (e) { log(`${head} ${kb}KB · 읽을 수 없음 (${e.message})`); out.push({ id: u.id, error: e.message }); continue; }
      const rows = analysis.rows.filter((r) => /^\d{3,20}$/.test(String(r.id || '').trim()));
      const pids = rows.map((r) => String(r.id).trim()), models = archive.rowsOf(analysis).map((r) => r.model);
      const man = await archive.getJson(`archive/uploads/${u.id}.json`), pend = await archive.getJson(`archive/pending/${u.id}.json`);
      let where;
      if (man) where = `${man.market}/${man.country} 기록됨`;
      else if (excluded.has(u.id)) where = '제외됨';
      else if (u.optOut) where = 'archive=0';
      else if (pend && !pend.resolved) where = `보류 (${pend.reason})`;
      else {
        const mk = (u.job && u.job.channel) || analysis.channel || '?';
        const cc = (await archive.countryFor(analysis, '', { job: u.job, hist, fileName: u.fileName })) || '?';
        where = `${mk}/${cc} 기록 안 됨`;
      }
      const sorted = pids.map(Number).sort((a, b) => a - b);
      const sample = [...new Set(models.filter(Boolean))].slice(0, 3);
      const flags = suspicion({ fileName: u.fileName, pids, models });
      log(`${head} ${kb}KB · ${where} · 행 ${rows.length} · ID ${sorted.length ? `${sorted[0]}~${sorted[sorted.length - 1]}` : '—'} · 모델 ${sample.join(', ') || '—'}${flags.length ? ' · ⚠ 합성 의심: ' + flags.join(', ') : ''}`);
      out.push({ id: u.id, at: u.at, fileName: u.fileName, kb, where, rows: rows.length, min: sorted[0], max: sorted[sorted.length - 1], models: sample, flags });
      await new Promise((r) => setImmediate(r));   // 서버에서 돌 때 요청 처리에 양보
    }
    const sus = out.filter((x) => x.flags && x.flags.length);
    log(`목록 끝: 업로드 ${out.length}개 · 합성 의심 ${sus.length}개`);
    if (sus.length) log(`  ARCHIVE_PURGE_UPLOADS=${sus.map((x) => x.id).join(',')}`);
    return { uploads: out, suspects: sus.map((x) => x.id) };
  });
}

/** 지정한 업로드의 기록을 Archive 에서 빼기 — apply 가 아니면 세기만 */
async function purge({ ids, apply }, log = console.log) {
  const list = String(Array.isArray(ids) ? ids.join(',') : ids || '').split(/[\s,]+/).filter(Boolean);
  const bad = list.filter((x) => !/^[0-9a-f]{16}$/i.test(x));
  if (bad.length) log(`업로드 ID 형식이 아님 (무시): ${bad.join(', ')}`);
  const body = () => archive.purgeUploads(list, { apply, log });
  const R = apply ? await body() : await archive.withDryRun(body);
  if (!R.changed) log('할 일 없음 — 바꾼 것 없음');
  else if (apply) { await archive.putJson('archive/purge-report.json', { ...R, ids: list, finishedAt: new Date().toISOString() }); log('요약 → archive/purge-report.json'); }
  else log('(미리 보기 — 아무것도 지우지 않았습니다. 지우려면 ARCHIVE_BACKFILL=rebuild)');
  return R;
}

/**
 * 목록(index) 다시 계산 — PDP 유형 · 썸네일 · 글 첫 몇 단어. apply 가 아니면 세기만. 끝에 마켓 CDN 리사이즈 주소가 되는지 몇 장 확인(읽기만)
 */
async function reindexAll({ apply }, log = console.log) {
  const body = () => archive.reindex({ apply, log });
  const R = apply ? await body() : await archive.withDryRun(body);
  log(`${R.mode}: 상품 ${R.items} · 바뀔 목록 줄 ${R.changed}${apply ? (R.changed ? ' — 저장함' : ' — 할 일 없음') : ' (미리 보기 — 쓰지 않음)'}`);
  await thumbCheck(log).catch((e) => log(`썸네일 확인 실패: ${e.message}`));
  return R;
}
/** 실제 이미지 몇 장으로 마켓 CDN 의 작은 썸네일 주소가 되는지 (원본과 크기 비교) — HEAD 만 */
async function thumbCheck(log, per = 2) {
  for (const m of ['shopee', 'lazada']) {
    const urls = [];
    for (const k of await archive.listKeys('archive/index/')) {
      if (!k.startsWith(`archive/index/${m}-`)) continue;
      const idx = (await archive.getJson(k)) || {};
      for (const e of Object.values(idx)) if (e.thumb && /^https?:/.test(e.thumb) && !/\/media\/slices\//.test(e.thumb) && urls.length < per) urls.push(e.thumb);
    }
    for (const u of urls) {
      const head = async (x) => { try { const r = await fetch(x, { method: 'HEAD', signal: AbortSignal.timeout(8000) }); return `${r.status} ${Math.round((+r.headers.get('content-length') || 0) / 1024)}KB`; } catch (e) { return 'error ' + e.message; } };
      log(`썸네일 확인 ${m}: 원본 ${await head(u)} · 작은 주소 ${await head(archive.thumbUrl(u))}`);
    }
  }
}

// ── 잘못된 마켓 기록 진단 · 옮기기 (2026-12-04 — Lazada_List update_20261203.xlsx 가 Shopee TH 로 기록된 일) ──
const OLD_SHOPEE = /shopee|et_title|mass_update|ps_product/, OLD_LAZADA = /lazada|sellersku|lorikeet|catid/;
/** 그 업로드가 어디서 · 왜 그 마켓으로 기록됐는지 (읽기 전용) */
async function why(id, log = console.log, pre = {}) {
  if (!ID.test(id || '')) throw new Error('--why <upload id>');
  const man = pre.man || await archive.getJson(`archive/uploads/${id}.json`);
  if (!man) { log(`${id}: Archive 기록 없음`); return { id, found: false }; }
  const buf = pre.buf || (man.file ? await archive.getFile(man.file) : null) || await read(`bulk/${id}/source.xlsx`);
  const meta = await readJson(`bulk/${id}/meta.json`);
  const jobs = [];
  for (const k of (await keys('bulk/jobs/')).filter((x) => /\.json$/.test(x))) { const j = await readJson(k); if (j && j.upload === id) jobs.push({ job: j.id, channel: j.channel, country: require('../bulk-jobs').countryOf(j) }); }
  const D = { id, found: true, recorded: `${man.market}/${man.country}`, fileName: man.fileName || '', uploadAt: man.uploadAt ? new Date(man.uploadAt).toISOString() : '', by: man.by ? (man.by.name || man.by.id) : '',
    products: Object.keys(man.items || {}).length, source: meta ? 'bulk' : 'clinic', bulkMeta: meta ? { fileName: meta.fileName, at: meta.at ? new Date(meta.at).toISOString() : '' } : null, jobs };
  if (buf) {
    const R = require('../bulk-routes'), wb = await xlsx.load(buf), a = R.analyze(wb, man.fileName || 'upload.xlsx');
    // 머리글 줄만 (예전 판정은 앞 15줄의 데이터 칸까지 봤다 — 그것도 같이)
    const sheet = wb.sheets.find((x) => x.path === a.sheet), heads = R.detect(sheet).cols.map((c) => ({ letter: c.letter, label: c.labels.filter((l, n) => c.rows[n] <= a.headEnd).join(' / ') })).filter((c) => c.label);
    const text = (String(man.fileName || '') + ' ' + R.detect(sheet).cols.map((c) => c.labels.join(' ')).join(' ')).toLowerCase();
    const hit = (re) => [...new Set((text.match(new RegExp(re.source, 'g')) || []))];
    D.oldGuess = OLD_SHOPEE.test(text) ? 'shopee' : OLD_LAZADA.test(text) ? 'lazada' : '';   // 예전 판정 (Shopee 말이 먼저 하나라도 있으면 Shopee)
    D.oldWords = { shopee: hit(OLD_SHOPEE), lazada: hit(OLD_LAZADA) };
    D.shopeeColumns = heads.filter((c) => OLD_SHOPEE.test(c.label.toLowerCase())).map((c) => `${c.letter}: ${c.label}`).slice(0, 5);
    D.newGuess = a.channel; D.score = a.channelWhy.score; D.signals = a.channelWhy.why;
    D.statusColumn = a.cols.status ? (heads.find((c) => c.letter === (a.columns.find((x) => x.col === a.cols.status) || {}).letter) || {}).label || true : null;
  }
  // 어떻게 들어갔는지 (추정): Clinic 업로드는 예전 코드가 엑셀 판정(a.channel)을 탭보다 먼저 썼다 · 벌크는 업로드 때 엑셀 판정, 못 정하면 작업(Build) 채널
  D.cause = D.oldGuess === man.market ? `예전 마켓 판정이 '${man.market}' (파일 이름 · 머리글에서 ${(D.oldWords || {})[man.market]?.join(', ') || '—'} 를 먼저 봄)`
    : !D.oldGuess ? `엑셀로 마켓을 못 정함 → ${D.source === 'bulk' ? `작업 채널(${jobs.map((j) => j.channel).join(', ') || '—'}) · 벌크 Check 기본값 shopee` : '고른 탭'} 그대로`
    : `엑셀 판정은 '${D.oldGuess}' 인데 ${D.source === 'bulk' ? `작업 채널(${jobs.map((j) => j.channel).join(', ') || '—'})` : '탭'}으로 기록`;
  log(`${id} · ${D.recorded} · ${D.fileName} · 올림 ${D.uploadAt}${D.by ? ' · ' + D.by : ''} · 상품 ${D.products}`);
  log(`  어디서: ${D.source === 'bulk' ? `벌크 업로드 (bulk/${id}/meta 있음${jobs.length ? ` · 작업 ${jobs.map((j) => `${j.job} ${j.channel}/${j.country}`).join(', ')}` : ' · 작업 없음'})` : 'PDP Clinic 업로드 (벌크 기록 없음)'}`);
  if (buf) {
    log(`  예전 판정: ${D.oldGuess || '모름'} (Shopee 말 ${D.oldWords.shopee.join(', ') || '없음'} · Lazada 말 ${D.oldWords.lazada.join(', ') || '없음'})${D.shopeeColumns.length ? ` — Shopee 말이 있는 칸 ${D.shopeeColumns.join(' | ')}` : ''}`);
    log(`  새 판정: ${D.newGuess || '모름'} (점수 shopee ${D.score.shopee} · lazada ${D.score.lazada} — ${D.signals.join(', ') || '신호 없음'}) · Status 칸 ${D.statusColumn || '없음'}`);
  } else log('  원본 사본 없음 — 판정 확인 불가');
  log(`  원인(추정): ${D.cause}`);
  return D;
}
/** 화면 숫자 (최신 엑셀 기준) + 예전 방식(누적 · 기록된 상태) 숫자 — 전후 비교용 */
async function numbers(market, cc) {
  const s = await archive.summary({ market, country: cc, status: 'live' }), sc = await archive.latestScope(market, cc);
  const idx = (await archive.getJson(`archive/index/${market}-${cc}.json`)) || {}, all = Object.values(idx);
  const st = s.statuses;
  return { latest: sc ? sc.fileName : '', statusBy: sc ? sc.by : 'none', live: st.live, of: st.live + st['not-live'] + st.unknown, notLive: st['not-live'], unknown: st.unknown,
    fix: s.groups.fix, review: s.groups.review, good: s.groups.good, uploads: s.uploadsN,
    cumulative: { products: all.length, live: all.filter((e) => e.st === 'live').length } };
}
const fmt = (n) => `Live ${n.live} of ${n.of} (not live ${n.notLive} · no status ${n.unknown}) · Fix ${n.fix} · Review ${n.review} · Good ${n.good} · 기준 ${n.latest || '—'} [${n.statusBy}] · (누적 방식이었다면 live ${n.cumulative.live} / 상품 ${n.cumulative.products})`;
/**
 * 옮기기: 같은 원본(Archive 사본)을 to 마켓 · 나라로 새 업로드 ID(옛 ID 에서 정해짐 — 다시 돌려도 같은 ID)로 기록 → 옛 기록을 purge.
 *   새 판정이 to 와 다르면 멈춤 (--force 로만). apply 가 아니면 미리 보기 — 메모리에서 끝까지 해 보고 숫자 전후만
 */
async function move({ id, market, country, from = '', apply = false, force = false }, log = console.log) {
  if (!ID.test(id || '') || !['shopee', 'lazada'].includes(market) || !/^[a-z]{2}$/.test(country || '')) throw new Error('--move <upload id> --market shopee|lazada --country <cc>');
  const body = async () => {
    const man = await archive.getJson(`archive/uploads/${id}.json`), to = `${market}/${country}`;
    const newId = require('crypto').createHash('sha256').update(`moved:${id}:${to}`).digest('hex').slice(0, 16);
    if (!man) {
      const done = await archive.getJson(`archive/uploads/${newId}.json`);
      log(done ? `${id}: 이미 옮김 → ${to} (${newId}) — 할 일 없음` : `${id}: Archive 기록 없음 — 할 일 없음`);
      return { id, newId, changed: false, done: !!done };
    }
    const at = `${man.market}/${man.country}`;
    if (from && from !== at) { log(`${id}: ${at} 에 기록돼 있음 (--from ${from} 과 다름) — 하지 않음`); return { id, changed: false, refused: 'from' }; }
    if (at === to) { log(`${id}: 이미 ${to} — 할 일 없음`); return { id, changed: false }; }
    const buf = man.file ? await archive.getFile(man.file) : null;
    if (!buf) throw new Error(`original copy missing for ${id}`);
    const D = await why(id, log, { man, buf });
    if (D.newGuess && D.newGuess !== market && !force) { log(`  새 판정이 ${D.newGuess} — ${market} 로 옮기지 않음 (--force 로만)`); return { id, changed: false, refused: 'market', why: D }; }
    const before = { [at]: await numbers(man.market, man.country), [to]: await numbers(market, country) };
    log(`전 ${at}: ${fmt(before[at])}`); log(`전 ${to}: ${fmt(before[to])}`);
    // 1) 같은 원본을 새 마켓 · 나라로 (올린 때 · 파일 이름 · 올린 사람 그대로)
    const wb = await xlsx.load(buf), analysis = require('../bulk-routes').analyze(wb, man.fileName || 'upload.xlsx');
    const r = await archive.recordAll({ upload: newId, buf, wb, analysis, rows: archive.rowsOf(analysis), fileName: man.fileName, uploadAt: man.uploadAt, market, country, by: man.by, force });
    if (r.status !== 'recorded' && r.reason !== 'already recorded') throw new Error(`re-record failed: ${r.status} ${r.reason || ''}`);
    const nm = await archive.getJson(`archive/uploads/${newId}.json`);
    if (nm && !nm.movedFrom) await archive.putJson(`archive/uploads/${newId}.json`, { ...nm, movedFrom: { upload: id, market: man.market, country: man.country, at: new Date().toISOString() } });
    log(`  다시 기록 ${to} (${newId}): 상품 ${nm ? Object.keys(nm.items).length : '?'}${r.man ? ` · 새 상품 ${r.man.stats.newItems} · 새 버전 ${r.man.stats.newVersions} · 그대로 ${r.man.stats.same}` : ''}`);
    // 2) 옛 기록 빼기 (그 업로드 · 작업 기록 · 상품의 그때 기록 — 원본 사본은 새 기록이 쓰므로 남는다). 옛 ID 는 다시 기록되지 않는다
    const P = await archive.purgeUploads([id], { apply: true, log });
    archive.forgetMemo(man.market, man.country); archive.forgetMemo(market, country);
    const after = { [at]: await numbers(man.market, man.country), [to]: await numbers(market, country) };
    log(`후 ${at}: ${fmt(after[at])}`); log(`후 ${to}: ${fmt(after[to])}`);
    const R = { mode: apply ? 'apply' : 'dry-run', id, newId, from: at, to, why: D, before, after, purge: { itemsTouched: P.itemsTouched, itemsDeleted: P.itemsDeleted, versionsRemoved: P.versionsRemoved, jobs: P.jobs }, changed: true };
    if (apply) { await archive.putJson('archive/move-report.json', { ...R, finishedAt: new Date().toISOString() }); log('요약 → archive/move-report.json'); }
    else log('(미리 보기 — 아무것도 쓰지 않았습니다. 실제로: ARCHIVE_BACKFILL=move)');
    return R;
  };
  const R = apply ? await body() : await archive.withDryRun(body);
  if (!apply) { archive.forgetMemo(market, country); }
  return R;
}

/**
 * 서버가 스스로 (2026-12-01 — 운영 셸 없이): 환경 변수 ARCHIVE_BACKFILL
 *   없음 · 빈 값 = 아무것도 안 함 · 'dry' = 미리 보기(쓰기 없음, 로그만) · 'apply' = 기록 + 요약을 버킷 archive/backfill-report.json 에
 *   'list' = 업로드마다 한 줄 (읽기 전용) · 'rebuild-dry' / 'rebuild' = ARCHIVE_PURGE_UPLOADS=<id,id,…> 의 기록을 빼기 (세기만 / 실제로)
 *   'reindex-dry' / 'reindex' = 목록에 PDP 유형 · 썸네일 다시 계산 (세기만 / 저장) — 새 업로드는 저절로 들어간다
 *   'move-dry' / 'move' = ARCHIVE_PURGE_UPLOADS=<업로드 ID 하나> 를 ARCHIVE_MOVE_TO=<마켓>/<나라> 로 옮기기 (미리 보기 — 숫자 전후 / 실제로)
 *     ARCHIVE_MOVE_FROM=<마켓>/<나라> 를 주면 지금 그 마켓 · 나라에 기록된 경우에만
 *   — rebuild 는 archive/ 안만 지운다 (원본 업로드 bulk/<업로드>/ 는 절대 지우지 않음). 지운 업로드는 다시 기록되지 않는다
 * 서버가 뜬 뒤 delayMs(기본 60초) 뒤, 버킷 → 로컬 제품 데이터를 받고 이전 서버가 끝난 뒤(drain gate) 시작한다.
 * 한 번에 하나씩, 업로드 사이 pauseMs(기본 300ms) 쉬며 요청 처리에 양보. 재배포 때(drain)는 다음 업로드를 시작하지 않고 멈춘다.
 * 이미 기록된 업로드는 건너뛰므로 켜 둔 채 다시 시작해도 안전 — 할 일이 없으면 버킷에 아무것도 쓰지 않는다.
 */
let autoRun = null;
function auto({ mode = process.env.ARCHIVE_BACKFILL, purgeIds = process.env.ARCHIVE_PURGE_UPLOADS, moveTo = process.env.ARCHIVE_MOVE_TO, moveFrom = process.env.ARCHIVE_MOVE_FROM, delayMs = 60000, pauseMs = 300, log, gate } = {}) {
  const m = String(mode || '').trim().toLowerCase();
  if (!m) return null;
  const L = log || ((x) => console.log('[archive-backfill] ' + x));
  if (!['dry', 'apply', 'list', 'rebuild-dry', 'rebuild', 'reindex-dry', 'reindex', 'move-dry', 'move'].includes(m)) { L(`ARCHIVE_BACKFILL=${m} — dry · apply · list · rebuild-dry · rebuild · reindex-dry · reindex · move-dry · move 만 — 실행하지 않음`); return null; }
  if ((m.startsWith('rebuild') || m.startsWith('move')) && !String(purgeIds || '').trim()) { L(`ARCHIVE_BACKFILL=${m} 인데 ARCHIVE_PURGE_UPLOADS 가 비어 있음 — 실행하지 않음`); return null; }
  const [mvM, mvC] = String(moveTo || '').trim().toLowerCase().split('/'), mvIds = String(purgeIds || '').split(/[\s,]+/).filter(Boolean);
  if (m.startsWith('move') && (!['shopee', 'lazada'].includes(mvM) || !/^[a-z]{2}$/.test(mvC || '') || mvIds.length !== 1)) { L(`ARCHIVE_BACKFILL=${m} 은 ARCHIVE_PURGE_UPLOADS=<업로드 ID 하나> · ARCHIVE_MOVE_TO=<shopee|lazada>/<cc> 가 필요 — 실행하지 않음`); return null; }
  if (autoRun) return autoRun;
  const drain = require('../drain');
  let stop = false, busy = 0;
  drain.register({ name: 'archive-backfill', pause: () => { stop = true; }, busy: () => busy });
  L(`${m === 'dry' ? 'dry-run' : m} — ${Math.round(delayMs / 1000)}초 뒤 시작`);
  autoRun = new Promise((r) => setTimeout(r, delayMs))
    .then(async () => {
      if (store.enabled()) await store.whenPulled(10 * 60 * 1000);   // 모델명 매칭용 제품 데이터
      await (gate || drain.gate)();
      if (stop) return null;
      if (m === 'list') return listAll(L);
      if (m.startsWith('reindex')) { busy = 1; try { return await reindexAll({ apply: m === 'reindex' }, L); } finally { busy = 0; } }
      if (m.startsWith('rebuild')) { busy = 1; try { return await purge({ ids: purgeIds, apply: m === 'rebuild' }, L); } finally { busy = 0; } }
      if (m.startsWith('move')) { busy = 1; try { return await move({ id: mvIds[0], market: mvM, country: mvC, from: String(moveFrom || '').trim().toLowerCase(), apply: m === 'move' }, L); } finally { busy = 0; } }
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

module.exports = { run, assign, count, args, setLocalDir, auto, listAll, purge, suspicion, reindexAll, why, move, numbers, _resetAuto: () => { autoRun = null; } };

if (require.main === module) {
  const o = args(process.argv.slice(2));
  const job = o.count ? count() : o.list ? listAll() : o.reindex ? reindexAll({ apply: o.apply }) : o.purge ? purge({ ids: o.purge, apply: o.apply })
    : o.why ? archive.withDryRun(() => why(o.why)) : o.move ? move({ id: o.move, market: o.market, country: o.country, from: o.from, apply: o.apply, force: o.force }) : o.assign ? assign(o) : run(o);
  job.then(async (r) => {
    if (o.json) console.log(JSON.stringify(r, null, 1));
    // 명령줄로 돌렸을 때: 뒤에서 하던 이미지 재기(선명도 — PDP Clinic)가 끝나면 Pillow 일꾼을 끝내고 나간다 (서버 안에서는 그대로 계속)
    await archive.checksSettled(); require('../slice-preview')._stop();
  }).catch((e) => { console.error('archive-backfill:', e.message); process.exit(1); });
}
