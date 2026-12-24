// 지난 업로드가 열자마자 보이게 (2026-12-24): 스크립트를 다 받기 전에 부르고, 이 탭에서 받아 둔 목록을 먼저 그린다. 버킷 목록은 기억해 둔 것으로
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
let pw = null; try { pw = require('playwright'); } catch (_) {}

test('past uploads: asked before the page scripts, drawn from this tab at once, then replaced; signing out forgets it', { skip: !pw && 'playwright not installed', timeout: 60000 }, async (t) => {
  const p = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-review-server.cjs')], { stdio: ['ignore', 'pipe', 'inherit'] }); t.after(() => p.kill());
  const info = await new Promise((ok) => { let s = ''; p.stdout.on('data', (d) => { s += d; const l = s.split('\n').find((x) => x.startsWith('{"port"')); if (l) ok(JSON.parse(l)); }); });
  const b = await pw.chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {}); t.after(() => b.close());
  const pg = await b.newPage(), order = [], errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  let hold = null, rename = '';
  pg.on('request', (r) => { if (/bulk\/jobs\?|\/bulk\.js/.test(r.url())) order.push(/jobs/.test(r.url()) ? 'jobs' : 'bulk.js'); });
  await pg.route('**/bulk/bulk.js*', async (r) => { await new Promise((ok) => setTimeout(ok, 300)); await r.continue(); });
  await pg.route('**/api/v1/bulk/jobs?*', async (r) => { if (hold) await hold; const d = await (await r.fetch()).json(); if (rename) d.jobs[0].file = rename; await r.fulfill({ json: d }); });
  const url = `http://127.0.0.1:${info.port}/bulk/?lang=en&corp=th&channel=shopee&check=1`, rows = '#past:not(.hidden) .pu-it';
  await pg.goto(url); await pg.waitForSelector(rows);
  assert.equal(order.filter((x) => x === 'jobs').length, 1, 'asked once');
  const n = await pg.locator(rows).count();
  // 다시 열기: 서버가 답하기 전에 보인다
  let go; hold = new Promise((ok) => { go = ok; }); rename = 'New name.xlsx';
  await pg.goto(url); await pg.waitForSelector(rows, { timeout: 5000 });
  assert.equal(await pg.locator(rows).count(), n);
  assert.equal(await pg.getByText('New name.xlsx').count(), 0);
  go(); await pg.getByText('New name.xlsx').waitFor({ timeout: 5000 });
  assert.equal(await pg.locator(rows).count(), n, 'replaced, not added');
  await pg.evaluate(() => CliaGate.done('out'));
  assert.equal(await pg.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('clia-past')).length), 0);
  assert.deepEqual(errors, []);
});

test('bucket lists: the remembered list answers at once and is refreshed behind; a failure is not remembered', async (t) => {
  const store = require('../crawl-store'), was = store.listRemote; t.after(() => { store.listRemote = was; });
  let n = 0, fail = true;
  store.listRemote = async () => { if (fail) throw new Error('down'); n++; return new Map([['k' + n, {}]]); };
  assert.equal((await store.listRemoteSoon('t/')).size, 0);
  fail = false;
  assert.deepEqual([...(await store.listRemoteSoon('t/')).keys()], ['k1']);
  assert.deepEqual([...(await store.listRemoteSoon('t/')).keys()], ['k1'], 'at once');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual([...(await store.listRemoteSoon('t/')).keys()], ['k2'], 'refreshed behind');
  await new Promise((r) => setImmediate(r));
  assert.ok([...(await store.listRemoteSoon('t/', 0)).keys()][0] >= 'k3', 'too old: waits for a new one');
});
