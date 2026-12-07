/**
 * requests-store.js — 요청 티켓 (Jira 형식) 저장 (2026-12-03, P1 요청 목록 + 만들기)
 *
 * 저장: REQUESTS_DIR (기본 앱 폴더 밖 $TMPDIR/clia-requests)/tickets.json + files/<키>/<id>-<이름> · 버킷 requests/… (crawl-store — 재배포 뒤에도 남는다).
 *   계정 파일(auth/store.js)과 같은 방식 · 서버 한 대 기준. ACCOUNTS off 면 requests-routes.js 가 아예 부르지 않는다 (운영 버킷에 쓰지 않는다).
 * 키: 프로젝트 키 하나 (REQUESTS_KEY, 기본 CLIA) + 1부터 차례 번호 (CLIA-1, CLIA-2 …). 번호는 다시 쓰지 않는다 (next).
 * 티켓 모양 — 필드 이름은 Jira REST 와 같게 (나중에 Jira 와 주고받을 수 있게):
 *   { id, key, created, updated, fields: { summary, description, issuetype, status, priority, labels[], duedate, reporter, assignee, approver,
 *       channel, corporation, models[] },   ← approver · channel · corporation · models 는 Jira 의 custom field 자리
 *     modelMatch[] (만들 때의 LG.com 매칭 결과), attachments[], comments[] (Jira 댓글: { id, author, body, created }), changelog[], job (이 티켓의 벌크 작업 id — requests-flow.js) }
 *   사람: { accountId, displayName, emailAddress } (Jira 사용자 모양). 값(issuetype · status · priority)은 짧은 키로 두고 Jira 이름은 아래 JIRA 표.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const DIR = () => process.env.REQUESTS_DIR || path.join(os.tmpdir(), 'clia-requests');
const fp = (...n) => path.join(DIR(), ...n);
const bucket = () => require('./crawl-store');
const PROJECT = () => (String(process.env.REQUESTS_KEY || 'CLIA').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'CLIA');

// 값 → Jira 이름 (화면 말은 requests/index.html 이 다섯 언어로)
const JIRA = {
  issuetype: { new_listing: 'New listing', update: 'Update' },
  status: { todo: 'To Do', in_progress: 'In Progress', in_review: 'In Review', changes_requested: 'Changes Requested', approved: 'Approved', done: 'Done' },
  priority: { highest: 'Highest', high: 'High', medium: 'Medium', low: 'Low', lowest: 'Lowest' },
  channel: { shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok Shop' },
};
// 채널을 쓰는 법인이 정해진 것 (2026-12-07 TikTok Shop 은 TH 만 — clia/index.html CORP_MARKETS 와 같게). 없으면 모든 법인
const CHANNEL_CORPS = { tiktok: ['th'] };
const channelOk = (ch, corp) => !CHANNEL_CORPS[ch] || CHANNEL_CORPS[ch].includes(corp);
const TYPES = Object.keys(JIRA.issuetype), STATUSES = Object.keys(JIRA.status), PRIORITIES = Object.keys(JIRA.priority), CHANNELS = Object.keys(JIRA.channel);

let D = null;          // { next, tickets: [] }
let loading = null;
async function pull(key, abs) {   // 로컬에 없으면(재배포 직후) 버킷에서
  if (fs.existsSync(abs)) return;
  const buf = await bucket().getBuffer(key).catch(() => null);
  if (buf && !fs.existsSync(abs)) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, buf); }
}
function load() {
  if (!loading) loading = (async () => {
    await pull('requests/tickets.json', fp('tickets.json')).catch(() => {});
    try { D = JSON.parse(fs.readFileSync(fp('tickets.json'), 'utf8')); } catch (_) { D = null; }
    if (!D || !Array.isArray(D.tickets)) D = { next: 1, tickets: [] };
    D.next = Math.max(D.next || 1, ...D.tickets.map((t) => +String(t.key).split('-').pop() + 1 || 1));
  })();
  return loading;
}
function save() {
  fs.mkdirSync(DIR(), { recursive: true });
  const body = JSON.stringify(D, null, 1);
  fs.writeFileSync(fp('tickets.json.tmp'), body); fs.renameSync(fp('tickets.json.tmp'), fp('tickets.json'));
  bucket().putBuffer('requests/tickets.json', Buffer.from(body), 'application/json').catch((e) => console.warn('[requests] 버킷 저장 실패', e.message));
}

const iso = () => new Date().toISOString();
const person = (a) => (a ? { accountId: a.id, displayName: a.name || a.email, emailAddress: a.email } : null);

/** 새 티켓 — 값 검사는 requests-routes.js 가 끝낸 뒤 (fields 는 이미 정리된 값) */
function create(actor, fields, { modelMatch = [], attachments = [] } = {}) {
  const n = D.next++;
  const at = iso();
  const t = {
    id: String(10000 + n), key: `${PROJECT()}-${n}`, created: at, updated: at,
    fields: { status: 'todo', ...fields, reporter: person(actor) },
    modelMatch, attachments, comments: [], job: null,
    changelog: [{ id: '1', created: at, author: person(actor), items: [{ field: 'status', from: null, to: 'todo' }], type: 'created' }],
  };
  D.tickets.push(t);
  save();
  return t;
}
/** 필드 바꾸기 + changelog 한 줄 (items: [{ field, from, to }] — status 는 fields.status 에도 넣는다. 다른 필드는 부르는 쪽이 이미 바꿨다) */
function change(t, actor, items) {
  const at = iso();
  for (const x of items) if (x.field === 'status') t.fields.status = x.to;
  t.changelog.push({ id: String(t.changelog.length + 1), created: at, author: actor || null, items });
  t.updated = at;
  save();
}
function comment(t, actor, body) {
  const at = iso(), c = { id: String(t.comments.length + 1), author: actor, body, created: at, updated: at };
  t.comments.push(c); t.updated = at;
  save();
  return c;
}
const get = (key) => D.tickets.find((t) => t.key === String(key || '').toUpperCase()) || null;
const all = () => D.tickets.slice();

// ── 첨부 (엑셀) ──
// 만들기 화면에서 엑셀을 고르면 먼저 여기 둔다(uploads/<id>) → 만들 때 티켓 첨부로 옮긴다. 1시간 지난 것은 지운다
const UPLOAD_MS = 60 * 60 * 1000;
const safeName = (s) => String(s || 'file.xlsx').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/^\.+/, '').slice(-120) || 'file.xlsx';
function putUpload(actor, name, buf) {
  const id = crypto.randomBytes(12).toString('hex');
  fs.mkdirSync(fp('uploads'), { recursive: true });
  fs.writeFileSync(fp('uploads', id + '.bin'), buf);
  fs.writeFileSync(fp('uploads', id + '.json'), JSON.stringify({ id, name: safeName(name), size: buf.length, by: actor.id, at: Date.now() }));
  sweep();
  return id;
}
function sweep() {
  try {
    for (const f of fs.readdirSync(fp('uploads'))) {
      if (!f.endsWith('.json')) continue;
      let m = null; try { m = JSON.parse(fs.readFileSync(fp('uploads', f), 'utf8')); } catch (_) {}
      if (!m || Date.now() - m.at > UPLOAD_MS) { fs.rmSync(fp('uploads', f), { force: true }); fs.rmSync(fp('uploads', f.replace(/\.json$/, '.bin')), { force: true }); }
    }
  } catch (_) {}
}
/** 올려 둔 파일 → 티켓 첨부 (올린 사람만) · 없으면 null */
function takeUpload(actor, id, key) {
  if (!/^[a-f0-9]{24}$/.test(String(id || ''))) return null;
  let m = null; try { m = JSON.parse(fs.readFileSync(fp('uploads', id + '.json'), 'utf8')); } catch (_) { return null; }
  if (m.by !== actor.id) return null;
  const buf = fs.readFileSync(fp('uploads', id + '.bin'));
  const att = { id, filename: m.name, size: buf.length, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', created: iso(), author: person(actor) };
  fs.mkdirSync(fp('files', key), { recursive: true });
  fs.writeFileSync(fp('files', key, id), buf);
  bucket().putBuffer(`requests/files/${key}/${id}`, buf, att.mimeType).catch((e) => console.warn('[requests] 첨부 버킷 저장 실패', e.message));
  fs.rmSync(fp('uploads', id + '.json'), { force: true }); fs.rmSync(fp('uploads', id + '.bin'), { force: true });
  return att;
}
async function attachment(t, id) {
  const a = (t.attachments || []).find((x) => x.id === id);
  if (!a) return null;
  await pull(`requests/files/${t.key}/${id}`, fp('files', t.key, id)).catch(() => {});
  try { return { att: a, buf: fs.readFileSync(fp('files', t.key, id)) }; } catch (_) { return null; }
}

module.exports = { CHANNEL_CORPS, channelOk, load, save, create, change, comment, get, all, putUpload, takeUpload, attachment, person, JIRA, TYPES, STATUSES, PRIORITIES, CHANNELS, PROJECT,
  _reset: () => { D = null; loading = null; } };
