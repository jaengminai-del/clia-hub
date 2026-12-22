// 막힘 기록: 이 서버의 출구 IP · 주소 · UA (2026-12-22)
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const r = require('../lg-rate');
const P = 'https://www.lg.com/th/a/b/?secret=1', keep = { ...process.env };
let asked;
beforeEach(() => { r._reset(); asked = 0; r._egress.ip = async () => { asked++; return '192.0.2.7'; }; process.env.LG_EGRESS_IPS = '192.0.2.7, 192.0.2.8'; });
afterEach(() => { r._reset(); for (const k of ['LG_EGRESS_IPS', 'LG_UA']) if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; });

test('three blocks in a row: one line with the IP, the addresses without the query, and the User-Agent; then quiet for 10 minutes', async () => {
  assert.equal(r._sawStatus(403, P), null); assert.equal(r._sawStatus(403, P), null);
  const line = await r._sawStatus(403, 'https://www.lg.com/th/c/');
  assert.match(line, /3번 막음 · UA .*CLIA-Bot\/1\.0.* · 403 https:\/\/www\.lg\.com\/th\/a\/b\/ .* 403 https:\/\/www\.lg\.com\/th\/c\/: 출구 IP 192\.0\.2\.7 — LG 허용 IP 맞음/);
  assert.ok(!line.includes('secret'));
  assert.equal(r._sawStatus(403, P), null); assert.equal(asked, 1);
});
test('an answer that reached lg.com (200, 404) starts the count again; a timeout does not', async () => {
  for (const ok of [200, 404]) { r._sawStatus(403, P); r._sawStatus(403, P); r._sawStatus(ok, P); assert.equal(r._sawStatus(403, P), null); r._reset(); }
  assert.equal(asked, 0);
  r._sawStatus(403, P); r._sawStatus(403, P); r._sawStatus(0, P); assert.ok(await r._sawStatus(403, P));
});
test('an IP that LG does not know is a warning; no list and no answer are said too', async () => {
  r._egress.ip = async () => '198.51.100.1'; assert.match(await r._egressLine('x'), /⚠ LG 허용 IP 아님/);
  delete process.env.LG_EGRESS_IPS; assert.match(await r._egressLine('x'), /대조 못 함/);
  r._egress.ip = async () => { throw new Error('down'); }; assert.match(await r._egressLine('x'), /모름/);
});
test('the queue: blocks of this server count with their address, blocks of another server that waits in this queue do not', async () => {
  process.env.LG_EGRESS_IPS = '192.0.2.7'; const lines = [], log = console.log; console.log = (x) => lines.push(String(x));
  try {
    for (let i = 0; i < 3; i++) { const rel = await r.acquireHere({ remote: true, other: true }); rel(403, '1', P); }
    assert.equal(asked, 0); r._reset();
    const rel = await r.acquireHere({}); r._sawStatus(403, P); r._sawStatus(403, P); rel(403, '0', P);
    await new Promise((z) => setTimeout(z, 10)); assert.equal(asked, 1); assert.match(lines.join('\n'), /\[egress\]/);
  } finally { console.log = log; }
});
test('Python requests hand over the address when they are blocked, and only then', async (t) => {
  const got = [], srv = require('node:http').createServer((q, s) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { got.push([q.url, JSON.parse(b)]); s.setHeader('content-type', 'application/json'); s.end('{"id":"7"}'); }); });
  await new Promise((z) => srv.listen(0, '127.0.0.1', z)); t.after(() => srv.close());
  const code = 'import lg_rate, asyncio\nfor c in (403, 200):\n  with lg_rate.slot("https://www.lg.com/th/x/") as s: s.status = c\nasync def m():\n  async with lg_rate.async_slot("https://www.lg.com/th/y/") as s: s.status = 403\nasyncio.run(m())';
  await new Promise((ok, no) => require('node:child_process').execFile('python3', ['-c', code], { cwd: require('node:path').join(__dirname, '..', 'crawler-py'), env: { ...process.env, CLIA_LG_SLOT: `http://127.0.0.1:${srv.address().port}/slot` }, timeout: 20000 }, (e) => (e ? no(e) : ok())));
  assert.deepEqual(got.filter(([u]) => u === '/slot/done').map(([, b]) => [b.status, b.url]), [[403, 'https://www.lg.com/th/x/'], [200, undefined], [403, 'https://www.lg.com/th/y/']]);
});
