/**
 * bulk-desc.js — 태국 설명 글(엑셀 칸에서 PDP 이미지 위에 들어가는 요약 글)을 사람이 고친 글로 (2026-12-28, Mhai 검토)
 *
 * 고친 글은 평문 하나로 둔다(작업 행의 descEdit.text). Shopee · TikTok 은 평문 그대로, Lazada 는 요약과 같은 서식의 HTML 로 바꿔 넣는다.
 * 서식은 crawler-py/content_gen/pdp_summary.py plain_text · to_html 과 같다: 첫 줄 제목 · 문단 · 소제목(바로 아래가 • 줄) · • 목록.
 */
const FONT_H = "'LGEIHeadline','LG EI Headline','LGEIText','LINESeedSansTH',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif";
const FONT_B = "'LGEIText','LG EI Text','LINESeedSansTH',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif";
const MAX = 20000;
const BULLET = /^[•\-*]\s+/;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unesc = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h || d ? String.fromCodePoint(Math.min(parseInt(h || d, h ? 16 : 10), 0x10ffff)) : ENT[n.toLowerCase()] ?? m));

/** 저장할 글: 줄 끝 빈칸 · 연속 빈 줄 정리, 이미지 주소 줄은 뺀다 (이미지는 CLIA 가 넣는다).
 *  목록 줄을 지우고 남은 빈 줄(• 줄 사이 · 소제목과 첫 • 줄 사이)도 없앤다 — 소제목은 바로 아래 • 줄로 알아본다 */
function tidy(s) {
  const out = [];
  for (const raw of String(s == null ? '' : s).replace(/\r\n?/g, '\n').split('\n')) {
    const l = raw.trimEnd();
    if (/^\s*https?:\/\/\S+$/.test(l)) continue;
    if (BULLET.test(l.trim())) {
      let k = out.length; while (k && !out[k - 1]) k--;
      if (k > 1 && (BULLET.test(out[k - 1].trim()) || out[k - 1].length <= 60)) out.length = k;
    }
    if (!l && !out[out.length - 1]) continue;
    out.push(l);
  }
  return out.join('\n').trim();
}

function toHtml(text) {
  const L = tidy(text).split('\n'), out = [];
  const h = (t, n, size, mt) => `<h${n} style="font-family:${FONT_H};font-weight:600;font-size:${size}px;line-height:1.4;color:#111111;margin:${mt}px 0 8px 0;">${esc(t)}</h${n}>`;
  let ul = false;
  const close = () => { if (ul) out.push('</ul>'); ul = false; };
  L.forEach((raw, i) => {
    const l = raw.trim();
    if (!l) return;
    if (BULLET.test(l)) {
      if (!ul) out.push('<ul style="margin:0;padding:0 0 0 22px;">');
      ul = true;
      out.push(`<li style="font-family:${FONT_B};font-size:16px;line-height:1.6;color:#333333;margin:0 0 6px 0;">${esc(l.replace(BULLET, ''))}</li>`);
      return;
    }
    close();
    if (i === 0) out.push(h(l, 2, 24, 0));
    else if (BULLET.test((L[i + 1] || '').trim())) out.push(h(l, 3, 18, 16));
    else out.push(`<p style="font-family:${FONT_B};font-size:16px;line-height:1.6;color:#333333;margin:0 0 8px 0;">${esc(l)}</p>`);
  });
  close();
  return `<div class="lg-pdp-summary" style="max-width:1000px;margin:0 auto;padding:24px 20px;box-sizing:border-box;">${out.join('')}</div>`;
}

function toText(html) {
  const out = [];
  for (const [, tag, body] of String(html || '').matchAll(/<(h[1-6]|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const t = unesc(body.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).trim();
    if (!t) continue;
    if (/^li$/i.test(tag)) out.push('• ' + t);
    else { if (out.length) out.push(''); out.push(t); }
  }
  return out.join('\n');
}

module.exports = { toHtml, toText, tidy, MAX };
