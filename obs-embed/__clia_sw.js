// CLIA 안의 Retail OBS (/obs/…) 용 서비스 워커 — 범위 /obs/ (obs-proxy.js)
// OBS 화면이 앞에 / 를 붙여 부르는 같은 주소 요청(/assets/… /api/… /fonts/…)을 /obs/… 로 돌린다. 다른 주소(분석 · lg.com 등)는 그대로.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== self.location.origin || u.pathname === '/obs' || u.pathname.startsWith('/obs/')) return;
  e.respondWith((async () => {
    const q = e.request, m = q.method;
    const body = m === 'GET' || m === 'HEAD' ? undefined : await q.arrayBuffer();
    const r = await fetch('/obs' + u.pathname + u.search, { method: m, headers: q.headers, body, credentials: 'same-origin', cache: q.cache === 'only-if-cached' ? 'default' : q.cache, redirect: 'follow' });
    // 새 Response 로 감싼다 — 그대로 돌려주면 응답 주소가 /obs/… 가 되어 JS 모듈이 두 번 실린다 (React 두 벌 → 화면이 안 뜸)
    return new Response(r.body, { status: r.status, statusText: r.statusText, headers: r.headers });
  })());
});
