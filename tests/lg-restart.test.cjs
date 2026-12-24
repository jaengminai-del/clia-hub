// 막힌 IP 를 받으면 다시 배포 (lg-restart.js, 2026-12-24) — 밖으로 나가지 않는다: 버킷 · Railway · 메일을 바꿔 끼운다
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const m = require('../lg-restart'), rate = require('../lg-rate');
const alive = setInterval(() => {}, 1000); after(() => clearInterval(alive));   // 서버의 타이머는 unref — 시험이 먼저 끝나지 않게
const real = { ...m._io };
let state, calls, mails, events, w;
beforeEach(() => {
  m._reset(); rate._reset();
  Object.assign(process.env, { LG_RESTART_TOKEN: 't', RAILWAY_DEPLOYMENT_ID: 'd1', RAILWAY_SERVICE_ID: 's', RAILWAY_ENVIRONMENT_ID: 'e', RAILWAY_PROJECT_ID: 'p', LG_EGRESS_IPS: '192.0.2.0,192.0.2.1,192.0.2.2' });
  state = {}; calls = []; mails = []; events = [];
  w = { streak: 3, busy: false, leaving: false, ip: '192.0.2.2', latest: 'd1' };
  m._T.watch = 1; m._T.every = 1;
  Object.assign(m._io, { read: async () => structuredClone(state), write: async (s) => { state = structuredClone(s); }, ip: async () => w.ip, streak: () => w.streak, busy: async () => w.busy, leaving: () => w.leaving,
    latest: async () => w.latest, redeploy: async (id) => { calls.push(id); assert.ok(state.at, 'counted before the restart'); return 'd' + (calls.length + 1); }, mail: async (t) => { mails.push(t); }, event: (k, d) => events.push([k, d]) });
});
const boot = (id) => { m._reset(); process.env.RAILWAY_DEPLOYMENT_ID = id; w.latest = id; };

test('blocked: restarts at most three times in a row, then stops with one mail', async () => {
  for (let i = 1; i <= 3; i++) { assert.equal(await m.blocked(), 'restarted'); assert.equal(state.n, i); boot(state.next); }
  assert.equal(await m.blocked(), 'tries'); boot('d4'); assert.equal(await m.blocked(), 'tries');
  assert.deepEqual(calls, ['d1', 'd2', 'd3']); assert.equal(mails.length, 1);
  assert.deepEqual(events.map((e) => e[0]), ['restart', 'restart', 'restart', 'restart_stop']);
  assert.ok(!/@/.test(mails[0]));
});
test('a new deploy by a person, or an answer from LG.com, starts the count again', async () => {
  const old = Date.now() - 3600e3;
  state = { n: 3, at: old, next: 'dx', times: [old], told: 1 };
  assert.equal(await m.blocked(), 'restarted'); assert.equal(state.n, 1);
  boot('d2'); await m.opened(); assert.equal(state.n, 0); assert.ok(!state.blocked['192.0.2.2']);
  const n = calls.length; assert.equal(m.opened(), null); assert.equal(calls.length, n);   // 요청마다 버킷을 읽지 않는다
});
test('never when all addresses are blocked, or after nine restarts in a day', async () => {
  const t = Date.now() - 3600e3;
  state = { blocked: { '192.0.2.0': t, '192.0.2.1': t } }; assert.equal(await m.blocked(), 'all_blocked');
  m._reset(); state = { times: Array(9).fill(t) }; assert.equal(await m.blocked(), 'day');
  m._reset(); state = { times: Array(9).fill(t - 24 * 3600e3), blocked: { '192.0.2.0': t - 24 * 3600e3, '192.0.2.1': t } }; assert.equal(await m.blocked(), 'restarted');
});
test('waits for running work, and does nothing when LG.com opened again, this server is leaving, or a newer deploy exists', async () => {
  w.busy = true; const p = m.blocked(); await new Promise((r) => setTimeout(r, 30)); assert.equal(calls.length, 0);
  assert.equal(m.blocked(), null);   // 한 번에 하나만
  w.busy = false; assert.equal(await p, 'restarted');
  for (const [k, v, out] of [['streak', 0, 'over'], ['leaving', true, 'over'], ['latest', 'd9', 'newer']]) { m._reset(); state = {}; const was = w[k]; w[k] = v; assert.equal(await m.blocked(), out); w[k] = was; }
  assert.equal(calls.length, 1);
});
test('no restart when the count cannot be read or saved, and nothing at all without the token', async () => {
  m._io.read = async () => { throw new Error('down'); }; assert.equal(await m.blocked(), 'error');
  m._reset(); m._io.read = async () => ({}); m._io.write = async () => { throw new Error('down'); }; assert.equal(await m.blocked(), 'error');
  m._reset(); m._io.write = real.write; assert.equal(await m.blocked(), 'error');   // 버킷이 없는 서버
  m._reset(); delete process.env.LG_RESTART_TOKEN; assert.equal(m.blocked(), null); assert.equal(m.opened(), null);
  assert.equal(calls.length, 0);
});
test('lg-rate: three 403 in a row start it, 429 does not, an answer clears it', async () => {
  const keep = rate._egress.ip; rate._egress.ip = async () => '192.0.2.2';
  try {
    for (let i = 0; i < 4; i++) rate._sawStatus(429, 'https://www.lg.com/th/');
    await new Promise((r) => setTimeout(r, 20)); assert.equal(calls.length, 0);
    rate._reset(); for (let i = 0; i < 3; i++) rate._sawStatus(403, 'https://www.lg.com/th/');
    await new Promise((r) => setTimeout(r, 20)); assert.deepEqual(calls, ['d1']);
    m._reset(); rate._sawStatus(200, 'https://www.lg.com/th/'); await new Promise((r) => setTimeout(r, 20)); assert.equal(state.n, 0);
  } finally { rate._egress.ip = keep; }
});
test('Railway calls: the project token goes only to Railway, and an error in a 200 answer is an error', async () => {
  const f = global.fetch, seen = []; let body = { data: { deploymentRedeploy: { id: 'n1' } } };
  global.fetch = async (u, o) => { seen.push([u, o]); return { ok: true, status: 200, json: async () => body }; };
  try {
    assert.equal(await real.redeploy('d1'), 'n1');
    assert.equal(seen[0][0], 'https://backboard.railway.com/graphql/v2'); assert.equal(seen[0][1].headers['Project-Access-Token'], 't');
    assert.deepEqual(JSON.parse(seen[0][1].body).variables, { id: 'd1' });
    body = { data: { deployments: { edges: [{ node: { id: 'd7' } }] } } }; assert.equal(await real.latest(), 'd7');
    body = { errors: [{ message: 'Not Authorized' }], data: null }; await assert.rejects(real.latest(), /Not Authorized/);
  } finally { global.fetch = f; }
});
