/* pdp-missing.js — LG.com 에는 있는데 PDP 에 빠진 것 (2026-12-24, 벌크 검토 「Mark it」)
   왜: 자동 체크가 못 잡은 누락을 사람이 LG.com 캡처에서 찾아도 CLIA 에는 할 수 있는 것이 없었다 — [수정 요청]은 PDP 위에만 표시할 수 있어 PDP 에 없는 것은 찍을 자리가 없었다.
   하는 일: 캡처에서 고른 네모 → 그 자리의 글 · 그림 (캡처할 때 화면에서 따로 적어 둔 기록이라 크롤이 놓친 글도 있다) → PDP 의 들어갈 자리 → 넣을 섹션 HTML.
   화면(검토 · 빌더 Fix)과 서버(bulk-missing.js)가 같은 것을 쓴다: 미리보기와 실제로 들어가는 것이 같게.
   좌표는 캡처 그림의 px (캡처 전체 기준). PDP 의 섹션 = .lg-container 바로 아래 <section> (TH 202개 제품 전부 이 모양). */
(function (root) {
  const norm = (s) => String(s || '').normalize('NFC').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\\"|""/g, '"').replace(/\s+/g, ' ').trim();
  const flat = (s) => norm(s).replace(/\s+/g, '').toLowerCase();
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const unesc = (s) => String(s || '').replace(/&nbsp;|&#160;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;/gi, "'").replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(+n); } catch (e) { return ''; } }).replace(/&amp;/g, '&');
  // 그림 파일 이름 (사본 주소 …?url=<원래 주소> 는 원래 주소로)
  function fileKey(u) {
    let s = unesc(u); const m = /[?&]url=([^&]+)/.exec(s); if (m) { try { s = decodeURIComponent(m[1]); } catch (_) {} }
    s = s.split(/[?#]/)[0].replace(/\/jcr:content\/.*$/, '').split('/').pop();
    try { s = decodeURIComponent(s); } catch (_) {}
    return s.toLowerCase();
  }
  // 같은 그림의 PC · 모바일 판은 이름 끝만 다르다 (…-d.jpg · …-m.jpg)
  const stem = (u) => fileKey(u).replace(/\.[a-z0-9]+$/, '').replace(/[-_](m|mo|mob|mobile|d|pc|desktop)$/, '');
  const isMob = (u) => /\/mobile\/|mobile|[-_](m|mo|mob)\.[a-z0-9]+$/i.test(String(u).split(/[?#]/)[0]);
  const isPic = (u) => /\.(jpe?g|png|webp|gif|avif)(?:$|[?#/])/i.test(u);
  const abs = (u) => { const s = String(u || '').trim(); return /^\/(?!\/)/.test(s) ? 'https://www.lg.com' + s : s.replace(/^\/\//, 'https://'); };
  const lgPic = (u) => /^https:\/\/([a-z0-9-]+\.)*lg\.com\/[^\s"'<>]+$/i.test(u) && isPic(u);

  // ── PDP HTML 의 섹션 ──
  const linesOf = (h) => unesc(String(h).replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/(p|div|h[1-6]|li|td|th|tr)>/gi, '\n').replace(/<[^>]+>/g, '')).split('\n').map(norm).filter(Boolean);
  /** → [{ s, e(끝), html, n, skip(검토에는 안 보이는 것), add(사람이 넣은 것의 id), y(사람이 넣은 것의 캡처 자리), pics, lines }] */
  function blocks(html) {
    const h = String(html || ''), out = [], re = /<(\/?)section\b[^>]*>/gi; let d = 0, at = 0, tag = '', m;
    while ((m = re.exec(h))) {
      if (m[1]) { if (d && --d === 0) out.push({ s: at, e: re.lastIndex, tag }); } else if (d++ === 0) { at = m.index; tag = m[0]; }
    }
    return out.map((b, n) => {
      const x = h.slice(b.s, b.e), add = /\sdata-clia-add="([\w-]{1,40})"/.exec(b.tag), y = /\sdata-clia-y="(-?\d+)"/.exec(b.tag);
      return { s: b.s, e: b.e, html: x, n, skip: /class="[^"]*\blg-(listing|gallery)\b|data-pdp-gallery/.test(b.tag), add: add ? add[1] : '', y: y ? +y[1] : null,
        pics: [...x.matchAll(/<img\b[^>]*?\ssrc="([^"]+)"/gi)].map((k) => fileKey(k[1])).filter(Boolean), lines: linesOf(x) };
    });
  }
  /** 섹션을 다시 찾을 표시: 그림 파일 이름 · 글 앞부분 · 그런 것 가운데 몇 번째 */
  const sigOf = (b) => ({ p: (b.pics[0] || '').slice(0, 200), t: (b.lines[0] || '').slice(0, 80), n: b.n });
  function findSig(bs, g) {
    if (!g) return -1;
    let best = -1, far = Infinity;
    bs.forEach((b, k) => { if (b.add || (b.pics[0] || '').slice(0, 200) !== String(g.p || '').slice(0, 200) || (b.lines[0] || '').slice(0, 80) !== (g.t || '')) return; const f = Math.abs(b.n - (g.n || 0)); if (f < far) { far = f; best = k; } });
    return best;
  }

  // ── 캡처 때 적은 기록 (fullshot.py boxes.json) → 화면이 쓸 것만, 캡처 px ──
  const UI = /^(pause|play|previous|next|close|\d{1,2}|\d+\s*\/\s*\d+|ก่อนหน้า|ถัดไป|หน้าถัดไป|หน้าก่อนหน้า|พิมพ์|ดาวน์โหลด|วิดีโอหยุดชั่วคราว|วิดีโอกำลังเล่น|เล่นวิดีโอ|หยุดชั่วคราว)$/i;
  function lgView(boxes, w, top) {
    if (!boxes || !boxes.scale) return { comps: [], pics: [], far: [], top: 0 };
    const k = boxes.scale, W = w || 960, on = (b) => b.w * k > 40 && b.h * k > 8 && b.x * k < W - 8 && (b.x + b.w) * k > 8;
    const box = (b) => { const x = Math.max(0, b.x * k), r = Math.min(W, (b.x + b.w) * k); return { x: Math.round(x), y: Math.round(b.y * k), w: Math.round(r - x), h: Math.round(b.h * k) }; };
    const line = (c) => {
      const hid = new Set((c.hidden || []).map(flat)), seen = new Set(), lines = [];
      for (const l0 of String(c.text || '').split('\n')) { const l = norm(l0), f = flat(l); if (l.length < 2 || UI.test(l) || hid.has(f) || seen.has(f)) continue; seen.add(f); lines.push(l); }
      return { ...box(c), head: norm(c.head), lines, pics: [...new Set((c.imgs || []).map(fileKey))] };
    };
    const comps = (boxes.comps || []).filter((c) => c.vis && on(c)).map(line);
    const far = (boxes.comps || []).filter((c) => c.h * k > 8 && c.w * k > 40 && c.x * k >= W - 8).map((c) => ({ ...line(c), x: Math.round(c.x * k), w: Math.round(c.w * k) }));   // 넘겨야 보이는 슬라이드 — 자리를 찾을 때만
    // 한 그림에 주소가 여럿 (모바일 · PC · 사본) — PC 원본을 쓴다
    const best = (s) => { const us = String(s || '').split(/[\s,|]+(?=https?:|\/)/).map(abs).filter(lgPic); return us.find((u) => /desktop|[-_]pc|[-_]d\b/i.test(u) && !/mobile|thumbnail/i.test(u)) || us.find((u) => !isMob(u)) || us[0] || ''; };
    // 글이 그림 위에 얹힌 섹션 (2026-12-24 장혁님: 넣은 것이 기존 PDP 와 모양이 달랐다): PC 그림은 글 자리가 비어 있다 → PDP 를 만들 때처럼 모바일 그림
    const mob = new Map(); for (const i of boxes.items || []) for (const u of String(i.srcs || '').split(/[\s,|]+(?=https?:|\/)/).map(abs)) if (lgPic(u) && isMob(u) && !mob.has(stem(u))) mob.set(stem(u), u);
    const laid = (b) => comps.some((c) => c.lines.length && c.y <= b.y + 2 && c.y + c.h >= b.y + b.h - 2 && c.x <= b.x + 2 && c.x + c.w >= b.x + b.w - 2 && c.h - b.h < 16 * c.lines.length);
    const pics = [], got = new Set();
    for (const i of boxes.items || []) {
      if (!i.vis || !on(i) || i.w * k < 60 || i.h * k < 40) continue;
      const b = box(i), pc = best(i.srcs), src = (pc && laid(b) && mob.get(stem(pc))) || pc, id = src + b.x + ',' + b.y; if (!src || got.has(id)) continue; got.add(id); pics.push({ ...b, src });
    }
    return { comps, pics, far, top: top || 0 };
  }
  // 다른 섹션을 통째로 감싼 상자는 빼고 (가장 안쪽만) — 같은 글이 두 번 나오지 않게
  const leaves = (cs) => cs.filter((a) => !cs.some((b) => b !== a && b.lines.length && b.y >= a.y - 2 && b.y + b.h <= a.y + a.h + 2 && b.x >= a.x - 2 && b.x + b.w <= a.x + a.w + 2 && b.w * b.h < a.w * a.h * 0.98));
  const over = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  /** 네모 r(캡처 px) → { text, head, pic: { src(lg.com 원본, 없으면 ''), x, y, w, h(그 그림의 자리) } } */
  function pick(view, r) {
    const cs = leaves(view.comps.filter((c) => c.lines.length)).filter((c) => { const o = over(c, r); return o > 0.5 * c.w * c.h || o > 0.6 * r.w * r.h; }).sort((a, b) => a.y - b.y || a.x - b.x);
    // 큰 상자 안의 상자들만 걸린 경우 그 상자의 제목은 빠진다 → 네모가 거의 덮은 바깥 상자의 줄에서 순서를 가져온다
    const outer = view.comps.filter((c) => c.lines.length && over(c, r) > 0.85 * c.w * c.h).sort((a, b) => b.w * b.h - a.w * a.h)[0];
    const lines = [], seen = new Set();
    for (const c of outer && (!cs.length || outer.lines.length >= cs.reduce((n, x) => n + x.lines.length, 0)) ? [outer, ...cs] : cs) for (const l of c.lines) { const f = flat(l); if (!seen.has(f)) { seen.add(f); lines.push(l); } }
    const heads = new Set(view.comps.map((c) => flat(c.head)).filter(Boolean)), head = lines.find((l) => heads.has(flat(l))) || '';
    const ps = view.pics.map((p) => ({ p, in: over(p, r) / (p.w * p.h), of: over(p, r) })).filter((x) => x.in > 0.6).sort((a, b) => b.of - a.of);
    const one = ps[0] && !(ps[1] && ps[1].of > 0.5 * ps[0].of && ps[1].p.src !== ps[0].p.src) ? ps[0].p : null;   // 비슷한 크기의 그림이 둘 이상이면 고른 자리 그대로 자른다
    return { text: lines.slice(0, 40).join('\n'), head, pic: one ? { ...one } : { src: '', x: r.x, y: r.y, w: r.w, h: r.h } };
  }
  /** 누른 자리의 섹션 (끌지 않고 그냥 눌렀을 때) — 그 점을 덮는 상자 가운데 폭이 넓은 가장 작은 것 */
  function sectionAt(view, x, y, W) {
    const hit = view.comps.filter((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h && c.h >= 40 && (c.lines.length || c.pics.length)).sort((a, b) => a.w * a.h - b.w * b.h);
    const c = hit.find((k) => k.w >= 0.18 * (W || 960)); return c ? { x: c.x, y: c.y, w: c.w, h: c.h } : null;
  }

  // ── 들어갈 자리 ──
  // 한 줄에 나란히 있는 칸은 왼쪽부터 — 자리 = y + x 의 1/100 (넘겨야 보이는 슬라이드도 그 줄의 뒤로)
  const posOf = (b) => b.y + (b.x || 0) * 0.01;
  /** 섹션마다 LG.com 에서의 자리 (못 찾으면 null). 같은 글 · 그림이 위쪽 요약에도 나와서 가장 위의 것을 고르면 틀린다
   *  → 후보를 모두 모아, 위에서 아래로 차례가 맞는 것 가운데 가장 잘 맞는 줄기를 고른다 */
  function places(bs, view) {
    const M = new Map(), put = (k, y, w) => { if (!k) return; if (!M.has(k)) M.set(k, new Map()); const m = M.get(k); m.set(y, Math.max(w, m.get(y) || 0)); };
    const all = [...view.comps, ...(view.far || [])], top = view.top || 0;
    for (const c of leaves(all)) { const y = posOf(c); if (c.y < top) continue; for (const p of c.pics) put('p' + p, y, 3); put('t' + flat(c.head), y, 3); for (const l of c.lines) if (l.length > 6) put('t' + flat(l), y, 2); }
    for (const c of all) if (c.y >= top) put('t' + flat(c.head), posOf(c), 1);
    for (const p of view.pics) if (p.y >= top) put('p' + fileKey(p.src), posOf(p), 2);
    const cand = [];
    bs.forEach((b, k) => {
      if (b.skip) return; if (b.y != null) { cand.push({ k, y: b.y, w: 4 }); return; }
      const m = new Map(), add = (key) => { for (const [y, w] of M.get(key) || []) m.set(y, (m.get(y) || 0) + w); };
      new Set(b.pics).forEach((p) => add('p' + p)); new Set(b.lines.slice(0, 8).map(flat)).forEach((l) => add('t' + l));
      for (const [y, w] of m) cand.push({ k, y, w });
    });
    cand.sort((p, q) => p.k - q.k || q.y - p.y);
    const W = cand.map((c) => c.w), P = cand.map(() => -1); let e = -1;
    cand.forEach((c, i) => { for (let j = 0; j < i; j++) if (cand[j].k < c.k && cand[j].y <= c.y && W[j] + c.w > W[i]) { W[i] = W[j] + c.w; P[i] = j; } if (e < 0 || W[i] > W[e]) e = i; });
    const ys = bs.map(() => null); for (; e >= 0; e = P[e]) ys[cand[e].k] = cand[e].y;
    return ys;
  }
  /** 캡처의 자리 y (posOf) 에 있는 것이 들어갈 곳: 몇 번째 섹션 뒤 (-1 = 맨 앞) */
  function afterOf(bs, view, y) {
    const ys = places(bs, view), show = bs.map((b, k) => k).filter((k) => !bs[k].skip);
    if (!show.length) return bs.length - 1;
    let best = show[0] - 1;
    for (const k of show) if (ys[k] != null) { if (ys[k] < y) best = k; else break; }
    // 자리를 모르는 섹션(딸린 그림 등)은 앞 섹션에 붙어 있는 것으로 본다
    while (best >= show[0] && show.includes(best + 1) && ys[best + 1] == null) best++;
    return best;
  }

  // ── 넣을 섹션 ── crawler-py/content_gen/render_html.py centered_stack 과 같은 모양
  const BODY = "'LGEIText','LG EI Text', 'LINESeedSansTH',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif", HEAD = "'LGEIHeadline','LG EI Headline','LGEIText', 'LINESeedSansTH',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif";
  const pStyle = `font-family: ${BODY}; font-weight: 400; font-size: 24px; line-height: 36px; color: #2D2D2D;`;
  /** 이 PDP 의 다른 섹션과 같은 모양으로: eb = 첫 줄은 작은 윗줄(제목은 둘째 줄), media = 같은 그림을 이미 쓰는 섹션의 그림 부분 (여백을 잘라 낸 모양까지 같게) */
  function likeOthers(bs, x) {
    const own = bs.filter((b) => !b.add && !b.skip), eye = own.filter((b) => /class="eyebrow"/.test(b.html)).length, plain = own.filter((b) => b.lines.length > 1 && b.lines.length < 8 && /<h2\b/.test(b.html) && !/class="eyebrow"/.test(b.html)).length;
    const ls = String(x.text || '').split(/\r?\n/).map(norm).filter(Boolean), eb = ls.length > 2 && eye > plain && ls[0].length <= 80 && ls[1].length <= 160;
    const k = x.img && stem(x.img), t = k && lgPic(x.img) ? own.find((b) => b.pics.length === 1 && stem(b.pics[0]) === k) : null;
    const m = t && /^<section\b[^>]*>\s*((?:<div style="position: relative;[^>]*>\s*<img\b[^>]*>\s*<\/div>)|(?:<img\b[^>]*>))\s*<div style="text-align/i.exec(t.html);
    return { eb, media: m ? m[1] : '' };
  }
  /** x: { id, y, img(주소), text(줄마다), head, eb, media(likeOthers) } */
  function blockHtml(x) {
    const ls = String(x.text || '').split(/\r?\n/).map(norm).filter(Boolean);
    let h = x.head ? ls.findIndex((l) => flat(l) === flat(x.head)) : -1; if (h < 0) h = ls.length > 1 || (ls[0] || '').length <= 80 ? 0 : -1; if (h > 1) h = 0; if (x.eb && h === 0) h = 1;   // 제목은 첫 줄 또는 (작은 윗줄 다음) 둘째 줄
    const txt = ls.map((l, k) => (k === h ? `<h2 style="font-family: ${HEAD}; font-weight: 600; font-size: 36px; line-height: 52px; margin: 0 0 8px 0; color: #111111">${esc(l)}</h2>`
      : `<p${k < h ? ' class="eyebrow"' : ''} style="${pStyle} margin: ${k < h ? '0 0 4px 0' : '10px 0'};">${esc(l)}</p>`)).join('\n');
    return `<section class="lg-section" data-pdp-section="clia:${esc(x.id)}" data-clia-add="${esc(x.id)}" data-clia-y="${Math.round(x.y) || 0}" style="background: #FFFFFF; border: 1px solid #F0ECE4; border-radius: 20px; overflow: hidden; margin-bottom: 16px; padding: 24px 20px">`
      + `${x.img && x.media ? '\n' + x.media : x.img ? `\n<img alt="" src="${esc(x.img)}" style="max-width: 100%; height: auto; display: block; margin: 0 auto 0px auto; border-radius: 8px"/>` : ''}${txt ? `\n<div style="text-align: center; padding: ${x.img ? '20px 6% 4px' : '8px 6% 4px'};">${txt}</div>` : ''}\n</section>`;
  }
  function put(h, bs, x, block) {
    const f = (bs.find((b) => !b.skip) || bs[0]).n;   // 맨 앞 = 첫 섹션 바로 앞 (제품 소개 글 · 갤러리 뒤, 카드들과 같은 묶음 안)
    let k = x.after && x.after.first ? f - 1 : findSig(bs, x.after);
    if (k < 0 && !(x.after && x.after.first)) { if (x.strict) return null; k = x.view ? afterOf(bs, x.view, x.y) : bs.length - 1; }
    k = Math.max(k, f - 1);
    while (bs[k + 1] && bs[k + 1].add && bs[k + 1].y < x.y) k++;   // 같은 자리에 먼저 넣은 것과는 LG.com 순서대로
    const at = k < f ? bs[f].s : bs[k].e;
    return h.slice(0, at) + (k < f ? block + '\n' : '\n' + block) + h.slice(at);
  }
  /** x: { id, y, img, text, head, after(sigOf — 그 섹션 뒤 · { first: true } 맨 앞), view } → 새 HTML (넣을 자리가 없으면 null) */
  function insert(html, x) {
    const h = String(html || ''), bs = blocks(h); if (!bs.length) return null;
    return put(h, bs, x, blockHtml({ ...x, ...likeOthers(bs, x) }));
  }
  /** 넣은 것을 다른 자리로 (after: insert 와 같다) → 새 HTML. 그것이 없거나 자리를 못 찾으면 null */
  function move(html, id, after) {
    const b = blocks(html).find((x) => x.add === id); if (!b || !after) return null;
    const h = remove(html, id), bs = blocks(h); return bs.length ? put(h, bs, { after, y: b.y, strict: true }, b.html) : null;
  }
  /** 이 HTML 에 이미 있는 것인가 — 글의 모든 줄과 그림이 (다른 마켓플레이스에는 이미 들어 있을 때 두 번 넣지 않게) */
  function has(html, x) {
    const bs = blocks(html), all = bs.map((b) => b.lines.map(flat).join('')).join('\n'), ls = String(x.text || '').split(/\r?\n/).map(flat).filter(Boolean);
    return (ls.length > 0 || !!x.img) && ls.every((l) => all.includes(l)) && (!x.img || bs.some((b) => b.pics.some((p) => stem(p) === stem(x.img))));
  }
  /** 넣은 것 빼기 — 넣기 전과 글자까지 같은 HTML 이 된다 */
  function remove(html, id) {
    const h = String(html || ''), b = blocks(h).find((x) => x.add === id); if (!b) return h;
    if (h[b.s - 1] === '\n') return h.slice(0, b.s - 1) + h.slice(b.e);
    return h.slice(0, b.s) + h.slice(h[b.e] === '\n' ? b.e + 1 : b.e);
  }

  const api = { norm, fileKey, lgPic, blocks, sigOf, findSig, lgView, pick, sectionAt, places, posOf, afterOf, likeOthers, blockHtml, insert, move, has, remove };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.CliaMissing = api;
})(typeof window !== 'undefined' ? window : globalThis);
