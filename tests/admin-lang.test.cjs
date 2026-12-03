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
  assert.match(src, /const LANGS = \{ en: 'English', ko: '한국어' \}/);
  assert.doesNotMatch(src + read('admin/admin.css'), /rtl/);
});

test('admin pages: screen text in English and Korean only', () => {
  for (const p of ['admin/accounts/index.html', 'admin/accounts/mails.html']) {
    const html = read(p);
    assert.deepEqual(dictKeys(html), ['en', 'ko'], p);
    assert.doesNotMatch(html, /'rtl'|[฀-๿]{3}.*:\s*\[|ar:\{|th:\{|de:\{/, p);
  }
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
