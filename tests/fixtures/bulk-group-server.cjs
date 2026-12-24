// 통합 벌크 업로드 화면 테스트용 서버 (2026-12-23) — 합성 작업 셋(Shopee · Lazada · TikTok)을 디스크에 두고 묶는다. 버킷 · 메일 · 운영 데이터 없음.
//   node tests/fixtures/bulk-group-server.cjs → 한 줄 JSON { port, jobs: { shopee, lazada, tiktok }, group, token }. 묶음은 shopee + lazada (tiktok 은 나중에 더하기용). FIXTURE_NOGROUP=1 이면 묶지 않는다
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const express = require('express'), JSZip = require('jszip');
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$|SMTP_)/.test(k)) delete process.env[k];
Object.assign(process.env, { APPROVAL_GATE: '0', REVIEW_PREWARM: '0', REVIEW_UPGRADE_CONC: '0' });
const CC = process.env.FIXTURE_COUNTRY || 'th';
const ROOT = path.join(__dirname, '..', '..');
const crawler = require('../../crawler-routes'), jobs = require('../../bulk-jobs'), share = require('../../bulk-share');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-group-ui-'));
crawler.OUT_DIR = OUT;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex'), sheet = 'xl/worksheets/sheet1.xml';
// 모델 → 제품군 · 마켓플레이스마다: s 같은 내용 · d 다른 그림 · c 잘림 · b 막힘(이미지 없음) · 없으면 그 엑셀에 없는 제품
const P = [
  ['OLED65C4PSA', 'tvs/oled-tvs', { shopee: 's', lazada: 's', tiktok: 's' }],
  ['75QNED86TSA', 'tvs/qned', { shopee: 's', lazada: 'd' }],
  ['FV1412S2B', 'washers/front-load', { shopee: 'c', lazada: 's' }],
  ['GN-B392PLGB', 'refrigerators/top-freezer', { shopee: 'b', lazada: 's' }],
  ['S90TY', 'speakers/soundbars', { shopee: 's' }],
  ['27GR95QE', 'monitors/gaming', { lazada: 's', tiktok: 's' }],
  ['MS2336GIB', 'microwaves/solo', { shopee: 's', lazada: 's' }],
];
async function seed(ch) {
  const rows = P.filter(([, , c]) => c[ch]), id = crypto.randomBytes(8).toString('hex'), zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Test" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file(sheet, '<worksheet><sheetData>' + rows.map(([m], i) => `<row r="${i + 2}"><c r="A${i + 2}" t="inlineStr"><is><t>${m} old</t></is></c></row>`).join('') + '</sheetData></worksheet>');
  await jobs.saveUpload(id, await zip.generateAsync({ type: 'nodebuffer' }), {});
  const j = { id, upload: id, status: 'ready', channel: ch, country: CC, sheet, descCol: 1, check: { skipModels: 1 }, items: [], outName: `${ch}-december-clia-${ch}.xlsx`, at: Date.now(), base: 'http://127.0.0.1' }, texts = new Map();
  rows.forEach(([m, cat, c], i) => {
    const row = i + 2, k = c[ch], n = k === 'd' ? 5 : 4, url = `https://www.lg.com/${CC}/${cat}/${m.toLowerCase()}/`, slug = crawler.slugify(url), words = `${m} words for the listing\nSecond line of the summary`;
    const imgs = Array.from({ length: n }, (_, x) => `/fixture/pdp.svg?m=${encodeURIComponent(m)}&i=${x + 1}&n=${n}&h=${(P.findIndex(([y]) => y === m) * 47) % 360}`);
    const tx = ch === 'shopee' ? `${words}\n${imgs.map((u) => 'https://x.test' + u).join('\n')}` : `<p>${words.replace(/\n/g, '</p><p>')}</p>\n${imgs.map((u) => `<img src="https://x.test${u}">`).join('')}`;
    texts.set(row, tx);
    j.items.push({ row, slug, model: m, url, status: 'ok', unified: true, hash: sha(m + n).slice(0, 20), contentDigest: sha(tx), imgs, images: k === 'c' ? 3 : n, allImages: n,
      ai: k === 'c' ? [{ k: 'n12', ok: true, cut: true, used: 3, all: n }] : k === 'b' ? [{ k: 'txt', ok: false, blocked: true, n: 2 }] : [] });
    fs.mkdirSync(path.join(OUT, slug), { recursive: true }); fs.writeFileSync(path.join(OUT, slug, 'mirror.json'), '{"sections": []}');
  });
  fs.writeFileSync(path.join(jobs.DIR, id, `texts-${id}.json`), JSON.stringify(Object.fromEntries(texts)));
  await jobs._writeResult(j, texts);
  fs.mkdirSync(path.join(jobs.DIR, 'jobs'), { recursive: true }); fs.writeFileSync(path.join(jobs.DIR, 'jobs', `${id}.json`), JSON.stringify(j));
  return id;
}
async function main() {
  const ids = {}; for (const ch of ['shopee', 'lazada', 'tiktok']) ids[ch] = await seed(ch);
  const app = express(); app.use(express.json());
  app.get('/fixture/pdp.svg', (req, res) => { const { m, i, n, h } = req.query;
    res.type('image/svg+xml').send(`<svg xmlns="http://www.w3.org/2000/svg" width="860" height="1100"><rect width="860" height="1100" fill="hsl(${+h || 0},30%,${i === '1' ? 30 : 92}%)"/><text x="60" y="180" font-family="Arial" font-size="64" font-weight="700" fill="${i === '1' ? '#fff' : '#262626'}">${String(m).replace(/[<&]/g, '')}</text><text x="60" y="250" font-family="Arial" font-size="36" fill="#888">${+i} / ${+n}</text></svg>`); });
  // Fix (서버 자기 호출): 합성 PDP 생성 · 슬라이스 — 크롤 · lg.com 없음
  app.post('/api/ebay-generate', (req, res) => res.json({ success: true, html: '<div class="lg-container"><section><h2>Fix me</h2><p>Synthetic product copy.</p></section></div>' }));
  app.post('/api/v1/slice-html', (req, res) => { const urls = [1, 2, 3].map((i) => `/fixture/pdp.svg?m=FIXED&i=${i}&n=3&h=200`); res.json({ html: urls.join('\n'), hash: sha(String(req.body.html)).slice(0, 20), count: 3, urls, images_loaded: '0/0', sections: Object.fromEntries([...String(req.body.html).matchAll(/data-pdp-section="(clia:[^"]+)"/g)].map((m) => [m[1], [{ slice: 2, x: 0, y: 0.1, w: 1, h: 0.4 }]])), specTables: [] }); });
  app.use(require('../../bulk-routes').router);
  require('../../image-cache').settle = async () => {}; app.use(require('../../bulk-missing').router);   // LG.com 에서 찾은 누락 (2026-12-24): lg.com 그림은 받지 않는다
  app.use(share.router); app.use(require('../../review-log').router); app.use(require('../../review').router);
  app.use(express.static(ROOT));
  const server = app.listen(+process.env.PORT || 0, '127.0.0.1', async () => {
    process.env.BULK_API_BASE = `http://127.0.0.1:${server.address().port}`;
    const base = process.env.BULK_API_BASE, post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
    if (process.env.FIXTURE_NOGROUP === '1') return process.stdout.write(JSON.stringify({ port: server.address().port, jobs: ids }) + '\n');
    const g = await post('/api/v1/bulk/groups', { country: CC, jobs: { shopee: ids.shopee, lazada: ids.lazada } });
    const s = await post(`/api/v1/bulk/jobs/${g.id}/share`, {});
    process.stdout.write(JSON.stringify({ port: server.address().port, jobs: ids, group: g.id, token: String(s.url || '').split('/').pop() }) + '\n');
  });
  const bye = () => { try { for (const id of Object.values(ids)) { fs.rmSync(path.join(jobs.DIR, id), { recursive: true, force: true }); fs.rmSync(path.join(jobs.DIR, 'jobs', `${id}.json`), { force: true }); }
    for (const f of fs.readdirSync(path.join(jobs.DIR, 'groups'))) { const p = path.join(jobs.DIR, 'groups', f); if (Object.values(ids).some((x) => fs.readFileSync(p, 'utf8').includes(x))) fs.rmSync(p, { force: true }); }
    fs.rmSync(OUT, { recursive: true, force: true }); } catch (_) {} process.exit(0); };
  process.on('SIGTERM', bye); process.on('SIGINT', bye);
}
main().catch((e) => { console.error(e); process.exit(1); });
