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
import sys
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager, contextmanager
from urllib.parse import urlparse

UA = "Mozilla/5.0 (compatible; CLIA-Bot/1.0; +https://clia.lge-d2c.com)"
# 낮은 우선순위 (서버 lg-rate.js 의 low 줄 — 보통 줄이 비었을 때만). asyncio.to_thread 도 맥락을 그대로 넘긴다
# CLIA_LG_LOW=1: 프로세스 전체가 낮은 줄 (미리 크롤 — precrawl.js, 2026-12-19). 기본값이라 스레드 · 작업 어디서 와도 같다
LOW: contextvars.ContextVar[bool] = contextvars.ContextVar("clia_lg_low", default=os.environ.get("CLIA_LG_LOW") == "1")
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


# 서버의 줄에 닿지 못했을 때의 이 프로세스 상한 (2026-12-19). 예전엔 LG_RATE(8) 그대로라 파이썬 프로세스 여럿(크롤 · 그림 일 · 캡처 일꾼 ·
#   lg_worker)이 한꺼번에 줄을 잃으면 합쳐서 초당 10(lg.com 화이트리스트 상한)을 넘을 수 있었다 → 1. LG_RATE_FALLBACK 으로 바꾼다
_fallback_said = [False]


def _fallback_rate() -> int:
    try:
        return max(1, min(_rate(), int(os.environ.get("LG_RATE_FALLBACK") or 1)))
    except ValueError:
        return 1


def _fallback_wait():
    if not _fallback_said[0]:
        _fallback_said[0] = True
        print(f"[lg-rate] 서버 줄에 닿지 못함 — 이 프로세스는 초당 {_fallback_rate()}개로 (pid {os.getpid()})", file=sys.stderr, flush=True)
    _local_wait(_fallback_rate())


def _local_wait(rate: int | None = None):
    while True:
        with _lock:
            t = time.monotonic()
            while _starts and t - _starts[0] >= WIN:
                _starts.pop(0)
            rate = rate or _rate()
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


def take(high: bool | None = None) -> str | None:
    """자리 하나 (기다린다) → 돌려줄 id. 서버가 없으면 이 프로세스의 줄.
    high: 맥락(HIGH) 대신 직접 준 우선순위 — Playwright route 처리기는 부른 쪽의 맥락을 받지 못한다 (2026-12-18)"""
    h = HELD.get()
    if h and h[0]:
        h[0] = False
        return None
    base = os.environ.get("CLIA_LG_SLOT")
    if base:
        for _ in range(3):
            try:
                return str(_post(base, _slot_body(high), 300).get("id") or "")
            except Exception:
                time.sleep(1)
        # 서버의 줄에 닿지 못하면(서버가 막 다시 뜬 때 등) 이 프로세스의 줄로 — 보내지 않고 기다리기만 하지는 않게 (초당 1개, 위)
        _fallback_wait()
        return None
    _local_wait()
    return None


def give(sid: str | None, status=None, retry_after=None, url: str | None = None):
    base = os.environ.get("CLIA_LG_SLOT")
    if sid and base:
        try:
            _post(base + "/done", {"id": sid, "status": status, "retryAfter": retry_after, **({"url": url[:300]} if url and status in (403, 429) else {})}, 10)   # 주소는 막혔을 때만 (서버 로그용)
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
        give(sid, s.status, s.retry_after, url)


# 자리 받기(take)와 돌려주기(give)는 따로 된 스레드 묶음에서 (2026-12-18).
#   예전엔 둘 다 asyncio.to_thread(기본 묶음, 스레드 min(32, CPU+4) 개) 였다. 캡처 탭 6개가 lg.com 요청 수백 개를 한꺼번에 줄 세우면
#   기본 묶음의 스레드가 전부 take()(서버 줄에서 기다림)에 막히고, 자리를 돌려줄 give() 가 돌 스레드가 없다 →
#   서버의 자리 6개가 90초 뒤 저절로 돌려받을 때까지 묶여 lg.com 요청이 90초에 6개꼴로만 나갔다.
#   운영의 PDP Clinic 캡처가 CPU 는 놀면서 전부 시간 초과로 끝난 까닭 (2026-12-18 재현: 0.05초짜리 요청 60개가 40초).
_TAKE_POOL = ThreadPoolExecutor(max_workers=max(8, int(os.environ.get("LG_RATE_TAKE_THREADS") or 256)), thread_name_prefix="lg-take")
_GIVE_POOL = ThreadPoolExecutor(max_workers=4, thread_name_prefix="lg-give")


class Closed(Exception):
    """자리를 기다리던 맥락(캡처)이 닫혔다 — lg.com 에 보내지 않는다"""


async def _apost(url: str, body: dict, timeout: float = 300) -> dict:
    """POST (asyncio 연결) — 취소되면 연결을 끊는다 → 서버(lg-slot)는 끊긴 대기를 줄에서 바로 뺀다 (2026-12-18)."""
    from urllib.parse import urlparse as _u
    base = _u(url)
    data = json.dumps(body).encode()
    hdr = {"Host": base.netloc, "Content-Type": "application/json", "Content-Length": str(len(data)), "Connection": "close"}
    if os.environ.get("CLIA_INTERNAL"):
        hdr["x-clia-internal"] = os.environ["CLIA_INTERNAL"]
    reader, writer = await asyncio.open_connection(base.hostname, base.port or 80)
    try:
        writer.write((f"POST {base.path or '/'} HTTP/1.1\r\n" + "".join(f"{k}: {v}\r\n" for k, v in hdr.items()) + "\r\n").encode() + data)
        await writer.drain()
        raw = await asyncio.wait_for(reader.read(), timeout)
    finally:
        writer.close()
    head, _, payload = raw.partition(b"\r\n\r\n")
    if not head[:12] in (b"HTTP/1.1 200", b"HTTP/1.0 200"):
        raise RuntimeError(head[:60].decode("latin-1", "replace"))
    return json.loads(payload or b"{}")


def _slot_body(high: bool | None) -> dict:
    hi = HIGH.get() if high is None else high
    return {"low": True} if LOW.get() else {"high": True} if hi else {}


async def _atake(high: bool | None):
    """서버 줄에서 자리 하나 — asyncio 로 기다린다(취소할 수 있다).
    예전엔 스레드에서 urllib 로 기다려 취소할 수 없었다 — 닫힌 캡처가 줄에 남긴 요청 수백 개가 차례가 오면 초당 상한의 자리를 하나씩 헛되이 썼다."""
    return str((await _apost(os.environ["CLIA_LG_SLOT"], _slot_body(high))).get("id") or "")


async def _take_async(high: bool | None, cancel_on: "asyncio.Event | None"):
    h = HELD.get()
    if h and h[0]:
        h[0] = False
        return None
    if not os.environ.get("CLIA_LG_SLOT"):   # 서버 없이 돌 때: 이 프로세스의 줄
        await asyncio.get_running_loop().run_in_executor(_TAKE_POOL, _local_wait)
        return None
    for _ in range(3):
        t = asyncio.ensure_future(_atake(high))
        if cancel_on is None:
            try:
                return await t
            except Exception:
                await asyncio.sleep(1)
                continue
        c = asyncio.ensure_future(cancel_on.wait())
        try:
            await asyncio.wait({t, c}, return_when=asyncio.FIRST_COMPLETED)
        finally:
            c.cancel()
        if not t.done():   # 맥락이 먼저 닫혔다 → 연결을 끊어 줄에서 빠진다
            t.cancel()
            raise Closed()
        try:
            return t.result()
        except Exception:
            await asyncio.sleep(1)
    # 서버의 줄에 닿지 못하면(서버가 막 다시 뜬 때 등) 이 프로세스의 줄로 (초당 1개 — _fallback_wait)
    await asyncio.get_running_loop().run_in_executor(_TAKE_POOL, _fallback_wait)
    return None


@asynccontextmanager
async def async_slot(url: str = "https://www.lg.com/", high: bool | None = None, cancel_on: "asyncio.Event | None" = None):
    """cancel_on: 이 일이 켜지면(캡처 맥락이 닫힘) 자리를 기다리다 그만두고 Closed"""
    if not is_lg(url):
        yield _Slot()
        return
    loop = asyncio.get_running_loop()
    sid = await _take_async(high, cancel_on)
    s = _Slot()
    try:
        yield s
    finally:
        await loop.run_in_executor(_GIVE_POOL, give, sid, s.status, s.retry_after, url)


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
            if "/v2/scrape" in str(url) and "firecrawl" in str(url):   # admin System status: how Firecrawl calls ended
                import svc_note
                try:
                    r = orig(self, method, url, *a, **kw)
                except Exception as e:
                    svc_note.note("firecrawl", False, type(e).__name__)
                    raise
                svc_note.note("firecrawl", r.status_code < 400, r.status_code)
                return r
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


class AssetCache:
    """lg.com 정적 파일(JS · CSS · 글꼴 · 그림) 을 캡처끼리 나눠 쓴다 (2026-12-18).
    맥락(context)마다 브라우저 캐시가 비어 있어서, 제품 페이지 하나를 찍을 때마다 같은 JS · 글꼴 · 공용 그림을 lg.com 에서 다시 받았다
    (페이지당 lg.com 요청 190~230개 중 80개쯤이 다른 페이지와 같은 주소 — 2026-12-18 실측). 한 번 받은 것은 여기서 내준다(fulfill) →
    lg.com 에 가지 않으니 자리(초당 8)를 쓰지 않는다. 오래된 것부터 버린다(크기 상한 · 유효 시간)."""
    TYPES = ("script", "stylesheet", "font", "image")

    def __init__(self, max_bytes: int, ttl: float = 1800.0, max_item: int = 8 * 1024 * 1024):   # site.js 하나가 4MB 넘는다
        from collections import OrderedDict
        self.max_bytes, self.ttl, self.max_item = max_bytes, ttl, max_item
        self.items: "OrderedDict[str, tuple[float, int, dict, bytes]]" = OrderedDict()
        self.size = 0
        self.hits = self.misses = self.copies = 0   # copies: 서버가 방금 받아 둔 그림으로 (_server_copy)
        self.inflight: dict[str, asyncio.Future] = {}   # 받는 중인 주소 — 동시에 뜬 캡처 여럿이 같은 파일을 따로 받지 않게

    def wants(self, request) -> bool:
        return self.max_bytes > 0 and request.method == "GET" and request.resource_type in self.TYPES

    def get(self, url: str):
        it = self.items.get(url)
        if not it:
            return None
        if time.monotonic() - it[0] > self.ttl:
            self._drop(url)
            return None
        self.items.move_to_end(url)
        return it

    def put(self, url: str, status: int, headers: dict, body: bytes):
        if status != 200 or not body or len(body) > self.max_item:
            return
        # lg.com 은 JS · 그림까지 전부 「private」 로 준다 — 이 캐시는 봇 한 몸의 것(브라우저 캐시와 같다)이라 담는다. no-store 만 뺀다
        cc = (headers.get("cache-control") or "").lower()
        if "no-store" in cc or "no-cache" in cc:
            return
        self._drop(url)
        self.items[url] = (time.monotonic(), status, headers, body)
        self.size += len(body)
        while self.size > self.max_bytes and self.items:
            self._drop(next(iter(self.items)))

    @staticmethod
    def clean(headers: dict) -> dict:
        """fulfill 로 내줄 때 본문은 이미 풀린 것이다 — 압축 · 길이 머리는 뺀다"""
        return {k: v for k, v in headers.items() if k.lower() not in ("content-encoding", "content-length", "transfer-encoding", "set-cookie")}

    def _drop(self, url: str):
        it = self.items.pop(url, None)
        if it:
            self.size -= len(it[3])


async def _server_copy(url: str):
    """서버가 하루 안에 lg.com 에서 직접 받아 둔 그림 (image-cache.js fresh, 2026-12-22) → (종류, 본문) 또는 None.
    크롤 · 썸네일 · 슬라이스가 방금 받은 그림을 캡처가 lg.com 에서 또 받지 않게. 서버에 닿지 못하면 None — 평소처럼 lg.com 에서"""
    from urllib.parse import quote, urlparse as _u
    base = os.environ.get("CLIA_IMAGE_FRESH")
    if not base:
        return None
    u = _u(base)
    hdr = f"Host: {u.netloc}\r\nConnection: close\r\n" + (f"x-clia-internal: {os.environ['CLIA_INTERNAL']}\r\n" if os.environ.get("CLIA_INTERNAL") else "")

    async def ask():
        reader, writer = await asyncio.open_connection(u.hostname, u.port or 80, limit=1 << 20)
        try:
            writer.write(f"GET {u.path}?{u.query}{quote(url, safe='')} HTTP/1.1\r\n{hdr}\r\n".encode())
            await writer.drain()
            return await reader.read()
        finally:
            writer.close()
    try:
        raw = await asyncio.wait_for(ask(), 5)
        head, _, body = raw.partition(b"\r\n\r\n")
        lines = head.decode("latin-1").split("\r\n")
        h = {k.strip().lower(): v.strip() for k, _, v in (x.partition(":") for x in lines[1:])}
        if " 200 " not in lines[0] + " " or not body or len(body) != int(h.get("content-length") or -1) or not h.get("content-type", "").startswith("image/"):
            return None
        return h["content-type"], body
    except Exception:
        return None


async def guard_context(ctx, high: bool | None = None, cache: AssetCache | None = None):
    """high: 사람이 기다리는 캡처 (서버 줄의 high). cache: 정적 파일을 캡처끼리 나눠 쓴다 (AssetCache).
    맥락이 닫히면(캡처가 끝남 · 시간 초과) 자리를 기다리던 요청은 줄에서 빠진다 — 닫힌 캡처의 요청이 초당 상한을 쓰지 않게"""
    closed = asyncio.Event()
    ctx.on("close", lambda *_: closed.set())

    async def handle(route, request):
        try:
            await _handle(route, request)
        except Closed:
            pass

    async def _handle(route, request):
        if cache is not None and cache.wants(request):
            hit = cache.get(request.url)
            if hit:
                cache.hits += 1
                try:
                    await route.fulfill(status=hit[1], headers=hit[2], body=hit[3])
                except Exception:
                    pass
                return
            wait = cache.inflight.get(request.url)
            if wait is not None:   # 다른 캡처가 지금 받는 중 — 그것을 기다렸다가 같이 쓴다
                try:
                    await asyncio.wait_for(asyncio.shield(wait), 60)
                except Exception:
                    pass
                hit = cache.get(request.url)
                if hit:
                    cache.hits += 1
                    try:
                        await route.fulfill(status=hit[1], headers=hit[2], body=hit[3])
                    except Exception:
                        pass
                    return
            mine = cache.inflight.get(request.url) is None
            if mine:
                cache.inflight[request.url] = asyncio.get_running_loop().create_future()
            try:
                got = await _server_copy(request.url) if request.resource_type == "image" else None
                if got:
                    cache.copies += 1
                    h = {"content-type": got[0]}
                    cache.put(request.url, 200, h, got[1])
                    try:
                        await route.fulfill(status=200, headers=h, body=got[1])
                    except Exception:
                        pass
                    return
                cache.misses += 1
                await _fetch_store(route, request, cache, high, closed)
            finally:
                if mine:
                    f = cache.inflight.pop(request.url, None)
                    if f is not None and not f.done():
                        f.set_result(None)
            return
        async with async_slot(request.url, high, closed):
            try:
                await route.continue_(headers=_hdrs(request))
            except Exception:
                pass
    await ctx.route(LG_URL_RE, handle)


async def _fetch_store(route, request, cache: AssetCache, high, closed=None):
    """lg.com 에서 받아(자리를 받고) 캐시에 담고 내준다"""
    async with async_slot(request.url, high, closed):
        try:
            resp = await route.fetch(headers=_hdrs(request))
            body = await resp.body()
        except Exception:
            try:
                await route.continue_(headers=_hdrs(request))   # 받아 오지 못하면 평소처럼 (이미 자리를 받았다)
            except Exception:
                pass
            return
    h = cache.clean(resp.headers)
    cache.put(request.url, resp.status, h, body)
    try:
        await route.fulfill(status=resp.status, headers=h, body=body)
    except Exception:
        pass


def guard_context_sync(ctx):
    """자리는 받자마자 돌려주고 보낸다 (2026-12-22).
    동기 Playwright 의 continue_() 는 답을 기다리는 동안 다른 route 처리기를 같은 스레드에서 돌린다. 예전엔 자리를 쥔 채 continue_() 를 불러
    처리기 6개가 자리를 하나씩 쥐고 7번째 take() 가 스레드를 막으면 아무도 돌려주지 못했다 → 서버의 자리 6개가 90초(저절로 돌려받을 때)까지 묶여
    이 페이지는 시간 초과, 다른 크롤 · 캡처의 lg.com 요청도 그동안 멈췄다. 예전에도 응답까지 쥐지는 않았으니 초당 상한은 그대로다."""
    def handle(route, request):
        with slot(request.url):
            pass
        try:
            route.continue_(headers=_hdrs(request))
        except Exception:
            pass
    ctx.route(LG_URL_RE, handle)
