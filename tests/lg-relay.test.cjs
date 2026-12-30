// lg.com 을 전용 IP 의 중계 서버로 (lg-relay.js, 2026-12-30) — 밖으로 나가지 않는다: 중계 서버 · lg.com 을 이 컴퓨터에 가짜로 띄운다
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http'), net = require('net');
const relay = require('../lg-relay'), rate = require('../lg-rate');
const KEYS = ['LG_RELAYS', 'LG_RELAY_PORT', 'LG_RELAY_DIRECT', 'HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy', 'LG_EGRESS_IPS', 'LG_RELAY_LOCAL'];
const env0 = Object.fromEntries(KEYS.map((k) => [k, process.env[k]])), ask0 = relay._io.ask, open = [];
const alive = setInterval(() => {}, 1000); require('node:test').after(() => clearInterval(alive));
afterEach(async () => {
  await relay._stop(); relay._io.ask = ask0; rate._reset();
  for (const s of open.splice(0)) { s.closeAllConnections && s.closeAllConnections(); s.close(); }
  for (const k of KEYS) if (env0[k] === undefined) delete process.env[k]; else process.env[k] = env0[k];
});
const listen = (s) => new Promise((r) => { open.push(s); s.listen(0, '127.0.0.1', () => r(s.address().port)); });
// 가짜 중계 서버: 비밀번호를 보고, 통과한 길에는 제 이름을 돌려준다
async function fakeRelay(name, seen, { code = 200, hold = false, mute = false } = {}) {
  const s = http.createServer();
  s.on('connect', (q, c) => {
    seen.push([name, q.url]); c.on('error', () => {});
    if (mute) return;
    const ok = q.headers['proxy-authorization'] === 'Basic ' + Buffer.from('clia:pw').toString('base64');
    if (!ok || code !== 200) return c.end(`HTTP/1.1 ${ok ? code : 407} No\r\n\r\n`);
    c.write('HTTP/1.1 200 OK\r\n\r\n'); if (hold) c.write(name); else c.end(name);
  });
  return `http://clia:pw@127.0.0.1:${await listen(s)}`;
}
const freePort = async () => { const s = net.createServer(); const p = await listen(s); open.pop(); await new Promise((r) => s.close(r)); return p; };
async function start(...relays) {
  relay._io.ask = async () => ({ status: 200, body: '192.0.2.1' });
  process.env.LG_RELAYS = relays.join(','); process.env.LG_RELAY_PORT = String(await freePort());
  await relay.start();
}
const via = (target) => new Promise((ok, no) => {
  const q = http.request({ host: '127.0.0.1', port: process.env.LG_RELAY_PORT, method: 'CONNECT', path: target, agent: false });
  q.on('connect', (r, s, head) => { let b = String(head); s.on('data', (d) => { b += d; }); s.on('end', () => { s.destroy(); ok({ status: r.statusCode, body: b }); }); s.on('error', no); });
  q.on('error', no); q.end();
});

test('without LG_RELAYS nothing changes', () => {
  delete process.env.LG_RELAYS; delete process.env.HTTPS_PROXY;
  assert.equal(relay.start(), null); assert.equal(relay.on(), false); assert.equal(process.env.HTTPS_PROXY, undefined);
  assert.equal(relay.agent('https://www.lg.com/a.jpg'), undefined);
});
test('a wrong LG_RELAYS stops the start and does not print the password', () => {
  for (const x of ['1.2.3.4:3128', 'http://1.2.3.4:3128', 'https://clia:secretpw@1.2.3.4:3128'])
    assert.throws(() => relay.parse(x), (e) => /entry 1/.test(e.message) && !/secretpw/.test(e.message));
});
test('LG requests take turns between the relays; other hosts go direct', async () => {
  const seen = []; await start(await fakeRelay('A', seen), await fakeRelay('B', seen));
  assert.equal(process.env.LG_RELAYS, undefined, 'the password is not handed to child processes');
  assert.equal(process.env.HTTPS_PROXY, `http://127.0.0.1:${process.env.LG_RELAY_PORT}`); assert.match(process.env.NO_PROXY, /127\.0\.0\.1/);
  const got = []; for (let i = 0; i < 4; i++) got.push((await via('www.lg.com:443')).body);
  assert.deepEqual(got.sort(), ['A', 'A', 'B', 'B']);
  const other = net.createServer((c) => c.end('direct')); const p = await listen(other), n = seen.length;
  assert.equal((await via(`127.0.0.1:${p}`)).body, 'direct'); assert.equal(seen.length, n);
});
test('a relay that is down or refuses the password is skipped', async () => {
  const seen = [], good = await fakeRelay('A', seen), wrong = (await fakeRelay('B', seen)).replace('clia:pw', 'clia:old');
  await start(`http://clia:pw@127.0.0.1:${await freePort()}`, wrong, good);
  for (let i = 0; i < 4; i++) assert.equal((await via('www.lg.com:443')).body, 'A');
});
test('LG_RELAY_DIRECT=0: with no relay reachable the request fails instead of leaving from another IP', async () => {
  await start(`http://clia:pw@127.0.0.1:${await freePort()}`); process.env.LG_RELAY_DIRECT = '0';
  assert.equal((await via('www.lg.com:443')).status, 502);
});
test('blocked: only the relay LG.com refuses is left out; when all are refused none is', async () => {
  await start('http://a:b@192.0.2.1:1', 'http://a:b@192.0.2.2:1');
  relay._io.ask = async (r) => ({ status: r.host === '192.0.2.2' ? 403 : 200, body: '' });
  assert.equal(await relay.check(), 1);
  for (let i = 0; i < 3; i++) assert.equal(relay._order()[0].host, '192.0.2.1');
  await relay._stop(); await start('http://a:b@192.0.2.1:1', 'http://a:b@192.0.2.2:1');
  relay._io.ask = async () => ({ status: 403, body: '' });
  assert.equal(await relay.check(), 2);
  assert.deepEqual([relay._order()[0].host, relay._order()[0].host], ['192.0.2.1', '192.0.2.2']);
});

test('relays that do not answer are waited for once, then requests go direct at once', async () => {
  const seen = [], T = { ...relay._T }; relay._T.connect = 100;
  try {
    await start(await fakeRelay('A', seen, { mute: true }), await fakeRelay('B', seen, { mute: true }));
    // .invalid 는 어디에도 없는 이름 — 직접 나가려 했다는 것만 본다 (502)
    assert.equal((await via('x.lg.com.invalid:443')).status, 502); assert.equal(seen.length, 0);
    process.env.LG_RATE_HOSTS = 'relay-test.invalid';
    assert.equal((await via('relay-test.invalid:443')).status, 502); assert.equal(seen.length, 2);
    assert.equal((await via('relay-test.invalid:443')).status, 502); assert.equal(seen.length, 2, 'not asked again for a minute');
  } finally { Object.assign(relay._T, T); delete process.env.LG_RATE_HOSTS; }
});
for (const code of [503, 403]) test(`an address the relay cannot reach or does not take (${code}) does not count against the relay`, async () => {
  const seen = []; process.env.LG_RATE_HOSTS = 'relay-test.invalid';
  try {
    await start(await fakeRelay('A', seen, { code }));
    await via('relay-test.invalid:443'); await via('relay-test.invalid:443');
    assert.equal(seen.length, 2); assert.equal(relay._list()[0].down, 0);
  } finally { delete process.env.LG_RATE_HOSTS; }
});
test('https.get: a relay that goes silent after CONNECT ends the request', async () => {
  const T = { ...relay._T }; relay._T.tls = 100;
  try {
    await start(await fakeRelay('', [], { hold: true }));
    const u = 'https://www.lg.com/a.jpg';
    await assert.rejects(new Promise((ok, no) => require('https').get(u, { agent: relay.agent(u) }, ok).on('error', no)), /TLS timeout/);
  } finally { Object.assign(relay._T, T); }
});
test('a relay that got blocked also loses its open connections', async () => {
  const seen = []; await start(await fakeRelay('A', seen, { hold: true }), await fakeRelay('B', seen, { hold: true }));
  const socks = await Promise.all([1, 2].map(() => new Promise((ok, no) => {
    const q = http.request({ host: '127.0.0.1', port: process.env.LG_RELAY_PORT, method: 'CONNECT', path: 'www.lg.com:443', agent: false });
    q.on('connect', (r, s) => { s.on('error', () => {}); s.resume(); ok(s); }); q.on('error', no); q.end();
  })));
  const [bad] = relay._list(); relay._io.ask = async (r) => ({ status: r === bad ? 403 : 200, body: '' });
  await relay.check(); await new Promise((r) => setTimeout(r, 100));
  const gone = socks.filter((s) => s.destroyed || s.readableEnded).length, left = bad.socks.size;
  socks.forEach((s) => s.destroy());   // 확인보다 먼저 닫는다 — 틀렸을 때 시험이 멈춰 있지 않게
  assert.deepEqual([gone, left], [1, 0]);
});
test('plain http is passed on as it is', async () => {
  await start('http://a:b@192.0.2.1:1');
  const p = await listen(http.createServer((q, s) => s.end(`${q.method} ${q.url}`)));
  const body = await new Promise((ok, no) => http.get({ host: '127.0.0.1', port: process.env.LG_RELAY_PORT, path: `http://127.0.0.1:${p}/x?y=1`, agent: false }, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => ok(b)); }).on('error', no));
  assert.equal(body, 'GET /x?y=1');
});
