// 새 화면은 CLIA css 조각만 (2026-12-03 장혁님: "clia 의 css 에 없는 디자인들은 과감히 빼").
// 화면 안 <style> 과 어드민 css 에는 배치(너비 · 칸 나누기 · 넘침)만 — 색 · 테두리 · 둥글기 · 그림자 · 글꼴은 shared/clia-ui.css 토큰 · 클래스로.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const SCREENS = ['requests/index.html', 'admin/accounts/index.html', 'admin/accounts/mails.html', 'admin/products/index.html', 'admin/competitors/index.html', 'admin/admin.css'];
const LOOK = /(^|[;{\s])(color|background(-color|-image)?|border(-[a-z-]+)?|border-radius|box-shadow|font(-[a-z]+)?|line-height|letter-spacing|text-transform|opacity|gradient)\s*:/i;

test('new screens: page styles are layout only', () => {
  for (const f of SCREENS) {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) continue;
    const src = fs.readFileSync(p, 'utf8');
    const css = (f.endsWith('.css') ? src : [...src.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n')).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const rule of css.split('}')) assert.doesNotMatch(rule, LOOK, `${f}: ${rule.trim()}`);
    if (!f.endsWith('.css')) assert.doesNotMatch(src, /\sstyle="/, `${f}: inline style`);
  }
});
