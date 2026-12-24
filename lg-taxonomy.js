/**
 * lg-taxonomy.js — 크롤이 가져온 LG.com 분류(제품 계층)로 제품군 · 세부를 정한다 (2026-12-24 장혁: Review 왼쪽 목록을 계층에 맞게)
 *   원본은 제품마다 product.json 의 category (crawler-py/product_info.py), 예: ['HS', 'Appliance', 'Washer & Dryer', 'Front Loading Washing Machine']
 *   of(url, dv, grp) → { dv, tax: [제품군, 세부 | ''] } · 분류를 알 수 없으면 null (화면은 예전 제품군으로)
 *     1) 그 제품의 분류. 본부도 이것으로 — 모델명이 TV 로 시작하는 세탁기(TV2521DV7B)가 주소 규칙으로는 MS · TV 였다
 *     2) 분류가 없는 예전 크롤: 같은 나라 · 같은 LG.com 메뉴 경로의 제품이 모두 같은 분류일 때만. 엇갈리면 세부는 비운다 (추측하지 않는다)
 *     3) 그 경로에 아는 제품이 없으면: 같은 나라 · 같은 예전 제품군이 모두 한 제품군일 때 그 제품군만
 *   본부는 넷 그대로 (2026-12-09 장혁: MS · IT · HS · ES — 승인자와 받기의 단위) — LG.com 의 'MS > IT' 는 IT
 */
const fs = require('fs');
const path = require('path');

const TTL = 60 * 1000;
const files = new Map();   // slug → { m, url, category } — 파일이 바뀐 제품만 다시 읽는다
let made = null;

const keyOf = (url) => { try { const u = new URL(url); return u.pathname.toLowerCase().replace(/\.html?$/, '').replace(/\/+$/, ''); } catch (_) { return ''; } };
const siteOf = (key) => key.split('/')[1] || '';
const menuOf = (key) => key.split('/').slice(0, -1).join('/');   // 모델을 뺀 메뉴 경로

function parse(category) {
  const c = (Array.isArray(category) ? category : []).map((x) => String(x || '').trim()).filter(Boolean);
  if (c.length < 3 || !['MS', 'HS', 'ES'].includes(c[0])) return null;   // 본부로 시작하지 않는 분류(미국 사이트 등)는 쓰지 않는다
  const [bu, l2, l3, l4] = c, dv = bu === 'MS' && l2 === 'IT' ? 'IT' : bu;
  // 세부가 제품군과 같은 말이면(Air Care > Dehumidifier > Dehumidifier) 한 단계 위를 제품군으로
  return { dv, tax: l4 && l4 === l3 ? [l2, l3] : [l3, l4 || ''] };
}

function scan(dir) {
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('_')).map((d) => d.name); } catch (_) {}
  const byUrl = new Map();
  for (const slug of names) {
    const f = path.join(dir, slug, 'product.json');
    let m; try { m = fs.statSync(f).mtimeMs; } catch (_) { files.delete(f); continue; }
    let x = files.get(f);
    if (!x || x.m !== m) {
      let p = null; try { p = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}
      x = { m, key: keyOf(p && p.url), own: parse(p && p.category) };
      files.set(f, x);
    }
    if (x.key && x.own) byUrl.set(x.key, x.own);
  }
  const byMenu = new Map(), byGrp = new Map(), catalog = require('./bulk-catalog');
  const add = (map, k, own) => { if (!map.has(k)) map.set(k, { l3: new Set(), l4: new Set() }); const s = map.get(k); s.l3.add(`${own.dv}\n${own.tax[0]}`); if (own.tax[1]) s.l4.add(own.tax[1]); };
  for (const [key, own] of byUrl) {
    add(byMenu, menuOf(key), own);
    const c = catalog.classifyUrl('https://www.lg.com' + key);
    if (c && c.dv === own.dv) add(byGrp, `${siteOf(key)}:${c.dv}:${c.grp}`, own);
  }
  return { at: Date.now(), dir, byUrl, byMenu, byGrp };
}

function of(url, dv, grp, dir = require('./crawler-routes').OUT_DIR) {
  const key = keyOf(url); if (!key) return null;
  if (!made || made.dir !== dir || Date.now() - made.at > TTL) made = scan(dir);
  const own = made.byUrl.get(key); if (own) return own;
  const one = (s, withType) => { if (!s || s.l3.size !== 1) return null; const [d, name] = [...s.l3][0].split('\n'); return d === dv ? { dv, tax: [name, withType && s.l4.size === 1 ? [...s.l4][0] : ''] } : null; };
  return one(made.byMenu.get(menuOf(key)), true) || (grp && grp !== 'Other' ? one(made.byGrp.get(`${siteOf(key)}:${dv}:${grp}`), false) : null);
}
const reset = () => { made = null; files.clear(); };

module.exports = { of, parse, reset };
