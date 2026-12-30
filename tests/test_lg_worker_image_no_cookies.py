"""이미지는 기본으로 쿠키 없이 (2026-12-22) — 브라우저로 lg.com 첫 화면을 열지 않는다. LG_COOKIES_IMAGE=browser 면 예전 그대로"""
import asyncio
import sys
import types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))
IMG = "https://www.lg.com/content/dam/channel/wcms/th/x.jpg"


def load(monkeypatch, status=200, **env):
    sent, opened = [], []

    class Session:
        def __init__(self, **kw):
            self.cookies = types.SimpleNamespace(set=lambda *a, **k: None)

        async def get(self, url, **kw):
            sent.append(url)
            return types.SimpleNamespace(status_code=status, url=url, headers={"content-type": "image/jpeg"}, content=b"\xff\xd8\xff", text="")

    pkg, req = types.ModuleType("curl_cffi"), types.ModuleType("curl_cffi.requests")
    req.AsyncSession, pkg.requests = Session, req
    monkeypatch.setitem(sys.modules, "curl_cffi", pkg)
    monkeypatch.setitem(sys.modules, "curl_cffi.requests", req)
    for k in ("LG_COOKIES", "LG_COOKIES_IMAGE", "CLIA_LG_SLOT"):
        monkeypatch.delenv(k, raising=False)
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    monkeypatch.delitem(sys.modules, "lg_worker", raising=False)
    import lg_worker as w
    monkeypatch.setattr(w, "load_saved", lambda: {})
    monkeypatch.setattr(w, "save", lambda d: None)
    monkeypatch.setattr(w, "GAP", (0.0, 0.0))
    monkeypatch.setattr(w, "browser_cookies", lambda cc: opened.append(cc) or {"cookies": [{"name": "a", "value": "b"}]})
    return w, sent, opened


def test_images_go_straight_to_the_image(monkeypatch):
    w, sent, opened = load(monkeypatch)

    async def main():
        return await w.Router().get(IMG, "image", False)

    assert asyncio.run(main())["status"] == 200
    assert sent == [IMG] and opened == []


def test_a_blocked_image_does_not_open_a_browser(monkeypatch):
    w, sent, opened = load(monkeypatch, status=403, LG_ATTEMPTS="1")

    async def main():
        return await w.Router().get(IMG, "image", False)

    assert asyncio.run(main())["blocked"] is True
    assert opened == []


def test_the_variable_brings_the_browser_cookies_back(monkeypatch):
    w, sent, opened = load(monkeypatch, LG_COOKIES_IMAGE="browser")

    async def main():
        return await w.Router().get(IMG, "image", False)

    assert asyncio.run(main())["status"] == 200
    assert opened == ["th"]


def test_a_slow_lg_page_is_not_tried_again_with_the_other_library(monkeypatch):
    w, _, _ = load(monkeypatch)
    monkeypatch.delitem(sys.modules, "lg_worker")
    import lg_worker as w
    gotos = []

    class Page:
        def evaluate(self, js): return "HeadlessChrome"
        def close(self): pass
        def goto(self, url, **kw):
            gotos.append(url)
            raise RuntimeError("Page.goto: Timeout 45000ms exceeded.")

    ctx = types.SimpleNamespace(new_page=Page, route=lambda *a: None)
    browser = types.SimpleNamespace(new_page=Page, new_context=lambda **k: ctx, close=lambda: None)

    class PW:
        def __enter__(self): return None
        def __exit__(self, *a): return False

    for lib in ("patchright", "playwright"):
        pkg, api = types.ModuleType(lib), types.ModuleType(lib + ".sync_api")
        api.sync_playwright, pkg.sync_api = PW, api
        monkeypatch.setitem(sys.modules, lib, pkg)
        monkeypatch.setitem(sys.modules, lib + ".sync_api", api)
    monkeypatch.setattr(w, "_launch_any", lambda p: browser)
    monkeypatch.setattr(w.lg_rate, "guard_context_sync", lambda c: None)
    try:
        w.browser_cookies("sg")
        assert False
    except RuntimeError as e:
        assert "Timeout" in str(e)
    assert len(gotos) == 1
