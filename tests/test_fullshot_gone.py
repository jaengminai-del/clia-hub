"""없어진 제품: 문서는 200, 앱이 뜬 뒤 몇 초 있다 스크립트로 홈에 보낸다 (2026-12-19 TH XLGR-A24 · 75UR9050PSK).
찍다가 넘어가 「Execution context was destroyed」 가 나면 다시 보되, 홈에 닿을 때까지 기다려 「없어진 페이지」 로 (다시 찍지 않게)."""
import asyncio
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))
import fullshot as F  # noqa: E402
import fullshot_worker as W  # noqa: E402

URL = "https://www.lg.com/th/refrigerators/multi-door-refrigerator/xlgr-a24/"


class Resp:
    status = 200


class Page:
    def __init__(self, later):
        self.url, self.later, self.main_frame = "", later, object()

    async def route(self, *a):
        pass

    async def goto(self, url, **k):
        self.url = url
        return Resp()

    async def title(self):
        return "LG"

    async def wait_for_timeout(self, ms):
        pass

    async def wait_for_url(self, pred, timeout):
        if self.later and pred(self.later):
            self.url = self.later   # 앱이 뜬 뒤 홈으로
            return
        raise TimeoutError("still here")


class Ctx:
    def __init__(self, page):
        self.page = page

    async def add_init_script(self, *a):
        pass

    async def new_page(self):
        return self.page

    async def close(self):
        pass


class Browser:
    def __init__(self, later):
        self.later = later

    async def new_context(self, **k):
        return Ctx(Page(self.later))


@pytest.fixture(autouse=True)
def no_slots(monkeypatch):
    async def guard(*a, **k):
        pass
    monkeypatch.setattr(W.lg_rate, "guard_context", guard)


def test_quick_check_is_unchanged_and_the_settling_check_sees_the_late_redirect():
    gone_later = Browser("https://www.lg.com/th/")
    assert asyncio.run(W.check(gone_later, URL))["gone"] is False                      # 2.5초 만에는 아직 제자리
    assert asyncio.run(W.check(gone_later, URL, settle_ms=12000))["gone"] is True
    assert asyncio.run(W.check(Browser(None), URL, settle_ms=12000))["gone"] is False   # 있는 페이지는 그대로


def test_navigation_error_during_capture_becomes_gone(monkeypatch):
    async def boom(*a, **k):
        raise RuntimeError("Page.evaluate: Execution context was destroyed, most likely because of a navigation")
    monkeypatch.setattr(W, "capture_direct", boom)
    with pytest.raises(F.Gone):
        asyncio.run(W.capture_or_gone(Browser("https://www.lg.com/th/"), URL, Path("/tmp/x.jpg")))
    with pytest.raises(RuntimeError):   # 넘어가지 않은 페이지의 오류는 그대로
        asyncio.run(W.capture_or_gone(Browser(None), URL, Path("/tmp/x.jpg")))
