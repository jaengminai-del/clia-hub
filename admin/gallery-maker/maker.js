/* maker.js — 갤러리 만들기 화면 (2026-12-24). 주소 → 크롤 → compose → 그리기 → 고치기 → zip */
(function () {
  const TX = {
    en: { h: 'Gallery maker', url: 'LG.com product page', region: 'Region', country: 'Country', type: 'Product', go: 'Make gallery', dl: 'Download {n} images', auto: 'auto',
      R: { sea: 'Southeast Asia', eu: 'Europe', la: 'Latin America', na: 'North America', me: 'Middle East, Africa', as: 'Asia, Pacific' }, K: { tv: 'TV', washer: 'Washer', aircon: 'Air conditioner', fridge: 'Refrigerator' },
      crawl: 'Getting photos and text from LG.com. This can take a few minutes for a new product.', draw: 'Making images…', bad: 'Enter an LG.com product page, for example https://www.lg.com/my/…', fail: 'Could not get this product from LG.com. Try again in a few minutes.', nopic: 'No product photos were found on this page.', auth: 'Admins only. Sign in as an admin.',
      made: '{n} of {m} images are ready', q: 'What customers ask', of: '{n} of {m}', by: 'answered by {n}', no: 'not answered', chk: 'Check before use', exact: 'Image order: our proposal for this market and product.', near: 'Image order: our proposal for another market ({x}). No customer questions collected for this market yet.', none: 'Image order: as on the LG.com page. No proposal for this product yet.', mism: 'The page is for {x}. The market you chose is different.',
      empty: 'No matching photo', note: 'Source text has a footnote. Check the condition.', low: 'Small photo, may look soft', over: 'Text is too long and was cut', emptyN: 'No photo: {n}', noteN: 'Footnotes on LG.com: {n}', lowN: 'Small photos: {n}', clear: 'Nothing to check',
      title: 'Heading', body: 'Text', photo: 'Photo', full: 'Fill the frame (sides are cropped)', F: { sum: 'Benefits at a glance', promo: 'Promotion' }, addPromo: 'Add promotion image', promoHint: 'Enter the name, period and prices. Nothing is filled in automatically.', rows: 'Benefit list', model: 'Model name', bar: 'Notice on top (optional)', kv: 'Promotion picture', kvOut: 'Remove picture', kvHint: 'Without a picture the promotion name is shown in its place. The file stays in this browser.', name: 'Promotion name', date: 'Period', v: 'Price or voucher {n}', vt: 'Label', vv: 'Value', up: 'Move earlier', down: 'Move later', out: 'Leave out', back: 'Put back', reset: 'Start over', n: 'Image {n}', outd: 'Left out', skipped: 'Not included in the download' },
    ko: { h: '갤러리 만들기', url: 'LG.com 제품 주소', region: '지역', country: '국가', type: '제품군', go: '갤러리 만들기', dl: '{n}장 내려받기', auto: '자동',
      R: { sea: '동남아', eu: '유럽', la: '중남미', na: '북미', me: '중동·아프리카', as: '아시아·태평양' }, K: { tv: 'TV', washer: '세탁기', aircon: '에어컨', fridge: '냉장고' },
      crawl: 'LG.com에서 사진과 글을 가져오는 중. 처음 넣은 제품은 몇 분 걸릴 수 있음', draw: '이미지를 만드는 중…', bad: 'LG.com 제품 주소를 넣어 주세요. 예: https://www.lg.com/my/…', fail: 'LG.com에서 이 제품을 가져오지 못했습니다. 몇 분 뒤 다시 해 주세요.', nopic: '이 페이지에서 제품 사진을 찾지 못했습니다.', auth: '관리자만 쓸 수 있습니다. 관리자로 로그인해 주세요.',
      made: '{m}장 중 {n}장 완성', q: '고객이 묻는 것', of: '{m}건 중 {n}건', by: '{n}번이 답함', no: '답하는 사진 없음', chk: '쓰기 전에 확인할 것', exact: '순서: 이 나라, 이 제품의 제안을 따름', near: '순서: 다른 나라({x}) 제안을 따름. 이 나라의 고객 질문 자료는 아직 없음', none: '순서: LG.com 페이지에 나온 차례. 이 제품의 제안은 아직 없음', mism: '주소는 {x} 페이지임. 고른 국가와 다름',
      empty: '맞는 사진 없음', note: '원문에 주석 있음. 조건 확인', low: '사진이 작아 흐릴 수 있음', over: '글이 길어 뒷부분이 잘림', emptyN: '사진 없음: {n}번', noteN: 'LG.com 원문에 주석 있음: {n}번', lowN: '사진이 작음: {n}번', clear: '확인할 것 없음',
      title: '제목', body: '설명', photo: '사진', full: '상자에 꽉 채우기 (옆이 잘림)', F: { sum: '장점 모아보기', promo: '행사 알림' }, addPromo: '행사 이미지 넣기', promoHint: '행사 이름, 기간, 가격은 직접 입력. 자동으로 채우지 않음', rows: '장점 목록', model: '모델명', bar: '맨 위 안내 (선택)', kv: '행사 그림', kvOut: '그림 빼기', kvHint: '그림이 없으면 그 자리에 행사 이름이 들어감. 파일은 이 브라우저에만 남음', name: '행사 이름', date: '기간', v: '가격·할인 {n}', vt: '이름', vv: '값', up: '앞으로', down: '뒤로', out: '빼기', back: '다시 넣기', reset: '처음 상태로', n: '{n}번', outd: '뺀 이미지', skipped: '내려받기에 들어가지 않음' },
  };
  const qs = new URLSearchParams(location.search), L = TX[qs.get('lang')] ? qs.get('lang') : 'en', T = TX[L], G = window.GmCompose, D = window.GmDraw;
  const $ = (id) => document.getElementById(id), esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fill = (s, o) => String(s).replace(/\{(\w+)\}/g, (m, k) => o[k] ?? m), cName = (c) => { const k = { uk: 'gb' }[c] || c; try { return new Intl.DisplayNames([L], { type: 'region' }).of(k.toUpperCase()); } catch (_) { return k.toUpperCase(); } };
  window.CliaAdmin.mount({ sec: 'gallery', lang: L });
  document.title = 'CLIA · ' + T.h; for (const [id, k] of [['h', 'h'], ['lU', 'url'], ['lR', 'region'], ['lC', 'country'], ['lT', 'type'], ['go', 'go']]) $(id).textContent = T[k];
  const opts = (el, list) => { const v = el.value; el.innerHTML = `<option value="">${esc(T.auto)}</option>` + list.map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join(''); el.value = list.some(([k]) => k === v) ? v : ''; };
  const countries = () => opts($('country'), Object.entries(G.REGION).filter(([k]) => !$('region').value || k === $('region').value).flatMap(([, s]) => s.split(' ')).map((c) => [c, cName(c)]).sort((a, b) => a[1].localeCompare(b[1], L)));
  opts($('region'), Object.entries(T.R)); opts($('type'), Object.entries(T.K)); countries(); $('region').onchange = countries;

  let S = null, sel = 0, seq = 0;   // S = { url, model, rtl, slides, sources, plan }
  const say = (t, bad) => { $('msg').hidden = !t; $('msg').textContent = t || ''; $('msg').classList.toggle('bad', !!bad); };
  async function api(p, o) { const r = await fetch(p, { headers: { Accept: 'application/json', ...(o && o.body ? { 'Content-Type': 'application/json' } : {}) }, ...o }); const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.code || r.status), { status: r.status }); return j; }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)), path = (u) => { try { return new URL(u).pathname.replace(/\/+$/, '').toLowerCase(); } catch (_) { return ''; } };
  async function product(url) {
    const job = await api('/api/v1/crawl', { method: 'POST', body: JSON.stringify({ url }) });
    for (let i = 0, st = job.status; st !== 'completed'; i++) { if (/fail|error/i.test(st) || i > 150) throw new Error('crawl'); await wait(i < 10 ? 2000 : 4000); st = (await api('/api/v1/jobs/' + encodeURIComponent(job.job_id))).status; }
    const all = await api('/api/v1/products'), hit = (Array.isArray(all) ? all : all.products || all.items || []).find((p) => path(p.url) === path(job.url || url)); if (!hit) throw new Error('crawl');
    return api('/api/v1/products/' + encodeURIComponent(hit.slug));
  }
  const store = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem(k)); v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} return null; };
  const keyOf = (s) => ['gm3', path(s.url), s.site, s.type].join(':'), save = () => store(keyOf(S), { model: S.model, slides: S.slides.map(({ info, ...s }) => s) });

  /** 첫 후보가 검은 화면이거나 너무 작으면 다음 후보로 */
  /** PC 사진이 아주 납작하면 같은 사진의 모바일용(세로가 더 긴 것)을 쓴다. 너무 작거나 모자이크 효과를 준 사진이면 쓰지 않는다 */
  async function viewOf(u) {
    const x = S.sources.find((q) => q.url === u); if (!x || !x.alt) return '';
    try { const a = await D.load(u), b = await D.load(x.alt), far = (p) => Math.abs(Math.log(p.w / p.h / 1.46)); return a.w / a.h > 1.7 && !b.blank && b.w >= 640 && far(b) < far(a) && !D.mosaic(b) ? x.alt : ''; } catch (_) { return ''; }
  }
  const squarish = (p) => p.w / p.h > 0.6 && p.w / p.h < 1.35;
  async function settle(s, taken) {
    if (s.kind !== 'card' || !s.pics.length) return; let best = null;
    for (const [i, u] of s.pics.entries()) { if (taken.has(u)) continue; try { const p = await D.load(u); if (p.blank) continue; if (!s.icon && squarish(p)) s.icon = u; const q = Math.min(1, p.w / 1000) + (p.w / p.h > 3.9 || p.w / p.h < 0.7 ? -0.5 : 0) - i * 0.12; if (!best || q > best.q) best = { q, u }; } catch (_) {} }
    if (!best) { s.pics = []; return; }
    if (best.u !== s.pics[0]) { Object.assign(s, G.textFor(s, best.u, S.sources)); } s.pics = [best.u]; taken.add(best.u); s.view = await viewOf(best.u);
  }
  async function make(url) {
    const me = ++seq, site = G.siteOf(url); if (!site) return say(T.bad, true);
    $('go').disabled = true; $('out').hidden = true; $('dl').hidden = true; say(T.crawl);
    try {
      const [p, doc] = await Promise.all([product(url), api('/api/v1/admin/competitors/proposals').catch(() => null)]); if (me !== seq) return;
      const type = $('type').value || G.typeOf((p.info || {}).category, url), want = $('country').value || site.split('_')[0], plan = G.planFor(doc, { site: want, type }), ms = plan ? plan.item.g === 'ms' : (p.info && p.info.category || [])[0] === 'MS';
      const r = G.compose(p.mirror || {}, plan && plan.item, ms ? 15 : 8); if (!r.slides[0].pics.length && r.slides.length < 3) { say(T.nopic, true); return; }
      say(T.draw);
      S = { url, site: want, page: site, type, plan, rtl: /^(sa|eg|ae|il)$/.test(site), sources: r.sources, model: ((p.product || {}).model || path(url).split('/').pop() || '').toUpperCase(), slides: r.slides };
      const first = S.slides[0], old = store(keyOf(S));
      first.front = true;
      if (old && Array.isArray(old.slides)) { S.slides = old.slides; S.model = old.model; }
      else {
        const urls = S.slides.flatMap((s) => s.pics); for (let i = 0; i < urls.length; i += 6) await Promise.all(urls.slice(i, i + 6).map((u) => D.load(u).catch(() => {})));
        const taken = new Set(); for (const s of S.slides) await settle(s, taken);   // 차례로 — 같은 사진이 두 칸에 들어가지 않게
        const cards = S.slides.filter((s) => s.kind === 'card' && s.title && s.pics.length), pics = [...first.pics], base = { label: '', role: '', effect: '', note: false, body: '' };
        S.slides.unshift({ ...base, kind: 'sum', key: 'sum', title: String(p.title || S.model).replace(/\s+/g, ' ').trim(), pics, rows: cards.slice(0, 6).map((s, i) => ({ text: s.title.length > 48 ? s.label || s.title.slice(0, 48) : s.title, pic: s.icon || s.pics[0], on: i < 5 })) },
          { ...base, kind: 'promo', key: 'promo', title: '', pics, off: true, v: [{}, {}, {}, {}] });
      }
      for (const [id, n] of [['region', T.R[G.regionOf(want)]], ['country', cName(want)], ['type', T.K[type]]]) $(id).options[0].textContent = n ? `${n} (${T.auto})` : T.auto;
      sel = 0; $('out').hidden = false; await paint(); say('');
    } catch (e) { console.warn('[gallery-maker]', e.message); if (me === seq) say(e.status === 401 || e.status === 403 ? T.auth : T.fail, true); } finally { if (me === seq) $('go').disabled = false; }
  }
  const live = () => S.slides.filter((s) => !s.off && s.pics.length), num = (s) => S.slides.filter((x) => !x.off).indexOf(s) + 1;
  const warn = (s) => [!s.pics.length && T.empty, s.note && s.pics.length && T.note, s.info && s.info.scale > 1.6 && T.low, s.info && s.info.over && T.over].filter(Boolean);
  async function render(s, cv) { try { s.info = await D.draw(cv, s, S); } catch (e) { console.warn('[gallery-maker] draw', e.message); s.pics = []; s.info = await D.draw(cv, s, S); } }
  const cap = (s) => { const w = s.off ? [T.skipped] : warn(s); return `<b>${s.off ? '' : num(s) + '. '}${esc(T.F[s.kind] || s.label || s.title)}</b>` + (s.effect ? `<small>${esc(s.effect)}</small>` : '') + w.map((x) => `<small class="w">${esc(x)}</small>`).join(''); };
  async function paint() {
    $('grid').innerHTML = S.slides.map((s, i) => `<li><button type="button" class="gm-c${s.off || !s.pics.length ? ' none' : ''}" data-i="${i}" aria-pressed="${i === sel}"><canvas role="img" aria-label="${esc((s.label + ' ' + s.title).trim())}"></canvas><span></span></button></li>`).join('');
    const cards = [...$('grid').querySelectorAll('.gm-c')]; for (let i = 0; i < cards.length; i += 3) await Promise.all(cards.slice(i, i + 3).map((c, k) => render(S.slides[i + k], c.querySelector('canvas'))));
    cards.forEach((c, i) => { c.querySelector('span').innerHTML = cap(S.slides[i]); }); summary(); await editor();
  }
  function summary() {
    const n = live().length, m = S.slides.filter((s) => !s.off).length, list = (f) => S.slides.filter((s) => !s.off && f(s)).map(num).join('·'), P = S.plan, q = P && P.exact ? P.item.questions : [];
    const at = (k) => { const c = P.item.cards[k - 1], s = c && S.slides.find((x) => x.key === c.name); return s && !s.off && s.pics.length ? num(s) : 0; };
    const checks = [[T.emptyN, list((s) => !s.pics.length)], [T.noteN, list((s) => s.note && s.pics.length)], [T.lowN, list((s) => s.info && s.info.scale > 1.6)]].filter((x) => x[1]).map(([t, x]) => fill(t, { n: x }));
    if (S.site !== S.page.split('_')[0]) checks.unshift(fill(T.mism, { x: cName(S.page.split('_')[0]) }));
    $('sum').innerHTML = `<div><h3>${esc(fill(T.made, { n, m }))}</h3><p style="margin:0">${esc(P ? (P.exact ? T.exact : fill(T.near, { x: P.item.country })) : T.none)}</p>`
      + (q.length ? `<h3 style="margin-top:12px">${esc(T.q)}</h3><ul>${q.map((x) => { const by = x.by.map(at).filter(Boolean).sort((a, b) => a - b); return `<li>${esc(x.t)} ${esc(P.item.unit ? x.n + P.item.unit : P.item.base ? fill(T.of, { n: x.n, m: P.item.base }) : x.n)}: ${esc(by.length ? fill(T.by, { n: by.join('·') }) : T.no)}</li>`; }).join('')}</ul>` : '') + '</div>'
      + `<div><h3>${esc(T.chk)}</h3><ul>${(checks.length ? checks : [T.clear]).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`;
    $('dl').hidden = !n; $('dl').textContent = fill(T.dl, { n });
  }
  const inp = (k, label, v, area) => `<label><span>${esc(label)}</span>${area ? `<textarea class="clia-input" rows="${area}" data-k="${k}">${esc(v)}</textarea>` : `<input class="clia-input" data-k="${k}" value="${esc(v)}">`}</label>`;
  async function editor() {
    const s = S.slides[sel], all = [...S.sources].sort((a, b) => (a.from === b.from ? 0 : (a.from === 'page') === (s.kind === 'card' && !!s.title) ? -1 : 1));
    let h = `<canvas id="big" role="img" aria-label="${esc(s.label || s.title)}"></canvas>` + warn(s).map((w) => `<p class="gm-w">${esc(w)}</p>`).join('');
    if (s.kind !== 'card') h += `<label><span>${esc(T.model)}</span><input class="clia-input" data-model value="${esc(S.model)}"></label>`;
    if (s.kind === 'sum') h += inp('bar', T.bar, s.bar) + `<label><span>${esc(T.rows)}</span></label>` + s.rows.map((r, i) => `<div class="gm-row" style="margin-top:8px;flex-wrap:nowrap;align-items:center"><input type="checkbox" data-r="${i}" aria-label="${esc(r.text)}"${r.on === false ? '' : ' checked'}><input class="clia-input" data-k="rows.${i}.text" aria-label="${esc(T.rows)} ${i + 1}" value="${esc(r.text)}"></div>`).join('');
    else if (s.kind === 'promo') h += `<p class="gm-w" style="color:inherit">${esc(T.promoHint)}</p>` + inp('title', T.name, s.title) + inp('body', T.date, s.body) + `<label><span>${esc(T.kv)}</span><input class="clia-input" type="file" accept="image/*" data-kv></label>` + (s.kv ? `<div class="gm-row"><button type="button" class="clia-btn" data-kx>${esc(T.kvOut)}</button></div>` : '') + `<p class="gm-w" style="color:inherit">${esc(T.kvHint)}</p>` + s.v.map((v, i) => `<label><span>${esc(fill(T.v, { n: i + 1 }))}</span></label><div class="gm-two"><input class="clia-input" data-k="v.${i}.title" placeholder="${esc(T.vt)}" aria-label="${esc(T.vt)} ${i + 1}" value="${esc(v.title)}"><input class="clia-input" data-k="v.${i}.value" placeholder="${esc(T.vv)}" aria-label="${esc(T.vv)} ${i + 1}" value="${esc(v.value)}"></div>`).join('');
    else if (s.kind === 'card') h += inp('title', T.title, s.title, 2) + inp('body', T.body, s.body, 4) + `<div class="gm-row" style="align-items:center"><input type="checkbox" id="full" data-full${s.full ? ' checked' : ''}><label for="full" style="margin:0">${esc(T.full)}</label></div>`;
    h += `<div class="gm-row"><button type="button" class="clia-btn" data-m="-1"${sel ? '' : ' disabled'}>${esc(T.up)}</button><button type="button" class="clia-btn" data-m="1"${sel < S.slides.length - 1 ? '' : ' disabled'}>${esc(T.down)}</button><button type="button" class="clia-btn" data-o>${esc(s.off ? (s.kind === 'promo' ? T.addPromo : T.back) : T.out)}</button><button type="button" class="clia-btn" data-z>${esc(T.reset)}</button></div>`
      + `<label><span>${esc(T.photo)}</span></label><div class="gm-pics">${all.map((x) => `<button type="button" data-p="${esc(x.url)}" aria-pressed="${x.url === s.pics[0]}" title="${esc(x.title)}"><img loading="lazy" alt="${esc(x.title || T.photo)}" src="${esc(D.proxy(x.url))}"></button>`).join('')}</div>`;
    $('ed').innerHTML = h; const src = $('grid').querySelectorAll('canvas')[sel], b = $('big'); b.width = b.height = 1200; b.getContext('2d').drawImage(src, 0, 0);
  }
  let tm; const redraw = async () => { const s = S.slides[sel], i = sel, c = $('grid').querySelectorAll('.gm-c')[i], off = document.createElement('canvas'); await render(s, off);
    const cv = c.querySelector('canvas'); cv.width = cv.height = 1200; cv.getContext('2d').drawImage(off, 0, 0); if (i === sel && $('big')) $('big').getContext('2d').drawImage(off, 0, 0);
    c.classList.toggle('none', !!s.off || !s.pics.length); $('grid').querySelectorAll('.gm-c span').forEach((x, k) => { x.innerHTML = cap(S.slides[k]); }); summary(); save(); };
  $('ed').addEventListener('input', (e) => {
    const k = e.target.dataset.k; if (!k) return; const s = S.slides[sel];
    { const p = k.split('.'), last = p.pop(); p.reduce((o, x) => o[x], s)[last] = e.target.value; }
    clearTimeout(tm); tm = setTimeout(redraw, 200);
  });
  /** 고른 그림은 서버로 보내지 않고 줄여서 이 브라우저에만 둔다 */
  async function shrink(f) { const u = URL.createObjectURL(f); try { const im = new Image(); im.src = u; await im.decode(); const k = Math.min(1, 1080 / im.naturalWidth), c = document.createElement('canvas'); c.width = im.naturalWidth * k; c.height = im.naturalHeight * k; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.9); } finally { URL.revokeObjectURL(u); } }
  $('ed').addEventListener('change', async (e) => {
    if ('full' in e.target.dataset) { S.slides[sel].full = e.target.checked; await redraw(); }
    else if ('model' in e.target.dataset) { S.model = e.target.value.trim(); save(); await paint(); }
    else if ('kv' in e.target.dataset && e.target.files[0]) { try { S.slides[sel].kv = await shrink(e.target.files[0]); } catch (_) { return; } await redraw(); await editor(); }
  });
  $('ed').addEventListener('change', (e) => { if (e.target.dataset.r) { S.slides[sel].rows[+e.target.dataset.r].on = e.target.checked; redraw(); } });
  $('ed').addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return; const s = S.slides[sel], d = b.dataset;
    if (d.p) { if (s.kind === 'card') Object.assign(s, G.textFor(s, d.p, S.sources)); s.pics = [d.p]; s.view = s.kind === 'card' ? await viewOf(d.p) : ''; await redraw(); const y = $('ed').scrollTop; await editor(); $('ed').scrollTop = y; }
    else if (d.m) { const j = sel + +d.m; [S.slides[sel], S.slides[j]] = [S.slides[j], S.slides[sel]]; sel = j; save(); await paint(); }
    else if ('kx' in d) { s.kv = ''; await redraw(); await editor(); }
    else if ('o' in d) { s.off = !s.off; await redraw(); await editor(); }
    else if ('z' in d) { store(keyOf(S), null); make(S.url); }
  });
  $('grid').addEventListener('click', (e) => { const b = e.target.closest('.gm-c'); if (!b) return; sel = +b.dataset.i; $('grid').querySelectorAll('.gm-c').forEach((c, i) => c.setAttribute('aria-pressed', i === sel)); editor(); if (innerWidth <= 1100) $('ed').scrollIntoView({ block: 'start' }); });
  $('dl').onclick = async () => {
    $('dl').disabled = true; const files = [], alt = [];
    try {
      for (const s of live()) { const c = document.createElement('canvas'); await D.draw(c, s, S); const n = String(alt.length + 1).padStart(2, '0'); files.push([`${n}.jpg`, new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92))).arrayBuffer())]); alt.push(`${n}  ${[s.title || [S.model, s.label].filter(Boolean).join(' '), s.body, ...(s.kind === 'sum' ? s.rows.filter((r) => r.on !== false).map((r) => r.text) : s.kind === 'promo' ? s.v.filter((v) => v.value).map((v) => [v.title, v.value].filter(Boolean).join(' ')) : [])].filter(Boolean).join('. ')}`); }
      files.push(['alt-text.txt', new TextEncoder().encode(alt.join('\n') + '\n')]);
      const a = document.createElement('a'); a.href = URL.createObjectURL(D.zip(files)); a.download = `gallery-${S.site}-${S.model.replace(/[^\w.-]+/g, '-') || 'product'}.zip`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch (e) { console.warn('[gallery-maker] zip', e.message); say(T.fail, true); } finally { $('dl').disabled = false; }
  };
  $('f').addEventListener('submit', (e) => { e.preventDefault(); const u = $('url').value.trim(); qs.set('url', u); history.replaceState(null, '', '?' + qs); make(u); });
  if (qs.get('url')) { $('url').value = qs.get('url'); make(qs.get('url')); }
})();
