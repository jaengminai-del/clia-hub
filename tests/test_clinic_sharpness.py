"""PDP Clinic 선명도 (crawler-py/img_sharpness.py, 2026-12-03) — 합성 그림만.

선명한 그림은 높고, 작은 그림을 2배 · 3배로 키운 것은 낮아진다 (0.40 미만 = Fix, 0.40–0.45 = Review).
경계가 거의 없는 그림(표본 300개 미만)은 None (모름 — 문제로 보지 않는다).
실행: python3 -m pytest tests/test_clinic_sharpness.py  (또는 python3 tests/test_clinic_sharpness.py)
"""
import os
import random
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "crawler-py"))
from PIL import Image, ImageDraw  # noqa: E402

import img_sharpness as S  # noqa: E402


def scene(w, h, seed=1):
    r = random.Random(seed)
    im = Image.new("RGB", (w, h), "white")
    d = ImageDraw.Draw(im)
    for _ in range(int(w * h / 2400)):
        x, y = r.randint(0, w - 8), r.randint(0, h - 8)
        d.rectangle([x, y, x + r.randint(3, w // 12), y + r.randint(3, h // 30)], fill=(r.randint(0, 80),) * 3)
    return im


def upscaled(k, w=1000, h=1250):
    """작게 저장된 그림을 다시 키운 것 (실제로 흐린 설명 이미지가 이렇다)"""
    return scene(w, h).resize((w // k, h // k), Image.LANCZOS).resize((w, h), Image.BICUBIC)


def test_sharp_vs_upscaled():
    sharp, n = S.sharpness(scene(1000, 1250))
    two, _ = S.sharpness(upscaled(2))
    three, _ = S.sharpness(upscaled(3))
    assert n >= S.MIN_SAMPLES
    assert sharp > 0.8, sharp
    assert 0.45 <= two < sharp, two            # 2배: 떨어지지만 문제는 아님
    assert three < 0.40, three                 # 3배: Fix
    assert three < two < sharp


def test_flat_image_is_unknown():
    s, n = S.sharpness(Image.new("RGB", (800, 800), (240, 240, 240)))
    assert s is None and n < S.MIN_SAMPLES


def test_alpha_on_white_and_measure_file():
    im = scene(600, 400).convert("RGBA")
    im.putalpha(255)
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "a.png")
        im.save(p)
        m = S.measure(p)
    assert (m["w"], m["h"]) == (600, 400) and m["sharp"] > 0.8 and m["n"] >= S.MIN_SAMPLES


if __name__ == "__main__":
    for f in (test_sharp_vs_upscaled, test_flat_image_is_unknown, test_alpha_on_white_and_measure_file):
        f()
    print("ok")
