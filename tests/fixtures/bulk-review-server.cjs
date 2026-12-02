// 벌크 Review · 공유 링크 화면 테스트용 서버 (2026-12-01) — 합성 작업만, 버킷 · 운영 데이터 없음.
//   node tests/fixtures/bulk-review-server.cjs → 한 줄 JSON { port, job, token } 을 찍고 기다린다
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const JSZip = require('jszip');

// 버킷에 쓰지 않게 — crawl-store.js config() 가 읽는 이름 모두 (컨테이너에 BUCKET · ENDPOINT · ACCESS_KEY_ID 등이 있을 수 있다)
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$)/.test(k)) delete process.env[k];
process.env.APPROVAL_GATE = '0';
delete process.env.PUBLIC_BASE_URL;   // 메일 링크는 이 테스트 서버 주소로
// 메일: 가짜 Resend (실제 발송 없음) — 보낸 것은 GET /__test/mails 로 본다
process.env.RESEND_API_KEY = 'test-placeholder'; process.env.CLIA_MAIL_FROM = 'clia@example.test';
const SENT = [];
const realFetch = global.fetch;
global.fetch = async (url, opt) => {
  if (String(url) === 'https://api.resend.com/emails') { SENT.push(JSON.parse(opt.body)); return new Response('{"id":"fake"}', { status: 200 }); }
  return realFetch(url, opt);
};
const ROOT = path.join(__dirname, '..', '..');
const crawler = require('../../crawler-routes');
const jobs = require('../../bulk-jobs');
const share = require('../../bulk-share');

const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-review-ui-'));
// 진짜 슬라이스 (2026-12-02, 하나씩 보기 화질): FIXTURE_SLICES_DIR=<폴더/<hash 20자>/slice_NN.jpg> 이거나 FIXTURE_SLICES=1 이면 Pillow 로 만든 1000px JPEG.
//   앞 몇 제품이 /media/slices/… 를 쓰고 작은 · 큰 사본은 slice-preview.js 가 이 폴더에서 만든다 (만든 사본도 임시 폴더에)
const slicePreview = require('../../slice-preview');
let SLICES = process.env.FIXTURE_SLICES_DIR || '';
if (!SLICES && process.env.FIXTURE_SLICES === '1') {
  SLICES = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-slices-'));
  require('child_process').execFileSync('python3', ['-c', `
import os, sys
from PIL import Image, ImageDraw
root = sys.argv[1]
for p in range(5):
    d = os.path.join(root, ("%020x" % (0xabc0 + p)))
    os.makedirs(d, exist_ok=True)
    for i in range(4):
        im = Image.new("RGB", (1000, 1300), (246, 244, 240))
        g = ImageDraw.Draw(im)
        g.rectangle([60, 120, 940, 620], fill=(60 + 40 * i, 90, 120))
        for r in range(12):
            y = 700 + r * 46
            g.line([60, y, 940, y], fill=(200, 196, 188), width=2)
            g.text((80, y + 12), "Spec %d-%d  Energy class A+++  1,234 kWh" % (i, r), fill=(30, 30, 30))
        im.save(os.path.join(d, "slice_%02d.jpg" % (i + 1)), "JPEG", quality=88)
`, SLICES]);
}
if (SLICES) {
  slicePreview.paths.src = SLICES;
  for (const K of Object.values(slicePreview.KINDS)) K.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-slices-out-'));
}
const sliceSets = SLICES ? fs.readdirSync(SLICES).filter((h) => /^[0-9a-f]{20}$/.test(h)).sort()
  .map((h) => fs.readdirSync(path.join(SLICES, h)).filter((f) => /^[\w-]+\.jpg$/.test(f)).sort().map((f) => `/media/slices/${h}/${f}`)) : [];
crawler.OUT_DIR = OUT;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const sheet = 'xl/worksheets/sheet1.xml';
// 제품군은 lg.com 주소로 (bulk-check.js familyOf)
const PRODUCTS = [
  ['OLED65C4PSA', 'tvs/oled-tvs'], ['OLED55B4PSA', 'tvs/oled-tvs'], ['75QNED86TSA', 'tvs/qned'], ['FV1450S2B', 'washers/front-load'],
  ['FV1411H3BA', 'washers/front-load'], ['WD-V12BK', 'washer-dryers'], ['GN-B392PLGB', 'refrigerators/top-freezer'], ['GC-X257CSES', 'refrigerators/side-by-side'],
  ['S90TY', 'speakers/soundbars'], ['XG8T', 'speakers/xboom'], ['27GR95QE', 'monitors/gaming'], ['AS10GDBY0', 'air-conditioners/inverter'],
  ['MS2336GIB', 'microwaves/solo'], ['A9K-ULTRA', 'vacuum-cleaners/cordless'],
];

async function main() {
  const id = crypto.randomBytes(8).toString('hex');
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Test" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file(sheet, '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Product Name</t></is></c></row>' +
    PRODUCTS.map(([m], i) => `<row r="${i + 2}"><c r="A${i + 2}" t="inlineStr"><is><t>${m} input</t></is></c></row>`).join('') + '</sheetData></worksheet>');
  await jobs.saveUpload(id, await zip.generateAsync({ type: 'nodebuffer' }), {});
  const texts = new Map();
  const j = { id, upload: id, status: 'ready', channel: 'shopee', country: 'th', sheet, descCol: 1, check: { skipModels: 2, skipRows: 3 }, items: [], outName: 'shopee-mass-update.xlsx', fileName: 'shopee-mass-update.xlsx', notify: { lang: 'en' }, base: 'http://127.0.0.1' };
  PRODUCTS.forEach(([model, cat], i) => {
    const slug = 'www-lg-com-th-' + model.toLowerCase();
    fs.mkdirSync(path.join(OUT, slug), { recursive: true });
    fs.writeFileSync(path.join(OUT, slug, 'mirror.json'), '{"sections": []}');
    const row = i + 2, text = model + ' PDP';
    texts.set(row, text);
    const n = 6 + (i % 4);
    const imgs = sliceSets[i] || Array.from({ length: n }, (_, k) => `/fixture/pdp.svg?m=${encodeURIComponent(model)}&i=${k + 1}&n=${n}&h=${(i * 37) % 360}`);
    const it = { row, slug, model, url: `https://www.lg.com/th/${cat}/${model.toLowerCase()}/`, status: 'ok', unified: true, hash: sha(text).slice(0, 20), contentDigest: sha(text), imgs, ai: [] };
    // AI 가 걸린 것 몇 개 (막지는 않는 것: 빠진 문구 — 사람이 승인할 수 있다)
    if (i === 1 || i === 6 || i === 10) it.ai = [{ k: 'txt', ok: false, n: 2, issues: [{ lines: ['Energy saving up to 30%', 'Wi-Fi ThinQ app'], regions: [{ slice: 2, y: 0.42, h: 0.18 }] }] }];
    j.items.push(it);
  });
  fs.writeFileSync(path.join(jobs.DIR, id, 'texts-' + id + '.json'), JSON.stringify(Object.fromEntries(texts)));
  await jobs._writeResult(j, texts);
  // AI 확인 중인 작업 (Review 레이아웃 + 진행 표시줄) — 반은 끝, 반은 기다림. GET /__test/finish 로 끝낸다
  const liveId = crypto.randomBytes(8).toString('hex');
  const live = { ...j, id: liveId, upload: id, status: 'running', check: { skipModels: 0, skipRows: 0 }, shares: [],
    items: j.items.map((it, i) => (i % 2 ? { row: it.row, slug: it.slug, model: it.model, url: it.url, status: 'queued', ai: [], imgs: [] } : { ...it, check: null })) };
  jobs.getJob = async (x) => (x === id ? j : x === liveId ? live : null);   // 라우트는 모듈 객체로 부른다
  jobs.persistNow = async () => {};
  // 처음 상태: 하나 승인 · 하나 수정 요청 · 하나 삭제 (이력이 보이게)
  const rv = (its) => Object.fromEntries(its.map((x) => [x.row, { hash: x.hash, contentDigest: x.contentDigest }]));
  await jobs.checkAction(j, [2], 'ok', 'Owner', true, rv(j.items), { via: 'direct' });
  await jobs.checkAction(j, [5], 'changes', 'Owner', false, null, { via: 'direct', comment: 'Use the 2026 energy label', pos: { slice: 3, of: 7 } });
  await jobs.checkAction(j, [15], 'remove', 'Owner', false, null, { via: 'direct' });

  const app = express();
  app.use(express.json());
  app.get('/__test/finish', (req, res) => {
    live.items = live.items.map((it, i) => (it.status === 'ok' ? it : { ...j.items[i], check: null }));
    live.status = 'ready'; jobs._touch(live); res.json({ ok: true });
  });
  app.get('/fixture/pdp.svg', (req, res) => {
    const m = String(req.query.m || 'MODEL').replace(/[^A-Z0-9.-]/gi, ''), i = +req.query.i || 1, n = +req.query.n || 6, h = +req.query.h || 0;
    res.type('image/svg+xml').send(`<svg xmlns="http://www.w3.org/2000/svg" width="860" height="1100"><rect width="860" height="1100" fill="hsl(${h},18%,${i === 1 ? 20 : 96}%)"/>
      <text x="60" y="140" font-family="Arial" font-size="64" font-weight="700" fill="${i === 1 ? '#fff' : '#262626'}">${m}</text>
      <text x="60" y="210" font-family="Arial" font-size="34" fill="${i === 1 ? '#ddd' : '#555'}">Image ${i} / ${n}</text>
      <rect x="60" y="300" width="740" height="520" rx="24" fill="hsl(${h},45%,${i === 1 ? 45 : 82}%)"/>
      <rect x="60" y="880" width="480" height="28" rx="6" fill="${i === 1 ? '#888' : '#c8c3bb'}"/><rect x="60" y="930" width="360" height="28" rx="6" fill="${i === 1 ? '#666' : '#ddd8cf'}"/></svg>`);
  });
  app.get('/__test/mails', (req, res) => res.json(SENT));
  app.get('/media/slices/:h/:f', (req, res) => {   // 원본 (운영은 server.js)
    const { h, f } = req.params;
    if (!SLICES || !/^[0-9a-f]{20}$/.test(h) || !/^[\w-]+\.jpg$/.test(f)) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=31536000, immutable').sendFile(path.join(SLICES, h, f));
  });
  app.use(slicePreview.router);
  app.use(require('../../bulk-routes').router);
  app.use(share.router);
  app.use(require('../../review-log').router);
  app.use(require('../../approvals').router);
  app.use(express.static(ROOT));
  const server = app.listen(+process.env.PORT || 0, '127.0.0.1', async () => {
    // 테스트가 쓸 공유 링크 하나 (소유자 [공유하기] 와 같은 API)
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/bulk/jobs/${id}/share`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then((x) => x.json());
    process.stdout.write(JSON.stringify({ port: server.address().port, job: id, live: liveId, token: r.url.split('/').pop() }) + '\n');
  });
  const bye = () => { try { slicePreview._stop(); } catch (_) {} try { fs.rmSync(OUT, { recursive: true, force: true }); fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }); } catch (_) {} process.exit(0); };
  process.on('SIGTERM', bye); process.on('SIGINT', bye);
}
main().catch((e) => { console.error(e); process.exit(1); });
