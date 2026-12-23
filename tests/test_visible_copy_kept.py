"""lg.com 에 보이는 본문이 CLIA PDP 에서 빠지지 않는다 (2026-12-15 장혁님 「이런 오류는 있으면 안돼」).
Run: PYTHONPATH=crawler-py python -m unittest discover -s tests -p test_visible_copy_kept.py

원인: 이미지 alt(장면 묘사)를 거르는 is_image_description 의 문장 규칙("while ~ing", "in a bright", "is shown",
"The … display …")이 화면 슬롯(eyebrow · headline · bodycopy)의 마케팅 카피에도 걸려 mirror 에서 지워졌다.
고정값: lg.com/sg OLED83C6PSA 에서 그 6문장이 든 컴포넌트만 (tests/fixtures/oled83c6psa-sg.html)."""
import html as H
import json
import unittest
from pathlib import Path

import component_parser as cp
import component_mirror as cm
from content_gen import generate
from text_filters import is_image_description

FIX = Path(__file__).parent / "fixtures" / "oled83c6psa-sg.html"
SIX = [
    "Hyper Radiant Color Tech is our next-generation OLED technology",       # ST0003 본문
    "LG OLED TV features UL-verified Perfect Black and Perfect Color",       # ST0003 본문 (eyebrow · 제목 아래)
    "LG AI TV optimizes picture and sound while making every day smarter with personalized AI Hub",   # ST0003 제목
    "Even while watching, ask Google Gemini anything",                       # ST0036 탭 1번째
    "When action moves fast, keeping detail in sight is essential",          # ST0036 탭 2번째
    "With Gallery Mode turned on, your TV can continue to save energy",      # ST0007 카드
]


def mirror():
    old = cp.GEN2
    cp.GEN2 = True
    try:
        comps = cp.parse_html_components(FIX.read_text(encoding="utf-8"))
        return dict(cm.build_from_components(comps, "LG OLED evo AI C6", "https://www.lg.com"), _gen=2)
    finally:
        cp.GEN2 = old


class VisibleCopyKept(unittest.TestCase):
    def test_alt_rule_matches_the_six_slot_texts(self):
        # 버그의 모양: 화면 슬롯의 글 6개가 모두 alt 판정에 걸린다. 고친 것은 슬롯 글에 이 판정을 쓰지 않는 것 — 판정 자체는 그대로
        old = cp.GEN2
        cp.GEN2 = True
        try:
            comps = cp.parse_html_components(FIX.read_text(encoding="utf-8"))
        finally:
            cp.GEN2 = old
        texts = [t.get("text") or "" for c in comps for t in c.get("elements", {}).get("texts", [])]
        for s in SIX:
            full = next(t for t in texts if s in t)
            self.assertTrue(is_image_description(full), full)

    def test_mirror_sections_have_all_six(self):
        m = mirror()
        blob = json.dumps([s.get("text_roles") for s in m["sections"]], ensure_ascii=False)
        for s in SIX:
            self.assertIn(s, blob, s)

    def test_rendered_pdp_html_has_all_six(self):
        out = H.unescape(generate(mirror(), medium="shopee_lazada", fragment=True))
        for s in SIX:
            self.assertIn(s, out, s)
        # 같은 글이 두 번 그려지지 않는다 (탭 묶음 소개 줄과 탭 카드)
        for s in SIX:
            self.assertEqual(out.count(s), 1, s)

    def test_markdown_image_and_ui_labels_still_dropped(self):
        roles = cm._ordered_roles([
            {"role": "body_copy", "text": "![A family sits on a sofa in a bright living room](https://x/y.jpg)"},
            {"role": "body_copy", "text": "Play video"},
            {"role": "disclaimer", "text": "*Images simulated for illustrative purposes."},
            {"role": "body_copy", "text": "Keep pant creases looking crisp while reducing general wrinkling."},
        ])
        self.assertEqual([(r["role"], r["text"]) for r in roles],
                         [("disclaimer", "*Images simulated for illustrative purposes."),
                          ("body", "Keep pant creases looking crisp while reducing general wrinkling.")])

    def test_legacy_switch_keeps_old_rule(self):
        old = cm.LEGACY
        cm.LEGACY = True
        try:
            self.assertEqual(cm._slot_text(SIX[4] + " It is shown below."), "")
        finally:
            cm.LEGACY = old


if __name__ == "__main__":
    unittest.main()


def production_path():
    """운영 빠른 경로와 같은 순서 (pdp_pipeline_sl.main): 컴포넌트 → mirror → 갤러리 → 최종 정리(_polish_mirror) → 누락 점검."""
    import contextlib
    import io
    import aem_model
    old, old_am = cp.GEN2, getattr(aem_model, "GEN2", False)
    try:
        import pdp_pipeline_sl as PL
        cp.GEN2 = aem_model.GEN2 = True         # 운영 파이프라인이 켜는 것과 같게 — 끝나면 되돌린다
        html = FIX.read_text(encoding="utf-8")
        url = "https://www.lg.com/sg/tvs-soundbars/oled-evo/oled83c6psa/"
        with contextlib.redirect_stdout(io.StringIO()):
            m = PL.build_from_components(PL.parse_html_components(html), PL._html_product_title(html, url), "https://www.lg.com")
            PL._attach_gallery(m, html, "https://www.lg.com")
            PL._polish_mirror(m, html)
            PL._clean_media(m)
            qa = PL.content_checks(m, html)
        return dict(m, _gen=PL.MIRROR_GEN), qa["coverage"]
    finally:
        cp.GEN2, aem_model.GEN2 = old, old_am


class ProductionPathKeepsCopy(unittest.TestCase):
    """#241 뒤 운영 재크롤(2026-12-15T14:16Z)에서 남은 것: 최종 정리(make_mirror.sanitize_texts)가 같은 alt 판정으로
    섹션 text 를 다시 지웠다 → ① 그 줄뿐인 섹션(ST0003:18 부제)이 통째로 사라짐 ② 미리보기(text_roles)엔 있는데
    누락 점검(text)은 6개 모두 '빠짐' — 리뷰 화면 경고 · 셀 내보내기 409."""

    def test_coverage_counts_nothing_missing(self):
        _, cov = production_path()
        self.assertEqual(cov["texts_missing"], 0, [x["text"][:60] for x in cov["missing_texts"]])

    def test_preview_has_all_six_and_the_subtitle_section(self):
        m, _ = production_path()
        out = H.unescape(generate(m, medium="shopee_lazada", fragment=True))
        for s in SIX:
            self.assertEqual(out.count(s), 1, s)
        sub = [s for s in m["sections"] if SIX[2] in json.dumps(s.get("text_roles"), ensure_ascii=False)]
        self.assertEqual(len(sub), 1, "ST0003 subtitle keeps its own section")
        self.assertIn(SIX[2], sub[0]["text"], "text (what coverage reads) matches text_roles (what the preview draws)")

    def test_sanitize_still_strips_old_path_alt_text(self):
        import make_mirror as M
        mm = {"sections": [
            {"text": "## Title\n![A man sits on a sofa](u.jpg)\nKeeps crisp while reducing wrinkles", "text_roles": [], "media": []},
            {"text": "A family sits together on a sofa in a bright living room, holding a remote while watching TV.", "media": [{"pc_url": "x"}]},
            {"text": "![only an image](y.jpg)", "text_roles": [], "media": []},
        ]}
        M.sanitize_texts(mm)
        self.assertEqual([s["text"] for s in mm["sections"]], ["## Title\nKeeps crisp while reducing wrinkles", ""])
