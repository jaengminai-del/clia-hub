// bench_ab.cjs — A (지금 운영: 페이지 = verifyNode 요청 그대로, 이미지 = main 의 image-cache fetchOnce 그대로) · B (Chrome 머리 전부 + 실제 Chrome 쿠키, Node fetch)
//   node bench_ab.cjs <A|B> <page|image> <in.txt> <out.jsonl> [conc] [jar.json]
const fs = require('fs'), zlib = require('zlib'), crypto = require('crypto');
const [M, KIND, INP, OUT, C, JAR] = process.argv.slice(2);
const CONC = +C || (M === 'A' ? 8 : 4);
const REPO = process.env.REPO || '/app';
const urls = fs.readFileSync(INP, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
const out = fs.createWriteStream(OUT);
const T0 = Date.now();
const blockedText = (s, t) => s === 403 || s === 429 || (s === 200 && /<title>Access Denied<\/title>|Pardon Our Interruption|sec-if-cpt/.test((t || '').slice(0, 6000)));
let jar = null;
if (M === 'B') jar = JSON.parse(fs.readFileSync(JAR, 'utf8'));
const headersFor = M === 'B' ? require(`${REPO}/lg-fetch`).headersFor : null;
function bHeaders(kind) {
  const h = headersFor(kind === 'image' ? 'image' : 'html');
  if (jar) {
    h['User-Agent'] = jar.ua; Object.assign(h, jar.ch || {});
    h.Cookie = jar.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  }
  delete h.Connection;
  return h;
}
async function readHead(res) {
  const reader = res.body?.getReader(); if (!reader) return '';
  const dec = new TextDecoder(); let text = '', n = 0;
  try { while (n < 384 * 1024) { const { value, done } = await reader.read(); if (done) break; n += value.length; text += dec.decode(value, { stream: true }); if (/<\/head\s*>/i.test(text)) break; } }
  finally { await reader.cancel().catch(() => {}); }
  return text;
}
const https = require('https');
const UA_MAIN = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
function fetchOnceMain(u, hops = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(u.href, { headers: { 'User-Agent': UA_MAIN, Referer: 'https://www.lg.com/', Accept: 'image/avif,image/webp,image/png,image/*,*/*;q=0.8' } }, (res) => {
      const status = res.statusCode;
      if (status >= 300 && status < 400 && res.headers.location && hops < 3) { res.resume(); return fetchOnceMain(new URL(res.headers.location, u), hops + 1).then(resolve, reject); }
      const parts = []; res.on('data', (d) => parts.push(d));
      res.on('end', () => { const buf = Buffer.concat(parts); if (status === 200 && buf.length > 12) return resolve(buf); reject(Object.assign(new Error(`lg.com ${status}`), { status })); });
      res.on('error', reject);
    });
    req.setTimeout(12000, () => req.destroy(Object.assign(new Error('timeout'), { status: 0 })));
    req.on('error', reject);
  });
}
function sniff(b) {
  if (!b || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (b[0] === 0x89 && b[1] === 0x50) return 'png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (b.subarray(4, 8).toString('latin1') === 'ftyp') return 'avif';
  if (b.subarray(0, 4).toString('latin1') === 'GIF8') return 'gif';
  return null;
}
async function one(u) {
  const t = Date.now(); const r = { m: M, kind: KIND, url: u };
  try {
    if (KIND === 'page') {
      const res = M === 'A'
        ? await fetch(u, { redirect: 'manual', headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(6500) })
        : await fetch(u, { redirect: 'follow', headers: bHeaders('html'), signal: AbortSignal.timeout(30000) });
      Object.assign(r, { status: res.status, final: res.url || u, location: res.headers.get('location') || '', ctype: res.headers.get('content-type') || '', robots: res.headers.get('x-robots-tag') || '' });
      const head = res.status === 200 ? await readHead(res) : (await res.text().catch(() => '')).slice(0, 6000);
      r.blocked = blockedText(res.status, head);
      const end = head.search(/<\/head\s*>/i);
      r.has_head_end = end >= 0;
      r.head_z = zlib.deflateSync(Buffer.from(end >= 0 ? head.slice(0, end + 7) : head)).toString('base64');
    } else {
      let buf;
      if (M === 'A') {   // 운영(main) image-cache.js 의 fetchOnce 그대로 (https.get · Mac UA · Referer · 12초)
        try { buf = await fetchOnceMain(new URL(u)); r.status = 200; } catch (e) { r.status = e.status || 0; r.err = e.message.slice(0, 200); }
      } else {
        const res = await fetch(u, { redirect: 'follow', headers: bHeaders('image'), signal: AbortSignal.timeout(30000) });
        r.status = res.status; r.final = res.url; r.ctype = res.headers.get('content-type') || '';
        buf = Buffer.from(await res.arrayBuffer());
      }
      if (buf && r.status === 200) { r.sha = crypto.createHash('sha256').update(buf).digest('hex'); r.size = buf.length; r.sniff = sniff(buf); }
      r.blocked = r.status === 403 || r.status === 429;
    }
  } catch (e) { r.status = r.status || 0; r.err = String(e.message || e).slice(0, 200); }
  r.ms = Date.now() - t; r.t = (Date.now() - T0) / 1000;
  out.write(JSON.stringify(r) + '\n');
}
(async () => {
  const t = Date.now(), cpu0 = process.cpuUsage();
  let i = 0;
  await Promise.all(Array.from({ length: CONC }, async () => { while (i < urls.length) await one(urls[i++]); }));
  const cpu = process.cpuUsage(cpu0);
  console.error(JSON.stringify({ m: M, kind: KIND, n: urls.length, wall_s: (Date.now() - t) / 1000, cpu_s: +((cpu.user + cpu.system) / 1e6).toFixed(1), maxrss_mb: +(process.resourceUsage().maxRSS / 1024).toFixed(1) }));
  out.end();
})();
