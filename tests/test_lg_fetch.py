"""crawler-py/lg_fetch.py: lg.com 요청은 Firecrawl 로 — 이미지는 서버 사본 먼저, 직접 접속은 LG_DIRECT 일 때만."""
import base64
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))
import lg_fetch  # noqa: E402


class Resp:
    def __init__(self, status, js=None, content=b""):
        self.status_code, self._js, self.content = status, js, content or (b"{}" if js is not None else b"")
        self.text, self.url = "", ""

    def json(self):
        return self._js


class LgFetchTest(unittest.TestCase):
    def test_modes(self):
        for v, m in (("", "firecrawl"), ("1", "firecrawl+direct"), ("only", "direct")):
            with mock.patch.dict(os.environ, {"LG_DIRECT": v}):
                self.assertEqual(lg_fetch.mode(), m)

    def test_image_uses_server_copy_first_then_firecrawl_never_direct(self):
        jpg = b"\xff\xd8\xff\xe0abc"
        posted, got = [], []

        def fake_get(url, **kw):
            got.append(url)
            return Resp(502) if url.startswith("http://cache/") else Resp(200, content=b"DIRECT")

        def fake_post(url, json=None, **kw):
            posted.append(json["formats"])
            return Resp(200, {"success": True, "data": {"rawBase64": base64.b64encode(jpg).decode(), "metadata": {"statusCode": 200}}})

        env = {"LG_DIRECT": "", "FIRECRAWL_API_KEY": "fc", "CLIA_IMAGE_CACHE": "http://cache/?url="}
        with mock.patch.dict(os.environ, env), mock.patch.object(lg_fetch.requests, "get", fake_get), mock.patch.object(lg_fetch.requests, "post", fake_post):
            self.assertEqual(lg_fetch.fetch_bytes("https://www.lg.com/a.jpg"), jpg)
        self.assertEqual(len(got), 1)                       # 서버 사본만 (lg.com 직접 없음)
        self.assertTrue(got[0].startswith("http://cache/"))
        self.assertEqual(posted, [["rawBase64"]])

    def test_html_errors_without_key_unless_direct_allowed(self):
        with mock.patch.dict(os.environ, {"LG_DIRECT": "", "FIRECRAWL_API_KEY": ""}):
            with self.assertRaises(RuntimeError):
                lg_fetch.fetch_html("https://www.lg.com/sg/x/")
        r = Resp(200); r.text, r.url = "<html>direct</html>", "https://www.lg.com/sg/x/"
        with mock.patch.dict(os.environ, {"LG_DIRECT": "1", "FIRECRAWL_API_KEY": ""}), mock.patch.object(lg_fetch.requests, "get", lambda *a, **k: r):
            self.assertEqual(lg_fetch.fetch_html("https://www.lg.com/sg/x/")[0], "<html>direct</html>")


if __name__ == "__main__":
    unittest.main()
