/**
 * auth/roles.js — 역할 · 권한 · 주소 표 (2026-12-02). 권한을 바꾸려면 이 파일의 표만 고친다.
 *
 * 역할 (ROLES): 무엇을 할 수 있는지(caps) + 법인 범위(all: 모든 법인 · 아니면 계정의 담당 법인만)
 *   세 가지 (2026-12-03 피드백 — 예전 operator · approver · channel 은 editor 로 옮긴다, LEGACY)
 *   admin    관리자   전부 + 계정 관리 · Review 승인 · 모든 법인
 *   editor   에디터   담당 법인의 크롤 · 빌더 · 벌크(업로드 · 준비 · Check · Review 수정 · 수정 요청) · Review 승인 · 공유 링크 · 엑셀 받기 · Archive
 *   viewer   뷰어     담당 법인 읽기 · 엑셀 받기 (바꾸지 못한다)
 *   (2026-12-03 장혁님 결정) 에디터도 승인한다 · 뷰어도 담당 법인만 — 모든 법인은 관리자뿐. 담당 법인이 없는 계정은 아무것도 못 본다 (계정 관리에 「법인 지정 필요」)
 * 담당 (DUTIES, 2026-12-03 장혁님 결정): 에디터 계정마다 관리자가 고른다 (하나 이상) — 관리자는 전부, 뷰어는 없음 (보기만)
 *   request  요청자   수정 요청 (요청 화면이 생기면 그 화면도)
 *   produce  제작자   크롤 · 빌더 · 벌크 업로드 · 준비 · 다시 준비 · 빼기 · 공유 링크
 *   approve  승인자   Review · 벌크 Check · 목록 일괄 승인 + 수정 요청 + 제작자의 일 전부 (approve ⊃ produce, 2026-12-03 장혁님 결정 — 승인자는 제작도 한다)
 *   역할의 caps 가 상한, 그중 DUTY_CAPS 에 걸린 것은 담당이 있어야 (capsOf). 자기가 만든 벌크 작업은 승인 못 한다 (관리자는 대리 승인 — via admin_override)
 *
 * 주소 (ROUTES): [방법, 주소, 권한, 법인 찾는 법]. 위에서부터 처음 맞는 줄. 표에 없는 /api/ 는 admin 만 (닫힌 쪽이 기본).
 *   권한 'public' = 로그인 없이 · 'user' = 로그인한 활성 계정이면 누구나 · 그 밖은 CAPS 중 하나 (함수면 요청을 보고 고른다)
 *   법인 찾는 법 (corp): 'job'(:job 의 작업 법인) · 'slug'(:slug 제품) · 'q'(?country=) · 'qreq'(?country= 꼭 있어야 — 전체 법인 계정 빼고)
 *     · 'url'(본문 · 주소의 lg.com 주소) · 'body'(본문 country) · 'slugs'(본문 slugs[]) · 'events'(?job= · ?slug=) · 'list'(목록을 담당 법인으로 거른다 — 라우트가 req.authCorps 를 본다)
 * 페이지 (PAGES): 앱 폴더의 HTML 만 권한을 본다. 앱 폴더의 JS · CSS · 그림은 누구나 (공유 링크 화면이 같은 파일을 쓴다).
 *   앱 폴더가 아닌 것(서버 소스 · media-cache · docs · tests …)은 admin 만 — 지금은 express.static('.') 이 저장소 전체를 내준다 (켜면 막힘).
 */
const CAPS = ['read', 'crawl', 'build', 'bulk.run', 'bulk.view', 'bulk.download', 'review.read', 'review.approve', 'review.changes', 'review.prepare', 'archive.read', 'accounts'];

const ROLES = {
  admin: { all: true, caps: CAPS },
  editor: { all: false, caps: ['read', 'crawl', 'build', 'bulk.run', 'bulk.view', 'bulk.download', 'review.read', 'review.approve', 'review.changes', 'review.prepare', 'archive.read'] },
  viewer: { all: false, caps: ['read', 'bulk.view', 'bulk.download', 'review.read', 'archive.read'] },
};
// 화면 말 (계정 관리 · 허브) — 다섯 언어
const ROLE_LABEL = {
  en: { admin: 'Admin', editor: 'Editor', viewer: 'Viewer' },
  ko: { admin: '관리자', editor: '에디터', viewer: '뷰어' },
  th: { admin: 'ผู้ดูแล', editor: 'ผู้แก้ไข', viewer: 'ผู้ดู' },
  de: { admin: 'Admin', editor: 'Bearbeiter', viewer: 'Lesen' },
  ar: { admin: 'مسؤول', editor: 'محرر', viewer: 'مشاهد' },
};
// 담당 (에디터) — 화면 말은 다섯 언어
const DUTIES = ['request', 'produce', 'approve'];
const DUTY_CAPS = { request: ['review.changes'], produce: ['crawl', 'build', 'bulk.run', 'review.prepare'], approve: ['review.approve', 'review.changes'] };
const DUTY_GATED = [...new Set(Object.values(DUTY_CAPS).flat())];
const DUTY_LABEL = {
  en: { request: 'Requester', produce: 'Producer', approve: 'Approver' },
  ko: { request: '요청자', produce: '제작자', approve: '승인자' },
  th: { request: 'ผู้ขอ', produce: 'ผู้ผลิต', approve: 'ผู้อนุมัติ' },
  de: { request: 'Anfragende', produce: 'Ersteller', approve: 'Freigebende' },
  ar: { request: 'مقدّم الطلب', produce: 'المنتج', approve: 'المعتمِد' },
};
/** 담당 정리: 아는 것만 · 승인자면 제작자도 (approve ⊃ produce) */
const normDuties = (duties) => { const d = new Set((Array.isArray(duties) ? duties : []).filter((x) => DUTIES.includes(x))); if (d.has('approve')) d.add('produce'); return DUTIES.filter((x) => d.has(x)); };
/** 계정의 담당 — 관리자는 전부, 뷰어 · 없는 역할은 없음, 에디터는 저장된 것 (승인자면 제작자도) */
const dutiesOf = (role, duties) => (role === 'admin' ? DUTIES.slice() : role === 'editor' ? normDuties(duties) : []);
/** 역할 + 담당으로 실제로 할 수 있는 것 */
function capsOf(role, duties) {
  const r = ROLES[role]; if (!r) return [];
  if (role === 'admin') return r.caps.slice();
  const extra = new Set(dutiesOf(role, duties).flatMap((d) => DUTY_CAPS[d]));
  return r.caps.filter((c) => !DUTY_GATED.includes(c) || extra.has(c));
}
// 예전 역할 → 지금 역할 + 담당 (저장된 계정 · AUTH_API_TOKEN_ROLE 이 예전 이름이어도)
//   operator → 에디터 · 제작자 / approver → 에디터 · 승인자 (+ 제작자) / channel → 뷰어 (엑셀 받기만 하던 역할 — 제작 없음)
const LEGACY = { operator: { role: 'editor', duties: ['produce'] }, approver: { role: 'editor', duties: ['produce', 'approve'] }, channel: { role: 'viewer', duties: [] } };
const roleOf = (r) => (ROLES[r] ? r : LEGACY[r] ? LEGACY[r].role : null);
const CORPS = ['uk', 'de', 'th', 'sg', 'sa'];   // clia/index.html CORPS 와 같은 법인 — 계정이 볼 수 있는 범위(담당 법인)
// 가입 때 고르는 소속 법인 (Corporation): LG전자 법인 + HSAD + 외부 제작사(이름을 적는다). 볼 수 있는 범위는 관리자가 승인하면서 정한다
const ORGS = [...CORPS, 'hsad', 'other'];
// 소속 법인 이름 (2026-12-02 피드백 — 가입 · 계정 화면 · 메일): LG전자 법인 코드. 담당 법인(권한) 목록은 나라 이름 그대로
const CORP_CODE = { uk: 'LGEUK', de: 'LGEDE', th: 'LGETH', sg: 'LGESG', sa: 'LGESJ' };

// 벌크 Check · Review 버튼: 승인은 review.approve, 수정 요청은 review.changes, 빼기 · 되돌리기 · 다시 준비는 bulk.run (지금은 에디터 · 관리자 모두)
const checkCap = (req) => { const a = String((req.body || {}).action || ''); return a === 'ok' ? 'review.approve' : a === 'changes' ? 'review.changes' : 'bulk.run'; };

const ROUTES = [
  // ── 로그인 없이 ──
  ['GET', '/', 'public'], ['GET', '/favicon.ico', 'public'], ['GET', '/api/health', 'public'], ['GET', '/healthz', 'public'],
  ['*', '/api/v1/auth/*', 'public'],                // 로그인 · 가입 · 비밀번호 (안에서 따로 막는다)
  ['GET', '/bulk/s/:token', 'public'], ['*', '/api/v1/share/*', 'public'],   // 공유 링크: 토큰이 그 작업의 Review 만 연다 (bulk-share.js)
  ['GET', '/media/*', 'public'],                    // 상세 이미지 · 캡처 · 내보낸 파일 — Shopee · Lazada 가 엑셀의 이미지 주소를 로그인 없이 받는다
  // ── 계정 관리 ──
  ['*', '/api/v1/accounts', 'accounts'], ['*', '/api/v1/accounts/*', 'accounts'],
  // ── 벌크 ──
  ['GET', '/api/v1/bulk/config', 'user'],
  ['GET', '/api/v1/bulk/classify', 'bulk.run'], ['GET', '/api/v1/bulk/estimate', 'bulk.run'], ['GET', '/api/v1/bulk/match-sku', 'bulk.run', 'q'],
  ['POST', '/api/v1/bulk/upload', 'bulk.run', 'body'], ['GET', '/api/v1/bulk/upload/:id', 'bulk.run'],
  ['POST', '/api/v1/bulk/analyze', 'bulk.run', 'body'], ['POST', '/api/v1/bulk/build', 'bulk.run', 'body'],
  ['GET', '/api/v1/bulk/jobs/:job', 'bulk.view', 'job'], ['GET', '/api/v1/bulk/jobs/:job/cell', 'bulk.view', 'job'], ['GET', '/api/v1/bulk/jobs/:job/lg', 'bulk.view', 'job'],
  ['GET', '/api/v1/bulk/jobs/:job/file', 'bulk.download', 'job'],
  ['POST', '/api/v1/bulk/jobs/:job/cancel', 'bulk.run', 'job'], ['POST', '/api/v1/bulk/jobs/:job/notify', 'bulk.run', 'job'],
  ['POST', '/api/v1/bulk/jobs/:job/check', checkCap, 'job'],
  ['*', '/api/v1/bulk/jobs/:job/share', 'bulk.run', 'job'], ['POST', '/api/v1/bulk/jobs/:job/share/mail', 'bulk.run', 'job'],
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
  // ── 제품 · 크롤 ──
  ['GET', '/api/v1/products', 'read', 'list'], ['GET', '/api/v1/products-trash', 'read', 'list'],
  ['GET', '/api/v1/products/:slug', 'read', 'slug'], ['DELETE', '/api/v1/products/:slug', 'crawl', 'slug'],
  ['POST', '/api/v1/products-trash/restore', 'crawl', 'body'], ['POST', '/api/v1/products/:slug/geo', 'build', 'slug'],
  ['POST', '/api/v1/crawl', 'crawl', 'url'],
  ['GET', '/api/v1/jobs/:id', 'read'], ['GET', '/api/v1/jobs/:id/stream', 'read'], ['GET', '/api/v1/jobs/:id/ebay-html', 'read'],
  // ── 빌더: 읽기 ──
  ...['/api/v1/content-html', '/api/v1/ebay-html', '/api/v1/listing', '/api/v1/listing-template', '/api/v1/listing-templates', '/api/v1/listing/index', '/api/v1/listing/draft',
    '/api/v1/listing/shopee', '/api/v1/listing/text', '/api/v1/amazon-features', '/api/v1/product-videos', '/api/v1/video', '/api/v1/video-frames', '/api/v1/img-cache',
    '/api/v1/img-thumb', '/api/v1/image-crop', '/api/v1/edits', '/api/v1/edits/list', '/api/v1/bundle/:id', '/api/v1/fullshot', '/api/pcg-vision/progress', '/api/proxy-image', '/api/v1/lg-fetch',
  ].map((p) => ['GET', p, 'read', 'url']),
  // ── 빌더: 만들기 · 저장 ──
  ...['/api/v1/amazon-features', '/api/v1/amazon-images', '/api/v1/amazon-modules', '/api/v1/amazon-stack', '/api/v1/listing', '/api/v1/listing/delete', '/api/v1/listing/pin',
    '/api/v1/listing-template', '/api/v1/edits/keep', '/api/v1/video-frame', '/api/v1/bundle', '/api/v1/export-file', '/api/v1/fullshot', '/api/v1/pdp-summary', '/api/v1/slice-html',
    '/api/analyze', '/api/ebay-analyze', '/api/ebay-clone', '/api/ebay-generate', '/api/pcg', '/api/pcg-vision',
  ].map((p) => ['POST', p, 'build', 'url']),
  ['PUT', '/api/v1/edits', 'build', 'url'], ['DELETE', '/api/v1/edits', 'build', 'url'],
];

// 앱 폴더 (화면) — HTML 은 아래 권한, 나머지 파일(JS · CSS · 그림 · 글꼴)은 누구나
const APP_DIRS = ['amazon-aplus', 'archive', 'bulk', 'clia', 'css', 'ebay-listing', 'fonts', 'guide', 'review', 'shared', 'shopee-lazada-pdp', 'auth', 'accounts'];
const PAGES = {
  clia: 'public',      // 허브 틀 — 로그인 화면이 여기 있다. 제품 목록 등 내용은 API 가 막는다
  review: 'public',    // 검토 · 승인 화면 틀 — 공유 링크의 「LG.com과 비교」 새 탭이 쓴다 (내용은 API 가 막는다)
  auth: 'public',      // 로그인 · 가입 · 비밀번호 재설정 · 권한 없음
  bulk: 'bulk.view', archive: 'archive.read', accounts: 'accounts', guide: 'user',
  'amazon-aplus': 'read', 'ebay-listing': 'read', 'shopee-lazada-pdp': 'read', css: 'public', fonts: 'public', shared: 'public',
};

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
  if (!APP_DIRS.includes(seg)) return 'admin-only';
  const isPage = /\/$/.test(path) || /\.html?$/i.test(path) || !/\.[a-z0-9]{1,6}$/i.test(path.split('/').pop());
  if (!isPage) return 'public';
  return PAGES[seg] || 'read';
}
/** 역할이 이 권한을 가졌는지 — duties 를 주면 담당까지 (주지 않으면 역할의 상한) */
function can(role, cap, duties) {
  const r = ROLES[role];
  if (!r) return false;
  if (cap === 'user') return true;
  return (duties === undefined ? r.caps : capsOf(role, duties)).includes(cap);
}
const allCorps = (role) => !!(ROLES[role] && ROLES[role].all);

module.exports = { CORP_CODE, CAPS, ROLES, ROLE_LABEL, DUTIES, DUTY_CAPS, DUTY_LABEL, normDuties, dutiesOf, capsOf, LEGACY, roleOf, CORPS, ORGS, ROUTES, TABLE, APP_DIRS, PAGES, match, pageCap, can, allCorps, compile };
