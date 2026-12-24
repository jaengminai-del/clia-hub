/**
 * auth/roles.js — 권한 · 역할 · 주소 표 (2026-12-03). 권한을 바꾸려면 이 파일의 표만 고친다.
 *
 * 계정 관리에서 「권한」과 「역할」을 따로 고른다 (2026-12-03 장혁님 결정). 저장은 한 칸 (계정.role = 아래 ROLES 의 키).
 *   권한 (ACCESS · 시스템): admin = 계정 관리 + 모든 법인 + 대리 승인 (via admin_override) / member = 배정된 법인 안에서 역할대로
 *     (장혁님은 처음 Admin/Edit/Viewer 3단을 말했지만 역할 Viewer 와 겹쳐 2단으로. 3단이 필요하면 ACCESS 에 한 줄 + ROLES 에 그 권한의 역할을 더하면 된다)
 *   역할 (MEMBER_ROLES · 업무, member 가 하나 고른다):
 *     manager  매니저   요청 + 제작(크롤 · 빌더 · 벌크 업로드 · 준비 · 다시 준비 · 공유 링크) + 승인 요청 + 승인 — 자기가 만든 작업은 승인 못 한다 (self_approval)
 *     editor   에디터   제작 + 승인 요청 + 수정 요청 — 승인 못 한다
 *     viewer   뷰어     보기 + 엑셀 받기
 *   담당 법인이 없는 member 는 아무것도 못 본다 (계정 관리에 「법인 지정 필요」)
 *   예전 이름은 LEGACY 로 옮긴다: approver → manager · operator → editor · channel → viewer (애매하면 viewer + 「역할 확인 필요」 — auth/store.js migrateRoles)
 *
 * 주소 (ROUTES): [방법, 주소, 권한, 법인 찾는 법]. 위에서부터 처음 맞는 줄. 표에 없는 /api/ 는 admin 만 (닫힌 쪽이 기본).
 *   권한 'public' = 로그인 없이 · 'user' = 로그인한 활성 계정이면 누구나 · 그 밖은 CAPS 중 하나 (함수면 요청을 보고 고른다)
 *   법인 찾는 법 (corp): 'job'(:job 의 작업 법인) · 'slug'(:slug 제품) · 'q'(?country=) · 'qreq'(?country= 꼭 있어야 — 전체 법인 계정 빼고)
 *     · 'url'(본문 · 주소의 lg.com 주소) · 'body'(본문 country) · 'slugs'(본문 slugs[]) · 'events'(?job= · ?slug=) · 'list'(목록을 담당 법인으로 거른다 — 라우트가 req.authCorps 를 본다)
 * 페이지 (PAGES): 앱 폴더의 HTML 만 권한을 본다. 앱 폴더의 JS · CSS · 그림은 누구나 (공유 링크 화면이 같은 파일을 쓴다).
 *   앱 폴더가 아닌 것(서버 소스 · media-cache · docs · tests …)은 정적 파일로 내보내지 않는다 (server.js, 2026-12-03 — 전에는 express.static('.') 이 저장소 전체를 내줬다).
 */
const CAPS = ['read', 'crawl', 'build', 'bulk.run', 'bulk.view', 'bulk.download', 'review.read', 'review.approve', 'review.changes', 'review.prepare', 'archive.read', 'accounts'];

const MAKE = ['read', 'crawl', 'build', 'bulk.run', 'bulk.view', 'bulk.download', 'review.read', 'review.changes', 'review.prepare', 'archive.read'];   // 제작 + 승인 요청 + 수정 요청
const ROLES = {
  admin: { access: 'admin', all: true, caps: CAPS },
  manager: { access: 'member', all: false, caps: [...MAKE, 'review.approve'] },
  editor: { access: 'member', all: false, caps: MAKE },
  viewer: { access: 'member', all: false, caps: ['read', 'bulk.view', 'bulk.download', 'review.read', 'archive.read'] },
};
const ACCESS = ['admin', 'member'];
const MEMBER_ROLES = Object.keys(ROLES).filter((r) => ROLES[r].access === 'member');
// 화면 말 (계정 관리 · 허브 · 메일) — 다섯 언어. 보여 줄 때는 「권한 · 역할」 (admin 은 권한만)
const ACCESS_LABEL = {
  en: { admin: 'Admin', member: 'Member' },
  ko: { admin: '관리자', member: '멤버' },
  th: { admin: 'ผู้ดูแล', member: 'สมาชิก' },
  de: { admin: 'Admin', member: 'Mitglied' },
  ar: { admin: 'مسؤول', member: 'عضو' },
};
const ROLE_LABEL = {
  en: { admin: 'Admin', manager: 'Manager', editor: 'Editor', viewer: 'Viewer' },
  ko: { admin: '관리자', manager: '매니저', editor: '에디터', viewer: '뷰어' },
  th: { admin: 'ผู้ดูแล', manager: 'ผู้จัดการ', editor: 'ผู้แก้ไข', viewer: 'ผู้ดู' },
  de: { admin: 'Admin', manager: 'Manager', editor: 'Bearbeiter', viewer: 'Lesen' },
  ar: { admin: 'مسؤول', manager: 'مدير', editor: 'محرر', viewer: 'مشاهد' },
};
const accessOf = (role) => (ROLES[role] ? ROLES[role].access : null);
/** 「권한 · 역할」 표시 글 — admin → 'Admin' · manager → 'Member · Manager' */
function roleText(role, lang) {
  const L = ROLE_LABEL[lang] ? lang : 'en';
  if (!ROLES[role]) return role || '';
  const ac = ACCESS_LABEL[L][accessOf(role)];
  return accessOf(role) === 'admin' ? ac : ac + ' · ' + ROLE_LABEL[L][role];
}
const capsOf = (role) => (ROLES[role] ? ROLES[role].caps.slice() : []);
// 예전 이름 → 지금 역할 (저장된 계정 · AUTH_API_TOKEN_ROLE 이 예전 이름이어도). 담당(duties)이 있던 에디터는 auth/store.js migrateRoles 가 담당을 보고 옮긴다
const LEGACY = { operator: 'editor', approver: 'manager', channel: 'viewer' };
const roleOf = (r) => (ROLES[r] ? r : LEGACY[r] || null);
const CORPS = ['uk', 'de', 'th', 'sg', 'sa'];   // clia/index.html CORPS 와 같은 법인 — 계정이 볼 수 있는 범위(담당 법인)
// 가입 때 고르는 소속 법인 (Corporation): LG전자 법인 + HSAD + 외부 제작사(이름을 적는다). 볼 수 있는 범위는 관리자가 승인하면서 정한다
const ORGS = [...CORPS, 'hsad', 'other'];
// 소속 법인 이름 (2026-12-02 피드백 — 가입 · 계정 화면 · 메일): LG전자 법인 코드. 담당 법인(권한) 목록은 나라 이름 그대로
const CORP_CODE = { uk: 'LGEUK', de: 'LGEDE', th: 'LGETH', sg: 'LGESL', sa: 'LGESJ' };   // 싱가포르 LGESG → LGESL (2026-12-17 장혁님)
// 표시 이름 (법인 이름까지 쓰는 곳)
const CORP_LABEL = { sg: 'LG Electronics Singapore (LGESL)' };
// 예전 법인 코드 호환 — 저장된 값은 옮기지 않고, 읽어서 보여 줄 때만 새 코드로 본다 (이 한 곳)
const OLD_CORP_CODE = { LGESG: 'LGESL' };
const corpText = (v) => String(v ?? '').replace(/\bLGESG\b/gi, OLD_CORP_CODE.LGESG);

// 벌크 Check · Review 버튼: 승인은 review.approve (매니저 · 관리자), 수정 요청은 review.changes, 빼기 · 되돌리기 · 다시 준비는 bulk.run (에디터도)
const checkCapOf = (a) => (a === 'ok' ? 'review.approve' : a === 'changes' ? 'review.changes' : 'bulk.run');   // 공유 링크(bulk-share.js)도 같은 표
const checkCap = (req) => checkCapOf(String((req.body || {}).action || ''));
// 기록 · 화면에 붙는 소속 한 줄 (2026-12-10, 「누가 만들고 누가 리뷰했나」): LGE 법인 → 「LGE TH」, HSAD → 「HSAD」, 외부 제작사 → 회사 이름. 모르면 ''
function orgLabel(a) {
  if (!a) return '';
  const c = String(a.corporation || '').toLowerCase(), corps = Array.isArray(a.corps) ? a.corps : [];
  if (CORP_CODE[c]) return 'LGE ' + CORP_CODE[c].slice(3);
  if (c === 'hq') return 'LGE HQ';
  if (c === 'hsadth') return 'HSAD TH';   // #209 의 새 소속 (HSAD 태국) — 먼저 들어와도 맞게
  if (c === 'hsad') return 'HSAD' + (corps.length === 1 ? ' ' + String(corps[0]).toUpperCase() : '');
  if (c === 'other') return String(a.company || '').slice(0, 60);
  return '';
}

// 그림 올리기: 넣는 사람(에디터) 또는 수정 요청에 붙이는 사람(매니저)
const pictureCap = (req) => (req.user && can(req.user.role, 'build') ? 'build' : 'review.changes');
const ROUTES = [
  // ── 로그인 없이 ──
  ['GET', '/', 'public'], ['GET', '/pdp', 'public'], ['GET', '/pdp/', 'public'], ['GET', '/favicon.ico', 'public'], ['GET', '/api/health', 'public'], ['GET', '/healthz', 'public'],
  ['*', '/api/v1/auth/*', 'public'],                // 로그인 · 가입 · 비밀번호 (안에서 따로 막는다)
  ['GET', '/bulk/s/:token', 'public'], ['*', '/api/v1/share/*', 'public'],   // 공유 링크: 토큰이 그 작업의 Review 만 연다 (bulk-share.js)
  ['GET', '/bulk/f/:token', 'public'], ['*', '/api/v1/fix/*', 'public'],     // 수정용 링크 (Fix = Build): 토큰이 그 작업의 Fix 빌더만 연다
  ['GET', '/media/*', 'public'],                    // 상세 이미지 · 캡처 · 내보낸 파일 — Shopee · Lazada 가 엑셀의 이미지 주소를 로그인 없이 받는다
  // ── 계정 관리 ──
  ['*', '/api/v1/accounts', 'accounts'], ['*', '/api/v1/accounts/*', 'accounts'],
  ['*', '/api/v1/admin', 'accounts'], ['*', '/api/v1/admin/*', 'accounts'],   // 어드민 API (2026-12-03)
  // ── 요청 티켓 (2026-12-03, requests-routes.js 가 역할 · 담당 법인을 따로 본다 — Manager 만 만들기 등) ──
  ['*', '/api/v1/requests', 'user'], ['*', '/api/v1/requests/*', 'user'],
  // ── 캠페인 (2026-12-16, campaigns-routes.js 가 역할 · 담당 법인을 따로 본다 — Manager = 요청자 · Editor = 제작자) ──
  ['*', '/api/v1/campaigns', 'user'], ['*', '/api/v1/campaigns/*', 'user'],
  ['*', '/obs', 'user'], ['*', '/obs/*', 'user'],   // CLIA 안의 Retail OBS 중계 (obs-proxy.js) — 캠페인 빌더 페이지가 쓴다
  // 줄 서기 · 돌려주기는 주소 안에서 막는다 (127.0.0.1 파이썬 · 또는 LG_GATE_TOKEN 이 맞는 다른 CLIA 프로세스, 2026-12-19). 로그인 쿠키가 없다
  ['POST', '/api/v1/lg-slot', 'public'], ['POST', '/api/v1/lg-slot/done', 'public'],
  ['*', '/api/v1/lg-slot', 'accounts'], ['*', '/api/v1/lg-slot/*', 'accounts'],   // lg.com 속도 상한 줄 — 사람에게는 관리자 (2026-12-14, lg-rate.js)
  // ── 벌크 ──
  ['GET', '/api/v1/bulk/config', 'user'],
  ['GET', '/api/v1/bulk/classify', 'bulk.run'], ['GET', '/api/v1/bulk/estimate', 'bulk.run'], ['GET', '/api/v1/bulk/match-sku', 'bulk.run', 'q'],
  ['POST', '/api/v1/bulk/upload', 'bulk.run', 'body'], ['GET', '/api/v1/bulk/upload/:id', 'bulk.run'],
  ['POST', '/api/v1/bulk/analyze', 'bulk.run', 'body'], ['POST', '/api/v1/bulk/build', 'bulk.run', 'body'],
  ['GET', '/api/v1/bulk/jobs', 'bulk.view', 'q'],   // 지난 업로드 목록 (?country=&channel=)
  ['POST', '/api/v1/bulk/groups', 'bulk.run', 'body'], ['POST', '/api/v1/bulk/jobs/:job/parts', 'bulk.run', 'job'],   // 통합 벌크 업로드 (bulk-group.js, 2026-12-23)
  ['GET', '/api/v1/bulk/jobs/:job', 'bulk.view', 'job'], ['GET', '/api/v1/bulk/jobs/:job/cell', 'bulk.view', 'job'], ['GET', '/api/v1/bulk/jobs/:job/texts', 'bulk.view', 'job'], ['GET', '/api/v1/bulk/jobs/:job/lg', 'bulk.view', 'job'], ['GET', '/api/v1/bulk/jobs/:job/asis', 'bulk.view', 'job'],
  ['GET', '/api/v1/bulk/jobs/:job/file', 'bulk.download', 'job'], ['POST', '/api/v1/bulk/jobs/:job/hide', 'accounts', 'job'],   // 지난 업로드 숨기기 — 관리자만 (2026-12-11)
  ['POST', '/api/v1/bulk/jobs/:job/cancel', 'bulk.run', 'job'], ['POST', '/api/v1/bulk/jobs/:job/notify', 'bulk.run', 'job'],
  ['POST', '/api/v1/bulk/jobs/:job/check', checkCap, 'job'], ['POST', '/api/v1/bulk/jobs/:job/final-check', 'review.approve', 'job'],
  ['*', '/api/v1/bulk/jobs/:job/share', 'bulk.run', 'job'], ['GET', '/api/v1/bulk/jobs/:job/fix', 'bulk.view', 'job'], ['GET', '/api/v1/bulk/jobs/:job/fix/pdp', 'bulk.view', 'job'], ['POST', '/api/v1/bulk/jobs/:job/fix/save', 'build', 'job'],
  ['GET', '/api/v1/bulk/jobs/:job/missing', 'bulk.view', 'job'], ['POST', '/api/v1/bulk/jobs/:job/missing', 'build', 'job'], ['POST', '/api/v1/bulk/jobs/:job/missing/image', pictureCap, 'job'],   // 검토하다 찾은 누락 (2026-12-24, bulk-missing.js)
  ['GET', '/api/v1/bulk/jobs/:job/sgtext', 'bulk.view', 'job'], ['GET', '/api/v1/bulk/jobs/:job/sgsections', 'bulk.view', 'job'], ['POST', '/api/v1/bulk/jobs/:job/text', 'build', 'job'], ['POST', '/api/v1/bulk/jobs/:job/sgsection', 'build', 'job'], ['POST', '/api/v1/bulk/jobs/:job/share/mail', 'bulk.run', 'job'],   // sgtext · text: Shopee SG Edit text (2026-12-21) — Fix 와 같은 권한
  // ── 검토 · 승인 · 기록 ──
  ['GET', '/api/v1/review/list', 'review.read', 'qreq'],
  ['GET', '/api/v1/review/item/:slug', 'review.read', 'slug'], ['GET', '/api/v1/review/item/:slug/align-debug', 'review.read', 'slug'],
  ['POST', '/api/v1/review/item/:slug/prepare', 'review.prepare', 'slug'], ['POST', '/api/v1/review/item/:slug/crop', 'review.prepare', 'slug'],
  ['GET', '/api/v1/review-events', 'review.read', 'events'],
  ['GET', '/api/v1/approvals', 'review.read', 'slugs'],
  ['POST', '/api/v1/approvals', 'review.approve', 'slugs'], ['POST', '/api/v1/approvals/:slug', 'review.approve', 'slug'],
  // ── Archive ──
  ['GET', '/api/v1/archive/list', 'archive.read', 'qreq'], ['GET', '/api/v1/archive/summary', 'archive.read', 'qreq'],
  ['GET', '/api/v1/archive/batch/:job/original', 'archive.read', 'job'],
  ['GET', '/api/v1/archive/item', 'archive.read', 'q'], ['GET', '/api/v1/archive/item/original', 'archive.read', 'q'], ['GET', '/api/v1/archive/img/:k', 'archive.read'],
  // PDP Clinic (2026-12-03, #162): 새 엑셀 기록 · Fix 넘기기 — :token 두 경로는 묶음에 저장된 나라를 archive.js 가 한 번 더 확인
  ['POST', '/api/v1/archive/upload', 'bulk.run', 'qreq'], ['POST', '/api/v1/archive/clinic', 'bulk.run', 'body'],
  ['GET', '/api/v1/archive/clinic/:token', 'bulk.run'], ['GET', '/api/v1/archive/clinic/:token/file', 'bulk.run'],
  ['POST', '/api/v1/archive/main', 'bulk.run', 'body'],   // Manage Excel: 기준 엑셀 고르기 (2026-12-09)
  ['POST', '/api/v1/archive/verdict', 'bulk.run', 'body'],   // PDP Clinic 사람 판정 (Fix now · Good · 되돌리기)
  ['POST', '/api/v1/archive/exclude', 'bulk.run', 'body'], ['POST', '/api/v1/archive/exclude/upload', 'bulk.run', 'qreq'],   // PDP Clinic 제외 SKU 지정 · 해제 · 엑셀로 여럿 (2026-12-09)
  ['GET', '/api/v1/archive/excluded', 'archive.read', 'qreq'],
  ['GET', '/api/v1/archive/upload/file', 'archive.read', 'qreq'],   // Excel 관리: 그때 올린 엑셀 다시 받기 — 기록의 마켓 · 나라가 ?country= 와 같은지 archive.js 가 한 번 더 확인
  // ── 제품 · 크롤 ──
  ['GET', '/api/v1/products', 'read', 'list'], ['GET', '/api/v1/products-trash', 'read', 'list'],
  ['GET', '/api/v1/products/:slug', 'read', 'slug'], ['DELETE', '/api/v1/products/:slug', 'crawl', 'slug'],
  ['POST', '/api/v1/products-trash/restore', 'crawl', 'body'], ['POST', '/api/v1/products/:slug/geo', 'build', 'slug'],
  ['POST', '/api/v1/crawl', 'crawl', 'url'],
  ['GET', '/api/v1/jobs/:id', 'read'], ['GET', '/api/v1/jobs/:id/stream', 'read'], ['GET', '/api/v1/jobs/:id/ebay-html', 'read'],
  // ── 빌더: 읽기 ──
  ...['/api/v1/content-html', '/api/v1/ebay-html', '/api/v1/listing', '/api/v1/listing-template', '/api/v1/listing-templates', '/api/v1/listing/index', '/api/v1/listing/draft',
    '/api/v1/listing/shopee', '/api/v1/listing/text', '/api/v1/amazon-features', '/api/v1/product-videos', '/api/v1/video', '/api/v1/video-frames', '/api/v1/img-cache', '/api/v1/img-cache/has', '/api/v1/img-cache/fresh',
    '/api/v1/img-thumb', '/api/v1/image-crop', '/api/v1/edits', '/api/v1/edits/list', '/api/v1/bundle/:id', '/api/v1/fullshot', '/api/pcg-vision/progress', '/api/proxy-image', '/api/v1/lg-fetch',
  ].map((p) => ['GET', p, 'read', 'url']),
  ['GET', '/api/v1/sg-text', 'read', 'qreq'], ['POST', '/api/v1/sg-text', 'build', 'body'],   // Product info text, Singapore (sg-listing.js — country=sg only)
  // ── 빌더: 만들기 · 저장 ──
  ...['/api/v1/amazon-features', '/api/v1/amazon-images', '/api/v1/amazon-modules', '/api/v1/amazon-stack', '/api/v1/listing', '/api/v1/listing/delete', '/api/v1/listing/pin',
    '/api/v1/listing-template', '/api/v1/edits/keep', '/api/v1/video-frame', '/api/v1/bundle', '/api/v1/export-file', '/api/v1/fullshot', '/api/v1/pdp-summary', '/api/v1/slice-html',
    '/api/analyze', '/api/ebay-analyze', '/api/ebay-clone', '/api/ebay-generate', '/api/pcg', '/api/pcg-vision',
  ].map((p) => ['POST', p, 'build', 'url']),
  ['PUT', '/api/v1/edits', 'build', 'url'], ['DELETE', '/api/v1/edits', 'build', 'url'],
  ['GET', '/api/v1/pdp-top', 'read', 'url'], ['POST', '/api/v1/pdp-top/human', 'build', 'body'],   // SG PDP 상단 Human written (pdp-top.js, body.country = sg)
];

// 앱 폴더 (화면) — HTML 은 아래 권한, 나머지 파일(JS · CSS · 그림 · 글꼴)은 누구나
const APP_DIRS = ['amazon-aplus', 'archive', 'bulk', 'clia', 'css', 'ebay-listing', 'fonts', 'guide', 'review', 'shared', 'shopee-lazada-pdp', 'auth', 'admin', 'requests', 'campaign', 'home', 'contents'];   // accounts/ → admin/accounts/ (2026-12-03)
const PAGES = {
  home: 'public',      // Home (2026-12-17) — 화면은 campaign/index.html Home 모드 (server.js). 로그인 안 했으면 /clia/ 로그인으로. 할 일은 /api/v1/campaigns 권한대로
  contents: 'public',  // Contents (2026-12-17) — 같은 화면 Contents 모드. 빌더 · 요청은 /api/v1/campaigns 권한대로
  clia: 'public',      // 허브 틀 — 로그인 화면이 여기 있다. 제품 목록 등 내용은 API 가 막는다
  review: 'public',    // 검토 · 승인 화면 틀 — 공유 링크의 「LG.com과 비교」 새 탭이 쓴다 (내용은 API 가 막는다)
  auth: 'public',      // 로그인 · 가입 · 비밀번호 재설정 · 권한 없음
  bulk: 'bulk.view', archive: 'archive.read', admin: 'accounts', guide: 'user', requests: 'user', campaign: 'user',   // admin: 어드민 (계정 관리 등) — 관리자만
  'amazon-aplus': 'read', 'ebay-listing': 'read', 'shopee-lazada-pdp': 'read', css: 'public', fonts: 'public', shared: 'public',
};

// 옮긴 폴더: 예전 주소는 새 주소로 보내기만 한다 (admin-routes.js) — 누구나 받고, 새 주소가 다시 검사한다
const MOVED = { accounts: 'public' };   // /accounts/ → /admin/accounts/ (2026-12-03)

// 주소 → 정규식 (':이름' 한 칸 · '*' 나머지 전부)
function compile(p) {
  const keys = [];
  const re = '^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\/\*$/, '(?:/(.*))?').replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$';
  return { re: new RegExp(re), keys };
}
const TABLE = ROUTES.map(([m, p, cap, corp]) => ({ m, p, cap, corp: corp || null, ...compile(p) }));

/** 이 요청에 맞는 줄 → { cap, corp, params, p } · 없으면 null */
function match(method, path) {
  for (const r of TABLE) {
    if (r.m !== '*' && r.m !== method && !(r.m === 'GET' && method === 'HEAD')) continue;
    const m = r.re.exec(path);
    if (!m) continue;
    const params = {};
    r.keys.forEach((k, i) => { try { params[k] = decodeURIComponent(m[i + 1]); } catch (_) { params[k] = m[i + 1]; } });
    return { cap: r.cap, corp: r.corp, params, p: r.p };
  }
  return null;
}
/** 화면 · 파일 주소 → 필요한 권한 ('public' · 'user' · cap · 'admin-only') */
function pageCap(path) {
  const seg = path.split('/')[1] || '';
  if (!APP_DIRS.includes(seg)) return MOVED[seg] || 'admin-only';
  const isPage = /\/$/.test(path) || /\.html?$/i.test(path) || !/\.[a-z0-9]{1,6}$/i.test(path.split('/').pop());
  if (!isPage) return 'public';
  return PAGES[seg] || 'read';
}
/** 역할이 이 권한을 가졌는지 */
function can(role, cap) {
  const r = ROLES[role];
  if (!r) return false;
  if (cap === 'user') return true;
  return r.caps.includes(cap);
}
const allCorps = (role) => !!(ROLES[role] && ROLES[role].all);

module.exports = { orgLabel, checkCapOf, CORP_CODE, CORP_LABEL, OLD_CORP_CODE, corpText, CAPS, ROLES, ACCESS, MEMBER_ROLES, ACCESS_LABEL, ROLE_LABEL, accessOf, roleText, capsOf, LEGACY, roleOf, CORPS, ORGS, ROUTES, TABLE, APP_DIRS, PAGES, match, pageCap, can, allCorps, compile };
