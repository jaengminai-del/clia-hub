"""browsers.py — 크롤러의 브라우저 띄우기를 한 곳에서 (2026-12-01, 장혁 요청: Patchright 적용 검토)

Patchright = Playwright 를 패치한 판 (Runtime.enable · Target.setAutoAttach 같은 CDP 누출을 없애 봇 탐지에 덜 걸린다, channel=chrome 지원).
있으면 Patchright 로, 띄우지 못하면(브라우저 미설치 등) 원래 Playwright 로. LG_PATCHRIGHT=0 이면 Playwright 만.
  launch(p_or_none, args, headless=True) 대신 아래 둘을 쓴다:
    with sync_browser(args) as (browser, lib): ...
    async with async_browser(args) as (browser, lib): ...
브라우저 순서: channel=chrome (설치된 Google Chrome) → channel=chromium → 기본
"""
from __future__ import annotations

import contextlib
import os


def _libs():
    names = ["patchright", "playwright"] if os.environ.get("LG_PATCHRIGHT", "1") != "0" else ["playwright"]
    for n in names:
        try:
            yield n, __import__(f"{n}.sync_api", fromlist=["sync_playwright"]), __import__(f"{n}.async_api", fromlist=["async_playwright"])
        except Exception:
            continue


ORDER = ({"channel": "chrome"}, {"channel": "chromium"}, {})


@contextlib.contextmanager
def sync_browser(args, headless=True, order=ORDER):
    last = None
    for name, sync_mod, _ in _libs():
        pw = sync_mod.sync_playwright().start()
        for kw in order:
            try:
                b = pw.chromium.launch(headless=headless, args=args, **kw)
            except Exception as e:
                last = e
                continue
            try:
                yield b, f"{name}:{kw.get('channel', 'default')}"
                return
            finally:
                with contextlib.suppress(Exception):
                    b.close()
                with contextlib.suppress(Exception):
                    pw.stop()
        with contextlib.suppress(Exception):
            pw.stop()
    raise RuntimeError(f"Chromium을 실행할 수 없습니다: {last}")


@contextlib.asynccontextmanager
async def async_browser(args, headless=True, order=ORDER):
    last = None
    for name, _, async_mod in _libs():
        pw = await async_mod.async_playwright().start()
        for kw in order:
            try:
                b = await pw.chromium.launch(headless=headless, args=args, **kw)
            except Exception as e:
                last = e
                continue
            try:
                yield b, f"{name}:{kw.get('channel', 'default')}"
                return
            finally:
                with contextlib.suppress(Exception):
                    await b.close()
                with contextlib.suppress(Exception):
                    await pw.stop()
        with contextlib.suppress(Exception):
            await pw.stop()
    raise RuntimeError(f"Chromium을 실행할 수 없습니다: {last}")


# 이미 있는 코드(sync_playwright() / async_playwright() 를 직접 쓰는 곳)는 이것으로 바꿔 끼운다: 띄워 보고 되는 라이브러리의 시작 함수
_picked = {}


def pick_sync():
    """→ sync_playwright 함수 (Patchright 로 브라우저가 실제로 뜨면 그것, 아니면 Playwright)"""
    if "sync" in _picked:
        return _picked["sync"]
    choice = None
    for name, sync_mod, _ in _libs():
        if name == "playwright":
            choice = sync_mod.sync_playwright
            break
        try:
            with sync_mod.sync_playwright() as p:
                for kw in ORDER[:2]:
                    try:
                        p.chromium.launch(headless=True, args=["--no-sandbox"], **kw).close()
                        choice = sync_mod.sync_playwright
                        break
                    except Exception:
                        continue
        except Exception:
            pass
        if choice:
            break
    if choice is None:
        from playwright.sync_api import sync_playwright as choice
    _picked["sync"] = choice
    return choice


async def pick_async():
    """→ async_playwright 함수 (Patchright 로 브라우저가 실제로 뜨면 그것, 아니면 Playwright)"""
    if "async" in _picked:
        return _picked["async"]
    choice = None
    for name, _, async_mod in _libs():
        if name == "playwright":
            choice = async_mod.async_playwright
            break
        try:
            async with async_mod.async_playwright() as p:
                for kw in ORDER[:2]:
                    try:
                        b = await p.chromium.launch(headless=True, args=["--no-sandbox"], **kw)
                        await b.close()
                        choice = async_mod.async_playwright
                        break
                    except Exception:
                        continue
        except Exception:
            pass
        if choice:
            break
    if choice is None:
        from playwright.async_api import async_playwright as choice
    _picked["async"] = choice
    return choice
