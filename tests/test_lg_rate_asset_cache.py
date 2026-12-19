"""캡처끼리 lg.com 정적 파일을 나눠 쓴다 · 사람이 기다리는 캡처는 high 줄 (lg_rate.AssetCache · guard_context, 2026-12-18)"""
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))
import lg_rate  # noqa: E402

JS = "https://www.lg.com/_ncms/asia/packages/site.js"


class Req:
    def __init__(self, url, kind="script", method="GET"):
        self.url, self.resource_type, self.method, self.headers = url, kind, method, {"user-agent": "x"}


class Resp:
    status = 200

    def __init__(self, headers=None):
        self.headers = headers or {"content-type": "text/javascript", "content-encoding": "gzip", "cache-control": "private, max-age=600"}

    async def body(self):
        return b"console.log(1)"


class Route:
    fetches = 0

    def __init__(self, resp=None, delay=0.0):
        self.resp, self.delay, self.done = resp or Resp(), delay, None

    async def fetch(self, headers=None):
        Route.fetches += 1
        await asyncio.sleep(self.delay)
        return self.resp

    async def fulfill(self, status=200, headers=None, body=b""):
        self.done = ("fulfill", status, headers, body)

    async def continue_(self, headers=None):
        self.done = ("continue", headers)


class Ctx:
    def on(self, event, fn):   # 맥락이 닫히면 (guard_context 가 기다리던 요청을 줄에서 뺀다)
        self.closed = fn

    async def route(self, pattern, handler):
        self.handler = handler


def setup(monkeypatch):
    sent = []
    monkeypatch.setenv("CLIA_LG_SLOT", "http://127.0.0.1:1/api/v1/lg-slot")
    monkeypatch.setattr(lg_rate, "_post", lambda url, body, timeout: sent.append(body) or {"id": "1"})

    async def apost(url, body, timeout=300):   # 비동기 자리 받기 (2026-12-18 — asyncio 연결)
        sent.append(body)
        return {"id": "1"}
    monkeypatch.setattr(lg_rate, "_apost", apost)
    Route.fetches = 0
    return sent


def takes(sent):
    return [b for b in sent if "id" not in b]


def test_second_capture_gets_the_file_without_a_slot(monkeypatch):
    sent = setup(monkeypatch)
    cache, ctx = lg_rate.AssetCache(10 * 1024 * 1024), Ctx()

    async def main():
        await lg_rate.guard_context(ctx, False, cache)
        a, b = Route(), Route()
        await ctx.handler(a, Req(JS))
        await ctx.handler(b, Req(JS))
        return a, b

    a, b = asyncio.run(main())
    assert len(takes(sent)) == 1 and Route.fetches == 1
    assert b.done[0] == "fulfill" and b.done[3] == b"console.log(1)"
    assert "content-encoding" not in b.done[2]   # 본문은 이미 풀렸다
    assert cache.hits == 1


def test_files_fetched_at_the_same_time_are_fetched_once(monkeypatch):
    sent = setup(monkeypatch)
    cache, ctx = lg_rate.AssetCache(10 * 1024 * 1024), Ctx()

    async def main():
        await lg_rate.guard_context(ctx, False, cache)
        routes = [Route(delay=0.05) for _ in range(5)]
        await asyncio.gather(*[ctx.handler(r, Req(JS)) for r in routes])
        return routes

    routes = asyncio.run(main())
    assert Route.fetches == 1 and len(takes(sent)) == 1
    assert all(r.done[0] == "fulfill" for r in routes)


def test_pages_and_no_store_files_are_not_kept(monkeypatch):
    sent = setup(monkeypatch)
    cache, ctx = lg_rate.AssetCache(10 * 1024 * 1024), Ctx()

    async def main():
        await lg_rate.guard_context(ctx, False, cache)
        for _ in range(2):
            await ctx.handler(Route(), Req("https://www.lg.com/th/p/", "document"))
            await ctx.handler(Route(Resp({"cache-control": "no-store"})), Req(JS + "?ns"))

    asyncio.run(main())
    assert len(takes(sent)) == 4 and not cache.items


def test_human_capture_takes_the_high_lane(monkeypatch):
    """Playwright 의 route 처리기는 부른 쪽 맥락(HIGH)을 받지 못한다 — guard_context(high=True) 로 직접 준다"""
    sent = setup(monkeypatch)

    async def main():
        hi, lo = Ctx(), Ctx()
        await lg_rate.guard_context(hi, True)
        await lg_rate.guard_context(lo, False)
        await hi.handler(Route(), Req("https://www.lg.com/th/a/", "document"))
        await lo.handler(Route(), Req("https://www.lg.com/th/b/", "document"))

    asyncio.run(main())
    assert takes(sent) == [{"high": True}, {}]


def test_oldest_file_goes_first_when_full():
    cache = lg_rate.AssetCache(20)
    cache.put("a", 200, {}, b"0123456789")
    cache.put("b", 200, {}, b"0123456789")
    cache.get("a")   # a 를 방금 썼다
    cache.put("c", 200, {}, b"0123456789")
    assert set(cache.items) == {"a", "c"} and cache.size == 20
