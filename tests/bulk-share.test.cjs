// 벌크 Review 공유 링크 · 수정 요청 · 결정 기록 (2026-12-01) — 합성 작업만 (운영 데이터 없음)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fakeSmtp = require('./helpers/fake-smtp.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const JSZip = require('jszip');
const express = require('express');
const jobs = require('../bulk-jobs');
const approvals = require('../approvals');
const crawler = require('../crawler-routes');
const store = require('../crawl-store');
const xlsx = require('../bulk-xlsx');
const share = require('../bulk-share');
const reviewLog = require('../review-log');

process.env.REVIEW_PREWARM = '0'; process.env.REVIEW_UPGRADE_CONC = '0';   // review.js (비교 화면) — 미리 준비 없이
const sheet = 'xl/worksheets/sheet1.xml';
const sha = (text) => createHash('sha256').update(text).digest('hex');
const reviewed = (items) => Object.fromEntries(items.map(({ row, hash, contentDigest }) => [row, { hash, contentDigest }]));

async function fixture(t, { channel = 'shopee' } = {}) {
  const id = randomBytes(8).toString('hex');
  const root = path.join(jobs.DIR, id);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-share-'));
  const oldDir = crawler.OUT_DIR, oldGate = process.env.APPROVAL_GATE, oldDays = process.env.BULK_SHARE_DAYS, oldCg = process.env.BULK_CHANGES_GATE;
  crawler.OUT_DIR = dir;
  process.env.APPROVAL_GATE = '0';
  delete process.env.BULK_SHARE_DAYS; delete process.env.BULK_CHANGES_GATE;
  t.after(() => {
    crawler.OUT_DIR = oldDir;
    for (const [k, v] of [['APPROVAL_GATE', oldGate], ['BULK_SHARE_DAYS', oldDays], ['BULK_CHANGES_GATE', oldCg]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.join(jobs.DIR, 'jobs', id + '.json'), { force: true });
    fs.rmSync(path.join(jobs.DIR, 'events', id + '.jsonl'), { force: true });
  });
  t.mock.method(store, 'putBuffer', async () => {});
  t.mock.method(store, 'getBuffer', async () => null);
  t.mock.method(store, 'pushPaths', async () => 0);
  const slugs = ['alpha', 'beta', 'gamma'];
  for (const slug of slugs) {
    fs.mkdirSync(path.join(dir, slug));
    fs.writeFileSync(path.join(dir, slug, 'mirror.json'), '{"sections": []}');
  }
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Test" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file(sheet, '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Product Name</t></is></c></row>' +
    slugs.map((s, i) => `<row r="${i + 2}"><c r="A${i + 2}" t="inlineStr"><is><t>${s} input</t></is></c></row>`).join('') + '</sheetData></worksheet>');
  await jobs.saveUpload(id, await zip.generateAsync({ type: 'nodebuffer' }), {});
  const j = { id, upload: id, status: 'ready', channel, sheet, descCol: 1, check: {}, items: [], outName: 'fixture.xlsx', notify: { lang: 'en' }, base: 'https://example.test' };
  const texts = new Map();
  slugs.forEach((slug, i) => {
    const row = i + 2, text = slug + ' PDP';
    texts.set(row, text);
    j.items.push({ row, slug, model: slug.toUpperCase(), status: 'ok', unified: true, hash: sha(text).slice(0, 20), contentDigest: sha(text), ai: [], imgs: [] });
  });
  fs.writeFileSync(path.join(root, 'texts-' + id + '.json'), JSON.stringify(Object.fromEntries(texts)));
  await jobs._writeResult(j, texts);
  // 다른 작업 (공유 링크로 닿으면 안 됨)
  const other = { ...j, id: randomBytes(8).toString('hex'), shares: [] };
  const app = express();
  app.use(express.json());
  app.use(require('../bulk-routes').router);
  app.use(share.router);
  app.use(reviewLog.router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  t.mock.method(jobs, 'getJob', async (x) => (x === j.id ? j : x === other.id ? other : null));
  t.mock.method(jobs, 'persistNow', async () => {});
  share._resetIndex();
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: r.status, json, text, headers: r.headers };
  };
  return { j, other, call, dir };
}

const ALL = { legal: true, typo: true, usp: true, model: true };   // 승인 체크리스트 네 항목 (bulk/review-checklist.js)

test('share link: create, scoped view, decisions with reviewer name, events, revoke and expiry', async (t) => {
  const { j, other, call, dir } = await fixture(t);
  // 토큰 없이 · 모양이 틀린 토큰 · 없는 토큰
  assert.equal((await call('GET', '/api/v1/share/')).status, 404);
  assert.equal((await call('GET', '/api/v1/share/abc')).json.code, 'share_not_found');
  assert.equal((await call('GET', '/api/v1/share/' + 'A'.repeat(43))).json.code, 'share_not_found');

  const made = await call('POST', `/api/v1/bulk/jobs/${j.id}/share`, { by: 'owner' });
  assert.equal(made.status, 200);
  const token = made.json.url.split('/').pop();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!token.includes(j.id));
  assert.equal(Math.round((made.json.expiresAt - Date.now()) / 864e5), 14);   // 기본 14일
  // 서버에는 해시만
  assert.ok(!JSON.stringify(j).includes(token));
  assert.equal(j.shares[0].hash, share.hashOf(token));
  // 소유자 보기에는 켜진 링크 (만료 시각만)
  const own = (await call('GET', `/api/v1/bulk/jobs/${j.id}`)).json;
  assert.equal(own.share.id, j.shares[0].id);
  assert.equal(own.share.hash, undefined);

  // 공유 페이지: 같은 화면 + base · no-referrer · no-store
  const page = await call('GET', '/bulk/s/' + token);
  assert.equal(page.status, 200);
  assert.match(page.text, /<base href="\/bulk\/">/);
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(page.headers.get('cache-control'), 'no-store');

  // 공유용 보기: 작업 id · 업로드 · 엑셀 링크 없음
  const view = await call('GET', '/api/v1/share/' + token);
  assert.equal(view.status, 200);
  assert.equal(view.json.role, 'share');
  assert.equal(view.json.items.length, 3);
  for (const k of ['id', 'upload', 'file', 'fileName', 'share']) assert.equal(view.json[k], undefined, k);
  assert.ok(!view.text.includes(j.id), 'job id must not leak through the shared view');

  // 이름 없이는 결정할 수 없다 · 공유 링크로 다시 준비(retry)는 안 됨
  assert.equal((await call('POST', `/api/v1/share/${token}/check`, { rows: [2], action: 'ok', reviewed: reviewed(j.items) })).json.code, 'name_required');
  assert.equal((await call('POST', `/api/v1/share/${token}/check`, { rows: [2], action: 'retry', by: 'Mina' })).status, 403);

  // Review complete 체크리스트 (2026-12-08): 공유 링크도 받기 전 한 번 — 이름 · 네 항목 모두. 덜 됐으면 400, 남은 항목
  let r = await call('POST', `/api/v1/share/${token}/final-check`, { checklist: ALL });
  assert.equal(r.status, 400); assert.equal(r.json.code, 'name_required');
  r = await call('POST', `/api/v1/share/${token}/final-check`, { by: 'Mina', checklist: { legal: true, typo: true, usp: true, model: 'yes' } });
  assert.equal(r.status, 400); assert.equal(r.json.code, 'checklist_incomplete'); assert.deepEqual(r.json.missing, ['model']);
  assert.equal(j.finalCheck, undefined);
  r = await call('POST', `/api/v1/share/${token}/final-check`, { by: 'Mina', checklist: { ...ALL, extra: true } });
  assert.equal(r.status, 200);
  assert.equal(r.json.check.finalCheck.by, 'Mina'); assert.ok(r.json.check.finalCheck.at > 0);
  assert.deepEqual(j.finalCheck.items, ALL); assert.equal(j.finalCheck.via, 'share');
  await new Promise((res) => setTimeout(res, 20));
  const fin = (await call('GET', `/api/v1/review-events?job=${j.id}`)).json.events.filter((e) => e.action === 'final_check');
  assert.deepEqual(fin.map((e) => [e.by, e.via, e.checklist]), [['Mina', 'share', ALL]]);
  // As is description: 올린 엑셀의 원래 설명 칸 (이 작업의 행만)
  assert.deepEqual((await call('GET', `/api/v1/share/${token}/asis?row=3`)).json, { row: 3, text: 'beta input' });
  assert.equal((await call('GET', `/api/v1/share/${token}/asis?row=99`)).status, 404);
  assert.deepEqual((await call('GET', `/api/v1/bulk/jobs/${j.id}/asis?row=2`)).json, { row: 2, text: 'alpha input' });
  // 승인 · 수정 요청(사유 + 위치) · 삭제 — 승인에는 체크리스트를 묻지 않는다 (보내도 제품별로 남기지 않는다)
  r = await call('POST', `/api/v1/share/${token}/check`, { rows: [2], action: 'ok', by: 'Mina', reviewed: reviewed(j.items), checklist: { legal: true }, checkMode: 'single' });
  assert.equal(r.status, 200);
  assert.equal(j.items[0].check, 'ok');
  assert.equal(j.items[0].checkList, undefined); assert.equal(j.items[0].checkMode, undefined);
  assert.equal(approvals.status('alpha').via, 'share');
  assert.equal(approvals.status('alpha').check, undefined);
  r = await call('POST', `/api/v1/share/${token}/check`, { rows: [3], action: 'changes', by: 'Mina', comment: 'Wrong energy label <b>', pos: { slice: 4, of: 12, issue: 0, kind: 'img' } });
  assert.equal(r.status, 200);
  assert.equal(j.items[1].check, 'changes');
  assert.equal(j.items[1].change.comment, 'Wrong energy label <b>');
  assert.deepEqual(j.items[1].change.pos, { slice: 4, of: 12, issue: 0, kind: 'img' });
  assert.equal(approvals.status('beta').status, 'changes_requested');
  r = await call('POST', `/api/v1/share/${token}/check`, { rows: [4], action: 'remove', by: 'Mina' });
  assert.equal(r.json.check.removed, 1);
  assert.equal(r.json.check.changes, 1);

  // 수정 요청이 남은 엑셀: 늘 막는다 (2026-12-09 — 승인이 다 끝나야 받기. BULK_CHANGES_GATE=warn 이어도)
  assert.equal((await jobs.deliver(j)).code, 'changes_requested');
  process.env.BULK_CHANGES_GATE = 'warn';
  assert.equal((await jobs.deliver(j)).code, 'changes_requested', 'the old warn setting no longer opens it');
  delete process.env.BULK_CHANGES_GATE;

  // 수정 요청한 것을 승인 → 엑셀에 다시 들어간다. 삭제한 것은 되돌리기 먼저 (승인은 409)
  r = await call('POST', `/api/v1/share/${token}/check`, { rows: [4], action: 'ok', by: 'Mina', reviewed: reviewed(j.items), checklist: ALL });
  assert.equal(r.status, 409);
  r = await call('POST', `/api/v1/share/${token}/check`, { rows: [3], action: 'ok', by: 'Mina', reviewed: reviewed(j.items), checklist: ALL, checkMode: 'bulk' });
  assert.equal(r.status, 200);
  assert.equal(j.items[1].check, 'ok');
  assert.equal(j.items[1].checkMode, undefined);
  r = await call('POST', `/api/v1/share/${token}/check`, { rows: [4], action: 'undo', by: 'Mina' });
  assert.equal(j.items[2].check, null);

  // 결정 기록: append-only, 새것부터, 이름 · 경로 · 사유 · 위치 · 공유 링크 id
  await new Promise((res) => setTimeout(res, 20));
  const evs = (await call('GET', `/api/v1/review-events?job=${j.id}`)).json.events;
  assert.deepEqual(evs.map((e) => e.action), ['restore', 'approve', 'remove', 'request_changes', 'approve', 'final_check', 'share']);   // share: 공유 링크 만들기도 기록 (2026-12-10 Activity)
  const ch = evs.find((e) => e.action === 'request_changes');
  // 승인 기록에 제품별 체크는 없다 (2026-12-08 — 체크는 Review complete 에서 작업당 한 번, final_check)
  const oks = evs.filter((e) => e.action === 'approve');
  assert.deepEqual(oks.map((e) => e.check), [undefined, undefined]);
  for (const e of oks) assert.equal(e.checklist, undefined);
  assert.equal(ch.checklist, undefined);
  assert.equal(ch.by, 'Mina'); assert.equal(ch.via, 'share'); assert.equal(ch.share, j.shares[0].id); assert.equal(ch.actor, null);
  assert.equal(ch.comment, 'Wrong energy label <b>'); assert.equal(ch.pos.slice, 4); assert.deepEqual(ch.rows, [3]); assert.equal(ch.slug, 'beta');
  const lines = fs.readFileSync(path.join(jobs.DIR, 'events', j.id + '.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 7);   // + 공유 링크 만들기 (2026-12-10)
  assert.equal((await call('GET', '/api/v1/review-events?slug=beta')).json.events.length, 2);
  assert.ok(fs.existsSync(path.join(dir, 'beta', 'approval-events.jsonl')));
  // 공유 링크로 본 기록: 이 작업 것만, 작업 id 없이
  const sev = await call('GET', `/api/v1/share/${token}/events?row=3`);
  assert.equal(sev.json.events.length, 2);
  assert.ok(!sev.text.includes(j.id));

  // 공유 링크로 다른 API: 엑셀 · 셀 · 알림 · 다른 작업 — 이 경로 아래엔 없다
  for (const p of ['/file', '/cell?row=2', '/jobs', '/' + other.id]) assert.equal((await call('GET', `/api/v1/share/${token}${p}`)).status, 404, p);
  assert.equal((await call('POST', `/api/v1/share/${token}/notify`, { email: 'a@b.test' })).status, 404);
  assert.equal((await call('POST', `/api/v1/share/${token}/cancel`, {})).status, 404);
  assert.equal((await call('POST', `/api/v1/share/${token}/share`, {})).status, 404);

  // 새로 만들면 이전 링크는 꺼진다
  const again = await call('POST', `/api/v1/bulk/jobs/${j.id}/share`, {});
  const token2 = again.json.url.split('/').pop();
  assert.equal((await call('GET', '/api/v1/share/' + token)).json.code, 'share_revoked');
  assert.equal((await call('GET', '/api/v1/share/' + token2)).status, 200);
  // [링크 끄기]
  assert.equal((await call('DELETE', `/api/v1/bulk/jobs/${j.id}/share`)).json.off, 1);
  assert.equal((await call('DELETE', `/api/v1/bulk/jobs/${j.id}/share`)).json.off, 0);
  const acts = async (x) => (await call('GET', `/api/v1/review-events?job=${j.id}`)).json.events.filter((e) => e.action === x);
  assert.equal((await acts('unshare')).length, 1, 'turning a link off is logged once, and not when no link was on');
  // 만들기 멈춤도 남는다 (멈춘 것이 있을 때만)
  const was = { status: j.status, cancelledAt: j.cancelledAt };
  assert.equal((await call('POST', `/api/v1/bulk/jobs/${j.id}/cancel`, {})).status, 409);
  assert.equal((await acts('cancel')).length, 0);
  j.status = 'running'; assert.equal((await call('POST', `/api/v1/bulk/jobs/${j.id}/cancel`, {})).status, 200);
  assert.equal((await acts('cancel')).length, 1); Object.assign(j, was);
  const off = await call('GET', '/api/v1/share/' + token2);
  assert.equal(off.status, 410); assert.equal(off.json.code, 'share_revoked');
  assert.equal((await call('POST', `/api/v1/share/${token2}/check`, { rows: [2], action: 'remove', by: 'Mina' })).status, 410);
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${j.id}`)).json.share, null);
  // 만료
  const third = (await call('POST', `/api/v1/bulk/jobs/${j.id}/share`, {})).json.url.split('/').pop();
  j.shares.at(-1).expiresAt = Date.now() - 1;
  const exp = await call('GET', '/api/v1/share/' + third);
  assert.equal(exp.status, 410); assert.equal(exp.json.code, 'share_expired');
  assert.equal((await call('GET', `/api/v1/share/${third}/events`)).status, 410);
});

test('owner Review: bulk request changes with comment, undo restores pending, server setting for share days', async (t) => {
  const { j, call } = await fixture(t);
  process.env.BULK_SHARE_DAYS = '3';
  const made = await call('POST', `/api/v1/bulk/jobs/${j.id}/share`, {});
  assert.equal(Math.round((made.json.expiresAt - Date.now()) / 864e5), 3);
  let r = await call('POST', `/api/v1/bulk/jobs/${j.id}/check`, { rows: [2, 3, 4], action: 'changes', by: 'owner', comment: 'Use the new key visual' });
  assert.equal(r.status, 200);
  assert.equal(r.json.check.changes, 3);
  assert.equal(r.json.check.changesGate, 'block');
  assert.equal(r.json.file, null, 'no download link while change requests remain');
  assert.equal(r.json.dlLock, 'changes_requested');
  r = await call('POST', `/api/v1/bulk/jobs/${j.id}/check`, { rows: [2], action: 'undo', by: 'owner' });
  assert.equal(j.items[0].check, null);
  assert.equal(approvals.status('alpha').status, 'pending');
  assert.equal(approvals.status('beta').status, 'changes_requested');
  await new Promise((res) => setTimeout(res, 20));
  const evs = (await call('GET', `/api/v1/review-events?job=${j.id}&row=2`)).json.events;
  assert.deepEqual(evs.map((e) => [e.action, e.via]), [['restore', 'direct'], ['request_changes', 'direct']]);
  assert.equal((await call('GET', '/api/v1/review-events')).status, 400);
});

test('request changes with annotations: cleaned, stored on the row, approval and log; approve marks them resolved', async (t) => {
  const { j, call } = await fixture(t);
  const made = await call('POST', `/api/v1/bulk/jobs/${j.id}/share`, {});
  const token = made.json.url.split('/').pop();
  const anns = [
    { n: 9, x: 0.1, y: 0.2, w: 0.5, h: 0.05, slice: 2, sy: 0.3, slice2: 2, sy2: 0.6, comment: '  Price badge is outdated  ' },
    { x: 1.4, y: -3, w: 0, h: 0, slice: 0, sy: 9, comment: 'x'.repeat(900) },   // 범위 밖 → 잘라 넣음
    null, 'junk',
    ...Array.from({ length: 60 }, (_, i) => ({ x: 0.5, y: i / 100, w: 0, h: 0, comment: 'n' + i })),
  ];
  let r = await call('POST', `/api/v1/share/${token}/check`, { rows: [3], action: 'changes', by: 'Mina', annotations: anns });
  assert.equal(r.status, 200);
  const it = j.items[1];
  assert.equal(it.check, 'changes');
  assert.equal(it.change.annotations.length, 50);
  assert.deepEqual(it.change.annotations[0], { n: 1, x: 0.1, y: 0.2, w: 0.5, h: 0.05, slice: 2, sy: 0.3, slice2: 2, sy2: 0.6, comment: 'Price badge is outdated' });
  const b = it.change.annotations[1];
  assert.deepEqual([b.n, b.x, b.y, b.w, b.h, b.slice, b.sy, b.comment.length], [2, 1, 0, 0, 0, null, 1, 500]);
  // 공유 보기에도 (다시 열면 마커로)
  const view = (await call('GET', '/api/v1/share/' + token)).json;
  assert.equal(view.items.find((x) => x.row === 3).change.annotations.length, 50);
  assert.equal(approvals.status('beta').annotations.length, 50);
  await new Promise((res) => setTimeout(res, 20));
  const ev = (await call('GET', `/api/v1/review-events?job=${j.id}`)).json.events[0];
  assert.equal(ev.action, 'request_changes');
  assert.equal(ev.annotations.length, 50);
  assert.equal(ev.annotations[0].comment, 'Price badge is outdated');
  // 다시 승인 → 주석은 '해결됨' (남아 있고 resolvedAt · resolvedBy)
  r = await call('POST', `/api/v1/share/${token}/check`, { rows: [3], action: 'ok', by: 'Owner', reviewed: reviewed(j.items), checklist: ALL });
  assert.equal(r.status, 200);
  assert.equal(it.check, 'ok');
  assert.equal(it.change.annotations.length, 50);
  assert.ok(it.change.resolvedAt > 0);
  assert.equal(it.change.resolvedBy, 'Owner');
});

test('email share: new link per send, one mail per recipient, limits, domains, decision log — Resend is faked', async (t) => {
  const { j, call } = await fixture(t);
  const env = ['RESEND_API_KEY', 'CLIA_MAIL_FROM', 'BULK_SHARE_MAIL_DOMAINS', 'BULK_SHARE_MAIL_PER_HOUR', 'BULK_SHARE_MAIL_RCPT_PER_HOUR', 'PUBLIC_BASE_URL'];
  const old = Object.fromEntries(env.map((k) => [k, process.env[k]]));
  t.after(() => { for (const k of env) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
  for (const k of env) delete process.env[k];
  // 메일 설정이 없으면 503
  assert.equal((await call('POST', `/api/v1/bulk/jobs/${j.id}/share/mail`, { to: ['a@lge.com'] })).json.code, 'no_mail');
  // Resend 만 있으면 여전히 503 — CLIA 메일은 SMTP 만 (Resend 로 대신 보내지 않는다)
  process.env.RESEND_API_KEY = 'test-placeholder'; process.env.CLIA_MAIL_FROM = 'other@example.test';
  assert.equal((await call('POST', `/api/v1/bulk/jobs/${j.id}/share/mail`, { to: ['a@lge.com'] })).json.code, 'no_mail');
  process.env.PUBLIC_BASE_URL = 'https://clia.example.test';
  const mails = [];
  let failFor = '';
  fakeSmtp(t, { onSend: (m) => {
    if (m.to[0] === failFor) throw Object.assign(new Error('x'), { code: 'EENVELOPE', response: '550 5.1.1 rejected' });
    mails.push(m);
  } });
  // 형식 · 개수
  assert.equal((await call('POST', `/api/v1/bulk/jobs/${j.id}/share/mail`, { to: [] })).json.code, 'no_recipients');
  let r = await call('POST', `/api/v1/bulk/jobs/${j.id}/share/mail`, { to: ['ok@lge.com', 'not-an-email', 'x@y'] });
  assert.equal(r.json.code, 'bad_email'); assert.deepEqual(r.json.rejected, ['not-an-email', 'x@y']);
  r = await call('POST', `/api/v1/bulk/jobs/${j.id}/share/mail`, { to: Array.from({ length: 11 }, (_, i) => `p${i}@lge.com`) });
  assert.equal(r.json.code, 'too_many_recipients');
  // 허용 도메인
  process.env.BULK_SHARE_MAIL_DOMAINS = 'lge.com, lgepartner.com';
  r = await call('POST', `/api/v1/bulk/jobs/${j.id}/share/mail`, { to: ['a@lge.com', 'b@gmail.com'] });
  assert.equal(r.json.code, 'bad_email'); assert.deepEqual(r.json.rejected, ['b@gmail.com']);
  assert.equal(mails.length, 0);
  // 보내기: 링크가 없으면 만들고, 한 사람에 한 통 · 화면 언어 · 짧은 내용
  r = await call('POST', `/api/v1/bulk/jobs/${j.id}/share/mail`, { to: ['Mina@LGE.com', 'kim@th.lge.com', 'mina@lge.com'], by: 'Owner', lang: 'ko' });
  assert.equal(r.status, 200);
  assert.equal(r.json.sent, 2); assert.equal(r.json.replaced, false);
  assert.deepEqual(mails.map((m) => m.to), [['mina@lge.com'], ['kim@th.lge.com']]);
  const token = r.json.url.split('/').pop();
  assert.equal(mails[0].subject, 'PDP 검토 요청');
  assert.equal(mails[0].attachments.length, 1);   // 로고 — 붙인 그림 (cid)
  assert.equal(mails[0].attachments[0].content_id, 'clia-lg-logo');
  assert.match(mails[0].html, /src="cid:clia-lg-logo"/);
  assert.equal(mails[0].from, 'CLIA Content Hub <clia@example.test>');   // 항상 로그인한 메일함 (SMTP_USER) · 표시 이름 고정
  assert.ok(mails[0].text.includes(`https://clia.example.test/bulk/s/${token}?lang=ko`));
  assert.match(mails[0].text, /제품 수: 3/); assert.match(mails[0].text, /보낸 사람: Owner/); assert.match(mails[0].text, /fixture\.xlsx/);
  assert.ok(!mails[0].text.includes(j.id) && !mails[0].html.includes(j.id), 'mail never carries the job id');
  assert.equal((await call('GET', '/api/v1/share/' + token)).status, 200);
  // 켜진 링크가 있으면 새 링크로 (이전 링크는 꺼짐) · 실패한 받는 사람은 돌려준다
  failFor = 'b@lgepartner.com';
  r = await call('POST', `/api/v1/bulk/jobs/${j.id}/share/mail`, { to: ['a@lge.com', 'b@lgepartner.com'], by: 'Owner', lang: 'en' });
  assert.equal(r.json.replaced, true); assert.equal(r.json.sent, 1); assert.deepEqual(r.json.failed, ['b@lgepartner.com']);
  assert.equal(mails.at(-1).subject, 'PDP review request');
  assert.equal((await call('GET', '/api/v1/share/' + token)).json.code, 'share_revoked');
  // 결정 기록: 받는 사람 · 보낸 사람 · 시각 · 경로
  await new Promise((res) => setTimeout(res, 20));
  const evs = (await call('GET', `/api/v1/review-events?job=${j.id}`)).json.events.filter((e) => e.action === 'share_mail');
  assert.equal(evs.length, 2);
  assert.deepEqual(evs[1].to, ['mina@lge.com', 'kim@th.lge.com']); assert.equal(evs[1].by, 'Owner'); assert.equal(evs[1].via, 'direct'); assert.ok(evs[1].at && evs[1].share);
  assert.deepEqual(evs[0].to, ['a@lge.com']); assert.equal(evs[0].comment, 'failed: 1');
  // 한도: 받는 사람 합계 (지금까지 4명 — 기본 30) · 시간당 횟수
  process.env.BULK_SHARE_MAIL_RCPT_PER_HOUR = '5';
  assert.equal((await call('POST', `/api/v1/bulk/jobs/${j.id}/share/mail`, { to: ['c@lge.com', 'd@lge.com'] })).json.code, 'mail_limit');
  process.env.BULK_SHARE_MAIL_RCPT_PER_HOUR = '30'; process.env.BULK_SHARE_MAIL_PER_HOUR = '3';
  assert.equal((await call('POST', `/api/v1/bulk/jobs/${j.id}/share/mail`, { to: ['c@lge.com'] })).status, 200);
  assert.equal((await call('POST', `/api/v1/bulk/jobs/${j.id}/share/mail`, { to: ['d@lge.com'] })).json.code, 'mail_limit');
  // 한 시간이 지나면 다시
  for (const x of j.shareMails) x.at -= 3601 * 1000;
  assert.equal((await call('POST', `/api/v1/bulk/jobs/${j.id}/share/mail`, { to: ['d@lge.com'] })).status, 200);
  // 공유 링크로는 메일을 보낼 수 없다 (그 경로가 없다)
  const cur = (await call('POST', `/api/v1/bulk/jobs/${j.id}/share/mail`, { to: ['e@lge.com'] })).json.url.split('/').pop();
  assert.equal((await call('POST', `/api/v1/share/${cur}/mail`, { to: ['e@lge.com'] })).status, 404);
  assert.equal((await call('POST', `/api/v1/share/${cur}/share/mail`, { to: ['e@lge.com'] })).status, 404);
});

test('approval checklist: owner records single / bulk / none, incomplete is refused, a content change clears it; LG.com facts and compare stay in the job', async (t) => {
  const { j, other, call, dir } = await fixture(t);
  const [a, b, c] = j.items;
  // 소유자: 체크리스트 없이 승인 (받기 전 한 번에 확인 · 이 기능 전) → 체크 기록 없음
  let r = await call('POST', `/api/v1/bulk/jobs/${j.id}/check`, { rows: [2], action: 'ok', by: 'Owner', override: true, reviewed: reviewed(j.items) });
  assert.equal(r.status, 200);
  assert.equal(a.check, 'ok'); assert.equal(a.checkList, undefined); assert.equal(a.checkMode, undefined);
  assert.equal(approvals.status('alpha').check, undefined);
  // 덜 된 체크리스트는 거절 (남은 항목)
  r = await call('POST', `/api/v1/bulk/jobs/${j.id}/check`, { rows: [3], action: 'ok', by: 'Owner', override: true, reviewed: reviewed(j.items), checklist: { legal: true, usp: true } });
  assert.equal(r.status, 400); assert.equal(r.json.code, 'checklist_incomplete'); assert.deepEqual(r.json.missing, ['typo', 'model']);
  assert.notEqual(b.check, 'ok');
  // 일괄 확인 (목록) · 개별 확인 (하나씩 보기)
  r = await call('POST', `/api/v1/bulk/jobs/${j.id}/check`, { rows: [3, 4], action: 'ok', by: 'Owner', override: true, reviewed: reviewed(j.items), checklist: ALL, checkMode: 'bulk' });
  assert.equal(r.status, 200);
  assert.equal(b.checkMode, 'bulk'); assert.equal(c.checkMode, 'bulk'); assert.deepEqual(c.checkList, ALL);
  assert.equal(approvals.status('gamma').check, 'bulk');
  // 화면에 가는 보기에도 (목록 표시 · 받기 전 요약)
  const v = (await call('GET', `/api/v1/bulk/jobs/${j.id}`)).json;
  assert.deepEqual(v.items.map((x) => x.checkMode || ''), ['', 'bulk', 'bulk']);
  // 다시 승인하면 마지막 것으로 · 기록 없이 다시 승인하면 체크 표시도 지운다
  r = await call('POST', `/api/v1/bulk/jobs/${j.id}/check`, { rows: [2], action: 'ok', by: 'Owner', override: true, reviewed: reviewed(j.items), checklist: ALL, checkMode: 'single' });
  assert.equal(a.checkMode, 'single');
  await new Promise((res) => setTimeout(res, 20));
  const evs = (await call('GET', `/api/v1/review-events?job=${j.id}`)).json.events.filter((e) => e.action === 'approve');
  assert.deepEqual(evs.map((e) => e.check || ''), ['single', 'bulk', 'bulk', '']);   // 제품마다 한 줄
  assert.equal(evs[3].checklist, undefined);
  // 내용이 바뀌면 (다시 준비 · 자동 재시도) 승인과 체크가 같이 풀린다
  await jobs._commitRender(j, [b], { text: 'beta PDP v2', images: 1, allImages: 1, urls: [], unified: true, hash: 'f'.repeat(20) }, []);
  assert.equal(b.check, null); assert.equal(b.checkList, undefined); assert.equal(b.checkMode, undefined);

  // LG.com 과 비교: 준비된 비교 기록에서 USP 이름 · 카피 차이 수 · 캡처 여부 (없으면 빈 값)
  t.mock.method(crawler, 'productSummary', (slug) => (['alpha', 'beta', 'gamma'].includes(slug) ? { slug, url: `https://www.lg.com/th/tvs/${slug}/`, title: slug, crawled_at: 1 } : null));
  fs.writeFileSync(path.join(dir, 'alpha', 'review-shopee.json'), JSON.stringify({ v: 6, hash: 'h', slices: [], usps: ['Brightness Booster', 'Slim Design'],
    align: { anchors: [{ L: 1, R: 1, copy: { nMissing: 2, nExtra: 1 } }, { L: 2, R: 2 }] }, shot: { key: 'k', w: 960, h: 2000, top: 0, bottom: 1000 } }));
  r = await call('GET', `/api/v1/bulk/jobs/${j.id}/lg?row=2`);
  assert.deepEqual(r.json, { slug: 'alpha', url: 'https://www.lg.com/th/tvs/alpha/', compare: true, usps: ['Brightness Booster', 'Slim Design'], copyDiff: 3 });
  r = await call('GET', `/api/v1/bulk/jobs/${j.id}/lg?row=3`);
  assert.deepEqual(r.json, { slug: 'beta', url: 'https://www.lg.com/th/tvs/beta/', compare: false, usps: [], copyDiff: null });
  assert.equal((await call('GET', `/api/v1/bulk/jobs/${j.id}/lg?row=99`)).status, 404);
  // 공유 링크: 같은 것 + 비교 전용 보기는 이 작업 제품만, 승인 기록 · 준비 작업 없이
  const token = (await call('POST', `/api/v1/bulk/jobs/${j.id}/share`, {})).json.url.split('/').pop();
  assert.equal((await call('GET', `/api/v1/share/${token}/lg?row=2`)).json.copyDiff, 3);
  r = await call('GET', `/api/v1/share/${token}/compare/alpha?channel=shopee`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.approval, { status: 'approved' }); assert.equal(r.json.job, null);
  assert.equal(r.json.product.url, 'https://www.lg.com/th/tvs/alpha/');
  assert.equal((await call('GET', `/api/v1/share/${token}/compare/delta?channel=shopee`)).status, 404);
  assert.equal((await call('GET', `/api/v1/share/${token}/compare/..%2F..%2Fdelta?channel=shopee`)).status, 404);   // 경로를 섞어도 이 작업 제품만
  assert.equal((await call('GET', `/api/v1/share/not-a-token-${'x'.repeat(30)}/compare/alpha`)).status, 404);
  void other;
});

// TikTok 채널 (2026-12-08, #143 을 main 에 — #176 TikTok 다음): 같은 체크리스트 · 같은 강제 · LG.com 비교. ACCOUNTS off(운영과 같은 조건)
test('approval checklist on a tiktok job: owner and shared link enforce the four items, approval keeps the tiktok hash, LG.com facts and compare work', async (t) => {
  const acc = process.env.ACCOUNTS; delete process.env.ACCOUNTS;
  t.after(() => { if (acc === undefined) delete process.env.ACCOUNTS; else process.env.ACCOUNTS = acc; });
  const { j, call, dir } = await fixture(t, { channel: 'tiktok' });
  const [a, b, c] = j.items;
  assert.equal(j.channel, 'tiktok');
  // 소유자: 덜 된 체크리스트는 거절 · 다 된 것은 개별/일괄로 남는다
  let r = await call('POST', `/api/v1/bulk/jobs/${j.id}/check`, { rows: [2], action: 'ok', by: 'Owner', override: true, reviewed: reviewed(j.items), checklist: { legal: true } });
  assert.equal(r.status, 400); assert.equal(r.json.code, 'checklist_incomplete'); assert.deepEqual(r.json.missing, ['typo', 'usp', 'model']);
  assert.notEqual(a.check, 'ok');
  r = await call('POST', `/api/v1/bulk/jobs/${j.id}/check`, { rows: [2], action: 'ok', by: 'Owner', override: true, reviewed: reviewed(j.items), checklist: ALL, checkMode: 'single' });
  assert.equal(r.status, 200);
  assert.equal(a.check, 'ok'); assert.equal(a.checkMode, 'single'); assert.deepEqual(a.checkList, ALL);
  const st = approvals.status('alpha');
  assert.equal(st.check, 'single'); assert.deepEqual(st.checklist, ALL);
  assert.equal(st.hashes.tiktok, a.hash, 'the approval is pinned to the tiktok content');
  // ACCOUNTS off: 승인한 사람은 보낸 이름 그대로, 계정 id 없음
  await new Promise((res) => setTimeout(res, 20));
  let evs = (await call('GET', `/api/v1/review-events?job=${j.id}`)).json.events.filter((e) => e.action === 'approve');
  assert.deepEqual(evs.map((e) => [e.by, e.actor, e.check]), [['Owner', null, 'single']]);
  assert.deepEqual(evs[0].checklist, ALL);
  // 공유 링크: 승인에 체크리스트를 묻지 않는다 (2026-12-08 — Review complete 에서 한 번) · 예전처럼 보내면 그대로 남는다 (via share)
  const token = (await call('POST', `/api/v1/bulk/jobs/${j.id}/share`, {})).json.url.split('/').pop();
  r = await call('POST', `/api/v1/share/${token}/check`, { rows: [3], action: 'ok', by: 'Mina', reviewed: reviewed(j.items) });
  assert.equal(r.status, 200); assert.equal(b.check, 'ok'); assert.equal(b.checkMode, undefined);
  r = await call('POST', `/api/v1/share/${token}/check`, { rows: [3, 4], action: 'ok', by: 'Mina', reviewed: reviewed(j.items), checklist: ALL, checkMode: 'bulk' });
  assert.equal(r.status, 200);
  assert.equal(b.checkMode, undefined); assert.equal(c.checkMode, undefined);   // 공유 링크 승인은 제품별 체크를 남기지 않는다
  assert.equal(approvals.status('beta').via, 'share'); assert.equal(approvals.status('beta').hashes.tiktok, b.hash);
  await new Promise((res) => setTimeout(res, 20));
  evs = (await call('GET', `/api/v1/review-events?job=${j.id}`)).json.events.filter((e) => e.action === 'approve');
  assert.deepEqual(evs.map((e) => [e.by, e.via, e.check || '']).sort(), [['Mina', 'share', ''], ['Mina', 'share', ''], ['Mina', 'share', ''], ['Owner', 'direct', 'single']]);   // 제품마다 한 줄
  // LG.com 과 비교: TikTok 작업도 준비된 비교 기록(검토·승인 화면은 Shopee · Lazada)에서 USP · 카피 차이 · 캡처 여부
  t.mock.method(crawler, 'productSummary', (slug) => (['alpha', 'beta', 'gamma'].includes(slug) ? { slug, url: `https://www.lg.com/th/tvs/${slug}/`, title: slug, crawled_at: 1 } : null));
  fs.writeFileSync(path.join(dir, 'alpha', 'review-shopee.json'), JSON.stringify({ v: 6, hash: 'h', slices: [], usps: ['Brightness Booster'],
    align: { anchors: [{ L: 1, R: 1, copy: { nMissing: 1, nExtra: 1 } }] }, shot: { key: 'k', w: 960, h: 2000, top: 0, bottom: 1000 } }));
  r = await call('GET', `/api/v1/bulk/jobs/${j.id}/lg?row=2`);
  assert.deepEqual(r.json, { slug: 'alpha', url: 'https://www.lg.com/th/tvs/alpha/', compare: true, usps: ['Brightness Booster'], copyDiff: 2 });
  assert.equal((await call('GET', `/api/v1/share/${token}/lg?row=2`)).json.compare, true);
  r = await call('GET', `/api/v1/share/${token}/compare/alpha?channel=tiktok`);
  assert.equal(r.status, 200);
  assert.equal(r.json.product.url, 'https://www.lg.com/th/tvs/alpha/'); assert.equal(r.json.job, null);
  assert.equal((await call('GET', `/api/v1/share/${token}/compare/delta?channel=tiktok`)).status, 404);
});
