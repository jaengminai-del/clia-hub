// 다른 마켓플레이스의 벌크 엑셀을 올리면 오류 (2026-12-23) — 합성 엑셀만 (운영 데이터 없음)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const market = require('./fixtures/market-xlsx.cjs'), tk = require('./fixtures/tiktok-xlsx.cjs');
let pw = null;
try { pw = require('playwright'); } catch (_) {}
const CH = ['shopee', 'lazada', 'tiktok'], NAME = { shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok Shop' };
const buf = async (x) => Buffer.from(Buffer.isBuffer(x) ? x : x.buf || x.buffer || x);
const files = async () => ({ shopee: await buf(await market.shopee()), lazada: await buf(await market.lazada()), tiktok: await buf(await tk.tiktok()) });
async function server(t) {
  const info = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-group-server.cjs')], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, FIXTURE_NOGROUP: '1' } });
    t.after(() => child.kill('SIGTERM'));
    let b = ''; child.stdout.on('data', (d) => { b += d; const l = b.split('\n').find((x) => x.startsWith('{"port"')); if (l) resolve(JSON.parse(l)); });
    child.on('exit', (c) => reject(new Error('fixture server exited ' + c)));
  });
  return `http://127.0.0.1:${info.port}`;
}

test('server: each marketplace takes only its own file, whatever the file is called', { timeout: 60000 }, async (t) => {
  const base = await server(t), fs = await files();
  for (const f of CH) for (const want of CH) {
    // 이름은 고른 마켓플레이스인 척 — 이름이 아니라 엑셀 형식으로 가린다. check 없이 나라 · 매칭 전 단계만 본다
    const r = await fetch(`${base}/api/v1/bulk/upload?name=${want}-products.xlsx&channel=${want}&archive=0`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: fs[f] }), b = await r.json();
    if (f === want) assert.notEqual(b.code, 'wrong_market', `${f} file in ${want}`);
    else { assert.equal(r.status, 400, `${f} file in ${want}`); assert.equal(b.code, 'wrong_market'); assert.deepEqual([b.selected, b.detected], [want, f]); }
  }
});

test('server: a job cannot be started as another marketplace', { timeout: 60000 }, async () => {
  const r = require('../bulk-routes'), xlsx = require('../bulk-xlsx'), fs = await files();
  const a = r.analyze(await xlsx.load(fs.lazada), 'shopee.xlsx');
  assert.equal(r.wrongMarket(a, 'shopee').code, 'wrong_market');
  assert.equal(r.wrongMarket(a, 'lazada'), null);
  assert.equal(r.wrongMarket({ ...a, channel: '' }, 'shopee'), null, 'a file whose format is not known is not refused here');
});

test('screens: the error says which file it is and which one is needed', { skip: !pw && 'playwright not installed', timeout: 60000 }, async (t) => {
  const base = await server(t), fs = await files();
  const browser = await pw.chromium.launch().catch(() => pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })); t.after(() => browser.close());
  const pg = await browser.newPage(), errors = []; pg.on('pageerror', (e) => errors.push(e.message)); pg.setDefaultTimeout(12000);
  const put = async (sel, ch, name) => { const [c] = await Promise.all([pg.waitForEvent('filechooser'), pg.click(sel)]); await c.setFiles({ name, mimeType: 'application/octet-stream', buffer: fs[ch] }); };
  for (const [page, bad] of [['shopee', 'lazada'], ['lazada', 'tiktok'], ['tiktok', 'shopee']]) {
    await pg.goto(`${base}/bulk/?check=1&lang=en&corp=th&channel=${page}`); await pg.waitForSelector('#drop');
    await put('#drop', bad, 'products.xlsx'); await pg.waitForSelector('#ecard:not(.hidden)');
    assert.equal(await pg.locator('#et').innerText(), `This is a ${NAME[bad]} file`);
    assert.equal(await pg.locator('#eb').innerText(), `This upload is for ${NAME[page]}. Attach the Excel exported from ${NAME[page]}.`);
  }
  await pg.goto(`${base}/bulk/?check=1&lang=en&corp=th&channel=all`); await pg.waitForSelector('.u-slots');
  await put('[data-pick="shopee"]', 'lazada', 'products.xlsx'); await pg.waitForSelector('[data-slot="shopee"] .u-err');
  assert.match(await pg.locator('[data-slot="shopee"] .u-err').innerText(), /This is a Lazada file/);
  assert.equal(await pg.locator('[data-pick="lazada"]').count(), 1, 'the file is not moved to another slot');
  assert.equal(await pg.locator('#uGo').count(), 0);
  if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT });
  assert.deepEqual(errors, []);
});
