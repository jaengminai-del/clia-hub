"""디자이너 앱(lg-proxy.js)이 시킨 lg_worker 요청은 서버의 낮은 우선순위 줄로 (2026-12-15) — lg_rate.LOW 가 lg-slot 요청에 실린다"""
import asyncio
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))
import lg_rate  # noqa: E402


def test_low_context_reaches_the_slot_request(monkeypatch):
    sent = []
    monkeypatch.setenv("CLIA_LG_SLOT", "http://127.0.0.1:1/api/v1/lg-slot")
    monkeypatch.setattr(lg_rate, "_post", lambda url, body, timeout: sent.append(body) or {"id": "1"})

    async def apost(url, body, timeout=300):   # 비동기 자리 받기 (2026-12-18 — asyncio 연결)
        sent.append(body)
        return {"id": "1"}
    monkeypatch.setattr(lg_rate, "_apost", apost)

    async def job(low):
        if low:
            lg_rate.LOW.set(True)
        async with lg_rate.async_slot("https://www.lg.com/uk/"):
            pass

    async def main():
        await asyncio.gather(asyncio.ensure_future(job(True)), asyncio.ensure_future(job(False)))
        await job(False)   # 바깥 맥락은 그대로 보통

    asyncio.run(main())
    takes = [b for b in sent if "id" not in b]
    assert sorted(bool(b.get("low")) for b in takes) == [False, False, True]


def test_held_slot_skips_the_line_once(monkeypatch):
    """서버(lg-proxy.js)가 자리를 받아 둔 작업: 첫 lg.com 요청은 줄을 다시 서지 않고, 그 뒤(다시 하기)는 낮은 줄로"""
    sent = []
    monkeypatch.setenv("CLIA_LG_SLOT", "http://127.0.0.1:1/api/v1/lg-slot")
    monkeypatch.setattr(lg_rate, "_post", lambda url, body, timeout: sent.append(body) or {"id": "1"})

    async def apost(url, body, timeout=300):   # 비동기 자리 받기 (2026-12-18 — asyncio 연결)
        sent.append(body)
        return {"id": "1"}
    monkeypatch.setattr(lg_rate, "_apost", apost)

    async def job():
        lg_rate.LOW.set(True)
        lg_rate.HELD.set([True])
        for _ in range(2):
            async with lg_rate.async_slot("https://www.lg.com/uk/sitemap.xml"):
                pass

    asyncio.run(job())
    takes = [b for b in sent if "id" not in b]
    assert takes == [{"low": True}]   # 두 번째 요청만 줄을 섰다


def test_precrawl_process_takes_every_slot_in_the_low_lane(monkeypatch):
    """미리 크롤(precrawl.js)이 띄운 크롤은 CLIA_LG_LOW=1 — 스레드에서 온 요청도 낮은 줄로 (2026-12-19)"""
    import threading
    sent = []
    monkeypatch.setenv("CLIA_LG_SLOT", "http://127.0.0.1:1/api/v1/lg-slot")
    monkeypatch.setenv("CLIA_LG_LOW", "1")
    import importlib
    low = importlib.reload(lg_rate)   # 크롤 프로세스는 처음부터 이 값으로 뜬다
    monkeypatch.setattr(low, "_post", lambda url, body, timeout: sent.append(body) or {"id": "1"})

    def get():
        with low.slot("https://www.lg.com/th/a.jpg"):
            pass

    t = threading.Thread(target=get)
    t.start()
    t.join()
    get()
    monkeypatch.delenv("CLIA_LG_LOW")
    importlib.reload(lg_rate)   # 다른 시험은 보통 줄로
    takes = [b for b in sent if "id" not in b]
    assert takes == [{"low": True}, {"low": True}]
