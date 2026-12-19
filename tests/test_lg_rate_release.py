"""lg.com 요청 수백 개가 한꺼번에 줄을 서도 자리를 바로 돌려준다 (2026-12-18).
예전엔 take() 와 give() 가 같은 기본 스레드 묶음을 써서, take() 들이 스레드를 다 막으면 give() 가 못 돌아
서버의 자리가 저절로 돌려받을 때(운영 90초)까지 묶였다 — 운영 PDP Clinic 캡처가 전부 시간 초과로 끝난 까닭."""
import asyncio
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))
import lg_rate  # noqa: E402


def test_slots_come_back_when_many_requests_wait(monkeypatch):
    monkeypatch.setenv("CLIA_LG_SLOT", "http://127.0.0.1:1/api/v1/lg-slot")
    seats, held, n, lock = threading.Semaphore(6), {}, [0], threading.Lock()   # 서버 줄: 동시에 6개, 안 돌려주면 5초 뒤 저절로

    def post(url, body, timeout):
        if url.endswith("/done"):
            t = held.pop(body["id"], None)
            if t:
                t.cancel()
                seats.release()
            return {"ok": True}
        seats.acquire()
        with lock:
            n[0] += 1
            sid = str(n[0])
        t = threading.Timer(5.0, lambda: held.pop(sid, None) and seats.release())
        t.daemon = True
        t.start()
        held[sid] = t
        return {"id": sid}

    monkeypatch.setattr(lg_rate, "_post", post)

    async def one():
        async with lg_rate.async_slot("https://www.lg.com/th/p/"):
            await asyncio.sleep(0.02)

    async def main():
        await asyncio.gather(*[one() for _ in range(120)])

    t0 = time.time()
    asyncio.run(main())
    assert time.time() - t0 < 4   # 막히면 5초짜리 저절로 돌려받기를 여러 번 기다린다 (예전: 60개에 40초)
