/**
 * bulk-mail.js — 벌크 엑셀 완료 · 실패 알림 메일 (2026-11-19)
 *
 * 내보내기 팝업에서 "완료되면 메일로 알려 주세요" 를 고른 사람에게 보낸다 (lge-d2c.com Resend — bulk-jobs.js 가 보냄).
 *   build(job, { base, attached, lang }) → { subject, html, text }
 *
 * 디자인: D2C Creative Hub 메일 디자인 시스템(contentfactoryhsad-blip/d2c-creativehub lib/studio/emailTheme.ts)을
 * 바탕으로 한다 — 흰 카드, 큰 제목 · 회색 본문, 회색 정보 칸, 8px 빨간 버튼. 머리는 CLIA 화면 상단과 같게
 * (LG 로고 | CLIA Content Hub). 로고는 메일 프로그램이 SVG 를 못 그려서 PNG(shared/assets/lg-logo-mail.png, 3배).
 * 메일 프로그램 제약도 같다: 표로만 배치, 인라인 스타일 + bgcolor, 웹 글꼴 없음, 숨은 미리보기 줄.
 * 2026-12-02 (장혁님 받은 메일 — 로고 깨짐 · 다크 모드에서 표가 투명):
 *   로고는 메일에 붙인 그림(Resend attachments content_id, src="cid:clia-lg-logo") — 외부 그림을 막는 메일 프로그램에서도 보인다.
 *   그림이 아예 안 뜨면 alt 'LG' 가 LG 빨강 굵은 글자로. 링크 · 주소는 늘 운영 절대 https (PUBLIC_BASE_URL, 아니면 https://clia.lge-d2c.com).
 *   보내는 쪽은 build*() 가 주는 attachments 를 같이 보낸다.
 * 2026-12-03 (Outlook 다크 테마에서 제목 · 소개 글이 흰 바탕 흰 글자): <style> 의 색 규칙을 모두 빼고, 글자는 늘 바탕 · 글자색을 함께 가진 칸 안에.
 *   로고 그림에 흰 둥근 바탕. 만료 시각은 받는 사람 법인 시간대(모르면 남은 시간). 아래 「조각들」 머리 글 · mail-darksim.js 참고.
 * 내용은 짧게: 제목 · 한 줄 · 정보 칸 · 버튼 하나, 아래 작은 글 없음. 언어: CLIA 법인 언어 en(영국) · de(독일) · th(태국) · ar(사우디, 오른쪽→왼쪽) + 확인용 ko, 그 밖은 en.
 */

/** emailTheme.ts 의 T (앱 tokens-v2 밝은 테마) 를 그대로 옮김. */
const T = {
  bg: '#fafafa', surface: '#ffffff', fg: '#0a0a0a', fg2: '#171717', muted: '#666666', muted2: '#8f8f8f',
  border: '#eaeaea', accent: '#fd312e', onAccent: '#ffffff', accentWash: '#fff1f0',
  // 2026-12-03 대비 4.5:1 이상 (밝은 · Outlook 다크 둘 다): 버튼 바탕은 clia-ui --clia-brand-hover (#fd312e 는 흰 글자와 3.7:1),
  //   빨간 글자(확인 필요 수)는 LG 빨강, 표 라벨은 --clia-gray-600, 초록 태그는 --clia-ok · --clia-ok-soft
  btn: '#E22825', warn: '#A50034', label: '#5C5B5A', ok: '#23784A', okSoft: '#EAF6EF', line2: '#d4d4d4',
  // 작은따옴표 필수 — style="..." 안에 들어간다. 태국어 메일을 위해 Thai 글꼴을 앞쪽에 둔다.
  font: "'Apple SD Gothic Neo','Pretendard','Noto Sans Thai','Leelawadee UI',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
  mono: "Menlo,Consolas,'Courier New',monospace",
  radiusCard: '16px', radiusPanel: '12px', radiusButton: '8px',
  // CLIA 화면 상단 (shared/clia-ui.css .topbar · .tb-div · .tb-title)
  hdLine: '#E6E1D6', hdTitle: '#262626',
};
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fs = require('fs');
const path = require('path');
// 표 칸 색: 라벨 · 값 · 구분선 — 2026-12-02 피드백: 흰 카드 위에 흰 표라 표가 안 보였다 → CLIA 웜 그레이 (shared/clia-ui.css --clia-gray-50/100/200)
const P = { label: '#F6F3EB', value: '#FAF9F5', line: '#E6E1D6' };

// ── 메일 속 주소: 늘 운영 절대 https (2026-12-02) — 상대 주소 · http · 내부 주소(localhost · *.internal · 사설 IP)면 운영 주소로 ──
const PROD = 'https://clia.lge-d2c.com';
function publicBase(prefer) {
  for (const c of [process.env.PUBLIC_BASE_URL, process.env.PUBLIC_BASE, prefer]) {
    let u; try { u = new URL(String(c || '')); } catch (_) { continue; }
    if (u.protocol !== 'https:') continue;
    if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|\[?::1\]?)/.test(u.hostname) || /\.(internal|local)$/.test(u.hostname)) continue;
    return u.origin;
  }
  return PROD;
}
/** 이미 만든 절대 주소(공유 링크 등)가 내부 · http 면 같은 경로를 운영 주소로 */
function publicUrl(url, prefer) {
  let u; try { u = new URL(String(url || ''), publicBase(prefer)); } catch (_) { return publicBase(prefer); }
  const b = publicBase(prefer);
  if (u.origin !== b && publicBase(u.origin) !== u.origin) return new URL(u.pathname + u.search + u.hash, b).toString();   // 내부 · http → 운영 주소, 경로는 그대로
  return u.toString();
}

// ── 로고: 메일에 붙인 그림 (CID) — 외부 그림을 막아도 보인다. 파일이 없으면 운영 주소의 그림 ──
//   2026-12-03: 그림에 흰 둥근 바탕을 구워 넣었다 (198×96, 화면 66×32) — 다크 모드의 어두운 바탕에서도 회색 「LG」 글자가 보인다
const LOGO_CID = 'clia-lg-logo';
let logoB64 = null;
function logoAttachment() {
  if (logoB64 == null) { try { logoB64 = fs.readFileSync(path.join(__dirname, 'shared', 'assets', 'lg-logo-mail.png')).toString('base64'); } catch (_) { logoB64 = ''; } }
  return logoB64 ? { filename: 'lg-logo.png', content: logoB64, content_type: 'image/png', content_id: LOGO_CID } : null;
}
/** shell 의 logo · 보낼 attachments 를 함께 */
function logoFor(base) {
  const a = logoAttachment();
  return a ? { src: `cid:${LOGO_CID}`, attachments: [a] } : { src: `${publicBase(base)}/shared/assets/lg-logo-mail.png`, attachments: [] };
}

// ── 받는 사람 시각 (2026-12-03): 계정의 소속 법인 시간대 + 약어. 법인을 모르면 「60분」 처럼 남은 시간 ──
const CORP_TZ = { hsad: 'Asia/Seoul', th: 'Asia/Bangkok', sg: 'Asia/Singapore', uk: 'Europe/London', de: 'Europe/Berlin', sa: 'Asia/Riyadh' };
const LOC = { en: 'en-GB', ko: 'ko-KR', th: 'th-TH', de: 'de-DE', ar: 'ar' };
function zoneAbbr(tz, d) {
  const off = (new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' }).formatToParts(d).find((p) => p.type === 'timeZoneName') || {}).value || '';
  const A = { 'Asia/Seoul': 'KST', 'Asia/Bangkok': 'ICT', 'Asia/Singapore': 'SGT', 'Asia/Riyadh': 'AST', 'Europe/London': off === 'GMT+1' ? 'BST' : 'GMT', 'Europe/Berlin': off === 'GMT+2' ? 'CEST' : 'CET' };
  return A[tz] || off;
}
// 남은 시간 (분 · 시간 · 일) — 라벨은 「링크 만료」 대신 「링크 사용 가능」
const REL = {
  en: { lab: 'Link works for', u: (n, k) => `${n} ${{ m: 'minute', h: 'hour', d: 'day' }[k]}${n === 1 ? '' : 's'}` },
  ko: { lab: '링크 사용 가능', u: (n, k) => `${n}${{ m: '분', h: '시간', d: '일' }[k]} 동안` },
  th: { lab: 'ลิงก์ใช้ได้', u: (n, k) => `${n} ${{ m: 'นาที', h: 'ชั่วโมง', d: 'วัน' }[k]}` },
  de: { lab: 'Link gültig für', u: (n, k) => `${n} ${n === 1 ? { m: 'Minute', h: 'Stunde', d: 'Tag' }[k] : { m: 'Minuten', h: 'Stunden', d: 'Tage' }[k]}` },
  ar: { lab: 'الرابط صالح لمدة', u: (n, k) => { const w = { m: ['دقيقة', 'دقيقتان', 'دقائق'], h: ['ساعة', 'ساعتان', 'ساعات'], d: ['يوم', 'يومان', 'أيام'] }[k]; return n === 1 ? w[0] : n === 2 ? w[1] : n <= 10 ? `${n} ${w[2]}` : `${n} ${w[0]}`; } },
};
/** 만료 칸 [라벨, 값] — corp: 받는 사람 계정의 소속 법인 (hsad · th · sg · uk · de · sa). 모르면 남은 시간 */
function expiry(expiresAt, lang, corp, label, now = Date.now()) {
  const L = LOC[lang] ? lang : 'en', d = new Date(expiresAt), tz = CORP_TZ[String(corp || '').toLowerCase()];
  if (tz) {
    const s = new Intl.DateTimeFormat(LOC[L], { timeZone: tz, year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
    return [label, `${s} ${zoneAbbr(tz, d)}`];
  }
  const min = Math.max(1, Math.round((d.getTime() - now) / 60000)), h = Math.round(min / 60);
  const v = min <= 120 ? REL[L].u(min, 'm') : h <= 72 ? REL[L].u(h, 'h') : REL[L].u(Math.round(h / 24), 'd');
  return [REL[L].lab, v];
}

// ── emailTheme.ts 의 조각들 ──
// 다크 모드 (2026-12-03, Outlook 다크 테마에서 제목 · 소개 글이 흰 바탕 흰 글자): 글자와 그 바탕은 늘 함께 바뀌게 —
//   글자는 모두 바탕(bgcolor + background-color)과 글자색(color)을 함께 가진 칸(td · a · span) 바로 안에 둔다. 바탕 없는 글자 div 는 없다.
//   <style> 에는 색을 박는 규칙(!important · 태그 선택자)을 두지 않는다 — Outlook 은 body 선택자를 div 로 바꿔 글자 칸까지 흰 바탕으로 칠했다.
//   밝은 테마만 쓴다고 알리고(color-scheme light only: Apple Mail · iOS 는 그대로 밝게), Outlook · Gmail 처럼 스스로 뒤집는 곳은
//   칸마다 글자 · 바탕이 같이 뒤집혀 읽힌다. 확인: mail-darksim.js (tests/mail-dark.test.cjs — 대비 4.5:1 이상)
const bgc = (c) => `bgcolor="${c}"`, bgs = (c) => `background-color:${c};`;
/** 글자 한 덩이 = 한 칸 (바탕 · 글자색 같이) */
const block = (style, inner, c = T.surface) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" ${bgc(c)} style="${bgs(c)}"><tr><td ${bgc(c)} style="${bgs(c)}font-family:${T.font};${style}">${inner}</td></tr></table>`;
const heading = (s) => block(`font-size:28px;line-height:1.3;font-weight:800;letter-spacing:-0.6px;color:${T.fg};padding-bottom:12px;word-break:keep-all;`, esc(s));
const paragraph = (s) => block(`font-size:15px;line-height:1.7;color:${T.muted};padding-bottom:14px;word-break:keep-all;`, esc(s));
const dataRow = (label, value, color, html, first) => `<tr>
    <td ${bgc(P.label)} style="${bgs(P.label)}padding:11px 18px;border-top:${first ? '0' : `1px solid ${P.line}`};font-family:${T.font};font-size:13px;font-weight:700;letter-spacing:0;color:${T.label};width:40%;vertical-align:top;word-break:keep-all;">${esc(label)}</td>
    <td ${bgc(P.value)} style="${bgs(P.value)}padding:11px 18px;border-top:${first ? '0' : `1px solid ${P.line}`};border-left:1px solid ${P.line};font-family:${T.font};font-size:15px;font-weight:700;color:${color || T.fg};word-break:break-all;">${html ? value : esc(value)}</td>
  </tr>`;
const panel = (rows) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" ${bgc(P.value)} style="margin:10px 0 22px;${bgs(P.value)}border:1px solid ${P.line};border-radius:${T.radiusPanel};border-collapse:separate;overflow:hidden;">
    ${rows}
  </table>`;
const tag = (s) => `<span style="display:inline-block;margin-top:6px;padding:3px 9px;border-radius:999px;${bgs(T.okSoft)}color:${T.ok};font-size:12px;font-weight:700;letter-spacing:0;white-space:nowrap;">✓ ${esc(s)}</span>`;
const btnA = (label, href, pad) => `<a href="${esc(href)}" style="font-family:${T.font};display:inline-block;${bgs(T.btn)}color:${T.onAccent};font-weight:700;font-size:15px;line-height:1;padding:${pad};border-radius:${T.radiusButton};text-decoration:none;">${esc(label)}</a>`;
const button = (label, href) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" ${bgc(T.surface)} style="${bgs(T.surface)}"><tr>
    <td align="center" ${bgc(T.surface)} style="${bgs(T.surface)}padding:10px 0 4px;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr><td ${bgc(T.btn)} style="${bgs(T.btn)}border-radius:${T.radiusButton};">
      ${btnA(label, href, '14px 32px')}
      </td></tr></table>
    </td>
  </tr></table>`;

/** 버튼 두 개 — 빨간 버튼(주) + 테두리 버튼(보조). 칸마다 배경 · 글자색을 함께 */
const buttons = (a, b) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" ${bgc(T.surface)} style="${bgs(T.surface)}"><tr>
    <td align="center" ${bgc(T.surface)} style="${bgs(T.surface)}padding:10px 0 4px;">
      <table role="presentation" cellpadding="0" cellspacing="0" style="display:inline-table;"><tr>
        <td ${bgc(T.btn)} style="${bgs(T.btn)}border-radius:${T.radiusButton};">
          ${btnA(a[0], a[1], '14px 26px')}</td>
        ${b ? `<td ${bgc(T.surface)} style="${bgs(T.surface)}width:8px;font-size:0;line-height:0;">&nbsp;</td>
        <td ${bgc(T.surface)} style="${bgs(T.surface)}border:1px solid ${T.line2};border-radius:${T.radiusButton};">
          <a href="${esc(b[1])}" style="font-family:${T.font};display:inline-block;${bgs(T.surface)}color:${T.fg};font-weight:700;font-size:15px;line-height:1;padding:13px 25px;border-radius:${T.radiusButton};text-decoration:none;">${esc(b[0])}</a></td>` : ''}
      </tr></table>
    </td>
  </tr></table>`;

/** emailTheme.ts 의 shell() 짜임 — 머리는 CLIA 화면 상단, 배지 · 아래 작은 글 없음. */
function shell(o) {
  const S = T.surface;
  return `<!DOCTYPE html>
<html lang="${esc(o.lang)}" dir="${o.lang === 'ar' ? 'rtl' : 'ltr'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light only">
  <meta name="supported-color-schemes" content="light only">
  <title>${esc(o.title)}</title>
  <style>
    :root { color-scheme: light only; supported-color-schemes: light only; }
  </style>
</head>
<body ${bgc(T.bg)} style="margin:0;padding:0;${bgs(T.bg)}color:${T.fg};font-family:${T.font};">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${esc(o.preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" ${bgc(T.bg)} style="${bgs(T.bg)}">
    <tr><td align="center" ${bgc(T.bg)} style="${bgs(T.bg)}padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" ${bgc(T.bg)} style="width:100%;max-width:600px;${bgs(T.bg)}">

        <tr><td ${bgc(S)} style="${bgs(S)}border:1px solid ${T.border};border-bottom:1px solid ${T.hdLine};border-radius:${T.radiusCard} ${T.radiusCard} 0 0;padding:16px 28px;">
          <table role="presentation" cellpadding="0" cellspacing="0" dir="ltr" ${bgc(S)} style="${bgs(S)}"><tr>
            <!-- 로고: 붙인 그림(cid, 흰 둥근 바탕 포함). 그림이 안 뜨면 alt 'LG' 가 LG 빨강 굵은 글자로 (칸 크기 그대로) -->
            <td ${bgc(S)} style="${bgs(S)}vertical-align:middle;line-height:32px;width:66px;height:32px;font-family:Arial,Helvetica,sans-serif;font-size:20px;font-weight:800;color:#A50034;letter-spacing:-0.5px;"><img src="${esc(o.logo)}" width="66" height="32" alt="LG" style="display:block;width:66px;height:32px;border:0;outline:none;text-decoration:none;font-family:Arial,Helvetica,sans-serif;font-size:20px;font-weight:800;color:#A50034;line-height:32px;letter-spacing:-0.5px;"></td>
            <td ${bgc(S)} style="${bgs(S)}width:10px;font-size:0;line-height:0;">&nbsp;</td>
            <td ${bgc(T.hdLine)} style="${bgs(T.hdLine)}width:1px;height:16px;font-size:0;line-height:0;">&nbsp;</td>
            <td ${bgc(S)} style="${bgs(S)}width:14px;font-size:0;line-height:0;">&nbsp;</td>
            <td ${bgc(S)} style="${bgs(S)}vertical-align:middle;font-family:${T.font};font-size:15px;font-weight:700;color:${T.hdTitle};white-space:nowrap;">CLIA Content Hub</td>
          </tr></table>
        </td></tr>

        <tr><td ${bgc(S)} style="${bgs(S)}color:${T.fg};border:1px solid ${T.border};border-top:none;border-radius:0 0 ${T.radiusCard} ${T.radiusCard};padding:34px 32px 30px;font-family:${T.font};${o.lang === 'ar' ? 'direction:rtl;text-align:right;' : ''}" dir="${o.lang === 'ar' ? 'rtl' : 'ltr'}">
          ${o.content}
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

const TX = {
  en: {
    sOk: (ok, rv) => `[CLIA] Bulk Excel ready — ${ok} matched${rv ? ` · ${rv} need review` : ''}`,
    sFail: '[CLIA] Bulk Excel could not be made',
    hOk: 'Your bulk Excel is ready', hFail: 'Your bulk Excel could not be made',
    pOk: 'The finished file is attached to this email.', pBig: 'The file is too large to attach — download it in CLIA.',
    pFail: 'Nothing in your Excel was changed. Open it in CLIA and export again.',
    why: { crawl: 'No product page could be fetched from LG.com.', content: 'The server that makes the description images did not respond.', items: 'None of the selected products could be filled.', upload: 'The uploaded Excel could not be found again.', server: 'An unexpected error happened on the server.' },
    ask: 'Contact the admin',
    mailSub: (id) => `[CLIA] Bulk Excel failed — job ${id}`, mailBody: (id, f) => `Job number: ${id}\nFile: ${f}\n\n`,
    rSkip: 'Left unchanged', rOk: 'Matched SKUs', rRv: 'SKUs needing review', rFile: 'Bulk upload file', att: 'Attached to this email', n: (x) => String(x),
    open: 'Check in CLIA',
  },
  th: {
    sOk: (ok, rv) => `[CLIA] Bulk Excel พร้อมแล้ว — จับคู่ ${ok} SKU${rv ? ` · ต้องตรวจสอบ ${rv}` : ''}`,
    sFail: '[CLIA] สร้าง Bulk Excel ไม่สำเร็จ',
    hOk: 'ไฟล์ Bulk Excel พร้อมแล้ว', hFail: 'สร้างไฟล์ Bulk Excel ไม่สำเร็จ',
    pOk: 'แนบไฟล์ที่เสร็จแล้วมากับอีเมลนี้', pBig: 'ไฟล์ใหญ่เกินกว่าจะแนบได้ — ดาวน์โหลดได้ใน CLIA',
    pFail: 'ไม่มีการเปลี่ยนแปลงใน Excel ของคุณ เปิดใน CLIA แล้วส่งออกอีกครั้ง',
    why: { crawl: 'ดึงหน้าสินค้าจาก LG.com ไม่ได้เลย', content: 'เซิร์ฟเวอร์สร้างรูปรายละเอียดไม่ตอบสนอง', items: 'เติมสินค้าที่เลือกไม่ได้เลย', upload: 'ไม่พบไฟล์ Excel ที่อัปโหลดไว้', server: 'เกิดข้อผิดพลาดที่ไม่คาดคิดบนเซิร์ฟเวอร์' },
    ask: 'ติดต่อผู้ดูแล',
    mailSub: (id) => `[CLIA] Bulk Excel ไม่สำเร็จ — งาน ${id}`, mailBody: (id, f) => `หมายเลขงาน: ${id}\nไฟล์: ${f}\n\n`,
    rSkip: 'คงเดิม', rOk: 'SKU ที่จับคู่ได้', rRv: 'SKU ที่ต้องตรวจสอบ', rFile: 'ชื่อไฟล์ Bulk Upload', att: 'แนบในอีเมลแล้ว', n: (x) => `${x} รายการ`,
    open: 'ตรวจสอบใน CLIA',
  },
  ko: {
    sOk: (ok, rv) => `[CLIA] 벌크 엑셀 완성 — 매칭 ${ok}개${rv ? ` · 확인 필요 ${rv}개` : ''}`,
    sFail: '[CLIA] 벌크 엑셀을 만들지 못했습니다',
    hOk: '벌크 엑셀이 완성됐습니다', hFail: '벌크 엑셀을 만들지 못했습니다',
    pOk: '완성된 파일을 이 메일에 첨부했습니다.', pBig: '파일이 커서 첨부하지 못했습니다. CLIA 에서 받아 주세요.',
    pFail: '엑셀은 바뀌지 않았습니다. CLIA 에서 열어 다시 내보내 주세요.',
    why: { crawl: 'LG.com 에서 제품 페이지를 하나도 가져오지 못했습니다.', content: '설명 이미지를 만드는 서버가 응답하지 않았습니다.', items: '선택한 제품을 하나도 채우지 못했습니다.', upload: '올린 엑셀 파일을 다시 찾지 못했습니다.', server: '서버에서 예상하지 못한 오류가 났습니다.' },
    ask: '담당자에게 문의',
    mailSub: (id) => `[CLIA] 벌크 엑셀 실패 — 작업 ${id}`, mailBody: (id, f) => `작업 번호: ${id}\n파일: ${f}\n\n`,
    rSkip: '원본 유지', rOk: '매칭된 SKU', rRv: '확인 필요한 SKU', rFile: '벌크 업로드 파일명', att: '메일 첨부 완료', n: (x) => `${x}개`,
    open: 'CLIA 확인',
  },
  de: {
    sOk: (ok, rv) => `[CLIA] Bulk-Excel fertig — ${ok} zugeordnet${rv ? ` · ${rv} zu prüfen` : ''}`,
    sFail: '[CLIA] Bulk-Excel konnte nicht erstellt werden',
    hOk: 'Ihre Bulk-Excel ist fertig', hFail: 'Ihre Bulk-Excel konnte nicht erstellt werden',
    pOk: 'Die fertige Datei ist dieser E-Mail angehängt.', pBig: 'Die Datei ist zu groß zum Anhängen — bitte in CLIA herunterladen.',
    pFail: 'Ihre Excel-Datei wurde nicht verändert. Öffnen Sie sie in CLIA und exportieren Sie erneut.',
    why: { crawl: 'Keine Produktseite konnte von LG.com abgerufen werden.', content: 'Der Server für die Beschreibungsbilder hat nicht geantwortet.', items: 'Keines der ausgewählten Produkte konnte befüllt werden.', upload: 'Die hochgeladene Excel-Datei wurde nicht mehr gefunden.', server: 'Auf dem Server ist ein unerwarteter Fehler aufgetreten.' },
    ask: 'Admin kontaktieren',
    mailSub: (id) => `[CLIA] Bulk-Excel fehlgeschlagen — Auftrag ${id}`, mailBody: (id, f) => `Auftragsnummer: ${id}\nDatei: ${f}\n\n`,
    rSkip: 'Unverändert', rOk: 'Zugeordnete SKUs', rRv: 'Zu prüfende SKUs', rFile: 'Bulk-Upload-Datei', att: 'An diese E-Mail angehängt', n: (x) => String(x),
    open: 'In CLIA prüfen',
  },
  ar: {
    sOk: (ok, rv) => `[CLIA] ملف Excel المجمّع جاهز — ${ok} مطابق${rv ? ` · ${rv} للمراجعة` : ''}`,
    sFail: '[CLIA] تعذّر إنشاء ملف Excel المجمّع',
    hOk: 'ملف Excel المجمّع جاهز', hFail: 'تعذّر إنشاء ملف Excel المجمّع',
    pOk: 'الملف الجاهز مرفق بهذا البريد.', pBig: 'الملف أكبر من أن يُرفق — نزّله من CLIA.',
    pFail: 'لم يتغيّر ملف Excel الخاص بك. افتحه في CLIA وصدّره مرة أخرى.',
    why: { crawl: 'تعذّر جلب أي صفحة منتج من LG.com.', content: 'لم يستجب الخادم الذي ينشئ صور الوصف.', items: 'تعذّر ملء أي من المنتجات المحددة.', upload: 'تعذّر العثور على ملف Excel المرفوع.', server: 'حدث خطأ غير متوقع في الخادم.' },
    ask: 'تواصل مع المسؤول',
    mailSub: (id) => `[CLIA] فشل ملف Excel المجمّع — المهمة ${id}`, mailBody: (id, f) => `رقم المهمة: ${id}\nالملف: ${f}\n\n`,
    rSkip: 'دون تغيير', rOk: 'رموز SKU المطابقة', rRv: 'رموز SKU التي تحتاج مراجعة', rFile: 'اسم ملف الرفع المجمّع', att: 'مرفق بهذا البريد', n: (x) => String(x),
    open: 'تحقّق في CLIA',
  },
};

// 실패 이유를 사용자가 알아들을 말로: 전부 크롤 실패 / 전부 생성 실패 / 섞임 / 원본 파일 없음 / 그 밖
function failKind(j) {
  const e = String(j.error || '');
  if (/uploaded file expired/i.test(e)) return 'upload';
  if (/no row could be filled/i.test(e)) {
    if ((j.items || []).some((x) => x.sys) && (j.items || []).every((x) => x.status === 'ok' || x.empty || x.sys)) return 'server';   // 모두 서버 쪽 이유
    const codes = (j.items || []).map((x) => ((x.flags || []).find((f) => f.sev === 'error') || {}).code).filter(Boolean);
    if (codes.length && codes.every((c) => c === 'crawl')) return 'crawl';
    if (codes.length && codes.every((c) => c === 'content')) return 'content';
    return 'items';
  }
  return 'server';
}
const admins = () => String(process.env.BULK_ADMIN_EMAIL || '').split(',').map((x) => x.trim()).filter((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));

// admin: BULK_ADMIN_EMAIL 의 주소들 — 첫 번째가 받는 사람(To), 나머지는 참조(CC)
function build(j, { base = '', attached = false, reviewRequired = false, lang, admin = admins() } = {}) {
  const adm = [].concat(admin || []).filter(Boolean);
  const want = lang || (j.notify && j.notify.lang) || j.lang;
  const L = TX[want] ? want : 'en';
  const t = TX[L];
  const b = publicBase(base);
  const open = `${b}/bulk/?job=${encodeURIComponent(j.id)}&lang=${encodeURIComponent(L)}${j.check ? '&check=1' : ''}`;   // 벌크 Check 작업은 Check 화면으로
  const lg = logoFor(base), logo = lg.src, attachments = lg.attachments;
  const its = j.items || [];
  const needs = (x) => (x.flags || []).some((f) => f.sev !== 'info' && f.sev !== 'sys');   // 서버 쪽 이유(sys)는 '확인 필요'가 아니다 (2026-12-07)
  const rv = its.filter(needs).length;                                   // 확인 필요
  const ok = its.filter((x) => x.status === 'ok' && !needs(x)).length;   // 매칭 완료 — 화면의 세 상태가 겹치지 않게 확인 필요는 뺀다

  if (j.status !== 'ready') {
    // 짧게: 제목 · 한 줄 · [CLIA 확인] [담당자에게 문의] (담당자 주소가 있을 때만)
    const addr = (x) => encodeURIComponent(x).replace(/%40/g, '@').replace(/%2C/g, ',');   // @ · , 는 그대로 (메일 앱 호환)
    const cc = adm.length > 1 ? `cc=${addr(adm.slice(1).join(','))}&` : '';
    const ask = adm.length ? [t.ask, `mailto:${addr(adm[0])}?${cc}subject=${encodeURIComponent(t.mailSub(j.id))}&body=${encodeURIComponent(t.mailBody(j.id, j.outName || ''))}`] : null;
    const content = `${heading(t.hFail)}${paragraph(t.pFail)}${buttons([t.open, open], ask)}`;
    return {
      subject: t.sFail,
      html: shell({ lang: L, title: t.sFail, logo, preheader: t.pFail, content }), attachments,
      text: [t.hFail, '', t.pFail, '', `${t.open}: ${open}`, ...(adm.length ? [`${t.ask}: ${adm[0]}${adm.length > 1 ? ` (cc ${adm.slice(1).join(', ')})` : ''}`] : [])].join('\n'),
    };
  }
  const reviewText = {
    ko: '엑셀을 받으려면 CLIA에서 검수를 마쳐 주세요.',
    en: 'Finish reviewing the PDPs in CLIA to download the Excel file.',
    th: 'ตรวจสอบ PDP ใน CLIA ให้เสร็จเพื่อดาวน์โหลดไฟล์ Excel',
    de: 'Schließen Sie die PDP-Prüfung in CLIA ab, um die Excel-Datei herunterzuladen.',
    ar: 'أكمل مراجعة صفحات التفاصيل في CLIA لتنزيل ملف Excel.',
  };
  const p = reviewRequired ? reviewText[L] : attached ? t.pOk : t.pBig;
  // 표: 매칭된 SKU → 확인 필요한 SKU → 벌크 업로드 파일명 (메일에 첨부했으면 "메일 첨부 완료")
  const file = `${esc(j.outName || '')}${attached ? `<br>${tag(t.att)}` : ''}`;
  const skip = j.check ? j.check.skipModels || 0 : null;   // 벌크 Check: 라이브 아닌 제품(모델) 수 — 화면 완료 화면과 같은 숫자
  const rows = dataRow(t.rOk, t.n(ok), T.fg, false, true) + dataRow(t.rRv, t.n(rv), rv ? T.warn : T.fg) + (skip != null ? dataRow(t.rSkip, t.n(skip), T.fg) : '') + dataRow(t.rFile, file, T.fg, true);
  const title = reviewRequired ? reviewText[L] : t.hOk;
  const content = `${heading(title)}${reviewRequired ? '' : paragraph(p)}${panel(rows)}${button(t.open, open)}`;
  const subject = reviewRequired ? title : t.sOk(ok, rv);
  return {
    subject,
    html: shell({ lang: L, title: subject, logo, preheader: `${p} ${t.rOk} ${t.n(ok)} · ${t.rRv} ${t.n(rv)}`, content }), attachments,
    text: [title, '', ...(reviewRequired ? [] : [p, '']), `${t.rOk}: ${t.n(ok)}`, `${t.rRv}: ${t.n(rv)}`, ...(skip != null ? [`${t.rSkip}: ${t.n(skip)}`] : []), `${t.rFile}: ${j.outName || ''}${attached ? ` (${t.att})` : ''}`, '', `${t.open}: ${open}`].join('\n'),
  };
}

// ── 담당자 알림 (작업이 실패하면 자동으로) — 원인을 찾는 데 필요한 것만 ──
function buildAdmin(j, { base = '', lang = process.env.BULK_ADMIN_LANG || 'en' } = {}) {
  const ko = lang === 'ko';
  const b = publicBase(base);
  const open = `${b}/bulk/?job=${encodeURIComponent(j.id)}&lang=${ko ? 'ko' : 'en'}`;
  const lg = logoFor(base), logo = lg.src;
  const its = j.items || [];
  const bad = its.filter((x) => x.status === 'failed');
  const firstErr = (bad.find((x) => x.error) || {}).error || '';
  const L = ko ? { h: '벌크 엑셀 작업이 실패했습니다', p: '사용자가 결과 파일을 받지 못했습니다. 원인을 확인해 주세요.', who: '요청자', none: '메일 알림 신청 안 함', job: '작업 번호', ch: '채널', file: '파일', kind: '분류', err: '오류', items: '제품', first: '첫 실패 내용', open: '작업 열기', s: `[CLIA 담당자] 벌크 엑셀 실패 — ${j.id}` }
    : { h: 'A bulk Excel job failed', p: 'The user did not get a result file. Please check the cause.', who: 'Requester', none: 'no mail requested', job: 'Job number', ch: 'Channel', file: 'File', kind: 'Kind', err: 'Error', items: 'Products', first: 'First failure', open: 'Open job', s: `[CLIA admin] Bulk Excel failed — ${j.id}` };
  const kind = failKind(j);
  const facts = [[L.who, (j.notify && j.notify.email) || L.none], [L.job, j.id], [L.ch, j.channel === 'lazada' ? 'Lazada' : j.channel === 'tiktok' ? 'TikTok Shop' : 'Shopee'], [L.file, j.outName || ''],
    [L.kind, (TX[ko ? 'ko' : 'en'].why || {})[kind] || kind], [L.err, j.error || ''], [L.items, `${bad.length} / ${its.length} failed`], ...(firstErr ? [[L.first, firstErr.slice(0, 300)]] : [])];
  const rows = facts.map(([k, v], i) => dataRow(k, v, T.fg, false, i === 0)).join('');
  return {
    subject: L.s,
    html: shell({ lang: ko ? 'ko' : 'en', title: L.s, logo, preheader: `${kind} · ${j.error || ''}`, content: `${heading(L.h)}${paragraph(L.p)}${panel(rows)}${button(L.open, open)}` }), attachments: lg.attachments,
    text: [L.h, '', L.p, '', ...facts.map(([k, v]) => `${k}: ${v}`), '', `${L.open}: ${open}`].join('\n'),
  };
}

// ── 공유 링크 메일 (2026-12-01, bulk-share.js): 짧게 — 제목 · 한 줄 · 정보 칸(작업 · 제품 수 · 만료 · 보낸 사람) · 버튼 하나 ──
const SHARE_TX = {
  en: { s: 'PDP review request', p: (by) => (by ? `${by} asked you to review these PDPs.` : 'You’ve been asked to review these PDPs.'), job: 'Job', n: 'Products', exp: 'Link expires', from: 'From', open: 'Open review', loc: 'en-GB' },
  ko: { s: 'PDP 검토 요청', p: (by) => (by ? `${by} 님이 PDP 검토를 요청했어요.` : 'PDP 검토 요청이 왔어요.'), job: '작업', n: '제품 수', exp: '링크 만료', from: '보낸 사람', open: '검토 열기', loc: 'ko-KR' },
  th: { s: 'คำขอตรวจสอบ PDP', p: (by) => (by ? `${by} ขอให้คุณตรวจสอบ PDP เหล่านี้` : 'มีคำขอให้คุณตรวจสอบ PDP เหล่านี้'), job: 'งาน', n: 'สินค้า', exp: 'ลิงก์หมดอายุ', from: 'จาก', open: 'เปิดการตรวจสอบ', loc: 'th-TH' },
  de: { s: 'PDP-Prüfanfrage', p: (by) => (by ? `${by} bittet Sie, diese PDPs zu prüfen.` : 'Sie wurden gebeten, diese PDPs zu prüfen.'), job: 'Auftrag', n: 'Produkte', exp: 'Link gültig bis', from: 'Von', open: 'Prüfung öffnen', loc: 'de-DE' },
  ar: { s: 'طلب مراجعة صفحات المنتجات', p: (by) => (by ? `طلب منك ${by} مراجعة صفحات المنتجات هذه.` : 'طُلب منك مراجعة صفحات المنتجات هذه.'), job: 'المهمة', n: 'المنتجات', exp: 'ينتهي الرابط في', from: 'من', open: 'فتح المراجعة', loc: 'ar' },
};
// corp (2026-12-03): 받는 사람 계정의 소속 법인 — 만료 시각을 그 시간대로. 모르면 남은 날 수
function buildShare(j, { base = '', url, lang, by = '', expiresAt, products = 0, corp = '' } = {}) {
  const L = SHARE_TX[lang] ? lang : 'en', t = SHARE_TX[L];
  const u = publicUrl(url, base);
  const link = `${u}${u.includes('?') ? '&' : '?'}lang=${encodeURIComponent(L)}`;
  const lg = logoFor(base);
  const [expL, day] = expiry(expiresAt, L, corp, t.exp);
  const name = String(j.outName || j.fileName || '').slice(0, 150), who = String(by || '').slice(0, 80);
  const rows = dataRow(t.job, name, T.fg, false, true) + dataRow(t.n, String(products)) + dataRow(expL, day) + (who ? dataRow(t.from, who) : '');
  const content = `${heading(t.s)}${paragraph(t.p(who))}${panel(rows)}${button(t.open, link)}`;
  return {
    subject: t.s,
    html: shell({ lang: L, title: t.s, logo: lg.src, preheader: t.p(who), content }), attachments: lg.attachments,
    text: [t.s, '', t.p(who), '', `${t.job}: ${name}`, `${t.n}: ${products}`, `${expL}: ${day}`, ...(who ? [`${t.from}: ${who}`] : []), '', `${t.open}: ${link}`].join('\n'),
  };
}

// 계정 (2026-12-02, auth/): 비밀번호 재설정 · 초대(비밀번호 정하기) 링크 — 한 번 쓰면 끝 · 만료
const AUTH_TX = {
  en: { loc: 'en-GB', resetS: 'Reset your CLIA password', resetP: (n) => `Hi ${n}, use the button below to set a new password. The link works once.`, inviteS: 'Your CLIA account is ready', inviteP: (n) => `Hi ${n}, set your password to start using CLIA. The link works once.`, go: 'Set password', exp: 'Link expires', acc: 'Account', joinS: "You're invited to CLIA", joinP: (by, role) => `${by ? by + ' invited you' : 'You are invited'} to CLIA as ${role}. Open the invite, enter your name, team and corporation, and set your password. The link works once.`, joinGo: 'Accept invite', role: 'Access · Role' },
  ko: { loc: 'ko-KR', resetS: 'CLIA 비밀번호 재설정', resetP: (n) => `${n}님, 아래 버튼으로 새 비밀번호를 정해 주세요. 링크는 한 번만 쓸 수 있어요.`, inviteS: 'CLIA 계정이 준비됐어요', inviteP: (n) => `${n}님, 비밀번호를 정하면 CLIA를 쓸 수 있어요. 링크는 한 번만 쓸 수 있어요.`, go: '비밀번호 정하기', exp: '링크 만료', acc: '계정', joinS: 'CLIA 초대가 왔어요', joinP: (by, role) => `${by ? by + '님이 ' : ''}CLIA ${role} 역할로 초대했어요. 초대를 열어 이름 · 팀 · 소속을 적고 비밀번호를 정하면 바로 쓸 수 있어요. 링크는 한 번만 쓸 수 있어요.`, joinGo: '초대 받기', role: '권한 · 역할' },
  th: { loc: 'th-TH', resetS: 'รีเซ็ตรหัสผ่าน CLIA', resetP: (n) => `สวัสดี ${n} ใช้ปุ่มด้านล่างเพื่อตั้งรหัสผ่านใหม่ ลิงก์ใช้ได้ครั้งเดียว`, inviteS: 'บัญชี CLIA ของคุณพร้อมแล้ว', inviteP: (n) => `สวัสดี ${n} ตั้งรหัสผ่านเพื่อเริ่มใช้ CLIA ลิงก์ใช้ได้ครั้งเดียว`, go: 'ตั้งรหัสผ่าน', exp: 'ลิงก์หมดอายุ', acc: 'บัญชี', joinS: 'คุณได้รับคำเชิญเข้าใช้ CLIA', joinP: (by, role) => `${by ? by + ' เชิญคุณ' : 'คุณได้รับเชิญ'}เข้าใช้ CLIA ในบทบาท ${role} เปิดคำเชิญ ใส่ชื่อ ทีม และบริษัท แล้วตั้งรหัสผ่าน ลิงก์ใช้ได้ครั้งเดียว`, joinGo: 'รับคำเชิญ', role: 'สิทธิ์ · บทบาท' },
  de: { loc: 'de-DE', resetS: 'CLIA-Passwort zurücksetzen', resetP: (n) => `Hallo ${n}, mit dem Button legen Sie ein neues Passwort fest. Der Link funktioniert einmal.`, inviteS: 'Ihr CLIA-Konto ist bereit', inviteP: (n) => `Hallo ${n}, legen Sie Ihr Passwort fest, um CLIA zu nutzen. Der Link funktioniert einmal.`, go: 'Passwort festlegen', exp: 'Link gültig bis', acc: 'Konto', joinS: 'Einladung zu CLIA', joinP: (by, role) => `${by ? by + ' hat Sie' : 'Sie wurden'} als ${role} zu CLIA eingeladen. Öffnen Sie die Einladung, geben Sie Name, Team und Gesellschaft ein und legen Sie Ihr Passwort fest. Der Link funktioniert einmal.`, joinGo: 'Einladung annehmen', role: 'Zugriff · Rolle' },
  ar: { loc: 'ar', resetS: 'إعادة تعيين كلمة مرور CLIA', resetP: (n) => `مرحبًا ${n}، استخدم الزر أدناه لتعيين كلمة مرور جديدة. يعمل الرابط مرة واحدة.`, inviteS: 'حساب CLIA جاهز', inviteP: (n) => `مرحبًا ${n}، عيّن كلمة المرور لبدء استخدام CLIA. يعمل الرابط مرة واحدة.`, go: 'تعيين كلمة المرور', exp: 'ينتهي الرابط', acc: 'الحساب', joinS: 'دعوة إلى CLIA', joinP: (by, role) => `${by ? 'دعاك ' + by : 'تمت دعوتك'} إلى CLIA بدور ${role}. افتح الدعوة وأدخل اسمك وفريقك وشركتك وعيّن كلمة المرور. يعمل الرابط مرة واحدة.`, joinGo: 'قبول الدعوة', role: 'الصلاحية · الدور' },
};
// kind 'join' (2026-12-02): 관리자 초대 — 받는 사람이 이름 · 팀 · 소속과 비밀번호를 직접 적는다. role · by: 표시 글 (역할 이름 · 초대한 사람)
// corp (2026-12-03): 받는 사람 계정의 소속 법인 (hsad · th · sg · uk · de · sa) — 만료 시각을 그 시간대 + 약어로 (예전엔 UTC). 모르면 「60분」
function buildAuthLink({ kind = 'reset', name = '', email = '', url, expiresAt, lang, base = '', role = '', by = '', corp = '' } = {}) {
  const L = AUTH_TX[lang] ? lang : 'en', t = AUTH_TX[L], inv = kind === 'invite', join = kind === 'join';
  const link = publicUrl(url, base), lg = logoFor(base);
  const [expL, day] = expiry(expiresAt, L, corp, t.exp);
  if (join) {
    const s = t.joinS, p = t.joinP(String(by).slice(0, 80), String(role).slice(0, 80));
    const rows = dataRow(t.acc, String(email).slice(0, 254), T.fg, false, true) + (role ? dataRow(t.role, String(role).slice(0, 80)) : '') + dataRow(expL, day);
    return { subject: s, html: shell({ lang: L, title: s, logo: lg.src, preheader: p, content: `${heading(s)}${paragraph(p)}${panel(rows)}${button(t.joinGo, link)}` }), attachments: lg.attachments,
      text: [s, '', p, '', `${t.acc}: ${email}`, ...(role ? [`${t.role}: ${role}`] : []), `${expL}: ${day}`, '', `${t.joinGo}: ${link}`].join('\n') };
  }
  const s = inv ? t.inviteS : t.resetS, p = (inv ? t.inviteP : t.resetP)(String(name).slice(0, 80));
  const content = `${heading(s)}${paragraph(p)}${panel(dataRow(t.acc, String(email).slice(0, 254), T.fg, false, true) + dataRow(expL, day))}${button(t.go, link)}`;
  return { subject: s, html: shell({ lang: L, title: s, logo: lg.src, preheader: p, content }), attachments: lg.attachments,
    text: [s, '', p, '', `${t.acc}: ${email}`, `${expL}: ${day}`, '', `${t.go}: ${link}`].join('\n') };
}

// 가입 메일 인증 코드 (6자리 · 10분)
const CODE_TX = {
  en: { s: 'Your CLIA verification code', p: 'Enter this code on the CLIA sign-up page. It expires in 10 minutes.', c: 'Code', acc: 'Email', ps: 'Your CLIA code to change your password', pp: 'Enter this code on the CLIA change password page. It expires in 10 minutes. If you did not ask for it, ignore this email: your password stays the same.' },
  ko: { s: 'CLIA 메일 인증 코드', p: 'CLIA 가입 화면에 이 코드를 넣어 주세요. 10분 뒤 만료돼요.', c: '인증 코드', acc: '메일', ps: 'CLIA 비밀번호 변경 인증 코드', pp: 'CLIA 비밀번호 바꾸기 화면에 이 코드를 넣어 주세요. 10분 뒤 만료돼요. 요청하지 않았다면 이 메일은 무시해 주세요. 비밀번호는 그대로예요.' },
  th: { s: 'รหัสยืนยัน CLIA ของคุณ', p: 'ใส่รหัสนี้ในหน้าสมัคร CLIA รหัสหมดอายุใน 10 นาที', c: 'รหัส', acc: 'อีเมล', ps: 'รหัสสำหรับเปลี่ยนรหัสผ่าน CLIA', pp: 'ใส่รหัสนี้ในหน้าเปลี่ยนรหัสผ่าน CLIA รหัสหมดอายุใน 10 นาที หากคุณไม่ได้ขอ ไม่ต้องทำอะไร รหัสผ่านยังเหมือนเดิม' },
  de: { s: 'Ihr CLIA-Bestätigungscode', p: 'Geben Sie diesen Code auf der CLIA-Registrierungsseite ein. Er läuft nach 10 Minuten ab.', c: 'Code', acc: 'E-Mail', ps: 'Ihr CLIA-Code zum Ändern des Passworts', pp: 'Geben Sie diesen Code auf der CLIA-Seite „Passwort ändern“ ein. Er läuft nach 10 Minuten ab. Wenn Sie das nicht angefordert haben, ignorieren Sie diese E-Mail: Ihr Passwort bleibt gleich.' },
  ar: { s: 'رمز التحقق من CLIA', p: 'أدخل هذا الرمز في صفحة التسجيل في CLIA. ينتهي بعد 10 دقائق.', c: 'الرمز', acc: 'البريد الإلكتروني', ps: 'رمز تغيير كلمة مرور CLIA', pp: 'أدخل هذا الرمز في صفحة تغيير كلمة المرور في CLIA. ينتهي بعد 10 دقائق. إذا لم تطلبه فتجاهل هذا البريد: تبقى كلمة المرور كما هي.' },
};
function buildAuthCode({ code, email = '', expiresAt, lang, base = '', purpose = 'signup' } = {}) {
  const L = CODE_TX[lang] ? lang : 'en', t0 = CODE_TX[L], lg = logoFor(base);
  const t = purpose === 'password' ? { ...t0, s: t0.ps, p: t0.pp } : t0;   // 비밀번호 바꾸기 코드 (2026-12-02)
  const big = block(`font-size:36px;line-height:1.2;font-weight:800;letter-spacing:8px;color:${T.fg};padding:4px 0 18px;`, esc(code));
  const content = `${heading(t.s)}${paragraph(t.p)}${big}${panel(dataRow(t.acc, String(email).slice(0, 254), T.fg, false, true))}`;
  void expiresAt;
  return { subject: t.s, html: shell({ lang: L, title: t.s, logo: lg.src, preheader: `${t.c}: ${code}`, content }), attachments: lg.attachments, text: [t.s, '', `${t.c}: ${code}`, '', t.p].join('\n') };
}

// 계정 메일 (2026-12-02): 가입 접수 · 새 가입(관리자에게) · 승인 · 거절 · 중지 · 다시 활성 · 권한 · 역할 · 법인 바뀜(2026-12-03) · 관리자가 만든 계정 · 임시 비밀번호 · 비밀번호 바뀜.
//   (인증 코드 · 비밀번호 재설정 링크 · 초대 링크는 위 buildAuthCode · buildAuthLink.) 비밀번호는 메일에 넣지 않는다 — 임시 비밀번호는 관리자가 직접 전한다
const ACC_TX = {
  en: { email: 'Email (ID)', corp: 'Corporation', team: 'Team', role: 'Access · Role', access: 'Corporation access', name: 'Name', all: 'All corporations', signIn: 'Sign in to CLIA', review: 'Review sign-ups', reset: 'Reset password',
    signup_received: { s: 'We received your CLIA sign-up', p: (o) => `Hi ${o.name}, an admin will review your request and set your role. We will email you when your account is ready.` },
    signup_admin: { s: (o) => `New CLIA sign-up: ${o.name}`, p: (o) => `${o.name} asked for a CLIA account. Review it and set the role and corporation access.` },
    approved: { s: 'Your CLIA account is approved', p: (o) => `Hi ${o.name}, your account is ready. Sign in with your email and password.` },
    rejected: { s: 'Your CLIA sign-up was not approved', p: (o) => `Hi ${o.name}, an admin did not approve this sign-up. If you think this is a mistake, contact your CLIA admin.` },
    suspended: { s: 'Your CLIA account is suspended', p: (o) => `Hi ${o.name}, you can no longer sign in to CLIA. Contact your CLIA admin if you need access.` },
    activated: { s: 'Your CLIA account is active again', p: (o) => `Hi ${o.name}, you can sign in to CLIA again.` },
    access_changed: { s: 'Your CLIA access changed', p: (o) => `Hi ${o.name}, ${o.by || 'an admin'} changed your access in CLIA. It applies from your next sign-in.` },
    created: { s: 'A CLIA account was created for you', p: (o) => `Hi ${o.name}, ${o.by || 'an admin'} created your CLIA account. They will give you a temporary password. You will set your own password when you first sign in.` },
    temp_password: { s: 'Your CLIA password was reset by an admin', p: (o) => `Hi ${o.name}, ${o.by || 'an admin'} gave you a temporary password. You will set a new password when you sign in.` },
    password_changed: { s: 'Your CLIA password was changed', p: (o) => `Hi ${o.name}, the password for your CLIA account was just changed. If this was not you, reset your password now and tell your CLIA admin.` } },
  ko: { email: '메일 (ID)', corp: '소속 법인', team: '팀', role: '권한 · 역할', access: '볼 수 있는 법인', name: '이름', all: '모든 법인', signIn: 'CLIA 로그인', review: '가입 신청 보기', reset: '비밀번호 재설정',
    signup_received: { s: 'CLIA 가입 신청을 받았어요', p: (o) => `${o.name}님, 관리자가 확인하고 역할을 정하면 메일로 알려 드릴게요.` },
    signup_admin: { s: (o) => `CLIA 새 가입 신청: ${o.name}`, p: (o) => `${o.name}님이 CLIA 계정을 신청했어요. 확인하고 역할과 볼 수 있는 법인을 정해 주세요.` },
    approved: { s: 'CLIA 계정이 승인됐어요', p: (o) => `${o.name}님, 이제 메일과 비밀번호로 로그인할 수 있어요.` },
    rejected: { s: 'CLIA 가입이 승인되지 않았어요', p: (o) => `${o.name}님, 관리자가 이 가입을 승인하지 않았어요. 잘못된 것 같으면 CLIA 관리자에게 문의해 주세요.` },
    suspended: { s: 'CLIA 계정이 중지됐어요', p: (o) => `${o.name}님, 이제 CLIA에 로그인할 수 없어요. 필요하면 CLIA 관리자에게 문의해 주세요.` },
    activated: { s: 'CLIA 계정을 다시 쓸 수 있어요', p: (o) => `${o.name}님, 다시 CLIA에 로그인할 수 있어요.` },
    access_changed: { s: 'CLIA 권한이 바뀌었어요', p: (o) => `${o.name}님, ${o.by ? o.by + '님이' : '관리자가'} CLIA 권한을 바꿨어요. 다음 로그인부터 적용돼요.` },
    created: { s: 'CLIA 계정이 만들어졌어요', p: (o) => `${o.name}님, ${o.by || '관리자'}님이 CLIA 계정을 만들었어요. 임시 비밀번호는 관리자가 직접 알려 드려요. 처음 로그인할 때 비밀번호를 새로 정해요.` },
    temp_password: { s: '관리자가 CLIA 비밀번호를 초기화했어요', p: (o) => `${o.name}님, ${o.by || '관리자'}님이 임시 비밀번호를 만들었어요. 로그인하면 새 비밀번호를 정해요.` },
    password_changed: { s: 'CLIA 비밀번호가 바뀌었어요', p: (o) => `${o.name}님, CLIA 계정의 비밀번호가 방금 바뀌었어요. 직접 바꾼 게 아니라면 바로 비밀번호를 재설정하고 CLIA 관리자에게 알려 주세요.` } },
  th: { email: 'อีเมล (ID)', corp: 'บริษัท', team: 'ทีม', role: 'สิทธิ์ · บทบาท', access: 'บริษัทที่เข้าถึงได้', name: 'ชื่อ', all: 'ทุกบริษัท', signIn: 'เข้าสู่ระบบ CLIA', review: 'ดูคำขอสมัคร', reset: 'รีเซ็ตรหัสผ่าน',
    signup_received: { s: 'เราได้รับคำขอสมัคร CLIA แล้ว', p: (o) => `สวัสดี ${o.name} ผู้ดูแลจะตรวจสอบและกำหนดบทบาท เราจะแจ้งทางอีเมลเมื่อบัญชีพร้อม` },
    signup_admin: { s: (o) => `คำขอสมัคร CLIA ใหม่: ${o.name}`, p: (o) => `${o.name} ขอบัญชี CLIA โปรดตรวจสอบและกำหนดบทบาทและบริษัทที่เข้าถึงได้` },
    approved: { s: 'บัญชี CLIA ของคุณได้รับอนุมัติแล้ว', p: (o) => `สวัสดี ${o.name} บัญชีพร้อมแล้ว เข้าสู่ระบบด้วยอีเมลและรหัสผ่าน` },
    rejected: { s: 'คำขอสมัคร CLIA ไม่ได้รับอนุมัติ', p: (o) => `สวัสดี ${o.name} ผู้ดูแลไม่ได้อนุมัติคำขอนี้ หากคิดว่าผิดพลาดโปรดติดต่อผู้ดูแล CLIA` },
    suspended: { s: 'บัญชี CLIA ของคุณถูกระงับ', p: (o) => `สวัสดี ${o.name} คุณไม่สามารถเข้าสู่ระบบ CLIA ได้แล้ว โปรดติดต่อผู้ดูแล CLIA หากต้องการเข้าถึง` },
    activated: { s: 'บัญชี CLIA ของคุณใช้งานได้อีกครั้ง', p: (o) => `สวัสดี ${o.name} คุณเข้าสู่ระบบ CLIA ได้อีกครั้งแล้ว` },
    access_changed: { s: 'สิทธิ์ CLIA ของคุณเปลี่ยนแล้ว', p: (o) => `สวัสดี ${o.name} ${o.by || 'ผู้ดูแล'} เปลี่ยนสิทธิ์ของคุณใน CLIA มีผลตั้งแต่การเข้าสู่ระบบครั้งถัดไป` },
    created: { s: 'สร้างบัญชี CLIA ให้คุณแล้ว', p: (o) => `สวัสดี ${o.name} ${o.by || 'ผู้ดูแล'} สร้างบัญชี CLIA ให้คุณ ผู้ดูแลจะแจ้งรหัสผ่านชั่วคราว คุณจะตั้งรหัสผ่านของตัวเองเมื่อเข้าสู่ระบบครั้งแรก` },
    temp_password: { s: 'ผู้ดูแลรีเซ็ตรหัสผ่าน CLIA ของคุณ', p: (o) => `สวัสดี ${o.name} ${o.by || 'ผู้ดูแล'} ตั้งรหัสผ่านชั่วคราวให้ คุณจะตั้งรหัสผ่านใหม่เมื่อเข้าสู่ระบบ` },
    password_changed: { s: 'รหัสผ่าน CLIA ของคุณถูกเปลี่ยน', p: (o) => `สวัสดี ${o.name} รหัสผ่านบัญชี CLIA เพิ่งถูกเปลี่ยน หากไม่ใช่คุณ โปรดรีเซ็ตรหัสผ่านทันทีและแจ้งผู้ดูแล CLIA` } },
  de: { email: 'E-Mail (ID)', corp: 'Unternehmen', team: 'Team', role: 'Zugriff · Rolle', access: 'Zugriff auf Gesellschaften', name: 'Name', all: 'Alle Gesellschaften', signIn: 'Bei CLIA anmelden', review: 'Registrierungen prüfen', reset: 'Passwort zurücksetzen',
    signup_received: { s: 'Ihre CLIA-Registrierung ist eingegangen', p: (o) => `Hallo ${o.name}, ein Admin prüft Ihre Anfrage und legt Ihre Rolle fest. Wir schreiben Ihnen, sobald Ihr Konto bereit ist.` },
    signup_admin: { s: (o) => `Neue CLIA-Registrierung: ${o.name}`, p: (o) => `${o.name} möchte ein CLIA-Konto. Bitte prüfen und Rolle sowie Zugriff festlegen.` },
    approved: { s: 'Ihr CLIA-Konto ist freigegeben', p: (o) => `Hallo ${o.name}, Ihr Konto ist bereit. Melden Sie sich mit E-Mail und Passwort an.` },
    rejected: { s: 'Ihre CLIA-Registrierung wurde nicht freigegeben', p: (o) => `Hallo ${o.name}, ein Admin hat diese Registrierung nicht freigegeben. Bei einem Irrtum wenden Sie sich an Ihren CLIA-Admin.` },
    suspended: { s: 'Ihr CLIA-Konto ist gesperrt', p: (o) => `Hallo ${o.name}, Sie können sich nicht mehr bei CLIA anmelden. Wenden Sie sich bei Bedarf an Ihren CLIA-Admin.` },
    activated: { s: 'Ihr CLIA-Konto ist wieder aktiv', p: (o) => `Hallo ${o.name}, Sie können sich wieder bei CLIA anmelden.` },
    access_changed: { s: 'Ihr CLIA-Zugriff wurde geändert', p: (o) => `Hallo ${o.name}, ${o.by || 'ein Admin'} hat Ihren Zugriff in CLIA geändert. Das gilt ab Ihrer nächsten Anmeldung.` },
    created: { s: 'Für Sie wurde ein CLIA-Konto erstellt', p: (o) => `Hallo ${o.name}, ${o.by || 'ein Admin'} hat Ihr CLIA-Konto erstellt und gibt Ihnen ein vorläufiges Passwort. Bei der ersten Anmeldung legen Sie Ihr eigenes fest.` },
    temp_password: { s: 'Ein Admin hat Ihr CLIA-Passwort zurückgesetzt', p: (o) => `Hallo ${o.name}, ${o.by || 'ein Admin'} hat Ihnen ein vorläufiges Passwort gegeben. Bei der Anmeldung legen Sie ein neues fest.` },
    password_changed: { s: 'Ihr CLIA-Passwort wurde geändert', p: (o) => `Hallo ${o.name}, das Passwort Ihres CLIA-Kontos wurde gerade geändert. Falls Sie das nicht waren, setzen Sie es sofort zurück und informieren Sie Ihren CLIA-Admin.` } },
  ar: { email: 'البريد الإلكتروني (المعرّف)', corp: 'الشركة', team: 'الفريق', role: 'الصلاحية · الدور', access: 'الشركات المسموح بها', name: 'الاسم', all: 'كل الشركات', signIn: 'تسجيل الدخول إلى CLIA', review: 'مراجعة طلبات التسجيل', reset: 'إعادة تعيين كلمة المرور',
    signup_received: { s: 'استلمنا طلب تسجيلك في CLIA', p: (o) => `مرحبًا ${o.name}، سيراجع المسؤول طلبك ويحدد دورك، وسنراسلك عندما يكون حسابك جاهزًا.` },
    signup_admin: { s: (o) => `طلب تسجيل جديد في CLIA: ${o.name}`, p: (o) => `طلب ${o.name} حسابًا في CLIA. راجعه وحدد الدور والشركات المسموح بها.` },
    approved: { s: 'تمت الموافقة على حسابك في CLIA', p: (o) => `مرحبًا ${o.name}، حسابك جاهز. سجّل الدخول ببريدك وكلمة المرور.` },
    rejected: { s: 'لم تتم الموافقة على تسجيلك في CLIA', p: (o) => `مرحبًا ${o.name}، لم يوافق المسؤول على هذا التسجيل. إذا كان هذا خطأ فتواصل مع مسؤول CLIA.` },
    suspended: { s: 'تم إيقاف حسابك في CLIA', p: (o) => `مرحبًا ${o.name}، لم يعد بإمكانك تسجيل الدخول إلى CLIA. تواصل مع مسؤول CLIA عند الحاجة.` },
    activated: { s: 'حسابك في CLIA نشط مجددًا', p: (o) => `مرحبًا ${o.name}، يمكنك تسجيل الدخول إلى CLIA مجددًا.` },
    access_changed: { s: 'تغيّرت صلاحيتك في CLIA', p: (o) => `مرحبًا ${o.name}، غيّر ${o.by || 'المسؤول'} صلاحيتك في CLIA. يسري ذلك من تسجيل الدخول التالي.` },
    created: { s: 'تم إنشاء حساب CLIA لك', p: (o) => `مرحبًا ${o.name}، أنشأ ${o.by || 'المسؤول'} حسابك في CLIA وسيعطيك كلمة مرور مؤقتة. ستعيّن كلمة مرورك عند أول تسجيل دخول.` },
    temp_password: { s: 'أعاد المسؤول تعيين كلمة مرور CLIA', p: (o) => `مرحبًا ${o.name}، أعطاك ${o.by || 'المسؤول'} كلمة مرور مؤقتة. ستعيّن كلمة مرور جديدة عند تسجيل الدخول.` },
    password_changed: { s: 'تم تغيير كلمة مرور CLIA', p: (o) => `مرحبًا ${o.name}، تم تغيير كلمة مرور حسابك في CLIA للتو. إذا لم تكن أنت فأعد تعيينها الآن وأبلغ مسؤول CLIA.` } },
};
const ACC_KINDS = ['signup_received', 'signup_admin', 'approved', 'rejected', 'suspended', 'activated', 'access_changed', 'created', 'temp_password', 'password_changed'];
/** 계정 메일 하나 — o: { name, email, corporation(표시 글), team, role(「권한 · 역할」 표시 글), access(표시 글), by, base } */
function buildAccountMail(kind, o = {}, lang) {
  const L = ACC_TX[lang] ? lang : 'en', t = ACC_TX[L], k = t[kind];
  if (!k) throw new Error('unknown account mail ' + kind);
  const base = publicBase(o.base), lg = logoFor(o.base);
  const subject = typeof k.s === 'function' ? k.s(o) : k.s, para = k.p(o);
  const rows = [];
  if (kind === 'signup_admin') rows.push([t.name, o.name], [t.email, o.email], [t.corp, o.corporation], [t.team, o.team]);
  else if (kind === 'signup_received') rows.push([t.email, o.email], [t.corp, o.corporation], [t.team, o.team]);
  else if (kind === 'approved' || kind === 'created' || kind === 'access_changed') rows.push([t.email, o.email], [t.role, o.role], [t.access, o.access]);   // 역할 칸은 「권한 · 역할」 (Member · Manager)
  else rows.push([t.email, o.email]);
  const live = rows.filter(([, v]) => v);
  const btn = kind === 'signup_admin' ? [t.review, `${base}/admin/accounts/?st=pending`] : kind === 'password_changed' ? [t.reset, `${base}/auth/?view=forgot&lang=${L}`]
    : ['approved', 'activated', 'access_changed', 'created', 'temp_password'].includes(kind) ? [t.signIn, `${base}/clia/`] : null;
  const content = `${heading(subject)}${paragraph(para)}${live.length ? panel(live.map(([a, b], i) => dataRow(a, String(b), T.fg, false, i === 0)).join('')) : ''}${btn ? button(btn[0], btn[1]) : ''}`;
  return { subject, html: shell({ lang: L, title: subject, logo: lg.src, preheader: para, content }), attachments: lg.attachments,
    text: [subject, '', para, '', ...live.map(([a, b]) => `${a}: ${b}`), ...(btn ? ['', `${btn[0]}: ${btn[1]}`] : [])].join('\n') };
}

// 제품 등록하기 끝 (2026-12-03, admin-imports.js) — 시작한 관리자에게. 어드민 화면처럼 영어 · 한국어만
const IMPORT_TX = {
  en: { s: (o) => `Register products finished · ${o.corp}`, p: (o) => `${o.total} rows from ${o.file || 'your Excel file'}. Open it to see each row and download the result Excel.`,
    added: 'Added', recrawled: 'Crawled again', skipped: 'Skipped (already in CLIA)', failed: 'Failed', invalid: 'Not run (check the file)', open: 'Open Register products' },
  ko: { s: (o) => `제품 등록하기 끝 · ${o.corp}`, p: (o) => `${o.file || '엑셀'}의 ${o.total}행. 열면 행별 결과를 보고 결과 엑셀을 받을 수 있어요.`,
    added: '추가', recrawled: '다시 크롤', skipped: '건너뜀 (이미 CLIA 에 있음)', failed: '실패', invalid: '실행 안 함 (파일 확인)', open: '제품 등록하기 열기' },
};
function buildImportDone(o = {}, lang) {
  const L = IMPORT_TX[lang] ? lang : 'en', t = IMPORT_TX[L], c = o.counts || {};
  const base = publicBase(o.base), lg = logoFor(o.base);
  const subject = t.s(o), para = t.p(o);
  const live = ['added', 'recrawled', 'skipped', 'failed', 'invalid'].filter((k) => c[k]).map((k) => [t[k], String(c[k])]);
  const href = `${base}/admin/products/?id=${encodeURIComponent(o.id || '')}&lang=${L}`;
  const content = `${heading(subject)}${paragraph(para)}${live.length ? panel(live.map(([a, b], i) => dataRow(a, b, T.fg, false, i === 0)).join('')) : ''}${button(t.open, href)}`;
  return { subject, html: shell({ lang: L, title: subject, logo: lg.src, preheader: para, content }), attachments: lg.attachments,
    text: [subject, '', para, '', ...live.map(([a, b]) => `${a}: ${b}`), '', `${t.open}: ${href}`].join('\n') };
}

// 요청 티켓 (2026-12-03, requests-flow.js) — 담당 · 승인 요청 · 수정 요청 · 승인 · 완료. 받는 사람 계정 언어 (다섯 언어)
const REQ_TX = {
  en: { key: 'Request', summary: 'Summary', channel: 'Channel', corp: 'Corporation', due: 'Due date', open: 'Open request',
    assigned: { s: (o) => `Assigned to you · ${o.key}`, p: (o) => `${o.by || 'A manager'} assigned this request to you. Open it to start production in CLIA.` },
    review: { s: (o) => `Approval requested · ${o.key}`, p: (o) => `${o.by || 'The assignee'} finished the PDPs for this request and asked you to approve them. Review each product in CLIA.` },
    changes: { s: (o) => `Changes requested · ${o.key}`, p: (o) => `${o.by || 'The approver'} asked for changes on some products. Open the request to see the comments.` },
    approved: { s: (o) => `Approved · ${o.key}`, p: (o) => `All products in this request are approved. Download the Excel and upload it to ${o.channel}.` },
    done: { s: (o) => `Done · ${o.key}`, p: (o) => `${o.by || 'The assignee'} uploaded the Excel to ${o.channel}. This request is done.` } },
  ko: { key: '요청', summary: '제목', channel: '채널', corp: '법인', due: '기한', open: '요청 열기',
    assigned: { s: (o) => `담당으로 지정됐어요 · ${o.key}`, p: (o) => `${o.by || '매니저'}님이 이 요청을 맡겼어요. 열어서 CLIA 에서 제작을 시작하세요.` },
    review: { s: (o) => `승인 요청 · ${o.key}`, p: (o) => `${o.by || '담당자'}님이 이 요청의 PDP 를 다 만들고 승인을 요청했어요. CLIA 에서 제품별로 검토해 주세요.` },
    changes: { s: (o) => `수정 요청 · ${o.key}`, p: (o) => `${o.by || '승인자'}님이 일부 제품의 수정을 요청했어요. 요청을 열어 댓글을 확인하세요.` },
    approved: { s: (o) => `승인 완료 · ${o.key}`, p: (o) => `이 요청의 제품이 모두 승인됐어요. 엑셀을 받아 ${o.channel}에 올리세요.` },
    done: { s: (o) => `완료 · ${o.key}`, p: (o) => `${o.by || '담당자'}님이 엑셀을 ${o.channel}에 올렸어요. 이 요청은 끝났어요.` } },
  th: { key: 'คำขอ', summary: 'หัวข้อ', channel: 'ช่องทาง', corp: 'บริษัท', due: 'กำหนดส่ง', open: 'เปิดคำขอ',
    assigned: { s: (o) => `มอบหมายให้คุณ · ${o.key}`, p: (o) => `${o.by || 'ผู้จัดการ'} มอบหมายคำขอนี้ให้คุณ เปิดเพื่อเริ่มผลิตใน CLIA` },
    review: { s: (o) => `ขออนุมัติ · ${o.key}`, p: (o) => `${o.by || 'ผู้รับผิดชอบ'} ทำ PDP ของคำขอนี้เสร็จแล้วและขอให้คุณอนุมัติ โปรดตรวจสอบทีละสินค้าใน CLIA` },
    changes: { s: (o) => `ขอให้แก้ไข · ${o.key}`, p: (o) => `${o.by || 'ผู้อนุมัติ'} ขอให้แก้ไขสินค้าบางรายการ เปิดคำขอเพื่อดูความคิดเห็น` },
    approved: { s: (o) => `อนุมัติแล้ว · ${o.key}`, p: (o) => `สินค้าทั้งหมดในคำขอนี้ได้รับอนุมัติแล้ว ดาวน์โหลด Excel แล้วอัปโหลดไปที่ ${o.channel}` },
    done: { s: (o) => `เสร็จแล้ว · ${o.key}`, p: (o) => `${o.by || 'ผู้รับผิดชอบ'} อัปโหลด Excel ไปที่ ${o.channel} แล้ว คำขอนี้เสร็จสิ้น` } },
  de: { key: 'Anfrage', summary: 'Zusammenfassung', channel: 'Kanal', corp: 'Gesellschaft', due: 'Fällig', open: 'Anfrage öffnen',
    assigned: { s: (o) => `Ihnen zugewiesen · ${o.key}`, p: (o) => `${o.by || 'Ein Manager'} hat Ihnen diese Anfrage zugewiesen. Öffnen Sie sie, um die Produktion in CLIA zu starten.` },
    review: { s: (o) => `Freigabe angefragt · ${o.key}`, p: (o) => `${o.by || 'Die zuständige Person'} hat die PDPs dieser Anfrage fertiggestellt und bittet um Freigabe. Prüfen Sie jedes Produkt in CLIA.` },
    changes: { s: (o) => `Änderungen angefragt · ${o.key}`, p: (o) => `${o.by || 'Die freigebende Person'} hat Änderungen an einigen Produkten angefragt. Öffnen Sie die Anfrage, um die Kommentare zu sehen.` },
    approved: { s: (o) => `Freigegeben · ${o.key}`, p: (o) => `Alle Produkte dieser Anfrage sind freigegeben. Laden Sie die Excel-Datei herunter und bei ${o.channel} hoch.` },
    done: { s: (o) => `Erledigt · ${o.key}`, p: (o) => `${o.by || 'Die zuständige Person'} hat die Excel-Datei bei ${o.channel} hochgeladen. Diese Anfrage ist erledigt.` } },
  ar: { key: 'الطلب', summary: 'الملخص', channel: 'القناة', corp: 'الشركة', due: 'تاريخ الاستحقاق', open: 'فتح الطلب',
    assigned: { s: (o) => `أُسند إليك · ${o.key}`, p: (o) => `أسند ${o.by || 'المدير'} هذا الطلب إليك. افتحه لبدء الإنتاج في CLIA.` },
    review: { s: (o) => `طلب موافقة · ${o.key}`, p: (o) => `أنهى ${o.by || 'المسؤول'} صفحات PDP لهذا الطلب ويطلب موافقتك. راجع كل منتج في CLIA.` },
    changes: { s: (o) => `مطلوب تعديلات · ${o.key}`, p: (o) => `طلب ${o.by || 'المعتمِد'} تعديلات على بعض المنتجات. افتح الطلب لرؤية التعليقات.` },
    approved: { s: (o) => `تمت الموافقة · ${o.key}`, p: (o) => `تمت الموافقة على كل منتجات هذا الطلب. نزّل ملف Excel وارفعه إلى ${o.channel}.` },
    done: { s: (o) => `اكتمل · ${o.key}`, p: (o) => `رفع ${o.by || 'المسؤول'} ملف Excel إلى ${o.channel}. اكتمل هذا الطلب.` } },
};
const REQ_KINDS = ['assigned', 'review', 'changes', 'approved', 'done'];
/** 요청 티켓 메일 하나 — o: { key, summary, channel(표시 글), corporation, duedate, by(한 사람 이름), base } */
function buildRequestMail(kind, o = {}, lang) {
  const L = REQ_TX[lang] ? lang : 'en', t = REQ_TX[L], k = t[kind];
  if (!k) throw new Error('unknown request mail ' + kind);
  const base = publicBase(o.base), lg = logoFor(o.base);
  const subject = k.s(o), para = k.p(o);
  const live = [[t.key, o.key], [t.summary, o.summary], [t.channel, o.channel], [t.corp, String(o.corporation || '').toUpperCase()], [t.due, o.duedate]].filter(([, v]) => v);
  const href = `${base}/requests/?key=${encodeURIComponent(o.key || '')}&lang=${L}`;
  const content = `${heading(subject)}${paragraph(para)}${panel(live.map(([a, b], i) => dataRow(a, String(b), T.fg, false, i === 0)).join(''))}${button(t.open, href)}`;
  return { subject, html: shell({ lang: L, title: subject, logo: lg.src, preheader: para, content }), attachments: lg.attachments,
    text: [subject, '', para, '', ...live.map(([a, b]) => `${a}: ${b}`), '', `${t.open}: ${href}`].join('\n') };
}


module.exports = { expiry, CORP_TZ, buildAccountMail, ACC_KINDS, ACC_TX, build, buildAdmin, buildShare, buildAuthLink, buildAuthCode, AUTH_TX, admins, failKind, TX, SHARE_TX, publicBase, publicUrl, LOGO_CID };
module.exports.buildImportDone = buildImportDone;   // 제품 등록하기 끝 (admin-imports.js)
module.exports.buildRequestMail = buildRequestMail;   // 요청 티켓 (requests-flow.js)
module.exports.REQ_TX = REQ_TX; module.exports.REQ_KINDS = REQ_KINDS;

// ── 캠페인 (2026-12-17, campaigns-routes.js) — o: { id, name, corp, kinds(표시 글), due, by, view('review'|'work'), base } ──
const CMP_TX = {
  en: { cmp: 'Campaign', kinds: 'Contents', corp: 'Corporation', due: 'Due', open: 'Open campaign',
    registered: { s: (o) => `New campaign · ${o.id}`, p: (o) => `${o.by || 'A manager'} registered a campaign for you. Read the brief and start production.` },
    sent: { s: (o) => `Ready for your review · ${o.id}`, p: (o) => `${o.by || 'The producer'} sent contents for your review.` },
    changes: { s: (o) => `Changes requested · ${o.id}`, p: (o) => `${o.by || 'The requester'} asked for changes. Open it to see the pins and the note.` },
    approved: { s: (o) => `Approved · ${o.id}`, p: (o) => `${o.by || 'The requester'} approved your contents.` },
    updated: { s: (o) => `Brief or due date changed · ${o.id}`, p: (o) => `${o.by || 'The requester'} changed the brief or a due date. Check it before you continue.` } },
  ko: { cmp: '캠페인', kinds: '콘텐츠', corp: '법인', due: '마감', open: '캠페인 열기',
    registered: { s: (o) => `새 캠페인 · ${o.id}`, p: (o) => `${o.by || '매니저'}님이 캠페인을 등록했어요. 브리프를 읽고 제작을 시작하세요.` },
    sent: { s: (o) => `검수 요청 · ${o.id}`, p: (o) => `${o.by || '제작자'}님이 콘텐츠를 보냈어요. 검수해 주세요.` },
    changes: { s: (o) => `수정 요청 · ${o.id}`, p: (o) => `${o.by || '요청자'}님이 수정을 요청했어요. 열어서 핀과 메모를 확인하세요.` },
    approved: { s: (o) => `승인 · ${o.id}`, p: (o) => `${o.by || '요청자'}님이 콘텐츠를 승인했어요.` },
    updated: { s: (o) => `브리프 · 마감 변경 · ${o.id}`, p: (o) => `${o.by || '요청자'}님이 브리프나 마감일을 바꿨어요. 이어서 하기 전에 확인하세요.` } },
  th: { cmp: 'แคมเปญ', kinds: 'คอนเทนต์', corp: 'บริษัท', due: 'กำหนดส่ง', open: 'เปิดแคมเปญ',
    registered: { s: (o) => `แคมเปญใหม่ · ${o.id}`, p: (o) => `${o.by || 'ผู้จัดการ'} ลงทะเบียนแคมเปญให้คุณ อ่านบรีฟแล้วเริ่มผลิต` },
    sent: { s: (o) => `พร้อมให้ตรวจ · ${o.id}`, p: (o) => `${o.by || 'ผู้ผลิต'} ส่งคอนเทนต์มาให้คุณตรวจ` },
    changes: { s: (o) => `ขอให้แก้ไข · ${o.id}`, p: (o) => `${o.by || 'ผู้ขอ'} ขอให้แก้ไข เปิดเพื่อดูหมุดและบันทึก` },
    approved: { s: (o) => `อนุมัติแล้ว · ${o.id}`, p: (o) => `${o.by || 'ผู้ขอ'} อนุมัติคอนเทนต์ของคุณแล้ว` },
    updated: { s: (o) => `บรีฟหรือกำหนดส่งเปลี่ยน · ${o.id}`, p: (o) => `${o.by || 'ผู้ขอ'} เปลี่ยนบรีฟหรือกำหนดส่ง โปรดตรวจสอบก่อนทำต่อ` } },
  de: { cmp: 'Kampagne', kinds: 'Inhalte', corp: 'Gesellschaft', due: 'Fällig', open: 'Kampagne öffnen',
    registered: { s: (o) => `Neue Kampagne · ${o.id}`, p: (o) => `${o.by || 'Ein Manager'} hat eine Kampagne für Sie angelegt. Lesen Sie das Briefing und starten Sie die Produktion.` },
    sent: { s: (o) => `Bereit zur Prüfung · ${o.id}`, p: (o) => `${o.by || 'Die Produktion'} hat Inhalte zur Prüfung gesendet.` },
    changes: { s: (o) => `Änderungen angefragt · ${o.id}`, p: (o) => `${o.by || 'Die anfragende Person'} bittet um Änderungen. Öffnen Sie sie für Pins und Notiz.` },
    approved: { s: (o) => `Freigegeben · ${o.id}`, p: (o) => `${o.by || 'Die anfragende Person'} hat Ihre Inhalte freigegeben.` },
    updated: { s: (o) => `Briefing oder Termin geändert · ${o.id}`, p: (o) => `${o.by || 'Die anfragende Person'} hat das Briefing oder einen Termin geändert. Bitte prüfen.` } },
  ar: { cmp: 'الحملة', kinds: 'المحتوى', corp: 'الشركة', due: 'الموعد', open: 'فتح الحملة',
    registered: { s: (o) => `حملة جديدة · ${o.id}`, p: (o) => `سجّل ${o.by || 'المدير'} حملة لك. اقرأ الملخص وابدأ الإنتاج.` },
    sent: { s: (o) => `جاهز للمراجعة · ${o.id}`, p: (o) => `أرسل ${o.by || 'المنتج'} محتوى لمراجعتك.` },
    changes: { s: (o) => `مطلوب تعديلات · ${o.id}`, p: (o) => `طلب ${o.by || 'مقدم الطلب'} تعديلات. افتحها لرؤية الدبابيس والملاحظة.` },
    approved: { s: (o) => `تمت الموافقة · ${o.id}`, p: (o) => `وافق ${o.by || 'مقدم الطلب'} على المحتوى.` },
    updated: { s: (o) => `تغيّر الملخص أو الموعد · ${o.id}`, p: (o) => `غيّر ${o.by || 'مقدم الطلب'} الملخص أو موعدًا. راجعه قبل المتابعة.` } },
};
const CMP_EVENTS = ['registered', 'sent', 'changes', 'approved', 'updated'];
function buildCampaignMail(ev, o = {}, lang) {
  const L = CMP_TX[lang] ? lang : 'en', t = CMP_TX[L], k = t[ev];
  if (!k) throw new Error('unknown campaign mail ' + ev);
  const base = publicBase(o.base), lg = logoFor(o.base);
  const subject = k.s(o), para = k.p(o);
  const live = [[t.cmp, [o.id, o.name].filter(Boolean).join(' · ')], [t.corp, String(o.corp || '').toUpperCase()], [t.kinds, o.kinds], [t.due, o.due]].filter(([, v]) => v);
  const href = `${base}/campaign/#${o.view === 'review' ? 'review' : 'work'}/${encodeURIComponent(o.id || '')}`;
  const content = `${heading(subject)}${paragraph(para)}${panel(live.map(([a, b], i) => dataRow(a, String(b), T.fg, false, i === 0)).join(''))}${button(t.open, href)}`;
  return { subject, html: shell({ lang: L, title: subject, logo: lg.src, preheader: para, content }), attachments: lg.attachments,
    text: [subject, '', para, '', ...live.map(([a, b]) => `${a}: ${b}`), '', `${t.open}: ${href}`].join('\n') };
}
module.exports.buildCampaignMail = buildCampaignMail; module.exports.CMP_TX = CMP_TX; module.exports.CMP_EVENTS = CMP_EVENTS;
