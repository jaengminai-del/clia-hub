"""lg.com 에 있고 크롤 데이터에도 있는 글이 PDP 를 만들 때 없어지지 않는다 (2026-12-24, 태국 벌크 202개를 lg.com 과 대조해 찾은 것).
Run: PYTHONPATH=crawler-py python -m unittest discover -s tests -p test_lost_sections.py
"""
import unittest

import pdp_clean as P
from content_gen import load_medium
from content_gen.model import _merge_card_rows, build_blocks

DAM = "https://www.lg.com/content/dam/channel/wcms/th/images/washing-machine/"
AD = "ค่าบริการและระยะเวลา Subscribe แตกต่างกันไปตามประเภทสินค้า"
NOTE = "ภาพผลิตภัณฑ์เป็นเพียงภาพประกอบเท่านั้น"


def img(name, role="content"):
    return {"pc_url": DAM + name, "mobile_url": "", "unified_url": "", "type": "image", "role": role}


def tab(name, title, body, media):
    return {"order": 1, "component_id": "ST0036", "component_dom_index": 9, "layout_type": "tab_content", "column_count": 3, "item_group": True,
            "group_heading": "RollerJet 3D", "text": f"{name}\n## {title}\n{body}", "media": media,
            "text_roles": [{"role": "eyebrow", "text": name}, {"role": "headline", "text": title}, {"role": "body", "text": body}]}


VIDEO = [img("roller-thumbnail-d.jpg", "icon"), {"pc_url": DAM + "roller-d.mp4", "mobile_url": "", "unified_url": "", "type": "video", "role": "content"}]


def tabs(video_at):
    t = [["RollerJet 3D", "Roller title", "Roller body"], ["Dual Spin", "Spin title", "Spin body"], ["Scrub Wall", "Wall title", "Wall body"]]
    return [tab(*x, VIDEO if i == video_at else [img(f"{i}.jpg")]) for i, x in enumerate(t)]


def order(rows):
    out = []
    for s in rows:
        out += [c["text"].split("\n")[0] for c in s["cards"]] if s.get("cards") else [s["text"].split("\n")[0]]
    return out


class VideoOnlyTab(unittest.TestCase):
    def test_text_stays_in_its_place(self):
        for at in range(3):
            with self.subTest(video_at=at):
                self.assertEqual(order(_merge_card_rows(tabs(at), 4, True, True)), ["RollerJet 3D", "Dual Spin", "Scrub Wall"])

    def test_on_the_shopee_lazada_page(self):
        blocks = build_blocks({"sections": tabs(0)}, load_medium("shopee_lazada")["spec"]["rules"])
        self.assertIn("Roller body", str(blocks))

    def test_media_that_drop_text_only_sections_are_unchanged(self):
        self.assertEqual(order(_merge_card_rows(tabs(0), 4, True)), ["Dual Spin", "Scrub Wall"])

    def test_a_repeat_of_the_card_text_is_not_shown_twice(self):
        s = tabs(9)
        dup = dict(s[1], media=[])
        self.assertEqual(order(_merge_card_rows([s[0], s[1], dup, s[2]], 4, True, True)), ["RollerJet 3D", "Dual Spin", "Scrub Wall"])
        title = dict(s[0], text="## Row title", text_roles=[{"role": "headline", "text": "Row title"}], media=[], group_heading="")
        rows = _merge_card_rows([title] + [dict(x, group_heading="") for x in s], 4, True, True)
        self.assertEqual([(r.get("heading"), len(r["cards"])) for r in rows], [("## Row title", 3)])


class SubscribeNote(unittest.TestCase):
    hero = {"order": 1, "component_id": "ST0001", "component_dom_index": 8, "layout_type": "hero_full_width", "text": "## LG WashTower\nHero body", "media": [img("hero.jpg")],
            "text_roles": [{"role": "headline", "text": "LG WashTower"}, {"role": "body", "text": "Hero body"}, {"role": "disclaimer", "text": AD}], "disclaimers": [AD, NOTE]}

    def test_a_product_section_keeps_its_text_and_picture(self):
        out, n = P.drop_subscribe([self.hero])
        self.assertEqual(n, 0)
        self.assertEqual((out[0]["text"], out[0]["media"], out[0]["disclaimers"]), (self.hero["text"], self.hero["media"], [NOTE]))
        self.assertEqual([r["role"] for r in out[0]["text_roles"]], ["headline", "body"])
        self.assertEqual(len(self.hero["disclaimers"]), 2, "the crawled data itself is not changed")

    def test_the_ad_is_still_removed(self):
        ads = [{"text": "## LG Subscribe คืออะไร ?", "media": [img("a.jpg")]}, {"text": "Good Care", "media": [img("lg-subscribe-3.jpg")]},
               {"text": "", "media": [], "disclaimers": [AD]}, {"text": "", "text_roles": [{"role": "disclaimer", "text": AD}]}]
        for a in ads:
            self.assertEqual(P.drop_subscribe([a]), ([], 1), a)


if __name__ == "__main__":
    unittest.main()
