/**
 * staging.js — staging 서버 표시 · 메일 안전장치 (2026-12-03)
 *
 * APP_ENV=staging 일 때만 (그 밖의 값 · 없음 = 운영, 아무것도 바꾸지 않는다):
 *   - 모든 화면(앱 폴더의 폴더 주소 · .html) 맨 위 가장자리 가운데에 (제목 · 버튼을 가리지 않게, 2026-12-22) 작은 「STAGING」 표시 (clia-ui.css 토큰 --clia-warn · --clia-warn-soft)
 *     + <meta name="robots" content="noindex,nofollow">. 모든 응답에 X-Robots-Tag: noindex, nofollow · /robots.txt 는 Disallow: /
 *   - 메일: 받는 사람(to · cc · bcc)을 허용 도메인(MAIL_ALLOW_DOMAINS, 쉼표로 여러 개, 기본 hsad.co.kr · 하위 도메인 포함)만 남긴다.
 *     나머지는 보내지 않고 서버 로그에만 「[staging] mail held …」 (주소는 앞 3글자 + 도메인). 남는 사람이 없으면 Resend 를 부르지 않는다.
 *   /api/health 의 env 는 APP_ENV 값 (없으면 production).
 */
const fs = require('fs');
const path = require('path');

const appEnv = () => String(process.env.APP_ENV || '').trim().toLowerCase() || 'production';
const isStaging = () => appEnv() === 'staging';
const allowDomains = () => {
  const v = String(process.env.MAIL_ALLOW_DOMAINS || '').split(',').map((s) => s.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
  return v.length ? v : ['hsad.co.kr'];
};
const addrOf = (x) => { const s = String(x || '').trim(); const m = /<([^>]+)>\s*$/.exec(s); return (m ? m[1] : s).toLowerCase(); };   // "이름 <a@b>" 도
const allowed = (x) => { const e = addrOf(x), d = e.split('@')[1] || ''; return allowDomains().some((a) => d === a || d.endsWith('.' + a)); };
const mask = (x) => { const [u, d] = addrOf(x).split('@'); return `${(u || '').slice(0, 3)}***@${d || ''}`; };
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

/** Resend 로 보낼 body → { body | null(보내지 않음), held: [가린 주소…] }. staging 이 아니면 그대로 */
function guardMail(body) {
  if (!isStaging() || !body) return { body, held: [] };
  const held = [], out = { ...body };
  for (const k of ['to', 'cc', 'bcc']) {
    if (body[k] == null) continue;
    const keep = list(body[k]).filter((x) => (allowed(x) ? true : (held.push(mask(x)), false)));
    if (keep.length) out[k] = keep; else delete out[k];
  }
  if (!out.to && out.cc) { out.to = [out.cc[0]]; out.cc = out.cc.slice(1); if (!out.cc.length) delete out.cc; }   // 받는 사람이 다 빠지면 참조 첫 사람을 받는 사람으로
  if (!out.to && out.bcc) { out.to = [out.bcc[0]]; out.bcc = out.bcc.slice(1); if (!out.bcc.length) delete out.bcc; }
  if (held.length) console.warn(`[staging] mail held (${held.length}) to=${held.join(',')} subject=${String(body.subject || '').slice(0, 80)}${out.to ? '' : ' — nothing sent'}`);
  return { body: out.to ? out : null, held };
}

// ── 화면 표시 · noindex ──
const META = '<meta name="robots" content="noindex,nofollow">';
const TAG = '<div id="cliaStaging" role="status" aria-label="Staging server" style="position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;'
  + 'padding:0 10px;border-radius:0 0 8px 8px;border-top:0!important;font:700 12px/16px var(--clia-font,-apple-system,\'Segoe UI\',sans-serif);letter-spacing:.08em;'
  + 'background:var(--clia-warn-soft,#FFF4F0);color:var(--clia-warn,#B4371F);border:1px solid var(--clia-warn-line,#FFD9CF)">STAGING</div>';
function inject(html) {
  let s = String(html);
  s = /<head[^>]*>/i.test(s) ? s.replace(/<head[^>]*>/i, (h) => h + META) : META + s;
  s = /<\/body>/i.test(s) ? s.replace(/<\/body>(?![\s\S]*<\/body>)/i, TAG + '</body>') : s + TAG;
  return s;
}
/** 맨 앞 미들웨어: 모든 응답에 X-Robots-Tag · /robots.txt (staging 만) */
function robots(req, res, next) {
  if (!isStaging()) return next();
  res.set('X-Robots-Tag', 'noindex, nofollow');
  if ((req.method === 'GET' || req.method === 'HEAD') && req.path === '/robots.txt') return res.type('text/plain').send('User-agent: *\nDisallow: /\n');
  next();
}
/** express 미들웨어 (앱 폴더 정적 파일보다 앞에) — staging 이 아니면 그냥 지나간다 */
function middleware(root, appDirs) {
  const dirs = new Set(appDirs);
  return (req, res, next) => {
    if (!isStaging() || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
    const m = /^\/([^/]+)(\/.*)$/.exec(req.path);
    if (!m || !dirs.has(m[1]) || !(m[2].endsWith('/') || /\.html$/i.test(m[2]))) return next();
    const base = path.join(root, m[1]);
    const file = path.normalize(path.join(base, m[2].endsWith('/') ? m[2] + 'index.html' : m[2]));
    if (!file.startsWith(base + path.sep) || path.basename(file).startsWith('.')) return next();
    fs.readFile(file, 'utf8', (err, html) => {
      if (err) return next();
      res.set('Cache-Control', 'no-cache');
      res.type('html').send(inject(html));
    });
  };
}

module.exports = { appEnv, isStaging, allowDomains, guardMail, middleware, robots, inject };
