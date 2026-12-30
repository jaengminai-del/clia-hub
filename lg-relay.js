/**
 * lg-relay.js — lg.com 요청을 CLIA 전용 고정 IP 의 중계 서버로 내보낸다 (2026-12-30, 장혁님)
 *
 * Railway 고정 IP 는 다른 고객과 같이 쓸 수 있고(.242 가 자주 막혔다) 전용으로 받을 수 없다. 그래서 전용 IP 를 가진 작은 서버(Squid, scripts/lg-relay-setup.sh)를 거친다.
 *   LG_RELAYS   http://사용자:비밀번호@IP:포트 를 쉼표로. 없으면 이 파일은 아무것도 하지 않는다 (예전 그대로 Railway IP)
 *   LG_RELAY_DIRECT=0   중계 서버에 모두 닿지 못할 때 Railway IP 로 직접 가지 않는다 (기본: 간다 — 크롤이 멈추지 않게)
 *
 * 이 서버 안(127.0.0.1)에 작은 CONNECT 프록시를 띄우고 HTTPS_PROXY 로 알린다 → 파이썬(requests · curl_cffi) · Chromium 이 저절로 이리로 온다.
 *   LG 호스트 → 중계 서버를 번갈아. 닿지 못하면(연결 실패 · 비밀번호 틀림) 다른 중계 서버 → 직접
 *   그 밖(Gemini · 버킷 …) → 그대로 직접
 *   Node 는 HTTPS_PROXY 를 보지 않는다 → fetch 는 lg-rate.js 가 fetchVia() 로, https.get 은 agent() 로,
 *   Playwright 의 route.fetch(드라이버가 보낸다)도 보지 않는다 → crawler-py/fullshot_worker.py 가 launch 에 proxy 를 준다
 * 내용은 lg.com 까지 암호화된 채로 지나간다 — TLS 지문 · 쿠키는 예전과 같다. 속도 상한(lg-rate.js)은 그대로 모두 합쳐 센다.
 * 막힘: lg.com 이 연달아 403 이면 check() 가 중계 서버마다 한 번씩 물어보고, 막힌 것을 10분 뺀다 (모두 막혔으면 빼지 않는다)
 */
const http = require('http'), https = require('https'), net = require('net'), tls = require('tls');
const OUT_MS = 10 * 60 * 1000, DOWN_MS = 60 * 1000;
const T = { connect: 8000, tls: 12000, probe: 15000, half: 1000 };
const LOCAL_PORT = 29127;   // 임시 포트 범위(32768~) 밖
let list = [], server = null, port = 0, turn = 0, ready = null, dispatcher = null, warnedAt = 0;

/** 'http://u:p@1.2.3.4:3128, …' → [{ host, port, auth }] · 틀린 주소는 오류 (조용히 직접 나가지 않게) */
function parse(s) {
  return String(s || '').split(',').map((x) => x.trim()).filter(Boolean).map((x, i) => {
    let u; try { u = new URL(x); } catch (_) { u = null; }
    if (!u || u.protocol !== 'http:' || !u.hostname || !u.username || !u.password) throw new Error(`LG_RELAYS: entry ${i + 1} must look like http://user:password@IP:port`);   // 값은 적지 않는다 (비밀번호)
    return { host: u.hostname, port: +u.port || 80, auth: 'Basic ' + Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64'), out: 0, down: 0, socks: new Set() };   // out: lg.com 이 막음 · down: 닿지 않음 (이 시각까지)
  });
}
const on = () => list.length > 0;
const isLg = (h) => require('./lg-rate').isLgHost(`https://${h}/`);
/** 쓸 순서: 번갈아, 막힌 것은 뒤로. 닿지 않는 것은 1분 뺀다 (LG_RELAY_DIRECT=0 이면 갈 곳이 없으니 그래도 해 본다) */
function order(now = Date.now()) {
  const k = turn++ % list.length, all = [...list.slice(k), ...list.slice(0, k)], up = all.filter((x) => x.down <= now);
  const r = up.length || process.env.LG_RELAY_DIRECT !== '0' ? up : all;
  return [...r.filter((x) => x.out <= now), ...r.filter((x) => x.out > now)];
}

function direct(host, p) {
  return new Promise((ok, no) => {
    const s = net.connect({ host, port: p }), t = setTimeout(() => s.destroy(new Error('connect timeout')), 30000);
    s.once('connect', () => { clearTimeout(t); s.removeListener('error', no); ok(s); });
    s.once('error', (e) => { clearTimeout(t); no(e); });
  });
}
/** 중계 서버 하나로 host:p 까지 길을 연다 → 소켓. 중계 서버 탓이면 e.relay = true */
function through(r, host, p) {
  // relay=false: 중계 서버는 멀쩡하다 — 그 너머에 닿지 못했거나(5xx) 받지 않는 주소(403: 443 아닌 포트 등). 비밀번호(407) · 연결 실패만 중계 탓
  return new Promise((ok, no) => {
    const q = http.request({ host: r.host, port: r.port, method: 'CONNECT', path: `${host}:${p}`, headers: { Host: `${host}:${p}`, 'Proxy-Authorization': r.auth }, agent: false });
    const t = setTimeout(() => q.destroy(new Error('timeout')), T.connect);
    const fail = (m, relay) => { clearTimeout(t); no(Object.assign(new Error(`${r.host}: ${m}`), { relay })); };
    q.once('connect', (res, s, head) => {
      clearTimeout(t);
      if (res.statusCode !== 200) { s.destroy(); return fail(`CONNECT ${res.statusCode}`, res.statusCode === 407); }
      if (head.length) s.unshift(head);
      r.socks.add(s); s.once('close', () => r.socks.delete(s));
      ok(s);
    });
    q.once('error', (e) => fail(e.message, true));
    q.end();
  });
}
/** LG 호스트까지: 중계 서버를 차례로, 모두 닿지 않으면 직접 */
async function open(host, p) {
  if (!on() || !isLg(host)) return direct(host, p);
  let last = new Error('no relay answers');
  for (const r of order()) {
    try { return await through(r, host, p); }
    catch (e) { last = e; if (e.relay) r.down = Date.now() + DOWN_MS; }
  }
  if (Date.now() - warnedAt > DOWN_MS) { warnedAt = Date.now(); console.warn(`[lg-relay] 중계 서버에 모두 닿지 못함 (${last.message})${process.env.LG_RELAY_DIRECT === '0' ? '' : ' — Railway IP 로 직접'}`); }
  if (process.env.LG_RELAY_DIRECT === '0') throw last;
  return direct(host, p);
}

function onConnect(req, client, head) {
  client.on('error', () => client.destroy());
  const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(req.url || '');
  if (!m) return client.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  open(m[1], +m[2]).then((s) => {
    s.on('error', () => client.destroy()); s.on('close', () => client.destroy()); client.on('close', () => s.destroy());
    if (client.destroyed) return s.destroy();
    client.write('HTTP/1.1 200 Connection established\r\n\r\n');
    if (head.length) s.write(head);
    s.pipe(client); client.pipe(s);
    client.on('end', () => { const t = setTimeout(() => s.destroy(), T.half); if (t.unref) t.unref(); });   // 부른 쪽이 끝냈는데 저쪽이 닫지 않으면 우리가 닫는다
  }, () => client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'));
}

/** http:// 요청 (Playwright 의 proxy 옵션은 이것도 보낸다) — 그대로 직접 넘긴다 */
function plain(q, s) {
  let u; try { u = new URL(q.url); } catch (_) { u = null; }
  if (!u || u.protocol !== 'http:') { s.statusCode = 400; return s.end(); }
  const headers = { ...q.headers }; delete headers['proxy-connection'];
  const r = http.request(u, { method: q.method, headers, agent: false }, (res) => { s.writeHead(res.statusCode, res.headers); res.pipe(s); res.on('error', () => s.destroy()); });
  r.on('error', () => { if (!s.headersSent) s.statusCode = 502; s.end(); }); s.on('close', () => r.destroy());
  q.pipe(r);
}

/** server.js 맨 처음: LG_RELAYS 가 있으면 켠다 */
function start() {
  if (server) return ready;
  list = parse(process.env.LG_RELAYS);
  if (!on()) return null;
  delete process.env.LG_RELAYS;   // 비밀번호를 자식 프로세스에 넘기지 않는다
  port = Number(process.env.LG_RELAY_PORT) || LOCAL_PORT;
  server = http.createServer(plain);
  server.on('connect', onConnect);
  ready = new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); });
  ready.then(() => say('시작'), (e) => { console.error(`[lg-relay] 127.0.0.1:${port} 를 열지 못함: ${e.message}`); process.exit(1); });   // 반만 켜진 채 돌지 않게
  server.unref();
  const url = `http://127.0.0.1:${port}`;
  // http_proxy 는 두지 않는다 — 이 서버(127.0.0.1)를 부르는 일이 프록시로 가지 않게
  for (const k of ['HTTPS_PROXY', 'https_proxy']) process.env[k] = url;
  process.env.LG_RELAY_LOCAL = url;   // crawler-py/fullshot_worker.py — 켜져 있을 때만 있다
  for (const k of ['NO_PROXY', 'no_proxy']) process.env[k] = 'localhost,127.0.0.1,::1';
  return ready;
}

/** Node https.get 용 — 꺼져 있으면 undefined (예전 그대로) */
class RelayAgent extends https.Agent {
  createConnection(o, cb) {
    open(o.host, o.port || 443).then((socket) => {
      const s = tls.connect({ ...o, socket, servername: o.servername || o.host });
      // 여기서 멈추면 요청의 timeout 은 아직 걸리지 않는다 (소켓을 받기 전) — 직접 끊는다
      let told = false; const tell = (e) => { if (told) return; told = true; clearTimeout(t); if (e) cb(e); else cb(null, s); };
      const t = setTimeout(() => s.destroy(new Error('TLS timeout')), T.tls);
      s.once('secureConnect', () => tell()); s.once('error', tell); s.once('close', () => tell(new Error('closed before TLS')));
    }, cb);
  }
}
const agent = (u) => (on() && /^https:/i.test(String(u)) && require('./lg-rate').isLgHost(u) ? new RelayAgent({ keepAlive: false }) : undefined);
/** lg-rate.js 의 fetch 용: 켜져 있으면 undici 의 fetch 로 이 프록시를 거친다 */
function fetchVia(url, init) {
  const u = require('undici');
  dispatcher = dispatcher || new u.ProxyAgent(`http://127.0.0.1:${port}`);
  return u.fetch(url, { ...init, headers: [...new Headers(init.headers)], dispatcher });
}

/** 중계 서버 하나로 한 번 받기 → { status, body } (출구 IP · 막힘 확인용) */
async function ask(r, url, headers = {}) {
  const u = new URL(url), socket = await through(r, u.hostname, 443);
  return new Promise((ok, no) => {
    const over = setTimeout(() => socket.destroy(new Error('timeout')), T.probe); socket.once('close', () => { clearTimeout(over); no(new Error('closed')); });
    const a = new https.Agent(); a.createConnection = (o) => tls.connect({ ...o, socket, servername: u.hostname });
    const q = https.get(u, { agent: a, headers: { ...headers, Connection: 'close' }, timeout: T.probe }, (res) => {
      let b = ''; res.on('data', (d) => { if (b.length < 1000) b += d; }); res.on('end', () => ok({ status: res.statusCode, body: b })); res.on('error', no);
    });
    q.on('timeout', () => q.destroy(new Error('timeout'))); q.on('error', no);
  });
}
const io = { ask };   // 시험에서 바꿔 끼운다
const ip = (r) => io.ask(r, 'https://api.ipify.org/').then((x) => (net.isIP(x.body.trim()) ? x.body.trim() : null));
/** 중계 서버마다 출구 IP 를 로그에 */
async function say(why) {
  const want = String(process.env.LG_EGRESS_IPS || '').split(',').map((x) => x.trim()).filter(Boolean);
  for (const [i, r] of list.entries()) {
    const got = await ip(r).catch((e) => { console.warn(`[lg-relay] ${why}: 중계 ${i + 1} 에 닿지 못함 (${e.message})`); return undefined; });
    if (got !== undefined) console.log(`[lg-relay] ${why}: 중계 ${i + 1} 출구 IP ${got || '모름'}${!got || !want.length ? '' : want.includes(got) ? ' — LG 허용 IP 맞음' : ' — ⚠ LG_EGRESS_IPS 에 없음'}`);
  }
}
let checking = null;
/** lg.com 이 연달아 막았다: 중계 서버마다 한 번씩 물어보고 막힌 것만 뺀다 */
function check() {
  if (!on() || checking) return checking;
  checking = (async () => {
    const lr = require('./lg-rate'), bad = [];
    for (const r of list) {
      const give = await lr.acquire({ high: true });
      let s = 0;
      try { s = (await io.ask(r, 'https://www.lg.com/sg/', { 'User-Agent': lr.UA })).status; } catch (_) {} finally { give(); }
      if (s === 403 || s === 429) bad.push(r); else if (s) r.out = 0;
    }
    console.warn(`[lg-relay] lg.com 이 연달아 막음 — 중계 ${list.length}개 중 ${bad.length}개 막힘 (${bad.map((r) => r.host).join(' · ') || '없음'})`);
    if (bad.length < list.length) for (const r of bad) { r.out = Date.now() + OUT_MS; for (const s of r.socks) s.destroy(); }   // 열려 있던 연결도 끊어 다른 중계로
    return bad.length;
  })().catch((e) => { console.warn('[lg-relay]', e.message); }).finally(() => { const t = setTimeout(() => { checking = null; }, OUT_MS); if (t.unref) t.unref(); });
  return checking;
}

module.exports = { start, on, agent, fetchVia, check, parse, _io: io, _T: T, _order: order, _list: () => list,
  _stop: async () => { if (dispatcher) await dispatcher.close().catch(() => {}); if (server) { server.closeAllConnections(); await new Promise((r) => server.close(r)); } list = []; server = null; dispatcher = null; ready = null; checking = null; turn = 0; } };
