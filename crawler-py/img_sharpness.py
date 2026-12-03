"""img_sharpness.py — 설명 이미지 선명도 (2026-12-03, PDP Clinic · archive.js)

원래 크기 그대로 디코드 → 회색조(Pillow 'L') → 4줄마다 한 줄, x 는 2칸씩:
  창 x-3..x+3 (7칸) 의 (최대 - 최소) = C 가 MIN_CONTRAST(90) 이상이면, 그 창 안 이웃 픽셀 차이의 최대값 / C 를 표본으로.
  표본이 MIN_SAMPLES(300) 이상이면 중앙값 = 선명도 (0~1), 모자라면 None (모름 — 문제로 보지 않는다).
뚜렷한 경계는 한두 칸 안에서 크게 바뀌어 1 에 가깝고, 작은 그림을 키운 것은 경계가 여러 칸에 걸쳐 퍼져 작아진다.
실측 (Live 289개 · 2,051장, 2026-12-03): 중앙값 0.62, 0.40 미만은 눈으로도 흐림.
"""
import numpy as np
from PIL import Image

ROW_STEP = 4
X_STEP = 2
HALF = 3            # 창 = x-3 .. x+3
MIN_CONTRAST = 90
MIN_SAMPLES = 300


def gray(im):
    """첫 장 → 회색조 (투명은 흰 바탕에)"""
    im.seek(0)
    if im.mode in ("RGBA", "LA", "PA") or (im.mode == "P" and "transparency" in im.info):
        rgba = im.convert("RGBA")
        bg = Image.new("RGB", rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.getchannel("A"))
        im = bg
    return np.asarray(im.convert("L"), dtype=np.int16)


def sharpness(im):
    """PIL 이미지 → (선명도 또는 None, 표본 수)"""
    g = gray(im)
    rows = g[::ROW_STEP]
    w = 2 * HALF + 1
    if rows.shape[1] < w:
        return None, 0
    win = np.lib.stride_tricks.sliding_window_view(rows, w, axis=1)[:, ::X_STEP]   # 창 시작 = x-3, x = 3, 5, 7, …
    c = win.max(axis=-1) - win.min(axis=-1)
    d = np.abs(np.diff(win, axis=-1)).max(axis=-1)
    m = c >= MIN_CONTRAST
    n = int(m.sum())
    if n < MIN_SAMPLES:
        return None, n
    return float(np.median(d[m] / c[m])), n


def measure(path):
    """파일 → {"w", "h", "sharp", "n"}"""
    with Image.open(path) as im:
        w, h = im.size
        s, n = sharpness(im)
    return {"w": w, "h": h, "sharp": None if s is None else round(s, 4), "n": n}
