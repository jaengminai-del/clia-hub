"""크롤 3단계 그림 받기 · 검사에 시간 상한 (2026-12-16, 운영 SG OLED83C6PSA 가 3단계 90% 에서 몇 시간 멈춤).
Run: PYTHONPATH=crawler-py python -m unittest discover -s tests -p test_stage3_image_budget.py

lg.com 줄이 꽉 차면 그림 한 장 받기가 몇 분씩 걸리고, 3단계는 그림 45장을 차례로 받는다.
상한이 지나면: 배지 · 오버레이 자르기는 그 그림을 건너뛰고(받기 실패와 같다), 죽은 그림 검사는 남은 그림을 그대로 둔다."""
import os
import time
import unittest
from unittest import mock

import image_crop
import pdp_pipeline_sl as PL


class FetchImageBudget(unittest.TestCase):
    def tearDown(self):
        image_crop.set_budget(None)

    def test_slow_image_stops_at_the_budget(self):
        with mock.patch.object(image_crop, "_fetch_image", side_effect=lambda u, t: time.sleep(5) or "im"):
            image_crop.set_budget(0.3)
            t0 = time.monotonic()
            self.assertIsNone(image_crop.fetch_image("https://www.lg.com/a.jpg"))
            self.assertIsNone(image_crop.fetch_image("https://www.lg.com/b.jpg"))   # 예산이 다 됐다 → 바로
            self.assertLess(time.monotonic() - t0, 1.5)
            self.assertEqual(image_crop.skipped, 2)

    def test_fast_image_and_no_budget_are_unchanged(self):
        with mock.patch.object(image_crop, "_fetch_image", return_value="im") as f:
            image_crop.set_budget(5)
            self.assertEqual(image_crop.fetch_image("https://www.lg.com/a.jpg"), "im")
            image_crop.set_budget(None)
            self.assertEqual(image_crop.fetch_image("https://www.lg.com/b.jpg"), "im")
            self.assertEqual(f.call_count, 2)
            self.assertEqual(image_crop.skipped, 0)


class BoundedMap(unittest.TestCase):
    def test_returns_what_finished_in_time(self):
        def fn(x):
            if x == "slow":
                time.sleep(5)
            return x
        t0 = time.monotonic()
        done, left = PL._bounded_map(fn, ["a", "slow", "b", "c"], 2, 0.5)
        self.assertLess(time.monotonic() - t0, 1.5)
        self.assertEqual(sorted(done), ["a", "b", "c"])
        self.assertEqual(left, 1)

    def test_empty(self):
        self.assertEqual(PL._bounded_map(lambda x: x, [], 8, 1), ([], 0))


class CleanMediaBudget(unittest.TestCase):
    def test_dead_check_keeps_unchecked_images(self):
        class R:
            def __init__(self, code):
                self.status_code, self.content = code, b"x" * 1000

        def get(url, **kw):
            if "hang" in url:
                time.sleep(5)
            return R(404 if "gone" in url else 200)

        m = {"sections": [{"media": [{"type": "image", "pc_url": f"https://www.lg.com/{n}.jpg"} for n in ("ok", "gone", "hang")]}]}
        with mock.patch.dict(os.environ, {"CLIA_IMAGE_PROXY": "http://127.0.0.1:1/api/proxy-image?url=", "CRAWL_IMAGE_BUDGET_S": "1"}), \
                mock.patch.object(PL.requests, "get", side_effect=get):
            t0 = time.monotonic()
            PL._clean_media(m)
        self.assertLess(time.monotonic() - t0, 2.5)
        self.assertEqual([x["pc_url"].rsplit("/", 1)[-1] for x in m["sections"][0]["media"]], ["ok.jpg", "hang.jpg"])


if __name__ == "__main__":
    unittest.main()
