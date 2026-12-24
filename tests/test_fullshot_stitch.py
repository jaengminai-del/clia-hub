"""한 화면씩 찍어 붙이기 (2026-12-24): 찍는 동안 페이지가 길어져도 흰 띠 · 빈 아랫부분이 남지 않는다 (TH FV1412S2B — 첫 화면 아래가 전부 흰색)."""
import asyncio
import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "crawler-py"))
import fullshot as F  # noqa: E402

pytest.importorskip("playwright")
Image = pytest.importorskip("PIL.Image")

# 칸이 화면에 들어오면 0.2초 뒤 100px → 1500px 로 커진다. 흰색은 쓰지 않는다 → 캡처의 흰 줄 = 찍지 못한 곳
PAGE = """<body style="margin:0;background:#dcd2c8"><script>
for (let i = 0; i < 12; i++) { const d = document.createElement('div'); d.style.cssText = `height:100px;background:hsl(${i * 30},60%,50%)`; document.body.append(d); }
const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) setTimeout(() => { e.target.style.height = '1500px'; }, 200); }));
document.querySelectorAll('div').forEach((d, i) => { if (i % 2) io.observe(d); });
</script></body>"""


def _white_rows(path):
    im = Image.open(path).convert("L").resize((1, Image.open(path).height))
    return sum(1 for v in im.getdata() if v > 250), im.height


async def _run(out):
    from playwright.async_api import async_playwright
    exe = "/opt/pw-browsers/chromium"
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--no-sandbox"], **({"executable_path": exe} if os.path.exists(exe) else {}))
        ctx = await b.new_context(viewport={"width": 1920, "height": 1080}, device_scale_factor=0.5)
        page = await ctx.new_page()
        await page.set_content(PAGE)
        await F.stitch_shot_async(page, out, 0.5, 80)
        h = await page.evaluate("document.documentElement.scrollHeight")
        await b.close()
    return h


def test_page_that_grows_while_captured_has_no_blank_parts(tmp_path):
    out = tmp_path / "a.jpg"
    doc_h = asyncio.run(_run(out))
    white, h = _white_rows(out)
    assert doc_h == 9600
    assert abs(h - doc_h * 0.5) <= 2, "the whole page"
    assert white == 0, f"{white} blank rows"
