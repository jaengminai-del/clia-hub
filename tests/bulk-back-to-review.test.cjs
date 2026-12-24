// Fix → Back to review (2026-12-24): 지난 업로드 · 링크로 연 벌크는 파일 표가 없다 — 그래도 돌아오면 Review 목록을 다시 받는다. 운영 데이터 · 버킷 없음
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
let pw = null;
try { pw = require('playwright'); } catch (_) {}
const launch = async () => { try { return await pw.chromium.launch(); } catch (_) { return pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); } };

test('Back to review reloads the list, also for a job opened from a link', { skip: !pw && 'playwright not installed', timeout: 60000 }, async (t) => {
  const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'bulk-review-server.cjs')], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill('SIGTERM'));
  const info = await new Promise((ok, no) => { let b = ''; child.stdout.on('data', (d) => { b += d; const l = b.split('\n').find((x) => x.startsWith('{"port"')); if (l) ok(JSON.parse(l)); }); child.on('exit', (c) => no(new Error('fixture server exited ' + c))); });
  const base = `http://127.0.0.1:${info.port}`, br = await launch(); t.after(() => br.close());
  const pg = await br.newPage({ viewport: { width: 1440, height: 900 } }), errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${base}/bulk/?check=1&lang=en&job=${info.job}&step=review`); await pg.waitForSelector('#rv .rv-it', { state: 'attached' });
  for (const edits of ['ok', 'down']) {   // 편집본 목록을 못 받아도 목록은 새로 받는다
    if (edits === 'down') await pg.route('**/api/v1/edits/list*', (r) => r.abort());
    await pg.evaluate(() => { window.__back = 0; addEventListener('clia-edit-closed', () => { window.__back++; }, { once: true }); BulkEditor.open('/api/health'); });
    await pg.waitForSelector('#edov:not(.hidden)');
    await pg.waitForFunction(() => /health/.test(document.getElementById('edFrame').contentWindow.location.href));
    const again = pg.waitForRequest((r) => r.url().includes(`/api/v1/bulk/jobs/${info.job}`), { timeout: 5000 });
    await pg.frames().find((f) => /health/.test(f.url())).evaluate(() => { parent.postMessage({ type: 'clia-edit-back' }, '*'); });
    await again; await pg.waitForFunction(() => window.__back === 1, null, { timeout: 5000 });
    assert.equal(await pg.locator('#edov').isVisible(), false);
  }
  assert.deepEqual(errors, []);
});
