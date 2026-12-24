/**
 * bulk-routes.js — Shopee / Lazada 벌크 엑셀 채우기 (2026-11-18)
 *
 * 마켓에서 내려받은 벌크 엑셀(Shopee mass update · Lazada export)을 올리면, 각 행의 SKU(없으면 상품명 안의 모델명)를
 * CLIA 에 크롤된 제품과 연결하고, 사용자가 고른 행의 상품 설명 칸만 CLIA 결과로 바꿔 같은 서식의 엑셀로 돌려준다.
 *   Shopee: 슬라이스 이미지 주소 앞 12장 (한 줄에 하나) — 빌더의 "Copy image URLs" 와 같다
 *   Lazada: PDP 요약 + 이미지 HTML — 빌더의 "Copy image HTML" 과 같다
 *   TikTok Shop (2026-12-07): 요약 <p> + 이미지 <img src> 줄 (Seller Center 일괄수정 파일의 product_description 칸만) — bulk-tiktok.js
 * 이미 설명이 있던 칸은 지우고 바꾼다 (화면에 "교체" 로 표시). 고르지 않은 행은 그대로 둔다.
 *
 *   POST /api/v1/bulk/upload?name=<파일명>&country=<cc> (본문 = .xlsx) → 분석 (CLIA 에 없는 행은 같은 나라 LG.com 주소 lg)
 *   POST /api/v1/bulk/analyze {id, sheet, cols, country}     → 열을 직접 고른 뒤 다시 분석
 *   POST /api/v1/bulk/jobs/:job/notify {email, lang} → 끝나면 메일 (완성된 엑셀 첨부)
 *   POST /api/v1/bulk/build {id, channel, sheet, descCol, country, lang, notify:{email},
 *                            items:[{row, slug} | {row, url, register:true, alts, fuzzy} | {row, slug, force:true}]} → 작업
 *   GET  /api/v1/bulk/jobs/:job[?wait=1&v=N — 바뀔 때까지 기다림] · /api/v1/bulk/jobs/:job/file · /api/v1/bulk/config
 *   동영상 장면 바꾸기는 빌더와 같은 API — GET /api/v1/product-videos?slug= · POST /api/v1/video-frame {url, t, slug} (video-frames.js)
 * 실행·보관·알림: bulk-jobs.js / 제품 목록·매칭: bulk-catalog.js / LG.com 주소: bulk-sitemap.js
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const xlsx = require('./bulk-xlsx');
const { productIndex, matchRow, skuKeys, classifyUrl, norm } = require('./bulk-catalog');
const sitemap = require('./bulk-sitemap');
const bulkJobs = require('./bulk-jobs');
const bulkGroup = require('./bulk-group');   // 통합 벌크 업로드 (2026-12-23)
const checkMatch = require('./bulk-check-match');
const tiktok = require('./bulk-tiktok');

const cleanName = (s) => String(s || 'bulk.xlsx').replace(/[\x00-\x1f\\/:*?"<>|]+/g, '_').slice(0, 150) || 'bulk.xlsx';

// ── 열 찾기: 머리글 몇 줄(내부 키 · 현지어 이름 · 설명)을 합쳐 본다 ──
const HEAD = {
  desc: /product[_\s-]*description|long[_\s-]*description|^\s*description\s*$|รายละเอียดสินค้า|deskripsi\s*produk|mô\s*tả\s*sản\s*phẩm|商品描述/i,
  descNot: /short|highlight|title|name|video|image|ชื่อ/i,
  parentSku: /parent[_\s-]*sku|sku\s*หลัก|sku\s*induk|sku\s*cha|主商品货号/i,
  sellerSku: /seller[_\s-]*sku/i,
  sku: /seller[_\s-]*sku|sellersku|variation[_\s-]*sku|\bsku\b/i,
  skuNot: /parent[_\s-]*sku|sku\s*หลัก|sku\s*induk|sku\s*cha|主商品货号|\bsku[_\s-]*(?:id|actions?)\b|\bsku\s+information\b/i,   // TikTok 'SKU ID'(숫자 ID · 2026-12-07) · 'SKU information actions'(값 'Update(1)' · 2026-12-22)는 판매자 SKU 가 아니다
  id: /product[_\s-]*id|item[_\s-]*id|รหัสสินค้า|\bspu[_\s-]*id/i,
  idNot: /categor|cat[_\s-]*id|shop|brand|variation|model[_\s-]*id/i,
  name: /product[_\s-]*name|item[_\s-]*name|ชื่อสินค้า|nama\s*produk|tên\s*sản\s*phẩm|商品名称/i,
  // 판매 상태 (Shopee Live · Lazada Active) — 벌크 Check 가 라이브 아닌 행을 건너뛴다 (2026-11-26). 칸 이름이 그 말 하나일 때만
  //   2026-12-04: 칸 이름 뒤에 날짜 · 괄호가 붙어도 ("Status (12/3/2026)" · "Status 2026-12-03" · "Status [3 Dec]") — 괄호 안에 숫자가 있을 때만
  status: /^\s*(?:et_title_)?(?:product[_\s-]*|item[_\s-]*|listing[_\s-]*)?status(?:\s*(?:\([^()]*\d[^()]*\)|\[[^[\]]*\d[^[\]]*\]|[:\-–]?\s*\d{1,4}[/.\-]\d{1,2}(?:[/.\-]\d{2,4})?))?\s*$|^\s*สถานะ(?:สินค้า)?(?:\s*\([^()]*\d[^()]*\))?\s*$/i,
};
const HEAD_ROWS = 15;

function columnsOf(sheet) {
  const cols = new Map();
  let maxCol = 0;
  for (const [r, cells] of sheet.rows) {
    if (r > HEAD_ROWS) continue;
    for (const [c, v] of cells) {
      maxCol = Math.max(maxCol, c);
      const t = String(v).trim();
      if (!t || t.length > 120) continue;   // 긴 글은 설명 행
      if (!cols.has(c)) cols.set(c, []);
      cols.get(c).push({ r, t });
    }
  }
  return [...cols.entries()].sort((a, b) => a[0] - b[0])
    .map(([col, hs]) => ({ col, letter: xlsx.colName(col), labels: hs.map((h) => h.t), rows: hs.map((h) => h.r) }));
}

function detect(sheet) {
  const cols = columnsOf(sheet);
  let headEnd = 0;   // 머리글이 끝나는 행 = 머리글 이름이 맞은 칸 가운데 가장 아래 행 (데이터 행은 세지 않는다)
  let dataStart = null;
  const pick = (test, not, skip) => {
    for (const c of cols) {
      if (skip && skip.includes(c.col)) continue;
      // Shopee 내부 키(et_title_product_description 등)의 'title' 은 이름 칸 표시가 아니므로 빼고 본다
      const i = c.labels.findIndex((l, n) => (!dataStart || c.rows[n] < dataStart) && test.test(l) && !(not && not.test(l.replace(/^et_title_/i, ''))));
      if (i >= 0) { headEnd = Math.max(headEnd, c.rows[i]); return c.col; }
    }
    return null;
  };
  const id = pick(HEAD.id, HEAD.idNot);
  if (id) {
    const rows = [...sheet.rows.keys()].sort((a, b) => a - b);
    dataStart = rows.find(r => r > headEnd && /^\d{3,}$/.test(String(sheet.rows.get(r)?.get(id) || '').trim())) || null;
  }
  const found = { desc: pick(HEAD.desc, HEAD.descNot), parentSku: pick(HEAD.parentSku), id, name: pick(HEAD.name), status: pick(HEAD.status) };
  // 'Seller SKU' 라고 적힌 칸이 먼저 — 앞쪽에 SKU 라는 말만 든 다른 칸이 있어도 (2026-12-22)
  found.sku = pick(HEAD.sellerSku, HEAD.skuNot, [found.parentSku]) || pick(HEAD.sku, HEAD.skuNot, [found.parentSku]);
  if (dataStart) headEnd = dataStart - 1;
  return { cols, found, headEnd };
}

// ── 마켓 판정 (2026-12-04 — Lazada 파일이 Shopee 로 기록된 일): 한 단어가 먼저 맞으면 끝나던 것을 점수로 ──
//   파일 이름(3) · 마켓 내부 키 머리글(3: Shopee et_title · mass_update · ps_product / Lazada catId · SellerSku · lorikeet) ·
//   머리글에 다른 마켓 이름만 적힌 것(1 — 매핑 목록의 "Shopee ID" 칸 같은 것) · 설명 본문 이미지 주소(5: Shopee susercontent · cf.shopee /
//   Lazada slatic.net · lzd-article · lazcdn — 데이터 행의 과반). 높은 쪽, 같으면 '' (모름)
const MARKET_SIG = {
  shopee: { name: /shopee/, key: /et_title|mass_update|ps_product/, word: /shopee/, host: require('./bulk-shopee').HOST },
  lazada: { name: /lazada/, key: /sellersku|lorikeet|catid|lzd[_-]?article/, word: /lazada/, host: /slatic\.net|lzd-article|lazcdn\.com|lazada\.(?:co\.th|sg|com\.my|com\.ph|vn|co\.id)\// },
  // TikTok Shop Seller Center 일괄수정 (2026-12-07): 1행 내부 키(main_image · product_property/<숫자>) · 2행 "V4 | All_Information | metric" · 설명 이미지 TikTok CDN
  tiktok: { name: /tiktok/, key: /^main_image$|^product_property\/\d+$|all_information/, word: /tiktok/, host: /ibyteimg\.com|tiktokcdn\.com/ },
};
const MARKETS = Object.keys(MARKET_SIG);
function marketSignals(fileName, cols, hosts = {}) {
  const name = String(fileName || '').toLowerCase(), labels = cols.flatMap((c) => c.labels.map((l) => String(l).toLowerCase()));
  const score = Object.fromEntries(MARKETS.map((m) => [m, 0])), why = [], keyed = [];
  for (const [m, g] of Object.entries(MARKET_SIG)) {
    if (g.name.test(name)) { score[m] += 3; why.push(`${m}: file name`); }
    const keys = [...new Set(labels.filter((l) => g.key.test(l)))], words = [...new Set(labels.filter((l) => !g.key.test(l) && g.word.test(l)))];
    if (keys.length) { keyed.push(m); score[m] += 3; why.push(`${m}: column ${keys.slice(0, 3).join(' · ')}`); }
    if (words.length) { score[m] += 1; why.push(`${m}: label ${words.slice(0, 3).join(' · ')}`); }
  }
  const rows = hosts.rows || 0;
  for (const m of MARKETS) {
    const n = hosts[m] || 0;
    if (n && n * 2 > rows) { score[m] += 5; why.push(`${m}: images ${n}/${rows} rows`); }
  }
  const top = Math.max(...MARKETS.map((m) => score[m])), best = MARKETS.filter((m) => score[m] === top);
  // 마켓 내부 키는 그 마켓 템플릿에만 있다 → 한 마켓의 키만 있으면 그것이 답 (2026-12-23) — 파일 이름을 바꿨거나 설명에 다른 마켓 이미지가 있어도
  const market = keyed.length === 1 ? keyed[0] : top > 0 && best.length === 1 ? best[0] : '';   // 높은 쪽 하나, 같으면 '' (모름)
  return { market, score, why };
}
/** 고른 마켓플레이스와 다른 마켓의 파일인가 (2026-12-23) → 오류 답 · 맞거나 알 수 없으면 null */
const wrongMarket = (a, want) => (MARKETS.includes(want) && a.channel && a.channel !== want ? { error: `This is a ${a.channel} file, not a ${want} file`, code: 'wrong_market', selected: want, detected: a.channel } : null);
const channelGuess = (fileName, cols, hosts) => marketSignals(fileName, cols, hosts).market;
/** 설명 본문의 이미지 주소가 어느 마켓 것인지 (행 수) */
function hostCount(descs) {
  const h = { ...Object.fromEntries(MARKETS.map((m) => [m, 0])), rows: 0 };
  for (const d of descs) {
    if (!d) continue;
    h.rows++;
    const t = d.toLowerCase();
    for (const m of MARKETS) if (MARKET_SIG[m].host.test(t)) h[m]++;
  }
  return h;
}

// ── 분석 ──
function analyze(wb, fileName, { sheet: wantSheet, cols: over } = {}) {
  const idx = productIndex();
  const scored = wb.sheets.map((s) => {
    const d = detect(s);
    const n = [...s.rows.keys()].filter((r) => r > d.headEnd).length;
    // TikTok: 상품이 몇 개 안 되는 Template 보다 Instruction 시트(설명 글이 더 많은 행)가 앞서지 않게 — 1행 키가 TikTok 틀인 시트를 먼저 (2026-12-07 실제 파일)
    return { s, d, score: (d.found.desc ? 1000000 : 0) + (d.found.id || d.found.sku || d.found.parentSku ? 100000 : 0) + (tiktok.layout(s, null) ? 500000 : 0) + n - (s.hidden ? 50000 : 0) };
  }).sort((a, b) => b.score - a.score);
  if (!scored.length) throw new Error('no sheets in the file');
  const chosen = scored.find((x) => x.s.path === wantSheet) || scored[0];
  const { s: sheet, d } = chosen;
  const f = { ...d.found };
  for (const k of ['desc', 'parentSku', 'sku', 'id', 'name', 'status']) {
    if (over && k in over) f[k] = over[k] ? +over[k] : null;
  }
  let headEnd = d.headEnd;
  if (over && over.headEnd != null) headEnd = +over.headEnd;

  const rows = [], descs = [];
  const tk = tiktok.layout(sheet, f.desc);   // TikTok 일괄수정 파일이면 인증 라벨 칸 (bulk-tiktok.js)
  for (const [r, cells] of [...sheet.rows.entries()].sort((a, b) => a[0] - b[0])) {
    if (r <= headEnd) continue;
    const get = (c) => (c ? String(cells.get(c) || '').trim() : '');
    const id = get(f.id), sku = get(f.sku), parentSku = get(f.parentSku), name = get(f.name);
    // 데이터 행: 상품 ID 가 숫자 (ID 열이 없으면 SKU·상품명이 있는 행) — 설명·예시 행을 거른다
    if (f.id ? !/^\d{3,}$/.test(id) : !(sku || parentSku || name)) continue;
    const desc = get(f.desc);
    descs.push(desc);
    const m = matchRow({ sku, parentSku, name }, idx);
    rows.push({ row: r, id, sku, parentSku, name: name.slice(0, 200), descLen: desc.length, descHead: desc.slice(0, 160), ...(f.status ? { status: get(f.status).slice(0, 40) } : {}), ...(tk ? { tiktok: tiktok.rowLabels(tk, cells, desc) } : {}), ...m });
  }
  const used = new Set(rows.flatMap((x) => x.candidates));
  const products = Object.fromEntries([...used].map((k) => [k, idx.products[k]]));
  return {
    fileName, ...(() => { const g = marketSignals(fileName, d.cols, hostCount(descs)); return { channel: g.market, channelWhy: g }; })(),
    sheets: wb.sheets.map((s) => ({ path: s.path, name: s.name, hidden: s.hidden })),
    sheet: sheet.path, headEnd,
    // 마켓 벌크 엑셀처럼 보이는지 (설명·상품 ID·SKU 열 가운데 하나라도 찾았는지) — 아니면 화면이 "마켓 파일이 아님" 안내
    looksLikeMarket: !!(f.desc || f.id || f.parentSku || f.sku),
    columns: d.cols.map((c) => ({ col: c.col, letter: c.letter, label: c.labels.join(' / ').slice(0, 120) })),
    cols: f, rows, products,
  };
}

// CLIA 에 없는 행(같은 나라 기준) → 같은 나라 LG.com 사이트맵에서 주소 찾기. 일괄 등록(크롤) 후보가 된다
// 엑셀이 고른 나라 것인가 (2026-11-23) — 상품 ID 히스토리 · 모델 코드 · 태국 문자 (bulk-country.js)
const bulkCountry = require('./bulk-country');
const wrongCountry = (out, country) => bulkCountry.check(out, country, analyze, (buf) => xlsx.load(buf));

// 묶음 상품 행('A + B' SKU, 2026-11-23): 구성품마다 같은 나라 CLIA 제품 → 없으면 LG.com 사이트맵. 모두 찾으면 r.bundleParts
//   → 빌더 번들(crawler-py/bundle_pto.py)과 같은 모양으로 채운다: [묶음 제목] → [구성품 구분 띠 + 내용] … (bulk-jobs.js)
// 실측: 싱가포르 엑셀 묶음 행 182개 중 162개가 구성품을 모두 찾음 (나머지는 'Soundbar' 처럼 모델명이 없는 것)
async function addBundleParts(rows, cc, site) {
  const idx = productIndex(), { idx: pages } = await sitemap.index(site);
  for (const r of rows) {
    const parts = String(r.parentSku || r.sku || '').split(/\s*[+&]\s*/).map((s) => s.trim()).filter(Boolean);
    r.bundleParts = null;
    if (parts.length < 2 || parts.length > 6) continue;
    const res = [];
    for (const p of parts) {
      const keys = skuKeys(p, (k) => pages.has(k) || idx.byModel.has(k));
      const own = [...new Set(keys.flatMap((k) => idx.byModel.get(k) || []))].filter((s) => idx.products[s] && idx.products[s].country === cc);
      if (own.length === 1) { const x = idx.products[own[0]]; res.push({ slug: x.slug, url: x.url, model: x.model, dv: x.dv, grp: x.grp, thumb: x.thumb || '' }); continue; }
      const hit = keys.length ? await sitemap.lookup(site, keys) : null;
      res.push(hit ? { url: hit.url, register: true, fuzzy: !!hit.fuzzy, ...classifyUrl(hit.url) } : null);
    }
    if (res.every(Boolean)) r.bundleParts = res;
  }
}

async function addLgUrls(out, country) {
  const cc = String(country || '').toLowerCase();
  if (!/^[a-z]{2}$/.test(cc)) return out;
  // 사이트 경로: 이미 매칭된 같은 나라 제품의 주소에서 (sa → sa_en 같은 경우), 없으면 나라 코드
  let site = cc;
  for (const p of Object.values(out.products)) {
    if (p && p.country === cc) { try { site = new URL(p.url).pathname.split('/').filter(Boolean)[0] || cc; } catch (_) {} break; }
  }
  if (!sitemap.siteOk(site)) return out;
  out.site = site;
  const todo = out.rows.filter((r) => !r.bundle && !r.candidates.some((s) => out.products[s] && out.products[s].country === cc));
  const bundles = out.rows.filter((r) => r.bundle);
  if (!todo.length && !bundles.length) return out;
  let pages;
  try { pages = (await sitemap.index(site)).idx; } catch (e) { out.siteError = e.message; return out; }
  await addBundleParts(bundles, cc, site);
  for (const r of todo) {
    const keys = [...skuKeys(r.parentSku, (k) => pages.has(k)), ...skuKeys(r.sku, (k) => pages.has(k))];
    // SKU 가 없으면 상품명 안의 모델명처럼 생긴 낱말 (글자+숫자 5자 이상)
    if (!keys.length) for (const tok of String(r.name).toUpperCase().split(/[^A-Z0-9.\-]+/)) { const k = norm(tok.split('.')[0]); if (k.length >= 5 && /\d/.test(k) && /[A-Z]/.test(k)) keys.push(k); }
    const hit = keys.length ? await sitemap.lookup(site, [...new Set(keys)]) : null;
    r.lg = hit ? { ...hit, ...classifyUrl(hit.url) } : null;
  }
  return out;
}

const router = express.Router();
const MAX_MB = 40;
const rawBody = express.raw({ type: () => true, limit: MAX_MB + 'mb' });
// 큰 파일은 express 기본 처리(HTML 오류) 대신 화면이 알아듣는 JSON 으로
const raw = (req, res, next) => rawBody(req, res, (err) => (err
  ? res.status(err.status === 413 ? 413 : 400).json({ error: err.message, code: err.status === 413 ? 'too_big' : 'bad_upload', maxMb: MAX_MB })
  : next()));
// .xlsx 로 못 읽은 이유 — 화면이 사용자 언어로 안내한다
function fileProblem(buf, fileName) {
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0xD0CF11E0) return 'xls_or_locked';   // 예전 .xls 또는 비밀번호 건 엑셀 (OLE 파일)
  const head = buf.subarray(0, 4096);
  const isText = !head.some((b) => b < 9 || (b > 13 && b < 32));
  if (/\.(csv|tsv|txt)$/i.test(fileName) || (isText && /[,;\t]/.test(head.toString('latin1')) && head.includes(0x0A))) return 'csv';
  if (buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4B) return 'broken';
  return 'not_xlsx';
}

// 업로드 때 고른 매칭(행 → 제품)을 업로드 폴더에 저장해 /build 가 다시 계산하지 않는다 (2026-11-30).
//   예전에는 /build 가 페이지 확인을 다시 해서(확인 못 함 · 없음 캐시 30초) 업로드만큼 또 걸렸다. 사이트맵 · 페이지 확인 캐시와 같은 12시간만 쓴다
const CHECK_KEEP = 12 * 3600 * 1000;
const checkFile = (id) => path.join(bulkJobs.DIR, id, 'check.json');
function saveCheck(id, sheet, country, selected) {
  try {
    fs.mkdirSync(path.dirname(checkFile(id)), { recursive: true });
    fs.writeFileSync(checkFile(id), JSON.stringify({ at: Date.now(), sheet, country: String(country || '').toLowerCase(), by: selected.by, hits: [...selected.hits] }));
  } catch (e) { console.warn('[bulk] check 저장 실패', e.message); }
}
//   그사이 CLIA 에서 지운 제품이 들어 있으면 쓰지 않고 다시 계산
function savedCheck(id, sheet, country, idx) {
  try {
    const c = JSON.parse(fs.readFileSync(checkFile(id), 'utf8'));
    if (c.sheet !== sheet || c.country !== String(country || '').toLowerCase() || !(Date.now() - c.at < CHECK_KEEP) || !Array.isArray(c.hits)) return null;
    if (c.hits.some(([, parts]) => parts.some((p) => p.slug && !p.register && !idx.products[p.slug]))) return null;
    return { by: c.by, hits: new Map(c.hits), saved: true };
  } catch (_) { return null; }
}

async function addCheckMatches(out, country, onProgress) {
  const idx = productIndex(), selected = await checkMatch.select(out, country, idx, undefined, onProgress), { hits, by } = selected;
  const products = {};
  for (const row of out.rows) {
    const parts = hits.get(row.row);
    row.candidates = [];
    if (!parts) continue;
    for (const p of parts) if (p.slug) products[p.slug] = p;
    if (row.bundle) row.bundleParts = parts;
    else if (parts[0].slug) row.candidates = [parts[0].slug];
    else row.lg = parts[0];
  }
  // selected: 부르는 쪽이 업로드 폴더에 저장 (응답 JSON 에는 넣지 않는다)
  return Object.defineProperty({ ...out, products, checkMatchBy: by }, 'selected', { value: selected, enumerable: false });
}
const matchLog = (s) => s ? ` · 매칭 ${(s.ms / 1000).toFixed(1)}초 (사이트맵 ${(s.sitemapMs / 1000).toFixed(1)}초 · 모델 ${s.total}개 중 ${s.matched}개 · lg.com 페이지 확인 ${s.pages}개, 확인 못 함 ${s.unsure}개)` : '';

// ── 업로드 매칭 진행 (Check, ?async=1 — 2026-11-30) ──
//   예전에는 업로드 요청 하나가 매칭이 끝날 때까지(운영 SG 1,158행 282.7초) 응답하지 않아 화면은 스피너만 돌았다.
//   이제 파일을 받으면 바로 { id, pending } 으로 답하고, 화면이 GET /api/v1/bulk/upload/:id 로 단계 · 숫자를 본다.
//   재시작 · 재배포 (2026-12-17 장혁님): 진행 상태가 메모리에만 있어 배포 때 끊겼다(404 upload_lost) →
//     받자마자 원본 · meta 를 저장하고(saveUpload), 진행 상태도 task.json 으로 남긴다(bulk-jobs saveTask — 로컬 + 버킷).
//     재시작 뒤 조회가 오면: 끝난 결과가 있으면 그대로, 진행 중이었으면 저장한 원본으로 매칭을 처음부터 다시 시작한다(resume).
//     원본도 상태도 없을 때만 404 upload_lost → 화면이 들고 있는 파일로 한 번 다시 올린다 (bulk.js)
//   보강 (2026-12-17 장혁님 — 배포 · 재시작과 상관없이 끝까지):
//     서버가 켜질 때 끝나지 않은 매칭을 찾아 스스로 다시 시작한다(resumeUploads — 화면이 조회하지 않아도, 브라우저를 닫았어도).
//     재배포 SIGTERM 때는 drain.js 가 돌고 있는 매칭을 마칠 때까지 기다린다(이전 서버가 끝내면 새 서버는 그 결과를 쓴다).
//     같은 업로드를 두 번 시작하지 않게: 이 서버 안에서는 uploadTasks · resuming, 서버 사이에서는 drain.gate() 뒤에 버킷의 상태를 다시 읽는다.
//     매칭은 같은 원본이면 같은 결과를 같은 자리(bulk/<id>/…)에 쓴다 — 두 번 돌아도 덮어쓸 뿐.
//     끝난 매칭은 지난 업로드에 「확인 끝」으로 보인다(작업을 만들기 전) → 누르면 ?upload=<id> 로 결과를 다시 열어 이어 한다.
const uploadTasks = new Map();   // id → { at, progress, status, body }
const resuming = new Map();      // id → Promise (같은 업로드를 두 번 다시 시작하지 않게)
function sweepTasks() { for (const [k, x] of uploadTasks) if (Date.now() - x.at > 30 * 60 * 1000) uploadTasks.delete(k); }
const TASK_KEEP_MS = 6 * 60 * 60 * 1000;   // 끝난 상태 · 진행 중 기록을 다시 쓰는 시간 (재시작이 늦어도)

// 재배포 · 재시작 직후 버킷에서 제품 데이터를 받는 동안(운영 약 2분)은 매칭 · 준비를 시작하지 않는다 (2026-11-28).
//   받기 전에 시작하면 이미 크롤된 제품도 '크롤 데이터 없음'으로 실패하고 다시 크롤이 몰린다 — 운영 140개 Check 에서 127개가 그렇게 실패
async function warm(res) {
  if (await require('./crawl-store').whenPulled(3 * 60 * 1000)) return true;
  res.status(503).json({ error: 'The server is still loading product data. Try again in a minute.', code: 'warming_up' });
  return false;
}
// 나라 확인 → 매칭 → 저장. 끝나면 { status, body } (같은 요청으로 답할 때와 진행 조회로 답할 때 모두 같은 본문). 처음 업로드와 재시작 뒤 다시 하기가 같이 쓴다
function makeRun({ id, buf, a, fileName, country, check, archiveOff, t0 }) {
  const archive = require('./archive');
  // 매칭 진행 % (bulk-eta.uploadPct): 엑셀 확인 → 상품 목록 → 페이지 확인만으로 0→100, 단계가 바뀌어도 뒤로 가지 않음
  const eta = require('./bulk-eta');
  let pctMax = 0;
  const withPct = (p) => { pctMax = Math.max(pctMax, eta.uploadPct(p).pct); return { ...p, pct: +pctMax.toFixed(1) }; };
  return async (onProgress = () => {}) => {
    try {
      onProgress(withPct({ phase: 'country' }));
      const bad = await wrongCountry(a, country);
      if (bad) { console.log(`[bulk] upload ${fileName}: 나라가 다름 (${bad.selected} 화면 → ${bad.detected}, ${bad.by} ${bad.n}/${bad.all})`); return { status: 400, body: bad }; }
      const out = await (check ? addCheckMatches(a, country, (p) => onProgress(withPct(p))) : addLgUrls(a, country));
      const at = Date.now();
      await bulkJobs.saveUpload(id, buf, { fileName, at, ...(archiveOff ? { archive: false } : {}) });
      if (!archiveOff && a.channel !== 'tiktok') archive.refreshModels(id, out).catch((e) => console.warn('[archive] models', id, e.message));   // 매칭된 모델이 SKU 로 짐작한 것보다 우선
      const st = out.selected && out.selected.stats;
      if (st && st.pages >= 50 && st.ms / st.pages >= 50) eta.record('page', st.ms / 1000 / st.pages);   // 페이지당 시간 (캐시로 거의 바로 끝난 것은 빼고)
      if (out.selected) saveCheck(id, out.sheet, country, out.selected);
      console.log(`[bulk] upload ${fileName}: ${out.rows.length} rows, matched ${out.rows.filter((r) => r.candidates.length).length}, LG.com found ${out.rows.filter((r) => r.lg).length} · ${((Date.now() - t0) / 1000).toFixed(1)}초${matchLog(out.selected?.stats)}`);
      return { status: 200, body: { id, ...out } };
    } catch (e) { return { status: 400, body: { error: e.message } }; }
  };
}
// 진행 상태를 메모리 + 디스크/버킷에. 시작 · 끝에만 남긴다 (진행 % 는 메모리만 — 다시 시작하면 0 부터)
//   info: { country, channel, file, by } — 목록(지난 업로드 · 서버 시작 때 이어 하기)에 함께 남긴다. task 를 넘기면 그 객체를 이어 쓴다 (재시작 자리표시)
function startTask(id, run, { waiting, resumed = 0, info = {}, task: into } = {}) {
  const store = require('./crawl-store');
  const task = Object.assign(into || {}, { at: Date.now(), progress: { phase: waiting ? 'warming' : 'country', pct: 0 }, status: 0, body: null, ...(resumed ? { resumed } : {}) });
  uploadTasks.set(id, task);
  const head = { ...info, ...(resumed ? { resumed } : {}) };
  bulkJobs.saveTask(id, { status: 0, at: task.at, started: task.at, ...head }).catch(() => {});
  task.done = (async () => {
    if (!(await store.whenPulled(3 * 60 * 1000))) return { status: 503, body: { error: 'The server is still loading product data. Try again in a minute.', code: 'warming_up' } };
    if (waiting) require('./bulk-catalog').invalidate();   // 받기 전에 만든 제품 목록(60초 캐시)을 쓰지 않게
    return run((p) => { task.progress = p; });
  })().then(async (r) => {
    task.status = r.status; task.body = r.body; task.at = Date.now();
    // 503(데이터 받는 중)은 끝으로 남기지 않는다 — 진행 중(0)으로 남아 다음 조회 · 다음 서버 시작이 다시 한다
    if (r.status !== 503) await bulkJobs.saveTask(id, { status: r.status, body: r.body, at: task.at, ...head }).catch(() => {});
  });
  return task;
}
const running = () => [...uploadTasks.values()].filter((x) => !x.status).length;
// 재시작 뒤: 메모리에 없는 업로드 → 저장한 상태로 답하거나, 진행 중이었으면 저장한 원본으로 다시 시작. 못 하면 null
//   진행 중이던 것은 바로 자리표시(진행 중)를 두고 답한 뒤, 이전 서버의 마무리(drain.gate)를 기다려 버킷의 상태를 다시 본다 —
//   이전 서버가 끝냈으면 그 결과, 아니면 여기서 다시 매칭 (두 서버가 같은 매칭을 동시에 하지 않게)
const restoreGate = { wait: () => require('./drain').gate() };
async function restoreTask(id) {
  if (!/^[0-9a-f]{16}$/.test(id)) return null;
  if (uploadTasks.has(id)) return uploadTasks.get(id);
  if (resuming.has(id)) return resuming.get(id);
  const p = (async () => {
    const saved = await bulkJobs.readTask(id);
    if (!saved || Date.now() - (saved.at || 0) > TASK_KEEP_MS) return null;
    const finished = (sv) => { const t = { at: Date.now(), progress: { phase: 'done', pct: 100 }, status: sv.status, body: sv.body }; uploadTasks.set(id, t); return t; };
    if (saved.status) return finished(saved);
    if ((saved.resumed || 0) >= 2) return null;   // 다시 하다가 또 끊기기를 되풀이하지 않게 (화면이 새로 올린다)
    const up = await bulkJobs.readUpload(id);
    if (!up) return null;
    const hold = { at: Date.now(), progress: { phase: 'warming', pct: 0 }, status: 0, body: null, resumed: (saved.resumed || 0) + 1 };
    uploadTasks.set(id, hold);
    hold.done = (async () => {
      await restoreGate.wait().catch(() => {});
      const now = await bulkJobs.readTask(id, { remote: true });
      if (now && now.status) { Object.assign(hold, finished(now)); uploadTasks.set(id, hold); return; }   // 이전 서버가 끝냈다
      let a;
      try { a = analyze(await xlsx.load(up.buf), up.meta.fileName); } catch (_) { a = null; }
      if (!a || !a.cols.desc) { uploadTasks.delete(id); return; }
      const country = String(saved.country || (up.meta.check && up.meta.check.country) || '');
      const run = makeRun({ id, buf: up.buf, a, fileName: up.meta.fileName, country, check: true, archiveOff: up.meta.archive === false, t0: Date.now() });
      const waiting = !(await require('./crawl-store').whenPulled(0));
      console.log(`[bulk] upload ${up.meta.fileName}: 재시작 뒤 매칭을 다시 시작 (${id}, ${hold.resumed}번째)`);
      const info = { country, channel: saved.channel || a.channel || '', file: saved.file || up.meta.fileName, by: saved.by || '' };
      await startTask(id, run, { waiting, resumed: hold.resumed, info, task: hold }).done;
    })();
    return hold;
  })().finally(() => resuming.delete(id));
  resuming.set(id, p);
  return p;
}
// 서버가 켜질 때 (server.js — 제품 데이터를 받고 이전 서버 마무리를 기다린 뒤): 끝나지 않은 매칭을 모두 다시 시작
async function resumeUploads() {
  const list = await bulkJobs.listTasks().catch(() => []);
  const open = list.filter((x) => !x.status && Date.now() - (x.at || 0) < TASK_KEEP_MS && !uploadTasks.has(x.id));
  for (const x of open) await restoreTask(x.id).catch((e) => console.warn('[bulk] upload resume', x.id, e.message));
  if (open.length) console.log(`[bulk] 끝나지 않은 업로드 매칭 ${open.length}개 — 다시 시작`);
  return open.length;
}
// 재배포 (drain.js): 돌고 있는 매칭을 마칠 때까지 이 서버를 끄지 않는다. 시간이 넘으면 진행 중(task.json status 0)으로 남아 새 서버가 다시 한다
require('./drain').register({ name: 'upload', pause: () => {}, busy: running });

router.post('/api/v1/bulk/upload', raw, async (req, res) => {
  // Check 화면(async=1)은 데이터 받는 동안에도 바로 답하고 '서버가 제품 데이터를 불러오는 중' 단계로 보여 준다 (2026-11-30)
  const wantAsync = req.query.check === '1' && req.query.async === '1';
  if (!wantAsync && !(await warm(res))) return;
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'file required (.xlsx body)' });
  const fileName = cleanName(req.query.name);
  let wb;
  try { wb = await xlsx.load(buf); }
  catch (e) { return res.status(400).json({ error: e.message, code: fileProblem(buf, fileName) }); }
  let a;
  try { a = analyze(wb, fileName); } catch (e) { return res.status(400).json({ error: e.message }); }
  // 고른 마켓플레이스(channel)의 파일이 아니면 매칭 · 기록 전에 바로 오류 (2026-12-23)
  const wm = wrongMarket(a, String(req.query.channel || ''));
  if (wm) { console.log(`[bulk] upload ${fileName}: wrong market (selected ${wm.selected}, file ${wm.detected} — ${a.channelWhy.why.join(', ')})`); return res.status(400).json(wm); }
  const check = req.query.check === '1' && !!a.cols.desc;
  // Check 는 나라가 있어야 매칭한다 (2026-12-10 운영 — 나라 없이 올리면 모든 행이 「LG.com 에 없는 제품」으로 0개 매칭돼 멈췄다)
  if (req.query.check === '1' && !['th', 'sg'].includes(String(req.query.country || '').toLowerCase())) return res.status(400).json({ error: 'Open Bulk Excel from the hub to choose the country', code: 'country_required' });
  const id = crypto.randomBytes(8).toString('hex');
  const t0 = Date.now();
  const country = String(req.query.country || '');
  // Archive (archive.js): 업로드만으로 — 상품 ID 가 있는 모든 행의 설명 칸을 지금 상태로. 응답 · 나라 확인 · 매칭과 따로 바로 뒤에서
  //   (LG.com 조회 없음). 행 목록 · 모델은 매칭이 행을 고치기 전에 지금 떠 둔다. 마켓 · 국가를 못 정하면 pending (목록에 안 섞임)
  //   성능 · 합성 테스트는 ?archive=0 (또는 헤더 X-Archive: off) — Archive 에 남기지 않는다 (업로드 meta 에도 남겨 작업 · 받기 때도 기록 안 함)
  const archive = require('./archive');
  const archiveOff = req.query.archive === '0' || /^(0|off|no|false)$/i.test(String(req.get('x-archive') || ''));
  // TikTok 파일은 Archive(PDP Clinic)에 남기지 않는다 (2026-12-07 — TikTok 진단은 다음 단계)
  if (!archiveOff && a.channel !== 'tiktok') archive.recordAll({ upload: id, buf, wb, analysis: a, rows: archive.rowsOf(a), selected: country.toLowerCase(), fileName, uploadAt: t0 })
    .then((r) => { if (r.status !== 'recorded') console.log(`[archive] upload ${fileName}: ${r.status} (${r.reason})`); })
    .catch((e) => console.warn('[archive] upload', id, e.message));
  const run = makeRun({ id, buf, a, fileName, country, check, archiveOff, t0 });
  if (!(check && wantAsync)) {
    if (wantAsync && !(await warm(res))) return;   // 설명 칸이 없는 파일 — 예전 흐름
    const r = await run(); return res.status(r.status).json(r.body);
  }
  sweepTasks();
  // 받자마자 원본 · meta 저장 (2026-12-17) — 매칭 중에 서버가 다시 시작돼도 이 파일로 다시 한다 (끝나면 같은 자리에 다시 저장)
  await bulkJobs.saveUpload(id, buf, { fileName, at: t0, ...(archiveOff ? { archive: false } : {}), check: { country } });
  const waiting = !(await require('./crawl-store').whenPulled(0));   // 지금 버킷에서 받는 중일 때만 '불러오는 중' 단계
  const task = startTask(id, run, { waiting, info: { country, channel: a.channel || '', file: fileName, by: require('./auth/guard').actorOf(req).by || '' } });
  res.status(202).json({ id, pending: true, progress: task.progress });
});

router.get('/api/v1/bulk/upload/:id', async (req, res) => {
  const id = String(req.params.id || '');
  const task = uploadTasks.get(id) || await restoreTask(id);
  if (!task) return res.status(404).json({ error: 'The server restarted and this upload was lost. Upload the file again.', code: 'upload_lost' });
  if (!task.status) return res.json({ id, pending: true, progress: task.progress, ...(task.resumed ? { resumed: task.resumed } : {}) });
  res.status(task.status).json(task.body);
});

router.post('/api/v1/bulk/analyze', async (req, res) => {
  const b = req.body || {};
  const up = await bulkJobs.readUpload(b.id);
  if (!up) return res.status(404).json({ error: 'This upload is no longer on the server. Upload the file again.', code: 'upload_lost' });
  try {
    const wb = await xlsx.load(up.buf);
    const a = analyze(wb, up.meta.fileName, { sheet: b.sheet, cols: b.cols });
    const bad = await wrongCountry(a, b.country);
    if (bad) return res.status(400).json(bad);
    res.json({ id: b.id, ...(await addLgUrls(a, b.country)) });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// 같은 나라 LG.com 제품 주소만 등록(크롤) 대상으로 받는다
function lgUrlOk(u, country) {
  try {
    const x = new URL(String(u));
    const site = x.pathname.split('/').filter(Boolean)[0] || '';
    return x.protocol === 'https:' && x.hostname === 'www.lg.com' && x.pathname.split('/').filter(Boolean).length >= 3
      && /^[a-z]{2}(_[a-z]{2})?$/.test(site) && (!country || site.slice(0, 2) === country);
  } catch (_) { return false; }
}

// Activity (2026-12-10): 누가 올렸나 — 「엑셀 다시 첨부」([다른 파일 첨부] 로 이어 올린 것, 화면이 prev 를 보낸다)면 앞 작업에도 한 줄
function logBuild(req, j, b, email, fileName) {
  const who = require('./auth/guard').actorOf(req), prev = /^[0-9a-f]{16}$/.test(String(b.prev || '')) && b.prev !== j.id ? b.prev : '';
  const ev = { by: who.by || email || '', org: who.org, actor: who.actor, via: 'direct', channel: b.channel, comment: fileName || '' };
  return require('./review-log').append([{ ...ev, job: j.id, action: prev ? 'reattach' : 'upload' }, ...(prev ? [{ ...ev, job: prev, action: 'reattach' }] : [])]);
}
// 같은 /build 를 다시 보냄 (2026-12-19): 배포 중 응답이 끊겨 화면(clia-net.js)이 같은 요청을 다시 보내면 작업을 두 번 만들지 않고
//   처음 만든 작업을 돌려준다 (같은 내용 · 10분 안)
const recentBuilds = new Map();
router.post('/api/v1/bulk/build', async (req, res) => {
  if (!(await warm(res))) return;
  const b = req.body || {};
  const bkey = require('crypto').createHash('sha1').update(JSON.stringify(b)).digest('hex');
  const again = recentBuilds.get(bkey);
  if (again && Date.now() - again.at < 10 * 60 * 1000) {
    const j0 = await bulkJobs.getJob(again.id);
    if (j0) { console.log(`[bulk] build ${again.id}: 같은 요청을 다시 받음 → 처음 작업을 돌려줌`); return res.json(bulkJobs.jobView(j0)); }
  }
  const up = await bulkJobs.readUpload(b.id);
  if (!up) return res.status(404).json({ error: 'This upload is no longer on the server. Upload the file again.', code: 'upload_lost' });
  if (!MARKETS.includes(b.channel)) return res.status(400).json({ error: 'channel must be shopee, lazada or tiktok' });
  const descCol = parseInt(b.descCol, 10);
  if (!(descCol >= 1 && descCol <= 16384)) return res.status(400).json({ error: 'description column required' });
  const country = /^[a-z]{2}$/.test(b.country || '') ? b.country : '';
  const idx = productIndex();
  const cr = require('./crawler-routes');
  const seen = new Set();
  const items = [];
  for (const it of Array.isArray(b.items) ? b.items : []) {
    const row = parseInt(it.row, 10);
    if (!(row >= 1) || seen.has(row)) continue;
    const p = idx.products[String(it.slug || '')];
    if (Array.isArray(it.bundle)) {   // 묶음 상품: 구성품 2~6개 — 모두 같은 나라 CLIA 제품이거나 등록할 같은 나라 LG.com 주소
      const parts = it.bundle.slice(0, 6).map((x) => {
        const q = idx.products[String((x && x.slug) || '')];
        if (q && !x.register && (!country || q.country === country)) return { slug: q.slug, url: q.url, model: q.model };
        if (x && x.register && lgUrlOk(x.url, country)) return { url: x.url, slug: cr.slugify(x.url), model: (classifyUrl(x.url) || {}).model, register: true };
        return null;
      });
      if (parts.length < 2 || !parts.every(Boolean)) continue;
      // 묶음 제목: 엑셀 상품명에서 [New]·[Free … Voucher] 같은 앞머리 표시를 뺀 것
      const bundleTitle = String(it.title || '').replace(/^(\s*\[[^\]]*\]\s*)+/, '').trim().slice(0, 120);
      items.push({ row, bundle: parts, bundleTitle, model: parts.map((x) => x.model).join(' + '), slug: '', url: '', register: parts.some((x) => x.register),
        force: !!it.force, status: 'queued' });
    } else if (p && !it.register) {
      items.push({ row, slug: p.slug, url: p.url, model: p.model, force: !!it.force, status: 'queued' });
    } else if (it.register && lgUrlOk(it.url, country)) {
      const c = classifyUrl(it.url) || {};
      items.push({ row, url: it.url, slug: cr.slugify(it.url), model: c.model, register: true, force: !!it.force,
        alts: Math.max(0, parseInt(it.alts, 10) || 0), fuzzy: !!it.fuzzy, status: 'queued' });
    } else continue;
    seen.add(row);
  }
  const wb = await xlsx.load(up.buf).catch(() => null);
  if (!wb || !wb.sheets.some((s) => s.path === b.sheet)) return res.status(400).json({ error: 'sheet not found' });
  const sheetOut = analyze(wb, up.meta.fileName, { sheet: b.sheet });
  const bad = wrongMarket(sheetOut, b.channel) || await wrongCountry(sheetOut, country);   // 화면을 거치지 않은 요청도 막는다
  if (bad) return res.status(400).json(bad);
  // SKU 번호가 비어 있던 행에 사용자가 넣은 SKU (2026-11-24) — 그 행의 SKU 칸이 정말 비어 있을 때만, SKU 칸(Parent SKU 우선)에 적는다
  const skuCol = sheetOut.cols.parentSku || sheetOut.cols.sku || null;
  const skus = [];
  if (skuCol && b.skus && typeof b.skus === 'object') {
    const empty = new Set(sheetOut.rows.filter((r) => !/[\p{L}\p{N}]/u.test(r.parentSku || r.sku || '')).map((r) => r.row));
    for (const [k, v] of Object.entries(b.skus).slice(0, 5000)) {
      const row = parseInt(k, 10), sku = String(v == null ? '' : v).trim();
      if (empty.has(row) && sku && sku.length <= 100 && !/[\x00-\x1f]/.test(sku)) skus.push({ row, sku });
    }
  }
  if (bulkJobs.skuConflict({ descCol, skuCol, skus })) {
    return res.status(400).json({ error: 'SKU and PDP description must use different columns', code: 'sku_description_conflict' });
  }
  // In Check mode rederive the permitted rows and LG URLs from the uploaded
  // workbook. Never trust a stale/browser-supplied SKU, slug or arbitrary row.
  const isCheck = !!b.check && typeof b.check === 'object';
  // 새 작업은 모두 Check → Review (2026-12-10 — 승인 없이 받는 옛 흐름을 막는다). 옛 화면 · 다른 클라이언트가 check 없이 보내면 만들지 않는다
  if (!isCheck) return res.status(400).json({ error: 'Start the job from the Check flow', code: 'check_required' });
  let ck = null;
  if (isCheck) {
    if (descCol !== sheetOut.cols.desc) return res.status(400).json({ error: 'use the workbook product description column', code: 'description_column_required' });
    const selected = savedCheck(b.id, b.sheet, country, idx) || await checkMatch.select(sheetOut, country, idx);
    const candidateRows = new Set((Array.isArray(b.items) ? b.items : []).map(it => Number(it?.row)));
    const unchanged = [];
    items.length = 0; skus.length = 0;  // Check never writes SKUs, including unmatched rows.
    const itemPart = p => ({ url: p.url, model: p.model, slug: p.slug || cr.slugify(p.url), ...(p.register ? { register: true } : {}) });
    for (const row of sheetOut.rows) {
      const parts = selected.hits.get(row.row);
      if (!parts || !candidateRows.has(row.row)) { unchanged.push(row); continue; }
      const ps = parts.map(itemPart);
      if (row.bundle) items.push({ row: row.row, bundle: ps, bundleTitle: row.name.replace(/^(\s*\[[^\]]*\]\s*)+/, '').slice(0, 120), model: ps.map(p => p.model).join(' + '), slug: '', url: '', register: ps.some(p => p.register), status: 'queued' });
      else items.push({ row: row.row, ...ps[0], status: 'queued' });
    }
    const names = new Set(unchanged.map(r => (r.parentSku || r.sku || r.name || String(r.row)).split('.')[0].toUpperCase()));
    ck = { skipModels: names.size, skipRows: unchanged.length, by: selected.by, asOf: '' };
    console.log(`[bulk] build check ${b.id}: 매칭 ${selected.saved ? '업로드 때 결과 사용' : `다시 계산${matchLog(selected.stats)}`}`);
  }
  if (!items.length) return res.status(400).json({ error: 'select at least one product' });
  // TikTok: 그 행의 인증 라벨 (기존 설명에 있던 라벨 이미지는 새 설명 맨 아래에 그대로 · 라벨이 없으면 확인 필요) — bulk-tiktok.js
  if (b.channel === 'tiktok') {
    const lab = new Map(sheetOut.rows.map((r) => [r.row, r.tiktok]));
    for (const it of items) { const t = lab.get(it.row); it.labels = t ? t.labels : 0; it.labelNeed = !!(t && t.need); it.keep = t ? t.keep : []; }
  }
  if (items.length > 2000) return res.status(400).json({ error: 'too many rows (max 2000)' });
  // 신규 등록(크롤) 개수 제한은 없다 (2026-11-30 사용자 결정 — 예전 BULK_MAX_REGISTER 기본 300).
  //   대신 화면이 시작 전에 예상 시간을 보여 주고(GET /api/v1/bulk/estimate), 길면 확인을 받고 시작한다
  const email = b.notify && b.notify.email ? String(b.notify.email).trim() : '';
  if (email && !bulkJobs.emailOk(email)) return res.status(400).json({ error: 'email address not allowed', code: 'bad_email' });
  // 요청 티켓에서 연 제작 (2026-12-03, requests-flow.js): ?ticket= — 그 티켓을 맡을 수 있는 사람 · 같은 채널 · 같은 법인일 때만. 만든 뒤 티켓에 작업을 붙인다
  const tk = b.ticket ? await require('./requests-flow').forBuild(req, String(b.ticket), { channel: b.channel, country }) : {};
  if (tk.error) return res.status(tk.status || 400).json({ error: tk.error, code: tk.code });
  const base = `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}`;
  const j = bulkJobs.create({ upload: b.id, channel: b.channel, country, sheet: b.sheet, descCol, items, base, skus, skuCol, check: ck,
    outName: `${up.meta.fileName.replace(/\.xlsx$/i, '')}-clia-${b.channel}.xlsx`,
    notify: email && bulkJobs.mailReady() ? { email } : null, lang: /^[a-z]{2}$/.test(b.lang || '') ? b.lang : 'en',
    createdBy: req.user && req.user.kind === 'user' ? { id: req.user.id, name: req.user.name, org: require('./auth/roles').orgLabel(req.user.account) } : null,   // 만든 사람 — 본인 승인 막기
    by: require('./auth/guard').actorOf(req).by || email || '' });   // 지난 업로드 목록의 「올린 사람」 (2026-12-09)
  logBuild(req, j, b, email, up.meta.fileName).catch((e) => console.warn('[bulk] activity', e.message));
  // Archive: 업로드 때 마켓 · 국가를 못 정해 pending 이었으면 지금 고른 것으로 (이미 남겼으면 그대로)
  if (country && b.channel !== 'tiktok') require('./archive').ensureUpload(b.id, { market: b.channel, country })
    .catch((e) => console.warn('[archive] build', b.id, e.message));
  // 내보낸 엑셀의 상품 ID 를 그 나라 히스토리에 (다음 업로드 확인용)
  bulkCountry.remember(country, sheetOut, analyze, (buf) => xlsx.load(buf)).catch((e) => console.warn('[bulk-country]', e.message));
  bulkJobs.noteTask(b.id, { job: j.id });   // 이 업로드는 이제 작업이 됐다 — 서버가 다시 켜져도 이어 하지 않음
  if (tk.ticket) require('./requests-flow').link(tk.ticket, j, req.user);
  for (const [k, v] of recentBuilds) if (Date.now() - v.at > 10 * 60 * 1000) recentBuilds.delete(k);
  recentBuilds.set(bkey, { id: j.id, at: Date.now() });
  console.log(`[bulk] build ${j.outName}: ${items.length} rows, register ${items.filter((x) => x.register).length}${tk.ticket ? ' · ' + tk.ticket.key : ''}`);
  res.json(bulkJobs.jobView(j));
});

// 직접 넣은 LG.com 주소 확인 (같은 나라 제품 주소만) → 목록에 보일 정보
router.get('/api/v1/bulk/classify', (req, res) => {
  const url = String(req.query.url || '').trim();
  const country = /^[a-z]{2}$/.test(req.query.country || '') ? req.query.country : '';
  if (!lgUrlOk(url, country)) return res.status(400).json({ error: 'LG.com product URL of the same country required', code: 'bad_url' });
  res.json(classifyUrl(url));
});

// SKU 번호로 같은 나라 제품 찾기 (SKU 번호가 비어 있던 행에 넣은 SKU) → { url } — CLIA 제품 하나, 없으면 LG.com 사이트맵
router.get('/api/v1/bulk/match-sku', async (req, res) => {
  const sku = String(req.query.sku || '').trim().slice(0, 100);
  const country = /^[a-z]{2}$/.test(req.query.country || '') ? req.query.country : '';
  const site = String(req.query.site || '');
  if (!sku || !country) return res.status(400).json({ error: 'sku and country required' });
  const idx = productIndex();
  // 접미사 전용 페이지(사은품 · 묶음)가 사이트맵에 있으면 기본 모델 제품보다 먼저 (bulk-catalog skuKeys)
  if (/\./.test(sku) && sitemap.siteOk(site) && site.slice(0, 2) === country) {
    try {
      const { idx: pages } = await sitemap.index(site);
      const base = skuKeys(sku), own = skuKeys(sku, (k) => pages.has(k)).find((k) => !base.includes(k));
      const hit = own ? await sitemap.lookup(site, [own]) : null;
      if (hit && lgUrlOk(hit.url, country)) return res.json({ url: hit.url, model: (classifyUrl(hit.url) || {}).model });
    } catch (_) {}   // 사이트맵을 못 받으면 아래 CLIA 제품으로
  }
  const cands = matchRow({ sku }, idx).candidates.map((s) => idx.products[s]).filter((p) => p && p.country === country);
  if (cands.length === 1) return res.json({ url: cands[0].url, model: cands[0].model });
  // 같은 모델이 LG.com 카테고리 두 곳에 있는 경우 등 — 후보를 돌려주고 화면에서 고른다
  if (cands.length > 1) return res.json({ cands: cands.slice(0, 6).map((p) => ({ url: p.url, model: p.model, thumb: p.thumb || '' })) });
  if (!sitemap.siteOk(site) || site.slice(0, 2) !== country) return res.status(404).json({ error: 'not found', code: 'none' });
  try {
    const keys = skuKeys(sku);
    const hit = keys.length ? await sitemap.lookup(site, keys) : null;
    if (hit && lgUrlOk(hit.url, country)) return res.json({ url: hit.url, model: (classifyUrl(hit.url) || {}).model });
  } catch (_) {}
  res.status(404).json({ error: 'not found', code: 'none' });
});

// 준비 예상 시간 (bulk-eta.js): ?crawls=새로 크롤할 제품 수&rows=채울 행 수 → { low, mid, high (초), long, ahead, conc, basis }
//   ahead = 지금 다른 벌크 작업이 줄 세운 크롤 (이 작업의 크롤은 그 뒤)
router.get('/api/v1/bulk/estimate', (req, res) => {
  const n = (v) => Math.max(0, Math.min(5000, parseInt(v, 10) || 0));
  res.json(require('./bulk-eta').estimate({ crawls: n(req.query.crawls), rows: n(req.query.rows), ahead: bulkJobs.crawlQueue(), conc: bulkJobs.CRAWL_CONC }));
});

// secPerCrawl · secPerItem: 예전 흐름(bulk.js estMin)의 예상 — 고정값(55 · 15) 대신 운영 최근 기록 (bulk-eta.js, secPerItem 은 그 식의 '÷ 2' 에 맞춰)
router.get('/api/v1/bulk/config', (req, res) => {
  const eta = require('./bulk-eta');
  res.json({ mail: bulkJobs.mailReady(), crawlConc: bulkJobs.CRAWL_CONC, secPerCrawl: Math.round(eta.stats('crawl').p[1]), secPerItem: +(eta.stats('own').p[1] * 2).toFixed(1) });
});

// 관리자인지 (지난 업로드 숨기기 · 숨긴 목록): 로그인한 사람은 역할로(관리자만), 계정 기능이 꺼진 서버는 지금처럼 누구나.
//   auth/roles.js ROUTES 가 먼저 막지만 AUTH_MODE=soft 에서도 막도록 여기서 한 번 더
const jobsAdmin = (req) => { const u = req.user; return u && u.kind === 'user' ? require('./auth/roles').can(u.role, 'accounts') : require('./auth/guard').mode() === 'off'; };
// 지난 업로드 (2026-12-09 장혁): 그 나라 · 채널의 모든 벌크 작업, 최신순 — 누가 어느 브라우저에서 올렸든 같은 목록
router.get('/api/v1/bulk/jobs', async (req, res) => {
  const country = /^[a-z]{2}$/.test(req.query.country || '') ? req.query.country : '';
  const channel = ['shopee', 'lazada', 'tiktok', 'all'].includes(req.query.channel) ? req.query.channel : '';   // all = 통합 업로드 묶음 (bulk-group.js)
  if (!country || !channel) return res.status(400).json({ error: 'country and channel required' });
  res.set('Cache-Control', 'no-store');
  const all = channel === 'all' ? await bulkGroup.listGroups({ country }) : await bulkJobs.listJobs({ country, channel });
  // 숨긴 작업 (2026-12-11 장혁님 — 테스트 작업 정리): 목록 · 개수에서만 뺀다. 데이터 · 리뷰 링크 · 기록은 그대로. ?hidden=1 = 숨긴 것만 (관리자만)
  const admin = jobsAdmin(req);
  if (req.query.hidden === '1' && !admin) return res.status(403).json({ error: 'forbidden' });
  let list = all.filter((x) => !!x.hidden === (req.query.hidden === '1'));
  // 작업을 만들기 전의 업로드 (2026-12-17): 확인 중 · 확인 끝 — 브라우저를 닫았어도 여기서 다시 연다 (?upload=).
  if (req.query.hidden !== '1') {
    const ups = (await bulkJobs.listTasks().catch(() => [])).filter((x) => !x.job && x.country === country && (channel === 'all' || !x.channel || x.channel === channel) && (!x.status || x.status === 200))
      .map((x) => ({ id: x.id, upload: true, file: x.file || '', by: x.by || '', at: x.started || x.at || 0, rows: x.rows || 0, channels: x.channel ? [x.channel] : [], state: x.status ? 'checked' : 'checking' }));
    list = [...ups, ...list].sort((p, q) => q.at - p.at);
  }
  res.json({ jobs: list.slice(0, 200).map(({ country: _c, channel: _h, hidden: _x, ...x }) => x), total: list.length, ...(admin ? { hidden: all.filter((x) => x.hidden).length } : {}) });
});
// 숨기기 · 다시 보이기 (관리자만 — auth/roles.js ROUTES 'accounts'): { hidden: true | false } — 지우지 않는다. Activity 에 한 줄
router.post('/api/v1/bulk/jobs/:job/hide', express.json(), async (req, res) => {
  if (!jobsAdmin(req)) return res.status(403).json({ error: 'forbidden' });
  const j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  const on = !(req.body && req.body.hidden === false), who = require('./auth/guard').actorOf(req);
  if (!!j.hidden !== on) {
    if (on) j.hidden = { by: who.by || '', org: who.org || '', at: Date.now() }; else delete j.hidden;
    await bulkJobs.persistNow(j);
    await require('./review-log').append([{ job: j.id, action: on ? 'hide' : 'unhide', by: who.by || '', org: who.org, actor: who.actor, via: 'direct', channel: j.channel }]).catch((e) => console.warn('[bulk] activity', e.message));
  }
  res.json({ ok: true, hidden: on });
});
// 통합 벌크 업로드 (2026-12-23, bulk-group.js): 마켓플레이스별로 만든 작업들을 한 묶음으로 { country, jobs: { shopee, lazada, tiktok }, lang } → 묶음 보기.
//   나중에 하나 더: POST /api/v1/bulk/jobs/:job/parts { channel, job }. 그 뒤는 묶음 id 로 작업 API 그대로
router.post('/api/v1/bulk/groups', async (req, res) => {
  const b = req.body || {}, who = require('./auth/guard').actorOf(req);
  const r = await bulkGroup.create({ country: /^[a-z]{2}$/.test(b.country || '') ? b.country : '', jobs: b.jobs, lang: /^[a-z]{2}$/.test(b.lang || '') ? b.lang : 'en', by: who.by || '',
    base: `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}`,
    createdBy: req.user && req.user.kind === 'user' ? { id: req.user.id, name: req.user.name, org: require('./auth/roles').orgLabel(req.user.account), at: Date.now() } : null });
  if (r.error) return res.status(r.status).json({ error: r.error, code: r.code });
  res.json(bulkJobs.jobView(r.g));
});
router.post('/api/v1/bulk/jobs/:job/parts', async (req, res) => {
  const g = await bulkJobs.getJob(req.params.job), b = req.body || {};
  if (!g || !g.isGroup) return res.status(404).json({ error: 'job not found' });
  const r = await bulkGroup.add(g, String(b.job || ''), String(b.channel || ''));
  if (r.error) return res.status(r.status).json({ error: r.error, code: r.code });
  res.json(bulkJobs.jobView(r.g));
});
router.get('/api/v1/bulk/jobs/:job', async (req, res) => {
  let j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  // 긴 조회 (2026-12-01): ?wait=1&v=<받은 숫자> — 진행 중인 작업이 그대로면 바뀔 때까지(최대 20초) 기다렸다 답한다 (화면이 0.6초마다 묻지 않게)
  if (req.query.wait && /^\d+$/.test(req.query.v || '') && (j.status === 'running' || j.status === 'queued' || req.query.all === '1')) {   // all=1: 끝난 작업도 (Review 화면이 다른 사람의 결정 · Fix 다시 준비를 새로고침 없이, 2026-12-10)
    await bulkJobs.whenChanged(j.id, +req.query.v, 20 * 1000);
    j = (await bulkJobs.getJob(req.params.job)) || j;
  }
  // 나라별로 나눈다: 화면이 나라를 알려 주면(?country=) 다른 나라 작업은 없는 것으로 (메일 링크처럼 나라 없이 열면 그대로)
  const want = /^[a-z]{2}$/.test(req.query.country || '') ? req.query.country : '';
  if (want && bulkJobs.countryOf(j) !== want) return res.status(404).json({ error: 'job not found', code: 'other_country' });
  // 재배포 직후: 끝난 작업의 '확인 필요' · 승인은 제품 기록으로 센다 — 그 기록(작은 파일)까지만 기다린다. 예전엔 전체(3.6GB)를 기다려 작업이 열리지 않았다 (2026-12-24)
  if (j.status !== 'running' && j.status !== 'queued') await require('./crawl-store').whenListed(75 * 1000);
  res.json(bulkJobs.jobView(j));
});

// 중단 (실수로 내보내기를 눌렀을 때) — 진행 중일 때만
// 벌크 Check · Review 버튼 (2026-11-26 · 2026-12-01): { rows: [행…], action: 'ok' | 'changes' (수정 요청) | 'remove' | 'undo' (뺌 · 수정 요청 되돌리기) | 'retry',
//   by, override, reviewed (ok: row → hash/contentDigest), comment · pos · annotations (changes: 사유 · PDP 위치 · 주석) } — 공유 링크로는 bulk-share.js 가 같은 함수를 부른다
router.post('/api/v1/bulk/jobs/:job/check', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  const b = req.body || {};
  // 승인 · 수정 요청 · 빼기 · 되돌리기는 Review 에서 한 번에 (몇백 행, 전체 선택) · 다시 준비는 한 제품씩
  const rows = (Array.isArray(b.rows) ? b.rows : [b.row]).map((x) => parseInt(x, 10)).filter((x) => x >= 1).slice(0, b.action === 'retry' ? 50 : 6000);
  const guard = require('./auth/guard'), who = guard.actorOf(req);   // 로그인한 사람이면 이름은 계정 이름 · actor 는 계정 id
  // 본인 승인: 만든 사람(createdBy)이 승인하면 기록에 self:true — 매니저도 된다, 관리자는 via admin_override. createdBy 없는 예전 작업은 해당 없음
  // 승인을 되돌리는 것은 승인 권한이 있는 사람만 (2026-12-23) — 스테이징에서 undo 자체는 bulk.run (뺀 것 · 수정 요청 되돌리기) 이라 여기서 가른다
  if (guard.undoDenied(req, j, rows, b.action)) return res.status(403).json({ error: 'forbidden', code: 'forbidden' });
  const self = String(b.action || '') === 'ok' ? guard.selfApproval(req, bulkJobs.creatorsOf(j)) : null;
  if (self === 'self_approval') return res.status(403).json({ error: 'self_approval', code: 'self_approval' });
  const r = await bulkJobs.checkAction(j, rows, String(b.action || ''), who.by || b.by, !!b.override, b.reviewed,
    { via: self === 'admin_override' ? self : 'direct', self: !!self, actor: who.actor, org: who.org, comment: b.comment, pos: b.pos, annotations: b.annotations, append: b.append === true, checklist: b.checklist, checkMode: b.checkMode, opened: b.opened }).catch((e) => ({ error: e.message, status: 500 }));
  if (r.error) return res.status(r.status || 400).json({ error: r.error, code: r.code, missing: r.missing, skipped: r.skipped });
  res.json({ ...bulkJobs.jobView(j), ...(r.skipped ? { skipped: r.skipped } : {}), ...(r.partial ? { partial: r.partial } : {}) });
});

// Review complete 체크리스트 (2026-12-08): { checklist } — 네 항목 모두. 받기 전 한 번 (bulk-jobs.js finalCheck)
router.post('/api/v1/bulk/jobs/:job/final-check', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j || !j.check) return res.status(404).json({ error: 'job not found' });
  const who = require('./auth/guard').actorOf(req);
  const r = await bulkJobs.finalCheck(j, (req.body || {}).checklist, who.by || (req.body || {}).by, { via: 'direct', actor: who.actor, org: who.org, bu: (req.body || {}).bu || undefined }).catch((e) => ({ error: e.message, status: 500 }));
  if (r.error) return res.status(r.status || 400).json({ error: r.error, code: r.code, missing: r.missing });
  res.json(bulkJobs.jobView(j));
});

router.post('/api/v1/bulk/jobs/:job/cancel', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  if (!(await bulkJobs.cancel(j))) return res.status(409).json({ error: 'job is not running', code: 'not_running', job: bulkJobs.jobView(j) });
  res.json(bulkJobs.jobView(j));
});

// 내보내기 팝업: "완료되면 메일로 알려 드릴까요?" → 메일 주소 저장 (완성된 엑셀을 첨부해 보낸다)
router.post('/api/v1/bulk/jobs/:job/notify', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  if (!bulkJobs.mailReady()) return res.status(503).json({ error: 'mail is not set up', code: 'no_mail' });
  const email = String((req.body || {}).email || '').trim();
  if (!bulkJobs.emailOk(email)) return res.status(400).json({ error: 'email address not allowed', code: 'bad_email' });
  const lang = /^[a-z]{2}$/.test((req.body || {}).lang || '') ? req.body.lang : j.lang;
  try { await bulkJobs.setNotify(j, email, lang); } catch (e) { return res.status(502).json({ error: e.message, code: 'mail_failed' }); }
  console.log(`[bulk] notify set ${j.id} (${j.status})`);
  res.json(bulkJobs.jobView(j));
});

// 끝난 작업의 결과 엑셀 경로 (재배포 뒤면 버킷에서 받아 둔다) — 없으면 null
async function resultFile(j) {
  const fp = path.join(bulkJobs.DIR, j.upload, `result-${j.id}.xlsx`);
  if (!fs.existsSync(fp)) {
    const buf = await require('./crawl-store').getBuffer(`bulk/${j.upload}/result-${j.id}.xlsx`).catch(() => null);
    if (!buf) return null;
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, buf);
  }
  return fp;
}

// 한 행의 설명 칸 (2026-11-24): 벌크 화면에서 행을 눌렀을 때 '엑셀에 들어간 설명' 미리보기
// Bulk artifacts are private to the gated endpoints, including on the root static mount.
function protectBulkFiles(req, res, next) {
  let pathname;
  try { pathname = path.posix.normalize('/' + decodeURIComponent(req.path).replace(/^\/+/, '')).toLowerCase(); }
  catch (_) { return res.sendStatus(400); }
  if (/^\/media-cache\/(bulk|archive)(\/|$)/.test(pathname)) return res.sendStatus(404);   // Archive 로컬 사본(archive.js)도 API 로만
  next();
}
router.use(protectBulkFiles);
router.use(require('./archive').router);   // Archive: 업로드 때 설명 칸 · CLIA 결과의 시점별 기록 · 원복용 엑셀 (archive.js)

//   GET /api/v1/bulk/jobs/:job/cell?row= → { row, text }   (끝난 작업 · 진행 중인 Check 작업의 끝난 행, 그 작업이 채운 행만)
const cellCache = new Map();   // job id → Map(row → text) — 결과 엑셀을 한 번만 읽는다 (최근 3개 작업)
// Review 카드의 설명 글 (2026-12-14): 행마다 이미지 앞 · 뒤 글 { rows: { 행: { h, t, html, d } } } — 엑셀 칸 그대로, 승인 전 행도 (보기만 · bulk-jobs.js reviewTexts)
router.get('/api/v1/bulk/jobs/:job/texts', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  if (!(await bulkJobs.draftsReady(j))) return res.status(503).json(require('./sg-draft').WARMING);
  res.set('Cache-Control', 'no-store');
  res.json({ channel: j.channel, rows: await bulkJobs.reviewTexts(j) });
});
// Shopee SG Review 「Edit text」 (2026-12-21): CLIA 글(Reset 용 · 초록 표시) · 그 제품 글 저장 (bulk-jobs.js sgTextOf · textSave)
router.get('/api/v1/bulk/jobs/:job/sgtext', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  if (!(await bulkJobs.draftsReady(j))) return res.status(503).json(require('./sg-draft').WARMING);
  res.set('Cache-Control', 'no-store');
  const r = await bulkJobs.sgTextOf(j, parseInt(req.query.row, 10)).catch((e) => ({ status: 503, error: 'could not read the original file now', code: 'sys', detail: e.message }));
  if (r.error) { if (r.detail) console.warn('[bulk] sgtext', j.id, r.detail); return res.status(r.status).json({ error: r.error, code: r.code }); }
  const { dr, ...pub } = r; res.json(pub);   // dr: the draft object, server use only
});
router.post('/api/v1/bulk/jobs/:job/text', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  if (!(await bulkJobs.draftsReady(j))) return res.status(503).json(require('./sg-draft').WARMING);
  const b = req.body || {}, who = require('./auth/guard').actorOf(req);
  if (Array.isArray(b.items)) {   // several products, each its own words (Write PDP info: undo of an Apply)
    const m = await bulkJobs.textsSave(j, b.items, String(who.by || '').trim(), who.org).catch((e) => ({ status: 500, error: e.message }));
    return m.error ? res.status(m.status || 400).json({ error: m.error, code: m.code }) : res.json(m);
  }
  if (typeof b.text !== 'string' || b.text.length > 40000) return res.status(400).json({ error: 'text required' });
  const r = await bulkJobs[b.done === true ? 'textDone' : 'textSave'](j, parseInt(b.row, 10), b.text, String(who.by || '').trim(), who.org).catch((e) => ({ status: 500, error: e.message }));
  if (r.error) return res.status(r.status || 400).json({ error: r.error, code: r.code });
  res.json(r);
});
// Review 「Edit SG text」 (2026-12-21): 고른 제품들의 한 섹션을 같은 글로 (bulk-jobs.js sectionSave)
router.post('/api/v1/bulk/jobs/:job/sgsection', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  if (!(await bulkJobs.draftsReady(j))) return res.status(503).json(require('./sg-draft').WARMING);
  const b = req.body || {}, who = require('./auth/guard').actorOf(req);
  if (!Array.isArray(b.rows) || typeof b.section !== 'string' || typeof b.text !== 'string' || b.text.length > 20000) return res.status(400).json({ error: 'rows, section and text required' });
  const r = await bulkJobs.sectionSave(j, b.rows, b.section, b.text, String(who.by || '').trim(), who.org, b.add === true).catch((e) => ({ status: 500, error: e.message }));
  if (r.error) return res.status(r.status || 400).json({ error: r.error, code: r.code });
  res.json(r);
});
// Write PDP info (2026-12-21): people's sections of every product (bulk-jobs.js sgSections)
router.get('/api/v1/bulk/jobs/:job/sgsections', async (req, res) => {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j) return res.status(404).json({ error: 'job not found' });
  if (!(await bulkJobs.draftsReady(j))) return res.status(503).json(require('./sg-draft').WARMING);
  res.set('Cache-Control', 'no-store');
  const r = await bulkJobs.sgSections(j).catch((e) => ({ status: 503, error: 'could not read the original file now', code: 'sys', detail: e.message }));
  if (r.error) { if (r.detail) console.warn('[bulk] sgsections', j.id, r.detail); return res.status(r.status || 400).json({ error: r.error, code: r.code }); }
  res.json(r);
});
router.get('/api/v1/bulk/jobs/:job/cell', async (req, res) => {
  const n = parseInt(req.query.row, 10), { j, row } = bulkJobs.at(await bulkJobs.getJob(req.params.job), n);   // 통합 업로드면 그 행의 작업 · 엑셀 행
  // 진행 중인 Check 작업 (2026-12-01): 끝난 행은 그 행에 들어갈 내용을 바로 (작업이 행마다 저장해 둔 것) — 예전엔 끝날 때까지 404
  if (j && j.check && (j.status === 'running' || j.status === 'queued')) {
    const it = (j.items || []).find((x) => x.row === row);
    if (!it || it.status !== 'ok') return res.status(404).json({ error: 'row not ready yet', code: 'row_not_ready' });
    const texts = await bulkJobs.loadTexts(j);
    return texts.has(row) ? res.json({ row: n, text: texts.get(row), running: true }) : res.status(404).json({ error: 'row not ready yet', code: 'row_not_ready' });
  }
  if (!j || j.status !== 'ready') return res.status(404).json({ error: 'file not ready' });
  // 일반 Bulk (Check 없음): 칸 내용도 승인 없이는 내주지 않는다 (받기와 같은 규칙 — bulk-jobs.js deliveryDenial review_required, 2026-12-10)
  if (!j.check) return res.status(409).json({ error: 'Review and approve this job before downloading', code: 'review_required' });
  const delivery = j.check ? await bulkJobs.deliver(j, row) : null;
  if (delivery?.error) return res.status(delivery.status).json(delivery);
  let cells = j.check ? null : cellCache.get(j.id);
  if (!cells) {
    const fp = delivery ? null : await resultFile(j);
    if (!delivery && !fp) return res.status(404).json({ error: 'file expired' });
    const wb = await xlsx.load(delivery ? delivery.bytes : fs.readFileSync(fp));
    const sheet = wb.sheets.find((s) => s.path === j.sheet);
    if (!sheet) return res.status(404).json({ error: 'sheet not found' });
    if (j.check) return res.json({ row: n, text: String(sheet.rows.get(row)?.get(j.descCol) || '') });
    cells = new Map(j.items.filter((x) => x.status === 'ok').map((x) => [x.row, String((sheet.rows.get(x.row) || new Map()).get(j.descCol) || '')]));
    if (!j.check) cellCache.set(j.id, cells);
    while (cellCache.size > 3) cellCache.delete(cellCache.keys().next().value);
  }
  res.json({ row, text: cells.get(row) || '' });
});

// Fix = Build (2026-12-08): 수정 요청한 제품 목록 · 빌더가 열 PDP · 저장(편집본 → 다시 준비 → Fixed). 수정용 링크는 bulk-share.js /api/v1/fix/:token
async function fixJob(req, res) {
  const j = await bulkJobs.getJob(req.params.job);
  if (!j || !j.check) { res.status(404).json({ error: 'job not found' }); return null; }
  res.set('Cache-Control', 'no-store');
  return j;
}
router.get('/api/v1/bulk/jobs/:job/fix', async (req, res) => {
  const j = await fixJob(req, res); if (!j) return;
  res.json(bulkJobs.fixView(j));
});
router.get('/api/v1/bulk/jobs/:job/fix/pdp', async (req, res) => {
  const j = await fixJob(req, res); if (!j) return;
  const r = await bulkJobs.fixPdp(j, parseInt(req.query.row, 10)).catch((e) => ({ status: 503, error: 'could not open this product now', code: 'sys', detail: e.message }));
  if (r.error) { if (r.detail) console.warn('[bulk] fix pdp', j.id, r.detail); return res.status(r.status).json({ error: r.error, code: r.code }); }
  res.json(r);
});
router.post('/api/v1/bulk/jobs/:job/fix/save', async (req, res) => {
  const j = await fixJob(req, res); if (!j) return;
  const b = req.body || {}, who = require('./auth/guard').actorOf(req);
  const r = await bulkJobs.fixSave(j, parseInt(b.row, 10), b.html, String(who.by || b.by || '').trim(), who.org).catch((e) => ({ status: 500, error: e.message }));
  if (r.error) return res.status(r.status || 400).json({ error: r.error, code: r.code });
  res.json(bulkJobs.fixView(j));
});

// 엑셀 내주기 — 작업 화면과 공유 링크(bulk-share.js)가 같이 쓴다. ?bu=HS 면 그 BU 만 (2026-12-10, bulk-jobs.js deliverBu):
//   안 끝난 BU · 체크리스트 전이면 409, 파일 이름 끝에 _HS, Activity 한 줄에 BU · 제품 수 (엑셀 내용 · 열은 전체 받기와 같은 규칙 — 기록 열 없음).
//   파일에는 그때 끝난 BU 가 모두 채워진다 — 이름 · Activity 는 고른 BU. 한 번 나간 내용은 어느 받기에서도 올린 원래 내용으로 되돌리지 않는다 (bulk-jobs.js loadSent)
async function sendFile(req, res, j, via = {}) {
  if (j && j.isGroup) {   // 통합 업로드: 파일은 마켓플레이스마다 하나 (?channel=shopee)
    if (!bulkGroup.CHANNELS.includes(req.query.channel)) return res.status(400).json({ error: 'channel required', code: 'channel_required' });
    j = j.kids[req.query.channel];
  }
  if (!j || j.status !== 'ready') return res.status(404).json({ error: 'file not ready' });
  const bu = typeof req.query.bu === 'string' ? req.query.bu.trim().toUpperCase().slice(0, 20) : '', approved = !bu && req.query.approved === '1';
  // 승인된 것만 지금 받기 (Review 의 작은 링크, 2026-12-08) — 나머지 행은 원래 내용
  const result = bu ? await bulkJobs.deliverBu(j, bu) : approved ? await bulkJobs.deliverApproved(j) : await bulkJobs.deliver(j, undefined, { out: true });
  if (result.error) return res.status(result.status).json(result);
  // 받은 사람 (2026-12-10 Activity): 매번 기록 · 작업에는 마지막으로 받은 사람 (화면 위 한 줄)
  const who = require('./auth/guard').actorOf(req);
  j.downloadedBy = { name: who.by || '', org: who.org || '', at: Date.now(), ...(bu ? { bu } : approved ? { approved: true } : {}) };
  if (!bu && !approved && !j.downloadedAt) j.downloadedAt = Date.now();   // 지난 업로드: 「Downloaded」 — 전체 받기만 (BU 하나만 받은 작업은 아직 다 받은 것이 아니다)
  bulkJobs.persistNow(j).catch(() => {});
  require('./review-log').append([{ job: j.id, action: 'download', by: who.by || '', org: who.org, actor: who.actor, via: via.via || 'direct', share: via.share, channel: j.channel,
    ...(bu ? { bu, n: result.rows } : {}), comment: approved ? 'approved' : '' }])
    .catch((e) => console.warn('[bulk] activity', e.message));
  const name = bu ? String(j.outName || 'clia-bulk.xlsx').replace(/(\.xlsx)?$/i, `_${bu}$1`) : j.outName;
  res.set('Content-Disposition', `attachment; filename="clia-bulk.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(result.bytes);
}
router.get('/api/v1/bulk/jobs/:job/file', async (req, res) => sendFile(req, res, await bulkJobs.getJob(req.params.job)));

module.exports = { _uploadTasks: uploadTasks, _restoreTask: restoreTask, _restoreGate: restoreGate, resumeUploads, _running: running, router, sendFile, _logBuild: logBuild, analyze, detect, matchRow, skuKeys, addLgUrls, wrongCountry, wrongMarket, marketSignals, HEAD };
