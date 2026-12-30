// qa-lab 서버를 역할별 브라우저로 연다 — tests/qa-buttons.test.cjs · npm run verify:flow 가 같이 쓴다.
let pw = null;
try { pw = require('playwright'); } catch (_) {}
const launch = () => pw.chromium.launch().catch(() => pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }));

/** 그 사람(qa-lab PEOPLE)으로 로그인된 탭. 바깥 주소는 막고, 화면 오류는 page.wrong 에 모은다 */
async function openAs(browser, lab, who, { width = 1440, height = 900, scale = 1 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, acceptDownloads: true });
  if (who) await ctx.addCookies([{ name: 'clia_sid', value: lab.sessions[who], url: lab.base }]);
  await ctx.route((u) => u.hostname !== '127.0.0.1', (r) => r.abort());
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.wrong = [];
  page.on('pageerror', (e) => page.wrong.push('JS 오류: ' + e.message.split('\n')[0]));
  page.on('response', (r) => { if (r.status() >= 500) page.wrong.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  return page;
}

/** 합성 태국 Shopee 파일을 API 로 올려 Review 준비까지 — 작업 id */
async function makeJob(lab, xlsx) {
  const up = (await lab.call('editor', 'POST', '/api/v1/bulk/upload?country=th&check=1&name=mass_update_basic_info_th.xlsx', xlsx)).body;
  const job = (await lab.call('editor', 'POST', '/api/v1/bulk/build', { id: up.id, channel: 'shopee', sheet: up.sheet, descCol: up.cols.desc, country: 'th', lang: 'en', check: {}, items: up.rows.map((x) => ({ row: x.row })) })).body.id;
  for (const until = Date.now() + 60000; ;) {
    const j = (await lab.call('editor', 'GET', `/api/v1/bulk/jobs/${job}`)).body;
    if (j.status === 'ready') return job;
    if (j.status === 'failed' || Date.now() > until) throw new Error('job not ready: ' + (j.error || j.status));
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** 보이는 버튼 가운데 글이 버튼 밖으로 나가거나 잘린 것, 화면 · 팝업 밖으로 나간 것 → 설명 목록 */
const cutButtons = (page) => page.evaluate(() => {
  const bad = [];
  for (const b of document.querySelectorAll('button, a.clia-btn, a.dk-act')) {
    const text = b.innerText.trim();
    if (b.classList.contains('clia-rail-item')) continue;   // 허브 왼쪽 줄: 접혀 있을 때는 아이콘만 (글은 일부러 숨김)
    if (!text || !b.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    const r = b.getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > innerHeight) continue;
    const range = document.createRange(); range.selectNodeContents(b);
    const t = range.getBoundingClientRect(), why = [];
    if (b.scrollWidth > b.clientWidth + 1 || t.left < r.left - 1 || t.right > r.right + 1) why.push('text wider than the button');
    if (b.scrollHeight > b.clientHeight + 2 && getComputedStyle(b).overflowY !== 'visible') why.push('text taller than the button');
    if (r.left < -1 || r.right > innerWidth + 1) why.push('outside the window');
    const box = b.closest('.mbox, .rv-modal > *, [role="menu"]');
    if (box) { const m = box.getBoundingClientRect(); if (r.left < m.left - 1 || r.right > m.right + 1) why.push('outside its popup'); }
    if (why.length) bad.push(`${text.replace(/\s+/g, ' ').slice(0, 40)} [${b.id || b.className}]: ${why.join(', ')}`);
  }
  return bad;
});
module.exports = { pw, launch, openAs, makeJob, cutButtons };
