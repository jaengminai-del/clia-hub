"""글만 있는 섹션도 Shopee·Lazada 미리보기에 그린다 (2026-12-16 장혁님 (b), #243 후속).
Run: PYTHONPATH=crawler-py python -m unittest discover -s tests -p test_text_only_sections.py

원인: 규격 규칙 drop_text_only_sections 가 이미지 없는 섹션을 그리지 않았다. coverage 는 mirror 섹션 글과 비교하므로
"들어감"으로 셌고, SG 옛 아코디언형(40uf670t · 49lf5400 등)의 기능 소개가 경고 없이 미리보기·셀 내보내기에서 빠졌다.
고정값: lg.com/sg 49LF5400 의 ST0016 아코디언 5개만 (tests/fixtures/49lf5400-sg-accordion.html).
그중 2개의 이미지는 lg.com 이 404 로 내준다(2026-12-16 확인) → 크롤러 _clean_media 가 빼서 글만 남는다. 테스트는 네트워크 없이 그 결과를 흉내 낸다."""
import html as H
import re
import unittest
from pathlib import Path

import component_mirror as cm
import component_parser as cp
from content_gen import generate, load_medium
from content_gen.model import build_blocks
from coverage_check import check, html_inventory

FIX = Path(__file__).parent / "fixtures" / "49lf5400-sg-accordion.html"
TEXT_ONLY = ["Metallic Design", "Bigger Screen, Bigger Experience"]
DEAD_ON_LG = ("03_Metallic_Design.jpg", "LF59_LF54_(B)_49inch.jpg")   # lg.com 404 — _clean_media 가 뺀다


def mirror():
    old = cp.GEN2
    cp.GEN2 = True
    try:
        comps = cp.parse_html_components(FIX.read_text(encoding="utf-8"))
        m = dict(cm.build_from_components(comps, "49LF5400", "https://www.lg.com"), _gen=2)
    finally:
        cp.GEN2 = old
    dead = []
    for sec in m["sections"]:
        keep = [x for x in sec.get("media") or [] if not (x.get("pc_url") or "").endswith(DEAD_ON_LG)]
        dead += [x["pc_url"] for x in sec.get("media") or [] if x not in keep]
        sec["media"] = keep
    m["_dead_media_dropped"] = [{"url": u, "why": "HTTP 404"} for u in dead]
    return m


def preview_text(m, medium="shopee_lazada"):
    out = generate(m, medium=medium, fragment=True)
    out = re.sub(r"(?is)<(style|script)[^>]*>.*?</\1>", " ", out)
    return H.unescape(re.sub(r"<[^>]+>", " ", out))


class TextOnlySectionsDrawn(unittest.TestCase):
    def test_fixture_has_text_only_sections(self):
        m = mirror()
        bare = [s for s in m["sections"] if not s.get("media") and any(t in (s.get("text") or "") for t in TEXT_ONLY)]
        self.assertEqual(len(bare), 2, "lg.com 이미지가 404 인 아코디언 2개")

    def test_shopee_lazada_preview_draws_them(self):
        text = preview_text(mirror())
        for t in TEXT_ONLY:
            self.assertEqual(text.count(t), 1, t)
        self.assertIn("Enrich your living space with a modern metallic design", text)

    def test_coverage_matches_preview(self):
        html = FIX.read_text(encoding="utf-8")
        m = mirror()
        cov = check(html, m)
        self.assertEqual(cov["texts_missing"], 0)
        self.assertEqual(cov["images_missing"], 0)
        text = re.sub(r"\s+", "", preview_text(m)).lower()
        for c in html_inventory(html):
            for t in c["texts"]:
                self.assertIn(re.sub(r"\s+", "", t).lower(), text, t)

    def test_ebay_rule_unchanged(self):
        self.assertTrue(load_medium("ebay")["spec"]["rules"]["drop_text_only_sections"])
        self.assertFalse(load_medium("shopee_lazada")["spec"]["rules"]["drop_text_only_sections"])
        text = preview_text(mirror(), "ebay")
        for t in TEXT_ONLY:
            self.assertNotIn(t, text, t)


class PlaceholderAndEmpty(unittest.TestCase):
    RULES = {"drop_text_only_sections": False, "gallery_fallback_min_images": 0}

    def test_lorem_lines_dropped_from_sections_and_cards(self):
        m = {"sections": [
            {"order": 1, "text": "## Widened Touch Pad\nlorem ipsum dolor sit amet, consectetuer", "media": [],
             "text_roles": [{"role": "headline", "text": "Widened Touch Pad"},
                            {"role": "body", "text": "Lorem ipsum dolor sit amet, consectetuer adipiscing elit"}]},
            {"order": 2, "layout_type": "card_row", "media": [], "item_group": True,
             "group_heading": "lorem ipsum dolor sit amet, consectetuer", "cards": [
                {"img": "https://x/a.jpg", "text": "## Expanded Keycaps\nLorem ipsum dolor sit amet"}]},
        ]}
        blocks = build_blocks(m, self.RULES)
        sec = next(b["section"] for b in blocks if b["kind"] == "section")
        self.assertEqual(sec["text"], "## Widened Touch Pad")
        self.assertEqual([r["text"] for r in sec["text_roles"]], ["Widened Touch Pad"])
        card = next(b for b in blocks if b["kind"] == "card_row")["cards"][0]
        self.assertEqual(card["text"], "## Expanded Keycaps")
        self.assertEqual(next(b for b in blocks if b["kind"] == "card_row")["heading"], "", "묶음 제목 (TH XBOOM Go PL7)")

    def test_section_with_nothing_left_is_not_drawn(self):
        m = {"sections": [
            {"order": 1, "text": "Lorem ipsum dolor sit amet", "media": [], "text_roles": [{"role": "body", "text": "Lorem ipsum dolor sit amet"}]},
            {"order": 2, "text": "", "media": []},
            {"order": 3, "text": "## Real feature\nBody copy", "media": []},
        ]}
        blocks = build_blocks(m, self.RULES)
        self.assertEqual([b["section"]["order"] for b in blocks if b["kind"] == "section"], [3])


class CoverageSkips(unittest.TestCase):
    PAGE = ('<html><body><div class="c-wrapper ST0002">'
            '<div class="c-product-item__model-display-name"><div class="text c-text-contents__eyebrow sku">'
            '<div class="cmp-text"><p>16MR70.ASDA3</p></div></div>'
            '<div class="text c-text-contents__headline"><p>LG gram Pro 16</p></div></div>'
            '<p>Lorem ipsum dolor sit amet, consectetuer adipiscing elit</p>'
            '<p>Real feature copy stays counted</p></div></body></html>')

    def test_model_code_and_placeholder_not_counted(self):
        texts = [t for c in html_inventory(self.PAGE) for t in c["texts"]]
        self.assertEqual(texts, ["LG gram Pro 16", "Real feature copy stays counted"])


if __name__ == "__main__":
    unittest.main()
