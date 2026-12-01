"""서버 이미지에 Patchright · Google Chrome 이 없을 때 (2026-12-01: 설치 안 함) — 선택 설정을 켜도 Playwright Chromium 으로 넘어가는지"""
import importlib
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "crawler-py"))


class NoPatchrightTest(unittest.TestCase):
    def setUp(self):
        self.saved = {k: sys.modules.get(k) for k in ("patchright", "patchright.sync_api", "patchright.async_api")}
        for k in self.saved:
            sys.modules[k] = None          # import patchright → ImportError (설치 안 된 서버와 같게)
        self.env = {k: os.environ.get(k) for k in ("LG_PATCHRIGHT", "LG_BROWSER_CHROME")}

    def tearDown(self):
        for k, v in self.saved.items():
            if v is None:
                sys.modules.pop(k, None)
            else:
                sys.modules[k] = v
        for k, v in self.env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def test_defaults_use_playwright_chromium_only(self):
        os.environ.pop("LG_PATCHRIGHT", None); os.environ.pop("LG_BROWSER_CHROME", None)
        import browsers; importlib.reload(browsers)
        self.assertEqual([n for n, _, _ in browsers._libs()], ["playwright"])
        self.assertNotIn({"channel": "chrome"}, browsers.ORDER)
        self.assertEqual(browsers.chrome_kw(), {})
        self.assertEqual(browsers.pick_sync().__module__, "playwright.sync_api")

    def test_options_on_but_not_installed_still_fall_back_to_playwright(self):
        os.environ["LG_PATCHRIGHT"] = "1"; os.environ["LG_BROWSER_CHROME"] = "1"
        import browsers; importlib.reload(browsers)
        self.assertEqual([n for n, _, _ in browsers._libs()], ["playwright"])   # Patchright 가 없으면 건너뜀
        self.assertEqual(browsers.ORDER[-1], {})                                 # Chrome 이 없으면 기본 Chromium 까지 간다
        import lg_worker; importlib.reload(lg_worker)
        calls = []

        class P:   # _launch_any: channel=chrome 이 실패하면 다음으로
            class chromium:
                @staticmethod
                def launch(**kw):
                    calls.append(kw.get("channel"))
                    if kw.get("channel") == "chrome":
                        raise RuntimeError("chrome not installed")
                    return "browser"
        self.assertEqual(lg_worker._launch_any(P), "browser")
        self.assertEqual(calls, ["chrome", "chromium"])


if __name__ == "__main__":
    unittest.main()
