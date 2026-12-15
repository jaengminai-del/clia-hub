// lg-proxy-check.cjs — 배너 디자이너용 lg.com 프록시(lg-proxy.js) 확인 · 응답 시간 비교 (2026-12-15)
//   CLIA 서버(staging · 운영)에 LG_PROXY_TOKEN 을 넣은 뒤, 아무 PC 에서:
//     LG_PROXY_TOKEN=<값> node bench/lg/lg-proxy-check.cjs https://<clia 주소> [반복 수=3]
//   주소마다 「직접 lg.com」(이 PC 에서) 과 「프록시 경유」 를 번갈아 받아 상태 · 형식 · 크기 · 시간(중앙값)을 표로.
//   직접 요청은 이 PC 의 IP 라 lg.com 이 막을 수 있다(403) — 그게 프록시를 쓰는 이유. 거절 예시 주소는 프록시만 부른다.
const [BASE, N] = process.argv.slice(2);
const TOKEN = process.env.LG_PROXY_TOKEN;
if (!BASE || !TOKEN) { console.error('usage: LG_PROXY_TOKEN=… node lg-proxy-check.cjs https://<clia> [repeat]'); process.exit(1); }
const REPEAT = Math.max(1, +N || 3);
const URLS = (process.env.URLS || [
  'https://www.lg.com/uk/tvs-soundbars/oled-evo/oled83b65la/',
  'https://www.lg.com/content/dam/channel/wcms/uk/membership/CM0001-GNB-Mobile-2x_new.jpg',
  'https://www.lg.com/th/air-conditioner-inverter/air-conditioner-with-air-purifier/iaq13g1/',
  'https://www.lg.com/content/dam/channel/wcms/th/image-update/air-conditioner/2025/body-content-image/Webstite_banner_1600x768.jpg',
].join(',')).split(',');
const REFUSED = ['https://example.com/', 'https://www.lg.com.evil.com/uk/', 'http://www.lg.com/uk/', 'https://www.lg.com:8443/uk/', 'http://127.0.0.1/api/v1/lg-slot'];

const med = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
async function once(direct, url) {
  const t0 = Date.now();
  try {
    const r = direct
      ? await fetch(url, { signal: AbortSignal.timeout(60000) })
      : await fetch(`${BASE.replace(/\/$/, '')}/api/v1/lg-proxy`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-LG-Proxy-Token': TOKEN }, body: JSON.stringify({ url }), signal: AbortSignal.timeout(60000) });
    const buf = Buffer.from(await r.arrayBuffer());
    return { ms: Date.now() - t0, status: r.status, type: (r.headers.get('content-type') || '').split(';')[0], bytes: buf.length,
      err: r.headers.get('x-lg-proxy-error') || '', blocked: r.headers.get('x-lg-blocked') || '', serverMs: r.headers.get('x-proxy-ms') || '', via: r.headers.get('x-lg-via') || '' };
  } catch (e) { return { ms: Date.now() - t0, status: 0, err: String(e.message || e).slice(0, 60) }; }
}
(async () => {
  console.log('| 주소 | 경로 | 상태 | 형식 | 크기 | 시간 중앙값 (ms) | 서버 안 (X-Proxy-Ms) |\n|---|---|---|---|---|---|---|');
  for (const url of URLS) {
    for (const direct of [true, false]) {
      const rs = [];
      for (let i = 0; i < REPEAT; i++) rs.push(await once(direct, url));
      const last = rs[rs.length - 1];
      console.log(`| ${url.replace('https://www.lg.com', '')} | ${direct ? '직접' : '프록시'} | ${last.status}${last.blocked ? ' (막힘)' : ''}${last.err ? ` ${last.err}` : ''} | ${last.type || ''} | ${last.bytes ?? ''} | ${med(rs.map((r) => r.ms))} | ${direct ? '' : med(rs.map((r) => +r.serverMs || 0))} |`);
    }
  }
  console.log('\n| 거절 예시 | 상태 | X-LG-Proxy-Error |\n|---|---|---|');
  for (const url of REFUSED) { const r = await once(false, url); console.log(`| ${url} | ${r.status} | ${r.err} |`); }
})();
