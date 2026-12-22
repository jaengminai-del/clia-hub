"""TH · SG PDP 받기 순서 (2026-12-14, 장혁 결정) — 직접 1순위 · Firecrawl 은 마지막 대체 · PDP_FETCH_ORDER=firecrawl 이면 예전 순서.
유료 Firecrawl · lg.com · Gemini 는 부르지 않는다 (전부 바꿔 끼운다)."""
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "crawler-py"))
if not hasattr(sys.stdout, "reconfigure"):   # pytest 캡처 안에서도 import 되게 (파이프라인이 맨 위에서 utf-8 로 바꾼다)
    sys.stdout.reconfigure = lambda **kw: None

import lg_fetch                  # noqa: E402
import pdp_pipeline_sl as P      # noqa: E402

URL = "https://www.lg.com/th/laundry/top-load-washing-machine/tx2723st5j/"
PAGE = "<html><head><title>TX2723ST5J</title></head><body><h1>LG TX2723ST5J washer</h1>" + "x" * 6000 + "</body></html>"


class Calls:
    def __init__(self, direct_ok=True, fc_ok=True):
        self.log, self.direct_ok, self.fc_ok = [], direct_ok, fc_ok

    def direct(self, url, firecrawl=True):
        self.log.append(("direct", firecrawl))
        return PAGE if self.direct_ok else "<html>Access Denied</html>"

    def firecrawl(self, url, mobile=False, screenshot=False):
        self.log.append(("firecrawl", screenshot))
        if not self.fc_ok:
            raise RuntimeError("Firecrawl pc 실패: 402")
        return {"markdown": "# LG TX2723ST5J washer", "html": PAGE, "rawHtml": PAGE, "screenshot": None}


def page_check(html, url):
    return ("TX2723ST5J" in (html or ""), "not a product page")


class FetchOrderTest(unittest.TestCase):
    def setUp(self):
        self.env = mock.patch.dict(os.environ, {}, clear=False)
        self.env.start()
        os.environ.pop("PDP_FETCH_ORDER", None)
        os.environ["PDP_FIRECRAWL_FALLBACK"] = "1"   # 아래 대체 순서 시험용 — 기본은 꺼짐 (test_default_has_no_firecrawl_fallback)
        self.patches = [mock.patch.object(P.aem_model, "page_check", page_check),
                        mock.patch.object(P.time, "sleep", lambda s: None),
                        mock.patch.object(P, "FIRECRAWL_KEY", "fc-test")]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.env.stop()

    def run_fetch(self, c):
        with mock.patch.object(P, "direct_fetch", c.direct), mock.patch.object(P, "firecrawl_scrape", c.firecrawl):
            return P.fetch_product_html(URL)

    def test_switch_values(self):
        self.assertEqual(P.pdp_fetch_order(), "direct")              # 기본
        for v, want in (("direct", "direct"), ("firecrawl", "firecrawl"), (" FireCrawl ", "firecrawl"), ("junk", "direct"), ("", "direct")):
            os.environ["PDP_FETCH_ORDER"] = v
            self.assertEqual(P.pdp_fetch_order(), want, v)

    def test_direct_first_never_touches_firecrawl_when_direct_works(self):
        c = Calls()
        md, html, raw = self.run_fetch(c)
        self.assertEqual(c.log, [("direct", False)])                  # lg_fetch 안의 Firecrawl 폴백도 끈 채로
        self.assertEqual((md, html, raw), ("", PAGE, PAGE))
        self.assertEqual(P.LAST_VIA["via"], "direct")

    def _default(self, why, fb=None):
        os.environ.pop("PDP_FIRECRAWL_FALLBACK", None)
        if fb is not None:
            os.environ["PDP_FIRECRAWL_FALLBACK"] = fb
        c = Calls(direct_ok=False)
        import lg_fetch
        with mock.patch.dict(lg_fetch.LAST, {"why": why}), mock.patch.object(lg_fetch, "fetch_html", lambda *a, **k: ("", 0, None)):
            try:
                return c, self.run_fetch(c), None
            except RuntimeError as e:
                return c, None, e

    def test_default_firecrawl_only_when_lg_blocks(self):
        """2026-12-20: lg.com 이 이 서버를 막으면(403 · 429) 기본으로 Firecrawl v2 — 404 · 그 밖의 실패에는 부르지 않는다 (유료)"""
        c, got, _ = self._default("server via cffi lg 403 · 0 bytes")
        self.assertEqual(c.log, [("direct", False), ("firecrawl", True)])
        self.assertEqual(P.LAST_VIA["via"], "firecrawl")
        c, _, e = self._default("server via cffi lg 404 · 749780 bytes")
        self.assertEqual(c.log, [("direct", False)])
        self.assertIn("lg 404", str(e)); self.assertNotIn("firecrawl", str(e))
        c, _, e = self._default("server 500: worker died")
        self.assertEqual(c.log, [("direct", False)])

    def test_fallback_off_switch(self):
        c, _, e = self._default("server via cffi lg 403 · 0 bytes · blocked", fb="0")
        self.assertEqual(c.log, [("direct", False)])
        self.assertIn("lg 403", str(e))

    def test_firecrawl_sees_lg_404_and_stops(self):
        """Firecrawl 이 받은 lg.com 상태가 404 면 다시 하지 않고 「lg 404」 — 크롤 실패 not_product · lg-gone.js 가 사라진 제품으로"""
        c = Calls(direct_ok=False)
        def fc(url, mobile=False, screenshot=False):
            c.log.append(("firecrawl", screenshot))
            return {"html": "<title>404</title>", "rawHtml": "<title>404</title>", "metadata": {"statusCode": 404}}
        with mock.patch.object(P, "direct_fetch", c.direct), mock.patch.object(P, "firecrawl_scrape", fc):
            with self.assertRaises(RuntimeError) as e:
                P.fetch_product_html(URL)
        self.assertEqual(c.log, [("direct", False), ("firecrawl", True)])
        self.assertIn("firecrawl: lg 404 · page gone", str(e.exception))

    def test_direct_blocked_then_firecrawl_last(self):
        c = Calls(direct_ok=False)
        md, html, _ = self.run_fetch(c)
        self.assertEqual(c.log, [("direct", False), ("firecrawl", True)])
        self.assertEqual(md, "# LG TX2723ST5J washer")
        self.assertEqual(P.LAST_VIA["via"], "firecrawl")

    def test_direct_raises_then_firecrawl_last(self):
        c = Calls()
        def boom(url, firecrawl=True):
            c.log.append(("direct", firecrawl)); raise TimeoutError("lg.com timeout")
        with mock.patch.object(P, "direct_fetch", boom), mock.patch.object(P, "firecrawl_scrape", c.firecrawl):
            P.fetch_product_html(URL)
        self.assertEqual(c.log, [("direct", False), ("firecrawl", True)])

    def test_direct_blocked_and_no_key_fails_without_firecrawl(self):
        c = Calls(direct_ok=False)
        with mock.patch.object(P, "FIRECRAWL_KEY", ""):
            with self.assertRaises(RuntimeError) as e:
                self.run_fetch(c)
        self.assertEqual(c.log, [("direct", False)])
        self.assertIn("FIRECRAWL_API_KEY", str(e.exception))

    def test_both_fail_reports_every_reason(self):
        c = Calls(direct_ok=False, fc_ok=False)
        with self.assertRaises(RuntimeError) as e:
            self.run_fetch(c)
        self.assertEqual([k for k, _ in c.log], ["direct", "firecrawl", "firecrawl", "firecrawl"])
        self.assertIn("direct:", str(e.exception)); self.assertIn("firecrawl#3", str(e.exception))

    def test_switch_firecrawl_restores_old_order(self):
        os.environ["PDP_FETCH_ORDER"] = "firecrawl"
        c = Calls()
        md, _, _ = self.run_fetch(c)
        self.assertEqual(c.log, [("firecrawl", True)])                 # 직접은 부르지 않는다
        self.assertEqual(md, "# LG TX2723ST5J washer")

    def test_switch_firecrawl_falls_back_to_direct_like_before(self):
        os.environ["PDP_FETCH_ORDER"] = "firecrawl"
        c = Calls(fc_ok=False)
        _, html, _ = self.run_fetch(c)
        self.assertEqual(c.log, [("firecrawl", True)] * 3 + [("direct", True)])   # 예전처럼 lg_fetch 의 Firecrawl 폴백도 켠 채
        self.assertEqual(html, PAGE)

    def test_screenshot_setting_still_follows_crawl_firecrawl_shot(self):
        os.environ["CRAWL_FIRECRAWL_SHOT"] = "0"
        c = Calls(direct_ok=False)
        self.run_fetch(c)
        self.assertEqual(c.log[-1], ("firecrawl", False))


class LgFetchNoFirecrawlTest(unittest.TestCase):
    """lg_fetch.fetch_html(firecrawl=False): 서버로 갈 때 fc=0 · 따로 돌 때 Firecrawl 을 부르지 않는다"""

    def test_server_gets_fc0(self):
        seen = []

        class R:
            status_code = 200; content = PAGE.encode(); headers = {"X-LG-Status": "200", "X-LG-Url": URL}

        def get(u, headers=None, timeout=None):
            seen.append(u); return R()
        with mock.patch.dict(os.environ, {"CLIA_LG_FETCH": "http://127.0.0.1:1/api/v1/lg-fetch"}), mock.patch.object(lg_fetch.requests, "get", get):
            lg_fetch.fetch_html(URL, firecrawl=False)
            lg_fetch.fetch_html(URL)
        self.assertTrue(seen[0].endswith("&fc=0"), seen[0])
        self.assertNotIn("fc=0", seen[1])

    def test_local_blocked_does_not_call_firecrawl(self):
        class Blocked:
            status_code = 403; text = "<title>Access Denied</title>"; url = URL

        class S:
            def get(self, *a, **k): return Blocked()
        fc = mock.Mock(side_effect=AssertionError("Firecrawl called"))
        with mock.patch.dict(os.environ, {"FIRECRAWL_API_KEY": "fc-test", "LG_FIRECRAWL_FALLBACK": "1"}), \
                mock.patch.object(lg_fetch, "_server", lambda *a: None), mock.patch.object(lg_fetch, "_sess", lambda u: S()), \
                mock.patch.object(lg_fetch, "_firecrawl", fc), mock.patch.object(lg_fetch.time, "sleep", lambda s: None):
            os.environ.pop("CLIA_LG_FETCH", None)
            _, status, _ = lg_fetch.fetch_html(URL, firecrawl=False)
            self.assertEqual(status, 403)
            fc.assert_not_called()
            fc.side_effect = None; fc.return_value = {"rawHtml": PAGE, "metadata": {"statusCode": 200}}
            self.assertEqual(lg_fetch.fetch_html(URL)[1], 200)          # 기본(예전)은 그대로 Firecrawl 폴백
            fc.assert_called_once()


class FullAiMarkdownTest(unittest.TestCase):
    """기존 방식(스크린샷 + Gemini) 경로 — 직접 받기로 와서 markdown 이 없을 때"""

    def setUp(self):
        P.LAST_VIA["via"] = "direct"

    def test_markdown_only_when_direct_and_empty(self):
        fc = mock.Mock(return_value={"markdown": "# md"})
        with mock.patch.object(P, "firecrawl_scrape", fc), mock.patch.object(P, "FIRECRAWL_KEY", "fc-test"):
            self.assertEqual(P.markdown_for_full_ai(URL, ""), "# md")
            fc.assert_called_once_with(URL, mobile=False, screenshot=False)
            self.assertEqual(P.markdown_for_full_ai(URL, "# had"), "# had")      # 이미 있으면 안 부른다
            P.LAST_VIA["via"] = "firecrawl"; self.assertEqual(P.markdown_for_full_ai(URL, ""), "")
            P.LAST_VIA["via"] = "";          self.assertEqual(P.markdown_for_full_ai(URL, ""), "")   # 받은 HTML · 캐시 — 예전처럼 안 부름
            self.assertEqual(fc.call_count, 1)

    def test_no_key_or_failure_keeps_empty_markdown(self):
        with mock.patch.object(P, "FIRECRAWL_KEY", ""):
            self.assertEqual(P.markdown_for_full_ai(URL, ""), "")
        with mock.patch.object(P, "FIRECRAWL_KEY", "fc-test"), mock.patch.object(P, "firecrawl_scrape", mock.Mock(side_effect=RuntimeError("402"))):
            self.assertEqual(P.markdown_for_full_ai(URL, ""), "")

    def test_full_ai_path_runs_to_mirror_with_empty_markdown(self):
        """키 없음 → markdown 빈 채로 기존 방식 경로 끝까지: 전처리 · 검증(원문 = markdown + HTML) · 미러 저장이 깨지지 않는다"""
        html = ("<html><head><title>TX2723ST5J</title></head><body><h1>LG TX2723ST5J washer</h1>"
                "<p>Wash big loads in 30 minutes with TurboWash</p><img src='https://www.lg.com/content/dam/a/feature-d.jpg'></body></html>")
        seen = {}

        def gemini(md, tiles):
            seen["md"] = md
            return {"product_title": "LG TX2723ST5J washer",
                    "layout_flow": [{"sequence": 1, "content_type": "text", "text_content": "Wash big loads in 30 minutes with TurboWash", "media_assets": {}}]}
        with tempfile.TemporaryDirectory() as d:
            hf = Path(d) / "in.html"; hf.write_text(html, encoding="utf-8")
            with mock.patch.object(P, "ROOT", Path(d)), mock.patch.object(P, "FIRECRAWL_KEY", ""), mock.patch.object(P, "GEMINI_KEY", "test"), \
                    mock.patch.object(P, "fetch_product_html", lambda u: ("", html, html)), \
                    mock.patch.object(P.aem_model, "page_check", page_check), \
                    mock.patch.object(P, "capture_screenshot", lambda *a, **k: None), mock.patch.object(P, "tile_screenshot", lambda *a, **k: []), \
                    mock.patch.object(P, "run_gemini", gemini), mock.patch.object(P, "run_qa", lambda r, t: {"match_score": 100, "issues": []}), \
                    mock.patch.object(P, "run_mirror_qa", lambda m, t: {"match_score": 100, "issues": []}), \
                    mock.patch.object(P, "_clean_media", lambda m: None), \
                    mock.patch("bundle_pto.maybe_run", lambda *a, **k: False), \
                    mock.patch.object(sys, "argv", ["pdp_pipeline_sl.py", URL, "--full-ai"]), \
                    mock.patch.dict(os.environ, {"PDP_FETCH_ORDER": "direct"}):
                P.LAST_VIA["via"] = "direct"
                with mock.patch("sys.stdout", new=io.StringIO()) as so:
                    so.reconfigure = lambda **kw: None
                    P.main()
                out = Path(d) / "out" / P.slugify(URL)
                self.assertNotIn("TurboWash", seen["md"])                       # markdown 없이 (미디어 태그만)
                rep = json.loads((out / "verify_report.json").read_text(encoding="utf-8"))
                self.assertEqual(rep["unverbatim_texts"], [])                    # 원문 검증은 HTML 로 — 빈 markdown 이라도 통과
                self.assertTrue((out / "mirror.json").exists())


if __name__ == "__main__":
    unittest.main()


class LgFetchWhyTest(unittest.TestCase):
    """lg_fetch.LAST — 페이지가 비면 무엇이 왔는지 (2026-12-19, 운영 「HTML too short (0 chars)」 원인 추적용)"""

    def test_server_answer_is_noted(self):
        import lg_fetch
        r = mock.Mock(status_code=200, content=b"", headers={"X-LG-Status": "403", "X-LG-Via": "cffi", "X-LG-Url": URL})
        with mock.patch.dict(os.environ, {"CLIA_LG_FETCH": "http://127.0.0.1:1/api/v1/lg-fetch"}), \
                mock.patch.object(lg_fetch.requests, "get", return_value=r):
            html, status, _ = lg_fetch.fetch_html(URL, firecrawl=False)
        self.assertEqual((html, status), ("", 403))
        self.assertEqual(lg_fetch.LAST["why"], "server via cffi lg 403 · 0 bytes")

    def test_server_error_then_direct_errors_are_noted(self):
        import lg_fetch
        bad = mock.Mock(status_code=502, text="lg worker exited")
        sess = mock.Mock(); sess.get.side_effect = ConnectionError("reset")
        with mock.patch.dict(os.environ, {"CLIA_LG_FETCH": "http://127.0.0.1:1/api/v1/lg-fetch"}), \
                mock.patch.object(lg_fetch.requests, "get", return_value=bad), \
                mock.patch.object(lg_fetch, "_sess", return_value=sess), mock.patch.object(lg_fetch.time, "sleep", lambda s: None):
            html, status, _ = lg_fetch.fetch_html(URL, firecrawl=False)
        self.assertEqual((html, status), ("", 0))
        self.assertIn("server 502: lg worker exited", lg_fetch.LAST["why"])
        self.assertIn("direct: ConnectionError reset", lg_fetch.LAST["why"])


class FirecrawlV2BodyTest(unittest.TestCase):
    """v2 본문 (2026-12-20 — /v1/scrape 는 ENDPOINT_REMOVED)"""
    def test_body(self):
        import firecrawl_v2 as F
        b = F.body("https://www.lg.com/th/x/y/", ["markdown", "rawHtml", "screenshot@fullPage"], mobile=False,
                   actions=[{"type": "wait", "milliseconds": 1}] * 60, wait_for=3000)
        self.assertEqual(b["formats"], ["markdown", "rawHtml", {"type": "screenshot", "fullPage": True}])
        self.assertEqual(b["maxAge"], 0)
        self.assertEqual(b["proxy"], "auto")
        self.assertEqual(len(b["actions"]), 50)
        self.assertNotIn("mobile", b)
        self.assertEqual(F.status_of({"metadata": {"statusCode": 404}}), 404)
        self.assertEqual(F.status_of({}), 0)

    def test_no_v1_left_in_crawl_paths(self):
        root = os.path.join(os.path.dirname(__file__), "..", "crawler-py")
        for f in ("pdp_pipeline.py", "pdp_pipeline_sl.py", "aem_model.py", "fullshot.py"):
            self.assertNotIn("api.firecrawl.dev/v1/scrape", open(os.path.join(root, f), encoding="utf-8").read(), f)
