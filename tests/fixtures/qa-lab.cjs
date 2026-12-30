// 진짜 server.js 를 격리해서 띄운다 — 업로드 → 크롤 → Review → Fix → 받기 전체 흐름용 (tests/qa-flow.test.cjs · npm run verify:flow).
//   앱 파일을 임시 폴더에 복사해 거기서 띄운다: 저장소의 .env · media-cache · crawler-py/out 을 읽지도 쓰지도 않는다. 버킷 · 메일 · AI 변수 없음.
//   lg.com · 크롤 · 그리기 · AI 요약은 qa-lab/python.py 가 합성 결과로 답하고, 그 밖의 바깥 연결은 qa-lab/no-network.cjs 가 막는다.
//   계정은 켜져 있다(ACCOUNTS=on · AUTH_MODE=on). 사람은 PEOPLE, 비밀번호 · 세션은 띄울 때마다 새로 만든다.
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const LAB = path.join(__dirname, 'qa-lab');
const SKIP = new Set(['node_modules', 'docs', 'tests', 'bench', 'media-cache', 'crawler']);   // crawler: 예전 크롤 표본 (크기만 크다)
const LINK = new Set(['guide', 'fonts']);   // 크고 읽기만 하는 폴더

// 태국 Shopee 합성 엑셀(tests/fixtures/market-xlsx.cjs)의 모델과 맞춘 lg.com
const PRODUCTS = [
  { model: 'OLED65C5PSA', path: '/th/tvs/oled-evo/oled65c5psa/', title: 'LG OLED evo C5 65 นิ้ว', known: true },
  { model: '55QNED80TSA', path: '/th/tvs/qned/55qned80tsa/', title: 'LG QNED 55 นิ้ว', known: true },
  { model: 'GC-X257CSES', path: '/th/refrigerators/side-by-side/gc-x257cses/', title: 'ตู้เย็น LG InstaView' },   // CLIA 에 없음 → 크롤
  { model: 'FV1409S4W', path: '/th/washing-machines/front-load/fv1409s4w/', title: 'เครื่องซักผ้า LG', gone: true },   // 사이트맵에는 있지만 404
];
const PEOPLE = {
  admin: { firstName: 'Hana', lastName: 'Admin', role: 'admin', corporation: 'hsad', corps: [] },
  editor: { firstName: 'Mina', lastName: 'Editor', role: 'editor', corporation: 'hsad', corps: ['th'] },
  approver: { firstName: 'Anan', lastName: 'Approver', role: 'editor', approver: true, corporation: 'hsad', corps: ['th'] },
  manager: { firstName: 'Somchai', lastName: 'Manager', role: 'manager', corporation: 'th', corps: ['th'] },
  viewer: { firstName: 'Ploy', lastName: 'Viewer', role: 'viewer', corporation: 'th', corps: ['th'] },
  uk: { firstName: 'Oliver', lastName: 'Other', role: 'manager', corporation: 'uk', corps: ['uk'] },
};
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.once('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

async function startLab({ products = PRODUCTS, env: extra = {} } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-qa-lab-')), app = path.join(tmp, 'app');
  fs.mkdirSync(app);
  for (const e of fs.readdirSync(ROOT)) {
    if (e.startsWith('.') || SKIP.has(e)) continue;
    if (LINK.has(e)) fs.symlinkSync(path.join(ROOT, e), path.join(app, e));
    else fs.cpSync(path.join(ROOT, e), path.join(app, e), { recursive: true, filter: (p) => !/[\\/](out|\.venv|__pycache__|\.env[^\\/]*)$/.test(p) });
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(app, 'node_modules'));
  const site = path.join(tmp, 'site.json'), log = path.join(tmp, 'calls.jsonl'), auth = path.join(tmp, 'auth');
  fs.writeFileSync(site, JSON.stringify({ products })); fs.writeFileSync(log, '');
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  // 넘길 것만 적는다 (버킷 · 메일 · AI 키 없음)
  const env = { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, PORT: String(port), NODE_ENV: 'test', PYTHON_DOTENV_DISABLED: '1', PYTHONDONTWRITEBYTECODE: '1',
    ACCOUNTS: 'on', AUTH_MODE: 'on', AUTH_DIR: auth, AUTH_EMAIL_VERIFY: '0', LG_INFO_SITES: 'off', CLIA_STATUS_CHECK: '0', REVIEW_PREWARM: '0', CRAWL_CAPTURE: '0', FULLSHOT_WORKER: '0',
    CRAWLER_PYTHON: path.join(LAB, 'python.py'), QA_LAB_SITE: site, QA_LAB_LOG: log, NODE_OPTIONS: `--require ${path.join(LAB, 'no-network.cjs')}`, ...extra };
  execFileSync(env.CRAWLER_PYTHON, ['seed', path.join(app, 'crawler-py', 'out')], { env });
  const sessions = JSON.parse(execFileSync(process.execPath, ['-e', `
    const s = require('./auth/store');
    (async () => {
      const out = {};
      for (const [k, p] of Object.entries(${JSON.stringify(PEOPLE)})) {
        const email = k + '@example.test';
        const r = await s.signup({ email, password: ${JSON.stringify(crypto.randomBytes(18).toString('base64url'))}, firstName: p.firstName, lastName: p.lastName, team: 'QA', corporation: p.corporation, lang: 'en' });
        if (r.error) throw new Error(k + ' ' + r.error);
        Object.assign(s.byEmail(email), { role: p.role, corps: p.corps, status: 'active', avatarAsked: true, ...(p.approver ? { approver: true } : {}) });
        s.saveAccounts(); out[k] = s.newSession(s.byEmail(email).id);
      }
      process.stdout.write('\\n' + JSON.stringify(out));
    })().catch((e) => { console.error(e); process.exit(1); });`], { cwd: app, env, encoding: 'utf8' }).split('\n').pop());

  let child = null, out = '';
  const boot = async () => {
    child = spawn(process.execPath, [path.join(app, 'server.js')], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; });
    for (const until = Date.now() + 60000; !(await fetch(base + '/api/health').then((r) => r.ok, () => false));) {
      if (child.exitCode !== null || Date.now() > until) throw new Error('qa-lab: server did not start\n' + out.slice(-3000));
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const halt = async (sig) => { const c = child; if (!c || c.exitCode !== null || c.signalCode !== null) return; const done = new Promise((r) => c.once('exit', r)); c.kill(sig); await done; };
  process.once('exit', () => { if (child) child.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); });
  await boot();

  /** 사람 이름(PEOPLE)으로 부른다. null = 로그인 안 함. JSON 이면 body, 아니면 buf */
  const call = async (who, method, p, body, headers = {}) => {
    const raw = Buffer.isBuffer(body);
    const r = await fetch(base + p, { method, redirect: 'manual', headers: { ...(who ? { cookie: `clia_sid=${sessions[who]}` } : {}), ...(body ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}), ...headers }, body: body ? (raw ? body : JSON.stringify(body)) : undefined });
    const buf = Buffer.from(await r.arrayBuffer());
    let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch (_) {}
    return { status: r.status, body: json, buf, headers: r.headers };
  };
  return { base, app, sessions, call, products,
    log: () => out, calls: (kind) => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => !kind || x.kind === kind),
    /** 재배포 흉내: 서버만 끄고 같은 폴더로 다시 띄운다 */
    restart: async (sig = 'SIGTERM') => { await halt(sig); await boot(); },
    stop: async () => { await halt('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); } };
}
module.exports = { startLab, PEOPLE, PRODUCTS };
