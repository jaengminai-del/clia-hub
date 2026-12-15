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
