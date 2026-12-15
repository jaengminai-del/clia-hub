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
