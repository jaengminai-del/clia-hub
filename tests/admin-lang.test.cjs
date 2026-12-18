// 어드민 언어 (2026-12-03 장혁님): /admin/ 화면 문구는 영어(기본) · 한국어만 — 태국어 · 독일어 · 아랍어 · RTL 없음.
// 받는 사람에게 가는 메일은 다섯 언어 그대로: 초대 대화 상자와 메일 미리 보기는 메일 언어를 따로 고른다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const dictKeys = (html) => [...html.matchAll(/^ (\w\w):\{/gm)].map((m) => m[1]);

test('admin shell: English and Korean only, left to right', () => {
  const win = {};
  vm.runInNewContext(read('admin/admin-shell.js'), { window: win });
  assert.deepEqual(Object.keys(win.CliaAdmin.TX), ['en', 'ko']);
  const src = read('admin/admin-shell.js');
  assert.match(src, /const LANGS = \{ en: 'EN', ko: '한국어' \}/);
  assert.doesNotMatch(src + read('admin/admin.css'), /rtl/);
});

test('admin pages: screen text in English and Korean only', () => {
  for (const p of ['admin/accounts/index.html', 'admin/accounts/mails.html']) {
    const html = read(p);
    assert.deepEqual(dictKeys(html), ['en', 'ko'], p);
    assert.doesNotMatch(html, /'rtl'|[฀-๿]{3}.*:\s*\[|ar:\{|th:\{|de:\{/, p);
  }
  // 하나 예외 (2026-12-10 장혁님): 경쟁사 콘텐츠는 다섯 언어(en · ko · th · de · ar, 아랍어는 화면이 dir=rtl 을 켠다).
  // 셸은 그대로 en · ko 기본 — 이 화면만 mount({langs}) 로 다섯 언어 알약을 켠다 (TX_MORE 에 레일 · 머리 문구)
  const comp = read('admin/competitors/index.html');
  assert.deepEqual(dictKeys(comp), ['en', 'ko', 'th', 'de', 'ar']);
  assert.match(comp, /CliaAdmin\.mount\(\{sec:'competitors',lang:L,langs:LANGS\}\)/);
  assert.match(comp, /if\(L==='ar'\)document\.documentElement\.dir='rtl'/);
  const win = {};
  vm.runInNewContext(read('admin/admin-shell.js'), { window: win });
  assert.deepEqual(Object.keys(win.CliaAdmin.TX_MORE), ['th', 'de', 'ar']);
  for (const l of ['th', 'de', 'ar']) assert.ok(win.CliaAdmin.TX_MORE[l].competitors, l);
  for (const p of ['admin/accounts/index.html', 'admin/accounts/mails.html', 'admin/products/index.html']) assert.doesNotMatch(read(p), /langs:/, p);
  assert.match(read('admin/accounts/index.html'), /const ROLE=\{en:\{[^}]*\},ko:\{[^}]*\}\};/);
});

test('emails stay in the person\'s language: five mail languages to pick from', () => {
  const five = "MAIL_LANGS={en:'English',ko:'한국어',th:'ไทย',de:'Deutsch',ar:'العربية'}";
  const inv = read('admin/accounts/index.html'), mails = read('admin/accounts/mails.html');
  assert.ok(inv.includes(five) && mails.includes(five));
  // 초대: 고른 메일 언어로 보낸다 (화면 언어 L 이 아니라)
  assert.equal((inv.match(/send:\$\('iM'\)\.checked,lang:\$\('iLg'\)\.value/g) || []).length, 2);
  assert.doesNotMatch(inv, /checked,lang:L\b|send:(true|false),lang:/);
  // 미리 보기: 메일 언어(ml)로
  assert.match(mails, /mail-preview\?kind=\$\{k\}&lang=\$\{ML\}/);
});

// 어드민 CSS (2026-12-03 장혁님): 허브와 같은 CSS · 같은 틀 — 흰 머리(.topbar) + 밝은 아이콘 레일(.clia-rail) + .clia-page-body.
// 어드민 전용 색 · 모양은 없다: admin/admin.css 는 배치 몇 줄(좁은 화면의 표 넘김)만.
test('admin frame: the hub\'s own top bar and icon rail, no admin-only look', () => {
  const src = read('admin/admin-shell.js');
  for (const c of ['class="topbar"', 'class="tb-logo"', 'class="tb-title">CLIA Content Hub', 'class="tb-corp has-lang"', 'class="clia-rail labeled clia-nav"', 'class="clia-rail-in" id="rail"', 'CliaNav.mount(', "cur: 'admin'", 'adminSub:']) assert.ok(src.includes(c), c);
  assert.doesNotMatch(src, /adm-(top|side|nav|badge|title|lang|sec|foot)/);
  const css = read('admin/admin.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /color|background|border|shadow|font|#[0-9a-f]{3}|rgba?\(|var\(--/i, 'admin.css: layout only');
  assert.deepEqual([...new Set([...css.matchAll(/\.([a-z][\w-]*)/g)].map((m) => m[1]))].sort(), ['clia-admin', 'clia-card-flush', 'has-lang', 'lt', 'tb-corp', 'tb-lang']);
  for (const p of ['admin/accounts/index.html', 'admin/accounts/mails.html', 'admin/products/index.html', 'admin/competitors/index.html']) {
    const html = read(p);
    assert.match(html, /<body class="clia-hub clia-admin">/, p);
    assert.match(html, /href="\/shared\/clia-ui\.css"/, p);
    assert.match(html, /<script src="\/shared\/clia-nav\.js"><\/script><script src="\/admin\/admin-shell\.js">/, p);   // 왼쪽 메뉴 = 공용 (2026-12-17)
    assert.doesNotMatch(html, /class="[^"]*\badm-/, p);
    assert.doesNotMatch(html, /<style/, p);   // 화면 안에 새 모양을 만들지 않는다
  }
  // 언어 알약 모양은 허브와 같은 값으로 공용 CSS 에
  const ui = read('shared/clia-ui.css');
  for (const r of ['.clia-hub .tb-lang {', '.clia-hub .tb-corp.has-lang .tb-lang {', '.clia-hub .tb-lang b.on {']) assert.ok(ui.includes(r), r);
});
