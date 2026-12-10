// 메일 다크 모드 (2026-12-03): Outlook 다크 테마에서 제목 · 소개 글이 흰 바탕 흰 글자로 깨진 건.
//   (a) <style> 에 태그 선택자 · 색을 박는 !important 가 없다
//   (b) Outlook 다크 모의(인라인 색 뒤집기 + body→div) 뒤에도 글자 · 바탕 대비 4.5:1 이상 — 메일 종류 · 언어마다
//   (c) 로고 그림은 투명 — 흰 바탕 없음 (2026-12-10 장혁님) · (d) 만료 시각은 받는 사람 법인 시간대 (모르면 남은 시간)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
const mail = require('../bulk-mail');
const sim = require('../mail-darksim');

const LANGS = ['en', 'ko', 'th', 'de', 'ar'];
const job = { id: '0123456789abcdef', status: 'ready', channel: 'shopee', outName: 'shopee.xlsx', check: { skipModels: 1 }, items: [{ status: 'ok' }, { status: 'ok', flags: [{ sev: 'warn' }] }] };
const H = 3600e3;
function all(lang) {
  const facts = { name: 'Somchai Kittisak', email: 'somchai.k@example.com', corporation: 'LGETH', team: 'TH OBS', role: 'Editor', access: 'Thailand', by: 'Admin' };
  return [
    ['bulk done', mail.build(job, { attached: true, lang })],
    ['bulk done (review needed)', mail.build(job, { reviewRequired: true, lang })],
    ['bulk failed', mail.build({ ...job, status: 'failed' }, { admin: ['a@lge.com', 'b@lge.com'], lang })],
    ['bulk admin', mail.buildAdmin({ ...job, status: 'failed', error: 'no row could be filled' }, { lang: lang === 'ko' ? 'ko' : 'en' })],
    ['share', mail.buildShare(job, { url: 'https://clia.lge-d2c.com/bulk/s/x', lang, by: 'Jang', expiresAt: Date.now() + 7 * 24 * H, products: 3, corp: 'th' })],
    ['reset', mail.buildAuthLink({ kind: 'reset', name: 'A', email: 'a@example.com', url: 'https://clia.lge-d2c.com/auth/#reset=x', expiresAt: Date.now() + H, lang, corp: 'hsad' })],
    ['invite', mail.buildAuthLink({ kind: 'invite', name: 'A', email: 'a@example.com', url: 'https://clia.lge-d2c.com/auth/#invite=x', expiresAt: Date.now() + 72 * H, lang })],
    ['join', mail.buildAuthLink({ kind: 'join', email: 'a@example.com', url: 'https://clia.lge-d2c.com/auth/#invite=x', expiresAt: Date.now() + 72 * H, lang, role: 'Editor', by: 'Admin' })],
    ['code', mail.buildAuthCode({ code: '482913', email: 'a@example.com', lang })],
    ['code (password)', mail.buildAuthCode({ code: '482913', email: 'a@example.com', lang, purpose: 'password' })],
    ...mail.ACC_KINDS.map((k) => [`account ${k}`, mail.buildAccountMail(k, facts, lang)]),
    // 12/9 뒤에 생기거나 바뀐 메일 (2026-12-10): 관리자 가입 알림 · 접수 · 승인 · 권한 변경 — LGE HQ · HSAD TH 소속 줄, 직접 적은 팀 · 제작사
    ...['signup_admin', 'signup_received', 'approved', 'access_changed'].flatMap((k) => [
      [`account ${k} (LGE HQ)`, mail.buildAccountMail(k, { ...facts, name: 'Jaeyoung Kang', email: 'jaeyoung.k@example.com', corporation: 'LGE HQ', team: 'D2C Contents team', role: 'Admin', access: 'All corporations' }, lang)],
      [`account ${k} (HSAD TH)`, mail.buildAccountMail(k, { ...facts, corporation: 'HSAD TH', team: 'Shopee Content', access: 'Thailand' }, lang)],
      [`account ${k} (production company)`, mail.buildAccountMail(k, { ...facts, corporation: 'Bangkok Studio', team: 'Others' }, lang)],
    ]),
    ['import done', mail.buildImportDone({ id: 'imp_1', corp: 'LGETH · LGESG', file: 'products.xlsx', total: 12, counts: { added: 8, recrawled: 2, skipped: 1, failed: 1 } }, lang === 'ko' ? 'ko' : 'en')],
  ];
}

test('(a) <style> has no tag selectors and nothing that pins a background or text color', () => {
  for (const lang of LANGS) for (const [name, m] of all(lang)) {
    const css = [...m.html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((x) => x[1].replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');
    assert.doesNotMatch(css, /!important/, `${name} ${lang}`);
    assert.doesNotMatch(css, /(^|[;{}\s])(background(-color)?|color)\s*:/, `${name} ${lang}: no colors in <style>`);
    for (const [, sels] of css.matchAll(/([^{}]+)\{/g)) for (const sel of sels.split(',')) {
      if (/^\s*@/.test(sel)) continue;
      for (const part of sel.trim().split(/[\s>+~]+/)) assert.doesNotMatch(part, /^[a-z]/i, `${name} ${lang}: tag selector "${sel.trim()}"`);
    }
  }
});

test('(b) every text keeps 4.5:1 against its own background — light, and after the simulated Outlook dark transform', () => {
  for (const lang of LANGS) for (const [name, m] of all(lang)) for (const mode of ['light', 'outlook']) {
    const r = sim.audit(m.html, { mode });
    assert.ok(r.length >= 3, `${name} ${lang} ${mode}: texts found`);
    for (const x of r) {
      assert.ok(x.ratio >= 4.5, `${name} ${lang} ${mode}: "${x.text}" ${x.fg} on ${x.bg} = ${x.ratio}:1`);
      assert.ok(x.owner, `${name} ${lang}: "${x.text}" sits in a <${x.tag}> that has its own background and color`);   // 글자와 바탕이 함께 바뀌게
    }
  }
});

test('the simulator catches the reported bug (body→div paints a color-only text div white)', () => {
  const old = `<html><head><style>[data-ogsb] body { background:#fafafa !important; }</style></head>
    <body bgcolor="#fafafa" style="background:#fafafa"><table><tr><td bgcolor="#ffffff" style="background:#ffffff">
    <div style="color:#0a0a0a">Your bulk Excel is ready</div></td></tr></table></body></html>`;
  assert.ok(sim.audit(old, { mode: 'light' })[0].ratio > 15);
  const [x] = sim.audit(old, { mode: 'outlook' });
  assert.ok(x.ratio < 1.5, `white on white: ${x.fg} on ${x.bg}`);
  assert.equal(x.owner, false);
  // 미리 보기 변환: 밝은 바탕은 어둡게, 어두운 글자는 밝게, body → div
  const h = sim.outlookHtml(old);
  assert.match(h, /\[data-ogsb\] div/);
  assert.match(h, /bgcolor="#000000"/);
  assert.match(h, /color:#f5f5f5/);
  assert.equal(sim.darkBg('#E22825'), '#E22825');   // 이미 진한 빨간 버튼은 그대로
});

// PNG 를 읽어 픽셀 하나 (RGBA 8bit, 비월 없음)
function pngPixels(buf) {
  let i = 8, w = 0, h = 0; const idat = [];
  while (i < buf.length) {
    const len = buf.readUInt32BE(i), type = buf.toString('ascii', i + 4, i + 8), d = buf.subarray(i + 8, i + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); assert.equal(d[8], 8); assert.equal(d[9], 6); }
    if (type === 'IDAT') idat.push(d);
    i += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), bpp = 4, stride = w * bpp, out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      out[y * stride + x] = (line[x] + pred) & 255;
    }
  }
  return { w, h, at: (x, y) => [...out.subarray(y * stride + x * bpp, y * stride + x * bpp + 4)] };
}

test('(c) the logo has no white background (2026-12-10 장혁님): transparent around the mark, the LG symbol and grey wordmark stay visible in light and in Outlook dark; shown at 66×32 from the CID attachment', () => {
  const png = pngPixels(fs.readFileSync(path.join(__dirname, '..', 'shared', 'assets', 'lg-logo-mail.png')));
  assert.deepEqual([png.w, png.h], [198, 96], 'same size, so the header does not move');
  // 마크 밖(가장자리 · 글자 사이)은 투명 — 흰 판 없음
  for (const [x, y] of [[0, 0], [6, 48], [99, 4], [99, 91], [191, 48], [197, 95], [150, 20]]) assert.equal(png.at(x, y)[3], 0, `transparent at ${x},${y}`);
  let white = 0, grey = null, red = 0;
  for (let y = 0; y < png.h; y++) for (let x = 0; x < png.w; x++) {
    const [r, g, b, a] = png.at(x, y);
    if (a < 250) continue;
    if (r === 165 && g === 0 && b === 52) red++;
    if (r > 245 && g > 245 && b > 245) { white++; assert.ok(x < 16 + 72, `white only inside the LG symbol (the face), not at ${x},${y}`); }
    if (x > 100 && r === g && g === b && r < 200) grey = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  assert.ok(red > 2000, 'red LG symbol'); assert.ok(white > 0 && white < 600, 'white face inside the symbol only');
  assert.equal(grey, '#6b6b6b', 'grey wordmark (LG brand grey)');
  // 글자색이 아니라 그림이라 3:1 (WCAG 1.4.11). 밝은 머리 = 흰 바탕, Outlook 다크 = 모의가 머리 칸을 바꾸는 색
  const lightBg = '#ffffff', darkBg = sim.darkBg(lightBg);
  assert.ok(sim.contrast(grey, lightBg) >= 3 && sim.contrast(grey, darkBg) >= 3, `wordmark ${sim.contrast(grey, lightBg).toFixed(2)} / ${sim.contrast(grey, darkBg).toFixed(2)}`);
  assert.ok(sim.contrast('#a50034', darkBg) >= 1.5, 'red symbol (with its white face) reads on dark');
  const m = mail.build(job, { attached: true });
  assert.match(m.html, /<img src="cid:clia-lg-logo" width="66" height="32" alt="LG"/);
  assert.equal(m.attachments[0].content_id, mail.LOGO_CID);
});

test('(d) expiry is shown in the recipient corporation time zone with its abbreviation, or as time left when unknown', () => {
  const t = Date.UTC(2026, 11, 3, 7, 38);   // 겨울
  assert.deepEqual(mail.expiry(t, 'ko', 'hsad', 'L'), ['L', '2026년 12월 3일 16:38 KST']);
  assert.match(mail.expiry(t, 'en', 'th', 'L')[1], /14:38 ICT$/);
  assert.match(mail.expiry(t, 'en', 'sg', 'L')[1], /15:38 SGT$/);
  assert.match(mail.expiry(t, 'en', 'uk', 'L')[1], /07:38 GMT$/);
  assert.match(mail.expiry(Date.UTC(2026, 6, 3, 7, 38), 'en', 'uk', 'L')[1], /08:38 BST$/);
  assert.match(mail.expiry(t, 'de', 'de', 'L')[1], /08:38 CET$/);
  assert.match(mail.expiry(Date.UTC(2026, 6, 3, 7, 38), 'de', 'de', 'L')[1], /09:38 CEST$/);
  assert.match(mail.expiry(t, 'en', 'sa', 'L')[1], /10:38 AST$/);
  const now = Date.now();
  assert.deepEqual(mail.expiry(now + H, 'ko', '', 'L', now), ['링크 사용 가능', '60분 동안']);
  assert.deepEqual(mail.expiry(now + H, 'en', 'other', 'L', now), ['Link works for', '60 minutes']);
  assert.deepEqual(mail.expiry(now + 72 * H, 'de', null, 'L', now), ['Link gültig für', '72 Stunden']);
  assert.deepEqual(mail.expiry(now + 7 * 24 * H, 'en', '', 'L', now), ['Link works for', '7 days']);
  // 메일 안: UTC 로 적지 않는다
  for (const lang of LANGS) for (const [name, m] of all(lang)) assert.doesNotMatch(m.html + m.text, /\bUTC\b/, `${name} ${lang}`);
  const r = mail.buildAuthLink({ kind: 'reset', name: 'A', email: 'a@example.com', url: 'https://clia.lge-d2c.com/auth/#reset=x', expiresAt: t, lang: 'en', corp: 'th' });
  assert.match(r.text, /Link expires: .*14:38 ICT/);
  const u = mail.buildAuthLink({ kind: 'reset', name: 'A', email: 'a@example.com', url: 'https://clia.lge-d2c.com/auth/#reset=x', expiresAt: Date.now() + H, lang: 'en' });
  assert.match(u.text, /Link works for: 60 minutes/);
});

// 12/9 뒤 메일도 같은 틀 (2026-12-10): 모든 메일이 shell() 하나로 — 소개 글 · 표가 Outlook 다크에서 흰 블록으로 남지 않는다
test('every mail builder, including ones added after 12/9 (Register products), uses the one dark-safe frame', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'bulk-mail.js'), 'utf8');
  const builders = [...src.matchAll(/^function (build\w*)\(/gm)].map((m) => m[1]);
  assert.deepEqual(builders.sort(), ['build', 'buildAccountMail', 'buildAdmin', 'buildAuthCode', 'buildAuthLink', 'buildImportDone', 'buildShare'].sort(), 'no new mail builder outside this test');
  for (const lang of LANGS) {
    const names = all(lang).map(([n]) => n);
    for (const k of ['signup_admin', 'signup_received', 'approved', 'access_changed']) for (const v of ['LGE HQ', 'HSAD TH']) assert.ok(names.includes(`account ${k} (${v})`), `${k} ${v}`);
    for (const [name, m] of all(lang)) assert.match(m.html, /<meta name="color-scheme" content="light only">[\s\S]*:root \{ color-scheme: light only;/, `${name} ${lang}: shell frame`);
  }
  const hq = mail.buildAccountMail('approved', { name: 'Jaeyoung Kang', email: 'j@example.com', corporation: 'LGE HQ', team: 'D2C Contents team', role: 'Admin', access: 'All corporations', by: 'Admin' }, 'en');
  assert.match(hq.text, /Corporation: LGE HQ\n/); assert.match(mail.buildAccountMail('approved', { name: 'S', email: 's@example.com', corporation: 'HSAD TH', role: 'Editor', access: 'Thailand' }, 'en').text, /Corporation: HSAD TH\n/);
});
