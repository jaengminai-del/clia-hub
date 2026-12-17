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
  const home = await fetch(base + '/home/');   // 틀은 로그인 없이 (카드는 /me 로, 로그인 안 했으면 /clia/ 로그인)
  assert.equal(home.status, 200);
  assert.match(await home.text(), /<title>CLIA · Home<\/title>/);
  assert.equal((await go('/clia/'))[0], 200);   // 예전 주소 = PDP
  const old = await go('/requests/');
  assert.ok([200, 302].includes(old[0]), String(old));
});

// Home 의 카드 목록 (역할별) — 화면 코드의 sections() 를 그대로 돌린다
function sectionsFn(flags) {
  const src = read('home/index.html');
  const fn = src.slice(src.indexOf('function sections(x)'), src.indexOf('const card ='));
  return new Function('window', fn + '\nreturn sections;')({ CLIA_FLAGS: flags });
}
const hrefs = (secs) => secs.flatMap(([, cards]) => cards.map((c) => c[2]));
const CAPS = { admin: ['read', 'archive.read', 'review.read', 'accounts'], manager: ['read', 'archive.read', 'review.read'], editor: ['read', 'archive.read', 'review.read'], viewer: ['read', 'archive.read'] };

test('Home cards: PDP · Clinic · Requests tabs · Admin open directly, by role', () => {
  const sections = sectionsFn({ reviewPage: false });
  const admin = hrefs(sections({ demo: false, caps: CAPS.admin, kind: 'admin' }));
  for (const h of ['/clia/', '/archive/', '/campaign/?view=requester#requests', '/campaign/?view=requester#home', '/campaign/?view=requester#new', '/campaign/?view=producer#work', '/campaign/?view=producer#b/banner', '/campaign/?view=producer#b/gallery', '/campaign/?view=producer#b/shopinshop', '/campaign/?view=producer#b/pdp', '/admin/accounts/', '/admin/products/', '/admin/production/', '/admin/competitors/', '/guide/']) assert.ok(admin.includes(h), h);
  assert.ok(!admin.includes('/review/'));   // Review 페이지 입구는 스위치가 꺼져 있으면 안 보임 (shared/clia-flags.js)
  const mgr = hrefs(sections({ demo: false, caps: CAPS.manager, kind: 'manager' }));
  assert.ok(mgr.includes('/campaign/#home') && mgr.includes('/campaign/#new') && mgr.includes('/campaign/#requests'));
  assert.ok(!mgr.some((h) => /#work|#b\/|\/admin\//.test(h)));
  const ed = hrefs(sections({ demo: false, caps: CAPS.editor, kind: 'editor' }));
  assert.ok(ed.includes('/campaign/#work') && ed.includes('/campaign/#b/banner'));
  assert.ok(!ed.some((h) => /#new|#home|\/admin\//.test(h)));
  const viewer = hrefs(sections({ demo: false, caps: CAPS.viewer, kind: '' }));
  assert.deepEqual(viewer, ['/clia/', '/archive/', '/guide/']);
  const demo = hrefs(sections({ demo: true, caps: [], kind: '' }));
  assert.deepEqual(demo, ['/clia/', '/archive/', '/guide/']);
  assert.ok(hrefs(sectionsFn({ reviewPage: true })({ demo: false, caps: CAPS.manager, kind: 'manager' })).includes('/review/'));
});

test('PDP naming and links back to Home (hub rail, admin, Requests)', () => {
  const hub = read('clia/index.html');
  assert.match(hub, /id="railHome" href="\/home\/"/);
  assert.match(hub, /<span id="railProducts">PDP<\/span>/);
  assert.equal((hub.match(/'rail\.products':'PDP'/g) || []).length, 4);
  assert.match(hub, /class="tb-home" href="\/home\/"/);
  assert.match(read('admin/admin-shell.js'), /item\('hub', '\/home\/'/);
  const camp = read('campaign/index.html');
  assert.match(camp, /class="tb-home" href="\/home\/"/);
  assert.match(camp, /get\('view'\)/);   // Home 카드의 ?view= 로 어드민 화면 고르기
  const roles = require('../auth/roles');
  assert.ok(roles.APP_DIRS.includes('home'));
  assert.equal(roles.pageCap('/home/'), 'public');
});
