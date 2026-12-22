// Home 시작 페이지 · PDP 별칭 (2026-12-17 장혁님 4번) — 진짜 server.js 를 띄운다 (저장소 · 메일 변수 없이, 빈 임시 폴더)
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

test('start page is Home; old addresses still work (/clia/, /requests/, /campaign/); /pdp is an alias of /clia/', { timeout: 90000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-home-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const port = await freePort();
  const env = { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, PORT: String(port), NODE_ENV: 'test', AUTH_EMAIL_VERIFY: '0', ACCOUNTS: 'on', AUTH_MODE: 'on' };
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (b) => { log += b; }); child.stderr.on('data', (b) => { log += b; });
  t.after(() => { child.kill('SIGKILL'); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) assert.fail('server exited: ' + log.slice(-2000));
    try { if ((await fetch(base + '/api/health')).ok) break; } catch (_) {}
    if (i > 300) assert.fail('server did not start: ' + log.slice(-2000));
    await new Promise((r) => setTimeout(r, 100));
  }
  const go = async (p) => { const r = await fetch(base + p, { redirect: 'manual' }); return [r.status, r.headers.get('location') || '']; };
  assert.deepEqual(await go('/'), [302, '/home/']);
  assert.deepEqual(await go('/?corp=th'), [302, '/home/?corp=th']);
  assert.deepEqual(await go('/pdp'), [302, '/clia/']);
  assert.deepEqual(await go('/pdp/?corp=sg&ticket=CLIA-1'), [302, '/clia/?corp=sg&ticket=CLIA-1']);
  assert.deepEqual(await go('/home'), [302, '/home/']);
  assert.deepEqual(await go('/contents?x=1'), [302, '/contents/?x=1']);
  // /home/ · /contents/ = 같은 화면 코드 (campaign/index.html) — 화면이 주소로 모드를 고른다. 로그인 없이 틀은 열림 (로그인 안 했으면 화면이 /clia/ 로그인으로)
  for (const p of ['/home/', '/contents/']) {
    const r = await fetch(base + p, { redirect: 'manual' });
    assert.equal(r.status, 200, p);
    assert.match(await r.text(), /const MODE = /, p);
  }
  assert.equal((await go('/clia/'))[0], 200);   // 예전 주소 = PDP
  const old = await go('/requests/');
  assert.ok([200, 302].includes(old[0]), String(old));
});

// 화면 코드에서 왼쪽 탭을 떼어 돌린다 — 그리는 것은 공용 shared/clia-nav.js (2026-12-17 장혁님: 모든 화면 한 곳)
const camp = () => read('campaign/index.html');
const NAV = require('../shared/clia-nav.js');
const STATUS = require('../shared/status.js');
function railFn({ me = null, caps = [], demo = false, view = 'requester', list = [] } = {}) {
  const src = camp();
  const pick = (a, b) => src.slice(src.indexOf(a), src.indexOf(b));
  const code = pick('function railItems()', '// Contents 서브 항목 키');
  const helpers = pick('const homeScope =', 'function vHome()');
  return new Function('ME', 'CAPS', 'DEMO', 'NOCORP', 'LIST', 'role', 'count', 'CliaStatus', 'reviewer', 'CliaNav', helpers + code + '\nreturn railItems;')(me, caps, demo, false, list, () => view, () => 2, STATUS, () => !!me && me.canRequest && view === 'requester', NAV);
}
const navOf = (o, cur = 'home', sub = null) => NAV.items({ cur, sub, ...railFn(o)() });
const labels = (items) => items.map((x) => x.l);

test('left menu is the big pages only: Home · Contents · PDP Clinic · Admin (no Requests — merged into Home) — one shared file', () => {
  const me = { canRequest: true, kind: 'manager' };
  assert.deepEqual(labels(navOf({ me: { ...me, kind: 'admin' }, caps: ['read', 'archive.read', 'accounts'] })), ['Home', 'Review', 'PDP Clinic', 'Admin']);   // requester: Contents = Review (2026-12-22)
  assert.deepEqual(labels(navOf({ me, caps: ['read', 'archive.read'] })), ['Home', 'Review', 'PDP Clinic']);
  assert.deepEqual(labels(navOf({ me: { canProduce: true, kind: 'editor' }, view: 'producer', caps: ['read', 'archive.read'] })), ['Home', 'Contents', 'PDP Clinic']);
  assert.deepEqual(labels(navOf({ demo: true })), ['Home', 'Contents', 'PDP Clinic']);
  assert.deepEqual(navOf({ me, caps: ['read'] }).map((x) => x.h), ['/home/', '/contents/']);
  const list = [{ mine: true, contents: { banner: { status: 'in_review' } } }, { mine: true, contents: { banner: { status: 'approved' } } }];
  assert.equal(navOf({ me, caps: ['read'], list })[0].b, 1);   // Home 숫자 = 내가 검토할 콘텐츠 (= Needs you)
  const rv = navOf({ me, caps: ['read'], list: [...list, { mine: false, contents: { pdp: { status: 'in_review' } } }] }, 'contents', 'banner')[1];
  assert.deepEqual(rv.subs.map((x) => [x.l, x.h, x.b]), [['Gallery', '/contents/#b/gallery', 0], ['Shop-in-shop', '/contents/#b/shopinshop', 0], ['PDP', '/contents/#b/pdp', 0], ['Banner', '/contents/#b/banner', 1]], 'Review: every kind on the review page, own requests counted');
  assert.doesNotMatch(read('shared/clia-nav.js'), /'\/campaign\/'/, 'no Requests item');
  for (const f of ['campaign/index.html', 'clia/index.html', 'archive/index.html', 'admin/accounts/index.html']) assert.match(read(f), /<script src="\/shared\/clia-nav\.js"><\/script>/, f);
  for (const f of ['campaign/index.html', 'clia/index.html', 'clia/clia-auth.js', 'admin/admin-shell.js', 'archive/index.html']) assert.doesNotMatch(read(f), /class="clia-rail-item/, f + ': no menu markup of its own');
  assert.doesNotMatch(camp(), /hm-card|data-card=/, 'no shortcut cards on Home');
});

test('Contents types are sub items under Contents in the left menu (open only on Contents · PDP); no type tab row on the page', () => {
  assert.deepEqual(NAV.CONTENTS_SUB.map((x) => [x[1], x[2]]),
    [['Gallery', '/contents/#b/gallery'], ['Shop-in-shop', '/contents/#b/shopinshop'], ['PDP', '/clia/'], ['Banner', '/contents/#b/banner']]);
  const open = NAV.items({ cur: 'contents', sub: 'banner' }).find((x) => x.k === 'contents');
  assert.deepEqual(open.subs.map((x) => x.l), ['Gallery', 'Shop-in-shop', 'PDP', 'Banner']);   // PDP builder 없음 (2026-12-17)
  for (const cur of ['home', 'clinic', 'admin']) assert.equal(NAV.items({ cur, show: { clinic: 1, admin: 1 } }).find((x) => x.k === 'contents').open, false, cur + ': folded by default');
  assert.equal(open.open, true, 'open on Contents');
  // 열고 닫기 (2026-12-17): 어느 화면에서나 ▾ 로. 사용자가 고른 상태가 기본값보다 앞
  assert.equal(NAV.items({ cur: 'home', open: { contents: true } }).find((x) => x.k === 'contents').open, true);
  assert.equal(NAV.items({ cur: 'contents', open: { contents: false } }).find((x) => x.k === 'contents').open, false);
  const shut = NAV.html({ cur: 'contents', sub: 'banner', open: { contents: false } });
  assert.match(shut, /data-tog="contents" aria-expanded="false" aria-controls="clia-nav-sub-contents"/);
  assert.match(shut, /id="clia-nav-sub-contents" role="group" aria-label="Contents" hidden>/);
  assert.match(shut, /class="clia-rail-item act" data-nav="contents"[^>]*aria-current="page"/, 'closed: Contents itself lit');
  const h = NAV.html({ cur: 'contents', sub: 'banner' });
  assert.match(h, /class="clia-rail-sub act" href="\/contents\/#b\/banner"[^>]*aria-current="page">Banner</);
  assert.equal((h.match(/clia-rail-sub act/g) || []).length, 1);
  const src = camp();
  assert.doesNotMatch(src, /CTABS|cTabs|mk-tabs|tabBar/, 'no tab rows');
  assert.match(src, /const navSub = r => r\[0\] === 'b' \? r\[1\] : null;/);
  assert.match(src, /const bHref = \(k, id\) => k === 'pdp' \? pdpHref\(id\) : /, 'PDP opens /clia/ with the request (no PDP builder)');
  assert.match(src, /if \(r\[0\] === 'b' && r\[1\] === 'pdp'\) \{ location\.replace\(ME && r\[2\] \? pdpHref\(r\[2\]\) : '\/clia\/'\)/, 'old #b/pdp → /clia/');
  assert.doesNotMatch(read('shared/clia-nav.js'), /PDP builder'/);
  assert.match(src, /CliaNav\.mount\(\$\('rail'\), \{ cur: CONTENTS \? 'contents' : 'home', sub: CONTENTS \? navSub\(route\) : null/);
});

test('Home = G detailed table: 5 status boxes (filter, Needs you) + one row per content; colors, turn and next step from shared/status.js', () => {
  const src = camp();
  const vh = src.slice(src.indexOf('function vHome()'), src.indexOf('/* ── 요청자: 내 요청'));
  assert.match(vh, /class="clia-stat clia-tone-\$\{d\.tone\}" data-stf="\$\{s\}" aria-pressed="\$\{on\}"/, 'status boxes = filter buttons');
  assert.match(vh, /<span class="you">Needs you<\/span>/);
  assert.match(vh, /<th scope="col">Request<\/th><th scope="col">Content<\/th><th scope="col">Status<\/th><th scope="col">\$\{req \? 'Agency' : 'Requester'\}<\/th><th scope="col">Last update<\/th><th scope="col">Due<\/th><th scope="col" class="r">Next step<\/th>/, 'columns');
  assert.match(vh, /data-late aria-pressed="\$\{L\}">Overdue only · \$\{lateN\}/, 'Overdue only toggle');
  assert.doesNotMatch(vh, /data-minef|hm-tabs|Late</, 'no old tabs, no Late chip');
  assert.match(src, /else if \(t\.dataset\.stf\) \{ UI\.stF = UI\.stF === t\.dataset\.stf \? null : t\.dataset\.stf;/, 'press again = off');
  assert.match(src, /if \(r\[0\] === 'review'\) paintReview\(r\[1\]\); else \$\('app'\)\.innerHTML = r\[0\] === 'new' \? vNew\(\) : vHome\(\)/, 'New request inside Home');
  assert.match(src, /r\[0\] === 'work' && r\[1\] \? vWork\(r\[1\]\)/, 'producer: a row opens the request');
  assert.match(src, /if \(r\[0\] === 'review' && !r\[1\]\) \{ UI\.stF = 'in_review';/, 'old Review tab = In review box');
  // 줄 만들기를 떼어 돌린다 (가짜 데이터)
  const rowsOf = (view, me, list) => new Function('ME', 'LIST', 'UI', 'CliaStatus', 'role', 'scopeNow', 'latest', 'daysTo', 'bHref', 'KINDS',
    src.slice(src.indexOf('const MON = '), src.indexOf('function vHome()')) + '\nreturn { rows: homeRows(), mdy, ago };')(
    me, list, {}, STATUS, () => view, () => 'all', (ct) => ct.versions[ct.versions.length - 1], (s) => (s < '2026-12-18' ? -1 : 1),
    (k, id) => (k === 'pdp' ? '/clia/' : `#b/${k}/${id}`), { banner: { label: 'Banner' }, gallery: { label: 'Gallery' }, pdp: { label: 'PDP' } });
  const t = Date.now(), v = (n, extra = {}) => ({ n, at: t, comments: [], review: null, ...extra });
  const LIST = [{ id: 'REQ-1', name: 'Fake promo', producer: 'Studio A', requester: { displayName: 'Tester' }, at: t, updated: t, mine: true, contents: {
    banner: { status: 'in_review', due: '2026-12-20', draft: [], versions: [v(2)] },
    gallery: { status: 'in_progress', due: '2026-12-22', draft: [{ at: t }], versions: [] },
    pdp: { status: 'changes', due: '2026-12-16', draft: [], versions: [v(1, { comments: [{}, {}, {}], review: { at: t } })] } } }];
  const req = rowsOf('requester', { canRequest: true }, LIST).rows;
  assert.deepEqual(req.map((r) => [r.k, r.act, r.wait]), [['banner', 'Review', ''], ['gallery', '', "Agency's turn"], ['pdp', '', "Agency's turn"]]);
  assert.equal(req[0].href, '#review/REQ-1');
  assert.equal(req[2].upd, '3 changes asked'); assert.equal(req[2].late, true, 'overdue: changes past due');
  assert.equal(req[0].late, false, 'in review is not late');
  const prod = rowsOf('producer', { canProduce: true }, LIST).rows;
  assert.deepEqual(prod.map((r) => [r.k, r.act, r.href]), [['banner', '', '#work/REQ-1'], ['gallery', 'Continue', '#b/gallery/REQ-1'], ['pdp', 'Fix', '/clia/']]);
  assert.equal(prod[0].wait, "Requester's turn"); assert.equal(prod[0].who, 'Tester');
  const viewer = rowsOf('requester', { canRequest: false }, LIST).rows;
  assert.equal(viewer[0].act, '', 'viewer: no Review button'); assert.equal(viewer[0].wait, 'In review');
  assert.equal(rowsOf('requester', {}, []).mdy('2026-12-19'), 'Dec 19');
  // 칩 말 · 차례
  assert.equal(STATUS.label(LIST[0].contents.banner), 'In review · v2');
  assert.equal(STATUS.label(LIST[0].contents.gallery), 'Draft saved');
  assert.deepEqual(STATUS.ORDER.map((s) => STATUS.S[s].tone), ['gray', 'blue', 'yellow', 'red', 'green']);
  assert.deepEqual(STATUS.mine('requester'), ['in_review']);
  assert.deepEqual(STATUS.BLOCKING, require('../campaigns-store.js').BLOCKING, 'server uses the same file');
  assert.deepEqual(STATUS.next('approved', 'producer'), { wait: 'Done' });
  assert.match(src, /if \(MODE === 'requests'\) location\.replace\('\/home\/' \+ location\.hash\);/, '/campaign/#… → /home/#…');
  assert.match(src, /if \(r\[0\] === 'b' && !CONTENTS\) \{ location\.replace\('\/contents\/' \+ location\.hash\)/, '#b/… → /contents/#b/…');
  const pl = src.slice(src.indexOf('function pageLinks(root)'), src.indexOf('function chrome(route)'));
  const run = (mode, h, rev = false) => { const a = { h, getAttribute: () => a.h, setAttribute: (_, v) => { a.h = v; } }; new Function('MODE', 'reviewer', pl + '\nreturn pageLinks;')(mode, () => rev)({ querySelectorAll: () => [a] }); return a.h; };
  assert.equal(run('home', '#review/CMP-1'), '#review/CMP-1');
  assert.equal(run('home', '#review/CMP-1', true), '/contents/#review/CMP-1', 'requester: review on the Review page');
  assert.equal(run('home', '#b/banner/CMP-1'), '/contents/#b/banner/CMP-1');
  assert.equal(run('contents', '#work/CMP-1'), '/home/#work/CMP-1');
  assert.equal(run('contents', '#b/gallery'), '#b/gallery');
});

test('PDP (/clia/) · Admin · PDP Clinic pages: the same left menu', () => {
  const hub = read('clia/index.html');
  assert.match(hub, /CliaNav\.mount\(document\.getElementById\('rail'\),\{cur:N\.show\.reviewer\?null:'contents',sub:N\.show\.reviewer\?null:'pdp'/, 'PDP = Contents › PDP');
  assert.match(hub, /'list\.title':'PDP — \{c\}'/);
  assert.match(hub, /class="tb-home" href="\/home\/"/);
  assert.match(read('clia/clia-auth.js'), /N\.show\.admin = admin;/);
  assert.match(read('admin/admin-shell.js'), /cur: 'admin', sub: ST\.sec/);
  assert.match(read('archive/index.html'), /cur: 'clinic'/);
  assert.equal(NAV.items({ cur: 'admin', show: { admin: 1 }, adminSub: [['accounts', 'Accounts', '/admin/accounts/']] }).find((x) => x.k === 'admin').subs[0].l, 'Accounts');
  assert.deepEqual(NAV.fromMe({ accounts: false }).show, { clinic: true, admin: false, reviewer: false });
  const u = (role, all) => ({ accounts: true, user: { all, corps: ['th'], caps: require('../auth/roles').capsOf(role) } });
  assert.deepEqual(['manager', 'editor', 'viewer'].map((r) => NAV.fromMe(u(r, false)).show.reviewer), [true, false, false]);
  assert.match(camp(), /class="tb-home" href="\/home\/"/);
  const roles = require('../auth/roles');
  assert.ok(roles.APP_DIRS.includes('home') && roles.APP_DIRS.includes('contents'));
  assert.equal(roles.pageCap('/home/'), 'public');
  assert.equal(roles.pageCap('/contents/'), 'public');
});
