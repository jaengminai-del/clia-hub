"""lg.com 자리는 기다리는 요청이 수백 개여도 바로 돌아오고, 닫힌 캡처의 요청은 줄에서 빠진다 (2026-12-18).
예전: take() 와 give() 가 같은 기본 스레드 묶음을 써서 take() 들이 스레드를 다 막으면 give() 가 못 돌아 서버의 자리가
저절로 돌려받을 때(운영 90초)까지 묶였다 — 운영 PDP Clinic 캡처가 전부 시간 초과로 끝난 까닭.
지금: 자리 받기는 asyncio 연결(취소 가능), 돌려주기는 따로 된 스레드 묶음."""
import asyncio
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))
import lg_rate  # noqa: E402


class FakeServer:
    """lg-slot 흉내: 동시에 6자리, 돌려주지 않으면 auto 초 뒤 저절로. 끊긴(취소된) 대기는 줄에서 빠진다"""
    def __init__(self, auto=5.0):
        self.free, self.auto, self.n, self.held, self.dropped, self.granted = 6, auto, 0, {}, 0, 0
        self.cv = None

    async def take(self, url, body, timeout=300):
        self.cv = self.cv or asyncio.Condition()
        async with self.cv:
            try:
                await self.cv.wait_for(lambda: self.free > 0)
            except asyncio.CancelledError:
                self.dropped += 1
                raise
            self.free -= 1
            self.n += 1
            self.granted += 1
            sid = str(self.n)
            self.held[sid] = asyncio.get_running_loop().call_later(self.auto, self._ret, sid)
            return {"id": sid}

    def _ret(self, sid):
        h = self.held.pop(sid, None)
        if h:
            h.cancel()
            self.free += 1
            asyncio.ensure_future(self._wake())

    async def _wake(self):
        async with self.cv:
            self.cv.notify_all()

    def done(self, url, body, timeout):
        self.loop.call_soon_threadsafe(self._ret, body["id"])
        return {"ok": True}


def setup(monkeypatch, srv):
    monkeypatch.setenv("CLIA_LG_SLOT", "http://127.0.0.1:1/api/v1/lg-slot")
    monkeypatch.setattr(lg_rate, "_apost", srv.take)
    monkeypatch.setattr(lg_rate, "_post", srv.done)


def test_slots_come_back_when_many_requests_wait(monkeypatch):
    srv = FakeServer()
    setup(monkeypatch, srv)

    async def one():
        async with lg_rate.async_slot("https://www.lg.com/th/p/"):
            await asyncio.sleep(0.02)

    async def main():
        srv.loop = asyncio.get_running_loop()
        await asyncio.gather(*[one() for _ in range(120)])

    t0 = time.time()
    asyncio.run(main())
    assert time.time() - t0 < 4   # 막히면 5초짜리 저절로 돌려받기를 여러 번 기다린다 (예전: 60개에 40초)


def test_requests_of_a_closed_capture_leave_the_line(monkeypatch):
    """캡처 맥락이 닫히면 자리를 기다리던 요청은 연결을 끊고 빠진다 — 서버는 그 자리를 다른 요청에 준다"""
    srv = FakeServer(auto=60)
    setup(monkeypatch, srv)
    closed = asyncio.Event()
    got = []

    async def one(i):
        try:
            async with lg_rate.async_slot("https://www.lg.com/th/p/", None, closed):
                got.append(i)
                await asyncio.sleep(10)   # 자리를 오래 잡고 있는 6개
        except lg_rate.Closed:
            pass

    async def main():
        srv.loop = asyncio.get_running_loop()
        ts = [asyncio.ensure_future(one(i)) for i in range(50)]
        await asyncio.sleep(0.3)
        closed.set()
        await asyncio.sleep(0.3)
        for t in ts:
            t.cancel()
        await asyncio.gather(*ts, return_exceptions=True)

    asyncio.run(main())
    assert len(got) == 6 and srv.dropped == 44 and srv.granted == 6
