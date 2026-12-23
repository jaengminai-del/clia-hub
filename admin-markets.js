/**
 * admin-markets.js — 어드민 「제품 등록하기」의 마켓 벌크 엑셀 (2026-12-22, /admin/products/)
 *
 * Shopee · Lazada · TikTok Shop 에서 내려받은 벌크 엑셀을 나라마다 올려 두고, 각 상품을 LG 제품 목록(PIM 데이터, admin-models.js)과 잇는다.
 *   MATCHED 마켓 SKU 가 LG SKU 하나와 똑같음 (또는 사람이 확인함) · REVIEW 후보는 있지만 사람이 봐야 함 (이유) · UNMATCHED 후보 없음
 * 엑셀 읽기 · 마켓 알아보기는 벌크 화면과 같은 것(bulk-routes.analyze)을 쓴다. 설명 칸 채우기는 여기서 하지 않는다 (/bulk/).
 *
 * 규칙 (CLIA v3 명세의 mapping): SKU 똑같음 → 하나면 MATCHED, 여럿이면 REVIEW. Lazada SKU 는 사람이 넣은 칸이라 명세는
 *   하나여도 REVIEW 지만, 똑같으면 잇기로 했다 (2026-12-22 결정). 다음 후보: 판매 모델+접미 코드 · PIM SKU · 판매 모델 — 모두 REVIEW. 비슷하다고 저절로 잇지 않는다.
 *   사람이 확인한 연결은 그 상품의 SKU 가 바뀌거나 LG 제품이 목록에서 사라지면 풀린다.
 * 올리기: 한 마켓 파일이 여러 개로 나뉘거나 일부만 내려받은 것일 수 있다 → 상품마다 덮어쓰고, 파일에 없는 상품은 지우지 않는다. 예전 날짜는 받지 않는다.
 *   한 나라의 한 마켓에는 상점이 하나라고 본다 (파일에 상점 정보가 없다).
 *
 * 저장: admin/models/market-<SITE>-<마켓>.json · 원본은 files/<sha256>.xlsx (admin-models.js 의 저장 함수)
 */
const xlsx = require('./bulk-xlsx');

const CHANNELS = ['shopee', 'lazada', 'tiktok'];
const STATUS = ['MATCHED', 'REVIEW', 'UNMATCHED'];
const LIVE = /^(live|active)(\s*\(\d+\))?$/i;

const fail = (code) => Object.assign(new Error(code), { code });
/** 엑셀 → { channel, rows: [{ key, pid, vid, sku, name, st, row }], dup } */
async function parse(buf, fileName) {
  let wb;
  try { wb = await xlsx.load(buf); } catch (_) { throw fail('not_xlsx'); }
  let a;
  try { a = require('./bulk-routes').analyze(wb, fileName); } catch (e) { console.warn('[models] market file', e.message); throw fail('not_market'); }
  if (!CHANNELS.includes(a.channel) || !a.cols.id) throw fail('not_market');
  if (!a.rows.length) throw fail('empty');
  const sheet = wb.sheets.find((s) => s.path === a.sheet);
  const vc = a.columns.find((c) => c.label.split(' / ').some((l) => /^\s*(sku|variation)[_\s-]*id\s*$/i.test(l)));   // 옵션 ID (TikTok SKU ID)
  const rows = new Map(); let dup = 0;
  for (const r of a.rows) {
    const vid = vc ? String(sheet.rows.get(r.row).get(vc.col) || '').trim() : '', key = r.id + '|' + vid;
    if (rows.has(key)) dup++;
    rows.set(key, { key, pid: r.id, vid, sku: r.sku || r.parentSku || '', name: r.name, st: r.status || '', row: r.row });
  }
  return { channel: a.channel, rows: [...rows.values()], dup };
}

/** 판매 중인지: true · false · null(모름). 상태 칸이 없으면 파일 이름으로 — Shopee 는 상태 칸이 없고, Active 만 골라 내려받은 파일 이름에 _Active_ 가 있다 */
const liveOf = (m) => (m.st ? LIVE.test(m.st) : /(^|[_\s-])active([_\s.-]|$)/i.test(m.file || '') || null);

/** LG 제품 목록에서 찾을 표 */
function indexOf(list, skuOf) {
  const ix = { sku: new Map(), code: new Map(), pim: new Map(), model: new Map() };
  const add = (m, k, r) => { if (k) { if (!m.has(k)) m.set(k, []); m.get(k).push(r); } };
  for (const r of Object.values(list ? list.rows : {})) { add(ix.sku, skuOf(r.sku), r); add(ix.code, skuOf(r.code), r); add(ix.pim, skuOf(r.pimSku), r); add(ix.model, skuOf(r.model), r); }
  return { ...ix, rows: list ? list.rows : {} };
}
/** 마켓 상품 하나 → { status, why, ids } */
function match(m, ix, skuOf) {
  const v = skuOf(m.sku), l = m.link;
  if (l && l.sku === v && Object.hasOwn(ix.rows, l.id)) return { status: 'MATCHED', why: 'CONFIRMED', ids: [l.id] };
  if (!v) return { status: 'REVIEW', why: 'MISSING_SKU', ids: [] };
  const ids = (a) => a.map((r) => r.id), same = ix.sku.get(v) || [];
  if (same.length > 1) return { status: 'REVIEW', why: 'SEVERAL', ids: ids(same) };
  if (same.length) return same[0].repl && same[0].repl.length ? { status: 'REVIEW', why: 'REPLACED', ids: ids(same) } : { status: 'MATCHED', why: 'SAME_SKU', ids: ids(same) };
  for (const c of [ix.code.get(v), ix.pim.get(v), ix.model.get(v.split('.')[0])]) if (c) return { status: 'REVIEW', why: c.length > 1 ? 'SEVERAL' : 'OTHER_SKU', ids: ids(c) };
  return { status: 'UNMATCHED', why: 'NOT_FOUND', ids: [] };
}
/** 새 파일을 지금 것에 합친다 (저장하지 않음) */
function merge(old, site, p, date, file, sha) {
  const rows = { ...(old ? old.rows : {}) };
  for (const { key, ...r } of p.rows) { const was = rows[key]; rows[key] = { ...r, file, seen: date, ...(was && was.link ? { link: was.link } : {}) }; }
  return { site, channel: p.channel, date, shas: [...(old ? old.shas : []), sha].slice(-200), rows };
}
const blockOf = (old, date, sha) => (!old ? '' : old.shas.includes(sha) ? 'same' : date < old.date ? 'stale' : '');
const countOf = (a) => { const c = { total: a.length }; for (const s of STATUS) c[s] = 0; for (const x of a) c[x.status]++; return c; };

module.exports = { CHANNELS, STATUS, LIVE, liveOf, parse, indexOf, match, merge, blockOf, countOf };
