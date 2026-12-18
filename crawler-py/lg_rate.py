"""lg_rate.py — 파이썬이 lg.com 에 보내는 요청도 서버 하나의 속도 상한 안에서 (2026-12-14, lg-rate.js 와 짝)

서버가 띄운 파이썬(CLIA_LG_SLOT 이 있다): 요청마다 서버의 /api/v1/lg-slot 에서 자리를 받고, 끝나면 돌려준다 — 숫자는 서버 한 곳이 센다.
따로 돌 때(로컬): 이 프로세스 안에서 같은 규칙(초당 LG_RATE · 시작 사이 1000/LG_RATE ms · 429/503 이면 쉬기).

  slot(url)          with lg_rate.slot(url) as s: ...; s.status = 200   (lg.com 이 아니면 아무것도 안 한다)
  async_slot(url)    async with 버전
  is_lg(url)         lg.com · *.lg.com (+ LG_RATE_HOSTS)
  LOW                ContextVar — 참이면 이 맥락의 요청은 서버의 낮은 우선순위 줄로 (2026-12-15, 디자이너 앱 카탈로그 · lg_worker.py)
  UA                 화이트리스트에 등록된 User-Agent
  install()          requests · curl_cffi 의 lg.com 요청이 저절로 줄을 서고 UA 를 바꾼다
  guard_context(ctx) / guard_context_sync(ctx)   Playwright · Patchright 브라우저의 lg.com 요청(페이지 · 이미지 · CSS · JS 전부)
"""
from __future__ import annotations

import asyncio
import contextvars
import json
import os
import re
import threading
import time
import urllib.request
from contextlib import asynccontextmanager, contextmanager
from urllib.parse import urlparse

UA = "Mozilla/5.0 (compatible; CLIA-Bot/1.0; +https://clia.lge-d2c.com)"
# 낮은 우선순위 (서버 lg-rate.js 의 low 줄 — 보통 줄이 비었을 때만). asyncio.to_thread 도 맥락을 그대로 넘긴다
LOW: contextvars.ContextVar[bool] = contextvars.ContextVar("clia_lg_low", default=False)
# 높은 우선순위 (서버 lg-rate.js 의 high 줄 — 보통 줄보다 먼저). 사람이 화면에서 기다리는 벌크 Check 페이지 확인 (2026-12-18, lg_worker.py)
HIGH: contextvars.ContextVar[bool] = contextvars.ContextVar("clia_lg_high", default=False)
# 부른 쪽(서버 lg-proxy.js)이 이미 서버 줄에서 자리를 받아 둠 — 이 맥락의 첫 lg.com 요청 한 번만 줄을 서지 않는다 (그 뒤 다시 하기는 줄을 선다).
#   값은 [True] 같은 한 칸 목록: 첫 take() 가 False 로 바꾼다 (2026-12-15)
HELD: contextvars.ContextVar = contextvars.ContextVar("clia_lg_held", default=None)
WIN = 1.1   # 1초 창 + 여유 100ms (lg-rate.js 와 같다)


def bot_ua() -> bool:
    """LG_UA=chrome 이면 UA 를 바꾸지 않는다(되돌리기 스위치 — 속도 상한은 그대로)"""
    return (os.environ.get("LG_UA") or "bot").strip().lower() not in ("chrome", "browser", "keep")


def _rate() -> int:
    try:
        return max(1, min(10, int(os.environ.get("LG_RATE") or 8)))
    except ValueError:
        return 8


def _extra():
    return [h.strip().lower() for h in (os.environ.get("LG_RATE_HOSTS") or "").split(",") if h.strip()]


def is_lg(url: str) -> bool:
    try:
        h = (urlparse(str(url)).hostname or "").lower()
    except Exception:
        return False
    if h in ("lg.com", "lge.com") or h.endswith(".lg.com") or h.endswith(".lge.com"):
        return True
    return any(h == x or h.endswith("." + x) for x in _extra())


LG_URL_RE = re.compile(r"^https?://([^/]*\.)?lge?\.com(?::\d+)?/", re.I)


# ── 따로 돌 때: 이 프로세스 안의 줄 ──
_lock = threading.Lock()
_starts: list[float] = []
_rest_until = 0.0
_strikes = 0


def _local_wait():
    while True:
        with _lock:
            t = time.monotonic()
            while _starts and t - _starts[0] >= WIN:
                _starts.pop(0)
            rate = _rate()
            wait = 0.0
            if t < _rest_until:
                wait = _rest_until - t
            elif len(_starts) >= rate:
                wait = WIN - (t - _starts[0]) + 0.001
            elif _starts and t - _starts[-1] < WIN / rate:
                wait = WIN / rate - (t - _starts[-1])
            else:
                _starts.append(t)
                return
        time.sleep(wait)


def _local_note(status, retry_after=None):
    global _rest_until, _strikes
    s = int(status or 0)
    with _lock:
        if s in (429, 503, 403):
            _strikes = min(_strikes + 1, 5)
            ms = [5, 10, 20, 40, 60][_strikes - 1]
            try:
                if retry_after is not None and str(retry_after).strip().isdigit():
                    ms = min(120, max(1, int(str(retry_after).strip())))
            except Exception:
                pass
            _rest_until = max(_rest_until, time.monotonic() + ms)
        elif 200 <= s < 400:
            _strikes = 0


def _headers():
    v = os.environ.get("CLIA_INTERNAL")
    h = {"Content-Type": "application/json"}
    if v:
        h["x-clia-internal"] = v
    return h


def _post(url: str, body: dict, timeout: float):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=_headers(), method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as r:   # 127.0.0.1 — lg.com 이 아니다
        return json.loads(r.read() or b"{}")


def take() -> str | None:
    """자리 하나 (기다린다) → 돌려줄 id. 서버가 없으면 이 프로세스의 줄"""
    h = HELD.get()
    if h and h[0]:
        h[0] = False
        return None
    base = os.environ.get("CLIA_LG_SLOT")
    if base:
        for _ in range(3):
            try:
                return str(_post(base, {"low": True} if LOW.get() else {"high": True} if HIGH.get() else {}, 300).get("id") or "")
            except Exception:
                time.sleep(1)
        # 서버의 줄에 닿지 못하면(서버가 막 다시 뜬 때 등) 이 프로세스의 줄로 — 보내지 않고 기다리기만 하지는 않게
    _local_wait()
    return None


def give(sid: str | None, status=None, retry_after=None):
    base = os.environ.get("CLIA_LG_SLOT")
    if sid and base:
        try:
            _post(base + "/done", {"id": sid, "status": status, "retryAfter": retry_after}, 10)
        except Exception:
            pass
        return
    if status is not None:
        _local_note(status, retry_after)


class _Slot:
    status = None
    retry_after = None

    def __call__(self, status=None, retry_after=None):   # with slot(u) as done: ... done(code)
        self.status, self.retry_after = status, retry_after


@contextmanager
def slot(url: str = "https://www.lg.com/"):
    if not is_lg(url):
        yield _Slot()
        return
    sid = take()
    s = _Slot()
    try:
        yield s
    finally:
        give(sid, s.status, s.retry_after)


@asynccontextmanager
async def async_slot(url: str = "https://www.lg.com/"):
    if not is_lg(url):
        yield _Slot()
        return
    sid = await asyncio.to_thread(take)
    s = _Slot()
    try:
        yield s
    finally:
        await asyncio.to_thread(give, sid, s.status, s.retry_after)


# ── requests · curl_cffi: lg.com 요청이면 줄을 서고 UA 를 바꾼다 ──
_installed = False


def _fix_headers(kw):
    if not bot_ua():
        return
    h = dict(kw.get("headers") or {})
    for k in [k for k in h if k.lower() in ("user-agent", "sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform")]:
        del h[k]
    h["User-Agent"] = UA
    kw["headers"] = h


def install():
    global _installed
    if _installed:
        return
    _installed = True
    try:
        import requests

        orig = requests.Session.request

        def request(self, method, url, *a, **kw):
            if not is_lg(url):
                return orig(self, method, url, *a, **kw)
            _fix_headers(kw)
            with slot(url) as s:
                r = orig(self, method, url, *a, **kw)
                s.status, s.retry_after = r.status_code, r.headers.get("retry-after")
                return r

        requests.Session.request = request
    except Exception:
        pass
    try:
        from curl_cffi import requests as cr

        o1 = cr.Session.request

        def crequest(self, method, url, *a, **kw):
            if not is_lg(url):
                return o1(self, method, url, *a, **kw)
            _fix_headers(kw)
            with slot(url) as s:
                r = o1(self, method, url, *a, **kw)
                s.status, s.retry_after = r.status_code, r.headers.get("retry-after")
                return r

        cr.Session.request = crequest
        o2 = cr.AsyncSession.request

        async def arequest(self, method, url, *a, **kw):
            if not is_lg(url):
                return await o2(self, method, url, *a, **kw)
            _fix_headers(kw)
            async with async_slot(url) as s:
                r = await o2(self, method, url, *a, **kw)
                s.status, s.retry_after = r.status_code, r.headers.get("retry-after")
                return r

        cr.AsyncSession.request = arequest
    except Exception:
        pass


# ── 브라우저 (Playwright · Patchright): 맥락(context)의 lg.com 요청 전부 ──
#   맨 먼저 건다(가장 낮은 우선순위). 다른 route 처리기는 lg.com 요청을 보낼 때 continue_ 대신 fallback() 으로 넘긴다 →
#   여기서 자리를 받고 UA 를 바꿔 보낸다. 다른 처리기가 abort · fulfill(캐시) 한 요청은 lg.com 에 가지 않으니 세지 않는다.
def _hdrs(req):
    if not bot_ua():
        return dict(req.headers)
    h = {k: v for k, v in req.headers.items() if k.lower() not in ("user-agent", "sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform")}
    h["user-agent"] = UA
    return h


async def guard_context(ctx):
    async def handle(route, request):
        async with async_slot(request.url):
            try:
                await route.continue_(headers=_hdrs(request))
            except Exception:
                pass
    await ctx.route(LG_URL_RE, handle)


def guard_context_sync(ctx):
    def handle(route, request):
        with slot(request.url):
            try:
                route.continue_(headers=_hdrs(request))
            except Exception:
                pass
    ctx.route(LG_URL_RE, handle)
