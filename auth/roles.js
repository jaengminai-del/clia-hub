/**
 * auth/roles.js — 권한 · 역할 · 주소 표 (2026-12-03). 권한을 바꾸려면 이 파일의 표만 고친다.
 *
 * 계정 = 역할 1칸(버튼 권한, 아래 ROLES) + 소속 1칸(org, 내 할 일 · 기본 화면) + 담당 법인 (2026-12-09 장혁님 결정).
 *   예전 이름은 LEGACY 로 옮긴다: operator → editor · approver → manager · channel → editor (소속 게시) — auth/store.js migrateRoles
 *
 * 주소 (ROUTES): [방법, 주소, 권한, 법인 찾는 법]. 위에서부터 처음 맞는 줄. 표에 없는 /api/ 는 admin 만 (닫힌 쪽이 기본).
 *   권한 'public' = 로그인 없이 · 'user' = 로그인한 활성 계정이면 누구나 · 그 밖은 CAPS 중 하나 (함수면 요청을 보고 고른다)
 *   법인 찾는 법 (corp): 'job'(:job 의 작업 법인) · 'slug'(:slug 제품) · 'q'(?country=) · 'qreq'(?country= 꼭 있어야 — 전체 법인 계정 빼고)
 *     · 'url'(본문 · 주소의 lg.com 주소) · 'body'(본문 country) · 'slugs'(본문 slugs[]) · 'events'(?job= · ?slug=) · 'list'(목록을 담당 법인으로 거른다 — 라우트가 req.authCorps 를 본다)
 * 페이지 (PAGES): 앱 폴더의 HTML 만 권한을 본다. 앱 폴더의 JS · CSS · 그림은 누구나 (공유 링크 화면이 같은 파일을 쓴다).
 *   앱 폴더가 아닌 것(서버 소스 · media-cache · docs · tests …)은 정적 파일로 내보내지 않는다 (server.js, 2026-12-03 — 전에는 express.static('.') 이 저장소 전체를 내줬다).
 */
const CAPS = ['read', 'crawl', 'build', 'bulk.run', 'bulk.view', 'bulk.download', 'review.read', 'review.approve', 'review.changes', 'review.prepare', 'archive.read', 'accounts',
  'publish.mark', 'request.create'];   // 뒤 둘은 자리만 (게시 완료 표시 · 요청 만들기 — 3P 작업 때 화면 · 주소가 생긴다)

// 역할 4개 = 버튼 권한 (2026-12-09 장혁님 결정 — #157 의 「권한(Admin/Member) + 역할」 2칸을 역할 1칸으로)
//   admin    관리자   전부 + 계정 관리 · 모든 법인 (HSAD 운영 · LGE HQ)
//   editor   에디터   크롤 · 제작 · 벌크 · 승인 요청 · 수정(Fix) · 엑셀 받기 · 게시 완료 표시 — 담당 법인 (예: HSAD TH 제작팀 · 게시 담당)
//   manager  매니저   요청 · 승인 · 수정 요청 · 빼기 · 체크리스트 — 자기가 만든 작업은 승인 못 한다 (self_approval) — 담당 법인 (예: LGE TH, 법인 승인 주체)
//   viewer   뷰어     보기만 — 담당 법인
//   담당 법인이 없는 admin 아닌 계정은 아무것도 못 본다 (계정 관리에 「법인 지정 필요」)
//   엑셀 받기는 그 작업의 승인이 모두 끝난 뒤에만 (bulk-jobs.js deliveryDenial — 역할과 따로, 관리자도 같다)
const ROLES = {
  admin: { all: true, caps: CAPS },
  editor: { all: false, caps: ['read', 'crawl', 'build', 'bulk.run', 'bulk.view', 'bulk.download', 'review.read', 'review.prepare', 'archive.read', 'publish.mark'] },
  manager: { all: false, caps: ['read', 'bulk.view', 'review.read', 'review.approve', 'review.changes', 'archive.read', 'request.create'] },
  viewer: { all: false, caps: ['read', 'bulk.view', 'review.read', 'archive.read'] },
};
// 소속 (org, 2026-12-09) — 내 할 일 · 기본 화면을 정하는 한 칸 (docs/3p-process/03-states-roles.md 「역할 × 조직」). 저장 · 표시만, 권한은 역할로만 (예외 없음)
//   2026-12-10 장혁님: BU 는 LGE Subsidiary 와 같은 것이라 없앰 (BU 검토 자리 review.bu 도). 벌크 리뷰의 BU(제품 사업부)와는 다른 것
const ORG_TYPES = ['hsad', 'corp', 'hq', 'publisher'];
const ORG_LABEL = {   // 보기 이름 (2026-12-10 장혁님). publisher = 마케팅 · 광고 대행사: HSAD TH · 다른 나라 마케팅 · 광고 대행사 (가입 화면 Others 의 「Marketing / Ad agency」 와 같은 말)
  en: { hsad: 'HSAD HQ', corp: 'LGE Subsidiary', hq: 'LGE HQ', publisher: 'Marketing / Ad agency' },
  ko: { hsad: 'HSAD HQ', corp: 'LGE 법인', hq: 'LGE HQ', publisher: '마케팅 · 광고 대행사' },
  th: { hsad: 'HSAD HQ', corp: 'บริษัทในเครือ LGE', hq: 'LGE HQ', publisher: 'เอเจนซี่การตลาด/โฆษณา' },
  de: { hsad: 'HSAD HQ', corp: 'LGE-Landesgesellschaft', hq: 'LGE HQ', publisher: 'Marketing- / Werbeagentur' },
  ar: { hsad: 'HSAD HQ', corp: 'شركة LGE التابعة', hq: 'LGE HQ', publisher: 'وكالة تسويق / إعلان' },
};
// 화면 말 (계정 관리 · 허브 · 메일) — 다섯 언어. 예전 'Viewer (LGE HQ)' · 'Approver (corporation)' 같은 꼬리말 없이
// 승인도 하는 에디터 (2026-12-24 장혁님): 계정마다 켜는 approver — 태국처럼 한 사람이 검토부터 엑셀 받기까지 할 때.
//   에디터에게만 더한다 (매니저 · 관리자는 이미 되고, 뷰어는 보기만). 담당 법인 · 본인 승인 금지(guard.js selfApproval)는 그대로
const APPROVER_CAPS = ['review.approve', 'review.changes'];
const isApprover = (a) => !!a && a.role === 'editor' && a.approver === true;
const APPROVER_LABEL = { en: 'can approve', ko: '승인 가능', th: 'อนุมัติได้', de: 'kann freigeben', ar: 'يمكنه الموافقة' };
const ROLE_LABEL = {
  en: { admin: 'Admin', editor: 'Editor', manager: 'Manager', viewer: 'Viewer' },
  ko: { admin: '관리자', editor: '에디터', manager: '매니저', viewer: '뷰어' },
  th: { admin: 'ผู้ดูแล', editor: 'ผู้แก้ไข', manager: 'ผู้จัดการ', viewer: 'ผู้ดู' },
  de: { admin: 'Admin', editor: 'Bearbeiter', manager: 'Manager', viewer: 'Lesen' },
  ar: { admin: 'مسؤول', editor: 'محرر', manager: 'مدير', viewer: 'مشاهد' },
};
/** 역할 표시 글 — 'Manager' · '매니저' */
function roleText(role, lang) {
  const L = ROLE_LABEL[lang] ? lang : 'en';
  return ROLES[role] ? ROLE_LABEL[L][role] : role || '';
}
const orgOf = (o) => (ORG_TYPES.includes(o) ? o : '');
/** 계정의 역할 글 — 'Editor · can approve' */
const roleTextOf = (a, lang) => roleText(a && a.role, lang) + (isApprover(a) ? ' · ' + (APPROVER_LABEL[lang] || APPROVER_LABEL.en) : '');
/** 권한 (소속은 권한을 바꾸지 않는다). x: 역할 이름 또는 { role, approver } */
const capsOf = (x) => { const r = ROLES[x && x.role !== undefined ? x.role : x]; return r ? [...r.caps, ...(isApprover(x) ? APPROVER_CAPS : [])] : []; };
// 예전 이름 → 지금 역할 (저장된 계정 · AUTH_API_TOKEN_ROLE 이 예전 이름이어도). channel 은 auth/store.js migrateRoles 가 소속을 「게시」로
const LEGACY = { operator: 'editor', approver: 'manager', channel: 'editor' };
const roleOf = (r) => (ROLES[r] ? r : LEGACY[r] || null);
const CORPS = ['uk', 'de', 'th', 'sg', 'sa'];   // clia/index.html CORPS 와 같은 법인 — 계정이 볼 수 있는 범위(담당 법인)
// 가입 때 고르는 소속 법인 (Corporation): LG전자 법인 + LGE HQ (2026-12-10) + HSAD + 마케팅 · 광고 대행사(이름을 적는다). 볼 수 있는 범위는 관리자가 승인하면서 정한다
//   hq 는 소속일 뿐 담당 법인(CORPS)이 아니다 — HQ 로 가입한 사람이 무엇을 볼지는 승인할 때 관리자가 고른다
const ORGS = [...CORPS, 'hq', 'hsad', 'hsadth', 'other'];   // hsadth = HSAD TH (HSAD 태국, 2026-12-10 — 태국 Shopee 제작)
// 소속 법인 이름 (2026-12-02 피드백 — 가입 · 계정 화면 · 메일): LG전자 법인 코드. 담당 법인(권한) 목록은 나라 이름 그대로
const CORP_CODE = { uk: 'LGEUK', de: 'LGEDE', th: 'LGETH', sg: 'LGESG', sa: 'LGESJ' };
const ORG_NAME = { ...CORP_CODE, hq: 'LGE HQ', hsad: 'HSAD', hsadth: 'HSAD TH' };   // 소속 표시 (가입 · 계정 관리 · 메일). other 는 적은 회사 이름
// 기록 · 화면에 붙는 소속 한 줄 (2026-12-10, 「누가 만들고 누가 리뷰했나」): LGE 법인 → 「LGE TH」, HSAD → 「HSAD」(담당 법인이 하나면 「HSAD TH」),
//   LGE HQ → 「LGE HQ」, 마케팅 · 광고 대행사 → 회사 이름. 모르면 ''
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

// 벌크 Check · Review 버튼 — 작업 화면 · 공유 링크가 같은 표를 쓴다 (2026-12-10 장혁님, bulk-share.js):
//   승인 · 빼기 · 되돌리기는 review.approve, 수정 요청은 review.changes (둘 다 매니저 · 관리자), 다시 준비는 bulk.run (에디터 · 관리자).
//   그전에는 빼기 · 되돌리기가 bulk.run 이라 에디터가 빼고 매니저는 작업 화면에서 못 뺐다 — 무엇을 내보낼지는 승인하는 쪽이 정한다
const checkCapOf = (a) => (a === 'ok' || a === 'remove' || a === 'undo' ? 'review.approve' : a === 'changes' ? 'review.changes' : 'bulk.run');
const checkCap = (req) => checkCapOf(String((req.body || {}).action || ''));

// 그림 올리기: 넣는 사람(에디터) 또는 수정 요청에 붙이는 사람(매니저)
const pictureCap = (req) => (req.user && can(req.user, 'build') ? 'build' : 'review.changes');
const ROUTES = [
  // ── 로그인 없이 ──
  ['GET', '/', 'public'], ['GET', '/favicon.ico', 'public'], ['GET', '/api/health', 'public'], ['GET', '/healthz', 'public'],
  ['*', '/api/v1/auth/*', 'public'],                // 로그인 · 가입 · 비밀번호 (안에서 따로 막는다)
  ['GET', '/bulk/s/:token', 'public'], ['*', '/api/v1/share/*', 'public'],   // 공유 링크: 토큰이 그 작업의 Review 만 연다 (bulk-share.js)
  ['GET', '/bulk/f/:token', 'public'], ['*', '/api/v1/fix/*', 'public'],     // 수정용 링크 (Fix = Build): 토큰이 그 작업의 Fix 빌더만 연다
  ['GET', '/media/*', 'public'],                    // 상세 이미지 · 캡처 · 내보낸 파일 — Shopee · Lazada 가 엑셀의 이미지 주소를 로그인 없이 받는다
  // ── 계정 관리 ──
  ['*', '/api/v1/accounts', 'accounts'], ['*', '/api/v1/accounts/*', 'accounts'],
  ['*', '/api/v1/admin', 'accounts'], ['*', '/api/v1/admin/*', 'accounts'],   // 어드민 API (2026-12-03)
  ['POST', '/api/v1/lg-proxy', 'public'], ['GET', '/api/v1/lg-proxy/stats', 'public'],   // 배너 디자이너 — 로그인 대신 서비스 토큰(LG_PROXY_TOKEN)을 lg-proxy.js 가 본다 (2026-12-15)
  // 줄 서기 · 돌려주기는 주소 안에서 막는다 (127.0.0.1 파이썬 · 또는 LG_GATE_TOKEN 이 맞는 다른 CLIA 프로세스 — 스테이징 · 재배포 중 이전 서버, 2026-12-19). 로그인 쿠키가 없다
  ['POST', '/api/v1/lg-slot', 'public'], ['POST', '/api/v1/lg-slot/done', 'public'],
  ['*', '/api/v1/svc-note', 'accounts'],   // 서버가 띄운 파이썬만 (127.0.0.1 + 내부 머리 = system) — system-status.js
  ['*', '/api/v1/lg-slot', 'accounts'], ['*', '/api/v1/lg-slot/*', 'accounts'], ['GET', '/api/v1/precrawl/stats', 'accounts'],   // lg.com 속도 상한 줄 — 서버가 띄운 파이썬만(127.0.0.1 + 내부 머리 = system). 사람에게는 관리자 (2026-12-14, lg-rate.js)
  // ── 벌크 ──
  ['GET', '/api/v1/bulk/config', 'user'],
  ['GET', '/api/v1/bulk/classify', 'bulk.run'], ['GET', '/api/v1/bulk/estimate', 'bulk.run'], ['GET', '/api/v1/bulk/match-sku', 'bulk.run', 'q'],
  ['POST', '/api/v1/bulk/upload', 'bulk.run', 'body'], ['GET', '/api/v1/bulk/upload/:id', 'bulk.run'],
  ['POST', '/api/v1/bulk/analyze', 'bulk.run', 'body'], ['POST', '/api/v1/bulk/build', 'bulk.run', 'body'],
  ['POST', '/api/v1/bulk/groups', 'bulk.run', 'body'], ['POST', '/api/v1/bulk/jobs/:job/parts', 'bulk.run', 'job'],   // 통합 벌크 업로드 (bulk-group.js, 2026-12-23)
  ['GET', '/api/v1/bulk/jobs', 'bulk.view', 'q'],   // 지난 업로드 목록 (?country=&channel=)
  ['GET', '/api/v1/bulk/jobs/:job', 'bulk.view', 'job'], ['GET', '/api/v1/bulk/jobs/:job/cell', 'bulk.view', 'job'], ['GET', '/api/v1/bulk/jobs/:job/texts', 'bulk.view', 'job'], ['GET', '/api/v1/bulk/jobs/:job/lg', 'bulk.view', 'job'], ['GET', '/api/v1/bulk/jobs/:job/asis', 'bulk.view', 'job'],
  ['GET', '/api/v1/bulk/jobs/:job/file', 'bulk.download', 'job'], ['POST', '/api/v1/bulk/jobs/:job/hide', 'accounts', 'job'],   // 지난 업로드 숨기기 — 관리자만 (2026-12-11)
  ['POST', '/api/v1/bulk/jobs/:job/cancel', 'bulk.run', 'job'], ['POST', '/api/v1/bulk/jobs/:job/notify', 'bulk.run', 'job'],
  ['POST', '/api/v1/bulk/jobs/:job/check', checkCap, 'job'], ['POST', '/api/v1/bulk/jobs/:job/final-check', 'review.approve', 'job'],
  ['*', '/api/v1/bulk/jobs/:job/share', 'bulk.run', 'job'], ['GET', '/api/v1/bulk/jobs/:job/fix', 'bulk.view', 'job'], ['GET', '/api/v1/bulk/jobs/:job/fix/pdp', 'bulk.view', 'job'], ['POST', '/api/v1/bulk/jobs/:job/fix/save', 'build', 'job'],
  ['GET', '/api/v1/bulk/jobs/:job/images', 'bulk.view', 'job'], ['POST', '/api/v1/bulk/jobs/:job/images', 'build', 'job'],   // Shopee 에 넣을 이미지 (2026-12-24)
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
];

// 앱 폴더 (화면) — HTML 은 아래 권한, 나머지 파일(JS · CSS · 그림 · 글꼴)은 누구나
const APP_DIRS = ['amazon-aplus', 'archive', 'bulk', 'clia', 'css', 'ebay-listing', 'fonts', 'guide', 'review', 'shared', 'shopee-lazada-pdp', 'auth', 'admin'];   // accounts/ → admin/accounts/ (2026-12-03)
const PAGES = {
  clia: 'public',      // 허브 틀 — 로그인 화면이 여기 있다. 제품 목록 등 내용은 API 가 막는다
  review: 'public',    // 검토 · 승인 화면 틀 — 공유 링크의 「LG.com과 비교」 새 탭이 쓴다 (내용은 API 가 막는다)
  auth: 'public',      // 로그인 · 가입 · 비밀번호 재설정 · 권한 없음
  bulk: 'bulk.view', archive: 'archive.read', admin: 'accounts', guide: 'user',   // 어드민 (계정 관리 등) — 관리자만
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
function can(x, cap) {   // x: 역할 이름 또는 { role, approver }
  const r = ROLES[x && x.role !== undefined ? x.role : x];
  if (!r) return false;
  if (cap === 'user') return true;
  return r.caps.includes(cap) || (isApprover(x) && APPROVER_CAPS.includes(cap));
}
const allCorps = (role) => !!(ROLES[role] && ROLES[role].all);

// 소속이 정하는 담당 법인 기본값 (승인 창에 미리 체크 — 관리자가 바꿀 수 있다): LG전자 법인은 그 법인, HSAD TH 는 태국
const corpOfOrg = (o) => (o === 'hsadth' ? 'th' : CORPS.includes(o) ? o : '');
module.exports = { CORP_CODE, ORG_NAME, corpOfOrg, orgLabel, checkCapOf, CAPS, ROLES, ROLE_LABEL, ORG_TYPES, ORG_LABEL, orgOf, roleText, roleTextOf, isApprover, capsOf, LEGACY, roleOf, CORPS, ORGS, ROUTES, TABLE, APP_DIRS, PAGES, match, pageCap, can, allCorps, compile };
