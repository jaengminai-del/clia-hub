"""PC · 모바일 짝 · LG 구독 · 반복 그림 (2026-12-14). Run: PYTHONPATH=crawler-py python -m unittest discover -s tests -p test_media_pair.py
shared/media-pair.js 와 같은 사례 파일(tests/fixtures/media-pair-cases.json)을 쓴다."""
import io
import json
import unittest
from pathlib import Path

import media_pair as P
import pdp_clean as C
import aem_model_sl as A

CASES = json.loads((Path(__file__).parent / "fixtures" / "media-pair-cases.json").read_text(encoding="utf-8"))
BASE = "https://www.lg.com/content/dam/channel/wcms/th/x/"


class NameRules(unittest.TestCase):
    def test_pair(self):
        for a, b, why in CASES["pair"]:
            self.assertGreaterEqual(P.name_score(a, b), P.NAME_MIN, f"{why}: {P.stem(a)} | {P.stem(b)}")

    def test_near(self):
        for a, b, why in CASES["near"]:
            self.assertEqual(P.name_score(a, b), P.NEAR, why)

    def test_no(self):
        for a, b, why in CASES["no"]:
            self.assertLess(P.name_score(a, b), P.NEAR, why)

    def test_device(self):
        for u, d in CASES["device"]:
            self.assertEqual(P.device_of(u), d, u)

    def test_subscribe(self):
        for s in CASES["subscribe"]["yes"]:
            self.assertTrue(C.is_subscribe(s), s)
        for s in CASES["subscribe"]["no"]:
            self.assertFalse(C.is_subscribe(s), s)


class PairMedia(unittest.TestCase):
    def test_names(self):
        for a, b, _ in CASES["pair"]:
            out, left = P.pair_media([{"pc_url": BASE + a, "mobile_url": "", "type": "image"},
                                      {"pc_url": BASE + b, "mobile_url": BASE + b, "type": "image"}])
            self.assertEqual((len(out), out[0]["mobile_url"], left), (1, BASE + b, 0), a)

    def test_picture_check_for_near_and_strict(self):
        a, b, _ = CASES["near"][0]
        media = [{"pc_url": BASE + a, "mobile_url": ""}, {"pc_url": BASE + b, "mobile_url": BASE + b}]
        self.assertEqual(len(P.pair_media(media)[0]), 2)                                  # 이름만으로는 짓지 않음
        self.assertEqual(len(P.pair_media(media, same=lambda x, y: 12)[0]), 1)            # 이름 비슷 + 그림 거리 14 이하
        self.assertEqual(len(P.pair_media(media, same=lambda x, y: 20)[0]), 2)
        far = [{"pc_url": BASE + "alpha-d.jpg", "mobile_url": ""}, {"pc_url": BASE + "omega-m.jpg", "mobile_url": BASE + "omega-m.jpg"}]
        self.assertEqual(len(P.pair_media(far, same=lambda x, y: 10)[0]), 2)              # 이름이 다르면 6 이하만
        self.assertEqual(len(P.pair_media(far, same=lambda x, y: 4)[0]), 1)
        self.assertEqual(len(P.pair_media(far, same=lambda x, y: None)[0]), 2)            # 못 받으면 그대로

    def test_hash_on_crop(self):
        from PIL import Image, ImageDraw
        def png(img):
            b = io.BytesIO(); img.save(b, "PNG"); return b.getvalue()
        pc = Image.new("RGB", (1600, 600), "white"); d = ImageDraw.Draw(pc)
        for i in range(0, 1600, 80):
            d.rectangle((i, 100 + (i % 240), i + 40, 500), fill=(i % 255, 80, 160))
        mo = pc.crop((575, 0, 1025, 600)).resize((360, 480))   # 모바일 = PC 가운데를 세로로 자른 판
        other = Image.new("RGB", (360, 480), "black"); ImageDraw.Draw(other).ellipse((40, 40, 320, 440), fill="white")
        self.assertLessEqual(P.hash_distance(png(pc), png(mo)), P.HASH_STRICT)
        self.assertGreater(P.hash_distance(png(pc), png(other)), P.HASH_NEAR)


def _page(items: dict, order: list) -> str:
    """aem_model_sl 이 읽는 Next.js flight 데이터 한 줄짜리 가짜 페이지."""
    path = "/content/lge/th/th/laundry/x/m1/jcr:content/root/container/container/product/overview-section"
    ov = {"resourcePath": path, ":type": "lge/components/container", ":itemsOrder": order, ":items": items}
    row = "1:" + json.dumps({"x": ov}, ensure_ascii=False) + "\n"
    return ('<html><link rel="canonical" href="https://www.lg.com/th/laundry/x/m1/">' + "x" * 5000 +
            "<script>self.__next_f.push([1," + json.dumps(row) + "])</script></html>")


D = "/content/dam/channel/wcms/th/m1/desktop/"
M = "/content/dam/channel/wcms/th/m1/mobile/"
S = "/content/dam/channel/wcms/th/2025-hs-contents/common/subscribe-feature-card/th/feature/desktop/"


class AemExtract(unittest.TestCase):
    def setUp(self):
        A.GEN2 = True
        A.SAME_PICTURE = None

    def test_structure_pairs_names_that_do_not_match(self):
        """같은 객체의 imageRef ↔ imageRefMobile 은 이름과 상관없이 짝 (XD-TrueSteam_D_new / TrueSteam_M_new)."""
        items = {"h1": {":type": "lge/components/heroimage", "title": "Steam",
                        "mediaDescriptionModel": {"imageRef": D + "XD-TrueSteam_D_new.jpg", "imageRefMobile": M + "Totally-Other_M.jpg"}}}
        r = A.extract(_page(items, ["h1"]), "https://www.lg.com/th/laundry/x/m1/")
        media = [m for s in r["sections"] for m in s["media"]]
        self.assertEqual(len(media), 1)
        self.assertTrue(media[0]["mobile_url"].endswith("Totally-Other_M.jpg"))

    def test_animation_type_skips_leftover_imageref_and_subscribe(self):
        items = {
            "logo": {":type": "lge/components/heroimage", "mediaDescriptionModel": {"imageRef": S + "lg-subscribe-2025-feature-logo-d.png"}},
            "t1": {":type": "lge/components/textblock", "title": "LG has Everything"},
            "aw": {":type": "lge/components/award", "awardList": [{"iconImageRef": S + "lg-subscribe-2025-feature-good-product.jpg"},
                                                                 {"iconImageRef": S + "lg-subscribe-2025-feature-good-price.jpg"}]},
            "disc": {":type": "lge/components/textblock", "blockType": "disclaimer", "text": "<p>*ค่าบริการและระยะเวลา Subscribe แตกต่างกัน</p>"},
            "f1": {":type": "lge/components/imagetextfoldingfeature", "title": "Care",
                   "mediaDescriptionModel": {"mediaTypeItems": "image", "imageRef": D + "pdp-06-2023-desktop_v1.jpg", "imageRefMobile": D + "pdp-06-2023-mobile_v1.jpg"}},
            "f2": {":type": "lge/components/imagetextfoldingfeature", "title": "Teddy",
                   "mediaDescriptionModel": {"mediaTypeItems": "animation", "imageRef": D + "pdp-06-2023-desktop.jpg", "imageRefMobile": M + "pdp-06-2023-mobile.jpg",
                                             "animationRef": D + "pdp-07-2023-desktop.webm",
                                             "animationThumbnailImageRef": D + "pdp-07-2023-desktop(thumbnail).jpg",
                                             "animationThumbnailImageRefMobile": M + "pdp-07-2023-mobile(thumbnail).jpg"}},
        }
        r = A.extract(_page(items, ["logo", "t1", "aw", "disc", "f1", "f2"]), "https://www.lg.com/th/laundry/x/m1/")
        txt = " ".join(s.get("text") or "" for s in r["sections"])
        self.assertNotIn("Everything", txt)
        self.assertNotIn("Subscribe", txt)
        urls = [m["pc_url"] for s in r["sections"] for m in s["media"]]
        self.assertFalse(any("subscribe" in u for u in urls))
        self.assertEqual(sum("pdp-06-2023" in u for u in urls), 1, urls)    # 스웨터는 Care 에만
        teddy = [s for s in r["sections"] if "Teddy" in (s.get("text") or "")][0]
        self.assertTrue(teddy["media"][0]["pc_url"].endswith("pdp-07-2023-desktop(thumbnail).jpg"))

    def test_picture_hook_pairs_what_names_cannot(self):
        items = {"h1": {":type": "lge/components/heroimage", "title": "Remote",
                        "a": {"imageRef": D + "qned-27-magic-remote-d.jpg"}, "b": {"imageRefMobile": M + "qned-27-magic-remote-m111.jpg"}}}
        page = _page(items, ["h1"])
        r = A.extract(page, "https://www.lg.com/th/laundry/x/m1/")
        self.assertEqual(len(r["sections"][0]["media"]), 2)
        A.SAME_PICTURE = lambda a, b: 9
        r = A.extract(page, "https://www.lg.com/th/laundry/x/m1/")
        self.assertEqual(len(r["sections"][0]["media"]), 1)
        self.assertEqual(r["_aem_stats"]["clean"]["paired"], 1)


if __name__ == "__main__":
    unittest.main()
