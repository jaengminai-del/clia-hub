#!/usr/bin/env node
// 태국 벌크 업로드 한 바퀴를 화면으로 (npm run verify:flow): Upload › Crawl › Review › Fix › Download, 역할별 화면, Activity · 되돌리기.
//   진짜 server.js 를 격리해 띄우고(tests/fixtures/qa-lab.cjs — 운영 버킷 · 크롤 · AI · 메일 없음) 사람이 누르는 대로 누른다. 단계마다 스크린샷.
//   API 만 보는 같은 흐름은 tests/qa-flow.test.cjs. 설명은 SKILL.md · feature-map.md.
//   --lang=ko|th|de|ar  화면 말   --out=<폴더>  스크린샷 둘 곳   --keep  끝나도 서버를 켜 둔다
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
const { startLab } = require(path.join(ROOT, 'tests/fixtures/qa-lab.cjs'));
const { pw, launch, openAs, cutButtons } = require(path.join(ROOT, 'tests/fixtures/qa-lab/screen.cjs'));
const fx = require(path.join(ROOT, 'tests/fixtures/market-xlsx.cjs'));
const xlsx = require(path.join(ROOT, 'bulk-xlsx'));
const opt = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const lang = opt('lang', 'en');
const [OLED, QNED, FRIDGE] = [6, 7, 8];

// 역할마다 보여야 하는 버튼 (auth/roles.js ROLES). 목록: 공유 · 받기, 제품 하나: 승인 · 수정 요청 · 빼기
const ROLE_BUTTONS = {
  viewer: { share: false, download: false, decide: false },
  editor: { share: true, download: true, decide: false },
  approver: { share: true, download: true, decide: true },
  manager: { share: false, download: false, decide: true },
  admin: { share: true, download: true, decide: true },
};

async function main() {
  if (!pw) throw new Error('playwright 가 없어 화면을 볼 수 없습니다 (SKILL.md 마지막 줄)');
  const dir = path.resolve(opt('out', fs.mkdtempSync(path.join(os.tmpdir(), 'clia-flow-'))));
  fs.mkdirSync(dir, { recursive: true });
  const lab = await startLab();
  const browser = await launch();
  let bad = 0, n = 0;
  const line = (ok, name, note) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${note ? '  ' + note : ''}`); };
  const step = async (name, page, fn) => {
    const shot = path.join(dir, `${String(++n).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`);
    let note = '', ok = true;
    try { note = (await fn()) || ''; } catch (e) { ok = false; note = e.message.split('\n')[0]; }
    await page.waitForTimeout(500);
    await page.screenshot({ path: shot }).catch(() => {});
    const wrong = [...page.wrong.splice(0), ...(await cutButtons(page).catch(() => [])).map((x) => '버튼 잘림: ' + x)];
    line(ok && !wrong.length, name, [note, ...wrong, path.basename(shot)].filter(Boolean).join(' | '));
    return ok;
  };
  const want = (cond, why) => { if (!cond) throw new Error(why); };
  const count = async (who, job) => { const j = (await lab.call(who, 'GET', `/api/v1/bulk/jobs/${job}`)).body, c = { ok: 0, changes: 0, removed: 0, pending: 0 }; for (const x of j.items) c[x.check || 'pending']++; return c; };
  const same = (a, b, why) => want(JSON.stringify(a) === JSON.stringify(b), `${why}: ${JSON.stringify(a)}`);
  const open = (who) => openAs(browser, lab, who, { scale: 2 });
  try {
    const source = await fx.shopee({}, { names: 'th' });
    const START = `${lab.base}/bulk/?lang=${lang}&corp=th&channel=shopee&check=1`;
    let job = '';
    const at = (more = '') => `${START}&job=${job}&step=review${more}`;
    const one = (row) => at(`&view=one&row=${row}`);
    const until = async (page, fn, why) => { for (const end = Date.now() + 15000; !(await fn());) { want(Date.now() < end, why); await page.waitForTimeout(150); } };

    // ── Upload › Crawl ──
    const editor = await open('editor');
    await step('hub', editor, async () => { await editor.goto(lab.base + '/clia/?lang=' + lang); await editor.waitForLoadState('load'); });
    await step('upload', editor, async () => { await editor.goto(START); await editor.waitForSelector('#drop', { state: 'visible' }); });
    await step('crawl and prepare', editor, async () => {
      await editor.setInputFiles('#file', { name: 'mass_update_basic_info_th.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: source });
      await editor.waitForURL(/job=[0-9a-f]{16}/, { timeout: 30000 });
      job = new URL(editor.url()).searchParams.get('job');
    });
    if (!job) throw new Error('작업이 만들어지지 않아 여기서 멈춥니다');
    await step('ready to review', editor, async () => {
      await editor.waitForURL(/step=review/, { timeout: 60000 });
      await editor.waitForSelector('#ckDl');
      same(await count('editor', job), { ok: 0, changes: 0, removed: 0, pending: 3 }, '행 상태');
      const crawls = lab.calls('crawl').length; want(crawls === 1, `크롤 ${crawls}번 (1번이어야 한다)`);
      return '6행 가운데 3개 준비, 크롤 1번';
    });

    // ── Review ──
    const manager = await open('manager');
    await step('review list', manager, async () => { await manager.goto(at()); await manager.waitForSelector('#rvSel'); });
    await step('review product', manager, async () => { await manager.goto(one(OLED)); await manager.waitForSelector('#dk [data-a="ok"]'); });
    await step('approve', manager, async () => {
      await manager.click('#dk [data-a="ok"]');
      await until(manager, async () => (await count('manager', job)).ok === 1, '승인되지 않음');
    });
    await step('request changes with a pin', manager, async () => {
      await manager.goto(one(QNED)); await manager.click('#dk [data-a="changes"]'); await manager.waitForTimeout(500);
      await manager.mouse.click(720, 610);   // 가운데 PDP 위
      await manager.locator('#dk input[maxlength="500"]').filter({ visible: true }).first().fill('Wrong panel name');
    });
    await step('request sent', manager, async () => {
      await manager.locator('#dk .dk-act.pri').filter({ visible: true }).first().click();
      await until(manager, async () => (await count('manager', job)).changes === 1, '수정 요청되지 않음');
      const u = (await lab.call('manager', 'GET', `/api/v1/bulk/jobs/${job}/fix`)).body.units.find((x) => x.row === QNED);
      want(JSON.stringify(u.change).includes('Wrong panel name'), '적은 글이 요청에 없음');
    });
    await step('remove and undo', manager, async () => {
      await manager.goto(one(FRIDGE)); await manager.click('#dk [data-a="remove"]');
      await until(manager, async () => (await count('manager', job)).removed === 1, '빠지지 않음');
      await manager.goto(one(FRIDGE)); await manager.click('#dk [data-a="undo"]');
      await until(manager, async () => (await count('manager', job)).pending === 1, '되돌려지지 않음');
    });
    await step('activity', manager, async () => {
      await manager.goto(at()); await manager.click('#rvActB'); await manager.waitForSelector('#rvActP');
      const log = (await lab.call('manager', 'GET', `/api/v1/review-events?job=${job}`)).body.events.map((e) => e.action);
      same(log, ['restore', 'remove', 'request_changes', 'approve', 'upload'], 'Activity');
      return log.length + '줄';
    });

    // ── 역할별 화면 ──
    for (const [who, need] of Object.entries(ROLE_BUTTONS)) {
      const page = await open(who);
      await step('role ' + who, page, async () => {
        const seen = async (sel) => (await page.locator(sel).filter({ visible: true }).count()) > 0;
        await page.goto(one(FRIDGE)); await page.waitForSelector('#dkBack'); await page.waitForTimeout(800);
        const decide = await seen('#dk [data-a="ok"], #dk [data-a="changes"], #dk [data-a="remove"]');
        await page.goto(at()); await page.waitForSelector('.rv-chip-b'); await page.waitForTimeout(800);
        same({ share: await seen('#rvShare'), download: await seen('#ckDl'), decide }, need, '보이는 버튼');
        return Object.keys(need).filter((k) => need[k]).join(' · ') || '보기만';
      });
      await page.context().close();
    }
    const uk = await open('uk');
    await step('role other country', uk, async () => {
      await uk.goto(at()); await uk.waitForTimeout(1500);
      want(!(await uk.locator('body').innerText()).includes('OLED65C5PSA'), '다른 법인 사람에게 제품이 보임');
    });
    await uk.context().close();

    // ── Download (승인 전) › Fix ──
    await step('download menu while products are left', editor, async () => { await editor.goto(at()); await editor.click('#ckDl'); await editor.waitForSelector('#rvDlP'); });
    await step('fix opened', editor, async () => {
      await editor.goto(`${lab.base}/shopee-lazada-pdp/?fix=${job}&row=${QNED}&channel=shopee&lang=${lang}&from=bulk`);
      await editor.locator('text=Feature one').filter({ visible: true }).first().waitFor();
      await editor.waitForTimeout(1000);
    });
    await step('fix saved', editor, async () => {
      await editor.locator('text=Feature one').filter({ visible: true }).first().click();
      await editor.keyboard.press('End'); await editor.keyboard.type(' (QA corrected)');
      await editor.click('#bbSave');
      const state = async () => (await lab.call('editor', 'GET', `/api/v1/bulk/jobs/${job}/fix`)).body.units.find((x) => x.row === QNED).state;
      await until(editor, async () => (await state()) === 'fixed', 'Fixed 가 되지 않음');
    });

    // ── 다시 승인 › 체크리스트 › Download ──
    await step('approve the fix and the rest', manager, async () => {
      for (const row of [QNED, FRIDGE]) {
        const before = (await count('manager', job)).ok;
        await manager.goto(one(row)); await manager.click('#dk [data-a="ok"]');
        await until(manager, async () => (await count('manager', job)).ok === before + 1, `${row}행이 승인되지 않음`);
      }
      await manager.waitForTimeout(800);
    });
    await step('checklist', manager, async () => {
      // BU 마다 한 번씩 뜬다 (이 파일은 MS · HS)
      const finals = async () => (await lab.call('manager', 'GET', `/api/v1/review-events?job=${job}`)).body.events.filter((e) => e.action === 'final_check').length;
      for (const [i, bu] of ['MS', 'HS'].entries()) {
        const box = manager.locator('.modal').filter({ visible: true }).filter({ hasText: new RegExp(`^\\s*${bu} ·`) }), ticks = box.locator('input[type="checkbox"]');
        await ticks.first().waitFor();
        const k = await ticks.count(); want(k === 4, `${bu}: 체크 칸 ${k}개 (4개여야 한다)`);
        for (let c = 0; c < k; c++) await ticks.nth(c).check({ force: true });
        await box.locator('.clia-btn.primary').click();
        await until(manager, async () => (await finals()) === i + 1, `${bu}: 체크리스트가 남지 않음`);
      }
    });
    await step('download', editor, async () => {
      await editor.goto(at()); await editor.click('#ckDl'); await editor.waitForSelector('#rvDlP');
      const [file] = await Promise.all([editor.waitForEvent('download'), editor.locator('#rvDlP .opt:not([disabled])').first().click()]);
      const buf = fs.readFileSync(await file.path());
      const cells = async (b) => { const m = new Map(); for (const s of (await xlsx.load(b)).sheets) for (const [r, cs] of s.rows) for (const [c, v] of cs) m.set(`${r}:${c}`, v); return m; };
      const a = await cells(source), b = await cells(buf);
      const diff = [...new Set([...a.keys(), ...b.keys()])].filter((k) => (a.get(k) || '') !== (b.get(k) || '')).sort();
      same(diff, [OLED, QNED, FRIDGE].map((r) => `${r}:3`), '바뀐 칸');
      return `${file.suggestedFilename()}, ${buf.length} B, 설명 칸 3개만 바뀜`;
    });
    await step('activity at the end', editor, async () => {
      await editor.goto(at()); await editor.click('#rvActB'); await editor.waitForSelector('#rvActP');
      const log = (await lab.call('editor', 'GET', `/api/v1/review-events?job=${job}`)).body.events.map((e) => e.action);
      same(log.slice(0, 4), ['download', 'final_check', 'final_check', 'approve'], '마지막 기록');
      return log.length + '줄';
    });
    const out = [...new Set(lab.calls('outside').map((x) => x.host))].filter((h) => h !== 'cf.shopee.co.th');
    line(!out.length, '바깥으로 나가려던 요청', out.join(', ') || '없음 (마켓 이미지 보관은 막힘)');
    console.log(bad ? `\n${bad}개 실패. 스크린샷: ${dir}` : `\n모두 통과. 스크린샷을 직접 보세요: ${dir}`);
    if (process.argv.includes('--keep')) {
      console.log(`서버: ${lab.base}  — 로그인은 쿠키 clia_sid 로 한다 (tests/fixtures/qa-lab/screen.cjs openAs). Ctrl+C 로 끔`);
      await new Promise(() => {});
    }
  } finally { await browser.close(); await lab.stop(); }
  return bad ? 1 : 0;
}
main().then((c) => process.exit(c), (e) => { console.error(e.message); process.exit(1); });
