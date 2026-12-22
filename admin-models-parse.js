/**
 * admin-models-parse.js — LG Model Management 엑셀(47칸)을 읽는 작업 스레드 (2026-12-22, admin-models.js 가 띄운다)
 *
 * 시트 하나가 압축을 풀면 약 95MB 라 서버 스레드에서 읽으면 그동안 다른 요청이 멈춘다 → worker_threads 에서, 행 단위로 흘려 읽는다.
 * bulk-xlsx.js 와 다른 점: 태그에 이름공간이 붙은 파일(<x:row>)도 읽고, 필요한 칸만 남긴다.
 *   parse(buf) → { rows: [행], sites } · 문제가 있으면 Error.code: not_xlsx · too_big · no_sheet(missing) · empty · bad_key · dup_key
 */
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

const MAX_XML = 400 * 1024 * 1024, MAX_ROWS = 150000;
// 머리글(소문자) → 짧은 이름. 앞의 9개는 판정에 꼭 필요하다
const COLS = {
  'country code': 'site', modelid: 'id', sku: 'sku', url: 'url', modelstatus: 'st', specassignmentcode: 'spec', aempublishflag: 'aem', pimspecflag: 'pim', aempublishdate: 'aq',
  salesmodelcode: 'model', salesmodelcode_salessuffixcode: 'code', pimsku: 'pimSku', salessuffixcode: 'suf', modeleancode: 'ean', userfriendlyproductname: 'name', modeltype: 'type', pimcategory1: 'c1', pimcategory2: 'c2', pimcategory3: 'c3',
};
const NEED = Object.keys(COLS).slice(0, 9);
const fail = (code, extra) => Object.assign(new Error(code), { code, extra });
const unesc = (s) => (s.includes('&') ? s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|quot|apos|amp);/gi, (m, e) => {
  if (e[0] !== '#') return { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[e.toLowerCase()];
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1);
  return n > 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : '';
}) : s);
const textOf = (xml) => { let o = ''; for (const m of xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([^<]*)<\//g)) o += unesc(m[1]); return o; };
const colNo = (ref) => { let n = 0; for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + c - 64; } return n; };

// 압축을 풀면서 읽는다 → 크기를 거짓으로 적은 파일도 상한에서 멈춘다
function stream(file, onText) {
  return new Promise((ok, no) => {
    let size = 0, done = false;
    const dec = new (require('string_decoder').StringDecoder)('utf8'), s = file.nodeStream('nodebuffer');
    const stop = (e) => { if (done) return; done = true; try { s.pause(); } catch (_) {} e ? no(e) : ok(); };
    s.on('data', (b) => { if (done) return; size += b.length; if (size > MAX_XML) return stop(fail('too_big')); try { if (onText(dec.write(b)) === false) stop(); } catch (e) { stop(e); } });
    s.on('error', () => stop(fail('not_xlsx'))); s.on('end', () => stop());
  });
}
async function readAll(file) { const a = []; await stream(file, (t) => { a.push(t); }); return a.join(''); }

/** 시트를 한 행씩: onRow(Map 열 번호 → 글자). false 를 돌려주면 그만 읽는다 */
async function eachRow(file, sst, onRow) {
  let buf = '';
  const ROW = /<(?:\w+:)?row\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g;
  await stream(file, (t) => {
    buf += t; ROW.lastIndex = 0;
    let end = 0, m;
    while ((m = ROW.exec(buf))) {
      end = ROW.lastIndex;
      const cells = new Map(); let col = 0;
      for (const c of (m[1] || '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const ref = /\br="([A-Z]+)\d+"/.exec(c[1]), type = /\bt="(\w+)"/.exec(c[1]);
        col = ref ? colNo(ref[1]) : col + 1;
        if (!c[2]) continue;
        const v = type && type[1] === 'inlineStr' ? textOf(c[2]) : ((/<(?:\w+:)?v>([^<]*)</.exec(c[2]) || [])[1] || '');
        const s = type && type[1] === 's' ? sst[+v] || '' : type && type[1] === 'inlineStr' ? v : unesc(v);
        if (s !== '') cells.set(col, s);
      }
      if (onRow(cells) === false) return false;
    }
    if (end) buf = buf.slice(end);
    if (buf.length > 8 * 1024 * 1024) throw fail('not_xlsx');   // 끝나지 않는 행
  });
}

async function parseHere(buf) {
  let zip;
  try { zip = await require('jszip').loadAsync(buf); } catch (_) { throw fail('not_xlsx'); }
  const names = Object.keys(zip.files), sheets = names.filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort();
  if (!sheets.length || !zip.file('xl/workbook.xml')) throw fail('not_xlsx');
  const sstFile = zip.file('xl/sharedStrings.xml'), sst = [];
  if (sstFile) for (const m of (await readAll(sstFile)).matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)) sst.push(m[1] ? textOf(m[1]) : '');
  let best = null;
  for (const n of sheets) {
    // 머리글 행 (앞 10행 안) — 필요한 칸이 모두 있는 시트
    let cols = null, seen = 0;
    const rows = [], keys = new Set(), sites = {};
    await eachRow(zip.file(n), sst, (cells) => {
      seen++;
      if (!cols) {
        const found = new Map();
        for (const [c, v] of cells) { const k = COLS[String(v).trim().toLowerCase()]; if (k && !found.has(k)) found.set(k, c); }
        const missing = NEED.filter((h) => !found.has(COLS[h]));
        if (!missing.length) { cols = [...found]; return true; }
        if (!best || missing.length < best.length) best = missing;
        return seen < 10;
      }
      if (![...cells.values()].some((v) => String(v).trim())) return true;
      const r = {};
      for (const [k, c] of cols) { const v = String(cells.get(c) ?? '').trim(); if (v) r[k] = v; }
      r.site = (r.site || '').toUpperCase();
      if (!/^[A-Z]{2}(_[A-Z]{2})?$/.test(r.site) || !r.id) throw fail('bad_key', { row: seen });
      const key = r.site + '|' + r.id;
      if (keys.has(key)) throw fail('dup_key', { row: seen, site: r.site, id: r.id });
      keys.add(key); sites[r.site] = (sites[r.site] || 0) + 1;
      if (rows.push(r) > MAX_ROWS) throw fail('too_big');
      return true;
    });
    if (cols) { if (!rows.length) throw fail('empty'); return { rows, sites }; }
  }
  throw fail('no_sheet', { missing: best || NEED });
}

function parse(buf) {
  return new Promise((ok, no) => {
    const w = new Worker(__filename, { workerData: { buf }, resourceLimits: { maxOldGenerationSizeMb: 768 } });
    const timer = setTimeout(() => { w.terminate(); no(fail('too_big')); }, 120000);
    const end = (f, v) => { clearTimeout(timer); f(v); };
    w.once('message', (m) => end(m.error ? no : ok, m.error ? fail(m.error, m.extra) : m));
    w.once('error', (e) => end(no, fail(e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'too_big' : 'not_xlsx')));
    w.once('exit', () => end(no, fail('not_xlsx')));   // 결과 없이 끝남 (이미 답했으면 아무 일도 없다)
  });
}
if (!isMainThread && workerData && workerData.buf) {
  parseHere(Buffer.from(workerData.buf)).then((r) => parentPort.postMessage(r), (e) => parentPort.postMessage({ error: e.code || 'not_xlsx', extra: e.extra }));
}
module.exports = { parse, NEED };
