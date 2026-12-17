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

// 화면 코드에서 왼쪽 탭 · Contents 탭을 떼어 돌린다
const camp = () => read('campaign/index.html');
function railFn({ me = null, caps = [], demo = false, view = 'requester', list = [] } = {}) {
  const src = camp();
  const pick = (a, b) => src.slice(src.indexOf(a), src.indexOf(b));
  const code = pick('function railItems()', 'const RAIL_CUR');
  const helpers = pick('const homeScope =', 'function vHome()') + pick('function mineBucket(c)', 'function vRequests()');
  return new Function('ME', 'CAPS', 'DEMO', 'LIST', 'role', 'count', helpers + code + '\nreturn railItems;')(me, caps, demo, list, () => view, () => 2);
}
const labels = (items) => items.map((x) => x[1]);

test('left tabs are the big pages only: Home · Contents · Requests · PDP Clinic · Admin (same on Home · Contents · Requests)', () => {
  const me = { canRequest: true, kind: 'manager' };
  assert.deepEqual(labels(railFn({ me: { ...me, kind: 'admin' }, caps: ['read', 'archive.read', 'accounts'] })()), ['Home', 'Contents', 'Requests', 'PDP Clinic', 'Admin']);
  assert.deepEqual(labels(railFn({ me, caps: ['read', 'archive.read'] })()), ['Home', 'Contents', 'Requests', 'PDP Clinic']);
  assert.deepEqual(labels(railFn({ demo: true })()), ['Home', 'Contents', 'PDP Clinic']);   // 계정 꺼짐 — 요청 없음
  assert.deepEqual(railFn({ me, caps: ['read'] })().map((x) => x[2]), ['/home/', '/contents/', '/campaign/']);
  // Home 숫자 = 내가 검토할 요청 (예전 Requests Home 과 같은 계산)
  const list = [{ mine: true, contents: { banner: { status: 'in_review' } } }, { mine: true, contents: { banner: { status: 'approved' } } }];
  assert.equal(railFn({ me, caps: ['read'], list })()[0][3], 1);
  const src = camp();
  assert.match(src, /RAIL_CUR = \{ home: '\/home\/', contents: '\/contents\/', requests: '\/campaign\/' \}/);
  assert.doesNotMatch(src, /hm-card|data-card=/, 'no shortcut cards on Home');
});

test('Home = the old Requests Home; Requests has no Home of its own; builders live in Contents; old addresses move', () => {
  const src = camp();
  assert.match(src, /role\(\) === 'requester' \? vHome\(\) : vWork\(\)/, 'Home shows what waits for you (requester) / what to make (producer)');
  assert.match(src, /const allowed = role\(\) === 'requester' \? \['requests', 'new', 'review'\] : \['work'\];/, 'Requests = request flow only');
  assert.match(src, /if \(!CONTENTS && r\[0\] === 'home'\) \{ location\.replace\('\/home\/'\)/, '#home → /home/');
  assert.match(src, /if \(!CONTENTS && r\[0\] === 'b'\) \{ location\.replace\('\/contents\/' \+ location\.hash\)/, '#b/… → /contents/#b/…');
  const ctabs = /const CTABS = (\[.*\]);/.exec(src)[1];
  assert.deepEqual(JSON.parse(ctabs.replace(/'/g, '"')).map((x) => [x[1], x[2]]),
    [['Gallery', '#b/gallery'], ['Shop-in-shop', '#b/shopinshop'], ['PDP', '/clia/'], ['Banner', '#b/banner'], ['PDP builder', '#b/pdp']]);
  // 화면 안 링크는 맡은 페이지로: #b/ = Contents, 나머지 = Requests
  const pl = src.slice(src.indexOf('function pageLinks(root)'), src.indexOf('// 페이지 안 탭 줄'));
  const run = (mode, h) => { const a = { h, getAttribute: () => a.h, setAttribute: (_, v) => { a.h = v; } }; new Function('MODE', pl + '\nreturn pageLinks;')(mode)({ querySelectorAll: () => [a] }); return a.h; };
  assert.equal(run('home', '#review/CMP-1'), '/campaign/#review/CMP-1');
  assert.equal(run('home', '#b/banner/CMP-1'), '/contents/#b/banner/CMP-1');
  assert.equal(run('requests', '#b/pdp/CMP-2'), '/contents/#b/pdp/CMP-2');
  assert.equal(run('requests', '#requests'), '#requests');
  assert.equal(run('contents', '#work/CMP-1'), '/campaign/#work/CMP-1');
  assert.equal(run('contents', '#b/gallery'), '#b/gallery');
});

test('PDP (old Products) page: same left tabs, Contents lit; links back to Home', () => {
  const hub = read('clia/index.html');
  assert.match(hub, /id="railHome" href="\/home\/"/);
  assert.match(hub, /<span id="railProducts">Contents<\/span>/);
  assert.equal((hub.match(/'rail\.products':'Contents'/g) || []).length, 4);
  assert.match(hub, /'list\.title':'PDP — \{c\}'/);
  assert.match(hub, /class="tb-home" href="\/home\/"/);
  const auth = read('clia/clia-auth.js');
  assert.match(auth, /\(\$\('railReview'\) \|\| rail\)\.insertAdjacentHTML/, 'Requests right after Contents');
  assert.match(auth, /textContent = 'Admin'/);
  assert.match(read('admin/admin-shell.js'), /item\('hub', '\/home\/'/);
  assert.match(camp(), /class="tb-home" href="\/home\/"/);
  const roles = require('../auth/roles');
  assert.ok(roles.APP_DIRS.includes('home') && roles.APP_DIRS.includes('contents'));
  assert.equal(roles.pageCap('/home/'), 'public');
  assert.equal(roles.pageCap('/contents/'), 'public');
});
