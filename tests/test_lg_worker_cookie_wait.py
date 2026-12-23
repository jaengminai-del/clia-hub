"""쿠키 받기가 이미지 받기를 붙잡지 않는지 (2026-12-15)

운영 TEST-173(12-14): 브라우저 쿠키 받기가 매번 45초 시간 초과로 끝나는 동안 이미지 요청이 그 45초를 통째로 기다렸다.
여기서는 쿠키 받기를 느리게(실패) 바꿔 끼우고, 이미지 요청이 LG_COOKIE_WAIT 안에 끝나는지 · 실패한 뒤 다시 시도하지 않는지 본다.
"""
import asyncio
import os
import sys
import time
import types
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "crawler-py"))


class _Resp:
    status_code = 200
    url = "https://www.lg.com/content/dam/x.jpg"
    headers = {"content-type": "image/jpeg"}
    content = b"\xff\xd8\xff" + b"0" * 20
    text = ""


class _FakeAsyncSession:
    def __init__(self, **kw):
        self.cookies = types.SimpleNamespace(set=lambda *a, **k: None)

    async def get(self, url, **kw):
        return _Resp()


def _load_worker():
    fake = types.ModuleType("curl_cffi")
    fake_req = types.ModuleType("curl_cffi.requests")
    fake_req.AsyncSession = _FakeAsyncSession
    fake.requests = fake_req
    sys.modules["curl_cffi"] = fake
    sys.modules["curl_cffi.requests"] = fake_req
    os.environ["LG_COOKIE_WAIT"] = "0.3"
    os.environ["LG_COOKIE_RETRY"] = "600"
    os.environ.pop("CLIA_LG_SLOT", None)
    sys.modules.pop("lg_worker", None)
    import lg_worker
    lg_worker.load_saved = lambda: {}
    lg_worker.save = lambda d: None
    lg_worker.GAP = (0.0, 0.0)
    return lg_worker


class CookieWaitTest(unittest.TestCase):
    def setUp(self):
        self.w = _load_worker()
        self.calls = 0

        def slow_fail(cc):
            self.calls += 1
            time.sleep(1.0)          # 운영에서는 45초
            raise RuntimeError("no browser to fetch lg.com cookies: Page.goto: Timeout 45000ms exceeded.")

        self.w.browser_cookies = slow_fail

    def test_image_does_not_wait_for_failing_cookie_fetch(self):
        async def run():
            pool = self.w.Pool("browser")
            t0 = time.time()
            outs = await asyncio.gather(*[pool.get(f"https://www.lg.com/content/dam/channel/wcms/th/{i}.jpg", "image", False) for i in range(5)])
            first = time.time() - t0
            await asyncio.sleep(1.2)      # 뒤에서 돌던 쿠키 받기가 실패로 끝날 때까지
            t1 = time.time()
            again = await pool.get("https://www.lg.com/content/dam/channel/wcms/th/9.jpg", "image", False)
            second = time.time() - t1
            return pool, outs, first, again, second

        pool, outs, first, again, second = asyncio.run(run())
        self.assertTrue(all(o["status"] == 200 and o.get("b64") for o in outs))
        self.assertLess(first, 0.9, "쿠키 받기(1초)를 끝까지 기다리면 안 된다 — 최대 LG_COOKIE_WAIT(0.3초)")
        self.assertEqual(again["status"], 200)
        self.assertLess(second, 0.2, "실패한 뒤에는 다시 쿠키를 받으려고 기다리지 않는다")
        self.assertEqual(self.calls, 1, "실패한 뒤 COOKIE_RETRY 동안 다시 시도하지 않는다")
        self.assertEqual(pool.stats["refresh_failed"], 1)

    def test_cookies_used_when_fetch_is_quick(self):
        def quick(cc):
            self.calls += 1
            return {"ua": "Mozilla/5.0 Chrome/131", "ch": {}, "cookies": [{"name": "_abck", "value": "v", "domain": ".lg.com"}], "at": time.time(), "cc": cc}

        self.w.browser_cookies = quick

        async def run():
            pool = self.w.Pool("browser")
            out = await pool.get("https://www.lg.com/content/dam/channel/wcms/th/1.jpg", "image", False)
            return pool, out

        pool, out = asyncio.run(run())
        self.assertEqual(out["status"], 200)
        self.assertEqual(self.calls, 1)
        self.assertTrue(pool.jar.get("cookies"), "빨리 받으면 예전처럼 쿠키를 쓴다")
        live = [s for s in pool.sessions if not s.retired]
        self.assertTrue(live and all(s.ua for s in live), "쿠키 받은 뒤 요청은 쿠키 세션으로")


if __name__ == "__main__":
    unittest.main()
