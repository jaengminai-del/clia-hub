"""마지막 그림 검사 · 버튼 글자 · 탭 글 (2026-12-14). Run: PYTHONPATH=crawler-py python -m unittest discover -s tests -p test_image_audit.py
그림은 테스트 안에서 만든다 (네트워크 없음)."""
import io
import unittest

import numpy as np
from PIL import Image, ImageDraw

import pdp_clean as C
from content_gen import image_audit as IA

U = "https://www.lg.com/content/dam/channel/wcms/th/x/"


def photo(seed, w=1200, h=800):
    """사진처럼 무늬가 있는 그림 (모서리 · 도형이 많아 특징점이 잡힌다)"""
    rng = np.random.default_rng(seed)
    a = np.zeros((h, w, 3), np.uint8)
    yy, xx = np.mgrid[0:h, 0:w]
    for c in range(3):
        a[..., c] = (120 + 100 * np.sin(xx / rng.uniform(40, 160) + rng.uniform(0, 6))
                     * np.cos(yy / rng.uniform(40, 160) + rng.uniform(0, 6))).clip(0, 255)
    im = Image.fromarray(a)
    d = ImageDraw.Draw(im)
    for _ in range(60):
        x, y, r = int(rng.integers(0, w)), int(rng.integers(0, h)), int(rng.integers(10, 70))
        d.rectangle([x, y, x + r, y + int(r * rng.uniform(0.5, 1.5))], fill=tuple(int(v) for v in rng.integers(0, 255, 3)))
    return im


def jpg(im, q=88):
    b = io.BytesIO()
    im.convert("RGB").save(b, "JPEG", quality=q)
    return b.getvalue()


def black_box(seed=3):
    im = photo(seed)
    ImageDraw.Draw(im).rectangle([100, 60, 1100, 740], fill=(0, 0, 0))
    return im


def sec(order, urls, cid="ST0001", text="## title\nbody", alts=None):
    return {"kind": "section", "kv": False, "award": False,
            "section": {"order": order, "component_id": cid, "text": text,
                        "media": [{"pc_url": u, "alt": (alts or [""] * len(urls))[i], "type": "image"} for i, u in enumerate(urls)]}}


def cards(cid, urls, texts=None):
    return {"kind": "card_row", "component_id": cid, "cols": len(urls),
            "cards": [{"img": u, "text": (texts or ["card"] * len(urls))[i]} for i, u in enumerate(urls)]}


class FakeFetch:
    def __init__(self, pics):
        self.pics = pics

    def __call__(self, url):
        return jpg(self.pics[url]) if isinstance(self.pics[url], Image.Image) else self.pics[url]


def run(blocks, pics):
    return IA.audit(blocks, fetch=FakeFetch(pics))


class Pictures(unittest.TestCase):
    def test_hash_same_and_different(self):
        a, b = IA.Pic("a", jpg(photo(1))), IA.Pic("b", jpg(photo(1).resize((800, 533)), 70))
        c = IA.Pic("c", jpg(photo(2)))
        self.assertLessEqual(IA.hash_distance(a.hash, b.hash), IA.SAME_DHASH)
        self.assertGreater(IA.hash_distance(a.hash, c.hash), IA.SAME_DHASH)

    def test_black(self):
        self.assertGreaterEqual(IA.Pic("k", jpg(black_box())).black, IA.BLACK_BOX)
        self.assertLess(IA.Pic("p", jpg(photo(4))).black, IA.BLACK_BOX)


class Audit(unittest.TestCase):
    def test_same_photo_two_names_in_one_section(self):
        # F2515RTGV 섹션 7: WD-TopGun2-07-D.jpg · WM-…-Big-Capacity-D.jpg — 이름이 다른 같은 사진이 바로 이어짐 → 뒤쪽을 뺀다
        a, b = U + "WD-TopGun2-07-D.jpg", U + "WM-TopGun2-Silver-05-1-Big-Capacity-D.jpg"
        out, rep = run([sec(8, [a, b])], {a: photo(7), b: photo(7).resize((1000, 667))})
        self.assertEqual([m["pc_url"] for m in out[0]["section"]["media"]], [a])
        self.assertEqual(rep["stats"]["repeat"], 1)

    def test_adjacent_no_text_side_removed(self):
        # 글 있는 섹션 그림 바로 뒤에 글 없는 섹션의 같은 그림 → 글이 없는 쪽을 뺀다
        a, b = U + "x-01.jpg", U + "y-09.jpg"
        out, rep = run([sec(1, [a], cid="A"), sec(2, [b], cid="B", text="")], {a: photo(8), b: photo(8)})
        self.assertEqual([x["section"]["order"] for x in out], [1])
        self.assertEqual(rep["removed"][0]["url"], b)

    def test_text_above_next_picture_breaks_run(self):
        # 다음 섹션 글이 그림 위에 오므로 둘 사이에 글이 있다 → 연속 아님, 그대로
        a, b = U + "x-01.jpg", U + "y-09.jpg"
        out, rep = run([sec(1, [a], cid="A", text="## Turbo\nx"), sec(2, [b], cid="B", text="## Turbo\ny")], {a: photo(8), b: photo(8)})
        self.assertEqual([len(x["section"]["media"]) for x in out], [1, 1])
        self.assertEqual((rep["stats"]["removed"], rep["flags"]), (0, []))

    def test_adjacent_other_feature_kept_and_flagged(self):
        # 바로 이어지지만 그림 설명이 다르다 (다른 컴포넌트) → 둘 다 남기고 「같은 그림 연속」
        a, b = U + "x-01.jpg", U + "y-09.jpg"
        out, rep = run([sec(1, [a], cid="A", text="", alts=["ai dd"]), sec(2, [b], cid="B", text="", alts=["steam"])],
                       {a: photo(8), b: photo(8)})
        self.assertEqual([len(x["section"]["media"]) for x in out], [1, 1])
        self.assertEqual([f["code"] for f in rep["flags"]], ["adjacent"])
        self.assertEqual(rep["stats"]["removed"], 0)

    def test_tab_headings_per_picture(self):
        # TX2522DT5G: 한 섹션에 제목 3 · 그림 3 (Power motion / TurboDrum / JetSpray) → 그림마다 다른 feature, 지우지 않음
        a, b, c = U + "power-motion.jpg", U + "turbodrum.jpg", U + "jetspray.jpg"
        out, rep = run([sec(4, [a, b, c], cid="ST0009", text="## Power motion\n## TurboDrum\n## JetSpray\nx\ny\nz")],
                       {a: photo(30), b: photo(31), c: photo(31)})
        self.assertEqual(len(out[0]["section"]["media"]), 3)
        self.assertEqual([f["code"] for f in rep["flags"]], ["similar"])

    def test_apart_same_picture_kept(self):
        # 사이에 다른 그림이 있으면 연속이 아니다 → 그대로 · 표시 없음
        a, b, c = U + "x-01.jpg", U + "y-09.jpg", U + "z.jpg"
        out, rep = run([sec(1, [a], cid="A", text=""), sec(2, [c], cid="B", text=""), sec(3, [b], cid="C", text="")],
                       {a: photo(8), b: photo(8), c: photo(9)})
        self.assertEqual([len(x["section"]["media"]) for x in out], [1, 1, 1])
        self.assertEqual((rep["stats"]["removed"], rep["flags"]), (0, []))

    def test_text_between_breaks_run(self):
        a, b = U + "x-01.jpg", U + "y-09.jpg"
        mid = {"kind": "section", "kv": False, "award": False, "section": {"order": 2, "text": "## note\nhello", "media": []}}
        out, rep = run([sec(1, [a], cid="A", text=""), mid, sec(3, [b], cid="C", text="")], {a: photo(8), b: photo(8)})
        self.assertEqual(rep["stats"]["removed"], 0)

    def test_summary_card_vs_detail_kept(self):
        # 요약 목록 썸네일 ↔ 아래 상세 큰 그림: 다른 feature 에서 다시 쓴 그림 — 그대로 (장혁님 정정)
        t1, t2, d1 = U + "pdp-01-01.jpg", U + "pdp-01-02.jpg", U + "pdp-03-desktop.jpg"
        out, rep = run([cards("SUM", [t1, t2], texts=["Steam", "Teddy"]), sec(5, [d1], cid="DET", text="## Teddy bear\nx")],
                       {t1: photo(10).resize((325, 216)), t2: photo(11).resize((325, 216)), d1: photo(10)})
        self.assertEqual(len(out[0]["cards"]), 2)
        self.assertEqual((rep["stats"]["removed"], rep["flags"]), (0, []))

    def test_pc_mobile_pair_follows_prefer(self):
        from content_gen import model as M
        a, b = U + "feature-desktop.jpg", U + "feature-mobile.jpg"
        old = M._IMAGE_PREFER
        try:
            M.set_image_prefer("pc")
            out, rep = run([sec(1, [b], cid="A", text=""), sec(2, [a], cid="A", text="")], {a: photo(22), b: photo(22).resize((600, 600))})
            self.assertEqual(rep["removed"][0]["url"], b)
        finally:
            M._IMAGE_PREFER = old

    def test_carousel_ab_kept_and_flagged(self):
        # RV10VHP4B pdp-15-01 / 15-02: 거의 같지만 A / B 로 내용이 다르다 → 둘 다 남기고 표시
        a, b = U + "pdp-15-01.jpg", U + "pdp-15-02.jpg"
        im = photo(12)
        im2 = im.copy()
        ImageDraw.Draw(im2).rectangle([40, 40, 160, 90], fill=(255, 255, 255))
        out, rep = run([sec(21, [a], cid="AEM:heroimage", text="## stack\nx", alts=["size type B"]),
                        sec(22, [b], cid="AEM:heroimage", text="", alts=["size type A"])], {a: im, b: im2})
        self.assertEqual(len(out), 2)
        self.assertEqual(rep["stats"]["removed"], 0)
        self.assertEqual([f["code"] for f in rep["flags"]], ["similar"])

    def test_same_card_row_flagged_not_removed(self):
        a, b = U + "slide-1.jpg", U + "slide-2.jpg"
        out, rep = run([cards("AW", [a, b], texts=["CES 2025 Innovation", "Red Dot 2025"])], {a: photo(13), b: photo(13)})
        self.assertEqual(len(out[0]["cards"]), 2)
        self.assertEqual(rep["flags"][0]["code"], "similar")

    def test_award_badges_left_alone(self):
        # 75QNED90BSA CES 배지 intelligence / cybersecurity — dHash 0 이지만 분야가 다르다 → 제거 0 · 표시 0
        a, b = U + "feature-01-award-ces-honoree-intelligence-d.jpg", U + "feature-01-award-ces-honoree-cybersecurity-d.jpg"
        out, rep = run([cards("AW", [a, b], texts=["CES 2026", "CES 2026"])], {a: photo(13), b: photo(13)})
        self.assertEqual((len(out[0]["cards"]), rep["stats"]["removed"], rep["flags"]), (2, 0, []))
        row = cards("AW2", [U + "swing-00-1.png", U + "swing-00-2.png"], texts=["", ""])
        row["award"] = True
        out, rep = run([row], {U + "swing-00-1.png": photo(14), U + "swing-00-2.png": photo(14)})
        self.assertEqual((len(out[0]["cards"]), rep["flags"]), (2, []))

    def test_badge_next_to_photo_still_checked(self):
        a, b = U + "award-ces-d.jpg", U + "photo-d.jpg"
        out, rep = run([sec(1, [a, b], cid="A")], {a: photo(15), b: photo(15)})
        self.assertEqual(rep["stats"]["removed"], 1)

    def test_same_card_same_text_removed(self):
        a, b = U + "slide-1.jpg", U + "slide-2.jpg"
        out, rep = run([cards("AW", [a, b], texts=["CES 2025", ""])], {a: photo(13), b: photo(13)})
        self.assertEqual([c["img"] for c in out[0]["cards"]], [a])

    def test_black_removed(self):
        k, p = U + "ai-chatbot-d.jpg", U + "ok.jpg"
        out, rep = run([sec(3, [k, p], cid="X", text="", alts=["chatbot", "tv"])], {k: black_box(), p: photo(14)})
        self.assertEqual([m["pc_url"] for m in out[0]["section"]["media"]], [p])
        self.assertEqual(rep["stats"]["black"], 1)

    def test_icon_only_section_removed(self):
        a, b = U + "manual.png", U + "user-guide.png"
        out, rep = run([sec(24, [a], cid="AEM:centeredimageblock", text="", alts=["Owner’s manual icon"]),
                        sec(25, [b], cid="AEM:centeredimageblock", text="", alts=["User guide icon"]), sec(26, [U + "p.jpg"], cid="Z")],
                       {a: photo(15, 360, 360), b: photo(16, 360, 360), U + "p.jpg": photo(17)})
        self.assertEqual(len(out), 1)
        self.assertEqual(rep["stats"]["icon_only"], 2)

    def test_icon_card_row_removed(self):
        # RV10VHP4B: 설명서 · 사용 설명 아이콘이 글 없는 2열 카드 줄로 (360px)
        a, b = U + "pdp-18-01-2023.jpg", U + "pdp-18-02-2023.jpg"
        row = cards("AEM:centeredimageblock", [a, b], texts=["", ""])
        row["cards"][0]["alt"], row["cards"][1]["alt"] = "Owner’s manual icon", "User guide icon"
        out, rep = run([row, sec(26, [U + "p.jpg"], cid="Z")], {a: photo(19, 360, 360), b: photo(20, 360, 360), U + "p.jpg": photo(21)})
        self.assertEqual([x["kind"] for x in out], ["section"])
        self.assertEqual(rep["stats"]["icon_only"], 2)

    def test_overlay_section_uses_mobile(self):
        # 글이 PC 그림 위에 떠 있던 섹션은 그릴 때 모바일 그림 — 검사도 그 그림으로
        b = sec(1, [U + "a-d.jpg"])
        b["section"]["text_overlay"] = {"pc": "left"}
        b["section"]["media"][0]["mobile_url"] = U + "a-m.jpg"
        self.assertEqual(IA.slots([b])[0]["url"], U + "a-m.jpg")

    def test_small_unknown_flagged(self):
        a = U + "badge.png"
        out, rep = run([sec(4, [a], cid="Q", text="")], {a: photo(18, 300, 200)})
        self.assertEqual(len(out), 1)
        self.assertEqual(rep["flags"][0]["code"], "small")

    def test_fetch_failure_changes_nothing(self):
        a, b = U + "a.jpg", U + "b.jpg"
        blocks = [sec(1, [a, b])]

        def bad(_):
            raise IOError("down")
        out, rep = IA.audit(blocks, fetch=bad)
        self.assertEqual(out, blocks)
        self.assertEqual(rep["checked"], 0)


class TextCleanup(unittest.TestCase):
    def test_control_lines(self):
        s = {"order": 1, "text": "## t\nbody\nก่อนหน้า\nวิดีโอหยุดชั่วคราว\nPlay video",
             "text_roles": [{"role": "headline", "text": "t"}, {"role": "body", "text": "ก่อนหน้า"}]}
        out, n = C.drop_controls([s])
        self.assertEqual(out[0]["text"], "## t\nbody")
        self.assertEqual(out[0]["text_roles"], [{"role": "headline", "text": "t"}])
        self.assertEqual(n, 3)

    def test_tabs_interleave(self):
        # 50NU855BPSA · RV10VHP2B: 탭 이름 3 + 내용 6줄 (아래 탭 내용 섹션 없음)
        s = {"order": 13, "component_id": "ST0036", "text": "## A\n## B\n## C\na1\na2\nb1\nb2\nc1\nc2", "text_roles": []}
        out, fixed, rev = C.fix_tabs([s])
        self.assertEqual(out[0]["text"], "## A\na1\na2\n## B\nb1\nb2\n## C\nc1\nc2")
        self.assertEqual([r["role"] for r in out[0]["text_roles"]][:3], ["eyebrow", "headline", "body"])
        self.assertEqual((fixed, rev), (1, 0))

    def test_tabs_duplicate_of_tab_content(self):
        # TX2522DT5G · 50NU855BPSA: 아래 탭 내용 섹션이 같은 글 → 소개 섹션을 빼고 탭 이름은 작은 이름으로
        intro = {"order": 14, "component_id": "ST0036", "layout_type": "text_intro", "text": "## A\n## B\nt1\nd1\nt2\nd2"}
        t1 = {"order": 15, "component_id": "ST0036", "layout_type": "tab_content", "text": "## t1\nd1", "media": [{}]}
        t2 = {"order": 16, "component_id": "ST0036", "layout_type": "tab_content", "text": "## t2\nd2", "media": [{}]}
        out, fixed, _ = C.fix_tabs([intro, t1, t2])
        self.assertEqual([x["order"] for x in out], [15, 16])
        self.assertEqual(out[0]["text"], "A\n## t1\nd1")

    def test_tabs_uneven_flagged(self):
        s = {"order": 2, "component_id": "ST0036", "text": "## A\n## B\nx\ny\nz"}
        out, fixed, rev = C.fix_tabs([s])
        self.assertEqual(out[0].get("_review"), "tabs")
        self.assertEqual(rev, 1)

    def test_drop_repeats_consecutive_only(self):
        a = U + "TopGun-07-D.jpg"
        same = [{"order": 1, "text": "## Big\nx", "media": [{"pc_url": a}]}, {"order": 2, "text": "", "media": [{"pc_url": a}]}]
        out, n = C.drop_repeats(same)
        self.assertEqual((n, [s["order"] for s in out]), (1, [1]))
        other = [{"order": 1, "text": "## AI DD\nx", "media": [{"pc_url": a}]}, {"order": 2, "text": "## Steam\ny", "media": [{"pc_url": a}]}]
        self.assertEqual(C.drop_repeats(other)[1], 0)      # 다른 feature — 남긴다
        apart = [{"order": 1, "text": "", "media": [{"pc_url": a}]}, {"order": 2, "text": "", "media": [{"pc_url": U + "b.jpg"}]},
                 {"order": 3, "text": "", "media": [{"pc_url": a}]}]
        self.assertEqual(C.drop_repeats(apart)[1], 0)      # 떨어져 있음 — 남긴다

    def test_heading_lists_untouched(self):
        # 목록형 제목 · FAQ (탭 근거 없음) 는 건드리지 않는다
        s = {"order": 2, "component_id": "PD0041", "text": "## LG Shield\n## a\n## b\nx"}
        out, fixed, rev = C.fix_tabs([s])
        self.assertIs(out[0], s)


if __name__ == "__main__":
    unittest.main()
