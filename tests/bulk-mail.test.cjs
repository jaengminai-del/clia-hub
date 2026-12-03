// 메일 템플릿 (2026-12-02): 로고는 붙인 그림(cid) · 주소는 운영 절대 https · 다크 모드에서도 밝은 바탕 (모든 칸 bgcolor)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mail = require('../bulk-mail');

const job = { id: '0123456789abcdef', status: 'ready', channel: 'shopee', outName: 'shopee.xlsx', check: { skipModels: 1 }, items: [{ status: 'ok' }, { status: 'ok', flags: [{ sev: 'warn' }] }], notify: { lang: 'ko' } };
function withEnv(t, vals) {
  const old = Object.fromEntries(Object.keys(vals).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vals)) { if (v == null) delete process.env[k]; else process.env[k] = v; }
  t.after(() => { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}
const mails = () => [
  ['done', mail.build(job, { base: 'http://127.0.0.1:3001', attached: true })],
  ['failed', mail.build({ ...job, status: 'failed' }, { base: '', admin: ['a@lge.com'] })],
  ['admin', mail.buildAdmin({ ...job, status: 'failed', error: 'x' }, { base: 'http://10.1.2.3:8080' })],
  ['share', mail.buildShare(job, { base: 'http://clia-hub.railway.internal', url: 'http://clia-hub.railway.internal/bulk/s/' + 'A'.repeat(43), lang: 'en', by: 'Jang', expiresAt: Date.UTC(2026, 11, 15), products: 3 })],
];

test('every mail embeds the LG logo as an inline attachment and links only to the public https site', (t) => {
  withEnv(t, { PUBLIC_BASE_URL: null, PUBLIC_BASE: null });
  for (const [name, m] of mails()) {
    assert.equal(m.attachments.length, 1, name);
    const a = m.attachments[0];
    assert.equal(a.content_id, mail.LOGO_CID); assert.equal(a.content_type, 'image/png');
    assert.ok(Buffer.from(a.content, 'base64').subarray(1, 4).toString() === 'PNG', name);
    assert.match(m.html, /<img src="cid:clia-lg-logo"[^>]*alt="LG"[^>]*color:#A50034/, name);   // 그림이 안 뜨면 LG 빨강 글자
    for (const [, u] of m.html.matchAll(/(?:href|src)="([^"]+)"/g)) assert.match(u, /^(https:\/\/clia\.lge-d2c\.com\/|cid:|mailto:)/, `${name}: ${u}`);
    assert.doesNotMatch(m.text, /127\.0\.0\.1|10\.1\.2\.3|railway\.internal|http:\/\//, name);
  }
  // 설정값이 있으면 그 주소 (https 일 때만)
  withEnv(t, { PUBLIC_BASE_URL: 'https://hub.example.com/' });
  assert.match(mail.build(job, { base: 'http://127.0.0.1:3001' }).html, /href="https:\/\/hub\.example\.com\/bulk\/\?job=/);
  withEnv(t, { PUBLIC_BASE_URL: 'http://hub.example.com' });
  assert.match(mail.build(job, { base: '' }).html, /href="https:\/\/clia\.lge-d2c\.com\/bulk\/\?job=/);
});

test('light only, and every cell carries its own background: color-scheme meta, bgcolor on every td, warm-gray table, button', () => {
  for (const [name, m] of mails()) {
    const h = m.html;
    assert.match(h, /<meta name="color-scheme" content="light only">/, name);
    assert.match(h, /<meta name="supported-color-schemes" content="light only">/, name);
    // 2026-12-03 Outlook 다크: <style> 에 색 규칙 없음 (Outlook 이 body 선택자를 div 로 바꿔 글자 칸을 흰 바탕으로 칠했다) — 자세한 검사는 mail-dark.test.cjs
    assert.doesNotMatch(h, /data-ogs[bc]|prefers-color-scheme|!important/, name);
    for (const td of h.match(/<td\b[^>]*>/g)) { assert.match(td, /bgcolor="#[0-9a-fA-F]{6}"/, `${name}: ${td.slice(0, 80)}`); assert.match(td, /background-color:#/, name); }   // 칸마다 배경
    const labels = h.match(/<td bgcolor="#F6F3EB"[^>]*>/g) || [], values = h.match(/<td bgcolor="#FAF9F5"[^>]*>/g) || [];
    assert.ok(labels.length === values.length && (labels.length >= 3 || name === 'failed'), name);   // 실패 메일은 표 없이 버튼 둘
    // 표 바탕 (2026-12-02): 흰 카드 위에서도 보이게 웜 그레이 — 라벨 #F6F3EB · 값 #FAF9F5 · 선 #E6E1D6
    for (const x of labels) { assert.match(x, /background-color:#F6F3EB/); assert.match(x, /color:#5C5B5A/); }
    for (const x of values) { assert.match(x, /background-color:#FAF9F5/); assert.match(x, /border-left:1px solid #E6E1D6/); }
    if (labels.length) assert.match(h, /<table role="presentation"[^>]*bgcolor="#FAF9F5"[^>]*border:1px solid #E6E1D6/, name);
    assert.match(h, /<td bgcolor="#E22825"/, name);   // 버튼: --clia-brand-hover (흰 글자와 4.6:1)
  }
});
