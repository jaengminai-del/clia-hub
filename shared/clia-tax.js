/* clia-tax.js — CLIA 의 제품 분류 = LG.com 의 제품 계층 (2026-12-24 장혁: "클리아의 제품 분류는 lg.com에서 가져온 제품 hierarchy로")
   본부 > 분야 > 제품군 > 세부, 예: MS > IT > Monitor > Smart Monitor. 서버(lg-taxonomy.js) · 벌크 Review 왼쪽 목록 · 허브 제품 목록이 같은 것을 쓴다.
   엑셀(받기 · BU 승인)은 이것과 따로 — MS · IT · HS · ES 단위 그대로 (bulk-jobs.js dv).
     fallback(dv, grp)     LG.com 분류를 모르는 제품의 자리 (예전 제품군 → LG.com 이름)
     leafId(path)          제품이 놓이는 줄의 열쇠. 세부가 없으면 끝이 '.-' (hs.appliance.washer-dryer.-)
     tree(rows, pathOf)  → 줄 [{ id, name, depth, rows, kids, ids }] — ids = 그 아래 leafId 모두, name '' = 세부 없음
     all · some(node, sel) · pick(ids, want) 주소의 열쇠(위쪽 줄 포함) → leafId · tops(tree, sel) 고른 것을 가장 위쪽 줄로 */
(function (root) {
  // 줄 순서 (예전 필터와 같은 순서) — 여기 없는 이름은 그 뒤에 이름순
  const ORDER = ['MS', 'HS', 'ES', 'TV/Audio/Video', 'IT', 'TV', 'Audio', 'Monitor', 'Laptop', 'Projector', 'Appliance', 'Refrigerator', 'Washer & Dryer', 'Vacuum Cleaner', 'Dishwasher', 'Cooking Appliance', 'Styler', 'Residential Air Conditioner', 'Air Care', 'Air Purifier', 'Dehumidifier'];
  const TOP = { MS: ['MS', 'TV/Audio/Video'], IT: ['MS', 'IT'], HS: ['HS', 'Appliance'], ES: ['ES', 'Air Care'] };
  const NAME = { Fridge: ['Refrigerator'], Washer: ['Washer & Dryer'], Dryer: ['Washer & Dryer', 'Dryer'], Vacuum: ['Vacuum Cleaner'], Cooking: ['Cooking Appliance'], Purifier: ['Air Purifier'] };
  const fallback = (dv, grp) => (!TOP[dv] ? [dv || 'Other'] : grp === 'AC' ? ['ES', 'Residential Air Conditioner'] : [...TOP[dv], ...(NAME[grp] || [grp || 'Other'])]);
  const key = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || '-';
  const idOf = (path) => path.map(key).join('.');
  const leafId = (path) => (path.length > 3 ? idOf(path) : idOf(path) + '.-');
  const at = (n) => { const i = ORDER.indexOf(n.name); return i < 0 ? 99 : i; };
  function tree(rows, pathOf) {
    const make = (id, name, depth) => ({ id, name, depth, rows: [], kids: new Map() });
    const top = make('', '', 0);
    for (const r of rows) {
      const path = pathOf(r); let n = top;
      path.forEach((name, i) => { const id = idOf(path.slice(0, i + 1)); if (!n.kids.has(id)) n.kids.set(id, make(id, name, i + 1)); n = n.kids.get(id); n.rows.push(r); });
      const leaf = leafId(path); if (leaf !== n.id) { if (!n.kids.has(leaf)) n.kids.set(leaf, make(leaf, '', path.length + 1)); n = n.kids.get(leaf); n.rows.push(r); }
    }
    const done = (n) => {
      const kids = [...n.kids.values()].map(done).sort((a, b) => !a.name - !b.name || at(a) - at(b) || a.name.localeCompare(b.name));   // 세부는 이름순 · 세부 없음은 맨 아래
      n.ids = kids.length ? kids.flatMap((k) => k.ids) : [n.id];
      n.kids = kids.length === 1 && !kids[0].name ? [] : kids;   // 세부 없음뿐이면 아래 줄을 만들지 않는다
      return n;
    };
    return done(top).kids;
  }
  const all = (n, sel) => n.ids.every((x) => sel.has(x)), some = (n, sel) => n.ids.some((x) => sel.has(x));
  const walk = (nodes, f) => { for (const n of nodes) { f(n); walk(n.kids, f); } };
  const find = (nodes, id) => { let hit = null; walk(nodes, (n) => { if (n.id === id) hit = n; }); return hit; };
  const under = (leaf, id) => leaf === id || leaf.startsWith(id + '.');
  const tops = (nodes, sel) => nodes.flatMap((n) => (all(n, sel) ? [n] : some(n, sel) ? tops(n.kids, sel) : []));
  const api = { fallback, leafId, tree, all, some, find, under, tops };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CliaTax = api;
})(typeof window !== 'undefined' ? window : globalThis);
