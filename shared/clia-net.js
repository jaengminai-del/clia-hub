/* clia-net.js — 서버를 새로 배포하는 동안에도 캡처 · 파일 첨부가 멈추거나 오류가 나지 않게 (2026-12-19 장혁님
 *   「서버 머지와 상관없이 캡쳐 혹은 파일 첨부 멈추거나 오류 나지 않도록 해」)
 *
 * main 에 머지하면 Railway 가 새 서버를 켜고 옛 서버를 끈다. 그 사이 몇 초에서 몇십 초 동안 CLIA 주소로 가는 요청이
 *   ① 연결이 끊기거나(fetch 가 TypeError) ② Railway 가 낸 502 · 503 · 504 페이지(JSON 아님)를 받거나
 *   ③ 새 서버가 아직 제품 목록을 받는 중이라 503 warming_up 을 받는다.
 * 예전 화면은 이것을 바로 「실패」로 보여 주고 멈췄다. 이 파일은 같은 주소(이 사이트)로 가는 fetch 를 감싸
 *   그런 경우에만 최대 2분 동안 잠깐씩 쉬며 같은 요청을 다시 보낸다. 앱이 낸 답(400 · 404 · JSON 오류 등)은 그대로 돌려준다.
 *
 * 다시 보내도 되는 몸통만(없음 · 글 · 파일 · FormData · URLSearchParams · ArrayBuffer) — 스트림은 다시 못 읽으니 그대로 보낸다.
 * 취소(AbortController)한 요청은 다시 보내지 않는다. 다시 보낼 시간을 줄이려면 fetch(url, { cliaGrace: ms }) — 0 이면 예전 그대로(한 번)
 *   (clia-gate.js 의 로그인 확인: 실패하면 바로 로그인 카드 — 빈 화면으로 기다리지 않게)
 * 화면이 직접 쓸 것: CliaNet.isRestart(response) · CliaNet.GRACE_MS · CliaNet.sleep (XMLHttpRequest 로 올리는 곳 — archive 업로드)
 */
(function () {
  if (window.CliaNet) return;
  var raw = window.fetch && window.fetch.bind(window);
  if (!raw) return;
  var GRACE_MS = 120 * 1000;
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var sameSite = function (u) { try { return new URL(u, location.href).origin === location.origin; } catch (_) { return false; } };
  var replayable = function (b) {
    return b == null || typeof b === 'string' || (typeof Blob !== 'undefined' && b instanceof Blob) || (typeof FormData !== 'undefined' && b instanceof FormData)
      || (typeof URLSearchParams !== 'undefined' && b instanceof URLSearchParams) || b instanceof ArrayBuffer || ArrayBuffer.isView(b);
  };
  // 앱이 아니라 배포 중인 플랫폼이 낸 답인지 (또는 앱이 「아직 준비 중」 이라고 한 답)
  function isRestart(status, type, code) {
    if (status !== 502 && status !== 503 && status !== 504) return false;
    if (!/json/i.test(type || '')) return true;
    return code === 'warming_up';
  }
  async function restartResponse(r) {
    if (r.status !== 502 && r.status !== 503 && r.status !== 504) return false;
    var type = r.headers.get('content-type') || '';
    if (!/json/i.test(type)) return true;
    try { var j = await r.clone().json(); return isRestart(r.status, type, j && j.code); } catch (_) { return false; }
  }
  window.fetch = async function (input, init) {
    var url = typeof input === 'string' ? input : input instanceof URL ? input.href : '';
    var body = init && init.body, signal = init && init.signal;
    // Request 객체 · 다른 사이트 · 다시 못 읽는 몸통은 예전 그대로
    if (!url || !sameSite(url) || !replayable(body)) return raw(input, init);
    var grace = init && typeof init.cliaGrace === 'number' ? init.cliaGrace : GRACE_MS;
    var t0 = Date.now(), wait = 1000, tries = 0;
    for (;;) {
      var r = null, err = null;
      try { r = await raw(input, init); } catch (e) { if (e && e.name === 'AbortError') throw e; err = e; }
      if (r && !(await restartResponse(r))) {
        if (tries) console.info('[clia-net] 서버 재시작 뒤 다시 연결됨', url.replace(/\?.*$/, ''), tries + '번 다시 보냄');
        return r;
      }
      if (Date.now() - t0 >= grace || (signal && signal.aborted)) { if (r) return r; throw err; }
      if (!tries) console.info('[clia-net] 서버가 잠깐 응답하지 않음 (배포 중일 수 있음) — 다시 시도', url.replace(/\?.*$/, ''));
      tries++;
      await sleep(wait);
      wait = Math.min(wait * 2, 8000);
    }
  };
  window.CliaNet = { GRACE_MS: GRACE_MS, isRestart: isRestart, sleep: sleep, raw: raw };
})();
