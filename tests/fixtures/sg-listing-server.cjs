// Hub + Singapore product info text (sg-listing.js) on made-up crawled products — no bucket, no lg.com, everything in a temp folder. Prints { port, dir }
//   SGL_CRAWL=<folder with <slug>/mirror.json, source.json …> uses that folder instead (a private check with real crawls)
const fs = require('fs'), os = require('os'), path = require('path'), express = require('express');
for (const k of Object.keys(process.env)) if (/^(R2_|S3_|AWS_|CLIA_BUCKET$|BUCKET$|ENDPOINT$|REGION$|ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|STORAGE_DRIVER$)/.test(k)) delete process.env[k];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clia-sgl-')), ROOT = path.join(__dirname, '..', '..'), X = require('./sg-draft-data.cjs');
process.env.LISTING_TEXTS_DIR = path.join(tmp, 'texts');
const cr = require('../../crawler-routes'), OUT = process.env.SGL_CRAWL || path.join(tmp, 'out');
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
cr.OUT_DIR = OUT;
cr.productSummary = (slug) => { const s = read(path.join(OUT, slug, 'source.json')), m = read(path.join(OUT, slug, 'mirror.json')); return s && m ? { slug, url: s.url, country: cr.countryOf(s.url), title: m.product_title || slug, thumb: '', crawled_at: 1765000000, sections: 1, gallery: 0 } : null; };
if (!process.env.SGL_CRAWL) for (const [u, title, sections, html] of [
  ['https://www.lg.com/sg/refrigerators/top-freezer/gt-aa100py/', 'Fridge A', X.FRIDGE, X.FRIDGE_HTML], ['https://www.lg.com/sg/refrigerators/top-freezer/gt-bb200py/', 'Fridge B', X.FRIDGE, X.FRIDGE_HTML],
  ['https://www.lg.com/sg/washing-machines/front-load/fv-cc300w/', 'Washer C', [], ''], ['https://www.lg.com/th/refrigerators/top-freezer/gt-dd400py/', 'Fridge TH', X.FRIDGE, X.FRIDGE_HTML]]) {
  const d = path.join(OUT, cr.slugify(u)); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'source.json'), JSON.stringify({ url: u })); fs.writeFileSync(path.join(d, 'mirror.json'), JSON.stringify({ product_title: title, url: u, sections, _gallery: [] })); fs.writeFileSync(path.join(d, 'pc.html'), html);
}
const app = express(); app.use(express.json({ limit: '5mb' }));
app.use(require('../../sg-listing').router); app.use(require('../../listing-routes').router);
app.get('/api/v1/auth/me', (q, r) => r.json({ mode: 'off', enabled: false, user: null }));
const all = () => fs.readdirSync(OUT).map((s) => cr.productSummary(s)).filter(Boolean);
app.get('/api/v1/products', (q, r) => r.json({ products: all(), gone: [] }));
app.get('/api/v1/products-trash', (q, r) => r.json({ items: [] }));
app.get('/api/v1/products/:slug', (q, r) => { const m = read(path.join(OUT, path.basename(q.params.slug), 'mirror.json')); return m ? r.json({ mirror: m, geo: {} }) : r.status(404).json({}); });
app.use('/api', (q, r) => r.status(404).json({ error: 'not in this test' }));
app.use(express.static(ROOT));
const s = app.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ port: s.address().port, dir: tmp })));
